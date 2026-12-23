use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use chrono::Utc;
use idwick_sdk::SecretString;
use serde_json::Value;

use crate::core::auth::{
    AuthUser, MAX_PROFILE_JSON_DEPTH, TMA_SESSION_MAX_TTL_SECS, TMA_SESSION_MIN_TTL_SECS,
    TMA_SESSION_TTL_SECS, WS_TICKET_TTL_SECS, ensure_user_not_banned, generate_ws_ticket,
    issue_tma_session_token, resolve_role,
};
use crate::core::error::{AppError, ErrorEnvelope};
use crate::core::state::AppState;
use crate::modules::auth::dto::{
    MeResponse, TelegramMiniAppAuthRequest, TelegramMiniAppAuthResponse, WsTicketResponse,
};

/// Maximum accepted raw body size for `PATCH /api/v1/me/profile` (16 KiB).
pub const MAX_PROFILE_PATCH_BYTES: usize = 16 * 1024;

/// Maximum accepted length of raw `Telegram.WebApp.initData` (8 KiB).
const MAX_TMA_INIT_DATA_BYTES: usize = 8 * 1024;

/// Exchanges signed `Telegram.WebApp.initData` via `idwick` and issues a Bearer session token.
#[utoipa::path(
    post,
    path = "/api/v1/auth/telegram-miniapp",
    tag = "auth",
    request_body = TelegramMiniAppAuthRequest,
    responses(
        (status = 200, description = "Telegram Mini App session established", body = TelegramMiniAppAuthResponse),
        (status = 401, description = "Invalid or expired Telegram Mini App initData", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 422, description = "Invalid request payload", body = ErrorEnvelope),
        (status = 503, description = "Telegram Mini App auth unavailable", body = ErrorEnvelope),
    )
)]
pub async fn telegram_miniapp_auth(
    State(state): State<AppState>,
    Json(payload): Json<TelegramMiniAppAuthRequest>,
) -> Result<Json<TelegramMiniAppAuthResponse>, AppError> {
    let trimmed = payload.init_data.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation_failed("init_data must not be empty"));
    }
    if trimmed.len() > MAX_TMA_INIT_DATA_BYTES {
        return Err(AppError::payload_too_large(
            "init_data exceeds 8 KiB size limit",
        ));
    }

    let bot_id = state.config.telegram_bot_id.as_deref().ok_or_else(|| {
        tracing::warn!("POST /api/v1/auth/telegram-miniapp called without TELEGRAM_BOT_ID");
        AppError::service_unavailable("Telegram Mini App authentication is not configured")
    })?;

    let init_data_secret = SecretString::from(trimmed.to_owned());
    let exchanged = state
        .auth
        .tma_exchanger
        .exchange_init_data(bot_id, &init_data_secret)
        .await?;

    let role = resolve_role(&exchanged.identity, &state.config.admin_subs);
    let user = state
        .auth
        .user_repo
        .upsert_from_identity(&exchanged.identity, role)
        .await?;

    let now = Utc::now();
    ensure_user_not_banned(&user, now)?;

    let expires_in_sec = exchanged
        .session_expires_at
        .and_then(|until| u64::try_from((until - now).num_seconds()).ok())
        .filter(|secs| *secs > 0)
        .map_or(TMA_SESSION_TTL_SECS, |secs| {
            secs.clamp(TMA_SESSION_MIN_TTL_SECS, TMA_SESSION_MAX_TTL_SECS)
        });

    let access_token = issue_tma_session_token(
        &exchanged.identity,
        &state.config.seat_token_secret,
        expires_in_sec,
    )?;

    Ok(Json(TelegramMiniAppAuthResponse {
        access_token,
        token_type: "Bearer".to_owned(),
        expires_in_sec,
        user: MeResponse::from(user),
    }))
}

/// Issues a one-time 15-second `CSPRNG` ticket for WebSocket upgrade (`/ws?ticket=...`).
#[utoipa::path(
    post,
    path = "/api/v1/ws/ticket",
    tag = "auth",
    responses(
        (status = 200, description = "One-time WebSocket ticket issued", body = WsTicketResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 503, description = "Session store temporarily unavailable", body = ErrorEnvelope),
    )
)]
pub async fn create_ws_ticket(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<WsTicketResponse>, AppError> {
    let ticket = generate_ws_ticket()?;
    state
        .auth
        .ws_ticket_store
        .store_ticket(&ticket, user.id, WS_TICKET_TTL_SECS)
        .await?;

    Ok(Json(WsTicketResponse {
        ticket,
        expires_in_sec: WS_TICKET_TTL_SECS,
    }))
}

async fn load_total_playtime_sec(state: &AppState, user_id: uuid::Uuid) -> i64 {
    sqlx::query_scalar::<_, i64>(
        "SELECT GREATEST(
             COALESCE((SELECT SUM(playtime_sec)::bigint FROM user_game_stats WHERE user_id = $1), 0),
             COALESCE((SELECT (SUM(GREATEST(duration_ms, 0)) / 1000)::bigint FROM game_runs WHERE user_id = $1), 0)
         )",
    )
    .bind(user_id)
    .fetch_one(&state.pg)
    .await
    .unwrap_or(0)
    .max(0)
}

