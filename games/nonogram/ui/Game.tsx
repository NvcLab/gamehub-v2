import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  Check,
  Clock,
  Heart,
  HelpCircle,
  Paintbrush,
  RotateCcw,
  Shuffle,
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
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import {
  type CellState,
  computeBoardClues,
  countFilledProgress,
  findSmartHint,
  getHandcraftedPuzzles,
  isColComplete,
  isPuzzleSolved,
  isRowComplete,
  modeToSize,
  type NonogramMode,
  type NonogramPuzzle,
  normalizeNonogramMode,
  type SmartHint,
  selectPuzzleForSeed,
} from './puzzles.js';

const MAX_LIVES = 3;
const MAX_SCORE = 50000;

type ToolMode = 'fill' | 'cross';
type RunPhase = 'playing' | 'won' | 'failed';
type DragIntent = 'fill' | 'cross' | 'erase_cross';

interface LocaleDict {
  readonly [key: string]: string | LocaleDict;
}

const LOCALES: Record<'en' | 'ru', LocaleDict> = {
  en: enLocale as LocaleDict,
  ru: ruLocale as LocaleDict,
};

function resolveLocaleText(
  locale: 'en' | 'ru',
  path: string,
  params?: Record<string, string | number>,
): string {
  const parts = path.split('.');
  let current: string | LocaleDict | undefined = LOCALES[locale];
  for (const part of parts) {
    if (!current || typeof current === 'string') {
      current = undefined;
      break;
    }
    current = current[part];
  }
  const template = typeof current === 'string' ? current : path;
  if (!params) return template;
  return template.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const val = params[key];
    return val === undefined ? '' : String(val);
  });
}

function createEmptyBoard(size: number): CellState[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => 'empty'));
}

function createEmptyLocks(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => false));
}

function cloneBoard(board: readonly (readonly CellState[])[]): CellState[][] {
  return board.map((row) => row.slice());
}

function cloneLocks(locks: readonly (readonly boolean[])[]): boolean[][] {
  return locks.map((row) => row.slice());
}

function autoCrossCompletedLines(
  solution: readonly (readonly boolean[])[],
  board: CellState[][],
  locks: boolean[][],
): { readonly newlyCompletedLines: number } {
  const size = solution.length;
  let newlyCompletedLines = 0;

  for (let r = 0; r < size; r += 1) {
    if (isRowComplete(solution, board, r)) {
      const row = board[r];
      const lockRow = locks[r];
      if (!row || !lockRow) continue;
      let changed = false;
      for (let c = 0; c < size; c += 1) {
        if (row[c] === 'empty') {
          row[c] = 'cross';
          lockRow[c] = true;
          changed = true;
        }
      }
      if (changed) newlyCompletedLines += 1;
    }
  }

  for (let c = 0; c < size; c += 1) {
    if (isColComplete(solution, board, c)) {
      let changed = false;
      for (let r = 0; r < size; r += 1) {
        const row = board[r];
        const lockRow = locks[r];
        if (!row || !lockRow) continue;
        if (row[c] === 'empty') {
          row[c] = 'cross';
          lockRow[c] = true;
          changed = true;
        }
      }
      if (changed) newlyCompletedLines += 1;
    }
  }

  return { newlyCompletedLines };
}

function computeScore(
  size: number,
  durationMs: number,
  livesLeft: number,
  hintsUsed: number,
): number {
  const baseBySize = size <= 5 ? 2500 : size <= 10 ? 8000 : 18000;
  const parSeconds = size <= 5 ? 45 : size <= 10 ? 180 : 420;
  const elapsedSec = Math.max(1, Math.floor(durationMs / 1000));
  const speedRatio = Math.max(0, Math.min(1, (parSeconds - elapsedSec) / parSeconds));
  const speedBonus = Math.round(speedRatio * (size <= 5 ? 1500 : size <= 10 ? 4500 : 9000));
  const lifeBonus = livesLeft * 1000;
  const flawlessBonus = livesLeft === MAX_LIVES && hintsUsed === 0 ? 1500 : 0;
  const hintPenalty = hintsUsed * 350;
  const raw = baseBySize + speedBonus + lifeBonus + flawlessBonus - hintPenalty;
  return Math.max(100, Math.min(MAX_SCORE, raw));
}

function buildLifeSlots(): readonly { readonly id: string; readonly slot: number }[] {
  return [
    { id: 'life-1', slot: 1 },
    { id: 'life-2', slot: 2 },
    { id: 'life-3', slot: 3 },
  ];
}

const LIFE_SLOTS = buildLifeSlots();

