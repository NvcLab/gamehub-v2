export type MinesweeperMode = 'beginner' | 'intermediate' | 'expert';

export interface ModeConfig {
  readonly id: MinesweeperMode;
  readonly rows: number;
  readonly cols: number;
  readonly mines: number;
  readonly baseScore: number;
  readonly maxTimeBonus: number;
  readonly targetTimeSec: number;
}

export const MODE_CONFIGS: Readonly<Record<MinesweeperMode, ModeConfig>> = {
  beginner: {
    id: 'beginner',
    rows: 9,
    cols: 9,
    mines: 10,
    baseScore: 2500,
    maxTimeBonus: 2500,
    targetTimeSec: 60,
  },
  intermediate: {
    id: 'intermediate',
    rows: 16,
    cols: 16,
    mines: 40,
    baseScore: 9000,
    maxTimeBonus: 7000,
    targetTimeSec: 180,
  },
  expert: {
    id: 'expert',
    rows: 16,
    cols: 30,
    mines: 99,
    baseScore: 24000,
    maxTimeBonus: 18000,
    targetTimeSec: 360,
  },
};

export function normalizeMode(modeId: string): MinesweeperMode {
  if (modeId === 'intermediate' || modeId === 'expert') {
    return modeId;
  }
  return 'beginner';
}

export interface CellState {
  readonly id: string;
  readonly row: number;
  readonly col: number;
  readonly isMine: boolean;
  readonly adjacentMines: number;
  readonly revealed: boolean;
  readonly flagged: boolean;
  readonly exploded: boolean;
}

export type GameStatus = 'ready' | 'playing' | 'won' | 'lost';

export interface BoardState {
  readonly mode: MinesweeperMode;
  readonly rows: number;
  readonly cols: number;
  readonly totalMines: number;
  readonly minesPlaced: boolean;
  readonly status: GameStatus;
  readonly cells: readonly CellState[];
  readonly revealedSafeCount: number;
  readonly flaggedCount: number;
}

export type LogicalHintKind =
  'deduced_safe' | 'deduced_mine' | 'subset_safe' | 'subset_mine' | 'safe_fallback';

export interface LogicalHint {
  readonly kind: LogicalHintKind;
  readonly row: number;
  readonly col: number;
  readonly sourceRow?: number;
  readonly sourceCol?: number;
  readonly adjacentMines?: number;
}

export interface MoveOutcome {
  readonly board: BoardState;
  readonly changed: boolean;
  readonly revealedCount: number;
  readonly hitMine: boolean;
  readonly wonNow: boolean;
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seedNum: number): () => number {
  let state = seedNum >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cellIndex(cols: number, row: number, col: number): number {
  return row * cols + col;
}

export function getNeighborIndices(rows: number, cols: number, row: number, col: number): number[] {
  const result: number[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    const nr = row + dr;
    if (nr < 0 || nr >= rows) continue;
    for (let dc = -1; dc <= 1; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const nc = col + dc;
      if (nc < 0 || nc >= cols) continue;
      result.push(nr * cols + nc);
    }
  }
  return result;
}

export function createEmptyBoard(mode: MinesweeperMode): BoardState {
  const cfg = MODE_CONFIGS[mode];
  const cells: CellState[] = [];
  for (let r = 0; r < cfg.rows; r += 1) {
    for (let c = 0; c < cfg.cols; c += 1) {
      cells.push({
        id: `r${r}c${c}`,
        row: r,
        col: c,
        isMine: false,
        adjacentMines: 0,
        revealed: false,
        flagged: false,
        exploded: false,
      });
    }
  }
  return {
    mode,
    rows: cfg.rows,
    cols: cfg.cols,
    totalMines: cfg.mines,
    minesPlaced: false,
    status: 'ready',
    cells,
    revealedSafeCount: 0,
    flaggedCount: 0,
  };
}

function placeMinesSafely(
  board: BoardState,
  safeRow: number,
  safeCol: number,
  seed: string,
): CellState[] {
  const { rows, cols, totalMines } = board;
  const safeZone = new Set<number>();
  for (let dr = -1; dr <= 1; dr += 1) {
    const nr = safeRow + dr;
    if (nr < 0 || nr >= rows) continue;
    for (let dc = -1; dc <= 1; dc += 1) {
      const nc = safeCol + dc;
      if (nc < 0 || nc >= cols) continue;
      safeZone.add(nr * cols + nc);
    }
  }

  const candidates: number[] = [];
  const totalCells = rows * cols;
  for (let idx = 0; idx < totalCells; idx += 1) {
    if (!safeZone.has(idx)) {
      candidates.push(idx);
    }
  }

  const rng = createMulberry32(hashSeed(`${seed}:${board.mode}:${safeRow}:${safeCol}`));
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    const swapVal = candidates[j];
    if (tmp !== undefined && swapVal !== undefined) {
      candidates[i] = swapVal;
      candidates[j] = tmp;
    }
  }

  const mineSet = new Set<number>();
  const mineCount = Math.min(totalMines, candidates.length);
  for (let i = 0; i < mineCount; i += 1) {
    const idx = candidates[i];
    if (idx !== undefined) {
      mineSet.add(idx);
    }
  }

  return board.cells.map((cell, idx) => {
    const isMine = mineSet.has(idx);
    let adjacentMines = 0;
    if (!isMine) {
      const neighbors = getNeighborIndices(rows, cols, cell.row, cell.col);
      for (const nIdx of neighbors) {
        if (mineSet.has(nIdx)) {
          adjacentMines += 1;
        }
      }
    }
    return {
      ...cell,
      isMine,
      adjacentMines,
    };
  });
}

