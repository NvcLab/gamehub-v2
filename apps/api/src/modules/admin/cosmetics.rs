use std::collections::BTreeMap;

use axum::extract::{Path, State};
use axum::routing::{get, patch};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;

use crate::core::auth::{AdminUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::state::AppState;
use crate::modules::admin::ops::load_level_progression;
use crate::modules::admin::settings::{
    CACHE_KEY_COSMETICS_PUBLIC, CACHE_KEY_LEVEL_STATS, valkey_cache_del, valkey_cache_get,
    valkey_cache_set, with_public_cache_control,
};
use crate::modules::admin::write_audit_log;
use axum::response::IntoResponse;

const MAX_COSMETIC_ID_CHARS: usize = 64;
const MAX_COSMETIC_NAME_CHARS: usize = 120;
const MAX_COSMETIC_DESC_CHARS: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct CosmeticItemDto {
    pub id: String,
    pub kind: String,
    pub rarity: String,
    pub name_ru: String,
    pub name_en: String,
    pub description_ru: String,
    pub description_en: String,
    pub style_json: Value,
    pub is_default: bool,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosmeticsCatalogResponse {
    pub items: Vec<CosmeticItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LevelDistributionPoint {
    pub level: i32,
    pub users_at_or_above: i64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LevelStatsResponse {
    pub total_users: i64,
    pub distribution: Vec<LevelDistributionPoint>,
}

fn default_rarity() -> String {
    "common".to_owned()
}

fn default_style_json() -> Value {
    json!({})
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateCosmeticItemRequest {
    pub id: String,
    pub kind: String,
    #[serde(default = "default_rarity")]
    pub rarity: String,
    pub name_ru: String,
    pub name_en: String,
    #[serde(default)]
    pub description_ru: String,
    #[serde(default)]
    pub description_en: String,
    #[serde(default = "default_style_json")]
    pub style_json: Value,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub sort_order: i32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateCosmeticItemRequest {
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub rarity: Option<String>,
    #[serde(default)]
    pub name_ru: Option<String>,
    #[serde(default)]
    pub name_en: Option<String>,
    #[serde(default)]
    pub description_ru: Option<String>,
    #[serde(default)]
    pub description_en: Option<String>,
    #[serde(default)]
    pub style_json: Option<Value>,
    #[serde(default)]
    pub is_default: Option<bool>,
    #[serde(default)]
    pub sort_order: Option<i32>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/cosmetics", get(list_public_cosmetics))
        .route("/api/v1/platform/level-stats", get(get_public_level_stats))
        .route(
            "/api/v1/admin/cosmetics",
            get(list_admin_cosmetics).post(create_admin_cosmetic),
        )
        .route(
            "/api/v1/admin/cosmetics/{id}",
            patch(update_admin_cosmetic).delete(delete_admin_cosmetic),
        )
}

pub fn validate_cosmetic_id(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_COSMETIC_ID_CHARS {
        return Err(AppError::validation_failed(
            "cosmetic id must be between 1 and 64 characters",
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ':' | '.'))
    {
        return Err(AppError::validation_failed(
            "cosmetic id may only contain ASCII letters, digits, '_', '-', ':', and '.'",
        ));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_cosmetic_kind(raw: &str) -> Result<String, AppError> {
    let normalized = raw.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "frame" | "background" | "title" | "badge" => Ok(normalized),
        _ => Err(AppError::validation_failed(
            "cosmetic kind must be one of: frame, background, title, badge",
        )),
    }
}

pub fn validate_cosmetic_rarity(raw: &str) -> Result<String, AppError> {
    let normalized = raw.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "common" | "rare" | "epic" | "legendary" => Ok(normalized),
        _ => Err(AppError::validation_failed(
            "cosmetic rarity must be one of: common, rare, epic, legendary",
        )),
    }
}

fn validate_name(field: &str, raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_COSMETIC_NAME_CHARS {
        return Err(AppError::validation_failed(format!(
            "{field} must be between 1 and {MAX_COSMETIC_NAME_CHARS} characters"
        )));
    }
    Ok(trimmed.to_owned())
}

fn validate_description(field: &str, raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > MAX_COSMETIC_DESC_CHARS {
        return Err(AppError::validation_failed(format!(
            "{field} must be at most {MAX_COSMETIC_DESC_CHARS} characters"
        )));
    }
    Ok(trimmed.to_owned())
}

fn validate_style_json(value: Value) -> Result<Value, AppError> {
    if !value.is_object() {
        return Err(AppError::validation_failed(
            "style_json must be a JSON object",
        ));
    }
    Ok(value)
}

#[allow(clippy::cast_precision_loss)]
fn compute_level_distribution(
    target_levels: &[i32],
    counts_by_level: &[(i32, i64)],
) -> LevelStatsResponse {
    let mut level_map: BTreeMap<i32, i64> = BTreeMap::new();
    let mut total_users: i64 = 0;

    for &(lvl, cnt) in counts_by_level {
        if cnt > 0 {
            *level_map.entry(lvl).or_insert(0) += cnt;
            total_users += cnt;
        }
    }

    let mut distribution = Vec::with_capacity(target_levels.len());
    for &lvl in target_levels {
        let users_at_or_above: i64 = level_map.range(lvl..).map(|(_, &count)| count).sum();
        let percent = if total_users > 0 {
            ((users_at_or_above as f64 / total_users as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };
        distribution.push(LevelDistributionPoint {
            level: lvl,
            users_at_or_above,
            percent,
        });
    }

    LevelStatsResponse {
        total_users,
        distribution,
    }
}

async fn fetch_all_cosmetics(state: &AppState) -> Result<Vec<CosmeticItemDto>, AppError> {
    sqlx::query_as::<_, CosmeticItemDto>(
        "SELECT id, kind, rarity, name_ru, name_en, description_ru, description_en,
                style_json, is_default, sort_order, created_at, updated_at
         FROM cosmetic_items
         ORDER BY kind ASC, sort_order ASC, id ASC",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to list cosmetic items");
        AppError::internal("Failed to list cosmetic items")
    })
}

async fn list_public_cosmetics(
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    if let Some(cached) =
        valkey_cache_get::<CosmeticsCatalogResponse>(&state, CACHE_KEY_COSMETICS_PUBLIC).await
    {
        return Ok(with_public_cache_control(cached));
    }
    let items = fetch_all_cosmetics(&state).await?;
    let resp = CosmeticsCatalogResponse { items };
    valkey_cache_set(&state, CACHE_KEY_COSMETICS_PUBLIC, &resp, 60).await;
    Ok(with_public_cache_control(resp))
}

async fn get_public_level_stats(
    State(state): State<AppState>,
) -> Result<impl IntoResponse, AppError> {
    if let Some(cached) =
        valkey_cache_get::<LevelStatsResponse>(&state, CACHE_KEY_LEVEL_STATS).await
    {
        return Ok(with_public_cache_control(cached));
    }

    let progression = load_level_progression(&state).await?;
    let target_levels: Vec<i32> = progression.levels.iter().map(|t| t.level).collect();

    let rows = sqlx::query_as::<_, (i32, i64)>(
        "SELECT level, COUNT(*)::bigint
         FROM users
         WHERE NOT is_banned AND anonymized_at IS NULL
         GROUP BY level",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to load level stats");
        AppError::internal("Failed to load level stats")
    })?;

    let resp = compute_level_distribution(&target_levels, &rows);
    valkey_cache_set(&state, CACHE_KEY_LEVEL_STATS, &resp, 60).await;
    Ok(with_public_cache_control(resp))
}

async fn list_admin_cosmetics(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<CosmeticsCatalogResponse>, AppError> {
    let items = fetch_all_cosmetics(&state).await?;
    Ok(Json(CosmeticsCatalogResponse { items }))
}

async fn create_admin_cosmetic(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(payload): Json<CreateCosmeticItemRequest>,
) -> Result<Json<CosmeticItemDto>, AppError> {
    let id = validate_cosmetic_id(&payload.id)?;
    let kind = validate_cosmetic_kind(&payload.kind)?;
    let rarity = validate_cosmetic_rarity(&payload.rarity)?;
    let name_ru = validate_name("name_ru", &payload.name_ru)?;
    let name_en = validate_name("name_en", &payload.name_en)?;
    let description_ru = validate_description("description_ru", &payload.description_ru)?;
    let description_en = validate_description("description_en", &payload.description_en)?;
    let style_json = validate_style_json(payload.style_json)?;

    let row = sqlx::query_as::<_, CosmeticItemDto>(
        "INSERT INTO cosmetic_items
            (id, kind, rarity, name_ru, name_en, description_ru, description_en,
             style_json, is_default, sort_order, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), now())
         RETURNING id, kind, rarity, name_ru, name_en, description_ru, description_en,
                   style_json, is_default, sort_order, created_at, updated_at",
    )
    .bind(&id)
    .bind(&kind)
    .bind(&rarity)
    .bind(&name_ru)
    .bind(&name_en)
    .bind(&description_ru)
    .bind(&description_en)
    .bind(&style_json)
    .bind(payload.is_default)
    .bind(payload.sort_order)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(db_err) = &err
            && db_err.code().as_deref() == Some("23505")
        {
            return AppError::new(
                axum::http::StatusCode::CONFLICT,
                "COSMETIC_EXISTS",
                "Cosmetic item with this id already exists",
            );
        }
        tracing::error!(error = %err, cosmetic_id = %id, "failed to create cosmetic item");
        AppError::internal("Failed to create cosmetic item")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "cosmetic.create",
        "cosmetic",
        &row.id,
        json!({
            "kind": row.kind,
            "rarity": row.rarity,
            "name_en": row.name_en,
            "is_default": row.is_default,
        }),
    )
    .await?;

    valkey_cache_del(&state, CACHE_KEY_COSMETICS_PUBLIC).await;

    Ok(Json(row))
}

async fn update_admin_cosmetic(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<String>,
    Json(payload): Json<UpdateCosmeticItemRequest>,
) -> Result<Json<CosmeticItemDto>, AppError> {
    let existing = sqlx::query_as::<_, CosmeticItemDto>(
        "SELECT id, kind, rarity, name_ru, name_en, description_ru, description_en,
                style_json, is_default, sort_order, created_at, updated_at
         FROM cosmetic_items
         WHERE id = $1",
    )
    .bind(&id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, cosmetic_id = %id, "failed to load cosmetic item for update");
        AppError::internal("Failed to load cosmetic item")
    })?
    .ok_or_else(|| AppError::not_found("Cosmetic item not found"))?;

    let next_kind = match payload.kind {
        Some(v) => validate_cosmetic_kind(&v)?,
        None => existing.kind,
    };
    let next_rarity = match payload.rarity {
        Some(v) => validate_cosmetic_rarity(&v)?,
        None => existing.rarity,
    };
    let next_name_ru = match payload.name_ru {
        Some(v) => validate_name("name_ru", &v)?,
        None => existing.name_ru,
    };
    let next_name_en = match payload.name_en {
        Some(v) => validate_name("name_en", &v)?,
        None => existing.name_en,
    };
    let next_description_ru = match payload.description_ru {
        Some(v) => validate_description("description_ru", &v)?,
        None => existing.description_ru,
    };
    let next_description_en = match payload.description_en {
        Some(v) => validate_description("description_en", &v)?,
        None => existing.description_en,
    };
    let next_style_json = match payload.style_json {
        Some(v) => validate_style_json(v)?,
        None => existing.style_json,
    };
    let next_is_default = payload.is_default.unwrap_or(existing.is_default);
    let next_sort_order = payload.sort_order.unwrap_or(existing.sort_order);

    let updated = sqlx::query_as::<_, CosmeticItemDto>(
        "UPDATE cosmetic_items
         SET kind = $2,
             rarity = $3,
             name_ru = $4,
             name_en = $5,
             description_ru = $6,
             description_en = $7,
             style_json = $8,
             is_default = $9,
             sort_order = $10,
             updated_at = now()
         WHERE id = $1
         RETURNING id, kind, rarity, name_ru, name_en, description_ru, description_en,
                   style_json, is_default, sort_order, created_at, updated_at",
    )
    .bind(&id)
    .bind(&next_kind)
    .bind(&next_rarity)
    .bind(&next_name_ru)
    .bind(&next_name_en)
    .bind(&next_description_ru)
    .bind(&next_description_en)
    .bind(&next_style_json)
    .bind(next_is_default)
    .bind(next_sort_order)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, cosmetic_id = %id, "failed to update cosmetic item");
        AppError::internal("Failed to update cosmetic item")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "cosmetic.update",
        "cosmetic",
        &updated.id,
        json!({
            "kind": updated.kind,
            "rarity": updated.rarity,
            "name_en": updated.name_en,
            "is_default": updated.is_default,
        }),
    )
    .await?;

    valkey_cache_del(&state, CACHE_KEY_COSMETICS_PUBLIC).await;

    Ok(Json(updated))
}

