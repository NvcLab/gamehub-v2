use std::collections::HashMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::DeviceType;
use crate::modules::leaderboards::store::LeaderboardFuture;

const PG_UNDEFINED_TABLE_CODE: &str = "42P01";

/// Public user metadata attached to each leaderboard row.
#[derive(Debug, Clone, PartialEq, Eq, FromRow)]
pub struct LeaderboardUserProfile {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub level: i32,
}

/// All-time best score row fetched during cold-start leaderboard warmup.
#[derive(Debug, Clone, PartialEq, Eq, FromRow)]
pub struct WarmupAllTimeRow {
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub user_id: Uuid,
    pub best_score: i64,
}

/// Aggregated weekly/daily verified run bounds fetched during cold-start leaderboard warmup.
#[derive(Debug, Clone, PartialEq, Eq, FromRow)]
pub struct WarmupPeriodRow {
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub user_id: Uuid,
    pub max_score: i64,
    pub min_score: i64,
}

/// Persistence abstraction supporting leaderboard user enrichment, friendships lookup, and
/// PostgreSQL cold-start warmup queries.
pub trait LeaderboardRepository: Send + Sync {
    /// Batch-loads public profile metadata for the given `user_ids`.
    fn get_user_profiles<'a>(
        &'a self,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardUserProfile>>;

    /// Lists accepted friend IDs for `user_id` (gracefully returns empty if `friendships` table
    /// does not exist yet prior to Migration 0004).
    fn list_accepted_friend_ids(&self, user_id: Uuid) -> LeaderboardFuture<'_, Vec<Uuid>>;

    /// Loads non-banned `best_scores` rows for `all_time` ZSET cold-start warmup.
    fn fetch_all_time_warmup_scores(&self) -> LeaderboardFuture<'_, Vec<WarmupAllTimeRow>>;

    /// Loads aggregated `verified` non-banned `game_runs` rows within `[since, until)` for
    /// `weekly` / `daily` ZSET cold-start warmup.
    fn fetch_period_warmup_scores(
        &self,
        since: DateTime<Utc>,
        until: DateTime<Utc>,
    ) -> LeaderboardFuture<'_, Vec<WarmupPeriodRow>>;
}

/// Production [`LeaderboardRepository`] backed by `PostgreSQL` 18 (runtime `sqlx` queries for
/// `SQLX_OFFLINE=true` compatibility).
#[derive(Clone)]
pub struct PgLeaderboardRepository {
    pg: PgPool,
}

impl PgLeaderboardRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }
}

impl LeaderboardRepository for PgLeaderboardRepository {
    fn get_user_profiles<'a>(
        &'a self,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardUserProfile>> {
        let ids: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            if ids.is_empty() {
                return Ok(HashMap::new());
            }

            let rows = sqlx::query_as::<_, LeaderboardUserProfile>(
                "SELECT id AS user_id, username, display_name, avatar_url, level
                 FROM users
                 WHERE id = ANY($1)",
            )
            .bind(&ids)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to query user profiles for leaderboard");
                AppError::internal("Failed to load leaderboard profiles")
            })?;

            Ok(rows
                .into_iter()
                .map(|profile| (profile.user_id, profile))
                .collect())
        })
    }

    fn list_accepted_friend_ids(&self, user_id: Uuid) -> LeaderboardFuture<'_, Vec<Uuid>> {
        Box::pin(async move {
            let result = sqlx::query_scalar::<_, Uuid>(
                "SELECT CASE WHEN user_a_id = $1 THEN user_b_id ELSE user_a_id END AS friend_id
                 FROM friendships
                 WHERE status = 'accepted'
                   AND (user_a_id = $1 OR user_b_id = $1)",
            )
            .bind(user_id)
            .fetch_all(&self.pg)
            .await;

            match result {
                Ok(friend_ids) => Ok(friend_ids),
                Err(sqlx::Error::Database(db_err))
                    if db_err.code().as_deref() == Some(PG_UNDEFINED_TABLE_CODE) =>
                {
                    tracing::debug!(
                        "friendships table not yet migrated; returning empty friends list"
                    );
                    Ok(Vec::new())
                }
                Err(err) => {
                    tracing::error!(error = %err, user_id = %user_id, "failed to query accepted friends");
                    Err(AppError::internal("Failed to load friends leaderboard"))
                }
            }
        })
    }

    fn fetch_all_time_warmup_scores(&self) -> LeaderboardFuture<'_, Vec<WarmupAllTimeRow>> {
        Box::pin(async move {
            sqlx::query_as::<_, WarmupAllTimeRow>(
                "SELECT b.game_slug, b.mode_id, b.season_id, b.device_type, b.user_id, b.best_score
                 FROM best_scores b
                 INNER JOIN users u ON u.id = b.user_id
                 WHERE u.leaderboard_banned = FALSE",
            )
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to query best_scores for leaderboard warmup");
                AppError::internal("Failed to warm up all-time leaderboards")
            })
        })
    }

    fn fetch_period_warmup_scores(
        &self,
        since: DateTime<Utc>,
        until: DateTime<Utc>,
    ) -> LeaderboardFuture<'_, Vec<WarmupPeriodRow>> {
        Box::pin(async move {
            sqlx::query_as::<_, WarmupPeriodRow>(
                "SELECT r.game_slug,
                        r.mode_id,
                        r.season_id,
                        r.device_type,
                        r.user_id,
                        MAX(r.score) AS max_score,
                        MIN(r.score) AS min_score
                 FROM game_runs r
                 INNER JOIN users u ON u.id = r.user_id
                 WHERE r.anticheat_status = 'verified'
                   AND u.leaderboard_banned = FALSE
                   AND r.created_at >= $1
                   AND r.created_at < $2
                 GROUP BY r.game_slug, r.mode_id, r.season_id, r.device_type, r.user_id",
            )
            .bind(since)
            .bind(until)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to query game_runs for period leaderboard warmup");
                AppError::internal("Failed to warm up periodic leaderboards")
            })
        })
    }
}

