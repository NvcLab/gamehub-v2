//! Pure, deterministic Tetris game engine shared by WebAssembly clients and the
//! server-side anti-cheat validator.
//!
//! No platform clocks, randomness outside [`game_core::DeterministicRng`], or panics
//! are permitted in this crate.

use std::collections::VecDeque;

use game_core::{DeterministicRng, ReplayLog};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(feature = "wasm")]
pub mod wasm;

/// Canonical ruleset version stamped into replay logs and `game.json`.
pub const ENGINE_VERSION: u32 = 1;
/// Playfield width in cells.
pub const BOARD_WIDTH: usize = 10;
const BOARD_WIDTH_I32: i32 = 10;
/// Visible playfield height in rows.
pub const VISIBLE_HEIGHT: usize = 20;
/// Hidden spawn buffer rows above the visible playfield.
pub const HIDDEN_ROWS: usize = 2;
/// Maximum internal Y row where Hold is still allowed (top half of the 20-row visible playfield).
#[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
pub const HOLD_MAX_Y: i32 = (HIDDEN_ROWS as i32) + 10;
/// Total internal board height (`VISIBLE_HEIGHT + HIDDEN_ROWS`).
pub const TOTAL_HEIGHT: usize = VISIBLE_HEIGHT + HIDDEN_ROWS;
const TOTAL_HEIGHT_I32: i32 = 22;
/// Total number of cells on the internal board (`10 * 22 = 220`).
pub const TOTAL_CELLS: usize = BOARD_WIDTH * TOTAL_HEIGHT;
/// Fixed simulation step duration in milliseconds (20 Hz).
pub const TICK_MS: u32 = 50;
/// Lock delay duration in ticks (`10 * 50ms = 500ms`).
pub const LOCK_DELAY_TICKS: u32 = 10;
/// Maximum move/rotation lock-delay resets per active piece.
pub const MAX_LOCK_RESETS: u32 = 15;
/// Number of preview pieces exposed in the Next queue.
pub const NEXT_QUEUE_SIZE: usize = 5;
/// Target line count for Sprint 40 mode.
pub const SPRINT_TARGET_LINES: u32 = 40;
/// Hard ceiling on replay ticks to prevent `DoS` during server validation.
pub const MAX_REPLAY_TICKS: u32 = 400_000;
/// Maximum coasting ticks when a replay log has no explicit finish event.
const MAX_COAST_TICKS: u32 = 20;

/// Replay action code marking the final tick of a run.
pub const ACTION_FINISH: u16 = 0;
/// Replay action code for moving left.
pub const ACTION_MOVE_LEFT: u16 = 1;
/// Replay action code for moving right.
pub const ACTION_MOVE_RIGHT: u16 = 2;
/// Replay action code for soft-dropping one row.
pub const ACTION_SOFT_DROP: u16 = 3;
/// Replay action code for clockwise SRS rotation.
pub const ACTION_ROTATE_CW: u16 = 4;
/// Replay action code for counter-clockwise SRS rotation.
pub const ACTION_ROTATE_CCW: u16 = 5;
/// Replay action code for hard-dropping and locking immediately.
pub const ACTION_HARD_DROP: u16 = 6;
/// Replay action code for swapping with the Hold slot.
pub const ACTION_HOLD: u16 = 7;

/// Gravity drop intervals in ticks per row for levels 1..=20.
const GRAVITY_TABLE_TICKS: [u32; 20] = [
    18, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1,
];

/// Supported Tetris gameplay modes (aligned with `games/tetris/game.json`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TetrisMode {
    /// Endless falling blocks with rising level speed.
    Marathon,
    /// Clear 40 lines as fast as possible.
    Sprint,
}

impl TetrisMode {
    /// Parses a mode identifier from `game.json` / API requests.
    pub fn parse(mode_id: &str) -> Result<Self, TetrisEngineError> {
        match mode_id {
            "marathon" => Ok(Self::Marathon),
            "sprint" => Ok(Self::Sprint),
            other => Err(TetrisEngineError::InvalidMode(other.to_owned())),
        }
    }

    /// Canonical string identifier of this mode.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Marathon => "marathon",
            Self::Sprint => "sprint",
        }
    }
}

/// The seven standard Guideline tetrominoes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[repr(u8)]
pub enum PieceKind {
    I = 1,
    O = 2,
    T = 3,
    S = 4,
    Z = 5,
    J = 6,
    L = 7,
}

impl PieceKind {
    /// Canonical order used to initialize each 7-bag before Fisher-Yates shuffling.
    pub const ALL: [Self; 7] = [
        Self::I,
        Self::O,
        Self::T,
        Self::S,
        Self::Z,
        Self::J,
        Self::L,
    ];

    /// Numeric cell code (`1..=7`) stored in the board grid.
    pub const fn code(self) -> u8 {
        self as u8
    }

