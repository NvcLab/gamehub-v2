use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::GameCoreError;

/// Lifecycle phase of a multiplayer room match.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum RoomPhase {
    Lobby,
    Active,
    RoundEnd,
    Finished,
}

/// Seated participant metadata supplied when initializing a match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SeatInfo {
    pub seat: usize,
    pub player_id: String,
    pub display_name: String,
    pub is_bot: bool,
    pub team_id: Option<u32>,
}

/// Rating-agnostic outcome for a single seated participant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ParticipantOutcome {
    pub seat: usize,
    pub team_id: Option<u32>,
    /// 1-based placement (`1` = winner; tied players share the same placement).
    pub placement: u32,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub score: i64,
    pub disconnected: bool,
}

/// Complete match outcome returned when a multiplayer game finishes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct MatchOutcome {
    pub participants: Vec<ParticipantOutcome>,
    pub is_draw: bool,
    pub reason: String,
}

/// Transition directive emitted by [`RoomGameHandler::apply_action`] and [`RoomGameHandler::on_timeout`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum RoomTransition {
    /// Match continues in the active phase.
    Continue { next_turn_seat: Option<usize> },
    /// Current round ended and the room transitions to [`RoomPhase::RoundEnd`].
    RoundEnded { round: u32 },
    /// Match finished and the room transitions to [`RoomPhase::Finished`].
    MatchFinished { outcome: MatchOutcome },
}

/// Universal multiplayer room game contract implemented by every `PvP` game engine.
///
/// Fog of War invariant: [`RoomGameHandler::project_state`] MUST return a typed projection
/// that omits hidden opponent state and the match seed for spectators (`viewer_seat == None`)
/// and unauthorized seats while the match is active.
pub trait RoomGameHandler: Send + Sync {
    type State: Serialize + DeserializeOwned + Send + Sync;
    type Action: DeserializeOwned + Send;
    type ProjectedState: Serialize + Send;

    fn slug(&self) -> &'static str;
    fn min_players(&self) -> usize;
    fn max_players(&self) -> usize;

    fn supports_spectators(&self) -> bool {
        true
    }

    fn supports_ai(&self) -> bool {
        false
    }

    fn turn_timeout_sec(&self) -> Option<u64> {
        None
    }

    fn round_timeout_sec(&self) -> Option<u64> {
        None
    }

    /// Initializes the authoritative game state for a new match.
    fn initial_state(
        &self,
        config: &Value,
        seats: &[SeatInfo],
        seed: &str,
    ) -> Result<Self::State, GameCoreError>;

    /// Applies a validated player action for `seat` to the authoritative state.
    fn apply_action(
        &self,
        state: &mut Self::State,
        seat: usize,
        action: Self::Action,
    ) -> Result<RoomTransition, GameCoreError>;

    /// Projects authoritative state for `viewer_seat` (`None` for spectators), enforcing Fog of War.
    fn project_state(
        &self,
        state: &Self::State,
        viewer_seat: Option<usize>,
    ) -> Self::ProjectedState;

    /// Evaluates whether the match has reached a terminal outcome.
    fn check_outcome(&self, state: &Self::State) -> Option<MatchOutcome>;

    /// Handles a turn or round timer expiration in the given `phase`.
    fn on_timeout(
        &self,
        state: &mut Self::State,
        phase: RoomPhase,
    ) -> Result<RoomTransition, GameCoreError>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rng::DeterministicRng;

    #[derive(Debug, Clone, Serialize, Deserialize)]
    struct SecretCardState {
        secret_seed: String,
        secret_cards: [u32; 2],
        revealed: [bool; 2],
        phase: RoomPhase,
        active_seat: usize,
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    enum SecretCardAction {
        Reveal,
    }

    #[derive(Debug, Clone, PartialEq, Eq, Serialize)]
    struct SecretCardProjection {
        phase: RoomPhase,
        active_seat: usize,
        own_card: Option<u32>,
        public_cards: [Option<u32>; 2],
        revealed_seed: Option<String>,
    }

