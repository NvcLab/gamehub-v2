pub mod achievements;
pub mod cosmetics;
pub mod ops;
pub mod promos;
pub mod settings;

use axum::extract::{Path, Query, State};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::core::auth::{AdminUser, ModeratorUser};
use crate::core::error::AppError;
use crate::core::models::UserRole;
use crate::core::models_runs::AnticheatStatus;
use crate::core::state::AppState;
use crate::routes::health::{
    runtime_built_at, runtime_git_sha, runtime_started_at, runtime_version,
};

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 100;
const MIN_XP_MULTIPLIER: f32 = 0.25;
const MAX_XP_MULTIPLIER: f32 = 5.0;
const MAX_STREAK_FREEZES: i16 = 99;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminOverviewResponse {
    pub total_users: i64,
    pub total_runs: i64,
    pub verified_runs: i64,
    pub flagged_runs: i64,
    pub enabled_games: i64,
    pub active_announcements: i64,
    pub version: String,
    pub git_sha: Option<String>,
    pub built_at: String,
    pub started_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AdminUsersQuery {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AdminLimitQuery {
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AdminAuditLogsQuery {
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub q: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminUserRow {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub role: UserRole,
    pub is_banned: bool,
    pub banned_until: Option<DateTime<Utc>>,
    pub chat_muted_until: Option<DateTime<Utc>>,
    pub leaderboard_banned: bool,
    pub xp: i64,
    pub level: i32,
    pub streak_freezes_left: i16,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminUsersResponse {
    pub users: Vec<AdminUserRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateUserSanctionsRequest {
    pub is_banned: Option<bool>,
    pub leaderboard_banned: Option<bool>,
    pub banned_until: Option<Option<DateTime<Utc>>>,
    pub chat_muted_until: Option<Option<DateTime<Utc>>>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateUserRoleRequest {
    pub role: UserRole,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateUserProgressionRequest {
    pub xp: Option<i64>,
    pub level: Option<i32>,
    pub streak_freezes_left: Option<i16>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct FlaggedRunRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub username: String,
    pub game_slug: String,
    pub mode_id: String,
    pub score: i64,
    pub duration_ms: i32,
    pub anticheat_status: AnticheatStatus,
    pub anticheat_reason: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlaggedRunsResponse {
    pub runs: Vec<FlaggedRunRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReviewRunRequest {
    pub decision: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AdminGameRow {
    pub slug: String,
    pub version: String,
    pub category: String,
    pub accent: String,
    pub is_enabled: bool,
    pub is_featured: bool,
    pub sort_order: i32,
    pub xp_multiplier: f32,
    pub disabled_modes: Vec<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminGamesResponse {
    pub games: Vec<AdminGameRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateAdminGameRequest {
    pub is_enabled: Option<bool>,
    pub is_featured: Option<bool>,
    pub sort_order: Option<i32>,
    pub xp_multiplier: Option<f32>,
    pub disabled_modes: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AnnouncementRow {
    pub id: Uuid,
    pub title: String,
    pub body: String,
    pub kind: String,
    pub is_active: bool,
    pub starts_at: DateTime<Utc>,
    pub ends_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnnouncementsResponse {
    pub announcements: Vec<AnnouncementRow>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAnnouncementRequest {
    pub title: String,
    pub body: String,
    #[serde(default = "default_announcement_kind")]
    pub kind: String,
    pub ends_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateAnnouncementRequest {
    pub is_active: Option<bool>,
    pub ends_at: Option<Option<DateTime<Utc>>>,
}

fn default_announcement_kind() -> String {
    "info".to_owned()
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AuditLogRow {
    pub id: Uuid,
    pub actor_id: Uuid,
    pub actor_username: String,
    pub action: String,
    pub target_type: String,
    pub target_id: String,
    pub details_json: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogsResponse {
    pub logs: Vec<AuditLogRow>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/platform/config",
            get(settings::get_public_platform_config),
        )
        .route("/api/v1/admin/overview", get(get_overview))
        .route(
            "/api/v1/admin/settings",
            get(settings::get_admin_settings).patch(settings::update_admin_settings),
        )
        .route("/api/v1/admin/users", get(list_users))
        .route(
            "/api/v1/admin/users/{id}/details",
            get(promos::get_user_details),
        )
        .route(
            "/api/v1/admin/users/{id}/unlocks",
            post(promos::grant_user_unlock),
        )
        .route(
            "/api/v1/admin/users/{id}/unlocks/{item_id}",
            delete(promos::revoke_user_unlock),
        )
        .route(
            "/api/v1/admin/users/{id}/sanctions",
            patch(update_user_sanctions),
        )
        .route("/api/v1/admin/users/{id}/role", patch(update_user_role))
        .route(
            "/api/v1/admin/users/{id}/progression",
            patch(update_user_progression),
        )
        .route(
            "/api/v1/admin/promo-codes",
            get(promos::list_promo_codes).post(promos::create_promo_code),
        )
        .route(
            "/api/v1/admin/promo-codes/{id}",
            patch(promos::update_promo_code).delete(promos::delete_promo_code),
        )
        .route(
            "/api/v1/promo-codes/redeem",
            post(promos::redeem_promo_code),
        )
        .route("/api/v1/reports", post(promos::create_user_report))
        .route("/api/v1/admin/reports", get(promos::list_admin_reports))
        .route(
            "/api/v1/admin/reports/{id}",
            patch(promos::review_admin_report),
        )
        .route(
            "/api/v1/admin/notifications/send",
            post(promos::send_admin_notification),
        )
        .route("/api/v1/admin/runs/flagged", get(list_flagged_runs))
        .route("/api/v1/admin/runs/{id}/review", post(review_flagged_run))
        .route("/api/v1/admin/games", get(list_admin_games))
        .route("/api/v1/admin/games/{slug}", patch(update_admin_game))
        .route(
            "/api/v1/admin/announcements",
            get(list_announcements).post(create_announcement),
        )
        .route(
            "/api/v1/admin/announcements/{id}",
            patch(update_announcement).delete(delete_announcement),
        )
        .route("/api/v1/admin/rooms", get(settings::list_admin_rooms))
        .route(
            "/api/v1/admin/rooms/{code}",
            delete(settings::force_close_admin_room),
        )
        .merge(ops::router())
        .merge(achievements::router())
        .merge(cosmetics::router())
        .route("/api/v1/admin/audit-logs", get(list_audit_logs))
}

pub(crate) fn clamp_limit(limit: Option<i64>) -> i64 {
    limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT)
}

pub(crate) async fn write_audit_log(
    state: &AppState,
    actor_id: Uuid,
    action: &str,
    target_type: &str,
    target_id: &str,
    details: Value,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO audit_logs (actor_id, action, target_type, target_id, details_json)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(actor_id)
    .bind(action)
    .bind(target_type)
    .bind(target_id)
    .bind(details)
    .execute(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, action, "failed to record admin audit log");
        AppError::internal("Failed to record audit log")
    })?;
    Ok(())
}

async fn get_overview(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminOverviewResponse>, AppError> {
    let total_users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "admin overview users count failed");
            AppError::internal("Failed to load overview metrics")
        })?;
    let total_runs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM game_runs")
        .fetch_one(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "admin overview runs count failed");
            AppError::internal("Failed to load overview metrics")
        })?;
    let verified_runs: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM game_runs WHERE anticheat_status = 'verified'")
            .fetch_one(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "admin overview verified runs count failed");
                AppError::internal("Failed to load overview metrics")
            })?;
    let flagged_runs: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM game_runs WHERE anticheat_status = 'flagged'")
            .fetch_one(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "admin overview flagged runs count failed");
                AppError::internal("Failed to load overview metrics")
            })?;
    let enabled_games: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM games WHERE is_enabled = true")
            .fetch_one(&state.pg)
            .await
            .map_err(|err| {
                tracing::error!(error = %err, "admin overview games count failed");
                AppError::internal("Failed to load overview metrics")
            })?;
    let active_announcements: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM platform_announcements
         WHERE is_active = true AND (ends_at IS NULL OR ends_at > now())",
    )
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin overview announcements count failed");
        AppError::internal("Failed to load overview metrics")
    })?;

    Ok(Json(AdminOverviewResponse {
        total_users,
        total_runs,
        verified_runs,
        flagged_runs,
        enabled_games,
        active_announcements,
        version: runtime_version(),
        git_sha: runtime_git_sha(),
        built_at: runtime_built_at(),
        started_at: runtime_started_at(),
    }))
}

async fn list_users(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminUsersQuery>,
) -> Result<Json<AdminUsersResponse>, AppError> {
    let limit = clamp_limit(query.limit);
    let pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let users = if let Some(search) = pattern {
        sqlx::query_as::<_, AdminUserRow>(
            "SELECT id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                    leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at
             FROM users
             WHERE username ILIKE $1 OR display_name ILIKE $1
             ORDER BY last_seen_at DESC
             LIMIT $2",
        )
        .bind(search)
        .bind(limit)
        .fetch_all(&state.pg)
        .await
    } else {
        sqlx::query_as::<_, AdminUserRow>(
            "SELECT id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                    leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at
             FROM users
             ORDER BY last_seen_at DESC
             LIMIT $1",
        )
        .bind(limit)
        .fetch_all(&state.pg)
        .await
    }
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_users failed");
        AppError::internal("Failed to load users")
    })?;

    Ok(Json(AdminUsersResponse { users }))
}

async fn update_user_sanctions(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(target_id): Path<Uuid>,
    Json(req): Json<UpdateUserSanctionsRequest>,
) -> Result<Json<AdminUserRow>, AppError> {
    if target_id == actor.id && req.is_banned == Some(true) {
        return Err(AppError::validation_failed(
            "Administrators cannot ban their own account",
        ));
    }

    let current = sqlx::query_as::<_, AdminUserRow>(
        "SELECT id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at
         FROM users WHERE id = $1",
    )
    .bind(target_id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin fetch user for sanctions failed");
        AppError::internal("Failed to load user")
    })?
    .ok_or_else(|| AppError::not_found("User not found"))?;

    let next_is_banned = req.is_banned.unwrap_or(current.is_banned);
    let next_lb_banned = req.leaderboard_banned.unwrap_or(current.leaderboard_banned);
    let next_banned_until = match req.banned_until {
        Some(explicit) => explicit,
        None => current.banned_until,
    };
    let next_chat_muted_until = match req.chat_muted_until {
        Some(explicit) => explicit,
        None => current.chat_muted_until,
    };

    let updated = sqlx::query_as::<_, AdminUserRow>(
        "UPDATE users
         SET is_banned = $2, leaderboard_banned = $3, banned_until = $4, chat_muted_until = $5
         WHERE id = $1
         RETURNING id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                   leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at",
    )
    .bind(target_id)
    .bind(next_is_banned)
    .bind(next_lb_banned)
    .bind(next_banned_until)
    .bind(next_chat_muted_until)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin update sanctions failed");
        AppError::internal("Failed to update user sanctions")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "user.sanctions.updated",
        "user",
        &target_id.to_string(),
        json!({
            "is_banned": next_is_banned,
            "leaderboard_banned": next_lb_banned,
            "banned_until": next_banned_until,
            "chat_muted_until": next_chat_muted_until,
            "reason": req.reason,
        }),
    )
    .await?;

    Ok(Json(updated))
}

