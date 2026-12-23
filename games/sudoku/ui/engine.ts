export type SudokuDifficulty = 'easy' | 'medium' | 'hard' | 'expert';

export interface SudokuPuzzle {
  readonly givens: readonly number[];
  readonly solution: readonly number[];
  readonly difficulty: SudokuDifficulty;
  readonly seed: string;
}

export type SmartHintKind =
  'naked_single' | 'hidden_row' | 'hidden_col' | 'hidden_box' | 'fix_mistake' | 'fallback';

export interface SmartHint {
  readonly kind: SmartHintKind;
  readonly index: number;
  readonly row: number; // 1-indexed for display
  readonly col: number; // 1-indexed for display
  readonly box: number; // 1-indexed (1..9) for display
  readonly digit: number;
}

export const DIGITS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
export const ALL_BITS = 0x1ff; // bits 0..8 for digits 1..9

export const CELL_IDS: readonly string[] = Array.from({ length: 81 }, (_, idx) => {
  const r = Math.floor(idx / 9);
  const c = idx % 9;
  return `r${r}c${c}`;
});

export const DIFFICULTY_CLUES: Readonly<Record<SudokuDifficulty, number>> = {
  easy: 40,
  medium: 33,
  hard: 28,
  expert: 24,
};

const DIFFICULTY_BASE_SCORE: Readonly<Record<SudokuDifficulty, number>> = {
  easy: 2000,
  medium: 4000,
  hard: 7000,
  expert: 11000,
};

const DIFFICULTY_TIME_BONUS: Readonly<Record<SudokuDifficulty, number>> = {
  easy: 3000,
  medium: 5000,
  hard: 8000,
  expert: 12000,
};

const DIFFICULTY_PAR_SEC: Readonly<Record<SudokuDifficulty, number>> = {
  easy: 240,
  medium: 420,
  hard: 660,
  expert: 960,
};

export const MISTAKE_PENALTY = 150;
export const HINT_PENALTY = 250;
export const MAX_SCORE = 50000;

export function normalizeDifficulty(modeId: string): SudokuDifficulty {
  if (modeId === 'easy' || modeId === 'medium' || modeId === 'hard' || modeId === 'expert') {
    return modeId;
  }
  return 'medium';
}

export function boxIndexOf(row: number, col: number): number {
  return Math.floor(row / 3) * 3 + Math.floor(col / 3);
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
  let state = hashSeed(seed) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    const swap = items[j];
    if (tmp !== undefined && swap !== undefined) {
      items[i] = swap;
      items[j] = tmp;
    }
  }
  return items;
}

function popcount9(mask: number): number {
  let v = mask & ALL_BITS;
  let c = 0;
  while (v !== 0) {
    v &= v - 1;
    c += 1;
  }
  return c;
}

function singleBitToDigit(mask: number): number {
  for (let d = 1; d <= 9; d += 1) {
    if ((mask & (1 << (d - 1))) !== 0) {
      return d;
    }
  }
  return 0;
}

function buildMasks(board: readonly number[]): {
  readonly rowMask: number[];
  readonly colMask: number[];
  readonly boxMask: number[];
  readonly valid: boolean;
} {
  const rowMask = new Array<number>(9).fill(0);
  const colMask = new Array<number>(9).fill(0);
  const boxMask = new Array<number>(9).fill(0);

  for (let idx = 0; idx < 81; idx += 1) {
    const val = board[idx] ?? 0;
    if (val < 1 || val > 9) {
      continue;
    }
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = boxIndexOf(r, c);
    const bit = 1 << (val - 1);
    const rm = rowMask[r] ?? 0;
    const cm = colMask[c] ?? 0;
    const bm = boxMask[b] ?? 0;
    if ((rm & bit) !== 0 || (cm & bit) !== 0 || (bm & bit) !== 0) {
      return { rowMask, colMask, boxMask, valid: false };
    }
    rowMask[r] = rm | bit;
    colMask[c] = cm | bit;
    boxMask[b] = bm | bit;
  }

  return { rowMask, colMask, boxMask, valid: true };
}

