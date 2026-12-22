use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

/// A single Daily Challenge entry returned by `GET /api/v1/daily/today`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DailyChallengeItemDto {
    pub game_slug: String,
    pub mode_id: String,
    pub seed: String,
    pub config: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_best_score: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_rank: Option<u64>,
    pub total_players: u64,
}

/// Authenticated user's Daily Challenge streak and freeze allowance summary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DailyStreakSummaryDto {
    pub current_streak: i32,
    pub freezes_left: i16,
    pub completed_today: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_completed_date: Option<NaiveDate>,
}

/// Response payload returned by `GET /api/v1/daily/today`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DailyTodayResponse {
    pub date: NaiveDate,
    pub resets_at_utc: DateTime<Utc>,
    pub seconds_until_reset: u64,
    pub challenges: Vec<DailyChallengeItemDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub streak: Option<DailyStreakSummaryDto>,
}

/// Practice-only past Daily Challenge entry returned by `GET /api/v1/daily/{date}/archive`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DailyArchiveChallengeDto {
    pub game_slug: String,
    pub mode_id: String,
    pub seed: String,
    pub config: Value,
    pub is_practice: bool,
}

/// Response payload returned by `GET /api/v1/daily/{date}/archive`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DailyArchiveResponse {
    pub date: NaiveDate,
    pub is_practice: bool,
    pub challenges: Vec<DailyArchiveChallengeDto>,
}
