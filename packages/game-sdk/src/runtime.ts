import { createDisabledAdsAdapter } from './ads.js';
import { WebAudioManager, type WebAudioManagerOptions } from './audio.js';
import { HapticsManager, type HapticsManagerOptions } from './haptics.js';
import { InputManager, type InputManagerOptions } from './input.js';
import type { GameLoopController } from './loop.js';
import { ReplayRecorder, type ReplayRecorderOptions } from './replay.js';
import { SaveManager, type SaveManagerOptions } from './saves.js';
import type {
  GameAds,
  GameAuth,
  GameEnv,
  GameFormat,
  GameHud,
  GameLocale,
  GameRoom,
  GameRuns,
  GameSDK,
  GameSummaryPayload,
  HudMetric,
} from './types.js';

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

export interface GameHudCallbacks {
  readonly onScoreChange?: (score: number, formatted?: string) => void;
  readonly onMetricsChange?: (items: readonly HudMetric[]) => void;
  readonly onPlayingChange?: (active: boolean) => void;
  readonly onToast?: (message: string, kind: 'info' | 'success' | 'warning') => void;
  readonly onShowSummary?: (summary: GameSummaryPayload) => void;
}

export interface CreateGameSdkRuntimeOptions {
  readonly slug: string;
  readonly modeId?: string;
  readonly env?: Partial<GameEnv>;
  readonly auth?: Partial<GameAuth>;
  readonly translations?: Readonly<Record<string, string>>;
  readonly t?: (key: string, params?: Record<string, string | number>) => string;
  readonly hud?: GameHudCallbacks;
  readonly defaultSettings?: Readonly<Record<string, unknown>>;
  readonly onSettingsUpdate?: (next: Readonly<Record<string, unknown>>) => void;
  readonly assetsBaseUrl?: string;
  readonly runs?: GameRuns;
  readonly replay?: ReplayRecorder | ReplayRecorderOptions;
  readonly saves?: SaveManager | Omit<SaveManagerOptions, 'slug'>;
  readonly room?: GameRoom;
  readonly audio?: WebAudioManager | WebAudioManagerOptions;
  readonly haptics?: HapticsManager | HapticsManagerOptions;
  readonly input?: InputManager | InputManagerOptions;
  readonly ads?: GameAds;
  readonly eventTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly autoAttachListeners?: boolean;
}

export interface GameSdkRuntime {
  readonly sdk: GameSDK;
  readonly audio: WebAudioManager;
  readonly haptics: HapticsManager;
  readonly input: InputManager;
  readonly replay: ReplayRecorder;
  readonly saves: SaveManager;
  registerLoop: (loop: GameLoopController) => () => void;
  emitPauseChange: (paused: boolean) => void;
  emitRestart: () => void;
  isDisposed: () => boolean;
  dispose: () => Promise<void>;
}

function formatDurationMs(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalCentis = Math.floor(safeMs / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centis).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${mm}:${ss}.${cc}`;
  }
  return `${mm}:${ss}.${cc}`;
}

export function createGameFormat(locale: GameLocale): GameFormat {
  const intlLocale = locale === 'ru' ? 'ru-RU' : 'en-US';
  const numberFormatter = new Intl.NumberFormat(intlLocale);
  const compactFormatter = new Intl.NumberFormat(intlLocale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });

  return {
    time: formatDurationMs,
    number: (n) => numberFormatter.format(Number.isFinite(n) ? n : 0),
    compact: (n) => compactFormatter.format(Number.isFinite(n) ? n : 0),
  };
}

export function createTranslator(
  translations: Readonly<Record<string, string>> = {},
): (key: string, params?: Record<string, string | number>) => string {
  return (key, params) => {
    const template = translations[key] ?? key;
    if (!params) {
      return template;
    }
    return template.replace(PLACEHOLDER_RE, (match, name: string) => {
      const value = params[name];
      return value === undefined ? match : String(value);
    });
  };
}

function createLocalSeed(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.floor(Math.random() * 0xffff_ffff)
    .toString(16)
    .padStart(8, '0')}`;
}

function createGuestRunsAdapter(env?: {
  readonly challenge?: { readonly seed: string } | null;
  readonly daily?: { readonly seed: string } | null;
}): GameRuns {
  return {
    async start() {
      return {
        runToken: null,
        seed: env?.challenge?.seed ?? env?.daily?.seed ?? createLocalSeed(),
      };
    },
    async finish() {
      return null;
    },
  };
}

