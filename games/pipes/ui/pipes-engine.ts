export type PipesModeId = 'grid_5x5' | 'grid_7x7' | 'grid_9x9';

export type PipeShape = 'end' | 'straight' | 'elbow' | 'tee' | 'cross';

/** Bitmask for pipe openings: N=1, E=2, S=4, W=8. */
export const DIR_N = 1;
export const DIR_E = 2;
export const DIR_S = 4;
export const DIR_W = 8;

interface DirectionDelta {
  readonly bit: number;
  readonly opp: number;
  readonly dr: number;
  readonly dc: number;
}

const DIRECTIONS: readonly DirectionDelta[] = [
  { bit: DIR_N, opp: DIR_S, dr: -1, dc: 0 },
  { bit: DIR_E, opp: DIR_W, dr: 0, dc: 1 },
  { bit: DIR_S, opp: DIR_N, dr: 1, dc: 0 },
  { bit: DIR_W, opp: DIR_E, dr: 0, dc: -1 },
];

export interface PipeTileState {
  readonly id: string;
  readonly index: number;
  readonly row: number;
  readonly col: number;
  readonly shape: PipeShape;
  readonly solvedRotation: number;
  /** Effective rotation in [0, 3] clockwise 90-deg steps from base shape. */
  readonly rotation: number;
  /** Monotonic clockwise quarter-turn counter for smooth CSS animation without wrap-back. */
  readonly visualTurns: number;
  readonly isSource: boolean;
  readonly locked: boolean;
  readonly pinnedByHint: boolean;
}

export interface PipesPuzzle {
  readonly size: number;
  readonly modeId: PipesModeId;
  readonly seed: string;
  readonly sourceIndex: number;
  readonly parMoves: number;
  readonly tiles: readonly PipeTileState[];
}

export interface BoardEvaluation {
  readonly powered: readonly boolean[];
  readonly poweredCount: number;
  readonly leaks: readonly boolean[];
  readonly leakCount: number;
  readonly inLoop: readonly boolean[];
  readonly hasLoop: boolean;
  readonly isSolved: boolean;
}

export interface SmartHintTarget {
  readonly index: number;
  readonly row: number;
  readonly col: number;
  readonly shape: PipeShape;
  readonly targetRotation: number;
  readonly deltaTurns: number;
  readonly wasAdjacentToWater: boolean;
}

export function normalizePipesMode(modeId: string): PipesModeId {
  if (modeId === 'grid_5x5' || modeId === 'grid_7x7' || modeId === 'grid_9x9') {
    return modeId;
  }
  return 'grid_7x7';
}

export function modeToGridSize(modeId: PipesModeId): number {
  switch (modeId) {
    case 'grid_5x5':
      return 5;
    case 'grid_9x9':
      return 9;
    default:
      return 7;
  }
}

