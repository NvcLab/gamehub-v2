use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use utoipa::ToSchema;
use uuid::Uuid;

/// Maximum allowed size of a compressed `game_runs.replay_blob` (64 KiB).
pub const MAX_REPLAY_BLOB_BYTES: usize = 65_536;

/// Maximum allowed serialized JSON text length of `game_saves.payload_json` (256 KiB).
pub const MAX_GAME_SAVE_PAYLOAD_BYTES: usize = 262_144;

/// Device form factor stored as the `PostgreSQL` `device_type` enum.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ToSchema, sqlx::Type,
)]
#[sqlx(type_name = "device_type", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum DeviceType {
    #[default]
    Desktop,
    Mobile,
}

impl DeviceType {
    /// Returns the canonical lowercase database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
        }
    }
}

impl fmt::Display for DeviceType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Server-side anti-cheat verdict stored as the `PostgreSQL` `anticheat_status` enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema, sqlx::Type)]
#[sqlx(type_name = "anticheat_status", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum AnticheatStatus {
    Verified,
    Flagged,
    Rejected,
}

impl AnticheatStatus {
    /// Returns the canonical lowercase database and API representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Verified => "verified",
            Self::Flagged => "flagged",
            Self::Rejected => "rejected",
        }
    }
}

impl fmt::Display for AnticheatStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Row model for the `game_runs` table (Migration 0002).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct GameRunRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub engine_version: i16,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub score: i64,
    pub duration_ms: i32,
    pub is_daily: bool,
    pub daily_date: Option<NaiveDate>,
    pub seed: String,
    pub metadata_json: Value,
    pub replay_sha256: Option<Vec<u8>>,
    pub replay_blob: Option<Vec<u8>>,
    pub anticheat_status: AnticheatStatus,
    pub anticheat_reason: Option<String>,
    pub match_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

/// Row model for the `best_scores` table (Migration 0002).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct BestScoreRecord {
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub best_score: i64,
    pub best_run_id: Uuid,
    pub updated_at: DateTime<Utc>,
}

/// Row model for the `user_game_stats` table (Migration 0002).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct UserGameStatsRecord {
    pub user_id: Uuid,
    pub game_slug: String,
    pub playtime_sec: i64,
    pub sessions_count: i32,
    pub last_played_at: DateTime<Utc>,
}

/// Row model for the `game_saves` table (Migration 0002).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct GameSaveRecord {
    pub user_id: Uuid,
    pub game_slug: String,
    pub schema_version: i32,
    pub revision: i64,
    pub device_label: String,
    pub payload_json: Value,
    pub updated_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_type_serializes_and_deserializes_as_lowercase()
    -> Result<(), Box<dyn std::error::Error>> {
        assert_eq!(DeviceType::default(), DeviceType::Desktop);

        for (device, expected) in [
            (DeviceType::Desktop, "desktop"),
            (DeviceType::Mobile, "mobile"),
        ] {
            assert_eq!(device.as_str(), expected);
            assert_eq!(device.to_string(), expected);
            let encoded = serde_json::to_string(&device)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: DeviceType = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, device);
        }

        Ok(())
    }

    #[test]
    fn anticheat_status_serializes_and_deserializes_as_lowercase()
    -> Result<(), Box<dyn std::error::Error>> {
        for (status, expected) in [
            (AnticheatStatus::Verified, "verified"),
            (AnticheatStatus::Flagged, "flagged"),
            (AnticheatStatus::Rejected, "rejected"),
        ] {
            assert_eq!(status.as_str(), expected);
            assert_eq!(status.to_string(), expected);
            let encoded = serde_json::to_string(&status)?;
            assert_eq!(encoded, format!("\"{expected}\""));
            let decoded: AnticheatStatus = serde_json::from_str(&encoded)?;
            assert_eq!(decoded, status);
        }

        Ok(())
    }
}
