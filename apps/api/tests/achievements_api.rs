use std::collections::HashMap;
use std::error::Error;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Body;
use chrono::{DateTime, TimeZone, Utc};
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::prelude::{HashesInterface, KeysInterface};
use fred::types::config::Config as ValkeyConfig;
use http::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE};
use http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tempfile::TempDir;
use tower::ServiceExt;
use uuid::Uuid;

use gamehub_api::app::{build_openapi, build_router};
use gamehub_api::core::auth::{
    AuthFuture, AuthServices, TmaExchangeResult, TmaExchanger, TokenVerifier, UserRepository,
    VerifiedIdentity, WsTicketStore,
};
use gamehub_api::core::config::AppConfig;
use gamehub_api::core::db::run_migrations;
use gamehub_api::core::error::{AppError, ErrorEnvelope};
use gamehub_api::core::events::{
    DomainEvent, DomainEventBus, DomainEventFuture, DomainEventSubscriber,
};
use gamehub_api::core::models::{GameRecord, UserRecord, UserRole};
use gamehub_api::core::models_progression::{
    AchievementKind, AchievementRecord, NotificationKind, UnlockSource, UserAchievementRecord,
};
use gamehub_api::core::models_runs::{DeviceType, GameRunRecord, UserGameStatsRecord};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::achievements::{
    AchievementEvalContext, AchievementEvaluatorDeps, AchievementHook, AchievementHookRegistry,
    AchievementsEventSubscriber, AchievementsListResponse, AchievementsRepository,
    AchievementsServices, EvaluatedRunDeduper, HookOutcome, InMemoryAchievementsRepository,
    InMemoryRarityCache, MarkNotificationsReadResponse, NotificationsListResponse,
    PgAchievementsRepository, RARITY_CACHE_KEY, RARITY_CACHE_TTL_SECS, RarityCache,
    RunAchievementInput, UserEvalStats, ValkeyRarityCache, compute_rarity_percent,
    evaluate_achievement, evaluate_run_achievements, platform_builtin_achievements,
    sync_achievements_from_dir, sync_achievements_from_games,
};
use gamehub_api::modules::anticheat::{
    AnticheatEngine, GameValidator, ValidationInput, ValidationVerdict, ValidatorRegistry,
};
use gamehub_api::modules::catalog::{
    CatalogFuture, CatalogRepository, ModeSortOrder, ParsedGameManifest, PgCatalogRepository,
    SyncSummary, sync_manifests_from_dir,
};
use gamehub_api::modules::daily::{DailyServices, MONTHLY_FREEZE_ALLOWANCE, first_of_utc_month};
use gamehub_api::modules::leaderboards::{
    InMemoryLeaderboardRepository, InMemoryLeaderboardStore, LeaderboardServices,
};
use gamehub_api::modules::progression::{
    InMemoryDailyXpCapStore, InMemoryProgressionRepository, PgProgressionRepository,
    ProgressionRepository, ProgressionServices, level_for_xp,
};
use gamehub_api::modules::runs::{
    InsertRunParams, PlaytimeTracker, RunTokenPayload, RunTokenStore, RunWithOwnerPrivacy,
    RunsFuture, RunsRepository, RunsServices, StartRunResponse, SubmitRunResponse,
};

// ---------------------------------------------------------------------------
// Deterministic test doubles (zero unwrap/expect/panic)
// ---------------------------------------------------------------------------

struct MockTokenVerifier {
    tokens: Mutex<HashMap<String, VerifiedIdentity>>,
}

impl MockTokenVerifier {
    fn new() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }

    fn insert(&self, token: &str, identity: VerifiedIdentity) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "token mutex poisoned".to_owned())?
            .insert(token.to_owned(), identity);
        Ok(())
    }
}

impl TokenVerifier for MockTokenVerifier {
    fn verify_access_token<'a>(&'a self, token: &'a str) -> AuthFuture<'a, VerifiedIdentity> {
        let found = self
            .tokens
            .lock()
            .ok()
            .and_then(|map| map.get(token).cloned());
        Box::pin(async move { found.ok_or_else(|| AppError::unauthorized("Invalid access token")) })
    }
}

struct InMemoryUserRepo {
    users: Mutex<HashMap<String, UserRecord>>,
}

impl InMemoryUserRepo {
    fn new() -> Self {
        Self {
            users: Mutex::new(HashMap::new()),
        }
    }

    fn seed(&self, user: UserRecord) -> Result<(), String> {
        self.users
            .lock()
            .map_err(|_| "user repo poisoned".to_owned())?
            .insert(user.idwick_sub.clone(), user);
        Ok(())
    }
}

impl UserRepository for InMemoryUserRepo {
    fn upsert_from_identity<'a>(
        &'a self,
        identity: &'a VerifiedIdentity,
        resolved_role: UserRole,
    ) -> AuthFuture<'a, UserRecord> {
        let identity = identity.clone();
        Box::pin(async move {
            let mut guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("user repo poisoned"))?;
            if let Some(existing) = guard.get_mut(&identity.sub) {
                existing.role = resolved_role;
                return Ok(existing.clone());
            }
            let now = Utc::now();
            let username = identity
                .username
                .unwrap_or_else(|| format!("u_{}", &Uuid::now_v7().simple().to_string()[..8]));
            let record = UserRecord {
                id: Uuid::now_v7(),
                idwick_sub: identity.sub.clone(),
                username: username.clone(),
                display_name: identity.display_name.unwrap_or(username),
                avatar_url: identity.avatar_url,
                role: resolved_role,
                is_banned: false,
                banned_until: None,
                chat_muted_until: None,
                leaderboard_banned: false,
                xp: 0,
                level: 1,
                daily_streak: 0,
                daily_last_completed: None,
                streak_freezes_left: MONTHLY_FREEZE_ALLOWANCE,
                streak_freeze_reset_at: first_of_utc_month(now.date_naive()),
                profile_json: json!({}),
                anonymized_at: None,
                created_at: now,
                last_seen_at: now,
            };
            guard.insert(identity.sub, record.clone());
            Ok(record)
        })
    }

    fn find_by_id(&self, user_id: Uuid) -> AuthFuture<'_, Option<UserRecord>> {
        Box::pin(async move {
            let guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("user repo poisoned"))?;
            Ok(guard.values().find(|u| u.id == user_id).cloned())
        })
    }

    fn patch_profile_json(&self, user_id: Uuid, patch: Value) -> AuthFuture<'_, UserRecord> {
        Box::pin(async move {
            let mut guard = self
                .users
                .lock()
                .map_err(|_| AppError::internal("user repo poisoned"))?;
            for user in guard.values_mut() {
                if user.id == user_id {
                    user.profile_json = patch;
                    return Ok(user.clone());
                }
            }
            Err(AppError::not_found("User not found"))
        })
    }
}

