import { afterEach, describe, expect, it, vi } from 'vitest';
import { deterministicFallbackRoll, setGameCoreWasmLoaderForTests, smokeRoll } from '@/lib/wasm';

describe('WASM game-core smoke roll helper', () => {
  afterEach(() => {
    setGameCoreWasmLoaderForTests(null);
  });

  it('returns deterministic results within [0, max) in fallback mode', async () => {
    setGameCoreWasmLoaderForTests(async () => null);

    const first = await smokeRoll('daily:2026-12-21:tetris', 100);
    const second = await smokeRoll('daily:2026-12-21:tetris', 100);
    const other = await smokeRoll('daily:2026-12-22:snake', 100);

    expect(first).toEqual(second);
    expect(first.mode).toBe('fallback');
    expect(first.value).toBeGreaterThanOrEqual(0);
    expect(first.value).toBeLessThan(100);
    expect(other.value).not.toBe(first.value);
  });

  it('handles max === 0 safely without NaN or throwing', async () => {
    setGameCoreWasmLoaderForTests(async () => null);

    expect(deterministicFallbackRoll('smoke', 0)).toBe(0);
    expect(deterministicFallbackRoll('smoke', -5)).toBe(0);

    const zeroRoll = await smokeRoll('smoke', 0);
    expect(zeroRoll).toEqual({
      value: 0,
      seed: 'smoke',
      max: 0,
      mode: 'fallback',
    });
  });

  it('uses game_core_smoke_roll and reports mode="wasm" when WASM module is loaded', async () => {
    const wasmRollMock = vi.fn((_seed: string, _max: number) => 42);
    setGameCoreWasmLoaderForTests(async () => ({
      game_core_smoke_roll: wasmRollMock,
    }));

    const result = await smokeRoll('wasm-seed', 100);
    expect(wasmRollMock).toHaveBeenCalledWith('wasm-seed', 100);
    expect(result).toEqual({
      value: 42,
      seed: 'wasm-seed',
      max: 100,
      mode: 'wasm',
    });
  });
});
