export type BoardMode = 'classic_3x3' | 'medium_9x9' | 'gomoku_15x15';
export type Mark = 'X' | 'O';
export type AiDifficulty = 'easy' | 'medium' | 'hard';

export type GameStatus =
  | { readonly kind: 'in_progress' }
  | { readonly kind: 'won'; readonly winner: Mark; readonly line: readonly number[] }
  | { readonly kind: 'draw' };

export interface TicTacToeSnapshot {
  readonly mode: BoardMode;
  readonly size: number;
  readonly winLength: number;
  readonly board: readonly (Mark | null)[];
  readonly turn: Mark;
  readonly status: GameStatus;
  readonly moveCount: number;
  readonly lastMove: number | null;
}

export function normalizeBoardMode(modeId: string | undefined): BoardMode {
  if (modeId === 'medium_9x9' || modeId === '9x9') return 'medium_9x9';
  if (modeId === 'gomoku_15x15' || modeId === 'gomoku' || modeId === '15x15') return 'gomoku_15x15';
  return 'classic_3x3';
}

export function boardSizeForMode(mode: BoardMode): number {
  if (mode === 'gomoku_15x15') return 15;
  if (mode === 'medium_9x9') return 9;
  return 3;
}

export function winLengthForMode(mode: BoardMode): number {
  if (mode === 'gomoku_15x15') return 5;
  if (mode === 'medium_9x9') return 4;
  return 3;
}

export function opponentMark(mark: Mark): Mark {
  return mark === 'X' ? 'O' : 'X';
}

export function createInitialSnapshot(mode: BoardMode): TicTacToeSnapshot {
  const size = boardSizeForMode(mode);
  return {
    mode,
    size,
    winLength: winLengthForMode(mode),
    board: Array<Mark | null>(size * size).fill(null),
    turn: 'X',
    status: { kind: 'in_progress' },
    moveCount: 0,
    lastMove: null,
  };
}

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

function findWinningLine(
  board: readonly (Mark | null)[],
  size: number,
  winLength: number,
  row: number,
  col: number,
  mark: Mark,
): number[] | null {
  for (const [dr, dc] of DIRECTIONS) {
    const cells: number[] = [row * size + col];

    for (let step = 1; step < winLength; step += 1) {
      const nr = row + dr * step;
      const nc = col + dc * step;
      if (nr < 0 || nc < 0 || nr >= size || nc >= size) break;
      const idx = nr * size + nc;
      if (board[idx] === mark) {
        cells.push(idx);
      } else {
        break;
      }
    }

    for (let step = 1; step < winLength; step += 1) {
      const nr = row - dr * step;
      const nc = col - dc * step;
      if (nr < 0 || nc < 0 || nr >= size || nc >= size) break;
      const idx = nr * size + nc;
      if (board[idx] === mark) {
        cells.push(idx);
      } else {
        break;
      }
    }

    if (cells.length >= winLength) {
      cells.sort((a, b) => a - b);
      return cells.slice(0, winLength);
    }
  }
  return null;
}