function fillBoardBacktrack(
  board: number[],
  rowMask: number[],
  colMask: number[],
  boxMask: number[],
  rng: () => number,
): boolean {
  let bestIdx = -1;
  let bestMask = 0;
  let bestCount = 10;

  for (let idx = 0; idx < 81; idx += 1) {
    if ((board[idx] ?? 0) !== 0) {
      continue;
    }
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = boxIndexOf(r, c);
    const used = (rowMask[r] ?? 0) | (colMask[c] ?? 0) | (boxMask[b] ?? 0);
    const avail = ALL_BITS & ~used;
    const cnt = popcount9(avail);
    if (cnt === 0) {
      return false;
    }
    if (cnt < bestCount) {
      bestCount = cnt;
      bestIdx = idx;
      bestMask = avail;
      if (cnt === 1) {
        break;
      }
    }
  }

  if (bestIdx === -1) {
    return true;
  }

  const candidates: number[] = [];
  for (let d = 1; d <= 9; d += 1) {
    if ((bestMask & (1 << (d - 1))) !== 0) {
      candidates.push(d);
    }
  }
  shuffleInPlace(candidates, rng);

  const r = Math.floor(bestIdx / 9);
  const c = bestIdx % 9;
  const b = boxIndexOf(r, c);

  for (const d of candidates) {
    const bit = 1 << (d - 1);
    board[bestIdx] = d;
    rowMask[r] = (rowMask[r] ?? 0) | bit;
    colMask[c] = (colMask[c] ?? 0) | bit;
    boxMask[b] = (boxMask[b] ?? 0) | bit;

    if (fillBoardBacktrack(board, rowMask, colMask, boxMask, rng)) {
      return true;
    }

    board[bestIdx] = 0;
    rowMask[r] = (rowMask[r] ?? 0) & ~bit;
    colMask[c] = (colMask[c] ?? 0) & ~bit;
    boxMask[b] = (boxMask[b] ?? 0) & ~bit;
  }

  return false;
}

/** Counts solutions up to `limit` using bitmask MRV backtracking. */
export function countSolutions(board: readonly number[], limit = 2): number {
  const work = board.slice();
  const { rowMask, colMask, boxMask, valid } = buildMasks(work);
  if (!valid) {
    return 0;
  }

  let solutions = 0;

  const search = (): void => {
    if (solutions >= limit) {
      return;
    }

    let bestIdx = -1;
    let bestMask = 0;
    let bestCount = 10;

    for (let idx = 0; idx < 81; idx += 1) {
      if ((work[idx] ?? 0) !== 0) {
        continue;
      }
      const r = Math.floor(idx / 9);
      const c = idx % 9;
      const b = boxIndexOf(r, c);
      const used = (rowMask[r] ?? 0) | (colMask[c] ?? 0) | (boxMask[b] ?? 0);
      const avail = ALL_BITS & ~used;
      const cnt = popcount9(avail);
      if (cnt === 0) {
        return;
      }
      if (cnt < bestCount) {
        bestCount = cnt;
        bestIdx = idx;
        bestMask = avail;
        if (cnt === 1) {
          break;
        }
      }
    }

    if (bestIdx === -1) {
      solutions += 1;
      return;
    }

    const r = Math.floor(bestIdx / 9);
    const c = bestIdx % 9;
    const b = boxIndexOf(r, c);

    for (let d = 1; d <= 9; d += 1) {
      const bit = 1 << (d - 1);
      if ((bestMask & bit) === 0) {
        continue;
      }
      work[bestIdx] = d;
      rowMask[r] = (rowMask[r] ?? 0) | bit;
      colMask[c] = (colMask[c] ?? 0) | bit;
      boxMask[b] = (boxMask[b] ?? 0) | bit;

      search();

      work[bestIdx] = 0;
      rowMask[r] = (rowMask[r] ?? 0) & ~bit;
      colMask[c] = (colMask[c] ?? 0) & ~bit;
      boxMask[b] = (boxMask[b] ?? 0) & ~bit;

      if (solutions >= limit) {
        return;
      }
    }
  };

  search();
  return solutions;
}

/** Deterministically generates a valid 9x9 Sudoku puzzle guaranteed to have a unique solution. */
export function generateSudokuPuzzle(seed: string, difficulty: SudokuDifficulty): SudokuPuzzle {
  const rng = createRng(`${seed}:${difficulty}:v1`);
  const solution = new Array<number>(81).fill(0);
  const rowMask = new Array<number>(9).fill(0);
  const colMask = new Array<number>(9).fill(0);
  const boxMask = new Array<number>(9).fill(0);

  // Seed the 3 independent diagonal 3x3 boxes first for instant backtracking.
  for (let diag = 0; diag < 3; diag += 1) {
    const nums = shuffleInPlace([...DIGITS], rng);
    let k = 0;
    const baseRow = diag * 3;
    const baseCol = diag * 3;
    for (let dr = 0; dr < 3; dr += 1) {
      for (let dc = 0; dc < 3; dc += 1) {
        const r = baseRow + dr;
        const c = baseCol + dc;
        const b = boxIndexOf(r, c);
        const d = nums[k] ?? 1;
        k += 1;
        solution[r * 9 + c] = d;
        const bit = 1 << (d - 1);
        rowMask[r] = (rowMask[r] ?? 0) | bit;
        colMask[c] = (colMask[c] ?? 0) | bit;
        boxMask[b] = (boxMask[b] ?? 0) | bit;
      }
    }
  }

  fillBoardBacktrack(solution, rowMask, colMask, boxMask, rng);

  // Dig clues while strictly maintaining unique solution count === 1.
  const givens = solution.slice();
  const targetClues = DIFFICULTY_CLUES[difficulty];
  const order = shuffleInPlace(
    Array.from({ length: 81 }, (_, idx) => idx),
    rng,
  );
  let cluesLeft = 81;

  for (const idx of order) {
    if (cluesLeft <= targetClues) {
      break;
    }
    const prev = givens[idx] ?? 0;
    if (prev === 0) {
      continue;
    }
    givens[idx] = 0;
    if (countSolutions(givens, 2) === 1) {
      cluesLeft -= 1;
    } else {
      givens[idx] = prev;
    }
  }

  return {
    givens,
    solution,
    difficulty,
    seed,
  };
}

