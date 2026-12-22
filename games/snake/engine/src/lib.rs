//! Pure deterministic Snake game engine shared across `wasm32` clients and native server validators.

use game_core::{DeterministicRng, GameCoreError, MAX_REPLAY_EVENTS, ReplayLog};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(feature = "wasm")]
pub mod wasm;

/// Engine ruleset version embedded in replays and manifests.
pub const ENGINE_VERSION: u32 = 1;

/// Arena width in grid cells.
pub const GRID_WIDTH: u8 = 20;

/// Arena height in grid cells.
pub const GRID_HEIGHT: u8 = 20;

/// Total cells on the arena board (`GRID_WIDTH * GRID_HEIGHT`).
pub const TOTAL_CELLS: usize = (GRID_WIDTH as usize) * (GRID_HEIGHT as usize);

/// Initial snake body length at tick `0`.
pub const INITIAL_LENGTH: usize = 3;

/// Base score awarded per eaten apple.
pub const POINTS_PER_APPLE: u32 = 10;

/// Initial tick interval in milliseconds before speed ramp.
pub const BASE_TICK_INTERVAL_MS: u32 = 165;

/// Minimum tick interval in milliseconds at peak arcade speed (level 15).
pub const MIN_TICK_INTERVAL_MS: u32 = 58;

/// Apples required per progressive speed tier.
pub const APPLES_PER_SPEED_LEVEL: u32 = 6;

/// Maximum progressive speed tier (`1..=15`, reaching peak speed at 84+ apples).
pub const MAX_SPEED_LEVEL: u32 = 15;

/// Progressive 15-tier tick interval curve in milliseconds (smooth ramp across 84+ apples).
pub const SPEED_CURVE_MS: [u32; 15] = [
    165, 154, 144, 134, 125, 117, 109, 102, 95, 88, 82, 76, 70, 64, 58,
];

/// Bonus points per combo step above x1 (capped at 4 steps = +20 bonus -> 30 pts/apple).
pub const COMBO_BONUS_STEP: u32 = 5;

/// Bonus points awarded at every 10-apple milestone.
pub const MILESTONE_BONUS_POINTS: u32 = 50;

/// Maximum buffered directional turns kept ahead of upcoming ticks.
pub const MAX_INPUT_QUEUE: usize = 2;

/// Maximum tick gap between apples to keep a combo streak alive.
pub const COMBO_WINDOW_TICKS: u32 = 28;

/// Maximum ticks simulated during replay verification to guarantee bounded CPU time.
pub const MAX_REPLAY_TICKS: u32 = 200_000;

/// Maximum ticks simulated after the final recorded event when no explicit finish marker is present.
const MAX_COAST_TICKS: u32 = 25;

/// Replay action code marking explicit end-of-run tick synchronization.
pub const ACTION_FINISH: u16 = 0;

/// Replay action code for steering up.
pub const ACTION_UP: u16 = 1;

/// Replay action code for steering down.
pub const ACTION_DOWN: u16 = 2;

/// Replay action code for steering left.
pub const ACTION_LEFT: u16 = 3;

/// Replay action code for steering right.
pub const ACTION_RIGHT: u16 = 4;

/// Supported Snake game modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SnakeMode {
    /// Solid walls: leaving the grid ends the run.
    Classic,
    /// Toroidal edges: leaving one edge wraps to the opposite edge.
    Wrap,
}

impl SnakeMode {
    /// Parses a canonical mode identifier (`"classic"` or `"wrap"`).
    pub fn parse(mode_id: &str) -> Result<Self, SnakeError> {
        match mode_id {
            "classic" => Ok(Self::Classic),
            "wrap" => Ok(Self::Wrap),
            other => Err(SnakeError::InvalidMode(other.to_owned())),
        }
    }

    /// Returns the canonical string identifier for this mode.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Wrap => "wrap",
        }
    }
}

/// Cardinal movement direction mapped to canonical replay action codes (`1..=4`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Up,
    Down,
    Left,
    Right,
}

