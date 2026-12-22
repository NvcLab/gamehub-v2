use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use chrono::{NaiveDate, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_progression::DailyChallengeRecord;
use crate::modules::daily::streak::{
    MONTHLY_FREEZE_ALLOWANCE, StreakUpdateOutcome, UserStreakState, apply_daily_completion,
    first_of_utc_month,
};

/// Boxed future alias for dyn-compatible async Daily repository calls.
pub type DailyFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Input row used to persist deterministic Daily Challenges in `daily_challenges`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewDailyChallenge {
    pub daily_date: NaiveDate,
    pub game_slug: String,
    pub mode_id: String,
    pub seed: String,
    pub config_json: Value,
}

#[derive(Debug, FromRow)]
struct UserStreakRow {
    daily_streak: i32,
    daily_last_completed: Option<NaiveDate>,
    streak_freezes_left: i16,
    streak_freeze_reset_at: NaiveDate,
}

impl From<UserStreakRow> for UserStreakState {
    fn from(row: UserStreakRow) -> Self {
        Self {
            daily_streak: row.daily_streak,
            daily_last_completed: row.daily_last_completed,
            streak_freezes_left: row.streak_freezes_left,
            streak_freeze_reset_at: row.streak_freeze_reset_at,
        }
    }
}

/// Persistence abstraction for `daily_challenges` and user Daily streak/freeze state.
pub trait DailyRepository: Send + Sync {
    /// Lists persisted Daily Challenges for `daily_date` ordered by `(game_slug, mode_id)`.
    fn list_challenges_for_date(
        &self,
        daily_date: NaiveDate,
    ) -> DailyFuture<'_, Vec<DailyChallengeRecord>>;

    /// Idempotently inserts Daily Challenges (`ON CONFLICT DO NOTHING`) and returns the persisted
    /// challenge list for `daily_date`.
    fn upsert_challenges<'a>(
        &'a self,
        daily_date: NaiveDate,
        challenges: &'a [NewDailyChallenge],
    ) -> DailyFuture<'a, Vec<DailyChallengeRecord>>;

    /// Loads the stored streak & monthly freeze state for `user_id`.
    fn get_user_streak(&self, user_id: Uuid) -> DailyFuture<'_, Option<UserStreakState>>;

    /// Atomically applies a Daily Challenge completion for `user_id` on `today_utc`,
    /// handling monthly freeze replenishment and automatic 1-day freeze consumption.
    fn complete_daily_for_user(
        &self,
        user_id: Uuid,
        today_utc: NaiveDate,
    ) -> DailyFuture<'_, StreakUpdateOutcome>;
}

/// Production [`DailyRepository`] backed by `PostgreSQL` 18 (runtime `sqlx` queries for
/// `SQLX_OFFLINE=true` compatibility).
#[derive(Clone)]
pub struct PgDailyRepository {
    pg: PgPool,
}

impl PgDailyRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }
}

impl DailyRepository for PgDailyRepository {
    fn list_challenges_for_date(
        &self,
        daily_date: NaiveDate,
    ) -> DailyFuture<'_, Vec<DailyChallengeRecord>> {
        Box::pin(async move {
            sqlx::query_as::<_, DailyChallengeRecord>(
                "SELECT daily_date, game_slug, mode_id, seed, config_json, created_at
                 FROM daily_challenges
                 WHERE daily_date = $1
                 ORDER BY game_slug ASC, mode_id ASC",
            )
            .bind(daily_date)
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %daily_date, "failed to query daily_challenges");
                AppError::internal("Failed to load daily challenges")
            })
        })
    }

    fn upsert_challenges<'a>(
        &'a self,
        daily_date: NaiveDate,
        challenges: &'a [NewDailyChallenge],
    ) -> DailyFuture<'a, Vec<DailyChallengeRecord>> {
        let items = challenges.to_vec();
        Box::pin(async move {
            if !items.is_empty() {
                let mut tx = self.pg.begin().await.map_err(|err| {
                    tracing::error!(error = %err, "failed to begin daily_challenges transaction");
                    AppError::internal("Failed to persist daily challenges")
                })?;

                for item in &items {
                    sqlx::query(
                        "INSERT INTO daily_challenges (daily_date, game_slug, mode_id, seed, config_json)
                         VALUES ($1, $2, $3, $4, $5)
                         ON CONFLICT (daily_date, game_slug, mode_id) DO NOTHING",
                    )
                    .bind(item.daily_date)
                    .bind(&item.game_slug)
                    .bind(&item.mode_id)
                    .bind(&item.seed)
                    .bind(&item.config_json)
                    .execute(&mut *tx)
                    .await
                    .map_err(|err| {
                        tracing::error!(
                            error = %err,
                            %daily_date,
                            game_slug = %item.game_slug,
                            mode_id = %item.mode_id,
                            "failed to upsert daily_challenge"
                        );
                        AppError::internal("Failed to persist daily challenges")
                    })?;
                }

                tx.commit().await.map_err(|err| {
                    tracing::error!(error = %err, "failed to commit daily_challenges transaction");
                    AppError::internal("Failed to persist daily challenges")
                })?;
            }

            self.list_challenges_for_date(daily_date).await
        })
    }

    fn get_user_streak(&self, user_id: Uuid) -> DailyFuture<'_, Option<UserStreakState>> {
        Box::pin(async move {
            let row = sqlx::query_as::<_, UserStreakRow>(
                "SELECT daily_streak, daily_last_completed, streak_freezes_left, streak_freeze_reset_at
                 FROM users
                 WHERE id = $1",
            )
            .bind(user_id)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to load user streak state");
                AppError::internal("Failed to load daily streak")
            })?;

            Ok(row.map(UserStreakState::from))
        })
    }

    fn complete_daily_for_user(
        &self,
        user_id: Uuid,
        today_utc: NaiveDate,
    ) -> DailyFuture<'_, StreakUpdateOutcome> {
        Box::pin(async move {
            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to begin daily streak transaction");
                AppError::internal("Failed to update daily streak")
            })?;

            let row = sqlx::query_as::<_, UserStreakRow>(
                "SELECT daily_streak, daily_last_completed, streak_freezes_left, streak_freeze_reset_at
                 FROM users
                 WHERE id = $1
                 FOR UPDATE",
            )
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to lock user row for daily streak");
                AppError::internal("Failed to update daily streak")
            })?
            .ok_or_else(|| AppError::not_found("User not found"))?;

            let outcome = apply_daily_completion(UserStreakState::from(row), today_utc);

            if outcome.completed_first_today || outcome.freezes_reset {
                sqlx::query(
                    "UPDATE users
                     SET daily_streak = $2,
                         daily_last_completed = $3,
                         streak_freezes_left = $4,
                         streak_freeze_reset_at = $5
                     WHERE id = $1",
                )
                .bind(user_id)
                .bind(outcome.state.daily_streak)
                .bind(outcome.state.daily_last_completed)
                .bind(outcome.state.streak_freezes_left)
                .bind(outcome.state.streak_freeze_reset_at)
                .execute(&mut *tx)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, %user_id, "failed to persist updated daily streak");
                    AppError::internal("Failed to update daily streak")
                })?;
            }

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, %user_id, "failed to commit daily streak transaction");
                AppError::internal("Failed to update daily streak")
            })?;

            Ok(outcome)
        })
    }
}

