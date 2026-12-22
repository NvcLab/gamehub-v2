pub mod definitions;
pub mod dto;
pub mod evaluator;
pub mod handlers;
pub mod rarity;
pub mod repo;
pub mod subscriber;

use std::sync::Arc;

use fred::clients::Client as ValkeyClient;
use sqlx::PgPool;

pub use definitions::{
    AchievementCosmeticUnlock, AchievementDefinition, AchievementSyncError, AchievementSyncSummary,
    AchievementTier, parse_cosmetic_unlock, parse_game_achievements, parse_tiers,
    platform_builtin_achievements, sync_achievements_from_dir, sync_achievements_from_games,
    sync_achievements_from_manifests, tiers_from_record,
};
pub use dto::{
    AchievementItemDto, AchievementLocaleDto, AchievementLocalesDto, AchievementTierDto,
    AchievementsListResponse, AchievementsQuery, DEFAULT_NOTIFICATIONS_LIMIT, MAX_MARK_READ_IDS,
    MAX_NOTIFICATIONS_LIMIT, MarkNotificationsReadRequest, MarkNotificationsReadResponse,
    NotificationItemDto, NotificationsListResponse, NotificationsQuery, UnlockedAchievementDto,
};
pub use evaluator::{
    AchievementEvalContext, AchievementHook, AchievementHookRegistry, EvaluatedAchievementDelta,
    HookOutcome, ParsedRule, RuleOperator, evaluate_achievement, extract_metric,
};
pub use rarity::{
    InMemoryRarityCache, RARITY_CACHE_KEY, RARITY_CACHE_TTL_SECS, RarityCache, ValkeyRarityCache,
    compute_rarity_percent,
};
pub use repo::{
    AchievementsFuture, AchievementsRepository, CreateNotificationParams, GrantUnlockParams,
    InMemoryAchievementsRepository, NotificationsPage, PgAchievementsRepository,
    UpsertUserAchievementParams, UserEvalStats,
};
pub use subscriber::{
    AchievementEvaluationSummary, AchievementEvaluatorDeps, AchievementsEventSubscriber,
    EvaluatedRunDeduper, RunAchievementInput, evaluate_run_achievements,
    evaluate_run_achievements_for_state,
};

/// Bundled achievements persistence, `Valkey` rarity cache, custom hook registry, and run
/// evaluation deduplicator stored on [`crate::core::state::AppState`].
#[derive(Clone)]
pub struct AchievementsServices {
    pub repo: Arc<dyn AchievementsRepository>,
    pub rarity_cache: Arc<dyn RarityCache>,
    pub hooks: Arc<AchievementHookRegistry>,
    pub deduper: Arc<EvaluatedRunDeduper>,
}

impl AchievementsServices {
    /// Builds production [`AchievementsServices`] backed by `PostgreSQL` 18 and `Valkey` 9.
    pub fn live(pg: PgPool, valkey: ValkeyClient) -> Self {
        Self {
            repo: Arc::new(PgAchievementsRepository::new(pg)),
            rarity_cache: Arc::new(ValkeyRarityCache::new(valkey)),
            hooks: Arc::new(AchievementHookRegistry::new()),
            deduper: Arc::new(EvaluatedRunDeduper::new()),
        }
    }

    /// Builds deterministic in-memory [`AchievementsServices`] for router and unit tests.
    pub fn in_memory() -> Self {
        Self {
            repo: Arc::new(InMemoryAchievementsRepository::new()),
            rarity_cache: Arc::new(InMemoryRarityCache::new()),
            hooks: Arc::new(AchievementHookRegistry::new()),
            deduper: Arc::new(EvaluatedRunDeduper::new()),
        }
    }

    /// Replaces the custom [`AchievementHookRegistry`].
    #[must_use]
    pub fn with_hooks(mut self, hooks: Arc<AchievementHookRegistry>) -> Self {
        self.hooks = hooks;
        self
    }
}