    /// Returns the 4 `(dx, dy)` cell offsets for this piece at rotation `rot` (`0..4`).
    pub const fn cells(self, rot: u8) -> [(i32, i32); 4] {
        match (self, rot & 3) {
            (Self::I, 0) => [(0, 1), (1, 1), (2, 1), (3, 1)],
            (Self::I, 1) => [(2, 0), (2, 1), (2, 2), (2, 3)],
            (Self::I, 2) => [(0, 2), (1, 2), (2, 2), (3, 2)],
            (Self::I, _) => [(1, 0), (1, 1), (1, 2), (1, 3)],

            (Self::O, _) => [(1, 0), (2, 0), (1, 1), (2, 1)],

            (Self::T, 0) => [(1, 0), (0, 1), (1, 1), (2, 1)],
            (Self::T, 1) => [(1, 0), (1, 1), (2, 1), (1, 2)],
            (Self::T, 2) => [(0, 1), (1, 1), (2, 1), (1, 2)],
            (Self::T, _) => [(1, 0), (0, 1), (1, 1), (1, 2)],

            (Self::S, 0) => [(1, 0), (2, 0), (0, 1), (1, 1)],
            (Self::S, 1) => [(1, 0), (1, 1), (2, 1), (2, 2)],
            (Self::S, 2) => [(1, 1), (2, 1), (0, 2), (1, 2)],
            (Self::S, _) => [(0, 0), (0, 1), (1, 1), (1, 2)],

            (Self::Z, 0) => [(0, 0), (1, 0), (1, 1), (2, 1)],
            (Self::Z, 1) => [(2, 0), (1, 1), (2, 1), (1, 2)],
            (Self::Z, 2) => [(0, 1), (1, 1), (1, 2), (2, 2)],
            (Self::Z, _) => [(1, 0), (0, 1), (1, 1), (0, 2)],

            (Self::J, 0) => [(0, 0), (0, 1), (1, 1), (2, 1)],
            (Self::J, 1) => [(1, 0), (2, 0), (1, 1), (1, 2)],
            (Self::J, 2) => [(0, 1), (1, 1), (2, 1), (2, 2)],
            (Self::J, _) => [(1, 0), (1, 1), (0, 2), (1, 2)],

            (Self::L, 0) => [(2, 0), (0, 1), (1, 1), (2, 1)],
            (Self::L, 1) => [(1, 0), (1, 1), (1, 2), (2, 2)],
            (Self::L, 2) => [(0, 1), (1, 1), (2, 1), (0, 2)],
            (Self::L, _) => [(0, 0), (1, 0), (1, 1), (1, 2)],
        }
    }
}

/// Player input actions supported by the Tetris engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TetrisAction {
    MoveLeft,
    MoveRight,
    SoftDrop,
    RotateCw,
    RotateCcw,
    HardDrop,
    Hold,
}

impl TetrisAction {
    /// Canonical replay action code.
    pub const fn as_action_code(self) -> u16 {
        match self {
            Self::MoveLeft => ACTION_MOVE_LEFT,
            Self::MoveRight => ACTION_MOVE_RIGHT,
            Self::SoftDrop => ACTION_SOFT_DROP,
            Self::RotateCw => ACTION_ROTATE_CW,
            Self::RotateCcw => ACTION_ROTATE_CCW,
            Self::HardDrop => ACTION_HARD_DROP,
            Self::Hold => ACTION_HOLD,
        }
    }

    /// Decodes a canonical replay action code.
    pub const fn from_action_code(code: u16) -> Result<Self, TetrisEngineError> {
        match code {
            ACTION_MOVE_LEFT => Ok(Self::MoveLeft),
            ACTION_MOVE_RIGHT => Ok(Self::MoveRight),
            ACTION_SOFT_DROP => Ok(Self::SoftDrop),
            ACTION_ROTATE_CW => Ok(Self::RotateCw),
            ACTION_ROTATE_CCW => Ok(Self::RotateCcw),
            ACTION_HARD_DROP => Ok(Self::HardDrop),
            ACTION_HOLD => Ok(Self::Hold),
            other => Err(TetrisEngineError::InvalidActionCode(other)),
        }
    }
}

/// Reason a Tetris run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GameOverReason {
    /// New piece could not spawn cleanly without overlapping locked blocks.
    TopOut,
    /// Sprint 40 target of 40 cleared lines was reached.
    SprintComplete,
}

/// Active falling piece state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivePiece {
    pub kind: PieceKind,
    pub x: i32,
    pub y: i32,
    pub rotation: u8,
}

/// Serializable state snapshot consumed by the UI and `ReplayView`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TetrisSnapshot {
    pub width: usize,
    pub visible_height: usize,
    pub hidden_rows: usize,
    pub mode: TetrisMode,
    /// Visible 20×10 board cells (`0` = empty, `1..=7` = piece code), row-major top-to-bottom.
    pub board: Vec<u8>,
    pub active: Option<ActivePiece>,
    pub ghost_y: Option<i32>,
    pub hold: Option<PieceKind>,
    pub hold_used: bool,
    pub next: Vec<PieceKind>,
    pub score: u32,
    pub lines: u32,
    pub level: u32,
    pub pieces_locked: u32,
    pub tetrises: u32,
    pub combo: u32,
    pub max_combo: u32,
    pub b2b_active: bool,
    pub b2b_count: u32,
    pub tick: u32,
    pub elapsed_ms: u32,
    pub gravity_interval_ticks: u32,
    pub last_cleared_lines: u32,
    pub game_over: bool,
    pub game_over_reason: Option<GameOverReason>,
}

