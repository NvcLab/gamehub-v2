import type { RecordedReplayEvent } from '@gamehub/game-sdk';

export const TETRIS_ENGINE_VERSION = 1 as const;
export const BOARD_WIDTH = 10 as const;
export const VISIBLE_HEIGHT = 20 as const;
export const HIDDEN_ROWS = 2 as const;
export const HOLD_MAX_Y = HIDDEN_ROWS + 10;
export const TOTAL_HEIGHT = VISIBLE_HEIGHT + HIDDEN_ROWS;
export const TOTAL_CELLS = BOARD_WIDTH * TOTAL_HEIGHT;
export const TICK_MS = 50 as const;
export const LOCK_DELAY_TICKS = 10 as const;
export const MAX_LOCK_RESETS = 15 as const;
export const NEXT_QUEUE_SIZE = 5 as const;
export const SPRINT_TARGET_LINES = 40 as const;
export const MAX_REPLAY_TICKS = 400_000 as const;
const MAX_COAST_TICKS = 20;

export const ACTION_FINISH = 0 as const;
export const ACTION_MOVE_LEFT = 1 as const;
export const ACTION_MOVE_RIGHT = 2 as const;
export const ACTION_SOFT_DROP = 3 as const;
export const ACTION_ROTATE_CW = 4 as const;
export const ACTION_ROTATE_CCW = 5 as const;
export const ACTION_HARD_DROP = 6 as const;
export const ACTION_HOLD = 7 as const;

export type TetrisMode = 'marathon' | 'sprint';
export type PieceKind = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';
export type GameOverReason = 'top_out' | 'sprint_complete';
export type TetrisRuntimeKind = 'wasm' | 'js';

