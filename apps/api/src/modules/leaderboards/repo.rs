use std::collections::HashMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::DeviceType;
use crate::modules::catalog::ModeSortOrder;
use crate::modules::leaderboards::dto::LeaderboardDeviceFilter;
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

/// Best verified run metadata attached to each solo leaderboard row (`run_id` & `device`).
#[derive(Debug, Clone, PartialEq, Eq, FromRow)]
pub struct LeaderboardRunMeta {
    pub user_id: Uuid,
    pub run_id: Uuid,
    pub device_type: DeviceType,
}

/// Ranked `PvP` rating row fetched from `pvp_ratings` for rated multiplayer leaderboards.
#[derive(Debug, Clone, PartialEq, FromRow)]
pub struct PvpRatingRow {
    pub user_id: Uuid,
    pub rating: f64,
    pub rating_rd: f64,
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

    /// Batch-loads each user's best verified run (`run_id`, `device_type`) for
    /// `(game_slug, mode_id, season_id)` so leaderboard rows can link directly to replays.
    fn get_best_runs_for_users<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
        device: LeaderboardDeviceFilter,
        sort_order: ModeSortOrder,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardRunMeta>>;

    /// Loads non-banned `pvp_ratings` rows ordered by descending rating for a `(game_slug, mode_id, season_id)`.
    fn fetch_pvp_ratings<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
    ) -> LeaderboardFuture<'a, Vec<PvpRatingRow>>;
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

    fn get_best_runs_for_users<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
        device: LeaderboardDeviceFilter,
        sort_order: ModeSortOrder,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardRunMeta>> {
        let slug = game_slug.to_owned();
        let mode = mode_id.to_owned();
        let ids: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            if ids.is_empty() {
                return Ok(HashMap::new());
            }

            let device_filter: Option<DeviceType> = match device {
                LeaderboardDeviceFilter::All => None,
                LeaderboardDeviceFilter::Desktop => Some(DeviceType::Desktop),
                LeaderboardDeviceFilter::Mobile => Some(DeviceType::Mobile),
            };

            let sql = match sort_order {
                ModeSortOrder::Desc => {
                    "SELECT DISTINCT ON (user_id) user_id, id AS run_id, device_type
                     FROM game_runs
                     WHERE user_id = ANY($1)
                       AND game_slug = $2
                       AND mode_id = $3
                       AND season_id = $4
                       AND anticheat_status = 'verified'
                       AND ($5::device_type IS NULL OR device_type = $5)
                     ORDER BY user_id, score DESC, (replay_blob IS NOT NULL) DESC, created_at DESC"
                }
                ModeSortOrder::Asc => {
                    "SELECT DISTINCT ON (user_id) user_id, id AS run_id, device_type
                     FROM game_runs
                     WHERE user_id = ANY($1)
                       AND game_slug = $2
                       AND mode_id = $3
                       AND season_id = $4
                       AND anticheat_status = 'verified'
                       AND ($5::device_type IS NULL OR device_type = $5)
                     ORDER BY user_id, score ASC, (replay_blob IS NOT NULL) DESC, created_at DESC"
                }
            };

            let rows = sqlx::query_as::<_, LeaderboardRunMeta>(sql)
                .bind(&ids)
                .bind(&slug)
                .bind(&mode)
                .bind(season_id)
                .bind(device_filter)
                .fetch_all(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, "failed to query best runs for leaderboard");
                    AppError::internal("Failed to load leaderboard run metadata")
                })?;

            Ok(rows.into_iter().map(|row| (row.user_id, row)).collect())
        })
    }

    fn fetch_pvp_ratings<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
    ) -> LeaderboardFuture<'a, Vec<PvpRatingRow>> {
        let slug = game_slug.to_owned();
        let mode = mode_id.to_owned();
        Box::pin(async move {
            let result = sqlx::query_as::<_, PvpRatingRow>(
                "SELECT r.user_id,
                        r.rating,
                        COALESCE((r.params_json->>'rd')::DOUBLE PRECISION, 350.0) AS rating_rd
                 FROM pvp_ratings r
                 INNER JOIN users u ON u.id = r.user_id
                 WHERE r.game_slug = $1
                   AND r.mode_id = $2
                   AND r.season_id = $3
                   AND u.leaderboard_banned = FALSE
                 ORDER BY r.rating DESC, r.updated_at ASC",
            )
            .bind(&slug)
            .bind(&mode)
            .bind(season_id)
            .fetch_all(&self.pg)
            .await;

            match result {
                Ok(rows) => Ok(rows),
                Err(sqlx::Error::Database(db_err))
                    if db_err.code().as_deref() == Some(PG_UNDEFINED_TABLE_CODE) =>
                {
                    tracing::debug!("pvp_ratings table not yet migrated; returning empty ratings");
                    Ok(Vec::new())
                }
                Err(err) => {
                    tracing::error!(error = %err, "failed to query pvp_ratings for leaderboard");
                    Err(AppError::internal("Failed to load PvP rating leaderboard"))
                }
            }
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
    best_runs: Mutex<HashMap<(String, String, i32, Uuid), LeaderboardRunMeta>>,
    pvp_ratings: Mutex<HashMap<(String, String, i32), Vec<PvpRatingRow>>>,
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

    pub fn seed_best_run(
        &self,
        game_slug: &str,
        mode_id: &str,
        season_id: i32,
        meta: LeaderboardRunMeta,
    ) -> Result<(), AppError> {
        self.best_runs
            .lock()
            .map_err(|_| AppError::internal("in-memory best_runs lock poisoned"))?
            .insert(
                (
                    game_slug.to_owned(),
                    mode_id.to_owned(),
                    season_id,
                    meta.user_id,
                ),
                meta,
            );
        Ok(())
    }

    pub fn set_pvp_ratings(
        &self,
        game_slug: &str,
        mode_id: &str,
        season_id: i32,
        rows: Vec<PvpRatingRow>,
    ) -> Result<(), AppError> {
        self.pvp_ratings
            .lock()
            .map_err(|_| AppError::internal("in-memory pvp_ratings lock poisoned"))?
            .insert((game_slug.to_owned(), mode_id.to_owned(), season_id), rows);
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

    fn get_best_runs_for_users<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
        device: LeaderboardDeviceFilter,
        _sort_order: ModeSortOrder,
        user_ids: &'a [Uuid],
    ) -> LeaderboardFuture<'a, HashMap<Uuid, LeaderboardRunMeta>> {
        let slug = game_slug.to_owned();
        let mode = mode_id.to_owned();
        let ids: Vec<Uuid> = user_ids.to_vec();
        Box::pin(async move {
            let guard = self
                .best_runs
                .lock()
                .map_err(|_| AppError::internal("in-memory best_runs lock poisoned"))?;
            let mut out = HashMap::new();
            for uid in ids {
                if let Some(meta) = guard.get(&(slug.clone(), mode.clone(), season_id, uid)) {
                    let matches_device = match device {
                        LeaderboardDeviceFilter::All => true,
                        LeaderboardDeviceFilter::Desktop => meta.device_type == DeviceType::Desktop,
                        LeaderboardDeviceFilter::Mobile => meta.device_type == DeviceType::Mobile,
                    };
                    if matches_device {
                        out.insert(uid, meta.clone());
                    }
                }
            }
            Ok(out)
        })
    }

    fn fetch_pvp_ratings<'a>(
        &'a self,
        game_slug: &'a str,
        mode_id: &'a str,
        season_id: i32,
    ) -> LeaderboardFuture<'a, Vec<PvpRatingRow>> {
        let slug = game_slug.to_owned();
        let mode = mode_id.to_owned();
        Box::pin(async move {
            let guard = self
                .pvp_ratings
                .lock()
                .map_err(|_| AppError::internal("in-memory pvp_ratings lock poisoned"))?;
            let mut rows = guard
                .get(&(slug, mode, season_id))
                .cloned()
                .unwrap_or_default();
            rows.sort_by(|a, b| b.rating.total_cmp(&a.rating));
            Ok(rows)
        })
    }
}
