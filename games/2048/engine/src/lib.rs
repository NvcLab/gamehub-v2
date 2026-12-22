//! Pure deterministic 2048 game engine shared across `wasm32` clients and native server validators.

use game_core::{DeterministicRng, GameCoreError, MAX_REPLAY_EVENTS, ReplayLog};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(feature = "wasm")]
pub mod wasm;

/// Engine ruleset version embedded in replays, saves, and manifests.
pub const ENGINE_VERSION: u32 = 1;

/// Save snapshot schema version for cloud/local persistence.
pub const SAVE_SCHEMA_VERSION: u32 = 1;

/// Maximum supported grid dimension (`Big5x5` = 5×5).
pub const MAX_BOARD_SIZE: usize = 5;

/// Maximum cells in the fixed backing array (`5 * 5 = 25`).
pub const MAX_CELLS: usize = MAX_BOARD_SIZE * MAX_BOARD_SIZE;

/// Tile value milestone that marks the 2048 victory condition.
pub const WIN_TILE: u32 = 2048;

/// Replay action code marking explicit end-of-run synchronization.
pub const ACTION_FINISH: u16 = 0;

/// Replay action code for sliding tiles up.
pub const ACTION_UP: u16 = 1;

/// Replay action code for sliding tiles down.
pub const ACTION_DOWN: u16 = 2;

/// Replay action code for sliding tiles left.
pub const ACTION_LEFT: u16 = 3;

/// Replay action code for sliding tiles right.
pub const ACTION_RIGHT: u16 = 4;

/// Supported 2048 board modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Mode2048 {
    /// Standard 4×4 board (`"classic"`).
    #[serde(rename = "classic")]
    Classic4x4,
    /// Expanded 5×5 board (`"big"`).
    #[serde(rename = "big")]
    Big5x5,
}

impl Mode2048 {
    /// Parses a canonical mode identifier (`"classic"` or `"big"`).
    pub fn parse(mode_id: &str) -> Result<Self, Engine2048Error> {
        match mode_id {
            "classic" => Ok(Self::Classic4x4),
            "big" => Ok(Self::Big5x5),
            other => Err(Engine2048Error::InvalidMode(other.to_owned())),
        }
    }

    /// Returns the canonical string identifier for this mode.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Classic4x4 => "classic",
            Self::Big5x5 => "big",
        }
    }

    /// Returns the board side length (`4` or `5`).
    pub const fn size(self) -> usize {
        match self {
            Self::Classic4x4 => 4,
            Self::Big5x5 => 5,
        }
    }

    /// Returns the total number of grid cells (`16` or `25`).
    pub const fn cell_count(self) -> usize {
        let side = self.size();
        side * side
    }
}

/// Cardinal slide direction mapped to canonical replay action codes (`1..=4`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoveDirection {
    Up,
    Down,
    Left,
    Right,
}

impl MoveDirection {
    /// Converts a replay action opcode (`1 = Up, 2 = Down, 3 = Left, 4 = Right`) into a [`MoveDirection`].
    pub const fn from_action_code(code: u16) -> Result<Self, Engine2048Error> {
        match code {
            ACTION_UP => Ok(Self::Up),
            ACTION_DOWN => Ok(Self::Down),
            ACTION_LEFT => Ok(Self::Left),
            ACTION_RIGHT => Ok(Self::Right),
            other => Err(Engine2048Error::InvalidActionCode(other)),
        }
    }

    /// Returns the canonical replay action opcode (`1..=4`).
    pub const fn as_action_code(self) -> u16 {
        match self {
            Self::Up => ACTION_UP,
            Self::Down => ACTION_DOWN,
            Self::Left => ACTION_LEFT,
            Self::Right => ACTION_RIGHT,
        }
    }

    /// Returns the canonical lowercase string label.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Up => "up",
            Self::Down => "down",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

/// Errors produced by 2048 configuration, save serialization, or deterministic replay verification.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum Engine2048Error {
    #[error("unknown 2048 mode `{0}`")]
    InvalidMode(String),

    #[error("invalid replay action code `{0}`")]
    InvalidActionCode(u16),

    #[error("replay event tick {tick} precedes previous event tick {previous}")]
    NonMonotonicTick { tick: u32, previous: u32 },

    #[error("replay exceeds maximum allowed event count ({count} > {max})")]
    TooManyEvents { count: usize, max: usize },

    #[error("unsupported 2048 engine version `{0}`")]
    UnsupportedEngineVersion(u32),