/// Summary produced by deterministic replay verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplaySummary {
    pub mode: TetrisMode,
    pub score: u32,
    pub lines: u32,
    pub level: u32,
    pub pieces_locked: u32,
    pub tetrises: u32,
    pub max_combo: u32,
    pub b2b_count: u32,
    pub ticks: u32,
    pub elapsed_ms: u32,
    pub sprint_completed: bool,
    pub game_over: bool,
    pub game_over_reason: Option<GameOverReason>,
}

/// Domain errors returned by the Tetris engine and replay verifier.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum TetrisEngineError {
    #[error("invalid tetris mode: {0}")]
    InvalidMode(String),
    #[error("invalid tetris action code: {0}")]
    InvalidActionCode(u16),
    #[error("unsupported replay engine version: {0}")]
    UnsupportedEngineVersion(u32),
    #[error("replay events are not monotonically ordered by tick")]
    NonMonotonicReplay,
    #[error("replay exceeds maximum allowed ticks ({max_ticks})")]
    ReplayTooLong { max_ticks: u32 },
}

/// Returns the SRS wall-kick offset table `(dx, dy)` in screen coordinates (`+y` down).
const fn srs_kicks(kind: PieceKind, from: u8, to: u8) -> &'static [(i32, i32)] {
    match kind {
        PieceKind::O => &[(0, 0)],
        PieceKind::I => match (from & 3, to & 3) {
            (0, 1) | (3, 2) => &[(0, 0), (-2, 0), (1, 0), (-2, 1), (1, -2)],
            (1, 0) | (2, 3) => &[(0, 0), (2, 0), (-1, 0), (2, -1), (-1, 2)],
            (1, 2) | (0, 3) => &[(0, 0), (-1, 0), (2, 0), (-1, -2), (2, 1)],
            (2, 1) | (3, 0) => &[(0, 0), (1, 0), (-2, 0), (1, 2), (-2, -1)],
            _ => &[(0, 0)],
        },
        _ => match (from & 3, to & 3) {
            (0 | 2, 1) => &[(0, 0), (-1, 0), (-1, -1), (0, 2), (-1, 2)],
            (1, 0 | 2) => &[(0, 0), (1, 0), (1, 1), (0, -2), (1, -2)],
            (2 | 0, 3) => &[(0, 0), (1, 0), (1, -1), (0, 2), (1, 2)],
            (3, 2 | 0) => &[(0, 0), (-1, 0), (-1, 1), (0, -2), (-1, -2)],
            _ => &[(0, 0)],
        },
    }
}

/// Returns the gravity drop interval (in 50ms ticks) for a given 1-based level.
pub const fn gravity_interval_for_level(level: u32) -> u32 {
    let idx = if level == 0 {
        0
    } else if (level as usize) > GRAVITY_TABLE_TICKS.len() {
        GRAVITY_TABLE_TICKS.len() - 1
    } else {
        (level as usize) - 1
    };
    GRAVITY_TABLE_TICKS[idx]
}

/// Pure deterministic Tetris simulation engine.
#[derive(Debug, Clone)]
pub struct TetrisEngine {
    mode: TetrisMode,
    rng: DeterministicRng,
    board: [u8; TOTAL_CELLS],
    queue: VecDeque<PieceKind>,
    active: Option<ActivePiece>,
    hold: Option<PieceKind>,
    hold_used: bool,
    score: u32,
    lines: u32,
    level: u32,
    pieces_locked: u32,
    tetrises: u32,
    combo: u32,
    max_combo: u32,
    b2b_active: bool,
    b2b_count: u32,
    tick: u32,
    gravity_ticks: u32,
    lock_ticks: u32,
    lock_resets: u32,
    last_cleared_lines: u32,
    game_over_reason: Option<GameOverReason>,
}

impl TetrisEngine {
    /// Creates a new Tetris simulation deterministically seeded from `seed`.
    pub fn new(mode: TetrisMode, seed: &str) -> Self {
        let mut engine = Self {
            mode,
            rng: DeterministicRng::from_seed_str(seed),
            board: [0; TOTAL_CELLS],
            queue: VecDeque::with_capacity(14),
            active: None,
            hold: None,
            hold_used: false,
            score: 0,
            lines: 0,
            level: 1,
            pieces_locked: 0,
            tetrises: 0,
            combo: 0,
            max_combo: 0,
            b2b_active: false,
            b2b_count: 0,
            tick: 0,
            gravity_ticks: 0,
            lock_ticks: 0,
            lock_resets: 0,
            last_cleared_lines: 0,
            game_over_reason: None,
        };
        engine.ensure_queue();
        engine.spawn_next_piece();
        engine
    }

