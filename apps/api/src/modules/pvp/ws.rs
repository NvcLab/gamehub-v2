//! Multiplexed `GET /ws` (`v: 1`) WebSocket handler with atomic `GETDEL ws_ticket`
//! authentication and `HMAC-SHA256` `guest_seat_token` reconnect support.

use std::sync::Arc;
use std::time::Instant;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::Utc;
use hmac::{Hmac, KeyInit, Mac};
use secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::Sha256;
use tokio::sync::{Mutex, broadcast};
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::state::AppState;
use crate::modules::pvp::engine::{
    ROOM_EMPTY_GRACE_PERIOD, RoomBroadcast, RoomChatMessage, RoomInstance, RoomParticipant,
    RoomPhase, validate_chat_message,
};

type HmacSha256 = Hmac<Sha256>;

const GUEST_SEAT_PREFIX: &str = "gs1.";
const MAX_EMOJI_LEN: usize = 16;

/// Query parameters accepted on `GET /ws`.
#[derive(Debug, Deserialize)]
pub struct WsConnectQuery {
    /// One-time ticket issued by `POST /api/v1/ws/ticket` (consumed atomically via `GETDEL`).
    pub ticket: Option<String>,
    /// Optional signed `guest_seat_token` to reclaim a guest seat after reconnect.
    pub guest_token: Option<String>,
    /// Optional guest display name.
    pub guest_name: Option<String>,
}

/// Authenticated or guest WebSocket session identity.
#[derive(Debug, Clone)]
struct WsIdentity {
    session_id: Uuid,
    user_id: Option<Uuid>,
    display_name: String,
    guest_seat_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type")]
enum ClientWsMessage {
    #[serde(rename = "ping")]
    Ping,
    #[serde(rename = "room.join")]
    RoomJoin {
        code: String,
        #[serde(default)]
        as_spectator: bool,
    },
    #[serde(rename = "room.leave")]
    RoomLeave,
    #[serde(rename = "room.ready")]
    RoomReady {
        #[serde(default = "default_true")]
        ready: bool,
    },
    #[serde(rename = "room.start")]
    RoomStart,
    #[serde(rename = "room.action")]
    RoomAction { action: Value },
    #[serde(rename = "room.chat")]
    RoomChat { text: String },
    #[serde(rename = "room.emoji")]
    RoomEmoji { emoji: String },
    #[serde(rename = "room.rematch")]
    RoomRematch,
    #[serde(rename = "room.change_game")]
    RoomChangeGame { game_slug: String, mode_id: String },
    #[serde(rename = "room.forfeit")]
    RoomForfeit {
        #[serde(default)]
        claim_win: bool,
        #[serde(default)]
        reason: Option<String>,
    },
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize)]
struct GuestSeatClaims {
    sid: Uuid,
    name: String,
}

/// Signs a `guest_seat_token` using `HMAC-SHA256` with `seat_token_secret`.
pub fn sign_guest_seat_token(
    session_id: Uuid,
    display_name: &str,
    secret: &idwick_sdk::SecretString,
) -> Option<String> {
    let payload = serde_json::to_vec(&GuestSeatClaims {
        sid: session_id,
        name: display_name.to_owned(),
    })
    .ok()?;
    let b64 = URL_SAFE_NO_PAD.encode(payload);
    let signing_input = format!("{GUEST_SEAT_PREFIX}{b64}");
    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).ok()?;
    mac.update(signing_input.as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    Some(format!("{signing_input}.{sig}"))
}

