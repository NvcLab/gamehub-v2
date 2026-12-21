use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

/// Well-known keys seeded in `platform_settings` by Migration 0001.
pub mod platform_setting_keys {
    pub const MAINTENANCE_MODE: &str = "maintenance_mode";
    pub const FEATURE_FLAGS: &str = "feature_flags";
    pub const ADS_CONFIG: &str = "ads_config";
    pub const CURRENT_GLOBAL_SEASON: &str = "current_global_season";
    pub const CHAT_STOPWORDS: &str = "chat_stopwords";
    pub const XP_EVENT_CONFIG: &str = "xp_event_config";

    /// All default platform setting keys seeded by Migration 0001.
    pub const ALL_DEFAULT_KEYS: [&str; 6] = [
        MAINTENANCE_MODE,
        FEATURE_FLAGS,
        ADS_CONFIG,
        CURRENT_GLOBAL_SEASON,
        CHAT_STOPWORDS,
        XP_EVENT_CONFIG,
    ];
}

/// Platform-wide RBAC role stored as the `PostgreSQL` `user_role` enum.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, ToSchema, sqlx::Type,
)]
#[sqlx(type_name = "user_role", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum UserRole {
    #[default]
    User,
    Moderator,
    Admin,
}

impl UserRole {
    /// Returns the canonical lowercase database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Moderator => "moderator",
            Self::Admin => "admin",
        }
    }
}

impl fmt::Display for UserRole {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Row model for the `users` table (Migration 0001).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct UserRecord {
    pub id: Uuid,
    pub idwick_sub: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub role: UserRole,
    pub is_banned: bool,
    pub banned_until: Option<DateTime<Utc>>,
    pub chat_muted_until: Option<DateTime<Utc>>,
    pub leaderboard_banned: bool,
    pub xp: i64,
    pub level: i32,
    pub daily_streak: i32,
    pub daily_last_completed: Option<NaiveDate>,
    pub streak_freezes_left: i16,
    pub streak_freeze_reset_at: NaiveDate,
    pub profile_json: Value,
    pub anonymized_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

/// Row model for the `games` table (Migration 0001).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct GameRecord {
    pub slug: String,
    pub version: String,
    pub engine_version: i16,
    pub current_season_id: i32,
    pub category: String,
    pub accent: String,
    pub config_json: Value,
    pub admin_overrides_json: Value,
    pub is_enabled: bool,
    pub is_featured: bool,
    pub sort_order: i32,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `platform_settings` table (Migration 0001).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct PlatformSettingRecord {
    pub key: String,
    pub value_json: Value,
    pub updated_by: Option<Uuid>,
    pub updated_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_role_serializes_and_deserializes_as_lowercase() -> Result<(), Box<dyn std::error::Error>>
    {
        assert_eq!(UserRole::default(), UserRole::User);

        for (role, expected) in [
            (UserRole::User, "user"),
            (UserRole::Moderator, "moderator"),
            (UserRole::Admin, "admin"),
        ] {
            assert_eq!(role.as_str(), expected);
            assert_eq!(role.to_string(), expected);
            let encoded = serde_json::to_string(&role)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: UserRole = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, role);
        }

        Ok(())
    }
}