/// Deterministic in-memory [`DailyRepository`] for router and unit tests.
#[derive(Default)]
pub struct InMemoryDailyRepository {
    challenges: Mutex<HashMap<NaiveDate, Vec<DailyChallengeRecord>>>,
    streaks: Mutex<HashMap<Uuid, UserStreakState>>,
}

impl InMemoryDailyRepository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn seed_challenge(&self, record: DailyChallengeRecord) -> Result<(), AppError> {
        let mut guard = self
            .challenges
            .lock()
            .map_err(|_| AppError::internal("daily challenges mutex poisoned"))?;
        let list = guard.entry(record.daily_date).or_default();
        if !list
            .iter()
            .any(|c| c.game_slug == record.game_slug && c.mode_id == record.mode_id)
        {
            list.push(record);
            list.sort_by(|a, b| {
                a.game_slug
                    .cmp(&b.game_slug)
                    .then_with(|| a.mode_id.cmp(&b.mode_id))
            });
        }
        Ok(())
    }

    pub fn seed_user_streak(&self, user_id: Uuid, state: UserStreakState) -> Result<(), AppError> {
        self.streaks
            .lock()
            .map_err(|_| AppError::internal("daily streaks mutex poisoned"))?
            .insert(user_id, state);
        Ok(())
    }
}

impl DailyRepository for InMemoryDailyRepository {
    fn list_challenges_for_date(
        &self,
        daily_date: NaiveDate,
    ) -> DailyFuture<'_, Vec<DailyChallengeRecord>> {
        Box::pin(async move {
            let guard = self
                .challenges
                .lock()
                .map_err(|_| AppError::internal("daily challenges mutex poisoned"))?;
            Ok(guard.get(&daily_date).cloned().unwrap_or_default())
        })
    }

    fn upsert_challenges<'a>(
        &'a self,
        daily_date: NaiveDate,
        challenges: &'a [NewDailyChallenge],
    ) -> DailyFuture<'a, Vec<DailyChallengeRecord>> {
        let items = challenges.to_vec();
        Box::pin(async move {
            let mut guard = self
                .challenges
                .lock()
                .map_err(|_| AppError::internal("daily challenges mutex poisoned"))?;
            let list = guard.entry(daily_date).or_default();
            let now = Utc::now();
            for item in items {
                if !list
                    .iter()
                    .any(|c| c.game_slug == item.game_slug && c.mode_id == item.mode_id)
                {
                    list.push(DailyChallengeRecord {
                        daily_date: item.daily_date,
                        game_slug: item.game_slug,
                        mode_id: item.mode_id,
                        seed: item.seed,
                        config_json: item.config_json,
                        created_at: now,
                    });
                }
            }
            list.sort_by(|a, b| {
                a.game_slug
                    .cmp(&b.game_slug)
                    .then_with(|| a.mode_id.cmp(&b.mode_id))
            });
            Ok(list.clone())
        })
    }

    fn get_user_streak(&self, user_id: Uuid) -> DailyFuture<'_, Option<UserStreakState>> {
        Box::pin(async move {
            let guard = self
                .streaks
                .lock()
                .map_err(|_| AppError::internal("daily streaks mutex poisoned"))?;
            Ok(guard.get(&user_id).copied())
        })
    }

    fn complete_daily_for_user(
        &self,
        user_id: Uuid,
        today_utc: NaiveDate,
    ) -> DailyFuture<'_, StreakUpdateOutcome> {
        Box::pin(async move {
            let mut guard = self
                .streaks
                .lock()
                .map_err(|_| AppError::internal("daily streaks mutex poisoned"))?;
            let current = guard.get(&user_id).copied().unwrap_or(UserStreakState {
                daily_streak: 0,
                daily_last_completed: None,
                streak_freezes_left: MONTHLY_FREEZE_ALLOWANCE,
                streak_freeze_reset_at: first_of_utc_month(today_utc),
            });
            let outcome = apply_daily_completion(current, today_utc);
            guard.insert(user_id, outcome.state);
            Ok(outcome)
        })
    }
}
