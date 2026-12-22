use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_progression::{
    AchievementRecord, NotificationKind, NotificationRecord, UnlockSource, UserAchievementRecord,
    UserUnlockRecord,
};
use crate::modules::achievements::definitions::AchievementDefinition;
use crate::modules::achievements::rarity::compute_rarity_percent;

/// Boxed future alias for dyn-compatible async achievements storage calls.
pub type AchievementsFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Aggregate player statistics read when evaluating platform-wide achievements.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct UserEvalStats {
    pub total_runs: i64,
    pub total_xp: i64,
    pub daily_streak: i32,
}

/// Parameters for creating or updating a user's progress/unlock state on an achievement.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpsertUserAchievementParams {
    pub user_id: Uuid,
    pub achievement_id: String,
    pub tier_unlocked: i16,
    pub progress_value: i64,
    pub unlocked_at: Option<DateTime<Utc>>,
}

/// Parameters for idempotently granting a cosmetic unlock in `user_unlocks`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GrantUnlockParams {
    pub user_id: Uuid,
    pub kind: String,
    pub item_id: String,
    pub source: UnlockSource,
    pub metadata_json: Value,
}

/// Parameters for inserting a notification row into `notifications`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreateNotificationParams {
    pub user_id: Uuid,
    pub kind: NotificationKind,
    pub payload_json: Value,
}

/// Page of user notifications paired with the user's current total unread count.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotificationsPage {
    pub items: Vec<NotificationRecord>,
    pub unread_count: i64,
}

#[derive(Debug, FromRow)]
struct AchievementUnlockCountRow {
    achievement_id: String,
    unlocked_count: i64,
}

#[derive(Debug, FromRow)]
struct UserStatsRow {
    xp: i64,
    daily_streak: i32,
    total_runs: i64,
}

/// Persistence abstraction for achievement definitions, user progress, global rarity aggregation,
/// cosmetic `user_unlocks`, and in-app `notifications`.
pub trait AchievementsRepository: Send + Sync {
    /// Upserts achievement definitions into `achievements` (`ON CONFLICT (id) DO UPDATE`).
    fn upsert_definitions<'a>(
        &'a self,
        defs: &'a [AchievementDefinition],
    ) -> AchievementsFuture<'a, usize>;

    /// Lists active achievement definitions, optionally filtered to a single `game_slug`.
    fn list_definitions<'a>(
        &'a self,
        game_slug: Option<&'a str>,
    ) -> AchievementsFuture<'a, Vec<AchievementRecord>>;

    /// Lists all `user_achievements` rows for `user_id`.
    fn list_user_achievements(
        &self,
        user_id: Uuid,
    ) -> AchievementsFuture<'_, Vec<UserAchievementRecord>>;

    /// Monotonically upserts a user's progress and tier unlock for an achievement.
    fn upsert_user_achievement(
        &self,
        params: UpsertUserAchievementParams,
    ) -> AchievementsFuture<'_, UserAchievementRecord>;

    /// Computes global rarity `%` (`unlocked_users / total_users * 100.0`) for all definitions.
    fn compute_rarity_map(&self) -> AchievementsFuture<'_, HashMap<String, f64>>;

    /// Fetches aggregate verified run count, eternal XP, and daily streak for `user_id`.
    fn fetch_user_eval_stats(&self, user_id: Uuid) -> AchievementsFuture<'_, UserEvalStats>;

    /// Idempotently grants a cosmetic item in `user_unlocks`. Returns `true` if newly inserted.
    fn grant_user_unlock(&self, params: GrantUnlockParams) -> AchievementsFuture<'_, bool>;

    /// Lists all cosmetic unlocks owned by `user_id`.
    fn list_user_unlocks(&self, user_id: Uuid) -> AchievementsFuture<'_, Vec<UserUnlockRecord>>;

    /// Inserts a new row into `notifications` (`DEFAULT uuidv7()`).
    fn insert_notification(
        &self,
        params: CreateNotificationParams,
    ) -> AchievementsFuture<'_, NotificationRecord>;

    /// Lists notifications for `user_id` (newest first) along with total unread count.
    fn list_notifications(
        &self,
        user_id: Uuid,
        limit: i64,
        unread_only: bool,
    ) -> AchievementsFuture<'_, NotificationsPage>;

    /// Marks specific notification IDs or all unread notifications for `user_id` as read.
    /// Returns `(marked_read_count, remaining_unread_count)`.
    fn mark_notifications_read<'a>(
        &'a self,
        user_id: Uuid,
        ids: Option<&'a [Uuid]>,
        all: bool,
    ) -> AchievementsFuture<'a, (u64, i64)>;
}

