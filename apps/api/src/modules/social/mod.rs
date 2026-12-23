//! Friends, blocklist, Head-to-Head (`H2H`) stats, Web Push subscriptions (with SSRF
//! allowlist), and Telegram Bot Webhook endpoints (`Issue #28`).

use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::core::auth::AuthUser;
use crate::core::error::AppError;
use crate::core::events::DomainEvent;
use crate::core::models_progression::NotificationKind;
use crate::core::models_pvp::{
    FriendshipStatus, MAX_WEB_PUSH_SUBSCRIPTIONS, canonical_friendship_pair,
};
use crate::core::state::AppState;

const TELEGRAM_SECRET_HEADER: &str = "x-telegram-bot-api-secret-token";

/// Allowed Web Push service host suffixes (SSRF protection).
const ALLOWED_PUSH_HOST_SUFFIXES: &[&str] = &[
    "fcm.googleapis.com",
    "android.googleapis.com",
    "updates.push.services.mozilla.com",
    ".push.apple.com",
    ".notify.windows.com",
];

/// Builds the `Axum` router for Friends, Blocklist, Public Profiles, Web Push, and Telegram Bot Webhook.
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/friends", get(list_friends))
        .route("/api/v1/friends/request", post(send_friend_request))
        .route(
            "/api/v1/friends/{user_id}/accept",
            post(accept_friend_request),
        )
        .route(
            "/api/v1/friends/{user_id}/invite",
            post(invite_friend_to_room),
        )
        .route("/api/v1/friends/{user_id}", delete(remove_friendship))
        .route("/api/v1/users/{user_id}", get(get_public_user_profile))
        .route(
            "/api/v1/users/{user_id}/block",
            post(block_user).delete(unblock_user),
        )
        .route(
            "/api/v1/push/subscribe",
            post(subscribe_web_push).delete(unsubscribe_web_push),
        )
        .route("/api/v1/webhooks/telegram", post(telegram_bot_webhook))
}

/// Public profile response returned by `GET /api/v1/users/{username}`.
#[derive(Debug, Clone, Serialize, FromRow)]
pub struct PublicUserProfileDto {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub level: i32,
    pub xp: i64,
    pub daily_streak: i32,
    pub created_at: DateTime<Utc>,
    pub profile_json: Value,
}

