export interface VisibilityDocumentLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

export interface GameLoopOptions {
  readonly fixedDeltaMs?: number;
  readonly maxDeltaMs?: number;
  readonly autoPauseOnHidden?: boolean;
  readonly onUpdate: (dtMs: number) => void;
  readonly onRender?: (alpha: number) => void;
  readonly onVisibilityPause?: (paused: boolean) => void;
  readonly now?: () => number;
  readonly requestFrame?: (cb: (timestamp: number) => void) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly visibilityDocument?: VisibilityDocumentLike | null;
}

export interface GameLoopController {
  start: () => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  isRunning: () => boolean;
  isPaused: () => boolean;
  step: (dtMs: number) => void;
  dispose: () => void;
}

const DEFAULT_FIXED_DELTA_MS = 1000 / 60;
const DEFAULT_MAX_DELTA_MS = 100;

export function createGameLoop(options: GameLoopOptions): GameLoopController {
  const fixedDeltaMs = options.fixedDeltaMs ?? DEFAULT_FIXED_DELTA_MS;
  const maxDeltaMs = options.maxDeltaMs ?? DEFAULT_MAX_DELTA_MS;
  const autoPauseOnHidden = options.autoPauseOnHidden ?? true;
  const now = options.now ?? (() => performance.now());
  const requestFrame =
    options.requestFrame ??
    ((cb: (timestamp: number) => void) => {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        return globalThis.requestAnimationFrame(cb);
      }
      return Number(setTimeout(() => cb(now()), fixedDeltaMs));
    });
  const cancelFrame =
    options.cancelFrame ??
    ((id: number) => {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(id);
        return;
      }
      clearTimeout(id);
    });
  const doc: VisibilityDocumentLike | null =
    options.visibilityDocument !== undefined
      ? options.visibilityDocument
      : typeof document !== 'undefined'
        ? document
        : null;

  let running = false;
  let manuallyPaused = false;
  let hiddenPaused = false;
  let rafId: number | null = null;
  let lastTimestamp: number | null = null;
  let accumulator = 0;
  let visibilityAttached = false;

  const isEffectivelyPaused = () => manuallyPaused || hiddenPaused;

  const advanceBy = (deltaMs: number) => {
    const clamped = Math.min(Math.max(0, deltaMs), maxDeltaMs);
    accumulator += clamped;
    while (accumulator >= fixedDeltaMs) {
      options.onUpdate(fixedDeltaMs);
      accumulator -= fixedDeltaMs;
    }
    options.onRender?.(accumulator / fixedDeltaMs);
  };

  const scheduleNext = () => {
    if (!running || isEffectivelyPaused() || rafId !== null) {
      return;
    }
    rafId = requestFrame(onFrame);
  };

  const clearScheduledFrame = () => {
    if (rafId !== null) {
      cancelFrame(rafId);
      rafId = null;
    }
  };

  const onFrame = (timestamp: number) => {
    rafId = null;
    if (!running || isEffectivelyPaused()) {
      return;
    }

    if (lastTimestamp === null) {
      lastTimestamp = timestamp;
    } else {
      const deltaMs = timestamp - lastTimestamp;
      lastTimestamp = timestamp;
      advanceBy(deltaMs);
    }

    scheduleNext();
  };

  const onVisibilityChange = () => {
    if (!autoPauseOnHidden || !doc) {
      return;
    }
    const hidden = doc.visibilityState === 'hidden';
    if (hidden === hiddenPaused) {
      return;
    }
    hiddenPaused = hidden;
    if (hidden) {
      clearScheduledFrame();
      lastTimestamp = null;
      options.onVisibilityPause?.(true);
    } else {
      lastTimestamp = null;
      options.onVisibilityPause?.(false);
      scheduleNext();
    }
  };

  const attachVisibility = () => {
    if (!autoPauseOnHidden || !doc || visibilityAttached) {
      return;
    }
    doc.addEventListener('visibilitychange', onVisibilityChange);
    visibilityAttached = true;
    if (doc.visibilityState === 'hidden') {
      hiddenPaused = true;
    }
  };

  const detachVisibility = () => {
    if (!doc || !visibilityAttached) {
      return;
    }
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    visibilityAttached = false;
  };

  return {
    start() {
      if (running) {
        return;
      }
      running = true;
      manuallyPaused = false;
      lastTimestamp = null;
      accumulator = 0;
      attachVisibility();
      if (hiddenPaused) {
        options.onVisibilityPause?.(true);
        return;
      }
      scheduleNext();
    },

    stop() {
      running = false;
      manuallyPaused = false;
      hiddenPaused = false;
      lastTimestamp = null;
      accumulator = 0;
      clearScheduledFrame();
      detachVisibility();
    },

    pause() {
      if (manuallyPaused) {
        return;
      }
      manuallyPaused = true;
      lastTimestamp = null;
      clearScheduledFrame();
    },

    resume() {
      if (!manuallyPaused) {
        return;
      }
      manuallyPaused = false;
      lastTimestamp = null;
      scheduleNext();
    },

    isRunning() {
      return running;
    },

    isPaused() {
      return isEffectivelyPaused();
    },

    step(dtMs: number) {
      advanceBy(dtMs);
    },

    dispose() {
      this.stop();
    },
  };
}