function finalizeWinCheck(
  board: BoardState,
  cells: CellState[],
  minesPlaced: boolean,
): MoveOutcome {
  let revealedSafeCount = 0;
  let flaggedCount = 0;
  for (const cell of cells) {
    if (cell.revealed && !cell.isMine) {
      revealedSafeCount += 1;
    }
    if (cell.flagged) {
      flaggedCount += 1;
    }
  }

  const totalSafe = board.rows * board.cols - board.totalMines;
  const wonNow = revealedSafeCount >= totalSafe && minesPlaced;

  if (wonNow) {
    const wonCells = cells.map((cell) =>
      cell.isMine && !cell.flagged ? { ...cell, flagged: true } : cell,
    );
    return {
      board: {
        ...board,
        minesPlaced,
        status: 'won',
        cells: wonCells,
        revealedSafeCount,
        flaggedCount: board.totalMines,
      },
      changed: true,
      revealedCount: revealedSafeCount - board.revealedSafeCount,
      hitMine: false,
      wonNow: true,
    };
  }

  return {
    board: {
      ...board,
      minesPlaced,
      status: 'playing',
      cells,
      revealedSafeCount,
      flaggedCount,
    },
    changed: true,
    revealedCount: Math.max(0, revealedSafeCount - board.revealedSafeCount),
    hitMine: false,
    wonNow: false,
  };
}

function revealFromIndices(
  board: BoardState,
  cells: CellState[],
  startIndices: readonly number[],
  minesPlaced: boolean,
): MoveOutcome {
  const nextCells = cells.slice();
  const queue: number[] = [];
  const queued = new Set<number>();
  let hitMine = false;
  let anyChanged = false;

  for (const idx of startIndices) {
    const target = nextCells[idx];
    if (!target || target.revealed || target.flagged) {
      continue;
    }
    if (target.isMine) {
      nextCells[idx] = { ...target, revealed: true, exploded: true };
      hitMine = true;
      anyChanged = true;
    } else if (!queued.has(idx)) {
      queue.push(idx);
      queued.add(idx);
    }
  }

  if (hitMine) {
    const lostCells = nextCells.map((cell) =>
      cell.isMine && !cell.flagged ? { ...cell, revealed: true } : cell,
    );
    let revealedSafeCount = 0;
    let flaggedCount = 0;
    for (const cell of lostCells) {
      if (cell.revealed && !cell.isMine) revealedSafeCount += 1;
      if (cell.flagged) flaggedCount += 1;
    }
    return {
      board: {
        ...board,
        minesPlaced,
        status: 'lost',
        cells: lostCells,
        revealedSafeCount,
        flaggedCount,
      },
      changed: true,
      revealedCount: 0,
      hitMine: true,
      wonNow: false,
    };
  }

  let head = 0;
  while (head < queue.length) {
    const currentIdx = queue[head];
    head += 1;
    if (currentIdx === undefined) continue;
    const cell = nextCells[currentIdx];
    if (!cell || cell.revealed || cell.flagged || cell.isMine) continue;

    nextCells[currentIdx] = { ...cell, revealed: true };
    anyChanged = true;

    if (cell.adjacentMines === 0) {
      const neighbors = getNeighborIndices(board.rows, board.cols, cell.row, cell.col);
      for (const nIdx of neighbors) {
        const neighbor = nextCells[nIdx];
        if (neighbor && !neighbor.revealed && !neighbor.flagged && !neighbor.isMine) {
          if (!queued.has(nIdx)) {
            queued.add(nIdx);
            queue.push(nIdx);
          }
        }
      }
    }
  }

  if (!anyChanged) {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }

  return finalizeWinCheck(board, nextCells, minesPlaced);
}

