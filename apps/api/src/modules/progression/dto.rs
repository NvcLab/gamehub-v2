use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::modules::leaderboards::DEFAULT_LEADERBOARD_LIMIT;

const fn default_season_limit() -> u32 {
    DEFAULT_LEADERBOARD_LIMIT
}

/// Query parameters for `GET /api/v1/leaderboards/platform/season`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct SeasonLeaderboardQuery {
    /// Optional global season identifier (`>= 1`). Defaults to `platform_settings.current_global_season.id`.
    #[serde(default)]
    pub season: Option<i32>,
    /// Maximum number of ranked entries to return (`1..=100`, default `50`).
    #[serde(default = "default_season_limit")]
    pub limit: u32,
}

/// A single ranked player row on `GET /api/v1/leaderboards/platform/season`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SeasonLeaderboardEntryDto {
    /// Exact 1-based seasonal rank (`#1` has the highest seasonal XP).
    pub rank: u64,
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    pub seasonal_xp: i64,
    pub seasonal_level: i32,
    pub eternal_level: i32,
    pub is_me: bool,
}

/// Authenticated caller's standing on the seasonal XP leaderboard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SeasonLeaderboardMeDto {
    pub rank: u64,
    pub total_players: u64,
    pub seasonal_xp: i64,
    pub seasonal_level: i32,
}

/// Response payload for `GET /api/v1/leaderboards/platform/season`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SeasonLeaderboardResponse {
    pub season_id: i32,
    pub season_name: String,
    pub total_players: u64,
    pub entries: Vec<SeasonLeaderboardEntryDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub me: Option<SeasonLeaderboardMeDto>,
}
