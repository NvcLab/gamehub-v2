import type { RecordedReplayEvent } from '@gamehub/game-sdk';

export const ENGINE_2048_VERSION = 1 as const;
export const SAVE_2048_SCHEMA_VERSION = 1 as const;
export const WIN_TILE = 2048 as const;

export const ACTION_FINISH = 0 as const;
export const ACTION_UP = 1 as const;
export const ACTION_DOWN = 2 as const;
export const ACTION_LEFT = 3 as const;
export const ACTION_RIGHT = 4 as const;

export type Mode2048 = 'classic' | 'big';
export type MoveDirection = 'up' | 'down' | 'left' | 'right';
export type Runtime2048Kind = 'wasm' | 'js';

export interface Snapshot2048 {
  readonly size: number;
  readonly mode: Mode2048;
  readonly board: readonly number[];
  readonly tile_ids: readonly number[];
  readonly score: number;
  readonly max_tile: number;
  readonly moves: number;
  readonly won_2048: boolean;
  readonly game_over: boolean;
  readonly last_merge_score: number;
  readonly spawned_index: number | null;
  readonly merged_indices: readonly number[];
  readonly last_direction: MoveDirection | null;
}

export interface SavePayload2048 {
  readonly schemaVersion: number;
  readonly engineVersion: number;
  readonly mode: Mode2048;
  readonly seed: string;
  readonly runToken: string | null;
  readonly startedAtMs: number;
  readonly elapsedPlayMs: number;
  readonly moveHistory: readonly number[];
  readonly score: number;
  readonly maxTile: number;
  readonly moves: number;
  readonly won2048: boolean;
  readonly gameOver: boolean;
}

export interface Engine2048Handle {
  readonly runtime: Runtime2048Kind;
  readonly mode: Mode2048;
  readonly seed: string;
  applyMove: (actionCode: number) => boolean;
  score: () => number;
  maxTile: () => number;
  moves: () => number;
  isGameOver: () => boolean;
  won2048: () => boolean;
  snapshot: () => Snapshot2048;
  dispose: () => void;
}

export function normalizeMode2048(modeId: string | undefined): Mode2048 {
  return modeId === 'big' ? 'big' : 'classic';
}

export function boardSizeForMode(mode: Mode2048): number {
  return mode === 'big' ? 5 : 4;
}