async fn update_user_role(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(target_id): Path<Uuid>,
    Json(req): Json<UpdateUserRoleRequest>,
) -> Result<Json<AdminUserRow>, AppError> {
    if target_id == actor.id && req.role != UserRole::Admin {
        return Err(AppError::validation_failed(
            "Administrators cannot demote their own account",
        ));
    }

    let updated = sqlx::query_as::<_, AdminUserRow>(
        "UPDATE users
         SET role = $2
         WHERE id = $1
         RETURNING id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                   leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at",
    )
    .bind(target_id)
    .bind(req.role)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin update user role failed");
        AppError::internal("Failed to update user role")
    })?
    .ok_or_else(|| AppError::not_found("User not found"))?;

    write_audit_log(
        &state,
        actor.id,
        "user.role.updated",
        "user",
        &target_id.to_string(),
        json!({ "role": req.role }),
    )
    .await?;

    Ok(Json(updated))
}

async fn update_user_progression(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(target_id): Path<Uuid>,
    Json(req): Json<UpdateUserProgressionRequest>,
) -> Result<Json<AdminUserRow>, AppError> {
    if let Some(xp) = req.xp
        && xp < 0
    {
        return Err(AppError::validation_failed("xp must be non-negative"));
    }
    if let Some(level) = req.level
        && level < 1
    {
        return Err(AppError::validation_failed("level must be at least 1"));
    }
    if let Some(freezes) = req.streak_freezes_left
        && !(0..=MAX_STREAK_FREEZES).contains(&freezes)
    {
        return Err(AppError::validation_failed(
            "streak_freezes_left must be between 0 and 99",
        ));
    }

    let current = sqlx::query_as::<_, AdminUserRow>(
        "SELECT id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at
         FROM users WHERE id = $1",
    )
    .bind(target_id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin fetch user for progression failed");
        AppError::internal("Failed to load user")
    })?
    .ok_or_else(|| AppError::not_found("User not found"))?;

    let next_xp = req.xp.unwrap_or(current.xp);
    let next_level = req.level.unwrap_or(current.level);
    let next_freezes = req
        .streak_freezes_left
        .unwrap_or(current.streak_freezes_left);

    let updated = sqlx::query_as::<_, AdminUserRow>(
        "UPDATE users
         SET xp = $2, level = $3, streak_freezes_left = $4
         WHERE id = $1
         RETURNING id, username, display_name, role, is_banned, banned_until, chat_muted_until,
                   leaderboard_banned, xp, level, streak_freezes_left, created_at, last_seen_at",
    )
    .bind(target_id)
    .bind(next_xp)
    .bind(next_level)
    .bind(next_freezes)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %target_id, "admin update user progression failed");
        AppError::internal("Failed to update user progression")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "user.progression.updated",
        "user",
        &target_id.to_string(),
        json!({
            "xp": next_xp,
            "level": next_level,
            "streak_freezes_left": next_freezes,
            "reason": req.reason,
        }),
    )
    .await?;

    Ok(Json(updated))
}

