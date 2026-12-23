import type { GameAction, GameComponentProps } from '@gamehub/game-sdk';
import {
  type DPadDirection,
  HiDpiCanvas,
  type HiDpiCanvasSize,
  TouchDPad,
  useGameLoop,
} from '@gamehub/game-sdk/react';
import { Play } from 'lucide-react';
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderSnakeBoard } from './canvas-renderer.js';
import {
  ACTION_FINISH,
  createSnakeEngine,
  directionToActionCode,
  FallbackSnakeEngine,
  normalizeSnakeMode,
  SNAKE_ENGINE_VERSION,
  type SnakeDirection,
  type SnakeEngineHandle,
  type SnakeRuntimeKind,
  type SnakeSnapshot,
} from './engine-bridge.js';
import { createSnakeTranslator } from './i18n.js';
import { ReplayView } from './ReplayView.js';

export { ReplayView };

const SWIPE_THRESHOLD_PX = 24;

interface SnakeSettings extends Record<string, unknown> {
  readonly gridLines?: boolean;
  readonly showControlsHint?: boolean;
}

type RunPhase = 'loading' | 'ready' | 'playing' | 'gameover';

function actionToDirection(action: GameAction): SnakeDirection | null {
  switch (action) {
    case 'up':
      return 'up';
    case 'down':
      return 'down';
    case 'left':
      return 'left';
    case 'right':
      return 'right';
    default:
      return null;
  }
}

function createLocalFallbackSeed(): string {
  return `snake-${Date.now().toString(36)}`;
}