struct NoopWsTicketStore;
impl WsTicketStore for NoopWsTicketStore {
    fn store_ticket<'a>(
        &'a self,
        _ticket: &'a str,
        _user_id: Uuid,
        _ttl_secs: u64,
    ) -> AuthFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }
    fn consume_ticket<'a>(&'a self, _ticket: &'a str) -> AuthFuture<'a, Option<Uuid>> {
        Box::pin(async { Ok(None) })
    }
}

struct NoopTmaExchanger;
impl TmaExchanger for NoopTmaExchanger {
    fn exchange_init_data<'a>(
        &'a self,
        _bot_id: &'a str,
        _init_data: &'a idwick_sdk::SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult> {
        Box::pin(async { Err(AppError::service_unavailable("unused in test")) })
    }
}

struct InMemoryCatalogRepo {
    games: Mutex<Vec<GameRecord>>,
    settings: Mutex<HashMap<String, Value>>,
}

impl InMemoryCatalogRepo {
    fn with_games(games: Vec<GameRecord>) -> Self {
        Self {
            games: Mutex::new(games),
            settings: Mutex::new(HashMap::new()),
        }
    }
}

impl CatalogRepository for InMemoryCatalogRepo {
    fn sync_manifests<'a>(
        &'a self,
        _manifests: &'a [ParsedGameManifest],
    ) -> CatalogFuture<'a, SyncSummary> {
        Box::pin(async { Ok(SyncSummary::default()) })
    }

    fn list_enabled_games(&self) -> CatalogFuture<'_, Vec<GameRecord>> {
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("catalog lock poisoned"))?;
            Ok(guard.iter().filter(|g| g.is_enabled).cloned().collect())
        })
    }

    fn get_enabled_game<'a>(&'a self, slug: &'a str) -> CatalogFuture<'a, Option<GameRecord>> {
        let slug = slug.to_owned();
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("catalog lock poisoned"))?;
            Ok(guard
                .iter()
                .find(|g| g.is_enabled && g.slug == slug)
                .cloned())
        })
    }

    fn get_platform_settings(&self) -> CatalogFuture<'_, HashMap<String, Value>> {
        Box::pin(async move {
            let guard = self
                .settings
                .lock()
                .map_err(|_| AppError::internal("settings lock poisoned"))?;
            Ok(guard.clone())
        })
    }
}

struct InMemoryRunsRepo {
    runs: Mutex<HashMap<Uuid, GameRunRecord>>,
    best_scores: Mutex<HashMap<(Uuid, String, String, DeviceType), i64>>,
}

impl InMemoryRunsRepo {
    fn new() -> Self {
        Self {
            runs: Mutex::new(HashMap::new()),
            best_scores: Mutex::new(HashMap::new()),
        }
    }
}

impl RunsRepository for InMemoryRunsRepo {
    fn insert_run(&self, params: InsertRunParams) -> RunsFuture<'_, GameRunRecord> {
        Box::pin(async move {
            let record = GameRunRecord {
                id: Uuid::now_v7(),
                user_id: params.user_id,
                game_slug: params.game_slug,
                mode_id: params.mode_id,
                engine_version: params.engine_version,
                season_id: params.season_id,
                device_type: params.device_type,
                score: params.score,
                duration_ms: params.duration_ms,
                is_daily: params.is_daily,
                daily_date: params.daily_date,
                seed: params.seed,
                metadata_json: params.metadata_json,
                replay_sha256: params.replay_sha256,
                replay_blob: params.replay_blob,
                anticheat_status: params.anticheat_status,
                anticheat_reason: params.anticheat_reason,
                match_id: None,
                created_at: Utc::now(),
            };
            self.runs
                .lock()
                .map_err(|_| AppError::internal("runs lock poisoned"))?
                .insert(record.id, record.clone());
            Ok(record)
        })
    }

    fn upsert_best_score<'a>(
        &'a self,
        run: &'a GameRunRecord,
        sort_order: ModeSortOrder,
    ) -> RunsFuture<'a, bool> {
        Box::pin(async move {
            let mut guard = self
                .best_scores
                .lock()
                .map_err(|_| AppError::internal("best scores lock poisoned"))?;
            let key = (
                run.user_id,
                run.game_slug.clone(),
                run.mode_id.clone(),
                run.device_type,
            );
            let improved = match guard.get(&key).copied() {
                None => true,
                Some(prev) => match sort_order {
                    ModeSortOrder::Desc => run.score > prev,
                    ModeSortOrder::Asc => run.score < prev,
                },
            };
            if improved {
                guard.insert(key, run.score);
            }
            Ok(improved)
        })
    }

    fn get_run_by_id(&self, run_id: Uuid) -> RunsFuture<'_, Option<RunWithOwnerPrivacy>> {
        Box::pin(async move {
            let guard = self
                .runs
                .lock()
                .map_err(|_| AppError::internal("runs lock poisoned"))?;
            Ok(guard.get(&run_id).cloned().map(|run| RunWithOwnerPrivacy {
                run,
                owner_runs_public: true,
            }))
        })
    }

    fn record_playtime<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
    ) -> RunsFuture<'a, UserGameStatsRecord> {
        let slug = game_slug.to_owned();
        Box::pin(async move {
            Ok(UserGameStatsRecord {
                user_id,
                game_slug: slug,
                playtime_sec: delta_sec,
                sessions_count: 1,
                last_played_at: Utc::now(),
            })
        })
    }
}

struct InMemoryRunTokenStore {
    tokens: Mutex<HashMap<String, RunTokenPayload>>,
}

impl InMemoryRunTokenStore {
    fn new() -> Self {
        Self {
            tokens: Mutex::new(HashMap::new()),
        }
    }
}

impl RunTokenStore for InMemoryRunTokenStore {
    fn store_token<'a>(
        &'a self,
        token: &'a str,
        payload: &'a RunTokenPayload,
        _ttl_secs: u64,
    ) -> RunsFuture<'a, ()> {
        let token = token.to_owned();
        let payload = payload.clone();
        Box::pin(async move {
            self.tokens
                .lock()
                .map_err(|_| AppError::internal("token store poisoned"))?
                .insert(token, payload);
            Ok(())
        })
    }

    fn consume_token<'a>(&'a self, token: &'a str) -> RunsFuture<'a, Option<RunTokenPayload>> {
        let token = token.to_owned();
        Box::pin(async move {
            Ok(self
                .tokens
                .lock()
                .map_err(|_| AppError::internal("token store poisoned"))?
                .remove(&token))
        })
    }
}