export function applyMove(snapshot: TicTacToeSnapshot, index: number): TicTacToeSnapshot | null {
  if (snapshot.status.kind !== 'in_progress') return null;
  if (index < 0 || index >= snapshot.board.length) return null;
  if (snapshot.board[index] !== null) return null;

  const nextBoard = snapshot.board.slice();
  const current = snapshot.turn;
  nextBoard[index] = current;
  const moveCount = snapshot.moveCount + 1;
  const row = Math.floor(index / snapshot.size);
  const col = index % snapshot.size;

  const winLine = findWinningLine(nextBoard, snapshot.size, snapshot.winLength, row, col, current);
  let status: GameStatus;
  let nextTurn: Mark = current;

  if (winLine) {
    status = { kind: 'won', winner: current, line: winLine };
  } else if (moveCount >= nextBoard.length) {
    status = { kind: 'draw' };
  } else {
    status = { kind: 'in_progress' };
    nextTurn = opponentMark(current);
  }

  return {
    ...snapshot,
    board: nextBoard,
    turn: nextTurn,
    status,
    moveCount,
    lastMove: index,
  };
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function findImmediateWin(
  board: readonly (Mark | null)[],
  size: number,
  winLength: number,
  candidates: readonly number[],
  mark: Mark,
): number | null {
  const probe = board.slice();
  for (const idx of candidates) {
    probe[idx] = mark;
    const row = Math.floor(idx / size);
    const col = idx % size;
    const won = findWinningLine(probe, size, winLength, row, col, mark) !== null;
    probe[idx] = null;
    if (won) return idx;
  }
  return null;
}

const LINES_3X3: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function winner3x3(board: readonly (Mark | null)[]): Mark | null {
  for (const [a, b, c] of LINES_3X3) {
    const ma = board[a] ?? null;
    if (ma !== null && ma === (board[b] ?? null) && ma === (board[c] ?? null)) {
      return ma;
    }
  }
  return null;
}

function minimax3x3(
  board: (Mark | null)[],
  current: Mark,
  maxFor: Mark,
  depth: number,
  alpha: number,
  beta: number,
): number {
  const winner = winner3x3(board);
  if (winner !== null) {
    return winner === maxFor ? 20 - depth : depth - 20;
  }
  let hasEmpty = false;
  for (let i = 0; i < 9; i += 1) {
    if (board[i] === null) {
      hasEmpty = true;
      break;
    }
  }
  if (!hasEmpty) return 0;

  const isMax = current === maxFor;
  let best = isMax ? -Infinity : Infinity;
  let a = alpha;
  let b = beta;

  for (let i = 0; i < 9; i += 1) {
    if (board[i] !== null) continue;
    board[i] = current;
    const score = minimax3x3(board, opponentMark(current), maxFor, depth + 1, a, b);
    board[i] = null;

    if (isMax) {
      if (score > best) best = score;
      if (best > a) a = best;
    } else {
      if (score < best) best = score;
      if (best < b) b = best;
    }
    if (b <= a) break;
  }
  return best;
}

function scoreGomokuCell(
  board: readonly (Mark | null)[],
  size: number,
  winLength: number,
  row: number,
  col: number,
  mark: Mark,
): number {
  let total = 0;
  let openThrees = 0;

  for (const [dr, dc] of DIRECTIONS) {
    let count = 1;
    let openEnds = 0;

    for (const dir of [1, -1] as const) {
      let step = 1;
      while (true) {
        const nr = row + dr * dir * step;
        const nc = col + dc * dir * step;
        if (nr < 0 || nc < 0 || nr >= size || nc >= size) break;
        const cell = board[nr * size + nc];
        if (cell === mark) {
          count += 1;
          step += 1;
        } else if (cell === null) {
          openEnds += 1;
          break;
        } else {
          break;
        }
      }
    }

    if (count >= winLength) {
      total += 100000;
    } else if (count + 1 === winLength && openEnds === 2) {
      total += 15000;
    } else if (count + 1 === winLength && openEnds === 1) {
      total += 3200;
    } else if (count + 2 === winLength && openEnds === 2) {
      openThrees += 1;
      total += 2200;
    } else if (count + 2 === winLength && openEnds === 1) {
      total += 320;
    } else if (count === 2 && openEnds === 2) {
      total += 180;
    } else if (count === 2 && openEnds === 1) {
      total += 35;
    }
  }

  if (openThrees >= 2) {
    total += 6000;
  }
  return total;
}

function gomokuCandidates(board: readonly (Mark | null)[], size: number): number[] {
  const seen = new Uint8Array(board.length);
  const candidates: number[] = [];

  for (let idx = 0; idx < board.length; idx += 1) {
    if (board[idx] === null) continue;
    const r = Math.floor(idx / size);
    const c = idx % size;
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
        const nIdx = nr * size + nc;
        if (board[nIdx] === null && seen[nIdx] === 0) {
          seen[nIdx] = 1;
          candidates.push(nIdx);
        }
      }
    }
  }
  return candidates;
}