async fn list_flagged_runs(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminLimitQuery>,
) -> Result<Json<FlaggedRunsResponse>, AppError> {
    let limit = clamp_limit(query.limit);
    let runs = sqlx::query_as::<_, FlaggedRunRow>(
        "SELECT r.id, r.user_id, u.username, r.game_slug, r.mode_id,
                r.score, r.duration_ms, r.anticheat_status, r.anticheat_reason, r.created_at
         FROM game_runs r
         JOIN users u ON u.id = r.user_id
         WHERE r.anticheat_status = 'flagged'
         ORDER BY r.created_at DESC
         LIMIT $1",
    )
    .bind(limit)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_flagged_runs failed");
        AppError::internal("Failed to load flagged runs")
    })?;

    Ok(Json(FlaggedRunsResponse { runs }))
}

async fn review_flagged_run(
    State(state): State<AppState>,
    ModeratorUser(actor): ModeratorUser,
    Path(run_id): Path<Uuid>,
    Json(req): Json<ReviewRunRequest>,
) -> Result<Json<Value>, AppError> {
    let next_status = match req.decision.trim().to_ascii_lowercase().as_str() {
        "verified" | "approve" => AnticheatStatus::Verified,
        "rejected" | "reject" => AnticheatStatus::Rejected,
        _ => {
            return Err(AppError::validation_failed(
                "decision must be 'verified' or 'rejected'",
            ));
        }
    };

    let updated = sqlx::query_scalar::<_, Uuid>(
        "UPDATE game_runs
         SET anticheat_status = $2,
             anticheat_reason = COALESCE($3, anticheat_reason)
         WHERE id = $1
         RETURNING id",
    )
    .bind(run_id)
    .bind(next_status)
    .bind(req.note.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %run_id, "admin review_flagged_run failed");
        AppError::internal("Failed to review run")
    })?;

    if updated.is_none() {
        return Err(AppError::not_found("Run not found"));
    }

    write_audit_log(
        &state,
        actor.id,
        "run.anticheat.reviewed",
        "game_run",
        &run_id.to_string(),
        json!({
            "decision": next_status,
            "note": req.note,
        }),
    )
    .await?;

    Ok(Json(json!({
        "run_id": run_id,
        "anticheat_status": next_status,
    })))
}