function createNoopRoomAdapter(): { room: GameRoom; clearListeners: () => void } {
  const listeners = new Set<(state: unknown) => void>();
  const room: GameRoom = {
    async connect() {},
    leave() {},
    sendAction() {},
    sendEmoji() {},
    sendChat() {},
    voteRematch() {},
    onState<S>(cb: (projectedState: S) => void) {
      const listener = cb as (state: unknown) => void;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    room,
    clearListeners: () => {
      listeners.clear();
    },
  };
}

function resolveAssetUrl(baseUrl: string, slug: string, relativePath: string): string {
  const trimmed = relativePath.replace(/^\/+/, '');
  const segments = trimmed.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  if (segments.some((segment) => segment === '..')) {
    throw new RangeError(`Asset path cannot traverse parent directories: "${relativePath}"`);
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join('/');
  return `${cleanBase}/${encodeURIComponent(slug)}/${encodedPath}`;
}

/**
 * Host factory assembling a complete `GameSDK` v2 runtime with deterministic lifecycle cleanup.
 */
export function createGameSdkRuntime(options: CreateGameSdkRuntimeOptions): GameSdkRuntime {
  const env: GameEnv = {
    platform: options.env?.platform ?? 'web',
    locale: options.env?.locale ?? 'en',
    theme: options.env?.theme ?? 'dark',
    device: options.env?.device ?? 'desktop',
    isFullscreen: options.env?.isFullscreen ?? false,
    reducedMotion: options.env?.reducedMotion ?? false,
    colorblindPalette: options.env?.colorblindPalette ?? 'none',
    mobileControlsLayout: options.env?.mobileControlsLayout ?? 'swipe_only',
    hintLimits: options.env?.hintLimits,
    daily: options.env?.daily ?? null,
    challenge: options.env?.challenge ?? null,
    initialRoomCode: options.env?.initialRoomCode ?? null,
  };

  const auth: GameAuth = {
    isGuest: options.auth?.isGuest ?? !options.auth?.user,
    user: options.auth?.user ?? null,
    promptSignIn: options.auth?.promptSignIn ?? (() => {}),
  };

  const audio =
    options.audio instanceof WebAudioManager ? options.audio : new WebAudioManager(options.audio);
  const haptics =
    options.haptics instanceof HapticsManager
      ? options.haptics
      : new HapticsManager(options.haptics);
  const input =
    options.input instanceof InputManager ? options.input : new InputManager(options.input);
  const replay =
    options.replay instanceof ReplayRecorder ? options.replay : new ReplayRecorder(options.replay);
  const saves =
    options.saves instanceof SaveManager
      ? options.saves
      : new SaveManager({
          slug: options.slug,
          userId: auth.user?.id ?? null,
          ...options.saves,
        });

  const ads: GameAds = options.ads ?? createDisabledAdsAdapter();
  const runs: GameRuns = options.runs ?? createGuestRunsAdapter(env);
  const noopRoom = options.room ? null : createNoopRoomAdapter();
  const room: GameRoom = options.room ?? (noopRoom as { room: GameRoom }).room;

  const autoAttach = options.autoAttachListeners ?? true;
  const resolvedTarget =
    options.eventTarget !== undefined
      ? options.eventTarget
      : typeof window !== 'undefined'
        ? window
        : null;

  let detachInput: (() => void) | null = null;
  let detachAudioUnlock: (() => void) | null = null;
  if (autoAttach && resolvedTarget) {
    detachInput = input.attach(resolvedTarget);
    detachAudioUnlock = audio.attachGestureUnlock(resolvedTarget);
  }

  const pauseListeners = new Set<(paused: boolean) => void>();
  const restartListeners = new Set<() => void>();
  const registeredLoops = new Set<GameLoopController>();

  const hud: GameHud = {
    setScore(score, formatted) {
      options.hud?.onScoreChange?.(score, formatted);
    },
    setMetrics(items) {
      options.hud?.onMetricsChange?.([...items]);
    },
    setPlaying(active) {
      options.hud?.onPlayingChange?.(active);
    },
    toast(message, kind = 'info') {
      options.hud?.onToast?.(message, kind);
    },
    onPauseChange(cb) {
      pauseListeners.add(cb);
      return () => {
        pauseListeners.delete(cb);
      };
    },
    onRestart(cb) {
      restartListeners.add(cb);
      return () => {
        restartListeners.delete(cb);
      };
    },
    showSummary(summary) {
      options.hud?.onShowSummary?.(summary);
    },
  };

  let currentSettings: Record<string, unknown> = { ...(options.defaultSettings ?? {}) };
  const settings = {
    get<T extends Record<string, unknown>>(): T {
      return { ...currentSettings } as T;
    },
    update<T extends Record<string, unknown>>(patch: Partial<T>): void {
      currentSettings = { ...currentSettings, ...patch };
      options.onSettingsUpdate?.({ ...currentSettings });
    },
  };

  const assetsBaseUrl = options.assetsBaseUrl ?? '/assets/games';
  const assets = {
    url(relativePath: string): string {
      return resolveAssetUrl(assetsBaseUrl, options.slug, relativePath);
    },
  };

  const t = options.t ?? createTranslator(options.translations);
  const format = createGameFormat(env.locale);

  const sdk: GameSDK = {
    slug: options.slug,
    modeId: options.modeId ?? 'default',
    env,
    auth,
    t,
    format,
    hud,
    settings,
    assets,
    runs,
    replay,
    saves,
    room,
    audio,
    haptics,
    input,
    ads,
  };

  let disposed = false;

  return {
    sdk,
    audio,
    haptics,
    input,
    replay,
    saves,

    registerLoop(loop: GameLoopController): () => void {
      if (disposed) {
        loop.pause();
        loop.dispose();
        return () => {};
      }
      registeredLoops.add(loop);
      return () => {
        registeredLoops.delete(loop);
      };
    },

    emitPauseChange(paused: boolean): void {
      if (disposed) {
        return;
      }
      for (const listener of pauseListeners) {
        listener(paused);
      }
    },

    emitRestart(): void {
      if (disposed) {
        return;
      }
      for (const listener of restartListeners) {
        listener();
      }
    },

    isDisposed(): boolean {
      return disposed;
    },

    async dispose(): Promise<void> {
      if (disposed) {
        return;
      }
      disposed = true;

      for (const loop of registeredLoops) {
        loop.pause();
        loop.dispose();
      }
      registeredLoops.clear();

      detachInput?.();
      detachInput = null;
      input.detach();

      detachAudioUnlock?.();
      detachAudioUnlock = null;

      replay.stop();
      saves.dispose();
      room.leave();
      noopRoom?.clearListeners();
      pauseListeners.clear();
      restartListeners.clear();

      await audio.dispose();
    },
  };
}
