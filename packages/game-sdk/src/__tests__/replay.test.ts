import { describe, expect, it } from 'vitest';
import {
  decodeReplayBase64,
  decodeReplayBinary,
  encodeReplayBase64,
  MAX_REPLAY_BYTES,
  MAX_REPLAY_EVENTS,
  REPLAY_BINARY_VERSION,
  ReplayLimitError,
  ReplayRecorder,
} from '../replay.js';

describe('ReplayRecorder', () => {
  it('records deterministic events with delta ticks and round-trips through compact binary and base64', () => {
    const recorder = new ReplayRecorder();
    recorder.start('daily-2026-12-21', 3);

    expect(recorder.record(10, 1)).toBe(true);
    expect(recorder.record(15, 2, -4)).toBe(true);
    expect(recorder.record(15, 3, 0)).toBe(true);
    expect(recorder.record(320, 12, 1024)).toBe(true);

    recorder.stop();
    // Events after stop() are ignored.
    expect(recorder.record(400, 1)).toBe(false);

    const stats = recorder.getStats();
    expect(stats.seed).toBe('daily-2026-12-21');
    expect(stats.engineVersion).toBe(3);
    expect(stats.eventCount).toBe(4);
    expect(stats.isRecording).toBe(false);
    expect(stats.truncated).toBe(false);
    expect(stats.lastTick).toBe(320);

    const binary = recorder.toBinary();
    expect(binary).toEqual(recorder.encode());
    expect(binary.byteLength).toBe(stats.byteLength);

    const decoded = decodeReplayBinary(binary);
    expect(decoded).toEqual({
      version: REPLAY_BINARY_VERSION,
      engineVersion: 3,
      seed: 'daily-2026-12-21',
      events: [
        { tick: 10, deltaTick: 10, action: 1 },
        { tick: 15, deltaTick: 5, action: 2, payload: -4 },
        { tick: 15, deltaTick: 0, action: 3, payload: 0 },
        { tick: 320, deltaTick: 305, action: 12, payload: 1024 },
      ],
    });

    const base64 = recorder.toBase64();
    expect(encodeReplayBase64(binary)).toBe(base64);
    expect(decodeReplayBase64(base64)).toEqual(binary);

    const log = recorder.toReplayLog();
    expect(log).toEqual({
      version: REPLAY_BINARY_VERSION,
      engine_version: 3,
      events: [
        { tick: 10, action: 1, value: 0 },
        { tick: 15, action: 2, value: -4 },
        { tick: 15, action: 3, value: 0 },
        { tick: 320, action: 12, value: 1024 },
      ],
    });
  });

  it('rejects non-monotonic ticks and resets cleanly', () => {
    const recorder = new ReplayRecorder();
    recorder.start('seed-a', 1);
    recorder.record(50, 1);

    expect(() => recorder.record(49, 2)).toThrow(/monotonic/i);

    recorder.reset();
    expect(recorder.getStats().eventCount).toBe(0);
    expect(recorder.getStats().isRecording).toBe(true);
    expect(recorder.record(0, 4)).toBe(true);
  });

  it('enforces client-side event count cap', () => {
    expect(MAX_REPLAY_EVENTS).toBe(100_000);
    expect(MAX_REPLAY_BYTES).toBe(128 * 1024);

    const recorder = new ReplayRecorder({ maxEvents: 3 });
    recorder.start('seed-cap', 1);

    expect(recorder.record(1, 1)).toBe(true);
    expect(recorder.record(2, 1)).toBe(true);
    expect(recorder.record(3, 1)).toBe(true);
    expect(recorder.record(4, 1)).toBe(false);

    const stats = recorder.getStats();
    expect(stats.eventCount).toBe(3);
    expect(stats.truncated).toBe(true);
    expect(stats.cappedReason).toBe('max_events');

    const strict = new ReplayRecorder({ maxEvents: 2, throwOnLimit: true });
    strict.start('seed-strict', 1);
    strict.record(1, 1);
    strict.record(2, 1);
    expect(() => strict.record(3, 1)).toThrow(ReplayLimitError);
  });

  it('enforces client-side byte cap and decoder rejects oversized payloads', () => {
    const recorder = new ReplayRecorder({ maxBytes: 32 });
    recorder.start('seed', 1);

    let accepted = 0;
    for (let i = 0; i < 50; i += 1) {
      if (recorder.record(i * 10, 5, 100_000)) {
        accepted += 1;
      }
    }

    const stats = recorder.getStats();
    expect(accepted).toBeGreaterThan(0);
    expect(accepted).toBeLessThan(50);
    expect(stats.truncated).toBe(true);
    expect(stats.cappedReason).toBe('max_bytes');
    expect(recorder.toBinary().byteLength).toBeLessThanOrEqual(32);

    const oversized = new Uint8Array(MAX_REPLAY_BYTES + 1);
    expect(() => decodeReplayBinary(oversized)).toThrow(ReplayLimitError);
  });
});