/** Clears `digit` from pencil notes of all peers in the same row, column, and 3x3 box. */
export function prunePeerNotes(notes: readonly number[], index: number, digit: number): number[] {
  const next = notes.slice();
  const bit = ~(1 << (digit - 1));
  const row = Math.floor(index / 9);
  const col = index % 9;
  const boxRow = Math.floor(row / 3) * 3;
  const boxCol = Math.floor(col / 3) * 3;

  next[index] = 0;

  for (let i = 0; i < 9; i += 1) {
    const rIdx = row * 9 + i;
    const cIdx = i * 9 + col;
    next[rIdx] = (next[rIdx] ?? 0) & bit;
    next[cIdx] = (next[cIdx] ?? 0) & bit;
  }

  for (let dr = 0; dr < 3; dr += 1) {
    for (let dc = 0; dc < 3; dc += 1) {
      const bIdx = (boxRow + dr) * 9 + (boxCol + dc);
      next[bIdx] = (next[bIdx] ?? 0) & bit;
    }
  }

  return next;
}

function makeHint(kind: SmartHintKind, index: number, digit: number): SmartHint {
  const row = Math.floor(index / 9);
  const col = index % 9;
  return {
    kind,
    index,
    row: row + 1,
    col: col + 1,
    box: boxIndexOf(row, col) + 1,
    digit,
  };
}

/**
 * Analyzes the board for the cleanest human-understandable logical next step:
 * 1. Fixes an incorrect entry if one exists.
 * 2. Naked Single (only 1 legal candidate in a cell).
 * 3. Hidden Single in a 3x3 box, row, or column.
 * 4. Fallback to selected empty cell (or fewest-candidate empty cell).
 */