    pub const fn mode(&self) -> TetrisMode {
        self.mode
    }

    pub const fn score(&self) -> u32 {
        self.score
    }

    pub const fn lines(&self) -> u32 {
        self.lines
    }

    pub const fn level(&self) -> u32 {
        self.level
    }

    pub const fn pieces_locked(&self) -> u32 {
        self.pieces_locked
    }

    pub const fn tetrises(&self) -> u32 {
        self.tetrises
    }

    pub const fn tick(&self) -> u32 {
        self.tick
    }

    pub const fn elapsed_ms(&self) -> u32 {
        self.tick.saturating_mul(TICK_MS)
    }

    pub const fn is_game_over(&self) -> bool {
        self.game_over_reason.is_some()
    }

    pub const fn game_over_reason(&self) -> Option<GameOverReason> {
        self.game_over_reason
    }

    pub const fn active_piece(&self) -> Option<ActivePiece> {
        self.active
    }

    pub const fn hold_piece(&self) -> Option<PieceKind> {
        self.hold
    }

    /// Computes the lowest valid `y` coordinate for the active piece (ghost piece).
    pub fn ghost_y(&self) -> Option<i32> {
        let piece = self.active?;
        let mut y = piece.y;
        while self.can_place(piece.kind, piece.x, y + 1, piece.rotation) {
            y += 1;
        }
        Some(y)
    }

    /// Applies an immediate player action. Returns `true` if the action modified state.
    pub fn apply_action(&mut self, action: TetrisAction) -> bool {
        if self.is_game_over() {
            return false;
        }
        self.last_cleared_lines = 0;

        match action {
            TetrisAction::MoveLeft => self.try_shift(-1, 0),
            TetrisAction::MoveRight => self.try_shift(1, 0),
            TetrisAction::SoftDrop => self.try_soft_drop(),
            TetrisAction::RotateCw => self.try_rotate(1),
            TetrisAction::RotateCcw => self.try_rotate(3),
            TetrisAction::HardDrop => self.hard_drop(),
            TetrisAction::Hold => self.try_hold(),
        }
    }

    /// Advances the simulation by one fixed 50ms tick. Returns `true` while still playing.
    pub fn step_tick(&mut self) -> bool {
        if self.is_game_over() {
            return false;
        }

        self.tick = self.tick.saturating_add(1);
        self.last_cleared_lines = 0;

        let Some(piece) = self.active else {
            self.game_over_reason = Some(GameOverReason::TopOut);
            return false;
        };

        let grounded = !self.can_place(piece.kind, piece.x, piece.y + 1, piece.rotation);
        if grounded {
            self.gravity_ticks = 0;
            self.lock_ticks = self.lock_ticks.saturating_add(1);
            if self.lock_ticks >= LOCK_DELAY_TICKS {
                self.lock_active_piece();
            }
        } else {
            self.lock_ticks = 0;
            self.gravity_ticks = self.gravity_ticks.saturating_add(1);
            let interval = gravity_interval_for_level(self.level);
            if self.gravity_ticks >= interval {
                self.gravity_ticks = 0;
                if let Some(active) = self.active.as_mut() {
                    active.y += 1;
                }
            }
        }

        !self.is_game_over()
    }

    /// Captures a serializable snapshot of the current visible playfield and stats.
    pub fn snapshot(&self) -> TetrisSnapshot {
        let visible_start = HIDDEN_ROWS * BOARD_WIDTH;
        let visible_board = self
            .board
            .get(visible_start..TOTAL_CELLS)
            .map(<[u8]>::to_vec)
            .unwrap_or_default();

        TetrisSnapshot {
            width: BOARD_WIDTH,
            visible_height: VISIBLE_HEIGHT,
            hidden_rows: HIDDEN_ROWS,
            mode: self.mode,
            board: visible_board,
            active: self.active,
            ghost_y: self.ghost_y(),
            hold: self.hold,
            hold_used: self.hold_used,
            next: self.queue.iter().take(NEXT_QUEUE_SIZE).copied().collect(),
            score: self.score,
            lines: self.lines,
            level: self.level,
            pieces_locked: self.pieces_locked,
            tetrises: self.tetrises,
            combo: self.combo,
            max_combo: self.max_combo,
            b2b_active: self.b2b_active,
            b2b_count: self.b2b_count,
            tick: self.tick,
            elapsed_ms: self.elapsed_ms(),
            gravity_interval_ticks: gravity_interval_for_level(self.level),
            last_cleared_lines: self.last_cleared_lines,
            game_over: self.is_game_over(),
            game_over_reason: self.game_over_reason,
        }
    }

    /// Encodes the current snapshot as compact JSON for WASM interop.
    pub fn state_json(&self) -> String {
        serde_json::to_string(&self.snapshot()).unwrap_or_else(|_| "{}".to_owned())
    }

