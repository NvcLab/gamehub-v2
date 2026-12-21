import type { ReplayLog } from './generated/ReplayLog.js';
import type { GameReplay } from './types.js';

/** Maximum number of input events permitted in a single replay (matches `crates/game-core`). */
export const MAX_REPLAY_EVENTS = 100_000;

/** Maximum encoded replay payload size in bytes (128 KiB, matches `crates/game-core`). */
export const MAX_REPLAY_BYTES = 128 * 1024;

/** Binary container format version for `ReplayRecorder`. */
export const REPLAY_BINARY_VERSION = 1;

const REPLAY_MAGIC = new Uint8Array([0x47, 0x48, 0x52, 0x31]); // "GHR1"
const MAX_I32 = 2_147_483_647;
const MIN_I32 = -2_147_483_648;
const MAX_U32 = 4_294_967_295;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export type ReplayCapReason = 'max_events' | 'max_bytes';

export class ReplayLimitError extends Error {
  public readonly reason: ReplayCapReason;
  public readonly limit: number;
  public readonly actual: number;

  constructor(reason: ReplayCapReason, actual: number, limit: number) {
    const label =
      reason === 'max_events'
        ? `Replay event limit exceeded (${actual} > ${limit})`
        : `Replay byte limit exceeded (${actual} > ${limit} bytes)`;
    super(label);
    this.name = 'ReplayLimitError';
    this.reason = reason;
    this.limit = limit;
    this.actual = actual;
  }
}

export interface RecordedReplayEvent {
  readonly tick: number;
  readonly deltaTick: number;
  readonly action: number;
  readonly payload?: number;
}

export interface DecodedReplay {
  readonly version: number;
  readonly engineVersion: number;
  readonly seed: string;
  readonly events: readonly RecordedReplayEvent[];
}

export interface ReplayStats {
  readonly seed: string;
  readonly engineVersion: number;
  readonly eventCount: number;
  readonly byteLength: number;
  readonly maxEvents: number;
  readonly maxBytes: number;
  readonly isRecording: boolean;
  readonly truncated: boolean;
  readonly cappedReason: ReplayCapReason | null;
  readonly lastTick: number;
}

export interface ReplayRecorderOptions {
  readonly engineVersion?: number;
  readonly seed?: string;
  readonly maxEvents?: number;
  readonly maxBytes?: number;
  readonly throwOnLimit?: boolean;
}

function encodeZigZag32(value: number): number {
  return ((value << 1) ^ (value >> 31)) >>> 0;
}

function decodeZigZag32(encoded: number): number {
  return (encoded >>> 1) ^ -(encoded & 1);
}

function varintSize(value: number): number {
  let v = value >>> 0;
  let size = 1;
  while (v >= 0x80) {
    v >>>= 7;
    size += 1;
  }
  return size;
}

function writeVarint(out: number[], value: number): void {
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

function readVarint(bytes: Uint8Array, offset: number): { value: number; nextOffset: number } {
  let result = 0;
  let shift = 0;
  let cursor = offset;

  while (cursor < bytes.length) {
    const byte = bytes[cursor];
    if (byte === undefined) {
      throw new RangeError('Unexpected end of replay binary while reading varint');
    }
    cursor += 1;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result >>> 0, nextOffset: cursor };
    }
    shift += 7;
    if (shift > 35) {
      throw new RangeError('Replay varint overflow');
    }
  }

  throw new RangeError('Truncated varint in replay binary');
}

function encodedEventSize(deltaTick: number, action: number, payload?: number): number {
  const hasPayload = payload !== undefined;
  const taggedAction = ((action << 1) | (hasPayload ? 1 : 0)) >>> 0;
  let size = varintSize(deltaTick) + varintSize(taggedAction);
  if (hasPayload) {
    size += varintSize(encodeZigZag32(payload));
  }
  return size;
}

