use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::models_runs::GameSaveRecord;

const PG_CHECK_VIOLATION_CODE: &str = "23514";

/// Boxed future alias for dyn-compatible async cloud saves repository calls.
pub type SavesFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Parameters for creating or optimistically updating a cloud save in `game_saves`.
#[derive(Debug, Clone)]
pub struct UpsertSaveParams {
    pub user_id: Uuid,
    pub game_slug: String,
    pub schema_version: i32,
    pub expected_revision: i64,
    pub device_label: String,
    pub payload_json: Value,
    pub force: bool,
}

/// Outcome of an optimistic-locking cloud save upsert.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveUpsertOutcome {
    /// Save was created (`revision = 1`) or updated (`revision = prev + 1`).
    Saved(GameSaveRecord),
    /// Server has an existing save whose `revision != expected_revision` (and `!force`).
    Conflict(GameSaveRecord),
    /// No save exists yet on the server, but caller passed `expected_revision > 0` without `force`.
    ConflictMissing,
}

/// Persistence abstraction for `game_saves` with optimistic revision locking.
pub trait SavesRepository: Send + Sync {
    /// Loads the cloud save for `(user_id, game_slug)`, if any.
    fn get_save<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
    ) -> SavesFuture<'a, Option<GameSaveRecord>>;

    /// Atomically creates or updates a cloud save respecting `expected_revision` and `force`.
    fn upsert_save(&self, params: UpsertSaveParams) -> SavesFuture<'_, SaveUpsertOutcome>;

    /// Deletes the cloud save for `(user_id, game_slug)`, returning `true` if a row existed.
    fn delete_save<'a>(&'a self, user_id: Uuid, game_slug: &'a str) -> SavesFuture<'a, bool>;
}

/// Production [`SavesRepository`] backed by `PostgreSQL` 18 (`sqlx` runtime queries for
/// `SQLX_OFFLINE=true` compatibility).
#[derive(Clone)]
pub struct PgSavesRepository {
    pg: PgPool,
}

impl PgSavesRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }
}

fn map_save_write_error(err: &sqlx::Error, context: &'static str) -> AppError {
    if let sqlx::Error::Database(db_err) = err
        && db_err.code().as_deref() == Some(PG_CHECK_VIOLATION_CODE)
    {
        return AppError::payload_too_large("Cloud save payload exceeds 256 KiB limit");
    }
    tracing::error!(error = %err, "{context}");
    AppError::internal("Failed to persist cloud save")
}

async fn insert_initial_save(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    params: &UpsertSaveParams,
) -> Result<SaveUpsertOutcome, AppError> {
    if params.expected_revision > 0 && !params.force {
        return Ok(SaveUpsertOutcome::ConflictMissing);
    }

    let inserted = sqlx::query_as::<_, GameSaveRecord>(
        "INSERT INTO game_saves (
             user_id,
             game_slug,
             schema_version,
             revision,
             device_label,
             payload_json,
             updated_at
         )
         VALUES ($1, $2, $3, 1, $4, $5, now())
         ON CONFLICT (user_id, game_slug) DO NOTHING
         RETURNING user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at",
    )
    .bind(params.user_id)
    .bind(&params.game_slug)
    .bind(params.schema_version)
    .bind(&params.device_label)
    .bind(&params.payload_json)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|err| map_save_write_error(&err, "failed to insert cloud save"))?;

    if let Some(saved) = inserted {
        return Ok(SaveUpsertOutcome::Saved(saved));
    }

    if params.force {
        let forced = sqlx::query_as::<_, GameSaveRecord>(
            "UPDATE game_saves
             SET schema_version = $3,
                 revision = revision + 1,
                 device_label = $4,
                 payload_json = $5,
                 updated_at = now()
             WHERE user_id = $1 AND game_slug = $2
             RETURNING user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at",
        )
        .bind(params.user_id)
        .bind(&params.game_slug)
        .bind(params.schema_version)
        .bind(&params.device_label)
        .bind(&params.payload_json)
        .fetch_one(&mut **tx)
        .await
        .map_err(|err| map_save_write_error(&err, "failed to force-update cloud save"))?;
        return Ok(SaveUpsertOutcome::Saved(forced));
    }

    let raced = sqlx::query_as::<_, GameSaveRecord>(
        "SELECT user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at
         FROM game_saves
         WHERE user_id = $1 AND game_slug = $2",
    )
    .bind(params.user_id)
    .bind(&params.game_slug)
    .fetch_one(&mut **tx)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to fetch raced cloud save");
        AppError::internal("Failed to persist cloud save")
    })?;
    Ok(SaveUpsertOutcome::Conflict(raced))
}

async fn update_existing_save(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    params: &UpsertSaveParams,
    server_row: GameSaveRecord,
) -> Result<SaveUpsertOutcome, AppError> {
    let updated = sqlx::query_as::<_, GameSaveRecord>(
        "UPDATE game_saves
         SET schema_version = $3,
             revision = revision + 1,
             device_label = $4,
             payload_json = $5,
             updated_at = now()
         WHERE user_id = $1
           AND game_slug = $2
           AND (revision = $6 OR $7 = TRUE)
         RETURNING user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at",
    )
    .bind(params.user_id)
    .bind(&params.game_slug)
    .bind(params.schema_version)
    .bind(&params.device_label)
    .bind(&params.payload_json)
    .bind(params.expected_revision)
    .bind(params.force)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|err| map_save_write_error(&err, "failed to update cloud save"))?;

    Ok(match updated {
        Some(saved) => SaveUpsertOutcome::Saved(saved),
        None => SaveUpsertOutcome::Conflict(server_row),
    })
}