/** Deterministic FNV-1a 32-bit hash for string seeds. */
function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 deterministic PRNG returning values in [0, 1). */
function createRng(seed: string): () => number {
  let state = hashSeed(seed) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rotate a 4-bit NESW mask clockwise by `steps` quarter-turns. */
export function rotateMask(mask: number, steps: number): number {
  const s = ((steps % 4) + 4) % 4;
  let current = mask & 0xf;
  for (let i = 0; i < s; i += 1) {
    const n = current & DIR_N ? DIR_E : 0;
    const e = current & DIR_E ? DIR_S : 0;
    const south = current & DIR_S ? DIR_W : 0;
    const w = current & DIR_W ? DIR_N : 0;
    current = n | e | south | w;
  }
  return current;
}

/** Base bitmask at rotation 0 for each pipe shape. */
export function baseMaskForShape(shape: PipeShape): number {
  switch (shape) {
    case 'end':
      return DIR_N;
    case 'straight':
      return DIR_N | DIR_S;
    case 'elbow':
      return DIR_N | DIR_E;
    case 'tee':
      return DIR_N | DIR_E | DIR_W;
    case 'cross':
      return DIR_N | DIR_E | DIR_S | DIR_W;
  }
}

/** Rotational symmetry period (number of distinct visual orientations). */
export function shapePeriod(shape: PipeShape): number {
  switch (shape) {
    case 'cross':
      return 1;
    case 'straight':
      return 2;
    default:
      return 4;
  }
}

export function tileMask(tile: PipeTileState): number {
  return rotateMask(baseMaskForShape(tile.shape), tile.rotation);
}

export function isTileAligned(tile: PipeTileState): boolean {
  const period = shapePeriod(tile.shape);
  return tile.rotation % period === tile.solvedRotation % period;
}

export function clockwiseTurnsToSolved(tile: PipeTileState): number {
  const period = shapePeriod(tile.shape);
  if (period === 1) return 0;
  const current = ((tile.rotation % period) + period) % period;
  const target = ((tile.solvedRotation % period) + period) % period;
  return (target - current + period) % period;
}

function classifyMask(mask: number): { readonly shape: PipeShape; readonly rotation: number } {
  const shapes: readonly PipeShape[] = ['end', 'straight', 'elbow', 'tee', 'cross'];
  for (const shape of shapes) {
    const base = baseMaskForShape(shape);
    for (let rot = 0; rot < 4; rot += 1) {
      if (rotateMask(base, rot) === mask) {
        return { shape, rotation: rot };
      }
    }
  }
  return { shape: 'cross', rotation: 0 };
}

/**
 * Generates a guaranteed-solvable Pipes puzzle using a seeded randomized
 * Prim/DFS spanning tree rooted at the center Water Source tile.
 */
export function generatePipesPuzzle(modeId: PipesModeId, seed: string): PipesPuzzle {
  const size = modeToGridSize(modeId);
  const total = size * size;
  const rng = createRng(`${modeId}:${seed}`);

  const sourceRow = Math.floor(size / 2);
  const sourceCol = Math.floor(size / 2);
  const sourceIndex = sourceRow * size + sourceCol;

  const masks = new Array<number>(total).fill(0);
  const visited = new Array<boolean>(total).fill(false);

  // Randomized Prim's spanning tree with slight branchiness bias for interesting shapes
  interface FrontierEdge {
    readonly from: number;
    readonly to: number;
    readonly dirBit: number;
    readonly oppBit: number;
  }

  visited[sourceIndex] = true;
  const frontier: FrontierEdge[] = [];

  const pushNeighbors = (idx: number) => {
    const r = Math.floor(idx / size);
    const c = idx % size;
    for (const d of DIRECTIONS) {
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const nIdx = nr * size + nc;
      if (!visited[nIdx]) {
        frontier.push({ from: idx, to: nIdx, dirBit: d.bit, oppBit: d.opp });
      }
    }
  };

  pushNeighbors(sourceIndex);

  while (frontier.length > 0) {
    // Mix Prim (random edge) and DFS (recent edge) 70/30 for balanced corridors & junctions
    const pickRecent = rng() < 0.3 && frontier.length > 1;
    const pickIdx = pickRecent
      ? frontier.length - 1 - Math.floor(rng() * Math.min(3, frontier.length))
      : Math.floor(rng() * frontier.length);

    const edge = frontier[pickIdx];
    const last = frontier.pop();
    if (last && pickIdx < frontier.length) {
      frontier[pickIdx] = last;
    }
    if (!edge || visited[edge.to]) continue;

    visited[edge.to] = true;
    masks[edge.from] = (masks[edge.from] ?? 0) | edge.dirBit;
    masks[edge.to] = (masks[edge.to] ?? 0) | edge.oppBit;
    pushNeighbors(edge.to);
  }

  // Convert masks into tile states and scramble rotations deterministically
  const tiles: PipeTileState[] = [];
  let parMoves = 0;

  for (let idx = 0; idx < total; idx += 1) {
    const row = Math.floor(idx / size);
    const col = idx % size;
    const mask = masks[idx] ?? 0;
    const { shape, rotation: solvedRotation } = classifyMask(mask);
    const period = shapePeriod(shape);

    let initialRotation = solvedRotation;
    if (period > 1) {
      // 82% chance to scramble non-cross tiles so board starts engaging
      if (rng() < 0.82) {
        const offset = 1 + Math.floor(rng() * (period - 1));
        initialRotation = (solvedRotation + offset) % 4;
      }
    }

    const tile: PipeTileState = {
      id: `r${row}-c${col}`,
      index: idx,
      row,
      col,
      shape,
      solvedRotation,
      rotation: initialRotation,
      visualTurns: initialRotation,
      isSource: idx === sourceIndex,
      locked: false,
      pinnedByHint: false,
    };

    parMoves += clockwiseTurnsToSolved(tile);
    tiles.push(tile);
  }

  // Guarantee the board is never already solved on load
  const initialEval = evaluateBoard(size, sourceIndex, tiles);
  if (initialEval.isSolved) {
    for (let idx = 0; idx < total; idx += 1) {
      const tile = tiles[idx];
      if (tile && shapePeriod(tile.shape) > 1) {
        const nextRot = (tile.rotation + 1) % 4;
        const rotatedTile: PipeTileState = {
          ...tile,
          rotation: nextRot,
          visualTurns: tile.visualTurns + 1,
        };
        tiles[idx] = rotatedTile;
        parMoves += clockwiseTurnsToSolved(rotatedTile);
        break;
      }
    }
  }

  return {
    size,
    modeId,
    seed,
    sourceIndex,
    parMoves: Math.max(1, parMoves),
    tiles,
  };
}

/**
 * Evaluates live water propagation via BFS from the central source,
 * identifies open leaks on powered pipes, and detects closed loops.
 */
export function evaluateBoard(
  size: number,
  sourceIndex: number,
  tiles: readonly PipeTileState[],
): BoardEvaluation {
  const total = size * size;
  const powered = new Array<boolean>(total).fill(false);
  const leaks = new Array<boolean>(total).fill(false);
  const inLoop = new Array<boolean>(total).fill(false);
  const masks = tiles.map((tile) => tileMask(tile));

  // Build adjacency for mutually connected pipe ports
  const adj: number[][] = Array.from({ length: total }, () => []);
  for (let idx = 0; idx < total; idx += 1) {
    const r = Math.floor(idx / size);
    const c = idx % size;
    const mask = masks[idx] ?? 0;

    for (const d of DIRECTIONS) {
      if ((mask & d.bit) === 0) continue;
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
        continue;
      }
      const nIdx = nr * size + nc;
      const nMask = masks[nIdx] ?? 0;
      if ((nMask & d.opp) !== 0) {
        adj[idx]?.push(nIdx);
      }
    }
  }

  // BFS from source
  const queue: number[] = [];
  if (sourceIndex >= 0 && sourceIndex < total) {
    powered[sourceIndex] = true;
    queue.push(sourceIndex);
  }

  let head = 0;
  let poweredCount = 0;
  while (head < queue.length) {
    const cur = queue[head];
    head += 1;
    if (cur === undefined) break;
    poweredCount += 1;

    const neighbors = adj[cur] ?? [];
    for (const next of neighbors) {
      if (!powered[next]) {
        powered[next] = true;
        queue.push(next);
      }
    }
  }

  // Check leaks on powered tiles (any open port not connected to a matching neighbor)
  let leakCount = 0;
  for (let idx = 0; idx < total; idx += 1) {
    if (!powered[idx]) continue;
    const mask = masks[idx] ?? 0;
    let portCount = 0;
    for (const d of DIRECTIONS) {
      if ((mask & d.bit) !== 0) portCount += 1;
    }
    const connectedPorts = adj[idx]?.length ?? 0;
    if (connectedPorts < portCount) {
      leaks[idx] = true;
      leakCount += portCount - connectedPorts;
    }
  }

  // Detect closed loops in the powered subgraph via degree-1 leaf peeling (Kahn's core)
  const degree = new Array<number>(total).fill(0);
  const peelQueue: number[] = [];
  const peeled = new Array<boolean>(total).fill(false);

  for (let idx = 0; idx < total; idx += 1) {
    if (!powered[idx]) {
      peeled[idx] = true;
      continue;
    }
    const deg = adj[idx]?.length ?? 0;
    degree[idx] = deg;
    if (deg <= 1) {
      peelQueue.push(idx);
      peeled[idx] = true;
    }
  }

  let peelHead = 0;
  while (peelHead < peelQueue.length) {
    const cur = peelQueue[peelHead];
    peelHead += 1;
    if (cur === undefined) break;

    for (const next of adj[cur] ?? []) {
      if (peeled[next]) continue;
      const nextDeg = (degree[next] ?? 0) - 1;
      degree[next] = nextDeg;
      if (nextDeg <= 1) {
        peeled[next] = true;
        peelQueue.push(next);
      }
    }
  }

  let hasLoop = false;
  for (let idx = 0; idx < total; idx += 1) {
    if (powered[idx] && !peeled[idx]) {
      inLoop[idx] = true;
      hasLoop = true;
    }
  }

  const isSolved = poweredCount === total && leakCount === 0 && !hasLoop;

  return {
    powered,
    poweredCount,
    leaks,
    leakCount,
    inLoop,
    hasLoop,
    isSolved,
  };
}

