use std::collections::HashMap;

use axum::Json;
use axum::extract::{Query, State};
use http::header::{CACHE_CONTROL, HeaderName, HeaderValue};

use crate::core::auth::{AuthPrincipal, AuthUser, OptionalAuth};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::models_progression::{AchievementKind, AchievementRecord, UserAchievementRecord};
use crate::core::state::AppState;
use crate::modules::achievements::AchievementsServices;
use crate::modules::achievements::definitions::tiers_from_record;
use crate::modules::achievements::dto::{
    AchievementItemDto, AchievementLocalesDto, AchievementTierDto, AchievementsListResponse,
    AchievementsQuery, MAX_MARK_READ_IDS, MAX_NOTIFICATIONS_LIMIT, MarkNotificationsReadRequest,
    MarkNotificationsReadResponse, NotificationItemDto, NotificationsListResponse,
    NotificationsQuery,
};

const PUBLIC_ACHIEVEMENTS_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("public, s-maxage=30, stale-while-revalidate=60");
const PRIVATE_ACHIEVEMENTS_CACHE_CONTROL: HeaderValue =
    HeaderValue::from_static("private, no-store");

/// Loads the global achievement rarity `%` map from `Valkey` (`cache:ach:rarity`, 10m TTL),
/// falling back to `PostgreSQL` aggregation and repopulating the cache on a miss.
pub async fn get_or_compute_rarity_map(
    services: &AchievementsServices,
) -> Result<HashMap<String, f64>, AppError> {
    match services.rarity_cache.get_all().await {
        Ok(Some(cached)) => return Ok(cached),
        Ok(None) => {}
        Err(err) => {
            tracing::warn!(
                error = %err,
                "rarity cache read failed; falling back to repository aggregation"
            );
        }
    }

    let computed = services.repo.compute_rarity_map().await?;
    if !computed.is_empty()
        && let Err(err) = services.rarity_cache.set_all(&computed).await
    {
        tracing::warn!(
            error = %err,
            "failed to populate achievements rarity cache; returning computed values"
        );
    }

    Ok(computed)
}

/// Lists all active platform and game achievements with global rarity `%` (10m `Valkey` cache)
/// and caller progress. Secret achievements remain strictly masked until unlocked by the caller.
#[utoipa::path(
    get,
    path = "/api/v1/achievements",
    tag = "achievements",
    params(AchievementsQuery),
    responses(
        (status = 200, description = "Achievements catalog with rarity and optional caller progress", body = AchievementsListResponse),
        (status = 422, description = "Invalid query parameters", body = ErrorEnvelope),
    )
)]
pub async fn list_achievements(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Query(query): Query<AchievementsQuery>,
) -> Result<
    (
        [(HeaderName, HeaderValue); 1],
        Json<AchievementsListResponse>,
    ),
    AppError,
> {
    let game_slug = match query.game_slug.as_deref() {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Err(AppError::validation_failed(
                    "game_slug must not be empty when provided",
                ));
            }
            Some(trimmed)
        }
        None => None,
    };

    let definitions = state.achievements.repo.list_definitions(game_slug).await?;
    let rarity_map = get_or_compute_rarity_map(&state.achievements).await?;

    let auth_user = match &principal {
        AuthPrincipal::User(user) => Some(user.as_ref()),
        AuthPrincipal::Guest { .. } => None,
    };

    let user_progress: HashMap<String, UserAchievementRecord> = if let Some(user) = auth_user {
        state
            .achievements
            .repo
            .list_user_achievements(user.id)
            .await?
            .into_iter()
            .map(|row| (row.achievement_id.clone(), row))
            .collect()
    } else {
        HashMap::new()
    };

    let mut unlocked_count = 0;
    let items: Vec<AchievementItemDto> = definitions
        .iter()
        .map(|def| {
            let rarity = rarity_map.get(&def.id).copied().unwrap_or(0.0);
            let progress = user_progress.get(&def.id);
            let dto = build_achievement_item_dto(def, progress, rarity);
            if dto.unlocked {
                unlocked_count += 1;
            }
            dto
        })
        .collect();

    let cache_control = if auth_user.is_none() {
        PUBLIC_ACHIEVEMENTS_CACHE_CONTROL
    } else {
        PRIVATE_ACHIEVEMENTS_CACHE_CONTROL
    };

    let total = items.len();
    Ok((
        [(CACHE_CONTROL, cache_control)],
        Json(AchievementsListResponse {
            items,
            total,
            unlocked_count,
        }),
    ))
}

