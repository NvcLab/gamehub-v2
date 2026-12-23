//! Universal `RoomEngine`, `RoomHandler` trait (with Fog-of-War projection),
//! `TicTacToeRoomHandler`, Quick Match queue, and moderated room chat.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use game_tic_tac_toe_engine::{BoardMode, GameStatus, Mark, TicTacToeState};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::sync::{Mutex, RwLock, broadcast};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::events::{DomainEvent, DomainEventBus};
use crate::core::models_pvp::RatingStrategy;
use crate::modules::pvp::rating::{
    DEFAULT_RATING_RD, DEFAULT_RATING_VOLATILITY, RatingParticipant, compute_ratings,
};

/// Unambiguous 32-character alphabet for 6-character room invite codes.
const ROOM_CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Grace period an empty room stays alive after the last participant disconnects, allowing
/// page refreshes and transient network drops to reclaim their seat cleanly.
pub const ROOM_EMPTY_GRACE_PERIOD: Duration = Duration::from_secs(20);

/// TTL for matched room assignments waiting to be polled via `GET /api/v1/matchmaking/status`.
const MATCHED_ROOM_TTL: Duration = Duration::from_secs(120);

/// Maximum chat message length in characters.
pub const MAX_CHAT_MESSAGE_CHARS: usize = 240;

/// Minimum interval between chat messages from the same participant.
const CHAT_RATE_LIMIT: Duration = Duration::from_millis(800);

/// Maximum recent chat messages retained per room.
const MAX_CHAT_HISTORY: usize = 30;

/// Room lifecycle phase.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoomPhase {
    Waiting,
    Playing,
    Finished,
}

/// Participant identity inside a room (authenticated user or guest seat).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoomParticipant {
    pub seat: u8,
    pub session_id: Uuid,
    pub user_id: Option<Uuid>,
    pub display_name: String,
    pub ready: bool,
    pub connected: bool,
    #[serde(skip)]
    pub disconnected_at: Option<Instant>,
}

/// Moderated room chat message broadcast to participants.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomChatMessage {
    pub id: Uuid,
    pub sender_name: String,
    pub seat: Option<u8>,
    pub text: String,
    pub sent_at: DateTime<Utc>,
}

/// Public summary of a room shown in `/api/v1/rooms` and `/join/{code}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomSummary {
    pub code: String,
    pub game_slug: String,
    pub mode_id: String,
    pub is_public: bool,
    pub is_ranked: bool,
    pub phase: RoomPhase,
    pub player_count: usize,
    pub min_players: usize,
    pub max_players: usize,
    pub spectator_count: usize,
    pub host_name: String,
    pub created_at: DateTime<Utc>,
}

/// Game-specific authoritative room logic with Fog-of-War state projection.
pub trait RoomHandler: Send + Sync {
    fn game_slug(&self) -> &'static str;
    fn mode_id(&self) -> String;
    fn min_players(&self) -> usize {
        2
    }
    fn max_players(&self) -> usize;

    /// Whether the room starts automatically as soon as `seats.len() == max_players()`.
    /// Party games with variable player counts return `false` so the host starts manually.
    fn auto_start_when_full(&self) -> bool {
        true
    }

    /// Whether `room.action` messages are accepted during `RoomPhase::Waiting` (e.g. host setup).
    fn allow_waiting_actions(&self) -> bool {
        false
    }

    /// Hook invoked when the room transitions from `Waiting` (or `Finished` rematch) to `Playing`.
    fn on_match_start(&mut self, _player_count: usize, _player_names: &[String]) {}

    /// Sets which seat acts first (used to rotate first-player advantage across matches).
    fn set_starting_seat(&mut self, _seat: u8) {}

    /// Hook invoked when a seated player sends a chat message during `Playing`.
    /// Returning `true` suppresses broadcasting the raw message (e.g. secret word guess in Crocodile).
    fn on_chat_message(&mut self, _seat: u8, _text: &str) -> bool {
        false
    }

    /// Applies an action from `seat` (0-indexed). Returns `Err(reason)` on illegal move.
    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String>;

    /// Projects the game state for `viewer_seat` (`None` = spectator).
    /// Games with hidden information MUST mask opponent secrets here.
    fn project_state(&self, viewer_seat: Option<u8>) -> Value;

    fn is_finished(&self) -> bool;

    /// Returns `Some(winning_seat)` if there is a winner, or `None` for draw/in-progress.
    fn winner_seat(&self) -> Option<u8>;

    fn reset_for_rematch(&mut self);
}