/**
 * Finds the best unlocked misoriented tile for a Smart Logical Hint.
 * Strongly prefers tiles adjacent to the currently flowing water network
 * so aligning them visibly extends the cyan water flow.
 */
export function findSmartHint(
  size: number,
  tiles: readonly PipeTileState[],
  evaluation: BoardEvaluation,
): SmartHintTarget | null {
  let bestCandidate: {
    readonly tile: PipeTileState;
    readonly score: number;
    readonly adjacentToWater: boolean;
  } | null = null;

  const shapePriority = (shape: PipeShape): number => {
    switch (shape) {
      case 'tee':
        return 4;
      case 'elbow':
        return 3;
      case 'straight':
        return 2;
      case 'end':
        return 1;
      case 'cross':
        return 0;
    }
  };

  for (const tile of tiles) {
    if (tile.locked || isTileAligned(tile)) continue;

    // Check if tile itself is powered (e.g., source or leaky powered tile) or adjacent to powered water
    let adjacentToWater = evaluation.powered[tile.index] === true;
    let poweredNeighborCount = 0;

    for (const d of DIRECTIONS) {
      const nr = tile.row + d.dr;
      const nc = tile.col + d.dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      const nIdx = nr * size + nc;
      if (evaluation.powered[nIdx]) {
        adjacentToWater = true;
        poweredNeighborCount += 1;
      }
    }

    const sourceBonus = tile.isSource ? 1000 : 0;
    const waterBonus = adjacentToWater ? 500 + poweredNeighborCount * 40 : 0;
    const leakBonus = evaluation.leaks[tile.index] ? 120 : 0;
    const priority = sourceBonus + waterBonus + leakBonus + shapePriority(tile.shape) * 10;

    if (!bestCandidate || priority > bestCandidate.score) {
      bestCandidate = {
        tile,
        score: priority,
        adjacentToWater,
      };
    }
  }

  if (!bestCandidate) {
    return null;
  }

  const { tile, adjacentToWater } = bestCandidate;
  const deltaTurns = clockwiseTurnsToSolved(tile);

  return {
    index: tile.index,
    row: tile.row,
    col: tile.col,
    shape: tile.shape,
    targetRotation: tile.solvedRotation,
    deltaTurns,
    wasAdjacentToWater: adjacentToWater,
  };
}