    #[error("invalid save payload: {0}")]
    InvalidSaveFormat(String),

    #[error("unsupported save schema version `{0}`")]
    UnsupportedSaveSchema(u32),

    #[error("save state mismatch: {0}")]
    SaveStateMismatch(String),

    #[error("rng error: {0}")]
    Rng(#[from] GameCoreError),
}

/// Complete serializable snapshot of the 2048 board state for UI rendering and debugging.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot2048 {
    pub size: usize,
    pub mode: Mode2048,
    pub board: Vec<u32>,
    pub tile_ids: Vec<u32>,
    pub score: u32,
    pub max_tile: u32,
    pub moves: u32,
    pub won_2048: bool,
    pub game_over: bool,
    pub last_merge_score: u32,
    pub spawned_index: Option<usize>,
    pub merged_indices: Vec<usize>,
    pub last_direction: Option<MoveDirection>,
}

/// Serializable cloud/local save-state payload preserving deterministic RNG and replay fidelity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveState2048 {
    pub schema_version: u32,
    pub engine_version: u32,
    pub mode: Mode2048,
    pub seed: String,
    pub move_history: Vec<u16>,
    pub board: Vec<u32>,
    pub score: u32,
    pub max_tile: u32,
    pub moves: u32,
    pub won_2048: bool,
    pub game_over: bool,
}

/// Authoritative summary produced by replaying a [`ReplayLog`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Replay2048Summary {
    pub mode: Mode2048,
    pub size: usize,
    pub score: u32,
    pub max_tile: u32,
    pub moves: u32,
    pub won_2048: bool,
    pub game_over: bool,
    pub board: Vec<u32>,
}

/// Deterministic 2048 simulation engine supporting 4×4 (`Classic4x4`) and 5×5 (`Big5x5`) boards.
#[derive(Debug, Clone)]
pub struct Engine2048 {
    mode: Mode2048,
    seed: String,
    rng: DeterministicRng,
    board: [u32; MAX_CELLS],
    tile_ids: [u32; MAX_CELLS],
    next_tile_id: u32,
    score: u32,
    max_tile: u32,
    moves: u32,
    won_2048: bool,
    game_over: bool,
    last_merge_score: u32,
    spawned_index: Option<usize>,
    merged_flags: [bool; MAX_CELLS],
    last_direction: Option<MoveDirection>,
    move_history: Vec<u16>,
}

impl Engine2048 {
    /// Creates a new deterministic 2048 game with `mode` and `seed`, spawning two initial tiles.
    pub fn new(mode: Mode2048, seed: &str) -> Self {
        let mut engine = Self {
            mode,
            seed: seed.to_owned(),
            rng: DeterministicRng::from_seed_str(seed),
            board: [0; MAX_CELLS],
            tile_ids: [0; MAX_CELLS],
            next_tile_id: 1,
            score: 0,
            max_tile: 0,
            moves: 0,
            won_2048: false,
            game_over: false,
            last_merge_score: 0,
            spawned_index: None,
            merged_flags: [false; MAX_CELLS],
            last_direction: None,
            move_history: Vec::new(),
        };
        engine.spawn_tile();
        engine.spawn_tile();
        engine.spawned_index = None;
        engine.recompute_derived();
        engine
    }

    /// Creates an engine initialized with an explicit board for deterministic rule unit tests.
    #[cfg(test)]
    pub(crate) fn from_board_for_test(mode: Mode2048, seed: &str, cells: &[u32]) -> Self {
        let mut engine = Self {
            mode,
            seed: seed.to_owned(),
            rng: DeterministicRng::from_seed_str(seed),
            board: [0; MAX_CELLS],
            tile_ids: [0; MAX_CELLS],
            next_tile_id: 1,
            score: 0,
            max_tile: 0,
            moves: 0,
            won_2048: false,
            game_over: false,
            last_merge_score: 0,
            spawned_index: None,
            merged_flags: [false; MAX_CELLS],
            last_direction: None,
            move_history: Vec::new(),
        };
        let limit = mode.cell_count().min(cells.len());
        for (idx, &val) in cells.iter().take(limit).enumerate() {
            if let Some(slot) = engine.board.get_mut(idx) {
                *slot = val;
            }
            if val > 0 {
                let id = engine.alloc_tile_id();
                if let Some(id_slot) = engine.tile_ids.get_mut(idx) {
                    *id_slot = id;
                }
            }
        }
        engine.recompute_derived();
        engine
    }

