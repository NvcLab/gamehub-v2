export interface FruitSpec {
  readonly tier: number;
  readonly radius: number;
  readonly score: number;
  readonly fill: string;
  readonly fillLight: string;
  readonly stroke: string;
  readonly cheek: string;
  readonly stemColor?: string;
  readonly leafColor?: string;
  readonly accent?: 'seeds' | 'stripes' | 'crosshatch' | 'netting' | 'crown' | 'dimple' | 'crease';
  readonly faceStyle: 'happy' | 'wink' | 'surprised' | 'smile' | 'proud' | 'bliss';
}

export const JAR_WIDTH = 400;
export const JAR_HEIGHT = 540;
export const WALL_PADDING = 16;
export const FLOOR_Y = 524;
export const DANGER_Y = 104;
export const DROP_Y = 50;
export const DANGER_LIMIT_SEC = 2.0;
export const MAX_FRUIT_TIER = 10;
export const SPAWN_MAX_TIER = 4;

export const FRUIT_SPECS: readonly FruitSpec[] = [
  {
    tier: 0,
    radius: 15,
    score: 2,
    fill: '#e11d48',
    fillLight: '#fda4af',
    stroke: '#9f1239',
    cheek: '#fecdd3',
    stemColor: '#65a30d',
    faceStyle: 'happy',
  },
  {
    tier: 1,
    radius: 21,
    score: 4,
    fill: '#f43f5e',
    fillLight: '#fecdd3',
    stroke: '#be123c',
    cheek: '#ffe4e6',
    leafColor: '#22c55e',
    accent: 'seeds',
    faceStyle: 'smile',
  },
  {
    tier: 2,
    radius: 27,
    score: 8,
    fill: '#8b5cf6',
    fillLight: '#ddd6fe',
    stroke: '#5b21b6',
    cheek: '#f5d0fe',
    stemColor: '#84cc16',
    faceStyle: 'wink',
  },
  {
    tier: 3,
    radius: 33,
    score: 16,
    fill: '#f97316',
    fillLight: '#fed7aa',
    stroke: '#c2410c',
    cheek: '#ffedd5',
    leafColor: '#16a34a',
    accent: 'dimple',
    faceStyle: 'happy',
  },
  {
    tier: 4,
    radius: 40,
    score: 32,
    fill: '#fb923c',
    fillLight: '#ffedd5',
    stroke: '#ea580c',
    cheek: '#fecaca',
    stemColor: '#15803d',
    leafColor: '#22c55e',
    faceStyle: 'smile',
  },
  {
    tier: 5,
    radius: 47,
    score: 64,
    fill: '#dc2626',
    fillLight: '#fca5a5',
    stroke: '#991b1b',
    cheek: '#fecdd3',
    stemColor: '#78350f',
    leafColor: '#22c55e',
    faceStyle: 'proud',
  },
  {
    tier: 6,
    radius: 55,
    score: 128,
    fill: '#a3e635',
    fillLight: '#ecfccb',
    stroke: '#4d7c0f',
    cheek: '#fbcfe8',
    stemColor: '#713f12',
    leafColor: '#16a34a',
    faceStyle: 'bliss',
  },
  {
    tier: 7,
    radius: 63,
    score: 256,
    fill: '#fb7185',
    fillLight: '#ffe4e6',
    stroke: '#be123c',
    cheek: '#fecdd3',
    leafColor: '#22c55e',
    accent: 'crease',
    faceStyle: 'happy',
  },
  {
    tier: 8,
    radius: 72,
    score: 512,
    fill: '#eab308',
    fillLight: '#fef08a',
    stroke: '#a16207',
    cheek: '#fed7aa',
    leafColor: '#16a34a',
    accent: 'crosshatch',
    faceStyle: 'proud',
  },
  {
    tier: 9,
    radius: 82,
    score: 1024,
    fill: '#4ade80',
    fillLight: '#dcfce7',
    stroke: '#15803d',
    cheek: '#fbcfe8',
    accent: 'netting',
    faceStyle: 'bliss',
  },
  {
    tier: 10,
    radius: 92,
    score: 2048,
    fill: '#16a34a',
    fillLight: '#86efac',
    stroke: '#14532d',
    cheek: '#fda4af',
    accent: 'stripes',
    faceStyle: 'surprised',
  },
];

const FALLBACK_SPEC: FruitSpec = {
  tier: 0,
  radius: 15,
  score: 2,
  fill: '#e11d48',
  fillLight: '#fda4af',
  stroke: '#9f1239',
  cheek: '#fecdd3',
  faceStyle: 'happy',
};

export function getFruitSpec(tier: number): FruitSpec {
  const clamped = Math.max(0, Math.min(MAX_FRUIT_TIER, Math.floor(tier)));
  return FRUIT_SPECS[clamped] ?? FALLBACK_SPEC;
}

