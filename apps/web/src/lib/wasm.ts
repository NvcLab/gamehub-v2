export type WasmExecutionMode = 'wasm' | 'fallback';

export interface SmokeRollResult {
  readonly value: number;
  readonly seed: string;
  readonly max: number;
  readonly mode: WasmExecutionMode;
}

export interface GameCoreWasmExports {
  readonly default?: () => Promise<unknown> | unknown;
  readonly game_core_smoke_roll: (seed: string, max: number) => number;
  readonly game_core_random_seed_hex?: () => string;
}

type WasmModuleLoader = () => Promise<GameCoreWasmExports | null>;

/**
 * Optional compile-time discovery of the `crates/game-core` wasm-pack output.
 * When `crates/game-core/pkg/game_core.js` exists, Vite bundles and loads the real WASM binary;
 * when absent (pre-wasm checkout or jsdom unit tests), this map is empty and the app still builds cleanly.
 */
const discoveredWasmModules = import.meta.glob<GameCoreWasmExports>(
  '../../../../crates/game-core/pkg/game_core.js',
);

const defaultWasmLoader: WasmModuleLoader = async () => {
  const loader = Object.values(discoveredWasmModules)[0];
  if (!loader) {
    return null;
  }
  const mod = await loader();
  if (typeof mod.default === 'function') {
    await mod.default();
  }
  return mod;
};

let activeLoader: WasmModuleLoader = defaultWasmLoader;
let cachedModulePromise: Promise<GameCoreWasmExports | null> | null = null;

/**
 * Loads and initializes the compiled `game-core` WASM module when available.
 */
export function loadGameCoreWasm(): Promise<GameCoreWasmExports | null> {
  if (!cachedModulePromise) {
    cachedModulePromise = activeLoader().catch(() => null);
  }
  return cachedModulePromise;
}

/**
 * Test hook for verifying both real-WASM and fallback execution paths deterministically.
 */
export function setGameCoreWasmLoaderForTests(loader: WasmModuleLoader | null): void {
  activeLoader = loader ?? defaultWasmLoader;
  cachedModulePromise = null;
}

/**
 * Pure deterministic fallback used only when the compiled `game-core` WASM package is absent.
 * Uses FNV-1a 32-bit hashing over UTF-8 bytes followed by a Mulberry32 mixing step.
 */
export function deterministicFallbackRoll(seed: string, max: number): number {
  const bound = Math.trunc(max);
  if (!Number.isFinite(bound) || bound <= 0) {
    return 0;
  }

  const bytes = new TextEncoder().encode(seed);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  // Mix state with one Mulberry32 avalanche step so similar seeds diverge cleanly.
  let state = (hash + 0x6d2b79f5) >>> 0;
  state = Math.imul(state ^ (state >>> 15), state | 1) >>> 0;
  state ^= (state + Math.imul(state ^ (state >>> 7), state | 61)) >>> 0;
  const output = (state ^ (state >>> 14)) >>> 0;

  return output % bound;
}

/**
 * Invokes `game_core_smoke_roll(seed, max)` through the loaded `game-core` WASM runtime
 * when available, otherwise falls back to `deterministicFallbackRoll` and reports `mode`.
 */
export async function smokeRoll(seed: string, max: number): Promise<SmokeRollResult> {
  const normalizedMax = Math.max(0, Math.trunc(max));
  if (normalizedMax === 0) {
    const wasmModule = await loadGameCoreWasm();
    return {
      value: 0,
      seed,
      max: 0,
      mode: wasmModule ? 'wasm' : 'fallback',
    };
  }

  const wasmModule = await loadGameCoreWasm();
  if (wasmModule && typeof wasmModule.game_core_smoke_roll === 'function') {
    const value = wasmModule.game_core_smoke_roll(seed, normalizedMax);
    return {
      value,
      seed,
      max: normalizedMax,
      mode: 'wasm',
    };
  }

  return {
    value: deterministicFallbackRoll(seed, normalizedMax),
    seed,
    max: normalizedMax,
    mode: 'fallback',
  };
}