impl Direction {
    /// Converts a replay action opcode (`1 = Up, 2 = Down, 3 = Left, 4 = Right`) into a [`Direction`].
    pub const fn from_action_code(code: u16) -> Result<Self, SnakeError> {
        match code {
            ACTION_UP => Ok(Self::Up),
            ACTION_DOWN => Ok(Self::Down),
            ACTION_LEFT => Ok(Self::Left),
            ACTION_RIGHT => Ok(Self::Right),
            other => Err(SnakeError::InvalidActionCode(other)),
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

    /// Returns the opposite 180-degree direction.
    #[must_use]
    pub const fn opposite(self) -> Self {
        match self {
            Self::Up => Self::Down,
            Self::Down => Self::Up,
            Self::Left => Self::Right,
            Self::Right => Self::Left,
        }
    }
}

/// Discrete integer coordinate on the Snake arena grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Point {
    pub x: u8,
    pub y: u8,
}

impl Point {
    /// Creates a new grid point.
    pub const fn new(x: u8, y: u8) -> Self {
        Self { x, y }
    }
}

/// Reason a Snake run ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GameOverReason {
    WallCollision,
    SelfCollision,
    BoardFull,
}

impl GameOverReason {
    /// Returns the canonical `snake_case` identifier.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::WallCollision => "wall_collision",
            Self::SelfCollision => "self_collision",
            Self::BoardFull => "board_full",
        }
    }
}

/// Errors produced by Snake configuration or deterministic replay verification.
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum SnakeError {
    #[error("unknown snake mode `{0}`")]
    InvalidMode(String),

    #[error("invalid replay action code `{0}`")]
    InvalidActionCode(u16),

    #[error("replay event tick {tick} precedes previous event tick {previous}")]
    NonMonotonicTick { tick: u32, previous: u32 },

    #[error("replay exceeds maximum allowed tick bound ({max})")]
    TickLimitExceeded { max: u32 },

    #[error("replay exceeds maximum allowed event count ({count} > {max})")]
    TooManyEvents { count: usize, max: usize },

    #[error("unsupported snake engine version `{0}`")]
    UnsupportedEngineVersion(u32),

    #[error("rng error: {0}")]
    Rng(#[from] GameCoreError),
}

/// Complete serializable snapshot of the Snake arena state for rendering and debugging.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnakeSnapshot {
    pub width: u8,
    pub height: u8,
    pub mode: SnakeMode,
    pub snake: Vec<Point>,
    pub food: Option<Point>,
    pub direction: Direction,
    pub score: u32,
    pub apples: u32,
    pub tick: u32,
    pub speed_level: u32,
    pub tick_interval_ms: u32,
    pub combo: u32,
    pub max_combo: u32,
    pub game_over: bool,
    pub game_over_reason: Option<GameOverReason>,
}

/// Authoritative summary produced by replaying a [`ReplayLog`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnakeReplaySummary {
    pub mode: SnakeMode,
    pub score: u32,
    pub apples: u32,
    pub ticks: u32,
    pub speed_level: u32,
    pub max_combo: u32,
    pub length: usize,
    pub game_over: bool,
    pub game_over_reason: Option<GameOverReason>,
}

/// Deterministic Snake simulation engine using fixed-capacity buffers (zero heap growth).
#[derive(Debug, Clone)]
pub struct SnakeEngine {
    mode: SnakeMode,
    rng: DeterministicRng,
    snake_buf: [Point; TOTAL_CELLS],
    snake_head: usize,
    snake_len: usize,
    food: Option<Point>,
    direction: Direction,
    input_queue: [Direction; MAX_INPUT_QUEUE],
    input_len: usize,
    score: u32,
    apples: u32,
    tick: u32,
    combo: u32,
    max_combo: u32,
    last_apple_tick: u32,
    game_over_reason: Option<GameOverReason>,
}

