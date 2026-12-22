import type { RecordedReplayEvent } from '@gamehub/game-sdk';

export const SNAKE_ENGINE_VERSION = 1 as const;
export const GRID_WIDTH = 20 as const;
export const GRID_HEIGHT = 20 as const;
export const TOTAL_CELLS = GRID_WIDTH * GRID_HEIGHT;
export const INITIAL_LENGTH = 3 as const;
export const POINTS_PER_APPLE = 10 as const;
export const BASE_TICK_INTERVAL_MS = 165 as const;
export const MIN_TICK_INTERVAL_MS = 58 as const;
export const APPLES_PER_SPEED_LEVEL = 6 as const;
export const MAX_SPEED_LEVEL = 15 as const;
export const SPEED_CURVE_MS: readonly number[] = [
  165, 154, 144, 134, 125, 117, 109, 102, 95, 88, 82, 76, 70, 64, 58,
];
export const COMBO_BONUS_STEP = 5 as const;
export const MILESTONE_BONUS_POINTS = 50 as const;
export const MAX_INPUT_QUEUE = 2 as const;
export const COMBO_WINDOW_TICKS = 28 as const;
export const MAX_REPLAY_TICKS = 200_000 as const;
const MAX_COAST_TICKS = 25;

export const ACTION_FINISH = 0 as const;
export const ACTION_UP = 1 as const;
export const ACTION_DOWN = 2 as const;
export const ACTION_LEFT = 3 as const;
export const ACTION_RIGHT = 4 as const;

export type SnakeMode = 'classic' | 'wrap';
export type SnakeDirection = 'up' | 'down' | 'left' | 'right';
export type GameOverReason = 'wall_collision' | 'self_collision' | 'board_full';
export type SnakeRuntimeKind = 'wasm' | 'js';

export interface GridPoint {
  readonly x: number;
  readonly y: number;
}

export interface SnakeSnapshot {
  readonly width: number;
  readonly height: number;
  readonly mode: SnakeMode;
  readonly snake: readonly GridPoint[];
  readonly food: GridPoint | null;
  readonly direction: SnakeDirection;
  readonly score: number;
  readonly apples: number;
  readonly tick: number;
  readonly speed_level: number;
  readonly tick_interval_ms: number;
  readonly combo: number;
  readonly max_combo: number;
  readonly game_over: boolean;
  readonly game_over_reason: GameOverReason | null;
}

export interface SnakeEngineHandle {
  readonly runtime: SnakeRuntimeKind;
  readonly mode: SnakeMode;
  readonly seed: string;
  queueDirection: (actionCode: number) => boolean;
  stepTick: () => boolean;
  score: () => number;
  apples: () => number;
  tick: () => number;
  isGameOver: () => boolean;
  snapshot: () => SnakeSnapshot;
  dispose: () => void;
}

export function normalizeSnakeMode(modeId: string | undefined): SnakeMode {
  return modeId === 'wrap' ? 'wrap' : 'classic';
}

export function directionToActionCode(direction: SnakeDirection): number {
  switch (direction) {
    case 'up':
      return ACTION_UP;
    case 'down':
      return ACTION_DOWN;
    case 'left':
      return ACTION_LEFT;
    case 'right':
      return ACTION_RIGHT;
  }
}

export function actionCodeToDirection(code: number): SnakeDirection | null {
  switch (code) {
    case ACTION_UP:
      return 'up';
    case ACTION_DOWN:
      return 'down';
    case ACTION_LEFT:
      return 'left';
    case ACTION_RIGHT:
      return 'right';
    default:
      return null;
  }
}