/// `GET /api/v1/users/{username}` — returns public profile metadata for any non-banned user.
pub async fn get_public_user_profile(
    State(state): State<AppState>,
    Path(username): Path<String>,
) -> Result<Json<PublicUserProfileDto>, AppError> {
    let trimmed = username.trim();
    if trimmed.is_empty() {
        return Err(AppError::not_found("User not found"));
    }

    let mut profile = sqlx::query_as::<_, PublicUserProfileDto>(
        "SELECT id, username, display_name, avatar_url, level, xp, daily_streak, created_at, profile_json \
         FROM users \
         WHERE LOWER(username) = LOWER($1) \
           AND is_banned = FALSE \
           AND (banned_until IS NULL OR banned_until <= NOW()) \
           AND anonymized_at IS NULL",
    )
    .bind(trimmed)
    .fetch_optional(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, username = %trimmed, "failed to load public user profile");
        AppError::internal("Failed to load user profile")
    })?
    .ok_or_else(|| AppError::not_found("User not found"))?;

    let is_public = profile
        .profile_json
        .get("privacy")
        .and_then(|p| p.get("profile_public"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    if !is_public {
        return Err(AppError::not_found("User not found"));
    }

    if let Some(obj) = profile.profile_json.as_object_mut() {
        obj.retain(|k, _| k != "privacy" && !k.starts_with("idwick_"));
    }

    Ok(Json(profile))
}

async fn insert_notification(
    pg: &sqlx::PgPool,
    user_id: Uuid,
    kind: NotificationKind,
    payload: Value,
) {
    if let Err(err) =
        sqlx::query("INSERT INTO notifications (user_id, kind, payload_json) VALUES ($1, $2, $3)")
            .bind(user_id)
            .bind(kind)
            .bind(payload)
            .execute(pg)
            .await
    {
        tracing::warn!(error = %err, %user_id, ?kind, "failed to insert social notification");
    }
}

async fn notify_friend_accepted(
    state: &AppState,
    acceptor: &crate::core::models::UserRecord,
    target_id: Uuid,
) {
    insert_notification(
        &state.pg,
        target_id,
        NotificationKind::FriendRequest,
        json!({
            "event": "friend_accepted",
            "from_user_id": acceptor.id,
            "from_username": acceptor.username,
            "from_display_name": acceptor.display_name,
            "title": format!("{} accepted your friend request", acceptor.display_name),
            "body": format!("@{}", acceptor.username),
        }),
    )
    .await;
    state
        .event_bus
        .publish(DomainEvent::FriendAccepted {
            user_id: acceptor.id,
            friend_id: target_id,
        })
        .await;
}

#[derive(Debug, Clone, Serialize)]
pub struct H2hRecord {
    pub wins: i64,
    pub losses: i64,
    pub draws: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FriendEntryDto {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub status: FriendshipStatus,
    pub since: DateTime<Utc>,
    pub h2h: H2hRecord,
}

#[derive(Debug, FromRow)]
struct FriendshipJoinRow {
    other_id: Uuid,
    username: String,
    display_name: String,
    avatar_url: Option<String>,
    status: FriendshipStatus,
    requester_id: Uuid,
    updated_at: DateTime<Utc>,
}

/// `GET /api/v1/friends` — lists accepted friends, incoming/outgoing requests, blocked users, and H2H stats.
pub async fn list_friends(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
) -> Result<Json<Value>, AppError> {
    let rows = sqlx::query_as::<_, FriendshipJoinRow>(
        "SELECT \
             CASE WHEN f.user_a_id = $1 THEN f.user_b_id ELSE f.user_a_id END AS other_id, \
             u.username, u.display_name, u.avatar_url, \
             f.status, f.requester_id, f.updated_at \
         FROM friendships f \
         JOIN users u ON u.id = CASE WHEN f.user_a_id = $1 THEN f.user_b_id ELSE f.user_a_id END \
         WHERE f.user_a_id = $1 OR f.user_b_id = $1 \
         ORDER BY f.updated_at DESC",
    )
    .bind(me.id)
    .fetch_all(&state.pg)
    .await
    .map_err(|err| {
        tracing::error!(error = %err, user_id = %me.id, "failed to load friendships");
        AppError::internal("Failed to load friends list")
    })?;

    let mut friends = Vec::new();
    let mut incoming = Vec::new();
    let mut outgoing = Vec::new();
    let mut blocked = Vec::new();

    for row in rows {
        let h2h = if row.status == FriendshipStatus::Accepted {
            fetch_h2h(&state.pg, me.id, row.other_id).await
        } else {
            H2hRecord {
                wins: 0,
                losses: 0,
                draws: 0,
            }
        };
        let entry = FriendEntryDto {
            user_id: row.other_id,
            username: row.username,
            display_name: row.display_name,
            avatar_url: row.avatar_url,
            status: row.status,
            since: row.updated_at,
            h2h,
        };
        match row.status {
            FriendshipStatus::Accepted => friends.push(entry),
            FriendshipStatus::Pending if row.requester_id == me.id => outgoing.push(entry),
            FriendshipStatus::Pending => incoming.push(entry),
            FriendshipStatus::Blocked if row.requester_id == me.id => blocked.push(entry),
            FriendshipStatus::Blocked => {}
        }
    }

    Ok(Json(json!({
        "friends": friends,
        "incoming_requests": incoming,
        "outgoing_requests": outgoing,
        "blocked": blocked,
    })))
}

async fn fetch_h2h(pg: &sqlx::PgPool, me: Uuid, other: Uuid) -> H2hRecord {
    let row = sqlx::query_as::<_, (i64, i64, i64)>(
        "SELECT \
             COALESCE(SUM(CASE WHEN a.placement < b.placement THEN 1 ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN a.placement > b.placement THEN 1 ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN a.placement = b.placement THEN 1 ELSE 0 END), 0) \
         FROM match_participants a \
         JOIN match_participants b ON a.match_id = b.match_id \
         WHERE a.user_id = $1 AND b.user_id = $2",
    )
    .bind(me)
    .bind(other)
    .fetch_optional(pg)
    .await
    .ok()
    .flatten();

    match row {
        Some((wins, losses, draws)) => H2hRecord {
            wins,
            losses,
            draws,
        },
        None => H2hRecord {
            wins: 0,
            losses: 0,
            draws: 0,
        },
    }
}

#[derive(Debug, Deserialize)]
pub struct FriendRequestPayload {
    pub user_id: Option<Uuid>,
    pub username: Option<String>,
}

/// `POST /api/v1/friends/request` — sends a friend request by `user_id` or `username`.
pub async fn send_friend_request(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Json(payload): Json<FriendRequestPayload>,
) -> Result<Json<Value>, AppError> {
    let target_id = if let Some(uid) = payload.user_id {
        uid
    } else if let Some(username) = payload
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE LOWER(username) = LOWER($1)")
            .bind(username)
            .fetch_optional(&state.pg)
            .await
            .map_err(|_| AppError::internal("Failed to look up user"))?
            .ok_or_else(|| AppError::not_found("Player not found"))?
    } else {
        return Err(AppError::validation_failed(
            "Provide either `user_id` or `username`",
        ));
    };

    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, target_id) else {
        return Err(AppError::validation_failed(
            "You cannot add yourself as a friend",
        ));
    };

    let existing = sqlx::query_as::<_, (FriendshipStatus, Uuid)>(
        "SELECT status, requester_id FROM friendships WHERE user_a_id = $1 AND user_b_id = $2",
    )
    .bind(user_a)
    .bind(user_b)
    .fetch_optional(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to check existing friendship"))?;

    if let Some((status, requester_id)) = existing {
        match status {
            FriendshipStatus::Blocked => {
                return Err(AppError::forbidden(
                    "Cannot send friend request to this user",
                ));
            }
            FriendshipStatus::Accepted => {
                return Ok(Json(json!({ "status": "accepted", "user_id": target_id })));
            }
            FriendshipStatus::Pending if requester_id != me.id => {
                sqlx::query(
                    "UPDATE friendships SET status = 'accepted', updated_at = NOW() \
                     WHERE user_a_id = $1 AND user_b_id = $2",
                )
                .bind(user_a)
                .bind(user_b)
                .execute(&state.pg)
                .await
                .map_err(|_| AppError::internal("Failed to accept mutual friend request"))?;

                notify_friend_accepted(&state, &me, target_id).await;

                return Ok(Json(json!({ "status": "accepted", "user_id": target_id })));
            }
            FriendshipStatus::Pending => {
                return Ok(Json(json!({ "status": "pending", "user_id": target_id })));
            }
        }
    }

    sqlx::query(
        "INSERT INTO friendships (user_a_id, user_b_id, status, requester_id) \
         VALUES ($1, $2, 'pending', $3)",
    )
    .bind(user_a)
    .bind(user_b)
    .bind(me.id)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to create friend request"))?;

    insert_notification(
        &state.pg,
        target_id,
        NotificationKind::FriendRequest,
        json!({
            "event": "friend_request",
            "from_user_id": me.id,
            "from_username": me.username,
            "from_display_name": me.display_name,
            "title": format!("{} sent you a friend request", me.display_name),
            "body": format!("@{}", me.username),
        }),
    )
    .await;

    Ok(Json(json!({ "status": "pending", "user_id": target_id })))
}

/// `POST /api/v1/friends/{user_id}/accept` — accepts an incoming pending friend request.
pub async fn accept_friend_request(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Path(target_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, target_id) else {
        return Err(AppError::validation_failed("Invalid user ID"));
    };

    let res = sqlx::query(
        "UPDATE friendships SET status = 'accepted', updated_at = NOW() \
         WHERE user_a_id = $1 AND user_b_id = $2 AND status = 'pending' AND requester_id = $3",
    )
    .bind(user_a)
    .bind(user_b)
    .bind(target_id)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to accept friend request"))?;

    if res.rows_affected() == 0 {
        return Err(AppError::not_found("Pending friend request not found"));
    }

    notify_friend_accepted(&state, &me, target_id).await;

    Ok(Json(json!({ "status": "accepted", "user_id": target_id })))
}

#[derive(Debug, Deserialize)]
pub struct InviteFriendPayload {
    pub room_code: String,
    pub game_slug: String,
}

/// `POST /api/v1/friends/{friend_id}/invite` — sends a game room invite notification to an accepted friend.
pub async fn invite_friend_to_room(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Path(friend_id): Path<Uuid>,
    Json(payload): Json<InviteFriendPayload>,
) -> Result<Json<Value>, AppError> {
    let room_code = payload.room_code.trim().to_ascii_uppercase();
    let game_slug = payload.game_slug.trim();
    if room_code.is_empty() || game_slug.is_empty() {
        return Err(AppError::validation_failed(
            "Both `room_code` and `game_slug` are required",
        ));
    }

    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, friend_id) else {
        return Err(AppError::validation_failed(
            "You cannot invite yourself to a room",
        ));
    };

    let status = sqlx::query_scalar::<_, FriendshipStatus>(
        "SELECT status FROM friendships WHERE user_a_id = $1 AND user_b_id = $2",
    )
    .bind(user_a)
    .bind(user_b)
    .fetch_optional(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to check friendship status"))?;

    if status != Some(FriendshipStatus::Accepted) {
        return Err(AppError::forbidden(
            "You can only invite accepted friends to a room",
        ));
    }

    sqlx::query("INSERT INTO notifications (user_id, kind, payload_json) VALUES ($1, $2, $3)")
        .bind(friend_id)
        .bind(NotificationKind::Invite)
        .bind(json!({
            "room_code": room_code,
            "game_slug": game_slug,
            "inviter_id": me.id,
            "inviter_username": me.username,
            "inviter_display_name": me.display_name,
            "title": format!("{} invited you to play {game_slug}", me.display_name),
            "body": format!("Room code: {room_code}"),
        }))
        .execute(&state.pg)
        .await
        .map_err(|err| {
            tracing::error!(error = %err, %friend_id, "failed to create room invite notification");
            AppError::internal("Failed to send game invite")
        })?;

    Ok(Json(json!({ "ok": true })))
}

/// `DELETE /api/v1/friends/{user_id}` — removes an accepted friend or cancels/declines a request.
pub async fn remove_friendship(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Path(target_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, target_id) else {
        return Err(AppError::validation_failed("Invalid user ID"));
    };

    sqlx::query(
        "DELETE FROM friendships \
         WHERE user_a_id = $1 AND user_b_id = $2 AND status IN ('pending', 'accepted')",
    )
    .bind(user_a)
    .bind(user_b)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to remove friendship"))?;

    Ok(Json(json!({ "ok": true })))
}

/// `POST /api/v1/users/{user_id}/block` — blocks a user without letting a blocked user overwrite
/// an existing block placed by the other party.
pub async fn block_user(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Path(target_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, target_id) else {
        return Err(AppError::validation_failed("You cannot block yourself"));
    };

    let res = sqlx::query(
        "INSERT INTO friendships (user_a_id, user_b_id, status, requester_id, updated_at) \
         VALUES ($1, $2, 'blocked', $3, NOW()) \
         ON CONFLICT (user_a_id, user_b_id) DO UPDATE SET \
           status = 'blocked', requester_id = $3, updated_at = NOW() \
         WHERE friendships.status <> 'blocked' OR friendships.requester_id = $3",
    )
    .bind(user_a)
    .bind(user_b)
    .bind(me.id)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to block user"))?;

    if res.rows_affected() == 0 {
        return Err(AppError::forbidden(
            "Cannot modify an existing block placed by the other user",
        ));
    }

    Ok(Json(json!({ "status": "blocked", "user_id": target_id })))
}

/// `DELETE /api/v1/users/{user_id}/block` — removes a block placed by the caller.
pub async fn unblock_user(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Path(target_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let Some((user_a, user_b)) = canonical_friendship_pair(me.id, target_id) else {
        return Err(AppError::validation_failed("Invalid user ID"));
    };

    sqlx::query(
        "DELETE FROM friendships \
         WHERE user_a_id = $1 AND user_b_id = $2 AND status = 'blocked' AND requester_id = $3",
    )
    .bind(user_a)
    .bind(user_b)
    .bind(me.id)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to unblock user"))?;

    Ok(Json(json!({ "ok": true })))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebPushKeys {
    pub p256dh: String,
    pub auth: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebPushSubscription {
    pub endpoint: String,
    pub keys: WebPushKeys,
}

/// Validates that a Web Push endpoint uses HTTPS and targets a trusted push service host (SSRF allowlist).
pub fn validate_push_endpoint(endpoint: &str) -> Result<(), AppError> {
    let trimmed = endpoint.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| AppError::validation_failed("Invalid Web Push endpoint URL"))?;
    if parsed.scheme() != "https" {
        return Err(AppError::validation_failed(
            "Web Push endpoint must use HTTPS",
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::validation_failed(
            "Web Push endpoint must not contain credentials",
        ));
    }
    if parsed.port().is_some_and(|p| p != 443) {
        return Err(AppError::validation_failed(
            "Web Push endpoint must use default HTTPS port 443",
        ));
    }
    let Some(raw_host) = parsed.host_str() else {
        return Err(AppError::validation_failed("Invalid Web Push endpoint URL"));
    };
    let host = raw_host.to_ascii_lowercase();

    let allowed = ALLOWED_PUSH_HOST_SUFFIXES.iter().any(|suffix| {
        if let Some(dot_suffix) = suffix.strip_prefix('.') {
            host == dot_suffix || host.ends_with(suffix)
        } else {
            host == *suffix
        }
    });

    if !allowed {
        return Err(AppError::validation_failed(
            "Web Push endpoint host is not on the allowed push service list",
        ));
    }
    Ok(())
}

/// `POST /api/v1/push/subscribe` — stores an SSRF-validated Web Push subscription (max 5 per user).
pub async fn subscribe_web_push(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Json(sub): Json<WebPushSubscription>,
) -> Result<Json<Value>, AppError> {
    validate_push_endpoint(&sub.endpoint)?;
    if sub.keys.p256dh.trim().is_empty() || sub.keys.auth.trim().is_empty() {
        return Err(AppError::validation_failed(
            "Web Push keys (`p256dh`, `auth`) are required",
        ));
    }

    let existing = sqlx::query_scalar::<_, Value>(
        "SELECT web_push_subscriptions FROM notification_channels WHERE user_id = $1",
    )
    .bind(me.id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to read notification channels"))?;

    let mut subs: Vec<WebPushSubscription> = existing
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();

    subs.retain(|s| s.endpoint != sub.endpoint);
    if subs.len() >= MAX_WEB_PUSH_SUBSCRIPTIONS {
        subs.remove(0);
    }
    subs.push(sub);

    let encoded = serde_json::to_value(&subs)
        .map_err(|_| AppError::internal("Failed to serialize push subscriptions"))?;

    sqlx::query(
        "INSERT INTO notification_channels (user_id, web_push_subscriptions, updated_at) \
         VALUES ($1, $2, NOW()) \
         ON CONFLICT (user_id) DO UPDATE SET \
           web_push_subscriptions = EXCLUDED.web_push_subscriptions, \
           updated_at = NOW()",
    )
    .bind(me.id)
    .bind(encoded)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to save push subscription"))?;

    Ok(Json(json!({ "ok": true, "count": subs.len() })))
}

#[derive(Debug, Deserialize)]
pub struct UnsubscribePushPayload {
    pub endpoint: String,
}

/// `DELETE /api/v1/push/subscribe` — removes a stored Web Push subscription by endpoint.
pub async fn unsubscribe_web_push(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    Json(payload): Json<UnsubscribePushPayload>,
) -> Result<Json<Value>, AppError> {
    let existing = sqlx::query_scalar::<_, Value>(
        "SELECT web_push_subscriptions FROM notification_channels WHERE user_id = $1",
    )
    .bind(me.id)
    .fetch_optional(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to read notification channels"))?;

    let mut subs: Vec<WebPushSubscription> = existing
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    subs.retain(|s| s.endpoint != payload.endpoint);

    let encoded = serde_json::to_value(&subs)
        .map_err(|_| AppError::internal("Failed to serialize push subscriptions"))?;

    sqlx::query(
        "UPDATE notification_channels SET web_push_subscriptions = $2, updated_at = NOW() \
         WHERE user_id = $1",
    )
    .bind(me.id)
    .bind(encoded)
    .execute(&state.pg)
    .await
    .map_err(|_| AppError::internal("Failed to update push subscriptions"))?;

    Ok(Json(json!({ "ok": true, "count": subs.len() })))
}

/// `POST /api/v1/webhooks/telegram` — validates `X-Telegram-Bot-Api-Secret-Token` and handles bot updates.
pub async fn telegram_bot_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(update): Json<Value>,
) -> Result<Json<Value>, AppError> {
    let expected = std::env::var("TELEGRAM_WEBHOOK_SECRET")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| state.config.seat_token_secret.expose_secret().to_owned());

    let provided = headers
        .get(TELEGRAM_SECRET_HEADER)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    if !constant_time_eq(provided.as_bytes(), expected.as_bytes()) {
        return Err(AppError::unauthorized("Invalid Telegram webhook secret"));
    }

    let update_id = update.get("update_id").and_then(Value::as_i64);
    let text = update
        .get("message")
        .and_then(|m| m.get("text"))
        .and_then(Value::as_str)
        .unwrap_or("");

    if text.starts_with("/start") {
        tracing::info!(?update_id, "received Telegram bot /start update");
    }

    Ok(Json(json!({ "ok": true, "update_id": update_id })))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_endpoint_ssrf_allowlist_accepts_trusted_and_rejects_internal_hosts() {
        assert!(validate_push_endpoint("https://fcm.googleapis.com/fcm/send/abc123").is_ok());
        assert!(
            validate_push_endpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz")
                .is_ok()
        );
        assert!(validate_push_endpoint("https://web.push.apple.com/Q12345").is_ok());
        assert!(validate_push_endpoint("https://wns2-bl2p.notify.windows.com/w/?token=1").is_ok());
        // Reject SSRF attempts, HTTP, and credential-bearing URLs.
        assert!(validate_push_endpoint("http://fcm.googleapis.com/fcm/send/abc").is_err());
        assert!(validate_push_endpoint("https://127.0.0.1/internal").is_err());
        assert!(validate_push_endpoint("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_push_endpoint("https://evil.example.com/fcm.googleapis.com").is_err());
        assert!(
            validate_push_endpoint("https://fcm.googleapis.com@evil.example.com/push").is_err()
        );
    }

    #[test]
    fn constant_time_eq_checks_exact_match() {
        assert!(constant_time_eq(b"secret-token", b"secret-token"));
        assert!(!constant_time_eq(b"secret-token", b"secret-tokeN"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }
}