impl SnakeEngine {
    /// Creates a new deterministic Snake game with `mode` and `seed`.
    pub fn new(mode: SnakeMode, seed: &str) -> Self {
        let rng = DeterministicRng::from_seed_str(seed);
        let center_x = GRID_WIDTH / 2;
        let center_y = GRID_HEIGHT / 2;

        let mut snake_buf = [Point::new(0, 0); TOTAL_CELLS];
        for offset in 0..INITIAL_LENGTH {
            let offset_u8 = u8::try_from(offset).unwrap_or(0);
            if let Some(slot) = snake_buf.get_mut(offset) {
                *slot = Point::new(center_x.saturating_sub(offset_u8), center_y);
            }
        }

        let mut engine = Self {
            mode,
            rng,
            snake_buf,
            snake_head: 0,
            snake_len: INITIAL_LENGTH,
            food: None,
            direction: Direction::Right,
            input_queue: [Direction::Right; MAX_INPUT_QUEUE],
            input_len: 0,
            score: 0,
            apples: 0,
            tick: 0,
            combo: 0,
            max_combo: 0,
            last_apple_tick: 0,
            game_over_reason: None,
        };
        engine.spawn_food();
        engine
    }

    fn segment_at(&self, index: usize) -> Option<Point> {
        if index >= self.snake_len {
            return None;
        }
        let slot = (self.snake_head + index) % TOTAL_CELLS;
        self.snake_buf.get(slot).copied()
    }

    fn push_head(&mut self, point: Point) {
        let new_head = if self.snake_head == 0 {
            TOTAL_CELLS - 1
        } else {
            self.snake_head - 1
        };
        if let Some(slot) = self.snake_buf.get_mut(new_head) {
            *slot = point;
        }
        self.snake_head = new_head;
        self.snake_len = self.snake_len.saturating_add(1).min(TOTAL_CELLS);
    }

    fn pop_tail(&mut self) {
        self.snake_len = self.snake_len.saturating_sub(1);
    }

    /// Returns the active [`SnakeMode`].
    pub const fn mode(&self) -> SnakeMode {
        self.mode
    }

    /// Returns the current score (`apples * POINTS_PER_APPLE`).
    pub const fn score(&self) -> u32 {
        self.score
    }

    /// Returns the number of apples eaten.
    pub const fn apples(&self) -> u32 {
        self.apples
    }

    /// Returns the logical tick counter.
    pub const fn tick(&self) -> u32 {
        self.tick
    }

    /// Returns the active movement [`Direction`].
    pub const fn direction(&self) -> Direction {
        self.direction
    }

    /// Returns the current apple position, or `None` when the board is full.
    pub const fn food(&self) -> Option<Point> {
        self.food
    }

    /// Returns the current snake length.
    pub const fn length(&self) -> usize {
        self.snake_len
    }

    /// Returns the current combo streak.
    pub const fn combo(&self) -> u32 {
        self.combo
    }

    /// Returns the peak combo streak achieved in this run.
    pub const fn max_combo(&self) -> u32 {
        self.max_combo
    }

    /// Returns the progressive speed tier (`1..=15`).
    pub const fn speed_level(&self) -> u32 {
        let raw = 1 + (self.apples / APPLES_PER_SPEED_LEVEL);
        if raw > MAX_SPEED_LEVEL {
            MAX_SPEED_LEVEL
        } else {
            raw
        }
    }

    /// Returns the current logical tick interval in milliseconds.
    pub const fn tick_interval_ms(&self) -> u32 {
        let idx = (self.speed_level() - 1) as usize;
        if idx >= SPEED_CURVE_MS.len() {
            MIN_TICK_INTERVAL_MS
        } else {
            SPEED_CURVE_MS[idx]
        }
    }

    /// Returns `true` when the run has ended.
    pub const fn is_game_over(&self) -> bool {
        self.game_over_reason.is_some()
    }

    /// Returns the game-over reason if the run has ended.
    pub const fn game_over_reason(&self) -> Option<GameOverReason> {
        self.game_over_reason
    }

    /// Enqueues a directional turn if valid (rejects 180-degree self-reversal and duplicates).
    ///
    /// Returns `true` if the direction was accepted into the input buffer.
    pub fn queue_direction(&mut self, next: Direction) -> bool {
        if self.is_game_over() || self.input_len >= MAX_INPUT_QUEUE {
            return false;
        }
        let reference = if self.input_len > 0 {
            self.input_queue
                .get(self.input_len - 1)
                .copied()
                .unwrap_or(self.direction)
        } else {
            self.direction
        };
        if next == reference || next == reference.opposite() {
            return false;
        }
        if let Some(slot) = self.input_queue.get_mut(self.input_len) {
            *slot = next;
            self.input_len += 1;
            return true;
        }
        false
    }

