export type NonogramMode = 'small_5x5' | 'medium_10x10' | 'large_15x15';

export type CellState = 'empty' | 'filled' | 'cross';

export interface LocalizedLabel {
  readonly en: string;
  readonly ru: string;
}

export interface NonogramPuzzle {
  readonly id: string;
  readonly size: number;
  readonly title: LocalizedLabel;
  readonly category: LocalizedLabel;
  readonly grid: readonly (readonly boolean[])[];
  readonly accentHex: string;
  readonly isProcedural: boolean;
}

export interface ClueToken {
  readonly id: string;
  readonly value: number;
}

export interface BoardClues {
  readonly rows: readonly (readonly ClueToken[])[];
  readonly cols: readonly (readonly ClueToken[])[];
}

export type HintReasonKind = 'completes_block' | 'extends_block' | 'starts_block' | 'marks_empty';

export interface SmartHint {
  readonly row: number;
  readonly col: number;
  readonly isFilled: boolean;
  readonly lineAxis: 'row' | 'col';
  readonly lineIndex: number;
  readonly reasonKind: HintReasonKind;
}

export function normalizeNonogramMode(modeId: string | undefined): NonogramMode {
  if (modeId === 'small_5x5' || modeId === 'medium_10x10' || modeId === 'large_15x15') {
    return modeId;
  }
  return 'medium_10x10';
}

export function modeToSize(mode: NonogramMode): number {
  switch (mode) {
    case 'small_5x5':
      return 5;
    case 'medium_10x10':
      return 10;
    case 'large_15x15':
      return 15;
  }
}

function parsePattern(rows: readonly string[]): boolean[][] {
  return rows.map((row) => Array.from(row, (ch) => ch === '#'));
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 1 : h;
}

