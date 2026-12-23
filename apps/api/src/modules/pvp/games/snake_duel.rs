//! Authoritative server-side room handler for `snake-duel` (2 Snakes, 1 Shared Fruit).

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::modules::pvp::engine::RoomHandler;

/// Square arena width and height in grid cells.
pub const GRID_SIZE: i16 = 20;

/// Points awarded for eating the shared fruit.
pub const FRUIT_POINTS: u32 = 10;

/// Score required to win the duel immediately.
pub const TARGET_SCORE: u32 = 150;

/// Minimum elapsed time between accepted simulation ticks (prevents tick-spam speedup
/// while tolerating minor jitter around the 140ms client interval).
const MIN_TICK_INTERVAL: Duration = Duration::from_millis(100);

/// Maximum buffered directional turns per snake so rapid 2-key corners stay responsive.
const MAX_QUEUED_DIRS: usize = 2;

/// Duel arena boundary mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DuelMode {
    Classic,
    Wrap,
}

impl DuelMode {
    pub fn from_mode_id(mode_id: &str) -> Self {
        match mode_id {
            "wrap" => Self::Wrap,
            _ => Self::Classic,
        }
    }

    pub const fn as_mode_id(self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Wrap => "wrap",
        }
    }
}

/// Cardinal movement direction on the 20×20 grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Up,
    Down,
    Left,
    Right,
}

impl Direction {
    fn from_str(raw: &str) -> Option<Self> {
        match raw {
            "up" => Some(Self::Up),
            "down" => Some(Self::Down),
            "left" => Some(Self::Left),
            "right" => Some(Self::Right),
            _ => None,
        }
    }

    const fn is_opposite(self, other: Self) -> bool {
        matches!(
            (self, other),
            (Self::Up, Self::Down)
                | (Self::Down, Self::Up)
                | (Self::Left, Self::Right)
                | (Self::Right, Self::Left)
        )
    }

    const fn delta(self) -> (i16, i16) {
        match self {
            Self::Up => (0, -1),
            Self::Down => (0, 1),
            Self::Left => (-1, 0),
            Self::Right => (1, 0),
        }
    }
}

/// Discrete cell coordinate on the 20×20 arena.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub x: i16,
    pub y: i16,
}

impl Point {
    const fn new(x: i16, y: i16) -> Self {
        Self { x, y }
    }
}

/// Why a Snake Duel match ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FinishReason {
    TargetScore,
    WallCollision,
    BodyCollision,
    HeadToHead,
    DoubleCrash,
    BoardFull,
}

/// State of one snake in the shared arena.
#[derive(Debug, Clone)]
struct SnakeState {
    seat: u8,
    body: VecDeque<Point>,
    dir: Direction,
    queued_dirs: VecDeque<Direction>,
    score: u32,
    apples: u32,
    alive: bool,
}

impl SnakeState {
    fn new_seat(seat: u8) -> Self {
        if seat == 0 {
            // Emerald P1: starts left, heading right on row 9.
            Self {
                seat: 0,
                body: VecDeque::from([Point::new(4, 9), Point::new(3, 9), Point::new(2, 9)]),
                dir: Direction::Right,
                queued_dirs: VecDeque::new(),
                score: 0,
                apples: 0,
                alive: true,
            }
        } else {
            // Rose/Amber P2: starts right, heading left on row 10.
            Self {
                seat: 1,
                body: VecDeque::from([Point::new(15, 10), Point::new(16, 10), Point::new(17, 10)]),
                dir: Direction::Left,
                queued_dirs: VecDeque::new(),
                score: 0,
                apples: 0,
                alive: true,
            }
        }
    }

    fn head(&self) -> Option<Point> {
        self.body.front().copied()
    }

    fn queue_direction(&mut self, next: Direction) {
        let reference = self.queued_dirs.back().copied().unwrap_or(self.dir);
        if next == reference || next.is_opposite(reference) {
            return;
        }
        if self.queued_dirs.len() < MAX_QUEUED_DIRS {
            self.queued_dirs.push_back(next);
        } else {
            self.queued_dirs.pop_back();
            self.queued_dirs.push_back(next);
        }
    }

