//! Deterministic Tic-Tac-Toe (3×3) and Gomoku (15×15) game engine with built-in AI.
//!
//! Used both on the server (for authoritative `PvP` rooms and ranked AI) and in the browser
//! via WebAssembly (`--features wasm`).

use game_core::DeterministicRng;
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[cfg(feature = "wasm")]
use wasm_bindgen::prelude::*;

/// Supported board variants.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BoardMode {
    Classic3x3,
    Medium9x9,
    Gomoku15x15,
}

impl BoardMode {
    /// Parses a manifest mode ID string into a [`BoardMode`].
    pub fn from_mode_id(mode_id: &str) -> Self {
        match mode_id {
            "medium_9x9" | "9x9" => Self::Medium9x9,
            "gomoku_15x15" | "gomoku" | "15x15" => Self::Gomoku15x15,
            _ => Self::Classic3x3,
        }
    }

    /// Returns the canonical manifest mode ID.
    pub const fn as_mode_id(self) -> &'static str {
        match self {
            Self::Classic3x3 => "classic_3x3",
            Self::Medium9x9 => "medium_9x9",
            Self::Gomoku15x15 => "gomoku_15x15",
        }
    }

    /// Side length of the square board.
    pub const fn board_size(self) -> usize {
        match self {
            Self::Classic3x3 => 3,
            Self::Medium9x9 => 9,
            Self::Gomoku15x15 => 15,
        }
    }

    /// Number of contiguous marks required to win.
    pub const fn win_length(self) -> usize {
        match self {
            Self::Classic3x3 => 3,
            Self::Medium9x9 => 4,
            Self::Gomoku15x15 => 5,
        }
    }
}

/// Player mark on the board.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Mark {
    X,
    O,
}

impl Mark {
    /// Returns the opposing mark.
    #[must_use]
    pub const fn opponent(self) -> Self {
        match self {
            Self::X => Self::O,
            Self::O => Self::X,
        }
    }
}

/// Bot difficulty level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiDifficulty {
    Easy,
    Medium,
    Hard,
}

impl AiDifficulty {
    /// Parses a string into an [`AiDifficulty`].
    pub fn parse(value: &str) -> Self {
        match value {
            "easy" => Self::Easy,
            "hard" => Self::Hard,
            _ => Self::Medium,
        }
    }
}

/// Current lifecycle status of a match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GameStatus {
    InProgress,
    Won { winner: Mark, line: Vec<usize> },
    Draw,
}

/// Move validation error.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum MoveError {
    #[error("match is already finished")]
    GameFinished,
    #[error("cell ({row}, {col}) is out of bounds for board size {size}")]
    OutOfBounds { row: usize, col: usize, size: usize },
    #[error("cell ({row}, {col}) is already occupied")]
    CellOccupied { row: usize, col: usize },
}

/// Serializable board snapshot shared with clients and room broadcasts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TicTacToeSnapshot {
    pub mode: BoardMode,
    pub size: usize,
    pub win_length: usize,
    pub board: Vec<Option<Mark>>,
    pub turn: Mark,
    pub status: GameStatus,
    pub move_count: usize,
    pub last_move: Option<usize>,
}

/// Authoritative game state for 3×3 Tic-Tac-Toe and 15×15 Gomoku.
#[derive(Debug, Clone)]
pub struct TicTacToeState {
    mode: BoardMode,
    size: usize,
    win_length: usize,
    board: Vec<Option<Mark>>,
    turn: Mark,
    status: GameStatus,
    move_count: usize,
    last_move: Option<usize>,
}

impl TicTacToeState {
    /// Creates a fresh empty board for the requested [`BoardMode`].
    pub fn new(mode: BoardMode) -> Self {
        let size = mode.board_size();
        let win_length = mode.win_length();
        Self {
            mode,
            size,
            win_length,
            board: vec![None; size * size],
            turn: Mark::X,
            status: GameStatus::InProgress,
            move_count: 0,
            last_move: None,
        }
    }

    /// Returns the board mode.
    pub const fn mode(&self) -> BoardMode {
        self.mode
    }

    /// Returns the side length of the board.
    pub const fn size(&self) -> usize {
        self.size
    }

