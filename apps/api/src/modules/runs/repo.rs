use chrono::{DateTime, NaiveDate, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::{AnticheatStatus, DeviceType, GameRunRecord, UserGameStatsRecord};
use crate::modules::catalog::manifest::ModeSortOrder;
use crate::modules::runs::token_store::RunsFuture;

const PG_UNIQUE_VIOLATION_CODE: &str = "23505";

/// Parameters required to insert a submitted run into `game_runs`.
#[derive(Debug, Clone)]
pub struct InsertRunParams {
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub engine_version: i16,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub score: i64,
    pub duration_ms: i32,
    pub is_daily: bool,
    pub daily_date: Option<NaiveDate>,
    pub seed: String,
    pub metadata_json: Value,
    pub replay_sha256: Option<Vec<u8>>,
    pub replay_blob: Option<Vec<u8>>,
    pub anticheat_status: AnticheatStatus,
    pub anticheat_reason: Option<String>,
    pub sort_order: ModeSortOrder,
    pub leaderboard_banned: bool,
}

/// Persisted [`GameRunRecord`] paired with the owner's public-run privacy setting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunWithOwnerPrivacy {
    pub run: GameRunRecord,
    pub owner_runs_public: bool,
}

/// Persistence abstraction for `game_runs`, `best_scores`, and `user_game_stats`.
pub trait RunsRepository: Send + Sync {
    /// Inserts a run after verifying `replay_sha256` deduplication and applying selective
    /// `replay_blob` retention (kept for new personal bests, Daily runs, or `flagged` runs).
    fn insert_run(&self, params: InsertRunParams) -> RunsFuture<'_, GameRunRecord>;

    /// Atomically inserts or updates `best_scores` respecting `sort_order` (`asc` | `desc`).
    ///
    /// Returns `true` when `run` established a new personal best.
    fn upsert_best_score<'a>(
        &'a self,
        run: &'a GameRunRecord,
        sort_order: ModeSortOrder,
    ) -> RunsFuture<'a, bool>;

    /// Loads a run by `run_id` together with the run owner's resolved privacy flag.
    fn get_run_by_id(&self, run_id: Uuid) -> RunsFuture<'_, Option<RunWithOwnerPrivacy>>;

    /// Increments `user_game_stats.playtime_sec` for `(user_id, game_slug)`.
    fn record_playtime<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
    ) -> RunsFuture<'a, UserGameStatsRecord>;
}

/// Returns `true` if `candidate` strictly improves on `existing` under `sort_order`.
pub const fn score_beats_existing(
    candidate: i64,
    existing: Option<i64>,
    sort_order: ModeSortOrder,
) -> bool {
    let Some(prev) = existing else {
        return true;
    };
    match sort_order {
        ModeSortOrder::Desc => candidate > prev,
        ModeSortOrder::Asc => candidate < prev,
    }
}

/// Decides whether `replay_blob` should be retained on `game_runs` storage.
///
/// Replays are selectively retained for new personal bests, Daily Challenge runs, and `flagged`
/// runs awaiting moderator review.
pub const fn should_persist_replay_blob(
    is_new_best: bool,
    is_daily: bool,
    status: AnticheatStatus,
) -> bool {
    is_new_best || is_daily || matches!(status, AnticheatStatus::Flagged)
}

/// Evaluates whether a user's `profile_json.privacy` configuration allows public run visibility.
pub fn is_owner_runs_public(profile_json: &Value) -> bool {
    let Some(privacy) = profile_json.get("privacy").and_then(Value::as_object) else {
        return true;
    };

    for bool_key in ["public_runs", "show_runs", "public_profile"] {
        if privacy.get(bool_key).and_then(Value::as_bool) == Some(false) {
            return false;
        }
    }

    if privacy.get("hide_runs").and_then(Value::as_bool) == Some(true) {
        return false;
    }

    for vis_key in ["runs_visibility", "profile_visibility"] {
        if let Some(vis) = privacy.get(vis_key).and_then(Value::as_str)
            && !vis.eq_ignore_ascii_case("public")
        {
            return false;
        }
    }

    true
}

#[derive(Debug, FromRow)]
struct RunWithOwnerProfileRow {
    id: Uuid,
    user_id: Uuid,
    game_slug: String,
    mode_id: String,
    engine_version: i16,
    season_id: i32,
    device_type: DeviceType,
    score: i64,
    duration_ms: i32,
    is_daily: bool,
    daily_date: Option<NaiveDate>,
    seed: String,
    metadata_json: Value,
    replay_sha256: Option<Vec<u8>>,
    replay_blob: Option<Vec<u8>>,
    anticheat_status: AnticheatStatus,
    anticheat_reason: Option<String>,
    match_id: Option<Uuid>,
    created_at: DateTime<Utc>,
    owner_profile_json: Value,
}