struct NoopPlaytimeTracker;
impl PlaytimeTracker for NoopPlaytimeTracker {
    fn check_and_record<'a>(
        &'a self,
        _user_id: Uuid,
        _game_slug: &'a str,
        _delta_sec: i64,
        _now: DateTime<Utc>,
    ) -> RunsFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }
}

/// Deterministic test validator verifying Snake runs without needing a binary replay blob.
struct TestSnakeValidator;
impl GameValidator for TestSnakeValidator {
    fn slug(&self) -> &'static str {
        "snake"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        ValidationVerdict::verified(Some(input.claimed_score))
    }
}

struct RecordingSubscriber {
    events: Mutex<Vec<DomainEvent>>,
}

impl RecordingSubscriber {
    fn new() -> Self {
        Self {
            events: Mutex::new(Vec::new()),
        }
    }

    fn received(&self) -> Vec<DomainEvent> {
        self.events
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl DomainEventSubscriber for RecordingSubscriber {
    fn name(&self) -> &'static str {
        "recording-test-subscriber"
    }

    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a> {
        let cloned = event.clone();
        Box::pin(async move {
            self.events
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(cloned);
            Ok(())
        })
    }
}

struct CustomParityHook;
impl AchievementHook for CustomParityHook {
    fn achievement_id(&self) -> &'static str {
        "custom_even_score"
    }

    fn evaluate(
        &self,
        _def: &AchievementRecord,
        ctx: &AchievementEvalContext,
        _existing: Option<&UserAchievementRecord>,
    ) -> Option<HookOutcome> {
        if ctx.score > 0 && ctx.score % 2 == 0 && ctx.is_new_best {
            Some(HookOutcome {
                tier_unlocked: 1,
                progress_value: ctx.score,
            })
        } else {
            Some(HookOutcome {
                tier_unlocked: 0,
                progress_value: ctx.score.max(0),
            })
        }
    }
}

fn repo_games_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../games")
}

fn snake_game_record() -> Result<GameRecord, Box<dyn Error>> {
    let raw_text = std::fs::read_to_string(repo_games_dir().join("snake/game.json"))?;
    let config_json: Value = serde_json::from_str(&raw_text)?;
    Ok(GameRecord {
        slug: "snake".to_owned(),
        version: "1.0.0".to_owned(),
        engine_version: 1,
        category: "arcade".to_owned(),
        accent: "emerald".to_owned(),
        config_json,
        admin_overrides_json: json!({}),
        is_enabled: true,
        is_featured: false,
        sort_order: 10,
        current_season_id: 1,
        updated_at: Utc::now(),
    })
}

struct TestHarness {
    _static_dir: TempDir,
    router: axum::Router,
    verifier: Arc<MockTokenVerifier>,
    user_repo: Arc<InMemoryUserRepo>,
    progression_repo: Arc<InMemoryProgressionRepository>,
    ach_repo: Arc<InMemoryAchievementsRepository>,
    rarity_cache: Arc<InMemoryRarityCache>,
    event_bus: Arc<DomainEventBus>,
    events: Arc<RecordingSubscriber>,
    deduper: Arc<EvaluatedRunDeduper>,
}

async fn build_harness() -> Result<TestHarness, Box<dyn Error>> {
    let static_dir = TempDir::new()?;
    let cfg = AppConfig::for_test(static_dir.path().to_path_buf());
    let idwick = cfg.build_idwick_client()?;
    let pg = PgPoolOptions::new().connect_lazy(&cfg.database_url)?;
    let valkey = ValkeyClient::new(ValkeyConfig::default(), None, None, None);

    let verifier = Arc::new(MockTokenVerifier::new());
    let user_repo = Arc::new(InMemoryUserRepo::new());
    let snake = snake_game_record()?;
    let catalog_repo = Arc::new(InMemoryCatalogRepo::with_games(vec![snake.clone()]));
    let progression_repo = Arc::new(InMemoryProgressionRepository::new());
    let ach_repo = Arc::new(InMemoryAchievementsRepository::new());
    let rarity_cache = Arc::new(InMemoryRarityCache::new());
    let deduper = Arc::new(EvaluatedRunDeduper::new());

    let _summary = sync_achievements_from_games(&[snake], ach_repo.as_ref()).await?;

    let events = Arc::new(RecordingSubscriber::new());
    let event_bus = Arc::new(DomainEventBus::new());
    event_bus.subscribe(Arc::clone(&events) as Arc<dyn DomainEventSubscriber>);

    let auth_services = AuthServices {
        token_verifier: Arc::clone(&verifier) as Arc<dyn TokenVerifier>,
        user_repo: Arc::clone(&user_repo) as Arc<dyn UserRepository>,
        ws_ticket_store: Arc::new(NoopWsTicketStore),
        tma_exchanger: Arc::new(NoopTmaExchanger),
    };

    let runs_services = RunsServices {
        repo: Arc::new(InMemoryRunsRepo::new()),
        token_store: Arc::new(InMemoryRunTokenStore::new()),
        playtime_tracker: Arc::new(NoopPlaytimeTracker),
        anticheat: AnticheatEngine::with_registry_and_concurrency(
            ValidatorRegistry::from_inventory().with_override(Arc::new(TestSnakeValidator)),
            4,
        ),
    };

    let progression_services = ProgressionServices {
        repo: Arc::clone(&progression_repo) as Arc<dyn ProgressionRepository>,
        daily_xp_cap: Arc::new(InMemoryDailyXpCapStore::new()),
    };

    let lb_services = LeaderboardServices {
        store: Arc::new(InMemoryLeaderboardStore::new()),
        repo: Arc::new(InMemoryLeaderboardRepository::new()),
    };

    let ach_services = AchievementsServices {
        repo: Arc::clone(&ach_repo) as Arc<dyn AchievementsRepository>,
        rarity_cache: Arc::clone(&rarity_cache) as Arc<dyn RarityCache>,
        hooks: Arc::new(AchievementHookRegistry::new()),
        deduper: Arc::clone(&deduper),
    };

    let state = AppState::new(cfg, pg, valkey, idwick)
        .with_auth_services(auth_services)
        .with_catalog_repo(catalog_repo)
        .with_daily_services(DailyServices::in_memory())
        .with_progression_services(progression_services)
        .with_achievements_services(ach_services)
        .with_runs_services(runs_services)
        .with_leaderboard_services(lb_services)
        .with_event_bus(Arc::clone(&event_bus));

    // Also attach the real DomainEventSubscriber (deduplicated with submit_run!).
    event_bus.subscribe(Arc::new(AchievementsEventSubscriber::from_state(&state)));

    Ok(TestHarness {
        _static_dir: static_dir,
        router: build_router(state),
        verifier,
        user_repo,
        progression_repo,
        ach_repo,
        rarity_cache,
        event_bus,
        events,
        deduper,
    })
}

