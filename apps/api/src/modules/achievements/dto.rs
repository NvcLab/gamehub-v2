use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::core::models_progression::{AchievementKind, NotificationKind, NotificationRecord};

/// Default page limit for `GET /api/v1/notifications`.
pub const DEFAULT_NOTIFICATIONS_LIMIT: u32 = 50;

/// Maximum page limit for `GET /api/v1/notifications`.
pub const MAX_NOTIFICATIONS_LIMIT: u32 = 100;

/// Maximum explicit IDs accepted by `POST /api/v1/notifications/read`.
pub const MAX_MARK_READ_IDS: usize = 200;

const fn default_notifications_limit() -> u32 {
    DEFAULT_NOTIFICATIONS_LIMIT
}

/// Summary of an achievement newly unlocked or tiered up during a verified run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct UnlockedAchievementDto {
    pub achievement_id: String,
    pub tier: i16,
    pub xp_reward: i32,
    pub icon: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unlock_item_id: Option<String>,
    #[serde(default)]
    pub locales: Value,
}

/// Query parameters for `GET /api/v1/achievements`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AchievementsQuery {
    /// Optional game slug filter (`snake`, `2048`, etc.). Omit to return all platform and game achievements.
    #[serde(default)]
    pub game_slug: Option<String>,
}

/// Localized title and description for one language.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AchievementLocaleDto {
    pub title: String,
    pub description: String,
}

/// Bilingual EN/RU strings for an achievement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AchievementLocalesDto {
    pub en: AchievementLocaleDto,
    pub ru: AchievementLocaleDto,
}

impl AchievementLocalesDto {
    /// Masked placeholder returned for secret achievements that the caller has not yet unlocked.
    pub fn hidden_secret() -> Self {
        Self {
            en: AchievementLocaleDto {
                title: "Secret achievement".to_owned(),
                description: String::new(),
            },
            ru: AchievementLocaleDto {
                title: "Секретное достижение".to_owned(),
                description: String::new(),
            },
        }
    }

    /// Parses EN/RU titles and descriptions from `achievements.locales_json`.
    pub fn from_json(value: &Value, fallback_id: &str) -> Self {
        let parse_lang = |lang: &str| {
            let entry = value.get(lang).and_then(Value::as_object);
            let title = entry
                .and_then(|obj| obj.get("title"))
                .and_then(Value::as_str)
                .map_or_else(|| fallback_id.to_owned(), str::to_owned);
            let description = entry
                .and_then(|obj| obj.get("description"))
                .and_then(Value::as_str)
                .map_or_else(String::new, str::to_owned);
            AchievementLocaleDto { title, description }
        };

        Self {
            en: parse_lang("en"),
            ru: parse_lang("ru"),
        }
    }
}

/// Tier target and reward metadata exposed for `tiered` achievements.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AchievementTierDto {
    pub tier: i16,
    pub target: i64,
    pub xp_reward: i32,
}

/// Public or caller-enriched achievement catalog entry returned by `GET /api/v1/achievements`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct AchievementItemDto {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_slug: Option<String>,
    pub kind: AchievementKind,
    pub icon: String,
    pub xp_reward: i32,
    pub is_secret: bool,
    /// `true` when `kind == "secret"` and the caller has not unlocked this achievement yet.
    pub is_hidden: bool,
    pub locales: AchievementLocalesDto,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tiers: Vec<AchievementTierDto>,
    /// Declarative unlock rule; strictly omitted when `is_hidden == true`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule: Option<Value>,
    /// Percentage (`0.0..=100.0`) of active players who have unlocked this achievement.
    pub rarity_percent: f64,
    pub unlocked: bool,
    pub tier_unlocked: i16,
    pub progress_value: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unlocked_at: Option<DateTime<Utc>>,
}

/// Response payload for `GET /api/v1/achievements`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct AchievementsListResponse {
    pub items: Vec<AchievementItemDto>,
    pub total: usize,
    pub unlocked_count: usize,
}

/// Query parameters for `GET /api/v1/notifications`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct NotificationsQuery {
    /// Maximum number of notifications to return (`1..=100`, default `50`).
    #[serde(default = "default_notifications_limit")]
    pub limit: u32,
    /// When `true`, returns only unread notifications (`read_at IS NULL`).
    #[serde(default)]
    pub unread_only: bool,
}

/// Single notification row returned by `GET /api/v1/notifications`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct NotificationItemDto {
    pub id: Uuid,
    pub kind: NotificationKind,
    pub payload: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

impl From<NotificationRecord> for NotificationItemDto {
    fn from(record: NotificationRecord) -> Self {
        Self {
            id: record.id,
            kind: record.kind,
            payload: record.payload_json,
            read_at: record.read_at,
            created_at: record.created_at,
        }
    }
}

/// Response payload for `GET /api/v1/notifications`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct NotificationsListResponse {
    pub items: Vec<NotificationItemDto>,
    pub unread_count: i64,
}

/// Request body for `POST /api/v1/notifications/read`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct MarkNotificationsReadRequest {
    /// Explicit notification UUIDs to mark as read.
    #[serde(default)]
    pub ids: Option<Vec<Uuid>>,
    /// When `true`, marks all unread notifications for the caller as read.
    #[serde(default)]
    pub all: bool,
}

/// Response body for `POST /api/v1/notifications/read`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct MarkNotificationsReadResponse {
    pub marked_read: u64,
    pub unread_count: i64,
}
