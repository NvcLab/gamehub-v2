use std::collections::HashMap;
use std::error::Error;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::{DateTime, Duration, Utc};
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::prelude::KeysInterface;
use fred::types::config::Config as ValkeyConfig;
use game_core::{ReplayEvent, ReplayLog};
use http::header::{AUTHORIZATION, CONTENT_TYPE};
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
use gamehub_api::core::models::{GameRecord, UserRecord, UserRole};
use gamehub_api::core::models_runs::{
    AnticheatStatus, DeviceType, GameRunRecord, MAX_REPLAY_BLOB_BYTES, UserGameStatsRecord,
};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::anticheat::{
    AnticheatEngine, GameValidator, ValidationInput, ValidationVerdict, ValidatorRegistration,
    ValidatorRegistry, compress_zstd,
};
use gamehub_api::modules::catalog::{
    CatalogFuture, CatalogRepository, ModeSortOrder, ParsedGameManifest, SyncSummary,
};
use gamehub_api::modules::daily::DailyServices;
use gamehub_api::modules::leaderboards::LeaderboardServices;
use gamehub_api::modules::progression::ProgressionServices;
use gamehub_api::modules::runs::{
    InsertRunParams, PLAYTIME_MIN_INTERVAL_SEC, PgRunsRepository, PlaytimeResponse,
    PlaytimeTracker, RUN_TOKEN_TTL_SECS, RunDetailResponse, RunTokenPayload, RunTokenStore,
    RunWithOwnerPrivacy, RunsFuture, RunsRepository, RunsServices, StartRunResponse,
    SubmitRunResponse, ValkeyPlaytimeTracker, ValkeyRunTokenStore, generate_run_token,
    is_owner_runs_public, score_beats_existing, should_persist_replay_blob,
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

    fn profile_for(&self, user_id: Uuid) -> Option<Value> {
        self.users.lock().ok().and_then(|map| {
            map.values()
                .find(|u| u.id == user_id)
                .map(|u| u.profile_json.clone())
        })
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
                streak_freezes_left: 2,
                streak_freeze_reset_at: now.date_naive(),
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
    fn store_ticket<'a>(&'a self, _t: &'a str, _u: Uuid, _ttl: u64) -> AuthFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn consume_ticket<'a>(&'a self, _t: &'a str) -> AuthFuture<'a, Option<Uuid>> {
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
        Box::pin(async { Err(AppError::service_unavailable("unused in runs test")) })
    }
}

struct InMemoryCatalogRepo {
    games: Mutex<HashMap<String, GameRecord>>,
}

impl InMemoryCatalogRepo {
    fn new() -> Self {
        Self {
            games: Mutex::new(HashMap::new()),
        }
    }

    fn insert(&self, game: GameRecord) -> Result<(), String> {
        self.games
            .lock()
            .map_err(|_| "catalog mutex poisoned".to_owned())?
            .insert(game.slug.clone(), game);
        Ok(())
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
                .map_err(|_| AppError::internal("catalog poisoned"))?;
            Ok(guard.values().filter(|g| g.is_enabled).cloned().collect())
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
        Box::pin(async { Ok(HashMap::new()) })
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

    fn seed(&self, token: &str, payload: RunTokenPayload) -> Result<(), String> {
        self.tokens
            .lock()
            .map_err(|_| "token store poisoned".to_owned())?
            .insert(token.to_owned(), payload);
        Ok(())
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
            let mut guard = self
                .tokens
                .lock()
                .map_err(|_| AppError::internal("token store poisoned"))?;
            Ok(guard.remove(&token))
        })
    }
}

struct InMemoryPlaytimeTracker {
    last_ping: Mutex<HashMap<(Uuid, String), DateTime<Utc>>>,
}

impl InMemoryPlaytimeTracker {
    fn new() -> Self {
        Self {
            last_ping: Mutex::new(HashMap::new()),
        }
    }

    fn set_last_ping(
        &self,
        user_id: Uuid,
        game_slug: &str,
        ts: DateTime<Utc>,
    ) -> Result<(), String> {
        self.last_ping
            .lock()
            .map_err(|_| "playtime tracker poisoned".to_owned())?
            .insert((user_id, game_slug.to_owned()), ts);
        Ok(())
    }
}

impl PlaytimeTracker for InMemoryPlaytimeTracker {
    fn check_and_record<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
        now: DateTime<Utc>,
    ) -> RunsFuture<'a, ()> {
        let key = (user_id, game_slug.to_owned());
        Box::pin(async move {
            let mut guard = self
                .last_ping
                .lock()
                .map_err(|_| AppError::internal("playtime tracker poisoned"))?;
            if let Some(prev) = guard.get(&key) {
                let elapsed = (now - *prev).num_seconds().max(0);
                if elapsed < delta_sec || elapsed < PLAYTIME_MIN_INTERVAL_SEC {
                    return Err(AppError::rate_limited(
                        "Playtime delta exceeds wall-clock elapsed time or minimum interval",
                    ));
                }
            }
            guard.insert(key, now);
            Ok(())
        })
    }
}

type BestScoreKey = (Uuid, String, String, i32, DeviceType);

struct InMemoryRunsRepo {
    users: Arc<InMemoryUserRepo>,
    runs: Mutex<HashMap<Uuid, GameRunRecord>>,
    best_scores: Mutex<HashMap<BestScoreKey, (i64, Uuid)>>,
    stats: Mutex<HashMap<(Uuid, String), UserGameStatsRecord>>,
}

impl InMemoryRunsRepo {
    fn new(users: Arc<InMemoryUserRepo>) -> Self {
        Self {
            users,
            runs: Mutex::new(HashMap::new()),
            best_scores: Mutex::new(HashMap::new()),
            stats: Mutex::new(HashMap::new()),
        }
    }

    fn seed_run(&self, run: GameRunRecord) -> Result<(), String> {
        self.runs
            .lock()
            .map_err(|_| "runs mutex poisoned".to_owned())?
            .insert(run.id, run);
        Ok(())
    }

    fn get_stored_run(&self, run_id: Uuid) -> Result<Option<GameRunRecord>, String> {
        Ok(self
            .runs
            .lock()
            .map_err(|_| "runs mutex poisoned".to_owned())?
            .get(&run_id)
            .cloned())
    }
}