/// Production [`AchievementsRepository`] backed by `PostgreSQL` 18 (runtime `sqlx` queries for
/// `SQLX_OFFLINE=true` compatibility).
#[derive(Clone)]
pub struct PgAchievementsRepository {
    pg: PgPool,
}

impl PgAchievementsRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }

    async fn count_unread_notifications(&self, user_id: Uuid) -> Result<i64, AppError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT
             FROM notifications
             WHERE user_id = $1 AND read_at IS NULL",
        )
        .bind(user_id)
        .fetch_one(&self.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %user_id, "failed to count unread notifications");
            AppError::internal("Failed to load notifications")
        })?;
        Ok(count.max(0))
    }
}

impl AchievementsRepository for PgAchievementsRepository {
    fn upsert_definitions<'a>(
        &'a self,
        defs: &'a [AchievementDefinition],
    ) -> AchievementsFuture<'a, usize> {
        Box::pin(async move {
            if defs.is_empty() {
                return Ok(0);
            }

            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, "failed to start achievements sync transaction");
                AppError::internal("Failed to synchronize achievements")
            })?;

            for def in defs {
                sqlx::query(
                    "INSERT INTO achievements (
                         id,
                         game_slug,
                         kind,
                         tiers_json,
                         xp_reward,
                         icon,
                         rule_json,
                         locales_json,
                         updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
                     ON CONFLICT (id) DO UPDATE
                     SET game_slug = EXCLUDED.game_slug,
                         kind = EXCLUDED.kind,
                         tiers_json = EXCLUDED.tiers_json,
                         xp_reward = EXCLUDED.xp_reward,
                         icon = EXCLUDED.icon,
                         rule_json = EXCLUDED.rule_json,
                         locales_json = EXCLUDED.locales_json,
                         updated_at = now()",
                )
                .bind(&def.id)
                .bind(def.game_slug.as_deref())
                .bind(def.kind)
                .bind(def.tiers_json())
                .bind(def.xp_reward.max(0))
                .bind(&def.icon)
                .bind(&def.rule_json)
                .bind(&def.locales_json)
                .execute(&mut *tx)
                .await
                .map_err(|err| {
                    tracing::error!(
                        error = %err,
                        achievement_id = %def.id,
                        "failed to upsert achievement definition"
                    );
                    AppError::internal("Failed to synchronize achievements")
                })?;
            }

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, "failed to commit achievements sync transaction");
                AppError::internal("Failed to synchronize achievements")
            })?;

            Ok(defs.len())
        })
    }

    fn list_definitions<'a>(
        &'a self,
        game_slug: Option<&'a str>,
    ) -> AchievementsFuture<'a, Vec<AchievementRecord>> {
        Box::pin(async move {
            let rows = if let Some(slug) = game_slug {
                sqlx::query_as::<_, AchievementRecord>(
                    "SELECT id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at
                     FROM achievements
                     WHERE game_slug = $1
                     ORDER BY id ASC",
                )
                .bind(slug)
                .fetch_all(&self.pg)
                .await
            } else {
                sqlx::query_as::<_, AchievementRecord>(
                    "SELECT id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at
                     FROM achievements
                     ORDER BY (game_slug IS NOT NULL) ASC, game_slug ASC, id ASC",
                )
                .fetch_all(&self.pg)
                .await
            }
            .map_err(|err| {
                tracing::error!(error = %err, ?game_slug, "failed to list achievements");
                AppError::internal("Failed to load achievements")
            })?;

            Ok(rows)
        })
    }

    fn list_user_achievements(
        &self,
        user_id: Uuid,
    ) -> AchievementsFuture<'_, Vec<UserAchievementRecord>> {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, UserAchievementRecord>(
                "SELECT user_id, achievement_id, tier_unlocked, progress_value, unlocked_at, updated_at
                 FROM user_achievements
                 WHERE user_id = $1
                 ORDER BY achievement_id ASC",
            )
            .bind(user_id)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to list user_achievements");
                AppError::internal("Failed to load user achievements")
            })?;

            Ok(rows)
        })
    }

    fn upsert_user_achievement(
        &self,
        params: UpsertUserAchievementParams,
    ) -> AchievementsFuture<'_, UserAchievementRecord> {
        Box::pin(async move {
            let row = sqlx::query_as::<_, UserAchievementRecord>(
                "INSERT INTO user_achievements (
                     user_id,
                     achievement_id,
                     tier_unlocked,
                     progress_value,
                     unlocked_at,
                     updated_at
                 )
                 VALUES ($1, $2, $3, $4, $5, now())
                 ON CONFLICT (user_id, achievement_id) DO UPDATE
                 SET tier_unlocked = GREATEST(user_achievements.tier_unlocked, EXCLUDED.tier_unlocked),
                     progress_value = EXCLUDED.progress_value,
                     unlocked_at = COALESCE(user_achievements.unlocked_at, EXCLUDED.unlocked_at),
                     updated_at = now()
                 RETURNING user_id, achievement_id, tier_unlocked, progress_value, unlocked_at, updated_at",
            )
            .bind(params.user_id)
            .bind(&params.achievement_id)
            .bind(params.tier_unlocked.max(0))
            .bind(params.progress_value.max(0))
            .bind(params.unlocked_at)
            .fetch_one(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(
                    error = %err,
                    user_id = %params.user_id,
                    achievement_id = %params.achievement_id,
                    "failed to upsert user_achievements"
                );
                AppError::internal("Failed to persist achievement progress")
            })?;

            Ok(row)
        })
    }

    fn compute_rarity_map(&self) -> AchievementsFuture<'_, HashMap<String, f64>> {
        Box::pin(async move {
            let total_users: i64 = sqlx::query_scalar(
                "SELECT COUNT(*)::BIGINT
                 FROM users
                 WHERE anonymized_at IS NULL",
            )
            .fetch_one(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to count active users for rarity");
                AppError::internal("Failed to compute achievement rarity")
            })?;

            let all_ids: Vec<String> = sqlx::query_scalar("SELECT id FROM achievements")
                .fetch_all(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to list achievement IDs for rarity");
                    AppError::internal("Failed to compute achievement rarity")
                })?;

            let counts = sqlx::query_as::<_, AchievementUnlockCountRow>(
                "SELECT achievement_id, COUNT(*)::BIGINT AS unlocked_count
                 FROM user_achievements
                 WHERE unlocked_at IS NOT NULL
                 GROUP BY achievement_id",
            )
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to aggregate user_achievements rarity");
                AppError::internal("Failed to compute achievement rarity")
            })?;

            let count_map: HashMap<String, i64> = counts
                .into_iter()
                .map(|row| (row.achievement_id, row.unlocked_count))
                .collect();

            let mut rarities = HashMap::with_capacity(all_ids.len());
            for id in all_ids {
                let unlocked = count_map.get(&id).copied().unwrap_or(0);
                rarities.insert(id, compute_rarity_percent(unlocked, total_users));
            }
            Ok(rarities)
        })
    }

    fn fetch_user_eval_stats(&self, user_id: Uuid) -> AchievementsFuture<'_, UserEvalStats> {
        Box::pin(async move {
            let row = sqlx::query_as::<_, UserStatsRow>(
                "SELECT u.xp,
                        u.daily_streak,
                        COALESCE((
                            SELECT COUNT(*)::BIGINT
                            FROM game_runs r
                            WHERE r.user_id = u.id AND r.anticheat_status = 'verified'
                        ), 0) AS total_runs
                 FROM users u
                 WHERE u.id = $1",
            )
            .bind(user_id)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to query user achievement stats");
                AppError::internal("Failed to evaluate user achievements")
            })?;

            Ok(row.map_or_else(UserEvalStats::default, |r| UserEvalStats {
                total_runs: r.total_runs.max(0),
                total_xp: r.xp.max(0),
                daily_streak: r.daily_streak.max(0),
            }))
        })
    }

    fn grant_user_unlock(&self, params: GrantUnlockParams) -> AchievementsFuture<'_, bool> {
        Box::pin(async move {
            let inserted: Option<String> = sqlx::query_scalar(
                "INSERT INTO user_unlocks (user_id, kind, item_id, source, metadata_json)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (user_id, kind, item_id) DO NOTHING
                 RETURNING item_id",
            )
            .bind(params.user_id)
            .bind(&params.kind)
            .bind(&params.item_id)
            .bind(params.source)
            .bind(&params.metadata_json)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(
                    error = %err,
                    user_id = %params.user_id,
                    item_id = %params.item_id,
                    "failed to insert achievement user_unlock"
                );
                AppError::internal("Failed to grant cosmetic unlock")
            })?;

            Ok(inserted.is_some())
        })
    }

    fn list_user_unlocks(&self, user_id: Uuid) -> AchievementsFuture<'_, Vec<UserUnlockRecord>> {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, UserUnlockRecord>(
                "SELECT user_id, kind, item_id, source, metadata_json, unlocked_at
                 FROM user_unlocks
                 WHERE user_id = $1
                 ORDER BY unlocked_at ASC, item_id ASC",
            )
            .bind(user_id)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to list user_unlocks");
                AppError::internal("Failed to load cosmetic unlocks")
            })?;

            Ok(rows)
        })
    }

    fn insert_notification(
        &self,
        params: CreateNotificationParams,
    ) -> AchievementsFuture<'_, NotificationRecord> {
        Box::pin(async move {
            let row = sqlx::query_as::<_, NotificationRecord>(
                "INSERT INTO notifications (user_id, kind, payload_json)
                 VALUES ($1, $2, $3)
                 RETURNING id, user_id, kind, payload_json, read_at, created_at",
            )
            .bind(params.user_id)
            .bind(params.kind)
            .bind(&params.payload_json)
            .fetch_one(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(
                    error = %err,
                    user_id = %params.user_id,
                    kind = %params.kind,
                    "failed to insert notification"
                );
                AppError::internal("Failed to persist notification")
            })?;

            Ok(row)
        })
    }

    fn list_notifications(
        &self,
        user_id: Uuid,
        limit: i64,
        unread_only: bool,
    ) -> AchievementsFuture<'_, NotificationsPage> {
        Box::pin(async move {
            let rows = if unread_only {
                sqlx::query_as::<_, NotificationRecord>(
                    "SELECT id, user_id, kind, payload_json, read_at, created_at
                     FROM notifications
                     WHERE user_id = $1 AND read_at IS NULL
                     ORDER BY created_at DESC, id DESC
                     LIMIT $2",
                )
                .bind(user_id)
                .bind(limit)
                .fetch_all(&self.pg)
                .await
            } else {
                sqlx::query_as::<_, NotificationRecord>(
                    "SELECT id, user_id, kind, payload_json, read_at, created_at
                     FROM notifications
                     WHERE user_id = $1
                     ORDER BY created_at DESC, id DESC
                     LIMIT $2",
                )
                .bind(user_id)
                .bind(limit)
                .fetch_all(&self.pg)
                .await
            }
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to list notifications");
                AppError::internal("Failed to load notifications")
            })?;

            let unread_count = self.count_unread_notifications(user_id).await?;
            Ok(NotificationsPage {
                items: rows,
                unread_count,
            })
        })
    }

    fn mark_notifications_read<'a>(
        &'a self,
        user_id: Uuid,
        ids: Option<&'a [Uuid]>,
        all: bool,
    ) -> AchievementsFuture<'a, (u64, i64)> {
        Box::pin(async move {
            let affected = if all {
                sqlx::query(
                    "UPDATE notifications
                     SET read_at = now()
                     WHERE user_id = $1 AND read_at IS NULL",
                )
                .bind(user_id)
                .execute(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, %user_id, "failed to mark all notifications read");
                    AppError::internal("Failed to update notifications")
                })?
                .rows_affected()
            } else if let Some(target_ids) = ids
                && !target_ids.is_empty()
            {
                sqlx::query(
                    "UPDATE notifications
                     SET read_at = now()
                     WHERE user_id = $1
                       AND read_at IS NULL
                       AND id = ANY($2)",
                )
                .bind(user_id)
                .bind(target_ids)
                .execute(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, %user_id, "failed to mark notifications read by IDs");
                    AppError::internal("Failed to update notifications")
                })?
                .rows_affected()
            } else {
                0
            };

            let remaining = self.count_unread_notifications(user_id).await?;
            Ok((affected, remaining))
        })
    }
}

