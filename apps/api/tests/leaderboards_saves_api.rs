use std::collections::HashMap;
use std::error::Error;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use chrono::{DateTime, Duration, Utc};
use fred::clients::Client as ValkeyClient;
use fred::interfaces::ClientLike;
use fred::prelude::KeysInterface;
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
use gamehub_api::core::models::{GameRecord, UserRecord, UserRole};
use gamehub_api::core::models_runs::{
    AnticheatStatus, DeviceType, GameRunRecord, MAX_GAME_SAVE_PAYLOAD_BYTES, UserGameStatsRecord,
};
use gamehub_api::core::state::AppState;
use gamehub_api::modules::anticheat::{AnticheatEngine, ValidatorRegistry};
use gamehub_api::modules::catalog::{
    CatalogFuture, CatalogRepository, ModeSortOrder, ParsedGameManifest, PgCatalogRepository,
    SyncSummary,
};
use gamehub_api::modules::daily::DailyServices;
use gamehub_api::modules::leaderboards::{
    DAILY_LEADERBOARD_TTL_SECS, InMemoryLeaderboardRepository, InMemoryLeaderboardStore,
    LeaderboardDeviceFilter, LeaderboardPeriod, LeaderboardRepository, LeaderboardResponse,
    LeaderboardScope, LeaderboardServices, LeaderboardStore, LeaderboardUserProfile,
    PgLeaderboardRepository, RecordScoreParams, ValkeyLeaderboardStore,
    WEEKLY_LEADERBOARD_TTL_SECS, leaderboard_key, warmup_leaderboards,
};
use gamehub_api::modules::progression::ProgressionServices;
use gamehub_api::modules::runs::{
    InsertRunParams, PlaytimeTracker, RunTokenPayload, RunTokenStore, RunWithOwnerPrivacy,
    RunsFuture, RunsRepository, RunsServices, StartRunResponse, SubmitRunResponse,
    score_beats_existing,
};
use gamehub_api::modules::saves::{
    DeleteGameSaveResponse, GameSaveResponse, InMemorySavesRepository, PgSavesRepository,
    SaveUpsertOutcome, SavesRepository, UpsertSaveParams,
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
        Box::pin(async { Err(AppError::service_unavailable("unused in test")) })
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

type BestScoreKey = (Uuid, String, String, i32, DeviceType);

struct InMemoryRunsRepo {
    runs: Mutex<HashMap<Uuid, GameRunRecord>>,
    best_scores: Mutex<HashMap<BestScoreKey, (i64, Uuid)>>,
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
                .map_err(|_| AppError::internal("runs poisoned"))?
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
                .map_err(|_| AppError::internal("runs poisoned"))?
                .get(&run_id)
                .cloned();
            Ok(run.map(|run| RunWithOwnerPrivacy {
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

struct TestHarness {
    _static_dir: TempDir,
    router: axum::Router,
    verifier: Arc<MockTokenVerifier>,
    user_repo: Arc<InMemoryUserRepo>,
    lb_store: Arc<InMemoryLeaderboardStore>,
    lb_repo: Arc<InMemoryLeaderboardRepository>,
    saves_repo: Arc<InMemorySavesRepository>,
}

fn make_tetris_game() -> GameRecord {
    GameRecord {
        slug: "tetris".to_owned(),
        version: "1.0.0".to_owned(),
        engine_version: 1,
        current_season_id: 1,
        category: "puzzle".to_owned(),
        accent: "violet".to_owned(),
        config_json: json!({
            "slug": "tetris",
            "version": "1.0.0",
            "engineVersion": 1,
            "anticheat": { "strategy": "invariants" },
            "modes": [
                {
                    "id": "marathon",
                    "sortOrder": "desc",
                    "scoreUnit": "points",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true
                },
                {
                    "id": "sprint",
                    "sortOrder": "asc",
                    "scoreUnit": "time_ms",
                    "dailyEligible": true,
                    "splitDeviceLeaderboard": true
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

fn build_harness() -> Result<TestHarness, Box<dyn Error>> {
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
    catalog_repo.insert(make_tetris_game())?;

    let lb_store = Arc::new(InMemoryLeaderboardStore::new());
    let lb_repo = Arc::new(InMemoryLeaderboardRepository::new());
    let saves_repo = Arc::new(InMemorySavesRepository::new());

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
            ValidatorRegistry::from_inventory(),
            4,
        ),
    };

    let lb_services = LeaderboardServices {
        store: Arc::clone(&lb_store) as Arc<dyn LeaderboardStore>,
        repo: Arc::clone(&lb_repo) as Arc<dyn LeaderboardRepository>,
    };

    let state = AppState::new(cfg, pg, valkey, idwick)
        .with_auth_services(auth_services)
        .with_catalog_repo(Arc::clone(&catalog_repo) as Arc<dyn CatalogRepository>)
        .with_daily_services(DailyServices::in_memory())
        .with_progression_services(ProgressionServices::in_memory())
        .with_runs_services(runs_services)
        .with_leaderboard_services(lb_services)
        .with_saves_repo(Arc::clone(&saves_repo) as Arc<dyn SavesRepository>);

    Ok(TestHarness {
        _static_dir: static_dir,
        router: build_router(state),
        verifier,
        user_repo,
        lb_store,
        lb_repo,
        saves_repo,
    })
}

fn seed_user(
    harness: &TestHarness,
    token: &str,
    username: &str,
    leaderboard_banned: bool,
) -> Result<UserRecord, Box<dyn Error>> {
    let now = Utc::now();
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
        xp: 1200,
        level: 5,
        daily_streak: 3,
        daily_last_completed: None,
        streak_freezes_left: 2,
        streak_freeze_reset_at: now.date_naive(),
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
    harness.lb_repo.seed_profile(LeaderboardUserProfile {
        user_id: user.id,
        username: user.username.clone(),
        display_name: user.display_name.clone(),
        avatar_url: user.avatar_url.clone(),
        level: user.level,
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

async fn start_and_submit_run(
    router: &axum::Router,
    token: &str,
    mode_id: &str,
    device_type: &str,
    score: i64,
) -> Result<SubmitRunResponse, Box<dyn Error>> {
    let (status, _, start_bytes) = send_json(
        router,
        Method::POST,
        "/api/v1/runs/start",
        Some(token),
        Some(json!({
            "game_slug": "tetris",
            "mode_id": mode_id,
            "device_type": device_type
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
            "duration_ms": 42_000,
            "metadata": { "lines": 40 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    Ok(serde_json::from_slice(&submit_bytes)?)
}

// ---------------------------------------------------------------------------
// Leaderboard Router & Submit Integration Tests
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn leaderboards_desc_and_asc_exact_rank_monotonicity_and_cache_control()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness()?;
    let alice = seed_user(&harness, "tok-alice", "alice", false)?;
    let bob = seed_user(&harness, "tok-bob", "bob", false)?;
    let carol = seed_user(&harness, "tok-carol", "carol", false)?;
    let banned = seed_user(&harness, "tok-banned", "cheater", true)?;

    // DESC mode (marathon): higher score wins.
    let sub_a =
        start_and_submit_run(&harness.router, "tok-alice", "marathon", "desktop", 1500).await?;
    assert_eq!(sub_a.anticheat_status, AnticheatStatus::Verified);
    assert_eq!(sub_a.rank, Some(1));
    assert_eq!(sub_a.total_players, Some(1));

    let sub_b =
        start_and_submit_run(&harness.router, "tok-bob", "marathon", "mobile", 3200).await?;
    assert_eq!(sub_b.rank, Some(1));
    assert_eq!(sub_b.total_players, Some(2));

    let sub_c =
        start_and_submit_run(&harness.router, "tok-carol", "marathon", "desktop", 2100).await?;
    assert_eq!(sub_c.rank, Some(2));
    assert_eq!(sub_c.total_players, Some(3));

    // Monotonicity (GT): Bob submits a worse run (900 < 3200) -> stays #1 with 3200!
    let sub_b_worse =
        start_and_submit_run(&harness.router, "tok-bob", "marathon", "mobile", 900).await?;
    assert!(!sub_b_worse.is_new_best);
    assert_eq!(sub_b_worse.rank, Some(1));
    assert_eq!(sub_b_worse.total_players, Some(3));

    // leaderboard_banned user's run is NOT added to ZSET and returns rank=None.
    let sub_banned = start_and_submit_run(
        &harness.router,
        "tok-banned",
        "marathon",
        "desktop",
        999_999,
    )
    .await?;
    assert_eq!(sub_banned.rank, None);
    assert_eq!(sub_banned.total_players, None);

    // Public scope=all query sets Cache-Control: public, s-maxage=15, stale-while-revalidate=30
    let (status, headers, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?device=all&period=all_time&scope=all",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("public, s-maxage=15, stale-while-revalidate=30")
    );
    let board: LeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(board.sort_order, ModeSortOrder::Desc);
    assert_eq!(board.total_players, 3);
    assert_eq!(board.entries.len(), 3);
    assert_eq!(board.entries[0].user_id, bob.id);
    assert_eq!(board.entries[0].rank, 1);
    assert_eq!(board.entries[0].score, 3200);
    assert_eq!(board.entries[1].user_id, carol.id);
    assert_eq!(board.entries[1].rank, 2);
    assert_eq!(board.entries[1].score, 2100);
    assert_eq!(board.entries[2].user_id, alice.id);
    assert_eq!(board.entries[2].rank, 3);
    assert_eq!(board.entries[2].score, 1500);
    assert!(board.entries.iter().all(|e| e.user_id != banned.id));

    // Desktop-only filter excludes Bob (mobile), ranking Carol #1 and Alice #2 of 2.
    let (status, _, desk_bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?device=desktop&period=weekly&scope=all",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let desk_board: LeaderboardResponse = serde_json::from_slice(&desk_bytes)?;
    assert_eq!(desk_board.total_players, 2);
    assert_eq!(desk_board.entries[0].user_id, carol.id);
    assert_eq!(desk_board.entries[0].rank, 1);
    assert_eq!(desk_board.entries[1].user_id, alice.id);
    assert_eq!(desk_board.entries[1].rank, 2);

    // ASC mode (sprint): lower time_ms wins!
    let s1 =
        start_and_submit_run(&harness.router, "tok-alice", "sprint", "desktop", 55_000).await?;
    assert_eq!(s1.rank, Some(1));
    let s2 = start_and_submit_run(&harness.router, "tok-bob", "sprint", "desktop", 38_500).await?;
    assert_eq!(s2.rank, Some(1));
    assert_eq!(s2.total_players, Some(2));
    let s3 = start_and_submit_run(&harness.router, "tok-carol", "sprint", "mobile", 44_200).await?;
    assert_eq!(s3.rank, Some(2));
    assert_eq!(s3.total_players, Some(3));

    // Monotonicity (LT): Bob submits a slower sprint (62_000 > 38_500) -> keeps 38_500 (#1).
    let s2_slower =
        start_and_submit_run(&harness.router, "tok-bob", "sprint", "desktop", 62_000).await?;
    assert!(!s2_slower.is_new_best);
    assert_eq!(s2_slower.rank, Some(1));

    let (status, headers, sprint_bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/sprint?device=all&period=daily&scope=all",
        Some("tok-carol"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    // Authenticated requests must be private, no-store.
    assert_eq!(
        headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("private, no-store")
    );
    let sprint_board: LeaderboardResponse = serde_json::from_slice(&sprint_bytes)?;
    assert_eq!(sprint_board.sort_order, ModeSortOrder::Asc);
    assert_eq!(sprint_board.total_players, 3);
    assert_eq!(sprint_board.entries[0].user_id, bob.id);
    assert_eq!(sprint_board.entries[0].score, 38_500);
    assert_eq!(sprint_board.entries[1].user_id, carol.id);
    assert_eq!(sprint_board.entries[1].rank, 2);
    assert!(sprint_board.entries[1].is_me);
    assert_eq!(sprint_board.entries[2].user_id, alice.id);
    assert_eq!(sprint_board.entries[2].rank, 3);
    let me = sprint_board.me.ok_or("expected me summary")?;
    assert_eq!(me.rank, 2);
    assert_eq!(me.total_players, 3);
    assert_eq!(me.score, 44_200);

    Ok(())
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn leaderboards_around_me_and_friends_scopes_enforce_auth_and_return_exact_neighbors()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness()?;
    let now = Utc::now();

    // Seed 15 players with distinct scores (1000, 2000, ..., 15000).
    let mut users = Vec::with_capacity(15);
    for idx in 1_u32..=15 {
        let token = format!("tok-p{idx}");
        let username = format!("player{idx}");
        let user = seed_user(&harness, &token, &username, false)?;
        let score = i64::from(idx) * 1000;
        harness
            .lb_store
            .record_verified_score(RecordScoreParams {
                game_slug: "tetris".to_owned(),
                mode_id: "marathon".to_owned(),
                season_id: 1,
                device_type: DeviceType::Desktop,
                user_id: user.id,
                score,
                sort_order: ModeSortOrder::Desc,
                recorded_at: now,
                daily_date: None,
            })
            .await?;
        users.push((token, user, score));
    }

    // Guest requests to around_me and friends must return 401 unauthorized.
    for scope in ["around_me", "friends"] {
        let (status, _, body) = send_json(
            &harness.router,
            Method::GET,
            &format!("/api/v1/leaderboards/tetris/marathon?scope={scope}"),
            None,
            None,
        )
        .await?;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let env: ErrorEnvelope = serde_json::from_slice(&body)?;
        assert_eq!(env.error.code, "unauthorized");
    }

    // Player 8 has score 8000 -> rank #8 of 15 in DESC order.
    // around_me with ±5 radius must return ranks #3 through #13 (11 entries).
    let (p8_token, p8_user, _) = &users[7];
    let (status, headers, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?scope=around_me",
        Some(p8_token),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers.get(CACHE_CONTROL).and_then(|v| v.to_str().ok()),
        Some("private, no-store")
    );
    let around: LeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(around.scope, LeaderboardScope::AroundMe);
    assert_eq!(around.total_players, 15);
    assert_eq!(around.entries.len(), 11);
    assert_eq!(around.entries.first().map(|e| e.rank), Some(3));
    assert_eq!(around.entries.last().map(|e| e.rank), Some(13));
    let me_entry = around
        .entries
        .iter()
        .find(|e| e.is_me)
        .ok_or("expected caller in around_me entries")?;
    assert_eq!(me_entry.user_id, p8_user.id);
    assert_eq!(me_entry.rank, 8);
    assert_eq!(me_entry.score, 8000);

    // Friends scope with empty friends returns caller's own exact rank cleanly.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?scope=friends",
        Some(p8_token),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let solo_friends: LeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(solo_friends.entries.len(), 1);
    assert_eq!(solo_friends.entries[0].user_id, p8_user.id);
    assert_eq!(solo_friends.entries[0].rank, 8);

    // Friends scope with accepted friends returns caller + friends ordered by rank.
    let friend_top = users[14].1.id; // score 15000 -> rank #1
    let friend_low = users[1].1.id; // score 2000 -> rank #14
    harness
        .lb_repo
        .set_friends(p8_user.id, vec![friend_low, friend_top])?;

    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?scope=friends",
        Some(p8_token),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let with_friends: LeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(with_friends.entries.len(), 3);
    assert_eq!(with_friends.entries[0].user_id, friend_top);
    assert_eq!(with_friends.entries[0].rank, 1);
    assert_eq!(with_friends.entries[1].user_id, p8_user.id);
    assert_eq!(with_friends.entries[1].rank, 8);
    assert_eq!(with_friends.entries[2].user_id, friend_low);
    assert_eq!(with_friends.entries[2].rank, 14);

    Ok(())
}

// ---------------------------------------------------------------------------
// Cloud Saves Optimistic Locking (409 Conflict) & Size Limit Tests
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn cloud_saves_full_lifecycle_optimistic_locking_force_and_payload_limit()
-> Result<(), Box<dyn Error>> {
    let harness = build_harness()?;
    let alice = seed_user(&harness, "tok-alice", "alice", false)?;

    // Unauthenticated access returns 401.
    let (status, _, _) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/games/tetris/save",
        None,
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // GET before any save exists returns 404 not_found.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let env: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(env.error.code, "not_found");

    // PUT with expected_revision > 0 when no save exists -> 409 save_revision_conflict.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 1,
            "expected_revision": 3,
            "device_label": "Desktop Chrome",
            "payload_json": { "level": 5 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::CONFLICT);
    let env: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(env.error.code, "save_revision_conflict");

    // PUT with expected_revision = 0 creates revision 1.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 1,
            "expected_revision": 0,
            "device_label": "Desktop Chrome",
            "payload_json": { "level": 1, "coins": 50 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let rev1: GameSaveResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(rev1.revision, 1);
    assert_eq!(rev1.schema_version, 1);
    assert_eq!(rev1.device_label, "Desktop Chrome");
    assert_eq!(rev1.elapsed_sec, 0);

    // Backdate updated_at by 125 seconds and verify GET computes elapsed_sec >= 120.
    harness
        .saves_repo
        .set_updated_at(alice.id, "tetris", Utc::now() - Duration::seconds(125))?;
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let fetched: GameSaveResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(fetched.revision, 1);
    assert!(
        fetched.elapsed_sec >= 120,
        "expected elapsed_sec >= 120, got {}",
        fetched.elapsed_sec
    );

    // Valid optimistic update with expected_revision = 1 advances to revision 2.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 2,
            "expected_revision": 1,
            "device_label": "iPhone Safari",
            "payload_json": { "level": 4, "coins": 240 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let rev2: GameSaveResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(rev2.revision, 2);
    assert_eq!(rev2.schema_version, 2);
    assert_eq!(rev2.device_label, "iPhone Safari");

    // Stale write with expected_revision = 1 -> 409 save_revision_conflict with full server details.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 1,
            "expected_revision": 1,
            "device_label": "Old Tab",
            "payload_json": { "level": 2, "coins": 75 }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::CONFLICT);
    let conflict: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(conflict.error.code, "save_revision_conflict");
    let details = conflict
        .error
        .details
        .ok_or("expected details on save_revision_conflict")?;
    assert_eq!(
        details.get("server_revision").and_then(Value::as_i64),
        Some(2)
    );
    assert_eq!(
        details.get("server_device").and_then(Value::as_str),
        Some("iPhone Safari")
    );
    assert!(details.get("server_updated_at").is_some());
    assert_eq!(
        details.get("server_payload_json"),
        Some(&json!({ "level": 4, "coins": 240 }))
    );

    // Force overwrite with stale expected_revision succeeds and increments to revision 3.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 2,
            "expected_revision": 1,
            "device_label": "Desktop Override",
            "payload_json": { "level": 9, "coins": 900 },
            "force": true
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let rev3: GameSaveResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(rev3.revision, 3);
    assert_eq!(rev3.device_label, "Desktop Override");
    assert_eq!(rev3.payload_json, json!({ "level": 9, "coins": 900 }));

    // Oversized payload (> 256 KiB) returns 413 payload_too_large.
    let huge_blob = "x".repeat(MAX_GAME_SAVE_PAYLOAD_BYTES + 1024);
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::PUT,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        Some(json!({
            "schema_version": 2,
            "expected_revision": 3,
            "device_label": "Desktop",
            "payload_json": { "blob": huge_blob }
        })),
    )
    .await?;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let too_large: ErrorEnvelope = serde_json::from_slice(&bytes)?;
    assert_eq!(too_large.error.code, "payload_too_large");

    // DELETE removes the save cleanly and returns { deleted: true }, then GET returns 404.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::DELETE,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let deleted: DeleteGameSaveResponse = serde_json::from_slice(&bytes)?;
    assert!(deleted.deleted);

    let (status, _, _) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Second DELETE is idempotent and returns { deleted: false }.
    let (status, _, bytes) = send_json(
        &harness.router,
        Method::DELETE,
        "/api/v1/games/tetris/save",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let deleted_again: DeleteGameSaveResponse = serde_json::from_slice(&bytes)?;
    assert!(!deleted_again.deleted);

    Ok(())
}

#[test]
fn openapi_spec_registers_leaderboard_and_cloud_save_endpoints() -> Result<(), Box<dyn Error>> {
    let spec = serde_json::to_value(build_openapi())?;
    let paths = spec
        .get("paths")
        .and_then(Value::as_object)
        .ok_or("missing OpenAPI paths object")?;

    assert!(
        paths
            .get("/api/v1/leaderboards/{slug}/{mode}")
            .and_then(|p| p.get("get"))
            .is_some(),
        "missing GET /api/v1/leaderboards/{{slug}}/{{mode}}"
    );

    let save_path = paths
        .get("/api/v1/games/{slug}/save")
        .ok_or("missing /api/v1/games/{slug}/save")?;
    assert!(save_path.get("get").is_some(), "missing GET save");
    assert!(save_path.get("put").is_some(), "missing PUT save");
    assert!(save_path.get("delete").is_some(), "missing DELETE save");

    Ok(())
}

// ---------------------------------------------------------------------------
// Live PostgreSQL 18 + Valkey 9 Integration Test (gated on TEST_DATABASE_URL / TEST_VALKEY_URL)
// ---------------------------------------------------------------------------

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn live_valkey_zset_gt_lt_warmup_after_flushall_and_pg_saves_conflict()
-> Result<(), Box<dyn Error>> {
    let (Ok(database_url), Ok(valkey_url)) = (
        std::env::var("TEST_DATABASE_URL"),
        std::env::var("TEST_VALKEY_URL"),
    ) else {
        eprintln!(
            "skipping live PG+Valkey leaderboards/saves test (TEST_DATABASE_URL or TEST_VALKEY_URL not set)"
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

    let valkey_cfg = ValkeyConfig::from_url(valkey_url.trim())?;
    let valkey = ValkeyClient::new(valkey_cfg, None, None, None);
    let _valkey_task = valkey.init().await?;
    valkey.flushall::<()>(false).await?;

    let suffix = Uuid::now_v7().simple().to_string();
    let slug = format!("lbtest-{}", &suffix[..8]);

    // Seed an enabled game with both `desc` (marathon) and `asc` (sprint) modes.
    let config_json = json!({
        "slug": slug,
        "version": "1.0.0",
        "engineVersion": 1,
        "anticheat": { "strategy": "invariants" },
        "modes": [
            { "id": "marathon", "sortOrder": "desc", "scoreUnit": "points", "dailyEligible": true },
            { "id": "sprint", "sortOrder": "asc", "scoreUnit": "time_ms", "dailyEligible": true }
        ]
    });
    sqlx::query(
        "INSERT INTO games (slug, version, engine_version, current_season_id, category, accent, config_json, is_enabled)
         VALUES ($1, '1.0.0', 1, 1, 'puzzle', 'violet', $2, TRUE)",
    )
    .bind(&slug)
    .bind(&config_json)
    .execute(&pool)
    .await?;

    // Seed 3 users (2 active + 1 leaderboard_banned).
    let u1: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, leaderboard_banned)
         VALUES ($1, $2, 'Alice', FALSE) RETURNING id",
    )
    .bind(format!("sub-u1-{suffix}"))
    .bind(format!("u1_{}", &suffix[..8]))
    .fetch_one(&pool)
    .await?;

    let u2: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, leaderboard_banned)
         VALUES ($1, $2, 'Bob', FALSE) RETURNING id",
    )
    .bind(format!("sub-u2-{suffix}"))
    .bind(format!("u2_{}", &suffix[..8]))
    .fetch_one(&pool)
    .await?;

    let u_banned: Uuid = sqlx::query_scalar(
        "INSERT INTO users (idwick_sub, username, display_name, leaderboard_banned)
         VALUES ($1, $2, 'Banned', TRUE) RETURNING id",
    )
    .bind(format!("sub-ub-{suffix}"))
    .bind(format!("ub_{}", &suffix[..8]))
    .fetch_one(&pool)
    .await?;

    // 1. Live ValkeyLeaderboardStore GT (desc) / LT (asc) monotonicity + TTL verification.
    let store = ValkeyLeaderboardStore::new(valkey.clone());
    let now = Utc::now();
    let today = now.date_naive();

    let r1 = store
        .record_verified_score(RecordScoreParams {
            game_slug: slug.clone(),
            mode_id: "marathon".to_owned(),
            season_id: 1,
            device_type: DeviceType::Desktop,
            user_id: u1,
            score: 5000,
            sort_order: ModeSortOrder::Desc,
            recorded_at: now,
            daily_date: None,
        })
        .await?;
    assert_eq!(r1.rank, 1);
    assert_eq!(r1.score, 5000);

    // Worse desc score (1200 < 5000) MUST NOT overwrite 5000!
    let r1_worse = store
        .record_verified_score(RecordScoreParams {
            game_slug: slug.clone(),
            mode_id: "marathon".to_owned(),
            season_id: 1,
            device_type: DeviceType::Desktop,
            user_id: u1,
            score: 1200,
            sort_order: ModeSortOrder::Desc,
            recorded_at: now,
            daily_date: None,
        })
        .await?;
    assert_eq!(r1_worse.score, 5000);

    // ASC Sprint: lower score wins, slower score MUST NOT overwrite faster score!
    store
        .record_verified_score(RecordScoreParams {
            game_slug: slug.clone(),
            mode_id: "sprint".to_owned(),
            season_id: 1,
            device_type: DeviceType::Mobile,
            user_id: u1,
            score: 41_000,
            sort_order: ModeSortOrder::Asc,
            recorded_at: now,
            daily_date: None,
        })
        .await?;
    let s_slower = store
        .record_verified_score(RecordScoreParams {
            game_slug: slug.clone(),
            mode_id: "sprint".to_owned(),
            season_id: 1,
            device_type: DeviceType::Mobile,
            user_id: u1,
            score: 59_000,
            sort_order: ModeSortOrder::Asc,
            recorded_at: now,
            daily_date: None,
        })
        .await?;
    assert_eq!(s_slower.score, 41_000);

    let weekly_key = leaderboard_key(
        &slug,
        "marathon",
        1,
        LeaderboardDeviceFilter::All,
        LeaderboardPeriod::Weekly,
        today,
    );
    let daily_key = leaderboard_key(
        &slug,
        "marathon",
        1,
        LeaderboardDeviceFilter::All,
        LeaderboardPeriod::Daily,
        today,
    );
    let weekly_ttl: i64 = valkey.ttl(&weekly_key).await?;
    let daily_ttl: i64 = valkey.ttl(&daily_key).await?;
    assert!(
        weekly_ttl > WEEKLY_LEADERBOARD_TTL_SECS - 60 && weekly_ttl <= WEEKLY_LEADERBOARD_TTL_SECS,
        "expected weekly TTL ~14d, got {weekly_ttl}"
    );
    assert!(
        daily_ttl > DAILY_LEADERBOARD_TTL_SECS - 60 && daily_ttl <= DAILY_LEADERBOARD_TTL_SECS,
        "expected daily TTL ~7d, got {daily_ttl}"
    );

    // 2. Seed PostgreSQL runs + best_scores, FLUSHALL Valkey, and verify warmup_leaderboards!
    let insert_run_and_best = |user_id: Uuid,
                               mode: &'static str,
                               device: DeviceType,
                               score: i64| {
        let pool = pool.clone();
        let slug = slug.clone();
        async move {
            let run_id: Uuid = sqlx::query_scalar(
                "INSERT INTO game_runs (
                     user_id, game_slug, mode_id, engine_version, season_id, device_type,
                     score, duration_ms, is_daily, seed, anticheat_status
                 )
                 VALUES ($1, $2, $3, 1, 1, $4, $5, 30000, FALSE, 'seed', 'verified')
                 RETURNING id",
            )
            .bind(user_id)
            .bind(&slug)
            .bind(mode)
            .bind(device)
            .bind(score)
            .fetch_one(&pool)
            .await?;

            sqlx::query(
                "INSERT INTO best_scores (user_id, game_slug, mode_id, season_id, device_type, best_score, best_run_id)
                 VALUES ($1, $2, $3, 1, $4, $5, $6)
                 ON CONFLICT (user_id, game_slug, mode_id, season_id, device_type)
                 DO UPDATE SET best_score = EXCLUDED.best_score, best_run_id = EXCLUDED.best_run_id",
            )
            .bind(user_id)
            .bind(&slug)
            .bind(mode)
            .bind(device)
            .bind(score)
            .bind(run_id)
            .execute(&pool)
            .await?;

            Ok::<(), sqlx::Error>(())
        }
    };

    insert_run_and_best(u1, "marathon", DeviceType::Desktop, 4000).await?;
    insert_run_and_best(u2, "marathon", DeviceType::Mobile, 7500).await?;
    insert_run_and_best(u_banned, "marathon", DeviceType::Desktop, 999_999).await?;
    insert_run_and_best(u1, "sprint", DeviceType::Desktop, 48_000).await?;
    insert_run_and_best(u2, "sprint", DeviceType::Desktop, 31_000).await?;

    valkey.flushall::<()>(false).await?;

    let lb_repo = PgLeaderboardRepository::new(pool.clone());
    let catalog_repo = PgCatalogRepository::new(pool.clone());

    // Friendships table does not exist before Migration 0004 -> must gracefully return empty.
    let friends = lb_repo.list_accepted_friend_ids(u1).await?;
    assert_eq!(friends, Vec::<Uuid>::new());

    let summary = warmup_leaderboards(&lb_repo, &store, &catalog_repo).await?;
    assert!(summary.keys_warmed >= 4);
    assert!(summary.all_time_entries >= 4);

    // Idempotent second warmup succeeds without corrupting ranks.
    let _summary2 = warmup_leaderboards(&lb_repo, &store, &catalog_repo).await?;

    let marathon_all = leaderboard_key(
        &slug,
        "marathon",
        1,
        LeaderboardDeviceFilter::All,
        LeaderboardPeriod::AllTime,
        today,
    );
    let top_marathon = store
        .top_entries(&marathon_all, ModeSortOrder::Desc, 10)
        .await?;
    assert_eq!(top_marathon.total_players, 2);
    assert_eq!(top_marathon.entries[0].user_id, u2);
    assert_eq!(top_marathon.entries[0].score, 7500);
    assert_eq!(top_marathon.entries[1].user_id, u1);
    assert_eq!(top_marathon.entries[1].score, 4000);

    let sprint_daily = leaderboard_key(
        &slug,
        "sprint",
        1,
        LeaderboardDeviceFilter::All,
        LeaderboardPeriod::Daily,
        today,
    );
    let top_sprint = store
        .top_entries(&sprint_daily, ModeSortOrder::Asc, 10)
        .await?;
    assert_eq!(top_sprint.total_players, 2);
    assert_eq!(top_sprint.entries[0].user_id, u2);
    assert_eq!(top_sprint.entries[0].score, 31_000);
    assert_eq!(top_sprint.entries[1].user_id, u1);
    assert_eq!(top_sprint.entries[1].score, 48_000);

    // 3. Live PgSavesRepository optimistic locking (409 conflict & force overwrite).
    let saves_repo = PgSavesRepository::new(pool.clone());
    let created = saves_repo
        .upsert_save(UpsertSaveParams {
            user_id: u1,
            game_slug: slug.clone(),
            schema_version: 1,
            expected_revision: 0,
            device_label: "Desktop".to_owned(),
            payload_json: json!({ "stage": 1 }),
            force: false,
        })
        .await?;
    let SaveUpsertOutcome::Saved(rev1) = created else {
        return Err("expected initial PgSavesRepository insert to succeed".into());
    };
    assert_eq!(rev1.revision, 1);

    let updated = saves_repo
        .upsert_save(UpsertSaveParams {
            user_id: u1,
            game_slug: slug.clone(),
            schema_version: 1,
            expected_revision: 1,
            device_label: "Mobile".to_owned(),
            payload_json: json!({ "stage": 2 }),
            force: false,
        })
        .await?;
    let SaveUpsertOutcome::Saved(rev2) = updated else {
        return Err("expected matching expected_revision=1 update to succeed".into());
    };
    assert_eq!(rev2.revision, 2);

    let conflict = saves_repo
        .upsert_save(UpsertSaveParams {
            user_id: u1,
            game_slug: slug.clone(),
            schema_version: 1,
            expected_revision: 1,
            device_label: "Stale Desktop".to_owned(),
            payload_json: json!({ "stage": 99 }),
            force: false,
        })
        .await?;
    let SaveUpsertOutcome::Conflict(server_row) = conflict else {
        return Err("expected stale expected_revision=1 to return Conflict".into());
    };
    assert_eq!(server_row.revision, 2);
    assert_eq!(server_row.device_label, "Mobile");

    let forced = saves_repo
        .upsert_save(UpsertSaveParams {
            user_id: u1,
            game_slug: slug.clone(),
            schema_version: 2,
            expected_revision: 1,
            device_label: "Forced Desktop".to_owned(),
            payload_json: json!({ "stage": 3 }),
            force: true,
        })
        .await?;
    let SaveUpsertOutcome::Saved(rev3) = forced else {
        return Err("expected force=true update to succeed".into());
    };
    assert_eq!(rev3.revision, 3);

    assert!(saves_repo.delete_save(u1, &slug).await?);
    assert!(saves_repo.get_save(u1, &slug).await?.is_none());

    // Cleanup DB rows created by this test.
    sqlx::query("DELETE FROM best_scores WHERE game_slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM game_runs WHERE game_slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM game_saves WHERE game_slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM games WHERE slug = $1")
        .bind(&slug)
        .execute(&pool)
        .await?;
    sqlx::query("DELETE FROM users WHERE id IN ($1, $2, $3)")
        .bind(u1)
        .bind(u2)
        .bind(u_banned)
        .execute(&pool)
        .await?;

    valkey.quit().await?;
    Ok(())
}

#[tokio::test]
async fn leaderboard_enriches_run_id_device_and_supports_pvp_ratings() -> Result<(), Box<dyn Error>>
{
    let harness = build_harness()?;
    let alice = seed_user(&harness, "tok-alice", "alice", false)?;
    let bob = seed_user(&harness, "tok-bob", "bob", false)?;

    // 1. Solo leaderboard enriches entries with `run_id` and `device`.
    let sub_a =
        start_and_submit_run(&harness.router, "tok-alice", "marathon", "desktop", 2400).await?;
    harness.lb_repo.seed_best_run(
        "tetris",
        "marathon",
        1,
        gamehub_api::modules::leaderboards::LeaderboardRunMeta {
            user_id: alice.id,
            run_id: sub_a.run_id,
            device_type: DeviceType::Desktop,
        },
    )?;

    let (status, _, bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/marathon?device=all&period=all_time&scope=all",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let board: LeaderboardResponse = serde_json::from_slice(&bytes)?;
    assert_eq!(board.entries.len(), 1);
    assert_eq!(board.entries[0].run_id, Some(sub_a.run_id));
    assert_eq!(board.entries[0].device.as_deref(), Some("desktop"));

    // 2. PvP rating fallback populates `rating` and `rating_rd` when solo ZSET is empty.
    harness.lb_repo.set_pvp_ratings(
        "tetris",
        "sprint",
        1,
        vec![
            gamehub_api::modules::leaderboards::PvpRatingRow {
                user_id: bob.id,
                rating: 1624.5,
                rating_rd: 140.0,
            },
            gamehub_api::modules::leaderboards::PvpRatingRow {
                user_id: alice.id,
                rating: 1510.2,
                rating_rd: 220.0,
            },
        ],
    )?;

    let (status, _, pvp_bytes) = send_json(
        &harness.router,
        Method::GET,
        "/api/v1/leaderboards/tetris/sprint?device=all&period=all_time&scope=all",
        Some("tok-alice"),
        None,
    )
    .await?;
    assert_eq!(status, StatusCode::OK);
    let pvp_board: LeaderboardResponse = serde_json::from_slice(&pvp_bytes)?;
    assert_eq!(pvp_board.total_players, 2);
    assert_eq!(pvp_board.entries.len(), 2);
    assert_eq!(pvp_board.entries[0].user_id, bob.id);
    assert_eq!(pvp_board.entries[0].rating, Some(1624.5));
    assert_eq!(pvp_board.entries[0].rating_rd, Some(140.0));
    assert_eq!(pvp_board.entries[1].user_id, alice.id);
    assert_eq!(pvp_board.entries[1].rating, Some(1510.2));
    assert_eq!(pvp_board.entries[1].rating_rd, Some(220.0));
    assert_eq!(pvp_board.me.as_ref().map(|m| m.rank), Some(2));

    Ok(())
}