impl RunsRepository for InMemoryRunsRepo {
    fn insert_run(&self, params: InsertRunParams) -> RunsFuture<'_, GameRunRecord> {
        Box::pin(async move {
            let mut runs = self
                .runs
                .lock()
                .map_err(|_| AppError::internal("runs mutex poisoned"))?;

            if let Some(sha) = &params.replay_sha256 {
                let duplicate = runs.values().any(|r| {
                    r.user_id == params.user_id
                        && r.game_slug == params.game_slug
                        && r.mode_id == params.mode_id
                        && r.replay_sha256.as_ref() == Some(sha)
                });
                if duplicate {
                    return Err(AppError::validation_failed(
                        "Duplicate replay already submitted for this mode",
                    ));
                }
            }

            let existing_best = self
                .best_scores
                .lock()
                .map_err(|_| AppError::internal("best_scores poisoned"))?
                .get(&(
                    params.user_id,
                    params.game_slug.clone(),
                    params.mode_id.clone(),
                    params.season_id,
                    params.device_type,
                ))
                .map(|(score, _)| *score);

            let potential_best = params.anticheat_status == AnticheatStatus::Verified
                && !params.leaderboard_banned
                && score_beats_existing(params.score, existing_best, params.sort_order);

            let stored_blob = if should_persist_replay_blob(
                potential_best,
                params.is_daily,
                params.anticheat_status,
            ) {
                params.replay_blob
            } else {
                None
            };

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
                replay_blob: stored_blob,
                anticheat_status: params.anticheat_status,
                anticheat_reason: params.anticheat_reason,
                match_id: None,
                created_at: Utc::now(),
            };
            runs.insert(record.id, record.clone());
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
                .map_err(|_| AppError::internal("runs mutex poisoned"))?
                .get(&run_id)
                .cloned();
            let Some(run) = run else {
                return Ok(None);
            };
            let owner_runs_public = self
                .users
                .profile_for(run.user_id)
                .is_none_or(|p| is_owner_runs_public(&p));
            Ok(Some(RunWithOwnerPrivacy {
                run,
                owner_runs_public,
            }))
        })
    }

    fn record_playtime<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
    ) -> RunsFuture<'a, UserGameStatsRecord> {
        let key = (user_id, game_slug.to_owned());
        let slug = game_slug.to_owned();
        Box::pin(async move {
            let mut guard = self
                .stats
                .lock()
                .map_err(|_| AppError::internal("stats poisoned"))?;
            let now = Utc::now();
            let entry = guard.entry(key).or_insert(UserGameStatsRecord {
                user_id,
                game_slug: slug,
                playtime_sec: 0,
                sessions_count: 1,
                last_played_at: now,
            });
            entry.playtime_sec += delta_sec;
            entry.last_played_at = now;
            Ok(entry.clone())
        })
    }
}

/// Custom test validator demonstrating clean override registration with `verified`/`flagged`/`rejected` paths.
struct CustomSnakeValidator;

impl GameValidator for CustomSnakeValidator {
    fn slug(&self) -> &'static str {
        "snake"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        if input.claimed_score == 999_999 {
            return ValidationVerdict::rejected("impossible_score_override");
        }
        if input.claimed_score == 777_777 {
            return ValidationVerdict::flagged("suspicious_input_cadence", Some(777_777));
        }
        if input.replay_log.is_none() {
            return ValidationVerdict::flagged("missing_or_corrupt_replay", None);
        }
        ValidationVerdict::verified(Some(input.claimed_score))
    }
}

// ---------------------------------------------------------------------------
// Harness builders
// ---------------------------------------------------------------------------

struct TestHarness {
    _static_dir: TempDir,
    router: axum::Router,
    verifier: Arc<MockTokenVerifier>,
    user_repo: Arc<InMemoryUserRepo>,
    token_store: Arc<InMemoryRunTokenStore>,
    playtime_tracker: Arc<InMemoryPlaytimeTracker>,
    runs_repo: Arc<InMemoryRunsRepo>,
}

fn make_user(sub: &str, username: &str, role: UserRole, profile_json: Value) -> UserRecord {
    let now = Utc::now();
    UserRecord {
        id: Uuid::now_v7(),
        idwick_sub: sub.to_owned(),
        username: username.to_owned(),
        display_name: username.to_owned(),
        avatar_url: None,
        role,
        is_banned: false,
        banned_until: None,
        chat_muted_until: None,
        leaderboard_banned: false,
        xp: 0,
        level: 1,
        daily_streak: 0,
        daily_last_completed: None,
        streak_freezes_left: 2,
        streak_freeze_reset_at: now.date_naive(),
        profile_json,
        anonymized_at: None,
        created_at: now,
        last_seen_at: now,
    }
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
            "anticheat": { "strategy": "deterministic_replay" },
            "modes": [
                {
                    "id": "classic",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": true
                },
                {
                    "id": "sprint",
                    "sortOrder": "asc",
                    "scoreUnit": "time_ms",
                    "dailyEligible": true
                }
            ]
        }),
        admin_overrides_json: json!({}),
        is_enabled: true,
        is_featured: false,
        sort_order: 10,
        updated_at: Utc::now(),
    }
}

fn make_tictactoe_server_auth_game() -> GameRecord {
    GameRecord {
        slug: "tic-tac-toe".to_owned(),
        version: "1.0.0".to_owned(),
        engine_version: 1,
        current_season_id: 1,
        category: "board".to_owned(),
        accent: "indigo".to_owned(),
        config_json: json!({
            "slug": "tic-tac-toe",
            "version": "1.0.0",
            "engineVersion": 1,
            "anticheat": { "strategy": "server_authoritative" },
            "modes": [
                {
                    "id": "classic",
                    "sortOrder": "desc",
                    "scoreUnit": "rating",
                    "dailyEligible": false
                }
            ]
        }),
        admin_overrides_json: json!({}),
        is_enabled: true,
        is_featured: false,
        sort_order: 20,
        updated_at: Utc::now(),
    }
}

