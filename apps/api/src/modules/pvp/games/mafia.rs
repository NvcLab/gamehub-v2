//! Authoritative server-side room handler for **Mafia** (`mafia`) — Social Deduction Party Game (4–16 players).
//!
//! Features:
//! - 8 roles: Citizen, Mafia, Don, Detective, Doctor, Maniac, Beauty, Bodyguard
//! - Smart recommended presets by player count (4–16) + live host role customization in Waiting lobby
//! - Strict night resolution order: blocks → heals → bodyguard → kills → checks
//! - Strict Fog of War in `project_state(viewer_seat)` (never leaks living roles or private checks)

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

pub const MIN_PLAYERS: usize = 4;
pub const MAX_PLAYERS: usize = 16;

/// All playable roles in Mafia.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MafiaRole {
    Citizen,
    Mafia,
    Don,
    Detective,
    Doctor,
    Maniac,
    Beauty,
    Bodyguard,
}

impl MafiaRole {
    pub const fn is_mafia_team(self) -> bool {
        matches!(self, Self::Mafia | Self::Don)
    }

    pub const fn has_night_action(self) -> bool {
        !matches!(self, Self::Citizen)
    }
}

/// Game phase within a Mafia match.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MafiaPhase {
    Waiting,
    Night,
    Day,
    Voting,
    Finished,
}

/// Winning faction when the match ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WinningFaction {
    Town,
    Mafia,
    Maniac,
    Draw,
}

/// Configurable role counts and match options.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoleConfig {
    pub mafia: usize,
    pub don: usize,
    pub detective: usize,
    pub doctor: usize,
    pub maniac: usize,
    pub beauty: usize,
    pub bodyguard: usize,
    pub reveal_roles_on_death: bool,
}

impl RoleConfig {
    /// Smart recommended role preset based on player count `N` (4–16).
    ///
    /// - 4–5 players: 1 Mafia, 1 Doctor, 1 Detective, rest Citizens
    /// - 6–7 players: 1 Don, 1 Mafia, 1 Doctor, 1 Detective, rest Citizens
    /// - 8–10 players: 1 Don, 1 Mafia, 1 Doctor, 1 Detective, 1 Maniac, 1 Beauty, rest Citizens
    /// - 11–16 players: 1 Don, 2–3 Mafia, 1 Doctor, 1 Detective, 1 Maniac, 1 Beauty, 1 Bodyguard, rest Citizens
    pub const fn recommended(player_count: usize) -> Self {
        let reveal_roles_on_death = true;
        match player_count {
            0..=5 => Self {
                mafia: 1,
                don: 0,
                detective: 1,
                doctor: 1,
                maniac: 0,
                beauty: 0,
                bodyguard: 0,
                reveal_roles_on_death,
            },
            6..=7 => Self {
                mafia: 1,
                don: 1,
                detective: 1,
                doctor: 1,
                maniac: 0,
                beauty: 0,
                bodyguard: 0,
                reveal_roles_on_death,
            },
            8..=10 => Self {
                mafia: 1,
                don: 1,
                detective: 1,
                doctor: 1,
                maniac: 1,
                beauty: 1,
                bodyguard: 0,
                reveal_roles_on_death,
            },
            11..=13 => Self {
                mafia: 2,
                don: 1,
                detective: 1,
                doctor: 1,
                maniac: 1,
                beauty: 1,
                bodyguard: 1,
                reveal_roles_on_death,
            },
            _ => Self {
                mafia: 3,
                don: 1,
                detective: 1,
                doctor: 1,
                maniac: 1,
                beauty: 1,
                bodyguard: 1,
                reveal_roles_on_death,
            },
        }
    }

    pub const fn total_special(&self) -> usize {
        self.mafia
            + self.don
            + self.detective
            + self.doctor
            + self.maniac
            + self.beauty
            + self.bodyguard
    }

    pub const fn total_killers(&self) -> usize {
        self.mafia + self.don + self.maniac
    }

    pub fn validate_for(&self, player_count: usize) -> Result<(), String> {
        if !(MIN_PLAYERS..=MAX_PLAYERS).contains(&player_count) {
            return Err(format!(
                "Player count must be between {MIN_PLAYERS} and {MAX_PLAYERS}"
            ));
        }
        if self.total_killers() == 0 {
            return Err("At least one Mafia, Don, or Maniac is required".to_owned());
        }
        if self.don > 1
            || self.detective > 1
            || self.doctor > 1
            || self.maniac > 1
            || self.beauty > 1
            || self.bodyguard > 1
        {
            return Err("Unique special roles cannot exceed 1".to_owned());
        }
        if self.total_special() >= player_count {
            return Err("At least 1 Citizen is required (too many special roles)".to_owned());
        }
        Ok(())
    }

    pub fn build_role_deck(&self, player_count: usize) -> Vec<MafiaRole> {
        let mut deck = Vec::with_capacity(player_count);
        deck.extend(std::iter::repeat_n(MafiaRole::Don, self.don));
        deck.extend(std::iter::repeat_n(MafiaRole::Mafia, self.mafia));
        deck.extend(std::iter::repeat_n(MafiaRole::Detective, self.detective));
        deck.extend(std::iter::repeat_n(MafiaRole::Doctor, self.doctor));
        deck.extend(std::iter::repeat_n(MafiaRole::Maniac, self.maniac));
        deck.extend(std::iter::repeat_n(MafiaRole::Beauty, self.beauty));
        deck.extend(std::iter::repeat_n(MafiaRole::Bodyguard, self.bodyguard));
        let citizens = player_count.saturating_sub(deck.len());
        deck.extend(std::iter::repeat_n(MafiaRole::Citizen, citizens));
        deck.truncate(player_count);
        deck
    }
}