#[derive(Default)]
struct InMemoryState {
    definitions: HashMap<String, AchievementRecord>,
    user_achievements: HashMap<(Uuid, String), UserAchievementRecord>,
    user_stats: HashMap<Uuid, UserEvalStats>,
    active_users: HashSet<Uuid>,
    explicit_total_users: Option<i64>,
    unlocks: HashMap<(Uuid, String, String), UserUnlockRecord>,
    notifications: Vec<NotificationRecord>,
    rarity_compute_calls: u64,
}

/// Deterministic in-memory [`AchievementsRepository`] for unit and router tests.
#[derive(Default)]
pub struct InMemoryAchievementsRepository {
    state: Mutex<InMemoryState>,
}

impl InMemoryAchievementsRepository {
    pub fn new() -> Self {
        Self::default()
    }

    /// Seeds or updates a user's aggregate stats used by platform achievement rules.
    pub fn set_user_stats(&self, user_id: Uuid, stats: UserEvalStats) -> Result<(), AppError> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
        guard.active_users.insert(user_id);
        guard.user_stats.insert(user_id, stats);
        Ok(())
    }

    /// Overrides the active user denominator used when computing global rarity `%`.
    pub fn set_total_users(&self, total_users: i64) -> Result<(), AppError> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
        guard.explicit_total_users = Some(total_users.max(0));
        Ok(())
    }

    /// Returns how many times [`AchievementsRepository::compute_rarity_map`] was invoked (for
    /// verifying rarity cache hit behavior).
    pub fn rarity_compute_calls(&self) -> Result<u64, AppError> {
        let guard = self
            .state
            .lock()
            .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
        Ok(guard.rarity_compute_calls)
    }
}

