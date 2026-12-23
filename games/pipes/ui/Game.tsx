import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  AlertTriangle,
  CheckCircle2,
  Droplets,
  HelpCircle,
  Lock,
  Pin,
  RefreshCw,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPipesTranslator } from './i18n.js';
import { PipeTile } from './PipeTile.js';
import {
  type BoardEvaluation,
  computePipesScore,
  evaluateBoard,
  findSmartHint,
  generatePipesPuzzle,
  normalizePipesMode,
  type PipesModeId,
  type PipesPuzzle,
  type PipeTileState,
} from './pipes-engine.js';

const FLOW_ANIMATION_CSS = `
@keyframes pipes-flow-dash {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}
.pipes-water-flow {
  animation: pipes-flow-dash 0.85s linear infinite;
}
`;

function createFallbackSeed(modeId: PipesModeId): string {
  return `pipes-${modeId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function PipesGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createPipesTranslator(sdk), [sdk]);
  const modeId: PipesModeId = normalizePipesMode(sdk.modeId);
  const isDark = sdk.env.theme === 'dark';

  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3 });

  const [puzzle, setPuzzle] = useState<PipesPuzzle>(() =>
    generatePipesPuzzle(modeId, sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? `init-${modeId}`),
  );
  const [tiles, setTiles] = useState<readonly PipeTileState[]>(() => puzzle.tiles);
  const [moves, setMoves] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [paused, setPaused] = useState(false);
  const [solved, setSolved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lockMode, setLockMode] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number>(() => puzzle.sourceIndex);
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const [hintBanner, setHintBanner] = useState<string | null>(null);

  const runTokenRef = useRef<string | null>(null);
  const seedRef = useRef<string>(puzzle.seed);
  const generationRef = useRef(0);
  const tilesRef = useRef<readonly PipeTileState[]>(tiles);
  const puzzleRef = useRef<PipesPuzzle>(puzzle);
  const movesRef = useRef(0);
  const hintsUsedRef = useRef(0);
  const elapsedAccumMsRef = useRef(0);
  const lastActiveMsRef = useRef(Date.now());
  const pausedRef = useRef(false);
  const solvedRef = useRef(false);
  const finishDispatchedRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);

  tilesRef.current = tiles;
  puzzleRef.current = puzzle;
  movesRef.current = moves;
  hintsUsedRef.current = hintsUsed;
  pausedRef.current = paused;
  solvedRef.current = solved;

  const evaluation: BoardEvaluation = useMemo(
    () => evaluateBoard(puzzle.size, puzzle.sourceIndex, tiles),
    [puzzle.size, puzzle.sourceIndex, tiles],
  );
  const evaluationRef = useRef<BoardEvaluation>(evaluation);
  evaluationRef.current = evaluation;

  const totalTiles = puzzle.size * puzzle.size;
  const flowPercent = Math.round((evaluation.poweredCount / Math.max(1, totalTiles)) * 100);

  const getCurrentElapsedMs = useCallback(() => {
    if (pausedRef.current || solvedRef.current) {
      return elapsedAccumMsRef.current;
    }
    return elapsedAccumMsRef.current + Math.max(0, Date.now() - lastActiveMsRef.current);
  }, []);

  const finalizePuzzle = useCallback(
    async (finalMoves: number, finalHints: number, activePuzzle: PipesPuzzle, gen: number) => {
      if (finishDispatchedRef.current) {
        return;
      }
      finishDispatchedRef.current = true;
      solvedRef.current = true;
      setSolved(true);
      setHintBanner(null);

      const durationMs = Math.max(1000, Math.round(getCurrentElapsedMs()));
      elapsedAccumMsRef.current = durationMs;
      setElapsedMs(durationMs);

      sdk.hud.setPlaying(false);
      sdk.audio.playCue?.('win');
      sdk.haptics.vibrate('success');

      const finalScore = computePipesScore({
        modeId: activePuzzle.modeId,
        moves: finalMoves,
        parMoves: activePuzzle.parMoves,
        durationMs,
        hintsUsed: finalHints,
      });

      sdk.hud.setScore(finalScore, sdk.format.number(finalScore));

      const parClear = finalMoves <= activePuzzle.parMoves && finalHints === 0 ? 1 : 0;
      const metadata: Record<string, unknown> = {
        mode: activePuzzle.modeId,
        grid_size: activePuzzle.size,
        moves: finalMoves,
        par_moves: activePuzzle.parMoves,
        hints_used: finalHints,
        puzzles_solved: 1,
        par_clear: parClear,
      };

      setSubmitting(true);
      let serverResult = null;
      try {
        serverResult = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: activePuzzle.modeId,
          score: finalScore,
          durationMs,
          metadata,
        });
      } catch {
        serverResult = null;
      } finally {
        if (generationRef.current === gen) {
          setSubmitting(false);
        }
      }

      if (generationRef.current !== gen) {
        return;
      }

      sdk.hud.showSummary({
        score: serverResult?.score ?? finalScore,
        formattedScore: sdk.format.number(serverResult?.score ?? finalScore),
        isNewBest: serverResult?.isNewBest,
        outcome: 'win',
        rank: serverResult?.rank ?? null,
        totalPlayers: serverResult?.totalPlayers ?? null,
        xpGained: serverResult?.xpGained,
        unlockedAchievements: serverResult?.unlockedAchievements,
        runId: serverResult?.runId ?? null,
        challengeSeed: seedRef.current,
        metrics: [
          { label: t('hud.moves'), value: `${finalMoves} / ${activePuzzle.parMoves}` },
          { label: t('hud.time'), value: sdk.format.time(durationMs) },
          { label: t('hud.hints'), value: finalHints },
        ],
      });
    },
    [getCurrentElapsedMs, sdk, t],
  );

  const startFreshPuzzle = useCallback(
    async (targetMode: PipesModeId) => {
      const gen = generationRef.current + 1;
      generationRef.current = gen;

      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }

      finishDispatchedRef.current = false;
      solvedRef.current = false;
      pausedRef.current = false;
      elapsedAccumMsRef.current = 0;
      lastActiveMsRef.current = Date.now();
      movesRef.current = 0;
      hintsUsedRef.current = 0;
      runTokenRef.current = null;

      hintBudget.reset();
      setSolved(false);
      setPaused(false);
      setSubmitting(false);
      setMoves(0);
      setHintsUsed(0);
      setElapsedMs(0);
      setLockMode(false);
      setHighlightedIndex(null);
      setHintBanner(null);

      let chosenSeed = sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? null;
      try {
        const started = await sdk.runs.start(targetMode);
        if (generationRef.current !== gen) {
          return;
        }
        runTokenRef.current = started.runToken;
        if (!chosenSeed && started.seed) {
          chosenSeed = started.seed;
        }
      } catch {
        runTokenRef.current = null;
      }

      if (generationRef.current !== gen) {
        return;
      }

      const finalSeed = chosenSeed ?? createFallbackSeed(targetMode);
      seedRef.current = finalSeed;

      const nextPuzzle = generatePipesPuzzle(targetMode, finalSeed);
      puzzleRef.current = nextPuzzle;
      tilesRef.current = nextPuzzle.tiles;

      setPuzzle(nextPuzzle);
      setTiles(nextPuzzle.tiles);
      setFocusedIndex(nextPuzzle.sourceIndex);
      lastActiveMsRef.current = Date.now();
      sdk.hud.setPlaying(true);
    },
    [hintBudget.reset, sdk],
  );

  // Start initial run on mount or mode change
  useEffect(() => {
    void startFreshPuzzle(modeId);
  }, [modeId, startFreshPuzzle]);

  // Subscribe to host pause & restart events
  useEffect(() => {
    const offPause = sdk.hud.onPauseChange((nextPaused) => {
      if (nextPaused && !pausedRef.current) {
        elapsedAccumMsRef.current += Math.max(0, Date.now() - lastActiveMsRef.current);
      } else if (!nextPaused && pausedRef.current) {
        lastActiveMsRef.current = Date.now();
      }
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
    });

    const offRestart = sdk.hud.onRestart(() => {
      void startFreshPuzzle(modeId);
    });

    return () => {
      offPause();
      offRestart();
    };
  }, [modeId, sdk.hud, startFreshPuzzle]);

  // Live timer tick
  useEffect(() => {
    if (paused || solved) {
      return;
    }
    const id = window.setInterval(() => {
      setElapsedMs(getCurrentElapsedMs());
    }, 250);
    return () => {
      window.clearInterval(id);
    };
  }, [getCurrentElapsedMs, paused, solved]);

  // Cleanup highlight timer on unmount
  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Sync HUD score & metrics
  useEffect(() => {
    const liveScore = solved
      ? computePipesScore({
          modeId: puzzle.modeId,
          moves,
          parMoves: puzzle.parMoves,
          durationMs: Math.max(1000, elapsedMs),
          hintsUsed,
        })
      : Math.round((evaluation.poweredCount / Math.max(1, totalTiles)) * 100);

    sdk.hud.setScore(
      liveScore,
      solved ? sdk.format.number(liveScore) : `${evaluation.poweredCount}/${totalTiles}`,
    );
    sdk.hud.setMetrics([
      { label: t('hud.flow'), value: `${flowPercent}%` },
      { label: t('hud.moves'), value: `${moves}/${puzzle.parMoves}` },
      { label: t('hud.leaks'), value: evaluation.leakCount },
      { label: t('hud.time'), value: sdk.format.time(elapsedMs) },
    ]);
  }, [
    elapsedMs,
    evaluation.leakCount,
    evaluation.poweredCount,
    flowPercent,
    hintsUsed,
    moves,
    puzzle.modeId,
    puzzle.parMoves,
    sdk,
    solved,
    t,
    totalTiles,
  ]);

  const toggleTileLock = useCallback(
    (index: number) => {
      if (pausedRef.current || solvedRef.current) {
        return;
      }
      const currentTiles = tilesRef.current;
      const tile = currentTiles[index];
      if (!tile) {
        return;
      }

      const nextTiles = currentTiles.map((item, i) =>
        i === index ? { ...item, locked: !item.locked, pinnedByHint: false } : item,
      );
      tilesRef.current = nextTiles;
      setTiles(nextTiles);
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
    },
    [sdk],
  );

  const rotateTile = useCallback(
    (index: number) => {
      if (pausedRef.current || solvedRef.current) {
        return;
      }
      const currentTiles = tilesRef.current;
      const tile = currentTiles[index];
      if (!tile) {
        return;
      }
      if (tile.locked) {
        sdk.audio.playCue?.('error');
        sdk.haptics.vibrate('error');
        return;
      }

      const nextTiles = currentTiles.map((item, i) =>
        i === index
          ? {
              ...item,
              rotation: (item.rotation + 1) % 4,
              visualTurns: item.visualTurns + 1,
            }
          : item,
      );

      const nextMoves = movesRef.current + 1;
      tilesRef.current = nextTiles;
      movesRef.current = nextMoves;
      setTiles(nextTiles);
      setMoves(nextMoves);

      const activePuzzle = puzzleRef.current;
      const prevEval = evaluationRef.current;
      const nextEval = evaluateBoard(activePuzzle.size, activePuzzle.sourceIndex, nextTiles);
      evaluationRef.current = nextEval;

      if (nextEval.isSolved) {
        void finalizePuzzle(nextMoves, hintsUsedRef.current, activePuzzle, generationRef.current);
      } else if (nextEval.poweredCount > prevEval.poweredCount) {
        sdk.audio.playCue?.('score');
        sdk.haptics.vibrate('tap');
      } else {
        sdk.audio.playCue?.('rotate');
        sdk.haptics.vibrate('tap');
      }
    },
    [finalizePuzzle, sdk],
  );

  const handleTileActivate = useCallback(
    (index: number) => {
      setFocusedIndex(index);
      if (lockMode) {
        toggleTileLock(index);
      } else {
        rotateTile(index);
      }
    },
    [lockMode, rotateTile, toggleTileLock],
  );

  const canApplySmartHint = useCallback((): boolean => {
    if (pausedRef.current || solvedRef.current) {
      return false;
    }
    const target = findSmartHint(puzzleRef.current.size, tilesRef.current, evaluationRef.current);
    return target !== null;
  }, []);

  const applySmartHint = useCallback((): boolean => {
    if (pausedRef.current || solvedRef.current) {
      return false;
    }
    const activePuzzle = puzzleRef.current;
    const currentTiles = tilesRef.current;
    const currentEval = evaluationRef.current;
    const target = findSmartHint(activePuzzle.size, currentTiles, currentEval);

    if (!target) {
      setHintBanner(t('status.hintNone'));
      return false;
    }

    const nextTiles = currentTiles.map((item, i) =>
      i === target.index
        ? {
            ...item,
            rotation: target.targetRotation,
            visualTurns: item.visualTurns + target.deltaTurns,
            locked: true,
            pinnedByHint: true,
          }
        : item,
    );

    const nextHints = hintsUsedRef.current + 1;
    tilesRef.current = nextTiles;
    hintsUsedRef.current = nextHints;
    setTiles(nextTiles);
    setHintsUsed(nextHints);
    setFocusedIndex(target.index);
    setHighlightedIndex(target.index);

    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedIndex(null);
      highlightTimerRef.current = null;
    }, 2200);

    const shapeName = t(`shapes.${target.shape}`);
    const bannerKey = target.wasAdjacentToWater ? 'status.hintAdjacent' : 'status.hintGeneral';
    setHintBanner(
      t(bannerKey, {
        shape: shapeName,
        row: target.row + 1,
        col: target.col + 1,
      }),
    );

    const nextEval = evaluateBoard(activePuzzle.size, activePuzzle.sourceIndex, nextTiles);
    evaluationRef.current = nextEval;

    if (nextEval.isSolved) {
      void finalizePuzzle(movesRef.current, nextHints, activePuzzle, generationRef.current);
    } else {
      sdk.audio.playCue?.('combo');
    }

    return true;
  }, [finalizePuzzle, sdk, t]);

  // Keyboard navigation strictly using KeyboardEvent.code (excluding KeyF)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (rulesOpen) {
        if (event.code === 'Escape') {
          event.preventDefault();
          setRulesOpen(false);
        }
        return;
      }

      if (pausedRef.current || solvedRef.current) {
        return;
      }

      const size = puzzleRef.current.size;
      const row = Math.floor(focusedIndex / size);
      const col = focusedIndex % size;

      switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
          event.preventDefault();
          setFocusedIndex(((row - 1 + size) % size) * size + col);
          break;
        case 'ArrowDown':
        case 'KeyS':
          event.preventDefault();
          setFocusedIndex(((row + 1) % size) * size + col);
          break;
        case 'ArrowLeft':
        case 'KeyA':
          event.preventDefault();
          setFocusedIndex(row * size + ((col - 1 + size) % size));
          break;
        case 'ArrowRight':
        case 'KeyD':
          event.preventDefault();
          setFocusedIndex(row * size + ((col + 1) % size));
          break;
        case 'Space':
        case 'Enter':
          event.preventDefault();
          handleTileActivate(focusedIndex);
          break;
        case 'KeyL':
          event.preventDefault();
          toggleTileLock(focusedIndex);
          break;
        case 'KeyH':
          event.preventDefault();
          if (hintBudget.canRequestHint) {
            void hintBudget.requestHint(applySmartHint, canApplySmartHint);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    applySmartHint,
    canApplySmartHint,
    focusedIndex,
    handleTileActivate,
    hintBudget,
    rulesOpen,
    toggleTileLock,
  ]);

  const compactTiles = puzzle.size >= 9;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 overflow-x-hidden px-3 py-3 sm:gap-4 sm:px-4">
      <style>{FLOW_ANIMATION_CSS}</style>

      {/* Top stats & action bar */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/80 px-3 py-2.5 shadow-sm backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold sm:gap-3">
          <div className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500/12 px-2.5 py-1 text-cyan-600 dark:text-cyan-300">
            <Droplets className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              {evaluation.poweredCount}/{totalTiles}
            </span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl bg-muted/70 px-2.5 py-1 text-foreground">
            <span className="text-muted-foreground">{t('hud.moves')}:</span>
            <span className="tabular-nums">{moves}</span>
            <span className="text-muted-foreground/80">
              ({t('hud.par')} {puzzle.parMoves})
            </span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl bg-muted/70 px-2.5 py-1 text-foreground">
            <Timer className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="tabular-nums">{sdk.format.time(elapsedMs)}</span>
          </div>

          {sdk.env.daily && (
            <span className="rounded-lg bg-indigo-500/15 px-2 py-0.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-300">
              {t('hud.daily')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setLockMode((prev) => !prev)}
            aria-pressed={lockMode}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
              lockMode
                ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-700 dark:text-cyan-200'
                : 'border-border/70 bg-background/70 text-foreground hover:bg-muted'
            }`}
          >
            {lockMode ? (
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Pin className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{lockMode ? t('controls.lockModeActive') : t('controls.lockMode')}</span>
          </button>

          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            label={t('controls.hint')}
            onHint={applySmartHint}
            canApply={canApplySmartHint}
            disabled={paused || solved}
          />

          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            aria-label={t('controls.rules')}
            className="inline-flex items-center justify-center rounded-xl border border-border/70 bg-background/70 p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <HelpCircle className="size-4" aria-hidden="true" />
          </button>

          {!sdk.env.daily && !sdk.env.challenge && (
            <button
              type="button"
              onClick={() => {
                void startFreshPuzzle(modeId);
              }}
              aria-label={t('controls.newPuzzle')}
              className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted active:scale-95"
            >
              <RefreshCw className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('controls.newPuzzle')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live water progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/80">
        <div
          className={`h-full rounded-full transition-all duration-200 ${
            evaluation.hasLoop
              ? 'bg-amber-500'
              : solved
                ? 'bg-emerald-500'
                : 'bg-gradient-to-r from-cyan-500 to-sky-400'
          }`}
          style={{ width: `${flowPercent}%` }}
        />
      </div>

      {/* Contextual 1-line banner: Smart Hint explanation OR loop/leak feedback */}
      {hintBanner && (
        <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{hintBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setHintBanner(null)}
            aria-label={t('controls.close')}
            className="rounded-md p-0.5 hover:bg-amber-500/20"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {!solved && evaluation.hasLoop && (
        <div className="flex w-full items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span>{t('status.loopWarning')}</span>
        </div>
      )}

      {/* Main square Pipes board */}
      <div className="relative w-full max-w-[min(92vw,520px)]">
        <div
          role="application"
          aria-label={t('title')}
          className={`grid aspect-square w-full rounded-2xl border p-2 shadow-lg transition-colors sm:p-3 ${
            solved
              ? 'border-emerald-500/60 bg-emerald-950/20 shadow-emerald-500/15'
              : isDark
                ? 'border-slate-800 bg-slate-950/90'
                : 'border-slate-300 bg-slate-200/75'
          }`}
          style={{
            gridTemplateColumns: `repeat(${puzzle.size}, minmax(0, 1fr))`,
            gap: compactTiles ? '3px' : '5px',
          }}
        >
          {tiles.map((tile) => {
            const powered = evaluation.powered[tile.index] === true;
            const hasLeak = evaluation.leaks[tile.index] === true;
            const inLoop = evaluation.inLoop[tile.index] === true;
            const stateText = tile.locked
              ? t('controls.stateLocked')
              : powered
                ? t('controls.statePowered')
                : t('controls.stateDry');

            return (
              <PipeTile
                key={tile.id}
                tile={tile}
                powered={powered}
                hasLeak={hasLeak}
                inLoop={inLoop}
                isHighlighted={highlightedIndex === tile.index}
                isFocused={focusedIndex === tile.index}
                isDark={isDark}
                reducedMotion={sdk.env.reducedMotion}
                compact={compactTiles}
                ariaLabel={t('controls.tileAria', {
                  row: tile.row + 1,
                  col: tile.col + 1,
                  shape: t(`shapes.${tile.shape}`),
                  state: stateText,
                })}
                onActivate={handleTileActivate}
                onToggleLock={toggleTileLock}
                onFocusTile={setFocusedIndex}
              />
            );
          })}
        </div>

        {/* Paused overlay */}
        {paused && !solved && (
          <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-background/80 backdrop-blur-sm">
            <div className="rounded-xl border border-border bg-card px-5 py-3 text-sm font-bold shadow-md">
              {t('status.paused')}
            </div>
          </div>
        )}
      </div>

      {/* Solved banner */}
      {solved && (
        <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/45 bg-emerald-500/12 px-4 py-3 text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-5 shrink-0 text-emerald-500" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold">{t('status.solvedTitle')}</p>
              <p className="text-xs opacity-90">
                {submitting
                  ? t('status.submitting')
                  : t('status.solvedBody', {
                      total: totalTiles,
                      moves,
                      par: puzzle.parMoves,
                    })}
              </p>
            </div>
          </div>

          {!sdk.env.daily && !sdk.env.challenge && (
            <button
              type="button"
              onClick={() => {
                void startFreshPuzzle(modeId);
              }}
              className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500 active:scale-95"
            >
              {t('status.playAgain')}
            </button>
          )}
        </div>
      )}

      {/* Subtle footer helper */}
      <p className="text-center text-xs text-muted-foreground">
        {lockMode
          ? t('controls.pinModeHint')
          : evaluation.leakCount > 0 && !solved
            ? t('status.leakWarning', { count: evaluation.leakCount })
            : t('controls.tapToRotate')}
      </p>

      {/* Rules modal */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pipes-rules-title"
            className="w-full max-w-md rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Droplets className="size-5 text-cyan-500" aria-hidden="true" />
                <h2 id="pipes-rules-title" className="text-base font-bold">
                  {t('rules.title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                aria-label={t('controls.close')}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mb-3 text-sm text-muted-foreground">{t('rules.goal')}</p>

            <ul className="space-y-2 text-xs text-foreground/90">
              <li className="rounded-xl bg-muted/60 px-3 py-2">{t('rules.stepRotate')}</li>
              <li className="rounded-xl bg-muted/60 px-3 py-2">{t('rules.stepPin')}</li>
              <li className="rounded-xl bg-muted/60 px-3 py-2">{t('rules.stepHint')}</li>
              <li className="rounded-xl bg-muted/60 px-3 py-2 text-muted-foreground">
                {t('rules.stepKeys')}
              </li>
            </ul>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="rounded-xl bg-cyan-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-cyan-500"
              >
                {t('controls.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