#[derive(Debug, Clone)]
struct MafiaPlayer {
    seat: u8,
    name: String,
    role: MafiaRole,
    alive: bool,
}

#[derive(Debug, Clone, Serialize)]
struct PrivateCheckResult {
    round: u32,
    kind: &'static str,
    target_seat: u8,
    target_name: String,
    positive: bool,
}

#[derive(Debug, Clone, Serialize)]
struct PublicEvent {
    round: u32,
    phase: &'static str,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    seat: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revealed_role: Option<MafiaRole>,
}

/// Authoritative server-side room handler for `mafia`.
pub struct MafiaRoomHandler {
    mode_id: String,
    phase: MafiaPhase,
    round: u32,
    config: RoleConfig,
    use_recommended: bool,
    players: Vec<MafiaPlayer>,
    /// Night targets submitted by seat for current night.
    night_targets: HashMap<u8, u8>,
    /// Optional separate Sheriff check submitted by Don for current night.
    don_check_target: Option<u8>,
    /// Seat healed by Doctor on the previous night (cannot repeat consecutively).
    doctor_last_healed: Option<u8>,
    /// Private check results keyed by viewer seat (Detective & Don only).
    private_results: HashMap<u8, Vec<PrivateCheckResult>>,
    /// Day vote-start readiness votes (non-host players can also request voting).
    start_vote_requests: HashSet<u8>,
    /// Public votes cast during `Voting`: `voter_seat -> Some(target_seat) | None (skip)`.
    day_votes: BTreeMap<u8, Option<u8>>,
    /// Chronological public log of deaths, saves, and lynches.
    events: Vec<PublicEvent>,
    /// Summary of the most recent night resolution for the morning banner.
    last_night_killed: Vec<u8>,
    last_night_saved: bool,
    last_night_bodyguard_sacrificed: bool,
    /// Summary of the most recent day lynch.
    last_day_lynched: Option<u8>,
    /// Winning faction once `phase == MafiaPhase::Finished`.
    winner: Option<WinningFaction>,
    /// Optional deterministic seed for unit tests.
    test_seed: Option<u64>,
}