fn build_harness(with_custom_validator: bool) -> Result<TestHarness, Box<dyn Error>> {
    let static_dir = TempDir::new()?;
    let static_path = static_dir.path().to_string_lossy().into_owned();
    let cfg = AppConfig::from_lookup(|key| match key {
        "STATIC_DIR" => Some(static_path.clone()),
        "DATABASE_URL" => Some("postgres://postgres:postgres@127.0.0.1:1/unused".to_owned()),
        "VALKEY_URL" => Some("valkey://127.0.0.1:1".to_owned()),
        _ => None,
    })?;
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
    catalog_repo.insert(make_snake_game())?;
    catalog_repo.insert(make_tictactoe_server_auth_game())?;

    let token_store = Arc::new(InMemoryRunTokenStore::new());
    let playtime_tracker = Arc::new(InMemoryPlaytimeTracker::new());
    let runs_repo = Arc::new(InMemoryRunsRepo::new(Arc::clone(&user_repo)));

    let mut registry = ValidatorRegistry::from_inventory();
    if with_custom_validator {
        registry = registry.with_override(Arc::new(CustomSnakeValidator));
    }
    let anticheat = AnticheatEngine::with_registry_and_concurrency(registry, 4);

    let auth_services = AuthServices {
        token_verifier: Arc::clone(&verifier) as Arc<dyn TokenVerifier>,
        user_repo: Arc::clone(&user_repo) as Arc<dyn UserRepository>,
        ws_ticket_store: Arc::new(NoopWsTicketStore),
        tma_exchanger: Arc::new(NoopTmaExchanger),
    };

    let runs_services = RunsServices {
        repo: Arc::clone(&runs_repo) as Arc<dyn RunsRepository>,
        token_store: Arc::clone(&token_store) as Arc<dyn RunTokenStore>,
        playtime_tracker: Arc::clone(&playtime_tracker) as Arc<dyn PlaytimeTracker>,
        anticheat,
    };

    let state = AppState::new(cfg, pg, valkey, idwick)
        .with_auth_services(auth_services)
        .with_catalog_repo(Arc::clone(&catalog_repo) as Arc<dyn CatalogRepository>)
        .with_daily_services(DailyServices::in_memory())
        .with_progression_services(ProgressionServices::in_memory())
        .with_runs_services(runs_services)
        .with_leaderboard_services(LeaderboardServices::in_memory());

    let router = build_router(state);

    Ok(TestHarness {
        _static_dir: static_dir,
        router,
        verifier,
        user_repo,
        token_store,
        playtime_tracker,
        runs_repo,
    })
}

fn register_user(
    harness: &TestHarness,
    token: &str,
    sub: &str,
    username: &str,
    role: UserRole,
    profile_json: Value,
) -> Result<UserRecord, Box<dyn Error>> {
    let user = make_user(sub, username, role, profile_json);
    harness.user_repo.seed(user.clone())?;
    let roles = match role {
        UserRole::Admin => vec!["gamehub:admin".to_owned()],
        UserRole::Moderator => vec!["gamehub:moderator".to_owned()],
        UserRole::User => Vec::new(),
    };
    harness.verifier.insert(
        token,
        VerifiedIdentity {
            sub: sub.to_owned(),
            username: Some(username.to_owned()),
            display_name: Some(username.to_owned()),
            avatar_url: None,
            roles,
            ..VerifiedIdentity::default()
        },
    )?;
    Ok(user)
}

fn make_compressed_replay_b64(tick_offset: u32) -> Result<(String, Vec<u8>), Box<dyn Error>> {
    let mut log = ReplayLog::new(1);
    log.push(ReplayEvent {
        tick: tick_offset,
        action: 1,
        value: 1,
    })?;
    log.push(ReplayEvent {
        tick: tick_offset + 100,
        action: 2,
        value: 3,
    })?;
    let raw = log.encode_postcard()?;
    let compressed = compress_zstd(&raw, 3)?;
    Ok((STANDARD.encode(&compressed), compressed))
}

async fn send_json(
    router: &axum::Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    body: Option<Value>,
) -> Result<(StatusCode, Vec<u8>), Box<dyn Error>> {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(token) = bearer {
        builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
    }
    let req = if let Some(payload) = body {
        builder
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_vec(&payload)?))?
    } else {
        builder.body(Body::empty())?
    };

    let resp = router.clone().oneshot(req).await?;
    let status = resp.status();
    let bytes = resp.into_body().collect().await?.to_bytes().to_vec();
    Ok((status, bytes))
}