fn build_achievement_item_dto(
    def: &AchievementRecord,
    user_row: Option<&UserAchievementRecord>,
    rarity_percent: f64,
) -> AchievementItemDto {
    let tier_unlocked = user_row.map_or(0, |row| row.tier_unlocked.max(0));
    let unlocked_at = user_row.and_then(|row| row.unlocked_at);
    let unlocked = unlocked_at.is_some() || tier_unlocked > 0;
    let is_secret = def.kind == AchievementKind::Secret;
    let is_hidden = is_secret && !unlocked;

    if is_hidden {
        return AchievementItemDto {
            id: def.id.clone(),
            game_slug: def.game_slug.clone(),
            kind: def.kind,
            icon: def.icon.clone(),
            xp_reward: def.xp_reward,
            is_secret: true,
            is_hidden: true,
            locales: AchievementLocalesDto::hidden_secret(),
            tiers: Vec::new(),
            rule: None,
            rarity_percent,
            unlocked: false,
            tier_unlocked: 0,
            progress_value: 0,
            unlocked_at: None,
        };
    }

    let tiers: Vec<AchievementTierDto> = tiers_from_record(def)
        .into_iter()
        .map(|t| AchievementTierDto {
            tier: t.tier,
            target: t.target,
            xp_reward: t.xp_reward,
        })
        .collect();

    AchievementItemDto {
        id: def.id.clone(),
        game_slug: def.game_slug.clone(),
        kind: def.kind,
        icon: def.icon.clone(),
        xp_reward: def.xp_reward,
        is_secret,
        is_hidden: false,
        locales: AchievementLocalesDto::from_json(&def.locales_json, &def.id),
        tiers,
        rule: Some(def.rule_json.clone()),
        rarity_percent,
        unlocked,
        tier_unlocked,
        progress_value: user_row.map_or(0, |row| row.progress_value.max(0)),
        unlocked_at,
    }
}

/// Lists the authenticated user's in-app notifications (newest first) along with the unread count.
#[utoipa::path(
    get,
    path = "/api/v1/notifications",
    tag = "notifications",
    params(NotificationsQuery),
    responses(
        (status = 200, description = "User notifications and unread count", body = NotificationsListResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 422, description = "Invalid query parameters", body = ErrorEnvelope),
    )
)]
pub async fn list_notifications(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<NotificationsQuery>,
) -> Result<Json<NotificationsListResponse>, AppError> {
    if query.limit == 0 || query.limit > MAX_NOTIFICATIONS_LIMIT {
        return Err(AppError::validation_failed(format!(
            "limit must be between 1 and {MAX_NOTIFICATIONS_LIMIT}"
        )));
    }

    let page = state
        .achievements
        .repo
        .list_notifications(user.id, i64::from(query.limit), query.unread_only)
        .await?;

    Ok(Json(NotificationsListResponse {
        items: page
            .items
            .into_iter()
            .map(NotificationItemDto::from)
            .collect(),
        unread_count: page.unread_count,
    }))
}

/// Marks specified notification IDs or all unread notifications for the authenticated user as read.
#[utoipa::path(
    post,
    path = "/api/v1/notifications/read",
    tag = "notifications",
    request_body = MarkNotificationsReadRequest,
    responses(
        (status = 200, description = "Notifications marked as read", body = MarkNotificationsReadResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 422, description = "Neither `all: true` nor a non-empty `ids` list was provided", body = ErrorEnvelope),
    )
)]
pub async fn mark_notifications_read(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(req): Json<MarkNotificationsReadRequest>,
) -> Result<Json<MarkNotificationsReadResponse>, AppError> {
    if !req.all {
        match req.ids.as_deref() {
            Some([]) | None => {
                return Err(AppError::validation_failed(
                    "Provide either `all: true` or a non-empty `ids` array",
                ));
            }
            Some(ids) if ids.len() > MAX_MARK_READ_IDS => {
                return Err(AppError::validation_failed(format!(
                    "ids may contain at most {MAX_MARK_READ_IDS} notification IDs per request"
                )));
            }
            Some(_) => {}
        }
    }

    let (marked_read, unread_count) = state
        .achievements
        .repo
        .mark_notifications_read(user.id, req.ids.as_deref(), req.all)
        .await?;

    Ok(Json(MarkNotificationsReadResponse {
        marked_read,
        unread_count,
    }))
}

/// Deletes all in-app notifications belonging to the authenticated user.
pub async fn clear_notifications(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let result = sqlx::query("DELETE FROM notifications WHERE user_id = $1")
        .bind(user.id)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, user_id = %user.id, "failed to clear notifications");
            AppError::internal("Failed to clear notifications")
        })?;

    Ok(Json(serde_json::json!({
        "deleted": result.rows_affected(),
        "unread_count": 0
    })))
}

/// Deletes a single in-app notification belonging to the authenticated user.
pub async fn delete_notification(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    let result = sqlx::query("DELETE FROM notifications WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, user_id = %user.id, notification_id = %id, "failed to delete notification");
            AppError::internal("Failed to delete notification")
        })?;

    let unread_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL",
    )
    .bind(user.id)
    .fetch_one(&state.pg)
    .await
    .unwrap_or(0);

    Ok(Json(serde_json::json!({
        "deleted": result.rows_affected(),
        "unread_count": unread_count
    })))
}
