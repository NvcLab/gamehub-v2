pub mod engine;
pub mod games;
pub mod handlers;
pub mod rating;
pub mod ws;

use std::sync::Arc;

use axum::Router;
use axum::routing::{delete, get, post};
use sqlx::PgPool;

use crate::core::state::AppState;
use crate::modules::pvp::engine::RoomManager;

/// Bundled realtime `PvP`, matchmaking, and room services stored on [`AppState`].
#[derive(Clone)]
pub struct PvpServices {
    pub rooms: Arc<RoomManager>,
}

impl PvpServices {
    /// Creates a live [`PvpServices`] instance backed by `PostgreSQL` for match & rating persistence.
    pub fn live(pg: PgPool) -> Self {
        Self {
            rooms: Arc::new(RoomManager::new(pg)),
        }
    }
}

/// Builds the `Axum` router for `/ws`, public lobbies (`/api/v1/rooms`), and quick match.
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ws", get(ws::ws_upgrade))
        .route(
            "/api/v1/rooms",
            get(handlers::list_public_rooms).post(handlers::create_room),
        )
        .route("/api/v1/rooms/{code}", get(handlers::get_room_by_code))
        .route("/api/v1/matchmaking/join", post(handlers::join_matchmaking))
        .route(
            "/api/v1/matchmaking/status",
            get(handlers::matchmaking_status),
        )
        .route(
            "/api/v1/matchmaking/queue-counts",
            get(handlers::matchmaking_queue_counts),
        )
        .route(
            "/api/v1/matchmaking/leave",
            delete(handlers::leave_matchmaking),
        )
}