export interface ActivePiece {
  readonly kind: PieceKind;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

export interface TetrisSnapshot {
  readonly width: number;
  readonly visible_height: number;
  readonly hidden_rows: number;
  readonly mode: TetrisMode;
  readonly board: readonly number[];
  readonly active: ActivePiece | null;
  readonly ghost_y: number | null;
  readonly hold: PieceKind | null;
  readonly hold_used: boolean;
  readonly next: readonly PieceKind[];
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  readonly pieces_locked: number;
  readonly tetrises: number;
  readonly combo: number;
  readonly max_combo: number;
  readonly b2b_active: boolean;
  readonly b2b_count: number;
  readonly tick: number;
  readonly elapsed_ms: number;
  readonly gravity_interval_ticks: number;
  readonly last_cleared_lines: number;
  readonly game_over: boolean;
  readonly game_over_reason: GameOverReason | null;
}

export interface TetrisEngineHandle {
  readonly runtime: TetrisRuntimeKind;
  readonly mode: TetrisMode;
  readonly seed: string;
  applyAction: (actionCode: number) => boolean;
  stepTick: () => boolean;
  score: () => number;
  lines: () => number;
  level: () => number;
  tick: () => number;
  elapsedMs: () => number;
  isGameOver: () => boolean;
  snapshot: () => TetrisSnapshot;
  dispose: () => void;
}

const GRAVITY_TABLE_TICKS: readonly number[] = [
  18, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1,
];

const PIECE_ORDER: readonly PieceKind[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

const PIECE_CODE: Readonly<Record<PieceKind, number>> = {
  I: 1,
  O: 2,
  T: 3,
  S: 4,
  Z: 5,
  J: 6,
  L: 7,
};

export function codeToPieceKind(code: number): PieceKind | null {
  switch (code) {
    case 1:
      return 'I';
    case 2:
      return 'O';
    case 3:
      return 'T';
    case 4:
      return 'S';
    case 5:
      return 'Z';
    case 6:
      return 'J';
    case 7:
      return 'L';
    default:
      return null;
  }
}

export function normalizeTetrisMode(modeId: string | undefined): TetrisMode {
  return modeId === 'sprint' ? 'sprint' : 'marathon';
}

export function gravityIntervalForLevel(level: number): number {
  const idx = Math.max(0, Math.min(GRAVITY_TABLE_TICKS.length - 1, level - 1));
  return GRAVITY_TABLE_TICKS[idx] ?? 1;
}

export function getPieceCells(
  kind: PieceKind,
  rot: number,
): readonly (readonly [number, number])[] {
  const r = rot & 3;
  switch (kind) {
    case 'I':
      if (r === 0)
        return [
          [0, 1],
          [1, 1],
          [2, 1],
          [3, 1],
        ];
      if (r === 1)
        return [
          [2, 0],
          [2, 1],
          [2, 2],
          [2, 3],
        ];
      if (r === 2)
        return [
          [0, 2],
          [1, 2],
          [2, 2],
          [3, 2],
        ];
      return [
        [1, 0],
        [1, 1],
        [1, 2],
        [1, 3],
      ];
    case 'O':
      return [
        [1, 0],
        [2, 0],
        [1, 1],
        [2, 1],
      ];
    case 'T':
      if (r === 0)
        return [
          [1, 0],
          [0, 1],
          [1, 1],
          [2, 1],
        ];
      if (r === 1)
        return [
          [1, 0],
          [1, 1],
          [2, 1],
          [1, 2],
        ];
      if (r === 2)
        return [
          [0, 1],
          [1, 1],
          [2, 1],
          [1, 2],
        ];
      return [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, 2],
      ];
    case 'S':
      if (r === 0)
        return [
          [1, 0],
          [2, 0],
          [0, 1],
          [1, 1],
        ];
      if (r === 1)
        return [
          [1, 0],
          [1, 1],
          [2, 1],
          [2, 2],
        ];
      if (r === 2)
        return [
          [1, 1],
          [2, 1],
          [0, 2],
          [1, 2],
        ];
      return [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 2],
      ];
    case 'Z':
      if (r === 0)
        return [
          [0, 0],
          [1, 0],
          [1, 1],
          [2, 1],
        ];
      if (r === 1)
        return [
          [2, 0],
          [1, 1],
          [2, 1],
          [1, 2],
        ];
      if (r === 2)
        return [
          [0, 1],
          [1, 1],
          [1, 2],
          [2, 2],
        ];
      return [
        [1, 0],
        [0, 1],
        [1, 1],
        [0, 2],
      ];
    case 'J':
      if (r === 0)
        return [
          [0, 0],
          [0, 1],
          [1, 1],
          [2, 1],
        ];
      if (r === 1)
        return [
          [1, 0],
          [2, 0],
          [1, 1],
          [1, 2],
        ];
      if (r === 2)
        return [
          [0, 1],
          [1, 1],
          [2, 1],
          [2, 2],
        ];
      return [
        [1, 0],
        [1, 1],
        [0, 2],
        [1, 2],
      ];
    case 'L':
      if (r === 0)
        return [
          [2, 0],
          [0, 1],
          [1, 1],
          [2, 1],
        ];
      if (r === 1)
        return [
          [1, 0],
          [1, 1],
          [1, 2],
          [2, 2],
        ];
      if (r === 2)
        return [
          [0, 1],
          [1, 1],
          [2, 1],
          [0, 2],
        ];
      return [
        [0, 0],
        [1, 0],
        [1, 1],
        [1, 2],
      ];
  }
}

const I_KICKS: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  '0>1': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '1>0': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '1>2': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
  '2>1': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '2>3': [
    [0, 0],
    [2, 0],
    [-1, 0],
    [2, -1],
    [-1, 2],
  ],
  '3>2': [
    [0, 0],
    [-2, 0],
    [1, 0],
    [-2, 1],
    [1, -2],
  ],
  '3>0': [
    [0, 0],
    [1, 0],
    [-2, 0],
    [1, 2],
    [-2, -1],
  ],
  '0>3': [
    [0, 0],
    [-1, 0],
    [2, 0],
    [-1, -2],
    [2, 1],
  ],
};

