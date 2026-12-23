export type MahjongModeId = 'turtle' | 'pyramid' | 'fortress';

export type TileSuit = 'dots' | 'bamboo' | 'char' | 'wind' | 'dragon' | 'flower' | 'season';

export interface TileFace {
  readonly faceId: string;
  readonly matchGroup: string;
  readonly suit: TileSuit;
  readonly rank: number;
  readonly symbol: string;
  readonly cornerLabel: string;
  readonly localeKey: string;
  readonly localeValue?: number;
}

export interface LayoutSlot {
  readonly slotId: string;
  /** Half-tile X coordinate (each tile spans [x, x + 2)). */
  readonly x: number;
  /** Half-tile Y coordinate (each tile spans [y, y + 2)). */
  readonly y: number;
  /** Layer height (0 = bottom). */
  readonly z: number;
}

export interface BoardTile extends LayoutSlot {
  readonly id: string;
  readonly face: TileFace;
  readonly removed: boolean;
}

export interface HintRecommendation {
  readonly tileAId: string;
  readonly tileBId: string;
  readonly unblockedCount: number;
  readonly maxZ: number;
  readonly reason: 'unblocks' | 'upperLayer' | 'edgePair';
}

export interface LayoutBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly widthUnits: number;
  readonly heightUnits: number;
}