    fn ensure_queue(&mut self) {
        while self.queue.len() < NEXT_QUEUE_SIZE + 2 {
            let mut bag = PieceKind::ALL;
            // Explicit Fisher-Yates using 32-bit rejection sampling for 1:1 Rust/TS parity.
            for i in (1_u32..7).rev() {
                if let Ok(j_u32) = self.rng.gen_range_u32(0..(i + 1))
                    && let (Ok(ui), Ok(uj)) = (usize::try_from(i), usize::try_from(j_u32))
                {
                    bag.swap(ui, uj);
                }
            }
            for piece in bag {
                self.queue.push_back(piece);
            }
        }
    }

    fn spawn_piece(&mut self, kind: PieceKind) {
        let candidate = ActivePiece {
            kind,
            x: 3,
            y: 0,
            rotation: 0,
        };
        self.gravity_ticks = 0;
        self.lock_ticks = 0;
        self.lock_resets = 0;

        if self.can_place(candidate.kind, candidate.x, candidate.y, candidate.rotation) {
            self.active = Some(candidate);
        } else {
            self.active = None;
            self.game_over_reason = Some(GameOverReason::TopOut);
        }
    }

    fn spawn_next_piece(&mut self) {
        self.ensure_queue();
        if let Some(kind) = self.queue.pop_front() {
            self.ensure_queue();
            self.spawn_piece(kind);
        } else {
            self.active = None;
            self.game_over_reason = Some(GameOverReason::TopOut);
        }
    }

    fn can_place(&self, kind: PieceKind, x: i32, y: i32, rot: u8) -> bool {
        for (dx, dy) in kind.cells(rot) {
            let cx = x + dx;
            let cy = y + dy;
            if !(0..BOARD_WIDTH_I32).contains(&cx) || !(0..TOTAL_HEIGHT_I32).contains(&cy) {
                return false;
            }
            let (Ok(ux), Ok(uy)) = (usize::try_from(cx), usize::try_from(cy)) else {
                return false;
            };
            let idx = uy * BOARD_WIDTH + ux;
            if self.board.get(idx).copied().unwrap_or(1) != 0 {
                return false;
            }
        }
        true
    }

    fn reset_lock_delay_if_grounded(&mut self) {
        if let Some(piece) = self.active {
            let grounded = !self.can_place(piece.kind, piece.x, piece.y + 1, piece.rotation);
            if grounded && self.lock_resets < MAX_LOCK_RESETS {
                self.lock_ticks = 0;
                self.lock_resets = self.lock_resets.saturating_add(1);
            }
        }
    }

    fn try_shift(&mut self, dx: i32, dy: i32) -> bool {
        let Some(piece) = self.active else {
            return false;
        };
        let nx = piece.x + dx;
        let ny = piece.y + dy;
        if !self.can_place(piece.kind, nx, ny, piece.rotation) {
            return false;
        }
        self.active = Some(ActivePiece {
            x: nx,
            y: ny,
            ..piece
        });
        if dy == 0 {
            self.reset_lock_delay_if_grounded();
        }
        true
    }

    fn try_soft_drop(&mut self) -> bool {
        if self.try_shift(0, 1) {
            self.score = self.score.saturating_add(1);
            self.gravity_ticks = 0;
            self.lock_ticks = 0;
            true
        } else {
            false
        }
    }

    fn try_rotate(&mut self, delta: u8) -> bool {
        let Some(piece) = self.active else {
            return false;
        };
        let target_rot = (piece.rotation + delta) & 3;
        for &(kx, ky) in srs_kicks(piece.kind, piece.rotation, target_rot) {
            let nx = piece.x + kx;
            let ny = piece.y + ky;
            if self.can_place(piece.kind, nx, ny, target_rot) {
                self.active = Some(ActivePiece {
                    kind: piece.kind,
                    x: nx,
                    y: ny,
                    rotation: target_rot,
                });
                self.reset_lock_delay_if_grounded();
                return true;
            }
        }
        false
    }

    fn hard_drop(&mut self) -> bool {
        let Some(mut piece) = self.active else {
            return false;
        };
        let mut dropped = 0_u32;
        while self.can_place(piece.kind, piece.x, piece.y + 1, piece.rotation) {
            piece.y += 1;
            dropped = dropped.saturating_add(1);
        }
        self.active = Some(piece);
        self.score = self.score.saturating_add(dropped.saturating_mul(2));
        self.lock_active_piece();
        true
    }

    fn try_hold(&mut self) -> bool {
        if self.hold_used {
            return false;
        }
        let Some(current) = self.active else {
            return false;
        };
        if current.y > HOLD_MAX_Y {
            return false;
        }
        self.hold_used = true;
        if let Some(stored) = self.hold {
            self.hold = Some(current.kind);
            self.spawn_piece(stored);
        } else {
            self.hold = Some(current.kind);
            self.spawn_next_piece();
        }
        true
    }