/// Verifies a `guest_seat_token` using constant-time `HMAC-SHA256`.
pub fn verify_guest_seat_token(
    token: &str,
    secret: &idwick_sdk::SecretString,
) -> Option<(Uuid, String)> {
    let rest = token.strip_prefix(GUEST_SEAT_PREFIX)?;
    let (b64, sig_b64) = rest.split_once('.')?;
    let sig_bytes = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
    let signing_input = format!("{GUEST_SEAT_PREFIX}{b64}");
    let mut mac = HmacSha256::new_from_slice(secret.expose_secret().as_bytes()).ok()?;
    mac.update(signing_input.as_bytes());
    mac.verify_slice(&sig_bytes).ok()?;
    let payload = URL_SAFE_NO_PAD.decode(b64).ok()?;
    let claims: GuestSeatClaims = serde_json::from_slice(&payload).ok()?;
    Some((claims.sid, claims.name))
}

/// `GET /ws` upgrade entrypoint.
pub async fn ws_upgrade(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Query(query): Query<WsConnectQuery>,
) -> Result<impl IntoResponse, AppError> {
    let identity = resolve_ws_identity(&state, &query).await?;
    Ok(ws.on_upgrade(move |socket| handle_ws_connection(socket, state, identity)))
}

async fn resolve_ws_identity(
    state: &AppState,
    query: &WsConnectQuery,
) -> Result<WsIdentity, AppError> {
    if let Some(ticket) = query
        .ticket
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let user_id = state
            .auth
            .ws_ticket_store
            .consume_ticket(ticket)
            .await?
            .ok_or_else(|| AppError::unauthorized("Invalid or expired WebSocket ticket"))?;
        let user = state
            .auth
            .user_repo
            .find_by_id(user_id)
            .await?
            .ok_or_else(|| AppError::unauthorized("User account not found"))?;
        crate::core::auth::ensure_user_not_banned(&user, Utc::now())?;
        let display_name = if user.display_name.trim().is_empty() {
            user.username
        } else {
            user.display_name
        };
        return Ok(WsIdentity {
            session_id: user_id,
            user_id: Some(user_id),
            display_name,
            guest_seat_token: None,
        });
    }

    if let Some(raw_guest_token) = query.guest_token.as_deref()
        && let Some((sid, name)) =
            verify_guest_seat_token(raw_guest_token, &state.config.seat_token_secret)
    {
        return Ok(WsIdentity {
            session_id: sid,
            user_id: None,
            display_name: name,
            guest_seat_token: Some(raw_guest_token.to_owned()),
        });
    }

    let sid = Uuid::now_v7();
    let short_suffix = &sid.simple().to_string()[..4].to_ascii_uppercase();
    let display_name = query
        .guest_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(
            || format!("Guest-{short_suffix}"),
            |s| s.chars().take(24).collect(),
        );
    let token = sign_guest_seat_token(sid, &display_name, &state.config.seat_token_secret);

    Ok(WsIdentity {
        session_id: sid,
        user_id: None,
        display_name,
        guest_seat_token: token,
    })
}

