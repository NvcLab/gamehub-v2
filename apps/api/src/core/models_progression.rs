use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

/// Achievement progression style stored as the `PostgreSQL` `achievement_kind` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "achievement_kind", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum AchievementKind {
    OneShot,
    Tiered,
    Secret,
}

impl AchievementKind {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OneShot => "one_shot",
            Self::Tiered => "tiered",
            Self::Secret => "secret",
        }
    }
}

impl fmt::Display for AchievementKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Origin of a cosmetic or reward unlock stored as the `PostgreSQL` `unlock_source` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "unlock_source", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum UnlockSource {
    Level,
    Achievement,
    RedeemCode,
    Tournament,
    Admin,
    RewardedAd,
}

impl UnlockSource {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Level => "level",
            Self::Achievement => "achievement",
            Self::RedeemCode => "redeem_code",
            Self::Tournament => "tournament",
            Self::Admin => "admin",
            Self::RewardedAd => "rewarded_ad",
        }
    }
}

impl fmt::Display for UnlockSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Notification category stored as the `PostgreSQL` `notification_kind` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "notification_kind", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum NotificationKind {
    Invite,
    FriendRequest,
    Achievement,
    Challenge,
    Announcement,
    System,
}

impl NotificationKind {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Invite => "invite",
            Self::FriendRequest => "friend_request",
            Self::Achievement => "achievement",
            Self::Challenge => "challenge",
            Self::Announcement => "announcement",
            Self::System => "system",
        }
    }
}

impl fmt::Display for NotificationKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Row model for the `daily_challenges` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct DailyChallengeRecord {
    pub daily_date: NaiveDate,
    pub game_slug: String,
    pub mode_id: String,
    pub seed: String,
    pub config_json: Value,
    pub created_at: DateTime<Utc>,
}

/// Row model for the `achievements` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AchievementRecord {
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

/// Row model for the `user_achievements` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct UserAchievementRecord {
    pub user_id: Uuid,
    pub achievement_id: String,
    pub tier_unlocked: i16,
    pub progress_value: i64,
    pub unlocked_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `seasonal_xp` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SeasonalXpRecord {
    pub user_id: Uuid,
    pub season_id: i32,
    pub xp: i64,
    pub level: i32,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `user_unlocks` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct UserUnlockRecord {
    pub user_id: Uuid,
    pub kind: String,
    pub item_id: String,
    pub source: UnlockSource,
    pub metadata_json: Value,
    pub unlocked_at: DateTime<Utc>,
}

/// Row model for the `notifications` table (Migration 0003).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct NotificationRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub kind: NotificationKind,
    pub payload_json: Value,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn achievement_kind_serializes_and_deserializes_as_snake_case()
    -> Result<(), Box<dyn std::error::Error>> {
        for (kind, expected) in [
            (AchievementKind::OneShot, "one_shot"),
            (AchievementKind::Tiered, "tiered"),
            (AchievementKind::Secret, "secret"),
        ] {
            assert_eq!(kind.as_str(), expected);
            assert_eq!(kind.to_string(), expected);
            let encoded = serde_json::to_string(&kind)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: AchievementKind = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, kind);
        }

        Ok(())
    }

    #[test]
    fn unlock_source_serializes_and_deserializes_as_snake_case()
    -> Result<(), Box<dyn std::error::Error>> {
        for (source, expected) in [
            (UnlockSource::Level, "level"),
            (UnlockSource::Achievement, "achievement"),
            (UnlockSource::RedeemCode, "redeem_code"),
            (UnlockSource::Tournament, "tournament"),
            (UnlockSource::Admin, "admin"),
            (UnlockSource::RewardedAd, "rewarded_ad"),
        ] {
            assert_eq!(source.as_str(), expected);
            assert_eq!(source.to_string(), expected);
            let encoded = serde_json::to_string(&source)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: UnlockSource = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, source);
        }

        Ok(())
    }

    #[test]
    fn notification_kind_serializes_and_deserializes_as_snake_case()
    -> Result<(), Box<dyn std::error::Error>> {
        for (kind, expected) in [
            (NotificationKind::Invite, "invite"),
            (NotificationKind::FriendRequest, "friend_request"),
            (NotificationKind::Achievement, "achievement"),
            (NotificationKind::Challenge, "challenge"),
            (NotificationKind::Announcement, "announcement"),
            (NotificationKind::System, "system"),
        ] {
            assert_eq!(kind.as_str(), expected);
            assert_eq!(kind.to_string(), expected);
            let encoded = serde_json::to_string(&kind)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: NotificationKind = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, kind);
        }

        Ok(())
    }
}