    /// Returns the mark whose turn it currently is.
    pub const fn turn(&self) -> Mark {
        self.turn
    }

    /// Returns the current [`GameStatus`].
    pub const fn status(&self) -> &GameStatus {
        &self.status
    }

    /// Returns the number of moves played so far.
    pub const fn move_count(&self) -> usize {
        self.move_count
    }

    /// Returns the flat index of the most recent move, if any.
    pub const fn last_move(&self) -> Option<usize> {
        self.last_move
    }

    /// Returns a slice of the flat board cells.
    pub fn board(&self) -> &[Option<Mark>] {
        &self.board
    }

    /// Places the current player's mark at `(row, col)`.
    pub fn place_mark(&mut self, row: usize, col: usize) -> Result<TicTacToeSnapshot, MoveError> {
        if self.status != GameStatus::InProgress {
            return Err(MoveError::GameFinished);
        }
        if row >= self.size || col >= self.size {
            return Err(MoveError::OutOfBounds {
                row,
                col,
                size: self.size,
            });
        }
        let idx = row * self.size + col;
        let Some(slot) = self.board.get_mut(idx) else {
            return Err(MoveError::OutOfBounds {
                row,
                col,
                size: self.size,
            });
        };
        if slot.is_some() {
            return Err(MoveError::CellOccupied { row, col });
        }

        let current = self.turn;
        *slot = Some(current);
        self.move_count += 1;
        self.last_move = Some(idx);

        if let Some(line) = self.find_winning_line(row, col, current) {
            self.status = GameStatus::Won {
                winner: current,
                line,
            };
        } else if self.move_count >= self.board.len() {
            self.status = GameStatus::Draw;
        } else {
            self.turn = current.opponent();
        }

        Ok(self.snapshot())
    }

    /// Places a mark by flat cell index (`row * size + col`).
    pub fn place_index(&mut self, idx: usize) -> Result<TicTacToeSnapshot, MoveError> {
        let row = idx / self.size;
        let col = idx % self.size;
        self.place_mark(row, col)
    }

    /// Returns all currently empty cell indices.
    pub fn valid_moves(&self) -> Vec<usize> {
        if self.status != GameStatus::InProgress {
            return Vec::new();
        }
        self.board
            .iter()
            .enumerate()
            .filter_map(|(idx, cell)| cell.is_none().then_some(idx))
            .collect()
    }

    /// Produces a serializable [`TicTacToeSnapshot`].
    pub fn snapshot(&self) -> TicTacToeSnapshot {
        TicTacToeSnapshot {
            mode: self.mode,
            size: self.size,
            win_length: self.win_length,
            board: self.board.clone(),
            turn: self.turn,
            status: self.status.clone(),
            move_count: self.move_count,
            last_move: self.last_move,
        }
    }

    /// Chooses a deterministic AI move `(row, col)` for the current turn.
    pub fn choose_ai_move(&self, difficulty: AiDifficulty, seed: &str) -> Option<(usize, usize)> {
        if self.status != GameStatus::InProgress {
            return None;
        }
        let mut rng = DeterministicRng::from_seed_str(seed);
        let idx = match self.mode {
            BoardMode::Classic3x3 => self.choose_3x3_move(difficulty, &mut rng)?,
            BoardMode::Medium9x9 | BoardMode::Gomoku15x15 => {
                self.choose_gomoku_move(difficulty, &mut rng)?
            }
        };
        Some((idx / self.size, idx % self.size))
    }

    /// Replays a sequence of flat cell indices from a fresh board.
    pub fn replay_indices(
        mode: BoardMode,
        indices: &[usize],
    ) -> Result<TicTacToeSnapshot, MoveError> {
        let mut state = Self::new(mode);
        for &idx in indices {
            state.place_index(idx)?;
        }
        Ok(state.snapshot())
    }

