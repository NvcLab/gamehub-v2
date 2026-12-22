pub mod cap_store;
pub mod dto;
pub mod handlers;
pub mod repo;
pub mod xp;

use std::sync::Arc;

use fred::clients::Client as ValkeyClient;
use sqlx::PgPool;

pub use cap_store::{
    DailyXpCapStore, InMemoryDailyXpCapStore, ProgressionFuture, ValkeyDailyXpCapStore,
    daily_xp_cap_key,
};
pub use dto::{
    SeasonLeaderboardEntryDto, SeasonLeaderboardMeDto, SeasonLeaderboardQuery,
    SeasonLeaderboardResponse,
};
pub use handlers::{VerifiedRunXpParams, award_verified_run_xp, warmup_seasonal_leaderboard};
pub use repo::{
    AwardXpOutcome, InMemoryProgressionRepository, PgProgressionRepository, ProgressionRepository,
};
pub use xp::{
    BASE_SOLO_MAX_XP, BASE_SOLO_MIN_XP, DAILY_CHALLENGE_BONUS_XP, DAILY_XP_CAP_TTL_SECS,
    DAILY_XP_FULL_CAP, DAILY_XP_HARD_CAP, GlobalSeasonConfig, LevelMilestoneUnlock,
    MAX_STREAK_BONUS_DAYS, MIN_XP_DURATION_MS, RunXpInput, XpEventConfig, apply_daily_soft_cap,
    calculate_raw_run_xp, cosmetic_milestones_between, extract_min_score_for_xp, level_for_xp,
    xp_for_level,
};

/// Bundled Dual XP / progression persistence and daily soft-cap services stored on
/// [`crate::core::state::AppState`].
#[derive(Clone)]
pub struct ProgressionServices {
    pub repo: Arc<dyn ProgressionRepository>,
    pub daily_xp_cap: Arc<dyn DailyXpCapStore>,
}

impl ProgressionServices {
    /// Builds production [`ProgressionServices`] backed by `PostgreSQL` 18 and `Valkey` 9.
    pub fn live(pg: PgPool, valkey: ValkeyClient) -> Self {
        Self {
            repo: Arc::new(PgProgressionRepository::new(pg)),
            daily_xp_cap: Arc::new(ValkeyDailyXpCapStore::new(valkey)),
        }
    }

    /// Builds deterministic in-memory [`ProgressionServices`] for router and unit tests.
    pub fn in_memory() -> Self {
        Self {
            repo: Arc::new(InMemoryProgressionRepository::new()),
            daily_xp_cap: Arc::new(InMemoryDailyXpCapStore::new()),
        }
    }
}
