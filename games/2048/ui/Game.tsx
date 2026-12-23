import type { GameAction, GameComponentProps } from '@gamehub/game-sdk';
import { type DPadDirection, TouchDPad } from '@gamehub/game-sdk/react';
import { Cloud, Crown, RotateCcw } from 'lucide-react';
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board2048 } from './Board2048.js';
import {
  ACTION_FINISH,
  create2048Engine,
  directionToActionCode,
  ENGINE_2048_VERSION,
  type Engine2048Handle,
  Fallback2048Engine,
  isValidSavePayload2048,
  type Mode2048,
  type MoveDirection,
  normalizeMode2048,
  SAVE_2048_SCHEMA_VERSION,
  type SavePayload2048,
  type Snapshot2048,
} from './engine-bridge.js';
import { create2048Translator } from './i18n.js';
import { ReplayView } from './ReplayView.js';
import { getBoardSurfacePalette } from './tile-palette.js';

export { ReplayView };

const SWIPE_THRESHOLD_PX = 24;
const RUN_TOKEN_REUSE_WINDOW_MS = 3.5 * 60 * 60 * 1000;

interface Game2048Settings extends Record<string, unknown> {
  readonly showControlsHint?: boolean;
  readonly autoSave?: boolean;
}

type RunPhase = 'loading' | 'playing' | 'gameover';

function actionToDirection(action: GameAction): MoveDirection | null {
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
  return `2048-${Date.now().toString(36)}`;
}

