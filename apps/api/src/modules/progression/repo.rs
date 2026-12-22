use std::collections::HashMap;
use std::sync::Mutex;

use chrono::Utc;
use serde_json::json;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_progression::{UnlockSource, UserUnlockRecord};
use crate::modules::progression::cap_store::ProgressionFuture;
use crate::modules::progression::xp::{cosmetic_milestones_between, level_for_xp};

/// Outcome of persisting an XP grant across eternal (`users`) and seasonal (`seasonal_xp`)
/// progression along with any newly unlocked cosmetic milestones (`user_unlocks`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AwardXpOutcome {
    pub xp_gained: i64,
    pub old_eternal_level: i32,
    pub new_eternal_level: i32,
    pub new_eternal_xp: i64,
    pub season_id: i32,
    pub old_seasonal_level: i32,
    pub new_seasonal_level: i32,
    pub new_seasonal_xp: i64,
    pub new_unlocks: Vec<String>,
}

#[derive(Debug, FromRow)]
struct XpLevelRow {
    xp: i64,
    level: i32,
}

#[derive(Debug, FromRow)]
struct SeasonalWarmupRow {
    user_id: Uuid,
    xp: i64,
}

/// Persistence abstraction for dual eternal/seasonal XP, cosmetic level unlocks, and seasonal
/// leaderboard cold-start warmup queries.
pub trait ProgressionRepository: Send + Sync {
    /// Atomically adds `xp_delta` to both `users.xp`/`users.level` and `seasonal_xp`, granting
    /// idempotent 5-level cosmetic milestones in `user_unlocks`.
    fn award_xp(
        &self,
        user_id: Uuid,
        season_id: i32,
        xp_delta: i64,
    ) -> ProgressionFuture<'_, AwardXpOutcome>;

    /// Loads `(user_id, seasonal_xp)` rows for non-banned users in `season_id` to warm up
    /// `lb:platform:season:{season_id}:xp`.
    fn fetch_seasonal_warmup_entries(
        &self,
        season_id: i32,
    ) -> ProgressionFuture<'_, Vec<(Uuid, i64)>>;

    /// Lists all cosmetic unlocks owned by `user_id`.
    fn list_user_unlocks(&self, user_id: Uuid) -> ProgressionFuture<'_, Vec<UserUnlockRecord>>;
}

/// Production [`ProgressionRepository`] backed by `PostgreSQL` 18 (runtime `sqlx` queries for
/// `SQLX_OFFLINE=true` compatibility).
#[derive(Clone)]
pub struct PgProgressionRepository {
    pg: PgPool,
}

impl PgProgressionRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }

    async fn update_eternal_xp(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
        delta: i64,
    ) -> Result<(i32, i32, i64), AppError> {
        let user_row = sqlx::query_as::<_, XpLevelRow>(
            "SELECT xp, level
             FROM users
             WHERE id = $1
             FOR UPDATE",
        )
        .bind(user_id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %user_id, "failed to lock user row for XP update");
            AppError::internal("Failed to persist progression XP")
        })?
        .ok_or_else(|| AppError::not_found("User not found"))?;

        let old_level = user_row.level.max(1);
        let new_xp = user_row.xp.max(0).saturating_add(delta);
        let new_level = level_for_xp(new_xp).max(old_level);

        if delta > 0 || new_level != user_row.level {
            sqlx::query("UPDATE users SET xp = $2, level = $3 WHERE id = $1")
                .bind(user_id)
                .bind(new_xp)
                .bind(new_level)
                .execute(&mut **tx)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, %user_id, "failed to update users.xp and users.level");
                    AppError::internal("Failed to persist progression XP")
                })?;
        }
        Ok((old_level, new_level, new_xp))
    }

    async fn update_seasonal_xp(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
        season_id: i32,
        delta: i64,
    ) -> Result<(i32, i32, i64), AppError> {
        let seasonal_row = sqlx::query_as::<_, XpLevelRow>(
            "SELECT xp, level
             FROM seasonal_xp
             WHERE user_id = $1 AND season_id = $2
             FOR UPDATE",
        )
        .bind(user_id)
        .bind(season_id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %user_id, season_id, "failed to query seasonal_xp");
            AppError::internal("Failed to persist seasonal XP")
        })?;

        let (old_xp, old_level) = seasonal_row
            .as_ref()
            .map_or((0_i64, 1_i32), |r| (r.xp.max(0), r.level.max(1)));
        let new_xp = old_xp.saturating_add(delta);
        let new_level = level_for_xp(new_xp).max(old_level);

        if delta > 0 || seasonal_row.is_none() {
            sqlx::query(
                "INSERT INTO seasonal_xp (user_id, season_id, xp, level, updated_at)
                 VALUES ($1, $2, $3, $4, now())
                 ON CONFLICT (user_id, season_id) DO UPDATE
                 SET xp = EXCLUDED.xp,
                     level = EXCLUDED.level,
                     updated_at = now()",
            )
            .bind(user_id)
            .bind(season_id)
            .bind(new_xp)
            .bind(new_level)
            .execute(&mut **tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, season_id, "failed to upsert seasonal_xp");
                AppError::internal("Failed to persist seasonal XP")
            })?;
        }
        Ok((old_level, new_level, new_xp))
    }

    async fn grant_milestone_unlocks(
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        user_id: Uuid,
        old_level: i32,
        new_level: i32,
    ) -> Result<Vec<String>, AppError> {
        let milestones = cosmetic_milestones_between(old_level, new_level);
        let mut new_unlocks = Vec::with_capacity(milestones.len());
        for milestone in milestones {
            let inserted: Option<String> = sqlx::query_scalar(
                "INSERT INTO user_unlocks (user_id, kind, item_id, source, metadata_json)
                 VALUES ($1, $2, $3, 'level', $4)
                 ON CONFLICT (user_id, kind, item_id) DO NOTHING
                 RETURNING item_id",
            )
            .bind(user_id)
            .bind(milestone.kind)
            .bind(&milestone.item_id)
            .bind(json!({ "level": milestone.level }))
            .fetch_optional(&mut **tx)
            .await
            .map_err(|err| {
                tracing::error!(
                    error = %err,
                    %user_id,
                    item_id = %milestone.item_id,
                    "failed to insert cosmetic milestone unlock"
                );
                AppError::internal("Failed to persist milestone unlock")
            })?;

            if let Some(item_id) = inserted {
                new_unlocks.push(item_id);
            }
        }
        Ok(new_unlocks)
    }
}