const JLSTZ_KICKS: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
  '0>1': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '1>0': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '1>2': [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, -2],
    [1, -2],
  ],
  '2>1': [
    [0, 0],
    [-1, 0],
    [-1, -1],
    [0, 2],
    [-1, 2],
  ],
  '2>3': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
  '3>2': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '3>0': [
    [0, 0],
    [-1, 0],
    [-1, 1],
    [0, -2],
    [-1, -2],
  ],
  '0>3': [
    [0, 0],
    [1, 0],
    [1, -1],
    [0, 2],
    [1, 2],
  ],
};

function getSrsKicks(
  kind: PieceKind,
  from: number,
  to: number,
): readonly (readonly [number, number])[] {
  if (kind === 'O') {
    return [[0, 0]];
  }
  const key = `${from & 3}>${to & 3}`;
  const table = kind === 'I' ? I_KICKS : JLSTZ_KICKS;
  return table[key] ?? [[0, 0]];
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
// Pure-TS 1:1 Deterministic Fallback Tetris Engine
// ============================================================================

export class FallbackTetrisEngine implements TetrisEngineHandle {
  public readonly runtime: TetrisRuntimeKind = 'js';
  public readonly mode: TetrisMode;
  public readonly seed: string;

  private readonly rng: DeterministicChaCha8Rng;
  private readonly board = new Uint8Array(TOTAL_CELLS);
  private readonly queue: PieceKind[] = [];
  private active: ActivePiece | null = null;
  private hold: PieceKind | null = null;
  private holdUsed = false;
  private scoreVal = 0;
  private linesVal = 0;
  private levelVal = 1;
  private piecesLockedVal = 0;
  private tetrisesVal = 0;
  private comboVal = 0;
  private maxComboVal = 0;
  private b2bActive = false;
  private b2bCountVal = 0;
  private tickVal = 0;
  private gravityTicks = 0;
  private lockTicks = 0;
  private lockResets = 0;
  private lastClearedLines = 0;
  private gameOverReason: GameOverReason | null = null;

  constructor(mode: TetrisMode, seed: string) {
    this.mode = mode;
    this.seed = seed;
    this.rng = new DeterministicChaCha8Rng(seed);
    this.ensureQueue();
    this.spawnNextPiece();
  }

  public applyAction(actionCode: number): boolean {
    if (this.gameOverReason !== null) {
      return false;
    }
    this.lastClearedLines = 0;
    switch (actionCode) {
      case ACTION_MOVE_LEFT:
        return this.tryShift(-1, 0);
      case ACTION_MOVE_RIGHT:
        return this.tryShift(1, 0);
      case ACTION_SOFT_DROP:
        return this.trySoftDrop();
      case ACTION_ROTATE_CW:
        return this.tryRotate(1);
      case ACTION_ROTATE_CCW:
        return this.tryRotate(3);
      case ACTION_HARD_DROP:
        return this.hardDrop();
      case ACTION_HOLD:
        return this.tryHold();
      default:
        return false;
    }
  }

  public stepTick(): boolean {
    if (this.gameOverReason !== null) {
      return false;
    }
    this.tickVal += 1;
    this.lastClearedLines = 0;

    if (!this.active) {
      this.gameOverReason = 'top_out';
      return false;
    }

    const grounded = !this.canPlace(
      this.active.kind,
      this.active.x,
      this.active.y + 1,
      this.active.rotation,
    );
    if (grounded) {
      this.gravityTicks = 0;
      this.lockTicks += 1;
      if (this.lockTicks >= LOCK_DELAY_TICKS) {
        this.lockActivePiece();
      }
    } else {
      this.lockTicks = 0;
      this.gravityTicks += 1;
      const interval = gravityIntervalForLevel(this.levelVal);
      if (this.gravityTicks >= interval) {
        this.gravityTicks = 0;
        this.active = { ...this.active, y: this.active.y + 1 };
      }
    }
    return this.gameOverReason === null;
  }

  public score(): number {
    return this.scoreVal;
  }

  public lines(): number {
    return this.linesVal;
  }

  public level(): number {
    return this.levelVal;
  }

  public tick(): number {
    return this.tickVal;
  }

  public elapsedMs(): number {
    return this.tickVal * TICK_MS;
  }

  public isGameOver(): boolean {
    return this.gameOverReason !== null;
  }

  public ghostY(): number | null {
    if (!this.active) {
      return null;
    }
    let y = this.active.y;
    while (this.canPlace(this.active.kind, this.active.x, y + 1, this.active.rotation)) {
      y += 1;
    }
    return y;
  }

  public snapshot(): TetrisSnapshot {
    const visibleStart = HIDDEN_ROWS * BOARD_WIDTH;
    const visibleBoard: number[] = [];
    for (let i = visibleStart; i < TOTAL_CELLS; i += 1) {
      visibleBoard.push(this.board[i] ?? 0);
    }

    return {
      width: BOARD_WIDTH,
      visible_height: VISIBLE_HEIGHT,
      hidden_rows: HIDDEN_ROWS,
      mode: this.mode,
      board: visibleBoard,
      active: this.active ? { ...this.active } : null,
      ghost_y: this.ghostY(),
      hold: this.hold,
      hold_used: this.holdUsed,
      next: this.queue.slice(0, NEXT_QUEUE_SIZE),
      score: this.scoreVal,
      lines: this.linesVal,
      level: this.levelVal,
      pieces_locked: this.piecesLockedVal,
      tetrises: this.tetrisesVal,
      combo: this.comboVal,
      max_combo: this.maxComboVal,
      b2b_active: this.b2bActive,
      b2b_count: this.b2bCountVal,
      tick: this.tickVal,
      elapsed_ms: this.elapsedMs(),
      gravity_interval_ticks: gravityIntervalForLevel(this.levelVal),
      last_cleared_lines: this.lastClearedLines,
      game_over: this.gameOverReason !== null,
      game_over_reason: this.gameOverReason,
    };
  }

  public dispose(): void {
    // Nothing to release in JS fallback.
  }

  private ensureQueue(): void {
    while (this.queue.length < NEXT_QUEUE_SIZE + 2) {
      const bag: PieceKind[] = [...PIECE_ORDER];
      for (let i = bag.length - 1; i >= 1; i -= 1) {
        const j = this.rng.genRangeU32(i + 1);
        const tmp = bag[i];
        const swap = bag[j];
        if (tmp !== undefined && swap !== undefined) {
          bag[i] = swap;
          bag[j] = tmp;
        }
      }
      this.queue.push(...bag);
    }
  }

  private spawnPiece(kind: PieceKind): void {
    const candidate: ActivePiece = { kind, x: 3, y: 0, rotation: 0 };
    this.gravityTicks = 0;
    this.lockTicks = 0;
    this.lockResets = 0;
    if (this.canPlace(candidate.kind, candidate.x, candidate.y, candidate.rotation)) {
      this.active = candidate;
    } else {
      this.active = null;
      this.gameOverReason = 'top_out';
    }
  }

  private spawnNextPiece(): void {
    this.ensureQueue();
    const next = this.queue.shift();
    if (!next) {
      this.active = null;
      this.gameOverReason = 'top_out';
      return;
    }
    this.ensureQueue();
    this.spawnPiece(next);
  }

  private canPlace(kind: PieceKind, x: number, y: number, rot: number): boolean {
    for (const [dx, dy] of getPieceCells(kind, rot)) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 0 || cx >= BOARD_WIDTH || cy < 0 || cy >= TOTAL_HEIGHT) {
        return false;
      }
      if ((this.board[cy * BOARD_WIDTH + cx] ?? 1) !== 0) {
        return false;
      }
    }
    return true;
  }

  private resetLockDelayIfGrounded(): void {
    if (!this.active) {
      return;
    }
    const grounded = !this.canPlace(
      this.active.kind,
      this.active.x,
      this.active.y + 1,
      this.active.rotation,
    );
    if (grounded && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTicks = 0;
      this.lockResets += 1;
    }
  }

  private tryShift(dx: number, dy: number): boolean {
    if (!this.active) {
      return false;
    }
    const nx = this.active.x + dx;
    const ny = this.active.y + dy;
    if (!this.canPlace(this.active.kind, nx, ny, this.active.rotation)) {
      return false;
    }
    this.active = { ...this.active, x: nx, y: ny };
    if (dy === 0) {
      this.resetLockDelayIfGrounded();
    }
    return true;
  }

  private trySoftDrop(): boolean {
    if (this.tryShift(0, 1)) {
      this.scoreVal += 1;
      this.gravityTicks = 0;
      this.lockTicks = 0;
      return true;
    }
    return false;
  }

  private tryRotate(delta: number): boolean {
    if (!this.active) {
      return false;
    }
    const targetRot = (this.active.rotation + delta) & 3;
    for (const [kx, ky] of getSrsKicks(this.active.kind, this.active.rotation, targetRot)) {
      const nx = this.active.x + kx;
      const ny = this.active.y + ky;
      if (this.canPlace(this.active.kind, nx, ny, targetRot)) {
        this.active = {
          kind: this.active.kind,
          x: nx,
          y: ny,
          rotation: targetRot,
        };
        this.resetLockDelayIfGrounded();
        return true;
      }
    }
    return false;
  }

  private hardDrop(): boolean {
    if (!this.active) {
      return false;
    }
    let y = this.active.y;
    let dropped = 0;
    while (this.canPlace(this.active.kind, this.active.x, y + 1, this.active.rotation)) {
      y += 1;
      dropped += 1;
    }
    this.active = { ...this.active, y };
    this.scoreVal += dropped * 2;
    this.lockActivePiece();
    return true;
  }

  private tryHold(): boolean {
    if (this.holdUsed || !this.active || this.active.y > HOLD_MAX_Y) {
      return false;
    }
    this.holdUsed = true;
    const currentKind = this.active.kind;
    if (this.hold !== null) {
      const stored = this.hold;
      this.hold = currentKind;
      this.spawnPiece(stored);
    } else {
      this.hold = currentKind;
      this.spawnNextPiece();
    }
    return true;
  }

  private lockActivePiece(): void {
    const piece = this.active;
    if (!piece) {
      return;
    }
    this.active = null;
    const code = PIECE_CODE[piece.kind];
    for (const [dx, dy] of getPieceCells(piece.kind, piece.rotation)) {
      const cx = piece.x + dx;
      const cy = piece.y + dy;
      if (cx >= 0 && cx < BOARD_WIDTH && cy >= 0 && cy < TOTAL_HEIGHT) {
        this.board[cy * BOARD_WIDTH + cx] = code;
      }
    }

    this.piecesLockedVal += 1;
    this.holdUsed = false;

    const cleared = this.clearCompletedLines();
    this.lastClearedLines = cleared;

    if (cleared > 0) {
      this.linesVal += cleared;
      const basePoints = cleared === 1 ? 100 : cleared === 2 ? 300 : cleared === 3 ? 500 : 800;
      let linePoints = basePoints * this.levelVal;
      if (cleared === 4) {
        this.tetrisesVal += 1;
        if (this.b2bActive) {
          linePoints += Math.floor(linePoints / 2);
          this.b2bCountVal += 1;
        }
        this.b2bActive = true;
      } else {
        this.b2bActive = false;
      }

      const comboBonus = this.comboVal * 50 * this.levelVal;
      this.scoreVal += linePoints + comboBonus;

      this.comboVal += 1;
      if (this.comboVal > this.maxComboVal) {
        this.maxComboVal = this.comboVal;
      }
      this.levelVal = 1 + Math.floor(this.linesVal / 10);

      if (this.mode === 'sprint' && this.linesVal >= SPRINT_TARGET_LINES) {
        this.gameOverReason = 'sprint_complete';
        return;
      }
    } else {
      this.comboVal = 0;
    }

    this.spawnNextPiece();
  }

  private clearCompletedLines(): number {
    let writeRow = TOTAL_HEIGHT;
    let cleared = 0;
    for (let readRow = TOTAL_HEIGHT - 1; readRow >= 0; readRow -= 1) {
      const rowStart = readRow * BOARD_WIDTH;
      let isFull = true;
      for (let col = 0; col < BOARD_WIDTH; col += 1) {
        if ((this.board[rowStart + col] ?? 0) === 0) {
          isFull = false;
          break;
        }
      }
      if (isFull) {
        cleared += 1;
      } else {
        writeRow -= 1;
        if (writeRow !== readRow) {
          const dstStart = writeRow * BOARD_WIDTH;
          for (let col = 0; col < BOARD_WIDTH; col += 1) {
            this.board[dstStart + col] = this.board[rowStart + col] ?? 0;
          }
        }
      }
    }
    for (let clearRow = 0; clearRow < writeRow; clearRow += 1) {
      const start = clearRow * BOARD_WIDTH;
      for (let col = 0; col < BOARD_WIDTH; col += 1) {
        this.board[start + col] = 0;
      }
    }
    return cleared;
  }
}

