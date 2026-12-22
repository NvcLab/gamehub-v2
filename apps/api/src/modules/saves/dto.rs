use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

use crate::core::models_runs::GameSaveRecord;

/// Maximum permitted byte length of `device_label`.
pub const MAX_DEVICE_LABEL_BYTES: usize = 120;

/// Request body for `PUT /api/v1/games/{slug}/save`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct PutGameSaveRequest {
    /// Game-defined save schema version (`>= 1`).
    pub schema_version: i32,
    /// Last revision known by the client (`0` for initial creation).
    pub expected_revision: i64,
    /// Optional human-readable device identifier (e.g. `"Desktop Chrome"`, `"iPhone Safari"`).
    #[serde(default)]
    pub device_label: String,
    /// Arbitrary JSON save payload (`<= 256 KiB` serialized).
    pub payload_json: Value,
    /// When `true`, bypasses optimistic revision check and forcibly overwrites the server save.
    #[serde(default)]
    pub force: bool,
}

/// Response body returned by `GET /api/v1/games/{slug}/save` and `PUT /api/v1/games/{slug}/save`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GameSaveResponse {
    pub schema_version: i32,
    pub revision: i64,
    pub device_label: String,
    pub payload_json: Value,
    pub updated_at: DateTime<Utc>,
    /// Server-computed seconds elapsed since `updated_at` (`>= 0`), used for offline progress.
    pub elapsed_sec: i64,
}

impl GameSaveResponse {
    /// Builds a [`GameSaveResponse`] computing `elapsed_sec = max(0, now - updated_at)`.
    pub fn from_record_at(record: GameSaveRecord, now: DateTime<Utc>) -> Self {
        let elapsed_sec = (now - record.updated_at).num_seconds().max(0);
        Self {
            schema_version: record.schema_version,
            revision: record.revision,
            device_label: record.device_label,
            payload_json: record.payload_json,
            updated_at: record.updated_at,
            elapsed_sec,
        }
    }
}

/// Response body returned by `DELETE /api/v1/games/{slug}/save`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DeleteGameSaveResponse {
    pub deleted: bool,
}
