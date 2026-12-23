import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  Bomb,
  Check,
  Clock,
  Flag,
  HelpCircle,
  Lightbulb,
  Pickaxe,
  RotateCcw,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type BoardState,
  type CellState,
  chordCell,
  computeLogicalHint,
  computeScore,
  createEmptyBoard,
  type LogicalHint,
  type MinesweeperMode,
  MODE_CONFIGS,
  normalizeMode,
  revealCell,
  setFlag,
  toggleFlag,
} from './engine.js';

type InputTool = 'dig' | 'flag';

const LONG_PRESS_MS = 380;
const LONG_PRESS_MOVE_PX = 10;

const NUMBER_COLORS: Readonly<Record<number, string>> = {
  1: 'text-sky-600 dark:text-sky-400',
  2: 'text-emerald-600 dark:text-emerald-400',
  3: 'text-rose-600 dark:text-rose-400',
  4: 'text-indigo-600 dark:text-indigo-400',
  5: 'text-amber-600 dark:text-amber-400',
  6: 'text-cyan-600 dark:text-cyan-400',
  7: 'text-fuchsia-600 dark:text-fuchsia-400',
  8: 'text-slate-700 dark:text-slate-300',
};

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function createFallbackSeed(): string {
  return `ms-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function MinesweeperGame({ sdk }: GameComponentProps) {
  const mode: MinesweeperMode = normalizeMode(sdk.modeId);
  const modeConfig = MODE_CONFIGS[mode];
  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3 });

  const [board, setBoard] = useState<BoardState>(() => createEmptyBoard(mode));
  const [tool, setTool] = useState<InputTool>('dig');
  const [paused, setPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [activeHint, setActiveHint] = useState<LogicalHint | null>(null);
  const [hintsUsed, setHintsUsed] = useState(0);

  const boardRef = useRef<BoardState>(board);
  const pausedRef = useRef<boolean>(false);
  const runTokenRef = useRef<string | null>(null);
  const activeSeedRef = useRef<string>(
    sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? createFallbackSeed(),
  );
  const runGenRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);
  const elapsedRef = useRef<number>(0);
  const lastTickMsRef = useRef<number>(Date.now());
  const hintsUsedRef = useRef<number>(0);
  const longPressRef = useRef<{
    timerId: number | null;
    triggered: boolean;
    startX: number;
    startY: number;
  }>({
    timerId: null,
    triggered: false,
    startX: 0,
    startY: 0,
  });

  boardRef.current = board;
  pausedRef.current = paused;

  const totalSafeCells = modeConfig.rows * modeConfig.cols - modeConfig.mines;
  const minesLeft = board.totalMines - board.flaggedCount;
  const clearedPercent = Math.round((board.revealedSafeCount / Math.max(1, totalSafeCells)) * 100);

  const liveScore = useMemo(
    () =>
      computeScore({
        mode,
        won: board.status === 'won',
        revealedSafeCount: board.revealedSafeCount,
        totalSafeCount: totalSafeCells,
        elapsedMs,
        hintsUsed,
      }),
    [board.revealedSafeCount, board.status, elapsedMs, hintsUsed, mode, totalSafeCells],
  );

  useEffect(() => {
    sdk.hud.setScore(liveScore, sdk.format.number(liveScore));
    sdk.hud.setMetrics([
      { label: sdk.t('hud.mines'), value: minesLeft },
      { label: sdk.t('hud.cleared'), value: `${clearedPercent}%` },
      { label: sdk.t('hud.time'), value: formatClock(elapsedMs) },
    ]);
  }, [clearedPercent, elapsedMs, liveScore, minesLeft, sdk]);

  const startFreshRun = useCallback(async () => {
    const gen = runGenRef.current + 1;
    runGenRef.current = gen;
    finishDispatchedRef.current = false;
    runTokenRef.current = null;
    elapsedRef.current = 0;
    hintsUsedRef.current = 0;
    lastTickMsRef.current = Date.now();

    const fresh = createEmptyBoard(mode);
    boardRef.current = fresh;
    setBoard(fresh);
    setElapsedMs(0);
    setHintsUsed(0);
    setActiveHint(null);
    setSubmitting(false);
    setPaused(false);
    hintBudget.reset();
    sdk.hud.setPlaying(true);

    const deterministicSeed = sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? null;
    if (deterministicSeed) {
      activeSeedRef.current = deterministicSeed;
    } else {
      activeSeedRef.current = createFallbackSeed();
    }

    try {
      const started = await sdk.runs.start(mode);
      if (runGenRef.current !== gen) return;
      runTokenRef.current = started.runToken;
      if (!deterministicSeed && started.seed) {
        activeSeedRef.current = started.seed;
      }
    } catch {
      // Offline / guest fallback: keep playing with local seed
    }
  }, [hintBudget.reset, mode, sdk]);

  useEffect(() => {
    void startFreshRun();
  }, [startFreshRun]);

  useEffect(() => {
    const offPause = sdk.hud.onPauseChange((nextPaused) => {
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
      if (!nextPaused) {
        lastTickMsRef.current = Date.now();
      }
    });
    const offRestart = sdk.hud.onRestart(() => {
      void startFreshRun();
    });
    return () => {
      offPause();
      offRestart();
    };
  }, [sdk, startFreshRun]);

  // Game clock ticks only while playing and unpaused
  useEffect(() => {
    if (board.status !== 'playing' || paused || showRules) {
      return;
    }
    lastTickMsRef.current = Date.now();
    const intervalId = window.setInterval(() => {
      const now = Date.now();
      const delta = Math.max(0, now - lastTickMsRef.current);
      lastTickMsRef.current = now;
      elapsedRef.current += delta;
      setElapsedMs(elapsedRef.current);
    }, 250);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [board.status, paused, showRules]);

  const finalizeRun = useCallback(
    async (finalBoard: BoardState, generation: number) => {
      if (finishDispatchedRef.current) return;
      finishDispatchedRef.current = true;
      sdk.hud.setPlaying(false);

      const won = finalBoard.status === 'won';
      const durationMs = Math.max(1000, Math.round(elapsedRef.current));
      const finalScore = computeScore({
        mode: finalBoard.mode,
        won,
        revealedSafeCount: finalBoard.revealedSafeCount,
        totalSafeCount: finalBoard.rows * finalBoard.cols - finalBoard.totalMines,
        elapsedMs: durationMs,
        hintsUsed: hintsUsedRef.current,
      });

      if (won) {
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
      } else {
        sdk.audio.playCue?.('game_over');
        sdk.haptics.vibrate('error');
      }

      setSubmitting(true);
      let result = null;
      try {
        result = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: finalBoard.mode,
          score: finalScore,
          durationMs,
          metadata: {
            won: won ? 1 : 0,
            mode: finalBoard.mode,
            mines: finalBoard.totalMines,
            revealed_safe: finalBoard.revealedSafeCount,
            hints_used: hintsUsedRef.current,
          },
        });
      } catch {
        result = null;
      }

      if (runGenRef.current !== generation) return;
      setSubmitting(false);

      const clearedPct = Math.round(
        (finalBoard.revealedSafeCount /
          Math.max(1, finalBoard.rows * finalBoard.cols - finalBoard.totalMines)) *
          100,
      );

      sdk.hud.showSummary({
        score: result?.score ?? finalScore,
        formattedScore: sdk.format.number(result?.score ?? finalScore),
        outcome: won ? 'win' : 'loss',
        isNewBest: result?.isNewBest,
        rank: result?.rank ?? null,
        totalPlayers: result?.totalPlayers ?? null,
        xpGained: result?.xpGained,
        unlockedAchievements: result?.unlockedAchievements,
        challengeSeed: activeSeedRef.current,
        runId: result?.runId ?? null,
        metrics: [
          { label: sdk.t('hud.time'), value: formatClock(durationMs) },
          { label: sdk.t('hud.cleared'), value: `${clearedPct}%` },
          { label: sdk.t('hud.hints'), value: hintsUsedRef.current },
        ],
      });
    },
    [sdk],
  );

  const applyMoveOutcome = useCallback(
    (outcome: ReturnType<typeof revealCell>) => {
      if (!outcome.changed) return;
      boardRef.current = outcome.board;
      setBoard(outcome.board);

      if (outcome.wonNow || outcome.hitMine) {
        void finalizeRun(outcome.board, runGenRef.current);
      } else if (outcome.revealedCount > 4) {
        sdk.audio.playCue?.('combo');
        sdk.haptics.vibrate('tap');
      } else {
        sdk.audio.playCue?.('click');
        sdk.haptics.vibrate('tap');
      }
    },
    [finalizeRun, sdk],
  );

  const handleDig = useCallback(
    (row: number, col: number) => {
      const current = boardRef.current;
      if (pausedRef.current || current.status === 'won' || current.status === 'lost') return;

      const idx = row * current.cols + col;
      const cell = current.cells[idx];
      if (!cell) return;

      if (cell.revealed && cell.adjacentMines > 0) {
        const outcome = chordCell(current, row, col);
        applyMoveOutcome(outcome);
        return;
      }

      if (cell.flagged) return;

      const outcome = revealCell(current, row, col, activeSeedRef.current);
      if (outcome.changed) {
        setActiveHint(null);
      }
      applyMoveOutcome(outcome);
    },
    [applyMoveOutcome],
  );

  const handleToggleFlag = useCallback(
    (row: number, col: number) => {
      const current = boardRef.current;
      if (pausedRef.current || current.status === 'won' || current.status === 'lost') return;

      const next = toggleFlag(current, row, col);
      if (next !== current) {
        boardRef.current = next;
        setBoard(next);
        setActiveHint(null);
        sdk.audio.playCue?.('move');
        sdk.haptics.vibrate('tap');
      }
    },
    [sdk],
  );

  const handleCellClick = useCallback(
    (cell: CellState) => {
      if (longPressRef.current.triggered) {
        longPressRef.current.triggered = false;
        return;
      }
      if (cell.revealed) {
        handleDig(cell.row, cell.col);
        return;
      }
      if (tool === 'flag') {
        handleToggleFlag(cell.row, cell.col);
      } else {
        handleDig(cell.row, cell.col);
      }
    },
    [handleDig, handleToggleFlag, tool],
  );

  const handleCellContextMenu = useCallback(
    (e: MouseEvent<HTMLButtonElement>, cell: CellState) => {
      e.preventDefault();
      if (!cell.revealed) {
        handleToggleFlag(cell.row, cell.col);
      }
    },
    [handleToggleFlag],
  );

  const clearLongPress = useCallback(() => {
    if (longPressRef.current.timerId !== null) {
      window.clearTimeout(longPressRef.current.timerId);
      longPressRef.current.timerId = null;
    }
  }, []);

  const handleCellPointerDown = useCallback(
    (e: PointerEvent<HTMLButtonElement>, cell: CellState) => {
      if (e.pointerType !== 'touch' || cell.revealed) return;
      clearLongPress();
      longPressRef.current.triggered = false;
      longPressRef.current.startX = e.clientX;
      longPressRef.current.startY = e.clientY;
      longPressRef.current.timerId = window.setTimeout(() => {
        longPressRef.current.timerId = null;
        longPressRef.current.triggered = true;
        handleToggleFlag(cell.row, cell.col);
      }, LONG_PRESS_MS);
    },
    [clearLongPress, handleToggleFlag],
  );

  const handleCellPointerMove = useCallback(
    (e: PointerEvent<HTMLButtonElement>) => {
      if (longPressRef.current.timerId === null) return;
      const dx = Math.abs(e.clientX - longPressRef.current.startX);
      const dy = Math.abs(e.clientY - longPressRef.current.startY);
      if (dx > LONG_PRESS_MOVE_PX || dy > LONG_PRESS_MOVE_PX) {
        clearLongPress();
      }
    },
    [clearLongPress],
  );

  const canApplyHint = useCallback((): boolean => {
    const current = boardRef.current;
    if (pausedRef.current || current.status === 'won' || current.status === 'lost') {
      return false;
    }
    return computeLogicalHint(current) !== null;
  }, []);

  const applySmartHint = useCallback((): boolean => {
    const current = boardRef.current;
    if (pausedRef.current || current.status === 'won' || current.status === 'lost') {
      return false;
    }
    const hint = computeLogicalHint(current);
    if (!hint) return false;

    hintsUsedRef.current += 1;
    setHintsUsed(hintsUsedRef.current);
    setActiveHint(hint);

    if (hint.kind === 'deduced_mine' || hint.kind === 'subset_mine') {
      const flaggedBoard = setFlag(current, hint.row, hint.col, true);
      boardRef.current = flaggedBoard;
      setBoard(flaggedBoard);
      sdk.audio.playCue?.('score');
      return true;
    }

    const outcome = revealCell(current, hint.row, hint.col, activeSeedRef.current);
    applyMoveOutcome(outcome);
    return true;
  }, [applyMoveOutcome, sdk]);

  // Keyboard shortcuts strictly using KeyboardEvent.code
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Escape' && showRules) {
        setShowRules(false);
        return;
      }
      if (showRules) return;

      if (e.code === 'KeyM') {
        e.preventDefault();
        setTool((prev) => (prev === 'dig' ? 'flag' : 'dig'));
        sdk.haptics.vibrate('tap');
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        void hintBudget.requestHint(applySmartHint, canApplyHint);
      } else if (
        e.code === 'KeyR' &&
        (boardRef.current.status === 'won' || boardRef.current.status === 'lost')
      ) {
        e.preventDefault();
        void startFreshRun();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [applySmartHint, canApplyHint, hintBudget, sdk, showRules, startFreshRun]);

  const rows = useMemo(() => {
    const grouped: Array<{ readonly id: string; readonly cells: readonly CellState[] }> = [];
    for (let r = 0; r < board.rows; r += 1) {
      const start = r * board.cols;
      grouped.push({
        id: `row-${r}`,
        cells: board.cells.slice(start, start + board.cols),
      });
    }
    return grouped;
  }, [board.cells, board.cols, board.rows]);

  const hintBannerText = useMemo(() => {
    if (!activeHint) return null;
    const row = activeHint.row + 1;
    const col = activeHint.col + 1;
    const srcRow = (activeHint.sourceRow ?? activeHint.row) + 1;
    const srcCol = (activeHint.sourceCol ?? activeHint.col) + 1;

    switch (activeHint.kind) {
      case 'deduced_safe':
        return sdk.t('hint.deducedSafe', {
          row,
          col,
          srcRow,
          srcCol,
          count: activeHint.adjacentMines ?? 0,
        });
      case 'deduced_mine':
        return sdk.t('hint.deducedMine', { row, col, srcRow, srcCol });
      case 'subset_safe':
        return sdk.t('hint.subsetSafe', { row, col, srcRow, srcCol });
      case 'subset_mine':
        return sdk.t('hint.subsetMine', { row, col, srcRow, srcCol });
      case 'safe_fallback':
        return sdk.t('hint.safeFallback', { row, col });
    }
  }, [activeHint, sdk]);

  const cellSizeClass =
    mode === 'beginner'
      ? 'h-9 w-9 sm:h-11 sm:w-11 text-base sm:text-lg'
      : mode === 'intermediate'
        ? 'h-6 w-6 sm:h-8 sm:w-8 text-xs sm:text-sm'
        : 'h-7 w-7 sm:h-7 sm:w-7 text-xs';

  const iconSizeClass =
    mode === 'beginner'
      ? 'size-4 sm:size-5'
      : mode === 'intermediate'
        ? 'size-3.5 sm:size-4'
        : 'size-3.5';

  const isGameEnded = board.status === 'won' || board.status === 'lost';
  const isMineHint = activeHint?.kind === 'deduced_mine' || activeHint?.kind === 'subset_mine';

  return (
    <div className="flex h-full w-full max-w-full flex-col items-center justify-between gap-3 overflow-x-hidden px-2 py-2 sm:px-4 sm:py-3">
      {/* Top arcade control bar */}
      <div className="flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/85 px-3 py-2 shadow-sm backdrop-blur-sm">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-bold text-rose-600 tabular-nums dark:text-rose-300">
            <Bomb className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{minesLeft}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/60 px-2.5 py-1.5 text-xs font-bold text-foreground tabular-nums">
            <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{formatClock(elapsedMs)}</span>
          </div>
        </div>

        {/* Dig / Flag segmented pill */}
        <div className="inline-flex items-center rounded-xl border border-border/70 bg-muted/60 p-0.5">
          <button
            type="button"
            onClick={() => {
              setTool('dig');
              sdk.haptics.vibrate('tap');
            }}
            aria-pressed={tool === 'dig'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              tool === 'dig'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Pickaxe className="size-3.5" aria-hidden="true" />
            <span>{sdk.t('controls.dig')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTool('flag');
              sdk.haptics.vibrate('tap');
            }}
            aria-pressed={tool === 'flag'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
              tool === 'flag'
                ? 'bg-rose-500 text-white shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Flag className="size-3.5" aria-hidden="true" />
            <span>{sdk.t('controls.flag')}</span>
          </button>
        </div>

        {/* Hint + Rules + Restart */}
        <div className="flex items-center gap-1.5">
          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            label={sdk.t('controls.hint')}
            onHint={applySmartHint}
            canApply={canApplyHint}
            disabled={isGameEnded || paused}
          />

          <button
            type="button"
            onClick={() => setShowRules(true)}
            title={sdk.t('controls.rules')}
            aria-label={sdk.t('controls.rules')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-border/70 bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <HelpCircle className="size-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              void startFreshRun();
            }}
            title={sdk.t('controls.restart')}
            aria-label={sdk.t('controls.restart')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-border/70 bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Logical hint explanation banner */}
      {hintBannerText ? (
        <div
          className={`flex w-full max-w-4xl items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium shadow-sm ${
            isMineHint
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {isMineHint ? (
              <Sparkles className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <Lightbulb className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>{hintBannerText}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveHint(null)}
            aria-label={sdk.t('hint.dismiss')}
            className="rounded-lg p-1 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Main minefield area */}
      <div className="relative flex w-full max-w-full flex-1 items-center justify-center">
        <div className="w-full max-w-full overflow-x-auto pb-1">
          <div className="mx-auto w-fit rounded-2xl border border-border/80 bg-muted/70 p-2 shadow-inner sm:p-2.5">
            <section
              aria-label={sdk.t('controls.boardLabel')}
              className="flex flex-col gap-0.5 sm:gap-1"
            >
              {rows.map((rowObj) => (
                <div key={rowObj.id} className="flex gap-0.5 sm:gap-1">
                  {rowObj.cells.map((cell) => {
                    const isHintTarget =
                      activeHint !== null &&
                      activeHint.row === cell.row &&
                      activeHint.col === cell.col;
                    const isWrongFlag = isGameEnded && cell.flagged && !cell.isMine;
                    const isCorrectFlagWin = board.status === 'won' && cell.flagged && cell.isMine;

                    const ariaLabel = cell.revealed
                      ? cell.isMine
                        ? sdk.t('controls.cellMine', {
                            row: cell.row + 1,
                            col: cell.col + 1,
                          })
                        : sdk.t('controls.cellRevealed', {
                            row: cell.row + 1,
                            col: cell.col + 1,
                            count: cell.adjacentMines,
                          })
                      : cell.flagged
                        ? sdk.t('controls.cellFlagged', {
                            row: cell.row + 1,
                            col: cell.col + 1,
                          })
                        : sdk.t('controls.cellHidden', {
                            row: cell.row + 1,
                            col: cell.col + 1,
                          });

                    let tileTone =
                      'border-b-2 border-r-2 border-slate-400/70 bg-slate-200 hover:bg-slate-100 active:translate-y-px dark:border-slate-950/90 dark:bg-slate-700/90 dark:hover:bg-slate-600/90';

                    if (cell.revealed) {
                      if (cell.exploded) {
                        tileTone = 'border border-rose-600 bg-rose-500 text-white shadow-inner';
                      } else if (cell.isMine) {
                        tileTone =
                          'border border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-300';
                      } else {
                        tileTone = 'border border-border/50 bg-background/90 dark:bg-slate-900/80';
                      }
                    } else if (isWrongFlag) {
                      tileTone =
                        'border border-amber-500/60 bg-amber-500/20 text-amber-600 dark:text-amber-300';
                    } else if (isCorrectFlagWin) {
                      tileTone =
                        'border border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300';
                    }

                    const hintRing = isHintTarget
                      ? isMineHint
                        ? 'ring-2 ring-rose-500 ring-offset-1 ring-offset-background animate-pulse z-10'
                        : 'ring-2 ring-emerald-500 ring-offset-1 ring-offset-background animate-pulse z-10'
                      : '';

                    const numberColor = NUMBER_COLORS[cell.adjacentMines] ?? 'text-foreground';

                    return (
                      <button
                        key={cell.id}
                        type="button"
                        disabled={paused}
                        aria-label={ariaLabel}
                        onClick={() => handleCellClick(cell)}
                        onContextMenu={(e) => handleCellContextMenu(e, cell)}
                        onPointerDown={(e) => handleCellPointerDown(e, cell)}
                        onPointerMove={handleCellPointerMove}
                        onPointerUp={clearLongPress}
                        onPointerCancel={clearLongPress}
                        className={`relative flex select-none items-center justify-center rounded-md font-extrabold transition-colors touch-manipulation ${cellSizeClass} ${tileTone} ${hintRing}`}
                      >
                        {cell.revealed ? (
                          cell.isMine ? (
                            <Bomb className={iconSizeClass} aria-hidden="true" />
                          ) : cell.adjacentMines > 0 ? (
                            <span className={`leading-none tabular-nums ${numberColor}`}>
                              {cell.adjacentMines}
                            </span>
                          ) : null
                        ) : cell.flagged ? (
                          isWrongFlag ? (
                            <X className={iconSizeClass} aria-hidden="true" />
                          ) : isCorrectFlagWin ? (
                            <Check className={iconSizeClass} aria-hidden="true" />
                          ) : (
                            <Flag
                              className={`${iconSizeClass} fill-rose-500 text-rose-500`}
                              aria-hidden="true"
                            />
                          )
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </section>
          </div>
        </div>

        {/* Paused overlay */}
        {paused ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-background/85 backdrop-blur-md">
            <p className="text-lg font-bold tracking-tight text-foreground">
              {sdk.t('status.paused')}
            </p>
          </div>
        ) : null}
      </div>

      {/* Bottom status / outcome bar */}
      <div className="flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {isGameEnded ? (
          <div
            className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
              board.status === 'won'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {board.status === 'won' ? (
                <Trophy className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <Bomb className="size-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {board.status === 'won' ? sdk.t('status.wonTitle') : sdk.t('status.lostTitle')}
              </span>
              <span className="font-normal opacity-85">
                {submitting
                  ? sdk.t('status.submitting')
                  : board.status === 'won'
                    ? sdk.t('status.wonBody', {
                        mines: board.totalMines,
                        time: formatClock(elapsedMs),
                      })
                    : sdk.t('status.lostBody', { percent: clearedPercent })}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                void startFreshRun();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-xs font-semibold text-background transition-opacity hover:opacity-90"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{sdk.t('status.playAgain')}</span>
            </button>
          </div>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-between gap-2 px-1">
            <span>
              {board.status === 'ready'
                ? sdk.t('status.ready')
                : sdk.env.device === 'mobile'
                  ? sdk.t('controls.hintMobile')
                  : sdk.t('controls.hintDesktop')}
            </span>
            <span className="font-medium tabular-nums">
              {sdk.t('hud.cleared')}: {clearedPercent}%
            </span>
          </div>
        )}
      </div>

      {/* Rules Modal */}
      {showRules ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="minesweeper-rules-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bomb className="size-5 text-rose-500" aria-hidden="true" />
                <h2 id="minesweeper-rules-title" className="text-base font-bold">
                  {sdk.t('rules.title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={sdk.t('rules.close')}
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed text-muted-foreground">
              <div>
                <h3 className="mb-0.5 font-semibold text-foreground">{sdk.t('rules.goalTitle')}</h3>
                <p>{sdk.t('rules.goalBody')}</p>
              </div>
              <div>
                <h3 className="mb-0.5 font-semibold text-foreground">
                  {sdk.t('rules.numbersTitle')}
                </h3>
                <p>{sdk.t('rules.numbersBody')}</p>
              </div>
              <div>
                <h3 className="mb-0.5 font-semibold text-foreground">
                  {sdk.t('rules.controlsTitle')}
                </h3>
                <p>{sdk.t('rules.controlsBody')}</p>
              </div>
              <div>
                <h3 className="mb-0.5 font-semibold text-foreground">
                  {sdk.t('rules.scoringTitle')}
                </h3>
                <p>{sdk.t('rules.scoringBody')}</p>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-600"
              >
                {sdk.t('rules.close')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