impl MafiaRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        let normalized_mode = match mode_id {
            "classic" | "extended" => mode_id.to_owned(),
            _ => "classic".to_owned(),
        };
        Self {
            mode_id: normalized_mode,
            phase: MafiaPhase::Waiting,
            round: 0,
            config: RoleConfig::recommended(6),
            use_recommended: true,
            players: Vec::new(),
            night_targets: HashMap::new(),
            don_check_target: None,
            doctor_last_healed: None,
            private_results: HashMap::new(),
            start_vote_requests: HashSet::new(),
            day_votes: BTreeMap::new(),
            events: Vec::new(),
            last_night_killed: Vec::new(),
            last_night_saved: false,
            last_night_bodyguard_sacrificed: false,
            last_day_lynched: None,
            winner: None,
            test_seed: None,
        }
    }

    #[cfg(test)]
    fn with_test_seed(mode_id: &str, seed: u64) -> Self {
        let mut handler = Self::new(mode_id);
        handler.test_seed = Some(seed);
        handler
    }

    fn player(&self, seat: u8) -> Option<&MafiaPlayer> {
        self.players.iter().find(|p| p.seat == seat)
    }

    fn player_mut(&mut self, seat: u8) -> Option<&mut MafiaPlayer> {
        self.players.iter_mut().find(|p| p.seat == seat)
    }

    fn alive_seats(&self) -> Vec<u8> {
        self.players
            .iter()
            .filter(|p| p.alive)
            .map(|p| p.seat)
            .collect()
    }

    fn living_night_actors(&self) -> Vec<u8> {
        self.players
            .iter()
            .filter(|p| p.alive && p.role.has_night_action())
            .map(|p| p.seat)
            .collect()
    }

    fn handle_configure_roles(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != MafiaPhase::Waiting {
            return Err("Roles can only be configured before the match starts".to_owned());
        }
        if seat != 0 {
            return Err("Only the host can configure roles".to_owned());
        }

        let reveal_roles_on_death = action
            .get("reveal_roles_on_death")
            .and_then(Value::as_bool)
            .unwrap_or(self.config.reveal_roles_on_death);

        let player_count_hint = action
            .get("player_count")
            .and_then(Value::as_u64)
            .and_then(|v| usize::try_from(v).ok())
            .map(|n| n.clamp(MIN_PLAYERS, MAX_PLAYERS));

        if action
            .get("use_recommended")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            self.use_recommended = true;
            let n = player_count_hint.unwrap_or(6);
            let mut rec = RoleConfig::recommended(n);
            rec.reveal_roles_on_death = reveal_roles_on_death;
            self.config = rec;
            return Ok(());
        }

        let read_count = |key: &str, current: usize| -> usize {
            action
                .get(key)
                .and_then(Value::as_u64)
                .and_then(|v| usize::try_from(v).ok())
                .unwrap_or(current)
        };

        let next = RoleConfig {
            mafia: read_count("mafia", self.config.mafia),
            don: read_count("don", self.config.don),
            detective: read_count("detective", self.config.detective),
            doctor: read_count("doctor", self.config.doctor),
            maniac: read_count("maniac", self.config.maniac),
            beauty: read_count("beauty", self.config.beauty),
            bodyguard: read_count("bodyguard", self.config.bodyguard),
            reveal_roles_on_death,
        };

        let validate_n = player_count_hint.unwrap_or(MAX_PLAYERS);
        next.validate_for(validate_n)?;
        self.config = next;
        self.use_recommended = false;
        Ok(())
    }

    fn handle_night_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != MafiaPhase::Night {
            return Err("Night actions are only allowed during the Night phase".to_owned());
        }
        let actor = self
            .player(seat)
            .ok_or_else(|| "Invalid seat".to_owned())?
            .clone();
        if !actor.alive {
            return Err("Eliminated players cannot act".to_owned());
        }
        if !actor.role.has_night_action() {
            return Err("Citizens do not have a night action".to_owned());
        }

        let target_seat = action
            .get("target_seat")
            .and_then(Value::as_u64)
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| "Missing valid `target_seat`".to_owned())?;

        let target = self
            .player(target_seat)
            .ok_or_else(|| "Target seat does not exist".to_owned())?;
        if !target.alive {
            return Err("Cannot target an eliminated player".to_owned());
        }

        match actor.role {
            MafiaRole::Doctor => {
                if self.doctor_last_healed == Some(target_seat) {
                    return Err("Doctor cannot heal the same player two nights in a row".to_owned());
                }
            }
            MafiaRole::Bodyguard | MafiaRole::Beauty | MafiaRole::Detective | MafiaRole::Maniac => {
                if target_seat == seat {
                    return Err("You cannot target yourself with this role".to_owned());
                }
            }
            MafiaRole::Mafia | MafiaRole::Don => {
                if target.role.is_mafia_team() {
                    return Err("Mafia cannot target a fellow Mafia member".to_owned());
                }
            }
            MafiaRole::Citizen => {
                return Err("Citizens do not have a night action".to_owned());
            }
        }

        self.night_targets.insert(seat, target_seat);

        // Don may optionally include `check_seat` alongside their kill vote.
        if actor.role == MafiaRole::Don
            && let Some(check_seat) = action
                .get("check_seat")
                .and_then(Value::as_u64)
                .and_then(|v| u8::try_from(v).ok())
        {
            self.validate_don_check_target(seat, check_seat)?;
            self.don_check_target = Some(check_seat);
        }

        // Auto-resolve once every living night actor has submitted a target.
        let all_acted = self
            .living_night_actors()
            .into_iter()
            .all(|s| self.night_targets.contains_key(&s));
        if all_acted {
            self.resolve_night();
        }
        Ok(())
    }

    fn validate_don_check_target(&self, don_seat: u8, target_seat: u8) -> Result<(), String> {
        if target_seat == don_seat {
            return Err("Don cannot check themselves".to_owned());
        }
        let target = self
            .player(target_seat)
            .ok_or_else(|| "Target seat does not exist".to_owned())?;
        if !target.alive {
            return Err("Cannot check an eliminated player".to_owned());
        }
        if target.role.is_mafia_team() {
            return Err("Don cannot check a fellow Mafia member".to_owned());
        }
        Ok(())
    }

    fn handle_don_check(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != MafiaPhase::Night {
            return Err("Don check is only allowed during the Night phase".to_owned());
        }
        let actor = self.player(seat).ok_or_else(|| "Invalid seat".to_owned())?;
        if !actor.alive || actor.role != MafiaRole::Don {
            return Err("Only an alive Don can check for the Sheriff".to_owned());
        }
        let target_seat = action
            .get("target_seat")
            .and_then(Value::as_u64)
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| "Missing valid `target_seat`".to_owned())?;
        self.validate_don_check_target(seat, target_seat)?;
        self.don_check_target = Some(target_seat);
        Ok(())
    }

    /// Resolves the night in strict order:
    /// 1. Beauty block
    /// 2. Doctor heal
    /// 3. Bodyguard protection
    /// 4. Kills (Mafia/Don + Maniac)
    /// 5. Private checks (Detective + Don)
    #[allow(clippy::too_many_lines)]
    fn resolve_night(&mut self) {
        self.last_night_killed.clear();
        self.last_night_saved = false;
        self.last_night_bodyguard_sacrificed = false;

        // 1. Beauty blocks one target's night action.
        let blocked_seat: Option<u8> = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Beauty)
            .and_then(|p| self.night_targets.get(&p.seat).copied());

        let is_blocked = |seat: u8| blocked_seat == Some(seat);

        // 2. Doctor heals one target (if not blocked).
        let healed_seat: Option<u8> = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Doctor)
            .filter(|p| !is_blocked(p.seat))
            .and_then(|p| self.night_targets.get(&p.seat).copied());
        self.doctor_last_healed = healed_seat;

        // 3. Bodyguard protects one target (if not blocked).
        let guarded_pair: Option<(u8, u8)> = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Bodyguard)
            .filter(|p| !is_blocked(p.seat))
            .and_then(|p| {
                self.night_targets
                    .get(&p.seat)
                    .copied()
                    .map(|t| (p.seat, t))
            });

        // 4. Collect kill attacks (Mafia/Don + Maniac).
        let mut attacks: Vec<u8> = Vec::new();

        // Mafia team kill: Don's target takes priority if Don is alive and unblocked;
        // otherwise majority vote among unblocked living Mafia members.
        let don_target = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Don)
            .filter(|p| !is_blocked(p.seat))
            .and_then(|p| self.night_targets.get(&p.seat).copied());

        let mafia_kill_target = don_target.or_else(|| {
            let mut tally: BTreeMap<u8, usize> = BTreeMap::new();
            for p in &self.players {
                if p.alive
                    && p.role.is_mafia_team()
                    && !is_blocked(p.seat)
                    && let Some(&t) = self.night_targets.get(&p.seat)
                {
                    *tally.entry(t).or_insert(0) += 1;
                }
            }
            tally
                .into_iter()
                .max_by_key(|(_, count)| *count)
                .map(|(target, _)| target)
        });
        if let Some(t) = mafia_kill_target {
            attacks.push(t);
        }

        // Maniac solo kill.
        if let Some(maniac_target) = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Maniac)
            .filter(|p| !is_blocked(p.seat))
            .and_then(|p| self.night_targets.get(&p.seat).copied())
        {
            attacks.push(maniac_target);
        }

        // Resolve attacks against heals & bodyguard.
        let mut killed_set: HashSet<u8> = HashSet::new();
        let mut bodyguard_used = false;
        for target in attacks {
            if healed_seat == Some(target) {
                self.last_night_saved = true;
                continue;
            }
            if let Some((bg_seat, guarded_seat)) = guarded_pair
                && guarded_seat == target
                && !bodyguard_used
            {
                bodyguard_used = true;
                self.last_night_bodyguard_sacrificed = true;
                if healed_seat == Some(bg_seat) {
                    self.last_night_saved = true;
                } else {
                    killed_set.insert(bg_seat);
                }
                continue;
            }
            killed_set.insert(target);
        }

        // 5. Private checks (Detective & Don) — resolve for unblocked checkers.
        if let Some(det) = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Detective)
            .filter(|p| !is_blocked(p.seat))
            && let Some(&target_seat) = self.night_targets.get(&det.seat)
            && let Some(target) = self.player(target_seat)
        {
            let res = PrivateCheckResult {
                round: self.round,
                kind: "detective_check",
                target_seat,
                target_name: target.name.clone(),
                positive: target.role.is_mafia_team(),
            };
            self.private_results.entry(det.seat).or_default().push(res);
        }

        if let Some(don) = self
            .players
            .iter()
            .find(|p| p.alive && p.role == MafiaRole::Don)
            .filter(|p| !is_blocked(p.seat))
            && let Some(target_seat) = self.don_check_target
            && let Some(target) = self.player(target_seat)
        {
            let res = PrivateCheckResult {
                round: self.round,
                kind: "don_check",
                target_seat,
                target_name: target.name.clone(),
                positive: target.role == MafiaRole::Detective,
            };
            self.private_results.entry(don.seat).or_default().push(res);
        }

        // Apply deaths in deterministic seat order.
        let mut killed_vec: Vec<u8> = killed_set.into_iter().collect();
        killed_vec.sort_unstable();
        let reveal_on_death = self.config.reveal_roles_on_death;
        for seat in &killed_vec {
            let killed_info = self.player_mut(*seat).map(|p| {
                p.alive = false;
                (reveal_on_death.then_some(p.role), p.name.clone())
            });
            if let Some((revealed_role, name)) = killed_info {
                self.events.push(PublicEvent {
                    round: self.round,
                    phase: "night",
                    kind: "killed".to_owned(),
                    seat: Some(*seat),
                    name: Some(name),
                    revealed_role,
                });
            }
        }
        if killed_vec.is_empty() {
            self.events.push(PublicEvent {
                round: self.round,
                phase: "night",
                kind: if self.last_night_saved {
                    "saved".to_owned()
                } else {
                    "peaceful_night".to_owned()
                },
                seat: None,
                name: None,
                revealed_role: None,
            });
        }
        if self.last_night_bodyguard_sacrificed {
            self.events.push(PublicEvent {
                round: self.round,
                phase: "night",
                kind: "bodyguard_sacrifice".to_owned(),
                seat: None,
                name: None,
                revealed_role: None,
            });
        }

        self.last_night_killed = killed_vec;
        self.night_targets.clear();
        self.don_check_target = None;
        self.start_vote_requests.clear();
        self.day_votes.clear();

        if let Some(faction) = self.check_win_condition() {
            self.winner = Some(faction);
            self.phase = MafiaPhase::Finished;
        } else {
            self.phase = MafiaPhase::Day;
        }
    }

    fn handle_start_vote(&mut self, seat: u8) -> Result<(), String> {
        if self.phase != MafiaPhase::Day {
            return Err("Voting can only be started during the Day phase".to_owned());
        }
        let is_alive = self.player(seat).is_some_and(|p| p.alive);
        if seat != 0 && !is_alive {
            return Err("Eliminated players cannot start voting".to_owned());
        }

        if seat == 0 {
            self.phase = MafiaPhase::Voting;
            self.start_vote_requests.clear();
            self.day_votes.clear();
            return Ok(());
        }

        self.start_vote_requests.insert(seat);
        let alive_count = self.alive_seats().len();
        if self.start_vote_requests.len() * 2 > alive_count {
            self.phase = MafiaPhase::Voting;
            self.start_vote_requests.clear();
            self.day_votes.clear();
        }
        Ok(())
    }

    fn handle_vote(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.phase != MafiaPhase::Voting {
            return Err("Votes are only accepted during the Voting phase".to_owned());
        }
        let voter = self.player(seat).ok_or_else(|| "Invalid seat".to_owned())?;
        if !voter.alive {
            return Err("Eliminated players cannot vote".to_owned());
        }

        let target_opt: Option<u8> = match action.get("target_seat") {
            Some(Value::Null) | None => None,
            Some(v) => {
                let target_seat = v
                    .as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .ok_or_else(|| "Invalid `target_seat`".to_owned())?;
                let target = self
                    .player(target_seat)
                    .ok_or_else(|| "Target seat does not exist".to_owned())?;
                if !target.alive {
                    return Err("Cannot vote for an eliminated player".to_owned());
                }
                if target_seat == seat {
                    return Err("Cannot vote for yourself".to_owned());
                }
                Some(target_seat)
            }
        };

        self.day_votes.insert(seat, target_opt);

        // Auto-resolve once every living player has cast a vote.
        let all_voted = self
            .alive_seats()
            .into_iter()
            .all(|s| self.day_votes.contains_key(&s));
        if all_voted {
            self.resolve_voting();
        }
        Ok(())
    }

    fn resolve_voting(&mut self) {
        let mut counts: BTreeMap<Option<u8>, usize> = BTreeMap::new();
        for &target in self.day_votes.values() {
            *counts.entry(target).or_insert(0) += 1;
        }

        let max_votes = counts.values().copied().max().unwrap_or(0);
        let top_targets: Vec<Option<u8>> = counts
            .into_iter()
            .filter(|&(_, c)| c == max_votes && c > 0)
            .map(|(t, _)| t)
            .collect();

        // Strictly one leading candidate and it must not be `None` (skip).
        let lynched = if top_targets.len() == 1 {
            top_targets.first().copied().flatten()
        } else {
            None
        };

        self.last_day_lynched = lynched;
        let reveal_on_death = self.config.reveal_roles_on_death;
        if let Some(target_seat) = lynched {
            let lynched_info = self.player_mut(target_seat).map(|p| {
                p.alive = false;
                (reveal_on_death.then_some(p.role), p.name.clone())
            });
            if let Some((revealed_role, name)) = lynched_info {
                self.events.push(PublicEvent {
                    round: self.round,
                    phase: "voting",
                    kind: "lynched".to_owned(),
                    seat: Some(target_seat),
                    name: Some(name),
                    revealed_role,
                });
            }
        } else {
            self.events.push(PublicEvent {
                round: self.round,
                phase: "voting",
                kind: "no_lynch".to_owned(),
                seat: None,
                name: None,
                revealed_role: None,
            });
        }

        self.day_votes.clear();

        if let Some(faction) = self.check_win_condition() {
            self.winner = Some(faction);
            self.phase = MafiaPhase::Finished;
        } else {
            self.round = self.round.saturating_add(1);
            self.phase = MafiaPhase::Night;
        }
    }

    fn handle_resolve_phase(&mut self, seat: u8) -> Result<(), String> {
        if seat != 0 {
            return Err("Only the host can force-resolve the current phase".to_owned());
        }
        match self.phase {
            MafiaPhase::Night => {
                self.resolve_night();
                Ok(())
            }
            MafiaPhase::Day => {
                self.phase = MafiaPhase::Voting;
                self.start_vote_requests.clear();
                self.day_votes.clear();
                Ok(())
            }
            MafiaPhase::Voting => {
                self.resolve_voting();
                Ok(())
            }
            MafiaPhase::Waiting | MafiaPhase::Finished => {
                Err("Cannot resolve phase right now".to_owned())
            }
        }
    }

    fn check_win_condition(&self) -> Option<WinningFaction> {
        let mut alive_mafia = 0usize;
        let mut alive_maniac = 0usize;
        let mut alive_town = 0usize;

        for p in &self.players {
            if !p.alive {
                continue;
            }
            match p.role {
                MafiaRole::Mafia | MafiaRole::Don => alive_mafia += 1,
                MafiaRole::Maniac => alive_maniac += 1,
                MafiaRole::Citizen
                | MafiaRole::Detective
                | MafiaRole::Doctor
                | MafiaRole::Beauty
                | MafiaRole::Bodyguard => alive_town += 1,
            }
        }

        let alive_total = alive_mafia + alive_maniac + alive_town;
        if alive_total == 0 {
            return Some(WinningFaction::Draw);
        }
        if alive_maniac > 0 && alive_total <= 2 {
            return Some(WinningFaction::Maniac);
        }
        if alive_mafia == 0 && alive_maniac == 0 {
            return Some(WinningFaction::Town);
        }
        if alive_mafia > 0 && alive_maniac == 0 && alive_mafia >= alive_town {
            return Some(WinningFaction::Mafia);
        }
        None
    }

    fn shuffle_roles(&self, roles: &mut [MafiaRole]) {
        let len = roles.len();
        if len <= 1 {
            return;
        }
        let mut state = self.test_seed.unwrap_or_else(|| {
            let mut buf = [0u8; 8];
            if getrandom::fill(&mut buf).is_ok() {
                u64::from_le_bytes(buf)
            } else {
                0x9E37_79B9_7F4A_7C15
            }
        });
        // SplitMix64 Fisher-Yates shuffle (zero panics, no external rand crate needed).
        for i in (1..len).rev() {
            state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = state;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^= z >> 31;
            let bound = u64::try_from(i + 1).unwrap_or(1);
            let j = usize::try_from(z % bound).unwrap_or(0);
            roles.swap(i, j);
        }
    }
}