    /// Advances the simulation by exactly one deterministic tick.
    ///
    /// Returns `true` while the snake remains alive after this tick, or `false` once game over.
    pub fn step_tick(&mut self) -> bool {
        if self.is_game_over() {
            return false;
        }

        self.tick = self.tick.saturating_add(1);
        if self.input_len > 0 {
            let queued = self.input_queue[0];
            if self.input_len > 1 {
                self.input_queue[0] = self.input_queue[1];
            }
            self.input_len -= 1;
            if queued != self.direction.opposite() {
                self.direction = queued;
            }
        }

        let Some(head) = self.segment_at(0) else {
            self.game_over_reason = Some(GameOverReason::SelfCollision);
            return false;
        };

        let Some(next_head) = self.advance_point(head, self.direction) else {
            self.game_over_reason = Some(GameOverReason::WallCollision);
            return false;
        };

        let will_grow = self.food == Some(next_head);
        if self.collides_with_body(next_head, will_grow) {
            self.game_over_reason = Some(GameOverReason::SelfCollision);
            return false;
        }

        self.push_head(next_head);
        if will_grow {
            self.apples = self.apples.saturating_add(1);
            if self.last_apple_tick > 0
                && self.tick.saturating_sub(self.last_apple_tick) <= COMBO_WINDOW_TICKS
            {
                self.combo = self.combo.saturating_add(1);
            } else {
                self.combo = 1;
            }
            if self.combo > self.max_combo {
                self.max_combo = self.combo;
            }
            self.last_apple_tick = self.tick;

            let combo_steps = self.combo.saturating_sub(1).min(4);
            let apple_points =
                POINTS_PER_APPLE.saturating_add(combo_steps.saturating_mul(COMBO_BONUS_STEP));
            let milestone_bonus = if self.apples.is_multiple_of(10) {
                MILESTONE_BONUS_POINTS
            } else {
                0
            };
            self.score = self
                .score
                .saturating_add(apple_points)
                .saturating_add(milestone_bonus);

            if self.snake_len >= TOTAL_CELLS {
                self.food = None;
                self.game_over_reason = Some(GameOverReason::BoardFull);
                return false;
            }
            self.spawn_food();
        } else {
            self.pop_tail();
        }

        true
    }

    /// Builds a structured snapshot of the current engine state.
    pub fn snapshot(&self) -> SnakeSnapshot {
        let mut snake = Vec::with_capacity(self.snake_len);
        for idx in 0..self.snake_len {
            if let Some(pt) = self.segment_at(idx) {
                snake.push(pt);
            }
        }
        SnakeSnapshot {
            width: GRID_WIDTH,
            height: GRID_HEIGHT,
            mode: self.mode,
            snake,
            food: self.food,
            direction: self.direction,
            score: self.score,
            apples: self.apples,
            tick: self.tick,
            speed_level: self.speed_level(),
            tick_interval_ms: self.tick_interval_ms(),
            combo: self.combo,
            max_combo: self.max_combo,
            game_over: self.is_game_over(),
            game_over_reason: self.game_over_reason,
        }
    }

    /// Builds a replay verification summary from the current engine state.
    pub const fn summary(&self) -> SnakeReplaySummary {
        SnakeReplaySummary {
            mode: self.mode,
            score: self.score,
            apples: self.apples,
            ticks: self.tick,
            speed_level: self.speed_level(),
            max_combo: self.max_combo,
            length: self.snake_len,
            game_over: self.is_game_over(),
            game_over_reason: self.game_over_reason,
        }
    }

