import { useEffect, useMemo, useRef } from 'react';
import { createGameLoop, type GameLoopController, type VisibilityDocumentLike } from '../loop.js';

export interface UseGameLoopOptions {
  readonly enabled?: boolean;
  readonly paused?: boolean;
  readonly fixedDeltaMs?: number;
  readonly maxDeltaMs?: number;
  readonly autoPauseOnHidden?: boolean;
  readonly onRender?: (alpha: number) => void;
  readonly onVisibilityPause?: (paused: boolean) => void;
  readonly visibilityDocument?: VisibilityDocumentLike | null;
  readonly requestFrame?: (cb: (timestamp: number) => void) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly now?: () => number;
}

export interface UseGameLoopHandle {
  readonly pause: () => void;
  readonly resume: () => void;
  readonly step: (dtMs: number) => void;
  readonly isRunning: () => boolean;
  readonly isPaused: () => boolean;
}

/**
 * React hook wrapping `createGameLoop` with automatic pause/disposal on unmount
 * and automatic pause when `document.visibilityState === 'hidden'`.
 */
export function useGameLoop(
  callback: (dtMs: number) => void,
  options: UseGameLoopOptions = {},
): UseGameLoopHandle {
  const {
    enabled = true,
    paused = false,
    fixedDeltaMs,
    maxDeltaMs,
    autoPauseOnHidden = true,
    onRender,
    onVisibilityPause,
    visibilityDocument,
    requestFrame,
    cancelFrame,
    now,
  } = options;

  const updateRef = useRef(callback);
  const renderRef = useRef(onRender);
  const visibilityPauseRef = useRef(onVisibilityPause);
  const pausedRef = useRef(paused);
  const loopRef = useRef<GameLoopController | null>(null);

  updateRef.current = callback;
  renderRef.current = onRender;
  visibilityPauseRef.current = onVisibilityPause;
  pausedRef.current = paused;

  useEffect(() => {
    if (!enabled) {
      loopRef.current?.pause();
      loopRef.current?.dispose();
      loopRef.current = null;
      return;
    }

    const loop = createGameLoop({
      fixedDeltaMs,
      maxDeltaMs,
      autoPauseOnHidden,
      visibilityDocument,
      requestFrame,
      cancelFrame,
      now,
      onUpdate: (dtMs) => updateRef.current(dtMs),
      onRender: (alpha) => renderRef.current?.(alpha),
      onVisibilityPause: (isHiddenPaused) => visibilityPauseRef.current?.(isHiddenPaused),
    });

    loopRef.current = loop;
    loop.start();
    if (pausedRef.current) {
      loop.pause();
    }

    return () => {
      loop.pause();
      loop.dispose();
      if (loopRef.current === loop) {
        loopRef.current = null;
      }
    };
  }, [
    enabled,
    fixedDeltaMs,
    maxDeltaMs,
    autoPauseOnHidden,
    visibilityDocument,
    requestFrame,
    cancelFrame,
    now,
  ]);

  useEffect(() => {
    const loop = loopRef.current;
    if (!loop) {
      return;
    }
    if (paused) {
      loop.pause();
    } else {
      loop.resume();
    }
  }, [paused]);

  return useMemo<UseGameLoopHandle>(
    () => ({
      pause: () => loopRef.current?.pause(),
      resume: () => loopRef.current?.resume(),
      step: (dtMs: number) => loopRef.current?.step(dtMs),
      isRunning: () => loopRef.current?.isRunning() ?? false,
      isPaused: () => loopRef.current?.isPaused() ?? true,
    }),
    [],
  );
}