function createRng(seed: string): () => number {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PUZZLES_5X5: readonly NonogramPuzzle[] = [
  {
    id: 'heart_5',
    size: 5,
    title: { en: 'Heart', ru: 'Сердце' },
    category: { en: 'Symbol', ru: 'Символ' },
    accentHex: '#f43f5e',
    isProcedural: false,
    grid: parsePattern(['.#.#.', '#####', '#####', '.###.', '..#..']),
  },
  {
    id: 'star_5',
    size: 5,
    title: { en: 'Star', ru: 'Звезда' },
    category: { en: 'Space', ru: 'Космос' },
    accentHex: '#f59e0b',
    isProcedural: false,
    grid: parsePattern(['..#..', '#####', '.###.', '.#.#.', '#...#']),
  },
  {
    id: 'cat_5',
    size: 5,
    title: { en: 'Cat', ru: 'Котик' },
    category: { en: 'Animals', ru: 'Животные' },
    accentHex: '#8b5cf6',
    isProcedural: false,
    grid: parsePattern(['#...#', '##.##', '#####', '#.#.#', '.###.']),
  },
  {
    id: 'anchor_5',
    size: 5,
    title: { en: 'Anchor', ru: 'Якорь' },
    category: { en: 'Sea', ru: 'Море' },
    accentHex: '#0ea5e9',
    isProcedural: false,
    grid: parsePattern(['..#..', '.###.', '..#..', '#.#.#', '.###.']),
  },
  {
    id: 'rocket_5',
    size: 5,
    title: { en: 'Rocket', ru: 'Ракета' },
    category: { en: 'Space', ru: 'Космос' },
    accentHex: '#6366f1',
    isProcedural: false,
    grid: parsePattern(['..#..', '.###.', '.###.', '#####', '#.#.#']),
  },
  {
    id: 'house_5',
    size: 5,
    title: { en: 'House', ru: 'Домик' },
    category: { en: 'Cozy', ru: 'Уют' },
    accentHex: '#10b981',
    isProcedural: false,
    grid: parsePattern(['..#..', '.###.', '#####', '#...#', '#.#.#']),
  },
  {
    id: 'note_5',
    size: 5,
    title: { en: 'Music Note', ru: 'Нота' },
    category: { en: 'Music', ru: 'Музыка' },
    accentHex: '#ec4899',
    isProcedural: false,
    grid: parsePattern(['..###', '..#.#', '..#.#', '###.#', '##.##']),
  },
];

const PUZZLES_10X10: readonly NonogramPuzzle[] = [
  {
    id: 'owl_10',
    size: 10,
    title: { en: 'Owl', ru: 'Сова' },
    category: { en: 'Animals', ru: 'Животные' },
    accentHex: '#8b5cf6',
    isProcedural: false,
    grid: parsePattern([
      '##......##',
      '###.##.###',
      '.########.',
      '.#.##.##.#',
      '.########.',
      '..######..',
      '.########.',
      '.########.',
      '..######..',
      '..##..##..',
    ]),
  },
  {
    id: 'crown_10',
    size: 10,
    title: { en: 'Crown', ru: 'Корона' },
    category: { en: 'Royal', ru: 'Классика' },
    accentHex: '#f59e0b',
    isProcedural: false,
    grid: parsePattern([
      '....##....',
      '#...##...#',
      '##..##..##',
      '##.####.##',
      '##########',
      '##########',
      '.########.',
      '.#.##.#.#.',
      '.########.',
      '.########.',
    ]),
  },
  {
    id: 'trophy_10',
    size: 10,
    title: { en: 'Trophy', ru: 'Кубок' },
    category: { en: 'Arcade', ru: 'Аркада' },
    accentHex: '#eab308',
    isProcedural: false,
    grid: parsePattern([
      '.########.',
      '##########',
      '#.######.#',
      '#.######.#',
      '.########.',
      '..######..',
      '...####...',
      '....##....',
      '..######..',
      '.########.',
    ]),
  },
  {
    id: 'sailboat_10',
    size: 10,
    title: { en: 'Sailboat', ru: 'Парусник' },
    category: { en: 'Sea', ru: 'Море' },
    accentHex: '#0ea5e9',
    isProcedural: false,
    grid: parsePattern([
      '....#.....',
      '....##....',
      '...###....',
      '..####.#..',
      '.#####.##.',
      '..####.###',
      '....#.....',
      '##########',
      '.########.',
      '..######..',
    ]),
  },
  {
    id: 'coffee_10',
    size: 10,
    title: { en: 'Coffee Cup', ru: 'Чашка кофе' },
    category: { en: 'Cozy', ru: 'Уют' },
    accentHex: '#d97706',
    isProcedural: false,
    grid: parsePattern([
      '..#..#....',
      '...#..#...',
      '..#..#....',
      '########..',
      '##########',
      '########.#',
      '########.#',
      '##########',
      '.######...',
      '##########',
    ]),
  },
  {
    id: 'ghost_10',
    size: 10,
    title: { en: 'Arcade Ghost', ru: 'Призрак' },
    category: { en: 'Arcade', ru: 'Аркада' },
    accentHex: '#06b6d4',
    isProcedural: false,
    grid: parsePattern([
      '..######..',
      '.########.',
      '##########',
      '##..##..##',
      '##.#.##.##',
      '##########',
      '##########',
      '##########',
      '##########',
      '##.##.##.#',
    ]),
  },
  {
    id: 'mushroom_10',
    size: 10,
    title: { en: 'Mushroom', ru: 'Грибок' },
    category: { en: 'Nature', ru: 'Природа' },
    accentHex: '#ef4444',
    isProcedural: false,
    grid: parsePattern([
      '..######..',
      '.###..###.',
      '##..##..##',
      '####..####',
      '##########',
      '##########',
      '...####...',
      '...####...',
      '..######..',
      '..######..',
    ]),
  },
  {
    id: 'robot_10',
    size: 10,
    title: { en: 'Robot', ru: 'Робот' },
    category: { en: 'Sci-Fi', ru: 'Фантастика' },
    accentHex: '#6366f1',
    isProcedural: false,
    grid: parsePattern([
      '....##....',
      '..######..',
      '.########.',
      '.#..##..#.',
      '.########.',
      '...####...',
      '##########',
      '#.######.#',
      '..##..##..',
      '.###..###.',
    ]),
  },
  {
    id: 'paw_10',
    size: 10,
    title: { en: 'Paw Print', ru: 'Лапка' },
    category: { en: 'Animals', ru: 'Животные' },
    accentHex: '#ec4899',
    isProcedural: false,
    grid: parsePattern([
      '..##..##..',
      '..##..##..',
      '#........#',
      '##..##..##',
      '#..####..#',
      '..######..',
      '.########.',
      '.########.',
      '.###..###.',
      '..##..##..',
    ]),
  },
  {
    id: 'diamond_10',
    size: 10,
    title: { en: 'Diamond', ru: 'Кристалл' },
    category: { en: 'Gem', ru: 'Самоцвет' },
    accentHex: '#3b82f6',
    isProcedural: false,
    grid: parsePattern([
      '..######..',
      '.########.',
      '##########',
      '##.#..#.##',
      '##########',
      '.########.',
      '..######..',
      '...####...',
      '....##....',
      '....##....',
    ]),
  },
];

const PUZZLES_15X15: readonly NonogramPuzzle[] = [
  {
    id: 'castle_15',
    size: 15,
    title: { en: 'Citadel', ru: 'Крепость' },
    category: { en: 'Architecture', ru: 'Архитектура' },
    accentHex: '#7c3aed',
    isProcedural: false,
    grid: parsePattern([
      '#.#...#.#...#.#',
      '###...###...###',
      '###...###...###',
      '###.##.###.##.#',
      '###############',
      '###############',
      '##.#.#####.#.##',
      '###############',
      '#####.....#####',
      '####.......####',
      '####..###..####',
      '####..###..####',
      '####..###..####',
      '####..###..####',
      '###############',
    ]),
  },
  {
    id: 'invader_15',
    size: 15,
    title: { en: 'Star Invader', ru: 'Космо-захватчик' },
    category: { en: 'Arcade', ru: 'Аркада' },
    accentHex: '#10b981',
    isProcedural: false,
    grid: parsePattern([
      '...#.......#...',
      '....#.....#....',
      '...#########...',
      '..###########..',
      '.###..###..###.',
      '###############',
      '###############',
      '#.###########.#',
      '#.#.#######.#.#',
      '#.#.#######.#.#',
      '...###...###...',
      '..###.....###..',
      '.##.........##.',
      '##...........##',
      '###.........###',
    ]),
  },
];

const PROCEDURAL_TITLES: readonly LocalizedLabel[] = [
  { en: 'Pixel Emblem', ru: 'Пиксельная эмблема' },
  { en: 'Crystal Sigil', ru: 'Кристальный знак' },
  { en: 'Arcade Totem', ru: 'Аркадный тотем' },
  { en: 'Mosaic Crest', ru: 'Мозаичный герб' },
  { en: 'Blueprint Mask', ru: 'Чертёжная маска' },
  { en: 'Neon Relic', ru: 'Неоновая реликвия' },
];

const PROCEDURAL_COLORS: readonly string[] = [
  '#8b5cf6',
  '#6366f1',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
];

export function getHandcraftedPuzzles(mode: NonogramMode): readonly NonogramPuzzle[] {
  switch (mode) {
    case 'small_5x5':
      return PUZZLES_5X5;
    case 'medium_10x10':
      return PUZZLES_10X10;
    case 'large_15x15':
      return PUZZLES_15X15;
  }
}

export function generateProceduralPuzzle(size: number, seed: string): NonogramPuzzle {
  const rng = createRng(seed);
  const grid: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  // Build a pleasant vertically symmetric pixel-art motif with organic clusters
  const halfCols = Math.ceil(size / 2);
  const targetDensity = size === 5 ? 0.56 : size === 10 ? 0.54 : 0.52;

  for (let r = 0; r < size; r += 1) {
    const row = grid[r];
    if (!row) continue;
    const rowDistFromCenter = Math.abs(r - (size - 1) / 2) / ((size - 1) / 2);
    for (let c = 0; c < halfCols; c += 1) {
      const colDistFromCenter = Math.abs(c - (size - 1) / 2) / ((size - 1) / 2);
      const centerBias = (1 - (rowDistFromCenter * 0.45 + colDistFromCenter * 0.45)) * 0.28;
      const neighborAbove = r > 0 && grid[r - 1]?.[c] ? 0.14 : -0.04;
      const neighborLeft = c > 0 && row[c - 1] ? 0.14 : -0.04;
      const prob = Math.min(
        0.88,
        Math.max(0.14, targetDensity + centerBias + neighborAbove + neighborLeft - 0.1),
      );
      const filled = rng() < prob;
      row[c] = filled;
      row[size - 1 - c] = filled;
    }
  }

  // Guarantee every row has at least 1 filled cell and isn't 100% solid unless small
  for (let r = 0; r < size; r += 1) {
    const row = grid[r];
    if (!row) continue;
    const count = row.filter(Boolean).length;
    if (count === 0) {
      const c = Math.floor(rng() * halfCols);
      row[c] = true;
      row[size - 1 - c] = true;
    } else if (count === size && size >= 10) {
      const c = Math.floor(rng() * halfCols);
      row[c] = false;
      row[size - 1 - c] = false;
    }
  }

  // Guarantee every column has at least 1 filled cell
  for (let c = 0; c < size; c += 1) {
    let colCount = 0;
    for (let r = 0; r < size; r += 1) {
      if (grid[r]?.[c]) colCount += 1;
    }
    if (colCount === 0) {
      const r = Math.floor(rng() * size);
      const row = grid[r];
      if (row) {
        row[c] = true;
      }
    }
  }

  const titleIndex = Math.floor(rng() * PROCEDURAL_TITLES.length);
  const colorIndex = Math.floor(rng() * PROCEDURAL_COLORS.length);
  const title = PROCEDURAL_TITLES[titleIndex] ?? { en: 'Pixel Mosaic', ru: 'Пиксельная мозаика' };
  const accentHex = PROCEDURAL_COLORS[colorIndex] ?? '#8b5cf6';

  return {
    id: `proc_${size}_${hashSeed(seed).toString(36)}`,
    size,
    title,
    category: { en: 'Generated', ru: 'Генерация' },
    accentHex,
    isProcedural: true,
    grid,
  };
}

export function selectPuzzleForSeed(
  mode: NonogramMode,
  seed: string,
  puzzleIndex: number,
  forceProcedural = false,
): NonogramPuzzle {
  const size = modeToSize(mode);
  const handcrafted = getHandcraftedPuzzles(mode);

  if (!forceProcedural && puzzleIndex >= 0 && puzzleIndex < handcrafted.length) {
    const picked = handcrafted[puzzleIndex];
    if (picked) return picked;
  }

  if (!forceProcedural && puzzleIndex < 0 && handcrafted.length > 0) {
    const hash = hashSeed(seed);
    // For daily/seeded runs on 5x5 and 10x10, mix handcrafted & procedural cleanly
    if (mode !== 'large_15x15' || hash % 4 === 0) {
      const idx = hash % handcrafted.length;
      const picked = handcrafted[idx];
      if (picked) return picked;
    }
  }

  return generateProceduralPuzzle(size, `${mode}:${seed}:${puzzleIndex}`);
}

export function computeLineRuns(cells: readonly boolean[]): number[] {
  const runs: number[] = [];
  let current = 0;
  for (const filled of cells) {
    if (filled) {
      current += 1;
    } else if (current > 0) {
      runs.push(current);
      current = 0;
    }
  }
  if (current > 0) {
    runs.push(current);
  }
  return runs.length > 0 ? runs : [0];
}

export function runsEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function computeBoardClues(grid: readonly (readonly boolean[])[]): BoardClues {
  const size = grid.length;
  const rows: ClueToken[][] = [];
  const cols: ClueToken[][] = [];

  for (let r = 0; r < size; r += 1) {
    const row = grid[r] ?? [];
    const runs = computeLineRuns(row);
    rows.push(
      runs.map((value, idx) => ({
        id: `r${r}-t${idx}-v${value}`,
        value,
      })),
    );
  }

  for (let c = 0; c < size; c += 1) {
    const colCells: boolean[] = [];
    for (let r = 0; r < size; r += 1) {
      colCells.push(Boolean(grid[r]?.[c]));
    }
    const runs = computeLineRuns(colCells);
    cols.push(
      runs.map((value, idx) => ({
        id: `c${c}-t${idx}-v${value}`,
        value,
      })),
    );
  }

  return { rows, cols };
}

export function isRowComplete(
  solution: readonly (readonly boolean[])[],
  board: readonly (readonly CellState[])[],
  rowIndex: number,
): boolean {
  const solRow = solution[rowIndex];
  const playerRow = board[rowIndex];
  if (!solRow || !playerRow) return false;
  const expected = computeLineRuns(solRow);
  const actual = computeLineRuns(playerRow.map((cell) => cell === 'filled'));
  return runsEqual(expected, actual);
}

export function isColComplete(
  solution: readonly (readonly boolean[])[],
  board: readonly (readonly CellState[])[],
  colIndex: number,
): boolean {
  const size = solution.length;
  const solCol: boolean[] = [];
  const playerCol: boolean[] = [];
  for (let r = 0; r < size; r += 1) {
    solCol.push(Boolean(solution[r]?.[colIndex]));
    playerCol.push(board[r]?.[colIndex] === 'filled');
  }
  return runsEqual(computeLineRuns(solCol), computeLineRuns(playerCol));
}

export function isPuzzleSolved(
  solution: readonly (readonly boolean[])[],
  board: readonly (readonly CellState[])[],
): boolean {
  const size = solution.length;
  for (let r = 0; r < size; r += 1) {
    if (!isRowComplete(solution, board, r)) return false;
  }
  for (let c = 0; c < size; c += 1) {
    if (!isColComplete(solution, board, c)) return false;
  }
  return true;
}

export function countFilledProgress(
  solution: readonly (readonly boolean[])[],
  board: readonly (readonly CellState[])[],
): { readonly found: number; readonly total: number } {
  let found = 0;
  let total = 0;
  const size = solution.length;
  for (let r = 0; r < size; r += 1) {
    const solRow = solution[r];
    const playerRow = board[r];
    if (!solRow || !playerRow) continue;
    for (let c = 0; c < size; c += 1) {
      if (solRow[c]) {
        total += 1;
        if (playerRow[c] === 'filled') {
          found += 1;
        }
      }
    }
  }
  return { found, total };
}

/**
 * Picks an unfinished row or column with the highest fill ratio (easiest to finish)
 * and selects a guaranteed filled or empty cell to reveal & lock.
 */
export function findSmartHint(
  solution: readonly (readonly boolean[])[],
  board: readonly (readonly CellState[])[],
): SmartHint | null {
  const size = solution.length;

  interface LineCandidate {
    readonly axis: 'row' | 'col';
    readonly index: number;
    readonly fillRatio: number;
    readonly remainingFilled: number;
    readonly unknownCells: readonly { readonly row: number; readonly col: number }[];
  }

  const candidates: LineCandidate[] = [];

  // Scan rows
  for (let r = 0; r < size; r += 1) {
    let totalFilled = 0;
    let foundFilled = 0;
    let knownCount = 0;
    const unknownCells: { row: number; col: number }[] = [];

    for (let c = 0; c < size; c += 1) {
      const isSolFilled = Boolean(solution[r]?.[c]);
      const cell = board[r]?.[c] ?? 'empty';
      if (isSolFilled) totalFilled += 1;
      if (cell === 'filled' && isSolFilled) {
        foundFilled += 1;
        knownCount += 1;
      } else if (cell === 'cross' && !isSolFilled) {
        knownCount += 1;
      } else {
        unknownCells.push({ row: r, col: c });
      }
    }

    const remainingFilled = Math.max(0, totalFilled - foundFilled);
    if (unknownCells.length > 0 && remainingFilled > 0) {
      const fillRatio = totalFilled > 0 ? foundFilled / totalFilled : knownCount / size;
      candidates.push({
        axis: 'row',
        index: r,
        fillRatio: fillRatio + (knownCount / size) * 0.25,
        remainingFilled,
        unknownCells,
      });
    }
  }

  // Scan columns
  for (let c = 0; c < size; c += 1) {
    let totalFilled = 0;
    let foundFilled = 0;
    let knownCount = 0;
    const unknownCells: { row: number; col: number }[] = [];

    for (let r = 0; r < size; r += 1) {
      const isSolFilled = Boolean(solution[r]?.[c]);
      const cell = board[r]?.[c] ?? 'empty';
      if (isSolFilled) totalFilled += 1;
      if (cell === 'filled' && isSolFilled) {
        foundFilled += 1;
        knownCount += 1;
      } else if (cell === 'cross' && !isSolFilled) {
        knownCount += 1;
      } else {
        unknownCells.push({ row: r, col: c });
      }
    }

    const remainingFilled = Math.max(0, totalFilled - foundFilled);
    if (unknownCells.length > 0 && remainingFilled > 0) {
      const fillRatio = totalFilled > 0 ? foundFilled / totalFilled : knownCount / size;
      candidates.push({
        axis: 'col',
        index: c,
        fillRatio: fillRatio + (knownCount / size) * 0.25,
        remainingFilled,
        unknownCells,
      });
    }
  }

  if (candidates.length === 0) {
    // Fallback: any remaining empty cell that hasn't been crossed
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const isSolFilled = Boolean(solution[r]?.[c]);
        const cell = board[r]?.[c] ?? 'empty';
        if (isSolFilled && cell !== 'filled') {
          return {
            row: r,
            col: c,
            isFilled: true,
            lineAxis: 'row',
            lineIndex: r,
            reasonKind: 'completes_block',
          };
        }
      }
    }
    return null;
  }

  candidates.sort((a, b) => {
    if (b.fillRatio !== a.fillRatio) return b.fillRatio - a.fillRatio;
    return a.remainingFilled - b.remainingFilled;
  });

  const best = candidates[0];
  if (!best) return null;

  // Prefer a filled cell in the chosen line (especially one that completes or extends a block)
  const filledUnknowns = best.unknownCells.filter(({ row, col }) => Boolean(solution[row]?.[col]));
  const chosen = filledUnknowns[0] ?? best.unknownCells[0];
  if (!chosen) return null;

  const isFilled = Boolean(solution[chosen.row]?.[chosen.col]);
  let reasonKind: HintReasonKind = 'marks_empty';

  if (isFilled) {
    if (best.remainingFilled === 1) {
      reasonKind = 'completes_block';
    } else {
      const hasFilledNeighbor =
        board[chosen.row - 1]?.[chosen.col] === 'filled' ||
        board[chosen.row + 1]?.[chosen.col] === 'filled' ||
        board[chosen.row]?.[chosen.col - 1] === 'filled' ||
        board[chosen.row]?.[chosen.col + 1] === 'filled';
      reasonKind = hasFilledNeighbor ? 'extends_block' : 'starts_block';
    }
  }

  return {
    row: chosen.row,
    col: chosen.col,
    isFilled,
    lineAxis: best.axis,
    lineIndex: best.index,
    reasonKind,
  };
}