// ============================================================================
// Lazy WASM loader (`../engine/pkg/game_tetris_engine.js`)
// ============================================================================

interface WasmTetrisInstance {
  apply_action: (actionCode: number) => boolean;
  step_tick: () => boolean;
  score: () => number;
  lines: () => number;
  level: () => number;
  tick: () => number;
  elapsed_ms: () => number;
  is_game_over: () => boolean;
  state_json: () => string;
  free?: () => void;
}

interface WasmTetrisModule {
  default?: () => Promise<unknown>;
  WasmTetrisEngine?: new (mode: string, seed: string) => WasmTetrisInstance;
}

const WASM_GLOBS = import.meta.glob<WasmTetrisModule>('../engine/pkg/game_tetris_engine.js');
let cachedWasmModulePromise: Promise<WasmTetrisModule | null> | null = null;

async function loadWasmTetrisModule(): Promise<WasmTetrisModule | null> {
  if (cachedWasmModulePromise) {
    return cachedWasmModulePromise;
  }
  const loader = Object.values(WASM_GLOBS)[0];
  if (!loader) {
    return null;
  }
  cachedWasmModulePromise = loader()
    .then(async (mod) => {
      if (typeof mod.default === 'function') {
        await mod.default();
      }
      return mod;
    })
    .catch(() => null);
  return cachedWasmModulePromise;
}