async fn load_user_unlocks(state: &AppState, user_id: uuid::Uuid) -> Vec<String> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT kind, item_id FROM user_unlocks WHERE user_id = $1 ORDER BY unlocked_at ASC",
    )
    .bind(user_id)
    .fetch_all(&state.pg)
    .await
    .unwrap_or_default();

    let mut out = Vec::with_capacity(rows.len());
    for (kind, item_id) in rows {
        if item_id.contains(':') {
            out.push(item_id);
        } else {
            out.push(item_id.clone());
            out.push(format!("{kind}:{item_id}"));
        }
    }
    out.sort();
    out.dedup();
    out
}

async fn load_unread_notifications_count(state: &AppState, user_id: uuid::Uuid) -> i64 {
    sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*)::bigint FROM notifications WHERE user_id = $1 AND read_at IS NULL",
    )
    .bind(user_id)
    .fetch_one(&state.pg)
    .await
    .unwrap_or(0)
    .max(0)
}

async fn enrich_me_response(state: &AppState, user: crate::core::models::UserRecord) -> MeResponse {
    let user_id = user.id;
    let (total_playtime_sec, unlocks, unread_notifications) = tokio::join!(
        load_total_playtime_sec(state, user_id),
        load_user_unlocks(state, user_id),
        load_unread_notifications_count(state, user_id),
    );
    let mut resp = MeResponse::from(user);
    resp.total_playtime_sec = total_playtime_sec;
    resp.unlocks = unlocks;
    resp.unread_notifications = unread_notifications;
    resp
}

/// Returns the authenticated user's profile, role, progression, sanctions, and unlocks.
#[utoipa::path(
    get,
    path = "/api/v1/me",
    tag = "auth",
    responses(
        (status = 200, description = "Current authenticated user", body = MeResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
    )
)]
pub async fn get_me(State(state): State<AppState>, AuthUser(user): AuthUser) -> Json<MeResponse> {
    Json(enrich_me_response(&state, user).await)
}

/// Merges a JSON object patch (<= 16 KiB) into the authenticated user's `profile_json`.
#[utoipa::path(
    patch,
    path = "/api/v1/me/profile",
    tag = "auth",
    request_body(
        content = Value,
        description = "JSON object patch (<= 16 KiB) recursively merged into profile_json; null values remove keys"
    ),
    responses(
        (status = 200, description = "Updated user profile", body = MeResponse),
        (status = 401, description = "Missing or invalid Bearer token", body = ErrorEnvelope),
        (status = 403, description = "Account is banned", body = ErrorEnvelope),
        (status = 413, description = "Profile patch exceeds 16 KiB limit", body = ErrorEnvelope),
        (status = 422, description = "Profile patch must be a valid JSON object", body = ErrorEnvelope),
    )
)]
pub async fn patch_me_profile(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    body: Bytes,
) -> Result<Json<MeResponse>, AppError> {
    if body.len() > MAX_PROFILE_PATCH_BYTES {
        return Err(AppError::payload_too_large(
            "Profile patch exceeds 16 KiB limit",
        ));
    }

    let patch: Value = serde_json::from_slice(&body)
        .map_err(|_| AppError::validation_failed("Profile patch must be valid JSON"))?;

    if !patch.is_object() {
        return Err(AppError::validation_failed(
            "Profile patch must be a JSON object",
        ));
    }
    if json_value_depth(&patch) > MAX_PROFILE_JSON_DEPTH {
        return Err(AppError::validation_failed(format!(
            "Profile patch exceeds maximum nesting depth of {MAX_PROFILE_JSON_DEPTH}"
        )));
    }

    let updated = state
        .auth
        .user_repo
        .patch_profile_json(user.id, patch)
        .await?;

    Ok(Json(enrich_me_response(&state, updated).await))
}

fn json_value_depth(value: &Value) -> usize {
    match value {
        Value::Object(map) => 1 + map.values().map(json_value_depth).max().unwrap_or(0),
        Value::Array(items) => 1 + items.iter().map(json_value_depth).max().unwrap_or(0),
        _ => 1,
    }
}