impl AchievementsRepository for InMemoryAchievementsRepository {
    fn upsert_definitions<'a>(
        &'a self,
        defs: &'a [AchievementDefinition],
    ) -> AchievementsFuture<'a, usize> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let now = Utc::now();
            for def in defs {
                guard.definitions.insert(
                    def.id.clone(),
                    AchievementRecord {
                        id: def.id.clone(),
                        game_slug: def.game_slug.clone(),
                        kind: def.kind,
                        tiers_json: def.tiers_json(),
                        xp_reward: def.xp_reward.max(0),
                        icon: def.icon.clone(),
                        rule_json: def.rule_json.clone(),
                        locales_json: def.locales_json.clone(),
                        updated_at: now,
                    },
                );
            }
            Ok(defs.len())
        })
    }

    fn list_definitions<'a>(
        &'a self,
        game_slug: Option<&'a str>,
    ) -> AchievementsFuture<'a, Vec<AchievementRecord>> {
        Box::pin(async move {
            let guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let mut items: Vec<AchievementRecord> = guard
                .definitions
                .values()
                .filter(|def| match game_slug {
                    Some(slug) => def.game_slug.as_deref() == Some(slug),
                    None => true,
                })
                .cloned()
                .collect();
            items.sort_by(|a, b| {
                a.game_slug
                    .is_some()
                    .cmp(&b.game_slug.is_some())
                    .then_with(|| a.game_slug.cmp(&b.game_slug))
                    .then_with(|| a.id.cmp(&b.id))
            });
            Ok(items)
        })
    }

    fn list_user_achievements(
        &self,
        user_id: Uuid,
    ) -> AchievementsFuture<'_, Vec<UserAchievementRecord>> {
        Box::pin(async move {
            let guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let mut rows: Vec<UserAchievementRecord> = guard
                .user_achievements
                .values()
                .filter(|row| row.user_id == user_id)
                .cloned()
                .collect();
            rows.sort_by(|a, b| a.achievement_id.cmp(&b.achievement_id));
            Ok(rows)
        })
    }

    fn upsert_user_achievement(
        &self,
        params: UpsertUserAchievementParams,
    ) -> AchievementsFuture<'_, UserAchievementRecord> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            guard.active_users.insert(params.user_id);
            let now = Utc::now();
            let key = (params.user_id, params.achievement_id.clone());
            let entry = guard
                .user_achievements
                .entry(key)
                .and_modify(|existing| {
                    existing.tier_unlocked =
                        existing.tier_unlocked.max(params.tier_unlocked.max(0));
                    existing.progress_value = params.progress_value.max(0);
                    if existing.unlocked_at.is_none() {
                        existing.unlocked_at = params.unlocked_at;
                    }
                    existing.updated_at = now;
                })
                .or_insert_with(|| UserAchievementRecord {
                    user_id: params.user_id,
                    achievement_id: params.achievement_id,
                    tier_unlocked: params.tier_unlocked.max(0),
                    progress_value: params.progress_value.max(0),
                    unlocked_at: params.unlocked_at,
                    updated_at: now,
                });
            Ok(entry.clone())
        })
    }

    fn compute_rarity_map(&self) -> AchievementsFuture<'_, HashMap<String, f64>> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            guard.rarity_compute_calls = guard.rarity_compute_calls.saturating_add(1);

            let total_users = guard
                .explicit_total_users
                .unwrap_or_else(|| i64::try_from(guard.active_users.len()).unwrap_or(i64::MAX));

            let mut unlocked_counts: HashMap<String, i64> = HashMap::new();
            for row in guard.user_achievements.values() {
                if row.unlocked_at.is_some() {
                    let count = unlocked_counts
                        .entry(row.achievement_id.clone())
                        .or_insert(0);
                    *count = count.saturating_add(1);
                }
            }

            let mut rarities = HashMap::with_capacity(guard.definitions.len());
            for id in guard.definitions.keys() {
                let unlocked = unlocked_counts.get(id).copied().unwrap_or(0);
                rarities.insert(id.clone(), compute_rarity_percent(unlocked, total_users));
            }
            Ok(rarities)
        })
    }

    fn fetch_user_eval_stats(&self, user_id: Uuid) -> AchievementsFuture<'_, UserEvalStats> {
        Box::pin(async move {
            let guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            Ok(guard.user_stats.get(&user_id).copied().unwrap_or_default())
        })
    }

    fn grant_user_unlock(&self, params: GrantUnlockParams) -> AchievementsFuture<'_, bool> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let key = (params.user_id, params.kind.clone(), params.item_id.clone());
            if guard.unlocks.contains_key(&key) {
                return Ok(false);
            }
            guard.unlocks.insert(
                key,
                UserUnlockRecord {
                    user_id: params.user_id,
                    kind: params.kind,
                    item_id: params.item_id,
                    source: params.source,
                    metadata_json: params.metadata_json,
                    unlocked_at: Utc::now(),
                },
            );
            Ok(true)
        })
    }

    fn list_user_unlocks(&self, user_id: Uuid) -> AchievementsFuture<'_, Vec<UserUnlockRecord>> {
        Box::pin(async move {
            let guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let mut rows: Vec<UserUnlockRecord> = guard
                .unlocks
                .values()
                .filter(|row| row.user_id == user_id)
                .cloned()
                .collect();
            rows.sort_by(|a, b| {
                a.unlocked_at
                    .cmp(&b.unlocked_at)
                    .then_with(|| a.item_id.cmp(&b.item_id))
            });
            Ok(rows)
        })
    }

    fn insert_notification(
        &self,
        params: CreateNotificationParams,
    ) -> AchievementsFuture<'_, NotificationRecord> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let record = NotificationRecord {
                id: Uuid::now_v7(),
                user_id: params.user_id,
                kind: params.kind,
                payload_json: params.payload_json,
                read_at: None,
                created_at: Utc::now(),
            };
            guard.notifications.push(record.clone());
            Ok(record)
        })
    }

    fn list_notifications(
        &self,
        user_id: Uuid,
        limit: i64,
        unread_only: bool,
    ) -> AchievementsFuture<'_, NotificationsPage> {
        Box::pin(async move {
            let guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let unread_count = i64::try_from(
                guard
                    .notifications
                    .iter()
                    .filter(|n| n.user_id == user_id && n.read_at.is_none())
                    .count(),
            )
            .unwrap_or(i64::MAX);

            let mut items: Vec<NotificationRecord> = guard
                .notifications
                .iter()
                .filter(|n| n.user_id == user_id && (!unread_only || n.read_at.is_none()))
                .cloned()
                .collect();
            items.sort_by(|a, b| {
                b.created_at
                    .cmp(&a.created_at)
                    .then_with(|| b.id.cmp(&a.id))
            });
            let max_items = usize::try_from(limit.max(0)).unwrap_or(0);
            items.truncate(max_items);

            Ok(NotificationsPage {
                items,
                unread_count,
            })
        })
    }

    fn mark_notifications_read<'a>(
        &'a self,
        user_id: Uuid,
        ids: Option<&'a [Uuid]>,
        all: bool,
    ) -> AchievementsFuture<'a, (u64, i64)> {
        Box::pin(async move {
            let mut guard = self
                .state
                .lock()
                .map_err(|_| AppError::internal("in-memory achievements repo lock poisoned"))?;
            let now = Utc::now();
            let id_set: HashSet<Uuid> =
                ids.map_or_else(HashSet::new, |slice| slice.iter().copied().collect());
            let mut marked: u64 = 0;

            for notif in &mut guard.notifications {
                if notif.user_id != user_id || notif.read_at.is_some() {
                    continue;
                }
                if all || id_set.contains(&notif.id) {
                    notif.read_at = Some(now);
                    marked = marked.saturating_add(1);
                }
            }

            let remaining = i64::try_from(
                guard
                    .notifications
                    .iter()
                    .filter(|n| n.user_id == user_id && n.read_at.is_none())
                    .count(),
            )
            .unwrap_or(i64::MAX);

            Ok((marked, remaining))
        })
    }
}