fn seed_user(
    harness: &TestHarness,
    token: &str,
    username: &str,
    eternal_xp: i64,
) -> Result<UserRecord, Box<dyn Error>> {
    let now = Utc::now();
    let user = UserRecord {
        id: Uuid::now_v7(),
        idwick_sub: format!("sub-{username}-{}", Uuid::now_v7().simple()),
        username: username.to_owned(),
        display_name: format!("Player {username}"),
        avatar_url: None,
        role: UserRole::User,
        is_banned: false,
        banned_until: None,
        chat_muted_until: None,
        leaderboard_banned: false,
        xp: eternal_xp,
        level: level_for_xp(eternal_xp),
        daily_streak: 0,
        daily_last_completed: None,
        streak_freezes_left: MONTHLY_FREEZE_ALLOWANCE,
        streak_freeze_reset_at: first_of_utc_month(now.date_naive()),
        profile_json: json!({}),
        anonymized_at: None,
        created_at: now,
        last_seen_at: now,
    };
    harness.verifier.insert(
        token,
        VerifiedIdentity {
            sub: user.idwick_sub.clone(),
            username: Some(user.username.clone()),
            display_name: Some(user.display_name.clone()),
            avatar_url: None,
            ..VerifiedIdentity::default()
        },
    )?;
    harness.user_repo.seed(user.clone())?;
    harness
        .progression_repo
        .seed_eternal_xp(user.id, eternal_xp)?;
    Ok(user)
}