impl SavesRepository for PgSavesRepository {
    fn get_save<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
    ) -> SavesFuture<'a, Option<GameSaveRecord>> {
        let slug = game_slug.to_owned();
        Box::pin(async move {
            sqlx::query_as::<_, GameSaveRecord>(
                "SELECT user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at
                 FROM game_saves
                 WHERE user_id = $1 AND game_slug = $2",
            )
            .bind(user_id)
            .bind(&slug)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, user_id = %user_id, game_slug = %slug, "failed to load cloud save");
                AppError::internal("Failed to load cloud save")
            })
        })
    }

    fn upsert_save(&self, params: UpsertSaveParams) -> SavesFuture<'_, SaveUpsertOutcome> {
        Box::pin(async move {
            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, "failed to begin cloud save transaction");
                AppError::internal("Failed to persist cloud save")
            })?;

            let existing = sqlx::query_as::<_, GameSaveRecord>(
                "SELECT user_id, game_slug, schema_version, revision, device_label, payload_json, updated_at
                 FROM game_saves
                 WHERE user_id = $1 AND game_slug = $2
                 FOR UPDATE",
            )
            .bind(params.user_id)
            .bind(&params.game_slug)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to lock existing cloud save");
                AppError::internal("Failed to persist cloud save")
            })?;

            let outcome = match existing {
                None => insert_initial_save(&mut tx, &params).await?,
                Some(server_row) => update_existing_save(&mut tx, &params, server_row).await?,
            };

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, "failed to commit cloud save transaction");
                AppError::internal("Failed to commit cloud save")
            })?;

            Ok(outcome)
        })
    }

    fn delete_save<'a>(&'a self, user_id: Uuid, game_slug: &'a str) -> SavesFuture<'a, bool> {
        let slug = game_slug.to_owned();
        Box::pin(async move {
            let result =
                sqlx::query("DELETE FROM game_saves WHERE user_id = $1 AND game_slug = $2")
                    .bind(user_id)
                    .bind(&slug)
                    .execute(&self.pg)
                    .await
                    .map_err(|err| {
                        tracing::error!(error = %err, user_id = %user_id, game_slug = %slug, "failed to delete cloud save");
                        AppError::internal("Failed to delete cloud save")
                    })?;

            Ok(result.rows_affected() > 0)
        })
    }
}

/// Deterministic in-memory [`SavesRepository`] for router unit tests.
#[derive(Debug, Default)]
pub struct InMemorySavesRepository {
    saves: Mutex<HashMap<(Uuid, String), GameSaveRecord>>,
}

impl InMemorySavesRepository {
    pub fn new() -> Self {
        Self::default()
    }

    /// Backdates a stored save's `updated_at` timestamp (useful for testing `elapsed_sec`).
    pub fn set_updated_at(
        &self,
        user_id: Uuid,
        game_slug: &str,
        updated_at: DateTime<Utc>,
    ) -> Result<(), AppError> {
        let mut guard = self
            .saves
            .lock()
            .map_err(|_| AppError::internal("in-memory saves lock poisoned"))?;
        if let Some(save) = guard.get_mut(&(user_id, game_slug.to_owned())) {
            save.updated_at = updated_at;
        }
        Ok(())
    }
}

impl SavesRepository for InMemorySavesRepository {
    fn get_save<'a>(
        &'a self,
        user_id: Uuid,
        game_slug: &'a str,
    ) -> SavesFuture<'a, Option<GameSaveRecord>> {
        let key = (user_id, game_slug.to_owned());
        Box::pin(async move {
            let guard = self
                .saves
                .lock()
                .map_err(|_| AppError::internal("in-memory saves lock poisoned"))?;
            Ok(guard.get(&key).cloned())
        })
    }

    fn upsert_save(&self, params: UpsertSaveParams) -> SavesFuture<'_, SaveUpsertOutcome> {
        Box::pin(async move {
            let mut guard = self
                .saves
                .lock()
                .map_err(|_| AppError::internal("in-memory saves lock poisoned"))?;
            let key = (params.user_id, params.game_slug.clone());

            match guard.get(&key).cloned() {
                None => {
                    if params.expected_revision > 0 && !params.force {
                        return Ok(SaveUpsertOutcome::ConflictMissing);
                    }
                    let record = GameSaveRecord {
                        user_id: params.user_id,
                        game_slug: params.game_slug,
                        schema_version: params.schema_version,
                        revision: 1,
                        device_label: params.device_label,
                        payload_json: params.payload_json,
                        updated_at: Utc::now(),
                    };
                    guard.insert(key, record.clone());
                    Ok(SaveUpsertOutcome::Saved(record))
                }
                Some(existing) => {
                    if existing.revision != params.expected_revision && !params.force {
                        return Ok(SaveUpsertOutcome::Conflict(existing));
                    }
                    let updated = GameSaveRecord {
                        user_id: params.user_id,
                        game_slug: params.game_slug,
                        schema_version: params.schema_version,
                        revision: existing.revision.saturating_add(1),
                        device_label: params.device_label,
                        payload_json: params.payload_json,
                        updated_at: Utc::now(),
                    };
                    guard.insert(key, updated.clone());
                    Ok(SaveUpsertOutcome::Saved(updated))
                }
            }
        })
    }

    fn delete_save<'a>(&'a self, user_id: Uuid, game_slug: &'a str) -> SavesFuture<'a, bool> {
        let key = (user_id, game_slug.to_owned());
        Box::pin(async move {
            let mut guard = self
                .saves
                .lock()
                .map_err(|_| AppError::internal("in-memory saves lock poisoned"))?;
            Ok(guard.remove(&key).is_some())
        })
    }
}
