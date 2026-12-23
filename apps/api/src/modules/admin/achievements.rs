use axum::extract::{Path, State};
use axum::routing::{get, patch};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;

use crate::core::auth::{AdminUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::models_progression::AchievementKind;
use crate::core::state::AppState;
use crate::modules::admin::write_audit_log;

const MAX_ACHIEVEMENT_ID_CHARS: usize = 64;
const MAX_ICON_CHARS: usize = 64;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminAchievementRow {
    pub id: String,
    pub game_slug: Option<String>,
    pub kind: AchievementKind,
    pub tiers_json: Value,
    pub xp_reward: i32,
    pub icon: String,
    pub rule_json: Value,
    pub locales_json: Value,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminAchievementsResponse {
    pub achievements: Vec<AdminAchievementRow>,
}

fn default_tiers_json() -> Value {
    json!([])
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAdminAchievementRequest {
    pub id: String,
    #[serde(default)]
    pub game_slug: Option<String>,
    pub kind: AchievementKind,
    pub xp_reward: i32,
    pub icon: String,
    pub rule_json: Value,
    #[serde(default = "default_tiers_json")]
    pub tiers_json: Value,
    pub locales_json: Value,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateAdminAchievementRequest {
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub game_slug: Option<Option<String>>,
    #[serde(default)]
    pub kind: Option<AchievementKind>,
    #[serde(default)]
    pub xp_reward: Option<i32>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub rule_json: Option<Value>,
    #[serde(default)]
    pub tiers_json: Option<Value>,
    #[serde(default)]
    pub locales_json: Option<Value>,
}

#[allow(clippy::option_option)]
fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/admin/achievements",
            get(list_admin_achievements).post(create_admin_achievement),
        )
        .route(
            "/api/v1/admin/achievements/{id}",
            patch(update_admin_achievement).delete(delete_admin_achievement),
        )
}

fn validate_achievement_id(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_ACHIEVEMENT_ID_CHARS {
        return Err(AppError::validation_failed(
            "achievement id must be between 1 and 64 characters",
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        return Err(AppError::validation_failed(
            "achievement id may only contain ASCII letters, digits, '_', '-', and '.'",
        ));
    }
    Ok(trimmed.to_owned())
}

fn normalize_game_slug(raw: Option<String>) -> Option<String> {
    raw.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

fn validate_icon(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_ICON_CHARS {
        return Err(AppError::validation_failed(
            "icon must be between 1 and 64 characters",
        ));
    }
    Ok(trimmed.to_owned())
}

fn validate_xp_reward(xp_reward: i32) -> Result<i32, AppError> {
    if xp_reward < 0 {
        return Err(AppError::validation_failed(
            "xp_reward must be non-negative",
        ));
    }
    Ok(xp_reward)
}

async fn list_admin_achievements(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminAchievementsResponse>, AppError> {
    let achievements = sqlx::query_as::<_, AdminAchievementRow>(
        "SELECT id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at
         FROM achievements
         ORDER BY game_slug NULLS FIRST, id ASC",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "failed to list admin achievements");
        AppError::internal("Failed to list achievements")
    })?;

    Ok(Json(AdminAchievementsResponse { achievements }))
}

async fn create_admin_achievement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(payload): Json<CreateAdminAchievementRequest>,
) -> Result<Json<AdminAchievementRow>, AppError> {
    let id = validate_achievement_id(&payload.id)?;
    let game_slug = normalize_game_slug(payload.game_slug);
    let xp_reward = validate_xp_reward(payload.xp_reward)?;
    let icon = validate_icon(&payload.icon)?;

    let row = sqlx::query_as::<_, AdminAchievementRow>(
        "INSERT INTO achievements
            (id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         RETURNING id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at",
    )
    .bind(&id)
    .bind(&game_slug)
    .bind(payload.kind)
    .bind(&payload.tiers_json)
    .bind(xp_reward)
    .bind(&icon)
    .bind(&payload.rule_json)
    .bind(&payload.locales_json)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(db_err) = &err {
            if db_err.code().as_deref() == Some("23505") {
                return AppError::new(
                    axum::http::StatusCode::CONFLICT,
                    "ACHIEVEMENT_EXISTS",
                    "Achievement with this id already exists",
                );
            }
            if db_err.code().as_deref() == Some("23503") {
                return AppError::validation_failed("Referenced game_slug does not exist");
            }
        }
        tracing::error!(error = %err, achievement_id = %id, "failed to create achievement");
        AppError::internal("Failed to create achievement")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "achievement.create",
        "achievement",
        &row.id,
        json!({
            "game_slug": row.game_slug,
            "kind": row.kind,
            "xp_reward": row.xp_reward,
            "icon": row.icon,
        }),
    )
    .await?;

    Ok(Json(row))
}

async fn update_admin_achievement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<String>,
    Json(payload): Json<UpdateAdminAchievementRequest>,
) -> Result<Json<AdminAchievementRow>, AppError> {
    let existing = sqlx::query_as::<_, AdminAchievementRow>(
        "SELECT id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at
         FROM achievements
         WHERE id = $1",
    )
    .bind(&id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, achievement_id = %id, "failed to load achievement for update");
        AppError::internal("Failed to load achievement")
    })?
    .ok_or_else(|| AppError::not_found("Achievement not found"))?;

    let next_game_slug = match payload.game_slug {
        Some(opt) => normalize_game_slug(opt),
        None => existing.game_slug,
    };
    let next_kind = payload.kind.unwrap_or(existing.kind);
    let next_xp_reward = match payload.xp_reward {
        Some(xp) => validate_xp_reward(xp)?,
        None => existing.xp_reward,
    };
    let next_icon = match payload.icon {
        Some(icon) => validate_icon(&icon)?,
        None => existing.icon,
    };
    let next_rule_json = payload.rule_json.unwrap_or(existing.rule_json);
    let next_tiers_json = payload.tiers_json.unwrap_or(existing.tiers_json);
    let next_locales_json = payload.locales_json.unwrap_or(existing.locales_json);

    let updated = sqlx::query_as::<_, AdminAchievementRow>(
        "UPDATE achievements
         SET game_slug = $2,
             kind = $3,
             tiers_json = $4,
             xp_reward = $5,
             icon = $6,
             rule_json = $7,
             locales_json = $8,
             updated_at = now()
         WHERE id = $1
         RETURNING id, game_slug, kind, tiers_json, xp_reward, icon, rule_json, locales_json, updated_at",
    )
    .bind(&id)
    .bind(&next_game_slug)
    .bind(next_kind)
    .bind(&next_tiers_json)
    .bind(next_xp_reward)
    .bind(&next_icon)
    .bind(&next_rule_json)
    .bind(&next_locales_json)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(db_err) = &err
            && db_err.code().as_deref() == Some("23503")
        {
            return AppError::validation_failed("Referenced game_slug does not exist");
        }
        tracing::error!(error = %err, achievement_id = %id, "failed to update achievement");
        AppError::internal("Failed to update achievement")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "achievement.update",
        "achievement",
        &updated.id,
        json!({
            "game_slug": updated.game_slug,
            "kind": updated.kind,
            "xp_reward": updated.xp_reward,
            "icon": updated.icon,
        }),
    )
    .await?;

    Ok(Json(updated))
}

async fn delete_admin_achievement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let mut tx = state.pg.begin().await.map_err(|err| {
        tracing::error!(error = %err, achievement_id = %id, "failed to start achievement delete tx");
        AppError::internal("Failed to delete achievement")
    })?;

    sqlx::query("DELETE FROM user_achievements WHERE achievement_id = $1")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, achievement_id = %id, "failed to delete user_achievements");
            AppError::internal("Failed to delete achievement")
        })?;

    let result = sqlx::query("DELETE FROM achievements WHERE id = $1")
        .bind(&id)
        .execute(&mut *tx)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, achievement_id = %id, "failed to delete achievement");
            AppError::internal("Failed to delete achievement")
        })?;

    if result.rows_affected() == 0 {
        return Err(AppError::not_found("Achievement not found"));
    }

    tx.commit().await.map_err(|err| {
        tracing::error!(error = %err, achievement_id = %id, "failed to commit achievement delete tx");
        AppError::internal("Failed to delete achievement")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "achievement.delete",
        "achievement",
        &id,
        json!({}),
    )
    .await?;

    Ok(Json(json!({ "deleted": true })))
}
