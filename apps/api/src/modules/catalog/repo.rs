use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;

use serde_json::Value;
use sqlx::PgPool;
use thiserror::Error;

use crate::core::error::AppError;
use crate::core::models::{GameRecord, PlatformSettingRecord};
use crate::modules::catalog::manifest::{
    ManifestError, ParsedGameManifest, load_manifests_from_dir,
};

/// Boxed future alias for dyn-compatible async catalog repository calls.
pub type CatalogFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T, AppError>> + Send + 'a>>;

/// Summary produced after synchronizing `games/*/game.json` manifests into `PostgreSQL`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SyncSummary {
    pub total: usize,
    pub inserted: usize,
    pub updated: usize,
    pub synced_slugs: Vec<String>,
}

/// Errors returned when loading manifests from disk and syncing them into storage.
#[derive(Debug, Error)]
pub enum CatalogSyncError {
    #[error(transparent)]
    Manifest(#[from] ManifestError),

    #[error(transparent)]
    Repository(#[from] AppError),
}

/// Persistence abstraction for the `games` catalog and `platform_settings` table.
pub trait CatalogRepository: Send + Sync {
    /// Upserts parsed game manifests into `games`, strictly preserving admin-managed columns
    /// (`admin_overrides_json`, `is_enabled`, `is_featured`, `sort_order`, `current_season_id`).
    fn sync_manifests<'a>(
        &'a self,
        manifests: &'a [ParsedGameManifest],
    ) -> CatalogFuture<'a, SyncSummary>;

    /// Lists all enabled games ordered by `is_featured DESC, sort_order ASC, slug ASC`.
    fn list_enabled_games(&self) -> CatalogFuture<'_, Vec<GameRecord>>;

    /// Fetches a single enabled game by `slug`, returning `None` if missing or disabled.
    fn get_enabled_game<'a>(&'a self, slug: &'a str) -> CatalogFuture<'a, Option<GameRecord>>;

    /// Loads all `platform_settings` key/value pairs for `/api/v1/bootstrap`.
    fn get_platform_settings(&self) -> CatalogFuture<'_, HashMap<String, Value>>;
}

/// Production [`CatalogRepository`] backed by `PostgreSQL` 18 (`sqlx` runtime queries for offline builds).
#[derive(Clone)]
pub struct PgCatalogRepository {
    pg: PgPool,
}

impl PgCatalogRepository {
    pub const fn new(pg: PgPool) -> Self {
        Self { pg }
    }
}

impl CatalogRepository for PgCatalogRepository {
    fn sync_manifests<'a>(
        &'a self,
        manifests: &'a [ParsedGameManifest],
    ) -> CatalogFuture<'a, SyncSummary> {
        Box::pin(async move {
            if manifests.is_empty() {
                return Ok(SyncSummary::default());
            }

            let mut tx = self.pg.begin().await.map_err(|err| {
                tracing::error!(error = %err, "failed to start catalog sync transaction");
                AppError::internal("Failed to synchronize game catalog")
            })?;

            let mut summary = SyncSummary {
                total: manifests.len(),
                inserted: 0,
                updated: 0,
                synced_slugs: Vec::with_capacity(manifests.len()),
            };

            for item in manifests {
                let inserted: bool = sqlx::query_scalar(
                    "INSERT INTO games (
                         slug,
                         version,
                         engine_version,
                         category,
                         accent,
                         config_json,
                         is_enabled,
                         sort_order,
                         updated_at
                     )
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
                     ON CONFLICT (slug) DO UPDATE
                     SET version = EXCLUDED.version,
                         engine_version = EXCLUDED.engine_version,
                         category = EXCLUDED.category,
                         accent = EXCLUDED.accent,
                         config_json = EXCLUDED.config_json,
                         updated_at = now()
                     RETURNING (xmax = 0) AS inserted",
                )
                .bind(&item.slug)
                .bind(&item.version)
                .bind(item.engine_version)
                .bind(&item.category)
                .bind(&item.accent)
                .bind(&item.raw_json)
                .bind(item.default_enabled)
                .bind(item.sort_order)
                .fetch_one(&mut *tx)
                .await
                .map_err(|err| {
                    tracing::error!(
                        error = %err,
                        slug = %item.slug,
                        "failed to upsert game manifest into PostgreSQL"
                    );
                    AppError::internal("Failed to synchronize game manifest")
                })?;

                if inserted {
                    summary.inserted += 1;
                } else {
                    summary.updated += 1;
                }
                summary.synced_slugs.push(item.slug.clone());
            }

            tx.commit().await.map_err(|err| {
                tracing::error!(error = %err, "failed to commit catalog sync transaction");
                AppError::internal("Failed to commit game catalog synchronization")
            })?;

            Ok(summary)
        })
    }

    fn list_enabled_games(&self) -> CatalogFuture<'_, Vec<GameRecord>> {
        Box::pin(async move {
            sqlx::query_as::<_, GameRecord>(
                "SELECT slug, version, engine_version, current_season_id, category, accent,
                        config_json, admin_overrides_json, is_enabled, is_featured, sort_order, updated_at
                 FROM games
                 WHERE is_enabled = TRUE
                 ORDER BY is_featured DESC, sort_order ASC, slug ASC",
            )
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to query enabled games");
                AppError::internal("Failed to load game catalog")
            })
        })
    }

    fn get_enabled_game<'a>(&'a self, slug: &'a str) -> CatalogFuture<'a, Option<GameRecord>> {
        Box::pin(async move {
            sqlx::query_as::<_, GameRecord>(
                "SELECT slug, version, engine_version, current_season_id, category, accent,
                        config_json, admin_overrides_json, is_enabled, is_featured, sort_order, updated_at
                 FROM games
                 WHERE slug = $1 AND is_enabled = TRUE",
            )
            .bind(slug)
            .fetch_optional(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, slug = %slug, "failed to query game by slug");
                AppError::internal("Failed to load game details")
            })
        })
    }

    fn get_platform_settings(&self) -> CatalogFuture<'_, HashMap<String, Value>> {
        Box::pin(async move {
            let rows: Vec<PlatformSettingRecord> = sqlx::query_as(
                "SELECT key, value_json, updated_by, updated_at FROM platform_settings",
            )
            .fetch_all(&self.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "failed to load platform_settings");
                AppError::internal("Failed to load platform bootstrap configuration")
            })?;

            Ok(rows
                .into_iter()
                .map(|row| (row.key, row.value_json))
                .collect())
        })
    }
}

/// Discovers `games/*/game.json` manifests inside `games_dir` and synchronizes them via `repo`.
pub async fn sync_manifests_from_dir(
    games_dir: &Path,
    repo: &dyn CatalogRepository,
) -> Result<SyncSummary, CatalogSyncError> {
    let manifests = load_manifests_from_dir(games_dir)?;
    if manifests.is_empty() {
        return Ok(SyncSummary::default());
    }
    let summary = repo.sync_manifests(&manifests).await?;
    Ok(summary)
}