export default function NonogramGame({ sdk }: GameComponentProps) {
  const locale = sdk.env.locale;
  const mode: NonogramMode = normalizeNonogramMode(sdk.modeId);
  const size = modeToSize(mode);
  const isDaily = sdk.env.daily !== null;
  const isChallenge = sdk.env.challenge !== null;

  const t = useCallback(
    (path: string, params?: Record<string, string | number>) =>
      resolveLocaleText(locale, path, params),
    [locale],
  );

  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3 });

  const [puzzle, setPuzzle] = useState<NonogramPuzzle>(() =>
    selectPuzzleForSeed(
      mode,
      sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? `init-${mode}`,
      isDaily || isChallenge ? -1 : 0,
    ),
  );
  const [puzzleNumber, setPuzzleNumber] = useState<number>(1);
  const [board, setBoard] = useState<CellState[][]>(() => createEmptyBoard(size));
  const [locks, setLocks] = useState<boolean[][]>(() => createEmptyLocks(size));
  const [tool, setTool] = useState<ToolMode>('fill');
  const [lives, setLives] = useState<number>(MAX_LIVES);
  const [mistakes, setMistakes] = useState<number>(0);
  const [hintsUsed, setHintsUsed] = useState<number>(0);
  const [phase, setPhase] = useState<RunPhase>('playing');
  const [paused, setPaused] = useState<boolean>(false);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [finalScore, setFinalScore] = useState<number>(0);
  const [showRules, setShowRules] = useState<boolean>(false);
  const [hoverCell, setHoverCell] = useState<{ readonly r: number; readonly c: number } | null>(
    null,
  );
  const [mistakeFlashKey, setMistakeFlashKey] = useState<string | null>(null);
  const [activeHint, setActiveHint] = useState<SmartHint | null>(null);

  const boardRef = useRef<CellState[][]>(board);
  const locksRef = useRef<boolean[][]>(locks);
  const puzzleRef = useRef<NonogramPuzzle>(puzzle);
  const livesRef = useRef<number>(MAX_LIVES);
  const mistakesRef = useRef<number>(0);
  const hintsUsedRef = useRef<number>(0);
  const phaseRef = useRef<RunPhase>('playing');
  const pausedRef = useRef<boolean>(false);
  const runTokenRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(Date.now());
  const elapsedRef = useRef<number>(0);
  const runGenRef = useRef<number>(0);
  const finishSentRef = useRef<boolean>(false);
  const dragIntentRef = useRef<DragIntent | null>(null);
  const puzzleSeqRef = useRef<number>(0);

  boardRef.current = board;
  locksRef.current = locks;
  puzzleRef.current = puzzle;
  livesRef.current = lives;
  mistakesRef.current = mistakes;
  hintsUsedRef.current = hintsUsed;
  phaseRef.current = phase;
  pausedRef.current = paused;

  const clues = useMemo(() => computeBoardClues(puzzle.grid), [puzzle.grid]);

  const rowIds = useMemo(
    () => Array.from({ length: puzzle.size }, (_, idx) => `row-${puzzle.id}-${idx}`),
    [puzzle.id, puzzle.size],
  );
  const colIds = useMemo(
    () => Array.from({ length: puzzle.size }, (_, idx) => `col-${puzzle.id}-${idx}`),
    [puzzle.id, puzzle.size],
  );

  const rowCompleted = useMemo(
    () => Array.from({ length: puzzle.size }, (_, r) => isRowComplete(puzzle.grid, board, r)),
    [puzzle.grid, puzzle.size, board],
  );
  const colCompleted = useMemo(
    () => Array.from({ length: puzzle.size }, (_, c) => isColComplete(puzzle.grid, board, c)),
    [puzzle.grid, puzzle.size, board],
  );

  const progress = useMemo(() => countFilledProgress(puzzle.grid, board), [puzzle.grid, board]);
  const progressPct = progress.total > 0 ? Math.round((progress.found / progress.total) * 100) : 0;

  const syncHud = useCallback(
    (foundCount: number, totalCount: number, livesLeft: number, ms: number) => {
      const pct = totalCount > 0 ? Math.round((foundCount / totalCount) * 100) : 0;
      const estimatedScore = computeScore(
        puzzleRef.current.size,
        ms,
        livesLeft,
        hintsUsedRef.current,
      );
      sdk.hud.setScore(phaseRef.current === 'won' ? estimatedScore : pct * 10, `${pct}%`);
      sdk.hud.setMetrics([
        { label: t('hud.progress'), value: `${foundCount}/${totalCount}` },
        { label: t('hud.lives'), value: `${livesLeft}/${MAX_LIVES}` },
        { label: t('hud.time'), value: sdk.format.time(ms) },
      ]);
    },
    [sdk, t],
  );

  const startFreshRun = useCallback(
    async (nextPuzzleIndex: number | null, samePuzzle = false) => {
      runGenRef.current += 1;
      const gen = runGenRef.current;
      finishSentRef.current = false;
      dragIntentRef.current = null;

      const startResult = await sdk.runs.start(mode).catch(() => ({
        runToken: null,
        seed: sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? `local-${Date.now().toString(36)}`,
      }));
      if (gen !== runGenRef.current) return;

      runTokenRef.current = startResult.runToken;

      let targetPuzzle = puzzleRef.current;
      if (!samePuzzle) {
        const effectiveSeed = sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? startResult.seed;
        if (isDaily || isChallenge) {
          targetPuzzle = selectPuzzleForSeed(mode, effectiveSeed, -1);
        } else {
          const handcraftedCount = getHandcraftedPuzzles(mode).length;
          const idx = nextPuzzleIndex ?? puzzleSeqRef.current;
          puzzleSeqRef.current = idx;
          const forceProcedural = idx >= handcraftedCount;
          targetPuzzle = selectPuzzleForSeed(mode, `${effectiveSeed}-${idx}`, idx, forceProcedural);
          setPuzzleNumber(idx + 1);
        }
      }

      const freshBoard = createEmptyBoard(targetPuzzle.size);
      const freshLocks = createEmptyLocks(targetPuzzle.size);

      puzzleRef.current = targetPuzzle;
      boardRef.current = freshBoard;
      locksRef.current = freshLocks;
      livesRef.current = MAX_LIVES;
      mistakesRef.current = 0;
      hintsUsedRef.current = 0;
      phaseRef.current = 'playing';
      pausedRef.current = false;
      startedAtRef.current = Date.now();
      elapsedRef.current = 0;

      setPuzzle(targetPuzzle);
      setBoard(freshBoard);
      setLocks(freshLocks);
      setLives(MAX_LIVES);
      setMistakes(0);
      setHintsUsed(0);
      setPhase('playing');
      setPaused(false);
      setElapsedMs(0);
      setFinalScore(0);
      setMistakeFlashKey(null);
      setActiveHint(null);
      hintBudget.reset();

      const prog = countFilledProgress(targetPuzzle.grid, freshBoard);
      sdk.hud.setPlaying(true);
      syncHud(prog.found, prog.total, MAX_LIVES, 0);
    },
    [hintBudget.reset, isChallenge, isDaily, mode, sdk, syncHud],
  );

  // Initialize on mount or mode change
  useEffect(() => {
    puzzleSeqRef.current = 0;
    setPuzzleNumber(1);
    void startFreshRun(0, false);
  }, [startFreshRun]);

  // Subscribe to SDK HUD pause & restart controls
  useEffect(() => {
    const unsubPause = sdk.hud.onPauseChange((nextPaused) => {
      if (!nextPaused && pausedRef.current) {
        startedAtRef.current = Date.now() - elapsedRef.current;
      }
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      void startFreshRun(puzzleSeqRef.current, true);
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk, startFreshRun]);

  // Timer tick while playing
  useEffect(() => {
    if (phase !== 'playing' || paused) return;
    const intervalId = window.setInterval(() => {
      const nextMs = Math.max(0, Date.now() - startedAtRef.current);
      elapsedRef.current = nextMs;
      setElapsedMs(nextMs);
      const prog = countFilledProgress(puzzleRef.current.grid, boardRef.current);
      syncHud(prog.found, prog.total, livesRef.current, nextMs);
    }, 500);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [phase, paused, syncHud]);

  // Clear drag state on pointer release anywhere
  useEffect(() => {
    const handleRelease = () => {
      dragIntentRef.current = null;
    };
    window.addEventListener('pointerup', handleRelease);
    window.addEventListener('pointercancel', handleRelease);
    return () => {
      window.removeEventListener('pointerup', handleRelease);
      window.removeEventListener('pointercancel', handleRelease);
    };
  }, []);

  const finalizeVictory = useCallback(
    async (durationMs: number, livesLeft: number, hintsCount: number, mistakesCount: number) => {
      if (finishSentRef.current) return;
      finishSentRef.current = true;

      const gen = runGenRef.current;
      const currentPuzzle = puzzleRef.current;
      const earned = computeScore(currentPuzzle.size, durationMs, livesLeft, hintsCount);

      phaseRef.current = 'won';
      setPhase('won');
      setFinalScore(earned);
      sdk.hud.setPlaying(false);
      sdk.hud.setScore(earned, sdk.format.number(earned));
      sdk.audio.playCue?.('win');
      sdk.haptics.vibrate('success');

      const result = await sdk.runs
        .finish({
          runToken: runTokenRef.current,
          modeId: mode,
          score: earned,
          durationMs: Math.max(1500, durationMs),
          metadata: {
            puzzle_id: currentPuzzle.id,
            grid_size: currentPuzzle.size,
            puzzles_solved: 1,
            perfect_solve: mistakesCount === 0 ? 1 : 0,
            mistakes: mistakesCount,
            hints_used: hintsCount,
          },
        })
        .catch(() => null);

      if (gen !== runGenRef.current) return;

      sdk.hud.showSummary({
        score: result?.score ?? earned,
        formattedScore: sdk.format.number(result?.score ?? earned),
        isNewBest: result?.isNewBest,
        outcome: 'win',
        rank: result?.rank ?? null,
        totalPlayers: result?.totalPlayers ?? null,
        xpGained: result?.xpGained,
        unlockedAchievements: result?.unlockedAchievements,
        runId: result?.runId ?? null,
        metrics: [
          { label: t('hud.time'), value: sdk.format.time(durationMs) },
          { label: t('hud.lives'), value: `${livesLeft}/${MAX_LIVES}` },
        ],
      });
    },
    [mode, sdk, t],
  );

  const applyCellAction = useCallback(
    (r: number, c: number, intent: DragIntent) => {
      if (phaseRef.current !== 'playing' || pausedRef.current) return;
      const currentPuzzle = puzzleRef.current;
      const currentBoard = boardRef.current;
      const currentLocks = locksRef.current;

      const row = currentBoard[r];
      const lockRow = currentLocks[r];
      const solRow = currentPuzzle.grid[r];
      if (!row || !lockRow || !solRow) return;
      if (lockRow[c]) return;

      const currentCell = row[c] ?? 'empty';
      const isSolFilled = Boolean(solRow[c]);

      if (intent === 'fill') {
        if (currentCell === 'filled') return;
        if (isSolFilled) {
          const nextBoard = cloneBoard(currentBoard);
          const nextLocks = cloneLocks(currentLocks);
          const targetRow = nextBoard[r];
          const targetLockRow = nextLocks[r];
          if (!targetRow || !targetLockRow) return;
          targetRow[c] = 'filled';
          targetLockRow[c] = true;

          const { newlyCompletedLines } = autoCrossCompletedLines(
            currentPuzzle.grid,
            nextBoard,
            nextLocks,
          );

          boardRef.current = nextBoard;
          locksRef.current = nextLocks;
          setBoard(nextBoard);
          setLocks(nextLocks);

          if (newlyCompletedLines > 0) {
            sdk.audio.playCue?.('combo');
            sdk.haptics.vibrate('tap');
          } else {
            sdk.audio.playCue?.('click');
            sdk.haptics.vibrate('tap');
          }

          const prog = countFilledProgress(currentPuzzle.grid, nextBoard);
          const nowMs = Math.max(0, Date.now() - startedAtRef.current);
          elapsedRef.current = nowMs;
          setElapsedMs(nowMs);
          syncHud(prog.found, prog.total, livesRef.current, nowMs);

          if (isPuzzleSolved(currentPuzzle.grid, nextBoard)) {
            dragIntentRef.current = null;
            void finalizeVictory(
              nowMs,
              livesRef.current,
              hintsUsedRef.current,
              mistakesRef.current,
            );
          }
        } else {
          // Mistake! Deduct 1 life, auto-mark as locked cross
          dragIntentRef.current = null;
          const nextLives = Math.max(0, livesRef.current - 1);
          const nextMistakes = mistakesRef.current + 1;
          livesRef.current = nextLives;
          mistakesRef.current = nextMistakes;
          setLives(nextLives);
          setMistakes(nextMistakes);

          const nextBoard = cloneBoard(currentBoard);
          const nextLocks = cloneLocks(currentLocks);
          const targetRow = nextBoard[r];
          const targetLockRow = nextLocks[r];
          if (targetRow && targetLockRow) {
            targetRow[c] = 'cross';
            targetLockRow[c] = true;
          }
          boardRef.current = nextBoard;
          locksRef.current = nextLocks;
          setBoard(nextBoard);
          setLocks(nextLocks);

          const flashId = `${r}-${c}`;
          setMistakeFlashKey(flashId);
          window.setTimeout(() => {
            setMistakeFlashKey((prev) => (prev === flashId ? null : prev));
          }, 550);

          sdk.audio.playCue?.('error');
          sdk.haptics.vibrate('error');

          const prog = countFilledProgress(currentPuzzle.grid, nextBoard);
          const nowMs = Math.max(0, Date.now() - startedAtRef.current);
          syncHud(prog.found, prog.total, nextLives, nowMs);

          if (nextLives <= 0) {
            phaseRef.current = 'failed';
            setPhase('failed');
            sdk.hud.setPlaying(false);
            sdk.audio.playCue?.('game_over');
          } else {
            sdk.hud.toast(t('status.mistakeToast', { lives: nextLives }), 'warning');
          }
        }
        return;
      }

      if (intent === 'cross') {
        if (currentCell !== 'empty') return;
        const nextBoard = cloneBoard(currentBoard);
        const targetRow = nextBoard[r];
        if (!targetRow) return;
        targetRow[c] = 'cross';
        boardRef.current = nextBoard;
        setBoard(nextBoard);
        sdk.audio.playCue?.('move');
        return;
      }

      if (intent === 'erase_cross') {
        if (currentCell !== 'cross') return;
        const nextBoard = cloneBoard(currentBoard);
        const targetRow = nextBoard[r];
        if (!targetRow) return;
        targetRow[c] = 'empty';
        boardRef.current = nextBoard;
        setBoard(nextBoard);
      }
    },
    [finalizeVictory, sdk, syncHud, t],
  );

  const handleCellPointerDown = useCallback(
    (r: number, c: number, e: PointerEvent<HTMLButtonElement>) => {
      if (phaseRef.current !== 'playing' || pausedRef.current) return;
      e.preventDefault();

      const currentCell = boardRef.current[r]?.[c] ?? 'empty';
      const isLocked = Boolean(locksRef.current[r]?.[c]);
      if (isLocked) return;

      const isRightClick = e.button === 2;
      let intent: DragIntent;
      if (isRightClick || tool === 'cross') {
        intent = currentCell === 'cross' ? 'erase_cross' : 'cross';
      } else {
        intent = 'fill';
      }

      dragIntentRef.current = intent;
      applyCellAction(r, c, intent);
    },
    [applyCellAction, tool],
  );

  const handleCellPointerEnter = useCallback(
    (r: number, c: number) => {
      setHoverCell({ r, c });
      const intent = dragIntentRef.current;
      if (!intent) return;
      applyCellAction(r, c, intent);
    },
    [applyCellAction],
  );

  const handleContextMenu = useCallback((e: MouseEvent) => {
    e.preventDefault();
  }, []);

  const canApplySmartHint = useCallback((): boolean => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return false;
    return findSmartHint(puzzleRef.current.grid, boardRef.current) !== null;
  }, []);

  const handleApplySmartHint = useCallback((): boolean => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return false;
    const currentPuzzle = puzzleRef.current;
    const hint = findSmartHint(currentPuzzle.grid, boardRef.current);
    if (!hint) return false;

    const nextBoard = cloneBoard(boardRef.current);
    const nextLocks = cloneLocks(locksRef.current);
    const targetRow = nextBoard[hint.row];
    const targetLockRow = nextLocks[hint.row];
    if (!targetRow || !targetLockRow) return false;

    targetRow[hint.col] = hint.isFilled ? 'filled' : 'cross';
    targetLockRow[hint.col] = true;

    autoCrossCompletedLines(currentPuzzle.grid, nextBoard, nextLocks);

    boardRef.current = nextBoard;
    locksRef.current = nextLocks;
    hintsUsedRef.current += 1;

    setBoard(nextBoard);
    setLocks(nextLocks);
    setHintsUsed(hintsUsedRef.current);
    setActiveHint(hint);

    sdk.audio.playCue?.('score');

    const prog = countFilledProgress(currentPuzzle.grid, nextBoard);
    const nowMs = Math.max(0, Date.now() - startedAtRef.current);
    elapsedRef.current = nowMs;
    setElapsedMs(nowMs);
    syncHud(prog.found, prog.total, livesRef.current, nowMs);

    if (isPuzzleSolved(currentPuzzle.grid, nextBoard)) {
      void finalizeVictory(nowMs, livesRef.current, hintsUsedRef.current, mistakesRef.current);
    }

    return true;
  }, [finalizeVictory, sdk, syncHud]);

  // Keyboard shortcuts strictly via KeyboardEvent.code
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && showRules) {
        e.preventDefault();
        setShowRules(false);
        return;
      }
      if (showRules || phaseRef.current !== 'playing' || pausedRef.current) return;
      if (e.code === 'KeyX' || e.code === 'Space') {
        e.preventDefault();
        setTool((prev) => (prev === 'fill' ? 'cross' : 'fill'));
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        void hintBudget.requestHint(handleApplySmartHint, canApplySmartHint);
      } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void startFreshRun(puzzleSeqRef.current, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [canApplySmartHint, handleApplySmartHint, hintBudget, showRules, startFreshRun]);

  const hintExplanation = useMemo(() => {
    if (!activeHint) return null;
    const detailKey =
      activeHint.reasonKind === 'completes_block'
        ? 'hint.completesBlock'
        : activeHint.reasonKind === 'extends_block'
          ? 'hint.extendsBlock'
          : activeHint.reasonKind === 'starts_block'
            ? 'hint.startsBlock'
            : 'hint.marksEmpty';
    const detail = t(detailKey);
    return t(activeHint.lineAxis === 'row' ? 'hint.row' : 'hint.col', {
      row: activeHint.row + 1,
      col: activeHint.col + 1,
      detail,
    });
  }, [activeHint, t]);

  const cellSizeClass =
    puzzle.size <= 5
      ? 'size-11 sm:size-13'
      : puzzle.size <= 10
        ? 'size-7 sm:size-9'
        : 'size-5 sm:size-6.5';

  const clueTextClass =
    puzzle.size <= 5
      ? 'text-sm font-bold'
      : puzzle.size <= 10
        ? 'text-[11px] sm:text-xs font-bold'
        : 'text-[9px] sm:text-[11px] font-semibold';

  const handleNextPuzzle = useCallback(() => {
    void startFreshRun(puzzleSeqRef.current + 1, false);
  }, [startFreshRun]);

  return (
    <div
      role="application"
      aria-label={t('title')}
      className="mx-auto flex w-full max-w-4xl flex-col items-center gap-3 px-2 py-2 sm:gap-4 sm:px-4"
      onContextMenu={handleContextMenu}
    >
      {/* Top compact status bar */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/85 px-3 py-2 shadow-sm backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <span className="rounded-lg bg-violet-500/15 px-2.5 py-1 text-xs font-bold text-violet-700 dark:text-violet-300">
            {isDaily && sdk.env.daily
              ? t('hud.dailyLabel', { date: sdk.env.daily.date })
              : t('hud.puzzleNumber', { number: puzzleNumber })}
          </span>

          {/* Lives indicator */}
          <div className="flex items-center gap-1" title={t('hud.lives')}>
            {LIFE_SLOTS.map(({ id, slot }) => {
              const alive = slot <= lives;
              return (
                <Heart
                  key={id}
                  className={`size-4 transition-transform duration-200 ${
                    alive
                      ? 'fill-rose-500 text-rose-500 scale-100'
                      : 'fill-muted text-muted-foreground/35 scale-90'
                  }`}
                  aria-hidden="true"
                />
              );
            })}
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground tabular-nums">
            <Clock className="size-3.5" aria-hidden="true" />
            {sdk.format.time(elapsedMs)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <HintButton
            budget={hintBudget}
            locale={locale}
            onHint={handleApplySmartHint}
            canApply={canApplySmartHint}
            disabled={phase !== 'playing' || paused}
            label={t('tools.hint')}
          />

          <button
            type="button"
            onClick={() => {
              void startFreshRun(puzzleSeqRef.current, true);
            }}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background/80 px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted active:scale-95"
            title={t('tools.restart')}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('tools.restart')}</span>
          </button>

          {!isDaily && !isChallenge && (
            <button
              type="button"
              onClick={handleNextPuzzle}
              className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background/80 px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted active:scale-95"
              title={t('tools.newPuzzle')}
            >
              <Shuffle className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('tools.newPuzzle')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="inline-flex items-center justify-center rounded-xl border border-border/70 bg-background/80 p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground active:scale-95"
            title={t('tools.rules')}
            aria-label={t('tools.rules')}
          >
            <HelpCircle className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Smart hint explanation banner */}
      {hintExplanation && phase === 'playing' && (
        <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-violet-500/35 bg-violet-500/10 px-3 py-2 text-xs font-medium text-violet-900 dark:text-violet-200">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 shrink-0 text-violet-500" aria-hidden="true" />
            <span>{hintExplanation}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveHint(null)}
            className="rounded-md p-0.5 text-violet-600/80 hover:bg-violet-500/15 dark:text-violet-300"
            aria-label={t('rules.close')}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Progress bar */}
      <div className="flex w-full items-center gap-2.5 px-1">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-violet-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <span className="text-[11px] font-bold text-muted-foreground tabular-nums">
          {progressPct}%
        </span>
      </div>

      {/* Nonogram Board */}
      <div
        role="application"
        aria-label={t('title')}
        className="flex max-w-full items-center justify-start overflow-x-auto rounded-2xl border border-border/80 bg-card/90 p-2.5 shadow-md sm:justify-center sm:p-4"
        onMouseLeave={() => setHoverCell(null)}
      >
        <div className="inline-flex flex-col select-none touch-none">
          {/* Column clues row */}
          <div className="flex items-end">
            {/* Corner cell */}
            <div className="mr-1.5 mb-1.5 flex min-w-12 sm:min-w-16 items-end justify-end pr-1 text-[10px] font-bold tracking-wider text-muted-foreground/70 uppercase">
              {puzzle.size}×{puzzle.size}
            </div>

            {/* Column clues */}
            <div className="flex">
              {colIds.map((colId, c) => {
                const colClues = clues.cols[c] ?? [];
                const done = Boolean(colCompleted[c]);
                const isHovered = hoverCell?.c === c;
                const thickRight = puzzle.size >= 10 && (c + 1) % 5 === 0 && c < puzzle.size - 1;

                return (
                  <div
                    key={colId}
                    className={`flex flex-col items-center justify-end gap-0.5 pb-1.5 transition-colors ${
                      puzzle.size <= 5
                        ? 'w-11 sm:w-13'
                        : puzzle.size <= 10
                          ? 'w-7 sm:w-9'
                          : 'w-5 sm:w-6.5'
                    } ${thickRight ? 'mr-0.5' : ''} ${
                      isHovered && phase === 'playing' ? 'rounded-t-md bg-violet-500/10' : ''
                    }`}
                  >
                    {done && <Check className="size-3 text-emerald-500" aria-hidden="true" />}
                    {colClues.map((token) => (
                      <span
                        key={token.id}
                        className={`leading-none tabular-nums transition-opacity ${clueTextClass} ${
                          done
                            ? 'text-emerald-600/50 line-through dark:text-emerald-400/45'
                            : isHovered
                              ? 'text-violet-600 dark:text-violet-300'
                              : 'text-foreground/85'
                        }`}
                      >
                        {token.value}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Grid rows */}
          <div
            className="flex flex-col"
            onPointerMove={(e) => {
              if (!dragIntentRef.current || e.pointerType === 'mouse') return;
              const target = document
                .elementFromPoint(e.clientX, e.clientY)
                ?.closest<HTMLElement>('[data-nonogram-cell]');
              const coords = target?.dataset.nonogramCell;
              if (!coords) return;
              const [rs, cs] = coords.split(',');
              const rr = Number(rs);
              const cc = Number(cs);
              if (Number.isInteger(rr) && Number.isInteger(cc)) {
                handleCellPointerEnter(rr, cc);
              }
            }}
          >
            {rowIds.map((rowId, r) => {
              const rowClues = clues.rows[r] ?? [];
              const done = Boolean(rowCompleted[r]);
              const isRowHovered = hoverCell?.r === r;
              const thickBottom = puzzle.size >= 10 && (r + 1) % 5 === 0 && r < puzzle.size - 1;

              return (
                <div key={rowId} className={`flex items-center ${thickBottom ? 'mb-0.5' : ''}`}>
                  {/* Row clues */}
                  <div
                    className={`mr-1.5 flex min-w-12 sm:min-w-16 items-center justify-end gap-1 pr-1.5 transition-colors ${
                      puzzle.size <= 5
                        ? 'h-11 sm:h-13'
                        : puzzle.size <= 10
                          ? 'h-7 sm:h-9'
                          : 'h-5 sm:h-6.5'
                    } ${
                      isRowHovered && phase === 'playing' ? 'rounded-l-md bg-violet-500/10' : ''
                    }`}
                  >
                    {done && (
                      <Check className="size-3 shrink-0 text-emerald-500" aria-hidden="true" />
                    )}
                    {rowClues.map((token) => (
                      <span
                        key={token.id}
                        className={`leading-none tabular-nums transition-opacity ${clueTextClass} ${
                          done
                            ? 'text-emerald-600/50 line-through dark:text-emerald-400/45'
                            : isRowHovered
                              ? 'text-violet-600 dark:text-violet-300'
                              : 'text-foreground/85'
                        }`}
                      >
                        {token.value}
                      </span>
                    ))}
                  </div>

                  {/* Cells in row */}
                  <div className="flex">
                    {colIds.map((colId, c) => {
                      const cell = board[r]?.[c] ?? 'empty';
                      const thickRight =
                        puzzle.size >= 10 && (c + 1) % 5 === 0 && c < puzzle.size - 1;
                      const isFlashing = mistakeFlashKey === `${r}-${c}`;
                      const isHinted =
                        activeHint !== null && activeHint.row === r && activeHint.col === c;
                      const isCrosshair =
                        phase === 'playing' &&
                        hoverCell !== null &&
                        (hoverCell.r === r || hoverCell.c === c);

                      const filledBgStyle =
                        phase === 'won' && cell === 'filled'
                          ? { backgroundColor: puzzle.accentHex }
                          : undefined;

                      return (
                        <button
                          key={`${rowId}-${colId}`}
                          type="button"
                          data-nonogram-cell={`${r},${c}`}
                          onPointerDown={(e) => handleCellPointerDown(r, c, e)}
                          onPointerEnter={() => handleCellPointerEnter(r, c)}
                          aria-label={`R${r + 1} C${c + 1} ${cell}`}
                          style={filledBgStyle}
                          className={`relative flex items-center justify-center border border-border/60 transition-all duration-100 focus:outline-none ${cellSizeClass} ${
                            thickRight ? 'mr-0.5 border-r-2 border-r-foreground/35' : ''
                          } ${thickBottom ? 'border-b-2 border-b-foreground/35' : ''} ${
                            cell === 'filled'
                              ? phase === 'won'
                                ? 'border-transparent shadow-inner'
                                : 'bg-violet-600 dark:bg-violet-500 border-violet-700/40'
                              : isCrosshair
                                ? 'bg-violet-500/8'
                                : 'bg-background hover:bg-muted/70'
                          } ${
                            isFlashing
                              ? 'ring-2 ring-rose-500 bg-rose-500/20 z-10'
                              : isHinted
                                ? 'ring-2 ring-amber-400 animate-pulse z-10'
                                : ''
                          }`}
                        >
                          {cell === 'cross' && phase !== 'won' && (
                            <X
                              className={`${
                                puzzle.size >= 15 ? 'size-3' : 'size-4'
                              } text-muted-foreground/55`}
                              strokeWidth={2.4}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tool toggle bar (Fill / Cross) */}
      {phase === 'playing' && (
        <div className="flex flex-col items-center gap-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-2xl border border-border/70 bg-card/85 p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setTool('fill')}
              aria-pressed={tool === 'fill'}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all active:scale-95 ${
                tool === 'fill'
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Paintbrush className="size-4" aria-hidden="true" />
              <span>{t('tools.fill')}</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('cross')}
              aria-pressed={tool === 'cross'}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all active:scale-95 ${
                tool === 'cross'
                  ? 'bg-slate-800 text-white shadow-sm dark:bg-slate-200 dark:text-slate-900'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <X className="size-4" strokeWidth={2.5} aria-hidden="true" />
              <span>{t('tools.cross')}</span>
            </button>
          </div>
          <p className="hidden text-[11px] text-muted-foreground sm:block">
            {t('tools.switchToolHint')}
          </p>
        </div>
      )}

      {/* Pixel-art reveal card on completion */}
      {phase === 'won' && (
        <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border border-violet-500/40 bg-card p-4 text-center shadow-lg">
          <div className="flex items-center gap-2">
            <Trophy className="size-5 text-amber-500" aria-hidden="true" />
            <span className="text-xs font-bold tracking-wider text-violet-600 uppercase dark:text-violet-300">
              {t('status.solvedTitle')}
            </span>
          </div>

          <div>
            <h3 className="text-xl font-black tracking-tight text-foreground">
              {puzzle.title[locale]}
            </h3>
            <p className="text-xs text-muted-foreground">
              {puzzle.category[locale]} ·{' '}
              {t('status.solvedBadge', { time: sdk.format.time(elapsedMs) })}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-semibold">
            <span className="rounded-lg bg-violet-500/15 px-2.5 py-1 text-violet-700 dark:text-violet-300">
              {t('status.scoreEarned', { score: sdk.format.number(finalScore) })}
            </span>
            {mistakes === 0 ? (
              <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-emerald-700 dark:text-emerald-300">
                {t('status.flawless')}
              </span>
            ) : (
              <span className="rounded-lg bg-muted px-2.5 py-1 text-muted-foreground">
                {t('status.mistakesMade', { count: mistakes })}
              </span>
            )}
            <span className="rounded-lg bg-muted px-2.5 py-1 text-muted-foreground">
              {t('status.hintsUsed', { count: hintsUsed })}
            </span>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {!isDaily && !isChallenge && (
              <button
                type="button"
                onClick={handleNextPuzzle}
                className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-violet-500 active:scale-95"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                {t('tools.nextPuzzle')}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void startFreshRun(puzzleSeqRef.current, true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-semibold text-foreground transition hover:bg-muted active:scale-95"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t('tools.tryAgain')}
            </button>
          </div>
        </div>
      )}

      {/* Out of lives card */}
      {phase === 'failed' && (
        <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border border-rose-500/40 bg-card p-4 text-center shadow-lg">
          <h3 className="text-lg font-extrabold text-rose-600 dark:text-rose-400">
            {t('status.outOfLivesTitle')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('status.outOfLivesBody')}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void startFreshRun(puzzleSeqRef.current, true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-violet-500 active:scale-95"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t('tools.tryAgain')}
            </button>
            {!isDaily && !isChallenge && (
              <button
                type="button"
                onClick={handleNextPuzzle}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-semibold text-foreground transition hover:bg-muted active:scale-95"
              >
                <Shuffle className="size-3.5" aria-hidden="true" />
                {t('tools.newPuzzle')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Rules modal */}
      {showRules && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="nonogram-rules-title"
            className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2
                id="nonogram-rules-title"
                className="text-base font-extrabold tracking-tight text-foreground"
              >
                {t('rules.title')}
              </h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t('rules.close')}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <ul className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
              <li className="rounded-xl bg-muted/50 p-2.5">{t('rules.step1')}</li>
              <li className="rounded-xl bg-muted/50 p-2.5">{t('rules.step2')}</li>
              <li className="rounded-xl bg-muted/50 p-2.5">{t('rules.step3')}</li>
              <li className="rounded-xl bg-muted/50 p-2.5">{t('rules.step4')}</li>
            </ul>

            <button
              type="button"
              onClick={() => setShowRules(false)}
              className="mt-4 w-full rounded-xl bg-violet-600 py-2 text-xs font-bold text-white transition hover:bg-violet-500 active:scale-98"
            >
              {t('rules.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
