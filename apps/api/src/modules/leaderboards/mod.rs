pub mod dto;
pub mod handlers;
pub mod keys;
pub mod repo;
pub mod store;
pub mod warmup;

use std::sync::Arc;

use fred::clients::Client as ValkeyClient;
use sqlx::PgPool;

pub use dto::{
    AROUND_ME_RADIUS, DEFAULT_LEADERBOARD_LIMIT, LeaderboardDeviceFilter, LeaderboardEntryDto,
    LeaderboardMeDto, LeaderboardPeriod, LeaderboardQuery, LeaderboardResponse, LeaderboardScope,
    MAX_LEADERBOARD_LIMIT,
};
pub use keys::{
    DAILY_LEADERBOARD_TTL_SECS, WEEKLY_LEADERBOARD_TTL_SECS, daily_utc_bounds, format_daily_date,
    format_iso_week, format_period_key, iso_week_utc_bounds, leaderboard_key, period_ttl_secs,
    platform_season_xp_key,
};
pub use repo::{
    InMemoryLeaderboardRepository, LeaderboardRepository, LeaderboardRunMeta,
    LeaderboardUserProfile, PgLeaderboardRepository, PvpRatingRow, WarmupAllTimeRow,
    WarmupPeriodRow,
};
pub use store::{
    BoardSlice, InMemoryLeaderboardStore, LeaderboardFuture, LeaderboardStore, RankSnapshot,
    RankedMember, RecordScoreParams, ValkeyLeaderboardStore,
};
pub use warmup::{WarmupSummary, warmup_leaderboards, warmup_leaderboards_at};

/// Bundled leaderboard ZSET store and metadata/warmup repository stored on [`crate::core::state::AppState`].
#[derive(Clone)]
pub struct LeaderboardServices {
    pub store: Arc<dyn LeaderboardStore>,
    pub repo: Arc<dyn LeaderboardRepository>,
}

impl LeaderboardServices {
    /// Builds production [`LeaderboardServices`] backed by `Valkey` 9 and `PostgreSQL` 18.
    pub fn live(pg: PgPool, valkey: ValkeyClient) -> Self {
        Self {
            store: Arc::new(ValkeyLeaderboardStore::new(valkey)),
            repo: Arc::new(PgLeaderboardRepository::new(pg)),
        }
    }

    /// Builds deterministic in-memory [`LeaderboardServices`] for router unit tests.
    pub fn in_memory() -> Self {
        Self {
            store: Arc::new(InMemoryLeaderboardStore::new()),
            repo: Arc::new(InMemoryLeaderboardRepository::new()),
        }
    }
}
