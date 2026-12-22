use std::fmt;

use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::core::models_runs::DeviceType;
use crate::modules::catalog::manifest::ModeSortOrder;

/// Default page size for `GET /api/v1/leaderboards/{slug}/{mode}`.
pub const DEFAULT_LEADERBOARD_LIMIT: u32 = 50;

/// Maximum permitted `limit` for `GET /api/v1/leaderboards/{slug}/{mode}`.
pub const MAX_LEADERBOARD_LIMIT: u32 = 100;

/// Neighbor radius used for `scope=around_me` (`±5` neighbors).
pub const AROUND_ME_RADIUS: usize = 5;

/// Device bucket filter for leaderboard queries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum LeaderboardDeviceFilter {
    #[default]
    All,
    Desktop,
    Mobile,
}

impl LeaderboardDeviceFilter {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
        }
    }
}

impl From<DeviceType> for LeaderboardDeviceFilter {
    fn from(device: DeviceType) -> Self {
        match device {
            DeviceType::Desktop => Self::Desktop,
            DeviceType::Mobile => Self::Mobile,
        }
    }
}

impl fmt::Display for LeaderboardDeviceFilter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Time window bucket for leaderboard queries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LeaderboardPeriod {
    #[default]
    AllTime,
    Weekly,
    Daily,
}

impl LeaderboardPeriod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AllTime => "all_time",
            Self::Weekly => "weekly",
            Self::Daily => "daily",
        }
    }
}

impl fmt::Display for LeaderboardPeriod {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Audience scope for leaderboard queries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LeaderboardScope {
    #[default]
    All,
    Friends,
    AroundMe,
}

impl LeaderboardScope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Friends => "friends",
            Self::AroundMe => "around_me",
        }
    }
}

impl fmt::Display for LeaderboardScope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

const fn default_limit() -> u32 {
    DEFAULT_LEADERBOARD_LIMIT
}

/// Query parameters for `GET /api/v1/leaderboards/{slug}/{mode}`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LeaderboardQuery {
    /// Device filter (`all`, `desktop`, or `mobile`). Defaults to `all`.
    #[serde(default)]
    pub device: LeaderboardDeviceFilter,
    /// Time bucket (`all_time`, `weekly`, or `daily`). Defaults to `all_time`.
    #[serde(default)]
    pub period: LeaderboardPeriod,
    /// Optional season identifier. Defaults to the game's `current_season_id`.
    #[serde(default)]
    pub season: Option<i32>,
    /// Audience scope (`all`, `friends`, or `around_me`). Defaults to `all`.
    #[serde(default)]
    pub scope: LeaderboardScope,
    /// Maximum number of entries to return (`1..=100`, default `50`).
    #[serde(default = "default_limit")]
    pub limit: u32,
}

/// A single ranked row returned by `GET /api/v1/leaderboards/{slug}/{mode}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct LeaderboardEntryDto {
    /// Exact 1-based rank on the leaderboard (`#1` is the best score).
    pub rank: u64,
    pub user_id: Uuid,
    pub username: String,
    pub display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    pub level: i32,
    pub score: i64,
    pub is_me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating_rd: Option<f64>,
}

/// Authenticated caller's exact standing on the requested leaderboard.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LeaderboardMeDto {
    /// Exact 1-based rank (`#N of total_players`).
    pub rank: u64,
    pub total_players: u64,
    pub score: i64,
}

/// Response payload for `GET /api/v1/leaderboards/{slug}/{mode}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct LeaderboardResponse {
    pub game_slug: String,
    pub mode_id: String,
    pub season_id: i32,
    pub sort_order: ModeSortOrder,
    pub device: LeaderboardDeviceFilter,
    pub period: LeaderboardPeriod,
    pub period_key: String,
    pub scope: LeaderboardScope,
    pub total_players: u64,
    pub entries: Vec<LeaderboardEntryDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub me: Option<LeaderboardMeDto>,
}