/// Authoritative server-side room handler for `tic-tac-toe` (3×3 & 15×15 Gomoku).
pub struct TicTacToeRoomHandler {
    state: TicTacToeState,
    first_seat: u8,
}

impl TicTacToeRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        Self {
            state: TicTacToeState::new(BoardMode::from_mode_id(mode_id)),
            first_seat: 0,
        }
    }
}

impl RoomHandler for TicTacToeRoomHandler {
    fn game_slug(&self) -> &'static str {
        "tic-tac-toe"
    }

    fn mode_id(&self) -> String {
        self.state.mode().as_mode_id().to_owned()
    }

    fn max_players(&self) -> usize {
        2
    }

    fn set_starting_seat(&mut self, seat: u8) {
        self.first_seat = seat % 2;
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let expected_mark = if seat == self.first_seat {
            Mark::X
        } else if seat == 1 - self.first_seat {
            Mark::O
        } else {
            return Err("Invalid seat".to_owned());
        };
        if self.state.turn() != expected_mark {
            return Err("Not your turn".to_owned());
        }

        if let Some(index) = action
            .get("index")
            .and_then(Value::as_u64)
            .and_then(|v| usize::try_from(v).ok())
        {
            self.state
                .place_index(index)
                .map(|_| ())
                .map_err(|err| err.to_string())
        } else if let (Some(row), Some(col)) = (
            action
                .get("row")
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok()),
            action
                .get("col")
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok()),
        ) {
            self.state
                .place_mark(row, col)
                .map(|_| ())
                .map_err(|err| err.to_string())
        } else {
            Err("Action must include `index` or `row` and `col`".to_owned())
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let snap = self.state.snapshot();
        let your_mark = match viewer_seat {
            Some(s) if s == self.first_seat => Some("X"),
            Some(s) if s == 1 - self.first_seat => Some("O"),
            _ => None,
        };
        json!({
            "mode": snap.mode,
            "size": snap.size,
            "win_length": snap.win_length,
            "board": snap.board,
            "turn": snap.turn,
            "status": snap.status,
            "move_count": snap.move_count,
            "last_move": snap.last_move,
            "your_mark": your_mark,
            "first_seat": self.first_seat,
        })
    }

    fn is_finished(&self) -> bool {
        *self.state.status() != GameStatus::InProgress
    }

    fn winner_seat(&self) -> Option<u8> {
        match self.state.status() {
            GameStatus::Won {
                winner: Mark::X, ..
            } => Some(self.first_seat),
            GameStatus::Won {
                winner: Mark::O, ..
            } => Some(1 - self.first_seat),
            _ => None,
        }
    }

    fn reset_for_rematch(&mut self) {
        self.first_seat = 1 - self.first_seat;
        self.state = TicTacToeState::new(self.state.mode());
    }
}

/// Broadcast notification emitted inside a room.
#[derive(Debug, Clone)]
pub enum RoomBroadcast {
    StateChanged,
    Chat(RoomChatMessage),
    Emoji {
        sender_name: String,
        seat: Option<u8>,
        emoji: String,
    },
}

/// In-memory authoritative room instance.
pub struct RoomInstance {
    pub code: String,
    pub is_public: bool,
    pub is_ranked: bool,
    pub phase: RoomPhase,
    pub seats: Vec<RoomParticipant>,
    pub spectators: HashMap<Uuid, String>,
    pub rematch_votes: HashSet<u8>,
    pub chat_history: VecDeque<RoomChatMessage>,
    pub last_chat_at: HashMap<Uuid, Instant>,
    pub created_at: DateTime<Utc>,
    pub started_at: Option<DateTime<Utc>>,
    pub empty_since: Option<Instant>,
    pub winner_override: Option<u8>,
    pub match_index: u32,
    pub handler: Box<dyn RoomHandler>,
    pub tx: broadcast::Sender<RoomBroadcast>,
}

impl RoomInstance {
    /// Returns the authoritative winner seat, honoring explicit forfeits/disconnect claims.
    pub fn effective_winner_seat(&self) -> Option<u8> {
        self.winner_override.or_else(|| self.handler.winner_seat())
    }
    pub fn summary(&self) -> RoomSummary {
        let host_name = self
            .seats
            .first()
            .map_or_else(|| "Host".to_owned(), |p| p.display_name.clone());
        RoomSummary {
            code: self.code.clone(),
            game_slug: self.handler.game_slug().to_owned(),
            mode_id: self.handler.mode_id(),
            is_public: self.is_public,
            is_ranked: self.is_ranked,
            phase: self.phase,
            player_count: self.seats.len(),
            min_players: self.handler.min_players(),
            max_players: self.handler.max_players(),
            spectator_count: self.spectators.len(),
            host_name,
            created_at: self.created_at,
        }
    }