#[allow(clippy::too_many_lines)]
async fn handle_ws_connection(mut socket: WebSocket, state: AppState, identity: WsIdentity) {
    let welcome = json!({
        "v": 1,
        "type": "welcome",
        "session_id": identity.session_id,
        "user_id": identity.user_id,
        "display_name": identity.display_name,
        "guest_seat_token": identity.guest_seat_token,
    });
    if send_json(&mut socket, &welcome).await.is_err() {
        return;
    }

    let mut active_room: Option<(String, Arc<Mutex<RoomInstance>>)> = None;
    let mut room_rx: Option<broadcast::Receiver<RoomBroadcast>> = None;

    loop {
        tokio::select! {
            maybe_msg = socket.recv() => {
                let Some(Ok(msg)) = maybe_msg else {
                    break;
                };
                match msg {
                    Message::Text(text) => {
                        let parsed: Result<ClientWsMessage, _> = serde_json::from_str(&text);
                        match parsed {
                            Ok(client_msg) => {
                                if handle_client_message(
                                    &mut socket,
                                    &state,
                                    &identity,
                                    &mut active_room,
                                    &mut room_rx,
                                    client_msg,
                                )
                                .await
                                .is_err()
                                {
                                    break;
                                }
                            }
                            Err(err) => {
                                let _ = send_error(&mut socket, &format!("Invalid message: {err}")).await;
                            }
                        }
                    }
                    Message::Ping(payload) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Message::Close(_) => break,
                    Message::Binary(_) | Message::Pong(_) => {}
                }
            }
            broadcast_res = recv_broadcast(&mut room_rx), if room_rx.is_some() => {
                match broadcast_res {
                    Ok(RoomBroadcast::StateChanged) => {
                        if let Some((_, ref room_arc)) = active_room {
                            let envelope = {
                                let guard = room_arc.lock().await;
                                let seat = guard.seat_for_session(identity.session_id, identity.user_id);
                                guard.projected_envelope(seat)
                            };
                            if send_json(&mut socket, &envelope).await.is_err() {
                                break;
                            }
                        }
                    }
                    Ok(RoomBroadcast::Chat(chat)) => {
                        let payload = json!({
                            "v": 1,
                            "type": "room.chat",
                            "message": chat,
                        });
                        if send_json(&mut socket, &payload).await.is_err() {
                            break;
                        }
                    }
                    Ok(RoomBroadcast::Emoji { sender_name, seat, emoji }) => {
                        let payload = json!({
                            "v": 1,
                            "type": "room.emoji",
                            "sender_name": sender_name,
                            "seat": seat,
                            "emoji": emoji,
                        });
                        if send_json(&mut socket, &payload).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        if let Some((_, ref room_arc)) = active_room {
                            let envelope = {
                                let guard = room_arc.lock().await;
                                let seat = guard.seat_for_session(identity.session_id, identity.user_id);
                                guard.projected_envelope(seat)
                            };
                            let _ = send_json(&mut socket, &envelope).await;
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => {
                        room_rx = None;
                    }
                }
            }
        }
    }

    if let Some((code, room_arc)) = active_room.take() {
        leave_room(&state, &code, &room_arc, &identity).await;
    }
}

async fn recv_broadcast(
    rx: &mut Option<broadcast::Receiver<RoomBroadcast>>,
) -> Result<RoomBroadcast, broadcast::error::RecvError> {
    match rx {
        Some(receiver) => receiver.recv().await,
        None => std::future::pending().await,
    }
}

#[allow(clippy::too_many_lines)]
async fn handle_client_message(
    socket: &mut WebSocket,
    state: &AppState,
    identity: &WsIdentity,
    active_room: &mut Option<(String, Arc<Mutex<RoomInstance>>)>,
    room_rx: &mut Option<broadcast::Receiver<RoomBroadcast>>,
    msg: ClientWsMessage,
) -> Result<(), ()> {
    match msg {
        ClientWsMessage::Ping => {
            send_json(socket, &json!({ "v": 1, "type": "pong" })).await?;
        }
        ClientWsMessage::RoomJoin { code, as_spectator } => {
            if let Some((prev_code, prev_arc)) = active_room.take() {
                leave_room(state, &prev_code, &prev_arc, identity).await;
                *room_rx = None;
            }
            let normalized = code.trim().to_ascii_uppercase();
            let Some(room_arc) = state.pvp.rooms.get_room(&normalized).await else {
                send_error(socket, "Room not found").await?;
                return Ok(());
            };

            let (rx, initial_envelope) = {
                let mut guard = room_arc.lock().await;
                let rx = guard.tx.subscribe();

                if let Some(existing) = guard.seats.iter_mut().find(|s| {
                    s.session_id == identity.session_id
                        || (identity.user_id.is_some() && s.user_id == identity.user_id)
                }) {
                    existing.session_id = identity.session_id;
                    existing.connected = true;
                    existing.disconnected_at = None;
                } else if !as_spectator
                    && guard.phase == RoomPhase::Waiting
                    && guard.seats.len() < guard.handler.max_players()
                {
                    let seat_num = u8::try_from(guard.seats.len()).unwrap_or(0);
                    guard.seats.push(RoomParticipant {
                        seat: seat_num,
                        session_id: identity.session_id,
                        user_id: identity.user_id,
                        display_name: identity.display_name.clone(),
                        ready: true,
                        connected: true,
                        disconnected_at: None,
                    });
                    if guard.handler.auto_start_when_full()
                        && guard.seats.len() == guard.handler.max_players()
                        && guard.phase == RoomPhase::Waiting
                    {
                        let names: Vec<String> =
                            guard.seats.iter().map(|s| s.display_name.clone()).collect();
                        let count = names.len();
                        guard.handler.on_match_start(count, &names);
                        guard.phase = RoomPhase::Playing;
                        guard.started_at = Some(Utc::now());
                    }
                } else {
                    guard
                        .spectators
                        .insert(identity.session_id, identity.display_name.clone());
                }

                guard.empty_since = None;

                let viewer_seat = guard.seat_for_session(identity.session_id, identity.user_id);
                let envelope = guard.projected_envelope(viewer_seat);
                let _ = guard.tx.send(RoomBroadcast::StateChanged);
                (rx, envelope)
            };

            *active_room = Some((normalized, room_arc));
            *room_rx = Some(rx);
            send_json(socket, &initial_envelope).await?;
        }
        ClientWsMessage::RoomLeave => {
            if let Some((code, room_arc)) = active_room.take() {
                leave_room(state, &code, &room_arc, identity).await;
                *room_rx = None;
            }
        }
        ClientWsMessage::RoomReady { ready } => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            let mut guard = room_arc.lock().await;
            if let Some(seat) = guard.seats.iter_mut().find(|s| {
                s.session_id == identity.session_id
                    || (identity.user_id.is_some() && s.user_id == identity.user_id)
            }) {
                seat.ready = ready;
                if guard.phase == RoomPhase::Waiting
                    && guard.handler.auto_start_when_full()
                    && guard.seats.len() == guard.handler.max_players()
                    && guard.seats.iter().all(|s| s.ready)
                {
                    let names: Vec<String> =
                        guard.seats.iter().map(|s| s.display_name.clone()).collect();
                    let count = names.len();
                    guard.handler.on_match_start(count, &names);
                    guard.phase = RoomPhase::Playing;
                    guard.started_at = Some(Utc::now());
                }
                let _ = guard.tx.send(RoomBroadcast::StateChanged);
            }
        }
        ClientWsMessage::RoomStart => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            let start_err: Option<String> = {
                let mut guard = room_arc.lock().await;
                let seat = guard.seat_for_session(identity.session_id, identity.user_id);
                if guard.phase != RoomPhase::Waiting {
                    Some("Room is already started".to_owned())
                } else if seat != Some(0) {
                    Some("Only the room host can start the game".to_owned())
                } else if guard.seats.len() < guard.handler.min_players() {
                    Some(format!(
                        "Need at least {} players to start",
                        guard.handler.min_players()
                    ))
                } else {
                    let names: Vec<String> =
                        guard.seats.iter().map(|s| s.display_name.clone()).collect();
                    let count = names.len();
                    let starter = u8::try_from(
                        usize::try_from(guard.match_index).unwrap_or(0) % count.max(1),
                    )
                    .unwrap_or(0);
                    guard.handler.set_starting_seat(starter);
                    guard.handler.on_match_start(count, &names);
                    guard.phase = RoomPhase::Playing;
                    guard.started_at = Some(Utc::now());
                    let _ = guard.tx.send(RoomBroadcast::StateChanged);
                    None
                }
            };
            if let Some(reason) = start_err {
                send_error(socket, &reason).await?;
            }
        }
        ClientWsMessage::RoomAction { action } => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            let mut finished_to_persist = false;
            let action_err: Option<String> = {
                let mut guard = room_arc.lock().await;
                let waiting_allowed =
                    guard.phase == RoomPhase::Waiting && guard.handler.allow_waiting_actions();
                if guard.phase != RoomPhase::Playing && !waiting_allowed {
                    Some("Match is not currently in progress".to_owned())
                } else if let Some(seat) =
                    guard.seat_for_session(identity.session_id, identity.user_id)
                {
                    match guard.handler.apply_action(seat, &action) {
                        Ok(()) => {
                            if guard.phase == RoomPhase::Playing && guard.handler.is_finished() {
                                guard.phase = RoomPhase::Finished;
                                guard.rematch_votes.clear();
                                finished_to_persist = true;
                            }
                            let _ = guard.tx.send(RoomBroadcast::StateChanged);
                            None
                        }
                        Err(reason) => Some(reason),
                    }
                } else {
                    Some("Spectators cannot make moves".to_owned())
                }
            };

            if let Some(reason) = action_err {
                send_error(socket, &reason).await?;
            } else if finished_to_persist {
                let guard = room_arc.lock().await;
                state
                    .pvp
                    .rooms
                    .persist_finished_match(&guard, &state.event_bus)
                    .await;
            }
        }
        ClientWsMessage::RoomChat { text } => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            if let Some(user_id) = identity.user_id {
                let muted_until: Option<chrono::DateTime<Utc>> =
                    sqlx::query_scalar("SELECT chat_muted_until FROM users WHERE id = $1")
                        .bind(user_id)
                        .fetch_optional(&state.pg)
                        .await
                        .ok()
                        .flatten();
                if let Some(until) = muted_until
                    && until > Utc::now()
                {
                    send_error(socket, "You are muted in chat").await?;
                    return Ok(());
                }
            }
            let banned_words = crate::modules::admin::settings::load_chat_banned_words(state).await;
            if crate::modules::admin::settings::contains_banned_word(&text, &banned_words) {
                send_error(socket, "Message contains restricted words").await?;
                return Ok(());
            }
            let mut finished_to_persist = false;
            let err_msg = {
                let mut guard = room_arc.lock().await;
                match validate_chat_message(&mut guard, identity.session_id, &text) {
                    Ok(cleaned) => {
                        let seat = guard.seat_for_session(identity.session_id, identity.user_id);
                        let consumed = if guard.phase == RoomPhase::Playing {
                            if let Some(s) = seat {
                                guard.handler.on_chat_message(s, &cleaned)
                            } else {
                                false
                            }
                        } else {
                            false
                        };
                        if consumed {
                            if guard.handler.is_finished() {
                                guard.phase = RoomPhase::Finished;
                                guard.rematch_votes.clear();
                                finished_to_persist = true;
                            }
                            let _ = guard.tx.send(RoomBroadcast::StateChanged);
                        } else {
                            let chat = RoomChatMessage {
                                id: Uuid::now_v7(),
                                sender_name: identity.display_name.clone(),
                                seat,
                                text: cleaned,
                                sent_at: Utc::now(),
                            };
                            if guard.chat_history.len() >= 30 {
                                guard.chat_history.pop_front();
                            }
                            guard.chat_history.push_back(chat.clone());
                            let _ = guard.tx.send(RoomBroadcast::Chat(chat));
                        }
                        None
                    }
                    Err(reason) => Some(reason),
                }
            };
            if let Some(reason) = err_msg {
                send_error(socket, &reason).await?;
            } else if finished_to_persist {
                let guard = room_arc.lock().await;
                state
                    .pvp
                    .rooms
                    .persist_finished_match(&guard, &state.event_bus)
                    .await;
            }
        }
        ClientWsMessage::RoomEmoji { emoji } => {
            let Some((_, ref room_arc)) = *active_room else {
                return Ok(());
            };
            let clean: String = emoji.trim().chars().take(MAX_EMOJI_LEN).collect();
            if clean.is_empty() {
                return Ok(());
            }
            let guard = room_arc.lock().await;
            let seat = guard.seat_for_session(identity.session_id, identity.user_id);
            let _ = guard.tx.send(RoomBroadcast::Emoji {
                sender_name: identity.display_name.clone(),
                seat,
                emoji: clean,
            });
        }
        ClientWsMessage::RoomRematch => {
            let Some((_, ref room_arc)) = *active_room else {
                return Ok(());
            };
            let mut guard = room_arc.lock().await;
            if guard.phase != RoomPhase::Finished {
                return Ok(());
            }
            if let Some(seat) = guard.seat_for_session(identity.session_id, identity.user_id) {
                guard.rematch_votes.insert(seat);
                if guard.rematch_votes.len() >= guard.seats.len()
                    && guard.seats.len() >= guard.handler.min_players()
                {
                    let player_count = guard.seats.len();
                    let names: Vec<String> =
                        guard.seats.iter().map(|s| s.display_name.clone()).collect();
                    guard.match_index = guard.match_index.saturating_add(1);
                    let starter = u8::try_from(
                        usize::try_from(guard.match_index).unwrap_or(0) % player_count.max(1),
                    )
                    .unwrap_or(0);
                    guard.handler.reset_for_rematch();
                    guard.handler.set_starting_seat(starter);
                    guard.handler.on_match_start(player_count, &names);
                    guard.winner_override = None;
                    guard.rematch_votes.clear();
                    guard.phase = RoomPhase::Playing;
                    guard.started_at = Some(Utc::now());
                }
                let _ = guard.tx.send(RoomBroadcast::StateChanged);
            }
        }
        ClientWsMessage::RoomChangeGame { game_slug, mode_id } => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            let err_msg: Option<String> = {
                let mut guard = room_arc.lock().await;
                let seat = guard.seat_for_session(identity.session_id, identity.user_id);
                if seat != Some(0) {
                    Some("Only the room host can change the game".to_owned())
                } else if guard.phase == RoomPhase::Playing {
                    Some("Finish the current match before switching games".to_owned())
                } else {
                    match super::engine::build_room_handler(game_slug.trim(), mode_id.trim()) {
                        Ok(new_handler) => {
                            if guard.seats.len() > new_handler.max_players() {
                                Some(format!(
                                    "Too many seated players ({}) for this game (max {})",
                                    guard.seats.len(),
                                    new_handler.max_players()
                                ))
                            } else {
                                if guard.phase == RoomPhase::Finished {
                                    guard.match_index = guard.match_index.saturating_add(1);
                                }
                                let starter = u8::try_from(
                                    usize::try_from(guard.match_index).unwrap_or(0)
                                        % guard.seats.len().max(1),
                                )
                                .unwrap_or(0);
                                guard.handler = new_handler;
                                guard.handler.set_starting_seat(starter);
                                guard.winner_override = None;
                                guard.rematch_votes.clear();
                                guard.started_at = None;
                                if guard.handler.auto_start_when_full()
                                    && guard.seats.len() == guard.handler.max_players()
                                {
                                    let names: Vec<String> = guard
                                        .seats
                                        .iter()
                                        .map(|s| s.display_name.clone())
                                        .collect();
                                    let count = names.len();
                                    guard.handler.on_match_start(count, &names);
                                    guard.phase = RoomPhase::Playing;
                                    guard.started_at = Some(Utc::now());
                                } else {
                                    guard.phase = RoomPhase::Waiting;
                                }
                                let _ = guard.tx.send(RoomBroadcast::StateChanged);
                                None
                            }
                        }
                        Err(_) => Some("Unsupported game or mode".to_owned()),
                    }
                }
            };
            if let Some(reason) = err_msg {
                send_error(socket, &reason).await?;
            }
        }
        ClientWsMessage::RoomForfeit { claim_win, reason } => {
            let Some((_, ref room_arc)) = *active_room else {
                send_error(socket, "Not inside a room").await?;
                return Ok(());
            };
            let is_claim = claim_win || reason.as_deref() == Some("opponent_disconnected");
            let mut finished_to_persist = false;
            let err_msg: Option<String> = {
                let mut guard = room_arc.lock().await;
                if guard.phase != RoomPhase::Playing {
                    Some("Match is not currently in progress".to_owned())
                } else if guard.seats.len() != 2 {
                    Some("Forfeit is only supported in 2-player matches".to_owned())
                } else if let Some(seat) =
                    guard.seat_for_session(identity.session_id, identity.user_id)
                {
                    if is_claim {
                        let opponent_timed_out = guard.seats.iter().any(|s| {
                            s.seat != seat
                                && !s.connected
                                && s.disconnected_at
                                    .is_some_and(|t| t.elapsed() >= ROOM_EMPTY_GRACE_PERIOD)
                        });
                        if opponent_timed_out {
                            guard.winner_override = Some(seat);
                            guard.phase = RoomPhase::Finished;
                            guard.rematch_votes.clear();
                            finished_to_persist = true;
                            let _ = guard.tx.send(RoomBroadcast::StateChanged);
                            None
                        } else {
                            Some(
                                "Opponent has not been disconnected long enough to claim win"
                                    .to_owned(),
                            )
                        }
                    } else {
                        let opponent_seat =
                            guard.seats.iter().find(|s| s.seat != seat).map(|s| s.seat);
                        guard.winner_override = opponent_seat;
                        guard.phase = RoomPhase::Finished;
                        guard.rematch_votes.clear();
                        finished_to_persist = true;
                        let _ = guard.tx.send(RoomBroadcast::StateChanged);
                        None
                    }
                } else {
                    Some("Spectators cannot forfeit a match".to_owned())
                }
            };

            if let Some(err) = err_msg {
                send_error(socket, &err).await?;
            } else if finished_to_persist {
                let guard = room_arc.lock().await;
                state
                    .pvp
                    .rooms
                    .persist_finished_match(&guard, &state.event_bus)
                    .await;
            }
        }
    }
    Ok(())
}

