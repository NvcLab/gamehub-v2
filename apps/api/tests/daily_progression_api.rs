use std::collections::{HashMap, HashSet};
use std::error::Error;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Body;
use chrono::{DateTime, Duration, NaiveDate, Utc};
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::prelude::KeysInterface;
use fred::types::config::Config as ValkeyConfig;
use http::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE};
use http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use idwick_sdk::SecretString;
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
use gamehub_api::core::models::{GameRecord, UserRecord, UserRole, platform_setting_keys};
use gamehub_api::core::models_runs::{
    AnticheatStatus, DeviceType, GameRunRecord, UserGameStatsRecord,
};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::achievements::{
    AchievementEvalContext, AchievementHookRegistry, AchievementsRepository,
    InMemoryAchievementsRepository, evaluate_achievement, sync_achievements_from_dir,
};
use gamehub_api::modules::anticheat::{AnticheatEngine, ValidatorRegistry};
use gamehub_api::modules::catalog::{
    CatalogFuture, CatalogRepository, ModeSortOrder, ParsedGameManifest, PgCatalogRepository,
    SyncSummary, sync_manifests_from_dir,
};
use gamehub_api::modules::daily::{
    DailyArchiveResponse, DailyRepository, DailyServices, DailyTodayResponse,
    InMemoryDailyRepository, MONTHLY_FREEZE_ALLOWANCE, NewDailyChallenge, PgDailyRepository,
    UserStreakState, apply_daily_completion, derive_daily_seed, effective_streak_summary,
    first_of_utc_month,
};
use gamehub_api::modules::leaderboards::{
    InMemoryLeaderboardRepository, InMemoryLeaderboardStore, LeaderboardRepository,
    LeaderboardServices, LeaderboardStore, LeaderboardUserProfile, PgLeaderboardRepository,
    ValkeyLeaderboardStore, platform_season_xp_key,
};
use gamehub_api::modules::progression::{
    DAILY_XP_CAP_TTL_SECS, DAILY_XP_FULL_CAP, DAILY_XP_HARD_CAP, DailyXpCapStore,
    InMemoryDailyXpCapStore, InMemoryProgressionRepository, MIN_XP_DURATION_MS,
    PgProgressionRepository, ProgressionRepository, ProgressionServices, RunXpInput,
    SeasonLeaderboardResponse, ValkeyDailyXpCapStore, XpEventConfig, apply_daily_soft_cap,
    calculate_raw_run_xp, cosmetic_milestones_between, daily_xp_cap_key, level_for_xp,
    xp_for_level,
};
use gamehub_api::modules::runs::{
    InsertRunParams, PgRunsRepository, PlaytimeTracker, RunTokenPayload, RunTokenStore,
    RunWithOwnerPrivacy, RunsFuture, RunsRepository, RunsServices, StartRunResponse,
    SubmitRunResponse, ValkeyPlaytimeTracker, ValkeyRunTokenStore, score_beats_existing,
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
            let user = guard
                .values_mut()
                .find(|u| u.id == user_id)
                .ok_or_else(|| AppError::not_found("User not found"))?;
            user.profile_json = patch;
            Ok(user.clone())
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
        _init_data: &'a str,
        _internal_api_key: &'a SecretString,
    ) -> AuthFuture<'a, TmaExchangeResult> {
        Box::pin(async { Err(AppError::service_unavailable("unused in tests")) })
    }
}

struct InMemoryCatalogRepo {
    games: Mutex<HashMap<String, GameRecord>>,
    settings: Mutex<HashMap<String, Value>>,
}

impl InMemoryCatalogRepo {
    fn new() -> Self {
        let mut settings = HashMap::new();
        settings.insert(
            platform_setting_keys::CURRENT_GLOBAL_SEASON.to_owned(),
            json!({ "id": 1, "name": "Season 1" }),
        );
        settings.insert(
            platform_setting_keys::XP_EVENT_CONFIG.to_owned(),
            json!({ "multiplier": 1.0, "active": false, "ends_at": null }),
        );
        Self {
            games: Mutex::new(HashMap::new()),
            settings: Mutex::new(settings),
        }
    }

    fn insert_game(&self, game: GameRecord) -> Result<(), String> {
        self.games
            .lock()
            .map_err(|_| "catalog mutex poisoned".to_owned())?
            .insert(game.slug.clone(), game);
        Ok(())
    }

    fn set_setting(&self, key: &str, value: Value) -> Result<(), String> {
        self.settings
            .lock()
            .map_err(|_| "settings mutex poisoned".to_owned())?
            .insert(key.to_owned(), value);
        Ok(())
    }
}