export default function SnakeGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createSnakeTranslator(sdk), [sdk]);
  const mode = normalizeSnakeMode(sdk.modeId);

  const [phase, setPhase] = useState<RunPhase>('loading');
  const [paused, setPaused] = useState(false);
  const [runtimeKind, setRuntimeKind] = useState<SnakeRuntimeKind>('js');
  const [activeSeed, setActiveSeed] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const engineRef = useRef<SnakeEngineHandle | null>(null);
  const snapshotRef = useRef<SnakeSnapshot | null>(null);
  const prevSnapshotRef = useRef<SnakeSnapshot | null>(null);
  const phaseRef = useRef<RunPhase>('loading');
  const pausedRef = useRef<boolean>(false);
  phaseRef.current = phase;
  pausedRef.current = paused;
  const runTokenRef = useRef<string | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const elapsedPlayMsRef = useRef<number>(0);
  const tickAccumulatorMsRef = useRef<number>(0);
  const runGenerationRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 440,
    cssHeight: 440,
    pixelWidth: 440,
    pixelHeight: 440,
    dpr: 1,
  });
  const swipeOriginRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly id: number;
  } | null>(null);

  const syncHudFromSnapshot = useCallback(
    (snap: SnakeSnapshot) => {
      sdk.hud.setScore(snap.score, sdk.format.number(snap.score));
      sdk.hud.setMetrics([
        { label: t('hud.apples'), value: snap.apples },
        { label: t('hud.speed'), value: t('hud.speedValue', { level: snap.speed_level }) },
        {
          label: t('hud.combo'),
          value: snap.combo > 0 ? t('hud.comboValue', { combo: snap.combo }) : '-',
        },
      ]);
    },
    [sdk, t],
  );

  const drawFrame = useCallback(
    (nowMs = typeof performance !== 'undefined' ? performance.now() : 0) => {
      const canvas = canvasRef.current;
      const snap = snapshotRef.current;
      if (!canvas || !snap) {
        return;
      }
      const settings = sdk.settings.get<SnakeSettings>();
      const { cssWidth, cssHeight } = canvasSizeRef.current;
      const stepMs = Math.max(1, snap.tick_interval_ms);
      const interpAlpha =
        phaseRef.current === 'playing' && !pausedRef.current && !snap.game_over
          ? Math.max(0, Math.min(1, tickAccumulatorMsRef.current / stepMs))
          : 1;
      renderSnakeBoard(canvas, cssWidth, cssHeight, snap, {
        theme: sdk.env.theme,
        colorblindPalette: sdk.env.colorblindPalette,
        reducedMotion: sdk.env.reducedMotion,
        showGrid: settings.gridLines ?? true,
        nowMs,
        prevSnapshot: prevSnapshotRef.current,
        interpAlpha,
      });
    },
    [sdk],
  );

  const finalizeRun = useCallback(
    async (finalSnap: SnakeSnapshot, generation: number) => {
      if (finishDispatchedRef.current) {
        return;
      }
      finishDispatchedRef.current = true;

      sdk.replay.record(finalSnap.tick, ACTION_FINISH, 0);
      sdk.replay.stop?.();
      sdk.hud.setPlaying(false);
      setPhase('gameover');

      if (finalSnap.game_over_reason === 'board_full') {
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
      } else {
        sdk.audio.playCue?.('game_over');
        sdk.haptics.vibrate('error');
      }

      const durationMs = Math.max(
        1,
        Math.round(
          elapsedPlayMsRef.current > 0
            ? elapsedPlayMsRef.current
            : Math.max(0, Date.now() - startedAtMsRef.current),
        ),
      );

      let replayBytes: Uint8Array | undefined;
      try {
        replayBytes = sdk.replay.encode();
      } catch {
        replayBytes = undefined;
      }

      const metadata: Record<string, unknown> = {
        mode,
        apples: finalSnap.apples,
        ticks: finalSnap.tick,
        speed_level: finalSnap.speed_level,
        max_combo: finalSnap.max_combo,
        length: finalSnap.snake.length,
        game_over_reason: finalSnap.game_over_reason,
      };

      setSubmitting(true);
      let serverResult = null;
      try {
        serverResult = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: mode,
          score: finalSnap.score,
          durationMs,
          replay: replayBytes,
          metadata,
        });
      } catch {
        serverResult = null;
      } finally {
        if (runGenerationRef.current === generation) {
          setSubmitting(false);
        }
      }

      if (runGenerationRef.current !== generation) {
        return;
      }

      const reasonKey = finalSnap.game_over_reason
        ? `status.reason.${finalSnap.game_over_reason}`
        : 'status.gameOver';

      sdk.hud.showSummary({
        score: serverResult?.score ?? finalSnap.score,
        formattedScore: sdk.format.number(serverResult?.score ?? finalSnap.score),
        isNewBest: serverResult?.isNewBest,
        outcome: finalSnap.game_over_reason === 'board_full' ? 'win' : 'finished',
        rank: serverResult?.rank ?? null,
        totalPlayers: serverResult?.totalPlayers ?? null,
        xpGained: serverResult?.xpGained,
        unlockedAchievements: serverResult?.unlockedAchievements,
        challengeSeed: engineRef.current?.seed ?? activeSeed,
        runId: serverResult?.runId ?? null,
        metrics: [
          { label: t('hud.apples'), value: finalSnap.apples },
          { label: t('hud.length'), value: finalSnap.snake.length },
          { label: t('hud.ticks'), value: finalSnap.tick },
          { label: t('status.gameOver'), value: t(reasonKey) },
        ],
      });
    },
    [activeSeed, mode, sdk, t],
  );

  const initializeRun = useCallback(async () => {
    const generation = runGenerationRef.current + 1;
    runGenerationRef.current = generation;
    finishDispatchedRef.current = false;
    prevSnapshotRef.current = null;
    tickAccumulatorMsRef.current = 0;
    elapsedPlayMsRef.current = 0;
    startedAtMsRef.current = Date.now();
    setPaused(false);
    setSubmitting(false);
    setPhase('loading');
    sdk.hud.setPlaying(false);

    engineRef.current?.dispose();
    engineRef.current = null;

    let runToken: string | null = null;
    let seed = sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? '';

    try {
      const started = await sdk.runs.start(mode);
      runToken = started.runToken;
      if (started.seed) {
        seed = started.seed;
      }
    } catch {
      runToken = null;
    }

    if (!seed) {
      seed = createLocalFallbackSeed();
    }

    let handle: SnakeEngineHandle;
    try {
      handle = await createSnakeEngine(mode, seed);
    } catch {
      handle = new FallbackSnakeEngine(mode, seed);
    }

    if (runGenerationRef.current !== generation) {
      handle.dispose();
      return;
    }

    runTokenRef.current = runToken;
    engineRef.current = handle;
    const snap = handle.snapshot();
    snapshotRef.current = snap;

    sdk.replay.reset();
    sdk.replay.start?.(seed, SNAKE_ENGINE_VERSION);

    setRuntimeKind(handle.runtime);
    setActiveSeed(seed);
    setPhase('ready');
    syncHudFromSnapshot(snap);
    drawFrame();
  }, [drawFrame, mode, sdk, syncHudFromSnapshot]);

  useEffect(() => {
    void initializeRun();
    return () => {
      runGenerationRef.current += 1;
      engineRef.current?.dispose();
      engineRef.current = null;
      sdk.hud.setPlaying(false);
    };
  }, [initializeRun, sdk]);

  const startPlayingIfReady = useCallback(() => {
    if (phase !== 'ready' || !engineRef.current) {
      return;
    }
    startedAtMsRef.current = Date.now();
    tickAccumulatorMsRef.current = 0;
    setPhase('playing');
    sdk.hud.setPlaying(true);
  }, [phase, sdk]);

  const submitDirection = useCallback(
    (direction: SnakeDirection) => {
      const engine = engineRef.current;
      if (!engine || engine.isGameOver() || paused || phase === 'loading' || phase === 'gameover') {
        return;
      }
      if (phase === 'ready') {
        startPlayingIfReady();
      }
      const actionCode = directionToActionCode(direction);
      const accepted = engine.queueDirection(actionCode);
      if (accepted) {
        sdk.replay.record(engine.tick(), actionCode, 0);
        sdk.audio.playCue?.('move');
        sdk.haptics.vibrate('tap');
      }
    },
    [paused, phase, sdk, startPlayingIfReady],
  );

  // Subscribe to SDK keyboard actions (KeyboardEvent.code managed by InputManager) & HUD lifecycle.
  useEffect(() => {
    const unsubAction = sdk.input.onAction((action, pressed) => {
      if (!pressed) {
        return;
      }
      if (action === 'primary' && phase === 'ready') {
        startPlayingIfReady();
        return;
      }
      if (action === 'restart') {
        void initializeRun();
        return;
      }
      const dir = actionToDirection(action);
      if (dir) {
        submitDirection(dir);
      }
    });

    const unsubPause = sdk.hud.onPauseChange((nextPaused) => {
      setPaused(nextPaused);
    });

    const unsubRestart = sdk.hud.onRestart(() => {
      void initializeRun();
    });

    return () => {
      unsubAction();
      unsubPause();
      unsubRestart();
    };
  }, [initializeRun, phase, sdk, startPlayingIfReady, submitDirection]);

  // Fixed-timestep simulation + smooth visual render loop (auto-pauses on hidden tab).
  useGameLoop(
    (dtMs) => {
      const engine = engineRef.current;
      const snap = snapshotRef.current;
      if (!engine || !snap || phase !== 'playing' || paused || engine.isGameOver()) {
        return;
      }

      elapsedPlayMsRef.current += dtMs;
      tickAccumulatorMsRef.current += dtMs;

      let currentSnap = snap;
      let stepsProcessed = 0;
      const maxCatchupSteps = 3;

      while (
        tickAccumulatorMsRef.current >= currentSnap.tick_interval_ms &&
        stepsProcessed < maxCatchupSteps &&
        !engine.isGameOver()
      ) {
        const prevApples = currentSnap.apples;
        const prevSpeedLevel = currentSnap.speed_level;
        prevSnapshotRef.current = currentSnap;
        tickAccumulatorMsRef.current -= currentSnap.tick_interval_ms;
        stepsProcessed += 1;

        const alive = engine.stepTick();
        currentSnap = engine.snapshot();
        snapshotRef.current = currentSnap;
        syncHudFromSnapshot(currentSnap);

        if (currentSnap.apples > prevApples) {
          sdk.audio.playCue?.(currentSnap.combo >= 3 ? 'combo' : 'score');
          sdk.haptics.vibrate('success');
          if (currentSnap.apples % 10 === 0) {
            sdk.hud.toast(
              sdk.env.locale === 'ru'
                ? `Веха: ${currentSnap.apples} яблок! +50 очков`
                : `Milestone: ${currentSnap.apples} apples! +50 pts`,
              'success',
            );
          } else if (currentSnap.speed_level > prevSpeedLevel) {
            sdk.hud.toast(
              sdk.env.locale === 'ru'
                ? `Уровень скорости ${currentSnap.speed_level}`
                : `Speed level ${currentSnap.speed_level}`,
              'info',
            );
          }
        }

        if (!alive || currentSnap.game_over) {
          void finalizeRun(currentSnap, runGenerationRef.current);
          break;
        }
      }
    },
    {
      enabled: phase === 'ready' || phase === 'playing',
      paused: paused || phase === 'gameover',
      fixedDeltaMs: 16,
      maxDeltaMs: 100,
      autoPauseOnHidden: true,
      onRender: () => {
        drawFrame();
      },
    },
  );

  const handleCanvasResize = useCallback(
    (size: HiDpiCanvasSize) => {
      canvasSizeRef.current = size;
      drawFrame();
    },
    [drawFrame],
  );

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement | null)?.closest('button, a, input, [role="button"]')) {
      return;
    }
    swipeOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
    };
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const origin = swipeOriginRef.current;
    swipeOriginRef.current = null;
    if (!origin || origin.id !== event.pointerId) {
      return;
    }

    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (Math.max(absX, absY) < SWIPE_THRESHOLD_PX) {
      if (phase === 'ready') {
        startPlayingIfReady();
      }
      return;
    }

    sdk.haptics.vibrate('tap');
    if (absX >= absY) {
      submitDirection(dx > 0 ? 'right' : 'left');
    } else {
      submitDirection(dy > 0 ? 'down' : 'up');
    }
  };

  const handleDPadAction = useCallback(
    (dir: DPadDirection, pressed: boolean) => {
      if (pressed) {
        submitDirection(dir);
      }
    },
    [submitDirection],
  );

  const settings = sdk.settings.get<SnakeSettings>();
  const showHint = settings.showControlsHint ?? true;
  const isMobile = sdk.env.device === 'mobile';
  const mobileLayout = sdk.env.mobileControlsLayout ?? 'swipe_only';
  const showTouchControls = isMobile && mobileLayout !== 'swipe_only';
  const boardDimension = showTouchControls
    ? 'min(calc(100vw - 1rem), calc(100dvh - 15.5rem))'
    : 'min(calc(100vw - 1rem), calc(100dvh - 6.5rem))';

  const isDark = sdk.env.theme !== 'light';

  return (
    <div
      data-testid="snake-game-root"
      data-snake-mode={mode}
      data-snake-runtime={runtimeKind}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeOriginRef.current = null;
      }}
      style={{ touchAction: 'none' }}
      className="flex h-full w-full max-w-full flex-col items-center justify-start pt-3 sm:justify-center sm:pt-2 gap-2.5 overflow-hidden px-2 py-2 sm:px-3"
    >
      {/* Square responsive HiDPI Canvas arena with touch swipe gestures */}
      <div
        data-testid="snake-board-stage"
        style={{
          width: boardDimension,
          height: boardDimension,
          backgroundColor: isDark ? '#0B0D11' : '#F8FAFC',
        }}
        className="relative shrink-0 overflow-hidden rounded-xl border border-border shadow-sm"
      >
        <HiDpiCanvas
          canvasRef={canvasRef}
          onResize={handleCanvasResize}
          aria-label={t('title')}
          data-testid="snake-canvas"
        />

        {/* Ready overlay before first move */}
        {phase === 'ready' && !paused && (
          <div
            data-testid="snake-ready-overlay"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-canvas/70 p-4 text-center backdrop-blur-[2px]"
          >
            <span className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              {t(`modes.${mode}`)}
            </span>
            <p className="max-w-xs text-sm font-medium text-foreground">
              {t('status.startPrompt')}
            </p>
            <button
              type="button"
              onClick={startPlayingIfReady}
              data-testid="snake-start-button"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Play className="size-4" aria-hidden="true" />
              <span>{t('status.startButton')}</span>
            </button>
          </div>
        )}

        {submitting && (
          <div
            data-testid="snake-submitting-badge"
            className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-lg border border-border bg-surface/95 px-3 py-1 text-xs font-medium text-muted-foreground"
          >
            {t('status.submitting')}
          </div>
        )}
      </div>

      {/* Discreet desktop keycap hint strip */}
      {showHint &&
        (isMobile ? (
          showTouchControls ? (
            <p
              style={{ width: boardDimension }}
              className="truncate text-center text-[11px] text-muted-foreground"
            >
              {t('controls.hintMobile')}
            </p>
          ) : null
        ) : (
          <div
            style={{ width: boardDimension }}
            className="hidden items-center justify-center gap-3 text-[11px] text-muted-foreground sm:flex"
          >
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                WASD
              </kbd>
              <span className="text-muted-foreground/60">/</span>
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                Arrows
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                F
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                R
              </kbd>
            </span>
          </div>
        ))}

      {/* Optional Touch D-Pad rendered on mobile only when enabled in Settings */}
      {showTouchControls && (
        <div
          data-testid="snake-mobile-dpad"
          style={{ width: boardDimension }}
          className={
            mobileLayout === 'dpad_left' ? 'flex justify-start pt-1' : 'flex justify-end pt-1'
          }
        >
          <TouchDPad
            onAction={handleDPadAction}
            haptics={sdk.haptics}
            disabled={paused || phase === 'gameover' || phase === 'loading'}
            size="md"
            ariaLabel={t('controls.dpadLabel')}
            labels={{
              up: t('controls.up'),
              down: t('controls.down'),
              left: t('controls.left'),
              right: t('controls.right'),
            }}
          />
        </div>
      )}
    </div>
  );
}