function assertValidUint(value: number, name: string, max: number): void {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${name} must be an integer between 0 and ${max}, got ${value}`);
  }
}

export function encodeReplayBase64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    result += BASE64_ALPHABET[(triple >>> 18) & 0x3f];
    result += BASE64_ALPHABET[(triple >>> 12) & 0x3f];
    result += hasB1 ? BASE64_ALPHABET[(triple >>> 6) & 0x3f] : '=';
    result += hasB2 ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return result;
}

export function decodeReplayBase64(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (clean.length % 4 !== 0) {
    throw new RangeError('Invalid base64 replay length');
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = (clean.length / 4) * 3 - padding;
  const output = new Uint8Array(byteLength);

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i] ?? '');
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1] ?? '');
    const c2Char = clean[i + 2] ?? '=';
    const c3Char = clean[i + 3] ?? '=';
    const c2 = c2Char === '=' ? 0 : BASE64_ALPHABET.indexOf(c2Char);
    const c3 = c3Char === '=' ? 0 : BASE64_ALPHABET.indexOf(c3Char);

    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new RangeError('Invalid character in base64 replay');
    }

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIdx < byteLength) {
      output[outIdx++] = (triple >>> 16) & 0xff;
    }
    if (outIdx < byteLength) {
      output[outIdx++] = (triple >>> 8) & 0xff;
    }
    if (outIdx < byteLength) {
      output[outIdx++] = triple & 0xff;
    }
  }

  return output;
}

export function decodeReplayBinary(
  bytes: Uint8Array,
  options: { readonly maxBytes?: number; readonly maxEvents?: number } = {},
): DecodedReplay {
  const maxBytes = options.maxBytes ?? MAX_REPLAY_BYTES;
  const maxEvents = options.maxEvents ?? MAX_REPLAY_EVENTS;

  if (bytes.byteLength > maxBytes) {
    throw new ReplayLimitError('max_bytes', bytes.byteLength, maxBytes);
  }
  if (bytes.byteLength < REPLAY_MAGIC.length + 4) {
    throw new RangeError('Replay binary is too short');
  }
  for (let i = 0; i < REPLAY_MAGIC.length; i += 1) {
    if (bytes[i] !== REPLAY_MAGIC[i]) {
      throw new RangeError('Invalid replay binary header');
    }
  }

  let cursor = REPLAY_MAGIC.length;
  const versionRead = readVarint(bytes, cursor);
  cursor = versionRead.nextOffset;
  if (versionRead.value !== REPLAY_BINARY_VERSION) {
    throw new RangeError(`Unsupported replay binary version: ${versionRead.value}`);
  }

  const engineRead = readVarint(bytes, cursor);
  cursor = engineRead.nextOffset;

  const seedLenRead = readVarint(bytes, cursor);
  cursor = seedLenRead.nextOffset;
  if (cursor + seedLenRead.value > bytes.byteLength) {
    throw new RangeError('Truncated replay seed');
  }
  const seedBytes = bytes.subarray(cursor, cursor + seedLenRead.value);
  const seed = new TextDecoder().decode(seedBytes);
  cursor += seedLenRead.value;

  const countRead = readVarint(bytes, cursor);
  cursor = countRead.nextOffset;
  if (countRead.value > maxEvents) {
    throw new ReplayLimitError('max_events', countRead.value, maxEvents);
  }

  const events: RecordedReplayEvent[] = [];
  let runningTick = 0;

  for (let i = 0; i < countRead.value; i += 1) {
    const deltaRead = readVarint(bytes, cursor);
    cursor = deltaRead.nextOffset;
    runningTick += deltaRead.value;

    const taggedActionRead = readVarint(bytes, cursor);
    cursor = taggedActionRead.nextOffset;
    const hasPayload = (taggedActionRead.value & 1) === 1;
    const action = taggedActionRead.value >>> 1;

    if (hasPayload) {
      const payloadRead = readVarint(bytes, cursor);
      cursor = payloadRead.nextOffset;
      events.push({
        tick: runningTick,
        deltaTick: deltaRead.value,
        action,
        payload: decodeZigZag32(payloadRead.value),
      });
    } else {
      events.push({
        tick: runningTick,
        deltaTick: deltaRead.value,
        action,
      });
    }
  }

  if (cursor !== bytes.byteLength) {
    throw new RangeError('Unexpected trailing bytes in replay binary');
  }

  return {
    version: versionRead.value,
    engineVersion: engineRead.value,
    seed,
    events,
  };
}

export class ReplayRecorder implements GameReplay {
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private readonly throwOnLimit: boolean;
  private readonly textEncoder = new TextEncoder();

  private seed: string;
  private engineVersion: number;
  private seedBytes: Uint8Array;
  private recording = true;
  private truncated = false;
  private cappedReason: ReplayCapReason | null = null;
  private lastTick = 0;
  private eventBytes = 0;
  private events: RecordedReplayEvent[] = [];

  constructor(options: ReplayRecorderOptions = {}) {
    this.maxEvents = options.maxEvents ?? MAX_REPLAY_EVENTS;
    this.maxBytes = options.maxBytes ?? MAX_REPLAY_BYTES;
    this.throwOnLimit = options.throwOnLimit ?? false;
    this.seed = options.seed ?? '';
    this.engineVersion = options.engineVersion ?? 1;
    assertValidUint(this.engineVersion, 'engineVersion', MAX_U32);
    this.seedBytes = this.textEncoder.encode(this.seed);
  }

  public start(seed: string, engineVersion = this.engineVersion): void {
    assertValidUint(engineVersion, 'engineVersion', MAX_U32);
    const encodedSeed = this.textEncoder.encode(seed);
    const emptySize = this.computeHeaderBytes(encodedSeed.byteLength, engineVersion, 0);
    if (emptySize > this.maxBytes) {
      throw new ReplayLimitError('max_bytes', emptySize, this.maxBytes);
    }

    this.seed = seed;
    this.seedBytes = encodedSeed;
    this.engineVersion = engineVersion;
    this.events = [];
    this.lastTick = 0;
    this.eventBytes = 0;
    this.truncated = false;
    this.cappedReason = null;
    this.recording = true;
  }

  public record(tick: number, action: number, payload?: number): boolean {
    if (!this.recording || this.truncated) {
      return false;
    }

    assertValidUint(tick, 'tick', MAX_U32);
    assertValidUint(action, 'action', 0x7fff_ffff);
    if (payload !== undefined) {
      if (!Number.isInteger(payload) || payload < MIN_I32 || payload > MAX_I32) {
        throw new RangeError(`payload must be a 32-bit signed integer, got ${payload}`);
      }
    }

    if (this.events.length > 0 && tick < this.lastTick) {
      throw new RangeError(`Replay ticks must be monotonic (${tick} < ${this.lastTick})`);
    }

    const nextCount = this.events.length + 1;
    if (nextCount > this.maxEvents) {
      this.truncated = true;
      this.cappedReason = 'max_events';
      if (this.throwOnLimit) {
        throw new ReplayLimitError('max_events', nextCount, this.maxEvents);
      }
      return false;
    }

    const deltaTick = this.events.length === 0 ? tick : tick - this.lastTick;
    const entrySize = encodedEventSize(deltaTick, action, payload);
    const projectedBytes =
      this.computeHeaderBytes(this.seedBytes.byteLength, this.engineVersion, nextCount) +
      this.eventBytes +
      entrySize;

    if (projectedBytes > this.maxBytes) {
      this.truncated = true;
      this.cappedReason = 'max_bytes';
      if (this.throwOnLimit) {
        throw new ReplayLimitError('max_bytes', projectedBytes, this.maxBytes);
      }
      return false;
    }

    const event: RecordedReplayEvent =
      payload === undefined ? { tick, deltaTick, action } : { tick, deltaTick, action, payload };

    this.events.push(event);
    this.lastTick = tick;
    this.eventBytes += entrySize;
    return true;
  }

  public stop(): void {
    this.recording = false;
  }

  public reset(): void {
    this.events = [];
    this.lastTick = 0;
    this.eventBytes = 0;
    this.truncated = false;
    this.cappedReason = null;
    this.recording = true;
  }

  public getEvents(): readonly RecordedReplayEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  public getStats(): ReplayStats {
    const byteLength =
      this.computeHeaderBytes(this.seedBytes.byteLength, this.engineVersion, this.events.length) +
      this.eventBytes;
    return {
      seed: this.seed,
      engineVersion: this.engineVersion,
      eventCount: this.events.length,
      byteLength,
      maxEvents: this.maxEvents,
      maxBytes: this.maxBytes,
      isRecording: this.recording,
      truncated: this.truncated,
      cappedReason: this.cappedReason,
      lastTick: this.lastTick,
    };
  }

  public toReplayLog(): ReplayLog {
    return {
      version: REPLAY_BINARY_VERSION,
      engine_version: this.engineVersion,
      events: this.events.map((event) => ({
        tick: event.tick,
        action: event.action,
        value: event.payload ?? 0,
      })),
    };
  }

  public toBinary(): Uint8Array {
    const out: number[] = [...REPLAY_MAGIC];
    writeVarint(out, REPLAY_BINARY_VERSION);
    writeVarint(out, this.engineVersion);
    writeVarint(out, this.seedBytes.byteLength);
    for (const byte of this.seedBytes) {
      out.push(byte);
    }
    writeVarint(out, this.events.length);

    for (const event of this.events) {
      writeVarint(out, event.deltaTick);
      const hasPayload = event.payload !== undefined;
      const taggedAction = ((event.action << 1) | (hasPayload ? 1 : 0)) >>> 0;
      writeVarint(out, taggedAction);
      if (hasPayload) {
        writeVarint(out, encodeZigZag32(event.payload));
      }
    }

    if (out.length > this.maxBytes) {
      throw new ReplayLimitError('max_bytes', out.length, this.maxBytes);
    }

    return new Uint8Array(out);
  }

  public encode(): Uint8Array {
    return this.toBinary();
  }

  public toBase64(): string {
    return encodeReplayBase64(this.toBinary());
  }

  private computeHeaderBytes(seedLen: number, engineVersion: number, eventCount: number): number {
    return (
      REPLAY_MAGIC.length +
      varintSize(REPLAY_BINARY_VERSION) +
      varintSize(engineVersion) +
      varintSize(seedLen) +
      seedLen +
      varintSize(eventCount)
    );
  }
}