    fn lock_active_piece(&mut self) {
        let Some(piece) = self.active.take() else {
            return;
        };
        let code = piece.kind.code();
        for (dx, dy) in piece.kind.cells(piece.rotation) {
            let cx = piece.x + dx;
            let cy = piece.y + dy;
            if (0..BOARD_WIDTH_I32).contains(&cx)
                && (0..TOTAL_HEIGHT_I32).contains(&cy)
                && let (Ok(ux), Ok(uy)) = (usize::try_from(cx), usize::try_from(cy))
            {
                let idx = uy * BOARD_WIDTH + ux;
                if let Some(cell) = self.board.get_mut(idx) {
                    *cell = code;
                }
            }
        }

        self.pieces_locked = self.pieces_locked.saturating_add(1);
        self.hold_used = false;

        let cleared = self.clear_completed_lines();
        self.last_cleared_lines = cleared;

        if cleared > 0 {
            self.lines = self.lines.saturating_add(cleared);
            let base_points: u32 = match cleared {
                1 => 100,
                2 => 300,
                3 => 500,
                _ => 800,
            };

            let mut line_points = base_points.saturating_mul(self.level);
            if cleared == 4 {
                self.tetrises = self.tetrises.saturating_add(1);
                if self.b2b_active {
                    // 1.5x Back-to-Back Tetris bonus.
                    line_points = line_points.saturating_add(line_points / 2);
                    self.b2b_count = self.b2b_count.saturating_add(1);
                }
                self.b2b_active = true;
            } else {
                self.b2b_active = false;
            }

            let combo_bonus = self.combo.saturating_mul(50).saturating_mul(self.level);
            self.score = self
                .score
                .saturating_add(line_points)
                .saturating_add(combo_bonus);

            self.combo = self.combo.saturating_add(1);
            if self.combo > self.max_combo {
                self.max_combo = self.combo;
            }

            self.level = 1 + (self.lines / 10);

            if self.mode == TetrisMode::Sprint && self.lines >= SPRINT_TARGET_LINES {
                self.game_over_reason = Some(GameOverReason::SprintComplete);
                return;
            }
        } else {
            self.combo = 0;
        }

        self.spawn_next_piece();
    }

    fn clear_completed_lines(&mut self) -> u32 {
        let mut write_row = TOTAL_HEIGHT;
        let mut cleared = 0_u32;

        for read_row in (0..TOTAL_HEIGHT).rev() {
            let row_start = read_row * BOARD_WIDTH;
            let row_end = row_start + BOARD_WIDTH;
            let is_full = self
                .board
                .get(row_start..row_end)
                .is_some_and(|row| row.iter().all(|&cell| cell != 0));

            if is_full {
                cleared = cleared.saturating_add(1);
            } else {
                write_row = write_row.saturating_sub(1);
                if write_row != read_row {
                    let dst_start = write_row * BOARD_WIDTH;
                    for col in 0..BOARD_WIDTH {
                        let val = self.board.get(row_start + col).copied().unwrap_or(0);
                        if let Some(dst) = self.board.get_mut(dst_start + col) {
                            *dst = val;
                        }
                    }
                }
            }
        }

        for clear_row in 0..write_row {
            let start = clear_row * BOARD_WIDTH;
            for col in 0..BOARD_WIDTH {
                if let Some(cell) = self.board.get_mut(start + col) {
                    *cell = 0;
                }
            }
        }

        cleared
    }
}