async fn list_admin_games(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AdminGamesResponse>, AppError> {
    let games = sqlx::query_as::<_, AdminGameRow>(
        "SELECT slug, version, category, accent, is_enabled, is_featured,
                sort_order, xp_multiplier, disabled_modes, updated_at
         FROM games
         ORDER BY sort_order ASC, slug ASC",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_admin_games failed");
        AppError::internal("Failed to load games catalog")
    })?;

    Ok(Json(AdminGamesResponse { games }))
}

fn clamp_xp_multiplier(raw: f32) -> Result<f32, AppError> {
    if !raw.is_finite() {
        return Err(AppError::validation_failed(
            "xp_multiplier must be a finite number",
        ));
    }
    Ok(raw.clamp(MIN_XP_MULTIPLIER, MAX_XP_MULTIPLIER))
}

async fn update_admin_game(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(slug): Path<String>,
    Json(req): Json<UpdateAdminGameRequest>,
) -> Result<Json<AdminGameRow>, AppError> {
    let clean_slug = slug.trim();
    let current = sqlx::query_as::<_, AdminGameRow>(
        "SELECT slug, version, category, accent, is_enabled, is_featured,
                sort_order, xp_multiplier, disabled_modes, updated_at
         FROM games WHERE slug = $1",
    )
    .bind(clean_slug)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, slug = clean_slug, "admin fetch game failed");
        AppError::internal("Failed to load game")
    })?
    .ok_or_else(|| AppError::not_found("Game not found"))?;

    let next_enabled = req.is_enabled.unwrap_or(current.is_enabled);
    let next_featured = req.is_featured.unwrap_or(current.is_featured);
    let next_sort = req.sort_order.unwrap_or(current.sort_order);
    let next_xp_multiplier = match req.xp_multiplier {
        Some(raw) => clamp_xp_multiplier(raw)?,
        None => current.xp_multiplier,
    };
    let next_disabled_modes = req.disabled_modes.unwrap_or(current.disabled_modes);

    let updated = sqlx::query_as::<_, AdminGameRow>(
        "UPDATE games
         SET is_enabled = $2,
             is_featured = $3,
             sort_order = $4,
             xp_multiplier = $5,
             disabled_modes = $6,
             updated_at = now()
         WHERE slug = $1
         RETURNING slug, version, category, accent, is_enabled, is_featured,
                   sort_order, xp_multiplier, disabled_modes, updated_at",
    )
    .bind(clean_slug)
    .bind(next_enabled)
    .bind(next_featured)
    .bind(next_sort)
    .bind(next_xp_multiplier)
    .bind(&next_disabled_modes)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, slug = clean_slug, "admin update game failed");
        AppError::internal("Failed to update game")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "game.config.updated",
        "game",
        clean_slug,
        json!({
            "is_enabled": next_enabled,
            "is_featured": next_featured,
            "sort_order": next_sort,
            "xp_multiplier": next_xp_multiplier,
            "disabled_modes": next_disabled_modes,
        }),
    )
    .await?;

    Ok(Json(updated))
}