impl ProgressionRepository for PgProgressionRepository {
    fn award_xp(
        &self,
        user_id: Uuid,
        season_id: i32,
        xp_delta: i64,
    ) -> ProgressionFuture<'_, AwardXpOutcome> {
        Box::pin(async move {
            let delta = xp_delta.max(0);
            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to begin award_xp transaction");
                AppError::internal("Failed to persist progression XP")
            })?;

            let (old_eternal_level, new_eternal_level, new_eternal_xp) =
                Self::update_eternal_xp(&mut tx, user_id, delta).await?;
            let (old_seasonal_level, new_seasonal_level, new_seasonal_xp) =
                Self::update_seasonal_xp(&mut tx, user_id, season_id, delta).await?;
            let new_unlocks = Self::grant_milestone_unlocks(
                &mut tx,
                user_id,
                old_eternal_level,
                new_eternal_level,
            )
            .await?;

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to commit award_xp transaction");
                AppError::internal("Failed to persist progression XP")
            })?;

            Ok(AwardXpOutcome {
                xp_gained: delta,
                old_eternal_level,
                new_eternal_level,
                new_eternal_xp,
                season_id,
                old_seasonal_level,
                new_seasonal_level,
                new_seasonal_xp,
                new_unlocks,
            })
        })
    }

    fn fetch_seasonal_warmup_entries(
        &self,
        season_id: i32,
    ) -> ProgressionFuture<'_, Vec<(Uuid, i64)>> {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, SeasonalWarmupRow>(
                "SELECT sx.user_id, sx.xp
                 FROM seasonal_xp sx
                 INNER JOIN users u ON u.id = sx.user_id
                 WHERE sx.season_id = $1
                   AND u.leaderboard_banned = FALSE
                   AND sx.xp > 0",
            )
            .bind(season_id)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, season_id, "failed to query seasonal_xp for warmup");
                AppError::internal("Failed to load seasonal leaderboard")
            })?;

            Ok(rows.into_iter().map(|r| (r.user_id, r.xp)).collect())
        })
    }

    fn list_user_unlocks(&self, user_id: Uuid) -> ProgressionFuture<'_, Vec<UserUnlockRecord>> {
        Box::pin(async move {
            sqlx::query_as::<_, UserUnlockRecord>(
                "SELECT user_id, kind, item_id, source, metadata_json, unlocked_at
                 FROM user_unlocks
                 WHERE user_id = $1
                 ORDER BY unlocked_at ASC, item_id ASC",
            )
            .bind(user_id)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to query user_unlocks");
                AppError::internal("Failed to load user unlocks")
            })
        })
    }
}

/// Deterministic in-memory [`ProgressionRepository`] for unit and router tests.
#[derive(Default)]
pub struct InMemoryProgressionRepository {
    eternal: Mutex<HashMap<Uuid, (i64, i32)>>,
    seasonal: Mutex<HashMap<(Uuid, i32), (i64, i32)>>,
    unlocks: Mutex<HashMap<Uuid, Vec<UserUnlockRecord>>>,
    banned_users: Mutex<HashMap<Uuid, bool>>,
}

