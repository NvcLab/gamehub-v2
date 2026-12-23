//! Authoritative server-side room handler for Battleship (`battleship`).
//!
//! Classic 10×10 naval combat with strict Fog-of-War projection:
//! - Placement phase: both players place 10 ships (1×4, 2×3, 3×2, 4×1) with no-touching
//!   (including diagonals) validation, or request server-side `auto_place`, then mark `ready`.
//! - Battle phase: turn-based shooting (`classic`: extra turn on hit; `salvo`: shots equal
//!   to surviving ships). Sinking a ship automatically marks all surrounding water cells as miss.
//! - Fog of War: `project_state` never leaks unhit opponent ships to players or spectators.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

const BOARD_SIZE: usize = 10;
const FLEET_SPEC: [usize; 10] = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
const MAX_AUTO_PLACE_ATTEMPTS: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BattleshipMode {
    Classic,
    Salvo,
}

impl BattleshipMode {
    fn from_mode_id(mode_id: &str) -> Self {
        match mode_id {
            "salvo" => Self::Salvo,
            _ => Self::Classic,
        }
    }

    const fn as_str(self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Salvo => "salvo",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MatchPhase {
    Placement,
    Battle,
    Finished,
}

impl MatchPhase {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Placement => "placement",
            Self::Battle => "battle",
            Self::Finished => "finished",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShotCell {
    Unknown,
    Miss,
    Hit,
    Sunk,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct ShipPlacement {
    x: usize,
    y: usize,
    length: usize,
    horizontal: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ShipState {
    placement: ShipPlacement,
    sunk: bool,
}

impl ShipState {
    fn cells(self) -> Vec<(usize, usize)> {
        let mut out = Vec::with_capacity(self.placement.length);
        for step in 0..self.placement.length {
            let cx = if self.placement.horizontal {
                self.placement.x + step
            } else {
                self.placement.x
            };
            let cy = if self.placement.horizontal {
                self.placement.y
            } else {
                self.placement.y + step
            };
            out.push((cx, cy));
        }
        out
    }

    fn to_json(self) -> Value {
        json!({
            "x": self.placement.x,
            "y": self.placement.y,
            "length": self.placement.length,
            "horizontal": self.placement.horizontal,
            "sunk": self.sunk,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShotOutcome {
    Miss,
    Hit,
    Sunk,
}

impl ShotOutcome {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Miss => "miss",
            Self::Hit => "hit",
            Self::Sunk => "sunk",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LastShot {
    shooter: u8,
    x: usize,
    y: usize,
    result: ShotOutcome,
}

#[derive(Debug, Clone)]
struct PlayerBoard {
    ships: Vec<ShipState>,
    /// `Some(ship_idx)` if cell `(y, x)` belongs to a ship.
    ship_grid: [[Option<usize>; BOARD_SIZE]; BOARD_SIZE],
    /// Shots fired BY the opponent onto this board.
    incoming_shots: [[ShotCell; BOARD_SIZE]; BOARD_SIZE],
    ready: bool,
    shots_fired: u32,
    hits_landed: u32,
}

impl PlayerBoard {
    fn new() -> Self {
        Self {
            ships: Vec::new(),
            ship_grid: [[None; BOARD_SIZE]; BOARD_SIZE],
            incoming_shots: [[ShotCell::Unknown; BOARD_SIZE]; BOARD_SIZE],
            ready: false,
            shots_fired: 0,
            hits_landed: 0,
        }
    }

    fn fleet_placed(&self) -> bool {
        self.ships.len() == FLEET_SPEC.len()
    }

    fn ships_remaining(&self) -> usize {
        self.ships.iter().filter(|ship| !ship.sunk).count()
    }

    fn set_fleet(&mut self, placements: Vec<ShipPlacement>) -> Result<(), String> {
        let grid = validate_fleet(&placements)?;
        self.ships = placements
            .into_iter()
            .map(|placement| ShipState {
                placement,
                sunk: false,
            })
            .collect();
        self.ship_grid = grid;
        self.ready = false;
        Ok(())
    }

    fn project_own_board(&self) -> Vec<Vec<&'static str>> {
        let mut rows = Vec::with_capacity(BOARD_SIZE);
        for y in 0..BOARD_SIZE {
            let mut row = Vec::with_capacity(BOARD_SIZE);
            for x in 0..BOARD_SIZE {
                let cell = match self.incoming_shots[y][x] {
                    ShotCell::Sunk => "sunk",
                    ShotCell::Hit => "hit",
                    ShotCell::Miss => "miss",
                    ShotCell::Unknown => {
                        if self.ship_grid[y][x].is_some() {
                            "ship"
                        } else {
                            "empty"
                        }
                    }
                };
                row.push(cell);
            }
            rows.push(row);
        }
        rows
    }

    /// Projects this board with Fog of War applied: unhit ships are strictly masked as `"unknown"`.
    fn project_masked_board(&self) -> Vec<Vec<&'static str>> {
        let mut rows = Vec::with_capacity(BOARD_SIZE);
        for y in 0..BOARD_SIZE {
            let mut row = Vec::with_capacity(BOARD_SIZE);
            for x in 0..BOARD_SIZE {
                let cell = match self.incoming_shots[y][x] {
                    ShotCell::Unknown => "unknown",
                    ShotCell::Miss => "miss",
                    ShotCell::Hit => "hit",
                    ShotCell::Sunk => "sunk",
                };
                row.push(cell);
            }
            rows.push(row);
        }
        rows
    }

    fn sunk_ships_json(&self) -> Vec<Value> {
        self.ships
            .iter()
            .copied()
            .filter(|ship| ship.sunk)
            .map(ShipState::to_json)
            .collect()
    }

    fn unknown_cell_count(&self) -> usize {
        self.incoming_shots
            .iter()
            .flatten()
            .filter(|&&cell| cell == ShotCell::Unknown)
            .count()
    }
}

/// Validates a full 10-ship Battleship fleet against bounds, exact ship counts,
/// overlap, and 8-directional adjacency (no-touching including diagonals).
fn validate_fleet(
    placements: &[ShipPlacement],
) -> Result<[[Option<usize>; BOARD_SIZE]; BOARD_SIZE], String> {
    if placements.len() != FLEET_SPEC.len() {
        return Err(format!(
            "Fleet must contain exactly {} ships",
            FLEET_SPEC.len()
        ));
    }

    let mut lengths: Vec<usize> = placements.iter().map(|s| s.length).collect();
    lengths.sort_unstable_by(|a, b| b.cmp(a));
    if lengths != FLEET_SPEC {
        return Err("Fleet must match classic composition: 1×4, 2×3, 3×2, 4×1".to_owned());
    }

    let mut grid = [[None; BOARD_SIZE]; BOARD_SIZE];

    for (idx, ship) in placements.iter().enumerate() {
        if ship.length == 0 || ship.length > 4 {
            return Err("Invalid ship length".to_owned());
        }

        let mut cells = Vec::with_capacity(ship.length);
        for step in 0..ship.length {
            let cx = if ship.horizontal {
                ship.x.checked_add(step)
            } else {
                Some(ship.x)
            };
            let cy = if ship.horizontal {
                Some(ship.y)
            } else {
                ship.y.checked_add(step)
            };

            let (Some(cx), Some(cy)) = (cx, cy) else {
                return Err("Ship coordinates out of bounds".to_owned());
            };
            if cx >= BOARD_SIZE || cy >= BOARD_SIZE {
                return Err("Ship placement exceeds 10×10 board bounds".to_owned());
            }
            cells.push((cx, cy));
        }

        // Verify no overlap and no touching (including diagonals) with previously placed ships.
        for &(cx, cy) in &cells {
            let y_min = cy.saturating_sub(1);
            let y_max = (cy + 1).min(BOARD_SIZE - 1);
            let x_min = cx.saturating_sub(1);
            let x_max = (cx + 1).min(BOARD_SIZE - 1);

            for row in &grid[y_min..=y_max] {
                for &occupant in &row[x_min..=x_max] {
                    if occupant.is_some() {
                        return Err(
                            "Ships cannot overlap or touch each other, including diagonally"
                                .to_owned(),
                        );
                    }
                }
            }
        }

        for (cx, cy) in cells {
            grid[cy][cx] = Some(idx);
        }
    }

    Ok(grid)
}

/// Lightweight deterministic PRNG seeded from OS entropy (or deterministic fallback).
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn from_entropy(salt: u64) -> Self {
        let mut buf = [0_u8; 8];
        let seed = if getrandom::fill(&mut buf).is_ok() {
            u64::from_le_bytes(buf) ^ salt
        } else {
            0x9E37_79B9_7F4A_7C15_u64 ^ salt
        };
        Self {
            state: if seed == 0 {
                0xA076_1D64_78BD_642F
            } else {
                seed
            },
        }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn next_usize(&mut self, upper_exclusive: usize) -> usize {
        if upper_exclusive <= 1 {
            return 0;
        }
        let Ok(bound) = u64::try_from(upper_exclusive) else {
            return 0;
        };
        let val = self.next_u64() % bound;
        usize::try_from(val).unwrap_or(0)
    }
}

fn can_place_ship(
    occupied: &[[bool; BOARD_SIZE]; BOARD_SIZE],
    x: usize,
    y: usize,
    length: usize,
    horizontal: bool,
) -> bool {
    let end_x = if horizontal { x + length } else { x + 1 };
    let end_y = if horizontal { y + 1 } else { y + length };
    if end_x > BOARD_SIZE || end_y > BOARD_SIZE {
        return false;
    }

    let y_min = y.saturating_sub(1);
    let y_max = end_y.min(BOARD_SIZE - 1);
    let x_min = x.saturating_sub(1);
    let x_max = end_x.min(BOARD_SIZE - 1);

    for row in &occupied[y_min..=y_max] {
        for &cell in &row[x_min..=x_max] {
            if cell {
                return false;
            }
        }
    }
    true
}

fn generate_random_fleet(rng: &mut SplitMix64) -> Vec<ShipPlacement> {
    for _ in 0..MAX_AUTO_PLACE_ATTEMPTS {
        let mut occupied = [[false; BOARD_SIZE]; BOARD_SIZE];
        let mut placed = Vec::with_capacity(FLEET_SPEC.len());
        let mut failed = false;

        for &length in &FLEET_SPEC {
            let mut candidates = Vec::new();
            for horizontal in [true, false] {
                let max_x = if horizontal {
                    BOARD_SIZE + 1 - length
                } else {
                    BOARD_SIZE
                };
                let max_y = if horizontal {
                    BOARD_SIZE
                } else {
                    BOARD_SIZE + 1 - length
                };
                for y in 0..max_y {
                    for x in 0..max_x {
                        if can_place_ship(&occupied, x, y, length, horizontal) {
                            candidates.push(ShipPlacement {
                                x,
                                y,
                                length,
                                horizontal,
                            });
                        }
                    }
                }
            }

            if candidates.is_empty() {
                failed = true;
                break;
            }

            let pick_idx = rng.next_usize(candidates.len());
            if let Some(&ship) = candidates.get(pick_idx) {
                for step in 0..ship.length {
                    let cx = if ship.horizontal {
                        ship.x + step
                    } else {
                        ship.x
                    };
                    let cy = if ship.horizontal {
                        ship.y
                    } else {
                        ship.y + step
                    };
                    occupied[cy][cx] = true;
                }
                placed.push(ship);
            }
        }

        if !failed && placed.len() == FLEET_SPEC.len() {
            return placed;
        }
    }

    // Guaranteed valid fallback layout (never fails).
    vec![
        ShipPlacement {
            x: 0,
            y: 0,
            length: 4,
            horizontal: true,
        },
        ShipPlacement {
            x: 0,
            y: 2,
            length: 3,
            horizontal: true,
        },
        ShipPlacement {
            x: 5,
            y: 2,
            length: 3,
            horizontal: true,
        },
        ShipPlacement {
            x: 0,
            y: 4,
            length: 2,
            horizontal: true,
        },
        ShipPlacement {
            x: 4,
            y: 4,
            length: 2,
            horizontal: true,
        },
        ShipPlacement {
            x: 8,
            y: 4,
            length: 2,
            horizontal: true,
        },
        ShipPlacement {
            x: 0,
            y: 6,
            length: 1,
            horizontal: true,
        },
        ShipPlacement {
            x: 2,
            y: 6,
            length: 1,
            horizontal: true,
        },
        ShipPlacement {
            x: 4,
            y: 6,
            length: 1,
            horizontal: true,
        },
        ShipPlacement {
            x: 6,
            y: 6,
            length: 1,
            horizontal: true,
        },
    ]
}

/// Authoritative server-side room handler for `battleship` (10×10 Classic & Salvo).
pub struct BattleshipRoomHandler {
    mode: BattleshipMode,
    phase: MatchPhase,
    boards: [PlayerBoard; 2],
    starting_seat: u8,
    turn: u8,
    shots_remaining: usize,
    winner: Option<u8>,
    last_shot: Option<LastShot>,
    rng_nonce: u64,
}

impl BattleshipRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        Self {
            mode: BattleshipMode::from_mode_id(mode_id),
            phase: MatchPhase::Placement,
            boards: [PlayerBoard::new(), PlayerBoard::new()],
            starting_seat: 0,
            turn: 0,
            shots_remaining: 1,
            winner: None,
            last_shot: None,
            rng_nonce: 1,
        }
    }

    fn handle_placement_action(
        &mut self,
        seat_idx: usize,
        action_type: &str,
        action: &Value,
    ) -> Result<(), String> {
        match action_type {
            "auto_place" => {
                self.rng_nonce = self.rng_nonce.wrapping_add(1);
                let mut rng = SplitMix64::from_entropy(
                    self.rng_nonce
                        .wrapping_mul(0x517C_C1B7_2722_0A95)
                        .wrapping_add(u64::try_from(seat_idx).unwrap_or(0)),
                );
                let fleet = generate_random_fleet(&mut rng);
                self.boards[seat_idx].set_fleet(fleet)?;
                Ok(())
            }
            "place_fleet" => {
                let ships_val = action
                    .get("ships")
                    .ok_or_else(|| "Missing `ships` array in place_fleet action".to_owned())?;
                let placements: Vec<ShipPlacement> = serde_json::from_value(ships_val.clone())
                    .map_err(|_| "Invalid `ships` format".to_owned())?;
                self.boards[seat_idx].set_fleet(placements)?;
                Ok(())
            }
            "ready" => {
                if !self.boards[seat_idx].fleet_placed() {
                    return Err("Place all 10 ships before marking ready".to_owned());
                }
                let ready_flag = action.get("ready").and_then(Value::as_bool).unwrap_or(true);
                self.boards[seat_idx].ready = ready_flag;

                if self.boards[0].ready && self.boards[1].ready {
                    self.phase = MatchPhase::Battle;
                    let starter = self.starting_seat;
                    self.turn = starter;
                    self.shots_remaining = match self.mode {
                        BattleshipMode::Classic => 1,
                        BattleshipMode::Salvo => {
                            self.boards[usize::from(starter)].ships_remaining().max(1)
                        }
                    };
                }
                Ok(())
            }
            _ => Err(
                "During placement, only `auto_place`, `place_fleet`, and `ready` are allowed"
                    .to_owned(),
            ),
        }
    }

    fn handle_shoot_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if self.turn != seat {
            return Err("Not your turn".to_owned());
        }

        let x = action
            .get("x")
            .and_then(Value::as_u64)
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| "Missing or invalid `x` coordinate".to_owned())?;
        let y = action
            .get("y")
            .and_then(Value::as_u64)
            .and_then(|v| usize::try_from(v).ok())
            .ok_or_else(|| "Missing or invalid `y` coordinate".to_owned())?;

        if x >= BOARD_SIZE || y >= BOARD_SIZE {
            return Err("Shot coordinates out of bounds (0..9)".to_owned());
        }

        let shooter_idx = usize::from(seat);
        let target_idx = 1 - shooter_idx;

        if self.boards[target_idx].incoming_shots[y][x] != ShotCell::Unknown {
            return Err("Cell has already been targeted".to_owned());
        }

        self.boards[shooter_idx].shots_fired =
            self.boards[shooter_idx].shots_fired.saturating_add(1);

        let outcome = if let Some(ship_idx) = self.boards[target_idx].ship_grid[y][x] {
            self.boards[shooter_idx].hits_landed =
                self.boards[shooter_idx].hits_landed.saturating_add(1);
            self.boards[target_idx].incoming_shots[y][x] = ShotCell::Hit;

            let ship_cells = self.boards[target_idx].ships[ship_idx].cells();
            let all_hit = ship_cells.iter().all(|&(cx, cy)| {
                matches!(
                    self.boards[target_idx].incoming_shots[cy][cx],
                    ShotCell::Hit | ShotCell::Sunk
                )
            });

            if all_hit {
                self.boards[target_idx].ships[ship_idx].sunk = true;
                for &(cx, cy) in &ship_cells {
                    self.boards[target_idx].incoming_shots[cy][cx] = ShotCell::Sunk;
                }
                // Auto-mark all surrounding water cells around the sunk ship as miss.
                for &(cx, cy) in &ship_cells {
                    let y_min = cy.saturating_sub(1);
                    let y_max = (cy + 1).min(BOARD_SIZE - 1);
                    let x_min = cx.saturating_sub(1);
                    let x_max = (cx + 1).min(BOARD_SIZE - 1);
                    for ny in y_min..=y_max {
                        for nx in x_min..=x_max {
                            if self.boards[target_idx].incoming_shots[ny][nx] == ShotCell::Unknown {
                                self.boards[target_idx].incoming_shots[ny][nx] = ShotCell::Miss;
                            }
                        }
                    }
                }
                ShotOutcome::Sunk
            } else {
                ShotOutcome::Hit
            }
        } else {
            self.boards[target_idx].incoming_shots[y][x] = ShotCell::Miss;
            ShotOutcome::Miss
        };

        self.last_shot = Some(LastShot {
            shooter: seat,
            x,
            y,
            result: outcome,
        });

        // Victory check: all opponent ships sunk.
        if self.boards[target_idx].ships_remaining() == 0 {
            self.phase = MatchPhase::Finished;
            self.winner = Some(seat);
            self.shots_remaining = 0;
            return Ok(());
        }

        // Advance turn based on mode rules.
        match self.mode {
            BattleshipMode::Classic => {
                if outcome == ShotOutcome::Miss {
                    self.turn = 1 - seat;
                }
                self.shots_remaining = 1;
            }
            BattleshipMode::Salvo => {
                let remaining_targets = self.boards[target_idx].unknown_cell_count();
                self.shots_remaining = self
                    .shots_remaining
                    .saturating_sub(1)
                    .min(remaining_targets);
                if self.shots_remaining == 0 {
                    self.turn = 1 - seat;
                    let next_shooter = usize::from(self.turn);
                    let next_target = 1 - next_shooter;
                    let next_budget = self.boards[next_shooter].ships_remaining().max(1);
                    self.shots_remaining =
                        next_budget.min(self.boards[next_target].unknown_cell_count().max(1));
                }
            }
        }

        Ok(())
    }
}

impl RoomHandler for BattleshipRoomHandler {
    fn game_slug(&self) -> &'static str {
        "battleship"
    }

    fn mode_id(&self) -> String {
        self.mode.as_str().to_owned()
    }

    fn min_players(&self) -> usize {
        2
    }

    fn max_players(&self) -> usize {
        2
    }

    fn auto_start_when_full(&self) -> bool {
        true
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        if seat > 1 {
            return Err("Invalid seat".to_owned());
        }
        let seat_idx = usize::from(seat);

        let action_type = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| "Action must include a string `type`".to_owned())?;

        match self.phase {
            MatchPhase::Placement => self.handle_placement_action(seat_idx, action_type, action),
            MatchPhase::Battle => {
                if action_type != "shoot" {
                    return Err("During battle, only `shoot` actions are allowed".to_owned());
                }
                self.handle_shoot_action(seat, action)
            }
            MatchPhase::Finished => Err("Match is already finished".to_owned()),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let last_shot_json = self.last_shot.map(|shot| {
            json!({
                "shooter": shot.shooter,
                "x": shot.x,
                "y": shot.y,
                "result": shot.result.as_str(),
            })
        });

        let ready = [self.boards[0].ready, self.boards[1].ready];
        let fleet_placed = [self.boards[0].fleet_placed(), self.boards[1].fleet_placed()];
        let ships_remaining = [
            self.boards[0].ships_remaining(),
            self.boards[1].ships_remaining(),
        ];
        let shots_fired = [self.boards[0].shots_fired, self.boards[1].shots_fired];
        let hits_landed = [self.boards[0].hits_landed, self.boards[1].hits_landed];

        if let Some(seat) = viewer_seat
            && seat <= 1
        {
            let own_idx = usize::from(seat);
            let enemy_idx = 1 - own_idx;
            let own_ships: Vec<Value> = self.boards[own_idx]
                .ships
                .iter()
                .copied()
                .map(ShipState::to_json)
                .collect();

            json!({
                "phase": self.phase.as_str(),
                "mode": self.mode.as_str(),
                "size": BOARD_SIZE,
                "turn": self.turn,
                "your_seat": seat,
                "winner": self.winner,
                "shots_remaining": self.shots_remaining,
                "last_shot": last_shot_json,
                "ready": ready,
                "fleet_placed": fleet_placed,
                "ships_remaining": ships_remaining,
                "shots_fired": shots_fired,
                "hits_landed": hits_landed,
                "own_board": self.boards[own_idx].project_own_board(),
                "own_ships": own_ships,
                "enemy_board": self.boards[enemy_idx].project_masked_board(),
                "enemy_sunk_ships": self.boards[enemy_idx].sunk_ships_json(),
            })
        } else {
            // Spectator view: strictly mask BOTH boards (only hits, misses, and sunk ships).
            json!({
                "phase": self.phase.as_str(),
                "mode": self.mode.as_str(),
                "size": BOARD_SIZE,
                "turn": self.turn,
                "your_seat": Value::Null,
                "winner": self.winner,
                "shots_remaining": self.shots_remaining,
                "last_shot": last_shot_json,
                "ready": ready,
                "fleet_placed": fleet_placed,
                "ships_remaining": ships_remaining,
                "shots_fired": shots_fired,
                "hits_landed": hits_landed,
                "boards": [
                    self.boards[0].project_masked_board(),
                    self.boards[1].project_masked_board(),
                ],
                "sunk_ships": [
                    self.boards[0].sunk_ships_json(),
                    self.boards[1].sunk_ships_json(),
                ],
            })
        }
    }

    fn is_finished(&self) -> bool {
        self.phase == MatchPhase::Finished
    }

    fn winner_seat(&self) -> Option<u8> {
        self.winner
    }

    fn set_starting_seat(&mut self, seat: u8) {
        self.starting_seat = seat % 2;
        if self.phase == MatchPhase::Placement {
            self.turn = self.starting_seat;
        }
    }

    fn reset_for_rematch(&mut self) {
        self.starting_seat = 1 - self.starting_seat;
        self.phase = MatchPhase::Placement;
        self.boards = [PlayerBoard::new(), PlayerBoard::new()];
        self.turn = self.starting_seat;
        self.shots_remaining = 1;
        self.winner = None;
        self.last_shot = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_fleet_json() -> Value {
        json!({
            "type": "place_fleet",
            "ships": [
                { "x": 0, "y": 0, "length": 4, "horizontal": true },
                { "x": 0, "y": 2, "length": 3, "horizontal": true },
                { "x": 5, "y": 2, "length": 3, "horizontal": true },
                { "x": 0, "y": 4, "length": 2, "horizontal": true },
                { "x": 4, "y": 4, "length": 2, "horizontal": true },
                { "x": 8, "y": 4, "length": 2, "horizontal": true },
                { "x": 0, "y": 6, "length": 1, "horizontal": true },
                { "x": 2, "y": 6, "length": 1, "horizontal": true },
                { "x": 4, "y": 6, "length": 1, "horizontal": true },
                { "x": 6, "y": 6, "length": 1, "horizontal": true }
            ]
        })
    }

    #[test]
    fn rejects_diagonally_adjacent_ships() {
        let mut handler = BattleshipRoomHandler::new("classic");
        let bad_fleet = json!({
            "type": "place_fleet",
            "ships": [
                { "x": 0, "y": 0, "length": 4, "horizontal": true },
                // Touches (3, 0) diagonally at (4, 1)
                { "x": 4, "y": 1, "length": 3, "horizontal": true },
                { "x": 0, "y": 3, "length": 3, "horizontal": true },
                { "x": 0, "y": 5, "length": 2, "horizontal": true },
                { "x": 4, "y": 5, "length": 2, "horizontal": true },
                { "x": 8, "y": 5, "length": 2, "horizontal": true },
                { "x": 0, "y": 7, "length": 1, "horizontal": true },
                { "x": 2, "y": 7, "length": 1, "horizontal": true },
                { "x": 4, "y": 7, "length": 1, "horizontal": true },
                { "x": 6, "y": 7, "length": 1, "horizontal": true }
            ]
        });

        let result = handler.apply_action(0, &bad_fleet);
        assert!(result.is_err());
    }

    #[test]
    fn fog_of_war_masks_opponent_and_spectator_ships() -> Result<(), String> {
        let mut handler = BattleshipRoomHandler::new("classic");
        handler.apply_action(0, &sample_fleet_json())?;
        handler.apply_action(1, &sample_fleet_json())?;
        handler.apply_action(0, &json!({ "type": "ready" }))?;
        handler.apply_action(1, &json!({ "type": "ready" }))?;

        // Seat 0 sees own ships, but NEVER sees "ship" on enemy_board.
        let p0_view = handler.project_state(Some(0));
        assert_eq!(p0_view["phase"], "battle");
        assert_eq!(p0_view["own_board"][0][0], "ship");
        assert_eq!(p0_view["enemy_board"][0][0], "unknown");

        // Verify no cell in enemy_board equals "ship".
        if let Some(rows) = p0_view["enemy_board"].as_array() {
            for row in rows {
                if let Some(cells) = row.as_array() {
                    for cell in cells {
                        assert_ne!(cell.as_str(), Some("ship"));
                    }
                }
            }
        }

        // Spectator view masks BOTH boards completely.
        let spec_view = handler.project_state(None);
        assert_eq!(spec_view["boards"][0][0][0], "unknown");
        assert_eq!(spec_view["boards"][1][0][0], "unknown");
        Ok(())
    }

    #[test]
    fn hit_grants_extra_turn_and_sinking_auto_marks_surroundings() -> Result<(), String> {
        let mut handler = BattleshipRoomHandler::new("classic");
        handler.apply_action(0, &sample_fleet_json())?;
        handler.apply_action(1, &sample_fleet_json())?;
        handler.apply_action(0, &json!({ "type": "ready" }))?;
        handler.apply_action(1, &json!({ "type": "ready" }))?;

        // Seat 0 sinks 1-cell ship at (0, 6) -> extra turn + surrounding cells marked miss.
        handler.apply_action(0, &json!({ "type": "shoot", "x": 0, "y": 6 }))?;
        let view = handler.project_state(Some(0));
        assert_eq!(view["turn"], 0);
        assert_eq!(view["enemy_board"][6][0], "sunk");
        assert_eq!(view["enemy_board"][5][0], "miss");
        assert_eq!(view["enemy_board"][5][1], "miss");
        assert_eq!(view["enemy_board"][6][1], "miss");
        assert_eq!(view["enemy_board"][7][0], "miss");
        assert_eq!(view["enemy_board"][7][1], "miss");

        // Seat 0 shoots open water at (9, 9) -> turn switches to Seat 1.
        handler.apply_action(0, &json!({ "type": "shoot", "x": 9, "y": 9 }))?;
        assert_eq!(handler.project_state(Some(0))["turn"], 1);
        Ok(())
    }

    #[test]
    fn auto_place_and_full_game_victory() -> Result<(), String> {
        let mut handler = BattleshipRoomHandler::new("classic");
        handler.apply_action(0, &json!({ "type": "auto_place" }))?;
        handler.apply_action(1, &sample_fleet_json())?;
        handler.apply_action(0, &json!({ "type": "ready" }))?;
        handler.apply_action(1, &json!({ "type": "ready" }))?;

        // Sink all 20 cells of Seat 1's sample fleet.
        let targets = [
            (0, 0),
            (1, 0),
            (2, 0),
            (3, 0),
            (0, 2),
            (1, 2),
            (2, 2),
            (5, 2),
            (6, 2),
            (7, 2),
            (0, 4),
            (1, 4),
            (4, 4),
            (5, 4),
            (8, 4),
            (9, 4),
            (0, 6),
            (2, 6),
            (4, 6),
            (6, 6),
        ];
        for (x, y) in targets {
            handler.apply_action(0, &json!({ "type": "shoot", "x": x, "y": y }))?;
        }

        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(0));

        handler.reset_for_rematch();
        assert!(!handler.is_finished());
        assert_eq!(handler.winner_seat(), None);
        assert_eq!(handler.project_state(Some(0))["phase"], "placement");

        // After rematch, seat 1 fires first once both players ready up.
        handler.apply_action(0, &json!({ "type": "auto_place" }))?;
        handler.apply_action(1, &sample_fleet_json())?;
        handler.apply_action(0, &json!({ "type": "ready" }))?;
        handler.apply_action(1, &json!({ "type": "ready" }))?;
        assert_eq!(handler.project_state(Some(1))["turn"], 1);
        assert!(
            handler
                .apply_action(0, &json!({ "type": "shoot", "x": 0, "y": 0 }))
                .is_err()
        );
        handler.apply_action(1, &json!({ "type": "shoot", "x": 0, "y": 0 }))?;
        Ok(())
    }
}