export function findSmartHint(
  values: readonly number[],
  solution: readonly number[],
  selectedIdx: number | null,
): SmartHint | null {
  // 1. If the selected cell has an incorrect entry, fix it immediately.
  if (
    selectedIdx !== null &&
    (values[selectedIdx] ?? 0) !== 0 &&
    values[selectedIdx] !== solution[selectedIdx]
  ) {
    return makeHint('fix_mistake', selectedIdx, solution[selectedIdx] ?? 1);
  }

  // Otherwise check if any cell on the board is wrong.
  for (let idx = 0; idx < 81; idx += 1) {
    const val = values[idx] ?? 0;
    const sol = solution[idx] ?? 0;
    if (val !== 0 && val !== sol) {
      return makeHint('fix_mistake', idx, sol);
    }
  }

  // Build candidate masks from the clean board.
  const { rowMask, colMask, boxMask } = buildMasks(values);
  const candidates = new Array<number>(81).fill(0);
  let emptyCount = 0;

  for (let idx = 0; idx < 81; idx += 1) {
    if ((values[idx] ?? 0) !== 0) {
      continue;
    }
    emptyCount += 1;
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = boxIndexOf(r, c);
    candidates[idx] = ALL_BITS & ~((rowMask[r] ?? 0) | (colMask[c] ?? 0) | (boxMask[b] ?? 0));
  }

  if (emptyCount === 0) {
    return null;
  }

  // 2. Naked Single (prefer selected cell if it's a naked single).
  if (selectedIdx !== null && (values[selectedIdx] ?? 0) === 0) {
    const selMask = candidates[selectedIdx] ?? 0;
    if (popcount9(selMask) === 1) {
      return makeHint('naked_single', selectedIdx, singleBitToDigit(selMask));
    }
  }
  for (let idx = 0; idx < 81; idx += 1) {
    const mask = candidates[idx] ?? 0;
    if (mask !== 0 && popcount9(mask) === 1) {
      return makeHint('naked_single', idx, singleBitToDigit(mask));
    }
  }

  // 3a. Hidden Single in a 3x3 box.
  for (let box = 0; box < 9; box += 1) {
    const br = Math.floor(box / 3) * 3;
    const bc = (box % 3) * 3;
    for (let d = 1; d <= 9; d += 1) {
      const bit = 1 << (d - 1);
      let foundIdx = -1;
      let count = 0;
      for (let dr = 0; dr < 3; dr += 1) {
        for (let dc = 0; dc < 3; dc += 1) {
          const idx = (br + dr) * 9 + (bc + dc);
          if (((candidates[idx] ?? 0) & bit) !== 0) {
            foundIdx = idx;
            count += 1;
          }
        }
      }
      if (count === 1 && foundIdx !== -1) {
        return makeHint('hidden_box', foundIdx, d);
      }
    }
  }

  // 3b. Hidden Single in a row.
  for (let r = 0; r < 9; r += 1) {
    for (let d = 1; d <= 9; d += 1) {
      const bit = 1 << (d - 1);
      let foundIdx = -1;
      let count = 0;
      for (let c = 0; c < 9; c += 1) {
        const idx = r * 9 + c;
        if (((candidates[idx] ?? 0) & bit) !== 0) {
          foundIdx = idx;
          count += 1;
        }
      }
      if (count === 1 && foundIdx !== -1) {
        return makeHint('hidden_row', foundIdx, d);
      }
    }
  }

  // 3c. Hidden Single in a column.
  for (let c = 0; c < 9; c += 1) {
    for (let d = 1; d <= 9; d += 1) {
      const bit = 1 << (d - 1);
      let foundIdx = -1;
      let count = 0;
      for (let r = 0; r < 9; r += 1) {
        const idx = r * 9 + c;
        if (((candidates[idx] ?? 0) & bit) !== 0) {
          foundIdx = idx;
          count += 1;
        }
      }
      if (count === 1 && foundIdx !== -1) {
        return makeHint('hidden_col', foundIdx, d);
      }
    }
  }

  // 4. Fallback: selected empty cell, or empty cell with fewest candidates.
  if (selectedIdx !== null && (values[selectedIdx] ?? 0) === 0) {
    return makeHint('fallback', selectedIdx, solution[selectedIdx] ?? 1);
  }

  let bestIdx = -1;
  let bestCount = 10;
  for (let idx = 0; idx < 81; idx += 1) {
    if ((values[idx] ?? 0) !== 0) {
      continue;
    }
    const cnt = popcount9(candidates[idx] ?? 0);
    if (cnt < bestCount) {
      bestCount = cnt;
      bestIdx = idx;
    }
  }

  if (bestIdx !== -1) {
    return makeHint('fallback', bestIdx, solution[bestIdx] ?? 1);
  }
  return null;
}

export function countRemainingByDigit(
  values: readonly number[],
  solution: readonly number[],
): readonly number[] {
  const placed = new Array<number>(10).fill(0);
  for (let idx = 0; idx < 81; idx += 1) {
    const val = values[idx] ?? 0;
    if (val >= 1 && val <= 9 && val === solution[idx]) {
      placed[val] = (placed[val] ?? 0) + 1;
    }
  }
  return DIGITS.map((d) => Math.max(0, 9 - (placed[d] ?? 0)));
}

export function isPuzzleSolved(values: readonly number[], solution: readonly number[]): boolean {
  for (let idx = 0; idx < 81; idx += 1) {
    if ((values[idx] ?? 0) !== (solution[idx] ?? -1)) {
      return false;
    }
  }
  return true;
}

export function calculateLiveScore(
  difficulty: SudokuDifficulty,
  correctFilled: number,
  totalToFill: number,
  mistakes: number,
  hintsUsed: number,
): number {
  const base = DIFFICULTY_BASE_SCORE[difficulty];
  const progress = totalToFill > 0 ? correctFilled / totalToFill : 0;
  const raw = Math.round(base * progress) - mistakes * MISTAKE_PENALTY - hintsUsed * HINT_PENALTY;
  return Math.max(0, Math.min(MAX_SCORE, raw));
}

export function calculateFinalScore(
  difficulty: SudokuDifficulty,
  elapsedSec: number,
  mistakes: number,
  hintsUsed: number,
  won: boolean,
  correctFilled: number,
  totalToFill: number,
): number {
  if (!won) {
    return calculateLiveScore(difficulty, correctFilled, totalToFill, mistakes, hintsUsed);
  }
  const base = DIFFICULTY_BASE_SCORE[difficulty];
  const maxTimeBonus = DIFFICULTY_TIME_BONUS[difficulty];
  const parSec = DIFFICULTY_PAR_SEC[difficulty];
  const timeFactor = Math.max(0, 1 - elapsedSec / (parSec * 2));
  const timeBonus = Math.round(maxTimeBonus * timeFactor);
  const flawlessBonus = mistakes === 0 && hintsUsed === 0 ? 1500 : 0;
  const raw =
    base + timeBonus + flawlessBonus - mistakes * MISTAKE_PENALTY - hintsUsed * HINT_PENALTY;
  return Math.max(100, Math.min(MAX_SCORE, raw));
}