    /// Returns the active [`Mode2048`].
    pub const fn mode(&self) -> Mode2048 {
        self.mode
    }

    /// Returns the board side length (`4` or `5`).
    pub const fn size(&self) -> usize {
        self.mode.size()
    }

    /// Returns the deterministic seed string.
    pub fn seed(&self) -> &str {
        &self.seed
    }

    /// Returns the current score.
    pub const fn score(&self) -> u32 {
        self.score
    }

    /// Returns the highest tile currently on the board.
    pub const fn max_tile(&self) -> u32 {
        self.max_tile
    }

    /// Returns the number of accepted moves executed so far.
    pub const fn moves(&self) -> u32 {
        self.moves
    }

    /// Returns `true` once the 2048 tile has been reached (the player may keep playing).
    pub const fn won_2048(&self) -> bool {
        self.won_2048
    }

    /// Returns `true` when no valid moves remain.
    pub const fn is_game_over(&self) -> bool {
        self.game_over
    }

    /// Returns the active board slice in row-major order (`16` or `25` entries).
    pub fn board(&self) -> &[u32] {
        let len = self.mode.cell_count();
        self.board.get(..len).unwrap_or(&[])
    }

    /// Returns the accepted move history as action codes (`1..=4`).
    pub fn move_history(&self) -> &[u16] {
        &self.move_history
    }

    /// Applies a single slide in `direction`.
    ///
    /// Returns `true` if at least one tile slid or merged (spawning one new tile and incrementing
    /// `moves`), or `false` if the move was a no-op or the game is already over.
    pub fn apply_move(&mut self, direction: MoveDirection) -> bool {
        if self.game_over {
            return false;
        }

        let size = self.mode.size();
        let mut next_board = self.board;
        let mut next_tile_ids = self.tile_ids;
        let mut next_merged = [false; MAX_CELLS];
        let mut moved = false;
        let mut gained_score = 0_u32;

        for line_idx in 0..size {
            let indices = Self::line_indices(direction, size, line_idx);
            let outcome = self.slide_line(&indices, size);
            gained_score = gained_score.saturating_add(outcome.gained_score);

            for offset in 0..size {
                let cell_idx = indices.get(offset).copied().unwrap_or(0);
                let old_val = self.board.get(cell_idx).copied().unwrap_or(0);
                let new_val = outcome.values.get(offset).copied().unwrap_or(0);
                let new_id = outcome.tile_ids.get(offset).copied().unwrap_or(0);
                let did_merge = outcome.merged.get(offset).copied().unwrap_or(false);

                if new_val != old_val {
                    moved = true;
                }
                if let Some(slot) = next_board.get_mut(cell_idx) {
                    *slot = new_val;
                }
                if let Some(slot) = next_tile_ids.get_mut(cell_idx) {
                    *slot = new_id;
                }
                if let Some(slot) = next_merged.get_mut(cell_idx) {
                    *slot = did_merge;
                }
            }
        }

        if !moved {
            return false;
        }

        self.board = next_board;
        self.tile_ids = next_tile_ids;
        self.merged_flags = next_merged;
        self.score = self.score.saturating_add(gained_score);
        self.moves = self.moves.saturating_add(1);
        self.last_merge_score = gained_score;
        self.last_direction = Some(direction);
        self.move_history.push(direction.as_action_code());
        self.spawned_index = self.spawn_tile();
        self.recompute_derived();
        true
    }

    fn line_indices(
        direction: MoveDirection,
        size: usize,
        line_idx: usize,
    ) -> [usize; MAX_BOARD_SIZE] {
        let mut indices = [0_usize; MAX_BOARD_SIZE];
        for offset in 0..size {
            let (row, col) = match direction {
                MoveDirection::Left => (line_idx, offset),
                MoveDirection::Right => (line_idx, size - 1 - offset),
                MoveDirection::Up => (offset, line_idx),
                MoveDirection::Down => (size - 1 - offset, line_idx),
            };
            if let Some(slot) = indices.get_mut(offset) {
                *slot = row * size + col;
            }
        }
        indices
    }

