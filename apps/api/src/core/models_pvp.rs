use std::cmp::Ordering;
use std::fmt;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

/// Default initial rating for newly created `pvp_ratings` rows.
pub const DEFAULT_PVP_RATING: f64 = 1500.0;

/// Maximum number of Web Push subscriptions stored per user in `notification_channels`.
pub const MAX_WEB_PUSH_SUBSCRIPTIONS: usize = 5;

/// Symmetric friendship state stored as the `PostgreSQL` `friendship_status` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "friendship_status", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum FriendshipStatus {
    Pending,
    Accepted,
    Blocked,
}

impl FriendshipStatus {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Accepted => "accepted",
            Self::Blocked => "blocked",
        }
    }
}

impl fmt::Display for FriendshipStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Modular rating calculation strategy stored as the `PostgreSQL` `rating_strategy` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "rating_strategy")]
pub enum RatingStrategy {
    #[sqlx(rename = "glicko2_1v1")]
    #[serde(rename = "glicko2_1v1")]
    Glicko21v1,
    #[sqlx(rename = "glicko2_ffa")]
    #[serde(rename = "glicko2_ffa")]
    Glicko2Ffa,
    #[sqlx(rename = "openskill_team")]
    #[serde(rename = "openskill_team")]
    OpenskillTeam,
    #[sqlx(rename = "seasonal_points")]
    #[serde(rename = "seasonal_points")]
    SeasonalPoints,
}

impl RatingStrategy {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Glicko21v1 => "glicko2_1v1",
            Self::Glicko2Ffa => "glicko2_ffa",
            Self::OpenskillTeam => "openskill_team",
            Self::SeasonalPoints => "seasonal_points",
        }
    }
}

impl fmt::Display for RatingStrategy {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Target entity category stored as the `PostgreSQL` `report_target_type` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "report_target_type", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum ReportTargetType {
    User,
    ChatMessage,
    GameRun,
}

impl ReportTargetType {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::ChatMessage => "chat_message",
            Self::GameRun => "game_run",
        }
    }
}

impl fmt::Display for ReportTargetType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Moderation lifecycle state stored as the `PostgreSQL` `report_status` enum.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ToSchema, sqlx::Type,
)]
#[sqlx(type_name = "report_status", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum ReportStatus {
    #[default]
    Open,
    Resolved,
    Dismissed,
}

impl ReportStatus {
    /// Returns the canonical `snake_case` database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Resolved => "resolved",
            Self::Dismissed => "dismissed",
        }
    }
}

impl fmt::Display for ReportStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Orders two distinct user IDs as `(user_a_id, user_b_id)` satisfying `chk_user_order`.
///
/// Returns `None` when both UUIDs are identical (self-friendship is invalid).
pub fn canonical_friendship_pair(first: Uuid, second: Uuid) -> Option<(Uuid, Uuid)> {
    match first.cmp(&second) {
        Ordering::Less => Some((first, second)),
        Ordering::Greater => Some((second, first)),
        Ordering::Equal => None,
    }
}

/// Row model for the `pvp_matches` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PvpMatchRecord {
    pub id: Uuid,
    pub room_code: String,
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub is_ranked: bool,
    pub winner_seat: Option<i16>,
    pub started_at: DateTime<Utc>,
    pub finished_at: DateTime<Utc>,
}

/// Row model for the `match_participants` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct MatchParticipantRecord {
    pub match_id: Uuid,
    pub seat: i16,
    pub user_id: Option<Uuid>,
    pub guest_label: Option<String>,
    pub team_id: Option<i16>,
    pub placement: i16,
    pub score: i64,
    pub rating_before: Option<f64>,
    pub rating_delta: Option<f64>,
    pub disconnected: bool,
}