impl RoomHandler for MafiaRoomHandler {
    fn game_slug(&self) -> &'static str {
        "mafia"
    }

    fn mode_id(&self) -> String {
        self.mode_id.clone()
    }

    fn min_players(&self) -> usize {
        MIN_PLAYERS
    }

    fn max_players(&self) -> usize {
        MAX_PLAYERS
    }

    fn auto_start_when_full(&self) -> bool {
        false
    }

    fn allow_waiting_actions(&self) -> bool {
        true
    }

    fn on_match_start(&mut self, player_count: usize, player_names: &[String]) {
        let count = player_count.clamp(MIN_PLAYERS, MAX_PLAYERS);
        if self.use_recommended || self.config.validate_for(count).is_err() {
            let reveal = self.config.reveal_roles_on_death;
            let mut rec = RoleConfig::recommended(count);
            rec.reveal_roles_on_death = reveal;
            self.config = rec;
        }

        let mut deck = self.config.build_role_deck(count);
        self.shuffle_roles(&mut deck);

        self.players = deck
            .into_iter()
            .enumerate()
            .map(|(idx, role)| {
                let seat = u8::try_from(idx).unwrap_or(0);
                let name = player_names
                    .get(idx)
                    .cloned()
                    .unwrap_or_else(|| format!("Player {}", idx + 1));
                MafiaPlayer {
                    seat,
                    name,
                    role,
                    alive: true,
                }
            })
            .collect();

        self.phase = MafiaPhase::Night;
        self.round = 1;
        self.night_targets.clear();
        self.don_check_target = None;
        self.doctor_last_healed = None;
        self.private_results.clear();
        self.start_vote_requests.clear();
        self.day_votes.clear();
        self.events.clear();
        self.last_night_killed.clear();
        self.last_night_saved = false;
        self.last_night_bodyguard_sacrificed = false;
        self.last_day_lynched = None;
        self.winner = None;
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let kind = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| "Action must include a `type` field".to_owned())?;

        match kind {
            "configure_roles" => self.handle_configure_roles(seat, action),
            "night_action" => self.handle_night_action(seat, action),
            "don_check" => self.handle_don_check(seat, action),
            "start_vote" => self.handle_start_vote(seat),
            "vote" => self.handle_vote(seat, action),
            "resolve_phase" => self.handle_resolve_phase(seat),
            _ => Err(format!("Unknown Mafia action type: `{kind}`")),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let viewer_player = viewer_seat.and_then(|s| self.player(s));
        let viewer_role = viewer_player.map(|p| p.role);
        let viewer_is_mafia = viewer_role.is_some_and(MafiaRole::is_mafia_team);
        let is_finished = self.phase == MafiaPhase::Finished;

        // STRICT Fog of War: never reveal living non-teammate roles before game over.
        let projected_players: Vec<Value> = self
            .players
            .iter()
            .map(|p| {
                let can_see_role = is_finished
                    || viewer_seat == Some(p.seat)
                    || (!p.alive && self.config.reveal_roles_on_death)
                    || (viewer_is_mafia && p.role.is_mafia_team());
                json!({
                    "seat": p.seat,
                    "name": p.name,
                    "alive": p.alive,
                    "role": can_see_role.then_some(p.role),
                })
            })
            .collect();

        let teammates: Vec<u8> = if viewer_is_mafia {
            self.players
                .iter()
                .filter(|p| p.role.is_mafia_team() && viewer_seat != Some(p.seat))
                .map(|p| p.seat)
                .collect()
        } else {
            Vec::new()
        };

        let private_results: Vec<&PrivateCheckResult> = viewer_seat
            .and_then(|s| self.private_results.get(&s))
            .map(|v| v.iter().collect())
            .unwrap_or_default();

        let your_night_target = viewer_seat.and_then(|s| self.night_targets.get(&s).copied());
        let your_don_check_target = if viewer_role == Some(MafiaRole::Don) {
            self.don_check_target
        } else {
            None
        };
        let doctor_last_healed = if viewer_role == Some(MafiaRole::Doctor) {
            self.doctor_last_healed
        } else {
            None
        };

        let mafia_night_votes: BTreeMap<String, u8> = if viewer_is_mafia {
            self.players
                .iter()
                .filter(|p| p.alive && p.role.is_mafia_team())
                .filter_map(|p| {
                    self.night_targets
                        .get(&p.seat)
                        .map(|&t| (p.seat.to_string(), t))
                })
                .collect()
        } else {
            BTreeMap::new()
        };

        let night_actors = self.living_night_actors();
        let night_acted_count = night_actors
            .iter()
            .filter(|s| self.night_targets.contains_key(s))
            .count();

        let votes: BTreeMap<String, Option<u8>> = self
            .day_votes
            .iter()
            .map(|(&k, &v)| (k.to_string(), v))
            .collect();

        json!({
            "mode": self.mode_id,
            "phase": self.phase,
            "round": self.round,
            "config": self.config,
            "use_recommended": self.use_recommended,
            "players": projected_players,
            "your_role": viewer_role,
            "teammates": teammates,
            "private_results": private_results,
            "your_night_target": your_night_target,
            "your_don_check_target": your_don_check_target,
            "doctor_last_healed": doctor_last_healed,
            "mafia_night_votes": mafia_night_votes,
            "night_progress": {
                "acted": night_acted_count,
                "total": night_actors.len(),
            },
            "start_vote_count": self.start_vote_requests.len(),
            "votes": votes,
            "events": self.events,
            "last_night": {
                "killed": self.last_night_killed,
                "saved": self.last_night_saved,
                "bodyguard_sacrificed": self.last_night_bodyguard_sacrificed,
            },
            "last_day_lynched": self.last_day_lynched,
            "winner": self.winner,
        })
    }

    fn is_finished(&self) -> bool {
        self.phase == MafiaPhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        let faction = self.winner?;
        match faction {
            WinningFaction::Town => self
                .players
                .iter()
                .find(|p| !p.role.is_mafia_team() && p.role != MafiaRole::Maniac)
                .map(|p| p.seat),
            WinningFaction::Mafia => self
                .players
                .iter()
                .find(|p| p.role.is_mafia_team())
                .map(|p| p.seat),
            WinningFaction::Maniac => self
                .players
                .iter()
                .find(|p| p.role == MafiaRole::Maniac)
                .map(|p| p.seat),
            WinningFaction::Draw => None,
        }
    }

    fn reset_for_rematch(&mut self) {
        self.phase = MafiaPhase::Waiting;
        self.round = 0;
        self.players.clear();
        self.night_targets.clear();
        self.don_check_target = None;
        self.doctor_last_healed = None;
        self.private_results.clear();
        self.start_vote_requests.clear();
        self.day_votes.clear();
        self.events.clear();
        self.last_night_killed.clear();
        self.last_night_saved = false;
        self.last_night_bodyguard_sacrificed = false;
        self.last_day_lynched = None;
        self.winner = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_names(n: usize) -> Vec<String> {
        (1..=n).map(|i| format!("Player {i}")).collect()
    }

    fn find_seat_by_role(handler: &MafiaRoomHandler, role: MafiaRole) -> Option<u8> {
        handler
            .players
            .iter()
            .find(|p| p.role == role)
            .map(|p| p.seat)
    }

    #[test]
    fn recommended_presets_match_player_counts() {
        for n in MIN_PLAYERS..=MAX_PLAYERS {
            let cfg = RoleConfig::recommended(n);
            assert!(cfg.validate_for(n).is_ok(), "invalid preset for {n}");
            let deck = cfg.build_role_deck(n);
            assert_eq!(deck.len(), n);
            assert!(deck.contains(&MafiaRole::Citizen));
        }

        let r4 = RoleConfig::recommended(4);
        assert_eq!((r4.don, r4.mafia, r4.doctor, r4.detective), (0, 1, 1, 1));

        let r6 = RoleConfig::recommended(6);
        assert_eq!((r6.don, r6.mafia, r6.doctor, r6.detective), (1, 1, 1, 1));

        let r9 = RoleConfig::recommended(9);
        assert_eq!((r9.don, r9.mafia, r9.maniac, r9.beauty), (1, 1, 1, 1));

        let r12 = RoleConfig::recommended(12);
        assert_eq!(
            (r12.don, r12.mafia, r12.maniac, r12.beauty, r12.bodyguard),
            (1, 2, 1, 1, 1)
        );
    }

    #[test]
    fn fog_of_war_hides_living_roles_and_private_checks() {
        let mut handler = MafiaRoomHandler::with_test_seed("extended", 42);
        handler.on_match_start(8, &sample_names(8));

        let citizen_seat = find_seat_by_role(&handler, MafiaRole::Citizen);
        let don_seat = find_seat_by_role(&handler, MafiaRole::Don);
        let mafia_seat = find_seat_by_role(&handler, MafiaRole::Mafia);
        assert!(citizen_seat.is_some());
        assert!(don_seat.is_some());
        assert!(mafia_seat.is_some());

        let Some(cit) = citizen_seat else {
            return;
        };
        let Some(don) = don_seat else {
            return;
        };
        let Some(maf) = mafia_seat else {
            return;
        };

        // Citizen sees only their own role.
        let cit_view = handler.project_state(Some(cit));
        let players = cit_view
            .get("players")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let visible_roles: Vec<u8> = players
            .iter()
            .filter(|p| !p.get("role").is_none_or(Value::is_null))
            .filter_map(|p| p.get("seat").and_then(Value::as_u64))
            .filter_map(|s| u8::try_from(s).ok())
            .collect();
        assert_eq!(visible_roles, vec![cit]);

        // Don sees themselves AND fellow Mafia teammate, but nobody else.
        let don_view = handler.project_state(Some(don));
        let don_players = don_view
            .get("players")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut don_visible: Vec<u8> = don_players
            .iter()
            .filter(|p| !p.get("role").is_none_or(Value::is_null))
            .filter_map(|p| p.get("seat").and_then(Value::as_u64))
            .filter_map(|s| u8::try_from(s).ok())
            .collect();
        don_visible.sort_unstable();
        let mut expected = vec![don, maf];
        expected.sort_unstable();
        assert_eq!(don_visible, expected);

        // Spectator sees zero living roles.
        let spec_view = handler.project_state(None);
        let spec_players = spec_view
            .get("players")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        assert!(
            spec_players
                .iter()
                .all(|p| p.get("role").is_none_or(Value::is_null))
        );
    }

    #[test]
    fn night_resolution_order_block_heal_bodyguard_kill_check() {
        let mut handler = MafiaRoomHandler::with_test_seed("extended", 7);
        handler.players = vec![
            MafiaPlayer {
                seat: 0,
                name: "Host".to_owned(),
                role: MafiaRole::Citizen,
                alive: true,
            },
            MafiaPlayer {
                seat: 1,
                name: "Maf".to_owned(),
                role: MafiaRole::Don,
                alive: true,
            },
            MafiaPlayer {
                seat: 2,
                name: "Doc".to_owned(),
                role: MafiaRole::Doctor,
                alive: true,
            },
            MafiaPlayer {
                seat: 3,
                name: "Det".to_owned(),
                role: MafiaRole::Detective,
                alive: true,
            },
            MafiaPlayer {
                seat: 4,
                name: "Bg".to_owned(),
                role: MafiaRole::Bodyguard,
                alive: true,
            },
            MafiaPlayer {
                seat: 5,
                name: "Beau".to_owned(),
                role: MafiaRole::Beauty,
                alive: true,
            },
            MafiaPlayer {
                seat: 6,
                name: "Man".to_owned(),
                role: MafiaRole::Maniac,
                alive: true,
            },
            MafiaPlayer {
                seat: 7,
                name: "Cit2".to_owned(),
                role: MafiaRole::Citizen,
                alive: true,
            },
        ];
        handler.phase = MafiaPhase::Night;
        handler.round = 1;

        // Beauty blocks Maniac (6), Doctor heals Host (0), Bodyguard guards Cit2 (7),
        // Don kills Cit2 (7) and checks Det (3), Maniac tries to kill Doc (2) (blocked!),
        // Detective checks Don (1).
        assert!(
            handler
                .apply_action(5, &json!({"type": "night_action", "target_seat": 6}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(2, &json!({"type": "night_action", "target_seat": 0}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(4, &json!({"type": "night_action", "target_seat": 7}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(6, &json!({"type": "night_action", "target_seat": 2}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(3, &json!({"type": "night_action", "target_seat": 1}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(
                    1,
                    &json!({"type": "night_action", "target_seat": 7, "check_seat": 3})
                )
                .is_ok()
        );

        // Auto-resolved into Day.
        assert_eq!(handler.phase, MafiaPhase::Day);
        // Bodyguard (4) died in place of Cit2 (7); Doc (2) survived because Maniac was blocked.
        assert!(handler.player(7).is_some_and(|p| p.alive));
        assert!(handler.player(4).is_some_and(|p| !p.alive));
        assert!(handler.player(2).is_some_and(|p| p.alive));
        assert!(handler.last_night_bodyguard_sacrificed);

        // Detective got positive check on Don; Don got positive check on Detective.
        assert!(
            handler
                .private_results
                .get(&3)
                .and_then(|v| v.first())
                .is_some_and(|r| r.target_seat == 1 && r.positive)
        );
        assert!(
            handler
                .private_results
                .get(&1)
                .and_then(|v| v.first())
                .is_some_and(|r| r.target_seat == 3 && r.positive)
        );
    }

    #[test]
    fn doctor_cannot_heal_same_player_twice_in_a_row() {
        let mut handler = MafiaRoomHandler::with_test_seed("classic", 1);
        handler.players = vec![
            MafiaPlayer {
                seat: 0,
                name: "A".to_owned(),
                role: MafiaRole::Citizen,
                alive: true,
            },
            MafiaPlayer {
                seat: 1,
                name: "B".to_owned(),
                role: MafiaRole::Mafia,
                alive: true,
            },
            MafiaPlayer {
                seat: 2,
                name: "C".to_owned(),
                role: MafiaRole::Doctor,
                alive: true,
            },
            MafiaPlayer {
                seat: 3,
                name: "D".to_owned(),
                role: MafiaRole::Detective,
                alive: true,
            },
        ];
        handler.phase = MafiaPhase::Night;
        handler.round = 1;
        handler.doctor_last_healed = Some(0);

        let err = handler.apply_action(2, &json!({"type": "night_action", "target_seat": 0}));
        assert!(err.is_err());
        let ok = handler.apply_action(2, &json!({"type": "night_action", "target_seat": 3}));
        assert!(ok.is_ok());
    }

    #[test]
    fn voting_lynches_mafia_and_town_wins() {
        let mut handler = MafiaRoomHandler::with_test_seed("classic", 9);
        handler.players = vec![
            MafiaPlayer {
                seat: 0,
                name: "A".to_owned(),
                role: MafiaRole::Citizen,
                alive: true,
            },
            MafiaPlayer {
                seat: 1,
                name: "B".to_owned(),
                role: MafiaRole::Mafia,
                alive: true,
            },
            MafiaPlayer {
                seat: 2,
                name: "C".to_owned(),
                role: MafiaRole::Doctor,
                alive: true,
            },
            MafiaPlayer {
                seat: 3,
                name: "D".to_owned(),
                role: MafiaRole::Detective,
                alive: true,
            },
        ];
        handler.phase = MafiaPhase::Day;
        handler.round = 1;

        assert!(
            handler
                .apply_action(0, &json!({"type": "start_vote"}))
                .is_ok()
        );
        assert_eq!(handler.phase, MafiaPhase::Voting);

        assert!(
            handler
                .apply_action(0, &json!({"type": "vote", "target_seat": 1}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(2, &json!({"type": "vote", "target_seat": 1}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(3, &json!({"type": "vote", "target_seat": 1}))
                .is_ok()
        );
        assert!(
            handler
                .apply_action(1, &json!({"type": "vote", "target_seat": 0}))
                .is_ok()
        );

        assert!(handler.is_finished());
        assert_eq!(handler.winner, Some(WinningFaction::Town));
        assert_eq!(handler.winner_seat(), Some(0));
    }

    #[test]
    fn host_can_configure_custom_roles_in_waiting_lobby() {
        let mut handler = MafiaRoomHandler::new("extended");
        let err_non_host = handler.apply_action(1, &json!({"type": "configure_roles", "mafia": 2}));
        assert!(err_non_host.is_err());

        let err_no_citizens = handler.apply_action(
            0,
            &json!({
                "type": "configure_roles",
                "player_count": 4,
                "don": 1,
                "mafia": 1,
                "doctor": 1,
                "detective": 1
            }),
        );
        assert!(err_no_citizens.is_err());

        let ok = handler.apply_action(
            0,
            &json!({
                "type": "configure_roles",
                "player_count": 6,
                "don": 1,
                "mafia": 0,
                "doctor": 1,
                "detective": 1,
                "maniac": 1,
                "beauty": 0,
                "bodyguard": 0,
                "reveal_roles_on_death": false
            }),
        );
        assert!(ok.is_ok());
        assert!(!handler.use_recommended);
        assert_eq!(handler.config.maniac, 1);
        assert!(!handler.config.reveal_roles_on_death);
    }
}
