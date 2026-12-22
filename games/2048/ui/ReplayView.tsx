import { decodeReplayBinary, type ReplayViewProps } from '@gamehub/game-sdk';
import { useGameLoop } from '@gamehub/game-sdk/react';
import { FastForward, Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Board2048 } from './Board2048.js';
import { normalizeMode2048, simulate2048Replay } from './engine-bridge.js';
import { create2048Translator } from './i18n.js';
import { getBoardSurfacePalette } from './tile-palette.js';

const PLAYBACK_SPEEDS = [1, 2, 4] as const;
type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];
const BASE_STEP_MS = 320;

export function ReplayView({ sdk, blob, seed, modeId }: ReplayViewProps) {
  const t = useMemo(() => create2048Translator(sdk), [sdk]);
  const mode = normalizeMode2048(modeId);
  const surface = getBoardSurfacePalette(sdk.env.theme);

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
    return simulate2048Replay(mode, effectiveSeed, decoded.parsed.events);
  }, [decoded, effectiveSeed, mode]);

  const totalMoves = finalSnapshot?.moves ?? 0;

  const [currentMove, setCurrentMove] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const accumulatorMsRef = useRef(0);
  const lastBlobRef = useRef<Uint8Array | null>(blob);
  const lastConfigKeyRef = useRef<string>(`${mode}:${effectiveSeed}`);

  useEffect(() => {
    const configKey = `${mode}:${effectiveSeed}`;
    if (lastBlobRef.current !== blob || lastConfigKeyRef.current !== configKey) {
      lastBlobRef.current = blob;
      lastConfigKeyRef.current = configKey;
      setCurrentMove(0);
      setIsPlaying(false);
      accumulatorMsRef.current = 0;
    }
  }, [blob, effectiveSeed, mode]);

  const currentSnapshot = useMemo(() => {
    if (!decoded.ok) {
      return null;
    }
    return simulate2048Replay(mode, effectiveSeed, decoded.parsed.events, currentMove);
  }, [currentMove, decoded, effectiveSeed, mode]);

  useGameLoop(
    (dtMs) => {
      if (!currentSnapshot || totalMoves === 0) {
        return;
      }
      accumulatorMsRef.current += dtMs * speed;
      if (accumulatorMsRef.current < BASE_STEP_MS) {
        return;
      }
      const steps = Math.floor(accumulatorMsRef.current / BASE_STEP_MS);
      accumulatorMsRef.current -= steps * BASE_STEP_MS;

      setCurrentMove((prev) => {
        const next = Math.min(totalMoves, prev + steps);
        if (next >= totalMoves) {
          setIsPlaying(false);
        }
        return next;
      });
    },
    {
      enabled: decoded.ok && isPlaying && totalMoves > 0,
      paused: !isPlaying,
      fixedDeltaMs: 16,
      autoPauseOnHidden: true,
    },
  );

  const handleTogglePlay = () => {
    if (totalMoves === 0) {
      return;
    }
    if (currentMove >= totalMoves) {
      setCurrentMove(0);
      accumulatorMsRef.current = 0;
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  };

  const handleRestart = () => {
    setIsPlaying(false);
    accumulatorMsRef.current = 0;
    setCurrentMove(0);
  };

  if (!decoded.ok || !currentSnapshot) {
    return (
      <div
        data-testid="game-2048-replay-invalid"
        className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        {t('replay.invalidBlob')}
      </div>
    );
  }

  return (
    <div
      data-testid="game-2048-replay-view"
      className="flex h-full w-full max-w-full flex-col items-center justify-center gap-3 overflow-x-hidden p-3 sm:p-4"
    >
      <div className="flex w-full max-w-[440px] flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{t('replay.title')}</span>
        <div className="flex items-center gap-3 font-mono tabular-nums">
          <span data-testid="game-2048-replay-score">
            {t('replay.scoreLabel', { score: currentSnapshot.score })}
          </span>
          <span data-testid="game-2048-replay-tile">
            {t('replay.tileLabel', { tile: currentSnapshot.max_tile })}
          </span>
        </div>
      </div>

      <div className="aspect-square w-full max-w-[440px]">
        <Board2048
          snapshot={currentSnapshot}
          theme={sdk.env.theme}
          colorblindPalette={sdk.env.colorblindPalette}
          reducedMotion={sdk.env.reducedMotion}
          ariaLabel={t('replay.title')}
          testId="game-2048-replay-board"
        />
      </div>

      <div className="flex w-full max-w-[440px] flex-col gap-2.5 rounded-xl border border-border bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              data-testid="game-2048-replay-play-toggle"
              aria-label={isPlaying ? t('replay.pause') : t('replay.play')}
              style={{
                backgroundColor: surface.accentBg,
                color: surface.accentText,
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90"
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
              data-testid="game-2048-replay-restart"
              aria-label={t('replay.restart')}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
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
                data-testid={`game-2048-replay-speed-${option}x`}
                aria-pressed={speed === option}
                style={
                  speed === option
                    ? {
                        borderColor: surface.accentBorder,
                        color: surface.accentBg,
                      }
                    : undefined
                }
                className={
                  speed === option
                    ? 'rounded-md border bg-amber-500/15 px-2 py-1 font-mono text-xs font-semibold tabular-nums'
                    : 'rounded-md px-2 py-1 font-mono text-xs font-medium tabular-nums text-muted-foreground hover:bg-muted'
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
            max={totalMoves}
            value={currentMove}
            onChange={(event) => {
              setIsPlaying(false);
              accumulatorMsRef.current = 0;
              setCurrentMove(Number(event.target.value));
            }}
            aria-label={t('replay.scrubber')}
            data-testid="game-2048-replay-scrubber"
            className="h-2 w-full cursor-pointer accent-amber-500"
          />
          <span
            data-testid="game-2048-replay-move"
            className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
          >
            {t('replay.moveProgress', { current: currentMove, total: totalMoves })}
          </span>
        </div>
      </div>
    </div>
  );
}
