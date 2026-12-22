pub mod dto;
pub mod handlers;
pub mod repo;
pub mod token_store;

use std::sync::Arc;

use fred::clients::Client as ValkeyClient;
use sqlx::PgPool;

use crate::modules::anticheat::AnticheatEngine;

pub use dto::{
    PlaytimeResponse, RecordPlaytimeRequest, RunDetailResponse, StartRunRequest, StartRunResponse,
    SubmitRunRequest, SubmitRunResponse,
};
pub use handlers::daily_replay_unlock_at;
pub use repo::{
    InsertRunParams, PgRunsRepository, RunWithOwnerPrivacy, RunsRepository, is_owner_runs_public,
    score_beats_existing, should_persist_replay_blob,
};
pub use token_store::{
    MAX_PLAYTIME_DELTA_SEC, PLAYTIME_LAST_KEY_PREFIX, PLAYTIME_MIN_INTERVAL_SEC, PlaytimeTracker,
    RUN_TOKEN_KEY_PREFIX, RUN_TOKEN_TTL_SECS, RunTokenPayload, RunTokenStore, RunsFuture,
    ValkeyPlaytimeTracker, ValkeyRunTokenStore, derive_daily_seed, generate_run_seed,
    generate_run_token,
};

/// Bundled runs, anti-cheat, and playtime services stored on [`crate::core::state::AppState`].
#[derive(Clone)]
pub struct RunsServices {
    pub repo: Arc<dyn RunsRepository>,
    pub token_store: Arc<dyn RunTokenStore>,
    pub playtime_tracker: Arc<dyn PlaytimeTracker>,
    pub anticheat: AnticheatEngine,
}

impl RunsServices {
    /// Builds production [`RunsServices`] wired to `PostgreSQL` 18, `Valkey` 9, and the
    /// `inventory`-backed [`AnticheatEngine`].
    pub fn live(pg: PgPool, valkey: ValkeyClient) -> Self {
        Self {
            repo: Arc::new(PgRunsRepository::new(pg)),
            token_store: Arc::new(ValkeyRunTokenStore::new(valkey.clone())),
            playtime_tracker: Arc::new(ValkeyPlaytimeTracker::new(valkey)),
            anticheat: AnticheatEngine::new(),
        }
    }
}