    pub fn seat_for_session(&self, session_id: Uuid, user_id: Option<Uuid>) -> Option<u8> {
        self.seats
            .iter()
            .find(|p| {
                p.session_id == session_id
                    || (user_id.is_some() && p.user_id.is_some() && p.user_id == user_id)
            })
            .map(|p| p.seat)
    }

    pub fn projected_envelope(&self, viewer_seat: Option<u8>) -> Value {
        json!({
            "v": 1,
            "type": "room.state",
            "room": {
                "code": self.code,
                "game_slug": self.handler.game_slug(),
                "mode_id": self.handler.mode_id(),
                "is_public": self.is_public,
                "is_ranked": self.is_ranked,
                "phase": self.phase,
                "min_players": self.handler.min_players(),
                "max_players": self.handler.max_players(),
                "your_seat": viewer_seat,
                "winner_seat": self.effective_winner_seat(),
                "seats": self.seats,
                "spectator_count": self.spectators.len(),
                "rematch_votes": self.rematch_votes.iter().copied().collect::<Vec<_>>(),
                "chat": self.chat_history,
            },
            "state": self.handler.project_state(viewer_seat),
        })
    }
}

/// Matchmaking queue entry.
#[derive(Debug, Clone)]
struct QueueTicket {
    session_key: String,
    game_slug: String,
    mode_id: String,
    enqueued_at: Instant,
}

/// Public admin snapshot of a waiting Quick Match ticket.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MatchmakingQueueEntry {
    pub session_key: String,
    pub game_slug: String,
    pub mode_id: String,
    pub waiting_secs: u64,
}

/// Outcome of `POST /api/v1/matchmaking/join`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum MatchmakingJoinOutcome {
    Matched { room_code: String },
    Queued { position: usize },
}

/// Outcome of `GET /api/v1/matchmaking/status`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum MatchmakingStatusOutcome {
    Matched { room_code: String },
    Queued { position: usize },
    Idle,
}

/// Central room registry and quick-match coordinator.
pub struct RoomManager {
    pg: PgPool,
    rooms: RwLock<HashMap<String, Arc<Mutex<RoomInstance>>>>,
    queue: Mutex<Vec<QueueTicket>>,
    matched_rooms: Mutex<HashMap<String, (String, Instant)>>,
}

impl RoomManager {
    pub fn new(pg: PgPool) -> Self {
        Self {
            pg,
            rooms: RwLock::new(HashMap::new()),
            queue: Mutex::new(Vec::new()),
            matched_rooms: Mutex::new(HashMap::new()),
        }
    }

    /// Creates a new authoritative room for a supported game/mode.
    pub async fn create_room(
        &self,
        game_slug: &str,
        mode_id: &str,
        is_public: bool,
        is_ranked: bool,
    ) -> Result<RoomSummary, AppError> {
        self.sweep_stale_rooms().await;
        let handler = build_room_handler(game_slug, mode_id)?;
        let code = self.allocate_room_code().await?;
        let (tx, _) = broadcast::channel(64);
        let instance = RoomInstance {
            code: code.clone(),
            is_public,
            is_ranked,
            phase: RoomPhase::Waiting,
            seats: Vec::new(),
            spectators: HashMap::new(),
            rematch_votes: HashSet::new(),
            chat_history: VecDeque::with_capacity(MAX_CHAT_HISTORY),
            last_chat_at: HashMap::new(),
            created_at: Utc::now(),
            started_at: None,
            empty_since: Some(Instant::now()),
            winner_override: None,
            match_index: 0,
            handler,
            tx,
        };
        let summary = instance.summary();
        self.rooms
            .write()
            .await
            .insert(code, Arc::new(Mutex::new(instance)));
        Ok(summary)
    }

    /// Fetches a room handle by its 6-character code (case-insensitive).
    pub async fn get_room(&self, code: &str) -> Option<Arc<Mutex<RoomInstance>>> {
        self.sweep_stale_rooms().await;
        let normalized = code.trim().to_ascii_uppercase();
        self.rooms.read().await.get(&normalized).cloned()
    }