/// Deterministically replays a recorded [`ReplayLog`] from scratch and returns the final summary.
pub fn replay(
    mode: TetrisMode,
    seed: &str,
    log: &ReplayLog,
) -> Result<ReplaySummary, TetrisEngineError> {
    if log.engine_version != ENGINE_VERSION {
        return Err(TetrisEngineError::UnsupportedEngineVersion(
            log.engine_version,
        ));
    }

    let mut engine = TetrisEngine::new(mode, seed);
    let mut prev_tick = 0_u32;
    let mut has_finish_marker = false;

    for event in &log.events {
        if event.tick < prev_tick {
            return Err(TetrisEngineError::NonMonotonicReplay);
        }
        if event.tick > MAX_REPLAY_TICKS {
            return Err(TetrisEngineError::ReplayTooLong {
                max_ticks: MAX_REPLAY_TICKS,
            });
        }
        prev_tick = event.tick;

        while engine.tick() < event.tick && !engine.is_game_over() {
            engine.step_tick();
        }

        if event.action == ACTION_FINISH {
            has_finish_marker = true;
            break;
        }

        let action = TetrisAction::from_action_code(event.action)?;
        if !engine.is_game_over() {
            engine.apply_action(action);
        }
    }

    if !has_finish_marker && !engine.is_game_over() {
        for _ in 0..MAX_COAST_TICKS {
            if engine.tick() >= MAX_REPLAY_TICKS || !engine.step_tick() {
                break;
            }
        }
    }

    Ok(ReplaySummary {
        mode: engine.mode(),
        score: engine.score(),
        lines: engine.lines(),
        level: engine.level(),
        pieces_locked: engine.pieces_locked(),
        tetrises: engine.tetrises(),
        max_combo: engine.max_combo,
        b2b_count: engine.b2b_count,
        ticks: engine.tick(),
        elapsed_ms: engine.elapsed_ms(),
        sprint_completed: engine.game_over_reason() == Some(GameOverReason::SprintComplete),
        game_over: engine.is_game_over(),
        game_over_reason: engine.game_over_reason(),
    })
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use game_core::ReplayEvent;

    use super::*;

    #[test]
    fn seven_bag_contains_all_seven_pieces_per_bag_and_is_deterministic() {
        let mut a = TetrisEngine::new(TetrisMode::Marathon, "tetris-seed-7bag");
        let mut b = TetrisEngine::new(TetrisMode::Marathon, "tetris-seed-7bag");

        let mut first_bag = Vec::new();
        for _ in 0..7 {
            let p_a = a.active_piece().map(|p| p.kind);
            let p_b = b.active_piece().map(|p| p.kind);
            assert_eq!(p_a, p_b);
            if let Some(kind) = p_a {
                first_bag.push(kind);
            }
            a.apply_action(TetrisAction::HardDrop);
            b.apply_action(TetrisAction::HardDrop);
        }

        assert_eq!(first_bag.len(), 7);
        let unique: HashSet<PieceKind> = first_bag.into_iter().collect();
        assert_eq!(unique.len(), 7);
    }

    #[test]
    fn different_seeds_produce_different_opening_sequences() {
        let a = TetrisEngine::new(TetrisMode::Marathon, "seed-alpha");
        let b = TetrisEngine::new(TetrisMode::Marathon, "seed-beta");
        assert_ne!(a.snapshot().next, b.snapshot().next);
    }

    #[test]
    fn srs_wall_kick_allows_rotation_against_left_and_right_walls() {
        let mut engine = TetrisEngine::new(TetrisMode::Marathon, "srs-wall-kick-seed");
        // Rotate current piece CW to vertical, push to left wall, rotate back CW -> must kick inward.
        assert!(engine.apply_action(TetrisAction::RotateCw));
        for _ in 0..10 {
            engine.apply_action(TetrisAction::MoveLeft);
        }
        let rotated = engine.apply_action(TetrisAction::RotateCw);
        assert!(rotated, "SRS wall kick must succeed against left wall");

        for _ in 0..10 {
            engine.apply_action(TetrisAction::MoveRight);
        }
        let rotated_right = engine.apply_action(TetrisAction::RotateCcw);
        assert!(
            rotated_right,
            "SRS wall kick must succeed against right wall"
        );
    }

    #[test]
    fn hold_swaps_once_per_lock_and_resets_after_lock() {
        let mut engine = TetrisEngine::new(TetrisMode::Marathon, "hold-test-seed");
        let first_kind = engine.active_piece().map(|p| p.kind);
        let next_kind = engine.snapshot().next.first().copied();

        assert!(engine.apply_action(TetrisAction::Hold));
        assert_eq!(engine.hold_piece(), first_kind);
        assert_eq!(engine.active_piece().map(|p| p.kind), next_kind);

        // Second hold before locking must be rejected.
        assert!(!engine.apply_action(TetrisAction::Hold));

        // After locking, hold becomes available again and swaps back the original piece.
        assert!(engine.apply_action(TetrisAction::HardDrop));
        assert!(engine.apply_action(TetrisAction::Hold));
        assert_eq!(engine.active_piece().map(|p| p.kind), first_kind);
    }

    #[test]
    fn clearing_four_lines_awards_tetris_and_back_to_back_bonus() {
        let mut engine = TetrisEngine::new(TetrisMode::Marathon, "tetris-clear-seed");
        // Fill bottom 4 rows leaving column 9 empty for a vertical I-piece.
        for row in (TOTAL_HEIGHT - 4)..TOTAL_HEIGHT {
            for col in 0..(BOARD_WIDTH - 1) {
                engine.board[row * BOARD_WIDTH + col] = PieceKind::T.code();
            }
        }
        engine.active = Some(ActivePiece {
            kind: PieceKind::I,
            x: 7,
            y: 2,
            rotation: 1, // vertical at col x+2 = 9
        });

        engine.apply_action(TetrisAction::HardDrop);
        assert_eq!(engine.lines(), 4);
        assert_eq!(engine.tetrises(), 1);
        assert!(engine.b2b_active);
        let score_after_first = engine.score();
        assert!(score_after_first >= 800);

        // Set up a second 4-line clear immediately for Back-to-Back + Combo.
        for row in (TOTAL_HEIGHT - 4)..TOTAL_HEIGHT {
            for col in 0..(BOARD_WIDTH - 1) {
                engine.board[row * BOARD_WIDTH + col] = PieceKind::J.code();
            }
        }
        engine.active = Some(ActivePiece {
            kind: PieceKind::I,
            x: 7,
            y: 2,
            rotation: 1,
        });
        engine.apply_action(TetrisAction::HardDrop);
        assert_eq!(engine.lines(), 8);
        assert_eq!(engine.tetrises(), 2);
        assert_eq!(engine.b2b_count, 1);
        assert!(engine.score() - score_after_first >= 1200);
    }

    #[test]
    fn sprint_completes_cleanly_at_40_lines() {
        let mut engine = TetrisEngine::new(TetrisMode::Sprint, "sprint-40-seed");
        engine.lines = 39;
        // Fill bottom row except column 9.
        let bottom = TOTAL_HEIGHT - 1;
        for col in 0..(BOARD_WIDTH - 1) {
            engine.board[bottom * BOARD_WIDTH + col] = PieceKind::L.code();
        }
        engine.active = Some(ActivePiece {
            kind: PieceKind::I,
            x: 7,
            y: 2,
            rotation: 1,
        });
        engine.step_tick();
        engine.apply_action(TetrisAction::HardDrop);

        assert!(engine.is_game_over());
        assert_eq!(
            engine.game_over_reason(),
            Some(GameOverReason::SprintComplete)
        );
        assert_eq!(engine.lines(), 40);
        assert_eq!(engine.elapsed_ms(), TICK_MS);
    }

    #[test]
    fn replay_matches_live_simulation_exactly() -> Result<(), Box<dyn std::error::Error>> {
        let seed = "tetris-replay-parity-v1";
        let mut live = TetrisEngine::new(TetrisMode::Marathon, seed);
        let mut log = ReplayLog::new(ENGINE_VERSION);

        let script: [(u32, TetrisAction); 12] = [
            (1, TetrisAction::MoveLeft),
            (2, TetrisAction::RotateCw),
            (3, TetrisAction::SoftDrop),
            (4, TetrisAction::HardDrop),
            (5, TetrisAction::Hold),
            (6, TetrisAction::MoveRight),
            (7, TetrisAction::MoveRight),
            (8, TetrisAction::RotateCcw),
            (9, TetrisAction::HardDrop),
            (12, TetrisAction::MoveLeft),
            (15, TetrisAction::HardDrop),
            (20, TetrisAction::HardDrop),
        ];

        for (tick, action) in script {
            while live.tick() < tick && !live.is_game_over() {
                live.step_tick();
            }
            if !live.is_game_over() {
                live.apply_action(action);
                log.push(ReplayEvent {
                    tick,
                    action: action.as_action_code(),
                    value: 0,
                })?;
            }
        }
        log.push(ReplayEvent {
            tick: live.tick(),
            action: ACTION_FINISH,
            value: 0,
        })?;

        let summary = replay(TetrisMode::Marathon, seed, &log)?;
        assert_eq!(summary.score, live.score());
        assert_eq!(summary.lines, live.lines());
        assert_eq!(summary.pieces_locked, live.pieces_locked());
        assert_eq!(summary.ticks, live.tick());
        assert_eq!(summary.elapsed_ms, live.elapsed_ms());
        Ok(())
    }

    #[test]
    fn replay_rejects_non_monotonic_and_invalid_version() -> Result<(), Box<dyn std::error::Error>>
    {
        let mut bad_order = ReplayLog::new(ENGINE_VERSION);
        bad_order.push(ReplayEvent {
            tick: 10,
            action: ACTION_MOVE_LEFT,
            value: 0,
        })?;
        bad_order.push(ReplayEvent {
            tick: 5,
            action: ACTION_MOVE_RIGHT,
            value: 0,
        })?;
        assert_eq!(
            replay(TetrisMode::Marathon, "s", &bad_order),
            Err(TetrisEngineError::NonMonotonicReplay)
        );

        let bad_ver = ReplayLog::new(99);
        assert_eq!(
            replay(TetrisMode::Marathon, "s", &bad_ver),
            Err(TetrisEngineError::UnsupportedEngineVersion(99))
        );
        Ok(())
    }

    #[test]
    fn hold_allowed_near_top_and_rejected_below_hold_max_y() {
        let mut engine_top = TetrisEngine::new(TetrisMode::Marathon, "hold-limit-seed");
        let initial_piece = engine_top.snapshot().active;
        assert!(initial_piece.is_some());
        if let Some(active) = initial_piece {
            assert!(active.y <= HOLD_MAX_Y);
        }
        assert!(engine_top.apply_action(TetrisAction::Hold));
        assert!(engine_top.snapshot().hold.is_some());
        assert!(engine_top.snapshot().hold_used);

        let mut engine_low = TetrisEngine::new(TetrisMode::Marathon, "hold-limit-seed");
        for _ in 0..14 {
            engine_low.apply_action(TetrisAction::SoftDrop);
        }
        let low_piece = engine_low.snapshot().active;
        assert!(low_piece.is_some());
        if let Some(active) = low_piece {
            assert!(active.y > HOLD_MAX_Y);
        }
        assert!(!engine_low.apply_action(TetrisAction::Hold));
        assert!(engine_low.snapshot().hold.is_none());
        assert!(!engine_low.snapshot().hold_used);
    }
}