export function chooseAiMove(
  snapshot: TicTacToeSnapshot,
  difficulty: AiDifficulty,
  seed: string,
): number | null {
  if (snapshot.status.kind !== 'in_progress') return null;

  const rng = createRng(`${seed}:${snapshot.moveCount}`);
  const me = snapshot.turn;
  const opp = opponentMark(me);

  if (snapshot.mode === 'classic_3x3') {
    const valid: number[] = [];
    for (let i = 0; i < snapshot.board.length; i += 1) {
      if (snapshot.board[i] === null) valid.push(i);
    }
    if (valid.length === 0) return null;

    if (difficulty === 'easy') {
      if (rng() < 0.4) {
        const win = findImmediateWin(snapshot.board, 3, 3, valid, me);
        if (win !== null) return win;
      }
      return valid[Math.floor(rng() * valid.length)] ?? valid[0] ?? null;
    }

    if (difficulty === 'medium') {
      const win = findImmediateWin(snapshot.board, 3, 3, valid, me);
      if (win !== null) return win;
      const block = findImmediateWin(snapshot.board, 3, 3, valid, opp);
      if (block !== null) return block;
      if (valid.includes(4)) return 4;
      const corners = [0, 2, 6, 8].filter((c) => valid.includes(c));
      if (corners.length > 0) {
        return corners[Math.floor(rng() * corners.length)] ?? corners[0] ?? null;
      }
      return valid[Math.floor(rng() * valid.length)] ?? valid[0] ?? null;
    }

    if (snapshot.moveCount === 0) return 4;
    const board = snapshot.board.slice();
    let bestScore = -Infinity;
    let bestMoves: number[] = [];
    for (const idx of valid) {
      board[idx] = me;
      const score = minimax3x3(board, opp, me, 1, -Infinity, Infinity);
      board[idx] = null;
      if (score > bestScore) {
        bestScore = score;
        bestMoves = [idx];
      } else if (score === bestScore) {
        bestMoves.push(idx);
      }
    }
    return bestMoves[Math.floor(rng() * bestMoves.length)] ?? valid[0] ?? null;
  }

  // Gomoku 15x15
  const center = Math.floor(snapshot.size / 2) * snapshot.size + Math.floor(snapshot.size / 2);
  if (snapshot.moveCount === 0) return center;

  const candidates = gomokuCandidates(snapshot.board, snapshot.size);
  if (candidates.length === 0) {
    const firstEmpty = snapshot.board.indexOf(null);
    return firstEmpty >= 0 ? firstEmpty : null;
  }

  const win = findImmediateWin(snapshot.board, snapshot.size, snapshot.winLength, candidates, me);
  if (win !== null) return win;

  if (difficulty !== 'easy') {
    const block = findImmediateWin(
      snapshot.board,
      snapshot.size,
      snapshot.winLength,
      candidates,
      opp,
    );
    if (block !== null) return block;
  }

  const defenseWeight = difficulty === 'easy' ? 7 : difficulty === 'medium' ? 10 : 11;
  const half = Math.floor(snapshot.size / 2);

  const scored = candidates.map((idx) => {
    const row = Math.floor(idx / snapshot.size);
    const col = idx % snapshot.size;
    const attack = scoreGomokuCell(snapshot.board, snapshot.size, snapshot.winLength, row, col, me);
    const defend = scoreGomokuCell(
      snapshot.board,
      snapshot.size,
      snapshot.winLength,
      row,
      col,
      opp,
    );
    const centerBias = 14 - (Math.abs(row - half) + Math.abs(col - half));
    return {
      idx,
      score: attack * 10 + defend * defenseWeight + centerBias,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  let poolSize = 1;
  if (difficulty === 'easy') {
    poolSize = Math.min(scored.length, 6);
  } else if (difficulty === 'medium') {
    poolSize = Math.min(scored.length, 3);
  } else {
    const topScore = scored[0]?.score ?? 0;
    poolSize = Math.min(
      3,
      Math.max(1, scored.filter((item) => item.score >= topScore - 40).length),
    );
  }

  const picked = scored[Math.floor(rng() * poolSize)] ?? scored[0];
  return picked ? picked.idx : null;
}

export function replayMoves(mode: BoardMode, moveIndices: readonly number[]): TicTacToeSnapshot {
  let state = createInitialSnapshot(mode);
  for (const idx of moveIndices) {
    const next = applyMove(state, idx);
    if (!next) break;
    state = next;
  }
  return state;
}