function wrapWasmInstance(
  instance: WasmTetrisInstance,
  mode: TetrisMode,
  seed: string,
): TetrisEngineHandle {
  let disposed = false;
  let lastSnapshot: TetrisSnapshot = JSON.parse(instance.state_json()) as TetrisSnapshot;

  return {
    runtime: 'wasm',
    mode,
    seed,
    applyAction(actionCode: number): boolean {
      if (disposed) {
        return false;
      }
      const changed = instance.apply_action(actionCode);
      lastSnapshot = JSON.parse(instance.state_json()) as TetrisSnapshot;
      return changed;
    },
    stepTick(): boolean {
      if (disposed) {
        return false;
      }
      const alive = instance.step_tick();
      lastSnapshot = JSON.parse(instance.state_json()) as TetrisSnapshot;
      return alive;
    },
    score(): number {
      return disposed ? lastSnapshot.score : instance.score();
    },
    lines(): number {
      return disposed ? lastSnapshot.lines : instance.lines();
    },
    level(): number {
      return disposed ? lastSnapshot.level : instance.level();
    },
    tick(): number {
      return disposed ? lastSnapshot.tick : instance.tick();
    },
    elapsedMs(): number {
      return disposed ? lastSnapshot.elapsed_ms : instance.elapsed_ms();
    },
    isGameOver(): boolean {
      return disposed ? lastSnapshot.game_over : instance.is_game_over();
    },
    snapshot(): TetrisSnapshot {
      if (!disposed) {
        lastSnapshot = JSON.parse(instance.state_json()) as TetrisSnapshot;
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
 * Instantiates a Tetris engine backed by the compiled Rust WASM package when bundled,
 * seamlessly falling back to the 1:1 deterministic TypeScript engine in local dev & tests.
 */
export async function createTetrisEngine(
  mode: TetrisMode,
  seed: string,
): Promise<TetrisEngineHandle> {
  const wasmMod = await loadWasmTetrisModule();
  if (wasmMod?.WasmTetrisEngine) {
    try {
      const instance = new wasmMod.WasmTetrisEngine(mode, seed);
      return wrapWasmInstance(instance, mode, seed);
    } catch {
      // Fall back to deterministic TypeScript engine if WASM instantiation fails.
    }
  }
  return new FallbackTetrisEngine(mode, seed);
}

/**
 * Deterministically simulates a recorded replay sequence up to `targetTick` (or completion).
 */
export function simulateTetrisReplay(
  mode: TetrisMode,
  seed: string,
  events: readonly Pick<RecordedReplayEvent, 'tick' | 'action'>[],
  targetTick?: number,
): TetrisSnapshot {
  const engine = new FallbackTetrisEngine(mode, seed);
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
      engine.applyAction(event.action);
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

/**
 * Incremental Tetris replay player that advances in O(1) per forward tick instead of
 * re-simulating from tick 0 on every playback frame. Resets only on backward seek.
 */
export class TetrisReplayStepper {
  private readonly mode: TetrisMode;
  private readonly seed: string;
  private readonly events: readonly Pick<RecordedReplayEvent, 'tick' | 'action'>[];
  private engine: FallbackTetrisEngine;
  private eventIdx = 0;
  private hasFinishMarker = false;
  private finishTick: number = MAX_REPLAY_TICKS;
  private cachedTick = -1;
  private cachedSnapshot: TetrisSnapshot;

  constructor(
    mode: TetrisMode,
    seed: string,
    events: readonly Pick<RecordedReplayEvent, 'tick' | 'action'>[],
  ) {
    this.mode = mode;
    this.seed = seed;
    this.events = events;
    this.engine = new FallbackTetrisEngine(mode, seed);
    this.cachedSnapshot = this.engine.snapshot();
  }

  private reset(): void {
    this.engine = new FallbackTetrisEngine(this.mode, this.seed);
    this.eventIdx = 0;
    this.hasFinishMarker = false;
    this.finishTick = MAX_REPLAY_TICKS;
    this.cachedTick = -1;
    this.cachedSnapshot = this.engine.snapshot();
  }

  snapshotAt(targetTick: number): TetrisSnapshot {
    const safeTick = Math.max(0, Math.min(targetTick, MAX_REPLAY_TICKS));
    if (safeTick === this.cachedTick) {
      return this.cachedSnapshot;
    }
    if (safeTick < this.cachedTick) {
      this.reset();
    }

    while (this.eventIdx < this.events.length) {
      const event = this.events[this.eventIdx];
      if (!event) break;
      const boundedEventTick = Math.min(event.tick, MAX_REPLAY_TICKS);
      if (boundedEventTick > safeTick) {
        break;
      }
      while (this.engine.tick() < boundedEventTick && !this.engine.isGameOver()) {
        this.engine.stepTick();
      }
      this.eventIdx += 1;
      if (event.action === ACTION_FINISH) {
        this.hasFinishMarker = true;
        this.finishTick = boundedEventTick;
        break;
      }
      if (!this.engine.isGameOver()) {
        this.engine.applyAction(event.action);
      }
    }

    const cap = this.hasFinishMarker ? Math.min(safeTick, this.finishTick) : safeTick;
    while (this.engine.tick() < cap && !this.engine.isGameOver()) {
      this.engine.stepTick();
    }

    this.cachedTick = safeTick;
    this.cachedSnapshot = this.engine.snapshot();
    return this.cachedSnapshot;
  }
}
