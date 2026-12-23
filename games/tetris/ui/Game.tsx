import type { GameAction, GameComponentProps } from '@gamehub/game-sdk';
import {
  type ArcadeButtonConfig,
  ArcadeButtons,
  type DPadDirection,
  HiDpiCanvas,
  type HiDpiCanvasSize,
  TouchDPad,
  useGameLoop,
} from '@gamehub/game-sdk/react';
import {
  Archive,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeftRight,
  Play,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderTetrisBoard } from './canvas-renderer.js';
import {
  ACTION_FINISH,
  ACTION_HARD_DROP,
  ACTION_HOLD,
  ACTION_MOVE_LEFT,
  ACTION_MOVE_RIGHT,
  ACTION_ROTATE_CCW,
  ACTION_ROTATE_CW,
  ACTION_SOFT_DROP,
  createTetrisEngine,
  FallbackTetrisEngine,
  HOLD_MAX_Y,
  normalizeTetrisMode,
  SPRINT_TARGET_LINES,
  TETRIS_ENGINE_VERSION,
  type TetrisEngineHandle,
  type TetrisRuntimeKind,
  type TetrisSnapshot,
  TICK_MS,
} from './engine-bridge.js';
import { createTetrisTranslator } from './i18n.js';
import { PiecePreview } from './PiecePreview.js';
import { ReplayView } from './ReplayView.js';

export { ReplayView };

interface TetrisSettings extends Record<string, unknown> {
  readonly ghostPiece?: boolean;
  readonly gridLines?: boolean;
  readonly showControlsHint?: boolean;
}

const NEXT_SLOTS = [0, 1, 2, 3, 4] as const;

type RunPhase = 'loading' | 'ready' | 'playing' | 'gameover';

function mapGameActionToCode(action: GameAction): number | null {
  switch (action) {
    case 'left':
      return ACTION_MOVE_LEFT;
    case 'right':
      return ACTION_MOVE_RIGHT;
    case 'down':
      return ACTION_SOFT_DROP;
    case 'rotate_cw':
      return ACTION_ROTATE_CW;
    case 'rotate_ccw':
      return ACTION_ROTATE_CCW;
    case 'hard_drop':
      return ACTION_HARD_DROP;
    case 'hold':
    case 'secondary':
      return ACTION_HOLD;
    default:
      return null;
  }
}

function createLocalFallbackSeed(): string {
  return `tetris-${Date.now().toString(36)}`;
}