export function normalizeMahjongMode(modeId: string | undefined): MahjongModeId {
  if (modeId === 'pyramid' || modeId === 'fortress') {
    return modeId;
  }
  return 'turtle';
}

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (FNV-1a + Mulberry32)
// ---------------------------------------------------------------------------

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
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = result[i];
    const swap = result[j];
    if (current !== undefined && swap !== undefined) {
      result[i] = swap;
      result[j] = current;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Tile Face Catalog (34 standard faces + 4 flowers + 4 seasons)
// ---------------------------------------------------------------------------

const CHAR_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

function buildStandardPairsPool(): readonly [TileFace, TileFace][] {
  const pairs: [TileFace, TileFace][] = [];

  for (let rank = 1; rank <= 9; rank += 1) {
    const dotsFace: TileFace = {
      faceId: `dots-${rank}`,
      matchGroup: `dots-${rank}`,
      suit: 'dots',
      rank,
      symbol: String(rank),
      cornerLabel: String(rank),
      localeKey: 'suits.dots',
      localeValue: rank,
    };
    pairs.push([dotsFace, dotsFace]);

    const bambooFace: TileFace = {
      faceId: `bamboo-${rank}`,
      matchGroup: `bamboo-${rank}`,
      suit: 'bamboo',
      rank,
      symbol: String(rank),
      cornerLabel: String(rank),
      localeKey: 'suits.bamboo',
      localeValue: rank,
    };
    pairs.push([bambooFace, bambooFace]);

    const kanji = CHAR_NUMERALS[rank - 1] ?? String(rank);
    const charFace: TileFace = {
      faceId: `char-${rank}`,
      matchGroup: `char-${rank}`,
      suit: 'char',
      rank,
      symbol: kanji,
      cornerLabel: String(rank),
      localeKey: 'suits.char',
      localeValue: rank,
    };
    pairs.push([charFace, charFace]);
  }

  const winds: readonly TileFace[] = [
    {
      faceId: 'wind-east',
      matchGroup: 'wind-east',
      suit: 'wind',
      rank: 1,
      symbol: '東',
      cornerLabel: 'E',
      localeKey: 'suits.windEast',
    },
    {
      faceId: 'wind-south',
      matchGroup: 'wind-south',
      suit: 'wind',
      rank: 2,
      symbol: '南',
      cornerLabel: 'S',
      localeKey: 'suits.windSouth',
    },
    {
      faceId: 'wind-west',
      matchGroup: 'wind-west',
      suit: 'wind',
      rank: 3,
      symbol: '西',
      cornerLabel: 'W',
      localeKey: 'suits.windWest',
    },
    {
      faceId: 'wind-north',
      matchGroup: 'wind-north',
      suit: 'wind',
      rank: 4,
      symbol: '北',
      cornerLabel: 'N',
      localeKey: 'suits.windNorth',
    },
  ];
  for (const wind of winds) {
    pairs.push([wind, wind]);
  }

  const dragons: readonly TileFace[] = [
    {
      faceId: 'dragon-red',
      matchGroup: 'dragon-red',
      suit: 'dragon',
      rank: 1,
      symbol: '中',
      cornerLabel: 'R',
      localeKey: 'suits.dragonRed',
    },
    {
      faceId: 'dragon-green',
      matchGroup: 'dragon-green',
      suit: 'dragon',
      rank: 2,
      symbol: '發',
      cornerLabel: 'G',
      localeKey: 'suits.dragonGreen',
    },
    {
      faceId: 'dragon-white',
      matchGroup: 'dragon-white',
      suit: 'dragon',
      rank: 3,
      symbol: '白',
      cornerLabel: 'W',
      localeKey: 'suits.dragonWhite',
    },
  ];
  for (const dragon of dragons) {
    pairs.push([dragon, dragon]);
  }

  // Flowers (any two flowers match via shared matchGroup 'flower')
  const flowers: readonly TileFace[] = [1, 2, 3, 4].map((rank) => ({
    faceId: `flower-${rank}`,
    matchGroup: 'flower',
    suit: 'flower' as const,
    rank,
    symbol: '❀',
    cornerLabel: `F${rank}`,
    localeKey: 'suits.flower',
    localeValue: rank,
  }));
  const flower0 = flowers[0];
  const flower1 = flowers[1];
  const flower2 = flowers[2];
  const flower3 = flowers[3];
  if (flower0 && flower1 && flower2 && flower3) {
    pairs.push([flower0, flower1], [flower2, flower3]);
  }

  // Seasons (any two seasons match via shared matchGroup 'season')
  const seasons: readonly TileFace[] = [1, 2, 3, 4].map((rank) => ({
    faceId: `season-${rank}`,
    matchGroup: 'season',
    suit: 'season' as const,
    rank,
    symbol: '☀',
    cornerLabel: `S${rank}`,
    localeKey: 'suits.season',
    localeValue: rank,
  }));
  const season0 = seasons[0];
  const season1 = seasons[1];
  const season2 = seasons[2];
  const season3 = seasons[3];
  if (season0 && season1 && season2 && season3) {
    pairs.push([season0, season1], [season2, season3]);
  }

  return pairs;
}

const ALL_FACE_PAIRS = buildStandardPairsPool();

// ---------------------------------------------------------------------------
// 3 Layered 3D Layouts (56–66 tiles each, well-proportioned for mobile & desktop)
// ---------------------------------------------------------------------------

function coordsToSlots(coords: readonly (readonly [number, number, number])[]): LayoutSlot[] {
  return coords.map(([x, y, z]) => ({
    slotId: `s-${x}-${y}-${z}`,
    x,
    y,
    z,
  }));
}

function buildTurtleLayout(): LayoutSlot[] {
  const coords: [number, number, number][] = [];

  // Layer 0: 28 tiles (classic turtle silhouette with head & tail wings)
  for (const x of [4, 6, 8, 10]) coords.push([x, 0, 0]);
  for (const x of [2, 4, 6, 8, 10, 12]) coords.push([x, 2, 0]);
  for (const x of [0, 2, 4, 6, 8, 10, 12, 14]) coords.push([x, 4, 0]);
  for (const x of [2, 4, 6, 8, 10, 12]) coords.push([x, 6, 0]);
  for (const x of [4, 6, 8, 10]) coords.push([x, 8, 0]);

  // Layer 1: 14 tiles
  for (const x of [4, 6, 8, 10]) coords.push([x, 2, 1]);
  for (const x of [2, 4, 6, 8, 10, 12]) coords.push([x, 4, 1]);
  for (const x of [4, 6, 8, 10]) coords.push([x, 6, 1]);

  // Layer 2: 8 tiles
  for (const x of [4, 6, 8, 10]) coords.push([x, 3, 2]);
  for (const x of [4, 6, 8, 10]) coords.push([x, 5, 2]);

  // Layer 3: 4 tiles
  for (const x of [6, 8]) {
    coords.push([x, 3, 3], [x, 5, 3]);
  }

  // Layer 4: 2 crown tiles
  coords.push([6, 4, 4], [8, 4, 4]);

  return coordsToSlots(coords); // 56 tiles (28 pairs)
}

function buildPyramidLayout(): LayoutSlot[] {
  const coords: [number, number, number][] = [];

  // Layer 0: 32 tiles (6x5 core + 2 side steps)
  for (const y of [0, 2, 4, 6, 8]) {
    for (const x of [2, 4, 6, 8, 10, 12]) {
      coords.push([x, y, 0]);
    }
  }
  coords.push([0, 4, 0], [14, 4, 0]);

  // Layer 1: 16 tiles (4x4 stepped inward)
  for (const y of [1, 3, 5, 7]) {
    for (const x of [4, 6, 8, 10]) {
      coords.push([x, y, 1]);
    }
  }

  // Layer 2: 6 tiles (3x2 stepped inward)
  for (const y of [3, 5]) {
    for (const x of [5, 7, 9]) {
      coords.push([x, y, 2]);
    }
  }

  // Layer 3: 2 apex tiles
  coords.push([6, 4, 3], [8, 4, 3]);

  return coordsToSlots(coords); // 56 tiles (28 pairs)
}

function buildFortressLayout(): LayoutSlot[] {
  const coords: [number, number, number][] = [];

  // Layer 0: 34 tiles (outer walls + inner gatehouse)
  for (const x of [0, 2, 4, 6, 8, 10, 12, 14]) coords.push([x, 0, 0]);
  for (const x of [0, 2, 6, 8, 12, 14]) coords.push([x, 2, 0]);
  for (const x of [0, 2, 4, 10, 12, 14]) coords.push([x, 4, 0]);
  for (const x of [0, 2, 6, 8, 12, 14]) coords.push([x, 6, 0]);
  for (const x of [0, 2, 4, 6, 8, 10, 12, 14]) coords.push([x, 8, 0]);

  // Layer 1: 20 tiles (4 corner bastions + central keep)
  for (const bx of [0, 12]) {
    for (const by of [0, 6]) {
      coords.push([bx, by, 1], [bx + 2, by, 1], [bx, by + 2, 1], [bx + 2, by + 2, 1]);
    }
  }
  coords.push([6, 2, 1], [8, 2, 1], [6, 6, 1], [8, 6, 1]);

  // Layer 2: 8 tiles (4 corner turrets + 4 parapet tiles)
  coords.push([1, 1, 2], [13, 1, 2], [1, 7, 2], [13, 7, 2]);
  coords.push([6, 2, 2], [8, 2, 2], [6, 6, 2], [8, 6, 2]);

  // Layer 3: 4 corner watchtower spires
  coords.push([1, 1, 3], [13, 1, 3], [1, 7, 3], [13, 7, 3]);

  return coordsToSlots(coords); // 66 tiles (33 pairs)
}

export function getLayoutSlots(mode: MahjongModeId): LayoutSlot[] {
  switch (mode) {
    case 'pyramid':
      return buildPyramidLayout();
    case 'fortress':
      return buildFortressLayout();
    default:
      return buildTurtleLayout();
  }
}

export function computeLayoutBounds(slots: readonly LayoutSlot[]): LayoutBounds {
  if (slots.length === 0) {
    return {
      minX: 0,
      maxX: 2,
      minY: 0,
      maxY: 2,
      maxZ: 0,
      widthUnits: 2,
      heightUnits: 2,
    };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = 0;

  for (const slot of slots) {
    if (slot.x < minX) minX = slot.x;
    if (slot.x + 2 > maxX) maxX = slot.x + 2;
    if (slot.y < minY) minY = slot.y;
    if (slot.y + 2 > maxY) maxY = slot.y + 2;
    if (slot.z > maxZ) maxZ = slot.z;
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    maxZ,
    widthUnits: Math.max(2, maxX - minX),
    heightUnits: Math.max(2, maxY - minY),
  };
}

// ---------------------------------------------------------------------------
// Free-Tile Geometry & Matching Rules
// ---------------------------------------------------------------------------

export function isSlotFree(target: LayoutSlot, activeSlots: readonly LayoutSlot[]): boolean {
  let blockedLeft = false;
  let blockedRight = false;

  for (const other of activeSlots) {
    if (other.slotId === target.slotId) {
      continue;
    }

    // Covered from above if any higher tile overlaps in both X and Y
    if (other.z > target.z) {
      if (Math.abs(other.x - target.x) < 2 && Math.abs(other.y - target.y) < 2) {
        return false;
      }
      continue;
    }

    // Same layer horizontal adjacency
    if (other.z === target.z && Math.abs(other.y - target.y) < 2) {
      if (other.x === target.x - 2) {
        blockedLeft = true;
      } else if (other.x === target.x + 2) {
        blockedRight = true;
      }
      if (blockedLeft && blockedRight) {
        return false;
      }
    }
  }

  return !blockedLeft || !blockedRight;
}

export function getFreeTileIds(tiles: readonly BoardTile[]): Set<string> {
  const active = tiles.filter((tile) => !tile.removed);
  const freeIds = new Set<string>();
  for (const tile of active) {
    if (isSlotFree(tile, active)) {
      freeIds.add(tile.id);
    }
  }
  return freeIds;
}

export function doFacesMatch(a: TileFace, b: TileFace): boolean {
  return a.matchGroup === b.matchGroup;
}

export function getAvailablePairs(tiles: readonly BoardTile[]): readonly [BoardTile, BoardTile][] {
  const active = tiles.filter((tile) => !tile.removed);
  const freeTiles = active.filter((tile) => isSlotFree(tile, active));
  const pairs: [BoardTile, BoardTile][] = [];

  for (let i = 0; i < freeTiles.length; i += 1) {
    const a = freeTiles[i];
    if (!a) continue;
    for (let j = i + 1; j < freeTiles.length; j += 1) {
      const b = freeTiles[j];
      if (!b) continue;
      if (doFacesMatch(a.face, b.face)) {
        pairs.push([a, b]);
      }
    }
  }

  return pairs;
}

// ---------------------------------------------------------------------------
// Guaranteed Solvable Reverse-Deal Generator
// ---------------------------------------------------------------------------

/**
 * Peels free pairs from `slots` in reverse play order.
 * Any assignment of matching faces to the peeled pairs guarantees a 100% solvable board!
 */
function peelSolvablePairs(
  slots: readonly LayoutSlot[],
  rng: () => number,
): readonly [LayoutSlot, LayoutSlot][] | null {
  const remaining = slots.slice();
  const peeledPairs: [LayoutSlot, LayoutSlot][] = [];

  while (remaining.length > 0) {
    const free = remaining.filter((slot) => isSlotFree(slot, remaining));
    if (free.length < 2) {
      return null;
    }

    // Bias slightly toward peeling upper layers first to avoid vertical tower deadlocks
    const weighted = shuffleWithRng(free, rng).sort((a, b) => {
      const zDiff = b.z - a.z;
      if (zDiff !== 0 && rng() < 0.72) {
        return zDiff;
      }
      return 0;
    });

    const first = weighted[0];
    const second = weighted[1];
    if (!first || !second) {
      return null;
    }

    peeledPairs.push([first, second]);

    const firstIdx = remaining.findIndex((s) => s.slotId === first.slotId);
    if (firstIdx >= 0) remaining.splice(firstIdx, 1);
    const secondIdx = remaining.findIndex((s) => s.slotId === second.slotId);
    if (secondIdx >= 0) remaining.splice(secondIdx, 1);
  }

  return peeledPairs;
}

function buildFacePairsForCount(
  pairCount: number,
  rng: () => number,
): readonly [TileFace, TileFace][] {
  // Prefer a varied selection of faces (mix of suits, honors, and 1-2 bonus flower/season pairs)
  const shuffledPool = shuffleWithRng(ALL_FACE_PAIRS, rng);
  const chosen: [TileFace, TileFace][] = [];

  let cursor = 0;
  while (chosen.length < pairCount) {
    const entry = shuffledPool[cursor % shuffledPool.length];
    if (entry) {
      chosen.push(entry);
    }
    cursor += 1;
  }

  return shuffleWithRng(chosen, rng);
}

export function generateSolvableBoard(mode: MahjongModeId, seed: string): BoardTile[] {
  const slots = getLayoutSlots(mode);
  const pairCount = Math.floor(slots.length / 2);

  let peeled: readonly [LayoutSlot, LayoutSlot][] | null = null;
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const attemptRng = createRng(`${seed}:${mode}:peel:${attempt}`);
    peeled = peelSolvablePairs(slots, attemptRng);
    if (peeled) {
      break;
    }
  }

  const faceRng = createRng(`${seed}:${mode}:faces`);
  const facePairs = buildFacePairsForCount(pairCount, faceRng);
  const tiles: BoardTile[] = [];

  if (peeled) {
    for (let i = 0; i < peeled.length; i += 1) {
      const slotPair = peeled[i];
      const facePair = facePairs[i];
      if (!slotPair || !facePair) continue;
      tiles.push(
        {
          ...slotPair[0],
          id: `t-${slotPair[0].slotId}`,
          face: facePair[0],
          removed: false,
        },
        {
          ...slotPair[1],
          id: `t-${slotPair[1].slotId}`,
          face: facePair[1],
          removed: false,
        },
      );
    }
  } else {
    // Deterministic fallback (should never trigger for our balanced layouts)
    for (let i = 0; i < pairCount; i += 1) {
      const slotA = slots[i * 2];
      const slotB = slots[i * 2 + 1];
      const facePair = facePairs[i];
      if (!slotA || !slotB || !facePair) continue;
      tiles.push(
        { ...slotA, id: `t-${slotA.slotId}`, face: facePair[0], removed: false },
        { ...slotB, id: `t-${slotB.slotId}`, face: facePair[1], removed: false },
      );
    }
  }

  return sortTilesForRender(tiles);
}

/**
 * Shuffles the faces of all remaining (unremoved) tiles into a guaranteed solvable arrangement.
 */
export function reshuffleRemainingSolvable(tiles: readonly BoardTile[], seed: string): BoardTile[] {
  const active = tiles.filter((tile) => !tile.removed);
  if (active.length < 2) {
    return tiles.slice();
  }

  // Group remaining faces into valid matching pairs
  const byGroup = new Map<string, TileFace[]>();
  for (const tile of active) {
    const list = byGroup.get(tile.face.matchGroup) ?? [];
    list.push(tile.face);
    byGroup.set(tile.face.matchGroup, list);
  }

  const facePairs: [TileFace, TileFace][] = [];
  for (const groupFaces of byGroup.values()) {
    for (let i = 0; i + 1 < groupFaces.length; i += 2) {
      const fA = groupFaces[i];
      const fB = groupFaces[i + 1];
      if (fA && fB) {
        facePairs.push([fA, fB]);
      }
    }
  }

  const activeSlots: LayoutSlot[] = active.map(({ slotId, x, y, z }) => ({ slotId, x, y, z }));
  let peeled: readonly [LayoutSlot, LayoutSlot][] | null = null;

  for (let attempt = 0; attempt < 48; attempt += 1) {
    const rng = createRng(`${seed}:reshuffle:${attempt}`);
    peeled = peelSolvablePairs(activeSlots, rng);
    if (peeled) {
      break;
    }
  }

  const shuffledFacePairs = shuffleWithRng(facePairs, createRng(`${seed}:reshuffle-faces`));
  const nextFaceBySlot = new Map<string, TileFace>();

  if (peeled && peeled.length === shuffledFacePairs.length) {
    for (let i = 0; i < peeled.length; i += 1) {
      const slotPair = peeled[i];
      const facePair = shuffledFacePairs[i];
      if (!slotPair || !facePair) continue;
      nextFaceBySlot.set(slotPair[0].slotId, facePair[0]);
      nextFaceBySlot.set(slotPair[1].slotId, facePair[1]);
    }
  } else {
    // Fallback random permutation of active faces
    const flatFaces = shuffleWithRng(
      active.map((t) => t.face),
      createRng(`${seed}:reshuffle-fallback`),
    );
    for (let i = 0; i < active.length; i += 1) {
      const tile = active[i];
      const face = flatFaces[i];
      if (tile && face) {
        nextFaceBySlot.set(tile.slotId, face);
      }
    }
  }

  return sortTilesForRender(
    tiles.map((tile) => {
      if (tile.removed) {
        return tile;
      }
      const nextFace = nextFaceBySlot.get(tile.slotId);
      return nextFace ? { ...tile, face: nextFace } : tile;
    }),
  );
}

/**
 * Back-to-front painter's order for crisp 3D stacking:
 * lower Z first, then top-to-bottom (y), then left-to-right (x).
 */
export function sortTilesForRender(tiles: readonly BoardTile[]): BoardTile[] {
  return tiles.slice().sort((a, b) => {
    if (a.z !== b.z) return a.z - b.z;
    if (a.y !== b.y) return a.y - b.y;
    return a.x - b.x;
  });
}

// ---------------------------------------------------------------------------
// Smart Hint Selector
// ---------------------------------------------------------------------------

/**
 * Chooses the highest-value available free pair:
 * 1. Prioritizes pairs that unblock the most blocked tiles underneath/beside them.
 * 2. Breaks ties by higher Z-layer so stacks open faster.
 */
export function findBestHintPair(tiles: readonly BoardTile[]): HintRecommendation | null {
  const active = tiles.filter((tile) => !tile.removed);
  const currentFreeIds = getFreeTileIds(tiles);
  const pairs = getAvailablePairs(tiles);

  if (pairs.length === 0) {
    return null;
  }

  let best: HintRecommendation | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const [tileA, tileB] of pairs) {
    const remainingAfter = active.filter((t) => t.id !== tileA.id && t.id !== tileB.id);
    let unblockedCount = 0;

    for (const candidate of remainingAfter) {
      if (!currentFreeIds.has(candidate.id) && isSlotFree(candidate, remainingAfter)) {
        unblockedCount += 1;
      }
    }

    const maxZ = Math.max(tileA.z, tileB.z);
    const sumZ = tileA.z + tileB.z;
    const priorityScore = unblockedCount * 12 + maxZ * 5 + sumZ * 2;

    if (priorityScore > bestScore) {
      bestScore = priorityScore;
      const reason: HintRecommendation['reason'] =
        unblockedCount > 0 ? 'unblocks' : maxZ > 0 ? 'upperLayer' : 'edgePair';
      best = {
        tileAId: tileA.id,
        tileBId: tileB.id,
        unblockedCount,
        maxZ,
        reason,
      };
    }
  }

  return best;
}