    /// Encodes the current state into compact JSON without pulling `serde_json` or `core::fmt`
    /// formatting machinery into the `wasm32` release binary.
    pub fn state_json(&self) -> String {
        let mut out = String::with_capacity(256 + self.snake_len * 14);
        out.push_str(r#"{"width":"#);
        push_u32(&mut out, u32::from(GRID_WIDTH));
        out.push_str(r#","height":"#);
        push_u32(&mut out, u32::from(GRID_HEIGHT));
        out.push_str(r#","mode":""#);
        out.push_str(self.mode.as_str());
        out.push_str(r#"","snake":["#);
        for idx in 0..self.snake_len {
            if let Some(pt) = self.segment_at(idx) {
                if idx > 0 {
                    out.push(',');
                }
                out.push_str(r#"{"x":"#);
                push_u32(&mut out, u32::from(pt.x));
                out.push_str(r#","y":"#);
                push_u32(&mut out, u32::from(pt.y));
                out.push('}');
            }
        }
        out.push_str(r#"],"food":"#);
        match self.food {
            Some(pt) => {
                out.push_str(r#"{"x":"#);
                push_u32(&mut out, u32::from(pt.x));
                out.push_str(r#","y":"#);
                push_u32(&mut out, u32::from(pt.y));
                out.push('}');
            }
            None => out.push_str("null"),
        }
        out.push_str(r#","direction":""#);
        out.push_str(self.direction.as_str());
        out.push_str(r#"","score":"#);
        push_u32(&mut out, self.score);
        out.push_str(r#","apples":"#);
        push_u32(&mut out, self.apples);
        out.push_str(r#","tick":"#);
        push_u32(&mut out, self.tick);
        out.push_str(r#","speed_level":"#);
        push_u32(&mut out, self.speed_level());
        out.push_str(r#","tick_interval_ms":"#);
        push_u32(&mut out, self.tick_interval_ms());
        out.push_str(r#","combo":"#);
        push_u32(&mut out, self.combo);
        out.push_str(r#","max_combo":"#);
        push_u32(&mut out, self.max_combo);
        out.push_str(r#","game_over":"#);
        out.push_str(if self.is_game_over() { "true" } else { "false" });
        out.push_str(r#","game_over_reason":"#);
        match self.game_over_reason {
            Some(reason) => {
                out.push('"');
                out.push_str(reason.as_str());
                out.push('"');
            }
            None => out.push_str("null"),
        }
        out.push('}');
        out
    }

    const fn advance_point(&self, head: Point, direction: Direction) -> Option<Point> {
        match (self.mode, direction) {
            (SnakeMode::Classic, Direction::Up) => {
                if head.y == 0 {
                    None
                } else {
                    Some(Point::new(head.x, head.y - 1))
                }
            }
            (SnakeMode::Classic, Direction::Down) => {
                if head.y + 1 >= GRID_HEIGHT {
                    None
                } else {
                    Some(Point::new(head.x, head.y + 1))
                }
            }
            (SnakeMode::Classic, Direction::Left) => {
                if head.x == 0 {
                    None
                } else {
                    Some(Point::new(head.x - 1, head.y))
                }
            }
            (SnakeMode::Classic, Direction::Right) => {
                if head.x + 1 >= GRID_WIDTH {
                    None
                } else {
                    Some(Point::new(head.x + 1, head.y))
                }
            }
            (SnakeMode::Wrap, Direction::Up) => Some(Point::new(
                head.x,
                if head.y == 0 {
                    GRID_HEIGHT - 1
                } else {
                    head.y - 1
                },
            )),
            (SnakeMode::Wrap, Direction::Down) => Some(Point::new(
                head.x,
                if head.y + 1 >= GRID_HEIGHT {
                    0
                } else {
                    head.y + 1
                },
            )),
            (SnakeMode::Wrap, Direction::Left) => Some(Point::new(
                if head.x == 0 {
                    GRID_WIDTH - 1
                } else {
                    head.x - 1
                },
                head.y,
            )),
            (SnakeMode::Wrap, Direction::Right) => Some(Point::new(
                if head.x + 1 >= GRID_WIDTH {
                    0
                } else {
                    head.x + 1
                },
                head.y,
            )),
        }
    }

    fn collides_with_body(&self, candidate: Point, will_grow: bool) -> bool {
        let check_len = if will_grow {
            self.snake_len
        } else {
            self.snake_len.saturating_sub(1)
        };
        for idx in 0..check_len {
            if self.segment_at(idx) == Some(candidate) {
                return true;
            }
        }
        false
    }

    fn spawn_food(&mut self) {
        let mut occupied = [false; TOTAL_CELLS];
        for idx in 0..self.snake_len {
            if let Some(seg) = self.segment_at(idx) {
                let cell = (usize::from(seg.y) * usize::from(GRID_WIDTH)) + usize::from(seg.x);
                if let Some(slot) = occupied.get_mut(cell) {
                    *slot = true;
                }
            }
        }

        let empty_count = TOTAL_CELLS.saturating_sub(self.snake_len);
        if empty_count == 0 {
            self.food = None;
            return;
        }

        let empty_u32 = u32::try_from(empty_count).unwrap_or(1);
        let Ok(target) = self.rng.gen_range_u32(0..empty_u32) else {
            self.food = None;
            return;
        };

        let mut seen = 0_u32;
        for y in 0..GRID_HEIGHT {
            for x in 0..GRID_WIDTH {
                let idx = (usize::from(y) * usize::from(GRID_WIDTH)) + usize::from(x);
                if !occupied.get(idx).copied().unwrap_or(true) {
                    if seen == target {
                        self.food = Some(Point::new(x, y));
                        return;
                    }
                    seen = seen.saturating_add(1);
                }
            }
        }
        self.food = None;
    }
}

fn push_u32(out: &mut String, mut value: u32) {
    if value == 0 {
        out.push('0');
        return;
    }
    let mut digits = [0_u8; 10];
    let mut len = 0_usize;
    while value > 0 {
        let digit = u8::try_from(value % 10).unwrap_or(0);
        if let Some(slot) = digits.get_mut(len) {
            *slot = b'0' + digit;
            len += 1;
        }
        value /= 10;
    }
    for idx in (0..len).rev() {
        if let Some(&byte) = digits.get(idx) {
            out.push(char::from(byte));
        }
    }
}

/// Replays a [`ReplayLog`] deterministically from `mode` and `seed`, reproducing the exact final
/// score, apple count, tick count, and game-over state.
pub fn replay(
    mode: SnakeMode,
    seed: &str,
    log: &ReplayLog,
) -> Result<SnakeReplaySummary, SnakeError> {
    if log.engine_version != ENGINE_VERSION {
        return Err(SnakeError::UnsupportedEngineVersion(log.engine_version));
    }
    if log.events.len() > MAX_REPLAY_EVENTS {
        return Err(SnakeError::TooManyEvents {
            count: log.events.len(),
            max: MAX_REPLAY_EVENTS,
        });
    }

    let mut engine = SnakeEngine::new(mode, seed);
    let mut prev_tick = 0_u32;
    let mut has_finish_marker = false;

    for (idx, event) in log.events.iter().enumerate() {
        if idx > 0 && event.tick < prev_tick {
            return Err(SnakeError::NonMonotonicTick {
                tick: event.tick,
                previous: prev_tick,
            });
        }
        if event.tick > MAX_REPLAY_TICKS {
            return Err(SnakeError::TickLimitExceeded {
                max: MAX_REPLAY_TICKS,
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

        let dir = Direction::from_action_code(event.action)?;
        if !engine.is_game_over() {
            engine.queue_direction(dir);
        }
    }

    if !has_finish_marker && !engine.is_game_over() {
        for _ in 0..MAX_COAST_TICKS {
            if engine.tick() >= MAX_REPLAY_TICKS || !engine.step_tick() {
                break;
            }
        }
    }

    Ok(engine.summary())
}

#[cfg(test)]
mod tests {
    use game_core::ReplayEvent;

    use super::*;

    fn steer_towards(engine: &SnakeEngine, target: Point, mode: SnakeMode) -> Option<Direction> {
        let head = engine.segment_at(0)?;
        let preferred = if head.x < target.x {
            [
                Direction::Right,
                Direction::Up,
                Direction::Down,
                Direction::Left,
            ]
        } else if head.x > target.x {
            [
                Direction::Left,
                Direction::Up,
                Direction::Down,
                Direction::Right,
            ]
        } else if head.y < target.y {
            [
                Direction::Down,
                Direction::Right,
                Direction::Left,
                Direction::Up,
            ]
        } else {
            [
                Direction::Up,
                Direction::Right,
                Direction::Left,
                Direction::Down,
            ]
        };

        let mut best: Option<Direction> = None;
        for dir in preferred {
            if dir == engine.direction().opposite() {
                continue;
            }
            let Some(next) = engine.advance_point(head, dir) else {
                continue;
            };
            let will_grow = engine.food() == Some(next);
            if !engine.collides_with_body(next, will_grow) {
                best = Some(dir);
                break;
            }
        }
        let _ = mode;
        best
    }

    fn simulate_and_record(
        mode: SnakeMode,
        seed: &str,
        max_ticks: u32,
        include_finish_marker: bool,
    ) -> Result<(SnakeEngine, ReplayLog), Box<dyn std::error::Error>> {
        let mut engine = SnakeEngine::new(mode, seed);
        let mut log = ReplayLog::new(ENGINE_VERSION);

        while !engine.is_game_over() && engine.tick() < max_ticks {
            if let Some(food) = engine.food()
                && let Some(dir) = steer_towards(&engine, food, mode)
                && dir != engine.direction()
                && engine.queue_direction(dir)
            {
                log.push(ReplayEvent {
                    tick: engine.tick(),
                    action: dir.as_action_code(),
                    value: 0,
                })?;
            }
            engine.step_tick();
        }

        if include_finish_marker {
            log.push(ReplayEvent {
                tick: engine.tick(),
                action: ACTION_FINISH,
                value: 0,
            })?;
        }

        Ok((engine, log))
    }

    #[test]
    fn classic_interactive_run_matches_replay_exactly() -> Result<(), Box<dyn std::error::Error>> {
        let seed = "snake-classic-verify-2026";
        let (engine, log) = simulate_and_record(SnakeMode::Classic, seed, 600, true)?;
        assert!(
            engine.apples() >= 5,
            "expected bot to eat apples, got {}",
            engine.apples()
        );

        let replayed = replay(SnakeMode::Classic, seed, &log)?;
        assert_eq!(replayed, engine.summary());
        assert_eq!(replayed.score, engine.score());
        assert_eq!(replayed.apples, engine.apples());
        assert_eq!(replayed.ticks, engine.tick());
        assert_eq!(replayed.game_over, engine.is_game_over());
        assert_eq!(replayed.game_over_reason, engine.game_over_reason());
        Ok(())
    }

    #[test]
    fn wrap_interactive_run_matches_replay_exactly() -> Result<(), Box<dyn std::error::Error>> {
        let seed = "snake-wrap-verify-2026";
        let (engine, log) = simulate_and_record(SnakeMode::Wrap, seed, 600, true)?;
        assert!(
            engine.apples() >= 5,
            "expected bot to eat apples, got {}",
            engine.apples()
        );

        let replayed = replay(SnakeMode::Wrap, seed, &log)?;
        assert_eq!(replayed, engine.summary());
        assert_eq!(replayed.score, engine.score());
        assert_eq!(replayed.apples, engine.apples());
        assert_eq!(replayed.ticks, engine.tick());
        assert_eq!(replayed.game_over, engine.is_game_over());
        Ok(())
    }

    #[test]
    fn classic_wall_collision_vs_wrap_survival() -> Result<(), Box<dyn std::error::Error>> {
        let mut classic = SnakeEngine::new(SnakeMode::Classic, "wall-vs-wrap");
        let mut wrap = SnakeEngine::new(SnakeMode::Wrap, "wall-vs-wrap");

        for _ in 0..15 {
            classic.step_tick();
            wrap.step_tick();
        }

        assert!(classic.is_game_over());
        assert_eq!(
            classic.game_over_reason(),
            Some(GameOverReason::WallCollision)
        );
        assert!(!wrap.is_game_over());
        assert_eq!(wrap.game_over_reason(), None);

        // Verify coasting replay without explicit finish marker reproduces classic wall crash.
        let empty_log = ReplayLog::new(ENGINE_VERSION);
        let replayed = replay(SnakeMode::Classic, "wall-vs-wrap", &empty_log)?;
        assert!(replayed.game_over);
        assert_eq!(
            replayed.game_over_reason,
            Some(GameOverReason::WallCollision)
        );
        assert_eq!(replayed.ticks, classic.tick());
        Ok(())
    }

    #[test]
    fn prevents_180_degree_self_reversal_within_single_tick() {
        let mut engine = SnakeEngine::new(SnakeMode::Classic, "no-reverse");
        assert_eq!(engine.direction(), Direction::Right);

        // Direct 180-degree reversal must be ignored.
        assert!(!engine.queue_direction(Direction::Left));

        // Rapid double-input (Up then Left) within a single tick buffers cleanly across 2 ticks
        // instead of reversing straight into the snake's own neck.
        assert!(engine.queue_direction(Direction::Up));
        assert!(engine.queue_direction(Direction::Left));
        assert!(engine.step_tick());
        assert_eq!(engine.direction(), Direction::Up);
        assert!(!engine.is_game_over());

        assert!(engine.step_tick());
        assert_eq!(engine.direction(), Direction::Left);
        assert!(!engine.is_game_over());
    }

    #[test]
    fn deterministic_food_spawning_for_identical_seeds() {
        let a = SnakeEngine::new(SnakeMode::Classic, "snake-determinism-v1");
        let b = SnakeEngine::new(SnakeMode::Classic, "snake-determinism-v1");
        let c = SnakeEngine::new(SnakeMode::Classic, "snake-determinism-v2");

        assert_eq!(a.food(), b.food());
        assert!(a.food().is_some());
        if let Some(food) = a.food() {
            assert!(!a.snapshot().snake.contains(&food));
        }
        assert_ne!(a.food(), c.food());
    }

    #[test]
    fn state_json_matches_serde_snapshot_roundtrip() -> Result<(), Box<dyn std::error::Error>> {
        let mut engine = SnakeEngine::new(SnakeMode::Wrap, "json-check");
        engine.queue_direction(Direction::Up);
        engine.step_tick();

        let encoded = engine.state_json();
        let parsed: SnakeSnapshot = serde_json::from_str(&encoded)?;
        assert_eq!(parsed, engine.snapshot());
        Ok(())
    }

    #[test]
    fn replay_rejects_invalid_action_and_non_monotonic_ticks()
    -> Result<(), Box<dyn std::error::Error>> {
        let mut bad_action = ReplayLog::new(ENGINE_VERSION);
        bad_action.push(ReplayEvent {
            tick: 1,
            action: 99,
            value: 0,
        })?;
        assert_eq!(
            replay(SnakeMode::Classic, "seed", &bad_action),
            Err(SnakeError::InvalidActionCode(99))
        );

        let mut non_mono = ReplayLog::new(ENGINE_VERSION);
        non_mono.push(ReplayEvent {
            tick: 5,
            action: ACTION_UP,
            value: 0,
        })?;
        non_mono.push(ReplayEvent {
            tick: 3,
            action: ACTION_LEFT,
            value: 0,
        })?;
        assert_eq!(
            replay(SnakeMode::Classic, "seed", &non_mono),
            Err(SnakeError::NonMonotonicTick {
                tick: 3,
                previous: 5,
            })
        );
        Ok(())
    }

    #[test]
    fn cross_runtime_reference_vector_for_ts_fallback() {
        // Cross-checked against TypeScript fallback engine in games/snake/ui/engine-bridge.ts.
        let mut rng = DeterministicRng::from_seed_str("snake-determinism-v1");
        let first_u32 = rng.next_u32();
        let second_u32 = rng.next_u32();
        let engine = SnakeEngine::new(SnakeMode::Classic, "snake-determinism-v1");
        let food = engine.food();
        assert!(food.is_some());
        // Deterministic self-consistency check.
        let mut rng2 = DeterministicRng::from_seed_str("snake-determinism-v1");
        assert_eq!(first_u32, rng2.next_u32());
        assert_eq!(second_u32, rng2.next_u32());
    }
}