impl CatalogRepository for InMemoryCatalogRepo {
    fn sync_manifests<'a>(
        &'a self,
        manifests: &'a [ParsedGameManifest],
    ) -> CatalogFuture<'a, SyncSummary> {
        let items = manifests.to_vec();
        Box::pin(async move {
            let mut guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("catalog poisoned"))?;
            let now = Utc::now();
            let mut summary = SyncSummary::default();
            for item in items {
                let existed = guard.contains_key(&item.slug);
                guard.insert(
                    item.slug.clone(),
                    GameRecord {
                        slug: item.slug,
                        version: item.version,
                        engine_version: item.engine_version,
                        category: item.category,
                        accent: item.accent,
                        is_enabled: item.default_enabled,
                        is_featured: false,
                        sort_order: item.sort_order,
                        current_season_id: 1,
                        config_json: item.raw_json,
                        admin_overrides_json: json!({}),
                        updated_at: now,
                    },
                );
                if existed {
                    summary.updated += 1;
                } else {
                    summary.inserted += 1;
                }
                summary.total += 1;
            }
            Ok(summary)
        })
    }

    fn list_enabled_games(&self) -> CatalogFuture<'_, Vec<GameRecord>> {
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("catalog poisoned"))?;
            let mut items: Vec<GameRecord> =
                guard.values().filter(|g| g.is_enabled).cloned().collect();
            items.sort_by(|a, b| a.slug.cmp(&b.slug));
            Ok(items)
        })
    }

    fn get_enabled_game<'a>(&'a self, slug: &'a str) -> CatalogFuture<'a, Option<GameRecord>> {
        let slug = slug.to_owned();
        Box::pin(async move {
            let guard = self
                .games
                .lock()
                .map_err(|_| AppError::internal("catalog poisoned"))?;
            Ok(guard.get(&slug).filter(|g| g.is_enabled).cloned())
        })
    }

    fn get_platform_settings(&self) -> CatalogFuture<'_, HashMap<String, Value>> {
        Box::pin(async move {
            let guard = self
                .settings
                .lock()
                .map_err(|_| AppError::internal("settings poisoned"))?;
            Ok(guard.clone())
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

type BestKey = (Uuid, String, String, i32, DeviceType);

struct InMemoryRunsRepo {
    runs: Mutex<HashMap<Uuid, GameRunRecord>>,
    best_scores: Mutex<HashMap<BestKey, (i64, Uuid)>>,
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
                .map_err(|_| AppError::internal("runs repo poisoned"))?
                .insert(record.id, record.clone());
            Ok(record)
        })
    }

    fn upsert_best_score<'a>(
        &'a self,
        run: &'a GameRunRecord,
        sort_order: ModeSortOrder,
    ) -> RunsFuture<'a, bool> {
        let key = (
            run.user_id,
            run.game_slug.clone(),
            run.mode_id.clone(),
            run.season_id,
            run.device_type,
        );
        let candidate = run.score;
        let run_id = run.id;
        Box::pin(async move {
            let mut guard = self
                .best_scores
                .lock()
                .map_err(|_| AppError::internal("best_scores poisoned"))?;
            let existing = guard.get(&key).map(|(score, _)| *score);
            if score_beats_existing(candidate, existing, sort_order) {
                guard.insert(key, (candidate, run_id));
                Ok(true)
            } else {
                Ok(false)
            }
        })
    }

    fn get_run_by_id(&self, run_id: Uuid) -> RunsFuture<'_, Option<RunWithOwnerPrivacy>> {
        Box::pin(async move {
            let run = self
                .runs
                .lock()
                .map_err(|_| AppError::internal("runs repo poisoned"))?
                .get(&run_id)
                .cloned();
            Ok(run.map(|r| RunWithOwnerPrivacy {
                run: r,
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

struct RecordingEventSubscriber {
    events: Mutex<Vec<DomainEvent>>,
}

impl RecordingEventSubscriber {
    const fn new() -> Self {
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

impl DomainEventSubscriber for RecordingEventSubscriber {
    fn name(&self) -> &'static str {
        "recording_test_subscriber"
    }

    fn handle<'a>(&'a self, event: &'a DomainEvent) -> DomainEventFuture<'a> {
        Box::pin(async move {
            self.events
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(event.clone());
            Ok(())
        })
    }
}

// ---------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------

struct TestHarness {
    _static_dir: TempDir,
    router: axum::Router,
    daily_secret: SecretString,
    verifier: Arc<MockTokenVerifier>,
    user_repo: Arc<InMemoryUserRepo>,
    catalog_repo: Arc<InMemoryCatalogRepo>,
    daily_repo: Arc<InMemoryDailyRepository>,
    progression_repo: Arc<InMemoryProgressionRepository>,
    daily_xp_cap: Arc<InMemoryDailyXpCapStore>,
    lb_repo: Arc<InMemoryLeaderboardRepository>,
    events: Arc<RecordingEventSubscriber>,
}

fn make_snake_game() -> GameRecord {
    GameRecord {
        slug: "snake".to_owned(),
        version: "1.0.0".to_owned(),
        engine_version: 1,
        current_season_id: 1,
        category: "arcade".to_owned(),
        accent: "emerald".to_owned(),
        config_json: json!({
            "slug": "snake",
            "version": "1.0.0",
            "engineVersion": 1,
            "anticheat": { "strategy": "invariants" },
            "modes": [
                {
                    "id": "classic",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": true,
                    "minScoreForXp": 10
                },
                {
                    "id": "zen",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": false
                }
            ]
        }),
        admin_overrides_json: json!({}),
        is_enabled: true,
        is_featured: true,
        sort_order: 10,
        updated_at: Utc::now(),
    }
}

struct HeuristicTestValidator;

impl gamehub_api::modules::anticheat::GameValidator for HeuristicTestValidator {
    fn slug(&self) -> &'static str {
        "snake"
    }

    fn validate(
        &self,
        input: &gamehub_api::modules::anticheat::ValidationInput,
    ) -> gamehub_api::modules::anticheat::ValidationVerdict {
        gamehub_api::modules::anticheat::DefaultHeuristicValidator.validate(input)
    }
}

fn build_harness(with_games: bool) -> Result<TestHarness, Box<dyn Error>> {
    let static_dir = TempDir::new()?;
    let static_path = static_dir.path().to_string_lossy().into_owned();
    let cfg = AppConfig::from_lookup(|key| match key {
        "STATIC_DIR" => Some(static_path.clone()),
        "DATABASE_URL" => Some("postgres://postgres:postgres@127.0.0.1:1/unused".to_owned()),
        "VALKEY_URL" => Some("valkey://127.0.0.1:1".to_owned()),
        "DAILY_SECRET" => Some("test-daily-secret-key-at-least-32-chars-long".to_owned()),
        _ => None,
    })?;
    let daily_secret = cfg.daily_secret.clone();
    let pg =
        PgPoolOptions::new().connect_lazy("postgres://postgres:postgres@127.0.0.1:1/unused")?;
    let valkey = ValkeyClient::new(
        ValkeyConfig::from_url("redis://127.0.0.1:1")?,
        None,
        None,
        None,
    );
    let idwick = cfg.build_idwick_client()?;

    let verifier = Arc::new(MockTokenVerifier::new());
    let user_repo = Arc::new(InMemoryUserRepo::new());
    let catalog_repo = Arc::new(InMemoryCatalogRepo::new());
    if with_games {
        catalog_repo.insert_game(make_snake_game())?;
    }

    let daily_repo = Arc::new(InMemoryDailyRepository::new());
    let progression_repo = Arc::new(InMemoryProgressionRepository::new());
    let daily_xp_cap = Arc::new(InMemoryDailyXpCapStore::new());
    let lb_store = Arc::new(InMemoryLeaderboardStore::new());
    let lb_repo = Arc::new(InMemoryLeaderboardRepository::new());

    let events = Arc::new(RecordingEventSubscriber::new());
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
            ValidatorRegistry::from_inventory().with_override(Arc::new(HeuristicTestValidator)),
            4,
        ),
    };

    let daily_services = DailyServices {
        repo: Arc::clone(&daily_repo) as Arc<dyn DailyRepository>,
    };

    let progression_services = ProgressionServices {
        repo: Arc::clone(&progression_repo) as Arc<dyn ProgressionRepository>,
        daily_xp_cap: Arc::clone(&daily_xp_cap) as Arc<dyn DailyXpCapStore>,
    };

    let lb_services = LeaderboardServices {
        store: Arc::clone(&lb_store) as Arc<dyn LeaderboardStore>,
        repo: Arc::clone(&lb_repo) as Arc<dyn LeaderboardRepository>,
    };

    let state = AppState::new(cfg, pg, valkey, idwick)
        .with_auth_services(auth_services)
        .with_catalog_repo(Arc::clone(&catalog_repo) as Arc<dyn CatalogRepository>)
        .with_daily_services(daily_services)
        .with_progression_services(progression_services)
        .with_runs_services(runs_services)
        .with_leaderboard_services(lb_services)
        .with_event_bus(event_bus);

    Ok(TestHarness {
        _static_dir: static_dir,
        router: build_router(state),
        daily_secret,
        verifier,
        user_repo,
        catalog_repo,
        daily_repo,
        progression_repo,
        daily_xp_cap,
        lb_repo,
        events,
    })
}

fn seed_user(
    harness: &TestHarness,
    token: &str,
    username: &str,
    eternal_xp: i64,
    leaderboard_banned: bool,
) -> Result<UserRecord, Box<dyn Error>> {
    let now = Utc::now();
    let level = level_for_xp(eternal_xp);
    let user = UserRecord {
        id: Uuid::now_v7(),
        idwick_sub: format!("sub-{username}-{}", Uuid::now_v7().simple()),
        username: username.to_owned(),
        display_name: format!("Player {username}"),
        avatar_url: Some(format!("https://cdn.example/{username}.png")),
        role: UserRole::User,
        is_banned: false,
        banned_until: None,
        chat_muted_until: None,
        leaderboard_banned,
        xp: eternal_xp,
        level,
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
            avatar_url: user.avatar_url.clone(),
            ..VerifiedIdentity::default()
        },
    )?;
    harness.user_repo.seed(user.clone())?;
    harness
        .progression_repo
        .seed_eternal_xp(user.id, eternal_xp)?;
    harness.lb_repo.seed_profile(LeaderboardUserProfile {
        user_id: user.id,
        username: user.username.clone(),
        display_name: user.display_name.clone(),
        avatar_url: user.avatar_url.clone(),
        level,
    })?;
    Ok(user)
}

async fn send_json(
    router: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> Result<(StatusCode, http::HeaderMap, Vec<u8>), Box<dyn Error>> {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(bearer) = token {
        builder = builder.header(AUTHORIZATION, format!("Bearer {bearer}"));
    }
    let req = if let Some(json_body) = body {
        builder
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&json_body)?))?
    } else {
        builder.body(Body::empty())?
    };

    let response = router.clone().oneshot(req).await?;
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await?.to_bytes().to_vec();
    Ok((status, headers, bytes))
}