    /// Lists open public lobbies, optionally filtered by `game_slug` and `mode_id`.
    pub async fn list_public_rooms(
        &self,
        game_slug: Option<&str>,
        mode_id: Option<&str>,
    ) -> Vec<RoomSummary> {
        self.sweep_stale_rooms().await;
        let handles: Vec<Arc<Mutex<RoomInstance>>> =
            self.rooms.read().await.values().cloned().collect();
        let mut out = Vec::new();
        for handle in handles {
            let guard = handle.lock().await;
            if !guard.is_public {
                continue;
            }
            if let Some(slug) = game_slug
                && guard.handler.game_slug() != slug
            {
                continue;
            }
            if let Some(mode) = mode_id
                && guard.handler.mode_id() != mode
            {
                continue;
            }
            out.push(guard.summary());
        }
        out.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        out
    }

    /// Lists all active rooms (both public and private) for staff inspection.
    pub async fn list_all_rooms(&self) -> Vec<RoomSummary> {
        let handles: Vec<Arc<Mutex<RoomInstance>>> =
            self.rooms.read().await.values().cloned().collect();
        let mut out = Vec::with_capacity(handles.len());
        for handle in handles {
            let guard = handle.lock().await;
            out.push(guard.summary());
        }
        out.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        out
    }

    /// Force-closes an active room by code, returning its last summary if it existed.
    pub async fn force_close_room(&self, code: &str) -> Option<RoomSummary> {
        let normalized = code.trim().to_ascii_uppercase();
        let removed = self.rooms.write().await.remove(&normalized)?;
        let mut guard = removed.lock().await;
        let summary = guard.summary();
        guard.phase = RoomPhase::Finished;
        let _ = guard.tx.send(RoomBroadcast::StateChanged);
        Some(summary)
    }

    /// Joins Quick Match queue or pairs immediately with another waiting player.
    pub async fn join_matchmaking(
        &self,
        session_key: String,
        game_slug: &str,
        mode_id: &str,
    ) -> Result<MatchmakingJoinOutcome, AppError> {
        // Validate game_slug & mode_id before enqueueing.
        let _ = build_room_handler(game_slug, mode_id)?;

        let mut queue = self.queue.lock().await;
        // Prune stale tickets older than 2 minutes.
        queue.retain(|t| t.enqueued_at.elapsed() < Duration::from_secs(120));

        // Check if another player is already waiting for the same (game_slug, mode_id).
        if let Some(pos) = queue.iter().position(|t| {
            t.game_slug == game_slug && t.mode_id == mode_id && t.session_key != session_key
        }) {
            let matched_opponent = queue.remove(pos);
            drop(queue);
            let room = self.create_room(game_slug, mode_id, false, true).await?;
            let mut matched = self.matched_rooms.lock().await;
            matched.retain(|_, (_, created_at)| created_at.elapsed() < MATCHED_ROOM_TTL);
            matched.insert(
                matched_opponent.session_key,
                (room.code.clone(), Instant::now()),
            );
            drop(matched);
            return Ok(MatchmakingJoinOutcome::Matched {
                room_code: room.code,
            });
        }

        // Deduplicate if caller is already queued.
        if let Some(existing_pos) = queue.iter().position(|t| t.session_key == session_key) {
            return Ok(MatchmakingJoinOutcome::Queued {
                position: existing_pos + 1,
            });
        }

        queue.push(QueueTicket {
            session_key,
            game_slug: game_slug.to_owned(),
            mode_id: mode_id.to_owned(),
            enqueued_at: Instant::now(),
        });
        let position = queue.len();
        drop(queue);
        Ok(MatchmakingJoinOutcome::Queued { position })
    }

    /// Polls Quick Match status for `session_key`, consuming a pending matched room assignment.
    pub async fn matchmaking_status(&self, session_key: &str) -> MatchmakingStatusOutcome {
        {
            let mut matched = self.matched_rooms.lock().await;
            matched.retain(|_, (_, created_at)| created_at.elapsed() < MATCHED_ROOM_TTL);
            if let Some((room_code, _)) = matched.remove(session_key) {
                return MatchmakingStatusOutcome::Matched { room_code };
            }
        }

        let mut queue = self.queue.lock().await;
        queue.retain(|t| t.enqueued_at.elapsed() < MATCHED_ROOM_TTL);
        if let Some(pos) = queue.iter().position(|t| t.session_key == session_key) {
            return MatchmakingStatusOutcome::Queued { position: pos + 1 };
        }

        MatchmakingStatusOutcome::Idle
    }

    /// Removes a player from the Quick Match queue and any unconsumed matched assignment.
    pub async fn leave_matchmaking(&self, session_key: &str) {
        let mut queue = self.queue.lock().await;
        queue.retain(|t| t.session_key != session_key);
        drop(queue);
        self.matched_rooms.lock().await.remove(session_key);
    }