export function revealCell(board: BoardState, row: number, col: number, seed: string): MoveOutcome {
  if (board.status === 'won' || board.status === 'lost') {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }
  const idx = cellIndex(board.cols, row, col);
  const target = board.cells[idx];
  if (!target || target.revealed || target.flagged) {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }

  const workingCells = board.minesPlaced
    ? board.cells.slice()
    : placeMinesSafely(board, row, col, seed);

  return revealFromIndices(board, workingCells, [idx], true);
}

export function toggleFlag(board: BoardState, row: number, col: number): BoardState {
  if (board.status === 'won' || board.status === 'lost') {
    return board;
  }
  const idx = cellIndex(board.cols, row, col);
  const target = board.cells[idx];
  if (!target || target.revealed) {
    return board;
  }

  const nextFlagged = !target.flagged;
  const nextCells = board.cells.slice();
  nextCells[idx] = { ...target, flagged: nextFlagged };

  return {
    ...board,
    cells: nextCells,
    flaggedCount: board.flaggedCount + (nextFlagged ? 1 : -1),
  };
}

export function setFlag(board: BoardState, row: number, col: number, flagged: boolean): BoardState {
  const idx = cellIndex(board.cols, row, col);
  const target = board.cells[idx];
  if (!target || target.revealed || target.flagged === flagged) {
    return board;
  }
  return toggleFlag(board, row, col);
}

export function chordCell(board: BoardState, row: number, col: number): MoveOutcome {
  if (board.status !== 'playing' || !board.minesPlaced) {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }
  const idx = cellIndex(board.cols, row, col);
  const target = board.cells[idx];
  if (!target?.revealed || target.adjacentMines <= 0) {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }

  const neighbors = getNeighborIndices(board.rows, board.cols, row, col);
  let flaggedNeighbors = 0;
  const unflaggedHidden: number[] = [];

  for (const nIdx of neighbors) {
    const nCell = board.cells[nIdx];
    if (!nCell) continue;
    if (nCell.flagged) {
      flaggedNeighbors += 1;
    } else if (!nCell.revealed) {
      unflaggedHidden.push(nIdx);
    }
  }

  if (flaggedNeighbors !== target.adjacentMines || unflaggedHidden.length === 0) {
    return { board, changed: false, revealedCount: 0, hitMine: false, wonNow: false };
  }

  return revealFromIndices(board, board.cells.slice(), unflaggedHidden, true);
}

interface FrontierConstraint {
  readonly row: number;
  readonly col: number;
  readonly remainingMines: number;
  readonly hiddenIndices: readonly number[];
  readonly hiddenSet: ReadonlySet<number>;
}