export default function Game2048({ sdk }: GameComponentProps) {
  const t = useMemo(() => create2048Translator(sdk), [sdk]);
  const mode: Mode2048 = normalizeMode2048(sdk.modeId);
  const surface = getBoardSurfacePalette(sdk.env.theme);

  const [phase, setPhase] = useState<RunPhase>('loading');
  const [paused, setPaused] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot2048 | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showWonBanner, setShowWonBanner] = useState(false);
  const [hasSavedProgress, setHasSavedProgress] = useState(false);

  const engineRef = useRef<Engine2048Handle | null>(null);
  const phaseRef = useRef<RunPhase>('loading');
  const pausedRef = useRef<boolean>(false);
  const snapshotRef = useRef<Snapshot2048 | null>(null);
  const runTokenRef = useRef<string | null>(null);
  const activeSeedRef = useRef<string>('');
  const moveHistoryRef = useRef<number[]>([]);
  const startedAtMsRef = useRef<number>(Date.now());
  const lastActiveMsRef = useRef<number>(Date.now());
  const elapsedPlayMsRef = useRef<number>(0);
  const runGenerationRef = useRef<number>(0);
  const wonAcknowledgedRef = useRef<boolean>(false);
  const finishDispatchedRef = useRef<boolean>(false);
  const lastMilestoneTileRef = useRef<number>(0);
  const restartConfirmUntilRef = useRef<number>(0);
  const swipeOriginRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly id: number;
  } | null>(null);

  const isSoloSaveAllowed = sdk.env.daily === null && sdk.env.challenge === null;

  const syncHudFromSnapshot = useCallback(
    (snap: Snapshot2048) => {
      const nextGoal = snap.max_tile < 256 ? 256 : Math.min(8192, snap.max_tile * 2);
      sdk.hud.setScore(snap.score, sdk.format.number(snap.score));
      sdk.hud.setMetrics([
        { label: t('hud.bestTile'), value: snap.max_tile },
        { label: sdk.env.locale === 'ru' ? 'Цель' : 'Goal', value: nextGoal },
        { label: t('hud.moves'), value: snap.moves },
      ]);
      if (
        snap.max_tile >= 256 &&
        snap.max_tile > lastMilestoneTileRef.current &&
        (snap.max_tile & (snap.max_tile - 1)) === 0
      ) {
        lastMilestoneTileRef.current = snap.max_tile;
        sdk.hud.toast(
          sdk.env.locale === 'ru'
            ? `Новая плитка: ${snap.max_tile}!`
            : `New tile unlocked: ${snap.max_tile}!`,
          'success',
        );
      }
    },
    [sdk, t],
  );

  const persistProgress = useCallback(
    (snap: Snapshot2048) => {
      if (!isSoloSaveAllowed || snap.game_over) {
        return;
      }
      const settings = sdk.settings.get<Game2048Settings>();
      if (settings.autoSave === false) {
        return;
      }
      const now = Date.now();
      const payload: SavePayload2048 = {
        schemaVersion: SAVE_2048_SCHEMA_VERSION,
        engineVersion: ENGINE_2048_VERSION,
        mode,
        seed: activeSeedRef.current,
        runToken: runTokenRef.current,
        startedAtMs: startedAtMsRef.current,
        elapsedPlayMs: elapsedPlayMsRef.current + Math.max(0, now - lastActiveMsRef.current),
        moveHistory: moveHistoryRef.current.slice(),
        score: snap.score,
        maxTile: snap.max_tile,
        moves: snap.moves,
        won2048: snap.won_2048,
        gameOver: snap.game_over,
      };
      sdk.saves.save(payload, SAVE_2048_SCHEMA_VERSION);
      setHasSavedProgress(true);
    },
    [isSoloSaveAllowed, mode, sdk],
  );

  const finalizeRun = useCallback(
    async (finalSnap: Snapshot2048, generation: number) => {
      if (finishDispatchedRef.current) {
        return;
      }
      finishDispatchedRef.current = true;

      sdk.replay.record(finalSnap.moves, ACTION_FINISH, 0);
      sdk.replay.stop?.();
      sdk.hud.setPlaying(false);
      phaseRef.current = 'gameover';
      setPhase('gameover');
      setShowWonBanner(false);

      if (isSoloSaveAllowed) {
        setHasSavedProgress(false);
        void sdk.saves.reset().catch(() => undefined);
      }

      sdk.audio.playCue?.('game_over');
      sdk.haptics.vibrate('error');

      const now = Date.now();
      const totalElapsedMs = elapsedPlayMsRef.current + Math.max(0, now - lastActiveMsRef.current);
      const durationMs = Math.max(1, Math.round(totalElapsedMs));

      let replayBytes: Uint8Array | undefined;
      try {
        replayBytes = sdk.replay.encode();
      } catch {
        replayBytes = undefined;
      }

      const metadata: Record<string, unknown> = {
        mode,
        board_size: finalSnap.size,
        max_tile: finalSnap.max_tile,
        moves: finalSnap.moves,
        won_2048: finalSnap.won_2048,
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

      sdk.hud.showSummary({
        score: serverResult?.score ?? finalSnap.score,
        formattedScore: sdk.format.number(serverResult?.score ?? finalSnap.score),
        isNewBest: serverResult?.isNewBest,
        outcome: finalSnap.won_2048 ? 'win' : 'finished',
        rank: serverResult?.rank ?? null,
        totalPlayers: serverResult?.totalPlayers ?? null,
        xpGained: serverResult?.xpGained,
        unlockedAchievements: serverResult?.unlockedAchievements,
        challengeSeed: activeSeedRef.current,
        runId: serverResult?.runId ?? null,
        metrics: [
          { label: t('hud.bestTile'), value: finalSnap.max_tile },
          { label: t('hud.moves'), value: finalSnap.moves },
          { label: t('hud.mode'), value: t(`modes.${mode}`) },
        ],
      });
    },
    [isSoloSaveAllowed, mode, sdk, t],
  );

  const initializeRun = useCallback(
    async (opts?: { readonly clearSave?: boolean }) => {
      const generation = runGenerationRef.current + 1;
      runGenerationRef.current = generation;
      finishDispatchedRef.current = false;
      wonAcknowledgedRef.current = false;
      moveHistoryRef.current = [];
      pausedRef.current = false;
      phaseRef.current = 'loading';
      setPaused(false);
      setSubmitting(false);
      setShowWonBanner(false);
      setPhase('loading');
      sdk.hud.setPlaying(false);

      engineRef.current?.dispose();
      engineRef.current = null;

      if (opts?.clearSave && isSoloSaveAllowed) {
        setHasSavedProgress(false);
        try {
          await sdk.saves.reset();
        } catch {
          // Proceed cleanly even if remote save reset fails offline.
        }
      }

      const settings = sdk.settings.get<Game2048Settings>();
      const allowResume = !opts?.clearSave && isSoloSaveAllowed && settings.autoSave !== false;

      let resumedSave: SavePayload2048 | null = null;
      if (allowResume) {
        try {
          const loaded = await sdk.saves.load<unknown>(SAVE_2048_SCHEMA_VERSION);
          if (loaded && isValidSavePayload2048(loaded.data, mode)) {
            resumedSave = loaded.data;
          }
        } catch {
          resumedSave = null;
        }
      }

      if (runGenerationRef.current !== generation) {
        return;
      }

      let runToken: string | null = null;
      let seed = '';
      let restoredMoves: number[] = [];

      if (resumedSave) {
        seed = resumedSave.seed;
        const tokenAgeMs = Date.now() - resumedSave.startedAtMs;
        runToken =
          resumedSave.runToken && tokenAgeMs >= 0 && tokenAgeMs < RUN_TOKEN_REUSE_WINDOW_MS
            ? resumedSave.runToken
            : null;
        restoredMoves = resumedSave.moveHistory.slice();
      } else {
        seed = sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? '';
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
      }

      let handle: Engine2048Handle;
      try {
        handle = await create2048Engine(mode, seed);
      } catch {
        handle = new Fallback2048Engine(mode, seed);
      }

      if (runGenerationRef.current !== generation) {
        handle.dispose();
        return;
      }

      sdk.replay.reset();
      sdk.replay.start?.(seed, ENGINE_2048_VERSION);

      let didResume = false;
      if (resumedSave && restoredMoves.length > 0) {
        let validHistory = true;
        for (const actionCode of restoredMoves) {
          if (!handle.applyMove(actionCode)) {
            validHistory = false;
            break;
          }
          sdk.replay.record(handle.moves(), actionCode, 0);
        }

        if (validHistory && !handle.isGameOver()) {
          moveHistoryRef.current = restoredMoves;
          startedAtMsRef.current = resumedSave.startedAtMs;
          elapsedPlayMsRef.current = Math.max(0, resumedSave.elapsedPlayMs);
          lastActiveMsRef.current = Date.now();
          wonAcknowledgedRef.current = handle.won2048();
          didResume = true;
        } else {
          // Saved history no longer matches rules; start a clean board.
          handle.dispose();
          const freshSeed = createLocalFallbackSeed();
          seed = freshSeed;
          runToken = null;
          handle = await create2048Engine(mode, freshSeed);
          if (runGenerationRef.current !== generation) {
            handle.dispose();
            return;
          }
          sdk.replay.reset();
          sdk.replay.start?.(freshSeed, ENGINE_2048_VERSION);
        }
      }

      if (!didResume) {
        const now = Date.now();
        startedAtMsRef.current = now;
        lastActiveMsRef.current = now;
        elapsedPlayMsRef.current = 0;
        moveHistoryRef.current = [];
        setHasSavedProgress(false);
      } else {
        setHasSavedProgress(true);
      }

      runTokenRef.current = runToken;
      activeSeedRef.current = seed;
      engineRef.current = handle;

      const snap = handle.snapshot();
      const nextPhase: RunPhase = snap.game_over ? 'gameover' : 'playing';
      snapshotRef.current = snap;
      phaseRef.current = nextPhase;
      setSnapshot(snap);
      setPhase(nextPhase);
      sdk.hud.setPlaying(!snap.game_over);
      syncHudFromSnapshot(snap);

      if (didResume) {
        sdk.hud.toast(t('status.resumedToast', { moves: snap.moves }), 'info');
      }
    },
    [isSoloSaveAllowed, mode, sdk, syncHudFromSnapshot, t],
  );

  useEffect(() => {
    void initializeRun();
    return () => {
      runGenerationRef.current += 1;
      if (isSoloSaveAllowed && moveHistoryRef.current.length > 0 && !finishDispatchedRef.current) {
        void sdk.saves.flush().catch(() => undefined);
      }
      engineRef.current?.dispose();
      engineRef.current = null;
      sdk.hud.setPlaying(false);
    };
  }, [initializeRun, isSoloSaveAllowed, sdk]);

  const executeMove = useCallback(
    (direction: MoveDirection) => {
      const engine = engineRef.current;
      if (!engine || engine.isGameOver() || pausedRef.current || phaseRef.current !== 'playing') {
        return;
      }

      const actionCode = directionToActionCode(direction);
      const changed = engine.applyMove(actionCode);
      if (!changed) {
        return;
      }

      const snap = engine.snapshot();
      snapshotRef.current = snap;
      moveHistoryRef.current.push(actionCode);
      sdk.replay.record(snap.moves, actionCode, 0);
      setSnapshot(snap);
      syncHudFromSnapshot(snap);

      if (snap.won_2048 && !wonAcknowledgedRef.current) {
        wonAcknowledgedRef.current = true;
        setShowWonBanner(true);
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
      } else if (snap.last_merge_score >= 512 || snap.merged_indices.length >= 2) {
        sdk.audio.playCue?.('combo');
        sdk.haptics.vibrate('success');
      } else if (snap.last_merge_score > 0) {
        sdk.audio.playCue?.('score');
        sdk.haptics.vibrate('tap');
      } else {
        sdk.audio.playCue?.('move');
        sdk.haptics.vibrate('tap');
      }

      if (snap.game_over) {
        void finalizeRun(snap, runGenerationRef.current);
      } else {
        persistProgress(snap);
      }
    },
    [finalizeRun, persistProgress, sdk, syncHudFromSnapshot],
  );

  // Subscribe to SDK keyboard actions (`KeyboardEvent.code` via InputManager) & HUD lifecycle.
  useEffect(() => {
    const unsubAction = sdk.input.onAction((action, pressed) => {
      if (!pressed) {
        return;
      }
      if (action === 'restart') {
        const activeSnap = snapshotRef.current;
        const now = Date.now();
        if (
          activeSnap &&
          activeSnap.score > 0 &&
          !activeSnap.game_over &&
          now > restartConfirmUntilRef.current
        ) {
          restartConfirmUntilRef.current = now + 2500;
          sdk.hud.toast(
            sdk.env.locale === 'ru'
              ? 'Нажмите R ещё раз для нового старта'
              : 'Press R again to confirm restart',
            'warning',
          );
          return;
        }
        restartConfirmUntilRef.current = 0;
        lastMilestoneTileRef.current = 0;
        void initializeRun({ clearSave: true });
        return;
      }
      const dir = actionToDirection(action);
      if (dir) {
        executeMove(dir);
      }
    });

    const unsubPause = sdk.hud.onPauseChange((nextPaused) => {
      const now = Date.now();
      if (nextPaused) {
        elapsedPlayMsRef.current += Math.max(0, now - lastActiveMsRef.current);
        if (
          isSoloSaveAllowed &&
          moveHistoryRef.current.length > 0 &&
          !finishDispatchedRef.current
        ) {
          void sdk.saves.flush().catch(() => undefined);
        }
      } else {
        lastActiveMsRef.current = now;
      }
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
    });

    const unsubRestart = sdk.hud.onRestart(() => {
      void initializeRun({ clearSave: true });
    });

    return () => {
      unsubAction();
      unsubPause();
      unsubRestart();
    };
  }, [executeMove, initializeRun, isSoloSaveAllowed, sdk]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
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
      return;
    }

    if (absX >= absY) {
      executeMove(dx > 0 ? 'right' : 'left');
    } else {
      executeMove(dy > 0 ? 'down' : 'up');
    }
  };

  const handleDPadAction = useCallback(
    (dir: DPadDirection, pressed: boolean) => {
      if (pressed) {
        executeMove(dir);
      }
    },
    [executeMove],
  );

  const settings = sdk.settings.get<Game2048Settings>();
  const showHint = settings.showControlsHint ?? true;
  const isMobile = sdk.env.device === 'mobile';
  const mobileLayout = sdk.env.mobileControlsLayout ?? 'swipe_only';
  const showTouchControls = isMobile && mobileLayout !== 'swipe_only';
  const boardDimension = showTouchControls
    ? 'min(calc(100vw - 1rem), calc(100dvh - 17.5rem))'
    : 'min(calc(100vw - 1rem), calc(100dvh - 9.25rem))';

  return (
    <div
      data-testid="game-2048-root"
      data-game-mode={mode}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement | null)?.closest('button, a, input, [role="button"]')) {
          return;
        }
        handlePointerDown(event);
      }}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeOriginRef.current = null;
      }}
      style={{ touchAction: 'none' }}
      className="flex h-full w-full max-w-full flex-col items-center justify-start pt-3 sm:justify-center sm:pt-2 gap-2.5 overflow-hidden px-2 py-2 sm:px-3"
    >
      {/* Compact score & mode strip anchored with 2048 Amber rail */}
      <div style={{ width: boardDimension }} className="flex items-center justify-between gap-2">
        <div
          style={{ borderLeftColor: surface.accentBg }}
          className="flex items-center gap-2 rounded-lg border border-border border-l-[3px] bg-surface px-3 py-1.5"
        >
          <span className="text-xs font-medium text-foreground">{t(`modes.${mode}`)}</span>
          {hasSavedProgress && isSoloSaveAllowed && (
            <span
              data-testid="game-2048-saved-indicator"
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
            >
              <Cloud className="size-3" aria-hidden="true" />
              <span className="hidden sm:inline">{t('status.savedIndicator')}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5">
            <span className="text-[11px] font-sans text-muted-foreground">{t('hud.bestTile')}</span>
            <span data-testid="game-2048-max-tile" className="font-semibold text-foreground">
              {snapshot?.max_tile ?? 0}
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5">
            <span className="text-[11px] font-sans text-muted-foreground">{t('hud.score')}</span>
            <span data-testid="game-2048-score" className="font-semibold text-foreground">
              {sdk.format.number(snapshot?.score ?? 0)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void initializeRun({ clearSave: true })}
            data-testid="game-2048-new-game"
            aria-label={t('status.newGameButton')}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Square responsive board stage with touch swipe gestures */}
      <div
        data-testid="game-2048-stage"
        style={{ width: boardDimension, height: boardDimension }}
        className="relative shrink-0"
      >
        {snapshot ? (
          <Board2048
            snapshot={snapshot}
            theme={sdk.env.theme}
            colorblindPalette={sdk.env.colorblindPalette}
            reducedMotion={sdk.env.reducedMotion}
            ariaLabel={t('controls.boardLabel')}
          />
        ) : (
          <div
            data-testid="game-2048-loading"
            className="flex h-full w-full items-center justify-center rounded-2xl border border-border bg-surface text-sm text-muted-foreground"
          >
            {t('status.loading')}
          </div>
        )}

        {/* Non-blocking 2048 milestone overlay allowing player to continue past 2048 */}
        {showWonBanner && !paused && phase === 'playing' && (
          <div
            data-testid="game-2048-won-banner"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-2xl bg-canvas/85 p-5 text-center"
          >
            <div
              style={{
                backgroundColor: surface.accentBg,
                color: surface.accentText,
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-mono text-xs font-semibold tabular-nums"
            >
              <Crown className="size-3.5" aria-hidden="true" />
              <span>{t('status.wonTitle')}</span>
            </div>
            <p className="max-w-xs text-sm text-foreground">{t('status.wonBody')}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowWonBanner(false)}
                data-testid="game-2048-continue-button"
                style={{
                  backgroundColor: surface.accentBg,
                  color: surface.accentText,
                }}
                className="rounded-lg px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
              >
                {t('status.continueButton')}
              </button>
              <button
                type="button"
                onClick={() => void initializeRun({ clearSave: true })}
                className="rounded-lg border border-border bg-surface px-4 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                {t('status.newGameButton')}
              </button>
            </div>
          </div>
        )}

        {submitting && (
          <div
            data-testid="game-2048-submitting-badge"
            className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-lg border border-border bg-surface/95 px-3 py-1 text-xs font-medium text-muted-foreground"
          >
            {t('status.submitting')}
          </div>
        )}
      </div>

      {/* Discreet controls hint */}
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
                R
              </kbd>
            </span>
          </div>
        ))}

      {/* Optional Touch D-Pad rendered on mobile only when enabled in Settings */}
      {showTouchControls && (
        <div
          data-testid="game-2048-mobile-dpad"
          style={{ width: boardDimension }}
          className={
            mobileLayout === 'dpad_left' ? 'flex justify-start pt-1' : 'flex justify-end pt-1'
          }
        >
          <TouchDPad
            onAction={handleDPadAction}
            haptics={sdk.haptics}
            disabled={paused || phase !== 'playing'}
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