async fn start_and_submit(
    router: &axum::Router,
    token: &str,
    is_daily: bool,
    score: i64,
    duration_ms: i32,
) -> Result<(StartRunResponse, SubmitRunResponse), Box<dyn Error>> {
    let (status, _, start_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/runs/start",
        Some(token),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "device_type": "desktop",
            "is_daily": is_daily
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let started: StartRunResponse = serde_json::from_slice(&start_bytes)?;

    let (status, _, submit_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/runs/submit",
        Some(token),
        Some(json!({
            "run_token": started.run_token,
            "score": score,
            "duration_ms": duration_ms,
            "metadata": { "apples": 15 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let submitted: SubmitRunResponse = serde_json::from_slice(&submit_bytes)?;
    Ok((started, submitted))
}

// ---------------------------------------------------------------------------
// Pure Unit Tests (HMAC Seed, Level Curve, Anti-Farm, Soft-Cap, Streaks/Freezes, Unlocks)
// ---------------------------------------------------------------------------

#[test]
fn hmac_daily_seed_is_deterministic_and_sensitive_to_all_inputs() -> Result<(), Box<dyn Error>> {
    let secret = SecretString::from("unit-test-daily-secret-at-least-32-chars".to_owned());
    let day_a = NaiveDate::from_ymd_opt(2026, 6, 15).ok_or("invalid date")?;
    let day_b = NaiveDate::from_ymd_opt(2026, 6, 16).ok_or("invalid date")?;

    let s1 = derive_daily_seed(&secret, day_a, "snake", "classic")?;
    let s2 = derive_daily_seed(&secret, day_a, "snake", "classic")?;
    assert_eq!(s1, s2);
    assert_eq!(s1.len(), 64);
    assert!(s1.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')));

    assert_ne!(s1, derive_daily_seed(&secret, day_b, "snake", "classic")?);
    assert_ne!(s1, derive_daily_seed(&secret, day_a, "tetris", "classic")?);
    assert_ne!(s1, derive_daily_seed(&secret, day_a, "snake", "sprint")?);
    Ok(())
}

#[test]
fn level_curve_monotonicity_and_milestone_unlocks() {
    assert_eq!(xp_for_level(1), 0);
    assert_eq!(xp_for_level(2), 100);
    assert_eq!(xp_for_level(5), 710);
    assert_eq!(xp_for_level(10), 4_915);

    for lvl in 1..=85 {
        let req = xp_for_level(lvl);
        assert_eq!(level_for_xp(req), lvl);
        if lvl > 1 {
            assert_eq!(level_for_xp(req - 1), lvl - 1);
        }
    }

    let unlocks = cosmetic_milestones_between(4, 15);
    assert_eq!(unlocks.len(), 3);
    assert_eq!(unlocks[0].item_id, "level_5_frame");
    assert_eq!(unlocks[1].item_id, "level_10_title");
    assert_eq!(unlocks[2].item_id, "level_15_accent");
}

#[test]
fn anti_farm_xp_calculation_and_soft_cap_tiers() {
    let short_run = RunXpInput {
        duration_ms: MIN_XP_DURATION_MS - 1,
        score: 999,
        min_score_for_xp: None,
        is_new_best: true,
        is_daily_completion: true,
        streak_days: 5,
        event_multiplier: 2.0,
    };
    assert_eq!(calculate_raw_run_xp(&short_run), 0);

    let low_score = RunXpInput {
        duration_ms: 45_000,
        score: 5,
        min_score_for_xp: Some(10),
        is_new_best: false,
        is_daily_completion: false,
        streak_days: 3,
        event_multiplier: 1.0,
    };
    assert_eq!(calculate_raw_run_xp(&low_score), 0);

    // Base 15 + 15s extra (0) + new_best (10) = 25; +50 daily = 75; +30% streak (3 days) = 98; x2 = 196
    let boosted = RunXpInput {
        duration_ms: 15_000,
        score: 500,
        min_score_for_xp: Some(10),
        is_new_best: true,
        is_daily_completion: true,
        streak_days: 3,
        event_multiplier: 2.0,
    };
    assert_eq!(calculate_raw_run_xp(&boosted), 196);

    // Soft-cap tiers
    assert_eq!(apply_daily_soft_cap(0, 500), 500);
    assert_eq!(apply_daily_soft_cap(DAILY_XP_FULL_CAP - 40, 120), 40 + 20);
    assert_eq!(apply_daily_soft_cap(DAILY_XP_FULL_CAP, 400), 100);
    assert_eq!(apply_daily_soft_cap(DAILY_XP_HARD_CAP - 15, 200), 15);
    assert_eq!(apply_daily_soft_cap(DAILY_XP_HARD_CAP, 500), 0);
}

#[test]
fn xp_event_config_respects_active_flag_and_expiry() {
    let now = Utc::now();
    let future = (now + Duration::hours(2)).to_rfc3339();
    let past = (now - Duration::hours(2)).to_rfc3339();

    let active_cfg = XpEventConfig::from_setting(Some(&json!({
        "active": true,
        "multiplier": 2.0,
        "ends_at": future
    })));
    assert!((active_cfg.effective_multiplier(now) - 2.0).abs() < f64::EPSILON);

    let expired_cfg = XpEventConfig::from_setting(Some(&json!({
        "active": true,
        "multiplier": 2.0,
        "ends_at": past
    })));
    assert!((expired_cfg.effective_multiplier(now) - 1.0).abs() < f64::EPSILON);
}

#[test]
fn streak_automatic_freeze_and_monthly_reset_engine() -> Result<(), Box<dyn Error>> {
    let jan_1 = NaiveDate::from_ymd_opt(2026, 1, 1).ok_or("invalid date")?;
    let jan_30 = NaiveDate::from_ymd_opt(2026, 1, 30).ok_or("invalid date")?;
    let feb_1 = NaiveDate::from_ymd_opt(2026, 2, 1).ok_or("invalid date")?;
    let feb_4 = NaiveDate::from_ymd_opt(2026, 2, 4).ok_or("invalid date")?;

    // User exhausted both freezes in January, last completed Jan 30.
    let state = UserStreakState {
        daily_streak: 7,
        daily_last_completed: Some(jan_30),
        streak_freezes_left: 0,
        streak_freeze_reset_at: jan_1,
    };

    // On Feb 1 (missed Jan 31): monthly reset replenishes freezes to 2 before display or completion!
    let summary_before = effective_streak_summary(state, feb_1);
    assert_eq!(summary_before.freezes_left, 2);
    assert_eq!(summary_before.current_streak, 7);
    assert!(!summary_before.completed_today);

    let after_feb_1 = apply_daily_completion(state, feb_1);
    assert!(after_feb_1.freezes_reset);
    assert!(after_feb_1.freeze_consumed);
    assert!(after_feb_1.completed_first_today);
    assert_eq!(after_feb_1.state.daily_streak, 8);
    assert_eq!(after_feb_1.state.streak_freezes_left, 1);
    assert_eq!(after_feb_1.state.streak_freeze_reset_at, feb_1);

    // Missing 2 days (Feb 2 and Feb 3) resets streak to 1 without consuming a freeze.
    let after_feb_4 = apply_daily_completion(after_feb_1.state, feb_4);
    assert!(!after_feb_4.freeze_consumed);
    assert_eq!(after_feb_4.state.daily_streak, 1);
    assert_eq!(after_feb_4.state.streak_freezes_left, 1);
    Ok(())
}

#[test]
fn openapi_spec_exposes_daily_and_season_leaderboard_endpoints() -> Result<(), Box<dyn Error>> {
    let spec = serde_json::to_value(build_openapi())?;
    let paths = spec
        .get("paths")
        .and_then(Value::as_object)
        .ok_or("missing paths in OpenAPI")?;

    assert!(paths.contains_key("/api/v1/daily/today"));
    assert!(paths.contains_key("/api/v1/daily/{date}/archive"));
    assert!(paths.contains_key("/api/v1/leaderboards/platform/season"));

    let submit_schema = spec
        .pointer("/components/schemas/SubmitRunResponse/properties")
        .and_then(Value::as_object)
        .ok_or("missing SubmitRunResponse schema")?;
    assert!(submit_schema.contains_key("xp_gained"));
    Ok(())
}

// ---------------------------------------------------------------------------
// Router Tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn daily_today_handles_zero_games_cleanly() -> Result<(), Box<dyn Error>> {
    let harness = build_harness(false)?;
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/daily/today",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let body: DailyTodayResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(body.date, Utc::now().date_naive());
    assert_eq!(body.challenges.len(), 0);
    assert!(body.streak.is_none());
    assert!(body.seconds_until_reset <= 86_400);
    Ok(())
}

#[tokio::test]
async fn daily_today_and_archive_validate_dates_and_match_start_run_seed()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    let alice = seed_user(&harness, "tok-alice", "alice", 0, false)?;
    let today = Utc::now().date_naive();
    let yesterday = today - Duration::days(1);
    let tomorrow = today + Duration::days(1);

    // Pre-seed streak with 1 missed day so completing today's daily consumes 1 freeze!
    harness.daily_repo.seed_user_streak(
        alice.id,
        UserStreakState {
            daily_streak: 4,
            daily_last_completed: Some(today - Duration::days(2)),
            streak_freezes_left: 2,
            streak_freeze_reset_at: first_of_utc_month(today),
        },
    )?;

    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/daily/today",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let today_resp: DailyTodayResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(today_resp.challenges.len(), 1);
    assert_eq!(today_resp.challenges[0].game_slug, "snake");
    assert_eq!(today_resp.challenges[0].mode_id, "classic");
    let expected_seed = derive_daily_seed(&harness.daily_secret, today, "snake", "classic")?;
    assert_eq!(today_resp.challenges[0].seed, expected_seed);
    let streak_before = today_resp.streak.ok_or("expected streak summary")?;
    assert_eq!(streak_before.current_streak, 4);
    assert_eq!(streak_before.freezes_left, 2);
    assert!(!streak_before.completed_today);

    // Start & submit today's Daily run — seed matches daily/today, freeze consumed, streak -> 5!
    let (started, submitted) =
        start_and_submit(&harness.router, "tok-alice", true, 500, 35_000).await?;
    assert_eq!(started.seed, expected_seed);
    assert_eq!(submitted.anticheat_status, AnticheatStatus::Verified);
    assert_eq!(submitted.daily_streak, Some(5));
    assert_eq!(submitted.freeze_consumed, Some(true));
    assert!(submitted.xp_gained > 50);

    // Second Daily run on same day does not consume another freeze or repeat daily completion bonus.
    let (_, second_submit) =
        start_and_submit(&harness.router, "tok-alice", true, 650, 35_000).await?;
    assert_eq!(second_submit.daily_streak, Some(5));
    assert_eq!(second_submit.freeze_consumed, Some(false));
    assert!(second_submit.xp_gained > 0);
    assert!(second_submit.xp_gained < submitted.xp_gained);

    // Re-query /daily/today — reflects updated best score, rank #1, streak=5, freezes_left=1, completed_today=true.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/daily/today",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let refreshed: DailyTodayResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(refreshed.challenges[0].user_best_score, Some(650));
    assert_eq!(refreshed.challenges[0].user_rank, Some(1));
    assert_eq!(refreshed.challenges[0].total_players, 1);
    let streak_after = refreshed.streak.ok_or("expected streak summary")?;
    assert_eq!(streak_after.current_streak, 5);
    assert_eq!(streak_after.freezes_left, 1);
    assert!(streak_after.completed_today);

    // Archive rejects today, future date, and invalid format with 422.
    for bad_path in [
        format!("/api/v1/daily/{today}/archive"),
        format!("/api/v1/daily/{tomorrow}/archive"),
        "/api/v1/daily/not-a-date/archive".to_owned(),
    ] {
        let (status, _, err_bytes) =
            send_json(&harness.router, Method::GET, &bad_path, None, None).await?;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        let env: ErrorEnvelope = serde_json::from_slice(&err_bytes)?;
        assert_eq!(env.error.code, "validation_failed");
    }

    // Archive succeeds for strictly past date with practice seeds.
    let (status, _, archive_bytes) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/daily/{yesterday}/archive"),
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let archive: DailyArchiveResponse = serde_json::from_slice(&archive_bytes)?;
    assert_eq!(archive.date, yesterday);
    assert!(archive.is_practice);
    assert_eq!(archive.challenges.len(), 1);
    assert!(archive.challenges[0].is_practice);
    assert_eq!(
        archive.challenges[0].seed,
        derive_daily_seed(&harness.daily_secret, yesterday, "snake", "classic")?
    );
    Ok(())
}

#[tokio::test]
async fn submit_run_awards_dual_xp_unlocks_level_5_and_publishes_domain_events()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    // Seed user at 680 XP (level 4; 30 XP away from level 5 milestone at 710 XP).
    let alice = seed_user(&harness, "tok-alice", "alice", 680, false)?;

    // Enable 2x XP event in platform_settings.
    harness.catalog_repo.set_setting(
        platform_setting_keys::XP_EVENT_CONFIG,
        json!({ "active": true, "multiplier": 2.0, "ends_at": null }),
    )?;

    // Short run (< 15s) earns 0 XP.
    let (_, short_sub) = start_and_submit(&harness.router, "tok-alice", false, 500, 12_000).await?;
    assert_eq!(short_sub.xp_gained, 0);
    assert_eq!(short_sub.new_unlocks.len(), 0);

    // Qualifying run (>= 15s, score >= minScoreForXp=10): earns >= 50 XP with 2x event -> reaches Level 5!
    let (_, full_sub) = start_and_submit(&harness.router, "tok-alice", false, 800, 35_000).await?;
    assert!(full_sub.xp_gained >= 50);
    assert_eq!(full_sub.eternal_level, Some(5));
    assert_eq!(full_sub.new_unlocks, vec!["level_5_frame".to_owned()]);

    // Verify eternal & seasonal XP persisted and unlock stored.
    let (eternal_xp, eternal_lvl) = harness.progression_repo.get_eternal(alice.id)?;
    let (seasonal_xp, _) = harness.progression_repo.get_seasonal(alice.id, 1)?;
    assert_eq!(eternal_xp, 680 + full_sub.xp_gained);
    assert_eq!(eternal_lvl, 5);
    assert_eq!(seasonal_xp, full_sub.xp_gained);

    let unlocks = harness.progression_repo.list_user_unlocks(alice.id).await?;
    assert_eq!(unlocks.len(), 1);
    assert_eq!(unlocks[0].item_id, "level_5_frame");
    assert_eq!(unlocks[0].kind, "avatar_frame");

    // Verify DomainEvent::RunVerified and DomainEvent::LevelUp were published!
    let received = harness.events.received();
    assert!(
        received
            .iter()
            .any(|e| matches!(e, DomainEvent::RunVerified { user_id, .. } if *user_id == alice.id))
    );
    assert!(received.iter().any(|e| matches!(
        e,
        DomainEvent::LevelUp {
            user_id,
            is_seasonal: false,
            old_level: 4,
            new_level: 5,
            ..
        } if *user_id == alice.id
    )));

    // Verify seasonal leaderboard ZSET was updated and endpoint returns caller standing + cache headers!
    let (pub_status, pub_headers, pub_bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/platform/season",
        None,
        None,
    )
    .await?;
    assert_eq!(pub_status, StatusCode::OK);
    assert_eq!(
        pub_headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=15, stale-while-revalidate=30")
    );
    let pub_lb: SeasonLeaderboardResponse = serde_json::from_slice(&pub_bytes)?;
    assert_eq!(pub_lb.season_id, 1);
    assert_eq!(pub_lb.total_players, 1);
    assert!(pub_lb.me.is_none());
    assert_eq!(pub_lb.entries[0].user_id, alice.id);
    assert_eq!(pub_lb.entries[0].seasonal_xp, seasonal_xp);
    assert_eq!(pub_lb.entries[0].seasonal_level, level_for_xp(seasonal_xp));

    let (auth_status, auth_headers, auth_bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/platform/season",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(auth_status, StatusCode::OK);
    assert_eq!(
        auth_headers
            .get(CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("private, no-store")
    );
    let auth_lb: SeasonLeaderboardResponse = serde_json::from_slice(&auth_bytes)?;
    assert!(auth_lb.entries[0].is_me);
    let me = auth_lb.me.ok_or("expected caller standing")?;
    assert_eq!(me.rank, 1);
    assert_eq!(me.seasonal_xp, seasonal_xp);
    Ok(())
}

#[tokio::test]
async fn season_leaderboard_warms_up_from_repo_and_validates_query_params()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    let alice = seed_user(&harness, "tok-alice", "alice", 2_000, false)?;
    let bob = seed_user(&harness, "tok-bob", "bob", 5_000, false)?;
    let banned = seed_user(&harness, "tok-banned", "cheater", 9_999, true)?;

    // Seed seasonal_xp in repository ONLY (Valkey ZSET is cold/empty).
    harness
        .progression_repo
        .seed_seasonal_xp(alice.id, 2, 1_500, false)?;
    harness
        .progression_repo
        .seed_seasonal_xp(bob.id, 2, 4_600, false)?;
    harness
        .progression_repo
        .seed_seasonal_xp(banned.id, 2, 50_000, true)?;

    // Cold-start request for season=2 warms up ZSET and excludes banned user!
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/platform/season?season=2&limit=10",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let lb: SeasonLeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(lb.season_id, 2);
    assert_eq!(lb.season_name, "Season 2");
    assert_eq!(lb.total_players, 2);
    assert_eq!(lb.entries.len(), 2);
    assert_eq!(lb.entries[0].user_id, bob.id);
    assert_eq!(lb.entries[0].rank, 1);
    assert_eq!(lb.entries[0].seasonal_level, level_for_xp(4_600));
    assert_eq!(lb.entries[1].user_id, alice.id);
    assert_eq!(lb.entries[1].rank, 2);
    assert!(lb.entries[1].is_me);
    let me = lb.me.ok_or("expected alice me block")?;
    assert_eq!(me.rank, 2);
    assert_eq!(me.total_players, 2);

    // Invalid query parameters return 422.
    for uri in [
        "/api/v1/leaderboards/platform/season?limit=0",
        "/api/v1/leaderboards/platform/season?limit=101",
        "/api/v1/leaderboards/platform/season?season=0",
    ] {
        let (bad_status, _, _) = send_json(&harness.router, Method::GET, uri, None, None).await?;
        assert_eq!(bad_status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    // Confirm daily_xp_cap store respects hard cap in router harness.
    harness
        .daily_xp_cap
        .seed_daily_xp(alice.id, Utc::now().date_naive(), DAILY_XP_HARD_CAP)?;
    let (_, capped_sub) =
        start_and_submit(&harness.router, "tok-alice", false, 500, 40_000).await?;
    assert_eq!(capped_sub.xp_gained, 0);
    Ok(())
}

// ---------------------------------------------------------------------------
// Live PostgreSQL 18 + Valkey 9 Integration Test
// ---------------------------------------------------------------------------

async fn seed_live_game_and_users(
    pg: &sqlx::PgPool,
    today: NaiveDate,
) -> Result<(Uuid, Uuid), Box<dyn Error>> {
    let snake = make_snake_game();
    sqlx::query(
        "INSERT INTO games (slug, version, engine_version, current_season_id, category, accent, config_json, is_enabled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         ON CONFLICT (slug) DO UPDATE SET config_json = EXCLUDED.config_json, is_enabled = TRUE",
    )
    .bind(&snake.slug)
    .bind(&snake.version)
    .bind(snake.engine_version)
    .bind(snake.current_season_id)
    .bind(&snake.category)
    .bind(&snake.accent)
    .bind(&snake.config_json)
    .execute(pg)
    .await?;

    let two_days_ago = today - Duration::days(2);
    let user_a: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, xp, level, daily_streak, daily_last_completed, streak_freezes_left, streak_freeze_reset_at)
         VALUES ($1, $2, $3, 950, 4, 3, $4, 2, $5)
         RETURNING id",
    )
    .bind(format!("live-sub-a-{}", Uuid::now_v7().simple()))
    .bind(format!(
        "live_a_{}",
        &Uuid::now_v7().simple().to_string()[..8]
    ))
    .bind("Live Alice")
    .bind(two_days_ago)
    .bind(first_of_utc_month(today))
    .fetch_one(pg)
    .await?;

    let user_b_banned: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, leaderboard_banned)
         VALUES ($1, $2, $3, TRUE)
         RETURNING id",
    )
    .bind(format!("live-sub-b-{}", Uuid::now_v7().simple()))
    .bind(format!(
        "live_b_{}",
        &Uuid::now_v7().simple().to_string()[..8]
    ))
    .bind("Live Banned")
    .fetch_one(pg)
    .await?;

    Ok((user_a, user_b_banned))
}

async fn verify_live_valkey_daily_cap(
    valkey: &ValkeyClient,
    user_id: Uuid,
    today: NaiveDate,
) -> Result<(), Box<dyn Error>> {
    let cap_store = ValkeyDailyXpCapStore::new(valkey.clone());
    let cap_key = daily_xp_cap_key(user_id, today);
    let _: () = valkey.del(&cap_key).await?;

    assert_eq!(
        cap_store.reserve_daily_xp(user_id, today, 1_900).await?,
        1_900
    );
    assert_eq!(cap_store.reserve_daily_xp(user_id, today, 200).await?, 125);
    assert_eq!(
        cap_store.reserve_daily_xp(user_id, today, 20_000).await?,
        DAILY_XP_HARD_CAP - 2_025
    );
    assert_eq!(cap_store.reserve_daily_xp(user_id, today, 500).await?, 0);
    let ttl: i64 = valkey.ttl(&cap_key).await?;
    assert!(ttl > 0 && ttl <= DAILY_XP_CAP_TTL_SECS);
    let _: () = valkey.del(&cap_key).await?;
    Ok(())
}

fn build_live_router(
    pg: &sqlx::PgPool,
    valkey: &ValkeyClient,
    db_url: &str,
    valkey_url: &str,
) -> Result<(TempDir, axum::Router), Box<dyn Error>> {
    let static_dir = TempDir::new()?;
    let static_path = static_dir.path().to_string_lossy().into_owned();
    let cfg = AppConfig::from_lookup(|key| match key {
        "STATIC_DIR" => Some(static_path.clone()),
        "DATABASE_URL" => Some(db_url.to_owned()),
        "VALKEY_URL" => Some(valkey_url.to_owned()),
        "DAILY_SECRET" => Some("live-pg18-daily-secret-at-least-32-bytes".to_owned()),
        _ => None,
    })?;
    let idwick = cfg.build_idwick_client()?;
    let state = AppState::new(cfg, pg.clone(), valkey.clone(), idwick)
        .with_catalog_repo(Arc::new(PgCatalogRepository::new(pg.clone())))
        .with_daily_services(DailyServices::live(pg.clone()))
        .with_progression_services(ProgressionServices::live(pg.clone(), valkey.clone()))
        .with_runs_services(RunsServices {
            repo: Arc::new(PgRunsRepository::new(pg.clone())),
            token_store: Arc::new(ValkeyRunTokenStore::new(valkey.clone())),
            playtime_tracker: Arc::new(ValkeyPlaytimeTracker::new(valkey.clone())),
            anticheat: AnticheatEngine::new(),
        })
        .with_leaderboard_services(LeaderboardServices {
            store: Arc::new(ValkeyLeaderboardStore::new(valkey.clone())),
            repo: Arc::new(PgLeaderboardRepository::new(pg.clone())),
        });
    Ok((static_dir, build_router(state)))
}

#[tokio::test]
async fn live_pg18_and_valkey9_daily_progression_and_season_leaderboard()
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

    let today = Utc::now().date_naive();
    let (user_a, user_b_banned) = seed_live_game_and_users(&pg, today).await?;

    let daily_repo = PgDailyRepository::new(pg.clone());
    let daily_secret = SecretString::from("live-pg18-daily-secret-at-least-32-bytes".to_owned());
    let seed = derive_daily_seed(&daily_secret, today, "snake", "classic")?;
    let inserted = daily_repo
        .upsert_challenges(
            today,
            &[NewDailyChallenge {
                daily_date: today,
                game_slug: "snake".to_owned(),
                mode_id: "classic".to_owned(),
                seed: seed.clone(),
                config_json: json!({}),
            }],
        )
        .await?;
    assert!(
        inserted
            .iter()
            .any(|c| c.game_slug == "snake" && c.seed == seed)
    );

    let streak_outcome = daily_repo.complete_daily_for_user(user_a, today).await?;
    assert!(streak_outcome.completed_first_today);
    assert!(streak_outcome.freeze_consumed);
    assert_eq!(streak_outcome.state.daily_streak, 4);
    assert_eq!(streak_outcome.state.streak_freezes_left, 1);
    let second_outcome = daily_repo.complete_daily_for_user(user_a, today).await?;
    assert!(!second_outcome.completed_first_today);
    assert!(!second_outcome.freeze_consumed);

    verify_live_valkey_daily_cap(&valkey, user_a, today).await?;

    let prog_repo = PgProgressionRepository::new(pg.clone());
    let xp_res = prog_repo.award_xp(user_a, 1, 100).await?;
    assert_eq!(xp_res.old_eternal_level, 4);
    assert_eq!(xp_res.new_eternal_level, 5);
    assert_eq!(xp_res.new_eternal_xp, 1_050);
    assert_eq!(xp_res.new_seasonal_xp, 100);
    assert_eq!(xp_res.new_unlocks, vec!["level_5_frame".to_owned()]);
    let _ = prog_repo.award_xp(user_b_banned, 1, 9_000).await?;
    let warmup_rows = prog_repo.fetch_seasonal_warmup_entries(1).await?;
    assert!(
        warmup_rows
            .iter()
            .any(|(uid, xp)| *uid == user_a && *xp == 100)
    );
    assert!(!warmup_rows.iter().any(|(uid, _)| *uid == user_b_banned));

    let season_key = platform_season_xp_key(1);
    let _: () = valkey.del(&season_key).await?;
    let (_static_dir, router) = build_live_router(&pg, &valkey, &db_url, &valkey_url)?;

    let (status, headers, bytes) = send_json(
        &router,
        Method::GET,
        "/api/v1/leaderboards/platform/season?season=1",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=15, stale-while-revalidate=30")
    );
    let lb: SeasonLeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert!(
        lb.entries
            .iter()
            .any(|e| e.user_id == user_a && e.seasonal_xp == 100)
    );
    assert!(!lb.entries.iter().any(|e| e.user_id == user_b_banned));

    let _: () = valkey.del(&season_key).await?;
    let _ = valkey.quit().await;
    Ok(())
}

async fn assert_wave1_achievements_synced_and_evaluatable(
    games_dir: &std::path::Path,
) -> Result<(), Box<dyn Error>> {
    let ach_repo = InMemoryAchievementsRepository::new();
    let ach_summary = sync_achievements_from_dir(games_dir, &ach_repo).await?;
    assert_eq!(ach_summary.platform_count, 5);
    assert!(
        ach_summary.game_count >= 9,
        "expected at least 9 Wave 1 game achievements, got {}",
        ach_summary.game_count
    );

    let all_defs = ach_repo.list_definitions(None).await?;
    let expected_ids = [
        "snake_first_century",
        "snake_apple_hunter",
        "snake_hyper_reflex",
        "tile_2048_forged",
        "tile_2048_score_milestones",
        "tile_2048_beyond_4096",
        "tetris_first_tetris",
        "tetris_line_clearer",
        "tetris_sprint_sub60",
    ];
    for id in expected_ids {
        assert!(
            all_defs.iter().any(|def| def.id == id),
            "missing synced achievement definition `{id}`"
        );
    }

    let hooks = AchievementHookRegistry::new();
    let now = Utc::now();
    let user_id = Uuid::now_v7();
    let eval_cases = [
        (
            "snake",
            "classic",
            520_i64,
            json!({ "apples": 45 }),
            vec![
                "snake_first_century",
                "snake_apple_hunter",
                "snake_hyper_reflex",
            ],
        ),
        (
            "2048",
            "classic",
            36_000_i64,
            json!({ "max_tile": 4096 }),
            vec![
                "tile_2048_forged",
                "tile_2048_score_milestones",
                "tile_2048_beyond_4096",
            ],
        ),
        (
            "tetris",
            "sprint",
            48_500_i64,
            json!({ "lines": 40, "tetrises": 2 }),
            vec![
                "tetris_first_tetris",
                "tetris_line_clearer",
                "tetris_sprint_sub60",
            ],
        ),
    ];

    for (slug, mode_id, score, metadata, expected_unlocks) in eval_cases {
        let ctx = AchievementEvalContext {
            run_id: Uuid::now_v7(),
            user_id,
            game_slug: slug.to_owned(),
            mode_id: mode_id.to_owned(),
            season_id: 1,
            score,
            duration_ms: 48_500,
            is_daily: true,
            daily_date: Some(now.date_naive()),
            is_new_best: true,
            metadata,
            occurred_at: now,
            user_total_runs: 1,
            user_total_xp: 0,
            user_daily_streak: 1,
        };
        let unlocked: HashSet<String> = all_defs
            .iter()
            .filter(|def| def.game_slug.as_deref() == Some(slug))
            .filter_map(|def| evaluate_achievement(def, &ctx, None, &hooks))
            .filter(|delta| delta.newly_unlocked)
            .map(|delta| delta.achievement_id)
            .collect();
        for expected_id in expected_unlocks {
            assert!(
                unlocked.contains(expected_id),
                "expected `{expected_id}` to unlock for {slug}:{mode_id}"
            );
        }
    }
    Ok(())
}

async fn assert_wave1_daily_archive_rotation(
    harness: &TestHarness,
    today: NaiveDate,
) -> Result<(), Box<dyn Error>> {
    let mut observed_pairs = HashSet::new();
    for offset in 1..=14_i64 {
        let past_date = today - Duration::days(offset);
        let path = format!("/api/v1/daily/{}/archive", past_date.format("%Y-%m-%d"));
        let (status, _, bytes) = send_json(&harness.router, Method::GET, &path, None, None).await?;
        assert_eq!(status, StatusCode::OK);
        let archive: DailyArchiveResponse = serde_json::from_slice(&bytes)?;
        assert_eq!(archive.date, past_date);
        assert!(archive.is_practice);
        assert_eq!(archive.challenges.len(), 3);

        let slugs: HashSet<&str> = archive
            .challenges
            .iter()
            .map(|c| c.game_slug.as_str())
            .collect();
        assert_eq!(
            slugs,
            HashSet::from(["2048", "snake", "tetris"]),
            "archive for {past_date} must include all 3 distinct Wave 1 games"
        );

        for challenge in &archive.challenges {
            let expected_seed = derive_daily_seed(
                &harness.daily_secret,
                past_date,
                &challenge.game_slug,
                &challenge.mode_id,
            )?;
            assert_eq!(challenge.seed, expected_seed);
            observed_pairs.insert((challenge.game_slug.clone(), challenge.mode_id.clone()));
        }
    }

    assert!(
        observed_pairs.len() > 3,
        "expected daily rotation to vary modes across dates, saw only {observed_pairs:?}"
    );
    Ok(())
}

#[tokio::test]
async fn wave1_games_sync_achievements_and_schedule_three_distinct_daily_games()
-> Result<(), Box<dyn Error>> {
    let games_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../games");
    let harness = build_harness(false)?;

    let catalog_summary =
        sync_manifests_from_dir(&games_dir, harness.catalog_repo.as_ref()).await?;
    assert!(
        catalog_summary.total >= 3,
        "expected at least 3 Wave 1 games, got {}",
        catalog_summary.total
    );

    let enabled_games = harness.catalog_repo.list_enabled_games().await?;
    let enabled_slugs: HashSet<&str> = enabled_games.iter().map(|g| g.slug.as_str()).collect();
    assert!(enabled_slugs.contains("snake"));
    assert!(enabled_slugs.contains("2048"));
    assert!(enabled_slugs.contains("tetris"));

    assert_wave1_achievements_synced_and_evaluatable(&games_dir).await?;

    let (status_a, _, bytes_a) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/daily/today",
        None,
        None,
    )
    .await?;
    assert_eq!(status_a, StatusCode::OK);
    let today_a: DailyTodayResponse = serde_json::from_slice(&bytes_a)?;
    assert_eq!(today_a.challenges.len(), 3);

    let today_slugs: HashSet<&str> = today_a
        .challenges
        .iter()
        .map(|c| c.game_slug.as_str())
        .collect();
    assert_eq!(
        today_slugs.len(),
        3,
        "today's daily rotation must feature 3 distinct daily-eligible games"
    );
    for slug in &today_slugs {
        assert!(
            enabled_slugs.contains(slug),
            "scheduled daily game '{slug}' must be enabled in catalog"
        );
    }

    for challenge in &today_a.challenges {
        let expected_seed = derive_daily_seed(
            &harness.daily_secret,
            today_a.date,
            &challenge.game_slug,
            &challenge.mode_id,
        )?;
        assert_eq!(challenge.seed, expected_seed);
    }

    let (status_b, _, bytes_b) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/daily/today",
        None,
        None,
    )
    .await?;
    assert_eq!(status_b, StatusCode::OK);
    let today_b: DailyTodayResponse = serde_json::from_slice(&bytes_b)?;
    assert_eq!(today_a.challenges, today_b.challenges);

    assert_wave1_daily_archive_rotation(&harness, today_a.date).await?;
    Ok(())
}
