use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::core::models_runs::{AnticheatStatus, DeviceType, GameRunRecord, UserGameStatsRecord};
use crate::modules::achievements::dto::UnlockedAchievementDto;

/// Request body for `POST /api/v1/runs/start`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct StartRunRequest {
    pub game_slug: String,
    pub mode_id: String,
    #[serde(default)]
    pub device_type: DeviceType,
    #[serde(default)]
    pub is_daily: bool,
    #[serde(default)]
    pub daily_date: Option<NaiveDate>,
    #[serde(default)]
    pub challenge_run_id: Option<Uuid>,
}

/// Response body returned by `POST /api/v1/runs/start`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct StartRunResponse {
    pub run_token: String,
    pub seed: String,
    pub engine_version: i16,
    pub expires_in_sec: u64,
}

/// Request body for `POST /api/v1/runs/submit`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SubmitRunRequest {
    pub run_token: String,
    pub score: i64,
    pub duration_ms: i32,
    #[serde(default)]
    pub metadata: Value,
    /// Optional `zstd`-compressed `postcard` replay encoded in base64 (decoded binary <= 64 KiB).
    #[serde(default)]
    pub replay_blob: Option<String>,
}

/// Response body returned by `POST /api/v1/runs/submit`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SubmitRunResponse {
    pub run_id: Uuid,
    pub anticheat_status: AnticheatStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anticheat_reason: Option<String>,
    pub is_new_best: bool,
    pub score: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rank: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_players: Option<u64>,
    #[serde(default)]
    pub xp_gained: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eternal_level: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seasonal_level: Option<i32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub new_unlocks: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daily_streak: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freeze_consumed: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unlocked_achievements: Vec<UnlockedAchievementDto>,
}

/// Public run details returned by `GET /api/v1/runs/{run_id}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RunDetailResponse {
    pub run_id: Uuid,
    pub user_id: Uuid,
    pub game_slug: String,
    pub mode_id: String,
    pub engine_version: i16,
    pub season_id: i32,
    pub device_type: DeviceType,
    pub score: i64,
    pub duration_ms: i32,
    pub is_daily: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub daily_date: Option<NaiveDate>,
    pub seed: String,
    pub metadata: Value,
    pub anticheat_status: AnticheatStatus,
    pub has_replay: bool,
    pub created_at: DateTime<Utc>,
}

impl From<GameRunRecord> for RunDetailResponse {
    fn from(run: GameRunRecord) -> Self {
        Self {
            run_id: run.id,
            user_id: run.user_id,
            game_slug: run.game_slug,
            mode_id: run.mode_id,
            engine_version: run.engine_version,
            season_id: run.season_id,
            device_type: run.device_type,
            score: run.score,
            duration_ms: run.duration_ms,
            is_daily: run.is_daily,
            daily_date: run.daily_date,
            seed: run.seed,
            metadata: run.metadata_json,
            anticheat_status: run.anticheat_status,
            has_replay: run.replay_blob.is_some(),
            created_at: run.created_at,
        }
    }
}

/// Request body for `POST /api/v1/games/{slug}/playtime`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RecordPlaytimeRequest {
    pub delta_sec: i64,
}

/// Response body returned by `POST /api/v1/games/{slug}/playtime`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct PlaytimeResponse {
    pub game_slug: String,
    pub playtime_sec: i64,
    pub sessions_count: i32,
    pub last_played_at: DateTime<Utc>,
}

impl From<UserGameStatsRecord> for PlaytimeResponse {
    fn from(stats: UserGameStatsRecord) -> Self {
        Self {
            game_slug: stats.game_slug,
            playtime_sec: stats.playtime_sec,
            sessions_count: stats.sessions_count,
            last_played_at: stats.last_played_at,
        }
    }
}