    /// Lists all active (non-stale) Quick Match queue entries for staff inspection.
    pub async fn list_matchmaking_queue(&self) -> Vec<MatchmakingQueueEntry> {
        let mut queue = self.queue.lock().await;
        queue.retain(|t| t.enqueued_at.elapsed() < Duration::from_secs(120));
        queue
            .iter()
            .map(|ticket| MatchmakingQueueEntry {
                session_key: ticket.session_key.clone(),
                game_slug: ticket.game_slug.clone(),
                mode_id: ticket.mode_id.clone(),
                waiting_secs: ticket.enqueued_at.elapsed().as_secs(),
            })
            .collect()
    }

    /// Clears all waiting Quick Match queue tickets and unconsumed matched room assignments.
    pub async fn clear_matchmaking_queue(&self) -> usize {
        let mut queue = self.queue.lock().await;
        let cleared = queue.len();
        queue.clear();
        drop(queue);
        self.matched_rooms.lock().await.clear();
        cleared
    }

    /// Persists a finished `PvP` match, updates `Glicko-2` ratings for authenticated seats,
    /// and emits [`DomainEvent::MatchFinished`] on the event bus.
    #[allow(clippy::too_many_lines)]
    pub async fn persist_finished_match(&self, room: &RoomInstance, event_bus: &DomainEventBus) {
        let Some(started_at) = room.started_at else {
            return;
        };
        let finished_at = Utc::now();
        let match_id = Uuid::now_v7();
        let winner_seat = room.effective_winner_seat().map(i16::from);

        let insert_match = sqlx::query(
            "INSERT INTO pvp_matches \
             (id, room_code, game_slug, mode_id, season_id, is_ranked, winner_seat, started_at, finished_at) \
             VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8)",
        )
        .bind(match_id)
        .bind(&room.code)
        .bind(room.handler.game_slug())
        .bind(room.handler.mode_id())
        .bind(room.is_ranked)
        .bind(winner_seat)
        .bind(started_at)
        .bind(finished_at)
        .execute(&self.pg)
        .await;

        if let Err(err) = insert_match {
            tracing::warn!(error = %err, room_code = %room.code, "failed to persist pvp_matches row");
            return;
        }

        // Compute Glicko-2 updates if all seats are authenticated users and the room is ranked.
        let mut rating_deltas: HashMap<Uuid, (f64, f64)> = HashMap::new();
        let auth_seats: Vec<&RoomParticipant> =
            room.seats.iter().filter(|s| s.user_id.is_some()).collect();

        if room.is_ranked && auth_seats.len() >= 2 && auth_seats.len() == room.seats.len() {
            let mut participants = Vec::with_capacity(auth_seats.len());
            for seat in &auth_seats {
                let Some(uid) = seat.user_id else {
                    continue;
                };
                let placement = match winner_seat {
                    Some(w) if w == i16::from(seat.seat) => 1_i16,
                    Some(_) => 2_i16,
                    None => 1_i16,
                };
                let existing = sqlx::query_as::<_, (f64, Value)>(
                    "SELECT rating, params_json FROM pvp_ratings \
                     WHERE user_id = $1 AND game_slug = $2 AND mode_id = $3 AND season_id = 1",
                )
                .bind(uid)
                .bind(room.handler.game_slug())
                .bind(room.handler.mode_id())
                .fetch_optional(&self.pg)
                .await
                .ok()
                .flatten();

                let (rating, rd, vol) = match existing {
                    Some((r, params)) => {
                        let rd = params
                            .get("rd")
                            .and_then(Value::as_f64)
                            .unwrap_or(DEFAULT_RATING_RD);
                        let vol = params
                            .get("volatility")
                            .and_then(Value::as_f64)
                            .unwrap_or(DEFAULT_RATING_VOLATILITY);
                        (r, rd, vol)
                    }
                    None => (
                        crate::core::models_pvp::DEFAULT_PVP_RATING,
                        DEFAULT_RATING_RD,
                        DEFAULT_RATING_VOLATILITY,
                    ),
                };
                participants.push(RatingParticipant {
                    user_id: uid,
                    rating,
                    rd,
                    volatility: vol,
                    placement,
                    score: i64::from(placement == 1),
                });
            }

            let outcomes = compute_ratings(RatingStrategy::Glicko21v1, &participants);
            for out in outcomes {
                rating_deltas.insert(out.user_id, (out.rating_before, out.delta));
                let is_win = winner_seat.is_some()
                    && participants
                        .iter()
                        .any(|p| p.user_id == out.user_id && p.placement == 1);
                let is_draw = winner_seat.is_none();
                let wins_inc = i32::from(is_win);
                let losses_inc = i32::from(!is_win && !is_draw);
                let draws_inc = i32::from(is_draw);
                let params_json = json!({
                    "rd": out.rd_after,
                    "volatility": out.volatility_after,
                });

                if let Err(err) = sqlx::query(
                    "INSERT INTO pvp_ratings \
                     (user_id, game_slug, mode_id, season_id, strategy, rating, params_json, \
                      matches_played, wins, losses, draws, updated_at) \
                     VALUES ($1, $2, $3, 1, 'glicko2_1v1', $4, $5, 1, $6, $7, $8, NOW()) \
                     ON CONFLICT (user_id, game_slug, mode_id, season_id) DO UPDATE SET \
                       rating = EXCLUDED.rating, \
                       params_json = EXCLUDED.params_json, \
                       matches_played = pvp_ratings.matches_played + 1, \
                       wins = pvp_ratings.wins + EXCLUDED.wins, \
                       losses = pvp_ratings.losses + EXCLUDED.losses, \
                       draws = pvp_ratings.draws + EXCLUDED.draws, \
                       updated_at = NOW()",
                )
                .bind(out.user_id)
                .bind(room.handler.game_slug())
                .bind(room.handler.mode_id())
                .bind(out.rating_after)
                .bind(params_json)
                .bind(wins_inc)
                .bind(losses_inc)
                .bind(draws_inc)
                .execute(&self.pg)
                .await
                {
                    tracing::warn!(error = %err, user_id = %out.user_id, "failed to upsert pvp_ratings");
                }
            }
        }

        for seat in &room.seats {
            let placement = match winner_seat {
                Some(w) if w == i16::from(seat.seat) => 1_i16,
                Some(_) => 2_i16,
                None => 1_i16,
            };
            let (rating_before, rating_delta) = seat
                .user_id
                .and_then(|uid| rating_deltas.get(&uid).copied())
                .map_or((None, None), |(b, d)| (Some(b), Some(d)));
            let guest_label = seat.user_id.is_none().then(|| seat.display_name.clone());

            if let Err(err) = sqlx::query(
                "INSERT INTO match_participants \
                 (match_id, seat, user_id, guest_label, placement, score, rating_before, rating_delta, disconnected) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            )
            .bind(match_id)
            .bind(i16::from(seat.seat))
            .bind(seat.user_id)
            .bind(guest_label)
            .bind(placement)
            .bind(i64::from(placement == 1))
            .bind(rating_before)
            .bind(rating_delta)
            .bind(!seat.connected)
            .execute(&self.pg)
            .await
            {
                tracing::warn!(error = %err, match_id = %match_id, "failed to insert match_participants");
            }
        }

        let participant_user_ids: Vec<Uuid> = room.seats.iter().filter_map(|s| s.user_id).collect();
        let winner_user_id = room.effective_winner_seat().and_then(|w| {
            room.seats
                .iter()
                .find(|s| s.seat == w)
                .and_then(|s| s.user_id)
        });
        event_bus
            .publish(DomainEvent::MatchFinished {
                match_id,
                game_slug: room.handler.game_slug().to_owned(),
                mode_id: room.handler.mode_id(),
                season_id: 1,
                is_ranked: room.is_ranked,
                participant_user_ids,
                winner_user_id,
            })
            .await;
    }

    /// Marks an empty room with `empty_since` for the 20-second grace period instead of deleting
    /// it immediately, and sweeps any previously expired empty rooms.
    pub async fn cleanup_if_empty(&self, code: &str) {
        let maybe_room = self.rooms.read().await.get(code).cloned();
        if let Some(room_arc) = maybe_room {
            let mut guard = room_arc.lock().await;
            let is_empty = guard.seats.iter().all(|s| !s.connected) && guard.spectators.is_empty();
            if is_empty {
                guard.empty_since.get_or_insert_with(Instant::now);
            } else {
                guard.empty_since = None;
            }
        }
        self.sweep_stale_rooms().await;
    }

    /// Lazily removes rooms that have remained empty past [`ROOM_EMPTY_GRACE_PERIOD`].
    pub async fn sweep_stale_rooms(&self) {
        let snapshot: Vec<(String, Arc<Mutex<RoomInstance>>)> = self
            .rooms
            .read()
            .await
            .iter()
            .map(|(code, room)| (code.clone(), Arc::clone(room)))
            .collect();

        let mut expired_codes = Vec::new();
        for (code, room_arc) in snapshot {
            let guard = room_arc.lock().await;
            let is_empty = guard.seats.iter().all(|s| !s.connected) && guard.spectators.is_empty();
            if is_empty
                && guard
                    .empty_since
                    .is_some_and(|since| since.elapsed() >= ROOM_EMPTY_GRACE_PERIOD)
            {
                expired_codes.push(code);
            }
        }

        if !expired_codes.is_empty() {
            let mut rooms = self.rooms.write().await;
            for code in expired_codes {
                if let Some(room_arc) = rooms.get(&code) {
                    let guard = room_arc.lock().await;
                    let still_empty =
                        guard.seats.iter().all(|s| !s.connected) && guard.spectators.is_empty();
                    let still_expired = guard
                        .empty_since
                        .is_some_and(|since| since.elapsed() >= ROOM_EMPTY_GRACE_PERIOD);
                    drop(guard);
                    if still_empty && still_expired {
                        rooms.remove(&code);
                    }
                }
            }
        }
    }

    async fn allocate_room_code(&self) -> Result<String, AppError> {
        let guard = self.rooms.read().await;
        for _ in 0..16 {
            let code = generate_room_code()?;
            if !guard.contains_key(&code) {
                return Ok(code);
            }
        }
        Err(AppError::service_unavailable(
            "Unable to allocate unique room code",
        ))
    }
}

/// Validates and sanitizes a room chat message (plain text, bounded length, rate-limited).
pub fn validate_chat_message(
    room: &mut RoomInstance,
    session_id: Uuid,
    raw_text: &str,
) -> Result<String, String> {
    let trimmed = raw_text.trim();
    if trimmed.is_empty() {
        return Err("Chat message cannot be empty".to_owned());
    }
    let cleaned: String = trimmed
        .chars()
        .filter(|c| !c.is_control() || *c == ' ')
        .take(MAX_CHAT_MESSAGE_CHARS)
        .collect();
    if cleaned.trim().is_empty() {
        return Err("Chat message cannot be empty".to_owned());
    }

    if let Some(prev) = room.last_chat_at.get(&session_id)
        && prev.elapsed() < CHAT_RATE_LIMIT
    {
        return Err("You are sending messages too fast".to_owned());
    }
    room.last_chat_at.insert(session_id, Instant::now());
    Ok(cleaned)
}

pub(crate) fn build_room_handler(
    game_slug: &str,
    mode_id: &str,
) -> Result<Box<dyn RoomHandler>, AppError> {
    use crate::modules::pvp::games;
    match game_slug {
        "tic-tac-toe" => Ok(Box::new(TicTacToeRoomHandler::new(mode_id))),
        "battleship" => Ok(Box::new(games::battleship::BattleshipRoomHandler::new(
            mode_id,
        ))),
        "snake-duel" => Ok(Box::new(games::snake_duel::SnakeDuelRoomHandler::new(
            mode_id,
        ))),
        "spy" => Ok(Box::new(games::spy::SpyRoomHandler::new(mode_id))),
        "bunker" => Ok(Box::new(games::bunker::BunkerRoomHandler::new(mode_id))),
        "mafia" => Ok(Box::new(games::mafia::MafiaRoomHandler::new(mode_id))),
        "crocodile" => Ok(Box::new(games::crocodile::CrocodileRoomHandler::new(
            mode_id,
        ))),
        "durak" => Ok(Box::new(games::durak::DurakRoomHandler::new(mode_id))),
        other => Err(AppError::validation_failed(format!(
            "Realtime rooms are not enabled for game `{other}`"
        ))),
    }
}

fn generate_room_code() -> Result<String, AppError> {
    let mut bytes = [0_u8; 6];
    getrandom::fill(&mut bytes).map_err(|err| {
        tracing::error!(error = %err, "CSPRNG failed generating room code");
        AppError::internal("Failed to generate room code")
    })?;
    let mut code = String::with_capacity(6);
    for b in bytes {
        let idx = usize::from(b) % ROOM_CODE_ALPHABET.len();
        if let Some(&ch) = ROOM_CODE_ALPHABET.get(idx) {
            code.push(char::from(ch));
        }
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tic_tac_toe_handler_enforces_turns_and_detects_win() {
        let mut handler = TicTacToeRoomHandler::new("classic_3x3");
        // Seat 1 cannot move before seat 0.
        assert!(handler.apply_action(1, &json!({ "index": 0 })).is_err());
        assert!(handler.apply_action(0, &json!({ "index": 0 })).is_ok()); // X
        assert!(handler.apply_action(1, &json!({ "index": 3 })).is_ok()); // O
        assert!(handler.apply_action(0, &json!({ "index": 1 })).is_ok()); // X
        assert!(handler.apply_action(1, &json!({ "index": 4 })).is_ok()); // O
        assert!(handler.apply_action(0, &json!({ "index": 2 })).is_ok()); // X wins
        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(0));

        let proj_x = handler.project_state(Some(0));
        assert_eq!(proj_x.get("your_mark"), Some(&json!("X")));
        let proj_spec = handler.project_state(None);
        assert_eq!(proj_spec.get("your_mark"), Some(&Value::Null));
    }

    #[test]
    fn room_code_is_six_uppercase_alphanumeric_chars() {
        let code = generate_room_code();
        assert!(code.is_ok());
        if let Ok(c) = code {
            assert_eq!(c.len(), 6);
            assert!(c.bytes().all(|b| ROOM_CODE_ALPHABET.contains(&b)));
        }
    }

    #[tokio::test]
    async fn matchmaking_status_delivers_and_consumes_matched_room_for_player_one()
    -> Result<(), Box<dyn std::error::Error>> {
        let pg = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/gamehub_test")?;
        let manager = RoomManager::new(pg);

        assert_eq!(
            manager.matchmaking_status("g:p1").await,
            MatchmakingStatusOutcome::Idle
        );

        let p1_join = manager
            .join_matchmaking("g:p1".to_owned(), "tic-tac-toe", "classic_3x3")
            .await?;
        assert_eq!(p1_join, MatchmakingJoinOutcome::Queued { position: 1 });
        assert_eq!(
            manager.matchmaking_status("g:p1").await,
            MatchmakingStatusOutcome::Queued { position: 1 }
        );

        let p2_join = manager
            .join_matchmaking("g:p2".to_owned(), "tic-tac-toe", "classic_3x3")
            .await?;
        let MatchmakingJoinOutcome::Matched { room_code } = p2_join else {
            return Err("expected player 2 to match immediately".into());
        };

        assert_eq!(
            manager.matchmaking_status("g:p1").await,
            MatchmakingStatusOutcome::Matched {
                room_code: room_code.clone()
            }
        );
        // Consumed on first poll -> subsequent poll returns Idle.
        assert_eq!(
            manager.matchmaking_status("g:p1").await,
            MatchmakingStatusOutcome::Idle
        );
        Ok(())
    }

    #[tokio::test]
    async fn empty_room_survives_grace_period_and_is_swept_after_expiry()
    -> Result<(), Box<dyn std::error::Error>> {
        let pg = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://localhost/gamehub_test")?;
        let manager = RoomManager::new(pg);

        let summary = manager
            .create_room("tic-tac-toe", "classic_3x3", true, true)
            .await?;
        manager.cleanup_if_empty(&summary.code).await;

        // Room must remain alive within the 20s grace period.
        let room_arc = manager
            .get_room(&summary.code)
            .await
            .ok_or("expected room to survive grace period")?;

        // Backdate `empty_since` beyond the grace period and verify lazy sweep removes it.
        {
            let mut guard = room_arc.lock().await;
            guard.empty_since =
                Instant::now().checked_sub(ROOM_EMPTY_GRACE_PERIOD + Duration::from_secs(1));
        }

        assert!(manager.get_room(&summary.code).await.is_none());
        Ok(())
    }

    #[test]
    fn tic_tac_toe_rotates_first_player_on_rematch() -> Result<(), String> {
        let mut handler = TicTacToeRoomHandler::new("classic_3x3");
        // Match 1: seat 0 is X (goes first).
        assert_eq!(handler.project_state(Some(0))["your_mark"], "X");
        assert_eq!(handler.project_state(Some(1))["your_mark"], "O");
        assert!(handler.apply_action(1, &json!({ "index": 0 })).is_err());
        handler.apply_action(0, &json!({ "index": 0 }))?;

        // Rematch: seat 1 becomes X (goes first).
        handler.reset_for_rematch();
        assert_eq!(handler.project_state(Some(0))["your_mark"], "O");
        assert_eq!(handler.project_state(Some(1))["your_mark"], "X");
        assert!(handler.apply_action(0, &json!({ "index": 0 })).is_err());
        handler.apply_action(1, &json!({ "index": 0 }))?;
        handler.apply_action(0, &json!({ "index": 3 }))?;
        handler.apply_action(1, &json!({ "index": 1 }))?;
        handler.apply_action(0, &json!({ "index": 4 }))?;
        handler.apply_action(1, &json!({ "index": 2 }))?;
        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(1));

        // Second rematch: rotates back to seat 0.
        handler.reset_for_rematch();
        assert_eq!(handler.project_state(Some(0))["your_mark"], "X");
        Ok(())
    }
}