/** Calculates final score (capped at 50,000) from grid size, move efficiency, time, and hints. */
export function computePipesScore(params: {
  readonly modeId: PipesModeId;
  readonly moves: number;
  readonly parMoves: number;
  readonly durationMs: number;
  readonly hintsUsed: number;
}): number {
  const baseByMode: Record<PipesModeId, number> = {
    grid_5x5: 3000,
    grid_7x7: 6500,
    grid_9x9: 12000,
  };
  const targetSecByMode: Record<PipesModeId, number> = {
    grid_5x5: 35,
    grid_7x7: 90,
    grid_9x9: 180,
  };

  const base = baseByMode[params.modeId];
  const efficiencyRatio = params.parMoves / Math.max(params.moves, params.parMoves, 1);
  const efficiencyBonus = Math.round(efficiencyRatio * 4000);

  const elapsedSec = Math.max(1, params.durationMs / 1000);
  const targetSec = targetSecByMode[params.modeId];
  const speedRatio = Math.min(1, targetSec / Math.max(elapsedSec, targetSec * 0.35));
  const speedBonus = Math.round(speedRatio * 3000);

  const hintPenalty = params.hintsUsed * 300;
  const raw = Math.max(500, base + efficiencyBonus + speedBonus - hintPenalty);

  return Math.min(50000, raw);
}