    fn find_winning_line(&self, row: usize, col: usize, mark: Mark) -> Option<Vec<usize>> {
        const DIRECTIONS: [(isize, isize); 4] = [(0, 1), (1, 0), (1, 1), (1, -1)];
        let size_i = isize::try_from(self.size).ok()?;
        let row_i = isize::try_from(row).ok()?;
        let col_i = isize::try_from(col).ok()?;

        for (dr, dc) in DIRECTIONS {
            let mut cells = vec![row * self.size + col];

            for step in 1..self.win_length {
                let step_i = isize::try_from(step).ok()?;
                let nr = row_i + dr * step_i;
                let nc = col_i + dc * step_i;
                if nr < 0 || nc < 0 || nr >= size_i || nc >= size_i {
                    break;
                }
                let ur = usize::try_from(nr).ok()?;
                let uc = usize::try_from(nc).ok()?;
                let idx = ur * self.size + uc;
                if self.board.get(idx).copied().flatten() == Some(mark) {
                    cells.push(idx);
                } else {
                    break;
                }
            }

            for step in 1..self.win_length {
                let step_i = isize::try_from(step).ok()?;
                let nr = row_i - dr * step_i;
                let nc = col_i - dc * step_i;
                if nr < 0 || nc < 0 || nr >= size_i || nc >= size_i {
                    break;
                }
                let ur = usize::try_from(nr).ok()?;
                let uc = usize::try_from(nc).ok()?;
                let idx = ur * self.size + uc;
                if self.board.get(idx).copied().flatten() == Some(mark) {
                    cells.push(idx);
                } else {
                    break;
                }
            }

            if cells.len() >= self.win_length {
                cells.sort_unstable();
                cells.truncate(self.win_length);
                return Some(cells);
            }
        }
        None
    }

    fn choose_3x3_move(
        &self,
        difficulty: AiDifficulty,
        rng: &mut DeterministicRng,
    ) -> Option<usize> {
        let valid = self.valid_moves();
        if valid.is_empty() {
            return None;
        }
        let me = self.turn;
        let opp = me.opponent();

        match difficulty {
            AiDifficulty::Easy => {
                if rng.next_u32() % 10 < 4
                    && let Some(win) = self.find_immediate_win(&valid, me)
                {
                    return Some(win);
                }
                let pick = pick_index(rng, valid.len());
                valid.get(pick).copied()
            }
            AiDifficulty::Medium => {
                if let Some(win) = self.find_immediate_win(&valid, me) {
                    return Some(win);
                }
                if let Some(block) = self.find_immediate_win(&valid, opp) {
                    return Some(block);
                }
                if valid.contains(&4) {
                    return Some(4);
                }
                let corners: Vec<usize> = [0, 2, 6, 8]
                    .into_iter()
                    .filter(|c| valid.contains(c))
                    .collect();
                if !corners.is_empty() {
                    let pick = pick_index(rng, corners.len());
                    return corners.get(pick).copied();
                }
                let pick = pick_index(rng, valid.len());
                valid.get(pick).copied()
            }
            AiDifficulty::Hard => {
                if self.move_count == 0 {
                    return Some(4);
                }
                let mut board = [None; 9];
                for (dst, src) in board.iter_mut().zip(self.board.iter()) {
                    *dst = *src;
                }
                let mut best_score = i32::MIN;
                let mut best_moves = Vec::new();
                for &idx in &valid {
                    if let Some(slot) = board.get_mut(idx) {
                        *slot = Some(me);
                    } else {
                        continue;
                    }
                    let score = minimax_3x3(&mut board, opp, me, 1, i32::MIN, i32::MAX);
                    if let Some(slot) = board.get_mut(idx) {
                        *slot = None;
                    }
                    if score > best_score {
                        best_score = score;
                        best_moves.clear();
                        best_moves.push(idx);
                    } else if score == best_score {
                        best_moves.push(idx);
                    }
                }
                if best_moves.is_empty() {
                    return valid.first().copied();
                }
                let pick = pick_index(rng, best_moves.len());
                best_moves.get(pick).copied()
            }
        }
    }

    fn find_immediate_win(&self, candidates: &[usize], mark: Mark) -> Option<usize> {
        let mut probe = self.clone();
        for &idx in candidates {
            if let Some(slot) = probe.board.get_mut(idx) {
                *slot = Some(mark);
            } else {
                continue;
            }
            let row = idx / self.size;
            let col = idx % self.size;
            let won = probe.find_winning_line(row, col, mark).is_some();
            if let Some(slot) = probe.board.get_mut(idx) {
                *slot = None;
            }
            if won {
                return Some(idx);
            }
        }
        None
    }

