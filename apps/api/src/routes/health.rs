use std::sync::OnceLock;

use axum::Json;
use axum::extract::State;
use chrono::{DateTime, Utc};
use http::StatusCode;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::core::state::AppState;

static PROCESS_STARTED_AT: OnceLock<DateTime<Utc>> = OnceLock::new();

/// Returns the UTC timestamp when this API process first initialized build metadata.
#[must_use]
pub fn runtime_started_at() -> DateTime<Utc> {
    *PROCESS_STARTED_AT.get_or_init(Utc::now)
}

/// Returns `APP_VERSION` from environment (when non-empty), falling back to `CARGO_PKG_VERSION`.
#[must_use]
pub fn runtime_version() -> String {
    std::env::var("APP_VERSION")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_owned())
}

/// Returns the short (7-character) `GIT_SHA` when provided via environment.
#[must_use]
pub fn runtime_git_sha() -> Option<String> {
    std::env::var("GIT_SHA")
        .ok()
        .map(|v| v.trim().chars().take(7).collect::<String>())
        .filter(|v| !v.is_empty())
}

/// Returns `BUILD_TIMESTAMP` from environment, or falls back to process `started_at` in RFC3339.
#[must_use]
pub fn runtime_built_at() -> String {
    std::env::var("BUILD_TIMESTAMP")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| runtime_started_at().to_rfc3339())
}

/// Overall service health status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum HealthStatus {
    Ok,
    Degraded,
}

/// Individual backing dependency health status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DependencyStatus {
    Ok,
    Error,
}

/// JSON payload returned by `GET /api/v1/health`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HealthResponse {
    pub status: HealthStatus,
    pub postgres: DependencyStatus,
    pub valkey: DependencyStatus,
    pub version: String,
}

/// Checks liveness of `apps/api`, `PostgreSQL` 18 (`SELECT 1`), and `Valkey` 9 (`PING`).
#[utoipa::path(
    get,
    path = "/api/v1/health",
    tag = "system",
    responses(
        (status = 200, description = "All dependencies are healthy", body = HealthResponse),
        (status = 503, description = "One or more dependencies are degraded", body = HealthResponse),
    )
)]
pub async fn health_check(State(state): State<AppState>) -> (StatusCode, Json<HealthResponse>) {
    let (pg_res, valkey_res) = tokio::join!(
        state.health_probe.check_postgres(),
        state.health_probe.check_valkey(),
    );

    let postgres = match pg_res {
        Ok(()) => DependencyStatus::Ok,
        Err(err) => {
            tracing::warn!(error = %err, "postgres health probe failed");
            DependencyStatus::Error
        }
    };

    let valkey = match valkey_res {
        Ok(()) => DependencyStatus::Ok,
        Err(err) => {
            tracing::warn!(error = %err, "valkey health probe failed");
            DependencyStatus::Error
        }
    };

    let healthy = postgres == DependencyStatus::Ok && valkey == DependencyStatus::Ok;
    let (http_status, status) = if healthy {
        (StatusCode::OK, HealthStatus::Ok)
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, HealthStatus::Degraded)
    };

    (
        http_status,
        Json(HealthResponse {
            status,
            postgres,
            valkey,
            version: runtime_version(),
        }),
    )
}
