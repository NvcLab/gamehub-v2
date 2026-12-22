pub mod dto;
pub mod handlers;
pub mod repo;
pub mod seed;
pub mod streak;

use std::sync::Arc;

use sqlx::PgPool;

pub use dto::{
    DailyArchiveChallengeDto, DailyArchiveResponse, DailyChallengeItemDto, DailyStreakSummaryDto,
    DailyTodayResponse,
};
pub use repo::{
    DailyFuture, DailyRepository, InMemoryDailyRepository, NewDailyChallenge, PgDailyRepository,
};
pub use seed::{
    DailyCandidate, MAX_DAILY_CHALLENGES_PER_DAY, daily_reset_window, derive_daily_seed,
    select_daily_candidates,
};
pub use streak::{
    MONTHLY_FREEZE_ALLOWANCE, StreakUpdateOutcome, UserStreakState, apply_daily_completion,
    effective_streak_summary, first_of_utc_month, normalize_monthly_freezes,
};

/// Bundled Daily Challenge services stored on [`crate::core::state::AppState`].
#[derive(Clone)]
pub struct DailyServices {
    pub repo: Arc<dyn DailyRepository>,
}

impl DailyServices {
    /// Builds production [`DailyServices`] backed by `PostgreSQL` 18.
    pub fn live(pg: PgPool) -> Self {
        Self {
            repo: Arc::new(PgDailyRepository::new(pg)),
        }
    }

    /// Builds deterministic in-memory [`DailyServices`] for router and unit tests.
    pub fn in_memory() -> Self {
        Self {
            repo: Arc::new(InMemoryDailyRepository::new()),
        }
    }
}