    fn choose_gomoku_move(
        &self,
        difficulty: AiDifficulty,
        rng: &mut DeterministicRng,
    ) -> Option<usize> {
        let center = (self.size / 2) * self.size + (self.size / 2);
        if self.move_count == 0 {
            return Some(center);
        }

        let candidates = self.gomoku_candidates();
        if candidates.is_empty() {
            return self.valid_moves().first().copied();
        }

        let me = self.turn;
        let opp = me.opponent();

        // Always take an immediate 5-in-a-row win.
        if let Some(win) = self.find_immediate_win(&candidates, me) {
            return Some(win);
        }
        // Always block an opponent's immediate 5-in-a-row on Medium/Hard.
        if difficulty != AiDifficulty::Easy
            && let Some(block) = self.find_immediate_win(&candidates, opp)
        {
            return Some(block);
        }

        let defense_weight: i64 = match difficulty {
            AiDifficulty::Easy => 7,
            AiDifficulty::Medium => 10,
            AiDifficulty::Hard => 11,
        };

        let mut scored: Vec<(usize, i64)> = candidates
            .into_iter()
            .map(|idx| {
                let row = idx / self.size;
                let col = idx % self.size;
                let attack = self.score_gomoku_cell(row, col, me);
                let defend = self.score_gomoku_cell(row, col, opp);
                let dist = i64::try_from(row.abs_diff(self.size / 2) + col.abs_diff(self.size / 2))
                    .unwrap_or(14);
                let center_bias = 14 - dist;
                let total = attack * 10 + defend * defense_weight + center_bias;
                (idx, total)
            })
            .collect();

        scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

        let pool_size = match difficulty {
            AiDifficulty::Easy => scored.len().min(6),
            AiDifficulty::Medium => scored.len().min(3),
            AiDifficulty::Hard => {
                let top_score = scored.first().map_or(0, |(_, s)| *s);
                scored
                    .iter()
                    .take_while(|(_, s)| *s >= top_score.saturating_sub(40))
                    .count()
                    .clamp(1, 3)
            }
        };

        let pick = pick_index(rng, pool_size);
        scored.get(pick).map(|(idx, _)| *idx)
    }

    fn gomoku_candidates(&self) -> Vec<usize> {
        let mut seen = vec![false; self.board.len()];
        let mut candidates = Vec::new();
        let size_i = isize::try_from(self.size).unwrap_or(15);

        for (idx, cell) in self.board.iter().enumerate() {
            if cell.is_none() {
                continue;
            }
            let r = isize::try_from(idx / self.size).unwrap_or(0);
            let c = isize::try_from(idx % self.size).unwrap_or(0);
            for dr in -2..=2 {
                for dc in -2..=2 {
                    let nr = r + dr;
                    let nc = c + dc;
                    if nr < 0 || nc < 0 || nr >= size_i || nc >= size_i {
                        continue;
                    }
                    let Ok(ur) = usize::try_from(nr) else {
                        continue;
                    };
                    let Ok(uc) = usize::try_from(nc) else {
                        continue;
                    };
                    let n_idx = ur * self.size + uc;
                    if self.board.get(n_idx).copied().flatten().is_none()
                        && let Some(flag) = seen.get_mut(n_idx)
                        && !*flag
                    {
                        *flag = true;
                        candidates.push(n_idx);
                    }
                }
            }
        }
        candidates
    }