async fn leave_room(
    state: &AppState,
    code: &str,
    room_arc: &Arc<Mutex<RoomInstance>>,
    identity: &WsIdentity,
) {
    {
        let mut guard = room_arc.lock().await;
        if let Some(seat) = guard.seats.iter_mut().find(|s| {
            s.session_id == identity.session_id
                || (identity.user_id.is_some() && s.user_id == identity.user_id)
        }) {
            seat.connected = false;
            seat.disconnected_at = Some(Instant::now());
        }
        guard.spectators.remove(&identity.session_id);
        let _ = guard.tx.send(RoomBroadcast::StateChanged);
    }
    state.pvp.rooms.cleanup_if_empty(code).await;
}

async fn send_json(socket: &mut WebSocket, value: &Value) -> Result<(), ()> {
    let text = serde_json::to_string(value).map_err(|_| ())?;
    socket
        .send(Message::Text(text.into()))
        .await
        .map_err(|_| ())
}

async fn send_error(socket: &mut WebSocket, message: &str) -> Result<(), ()> {
    send_json(
        socket,
        &json!({
            "v": 1,
            "type": "room.error",
            "message": message,
        }),
    )
    .await
}

#[cfg(test)]
mod tests {
    use idwick_sdk::SecretString;

    use super::*;

    #[test]
    fn guest_seat_token_roundtrip_and_tamper_rejection() {
        let secret = SecretString::from("test-seat-secret-key-for-hmac".to_owned());
        let sid = Uuid::now_v7();
        let token = sign_guest_seat_token(sid, "Guest-AB12", &secret);
        assert!(token.is_some());
        if let Some(tok) = token {
            let verified = verify_guest_seat_token(&tok, &secret);
            assert_eq!(verified, Some((sid, "Guest-AB12".to_owned())));
            let tampered = format!("{tok}x");
            assert_eq!(verify_guest_seat_token(&tampered, &secret), None);
        }
    }
}