export function directionToActionCode(direction: MoveDirection): number {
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

export function actionCodeToDirection(code: number): MoveDirection | null {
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

export function isValidSavePayload2048(
  value: unknown,
  expectedMode: Mode2048,
): value is SavePayload2048 {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.schemaVersion === SAVE_2048_SCHEMA_VERSION &&
    candidate.engineVersion === ENGINE_2048_VERSION &&
    candidate.mode === expectedMode &&
    typeof candidate.seed === 'string' &&
    candidate.seed.length > 0 &&
    Array.isArray(candidate.moveHistory) &&
    candidate.moveHistory.every(
      (code) =>
        typeof code === 'number' &&
        Number.isInteger(code) &&
        code >= ACTION_UP &&
        code <= ACTION_RIGHT,
    ) &&
    typeof candidate.gameOver === 'boolean' &&
    !candidate.gameOver &&
    candidate.moveHistory.length > 0
  );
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
// Pure-TS 1:1 Deterministic Fallback 2048 Engine
// ============================================================================

export class Fallback2048Engine implements Engine2048Handle {
  public readonly runtime: Runtime2048Kind = 'js';
  public readonly mode: Mode2048;
  public readonly seed: string;

  private readonly size: number;
  private readonly cellCount: number;
  private readonly rng: DeterministicChaCha8Rng;
  private board: number[];
  private tileIds: number[];
  private nextTileId = 1;
  private scoreVal = 0;
  private maxTileVal = 0;
  private movesVal = 0;
  private won2048Val = false;
  private gameOverVal = false;
  private lastMergeScore = 0;
  private spawnedIndex: number | null = null;
  private mergedIndices: number[] = [];
  private lastDirection: MoveDirection | null = null;

  constructor(mode: Mode2048, seed: string) {
    this.mode = mode;
    this.seed = seed;
    this.size = boardSizeForMode(mode);
    this.cellCount = this.size * this.size;
    this.rng = new DeterministicChaCha8Rng(seed);
    this.board = new Array<number>(this.cellCount).fill(0);
    this.tileIds = new Array<number>(this.cellCount).fill(0);

    this.spawnTile();
    this.spawnTile();
    this.spawnedIndex = null;
    this.recomputeDerived();
  }

  public applyMove(actionCode: number): boolean {
    const direction = actionCodeToDirection(actionCode);
    if (!direction || this.gameOverVal) {
      return false;
    }

    const size = this.size;
    const nextBoard = this.board.slice();
    const nextTileIds = this.tileIds.slice();
    const nextMerged: number[] = [];
    let moved = false;
    let gainedScore = 0;

    for (let lineIdx = 0; lineIdx < size; lineIdx += 1) {
      const indices: number[] = [];
      for (let offset = 0; offset < size; offset += 1) {
        let row = 0;
        let col = 0;
        switch (direction) {
          case 'left':
            row = lineIdx;
            col = offset;
            break;
          case 'right':
            row = lineIdx;
            col = size - 1 - offset;
            break;
          case 'up':
            row = offset;
            col = lineIdx;
            break;
          case 'down':
            row = size - 1 - offset;
            col = lineIdx;
            break;
        }
        indices.push(row * size + col);
      }

      const compactVals: number[] = [];
      const compactIds: number[] = [];
      for (const cellIdx of indices) {
        const val = this.board[cellIdx] ?? 0;
        if (val !== 0) {
          compactVals.push(val);
          compactIds.push(this.tileIds[cellIdx] ?? 0);
        }
      }

      const outVals = new Array<number>(size).fill(0);
      const outIds = new Array<number>(size).fill(0);
      const outMerged = new Array<boolean>(size).fill(false);

      let read = 0;
      let write = 0;
      while (read < compactVals.length) {
        const currentVal = compactVals[read] ?? 0;
        const currentId = compactIds[read] ?? 0;
        const nextVal = read + 1 < compactVals.length ? (compactVals[read + 1] ?? 0) : 0;

        if (nextVal === currentVal && currentVal > 0) {
          const mergedVal = currentVal * 2;
          gainedScore += mergedVal;
          outVals[write] = mergedVal;
          outIds[write] = this.allocTileId();
          outMerged[write] = true;
          read += 2;
        } else {
          outVals[write] = currentVal;
          outIds[write] = currentId;
          read += 1;
        }
        write += 1;
      }

      for (let offset = 0; offset < size; offset += 1) {
        const cellIdx = indices[offset] ?? 0;
        const oldVal = this.board[cellIdx] ?? 0;
        const newVal = outVals[offset] ?? 0;
        const newId = outIds[offset] ?? 0;
        if (newVal !== oldVal) {
          moved = true;
        }
        nextBoard[cellIdx] = newVal;
        nextTileIds[cellIdx] = newId;
        if (outMerged[offset]) {
          nextMerged.push(cellIdx);
        }
      }
    }

    if (!moved) {
      return false;
    }

    this.board = nextBoard;
    this.tileIds = nextTileIds;
    this.mergedIndices = nextMerged.sort((a, b) => a - b);
    this.scoreVal += gainedScore;
    this.movesVal += 1;
    this.lastMergeScore = gainedScore;
    this.lastDirection = direction;
    this.spawnedIndex = this.spawnTile();
    this.recomputeDerived();
    return true;
  }

  public score(): number {
    return this.scoreVal;
  }

  public maxTile(): number {
    return this.maxTileVal;
  }

  public moves(): number {
    return this.movesVal;
  }

  public isGameOver(): boolean {
    return this.gameOverVal;
  }

  public won2048(): boolean {
    return this.won2048Val;
  }

  public snapshot(): Snapshot2048 {
    return {
      size: this.size,
      mode: this.mode,
      board: this.board.slice(),
      tile_ids: this.tileIds.slice(),
      score: this.scoreVal,
      max_tile: this.maxTileVal,
      moves: this.movesVal,
      won_2048: this.won2048Val,
      game_over: this.gameOverVal,
      last_merge_score: this.lastMergeScore,
      spawned_index: this.spawnedIndex,
      merged_indices: this.mergedIndices.slice(),
      last_direction: this.lastDirection,
    };
  }

  public dispose(): void {
    // Pure JS engine requires no manual cleanup.
  }

  private allocTileId(): number {
    const id = this.nextTileId;
    this.nextTileId = (this.nextTileId + 1) >>> 0;
    if (this.nextTileId === 0) {
      this.nextTileId = 1;
    }
    return id;
  }

  private spawnTile(): number | null {
    const emptyIndices: number[] = [];
    for (let idx = 0; idx < this.cellCount; idx += 1) {
      if ((this.board[idx] ?? 0) === 0) {
        emptyIndices.push(idx);
      }
    }
    if (emptyIndices.length === 0) {
      return null;
    }

    const choice = this.rng.genRangeU32(emptyIndices.length);
    const valueRoll = this.rng.genRangeU32(10);
    const targetIdx = emptyIndices[choice];
    if (targetIdx === undefined) {
      return null;
    }

    this.board[targetIdx] = valueRoll === 9 ? 4 : 2;
    this.tileIds[targetIdx] = this.allocTileId();
    return targetIdx;
  }

  private recomputeDerived(): void {
    let highest = this.maxTileVal;
    for (let idx = 0; idx < this.cellCount; idx += 1) {
      const val = this.board[idx] ?? 0;
      if (val > highest) {
        highest = val;
      }
    }
    this.maxTileVal = highest;
    if (highest >= WIN_TILE) {
      this.won2048Val = true;
    }
    this.gameOverVal = !this.hasLegalMoves();
  }

  private hasLegalMoves(): boolean {
    for (let idx = 0; idx < this.cellCount; idx += 1) {
      if ((this.board[idx] ?? 0) === 0) {
        return true;
      }
    }
    for (let row = 0; row < this.size; row += 1) {
      for (let col = 0; col < this.size; col += 1) {
        const idx = row * this.size + col;
        const current = this.board[idx] ?? 0;
        if (col + 1 < this.size && current === (this.board[idx + 1] ?? 0)) {
          return true;
        }
        if (row + 1 < this.size && current === (this.board[idx + this.size] ?? 0)) {
          return true;
        }
      }
    }
    return false;
  }
}

// ============================================================================
// Lazy WASM Loader (uses compiled ../engine/pkg/game_2048_engine.js when present)
// ============================================================================

interface Wasm2048Instance {
  apply_move(action: number): boolean;
  score(): number;
  max_tile(): number;
  moves(): number;
  is_game_over(): boolean;
  won_2048(): boolean;
  state_json(): string;
  free?: () => void;
}

interface Wasm2048Module {
  readonly default?: () => Promise<unknown>;
  readonly Wasm2048Engine?: new (mode: string, seed: string) => Wasm2048Instance;
}

const WASM_PACKAGE_MODULES = import.meta.glob<Wasm2048Module>('../engine/pkg/game_2048_engine.js');

let cachedWasmModulePromise: Promise<Wasm2048Module | null> | null = null;

async function loadWasm2048Module(): Promise<Wasm2048Module | null> {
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
      if (typeof mod.Wasm2048Engine !== 'function') {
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
  instance: Wasm2048Instance,
  mode: Mode2048,
  seed: string,
): Engine2048Handle {
  let disposed = false;
  let lastSnapshot: Snapshot2048 = JSON.parse(instance.state_json()) as Snapshot2048;

  return {
    runtime: 'wasm',
    mode,
    seed,
    applyMove(actionCode: number): boolean {
      if (disposed) {
        return false;
      }
      const changed = instance.apply_move(actionCode);
      if (changed) {
        lastSnapshot = JSON.parse(instance.state_json()) as Snapshot2048;
      }
      return changed;
    },
    score(): number {
      return disposed ? lastSnapshot.score : instance.score();
    },
    maxTile(): number {
      return disposed ? lastSnapshot.max_tile : instance.max_tile();
    },
    moves(): number {
      return disposed ? lastSnapshot.moves : instance.moves();
    },
    isGameOver(): boolean {
      return disposed ? lastSnapshot.game_over : instance.is_game_over();
    },
    won2048(): boolean {
      return disposed ? lastSnapshot.won_2048 : instance.won_2048();
    },
    snapshot(): Snapshot2048 {
      if (!disposed) {
        lastSnapshot = JSON.parse(instance.state_json()) as Snapshot2048;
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
 * Instantiates a 2048 engine backed by the compiled Rust WASM package when bundled,
 * seamlessly falling back to the 1:1 deterministic TypeScript engine in local dev & tests.
 */
export async function create2048Engine(mode: Mode2048, seed: string): Promise<Engine2048Handle> {
  const wasmMod = await loadWasm2048Module();
  if (wasmMod?.Wasm2048Engine) {
    try {
      const instance = new wasmMod.Wasm2048Engine(mode, seed);
      return wrapWasmInstance(instance, mode, seed);
    } catch {
      // Fall back to deterministic TypeScript engine if WASM instantiation fails.
    }
  }
  return new Fallback2048Engine(mode, seed);
}

/**
 * Deterministically simulates a recorded replay event stream up to `targetMove`
 * (or through completion when omitted).
 */
export function simulate2048Replay(
  mode: Mode2048,
  seed: string,
  events: readonly Pick<RecordedReplayEvent, 'tick' | 'action'>[],
  targetMove?: number,
): Snapshot2048 {
  const engine = new Fallback2048Engine(mode, seed);
  if (targetMove !== undefined && targetMove <= 0) {
    return engine.snapshot();
  }

  for (const event of events) {
    if (event.action === ACTION_FINISH) {
      break;
    }
    if (engine.isGameOver()) {
      break;
    }
    engine.applyMove(event.action);
    if (targetMove !== undefined && engine.moves() >= targetMove) {
      break;
    }
  }

  return engine.snapshot();
}