    struct SecretCardDuel;

    impl RoomGameHandler for SecretCardDuel {
        type State = SecretCardState;
        type Action = SecretCardAction;
        type ProjectedState = SecretCardProjection;

        fn slug(&self) -> &'static str {
            "secret-card-duel"
        }

        fn min_players(&self) -> usize {
            2
        }

        fn max_players(&self) -> usize {
            2
        }

        fn turn_timeout_sec(&self) -> Option<u64> {
            Some(30)
        }

        fn initial_state(
            &self,
            _config: &Value,
            seats: &[SeatInfo],
            seed: &str,
        ) -> Result<Self::State, GameCoreError> {
            if seats.len() != 2 {
                return Err(GameCoreError::InvalidRoomConfig(
                    "secret-card-duel requires exactly 2 seats".to_owned(),
                ));
            }
            let mut rng = DeterministicRng::from_seed_str(seed);
            let card_0 = rng.gen_range_u32(100..500)?;
            let card_1 = rng.gen_range_u32(600..999)?;
            Ok(SecretCardState {
                secret_seed: seed.to_owned(),
                secret_cards: [card_0, card_1],
                revealed: [false, false],
                phase: RoomPhase::Active,
                active_seat: 0,
            })
        }

        fn apply_action(
            &self,
            state: &mut Self::State,
            seat: usize,
            action: Self::Action,
        ) -> Result<RoomTransition, GameCoreError> {
            if state.phase != RoomPhase::Active {
                return Err(GameCoreError::InvalidPhase {
                    expected: "active",
                    actual: format!("{:?}", state.phase),
                });
            }
            if seat >= 2 {
                return Err(GameCoreError::InvalidSeat { seat });
            }
            if seat != state.active_seat {
                return Err(GameCoreError::InvalidAction("not your turn".to_owned()));
            }
            match action {
                SecretCardAction::Reveal => {
                    state.revealed[seat] = true;
                    if let Some(outcome) = self.check_outcome(state) {
                        state.phase = RoomPhase::Finished;
                        Ok(RoomTransition::MatchFinished { outcome })
                    } else {
                        state.active_seat = 1 - seat;
                        Ok(RoomTransition::Continue {
                            next_turn_seat: Some(state.active_seat),
                        })
                    }
                }
            }
        }

        fn project_state(
            &self,
            state: &Self::State,
            viewer_seat: Option<usize>,
        ) -> Self::ProjectedState {
            let own_card = viewer_seat.and_then(|s| state.secret_cards.get(s).copied());
            let public_cards = [
                state.revealed[0].then_some(state.secret_cards[0]),
                state.revealed[1].then_some(state.secret_cards[1]),
            ];
            let revealed_seed =
                (state.phase == RoomPhase::Finished).then(|| state.secret_seed.clone());

            SecretCardProjection {
                phase: state.phase,
                active_seat: state.active_seat,
                own_card,
                public_cards,
                revealed_seed,
            }
        }

        fn check_outcome(&self, state: &Self::State) -> Option<MatchOutcome> {
            if !(state.revealed[0] && state.revealed[1]) {
                return None;
            }
            let (p0, p1, is_draw) = match state.secret_cards[0].cmp(&state.secret_cards[1]) {
                std::cmp::Ordering::Greater => (1, 2, false),
                std::cmp::Ordering::Less => (2, 1, false),
                std::cmp::Ordering::Equal => (1, 1, true),
            };
            Some(MatchOutcome {
                participants: vec![
                    ParticipantOutcome {
                        seat: 0,
                        team_id: None,
                        placement: p0,
                        score: i64::from(state.secret_cards[0]),
                        disconnected: false,
                    },
                    ParticipantOutcome {
                        seat: 1,
                        team_id: None,
                        placement: p1,
                        score: i64::from(state.secret_cards[1]),
                        disconnected: false,
                    },
                ],
                is_draw,
                reason: "showdown".to_owned(),
            })
        }