    fn score_gomoku_cell(&self, row: usize, col: usize, mark: Mark) -> i64 {
        const DIRECTIONS: [(isize, isize); 4] = [(0, 1), (1, 0), (1, 1), (1, -1)];
        let size_i = isize::try_from(self.size).unwrap_or(15);
        let row_i = isize::try_from(row).unwrap_or(0);
        let col_i = isize::try_from(col).unwrap_or(0);

        let mut total_score = 0_i64;
        let mut open_threes = 0_u32;

        for (dr, dc) in DIRECTIONS {
            let mut count = 1_u32;
            let mut open_ends = 0_u32;

            for dir in [1_isize, -1_isize] {
                let mut step = 1_isize;
                loop {
                    let nr = row_i + dr * dir * step;
                    let nc = col_i + dc * dir * step;
                    if nr < 0 || nc < 0 || nr >= size_i || nc >= size_i {
                        break;
                    }
                    let (Ok(ur), Ok(uc)) = (usize::try_from(nr), usize::try_from(nc)) else {
                        break;
                    };
                    match self.board.get(ur * self.size + uc).copied().flatten() {
                        Some(m) if m == mark => {
                            count += 1;
                            step += 1;
                        }
                        None => {
                            open_ends += 1;
                            break;
                        }
                        Some(_) => break,
                    }
                }
            }

            let win_len = u32::try_from(self.win_length).unwrap_or(5);
            if count >= win_len {
                total_score += 100_000;
            } else if count + 1 == win_len && open_ends == 2 {
                total_score += 15_000;
            } else if count + 1 == win_len && open_ends == 1 {
                total_score += 3_200;
            } else if count + 2 == win_len && open_ends == 2 {
                open_threes += 1;
                total_score += 2_200;
            } else if count + 2 == win_len && open_ends == 1 {
                total_score += 320;
            } else if count == 2 && open_ends == 2 {
                total_score += 180;
            } else if count == 2 && open_ends == 1 {
                total_score += 35;
            }
        }

        if open_threes >= 2 {
            total_score += 6_000;
        }
        total_score
    }
}

fn pick_index(rng: &mut DeterministicRng, len: usize) -> usize {
    if len <= 1 {
        return 0;
    }
    let Ok(len_u32) = u32::try_from(len) else {
        return 0;
    };
    usize::try_from(rng.next_u32() % len_u32).unwrap_or(0)
}

fn winner_3x3(board: &[Option<Mark>; 9]) -> Option<Mark> {
    const LINES: [[usize; 3]; 8] = [
        [0, 1, 2],
        [3, 4, 5],
        [6, 7, 8],
        [0, 3, 6],
        [1, 4, 7],
        [2, 5, 8],
        [0, 4, 8],
        [2, 4, 6],
    ];
    for [a, b, c] in LINES {
        if let (Some(ma), Some(mb), Some(mc)) = (board[a], board[b], board[c])
            && ma == mb
            && mb == mc
        {
            return Some(ma);
        }
    }
    None
}

fn minimax_3x3(
    board: &mut [Option<Mark>; 9],
    current: Mark,
    maximizing_for: Mark,
    depth: i32,
    mut alpha: i32,
    mut beta: i32,
) -> i32 {
    if let Some(winner) = winner_3x3(board) {
        return if winner == maximizing_for {
            20 - depth
        } else {
            depth - 20
        };
    }
    if board.iter().all(Option::is_some) {
        return 0;
    }

    let is_max = current == maximizing_for;
    let mut best = if is_max { i32::MIN } else { i32::MAX };

    for idx in 0..9 {
        if board[idx].is_some() {
            continue;
        }
        board[idx] = Some(current);
        let score = minimax_3x3(
            board,
            current.opponent(),
            maximizing_for,
            depth + 1,
            alpha,
            beta,
        );
        board[idx] = None;

        if is_max {
            if score > best {
                best = score;
            }
            if best > alpha {
                alpha = best;
            }
        } else {
            if score < best {
                best = score;
            }
            if best < beta {
                beta = best;
            }
        }
        if beta <= alpha {
            break;
        }
    }
    best
}

/// WebAssembly binding wrapper for [`TicTacToeState`].
#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub struct WasmTicTacToeEngine {
    state: TicTacToeState,
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
impl WasmTicTacToeEngine {
    /// Creates a new engine for `"classic_3x3"` or `"gomoku_15x15"`.
    #[wasm_bindgen(constructor)]
    pub fn new(mode_id: &str) -> Self {
        Self {
            state: TicTacToeState::new(BoardMode::from_mode_id(mode_id)),
        }
    }

