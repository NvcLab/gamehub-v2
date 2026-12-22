import { decodeReplayBinary, type ReplayViewProps } from '@gamehub/game-sdk';
import { HiDpiCanvas, type HiDpiCanvasSize, useGameLoop } from '@gamehub/game-sdk/react';
import { FastForward, Pause, Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderSnakeBoard } from './canvas-renderer.js';
import { normalizeSnakeMode, simulateSnakeReplay } from './engine-bridge.js';
import { createSnakeTranslator } from './i18n.js';

const PLAYBACK_SPEEDS = [1, 2, 4] as const;
type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export function ReplayView({ sdk, blob, seed, modeId }: ReplayViewProps) {
  const t = useMemo(() => createSnakeTranslator(sdk), [sdk]);
  const mode = normalizeSnakeMode(modeId);

  const decoded = useMemo(() => {
    try {
      const parsed = decodeReplayBinary(blob);
      return { ok: true as const, parsed };
    } catch {
      return { ok: false as const, parsed: null };
    }
  }, [blob]);

  const effectiveSeed = decoded.ok && decoded.parsed.seed ? decoded.parsed.seed : seed;

  const finalSnapshot = useMemo(() => {
    if (!decoded.ok) {
      return null;
    }
    return simulateSnakeReplay(mode, effectiveSeed, decoded.parsed.events);
  }, [decoded, effectiveSeed, mode]);

  const totalTicks = finalSnapshot?.tick ?? 0;

  const [currentTick, setCurrentTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 400,
    cssHeight: 400,
    pixelWidth: 400,
    pixelHeight: 400,
    dpr: 1,
  });
  const accumulatorMsRef = useRef(0);
  const lastBlobRef = useRef<Uint8Array | null>(blob);
  const lastConfigKeyRef = useRef<string>(`${mode}:${effectiveSeed}`);

  useEffect(() => {
    const configKey = `${mode}:${effectiveSeed}`;
    if (lastBlobRef.current !== blob || lastConfigKeyRef.current !== configKey) {
      lastBlobRef.current = blob;
      lastConfigKeyRef.current = configKey;
      setCurrentTick(0);
      setIsPlaying(false);
      accumulatorMsRef.current = 0;
    }
  }, [blob, mode, effectiveSeed]);

  const currentSnapshot = useMemo(() => {
    if (!decoded.ok) {
      return null;
    }
    return simulateSnakeReplay(mode, effectiveSeed, decoded.parsed.events, currentTick);
  }, [currentTick, decoded, effectiveSeed, mode]);

  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentSnapshot) {
      return;
    }
    const { cssWidth, cssHeight } = canvasSizeRef.current;
    renderSnakeBoard(canvas, cssWidth, cssHeight, currentSnapshot, {
      theme: sdk.env.theme,
      colorblindPalette: sdk.env.colorblindPalette,
      reducedMotion: sdk.env.reducedMotion,
      showGrid: true,
      nowMs: currentSnapshot.tick * 120,
    });
  }, [currentSnapshot, sdk.env.colorblindPalette, sdk.env.reducedMotion, sdk.env.theme]);

  useEffect(() => {
    drawCurrentFrame();
  }, [drawCurrentFrame]);

  useGameLoop(
    (dtMs) => {
      if (!currentSnapshot || totalTicks === 0) {
        return;
      }
      accumulatorMsRef.current += dtMs * speed;
      const stepMs = Math.max(40, currentSnapshot.tick_interval_ms);
      if (accumulatorMsRef.current < stepMs) {
        return;
      }
      const ticksToAdvance = Math.floor(accumulatorMsRef.current / stepMs);
      accumulatorMsRef.current -= ticksToAdvance * stepMs;

      setCurrentTick((prev) => {
        const next = Math.min(totalTicks, prev + ticksToAdvance);
        if (next >= totalTicks) {
          setIsPlaying(false);
        }
        return next;
      });
    },
    {
      enabled: decoded.ok && isPlaying && totalTicks > 0,
      paused: !isPlaying,
      fixedDeltaMs: 16,
      autoPauseOnHidden: true,
    },
  );

  const handleTogglePlay = () => {
    if (totalTicks === 0) {
      return;
    }
    if (currentTick >= totalTicks) {
      setCurrentTick(0);
      accumulatorMsRef.current = 0;
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleRestart = () => {
    setIsPlaying(false);
    accumulatorMsRef.current = 0;
    setCurrentTick(0);
  };

  const handleResize = useCallback(
    (size: HiDpiCanvasSize) => {
      canvasSizeRef.current = size;
      drawCurrentFrame();
    },
    [drawCurrentFrame],
  );

  if (!decoded.ok || !currentSnapshot) {
    return (
      <div
        data-testid="snake-replay-invalid"
        className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        {t('replay.invalidBlob')}
      </div>
    );
  }

  return (
    <div
      data-testid="snake-replay-view"
      className="flex h-full w-full max-w-full flex-col items-center justify-center gap-3 overflow-x-hidden p-3 sm:p-4"
    >
      <div className="flex w-full max-w-[460px] flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{t('replay.title')}</span>
        <div className="flex items-center gap-3 font-mono tabular-nums">
          <span data-testid="snake-replay-score">
            {t('replay.scoreLabel', { score: currentSnapshot.score })}
          </span>
          <span data-testid="snake-replay-apples">
            {t('replay.applesLabel', { apples: currentSnapshot.apples })}
          </span>
        </div>
      </div>

      <div className="relative aspect-square w-full max-w-[460px] overflow-hidden rounded-xl border border-border bg-surface shadow-lg">
        <HiDpiCanvas
          canvasRef={canvasRef}
          onResize={handleResize}
          aria-label={t('replay.title')}
          data-testid="snake-replay-canvas"
        />
      </div>

      <div className="flex w-full max-w-[460px] flex-col gap-2.5 rounded-xl border border-border bg-surface/90 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              data-testid="snake-replay-play-toggle"
              aria-label={isPlaying ? t('replay.pause') : t('replay.play')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              {isPlaying ? (
                <Pause className="size-3.5" aria-hidden="true" />
              ) : (
                <Play className="size-3.5" aria-hidden="true" />
              )}
              <span>{isPlaying ? t('replay.pause') : t('replay.play')}</span>
            </button>

            <button
              type="button"
              onClick={handleRestart}
              data-testid="snake-replay-restart"
              aria-label={t('replay.restart')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition hover:bg-muted"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('replay.restart')}</span>
            </button>
          </div>

          <fieldset
            aria-label={t('replay.speed')}
            className="m-0 flex items-center gap-1 border-0 p-0"
          >
            <FastForward className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {PLAYBACK_SPEEDS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setSpeed(option)}
                data-testid={`snake-replay-speed-${option}x`}
                aria-pressed={speed === option}
                className={
                  speed === option
                    ? 'rounded-md bg-emerald-500/20 px-2 py-1 text-xs font-semibold text-emerald-400 ring-1 ring-emerald-500/40'
                    : 'rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted'
                }
              >
                {option}x
              </button>
            ))}
          </fieldset>
        </div>

        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={totalTicks}
            value={currentTick}
            onChange={(event) => {
              setIsPlaying(false);
              accumulatorMsRef.current = 0;
              setCurrentTick(Number(event.target.value));
            }}
            aria-label={t('replay.scrubber')}
            data-testid="snake-replay-scrubber"
            className="h-2 w-full cursor-pointer accent-emerald-500"
          />
          <span
            data-testid="snake-replay-tick"
            className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
          >
            {t('replay.tickProgress', { current: currentTick, total: totalTicks })}
          </span>
        </div>
      </div>
    </div>
  );
}