impl From<RunWithOwnerProfileRow> for RunWithOwnerPrivacy {
    fn from(row: RunWithOwnerProfileRow) -> Self {
        let owner_runs_public = is_owner_runs_public(&row.owner_profile_json);
        let run = GameRunRecord {
            id: row.id,
            user_id: row.user_id,
            game_slug: row.game_slug,
            mode_id: row.mode_id,
            engine_version: row.engine_version,
            season_id: row.season_id,
            device_type: row.device_type,
            score: row.score,
            duration_ms: row.duration_ms,
            is_daily: row.is_daily,
            daily_date: row.daily_date,
            seed: row.seed,
            metadata_json: row.metadata_json,
            replay_sha256: row.replay_sha256,
            replay_blob: row.replay_blob,
            anticheat_status: row.anticheat_status,
            anticheat_reason: row.anticheat_reason,
            match_id: row.match_id,
            created_at: row.created_at,
        };
        Self {
            run,
            owner_runs_public,
        }
    }
}

/// Production [`RunsRepository`] backed by `PostgreSQL` 18 (`sqlx` runtime queries for offline builds).
#[derive(Clone)]
pub struct PgRunsRepository {
    pg: PgPool,
}

impl PgRunsRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }

    async fn check_replay_duplicate(&self, params: &InsertRunParams) -> Result<(), AppError> {
        let Some(sha) = params.replay_sha256.as_deref() else {
            return Ok(());
        };
        let duplicate: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                 SELECT 1
                 FROM game_runs
                 WHERE user_id = $1
                   AND game_slug = $2
                   AND mode_id = $3
                   AND replay_sha256 = $4
             )",
        )
        .bind(params.user_id)
        .bind(&params.game_slug)
        .bind(&params.mode_id)
        .bind(sha)
        .fetch_one(&self.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "failed to check replay_sha256 deduplication");
            AppError::internal("Failed to persist run")
        })?;

        if duplicate {
            return Err(AppError::validation_failed(
                "Duplicate replay already submitted for this mode",
            ));
        }
        Ok(())
    }

    async fn fetch_existing_best(&self, params: &InsertRunParams) -> Result<Option<i64>, AppError> {
        if params.anticheat_status != AnticheatStatus::Verified || params.leaderboard_banned {
            return Ok(None);
        }
        sqlx::query_scalar(
            "SELECT best_score
             FROM best_scores
             WHERE user_id = $1
               AND game_slug = $2
               AND mode_id = $3
               AND season_id = $4
               AND device_type = $5",
        )
        .bind(params.user_id)
        .bind(&params.game_slug)
        .bind(&params.mode_id)
        .bind(params.season_id)
        .bind(params.device_type)
        .fetch_optional(&self.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "failed to read existing best_score");
            AppError::internal("Failed to persist run")
        })
    }
}