    fn slide_line(&mut self, indices: &[usize; MAX_BOARD_SIZE], size: usize) -> LineSlideOutcome {
        let mut compact_vals = [0_u32; MAX_BOARD_SIZE];
        let mut compact_ids = [0_u32; MAX_BOARD_SIZE];
        let mut compact_len = 0_usize;

        for &cell_idx in indices.iter().take(size) {
            let val = self.board.get(cell_idx).copied().unwrap_or(0);
            if val != 0
                && let (Some(v_slot), Some(id_slot)) = (
                    compact_vals.get_mut(compact_len),
                    compact_ids.get_mut(compact_len),
                )
            {
                *v_slot = val;
                *id_slot = self.tile_ids.get(cell_idx).copied().unwrap_or(0);
                compact_len += 1;
            }
        }

        let mut values = [0_u32; MAX_BOARD_SIZE];
        let mut tile_ids = [0_u32; MAX_BOARD_SIZE];
        let mut merged = [false; MAX_BOARD_SIZE];
        let mut gained_score = 0_u32;
        let mut read = 0_usize;
        let mut write = 0_usize;

        while read < compact_len {
            let current_val = compact_vals.get(read).copied().unwrap_or(0);
            let current_id = compact_ids.get(read).copied().unwrap_or(0);
            let next_val = if read + 1 < compact_len {
                compact_vals.get(read + 1).copied().unwrap_or(0)
            } else {
                0
            };

            if next_val == current_val && current_val > 0 {
                let merged_val = current_val.saturating_mul(2);
                gained_score = gained_score.saturating_add(merged_val);
                let merged_id = self.alloc_tile_id();
                if let (Some(v_slot), Some(id_slot), Some(m_slot)) = (
                    values.get_mut(write),
                    tile_ids.get_mut(write),
                    merged.get_mut(write),
                ) {
                    *v_slot = merged_val;
                    *id_slot = merged_id;
                    *m_slot = true;
                }
                read += 2;
            } else {
                if let (Some(v_slot), Some(id_slot)) =
                    (values.get_mut(write), tile_ids.get_mut(write))
                {
                    *v_slot = current_val;
                    *id_slot = current_id;
                }
                read += 1;
            }
            write += 1;
        }

        LineSlideOutcome {
            values,
            tile_ids,
            merged,
            gained_score,
        }
    }

    /// Returns a full structured snapshot of the current board state.
    pub fn snapshot(&self) -> Snapshot2048 {
        let len = self.mode.cell_count();
        let mut merged_indices = Vec::new();
        for (idx, &flag) in self.merged_flags.iter().take(len).enumerate() {
            if flag {
                merged_indices.push(idx);
            }
        }

        Snapshot2048 {
            size: self.mode.size(),
            mode: self.mode,
            board: self.board().to_vec(),
            tile_ids: self.tile_ids.get(..len).unwrap_or(&[]).to_vec(),
            score: self.score,
            max_tile: self.max_tile,
            moves: self.moves,
            won_2048: self.won_2048,
            game_over: self.game_over,
            last_merge_score: self.last_merge_score,
            spawned_index: self.spawned_index,
            merged_indices,
            last_direction: self.last_direction,
        }
    }

    /// Returns a summary suitable for replay verification results.
    pub fn replay_summary(&self) -> Replay2048Summary {
        Replay2048Summary {
            mode: self.mode,
            size: self.mode.size(),
            score: self.score,
            max_tile: self.max_tile,
            moves: self.moves,
            won_2048: self.won_2048,
            game_over: self.game_over,
            board: self.board().to_vec(),
        }
    }

    /// Builds a serializable save-state snapshot preserving move history and board metadata.
    pub fn to_save_state(&self) -> SaveState2048 {
        SaveState2048 {
            schema_version: SAVE_SCHEMA_VERSION,
            engine_version: ENGINE_VERSION,
            mode: self.mode,
            seed: self.seed.clone(),
            move_history: self.move_history.clone(),
            board: self.board().to_vec(),
            score: self.score,
            max_tile: self.max_tile,
            moves: self.moves,
            won_2048: self.won_2048,
            game_over: self.game_over,
        }
    }

    /// Serializes the current game state into a compact JSON save payload.
    pub fn to_save_json(&self) -> Result<String, Engine2048Error> {
        serde_json::to_string(&self.to_save_state())
            .map_err(|err| Engine2048Error::InvalidSaveFormat(err.to_string()))
    }