async fn delete_admin_cosmetic(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let result = sqlx::query("DELETE FROM cosmetic_items WHERE id = $1")
        .bind(&id)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, cosmetic_id = %id, "failed to delete cosmetic item");
            AppError::internal("Failed to delete cosmetic item")
        })?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Cosmetic item not found"));
    }

    write_audit_log(
        &state,
        actor.id,
        "cosmetic.delete",
        "cosmetic",
        &id,
        json!({}),
    )
    .await?;

    valkey_cache_del(&state, CACHE_KEY_COSMETICS_PUBLIC).await;

    Ok(Json(json!({ "deleted": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_cosmetic_id_format() {
        assert_eq!(
            validate_cosmetic_id("frame:level_5").ok().as_deref(),
            Some("frame:level_5")
        );
        assert_eq!(
            validate_cosmetic_id("  bg:neon-sunset.v2  ")
                .ok()
                .as_deref(),
            Some("bg:neon-sunset.v2")
        );
        assert!(validate_cosmetic_id("").is_err());
        assert!(validate_cosmetic_id("   ").is_err());
        assert!(validate_cosmetic_id("bad id with spaces").is_err());
        assert!(validate_cosmetic_id("bad/slash").is_err());
        assert!(validate_cosmetic_id(&"a".repeat(65)).is_err());
    }

    #[test]
    fn validates_cosmetic_kind_and_rarity() {
        for kind in ["frame", "background", "title", "badge", "FRAME"] {
            assert!(validate_cosmetic_kind(kind).is_ok());
        }
        assert!(validate_cosmetic_kind("avatar").is_err());
        assert!(validate_cosmetic_kind("").is_err());

        for rarity in ["common", "rare", "epic", "legendary", "LEGENDARY"] {
            assert!(validate_cosmetic_rarity(rarity).is_ok());
        }
        assert!(validate_cosmetic_rarity("mythic").is_err());
        assert!(validate_cosmetic_rarity("").is_err());
    }

    #[test]
    fn computes_cumulative_level_distribution() {
        let stats = compute_level_distribution(&[1, 5, 10, 15], &[(1, 5), (5, 3), (12, 2)]);
        assert_eq!(stats.total_users, 10);
        assert_eq!(
            stats.distribution,
            vec![
                LevelDistributionPoint {
                    level: 1,
                    users_at_or_above: 10,
                    percent: 100.0,
                },
                LevelDistributionPoint {
                    level: 5,
                    users_at_or_above: 5,
                    percent: 50.0,
                },
                LevelDistributionPoint {
                    level: 10,
                    users_at_or_above: 2,
                    percent: 20.0,
                },
                LevelDistributionPoint {
                    level: 15,
                    users_at_or_above: 0,
                    percent: 0.0,
                },
            ]
        );
    }

    #[test]
    fn handles_zero_users_level_distribution() {
        let stats = compute_level_distribution(&[1, 5], &[]);
        assert_eq!(stats.total_users, 0);
        assert_eq!(stats.distribution[0].percent, 0.0);
        assert_eq!(stats.distribution[1].percent, 0.0);
    }
}