export interface FruitBody {
  id: number;
  tier: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  radius: number;
  age: number;
  spawnPop: number;
  merged: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface ScorePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface HintOverlay {
  kind: 'direct' | 'setup' | 'valley' | 'shake';
  targetX: number;
  targetFruitId: number | null;
  targetTier: number;
  ttl: number;
  maxTtl: number;
}

export function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSeededRng(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollNextTier(rng: () => number, dropsCount: number): number {
  if (dropsCount < 2) {
    return rng() < 0.65 ? 0 : 1;
  }
  const r = rng();
  if (r < 0.28) return 0;
  if (r < 0.54) return 1;
  if (r < 0.76) return 2;
  if (r < 0.91) return 3;
  return SPAWN_MAX_TIER;
}

export function clampAimX(x: number, radius: number): number {
  const minX = WALL_PADDING + radius + 2;
  const maxX = JAR_WIDTH - WALL_PADDING - radius - 2;
  return Math.max(minX, Math.min(maxX, x));
}

export interface SmartHintResult {
  readonly kind: 'direct' | 'setup' | 'valley' | 'shake';
  readonly targetX: number;
  readonly targetFruitId: number | null;
  readonly targetTier: number;
}

/**
 * Analyzes settled fruits to find either a direct reachable merge,
 * a high-value setup drop, a valley relief drop, or an emergency jar shake.
 */
export function analyzeSmartHint(
  fruits: readonly FruitBody[],
  currentTier: number,
  dangerTimer: number,
): SmartHintResult {
  const currentSpec = getFruitSpec(currentTier);
  const currentRadius = currentSpec.radius;

  let highestTop = FLOOR_Y;
  for (const fruit of fruits) {
    const top = fruit.y - fruit.radius;
    if (top < highestTop) {
      highestTop = top;
    }
  }

  // 1. Look for a reachable matching-tier fruit for a direct merge.
  let bestDirect: { fruit: FruitBody; dropX: number; score: number } | null = null;
  for (const candidate of fruits) {
    if (candidate.tier !== currentTier) continue;
    const dropX = clampAimX(candidate.x, currentRadius);
    let blocked = false;
    for (const other of fruits) {
      if (other.id === candidate.id) continue;
      if (other.y < candidate.y) {
        const dx = Math.abs(other.x - dropX);
        if (dx < other.radius + currentRadius * 0.85) {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) {
      // Prefer higher-up fruits (clears stack) and closer to center
      const heightBonus = (FLOOR_Y - candidate.y) * 1.4;
      const centerBonus = 100 - Math.abs(candidate.x - JAR_WIDTH / 2) * 0.25;
      const score = heightBonus + centerBonus;
      if (!bestDirect || score > bestDirect.score) {
        bestDirect = { fruit: candidate, dropX, score };
      }
    }
  }

  if (bestDirect) {
    return {
      kind: 'direct',
      targetX: bestDirect.dropX,
      targetFruitId: bestDirect.fruit.id,
      targetTier: currentTier,
    };
  }

  // 2. If jar is near overflow with no direct merge, trigger a gentle Jar Shake.
  if (fruits.length >= 4 && (dangerTimer > 0.15 || highestTop < DANGER_Y + 72)) {
    return {
      kind: 'shake',
      targetX: JAR_WIDTH / 2,
      targetFruitId: null,
      targetTier: currentTier,
    };
  }

  // 3. Look for a reachable next-tier fruit to drop right beside for a chain setup.
  let bestSetup: { fruit: FruitBody; dropX: number; score: number } | null = null;
  const setupTier = Math.min(MAX_FRUIT_TIER, currentTier + 1);
  for (const candidate of fruits) {
    if (candidate.tier !== setupTier) continue;
    const offset = candidate.x < JAR_WIDTH / 2 ? candidate.radius * 0.7 : -candidate.radius * 0.7;
    const dropX = clampAimX(candidate.x + offset, currentRadius);
    let blocked = false;
    for (const other of fruits) {
      if (other.id === candidate.id) continue;
      if (other.y < candidate.y - candidate.radius * 0.3) {
        if (Math.abs(other.x - dropX) < other.radius + currentRadius * 0.8) {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) {
      const score = FLOOR_Y - candidate.y;
      if (!bestSetup || score > bestSetup.score) {
        bestSetup = { fruit: candidate, dropX, score };
      }
    }
  }

  if (bestSetup) {
    return {
      kind: 'setup',
      targetX: bestSetup.dropX,
      targetFruitId: bestSetup.fruit.id,
      targetTier: setupTier,
    };
  }

  // 4. Otherwise find the deepest valley column across the jar.
  let bestValleyX = JAR_WIDTH / 2;
  let deepestY = -1;
  const minX = WALL_PADDING + currentRadius + 4;
  const maxX = JAR_WIDTH - WALL_PADDING - currentRadius - 4;
  const samples = 15;
  for (let i = 0; i < samples; i += 1) {
    const sampleX = minX + ((maxX - minX) * i) / (samples - 1);
    let landingY = FLOOR_Y - currentRadius;
    for (const f of fruits) {
      const dx = Math.abs(f.x - sampleX);
      const sumR = f.radius + currentRadius;
      if (dx < sumR) {
        const contactY = f.y - Math.sqrt(Math.max(0, sumR * sumR - dx * dx));
        if (contactY < landingY) {
          landingY = contactY;
        }
      }
    }
    if (landingY > deepestY) {
      deepestY = landingY;
      bestValleyX = sampleX;
    }
  }

  return {
    kind: 'valley',
    targetX: clampAimX(bestValleyX, currentRadius),
    targetFruitId: null,
    targetTier: currentTier,
  };
}