impl RunsRepository for PgRunsRepository {
    fn insert_run(&self, params: InsertRunParams) -> RunsFuture<'_, GameRunRecord> {
        Box::pin(async move {
            self.check_replay_duplicate(&params).await?;
            let existing_best = self.fetch_existing_best(&params).await?;

            let potential_best = params.anticheat_status == AnticheatStatus::Verified
                && !params.leaderboard_banned
                && score_beats_existing(params.score, existing_best, params.sort_order);

            let stored_blob = if should_persist_replay_blob(
                potential_best,
                params.is_daily,
                params.anticheat_status,
            ) {
                params.replay_blob
            } else {
                None
            };

            let inserted: Result<GameRunRecord, sqlx::Error> = sqlx::query_as(
                "INSERT INTO game_runs (
                     user_id,
                     game_slug,
                     mode_id,
                     engine_version,
                     season_id,
                     device_type,
                     score,
                     duration_ms,
                     is_daily,
                     daily_date,
                     seed,
                     metadata_json,
                     replay_sha256,
                     replay_blob,
                     anticheat_status,
                     anticheat_reason
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
                 RETURNING *",
            )
            .bind(params.user_id)
            .bind(&params.game_slug)
            .bind(&params.mode_id)
            .bind(params.engine_version)
            .bind(params.season_id)
            .bind(params.device_type)
            .bind(params.score)
            .bind(params.duration_ms)
            .bind(params.is_daily)
            .bind(params.daily_date)
            .bind(&params.seed)
            .bind(&params.metadata_json)
            .bind(params.replay_sha256.as_deref())
            .bind(stored_blob.as_deref())
            .bind(params.anticheat_status)
            .bind(params.anticheat_reason.as_deref())
            .fetch_one(&self.pg)
            .await;

            match inserted {
                Ok(record) => Ok(record),
                Err(err) if is_unique_violation(&err) => Err(AppError::validation_failed(
                    "Duplicate replay already submitted for this mode",
                )),
                Err(err) => {
                    tracing::error!(error = %err, "failed to insert game_runs record");
                    Err(AppError::internal("Failed to persist run"))
                }
            }
        })
    }

    fn upsert_best_score<'a>(
        &'a self,
        run: &'a GameRunRecord,
        sort_order: ModeSortOrder,
    ) -> RunsFuture<'a, bool> {
        Box::pin(async move {
            let sql = match sort_order {
                ModeSortOrder::Desc => {
                    "INSERT INTO best_scores (
                         user_id, game_slug, mode_id, season_id, device_type,
                         best_score, best_run_id, updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
                     ON CONFLICT (user_id, game_slug, mode_id, season_id, device_type) DO UPDATE
                     SET best_score = EXCLUDED.best_score,
                         best_run_id = EXCLUDED.best_run_id,
                         updated_at = now()
                     WHERE EXCLUDED.best_score > best_scores.best_score
                     RETURNING best_run_id"
                }
                ModeSortOrder::Asc => {
                    "INSERT INTO best_scores (
                         user_id, game_slug, mode_id, season_id, device_type,
                         best_score, best_run_id, updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
                     ON CONFLICT (user_id, game_slug, mode_id, season_id, device_type) DO UPDATE
                     SET best_score = EXCLUDED.best_score,
                         best_run_id = EXCLUDED.best_run_id,
                         updated_at = now()
                     WHERE EXCLUDED.best_score < best_scores.best_score
                     RETURNING best_run_id"
                }
            };

            let updated_run_id: Option<Uuid> = sqlx::query_scalar(sql)
                .bind(run.user_id)
                .bind(&run.game_slug)
                .bind(&run.mode_id)
                .bind(run.season_id)
                .bind(run.device_type)
                .bind(run.score)
                .bind(run.id)
                .fetch_optional(&self.pg)
                .await
                .map_err(|err| {
                    tracing::error!(error = %err, run_id = %run.id, "failed to upsert best_scores");
                    AppError::internal("Failed to update personal best")
                })?;

            Ok(updated_run_id == Some(run.id))
        })
    }

    fn get_run_by_id(&self, run_id: Uuid) -> RunsFuture<'_, Option<RunWithOwnerPrivacy>> {
        Box::pin(async move {
            let row: Option<RunWithOwnerProfileRow> = sqlx::query_as(
                "SELECT r.id,
                        r.user_id,
                        r.game_slug,
                        r.mode_id,
                        r.engine_version,
                        r.season_id,
                        r.device_type,
                        r.score,
                        r.duration_ms,
                        r.is_daily,
                        r.daily_date,
                        r.seed,
                        r.metadata_json,
                        r.replay_sha256,
                        r.replay_blob,
                        r.anticheat_status,
                        r.anticheat_reason,
                        r.match_id,
                        r.created_at,
                        u.profile_json AS owner_profile_json
                 FROM game_runs r
                 JOIN users u ON u.id = r.user_id
                 WHERE r.id = $1",
            )
            .bind(run_id)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, run_id = %run_id, "failed to query game_run by id");
                AppError::internal("Failed to fetch run")
            })?;

            Ok(row.map(RunWithOwnerPrivacy::from))
        })
    }

    fn record_playtime<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
        delta_sec: i64,
    ) -> RunsFuture<'a, UserGameStatsRecord> {
        Box::pin(async move {
            sqlx::query_as::<_, UserGameStatsRecord>(
                "INSERT INTO user_game_stats (
                     user_id, game_slug, playtime_sec, sessions_count, last_played_at
                 )
                 VALUES ($1, $2, $3, 1, now())
                 ON CONFLICT (user_id, game_slug) DO UPDATE
                 SET playtime_sec = user_game_stats.playtime_sec + EXCLUDED.playtime_sec,
                     last_played_at = now()
                 RETURNING user_id, game_slug, playtime_sec, sessions_count, last_played_at",
            )
            .bind(user_id)
            .bind(game_slug)
            .bind(delta_sec)
            .fetch_one(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(
                    error = %err,
                    user_id = %user_id,
                    game_slug = %game_slug,
                    "failed to upsert user_game_stats"
                );
                AppError::internal("Failed to record playtime")
            })
        })
    }
}

fn is_unique_violation(err: &sqlx::Error) -> bool {
    match err {
        sqlx::Error::Database(db_err) => db_err.code().as_deref() == Some(PG_UNIQUE_VIOLATION_CODE),
        _ => false,
    }
}