/// Row model for the `pvp_ratings` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PvpRatingRecord {
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub strategy: RatingStrategy,
    pub rating: f64,
    pub params_json: Value,
    pub matches_played: i32,
    pub wins: i32,
    pub losses: i32,
    pub draws: i32,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `pvp_rating_history` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PvpRatingHistoryRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub match_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub rating_after: f64,
    pub delta: f64,
    pub params_after_json: Value,
    pub created_at: DateTime<Utc>,
}

/// Row model for the `friendships` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct FriendshipRecord {
    pub user_a_id: Uuid,
    pub user_b_id: Uuid,
    pub status: FriendshipStatus,
    pub requester_id: Uuid,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `ai_brain_states` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AiBrainStateRecord {
    pub game_slug: String,
    pub mode_id: String,
    pub variant: String,
    pub state_json: Value,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `notification_channels` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct NotificationChannelRecord {
    pub user_id: Uuid,
    pub web_push_subscriptions: Value,
    pub telegram_chat_id: Option<i64>,
    pub preferences_json: Value,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `user_reports` table (Migration 0004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct UserReportRecord {
    pub id: Uuid,
    pub reporter_id: Uuid,
    pub target_type: ReportTargetType,
    pub target_id: String,
    pub reason: String,
    pub details: String,
    pub evidence_snapshot_json: Value,
    pub status: ReportStatus,
    pub resolved_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn friendship_status_round_trips_as_snake_case() -> Result<(), Box<dyn std::error::Error>> {
        for (status, expected) in [
            (FriendshipStatus::Pending, "pending"),
            (FriendshipStatus::Accepted, "accepted"),
            (FriendshipStatus::Blocked, "blocked"),
        ] {
            assert_eq!(status.as_str(), expected);
            assert_eq!(status.to_string(), expected);
            let encoded = serde_json::to_string(&status)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: FriendshipStatus = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, status);
        }

        Ok(())
    }

    #[test]
    fn rating_strategy_round_trips_as_exact_pg_enum_names() -> Result<(), Box<dyn std::error::Error>>
    {
        for (strategy, expected) in [
            (RatingStrategy::Glicko21v1, "glicko2_1v1"),
            (RatingStrategy::Glicko2Ffa, "glicko2_ffa"),
            (RatingStrategy::OpenskillTeam, "openskill_team"),
            (RatingStrategy::SeasonalPoints, "seasonal_points"),
        ] {
            assert_eq!(strategy.as_str(), expected);
            assert_eq!(strategy.to_string(), expected);
            let encoded = serde_json::to_string(&strategy)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: RatingStrategy = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, strategy);
        }

        Ok(())
    }

    #[test]
    fn report_enums_round_trip_as_snake_case() -> Result<(), Box<dyn std::error::Error>> {
        assert_eq!(ReportStatus::default(), ReportStatus::Open);

        for (target, expected) in [
            (ReportTargetType::User, "user"),
            (ReportTargetType::ChatMessage, "chat_message"),
            (ReportTargetType::GameRun, "game_run"),
        ] {
            assert_eq!(target.as_str(), expected);
            assert_eq!(target.to_string(), expected);
            let encoded = serde_json::to_string(&target)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: ReportTargetType = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, target);
        }

        for (status, expected) in [
            (ReportStatus::Open, "open"),
            (ReportStatus::Resolved, "resolved"),
            (ReportStatus::Dismissed, "dismissed"),
        ] {
            assert_eq!(status.as_str(), expected);
            assert_eq!(status.to_string(), expected);
            let encoded = serde_json::to_string(&status)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: ReportStatus = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, status);
        }

        Ok(())
    }

    #[test]
    fn canonical_friendship_pair_orders_distinct_uuids_and_rejects_self() {
        let low = Uuid::from_u128(1);
        let high = Uuid::from_u128(2);

        assert_eq!(canonical_friendship_pair(low, high), Some((low, high)));
        assert_eq!(canonical_friendship_pair(high, low), Some((low, high)));
        assert_eq!(canonical_friendship_pair(low, low), None);
    }
}