async fn send_json(
    router: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> Result<(StatusCode, http::HeaderMap, axum::body::Bytes), Box<dyn Error>> {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = token {
        builder = builder.header(AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = if let Some(payload) = body {
        builder = builder.header(CONTENT_TYPE, "application/json");
        builder.body(Body::from(serde_json::to_vec(&payload)?))?
    } else {
        builder.body(Body::empty())?
    };

    let response = router.clone().oneshot(req).await?;
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await?.to_bytes();
    Ok((status, headers, bytes))
}

async fn start_and_submit_snake(
    router: &axum::Router,
    token: &str,
    mode_id: &str,
    score: i64,
    duration_ms: i32,
    metadata: Value,
) -> Result<SubmitRunResponse, Box<dyn Error>> {
    let (start_status, _, start_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/runs/start",
        Some(token),
        Some(json!({
            "game_slug": "snake",
            "mode_id": mode_id,
            "device_type": "desktop",
            "is_daily": false
        })),
    )
    .await?;
    assert_eq!(start_status, StatusCode::OK);
    let started: StartRunResponse = serde_json::from_slice(&start_bytes)?;

    let (submit_status, _, submit_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/runs/submit",
        Some(token),
        Some(json!({
            "run_token": started.run_token,
            "score": score,
            "duration_ms": duration_ms,
            "metadata": metadata
        })),
    )
    .await?;
    assert_eq!(submit_status, StatusCode::OK);
    let submitted: SubmitRunResponse = serde_json::from_slice(&submit_bytes)?;
    Ok(submitted)
}

// ---------------------------------------------------------------------------
// Unit & Contract Tests
// ---------------------------------------------------------------------------

#[test]
fn openapi_spec_exposes_achievements_and_notifications_endpoints() -> Result<(), Box<dyn Error>> {
    let spec = serde_json::to_value(build_openapi())?;
    let paths = spec
        .get("paths")
        .and_then(Value::as_object)
        .ok_or("missing paths in OpenAPI")?;

    assert!(paths.contains_key("/api/v1/achievements"));
    assert!(paths.contains_key("/api/v1/notifications"));
    assert!(paths.contains_key("/api/v1/notifications/read"));

    let submit_props = spec
        .pointer("/components/schemas/SubmitRunResponse/properties")
        .and_then(Value::as_object)
        .ok_or("missing SubmitRunResponse schema")?;
    assert!(submit_props.contains_key("unlocked_achievements"));

    let ach_props = spec
        .pointer("/components/schemas/AchievementItemDto/properties")
        .and_then(Value::as_object)
        .ok_or("missing AchievementItemDto schema")?;
    assert!(ach_props.contains_key("is_hidden"));
    assert!(ach_props.contains_key("rarity_percent"));
    assert!(ach_props.contains_key("rule"));
    Ok(())
}

#[tokio::test]
async fn sync_achievements_from_dir_loads_platform_and_snake_definitions()
-> Result<(), Box<dyn Error>> {
    let repo = InMemoryAchievementsRepository::new();
    let summary = sync_achievements_from_dir(&repo_games_dir(), &repo).await?;

    let builtins = platform_builtin_achievements();
    assert!(builtins.len() >= 4);
    assert!(builtins.iter().any(|a| a.kind == AchievementKind::OneShot));
    assert!(builtins.iter().any(|a| a.kind == AchievementKind::Tiered));
    assert!(builtins.iter().any(|a| a.kind == AchievementKind::Secret));

    assert_eq!(summary.platform_count, builtins.len());
    assert!(summary.game_count >= 3);
    assert_eq!(summary.total, summary.platform_count + summary.game_count);

    let snake_defs = repo.list_definitions(Some("snake")).await?;
    assert_eq!(snake_defs.len(), 3);
    assert!(snake_defs.iter().any(|d| d.id == "snake_first_century"));
    assert!(snake_defs.iter().any(|d| d.id == "snake_apple_hunter"));
    assert!(
        snake_defs
            .iter()
            .any(|d| { d.id == "snake_hyper_reflex" && d.kind == AchievementKind::Secret })
    );

    // Re-syncing is idempotent.
    let second = sync_achievements_from_dir(&repo_games_dir(), &repo).await?;
    assert_eq!(second.total, summary.total);
    let all_defs = repo.list_definitions(None).await?;
    assert_eq!(all_defs.len(), summary.total);
    Ok(())
}

#[test]
fn evaluator_supports_declarative_rules_lower_better_tiers_and_custom_rust_hook()
-> Result<(), Box<dyn Error>> {
    let now = Utc
        .with_ymd_and_hms(2026, 4, 15, 0, 15, 0)
        .single()
        .ok_or("bad date")?;
    let user_id = Uuid::now_v7();
    let base_ctx = AchievementEvalContext {
        run_id: Uuid::now_v7(),
        user_id,
        game_slug: "tetris".to_owned(),
        mode_id: "sprint".to_owned(),
        season_id: 1,
        score: 85_000,
        duration_ms: 85_000,
        is_daily: true,
        daily_date: Some(now.date_naive()),
        is_new_best: true,
        metadata: json!({ "lines": 40, "nested": { "max_tile": 2048 } }),
        occurred_at: now,
        user_total_runs: 10,
        user_total_xp: 600,
        user_daily_streak: 7,
    };

    // Lower-is-better tiered rule (<= 120_000 / 90_000 / 60_000): 85_000 unlocks Tier 1 + Tier 2!
    let sprint_def = AchievementRecord {
        id: "tetris_sprint_master".to_owned(),
        game_slug: Some("tetris".to_owned()),
        kind: AchievementKind::Tiered,
        tiers_json: json!([
            { "tier": 1, "target": 120_000, "xpReward": 100 },
            { "tier": 2, "target": 90_000, "xpReward": 200 },
            { "tier": 3, "target": 60_000, "xpReward": 400 }
        ]),
        xp_reward: 100,
        icon: "Timer".to_owned(),
        rule_json: json!({ "modeId": "sprint", "metric": "score", "op": "lte" }),
        locales_json: json!({}),
        updated_at: now,
    };

    let empty_hooks = AchievementHookRegistry::new();
    let delta = evaluate_achievement(&sprint_def, &base_ctx, None, &empty_hooks)
        .ok_or("expected sprint tier 2 unlock")?;
    assert!(delta.newly_unlocked);
    assert_eq!(delta.new_tier, 2);
    assert_eq!(delta.xp_reward, 300); // Tier 1 (100) + Tier 2 (200)
    assert_eq!(delta.new_progress, 85_000);

    // Nested metadata metric + named `eq` operator.
    let tile_def = AchievementRecord {
        id: "nested_2048".to_owned(),
        game_slug: Some("tetris".to_owned()),
        kind: AchievementKind::OneShot,
        tiers_json: json!([]),
        xp_reward: 120,
        icon: "Crown".to_owned(),
        rule_json: json!({ "metric": "metadata.nested.max_tile", "op": "eq", "target": 2048 }),
        locales_json: json!({}),
        updated_at: now,
    };
    let tile_delta = evaluate_achievement(&tile_def, &base_ctx, None, &empty_hooks)
        .ok_or("expected nested metadata unlock")?;
    assert!(tile_delta.newly_unlocked);
    assert_eq!(tile_delta.xp_reward, 120);

    // Optional Rust hook overrides declarative rule.
    let hook_def = AchievementRecord {
        id: "custom_even_score".to_owned(),
        game_slug: None,
        kind: AchievementKind::OneShot,
        tiers_json: json!([]),
        xp_reward: 90,
        icon: "Wand2".to_owned(),
        rule_json: json!({ "metric": "score", "op": "gt", "target": 999_999 }),
        locales_json: json!({}),
        updated_at: now,
    };
    let hooks = AchievementHookRegistry::new().with_hook(Arc::new(CustomParityHook));
    let hook_delta = evaluate_achievement(&hook_def, &base_ctx, None, &hooks)
        .ok_or("expected custom hook unlock")?;
    assert!(hook_delta.newly_unlocked);
    assert_eq!(hook_delta.new_tier, 1);
    assert_eq!(hook_delta.xp_reward, 90);
    Ok(())
}

// ---------------------------------------------------------------------------
// Router & Engine End-to-End Tests
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn tiered_achievements_track_progress_and_upgrade_without_duplicate_grants()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness().await?;
    let alice = seed_user(&harness, "tok-alice", "alice", 0)?;

    // Run 1: 10 apples (below Tier 1 = 15), score 50 (< 100) -> unlocks platform_first_verified_run
    // (and possibly platform_midnight_runner if executed between 00:00-04:00 UTC), but no snake achievements.
    let r1 = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        50,
        10_000,
        json!({ "apples": 10 }),
    )
    .await?;
    let midnight_bonus: i64 = r1
        .unlocked_achievements
        .iter()
        .find(|a| a.achievement_id == "platform_midnight_runner")
        .map_or(0, |a| i64::from(a.xp_reward));
    let first_run = r1
        .unlocked_achievements
        .iter()
        .find(|a| a.achievement_id == "platform_first_verified_run")
        .ok_or("expected platform_first_verified_run unlock")?;
    assert_eq!(
        first_run.unlock_item_id.as_deref(),
        Some("ach_arcade_rookie")
    );
    assert!(
        !r1.unlocked_achievements
            .iter()
            .any(|a| a.achievement_id.starts_with("snake_")),
        "no snake achievements should unlock on run 1"
    );
    assert!(r1.new_unlocks.contains(&"ach_arcade_rookie".to_owned()));

    let rows_after_1 = harness.ach_repo.list_user_achievements(alice.id).await?;
    let hunter_1 = rows_after_1
        .iter()
        .find(|r| r.achievement_id == "snake_apple_hunter")
        .ok_or("expected snake_apple_hunter progress row")?;
    assert_eq!(hunter_1.tier_unlocked, 0);
    assert_eq!(hunter_1.progress_value, 10);
    assert!(hunter_1.unlocked_at.is_none());

    // Run 2: 18 apples + score 150 -> unlocks snake_first_century (50 XP) + snake_apple_hunter Tier 1 (75 XP).
    let r2 = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        150,
        10_000,
        json!({ "apples": 18 }),
    )
    .await?;
    assert_eq!(r2.unlocked_achievements.len(), 2);
    assert!(r2.unlocked_achievements.iter().any(|a| {
        a.achievement_id == "snake_first_century" && a.tier == 1 && a.xp_reward == 50
    }));
    assert!(
        r2.unlocked_achievements.iter().any(|a| {
            a.achievement_id == "snake_apple_hunter" && a.tier == 1 && a.xp_reward == 75
        })
    );
    let (xp_after_r2, _) = harness.progression_repo.get_eternal(alice.id)?;
    assert_eq!(xp_after_r2, 50 + 50 + 75 + midnight_bonus);

    // Run 3: 25 apples (still Tier 1 < 40) -> progress updates to 25, ZERO duplicate unlocks or XP!
    let r3 = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        180,
        10_000,
        json!({ "apples": 25 }),
    )
    .await?;
    assert_eq!(r3.unlocked_achievements.len(), 0);
    let (xp_after_r3, _) = harness.progression_repo.get_eternal(alice.id)?;
    assert_eq!(xp_after_r3, xp_after_r2);

    // Run 4 & 5: upgrade Tier 1 -> Tier 2 (+150 XP) -> Tier 3 (+300 XP).
    let r4 = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        250,
        10_000,
        json!({ "apples": 45 }),
    )
    .await?;
    assert_eq!(r4.unlocked_achievements.len(), 1);
    assert_eq!(
        r4.unlocked_achievements[0].achievement_id,
        "snake_apple_hunter"
    );
    assert_eq!(r4.unlocked_achievements[0].tier, 2);
    assert_eq!(r4.unlocked_achievements[0].xp_reward, 150);

    let r5 = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        300,
        10_000,
        json!({ "apples": 90 }),
    )
    .await?;
    assert_eq!(r5.unlocked_achievements.len(), 1);
    assert_eq!(r5.unlocked_achievements[0].tier, 3);
    assert_eq!(r5.unlocked_achievements[0].xp_reward, 300);

    let unlocked_event_count = harness
        .events
        .received()
        .iter()
        .filter(|e| matches!(e, DomainEvent::AchievementUnlocked { user_id, .. } if *user_id == alice.id))
        .count();
    let midnight_events = usize::from(midnight_bonus > 0);
    assert_eq!(unlocked_event_count, 5 + midnight_events);
    Ok(())
}

