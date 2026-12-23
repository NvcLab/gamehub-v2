//! REST handlers for public lobbies (`/api/v1/rooms`) and Quick Match (`/api/v1/matchmaking/*`).

use axum::Json;
use axum::extract::{Path, Query, State};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::core::auth::{AuthPrincipal, OptionalAuth};
use crate::core::error::AppError;
use crate::core::state::AppState;
use crate::modules::pvp::engine::{MatchmakingJoinOutcome, MatchmakingStatusOutcome, RoomSummary};

#[derive(Debug, Deserialize)]
pub struct ListRoomsQuery {
    pub game_slug: Option<String>,
    pub mode_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateRoomRequest {
    pub game_slug: String,
    #[serde(default = "default_mode")]
    pub mode_id: String,
    #[serde(default = "default_true")]
    pub is_public: bool,
    #[serde(default = "default_true")]
    pub is_ranked: bool,
}

fn default_mode() -> String {
    "classic_3x3".to_owned()
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize)]
pub struct CreateRoomResponse {
    pub room: RoomSummary,
    pub join_url: String,
}

#[derive(Debug, Deserialize)]
pub struct JoinMatchmakingRequest {
    pub game_slug: String,
    #[serde(default = "default_mode")]
    pub mode_id: String,
    pub guest_session_id: Option<String>,
}

/// `GET /api/v1/rooms` — lists open public lobbies.
pub async fn list_public_rooms(
    State(state): State<AppState>,
    Query(query): Query<ListRoomsQuery>,
) -> Json<Value> {
    let rooms = state
        .pvp
        .rooms
        .list_public_rooms(query.game_slug.as_deref(), query.mode_id.as_deref())
        .await;
    Json(json!({ "items": rooms }))
}

/// `POST /api/v1/rooms` — creates a new authoritative `PvP` room.
pub async fn create_room(
    State(state): State<AppState>,
    _auth: OptionalAuth,
    Json(req): Json<CreateRoomRequest>,
) -> Result<Json<CreateRoomResponse>, AppError> {
    let room = state
        .pvp
        .rooms
        .create_room(&req.game_slug, &req.mode_id, req.is_public, req.is_ranked)
        .await?;
    let origin = state.config.public_origin.trim_end_matches('/');
    let join_url = format!("{origin}/join/{}", room.code);
    Ok(Json(CreateRoomResponse { room, join_url }))
}

/// `GET /api/v1/rooms/{code}` — inspects a room by its 6-character invite code.
pub async fn get_room_by_code(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> Result<Json<RoomSummary>, AppError> {
    let Some(room_arc) = state.pvp.rooms.get_room(&code).await else {
        return Err(AppError::not_found("Room not found"));
    };
    let summary = room_arc.lock().await.summary();
    Ok(Json(summary))
}

/// `POST /api/v1/matchmaking/join` — enters Quick Match queue or returns an immediate match room.
pub async fn join_matchmaking(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Json(req): Json<JoinMatchmakingRequest>,
) -> Result<Json<MatchmakingJoinOutcome>, AppError> {
    let session_key = match principal {
        AuthPrincipal::User(user) => format!("u:{}", user.id),
        AuthPrincipal::Guest { guest_id } => req
            .guest_session_id
            .as_deref()
            .or(guest_id.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map_or_else(
                || format!("g:{}", uuid::Uuid::now_v7()),
                |s| format!("g:{s}"),
            ),
    };

    let outcome = state
        .pvp
        .rooms
        .join_matchmaking(session_key, &req.game_slug, &req.mode_id)
        .await?;
    Ok(Json(outcome))
}

/// `GET /api/v1/matchmaking/status` — polls Quick Match queue or returns a newly matched room code.
pub async fn matchmaking_status(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Query(query): Query<LeaveMatchmakingQuery>,
) -> Json<MatchmakingStatusOutcome> {
    let session_key = match principal {
        AuthPrincipal::User(user) => format!("u:{}", user.id),
        AuthPrincipal::Guest { guest_id } => query
            .guest_session_id
            .as_deref()
            .or(guest_id.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map_or_else(String::new, |s| format!("g:{s}")),
    };
    if session_key.is_empty() {
        return Json(MatchmakingStatusOutcome::Idle);
    }
    let outcome = state.pvp.rooms.matchmaking_status(&session_key).await;
    Json(outcome)
}

/// `DELETE /api/v1/matchmaking/leave` — removes the caller from the Quick Match queue.
pub async fn leave_matchmaking(
    State(state): State<AppState>,
    OptionalAuth(principal): OptionalAuth,
    Query(query): Query<LeaveMatchmakingQuery>,
) -> Json<Value> {
    let session_key = match principal {
        AuthPrincipal::User(user) => format!("u:{}", user.id),
        AuthPrincipal::Guest { guest_id } => query
            .guest_session_id
            .as_deref()
            .or(guest_id.as_deref())
            .map_or_else(String::new, |s| format!("g:{s}")),
    };
    if !session_key.is_empty() {
        state.pvp.rooms.leave_matchmaking(&session_key).await;
    }
    Json(json!({ "ok": true }))
}

#[derive(Debug, serde::Serialize)]
pub struct QueueBucketCount {
    pub game_slug: String,
    pub mode_id: String,
    pub count: usize,
}

#[derive(Debug, serde::Serialize)]
pub struct MatchmakingQueueCountsResponse {
    pub total: usize,
    pub queues: Vec<QueueBucketCount>,
}

/// `GET /api/v1/matchmaking/queue-counts` — public count of players currently waiting in Quick Match.
pub async fn matchmaking_queue_counts(
    State(state): State<AppState>,
) -> Json<MatchmakingQueueCountsResponse> {
    let entries = state.pvp.rooms.list_matchmaking_queue().await;
    let total = entries.len();
    let mut counts: std::collections::BTreeMap<(String, String), usize> =
        std::collections::BTreeMap::new();
    for entry in entries {
        *counts.entry((entry.game_slug, entry.mode_id)).or_insert(0) += 1;
    }
    let queues = counts
        .into_iter()
        .map(|((game_slug, mode_id), count)| QueueBucketCount {
            game_slug,
            mode_id,
            count,
        })
        .collect();
    Json(MatchmakingQueueCountsResponse { total, queues })
}

#[derive(Debug, Deserialize)]
pub struct LeaveMatchmakingQuery {
    pub guest_session_id: Option<String>,
}