async fn list_announcements(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
) -> Result<Json<AnnouncementsResponse>, AppError> {
    let announcements = sqlx::query_as::<_, AnnouncementRow>(
        "SELECT id, title, body, kind, is_active, starts_at, ends_at, created_at
         FROM platform_announcements
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_announcements failed");
        AppError::internal("Failed to load announcements")
    })?;

    Ok(Json(AnnouncementsResponse { announcements }))
}

async fn create_announcement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Json(req): Json<CreateAnnouncementRequest>,
) -> Result<Json<AnnouncementRow>, AppError> {
    let title = req.title.trim();
    let body = req.body.trim();
    let kind = req.kind.trim().to_ascii_lowercase();

    if title.is_empty() || title.chars().count() > 160 {
        return Err(AppError::validation_failed(
            "title must be between 1 and 160 characters",
        ));
    }
    if body.is_empty() || body.chars().count() > 2000 {
        return Err(AppError::validation_failed(
            "body must be between 1 and 2000 characters",
        ));
    }
    if !matches!(kind.as_str(), "info" | "warning" | "event" | "maintenance") {
        return Err(AppError::validation_failed(
            "kind must be one of info, warning, event, maintenance",
        ));
    }

    let created = sqlx::query_as::<_, AnnouncementRow>(
        "INSERT INTO platform_announcements (title, body, kind, ends_at, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, title, body, kind, is_active, starts_at, ends_at, created_at",
    )
    .bind(title)
    .bind(body)
    .bind(&kind)
    .bind(req.ends_at)
    .bind(actor.id)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin create_announcement failed");
        AppError::internal("Failed to create announcement")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "announcement.created",
        "announcement",
        &created.id.to_string(),
        json!({ "title": created.title, "kind": created.kind }),
    )
    .await?;

    Ok(Json(created))
}