    fn pop_next_direction(&mut self) -> Direction {
        if let Some(next) = self.queued_dirs.pop_front()
            && !next.is_opposite(self.dir)
        {
            self.dir = next;
        }
        self.dir
    }

    fn body_contains(&self, pt: Point, ignore_tail: bool) -> bool {
        let len = self.body.len();
        let limit = if ignore_tail && len > 1 { len - 1 } else { len };
        self.body.iter().take(limit).any(|&seg| seg == pt)
    }
}

/// Lightweight SplitMix64 PRNG for deterministic, dependency-free fruit placement.
#[derive(Debug, Clone)]
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn from_os_entropy() -> Self {
        let mut bytes = [0u8; 8];
        if getrandom::fill(&mut bytes).is_ok() {
            let seed = u64::from_le_bytes(bytes);
            if seed != 0 {
                return Self { state: seed };
            }
        }
        Self {
            state: 0x9E37_79B9_7F4A_7C15,
        }
    }

    const fn from_seed(seed: u64) -> Self {
        Self {
            state: if seed == 0 {
                0x9E37_79B9_7F4A_7C15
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
}

/// Authoritative server-side room handler for `snake-duel`.
pub struct SnakeDuelRoomHandler {
    mode: DuelMode,
    snakes: [SnakeState; 2],
    fruit: Point,
    tick: u32,
    finished: bool,
    winner_seat: Option<u8>,
    finish_reason: Option<FinishReason>,
    last_tick_at: Option<Instant>,
    rng: SplitMix64,
}

impl SnakeDuelRoomHandler {
    pub fn new(mode_id: &str) -> Self {
        Self::new_with_rng(
            DuelMode::from_mode_id(mode_id),
            SplitMix64::from_os_entropy(),
        )
    }

    #[cfg(test)]
    fn new_seeded(mode: DuelMode, seed: u64) -> Self {
        Self::new_with_rng(mode, SplitMix64::from_seed(seed))
    }

    fn new_with_rng(mode: DuelMode, rng: SplitMix64) -> Self {
        // Initial fruit at (10, 5) has exact equal Manhattan distance (10) from both heads:
        // P1 head (4, 9) -> |10-4| + |5-9| = 10; P2 head (15, 10) -> |10-15| + |5-10| = 10.
        Self {
            mode,
            snakes: [SnakeState::new_seat(0), SnakeState::new_seat(1)],
            fruit: Point::new(10, 5),
            tick: 0,
            finished: false,
            winner_seat: None,
            finish_reason: None,
            last_tick_at: None,
            rng,
        }
    }

    fn step_point(&self, head: Point, dir: Direction) -> Option<Point> {
        let (dx, dy) = dir.delta();
        let nx = head.x + dx;
        let ny = head.y + dy;
        match self.mode {
            DuelMode::Classic => {
                if (0..GRID_SIZE).contains(&nx) && (0..GRID_SIZE).contains(&ny) {
                    Some(Point::new(nx, ny))
                } else {
                    None
                }
            }
            DuelMode::Wrap => Some(Point::new(
                nx.rem_euclid(GRID_SIZE),
                ny.rem_euclid(GRID_SIZE),
            )),
        }
    }

    fn spawn_next_fruit(&mut self) -> Option<Point> {
        let mut free_cells =
            Vec::with_capacity(usize::try_from(GRID_SIZE * GRID_SIZE).unwrap_or(400));
        for y in 0..GRID_SIZE {
            for x in 0..GRID_SIZE {
                let pt = Point::new(x, y);
                if !self.snakes[0].body_contains(pt, false)
                    && !self.snakes[1].body_contains(pt, false)
                {
                    free_cells.push(pt);
                }
            }
        }
        if free_cells.is_empty() {
            return None;
        }
        let idx = usize::try_from(self.rng.next_u64() % (free_cells.len() as u64)).unwrap_or(0);
        free_cells.get(idx).copied()
    }

    fn finish(&mut self, winner: Option<u8>, reason: FinishReason) {
        self.finished = true;
        self.winner_seat = winner;
        self.finish_reason = Some(reason);
    }

    fn resolve_head_to_head(&mut self) {
        let len0 = self.snakes[0].body.len();
        let len1 = self.snakes[1].body.len();
        match len0.cmp(&len1) {
            std::cmp::Ordering::Greater => {
                self.snakes[1].alive = false;
                self.finish(Some(0), FinishReason::HeadToHead);
            }
            std::cmp::Ordering::Less => {
                self.snakes[0].alive = false;
                self.finish(Some(1), FinishReason::HeadToHead);
            }
            std::cmp::Ordering::Equal => {
                self.snakes[0].alive = false;
                self.snakes[1].alive = false;
                self.finish(None, FinishReason::HeadToHead);
            }
        }
    }

    fn advance_surviving_snakes(
        &mut self,
        next0: Option<Point>,
        next1: Option<Point>,
        eat0: bool,
        eat1: bool,
    ) {
        if let Some(p0) = next0 {
            self.snakes[0].body.push_front(p0);
            if eat0 {
                self.snakes[0].score = self.snakes[0].score.saturating_add(FRUIT_POINTS);
                self.snakes[0].apples = self.snakes[0].apples.saturating_add(1);
            } else {
                self.snakes[0].body.pop_back();
            }
        }
        if let Some(p1) = next1 {
            self.snakes[1].body.push_front(p1);
            if eat1 {
                self.snakes[1].score = self.snakes[1].score.saturating_add(FRUIT_POINTS);
                self.snakes[1].apples = self.snakes[1].apples.saturating_add(1);
            } else {
                self.snakes[1].body.pop_back();
            }
        }

        if self.snakes[0].score >= TARGET_SCORE {
            self.finish(Some(0), FinishReason::TargetScore);
            return;
        }
        if self.snakes[1].score >= TARGET_SCORE {
            self.finish(Some(1), FinishReason::TargetScore);
            return;
        }

        if eat0 || eat1 {
            if let Some(next_fruit) = self.spawn_next_fruit() {
                self.fruit = next_fruit;
            } else {
                let winner = match self.snakes[0].score.cmp(&self.snakes[1].score) {
                    std::cmp::Ordering::Greater => Some(0),
                    std::cmp::Ordering::Less => Some(1),
                    std::cmp::Ordering::Equal => None,
                };
                self.finish(winner, FinishReason::BoardFull);
            }
        }
    }

    /// Advances the duel simulation by one deterministic tick.
    pub fn step_simulation(&mut self) {
        if self.finished {
            return;
        }

        self.tick = self.tick.saturating_add(1);

        let dir0 = self.snakes[0].pop_next_direction();
        let dir1 = self.snakes[1].pop_next_direction();

        let Some(old_head0) = self.snakes[0].head() else {
            self.finish(Some(1), FinishReason::BodyCollision);
            return;
        };
        let Some(old_head1) = self.snakes[1].head() else {
            self.finish(Some(0), FinishReason::BodyCollision);
            return;
        };

        let next0 = self.step_point(old_head0, dir0);
        let next1 = self.step_point(old_head1, dir1);

        let wall0 = next0.is_none();
        let wall1 = next1.is_none();

        if let (Some(p0), Some(p1)) = (next0, next1)
            && (p0 == p1 || (p0 == old_head1 && p1 == old_head0))
        {
            self.resolve_head_to_head();
            return;
        }

        let eat0 = next0.is_some_and(|p| p == self.fruit);
        let eat1 = next1.is_some_and(|p| p == self.fruit);

        let body_hit0 = next0.is_some_and(|p| {
            self.snakes[0].body_contains(p, !eat0) || self.snakes[1].body_contains(p, !eat1)
        });
        let body_hit1 = next1.is_some_and(|p| {
            self.snakes[1].body_contains(p, !eat1) || self.snakes[0].body_contains(p, !eat0)
        });

        let dead0 = wall0 || body_hit0;
        let dead1 = wall1 || body_hit1;

        if dead0 || dead1 {
            if dead0 {
                self.snakes[0].alive = false;
            }
            if dead1 {
                self.snakes[1].alive = false;
            }
            match (dead0, dead1) {
                (true, true) => self.finish(None, FinishReason::DoubleCrash),
                (true, false) => self.finish(
                    Some(1),
                    if wall0 {
                        FinishReason::WallCollision
                    } else {
                        FinishReason::BodyCollision
                    },
                ),
                (false, true) => self.finish(
                    Some(0),
                    if wall1 {
                        FinishReason::WallCollision
                    } else {
                        FinishReason::BodyCollision
                    },
                ),
                (false, false) => {}
            }
            return;
        }

        self.advance_surviving_snakes(next0, next1, eat0, eat1);
    }
}

impl RoomHandler for SnakeDuelRoomHandler {
    fn game_slug(&self) -> &'static str {
        "snake-duel"
    }

    fn mode_id(&self) -> String {
        self.mode.as_mode_id().to_owned()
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

    fn on_match_start(&mut self, _player_count: usize, _player_names: &[String]) {
        self.last_tick_at = Some(Instant::now());
    }

    fn apply_action(&mut self, seat: u8, action: &Value) -> Result<(), String> {
        let seat_idx = usize::from(seat);
        if seat_idx >= self.snakes.len() {
            return Err("Invalid seat".to_owned());
        }
        if self.finished {
            return Err("Match already finished".to_owned());
        }

        let Some(action_type) = action.get("type").and_then(Value::as_str) else {
            return Err("Action must include string `type`".to_owned());
        };

        match action_type {
            "dir" => {
                let Some(dir_str) = action.get("dir").and_then(Value::as_str) else {
                    return Err("`dir` action requires string `dir` field".to_owned());
                };
                let Some(dir) = Direction::from_str(dir_str) else {
                    return Err("Invalid direction; expected up, down, left, or right".to_owned());
                };
                self.snakes[seat_idx].queue_direction(dir);
                Ok(())
            }
            "tick" => {
                let now = Instant::now();
                if let Some(last) = self.last_tick_at
                    && now.duration_since(last) < MIN_TICK_INTERVAL
                {
                    // Both clients drive ticks at ~140ms; silently ignore early duplicate ticks.
                    return Ok(());
                }
                self.last_tick_at = Some(now);
                self.step_simulation();
                Ok(())
            }
            _ => Err("Unknown action type; expected `dir` or `tick`".to_owned()),
        }
    }

    fn project_state(&self, viewer_seat: Option<u8>) -> Value {
        let snakes: Vec<Value> = self
            .snakes
            .iter()
            .map(|snake| {
                let body: Vec<Point> = snake.body.iter().copied().collect();
                json!({
                    "seat": snake.seat,
                    "body": body,
                    "dir": snake.dir,
                    "score": snake.score,
                    "apples": snake.apples,
                    "length": snake.body.len(),
                    "alive": snake.alive,
                })
            })
            .collect();

        json!({
            "mode": self.mode.as_mode_id(),
            "grid_size": GRID_SIZE,
            "target_score": TARGET_SCORE,
            "tick": self.tick,
            "fruit": self.fruit,
            "snakes": snakes,
            "status": if self.finished { "finished" } else { "playing" },
            "winner_seat": self.winner_seat,
            "finish_reason": self.finish_reason,
            "your_seat": viewer_seat,
        })
    }

    fn is_finished(&self) -> bool {
        self.finished
    }

    fn winner_seat(&self) -> Option<u8> {
        self.winner_seat
    }

    fn reset_for_rematch(&mut self) {
        let next_seed = self.rng.next_u64();
        *self = Self::new_with_rng(self.mode, SplitMix64::from_seed(next_seed));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_state_and_metadata_match_spec() {
        let handler = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 42);
        assert_eq!(handler.game_slug(), "snake-duel");
        assert_eq!(handler.mode_id(), "classic");
        assert_eq!(handler.min_players(), 2);
        assert_eq!(handler.max_players(), 2);
        assert!(handler.auto_start_when_full());
        assert!(!handler.is_finished());
        assert_eq!(handler.winner_seat(), None);
        assert_eq!(handler.snakes[0].body.len(), 3);
        assert_eq!(handler.snakes[1].body.len(), 3);
    }

    #[test]
    fn prevents_180_degree_reversal() {
        let mut handler = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 7);
        // Seat 0 starts heading Right; Left must be ignored.
        let res = handler.apply_action(0, &json!({ "type": "dir", "dir": "left" }));
        assert!(res.is_ok());
        handler.step_simulation();
        assert_eq!(handler.snakes[0].dir, Direction::Right);
        assert_eq!(handler.snakes[0].head(), Some(Point::new(5, 9)));
    }

    #[test]
    fn eating_shared_fruit_grows_snake_and_awards_10_points() {
        let mut handler = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 99);
        // Place fruit directly in front of P1.
        handler.fruit = Point::new(5, 9);
        handler.step_simulation();
        assert_eq!(handler.snakes[0].score, 10);
        assert_eq!(handler.snakes[0].body.len(), 4);
        assert_eq!(handler.snakes[1].score, 0);
        assert_eq!(handler.snakes[1].body.len(), 3);
        // New fruit must not overlap either snake.
        assert!(!handler.snakes[0].body_contains(handler.fruit, false));
        assert!(!handler.snakes[1].body_contains(handler.fruit, false));
    }

    #[test]
    fn wall_collision_kills_in_classic_but_wraps_in_wrap_mode() {
        let mut classic = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 11);
        classic.snakes[0].body =
            VecDeque::from([Point::new(0, 5), Point::new(1, 5), Point::new(2, 5)]);
        classic.snakes[0].dir = Direction::Left;
        classic.step_simulation();
        assert!(classic.is_finished());
        assert_eq!(classic.winner_seat(), Some(1));
        assert_eq!(classic.finish_reason, Some(FinishReason::WallCollision));

        let mut wrap = SnakeDuelRoomHandler::new_seeded(DuelMode::Wrap, 11);
        wrap.snakes[0].body =
            VecDeque::from([Point::new(0, 5), Point::new(1, 5), Point::new(2, 5)]);
        wrap.snakes[0].dir = Direction::Left;
        wrap.step_simulation();
        assert!(!wrap.is_finished());
        assert_eq!(wrap.snakes[0].head(), Some(Point::new(GRID_SIZE - 1, 5)));
    }

    #[test]
    fn head_to_head_awards_longer_snake_or_draw_when_equal() {
        // Equal length -> draw
        let mut draw_game = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 5);
        draw_game.snakes[0].body =
            VecDeque::from([Point::new(8, 10), Point::new(7, 10), Point::new(6, 10)]);
        draw_game.snakes[0].dir = Direction::Right;
        draw_game.snakes[1].body =
            VecDeque::from([Point::new(10, 10), Point::new(11, 10), Point::new(12, 10)]);
        draw_game.snakes[1].dir = Direction::Left;
        draw_game.step_simulation();
        assert!(draw_game.is_finished());
        assert_eq!(draw_game.winner_seat(), None);
        assert_eq!(draw_game.finish_reason, Some(FinishReason::HeadToHead));

        // Longer P1 -> P1 wins
        let mut win_game = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 5);
        win_game.snakes[0].body = VecDeque::from([
            Point::new(8, 10),
            Point::new(7, 10),
            Point::new(6, 10),
            Point::new(5, 10),
        ]);
        win_game.snakes[0].dir = Direction::Right;
        win_game.snakes[1].body =
            VecDeque::from([Point::new(10, 10), Point::new(11, 10), Point::new(12, 10)]);
        win_game.snakes[1].dir = Direction::Left;
        win_game.step_simulation();
        assert!(win_game.is_finished());
        assert_eq!(win_game.winner_seat(), Some(0));
        assert_eq!(win_game.finish_reason, Some(FinishReason::HeadToHead));
    }

    #[test]
    fn reaching_target_score_wins_immediately() {
        let mut handler = SnakeDuelRoomHandler::new_seeded(DuelMode::Classic, 12);
        handler.snakes[1].score = TARGET_SCORE - FRUIT_POINTS;
        handler.fruit = Point::new(14, 10);
        handler.step_simulation();
        assert!(handler.is_finished());
        assert_eq!(handler.winner_seat(), Some(1));
        assert_eq!(handler.finish_reason, Some(FinishReason::TargetScore));
    }

    #[test]
    fn rematch_resets_arena_and_scores() {
        let mut handler = SnakeDuelRoomHandler::new_seeded(DuelMode::Wrap, 33);
        handler.snakes[0].score = 150;
        handler.finish(Some(0), FinishReason::TargetScore);
        handler.reset_for_rematch();
        assert!(!handler.is_finished());
        assert_eq!(handler.winner_seat(), None);
        assert_eq!(handler.mode_id(), "wrap");
        assert_eq!(handler.snakes[0].score, 0);
        assert_eq!(handler.tick, 0);
    }
}