    /// Resets the board for the given mode ID.
    pub fn reset(&mut self, mode_id: &str) {
        self.state = TicTacToeState::new(BoardMode::from_mode_id(mode_id));
    }

    /// Places the active mark at `(row, col)`. Returns `true` if the move succeeded.
    pub fn place_mark(&mut self, row: usize, col: usize) -> bool {
        self.state.place_mark(row, col).is_ok()
    }

    /// Computes and returns the flat cell index for an AI move, or `-1` if no move is available.
    pub fn choose_ai_index(&self, difficulty: &str, seed: &str) -> i32 {
        let diff = AiDifficulty::parse(difficulty);
        match self.state.choose_ai_move(diff, seed) {
            Some((r, c)) => i32::try_from(r * self.state.size() + c).unwrap_or(-1),
            None => -1,
        }
    }

    /// Returns the current [`TicTacToeSnapshot`] serialized as JSON.
    pub fn snapshot_json(&self) -> String {
        serde_json::to_string(&self.state.snapshot()).unwrap_or_else(|_| "{}".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classic_3x3_detects_win_and_blocks_further_moves() {
        let mut game = TicTacToeState::new(BoardMode::Classic3x3);
        assert!(game.place_mark(0, 0).is_ok()); // X
        assert!(game.place_mark(1, 0).is_ok()); // O
        assert!(game.place_mark(0, 1).is_ok()); // X
        assert!(game.place_mark(1, 1).is_ok()); // O
        let snap = game.place_mark(0, 2);
        assert!(snap.is_ok());
        assert_eq!(
            game.status(),
            &GameStatus::Won {
                winner: Mark::X,
                line: vec![0, 1, 2],
            }
        );
        assert_eq!(game.place_mark(2, 2), Err(MoveError::GameFinished));
    }

    #[test]
    fn classic_3x3_hard_ai_is_unbeatable_against_hard_ai() {
        let mut game = TicTacToeState::new(BoardMode::Classic3x3);
        let mut step = 0_u32;
        while *game.status() == GameStatus::InProgress {
            let mv = game.choose_ai_move(AiDifficulty::Hard, &format!("ttt-seed-{step}"));
            assert!(mv.is_some());
            if let Some((r, c)) = mv {
                assert!(game.place_mark(r, c).is_ok());
            }
            step += 1;
        }
        assert_eq!(game.status(), &GameStatus::Draw);
    }

    #[test]
    fn gomoku_15x15_detects_diagonal_five_in_a_row() {
        let mut game = TicTacToeState::new(BoardMode::Gomoku15x15);
        for offset in 0..4 {
            assert!(game.place_mark(3 + offset, 3 + offset).is_ok()); // X
            assert!(game.place_mark(0, offset).is_ok()); // O
        }
        assert!(game.place_mark(7, 7).is_ok()); // X completes 5-in-a-row
        match game.status() {
            GameStatus::Won { winner, line } => {
                assert_eq!(*winner, Mark::X);
                assert_eq!(line.len(), 5);
            }
            other => assert_eq!(other, &GameStatus::Draw, "expected X win on diagonal"),
        }
    }

    #[test]
    fn gomoku_ai_blocks_immediate_opponent_five() {
        let mut game = TicTacToeState::new(BoardMode::Gomoku15x15);
        // X builds 4 in a row at row 7, cols 5..=8; O plays elsewhere.
        for i in 0..4 {
            assert!(game.place_mark(7, 5 + i).is_ok()); // X
            if i < 3 {
                assert!(game.place_mark(0, i).is_ok()); // O
            }
        }
        // Now it is O's turn and X threatens (7, 4) and (7, 9).
        let mv = game.choose_ai_move(AiDifficulty::Hard, "gomoku-block");
        assert!(mv == Some((7, 4)) || mv == Some((7, 9)));
    }

    #[test]
    fn replay_indices_reconstructs_exact_snapshot() {
        let snap = TicTacToeState::replay_indices(BoardMode::Classic3x3, &[4, 0, 2, 6, 8, 1, 7]);
        assert!(snap.is_ok());
        if let Ok(s) = snap {
            assert_eq!(s.move_count, 7);
            assert_eq!(s.last_move, Some(7));
        }
    }
}
