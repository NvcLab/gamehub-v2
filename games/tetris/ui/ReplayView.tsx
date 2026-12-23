import { decodeReplayBinary, type ReplayViewProps } from '@gamehub/game-sdk';
import { HiDpiCanvas, type HiDpiCanvasSize, useGameLoop } from '@gamehub/game-sdk/react';
import { FastForward, Pause, Play, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderTetrisBoard } from './canvas-renderer.js';
import {
  normalizeTetrisMode,
  simulateTetrisReplay,
  TetrisReplayStepper,
  TICK_MS,
} from './engine-bridge.js';
import { createTetrisTranslator } from './i18n.js';

const PLAYBACK_SPEEDS = [1, 2, 4] as const;
type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export function ReplayView({ sdk, blob, seed, modeId }: ReplayViewProps) {
  const t = useMemo(() => createTetrisTranslator(sdk), [sdk]);
  const mode = normalizeTetrisMode(modeId);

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
    return simulateTetrisReplay(mode, effectiveSeed, decoded.parsed.events);
  }, [decoded, effectiveSeed, mode]);

  const totalTicks = finalSnapshot?.tick ?? 0;

  const [currentTick, setCurrentTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 260,
    cssHeight: 520,
    pixelWidth: 260,
    pixelHeight: 520,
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

  const replayStepper = useMemo(() => {
    if (!decoded.ok) {
      return null;
    }
    return new TetrisReplayStepper(mode, effectiveSeed, decoded.parsed.events);
  }, [decoded, effectiveSeed, mode]);

  const currentSnapshot = useMemo(() => {
    if (!replayStepper) {
      return null;
    }
    return replayStepper.snapshotAt(currentTick);
  }, [currentTick, replayStepper]);

  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentSnapshot) {
      return;
    }
    const { cssWidth, cssHeight } = canvasSizeRef.current;
    renderTetrisBoard(canvas, cssWidth, cssHeight, currentSnapshot, {
      theme: sdk.env.theme,
      colorblindPalette: sdk.env.colorblindPalette,
      reducedMotion: sdk.env.reducedMotion,
      showGrid: true,
      showGhost: true,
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
      if (accumulatorMsRef.current < TICK_MS) {
        return;
      }
      const ticksToAdvance = Math.floor(accumulatorMsRef.current / TICK_MS);
      accumulatorMsRef.current -= ticksToAdvance * TICK_MS;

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
        data-testid="tetris-replay-invalid"
        className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        {t('replay.invalidBlob')}
      </div>
    );
  }

  return (
    <div
      data-testid="tetris-replay-view"
      className="flex h-full w-full max-w-full flex-col items-center justify-center gap-3 overflow-x-hidden p-3 sm:p-4"
    >
      <div className="flex w-full max-w-[360px] flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{t('replay.title')}</span>
        <div className="flex items-center gap-3 font-mono tabular-nums">
          {mode === 'sprint' ? (
            <span data-testid="tetris-replay-time">
              {t('replay.timeLabel', { time: sdk.format.time(currentSnapshot.elapsed_ms) })}
            </span>
          ) : (
            <span data-testid="tetris-replay-score">
              {t('replay.scoreLabel', { score: currentSnapshot.score })}
            </span>
          )}
          <span data-testid="tetris-replay-lines">
            {t('replay.linesLabel', { lines: currentSnapshot.lines })}
          </span>
        </div>
      </div>

      <div className="relative aspect-[1/2] h-[min(50dvh,440px)] w-auto max-w-[260px] shrink-0 overflow-hidden rounded-xl border border-violet-500/30 bg-surface shadow-lg">
        <HiDpiCanvas
          canvasRef={canvasRef}
          onResize={handleResize}
          aria-label={t('replay.title')}
          data-testid="tetris-replay-canvas"
        />
      </div>

      <div className="flex w-full max-w-[360px] flex-col gap-2.5 rounded-xl border border-border bg-surface/90 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              data-testid="tetris-replay-play-toggle"
              aria-label={isPlaying ? t('replay.pause') : t('replay.play')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-500 px-3 text-xs font-semibold text-white transition hover:bg-violet-400"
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
              data-testid="tetris-replay-restart"
              aria-label={t('replay.restart')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background/60 text-foreground transition hover:bg-background"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          <fieldset className="flex items-center gap-1 border-0 p-0" aria-label={t('replay.speed')}>
            <FastForward className="mr-0.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            {PLAYBACK_SPEEDS.map((candidate) => (
              <button
                key={candidate}
                type="button"
                onClick={() => setSpeed(candidate)}
                data-testid={`tetris-replay-speed-${candidate}`}
                aria-pressed={speed === candidate}
                className={`h-7 rounded-md px-2 text-xs font-mono font-semibold transition ${
                  speed === candidate
                    ? 'bg-violet-500 text-white'
                    : 'border border-border bg-background/60 text-muted-foreground hover:text-foreground'
                }`}
              >
                {candidate}x
              </button>
            ))}
          </fieldset>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            type="range"
            min={0}
            max={Math.max(1, totalTicks)}
            value={Math.min(currentTick, Math.max(1, totalTicks))}
            disabled={totalTicks === 0}
            onChange={(event) => {
              setIsPlaying(false);
              accumulatorMsRef.current = 0;
              setCurrentTick(Number(event.target.value));
            }}
            aria-label={t('replay.scrubLabel')}
            data-testid="tetris-replay-scrubber"
            className="h-1.5 flex-1 cursor-pointer accent-violet-500"
          />
          <span
            data-testid="tetris-replay-ticks"
            className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground"
          >
            {t('replay.tickLabel', { current: currentTick, total: totalTicks })}
          </span>
        </div>
      </div>
    </div>
  );
}