/// Deterministic in-memory [`LeaderboardRepository`] for router unit tests.
#[derive(Debug, Default)]
pub struct InMemoryLeaderboardRepository {
    profiles: Mutex<HashMap<Uuid, LeaderboardUserProfile>>,
    friends: Mutex<HashMap<Uuid, Vec<Uuid>>>,
    all_time_rows: Mutex<Vec<WarmupAllTimeRow>>,
    period_rows: Mutex<Vec<WarmupPeriodRow>>,
}

impl InMemoryLeaderboardRepository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn seed_profile(&self, profile: LeaderboardUserProfile) -> Result<(), AppError> {
        self.profiles
            .lock()
            .map_err(|_| AppError::internal("in-memory profiles lock poisoned"))?
            .insert(profile.user_id, profile);
        Ok(())
    }

    pub fn set_friends(&self, user_id: Uuid, friend_ids: Vec<Uuid>) -> Result<(), AppError> {
        self.friends
            .lock()
            .map_err(|_| AppError::internal("in-memory friends lock poisoned"))?
            .insert(user_id, friend_ids);
        Ok(())
    }

    pub fn set_warmup_rows(
        &self,
        all_time: Vec<WarmupAllTimeRow>,
        period: Vec<WarmupPeriodRow>,
    ) -> Result<(), AppError> {
        *self
            .all_time_rows
            .lock()
            .map_err(|_| AppError::internal("in-memory warmup lock poisoned"))? = all_time;
        *self
            .period_rows
            .lock()
            .map_err(|_| AppError::internal("in-memory warmup lock poisoned"))? = period;
        Ok(())
    }
}

impl LeaderboardRepository for InMemoryLeaderboardRepository {
    fn get_user_profiles<'a>(
        &'a self,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardUserProfile>> {
        let ids: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            let guard = self
                .profiles
                .lock()
                .map_err(|_| AppError::internal("in-memory profiles lock poisoned"))?;
            let mut out = HashMap::with_capacity(ids.len());
            for id in ids {
                if let Some(profile) = guard.get(&id) {
                    out.insert(id, profile.clone());
                }
            }
            Ok(out)
        })
    }

    fn list_accepted_friend_ids(&self, user_id: Uuid) -> LeaderboardFuture<'_, Vec<Uuid>> {
        Box::pin(async move {
            let guard = self
                .friends
                .lock()
                .map_err(|_| AppError::internal("in-memory friends lock poisoned"))?;
            Ok(guard.get(&user_id).cloned().unwrap_or_default())
        })
    }

    fn fetch_all_time_warmup_scores(&self) -> LeaderboardFuture<'_, Vec<WarmupAllTimeRow>> {
        Box::pin(async move {
            let guard = self
                .all_time_rows
                .lock()
                .map_err(|_| AppError::internal("in-memory warmup lock poisoned"))?;
            Ok(guard.clone())
        })
    }

    fn fetch_period_warmup_scores(
        &self,
        _since: DateTime<Utc>,
        _until: DateTime<Utc>,
    ) -> LeaderboardFuture<'_, Vec<WarmupPeriodRow>> {
        Box::pin(async move {
            let guard = self
                .period_rows
                .lock()
                .map_err(|_| AppError::internal("in-memory warmup lock poisoned"))?;
            Ok(guard.clone())
        })
    }
}