// ---------------------------------------------------------------------------
// Unit & Router integration tests
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn start_and_submit_produces_verified_flagged_and_rejected_verdicts()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    register_user(
        &harness,
        "tok-alice",
        "sub-alice",
        "alice",
        UserRole::User,
        json!({}),
    )?;

    // 1) Verified run
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-alice"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic", "device_type": "desktop" })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let started: StartRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(started.engine_version, 1);
    assert_eq!(started.expires_in_sec, RUN_TOKEN_TTL_SECS);
    assert_ne!(started.seed, "");

    let (replay1_b64, replay1_bytes) = make_compressed_replay_b64(10)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-alice"),
        Some(json!({
            "run_token": started.run_token,
            "score": 1500,
            "duration_ms": 45_000,
            "metadata": { "apples": 15 },
            "replay_blob": replay1_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let verified: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(verified.anticheat_status, AnticheatStatus::Verified);
    assert!(verified.anticheat_reason.is_none());
    assert!(verified.is_new_best);
    assert_eq!(verified.score, 1500);

    // Personal best replay MUST be retained
    let stored = harness
        .runs_repo
        .get_stored_run(verified.run_id)?
        .ok_or("expected stored verified run")?;
    assert_eq!(stored.replay_blob, Some(replay1_bytes));

    // 2) Flagged run (should NOT update best_scores, MUST retain replay_blob for moderation)
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-alice"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started_flag: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (replay2_b64, replay2_bytes) = make_compressed_replay_b64(20)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-alice"),
        Some(json!({
            "run_token": started_flag.run_token,
            "score": 777_777,
            "duration_ms": 30_000,
            "replay_blob": replay2_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let flagged: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(flagged.anticheat_status, AnticheatStatus::Flagged);
    assert_eq!(
        flagged.anticheat_reason.as_deref(),
        Some("suspicious_input_cadence")
    );
    assert!(!flagged.is_new_best);
    let stored_flagged = harness
        .runs_repo
        .get_stored_run(flagged.run_id)?
        .ok_or("expected stored flagged run")?;
    assert_eq!(stored_flagged.replay_blob, Some(replay2_bytes));

    // 3) Rejected run (should NOT update best_scores and NOT retain replay_blob)
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-alice"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started_rej: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (replay3_b64, _) = make_compressed_replay_b64(30)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-alice"),
        Some(json!({
            "run_token": started_rej.run_token,
            "score": 999_999,
            "duration_ms": 10_000,
            "replay_blob": replay3_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let rejected: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(rejected.anticheat_status, AnticheatStatus::Rejected);
    assert_eq!(
        rejected.anticheat_reason.as_deref(),
        Some("impossible_score_override")
    );
    assert!(!rejected.is_new_best);
    let stored_rejected = harness
        .runs_repo
        .get_stored_run(rejected.run_id)?
        .ok_or("expected stored rejected run")?;
    assert!(stored_rejected.replay_blob.is_none());

    // Flagged and rejected runs must return 404 on GET /api/v1/runs/{id}
    let (status, _) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}", flagged.run_id),
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}", rejected.run_id),
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    Ok(())
}

#[tokio::test]
async fn reusing_run_token_and_foreign_user_token_are_rejected() -> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    register_user(
        &harness,
        "tok-a",
        "sub-a",
        "player_a",
        UserRole::User,
        json!({}),
    )?;
    register_user(
        &harness,
        "tok-b",
        "sub-b",
        "player_b",
        UserRole::User,
        json!({}),
    )?;

    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-a"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (replay_b64, _) = make_compressed_replay_b64(1)?;

    // First submit succeeds
    let (status, _) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-a"),
        Some(json!({
            "run_token": started.run_token,
            "score": 100,
            "duration_ms": 15_000,
            "replay_blob": replay_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);

    // Reusing the exact same run_token fails (atomic GETDEL single-use)
    let (second_replay_b64, _) = make_compressed_replay_b64(2)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-a"),
        Some(json!({
            "run_token": started.run_token,
            "score": 200,
            "duration_ms": 15_000,
            "replay_blob": second_replay_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "unauthorized");

    // Foreign user trying to submit with user A's fresh token is rejected
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-a"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started2: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-b"),
        Some(json!({
            "run_token": started2.run_token,
            "score": 200,
            "duration_ms": 15_000,
            "replay_blob": second_replay_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "unauthorized");

    Ok(())
}

#[tokio::test]
async fn zstd_decompression_bomb_and_oversized_replay_blob_are_rejected()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(false)?;
    register_user(
        &harness,
        "tok-bomb",
        "sub-bomb",
        "bomber",
        UserRole::User,
        json!({}),
    )?;

    // 1) zstd decompression bomb: 200 KiB of zeroes compressed to < 100 bytes
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-bomb"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started: StartRunResponse = serde_json::from_slice(&bytes)?;

    let bomb_raw = vec![0_u8; 200 * 1024];
    let bomb_compressed = compress_zstd(&bomb_raw, 19)?;
    assert!(bomb_compressed.len() < 100);

    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-bomb"),
        Some(json!({
            "run_token": started.run_token,
            "score": 100,
            "duration_ms": 15_000,
            "replay_blob": STANDARD.encode(&bomb_compressed)
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "payload_too_large");

    // 2) Oversized compressed replay_blob (> 64 KiB) returns 413 payload_too_large
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-bomb"),
        Some(json!({ "game_slug": "snake", "mode_id": "classic" })),
    )
    .await?;
    let started2: StartRunResponse = serde_json::from_slice(&bytes)?;

    let oversized = vec![0xAB_u8; MAX_REPLAY_BLOB_BYTES + 1];
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-bomb"),
        Some(json!({
            "run_token": started2.run_token,
            "score": 100,
            "duration_ms": 15_000,
            "replay_blob": STANDARD.encode(&oversized)
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "payload_too_large");

    Ok(())
}

#[tokio::test]
async fn server_authoritative_game_returns_403_on_start_and_submit() -> Result<(), Box<dyn Error>> {
    let harness = build_harness(false)?;
    let user = register_user(
        &harness,
        "tok-ttt",
        "sub-ttt",
        "ttt_user",
        UserRole::User,
        json!({}),
    )?;

    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-ttt"),
        Some(json!({ "game_slug": "tic-tac-toe", "mode_id": "classic" })),
    )
    .await?;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "server_authoritative_only");

    // Even if a token were somehow present in store, submit MUST also return 403 server_authoritative_only
    harness.token_store.seed(
        "forced-ttt-token",
        RunTokenPayload {
            user_id: user.id,
            game_slug: "tic-tac-toe".to_owned(),
            mode_id: "classic".to_owned(),
            engine_version: 1,
            season_id: 1,
            seed: "seed-ttt".to_owned(),
            is_daily: false,
            daily_date: None,
            device_type: DeviceType::Desktop,
            started_at: Utc::now(),
        },
    )?;

    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-ttt"),
        Some(json!({
            "run_token": "forced-ttt-token",
            "score": 100,
            "duration_ms": 5_000
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "server_authoritative_only");

    Ok(())
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn daily_replay_is_hidden_from_others_until_next_utc_midnight() -> Result<(), Box<dyn Error>>
{
    let harness = build_harness(true)?;
    let owner = register_user(
        &harness,
        "tok-owner",
        "sub-owner",
        "owner",
        UserRole::User,
        json!({}),
    )?;
    register_user(
        &harness,
        "tok-other",
        "sub-other",
        "other",
        UserRole::User,
        json!({}),
    )?;
    register_user(
        &harness,
        "tok-mod",
        "sub-mod",
        "moderator",
        UserRole::Moderator,
        json!({}),
    )?;

    // Start & submit today's Daily run as owner
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-owner"),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "is_daily": true
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let started: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (replay_b64, replay_bytes) = make_compressed_replay_b64(5)?;

    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-owner"),
        Some(json!({
            "run_token": started.run_token,
            "score": 900,
            "duration_ms": 20_000,
            "replay_blob": replay_b64
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let submitted: SubmitRunResponse = serde_json::from_slice(&bytes)?;

    // Another user requesting today's Daily replay is denied (403 forbidden)
    let (status, bytes) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}/replay", submitted.run_id),
        Some("tok-other"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "forbidden");

    // Anonymous guest is also denied (403 forbidden)
    let (status, _) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}/replay", submitted.run_id),
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Owner succeeds immediately (returns decompressed raw replay payload)
    let expected_raw_replay = gamehub_api::modules::anticheat::decompress_zstd_bounded(
        &replay_bytes,
        gamehub_api::modules::anticheat::MAX_DECODED_REPLAY_BYTES,
    )?;
    let (status, body) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}/replay", submitted.run_id),
        Some("tok-owner"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, expected_raw_replay);

    // Moderator succeeds immediately
    let (status, body) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}/replay", submitted.run_id),
        Some("tok-mod"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, expected_raw_replay);

    // Yesterday's Daily run replay succeeds for any user (past 00:00 UTC next day)
    let yesterday = (Utc::now() - Duration::days(1)).date_naive();
    let yesterday_run = GameRunRecord {
        id: Uuid::now_v7(),
        user_id: owner.id,
        game_slug: "snake".to_owned(),
        mode_id: "classic".to_owned(),
        engine_version: 1,
        season_id: 1,
        device_type: DeviceType::Desktop,
        score: 1200,
        duration_ms: 25_000,
        is_daily: true,
        daily_date: Some(yesterday),
        seed: "yesterday-daily-seed".to_owned(),
        metadata_json: json!({}),
        replay_sha256: None,
        replay_blob: Some(replay_bytes.clone()),
        anticheat_status: AnticheatStatus::Verified,
        anticheat_reason: None,
        match_id: None,
        created_at: Utc::now() - Duration::days(1),
    };
    harness.runs_repo.seed_run(yesterday_run.clone())?;

    let (status, body) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}/replay", yesterday_run.id),
        Some("tok-other"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, expected_raw_replay);

    Ok(())
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn challenge_run_id_reuses_verified_public_seed_and_rejects_unverified_or_private()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    let public_owner = register_user(
        &harness,
        "tok-pub",
        "sub-pub",
        "pub_user",
        UserRole::User,
        json!({}),
    )?;
    let private_owner = register_user(
        &harness,
        "tok-priv",
        "sub-priv",
        "priv_user",
        UserRole::User,
        json!({ "privacy": { "public_runs": false } }),
    )?;
    register_user(
        &harness,
        "tok-challenger",
        "sub-chal",
        "challenger",
        UserRole::User,
        json!({}),
    )?;

    let public_verified = GameRunRecord {
        id: Uuid::now_v7(),
        user_id: public_owner.id,
        game_slug: "snake".to_owned(),
        mode_id: "classic".to_owned(),
        engine_version: 1,
        season_id: 1,
        device_type: DeviceType::Desktop,
        score: 2500,
        duration_ms: 40_000,
        is_daily: false,
        daily_date: None,
        seed: "challenge-seed-abc123".to_owned(),
        metadata_json: json!({}),
        replay_sha256: None,
        replay_blob: None,
        anticheat_status: AnticheatStatus::Verified,
        anticheat_reason: None,
        match_id: None,
        created_at: Utc::now(),
    };
    harness.runs_repo.seed_run(public_verified.clone())?;

    let private_verified = GameRunRecord {
        id: Uuid::now_v7(),
        user_id: private_owner.id,
        seed: "private-seed-xyz".to_owned(),
        ..public_verified.clone()
    };
    harness.runs_repo.seed_run(private_verified.clone())?;

    let flagged_run = GameRunRecord {
        id: Uuid::now_v7(),
        user_id: public_owner.id,
        seed: "flagged-seed".to_owned(),
        anticheat_status: AnticheatStatus::Flagged,
        ..public_verified.clone()
    };
    harness.runs_repo.seed_run(flagged_run.clone())?;

    // Valid challenge reuses exact seed
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-challenger"),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "challenge_run_id": public_verified.id
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let started: StartRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(started.seed, "challenge-seed-abc123");

    // Challenging a private run by another user is rejected (404)
    let (status, _) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-challenger"),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "challenge_run_id": private_verified.id
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Owner CAN challenge their own private run
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-priv"),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "challenge_run_id": private_verified.id
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let own_started: StartRunResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(own_started.seed, "private-seed-xyz");

    // Challenging a flagged run is rejected (404)
    let (status, _) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-challenger"),
        Some(json!({
            "game_slug": "snake",
            "mode_id": "classic",
            "challenge_run_id": flagged_run.id
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // GET /api/v1/runs/{id} respects privacy: public visible to guest, private hidden from others, visible to owner
    let (status, bytes) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}", public_verified.id),
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let detail: RunDetailResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(detail.seed, "challenge-seed-abc123");

    let (status, _) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}", private_verified.id),
        Some("tok-challenger"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = send_json(
        &harness.router,
        Method::GET,
        &format!("/api/v1/runs/{}", private_verified.id),
        Some("tok-priv"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);

    Ok(())
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn best_scores_respect_asc_and_desc_sort_orders_and_replay_dedup()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(true)?;
    register_user(
        &harness,
        "tok-sort",
        "sub-sort",
        "sorter",
        UserRole::User,
        json!({}),
    )?;

    // Sprint mode has sortOrder = "asc" (lower time_ms is better)
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-sort"),
        Some(json!({ "game_slug": "snake", "mode_id": "sprint" })),
    )
    .await?;
    let s1: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (rep1, _) = make_compressed_replay_b64(100)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-sort"),
        Some(json!({
            "run_token": s1.run_token,
            "score": 50_000,
            "duration_ms": 50_000,
            "replay_blob": rep1
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let r1: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert!(r1.is_new_best);

    // Submitting identical replay_sha256 again is rejected (422)
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-sort"),
        Some(json!({ "game_slug": "snake", "mode_id": "sprint" })),
    )
    .await?;
    let s_dup: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (status, _) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-sort"),
        Some(json!({
            "run_token": s_dup.run_token,
            "score": 45_000,
            "duration_ms": 45_000,
            "replay_blob": rep1
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Slower time (60_000 > 50_000) is NOT a new best in asc mode (and drops replay_blob)
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-sort"),
        Some(json!({ "game_slug": "snake", "mode_id": "sprint" })),
    )
    .await?;
    let s2: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (rep2, _) = make_compressed_replay_b64(200)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-sort"),
        Some(json!({
            "run_token": s2.run_token,
            "score": 60_000,
            "duration_ms": 60_000,
            "replay_blob": rep2
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let r2: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert!(!r2.is_new_best);
    assert!(
        harness
            .runs_repo
            .get_stored_run(r2.run_id)?
            .ok_or("expected run 2")?
            .replay_blob
            .is_none()
    );

    // Faster time (40_000 < 50_000) IS a new best in asc mode
    let (_, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/start",
        Some("tok-sort"),
        Some(json!({ "game_slug": "snake", "mode_id": "sprint" })),
    )
    .await?;
    let s3: StartRunResponse = serde_json::from_slice(&bytes)?;
    let (rep3, _) = make_compressed_replay_b64(300)?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/runs/submit",
        Some("tok-sort"),
        Some(json!({
            "run_token": s3.run_token,
            "score": 40_000,
            "duration_ms": 40_000,
            "replay_blob": rep3
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let r3: SubmitRunResponse = serde_json::from_slice(&bytes)?;
    assert!(r3.is_new_best);
    assert!(
        harness
            .runs_repo
            .get_stored_run(r3.run_id)?
            .ok_or("expected run 3")?
            .replay_blob
            .is_some()
    );

    Ok(())
}

#[tokio::test]
async fn playtime_enforces_delta_bounds_and_wall_clock_interval() -> Result<(), Box<dyn Error>> {
    let harness = build_harness(false)?;
    let user = register_user(
        &harness,
        "tok-pt",
        "sub-pt",
        "pt_user",
        UserRole::User,
        json!({}),
    )?;

    // Out-of-range delta_sec -> 422
    for bad in [0_i64, -10, 61] {
        let (status, _) = send_json(
            &harness.router,
            Method::POST,
            "/api/v1/games/snake/playtime",
            Some("tok-pt"),
            Some(json!({ "delta_sec": bad })),
        )
        .await?;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    // First valid report succeeds
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/games/snake/playtime",
        Some("tok-pt"),
        Some(json!({ "delta_sec": 45 })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let pt1: PlaytimeResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(pt1.game_slug, "snake");
    assert_eq!(pt1.playtime_sec, 45);
    assert_eq!(pt1.sessions_count, 1);

    // Immediate second report violates wall_clock_elapsed -> 429 rate_limited
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/games/snake/playtime",
        Some("tok-pt"),
        Some(json!({ "delta_sec": 30 })),
    )
    .await?;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    let err: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(err.error.code, "rate_limited");

    // Simulate 65 seconds elapsed -> next report accepted and accumulates playtime
    harness
        .playtime_tracker
        .set_last_ping(user.id, "snake", Utc::now() - Duration::seconds(65))?;
    let (status, bytes) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/games/snake/playtime",
        Some("tok-pt"),
        Some(json!({ "delta_sec": 60 })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let pt2: PlaytimeResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(pt2.playtime_sec, 105);

    // Unknown game -> 404
    let (status, _) = send_json(
        &harness.router,
        Method::POST,
        "/api/v1/games/nonexistent/playtime",
        Some("tok-pt"),
        Some(json!({ "delta_sec": 10 })),
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    Ok(())
}

/// Auto-registered plugin validator verifying `inventory::collect!` / `inventory::submit!` discovery.
struct InventoryPluginValidator;

impl GameValidator for InventoryPluginValidator {
    fn slug(&self) -> &'static str {
        "inventory-test-game"
    }

    fn validate(&self, input: &ValidationInput) -> ValidationVerdict {
        ValidationVerdict::verified(Some(input.claimed_score + 1))
    }
}

inventory::submit! {
    ValidatorRegistration {
        slug: "inventory-test-game",
        factory: || Arc::new(InventoryPluginValidator),
    }
}

#[test]
fn validator_registry_auto_discovers_inventory_registrations_and_falls_back() {
    let registry = ValidatorRegistry::from_inventory();
    assert!(registry.has_custom_validator("inventory-test-game"));
    assert!(!registry.has_custom_validator("unregistered-game"));

    let resolved = registry.resolve("inventory-test-game");
    assert_eq!(resolved.slug(), "inventory-test-game");

    let fallback = registry.resolve("unregistered-game");
    assert_eq!(fallback.slug(), "*");
}

#[test]
fn openapi_includes_all_runs_and_playtime_endpoints() -> Result<(), Box<dyn Error>> {
    let doc = build_openapi();
    let json = serde_json::to_value(&doc)?;
    let paths = json
        .get("paths")
        .and_then(Value::as_object)
        .ok_or("missing paths object in OpenAPI")?;

    for expected in [
        "/api/v1/runs/start",
        "/api/v1/runs/submit",
        "/api/v1/runs/{run_id}",
        "/api/v1/runs/{run_id}/replay",
        "/api/v1/games/{slug}/playtime",
    ] {
        assert!(
            paths.contains_key(expected),
            "OpenAPI spec missing path {expected}"
        );
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Live PostgreSQL 18 + Valkey 9 integration test (gated on env vars)
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn live_pg18_and_valkey9_runs_lifecycle_and_playtime() -> Result<(), Box<dyn Error>> {
    let (Ok(database_url), Ok(valkey_url)) = (
        std::env::var("TEST_DATABASE_URL"),
        std::env::var("TEST_VALKEY_URL"),
    ) else {
        eprintln!(
            "skipping live runs integration test (TEST_DATABASE_URL / TEST_VALKEY_URL not set)"
        );
        return Ok(());
    };
    if database_url.trim().is_empty() || valkey_url.trim().is_empty() {
        return Ok(());
    }

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(database_url.trim())
        .await?;
    run_migrations(&pool).await?;

    let normalized_valkey = valkey_url
        .trim()
        .replace("valkeys://", "rediss://")
        .replace("valkey://", "redis://");
    let valkey_cfg = ValkeyConfig::from_url(&normalized_valkey)?;
    let valkey = ValkeyClient::new(valkey_cfg, None, None, None);
    let _task = valkey.init().await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let short = &suffix[..8];
    let slug = format!("snake-live-{short}");

    let user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, profile_json)
         VALUES ($1, $2, 'Live Runs Tester', $3)
         RETURNING id",
    )
    .bind(format!("sub-runs-live-{short}"))
    .bind(format!("runs_live_{short}"))
    .bind(json!({ "privacy": { "public_runs": false } }))
    .fetch_one(&pool)
    .await?;

    sqlx::query(
        "INSERT INTO games (slug, version, engine_version, current_season_id, category, accent, config_json)
         VALUES ($1, '1.0.0', 1, 1, 'arcade', 'emerald', $2)",
    )
    .bind(&slug)
    .bind(json!({
        "slug": slug,
        "anticheat": { "strategy": "deterministic_replay" },
        "modes": [
            { "id": "classic", "sortOrder": "desc", "dailyEligible": true },
            { "id": "sprint", "sortOrder": "asc", "dailyEligible": true }
        ]
    }))
    .execute(&pool)
    .await?;

    // 1) ValkeyRunTokenStore SET EX 14400 + atomic GETDEL
    let token_store = ValkeyRunTokenStore::new(valkey.clone());
    let run_token = generate_run_token()?;
    let payload = RunTokenPayload {
        user_id,
        game_slug: slug.clone(),
        mode_id: "classic".to_owned(),
        engine_version: 1,
        season_id: 1,
        seed: "live-seed-001".to_owned(),
        is_daily: false,
        daily_date: None,
        device_type: DeviceType::Desktop,
        started_at: Utc::now(),
    };
    token_store
        .store_token(&run_token, &payload, RUN_TOKEN_TTL_SECS)
        .await?;

    let ttl: i64 = valkey.ttl(ValkeyRunTokenStore::key(&run_token)).await?;
    assert!(
        (14_350..=14_400).contains(&ttl),
        "expected ~14400s TTL on run:token, got {ttl}"
    );

    let first_consume = token_store.consume_token(&run_token).await?;
    assert_eq!(first_consume, Some(payload));
    let second_consume = token_store.consume_token(&run_token).await?;
    assert!(
        second_consume.is_none(),
        "GETDEL must consume run_token atomically"
    );

    // 2) ValkeyPlaytimeTracker atomic Lua wall-clock guard
    let pt_tracker = ValkeyPlaytimeTracker::new(valkey.clone());
    let t0 = Utc::now();
    pt_tracker.check_and_record(user_id, &slug, 45, t0).await?;
    let immediate = pt_tracker
        .check_and_record(user_id, &slug, 30, t0 + Duration::seconds(5))
        .await;
    assert!(immediate.is_err());
    pt_tracker
        .check_and_record(user_id, &slug, 60, t0 + Duration::seconds(65))
        .await?;

    // 3) PgRunsRepository: insert_run (dedup + selective replay_blob), upsert_best_score (desc & asc), get_run_by_id (privacy), record_playtime
    let repo = PgRunsRepository::new(pool.clone());
    let (_, replay1) = make_compressed_replay_b64(11)?;
    let (_, replay2) = make_compressed_replay_b64(22)?;
    let (_, replay3) = make_compressed_replay_b64(33)?;

    let run1 = repo
        .insert_run(InsertRunParams {
            user_id,
            game_slug: slug.clone(),
            mode_id: "classic".to_owned(),
            engine_version: 1,
            season_id: 1,
            device_type: DeviceType::Desktop,
            score: 1000,
            duration_ms: 20_000,
            is_daily: false,
            daily_date: None,
            seed: "live-seed-001".to_owned(),
            metadata_json: json!({ "apples": 10 }),
            replay_sha256: Some(vec![1_u8; 32]),
            replay_blob: Some(replay1.clone()),
            anticheat_status: AnticheatStatus::Verified,
            anticheat_reason: None,
            sort_order: ModeSortOrder::Desc,
            leaderboard_banned: false,
        })
        .await?;
    assert!(run1.replay_blob.is_some());
    assert!(repo.upsert_best_score(&run1, ModeSortOrder::Desc).await?);

    // Duplicate replay_sha256 rejected
    let dup = repo
        .insert_run(InsertRunParams {
            user_id,
            game_slug: slug.clone(),
            mode_id: "classic".to_owned(),
            engine_version: 1,
            season_id: 1,
            device_type: DeviceType::Desktop,
            score: 2000,
            duration_ms: 25_000,
            is_daily: false,
            daily_date: None,
            seed: "live-seed-dup".to_owned(),
            metadata_json: json!({}),
            replay_sha256: Some(vec![1_u8; 32]),
            replay_blob: Some(replay1.clone()),
            anticheat_status: AnticheatStatus::Verified,
            anticheat_reason: None,
            sort_order: ModeSortOrder::Desc,
            leaderboard_banned: false,
        })
        .await;
    assert!(dup.is_err());

    // Lower score in desc mode -> NOT new best, replay_blob NOT persisted
    let run2 = repo
        .insert_run(InsertRunParams {
            user_id,
            game_slug: slug.clone(),
            mode_id: "classic".to_owned(),
            engine_version: 1,
            season_id: 1,
            device_type: DeviceType::Desktop,
            score: 500,
            duration_ms: 15_000,
            is_daily: false,
            daily_date: None,
            seed: "live-seed-002".to_owned(),
            metadata_json: json!({}),
            replay_sha256: Some(vec![2_u8; 32]),
            replay_blob: Some(replay2),
            anticheat_status: AnticheatStatus::Verified,
            anticheat_reason: None,
            sort_order: ModeSortOrder::Desc,
            leaderboard_banned: false,
        })
        .await?;
    assert!(run2.replay_blob.is_none());
    assert!(!repo.upsert_best_score(&run2, ModeSortOrder::Desc).await?);

    // Asc mode: lower score IS new best
    let sprint1 = repo
        .insert_run(InsertRunParams {
            user_id,
            game_slug: slug.clone(),
            mode_id: "sprint".to_owned(),
            engine_version: 1,
            season_id: 1,
            device_type: DeviceType::Desktop,
            score: 55_000,
            duration_ms: 55_000,
            is_daily: false,
            daily_date: None,
            seed: "live-sprint-1".to_owned(),
            metadata_json: json!({}),
            replay_sha256: Some(vec![3_u8; 32]),
            replay_blob: Some(replay3.clone()),
            anticheat_status: AnticheatStatus::Verified,
            anticheat_reason: None,
            sort_order: ModeSortOrder::Asc,
            leaderboard_banned: false,
        })
        .await?;
    assert!(repo.upsert_best_score(&sprint1, ModeSortOrder::Asc).await?);

    let sprint2 = repo
        .insert_run(InsertRunParams {
            user_id,
            game_slug: slug.clone(),
            mode_id: "sprint".to_owned(),
            engine_version: 1,
            season_id: 1,
            device_type: DeviceType::Desktop,
            score: 41_000,
            duration_ms: 41_000,
            is_daily: false,
            daily_date: None,
            seed: "live-sprint-2".to_owned(),
            metadata_json: json!({}),
            replay_sha256: Some(vec![4_u8; 32]),
            replay_blob: Some(replay3),
            anticheat_status: AnticheatStatus::Verified,
            anticheat_reason: None,
            sort_order: ModeSortOrder::Asc,
            leaderboard_banned: false,
        })
        .await?;
    assert!(repo.upsert_best_score(&sprint2, ModeSortOrder::Asc).await?);

    // Owner privacy flag resolved from users.profile_json
    let loaded = repo
        .get_run_by_id(run1.id)
        .await?
        .ok_or("expected run1 from get_run_by_id")?;
    assert!(!loaded.owner_runs_public);
    assert_eq!(loaded.run.score, 1000);

    // Playtime persistence
    let stats1 = repo.record_playtime(user_id, &slug, 45).await?;
    assert_eq!(stats1.playtime_sec, 45);
    assert_eq!(stats1.sessions_count, 1);
    let stats2 = repo.record_playtime(user_id, &slug, 60).await?;
    assert_eq!(stats2.playtime_sec, 105);

    // Cleanup DB rows and Valkey key
    let _: i64 = valkey
        .del(ValkeyPlaytimeTracker::key(user_id, &slug))
        .await?;
    sqlx::query("DELETE FROM best_scores WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM game_runs WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM user_game_stats WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM games WHERE slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user_id)
        .execute(&pool)
        .await?;

    Ok(())
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn submit_run_accepts_raw_ghr1_replay_compresses_it_and_updates_leaderboard()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness(false)?;
    let user = register_user(
        &harness,
        "ghr1-tok",
        "sub-ghr1-player",
        "ghr1_player",
        UserRole::User,
        json!({}),
    )?;

    // 1. Start a Snake run (with mobile device_type)
    let start_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/runs/start")
        .header(AUTHORIZATION, "Bearer ghr1-tok")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "game_slug": "snake",
                "mode_id": "classic",
                "device_type": "mobile"
            })
            .to_string(),
        ))?;
    let start_resp = harness.router.clone().oneshot(start_req).await?;
    assert_eq!(start_resp.status(), StatusCode::OK);
    let start_bytes = start_resp.into_body().collect().await?.to_bytes();
    let started: StartRunResponse = serde_json::from_slice(&start_bytes)?;

    // 2. Build raw uncompressed GHR1 replay (matching @gamehub/game-sdk ReplayRecorder.encode())
    let mut raw_ghr1 = Vec::new();
    raw_ghr1.extend_from_slice(b"GHR1");
    raw_ghr1.push(1); // format version
    raw_ghr1.push(1); // engine version
    let seed_bytes = started.seed.as_bytes();
    let seed_len = u8::try_from(seed_bytes.len())?;
    raw_ghr1.push(seed_len);
    raw_ghr1.extend_from_slice(seed_bytes);
    raw_ghr1.push(0); // 0 events -> deterministic snake score = 0

    // 3. Submit raw GHR1 base64 (uncompressed)
    let submit_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/runs/submit")
        .header(AUTHORIZATION, "Bearer ghr1-tok")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "run_token": started.run_token,
                "score": 0,
                "duration_ms": 6200,
                "replay_blob": STANDARD.encode(&raw_ghr1),
                "metadata": { "apples": 0 }
            })
            .to_string(),
        ))?;
    let submit_resp = harness.router.clone().oneshot(submit_req).await?;
    let submit_status = submit_resp.status();
    let submit_bytes = submit_resp.into_body().collect().await?.to_bytes();
    assert_eq!(
        submit_status,
        StatusCode::OK,
        "submit failed: {}",
        String::from_utf8_lossy(&submit_bytes)
    );
    let submitted: SubmitRunResponse = serde_json::from_slice(&submit_bytes)?;
    assert_eq!(submitted.anticheat_status, AnticheatStatus::Verified);
    assert!(submitted.is_new_best);
    assert_eq!(submitted.rank, Some(1));
    assert_eq!(submitted.total_players, Some(1));

    // 4. Verify the run appears in GET /api/v1/leaderboards/snake/classic
    let lb_req = Request::builder()
        .method(Method::GET)
        .uri("/api/v1/leaderboards/snake/classic?device=mobile&period=all_time&scope=all")
        .header(AUTHORIZATION, "Bearer ghr1-tok")
        .body(Body::empty())?;
    let lb_resp = harness.router.clone().oneshot(lb_req).await?;
    assert_eq!(lb_resp.status(), StatusCode::OK);
    let lb_bytes = lb_resp.into_body().collect().await?.to_bytes();
    let lb: Value = serde_json::from_slice(&lb_bytes)?;
    assert_eq!(lb["total_players"], json!(1));
    assert_eq!(lb["entries"][0]["user_id"], json!(user.id.to_string()));
    assert_eq!(lb["entries"][0]["is_me"], json!(true));
    assert_eq!(lb["me"]["rank"], json!(1));

    // 5. Verify stored replay blob is normalized to zstd, while GET /replay returns raw GHR1 bytes
    let stored_run = harness
        .runs_repo
        .get_run_by_id(submitted.run_id)
        .await?
        .ok_or("expected stored run")?;
    let stored_blob = stored_run
        .run
        .replay_blob
        .ok_or("expected stored replay_blob")?;
    assert!(
        stored_blob.starts_with(&[0x28, 0xB5, 0x2F, 0xFD]),
        "expected zstd-compressed stored replay"
    );

    let replay_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/v1/runs/{}/replay", submitted.run_id))
        .header(AUTHORIZATION, "Bearer ghr1-tok")
        .body(Body::empty())?;
    let replay_resp = harness.router.clone().oneshot(replay_req).await?;
    assert_eq!(replay_resp.status(), StatusCode::OK);
    let replay_bytes = replay_resp.into_body().collect().await?.to_bytes();
    assert_eq!(
        replay_bytes.as_ref(),
        raw_ghr1.as_slice(),
        "expected decompressed raw GHR1 replay bytes"
    );

    Ok(())
}
