use std::fmt;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::core::models::{UserRecord, UserRole};

/// Request body for `POST /api/v1/auth/telegram-miniapp`.
#[derive(Clone, Deserialize, ToSchema)]
pub struct TelegramMiniAppAuthRequest {
    /// Raw signed `Telegram.WebApp.initData` query string from Telegram Mini App.
    pub init_data: String,
}

impl fmt::Debug for TelegramMiniAppAuthRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TelegramMiniAppAuthRequest")
            .field("init_data", &"[REDACTED]")
            .finish()
    }
}

/// Response payload returned by `GET /api/v1/me` and `PATCH /api/v1/me/profile`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct MeResponse {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub role: UserRole,
    pub xp: i64,
    pub level: i32,
    pub daily_streak: i32,
    pub streak_freezes_left: i16,
    pub profile_json: Value,
    pub chat_muted_until: Option<DateTime<Utc>>,
    pub leaderboard_banned: bool,
    pub unread_notifications: i64,
    pub total_playtime_sec: i64,
    pub unlocks: Vec<String>,
}

impl From<UserRecord> for MeResponse {
    fn from(user: UserRecord) -> Self {
        Self {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
            role: user.role,
            xp: user.xp,
            level: user.level,
            daily_streak: user.daily_streak,
            streak_freezes_left: user.streak_freezes_left,
            profile_json: user.profile_json,
            chat_muted_until: user.chat_muted_until,
            leaderboard_banned: user.leaderboard_banned,
            unread_notifications: 0,
            total_playtime_sec: 0,
            unlocks: Vec::new(),
        }
    }
}

/// Response body for `POST /api/v1/auth/telegram-miniapp`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct TelegramMiniAppAuthResponse {
    /// Signed API Bearer session token usable on `/api/v1/*` and `/api/v1/ws/ticket`.
    pub access_token: String,
    /// Token type (`"Bearer"`).
    pub token_type: String,
    /// Session token lifetime in seconds.
    pub expires_in_sec: u64,
    /// Authenticated user projection.
    pub user: MeResponse,
}

impl fmt::Debug for TelegramMiniAppAuthResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TelegramMiniAppAuthResponse")
            .field("access_token", &"[REDACTED]")
            .field("token_type", &self.token_type)
            .field("expires_in_sec", &self.expires_in_sec)
            .field("user", &self.user)
            .finish()
    }
}

/// Response body for `POST /api/v1/ws/ticket`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct WsTicketResponse {
    /// One-time 32-byte `CSPRNG` `base64url` ticket for `/ws?ticket=...`.
    pub ticket: String,
    /// Ticket expiration window in seconds (15 seconds).
    pub expires_in_sec: u64,
}

impl fmt::Debug for WsTicketResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("WsTicketResponse")
            .field("ticket", &"[REDACTED]")
            .field("expires_in_sec", &self.expires_in_sec)
            .finish()
    }
}