async fn fetch_snake_achievement(
    router: &axum::Router,
    token: Option<&str>,
    achievement_id: &str,
) -> Result<
    (
        http::HeaderMap,
        gamehub_api::modules::achievements::AchievementItemDto,
    ),
    Box<dyn Error>,
> {
    let (status, headers, bytes) = send_json(
        router,
        Method::GET,
        "/api/v1/achievements?game_slug=snake",
        token,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let list: AchievementsListResponse = serde_json::from_slice(&bytes)?;
    let item = list
        .items
        .into_iter()
        .find(|i| i.id == achievement_id)
        .ok_or_else(|| format!("missing {achievement_id}"))?;
    Ok((headers, item))
}

#[tokio::test]
async fn secret_achievements_are_masked_for_guests_and_locked_users_and_revealed_after_unlock()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness().await?;
    let _alice = seed_user(&harness, "tok-alice", "alice", 0)?;
    let _bob = seed_user(&harness, "tok-bob", "bob", 0)?;

    // 1. Guest sees secret achievements strictly masked + public Cache-Control.
    let (headers, secret_guest) =
        fetch_snake_achievement(&harness.router, None, "snake_hyper_reflex").await?;
    assert_eq!(
        headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=30, stale-while-revalidate=60")
    );
    assert!(secret_guest.is_secret && secret_guest.is_hidden && !secret_guest.unlocked);
    assert_eq!(secret_guest.locales.en.title, "Secret achievement");
    assert_eq!(secret_guest.locales.ru.title, "Секретное достижение");
    assert_eq!(secret_guest.locales.en.description, "");
    assert_eq!(secret_guest.locales.ru.description, "");
    assert!(secret_guest.rule.is_none());
    assert_eq!(secret_guest.progress_value, 0);

    // 2. Wrap-mode 600 points does NOT unlock classic-only snake_hyper_reflex; stays masked for Alice.
    let wrap_res = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "wrap",
        600,
        10_000,
        json!({ "apples": 5 }),
    )
    .await?;
    assert!(
        !wrap_res
            .unlocked_achievements
            .iter()
            .any(|a| a.achievement_id == "snake_hyper_reflex")
    );

    let (alice_headers, secret_before) =
        fetch_snake_achievement(&harness.router, Some("tok-alice"), "snake_hyper_reflex").await?;
    assert_eq!(
        alice_headers
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("private, no-store")
    );
    assert!(secret_before.is_hidden && secret_before.rule.is_none());
    assert_eq!(secret_before.locales.en.description, "");

    // 3. Classic-mode 550 points unlocks snake_hyper_reflex -> revealed for Alice, still hidden for Bob!
    let classic_res = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        550,
        10_000,
        json!({ "apples": 10 }),
    )
    .await?;
    assert!(
        classic_res
            .unlocked_achievements
            .iter()
            .any(|a| a.achievement_id == "snake_hyper_reflex" && a.xp_reward == 200)
    );

    let (_, secret_revealed) =
        fetch_snake_achievement(&harness.router, Some("tok-alice"), "snake_hyper_reflex").await?;
    assert!(!secret_revealed.is_hidden && secret_revealed.unlocked);
    assert_eq!(secret_revealed.locales.en.title, "Hyper Reflex");
    assert!(secret_revealed.locales.en.description.contains("500+"));
    assert!(secret_revealed.rule.is_some());

    let (_, secret_bob) =
        fetch_snake_achievement(&harness.router, Some("tok-bob"), "snake_hyper_reflex").await?;
    assert!(secret_bob.is_hidden && secret_bob.rule.is_none());
    assert_eq!(secret_bob.locales.en.title, "Secret achievement");
    Ok(())
}