async fn update_announcement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateAnnouncementRequest>,
) -> Result<Json<AnnouncementRow>, AppError> {
    let current = sqlx::query_as::<_, AnnouncementRow>(
        "SELECT id, title, body, kind, is_active, starts_at, ends_at, created_at
         FROM platform_announcements WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %id, "admin fetch announcement failed");
        AppError::internal("Failed to load announcement")
    })?
    .ok_or_else(|| AppError::not_found("Announcement not found"))?;

    let next_active = req.is_active.unwrap_or(current.is_active);
    let next_ends_at = match req.ends_at {
        Some(explicit) => explicit,
        None => current.ends_at,
    };

    if let Some(ends_at) = next_ends_at
        && ends_at <= current.starts_at
    {
        return Err(AppError::validation_failed(
            "ends_at must be after starts_at",
        ));
    }

    let updated = sqlx::query_as::<_, AnnouncementRow>(
        "UPDATE platform_announcements
         SET is_active = $2, ends_at = $3
         WHERE id = $1
         RETURNING id, title, body, kind, is_active, starts_at, ends_at, created_at",
    )
    .bind(id)
    .bind(next_active)
    .bind(next_ends_at)
    .fetch_one(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %id, "admin update_announcement failed");
        AppError::internal("Failed to update announcement")
    })?;

    write_audit_log(
        &state,
        actor.id,
        "announcement.updated",
        "announcement",
        &id.to_string(),
        json!({ "is_active": next_active, "ends_at": next_ends_at }),
    )
    .await?;

    Ok(Json(updated))
}

async fn delete_announcement(
    State(state): State<AppState>,
    AdminUser(actor): AdminUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let deleted = sqlx::query_scalar::<_, Uuid>(
        "DELETE FROM platform_announcements WHERE id = $1 RETURNING id",
    )
    .bind(id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, %id, "admin delete_announcement failed");
        AppError::internal("Failed to delete announcement")
    })?;

    if deleted.is_none() {
        return Err(AppError::not_found("Announcement not found"));
    }

    write_audit_log(
        &state,
        actor.id,
        "announcement.deleted",
        "announcement",
        &id.to_string(),
        json!({}),
    )
    .await?;

    Ok(Json(json!({ "deleted": true, "id": id })))
}

async fn list_audit_logs(
    State(state): State<AppState>,
    ModeratorUser(_actor): ModeratorUser,
    Query(query): Query<AdminAuditLogsQuery>,
) -> Result<Json<AuditLogsResponse>, AppError> {
    let limit = clamp_limit(query.limit);
    let action_pattern = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let search_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let logs = sqlx::query_as::<_, AuditLogRow>(
        "SELECT l.id, l.actor_id, u.username AS actor_username,
                l.action, l.target_type, l.target_id, l.details_json, l.created_at
         FROM audit_logs l
         JOIN users u ON u.id = l.actor_id
         WHERE ($2::text IS NULL OR l.action ILIKE $2)
           AND ($3::text IS NULL
                OR l.action ILIKE $3
                OR l.target_type ILIKE $3
                OR l.target_id ILIKE $3
                OR u.username ILIKE $3)
         ORDER BY l.created_at DESC
         LIMIT $1",
    )
    .bind(limit)
    .bind(action_pattern)
    .bind(search_pattern)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, "admin list_audit_logs failed");
        AppError::internal("Failed to load audit logs")
    })?;

    Ok(Json(AuditLogsResponse { logs }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_xp_multiplier_bounds_and_rejects_non_finite() {
        assert_eq!(clamp_xp_multiplier(0.05).ok(), Some(MIN_XP_MULTIPLIER));
        assert_eq!(clamp_xp_multiplier(1.5).ok(), Some(1.5));
        assert_eq!(clamp_xp_multiplier(12.0).ok(), Some(MAX_XP_MULTIPLIER));
        assert!(clamp_xp_multiplier(f32::NAN).is_err());
        assert!(clamp_xp_multiplier(f32::INFINITY).is_err());
    }
}