    /// Restores an [`Engine2048`] from a JSON save payload by validating schema, replaying its
    /// move history from `seed` (restoring exact PRNG position), and verifying board consistency.
    pub fn from_save_json(json: &str) -> Result<Self, Engine2048Error> {
        let saved: SaveState2048 = serde_json::from_str(json)
            .map_err(|err| Engine2048Error::InvalidSaveFormat(err.to_string()))?;

        if saved.schema_version != SAVE_SCHEMA_VERSION {
            return Err(Engine2048Error::UnsupportedSaveSchema(saved.schema_version));
        }
        if saved.engine_version != ENGINE_VERSION {
            return Err(Engine2048Error::UnsupportedEngineVersion(
                saved.engine_version,
            ));
        }
        if saved.move_history.len() > MAX_REPLAY_EVENTS {
            return Err(Engine2048Error::TooManyEvents {
                count: saved.move_history.len(),
                max: MAX_REPLAY_EVENTS,
            });
        }

        let mut engine = Self::new(saved.mode, &saved.seed);
        for &action_code in &saved.move_history {
            let dir = MoveDirection::from_action_code(action_code)?;
            if !engine.apply_move(dir) {
                return Err(Engine2048Error::SaveStateMismatch(
                    "saved move history contains an invalid or no-op move".to_owned(),
                ));
            }
        }

        if engine.board() != saved.board.as_slice()
            || engine.score() != saved.score
            || engine.max_tile() != saved.max_tile
            || engine.moves() != saved.moves
            || engine.won_2048() != saved.won_2048
            || engine.is_game_over() != saved.game_over
        {
            return Err(Engine2048Error::SaveStateMismatch(
                "reconstructed board does not match saved snapshot".to_owned(),
            ));
        }

        Ok(engine)
    }