#[tokio::test]
async fn rarity_percent_calculation_and_cache_hits() -> Result<(), Box<dyn Error>> {
    assert!((compute_rarity_percent(0, 0) - 0.0).abs() < f64::EPSILON);
    assert!((compute_rarity_percent(1, 4) - 25.0).abs() < f64::EPSILON);
    assert!((compute_rarity_percent(1, 3) - 33.33).abs() < 0.001);
    assert!((compute_rarity_percent(50, 10) - 100.0).abs() < f64::EPSILON);

    let harness = build_harness().await?;
    let _alice = seed_user(&harness, "tok-alice", "alice", 0)?;
    let _bob = seed_user(&harness, "tok-bob", "bob", 0)?;
    harness.ach_repo.set_total_users(4)?;

    // Alice unlocks platform_first_verified_run + snake_first_century (1/4 = 25%).
    let _ = start_and_submit_snake(
        &harness.router,
        "tok-alice",
        "classic",
        120,
        10_000,
        json!({ "apples": 5 }),
    )
    .await?;
    // Bob unlocks platform_first_verified_run (2/4 = 50%), NOT snake_first_century.
    let _ = start_and_submit_snake(
        &harness.router,
        "tok-bob",
        "classic",
        40,
        10_000,
        json!({ "apples": 2 }),
    )
    .await?;

    // First GET -> cache miss, computes from repo (1 call).
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/achievements",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let first: AchievementsListResponse = serde_json::from_slice(&bytes)?;
    let first_run_item = first
        .items
        .iter()
        .find(|i| i.id == "platform_first_verified_run")
        .ok_or("missing platform_first_verified_run")?;
    let century_item = first
        .items
        .iter()
        .find(|i| i.id == "snake_first_century")
        .ok_or("missing snake_first_century")?;
    assert!((first_run_item.rarity_percent - 50.0).abs() < 0.01);
    assert!((century_item.rarity_percent - 25.0).abs() < 0.01);
    assert_eq!(harness.ach_repo.rarity_compute_calls()?, 1);
    assert_eq!(harness.rarity_cache.misses(), 1);
    assert_eq!(harness.rarity_cache.hits(), 0);

    // Second GET -> cache HIT (still 1 repo compute call!).
    let (status2, _, _) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/achievements",
        None,
        None,
    )
    .await?;
    assert_eq!(status2, StatusCode::OK);
    assert_eq!(harness.ach_repo.rarity_compute_calls()?, 1);
    assert_eq!(harness.rarity_cache.hits(), 1);

    // Invalidation forces fresh repo compute.
    harness.rarity_cache.invalidate().await?;
    let (status3, _, _) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/achievements",
        None,
        None,
    )
    .await?;
    assert_eq!(status3, StatusCode::OK);
    assert_eq!(harness.ach_repo.rarity_compute_calls()?, 2);
    Ok(())
}

async fn verify_notifications_read_flow(
    router: &axum::Router,
    token: &str,
) -> Result<(), Box<dyn Error>> {
    let (status, _, bytes) = send_json(
        router,
        Method::GET,
        "/api/v1/notifications",
        Some(token),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let notif_list: NotificationsListResponse = serde_json::from_slice(&bytes)?;
    assert!(notif_list.unread_count >= 4);
    assert!(
        notif_list
            .items
            .iter()
            .all(|n| n.kind == NotificationKind::Achievement && n.read_at.is_none())
    );

    let (bad_status, _, bad_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/notifications/read",
        Some(token),
        Some(json!({})),
    )
    .await?;
    assert_eq!(bad_status, StatusCode::UNPROCESSABLE_ENTITY);
    let err_env: ErrorEnvelope = serde_json::from_slice(&bad_bytes)?;
    assert_eq!(err_env.error.code, "validation_failed");

    let first_id = notif_list.items[0].id;
    let (read_one_status, _, read_one_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/notifications/read",
        Some(token),
        Some(json!({ "ids": [first_id] })),
    )
    .await?;
    assert_eq!(read_one_status, StatusCode::OK);
    let read_one: MarkNotificationsReadResponse = serde_json::from_slice(&read_one_bytes)?;
    assert_eq!(read_one.marked_read, 1);
    assert_eq!(read_one.unread_count, notif_list.unread_count - 1);

    let (read_all_status, _, read_all_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/notifications/read",
        Some(token),
        Some(json!({ "all": true })),
    )
    .await?;
    assert_eq!(read_all_status, StatusCode::OK);
    let read_all: MarkNotificationsReadResponse = serde_json::from_slice(&read_all_bytes)?;
    assert_eq!(read_all.unread_count, 0);
    assert!(read_all.marked_read >= 3);

    let (unread_status, _, unread_bytes) = send_json(
        router,
        Method::GET,
        "/api/v1/notifications?unread_only=true",
        Some(token),
        None,
    )
    .await?;
    assert_eq!(unread_status, StatusCode::OK);
    let unread_after: NotificationsListResponse = serde_json::from_slice(&unread_bytes)?;
    assert_eq!(unread_after.unread_count, 0);
    assert_eq!(unread_after.items.len(), 0);
    Ok(())
}

#[tokio::test]
async fn notifications_api_and_domain_event_subscriber_work_end_to_end()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness().await?;
    let alice = seed_user(&harness, "tok-alice", "alice", 0)?;

    harness.ach_repo.set_user_stats(
        alice.id,
        UserEvalStats {
            total_runs: 100,
            total_xp: 600,
            daily_streak: 7,
        },
    )?;

    let direct_run_id = Uuid::now_v7();
    harness
        .event_bus
        .publish(DomainEvent::RunVerified {
            run_id: direct_run_id,
            user_id: alice.id,
            game_slug: "snake".to_owned(),
            mode_id: "classic".to_owned(),
            season_id: 1,
            score: 120,
            duration_ms: 20_000,
            is_daily: true,
            daily_date: Some(Utc::now().date_naive()),
            is_new_best: true,
            metadata: json!({ "apples": 5 }),
        })
        .await;

    let unlocks = harness.ach_repo.list_user_unlocks(alice.id).await?;
    for expected in [
        "ach_arcade_rookie",
        "ach_veteran_frame",
        "ach_streak_master",
    ] {
        assert!(
            unlocks
                .iter()
                .any(|u| u.item_id == expected && u.source == UnlockSource::Achievement)
        );
    }

    verify_notifications_read_flow(&harness.router, "tok-alice").await?;
    assert!(!harness.deduper.mark_if_new(direct_run_id));
    Ok(())
}

// ---------------------------------------------------------------------------
// Live PostgreSQL 18 + Valkey 9 Integration Test
// ---------------------------------------------------------------------------

async fn seed_live_users_and_run(pg: &sqlx::PgPool) -> Result<(Uuid, Uuid), Box<dyn Error>> {
    let user_a = Uuid::now_v7();
    let user_b = Uuid::now_v7();
    let suffix = &Uuid::now_v7().simple().to_string()[..8];
    for (uid, name) in [
        (user_a, format!("ach_a_{suffix}")),
        (user_b, format!("ach_b_{suffix}")),
    ] {
        sqlx::query(
            "INSERT INTO users (id, idwick_sub, username, display_name)
             VALUES ($1, $2, $3, $4)",
        )
        .bind(uid)
        .bind(format!("sub-{name}"))
        .bind(&name)
        .bind(&name)
        .execute(pg)
        .await?;
    }

    let run_id: Uuid = sqlx::query_scalar(
        "INSERT INTO game_runs (
             user_id, game_slug, mode_id, engine_version, season_id,
             device_type, score, duration_ms, is_daily, seed, metadata_json, anticheat_status
         )
         VALUES ($1, 'snake', 'classic', 1, 1, 'desktop', 550, 25000, false, 'seed-live', $2, 'verified')
         RETURNING id",
    )
    .bind(user_a)
    .bind(json!({ "apples": 45 }))
    .fetch_one(pg)
    .await?;

    Ok((user_a, run_id))
}