        fn on_timeout(
            &self,
            state: &mut Self::State,
            phase: RoomPhase,
        ) -> Result<RoomTransition, GameCoreError> {
            if phase != RoomPhase::Active {
                return Err(GameCoreError::InvalidPhase {
                    expected: "active",
                    actual: format!("{phase:?}"),
                });
            }
            let loser = state.active_seat;
            let winner = 1 - loser;
            state.phase = RoomPhase::Finished;
            Ok(RoomTransition::MatchFinished {
                outcome: MatchOutcome {
                    participants: vec![
                        ParticipantOutcome {
                            seat: winner,
                            team_id: None,
                            placement: 1,
                            score: 1,
                            disconnected: false,
                        },
                        ParticipantOutcome {
                            seat: loser,
                            team_id: None,
                            placement: 2,
                            score: 0,
                            disconnected: true,
                        },
                    ],
                    is_draw: false,
                    reason: "turn_timeout".to_owned(),
                },
            })
        }
    }

    fn sample_seats() -> Vec<SeatInfo> {
        vec![
            SeatInfo {
                seat: 0,
                player_id: "u1".to_owned(),
                display_name: "Alice".to_owned(),
                is_bot: false,
                team_id: None,
            },
            SeatInfo {
                seat: 1,
                player_id: "u2".to_owned(),
                display_name: "Bob".to_owned(),
                is_bot: false,
                team_id: None,
            },
        ]
    }

    #[test]
    fn fog_of_war_projection_hides_opponent_cards_and_seed()
    -> Result<(), Box<dyn std::error::Error>> {
        let handler = SecretCardDuel;
        let seed = "top-secret-match-seed-xyz";
        let mut state = handler.initial_state(&Value::Null, &sample_seats(), seed)?;

        let p0_view = handler.project_state(&state, Some(0));
        let p0_json = serde_json::to_string(&p0_view)?;
        assert_eq!(p0_view.own_card, Some(state.secret_cards[0]));
        assert_eq!(p0_view.public_cards, [None, None]);
        assert!(p0_view.revealed_seed.is_none());
        assert!(!p0_json.contains(&state.secret_cards[1].to_string()));
        assert!(!p0_json.contains(seed));

        let spectator_view = handler.project_state(&state, None);
        let spectator_json = serde_json::to_string(&spectator_view)?;
        assert_eq!(spectator_view.own_card, None);
        assert_eq!(spectator_view.public_cards, [None, None]);
        assert!(!spectator_json.contains(&state.secret_cards[0].to_string()));
        assert!(!spectator_json.contains(&state.secret_cards[1].to_string()));
        assert!(!spectator_json.contains(seed));

        let t1 = handler.apply_action(&mut state, 0, SecretCardAction::Reveal)?;
        assert_eq!(
            t1,
            RoomTransition::Continue {
                next_turn_seat: Some(1)
            }
        );

        let t2 = handler.apply_action(&mut state, 1, SecretCardAction::Reveal)?;
        assert!(matches!(t2, RoomTransition::MatchFinished { .. }));

        let final_spectator = handler.project_state(&state, None);
        assert_eq!(final_spectator.phase, RoomPhase::Finished);
        assert_eq!(final_spectator.revealed_seed.as_deref(), Some(seed));
        Ok(())
    }

    #[test]
    fn timeout_forfeits_active_seat() -> Result<(), Box<dyn std::error::Error>> {
        let handler = SecretCardDuel;
        let mut state = handler.initial_state(&Value::Null, &sample_seats(), "timeout-seed")?;

        let transition = handler.on_timeout(&mut state, RoomPhase::Active)?;
        match transition {
            RoomTransition::MatchFinished { outcome } => {
                assert_eq!(outcome.reason, "turn_timeout");
                assert!(!outcome.is_draw);
                assert_eq!(outcome.participants[0].seat, 1);
                assert_eq!(outcome.participants[0].placement, 1);
                assert!(outcome.participants[1].disconnected);
            }
            other => {
                return Err(format!("unexpected transition: {other:?}").into());
            }
        }
        Ok(())
    }
}