impl InMemoryProgressionRepository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn seed_eternal_xp(&self, user_id: Uuid, xp: i64) -> Result<(), AppError> {
        let level = level_for_xp(xp);
        self.eternal
            .lock()
            .map_err(|_| AppError::internal("eternal xp mutex poisoned"))?
            .insert(user_id, (xp.max(0), level));
        Ok(())
    }

    pub fn seed_seasonal_xp(
        &self,
        user_id: Uuid,
        season_id: i32,
        xp: i64,
        leaderboard_banned: bool,
    ) -> Result<(), AppError> {
        let level = level_for_xp(xp);
        self.seasonal
            .lock()
            .map_err(|_| AppError::internal("seasonal xp mutex poisoned"))?
            .insert((user_id, season_id), (xp.max(0), level));
        self.banned_users
            .lock()
            .map_err(|_| AppError::internal("banned users mutex poisoned"))?
            .insert(user_id, leaderboard_banned);
        Ok(())
    }

    pub fn get_eternal(&self, user_id: Uuid) -> Result<(i64, i32), AppError> {
        Ok(self
            .eternal
            .lock()
            .map_err(|_| AppError::internal("eternal xp mutex poisoned"))?
            .get(&user_id)
            .copied()
            .unwrap_or((0, 1)))
    }

    pub fn get_seasonal(&self, user_id: Uuid, season_id: i32) -> Result<(i64, i32), AppError> {
        Ok(self
            .seasonal
            .lock()
            .map_err(|_| AppError::internal("seasonal xp mutex poisoned"))?
            .get(&(user_id, season_id))
            .copied()
            .unwrap_or((0, 1)))
    }
}

impl ProgressionRepository for InMemoryProgressionRepository {
    fn award_xp(
        &self,
        user_id: Uuid,
        season_id: i32,
        xp_delta: i64,
    ) -> ProgressionFuture<'_, AwardXpOutcome> {
        Box::pin(async move {
            let delta = xp_delta.max(0);
            let (old_eternal_level, new_eternal_level, new_eternal_xp) = {
                let mut guard = self
                    .eternal
                    .lock()
                    .map_err(|_| AppError::internal("eternal xp mutex poisoned"))?;
                let (old_xp, old_lvl) = guard.get(&user_id).copied().unwrap_or((0, 1));
                let new_xp = old_xp.saturating_add(delta);
                let new_lvl = level_for_xp(new_xp).max(old_lvl);
                guard.insert(user_id, (new_xp, new_lvl));
                (old_lvl, new_lvl, new_xp)
            };

            let (old_seasonal_level, new_seasonal_level, new_seasonal_xp) = {
                let mut guard = self
                    .seasonal
                    .lock()
                    .map_err(|_| AppError::internal("seasonal xp mutex poisoned"))?;
                let (old_xp, old_lvl) = guard.get(&(user_id, season_id)).copied().unwrap_or((0, 1));
                let new_xp = old_xp.saturating_add(delta);
                let new_lvl = level_for_xp(new_xp).max(old_lvl);
                guard.insert((user_id, season_id), (new_xp, new_lvl));
                (old_lvl, new_lvl, new_xp)
            };

            let milestones = cosmetic_milestones_between(old_eternal_level, new_eternal_level);
            let mut new_unlocks = Vec::with_capacity(milestones.len());
            if !milestones.is_empty() {
                let mut guard = self
                    .unlocks
                    .lock()
                    .map_err(|_| AppError::internal("unlocks mutex poisoned"))?;
                let list = guard.entry(user_id).or_default();
                let now = Utc::now();
                for milestone in milestones {
                    if !list
                        .iter()
                        .any(|u| u.kind == milestone.kind && u.item_id == milestone.item_id)
                    {
                        list.push(UserUnlockRecord {
                            user_id,
                            kind: milestone.kind.to_owned(),
                            item_id: milestone.item_id.clone(),
                            source: UnlockSource::Level,
                            metadata_json: json!({ "level": milestone.level }),
                            unlocked_at: now,
                        });
                        new_unlocks.push(milestone.item_id);
                    }
                }
            }

            Ok(AwardXpOutcome {
                xp_gained: delta,
                old_eternal_level,
                new_eternal_level,
                new_eternal_xp,
                season_id,
                old_seasonal_level,
                new_seasonal_level,
                new_seasonal_xp,
                new_unlocks,
            })
        })
    }

    fn fetch_seasonal_warmup_entries(
        &self,
        season_id: i32,
    ) -> ProgressionFuture<'_, Vec<(Uuid, i64)>> {
        Box::pin(async move {
            let seasonal = self
                .seasonal
                .lock()
                .map_err(|_| AppError::internal("seasonal xp mutex poisoned"))?;
            let banned = self
                .banned_users
                .lock()
                .map_err(|_| AppError::internal("banned users mutex poisoned"))?;
            Ok(seasonal
                .iter()
                .filter_map(|(&(uid, sid), &(xp, _))| {
                    if sid == season_id && xp > 0 && !banned.get(&uid).copied().unwrap_or(false) {
                        Some((uid, xp))
                    } else {
                        None
                    }
                })
                .collect())
        })
    }

    fn list_user_unlocks(&self, user_id: Uuid) -> ProgressionFuture<'_, Vec<UserUnlockRecord>> {
        Box::pin(async move {
            let guard = self
                .unlocks
                .lock()
                .map_err(|_| AppError::internal("unlocks mutex poisoned"))?;
            Ok(guard.get(&user_id).cloned().unwrap_or_default())
        })
    }
}