async fn verify_live_valkey_rarity_and_http(
    pg: &sqlx::PgPool,
    valkey: &ValkeyClient,
    db_url: &str,
    valkey_url: &str,
) -> Result<(), Box<dyn Error>> {
    let _: i64 = valkey.del(RARITY_CACHE_KEY).await?;
    let static_dir = TempDir::new()?;
    let static_path = static_dir.path().to_string_lossy().into_owned();
    let cfg = AppConfig::from_lookup(|key| match key {
        "STATIC_DIR" => Some(static_path.clone()),
        "DATABASE_URL" => Some(db_url.to_owned()),
        "VALKEY_URL" => Some(valkey_url.to_owned()),
        _ => None,
    })?;
    let idwick = cfg.build_idwick_client()?;
    let state = AppState::new(cfg, pg.clone(), valkey.clone(), idwick);
    let router = build_router(state);

    let (status, _, bytes) = send_json(
        &router,
        Method::GET,
        "/api/v1/achievements?game_slug=snake",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let list: AchievementsListResponse = serde_json::from_slice(&bytes)?;
    let century = list
        .items
        .iter()
        .find(|i| i.id == "snake_first_century")
        .ok_or("missing snake_first_century")?;
    assert!(century.rarity_percent > 0.0);

    let secret = list
        .items
        .iter()
        .find(|i| i.id == "snake_hyper_reflex")
        .ok_or("missing snake_hyper_reflex")?;
    assert!(secret.is_hidden && secret.rule.is_none());

    let ttl: i64 = valkey.ttl(RARITY_CACHE_KEY).await?;
    assert!(ttl > 0 && ttl <= RARITY_CACHE_TTL_SECS);
    let cached_val: Option<String> = valkey.hget(RARITY_CACHE_KEY, "snake_first_century").await?;
    assert!(cached_val.is_some());

    let valkey_cache = ValkeyRarityCache::new(valkey.clone());
    let cached_map = valkey_cache
        .get_all()
        .await?
        .ok_or("expected Valkey rarity cache hit")?;
    assert!(cached_map.contains_key("snake_first_century"));
    let _: i64 = valkey.del(RARITY_CACHE_KEY).await?;
    Ok(())
}

#[tokio::test]
async fn live_pg18_and_valkey9_achievements_rarity_cache_unlocks_and_notifications()
-> Result<(), Box<dyn Error>> {
    let Ok(db_url) = std::env::var("TEST_DATABASE_URL") else {
        return Ok(());
    };
    let Ok(valkey_url) = std::env::var("TEST_VALKEY_URL") else {
        return Ok(());
    };

    let pg = PgPoolOptions::new()
        .max_connections(5)
        .connect(&db_url)
        .await?;
    run_migrations(&pg).await?;

    let fred_url = valkey_url
        .strip_prefix("valkey://")
        .map_or_else(|| valkey_url.clone(), |rest| format!("redis://{rest}"));
    let valkey = ValkeyClient::new(ValkeyConfig::from_url(&fred_url)?, None, None, None);
    let _task = valkey.init().await?;

    let catalog_repo = PgCatalogRepository::new(pg.clone());
    let _cat_summary = sync_manifests_from_dir(&repo_games_dir(), &catalog_repo).await?;
    let pg_ach_repo = Arc::new(PgAchievementsRepository::new(pg.clone()));
    let sync_summary = sync_achievements_from_dir(&repo_games_dir(), pg_ach_repo.as_ref()).await?;
    assert!(sync_summary.total >= 8);

    let (user_a, run_id) = seed_live_users_and_run(&pg).await?;
    let event_bus = Arc::new(DomainEventBus::new());
    let deps = AchievementEvaluatorDeps {
        repo: Arc::clone(&pg_ach_repo) as Arc<dyn AchievementsRepository>,
        hooks: Arc::new(AchievementHookRegistry::new()),
        progression_repo: Arc::new(PgProgressionRepository::new(pg.clone())),
        leaderboard_store: None,
        event_bus,
        deduper: Arc::new(EvaluatedRunDeduper::new()),
    };

    let summary = evaluate_run_achievements(
        &deps,
        RunAchievementInput {
            run_id,
            user_id: user_a,
            game_slug: "snake".to_owned(),
            mode_id: "classic".to_owned(),
            season_id: 1,
            score: 550,
            duration_ms: 25_000,
            is_daily: false,
            daily_date: None,
            is_new_best: true,
            metadata: json!({ "apples": 45 }),
            occurred_at: Utc::now(),
            leaderboard_banned: false,
            override_total_runs: None,
            override_total_xp: None,
            override_daily_streak: None,
        },
    )
    .await?;

    assert_eq!(summary.total_xp_awarded, 525);
    assert!(
        summary
            .unlocked
            .iter()
            .any(|a| a.achievement_id == "snake_hyper_reflex")
    );
    assert!(
        summary
            .unlocked
            .iter()
            .any(|a| a.achievement_id == "snake_apple_hunter" && a.tier == 2)
    );

    let unlocks = pg_ach_repo.list_user_unlocks(user_a).await?;
    assert!(
        unlocks
            .iter()
            .any(|u| u.item_id == "ach_arcade_rookie" && u.source == UnlockSource::Achievement)
    );

    let notif_page = pg_ach_repo.list_notifications(user_a, 50, false).await?;
    assert!(notif_page.unread_count >= 4);
    let (marked, remaining) = pg_ach_repo
        .mark_notifications_read(user_a, Some(&[notif_page.items[0].id]), false)
        .await?;
    assert_eq!(marked, 1);
    assert_eq!(remaining, notif_page.unread_count - 1);
    let (_, remaining_all) = pg_ach_repo
        .mark_notifications_read(user_a, None, true)
        .await?;
    assert_eq!(remaining_all, 0);

    verify_live_valkey_rarity_and_http(&pg, &valkey, &db_url, &valkey_url).await?;

    let _ = valkey.quit().await;
    Ok(())
}