function oppositeDirection(dir: SnakeDirection): SnakeDirection {
  switch (dir) {
    case 'up':
      return 'down';
    case 'down':
      return 'up';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

// ============================================================================
// Pure-TS SHA-256 + ChaCha8Rng (1:1 bit-exact with crates/game-core/src/rng.rs)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function rotl32(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x1_0000_0000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

class DeterministicChaCha8Rng {
  private readonly key: Uint32Array;
  private readonly block = new Uint32Array(16);
  private counterLow = 0;
  private counterHigh = 0;
  private index = 16;

  constructor(seed: string) {
    const encoded = new TextEncoder().encode(seed);
    const digest = sha256Bytes(encoded);
    const view = new DataView(digest.buffer);
    this.key = new Uint32Array(8);
    for (let i = 0; i < 8; i += 1) {
      this.key[i] = view.getUint32(i * 4, true);
    }
  }

  public nextU32(): number {
    if (this.index >= 16) {
      this.refill();
    }
    const value = this.block[this.index] ?? 0;
    this.index += 1;
    return value >>> 0;
  }

  public genRangeU32(span: number): number {
    if (span <= 1) {
      return 0;
    }
    const threshold = (0x1_0000_0000 - span) % span;
    for (;;) {
      const candidate = this.nextU32();
      if (candidate >= threshold) {
        return candidate % span;
      }
    }
  }

  private refill(): void {
    const init = new Uint32Array(16);
    init[0] = 0x61707865;
    init[1] = 0x3320646e;
    init[2] = 0x79622d32;
    init[3] = 0x6b206574;
    for (let i = 0; i < 8; i += 1) {
      init[4 + i] = this.key[i] ?? 0;
    }
    init[12] = this.counterLow >>> 0;
    init[13] = this.counterHigh >>> 0;
    init[14] = 0;
    init[15] = 0;

    const work = new Uint32Array(init);
    for (let round = 0; round < 4; round += 1) {
      quarterRound(work, 0, 4, 8, 12);
      quarterRound(work, 1, 5, 9, 13);
      quarterRound(work, 2, 6, 10, 14);
      quarterRound(work, 3, 7, 11, 15);
      quarterRound(work, 0, 5, 10, 15);
      quarterRound(work, 1, 6, 11, 12);
      quarterRound(work, 2, 7, 8, 13);
      quarterRound(work, 3, 4, 9, 14);
    }

    for (let i = 0; i < 16; i += 1) {
      this.block[i] = ((work[i] ?? 0) + (init[i] ?? 0)) >>> 0;
    }

    this.counterLow = (this.counterLow + 1) >>> 0;
    if (this.counterLow === 0) {
      this.counterHigh = (this.counterHigh + 1) >>> 0;
    }
    this.index = 0;
  }
}

function quarterRound(state: Uint32Array, a: number, b: number, c: number, d: number): void {
  let sa = state[a] ?? 0;
  let sb = state[b] ?? 0;
  let sc = state[c] ?? 0;
  let sd = state[d] ?? 0;

  sa = (sa + sb) >>> 0;
  sd = rotl32(sd ^ sa, 16);
  sc = (sc + sd) >>> 0;
  sb = rotl32(sb ^ sc, 12);
  sa = (sa + sb) >>> 0;
  sd = rotl32(sd ^ sa, 8);
  sc = (sc + sd) >>> 0;
  sb = rotl32(sb ^ sc, 7);

  state[a] = sa;
  state[b] = sb;
  state[c] = sc;
  state[d] = sd;
}

// ============================================================================
// Pure-TS 1:1 Deterministic Fallback Snake Engine
// ============================================================================

export class FallbackSnakeEngine implements SnakeEngineHandle {
  public readonly runtime: SnakeRuntimeKind = 'js';
  public readonly mode: SnakeMode;
  public readonly seed: string;

  private readonly rng: DeterministicChaCha8Rng;
  private readonly snake: GridPoint[] = [];
  private readonly inputQueue: SnakeDirection[] = [];
  private food: GridPoint | null = null;
  private direction: SnakeDirection = 'right';
  private scoreVal = 0;
  private applesVal = 0;
  private tickVal = 0;
  private comboVal = 0;
  private maxComboVal = 0;
  private lastAppleTick = 0;
  private gameOverReason: GameOverReason | null = null;

  constructor(mode: SnakeMode, seed: string) {
    this.mode = mode;
    this.seed = seed;
    this.rng = new DeterministicChaCha8Rng(seed);

    const centerX = Math.floor(GRID_WIDTH / 2);
    const centerY = Math.floor(GRID_HEIGHT / 2);
    for (let offset = 0; offset < INITIAL_LENGTH; offset += 1) {
      this.snake.push({ x: centerX - offset, y: centerY });
    }
    this.spawnFood();
  }

  public queueDirection(actionCode: number): boolean {
    const next = actionCodeToDirection(actionCode);
    if (!next || this.gameOverReason !== null || this.inputQueue.length >= MAX_INPUT_QUEUE) {
      return false;
    }
    const reference = this.inputQueue[this.inputQueue.length - 1] ?? this.direction;
    if (next === reference || next === oppositeDirection(reference)) {
      return false;
    }
    this.inputQueue.push(next);
    return true;
  }

  public stepTick(): boolean {
    if (this.gameOverReason !== null) {
      return false;
    }

    this.tickVal += 1;
    const queued = this.inputQueue.shift();
    if (queued && queued !== oppositeDirection(this.direction)) {
      this.direction = queued;
    }

    const head = this.snake[0];
    if (!head) {
      this.gameOverReason = 'self_collision';
      return false;
    }

    const nextHead = this.advancePoint(head, this.direction);
    if (!nextHead) {
      this.gameOverReason = 'wall_collision';
      return false;
    }

    const willGrow = this.food !== null && this.food.x === nextHead.x && this.food.y === nextHead.y;
    const checkLen = willGrow ? this.snake.length : Math.max(0, this.snake.length - 1);
    for (let i = 0; i < checkLen; i += 1) {
      const seg = this.snake[i];
      if (seg && seg.x === nextHead.x && seg.y === nextHead.y) {
        this.gameOverReason = 'self_collision';
        return false;
      }
    }

    this.snake.unshift(nextHead);
    if (willGrow) {
      this.applesVal += 1;
      if (this.lastAppleTick > 0 && this.tickVal - this.lastAppleTick <= COMBO_WINDOW_TICKS) {
        this.comboVal += 1;
      } else {
        this.comboVal = 1;
      }
      if (this.comboVal > this.maxComboVal) {
        this.maxComboVal = this.comboVal;
      }
      this.lastAppleTick = this.tickVal;

      const comboSteps = Math.min(4, Math.max(0, this.comboVal - 1));
      const applePoints = POINTS_PER_APPLE + comboSteps * COMBO_BONUS_STEP;
      const milestoneBonus = this.applesVal % 10 === 0 ? MILESTONE_BONUS_POINTS : 0;
      this.scoreVal += applePoints + milestoneBonus;

      if (this.snake.length >= TOTAL_CELLS) {
        this.food = null;
        this.gameOverReason = 'board_full';
        return false;
      }
      this.spawnFood();
    } else {
      this.snake.pop();
    }

    return true;
  }

  public score(): number {
    return this.scoreVal;
  }

  public apples(): number {
    return this.applesVal;
  }

  public tick(): number {
    return this.tickVal;
  }

  public isGameOver(): boolean {
    return this.gameOverReason !== null;
  }

  public snapshot(): SnakeSnapshot {
    const speedLevel = Math.min(
      MAX_SPEED_LEVEL,
      1 + Math.floor(this.applesVal / APPLES_PER_SPEED_LEVEL),
    );
    const tickIntervalMs = SPEED_CURVE_MS[speedLevel - 1] ?? MIN_TICK_INTERVAL_MS;
    return {
      width: GRID_WIDTH,
      height: GRID_HEIGHT,
      mode: this.mode,
      snake: this.snake.map((pt) => ({ x: pt.x, y: pt.y })),
      food: this.food ? { x: this.food.x, y: this.food.y } : null,
      direction: this.direction,
      score: this.scoreVal,
      apples: this.applesVal,
      tick: this.tickVal,
      speed_level: speedLevel,
      tick_interval_ms: tickIntervalMs,
      combo: this.comboVal,
      max_combo: this.maxComboVal,
      game_over: this.gameOverReason !== null,
      game_over_reason: this.gameOverReason,
    };
  }

  public dispose(): void {
    // Pure JS engine requires no manual memory cleanup.
  }

  private advancePoint(head: GridPoint, dir: SnakeDirection): GridPoint | null {
    let nx = head.x;
    let ny = head.y;
    switch (dir) {
      case 'up':
        ny -= 1;
        break;
      case 'down':
        ny += 1;
        break;
      case 'left':
        nx -= 1;
        break;
      case 'right':
        nx += 1;
        break;
    }

    if (this.mode === 'classic') {
      if (nx < 0 || nx >= GRID_WIDTH || ny < 0 || ny >= GRID_HEIGHT) {
        return null;
      }
      return { x: nx, y: ny };
    }

    return {
      x: (nx + GRID_WIDTH) % GRID_WIDTH,
      y: (ny + GRID_HEIGHT) % GRID_HEIGHT,
    };
  }

  private spawnFood(): void {
    const occupied = new Uint8Array(TOTAL_CELLS);
    for (const seg of this.snake) {
      occupied[seg.y * GRID_WIDTH + seg.x] = 1;
    }

    const emptyCount = TOTAL_CELLS - this.snake.length;
    if (emptyCount <= 0) {
      this.food = null;
      return;
    }

    const target = this.rng.genRangeU32(emptyCount);
    let seen = 0;
    for (let y = 0; y < GRID_HEIGHT; y += 1) {
      for (let x = 0; x < GRID_WIDTH; x += 1) {
        if (occupied[y * GRID_WIDTH + x] === 0) {
          if (seen === target) {
            this.food = { x, y };
            return;
          }
          seen += 1;
        }
      }
    }
    this.food = null;
  }
}

// ============================================================================
// Lazy WASM Loader (uses compiled ../engine/pkg/snake_engine.js when present)
// ============================================================================

interface WasmSnakeInstance {
  queue_direction(dir: number): boolean;
  step_tick(): boolean;
  score(): number;
  apples(): number;
  tick(): number;
  is_game_over(): boolean;
  state_json(): string;
  free?: () => void;
}

interface WasmSnakeModule {
  readonly default?: () => Promise<unknown>;
  readonly WasmSnakeEngine?: new (mode: string, seed: string) => WasmSnakeInstance;
}

const WASM_PACKAGE_MODULES = import.meta.glob<WasmSnakeModule>('../engine/pkg/snake_engine.js');

let cachedWasmModulePromise: Promise<WasmSnakeModule | null> | null = null;

async function loadWasmSnakeModule(): Promise<WasmSnakeModule | null> {
  if (cachedWasmModulePromise) {
    return cachedWasmModulePromise;
  }

  cachedWasmModulePromise = (async () => {
    const importer = Object.values(WASM_PACKAGE_MODULES)[0];
    if (!importer) {
      return null;
    }
    try {
      const mod = await importer();
      if (typeof mod.default === 'function') {
        await mod.default();
      }
      if (typeof mod.WasmSnakeEngine !== 'function') {
        return null;
      }
      return mod;
    } catch {
      return null;
    }
  })();

  return cachedWasmModulePromise;
}

function wrapWasmInstance(
  instance: WasmSnakeInstance,
  mode: SnakeMode,
  seed: string,
): SnakeEngineHandle {
  let disposed = false;
  let lastSnapshot: SnakeSnapshot = JSON.parse(instance.state_json()) as SnakeSnapshot;

  return {
    runtime: 'wasm',
    mode,
    seed,
    queueDirection(actionCode: number): boolean {
      if (disposed) {
        return false;
      }
      return instance.queue_direction(actionCode);
    },
    stepTick(): boolean {
      if (disposed) {
        return false;
      }
      const alive = instance.step_tick();
      lastSnapshot = JSON.parse(instance.state_json()) as SnakeSnapshot;
      return alive;
    },
    score(): number {
      return disposed ? lastSnapshot.score : instance.score();
    },
    apples(): number {
      return disposed ? lastSnapshot.apples : instance.apples();
    },
    tick(): number {
      return disposed ? lastSnapshot.tick : instance.tick();
    },
    isGameOver(): boolean {
      return disposed ? lastSnapshot.game_over : instance.is_game_over();
    },
    snapshot(): SnakeSnapshot {
      if (!disposed) {
        lastSnapshot = JSON.parse(instance.state_json()) as SnakeSnapshot;
      }
      return lastSnapshot;
    },
    dispose(): void {
      if (!disposed) {
        disposed = true;
        instance.free?.();
      }
    },
  };
}

/**
 * Instantiates a Snake engine backed by the compiled Rust WASM package when bundled,
 * seamlessly falling back to the 1:1 deterministic TypeScript engine in local dev & tests.
 */
export async function createSnakeEngine(mode: SnakeMode, seed: string): Promise<SnakeEngineHandle> {
  const wasmMod = await loadWasmSnakeModule();
  if (wasmMod?.WasmSnakeEngine) {
    try {
      const instance = new wasmMod.WasmSnakeEngine(mode, seed);
      return wrapWasmInstance(instance, mode, seed);
    } catch {
      // Fall back to deterministic TypeScript engine if WASM instantiation fails.
    }
  }
  return new FallbackSnakeEngine(mode, seed);
}

/**
 * Deterministically simulates a recorded replay sequence up to `targetTick` (or completion).
 */
export function simulateSnakeReplay(
  mode: SnakeMode,
  seed: string,
  events: readonly Pick<RecordedReplayEvent, 'tick' | 'action'>[],
  targetTick?: number,
): SnakeSnapshot {
  const engine = new FallbackSnakeEngine(mode, seed);
  let hasFinishMarker = false;
  let finishTick: number = MAX_REPLAY_TICKS;

  for (const event of events) {
    const boundedEventTick = Math.min(event.tick, MAX_REPLAY_TICKS);
    const stepLimit =
      targetTick === undefined ? boundedEventTick : Math.min(boundedEventTick, targetTick);

    while (engine.tick() < stepLimit && !engine.isGameOver()) {
      engine.stepTick();
    }

    if (targetTick !== undefined && engine.tick() >= targetTick && event.tick > targetTick) {
      return engine.snapshot();
    }

    if (event.action === ACTION_FINISH) {
      hasFinishMarker = true;
      finishTick = boundedEventTick;
      break;
    }

    if (!engine.isGameOver() && (targetTick === undefined || event.tick <= targetTick)) {
      engine.queueDirection(event.action);
    }
  }

  if (targetTick !== undefined) {
    const cap = hasFinishMarker ? Math.min(targetTick, finishTick) : targetTick;
    while (engine.tick() < cap && !engine.isGameOver()) {
      engine.stepTick();
    }
    return engine.snapshot();
  }

  if (!hasFinishMarker && !engine.isGameOver()) {
    for (let i = 0; i < MAX_COAST_TICKS; i += 1) {
      if (engine.tick() >= MAX_REPLAY_TICKS || !engine.stepTick()) {
        break;
      }
    }
  }

  return engine.snapshot();
}