export default function TetrisGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createTetrisTranslator(sdk), [sdk]);
  const mode = normalizeTetrisMode(sdk.modeId);

  const [phase, setPhase] = useState<RunPhase>('loading');
  const [paused, setPaused] = useState(false);
  const [runtimeKind, setRuntimeKind] = useState<TetrisRuntimeKind>('js');
  const [submitting, setSubmitting] = useState(false);
  const [snapshot, setSnapshot] = useState<TetrisSnapshot | null>(null);
  const [calloutText, setCalloutText] = useState<string | null>(null);
  const calloutTimerRef = useRef<number | null>(null);

  // Refs kept synchronously up-to-date for input handlers to avoid React passive-effect timing races.
  const phaseRef = useRef<RunPhase>('loading');
  const pausedRef = useRef<boolean>(false);
  const engineRef = useRef<TetrisEngineHandle | null>(null);
  const snapshotRef = useRef<TetrisSnapshot | null>(null);
  const activeSeedRef = useRef<string>('');
  const runTokenRef = useRef<string | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const elapsedPlayMsRef = useRef<number>(0);
  const tickAccumulatorMsRef = useRef<number>(0);
  const flashAlphaRef = useRef<number>(0);
  const runGenerationRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const swipeOriginRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly id: number;
    readonly lastStepX: number;
    readonly lastStepY: number;
    readonly moved: boolean;
  } | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 260,
    cssHeight: 520,
    pixelWidth: 260,
    pixelHeight: 520,
    dpr: 1,
  });

  const syncHudFromSnapshot = useCallback(
    (snap: TetrisSnapshot) => {
      if (mode === 'sprint') {
        sdk.hud.setScore(snap.elapsed_ms, sdk.format.time(snap.elapsed_ms));
        sdk.hud.setMetrics([
          {
            label: t('hud.lines'),
            value: t('hud.sprintProgress', {
              lines: Math.min(snap.lines, SPRINT_TARGET_LINES),
              target: SPRINT_TARGET_LINES,
            }),
          },
          { label: t('hud.pieces'), value: snap.pieces_locked },
          { label: t('hud.time'), value: sdk.format.time(snap.elapsed_ms) },
        ]);
      } else {
        sdk.hud.setScore(snap.score, sdk.format.number(snap.score));
        sdk.hud.setMetrics([
          { label: t('hud.lines'), value: snap.lines },
          { label: t('hud.level'), value: t('hud.levelValue', { level: snap.level }) },
          {
            label: t('hud.combo'),
            value: snap.combo > 0 ? t('hud.comboValue', { combo: snap.combo }) : '-',
          },
        ]);
      }
    },
    [mode, sdk, t],
  );

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const snap = snapshotRef.current;
    if (!canvas || !snap) {
      return;
    }
    const settings = sdk.settings.get<TetrisSettings>();
    const { cssWidth, cssHeight } = canvasSizeRef.current;
    renderTetrisBoard(canvas, cssWidth, cssHeight, snap, {
      theme: sdk.env.theme,
      colorblindPalette: sdk.env.colorblindPalette,
      reducedMotion: sdk.env.reducedMotion,
      showGrid: settings.gridLines ?? true,
      showGhost: settings.ghostPiece ?? true,
      flashAlpha: flashAlphaRef.current,
    });
  }, [sdk]);

  const applySnapshot = useCallback(
    (snap: TetrisSnapshot) => {
      snapshotRef.current = snap;
      setSnapshot(snap);
      syncHudFromSnapshot(snap);
      drawFrame();
    },
    [drawFrame, syncHudFromSnapshot],
  );

  const finalizeRun = useCallback(
    async (finalSnap: TetrisSnapshot, generation: number) => {
      if (finishDispatchedRef.current) {
        return;
      }
      finishDispatchedRef.current = true;
      phaseRef.current = 'gameover';
      setPhase('gameover');

      sdk.replay.record(finalSnap.tick, ACTION_FINISH, 0);
      sdk.replay.stop?.();
      sdk.hud.setPlaying(false);

      const isSprintWin = finalSnap.game_over_reason === 'sprint_complete';
      if (isSprintWin) {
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
            : Math.max(finalSnap.elapsed_ms, Date.now() - startedAtMsRef.current),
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
        lines: finalSnap.lines,
        level: finalSnap.level,
        pieces_locked: finalSnap.pieces_locked,
        tetrises: finalSnap.tetrises,
        max_combo: finalSnap.max_combo,
        b2b_count: finalSnap.b2b_count,
        ticks: finalSnap.tick,
        elapsed_ms: finalSnap.elapsed_ms,
        sprint_completed: isSprintWin,
        game_over_reason: finalSnap.game_over_reason,
      };

      const submissionScore = mode === 'sprint' ? finalSnap.elapsed_ms : finalSnap.score;
      const shouldSubmitRun = mode === 'marathon' || isSprintWin;

      setSubmitting(true);
      let serverResult = null;
      if (shouldSubmitRun) {
        try {
          serverResult = await sdk.runs.finish({
            runToken: runTokenRef.current,
            modeId: mode,
            score: submissionScore,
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
      } else if (runGenerationRef.current === generation) {
        setSubmitting(false);
      }

      if (runGenerationRef.current !== generation) {
        return;
      }

      const finalDisplayScore = serverResult?.score ?? submissionScore;
      const formattedScore =
        mode === 'sprint'
          ? sdk.format.time(finalDisplayScore)
          : sdk.format.number(finalDisplayScore);

      sdk.hud.showSummary({
        score: finalDisplayScore,
        formattedScore,
        isNewBest: serverResult?.isNewBest,
        outcome: isSprintWin ? 'win' : mode === 'sprint' ? 'loss' : 'finished',
        rank: serverResult?.rank ?? null,
        totalPlayers: serverResult?.totalPlayers ?? null,
        xpGained: serverResult?.xpGained,
        unlockedAchievements: serverResult?.unlockedAchievements,
        challengeSeed: activeSeedRef.current,
        runId: serverResult?.runId ?? null,
        metrics: [
          { label: t('hud.lines'), value: finalSnap.lines },
          { label: t('hud.tetrises'), value: finalSnap.tetrises },
          { label: t('hud.level'), value: t('hud.levelValue', { level: finalSnap.level }) },
          { label: t('hud.mode'), value: t(`modes.${mode}`) },
        ],
      });
    },
    [mode, sdk, t],
  );

  const initializeRun = useCallback(async () => {
    const generation = runGenerationRef.current + 1;
    runGenerationRef.current = generation;
    finishDispatchedRef.current = false;
    tickAccumulatorMsRef.current = 0;
    elapsedPlayMsRef.current = 0;
    flashAlphaRef.current = 0;
    pausedRef.current = false;
    phaseRef.current = 'loading';
    setPaused(false);
    setSubmitting(false);
    setPhase('loading');
    sdk.hud.setPlaying(false);

    engineRef.current?.dispose();
    engineRef.current = null;

    let seed = sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? createLocalFallbackSeed();
    let runToken: string | null = null;
    try {
      const started = await sdk.runs.start(mode);
      if (started?.seed) {
        seed = started.seed;
      }
      runToken = started?.runToken ?? null;
    } catch {
      runToken = null;
    }

    if (runGenerationRef.current !== generation) {
      return;
    }

    let engine: TetrisEngineHandle;
    try {
      engine = await createTetrisEngine(mode, seed);
    } catch {
      engine = new FallbackTetrisEngine(mode, seed);
    }

    if (runGenerationRef.current !== generation) {
      engine.dispose();
      return;
    }

    engineRef.current = engine;
    activeSeedRef.current = seed;
    runTokenRef.current = runToken;
    setRuntimeKind(engine.runtime);

    sdk.replay.reset();
    sdk.replay.start?.(seed, TETRIS_ENGINE_VERSION);
    const initialSnap = engine.snapshot();
    phaseRef.current = 'ready';
    setPhase('ready');
    applySnapshot(initialSnap);
  }, [applySnapshot, mode, sdk]);

  useEffect(() => {
    void initializeRun();
    return () => {
      runGenerationRef.current += 1;
      engineRef.current?.dispose();
      engineRef.current = null;
      sdk.hud.setPlaying(false);
    };
  }, [initializeRun, sdk]);

  const startPlaying = useCallback(() => {
    if (phaseRef.current !== 'ready') {
      return;
    }
    startedAtMsRef.current = Date.now();
    elapsedPlayMsRef.current = 0;
    tickAccumulatorMsRef.current = 0;
    phaseRef.current = 'playing';
    setPhase('playing');
    sdk.hud.setPlaying(true);
  }, [sdk]);

  const handleEngineAction = useCallback(
    (actionCode: number) => {
      if (pausedRef.current) {
        return;
      }
      if (phaseRef.current === 'loading' || phaseRef.current === 'gameover') {
        return;
      }
      const engine = engineRef.current;
      if (!engine) {
        return;
      }

      if (phaseRef.current === 'ready') {
        startPlaying();
        if (actionCode === ACTION_HARD_DROP) {
          return;
        }
      }

      const prevSnap = snapshotRef.current;
      const changed = engine.applyAction(actionCode);
      if (!changed) {
        return;
      }

      sdk.replay.record(engine.tick(), actionCode, 0);
      const nextSnap = engine.snapshot();

      if (nextSnap.last_cleared_lines > 0) {
        flashAlphaRef.current = nextSnap.last_cleared_lines === 4 ? 0.95 : 0.55;
        sdk.audio.playCue?.(nextSnap.last_cleared_lines === 4 ? 'win' : 'score');
        sdk.haptics.vibrate(nextSnap.last_cleared_lines === 4 ? 'success' : 'tap');
        const label =
          nextSnap.last_cleared_lines === 4
            ? nextSnap.b2b_count > 1
              ? `B2B TETRIS! ×${nextSnap.b2b_count}`
              : 'TETRIS!'
            : nextSnap.last_cleared_lines === 3
              ? 'TRIPLE!'
              : nextSnap.last_cleared_lines === 2
                ? 'DOUBLE!'
                : nextSnap.combo >= 2
                  ? `COMBO ×${nextSnap.combo}`
                  : null;
        if (label) {
          setCalloutText(label);
          if (calloutTimerRef.current !== null) {
            window.clearTimeout(calloutTimerRef.current);
          }
          calloutTimerRef.current = window.setTimeout(() => {
            setCalloutText(null);
            calloutTimerRef.current = null;
          }, 1100);
        }
      } else if (actionCode === ACTION_HARD_DROP) {
        sdk.audio.playCue?.('drop');
        sdk.haptics.vibrate('tap');
      } else if (
        actionCode === ACTION_ROTATE_CW ||
        actionCode === ACTION_ROTATE_CCW ||
        actionCode === ACTION_HOLD
      ) {
        if (
          prevSnap?.active?.rotation !== nextSnap.active?.rotation ||
          actionCode === ACTION_HOLD
        ) {
          sdk.audio.playCue?.('rotate');
          sdk.haptics.vibrate('tap');
        }
      }

      applySnapshot(nextSnap);

      if (nextSnap.game_over) {
        void finalizeRun(nextSnap, runGenerationRef.current);
      }
    },
    [applySnapshot, finalizeRun, sdk, startPlaying],
  );

  // Subscribe to SDK input actions (KeyboardEvent.code remapped by InputManager, KeyF reserved).
  useEffect(() => {
    return sdk.input.onAction((action, pressed) => {
      if (!pressed) {
        return;
      }
      if (action === 'restart') {
        void initializeRun();
        return;
      }
      const code = mapGameActionToCode(action);
      if (code !== null) {
        handleEngineAction(code);
      }
    });
  }, [handleEngineAction, initializeRun, sdk]);

  // Subscribe to GameShell HUD pause & restart callbacks.
  useEffect(() => {
    const offPause = sdk.hud.onPauseChange((nextPaused) => {
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
    });
    const offRestart = sdk.hud.onRestart(() => {
      void initializeRun();
    });
    return () => {
      offPause();
      offRestart();
    };
  }, [initializeRun, sdk]);

  // Fixed-timestep simulation loop (50ms logical ticks = 20 Hz).
  useGameLoop(
    (dtMs) => {
      const engine = engineRef.current;
      if (!engine || phaseRef.current !== 'playing' || pausedRef.current) {
        return;
      }

      elapsedPlayMsRef.current += dtMs;
      tickAccumulatorMsRef.current += dtMs;

      if (flashAlphaRef.current > 0) {
        flashAlphaRef.current = Math.max(0, flashAlphaRef.current - dtMs * 0.003);
      }

      let stepped = false;
      let latestSnap = snapshotRef.current;
      let maxStepsPerFrame = 6;
      while (tickAccumulatorMsRef.current >= TICK_MS && maxStepsPerFrame > 0) {
        tickAccumulatorMsRef.current -= TICK_MS;
        maxStepsPerFrame -= 1;
        const alive = engine.stepTick();
        latestSnap = engine.snapshot();
        stepped = true;

        if (latestSnap.last_cleared_lines > 0) {
          flashAlphaRef.current = latestSnap.last_cleared_lines === 4 ? 0.95 : 0.55;
          sdk.audio.playCue?.(latestSnap.last_cleared_lines === 4 ? 'win' : 'score');
          sdk.haptics.vibrate(latestSnap.last_cleared_lines === 4 ? 'success' : 'tap');
        }

        if (!alive || latestSnap.game_over) {
          applySnapshot(latestSnap);
          void finalizeRun(latestSnap, runGenerationRef.current);
          return;
        }
      }

      if (stepped && latestSnap) {
        applySnapshot(latestSnap);
      } else if (flashAlphaRef.current > 0) {
        drawFrame();
      }
    },
    {
      enabled: phase === 'playing',
      paused,
      fixedDeltaMs: 16,
      autoPauseOnHidden: true,
    },
  );

  // Redraw when render callback updates.
  useEffect(() => {
    drawFrame();
  }, [drawFrame]);

  const handleCanvasResize = useCallback(
    (size: HiDpiCanvasSize) => {
      canvasSizeRef.current = size;
      drawFrame();
    },
    [drawFrame],
  );

  const handleDPadAction = useCallback(
    (dir: DPadDirection, pressed: boolean) => {
      if (!pressed) {
        return;
      }
      if (dir === 'left') handleEngineAction(ACTION_MOVE_LEFT);
      else if (dir === 'right') handleEngineAction(ACTION_MOVE_RIGHT);
      else if (dir === 'down') handleEngineAction(ACTION_SOFT_DROP);
      else if (dir === 'up') handleEngineAction(ACTION_ROTATE_CW);
    },
    [handleEngineAction],
  );

  const handleArcadeButtonAction = useCallback(
    (action: GameAction, pressed: boolean) => {
      if (!pressed) {
        return;
      }
      const code = mapGameActionToCode(action);
      if (code !== null) {
        handleEngineAction(code);
      }
    },
    [handleEngineAction],
  );

  const isHoldDisabled =
    (snapshot?.hold_used ?? false) || (snapshot?.active != null && snapshot.active.y > HOLD_MAX_Y);

  const arcadeButtonConfigs = useMemo<readonly ArcadeButtonConfig[]>(
    () => [
      {
        id: 'rotate-ccw',
        action: 'rotate_ccw',
        label: t('actions.rotateCcw'),
        ariaLabel: t('actions.rotateCcw'),
        icon: RotateCcw,
      },
      {
        id: 'rotate-cw',
        preset: 'rotate',
        action: 'rotate_cw',
        label: t('actions.rotateCw'),
        ariaLabel: t('actions.rotateCw'),
        icon: RotateCw,
      },
      {
        id: 'hold',
        preset: 'hold',
        action: 'hold',
        label: t('actions.hold'),
        ariaLabel: t('actions.hold'),
        icon: Archive,
        disabled: isHoldDisabled,
      },
      {
        id: 'hard-drop',
        preset: 'drop',
        action: 'hard_drop',
        label: t('actions.hardDrop'),
        ariaLabel: t('actions.hardDrop'),
        icon: ArrowDownToLine,
      },
    ],
    [isHoldDisabled, t],
  );

  const handleBoardPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('button, a, input, [role="button"]')) {
      return;
    }
    swipeOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      lastStepX: event.clientX,
      lastStepY: event.clientY,
      moved: false,
    };
  }, []);

  const handleBoardPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const origin = swipeOriginRef.current;
      if (!origin || origin.id !== event.pointerId) return;
      if (phaseRef.current !== 'playing' || pausedRef.current) return;

      const stepDx = event.clientX - origin.lastStepX;
      const stepDy = event.clientY - origin.lastStepY;

      if (Math.abs(stepDx) >= 26 && Math.abs(stepDx) > Math.abs(stepDy)) {
        handleEngineAction(stepDx > 0 ? ACTION_MOVE_RIGHT : ACTION_MOVE_LEFT);
        swipeOriginRef.current = {
          ...origin,
          lastStepX: event.clientX,
          lastStepY: event.clientY,
          moved: true,
        };
      } else if (stepDy >= 28 && Math.abs(stepDy) > Math.abs(stepDx)) {
        handleEngineAction(ACTION_SOFT_DROP);
        swipeOriginRef.current = {
          ...origin,
          lastStepX: event.clientX,
          lastStepY: event.clientY,
          moved: true,
        };
      }
    },
    [handleEngineAction],
  );

  const handleBoardPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const origin = swipeOriginRef.current;
      if (!origin || origin.id !== event.pointerId) return;
      swipeOriginRef.current = null;
      if (phaseRef.current !== 'playing' || pausedRef.current) return;

      const totalDx = event.clientX - origin.x;
      const totalDy = event.clientY - origin.y;
      if (!origin.moved && Math.hypot(totalDx, totalDy) < 16) {
        handleEngineAction(ACTION_ROTATE_CW);
        return;
      }
      if (totalDy <= -36 && Math.abs(totalDy) > Math.abs(totalDx)) {
        handleEngineAction(ACTION_ROTATE_CW);
      }
    },
    [handleEngineAction],
  );

  const settings = sdk.settings.get<TetrisSettings>();
  const showControlsHint = settings.showControlsHint !== false;
  const isMobile = sdk.env.device === 'mobile';
  const isDark = sdk.env.theme !== 'light';
  const mobileLayout = sdk.env.mobileControlsLayout ?? 'swipe_only';
  const showTouchControls = isMobile && mobileLayout !== 'swipe_only';
  const showMobileActionBar = isMobile && mobileLayout === 'swipe_only';
  const controlsDisabled = phase === 'loading' || phase === 'gameover' || paused;
  const boardHeight = isMobile
    ? showTouchControls
      ? 'min(calc(100dvh - 18.5rem), calc((100vw - 1.5rem) * 2))'
      : 'min(calc(100dvh - 13.5rem), calc((100vw - 1.5rem) * 2))'
    : 'min(calc(100dvh - 7.5rem), calc((100vw - 17rem) * 2))';
  const boardWidth = `calc(${boardHeight} / 2)`;

  const sideStatValue =
    mode === 'sprint'
      ? t('hud.sprintProgress', {
          lines: Math.min(snapshot?.lines ?? 0, SPRINT_TARGET_LINES),
          target: SPRINT_TARGET_LINES,
        })
      : t('hud.levelValue', { level: snapshot?.level ?? 1 });

  return (
    <div
      data-testid="tetris-game-root"
      data-mode={mode}
      data-phase={phase}
      data-runtime={runtimeKind}
      onPointerDown={handleBoardPointerDown}
      onPointerMove={handleBoardPointerMove}
      onPointerUp={handleBoardPointerUp}
      onPointerCancel={() => {
        swipeOriginRef.current = null;
      }}
      style={{ touchAction: 'none' }}
      className="flex h-full w-full max-w-full flex-col items-center justify-start pt-2 sm:justify-center gap-2 overflow-hidden px-2 py-2 sm:px-3"
    >
      {/* Mobile compact top mini HOLD / Stats / NEXT strip (maximizes 10x20 well) */}
      {isMobile && (
        <div
          style={{ width: boardWidth }}
          className="flex min-w-[220px] items-center justify-between gap-2 rounded-xl border border-border bg-surface/95 px-2.5 py-1.5"
        >
          <div data-testid="tetris-hold-panel" className="flex items-center gap-1.5">
            <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t('hud.hold')}
            </span>
            <PiecePreview
              kind={snapshot?.hold ?? null}
              colorblindPalette={sdk.env.colorblindPalette}
              size="xs"
              dimmed={isHoldDisabled}
              emptyLabel={t('hud.emptyHold')}
            />
          </div>

          <div className="flex flex-col items-center text-center leading-tight">
            <span className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
              {mode === 'sprint' ? t('hud.lines') : t('hud.level')}
            </span>
            <span
              data-testid="tetris-side-stat"
              className="font-mono text-xs font-bold tabular-nums text-violet-400"
            >
              {sideStatValue}
            </span>
          </div>

          <div data-testid="tetris-next-panel" className="flex items-center gap-1.5">
            <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t('hud.next')}
            </span>
            <div className="flex items-center gap-1">
              <PiecePreview
                kind={snapshot?.next[0] ?? null}
                colorblindPalette={sdk.env.colorblindPalette}
                size="xs"
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Arena Row: 3-column arcade cockpit on desktop; centered full-width well on mobile */}
      <div className="flex w-full items-start justify-center gap-3 sm:gap-4">
        {/* Desktop Left Column: HOLD card with C keycap + live Level/Lines/Combo stats */}
        {!isMobile && (
          <aside aria-label={t('hud.hold')} className="flex w-[112px] shrink-0 flex-col gap-2.5">
            <div
              data-testid="tetris-hold-panel"
              className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface p-2.5"
            >
              <div className="flex w-full items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {t('hud.hold')}
                </span>
                <kbd className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-foreground/80">
                  C
                </kbd>
              </div>
              <PiecePreview
                kind={snapshot?.hold ?? null}
                colorblindPalette={sdk.env.colorblindPalette}
                size="md"
                dimmed={isHoldDisabled}
                emptyLabel={t('hud.emptyHold')}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-2.5">
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {mode === 'sprint' ? t('hud.lines') : t('hud.level')}
                </span>
                <span
                  data-testid="tetris-side-stat"
                  className="font-mono text-base font-bold tabular-nums text-violet-400"
                >
                  {sideStatValue}
                </span>
              </div>

              <div className="h-px w-full bg-border" />

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">{t('hud.lines')}</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {snapshot?.lines ?? 0}
                </span>
              </div>

              {mode === 'marathon' && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-violet-500 transition-all"
                      style={{ width: `${((snapshot?.lines ?? 0) % 10) * 10}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">{t('hud.combo')}</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {(snapshot?.combo ?? 0) > 0
                    ? t('hud.comboValue', { combo: snapshot?.combo ?? 0 })
                    : '-'}
                </span>
              </div>
            </div>
          </aside>
        )}

        {/* Central 10x20 HiDPI Playfield */}
        <div
          style={{
            width: boardWidth,
            height: boardHeight,
            backgroundColor: isDark ? '#0A0B10' : '#F8FAFC',
          }}
          className="relative shrink-0 overflow-hidden rounded-xl border border-border shadow-sm"
        >
          <HiDpiCanvas
            canvasRef={canvasRef}
            onResize={handleCanvasResize}
            aria-label={t('board.ariaLabel')}
            data-testid="tetris-board-canvas"
          />

          {calloutText && phase === 'playing' && (
            <div
              aria-live="polite"
              className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center"
            >
              <span className="rounded-full border border-violet-500/40 bg-background/90 px-3 py-0.5 font-mono text-xs font-extrabold tracking-wider text-violet-400 shadow-md backdrop-blur-xs">
                {calloutText}
              </span>
            </div>
          )}

          {phase === 'loading' && (
            <div
              data-testid="tetris-loading-overlay"
              className="absolute inset-0 flex items-center justify-center bg-background/75 backdrop-blur-[2px]"
            >
              <span className="text-xs font-medium text-muted-foreground">
                {t('status.loading')}
              </span>
            </div>
          )}

          {phase === 'ready' && (
            <div
              data-testid="tetris-ready-overlay"
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/75 p-4 text-center backdrop-blur-[2px]"
            >
              <p className="text-base font-bold tracking-tight text-foreground">
                {t('status.readyTitle')}
              </p>
              <p className="max-w-[200px] text-xs text-muted-foreground">{t('status.readyHint')}</p>
              <button
                type="button"
                onClick={startPlaying}
                data-testid="tetris-play-button"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 cursor-pointer"
              >
                <Play className="size-4" aria-hidden="true" />
                <span>{t('actions.play')}</span>
              </button>
            </div>
          )}

          {phase === 'gameover' && (
            <div
              data-testid="tetris-gameover-overlay"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/80 p-4 text-center backdrop-blur-[2px]"
            >
              <p className="text-base font-bold text-foreground">
                {snapshot?.game_over_reason === 'sprint_complete'
                  ? t('status.sprintComplete')
                  : t('status.gameOver')}
              </p>
              {snapshot?.game_over_reason && (
                <p className="text-xs text-muted-foreground">
                  {t(`status.reason.${snapshot.game_over_reason}`)}
                </p>
              )}
              {submitting && (
                <p className="text-[11px] font-medium text-violet-400">{t('status.submitting')}</p>
              )}
            </div>
          )}
        </div>

        {/* Desktop Right Column: NEXT 5-Piece Queue Card */}
        {!isMobile && (
          <aside
            aria-label={t('hud.next')}
            data-testid="tetris-next-panel"
            className="flex w-[112px] shrink-0 flex-col items-center gap-2 rounded-xl border border-border bg-surface p-2.5"
          >
            <span className="w-full text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t('hud.next')}
            </span>
            <div className="flex w-full flex-col items-center gap-1.5">
              {NEXT_SLOTS.map((slot) => (
                <div
                  key={`next-slot-${slot}`}
                  className={
                    slot === 0
                      ? 'flex w-full justify-center rounded-lg border border-border/80 bg-elevated/60 py-1'
                      : 'flex w-full justify-center'
                  }
                >
                  <PiecePreview
                    kind={snapshot?.next[slot] ?? null}
                    colorblindPalette={sdk.env.colorblindPalette}
                    size={slot === 0 ? 'md' : 'sm'}
                  />
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Compact 3-button bottom action bar for swipe_only mobile mode */}
      {showMobileActionBar && (
        <div
          data-testid="tetris-mobile-action-bar"
          className="grid w-full max-w-[360px] grid-cols-3 gap-2 pt-1"
        >
          <button
            type="button"
            data-testid="tetris-mobile-btn-down"
            disabled={controlsDisabled}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!controlsDisabled) {
                sdk.haptics.vibrate('tap');
                handleEngineAction(ACTION_SOFT_DROP);
              }
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-border bg-surface/95 px-3 py-2 text-xs font-semibold text-foreground shadow-sm active:scale-95 disabled:opacity-40"
          >
            <ArrowDown className="size-4 shrink-0" aria-hidden="true" />
            <span>{t('actions.downShort')}</span>
          </button>
          <button
            type="button"
            data-testid="tetris-mobile-btn-drop"
            disabled={controlsDisabled}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!controlsDisabled) {
                sdk.haptics.vibrate('tap');
                handleEngineAction(ACTION_HARD_DROP);
              }
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-primary/40 bg-primary/15 px-3 py-2 text-xs font-semibold text-primary shadow-sm active:scale-95 disabled:opacity-40"
          >
            <ArrowDownToLine className="size-4 shrink-0" aria-hidden="true" />
            <span>{t('actions.hardDropShort')}</span>
          </button>
          <button
            type="button"
            data-testid="tetris-mobile-btn-hold"
            disabled={controlsDisabled || isHoldDisabled}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (!controlsDisabled && !isHoldDisabled) {
                sdk.haptics.vibrate('tap');
                handleEngineAction(ACTION_HOLD);
              }
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-border bg-surface/95 px-3 py-2 text-xs font-semibold text-foreground shadow-sm active:scale-95 disabled:opacity-40"
          >
            <ArrowLeftRight className="size-4 shrink-0" aria-hidden="true" />
            <span>{t('actions.holdShort')}</span>
          </button>
        </div>
      )}

      {/* Optional Mobile Touch Controls (controlled globally in Settings) */}
      {showTouchControls && (
        <div
          data-testid="tetris-mobile-controls"
          className={
            mobileLayout === 'dpad_left'
              ? 'flex w-full max-w-[420px] items-center justify-between gap-3 pt-1'
              : 'flex w-full max-w-[420px] flex-row-reverse items-center justify-between gap-3 pt-1'
          }
        >
          <TouchDPad
            onAction={handleDPadAction}
            haptics={sdk.haptics}
            size="sm"
            disabled={phase === 'loading' || phase === 'gameover' || paused}
            ariaLabel={t('controls.dpadLabel')}
            labels={{
              up: t('actions.rotateCw'),
              down: t('actions.down'),
              left: t('actions.left'),
              right: t('actions.right'),
            }}
          />
          <ArcadeButtons
            buttons={arcadeButtonConfigs}
            onAction={handleArcadeButtonAction}
            haptics={sdk.haptics}
            disabled={phase === 'loading' || phase === 'gameover' || paused}
            ariaLabel={t('controls.buttonsLabel')}
          />
        </div>
      )}

      {/* Discreet Controls Hint */}
      {showControlsHint &&
        (isMobile ? (
          showTouchControls ? (
            <p className="max-w-[460px] text-center text-[11px] text-muted-foreground">
              {t('controls.touchHint')}
            </p>
          ) : null
        ) : (
          <div className="hidden items-center justify-center gap-3 text-[11px] text-muted-foreground sm:flex">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                A / D
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                ↑ / Z
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                Space
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                C
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground/85">
                R
              </kbd>
            </span>
          </div>
        ))}
    </div>
  );
}