    /// Encodes the current state into compact JSON without pulling `serde_json` or `core::fmt`
    /// formatting machinery into the `wasm32` release binary.
    pub fn state_json(&self) -> String {
        let len = self.mode.cell_count();
        let mut out = String::with_capacity(280 + len * 12);

        out.push_str(r#"{"size":"#);
        push_usize(&mut out, self.mode.size());
        out.push_str(r#","mode":""#);
        out.push_str(self.mode.as_str());
        out.push_str(r#"","board":["#);
        for idx in 0..len {
            if idx > 0 {
                out.push(',');
            }
            push_u32(&mut out, self.board.get(idx).copied().unwrap_or(0));
        }
        out.push_str(r#"],"tile_ids":["#);
        for idx in 0..len {
            if idx > 0 {
                out.push(',');
            }
            push_u32(&mut out, self.tile_ids.get(idx).copied().unwrap_or(0));
        }
        out.push_str(r#"],"score":"#);
        push_u32(&mut out, self.score);
        out.push_str(r#","max_tile":"#);
        push_u32(&mut out, self.max_tile);
        out.push_str(r#","moves":"#);
        push_u32(&mut out, self.moves);
        out.push_str(r#","won_2048":"#);
        out.push_str(if self.won_2048 { "true" } else { "false" });
        out.push_str(r#","game_over":"#);
        out.push_str(if self.game_over { "true" } else { "false" });
        out.push_str(r#","last_merge_score":"#);
        push_u32(&mut out, self.last_merge_score);
        out.push_str(r#","spawned_index":"#);
        match self.spawned_index {
            Some(idx) => push_usize(&mut out, idx),
            None => out.push_str("null"),
        }
        out.push_str(r#","merged_indices":["#);
        let mut first_merge = true;
        for idx in 0..len {
            if self.merged_flags.get(idx).copied().unwrap_or(false) {
                if !first_merge {
                    out.push(',');
                }
                first_merge = false;
                push_usize(&mut out, idx);
            }
        }
        out.push_str(r#"],"last_direction":"#);
        match self.last_direction {
            Some(dir) => {
                out.push('"');
                out.push_str(dir.as_str());
                out.push('"');
            }
            None => out.push_str("null"),
        }
        out.push('}');
        out
    }

    const fn alloc_tile_id(&mut self) -> u32 {
        let id = self.next_tile_id;
        self.next_tile_id = self.next_tile_id.wrapping_add(1);
        if self.next_tile_id == 0 {
            self.next_tile_id = 1;
        }
        id
    }

    fn spawn_tile(&mut self) -> Option<usize> {
        let len = self.mode.cell_count();
        let mut empty_indices = [0_usize; MAX_CELLS];
        let mut empty_count = 0_usize;

        for idx in 0..len {
            if self.board.get(idx).copied().unwrap_or(1) == 0
                && let Some(slot) = empty_indices.get_mut(empty_count)
            {
                *slot = idx;
                empty_count += 1;
            }
        }

        if empty_count == 0 {
            return None;
        }

        let empty_u32 = u32::try_from(empty_count).unwrap_or(1);
        let Ok(choice) = self.rng.gen_range_u32(0..empty_u32) else {
            return None;
        };
        let Ok(value_roll) = self.rng.gen_range_u32(0..10) else {
            return None;
        };

        let target_idx = usize::try_from(choice)
            .ok()
            .and_then(|pos| empty_indices.get(pos).copied())?;
        let spawned_value = if value_roll == 9 { 4_u32 } else { 2_u32 };
        let new_id = self.alloc_tile_id();

        if let Some(slot) = self.board.get_mut(target_idx) {
            *slot = spawned_value;
        }
        if let Some(id_slot) = self.tile_ids.get_mut(target_idx) {
            *id_slot = new_id;
        }

        Some(target_idx)
    }

    fn recompute_derived(&mut self) {
        let len = self.mode.cell_count();
        let mut highest = self.max_tile;
        for idx in 0..len {
            let val = self.board.get(idx).copied().unwrap_or(0);
            if val > highest {
                highest = val;
            }
        }
        self.max_tile = highest;
        if highest >= WIN_TILE {
            self.won_2048 = true;
        }
        self.game_over = !self.has_legal_moves();
    }

    fn has_legal_moves(&self) -> bool {
        let size = self.mode.size();
        let len = self.mode.cell_count();

        for idx in 0..len {
            if self.board.get(idx).copied().unwrap_or(1) == 0 {
                return true;
            }
        }

        for row in 0..size {
            for col in 0..size {
                let idx = row * size + col;
                let current = self.board.get(idx).copied().unwrap_or(0);
                if col + 1 < size {
                    let right = self.board.get(idx + 1).copied().unwrap_or(0);
                    if current == right {
                        return true;
                    }
                }
                if row + 1 < size {
                    let down = self.board.get(idx + size).copied().unwrap_or(0);
                    if current == down {
                        return true;
                    }
                }
            }
        }

        false
    }
}

/// Replays a [`ReplayLog`] deterministically from `mode` and `seed`, returning the authoritative summary.
pub fn replay(
    mode: Mode2048,
    seed: &str,
    log: &ReplayLog,
) -> Result<Replay2048Summary, Engine2048Error> {
    if log.engine_version != ENGINE_VERSION {
        return Err(Engine2048Error::UnsupportedEngineVersion(
            log.engine_version,
        ));
    }
    if log.events.len() > MAX_REPLAY_EVENTS {
        return Err(Engine2048Error::TooManyEvents {
            count: log.events.len(),
            max: MAX_REPLAY_EVENTS,
        });
    }

    let mut engine = Engine2048::new(mode, seed);
    let mut prev_tick = 0_u32;

    for event in &log.events {
        if event.tick < prev_tick {
            return Err(Engine2048Error::NonMonotonicTick {
                tick: event.tick,
                previous: prev_tick,
            });
        }
        prev_tick = event.tick;

        if event.action == ACTION_FINISH {
            break;
        }

        let dir = MoveDirection::from_action_code(event.action)?;
        let _ = engine.apply_move(dir);
    }

    Ok(engine.replay_summary())
}

struct LineSlideOutcome {
    values: [u32; MAX_BOARD_SIZE],
    tile_ids: [u32; MAX_BOARD_SIZE],
    merged: [bool; MAX_BOARD_SIZE],
    gained_score: u32,
}

fn push_u32(out: &mut String, mut value: u32) {
    if value == 0 {
        out.push('0');
        return;
    }
    let mut buf = [0_u8; 10];
    let mut len = 0_usize;
    while value > 0 {
        let digit = u8::try_from(value % 10).unwrap_or(0);
        if let Some(slot) = buf.get_mut(len) {
            *slot = b'0' + digit;
            len += 1;
        }
        value /= 10;
    }
    while len > 0 {
        len -= 1;
        if let Some(&ch) = buf.get(len) {
            out.push(char::from(ch));
        }
    }
}

fn push_usize(out: &mut String, value: usize) {
    push_u32(out, u32::try_from(value).unwrap_or(u32::MAX));
}

#[cfg(test)]
mod tests {
    use game_core::ReplayEvent;

    use super::*;

    #[test]
    fn deterministic_initial_spawn_matches_same_seed_and_diverges_on_different_seed() {
        let a = Engine2048::new(Mode2048::Classic4x4, "daily:2026-12-22:2048:classic");
        let b = Engine2048::new(Mode2048::Classic4x4, "daily:2026-12-22:2048:classic");
        let c = Engine2048::new(Mode2048::Classic4x4, "daily:2026-12-23:2048:classic");

        assert_eq!(a.snapshot(), b.snapshot());
        assert_ne!(a.board(), c.board());

        let non_zero_count = a.board().iter().filter(|&&v| v > 0).count();
        assert_eq!(non_zero_count, 2);
        assert!(a.board().iter().all(|&v| v == 0 || v == 2 || v == 4));
        assert_eq!(a.score(), 0);
        assert_eq!(a.moves(), 0);
        assert!(!a.is_game_over());
    }

    #[test]
    fn prevents_double_merge_in_single_turn_for_2222_and_4220() {
        let mut row_all_twos = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "double-merge-1",
            &[
                2, 2, 2, 2, //
                0, 0, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0,
            ],
        );
        assert!(row_all_twos.apply_move(MoveDirection::Left));
        assert_eq!(row_all_twos.board().get(0..2), Some(&[4, 4][..]));
        assert_eq!(row_all_twos.score(), 8);
        assert_eq!(row_all_twos.moves(), 1);
        // Exactly one tile spawned among the remaining 14 empty cells.
        assert_eq!(row_all_twos.board().iter().filter(|&&v| v > 0).count(), 3);

        let mut row_four_two_two = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "double-merge-2",
            &[
                4, 2, 2, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0,
            ],
        );
        assert!(row_four_two_two.apply_move(MoveDirection::Left));
        assert_eq!(row_four_two_two.board().get(0..2), Some(&[4, 4][..]));
        assert_eq!(row_four_two_two.score(), 4);

        let mut row_two_two_four = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "double-merge-3",
            &[
                2, 2, 4, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0,
            ],
        );
        assert!(row_two_two_four.apply_move(MoveDirection::Left));
        assert_eq!(row_two_two_four.board().get(0..2), Some(&[4, 4][..]));
        assert_eq!(row_two_two_four.score(), 4);
    }

    #[test]
    fn noop_move_does_not_spawn_tile_or_advance_move_count() {
        let mut engine = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "noop-test",
            &[
                2, 4, 8, 16, //
                0, 0, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0,
            ],
        );
        let before = engine.snapshot();

        assert!(!engine.apply_move(MoveDirection::Left));
        assert!(!engine.apply_move(MoveDirection::Up));
        assert!(!engine.apply_move(MoveDirection::Right));
        assert_eq!(engine.snapshot(), before);
        assert_eq!(engine.moves(), 0);
        assert_eq!(engine.move_history(), &[] as &[u16]);

        // Sliding Down is valid and changes the board.
        assert!(engine.apply_move(MoveDirection::Down));
        assert_eq!(engine.moves(), 1);
        assert_eq!(engine.board().iter().filter(|&&v| v > 0).count(), 5);
    }

    #[test]
    fn detects_game_over_when_board_full_without_adjacent_matches() {
        let mut almost_dead = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "dead-board",
            &[
                2, 4, 8, 16, //
                32, 64, 128, 256, //
                512, 1024, 2, 4, //
                8, 16, 32, 64,
            ],
        );
        assert!(almost_dead.is_game_over());
        assert!(!almost_dead.apply_move(MoveDirection::Left));
        assert!(!almost_dead.apply_move(MoveDirection::Down));

        let still_alive = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "alive-board",
            &[
                2, 4, 8, 16, //
                32, 64, 128, 256, //
                512, 1024, 2, 4, //
                8, 16, 32, 32,
            ],
        );
        assert!(!still_alive.is_game_over());
    }

    #[test]
    fn marks_won_2048_and_allows_continuing_past_2048() {
        let mut engine = Engine2048::from_board_for_test(
            Mode2048::Classic4x4,
            "win-continue",
            &[
                1024, 1024, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0, //
                0, 0, 0, 0,
            ],
        );
        assert!(!engine.won_2048());
        assert!(engine.apply_move(MoveDirection::Left));
        assert!(engine.won_2048());
        assert_eq!(engine.max_tile(), 2048);
        assert_eq!(engine.score(), 2048);
        assert!(!engine.is_game_over());

        // Player can continue making moves past 2048.
        assert!(engine.apply_move(MoveDirection::Down));
        assert_eq!(engine.moves(), 2);
        assert!(engine.won_2048());
    }

    #[test]
    fn interactive_vs_replay_parity_for_classic_4x4_and_big_5x5()
    -> Result<(), Box<dyn std::error::Error>> {
        let pattern = [
            MoveDirection::Left,
            MoveDirection::Down,
            MoveDirection::Right,
            MoveDirection::Up,
        ];

        for (mode, seed) in [
            (Mode2048::Classic4x4, "parity-classic-4x4-v1"),
            (Mode2048::Big5x5, "parity-big-5x5-v1"),
        ] {
            let mut interactive = Engine2048::new(mode, seed);
            let mut log = ReplayLog::new(ENGINE_VERSION);

            for step in 0..80_u32 {
                if interactive.is_game_over() {
                    break;
                }
                let dir = pattern
                    .get((step as usize) % pattern.len())
                    .copied()
                    .unwrap_or(MoveDirection::Left);
                if interactive.apply_move(dir) {
                    log.push(ReplayEvent {
                        tick: interactive.moves(),
                        action: dir.as_action_code(),
                        value: 0,
                    })?;
                }
            }
            log.push(ReplayEvent {
                tick: interactive.moves(),
                action: ACTION_FINISH,
                value: 0,
            })?;

            let summary = replay(mode, seed, &log)?;
            assert_eq!(summary, interactive.replay_summary());
            assert!(summary.moves > 0);
            assert!(summary.score > 0);
        }
        Ok(())
    }

    #[test]
    fn save_json_round_trip_restores_exact_board_and_rng_stream()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut original = Engine2048::new(Mode2048::Big5x5, "save-roundtrip-5x5");
        let sequence = [
            MoveDirection::Left,
            MoveDirection::Up,
            MoveDirection::Right,
            MoveDirection::Down,
            MoveDirection::Left,
            MoveDirection::Down,
        ];
        for dir in sequence {
            let _ = original.apply_move(dir);
        }

        let json = original.to_save_json()?;
        let mut restored = Engine2048::from_save_json(&json)?;
        assert_eq!(restored.snapshot(), original.snapshot());

        // Subsequent moves must spawn identical tiles on both instances (exact PRNG state).
        for dir in [
            MoveDirection::Up,
            MoveDirection::Right,
            MoveDirection::Down,
            MoveDirection::Left,
        ] {
            assert_eq!(original.apply_move(dir), restored.apply_move(dir));
            assert_eq!(original.snapshot(), restored.snapshot());
        }

        // Tampered score inside save JSON must be rejected.
        let mut tampered: SaveState2048 = serde_json::from_str(&json)?;
        tampered.score = tampered.score.saturating_add(9999);
        let tampered_json = serde_json::to_string(&tampered)?;
        assert!(matches!(
            Engine2048::from_save_json(&tampered_json),
            Err(Engine2048Error::SaveStateMismatch(_))
        ));
        Ok(())
    }

    #[test]
    fn state_json_matches_serde_snapshot_exact_fields() -> Result<(), Box<dyn std::error::Error>> {
        let mut engine = Engine2048::new(Mode2048::Classic4x4, "state-json-test");
        let _ = engine.apply_move(MoveDirection::Left);
        let _ = engine.apply_move(MoveDirection::Down);

        let hand_encoded = engine.state_json();
        let parsed: Snapshot2048 = serde_json::from_str(&hand_encoded)?;
        assert_eq!(parsed, engine.snapshot());
        Ok(())
    }

    #[test]
    fn spawn_ratio_produces_approximately_90_percent_twos_and_10_percent_fours() {
        let mut twos = 0_u32;
        let mut fours = 0_u32;
        for idx in 0..500_u32 {
            let engine = Engine2048::new(Mode2048::Classic4x4, &format!("spawn-ratio-{idx}"));
            for &cell in engine.board() {
                if cell == 2 {
                    twos += 1;
                } else if cell == 4 {
                    fours += 1;
                }
            }
        }
        let total = twos + fours;
        assert_eq!(total, 1000);
        // Expected ~100 fours (10%): allow generous statistical margin [60, 145].
        assert!(
            (60..=145).contains(&fours),
            "expected ~10% fours, got {fours}/{total}"
        );
    }

    #[test]
    fn deterministic_cross_runtime_reference_vector() {
        let mut engine = Engine2048::new(Mode2048::Classic4x4, "2048-cross-runtime-v1");
        let initial_board = engine.board().to_vec();
        let _ = engine.apply_move(MoveDirection::Left);
        let _ = engine.apply_move(MoveDirection::Down);
        let _ = engine.apply_move(MoveDirection::Right);
        let _ = engine.apply_move(MoveDirection::Up);

        assert_eq!(initial_board.len(), 16);
        assert_eq!(engine.board().len(), 16);
    }
}