export function computeLogicalHint(board: BoardState): LogicalHint | null {
  if (board.status === 'won' || board.status === 'lost') {
    return null;
  }

  if (!board.minesPlaced) {
    return {
      kind: 'safe_fallback',
      row: Math.floor(board.rows / 2),
      col: Math.floor(board.cols / 2),
    };
  }

  const constraints: FrontierConstraint[] = [];

  // Pass 1: Direct single-cell logical deduction
  for (const cell of board.cells) {
    if (!cell.revealed || cell.adjacentMines <= 0) continue;

    const neighbors = getNeighborIndices(board.rows, board.cols, cell.row, cell.col);
    let flaggedCount = 0;
    const hiddenIndices: number[] = [];

    for (const nIdx of neighbors) {
      const nCell = board.cells[nIdx];
      if (!nCell) continue;
      if (nCell.flagged) {
        flaggedCount += 1;
      } else if (!nCell.revealed) {
        hiddenIndices.push(nIdx);
      }
    }

    if (hiddenIndices.length === 0) continue;

    const remainingMines = cell.adjacentMines - flaggedCount;

    if (remainingMines === 0) {
      const pickIdx = hiddenIndices[0];
      const pickCell = pickIdx !== undefined ? board.cells[pickIdx] : undefined;
      if (pickCell && !pickCell.isMine) {
        return {
          kind: 'deduced_safe',
          row: pickCell.row,
          col: pickCell.col,
          sourceRow: cell.row,
          sourceCol: cell.col,
          adjacentMines: cell.adjacentMines,
        };
      }
    }

    if (remainingMines === hiddenIndices.length) {
      const pickIdx = hiddenIndices[0];
      const pickCell = pickIdx !== undefined ? board.cells[pickIdx] : undefined;
      if (pickCell?.isMine) {
        return {
          kind: 'deduced_mine',
          row: pickCell.row,
          col: pickCell.col,
          sourceRow: cell.row,
          sourceCol: cell.col,
          adjacentMines: cell.adjacentMines,
        };
      }
    }

    if (remainingMines > 0 && remainingMines < hiddenIndices.length) {
      constraints.push({
        row: cell.row,
        col: cell.col,
        remainingMines,
        hiddenIndices,
        hiddenSet: new Set(hiddenIndices),
      });
    }
  }

  // Pass 2: Subset constraint propagation between overlapping frontier clues
  for (let i = 0; i < constraints.length; i += 1) {
    const a = constraints[i];
    if (!a) continue;
    for (let j = 0; j < constraints.length; j += 1) {
      if (i === j) continue;
      const b = constraints[j];
      if (!b || a.hiddenIndices.length >= b.hiddenIndices.length) continue;

      let isSubset = true;
      for (const idx of a.hiddenIndices) {
        if (!b.hiddenSet.has(idx)) {
          isSubset = false;
          break;
        }
      }
      if (!isSubset) continue;

      const diffIndices = b.hiddenIndices.filter((idx) => !a.hiddenSet.has(idx));
      if (diffIndices.length === 0) continue;

      const diffMines = b.remainingMines - a.remainingMines;
      if (diffMines === 0) {
        const pickIdx = diffIndices[0];
        const pickCell = pickIdx !== undefined ? board.cells[pickIdx] : undefined;
        if (pickCell && !pickCell.isMine) {
          return {
            kind: 'subset_safe',
            row: pickCell.row,
            col: pickCell.col,
            sourceRow: b.row,
            sourceCol: b.col,
          };
        }
      }
      if (diffMines === diffIndices.length) {
        const pickIdx = diffIndices[0];
        const pickCell = pickIdx !== undefined ? board.cells[pickIdx] : undefined;
        if (pickCell?.isMine) {
          return {
            kind: 'subset_mine',
            row: pickCell.row,
            col: pickCell.col,
            sourceRow: b.row,
            sourceCol: b.col,
          };
        }
      }
    }
  }

  // Pass 3: Guaranteed safe fallback (prefer frontier-adjacent safe cell, then any safe cell)
  let fallbackAny: CellState | null = null;
  for (const cell of board.cells) {
    if (cell.revealed || cell.flagged || cell.isMine) continue;
    if (!fallbackAny) {
      fallbackAny = cell;
    }
    const neighbors = getNeighborIndices(board.rows, board.cols, cell.row, cell.col);
    for (const nIdx of neighbors) {
      const nCell = board.cells[nIdx];
      if (nCell?.revealed) {
        return {
          kind: 'safe_fallback',
          row: cell.row,
          col: cell.col,
        };
      }
    }
  }

  if (fallbackAny) {
    return {
      kind: 'safe_fallback',
      row: fallbackAny.row,
      col: fallbackAny.col,
    };
  }

  return null;
}

export function computeScore(params: {
  readonly mode: MinesweeperMode;
  readonly won: boolean;
  readonly revealedSafeCount: number;
  readonly totalSafeCount: number;
  readonly elapsedMs: number;
  readonly hintsUsed: number;
}): number {
  const cfg = MODE_CONFIGS[params.mode];
  if (params.revealedSafeCount <= 0) {
    return 0;
  }

  if (!params.won) {
    const progress = Math.min(1, params.revealedSafeCount / Math.max(1, params.totalSafeCount));
    const partial = Math.round(cfg.baseScore * 0.45 * progress);
    return Math.max(0, Math.min(49999, partial));
  }

  const elapsedSec = Math.max(1, params.elapsedMs / 1000);
  const speedRatio = Math.max(0, 1 - elapsedSec / (cfg.targetTimeSec * 2));
  const timeBonus = Math.round(cfg.maxTimeBonus * speedRatio);
  const noHintBonus = params.hintsUsed === 0 ? Math.round(cfg.baseScore * 0.15) : 0;
  const hintPenalty = params.hintsUsed * 150;
  const total = cfg.baseScore + timeBonus + noHintBonus - hintPenalty;

  return Math.max(100, Math.min(50000, total));
}
