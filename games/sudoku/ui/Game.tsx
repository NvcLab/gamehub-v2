import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  AlertTriangle,
  BookOpen,
  Clock,
  Eraser,
  Pencil,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  boxIndexOf,
  CELL_IDS,
  calculateFinalScore,
  calculateLiveScore,
  countRemainingByDigit,
  DIGITS,
  findSmartHint,
  generateSudokuPuzzle,
  isPuzzleSolved,
  MISTAKE_PENALTY,
  normalizeDifficulty,
  prunePeerNotes,
  type SmartHint,
  type SudokuDifficulty,
  type SudokuPuzzle,
} from './engine.js';
import { createSudokuTranslator } from './i18n.js';

interface SudokuSettings extends Record<string, unknown> {
  readonly strictMistakeLimit?: boolean;
}

interface HistorySnapshot {
  readonly values: readonly number[];
  readonly notes: readonly number[];
}

type RunPhase = 'loading' | 'playing' | 'won' | 'lost';

const MAX_MISTAKES = 3;

const DIGIT_KEY_MAP: Readonly<Record<string, number>> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  Digit5: 5,
  Digit6: 6,
  Digit7: 7,
  Digit8: 8,
  Digit9: 9,
  Numpad1: 1,
  Numpad2: 2,
  Numpad3: 3,
  Numpad4: 4,
  Numpad5: 5,
  Numpad6: 6,
  Numpad7: 7,
  Numpad8: 8,
  Numpad9: 9,
};

function createFallbackSeed(): string {
  return `sudoku-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatHintMessage(
  hint: SmartHint,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const params = {
    row: hint.row,
    col: hint.col,
    box: hint.box,
    digit: hint.digit,
  };
  switch (hint.kind) {
    case 'naked_single':
      return t('hints.nakedSingle', params);
    case 'hidden_row':
      return t('hints.hiddenRow', params);
    case 'hidden_col':
      return t('hints.hiddenCol', params);
    case 'hidden_box':
      return t('hints.hiddenBox', params);
    case 'fix_mistake':
      return t('hints.fixMistake', params);
    default:
      return t('hints.fallback', params);
  }
}

export default function SudokuGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createSudokuTranslator(sdk), [sdk]);
  const difficulty: SudokuDifficulty = normalizeDifficulty(sdk.modeId);
  const initialSettings = sdk.settings.get<SudokuSettings>();

  const [phase, setPhase] = useState<RunPhase>('loading');
  const [paused, setPaused] = useState(false);
  const [puzzle, setPuzzle] = useState<SudokuPuzzle | null>(null);
  const [values, setValues] = useState<readonly number[]>(() => new Array<number>(81).fill(0));
  const [notes, setNotes] = useState<readonly number[]>(() => new Array<number>(81).fill(0));
  const [history, setHistory] = useState<readonly HistorySnapshot[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [notesMode, setNotesMode] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [strictMode, setStrictMode] = useState(initialSettings.strictMistakeLimit === true);
  const [activeHint, setActiveHint] = useState<SmartHint | null>(null);
  const [showRules, setShowRules] = useState(false);

  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3, placement: 'hint' });

  const runTokenRef = useRef<string | null>(null);
  const activeSeedRef = useRef<string>('');
  const runGenerationRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);
  const puzzleRef = useRef<SudokuPuzzle | null>(null);
  const valuesRef = useRef<readonly number[]>(values);
  const notesRef = useRef<readonly number[]>(notes);
  const selectedIdxRef = useRef<number | null>(selectedIdx);
  const phaseRef = useRef<RunPhase>(phase);
  const pausedRef = useRef<boolean>(paused);
  const mistakesRef = useRef<number>(mistakes);
  const hintsUsedRef = useRef<number>(hintsUsed);
  const elapsedSecRef = useRef<number>(elapsedSec);
  const strictModeRef = useRef<boolean>(strictMode);

  puzzleRef.current = puzzle;
  valuesRef.current = values;
  notesRef.current = notes;
  selectedIdxRef.current = selectedIdx;
  phaseRef.current = phase;
  pausedRef.current = paused;
  mistakesRef.current = mistakes;
  hintsUsedRef.current = hintsUsed;
  elapsedSecRef.current = elapsedSec;
  strictModeRef.current = strictMode;

  const totalToFill = useMemo(() => {
    if (!puzzle) return 0;
    let count = 0;
    for (let i = 0; i < 81; i += 1) {
      if ((puzzle.givens[i] ?? 0) === 0) count += 1;
    }
    return count;
  }, [puzzle]);

  const correctFilled = useMemo(() => {
    if (!puzzle) return 0;
    let count = 0;
    for (let i = 0; i < 81; i += 1) {
      if ((puzzle.givens[i] ?? 0) === 0 && values[i] === puzzle.solution[i]) {
        count += 1;
      }
    }
    return count;
  }, [puzzle, values]);

  const remainingCells = Math.max(0, totalToFill - correctFilled);
  const remainingByDigit = useMemo(
    () => (puzzle ? countRemainingByDigit(values, puzzle.solution) : DIGITS.map(() => 9)),
    [puzzle, values],
  );

  const liveScore = useMemo(
    () => calculateLiveScore(difficulty, correctFilled, totalToFill, mistakes, hintsUsed),
    [correctFilled, difficulty, hintsUsed, mistakes, totalToFill],
  );

  const finishRun = useCallback(
    async (
      won: boolean,
      finalValues: readonly number[],
      finalMistakes: number,
      finalHints: number,
    ) => {
      if (finishDispatchedRef.current) {
        return;
      }
      finishDispatchedRef.current = true;
      const generation = runGenerationRef.current;
      const curPuzzle = puzzleRef.current;
      const sec = Math.max(1, elapsedSecRef.current);

      let filled = 0;
      let toFill = 0;
      if (curPuzzle) {
        for (let i = 0; i < 81; i += 1) {
          if ((curPuzzle.givens[i] ?? 0) === 0) {
            toFill += 1;
            if (finalValues[i] === curPuzzle.solution[i]) {
              filled += 1;
            }
          }
        }
      }

      const finalScore = calculateFinalScore(
        difficulty,
        sec,
        finalMistakes,
        finalHints,
        won,
        filled,
        toFill,
      );

      setPhase(won ? 'won' : 'lost');
      sdk.hud.setPlaying(false);
      sdk.hud.setScore(finalScore, sdk.format.number(finalScore));

      if (won) {
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
      } else {
        sdk.audio.playCue?.('game_over');
        sdk.haptics.vibrate('error');
      }

      let serverResult = null;
      try {
        serverResult = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: difficulty,
          score: finalScore,
          durationMs: sec * 1000,
          metadata: {
            completed: won ? 1 : 0,
            flawless: won && finalMistakes === 0 && finalHints === 0 ? 1 : 0,
            expert_won: won && difficulty === 'expert' ? 1 : 0,
            difficulty,
            mistakes: finalMistakes,
            hints_used: finalHints,
            elapsed_sec: sec,
          },
        });
      } catch {
        serverResult = null;
      }

      if (runGenerationRef.current !== generation) {
        return;
      }

      const displayScore = serverResult?.score ?? finalScore;
      sdk.hud.showSummary({
        score: displayScore,
        formattedScore: sdk.format.number(displayScore),
        isNewBest: serverResult?.isNewBest,
        outcome: won ? 'win' : 'loss',
        rank: serverResult?.rank ?? null,
        totalPlayers: serverResult?.totalPlayers ?? null,
        xpGained: serverResult?.xpGained,
        unlockedAchievements: serverResult?.unlockedAchievements,
        challengeSeed: activeSeedRef.current,
        runId: serverResult?.runId ?? null,
        metrics: [
          { label: t('hud.mode'), value: t(`modes.${difficulty}`) },
          { label: t('hud.time'), value: sdk.format.time(sec * 1000) },
          { label: t('hud.mistakes'), value: finalMistakes },
          { label: t('hud.hints'), value: finalHints },
        ],
      });
    },
    [difficulty, sdk, t],
  );

  const startNewPuzzle = useCallback(async () => {
    const generation = runGenerationRef.current + 1;
    runGenerationRef.current = generation;
    finishDispatchedRef.current = false;

    setPhase('loading');
    setPaused(false);
    setActiveHint(null);
    setHistory([]);
    setMistakes(0);
    setHintsUsed(0);
    setElapsedSec(0);
    setNotesMode(false);
    hintBudget.reset();
    sdk.hud.setPlaying(false);

    let runToken: string | null = null;
    let seed = sdk.env.challenge?.seed ?? sdk.env.daily?.seed ?? '';

    try {
      const started = await sdk.runs.start(difficulty);
      runToken = started.runToken;
      if (started.seed) {
        seed = started.seed;
      }
    } catch {
      runToken = null;
    }

    if (runGenerationRef.current !== generation) {
      return;
    }

    if (!seed) {
      seed = createFallbackSeed();
    }

    runTokenRef.current = runToken;
    activeSeedRef.current = seed;

    const generated = generateSudokuPuzzle(seed, difficulty);
    const firstEmpty = generated.givens.indexOf(0);

    setPuzzle(generated);
    setValues(generated.givens.slice());
    setNotes(new Array<number>(81).fill(0));
    setSelectedIdx(firstEmpty === -1 ? 0 : firstEmpty);
    setPhase('playing');
    sdk.hud.setPlaying(true);
  }, [difficulty, hintBudget.reset, sdk]);

  // Start initial run on mount or difficulty change.
  useEffect(() => {
    void startNewPuzzle();
  }, [startNewPuzzle]);

  // Sync HUD score & metrics.
  useEffect(() => {
    if (phase === 'loading') return;
    sdk.hud.setScore(liveScore, sdk.format.number(liveScore));
    sdk.hud.setMetrics([
      { label: t('hud.time'), value: sdk.format.time(elapsedSec * 1000) },
      {
        label: t('hud.mistakes'),
        value: strictMode ? `${mistakes}/${MAX_MISTAKES}` : mistakes,
      },
      { label: t('hud.remaining'), value: remainingCells },
    ]);
  }, [elapsedSec, liveScore, mistakes, phase, remainingCells, sdk, strictMode, t]);

  // 1-second gameplay timer.
  useEffect(() => {
    if (phase !== 'playing' || paused || showRules) {
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [paused, phase, showRules]);

  // Host pause & restart hooks.
  useEffect(() => {
    const unsubPause = sdk.hud.onPauseChange((isPaused) => {
      setPaused(isPaused);
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      void startNewPuzzle();
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk, startNewPuzzle]);

  const applyDigit = useCallback(
    (digit: number) => {
      if (phaseRef.current !== 'playing' || pausedRef.current) return;
      const curPuzzle = puzzleRef.current;
      const idx = selectedIdxRef.current;
      if (!curPuzzle || idx === null) return;
      if ((curPuzzle.givens[idx] ?? 0) !== 0) return;

      const curValues = valuesRef.current;
      const curNotes = notesRef.current;

      if (notesMode) {
        if ((curValues[idx] ?? 0) !== 0) return;
        const bit = 1 << (digit - 1);
        const nextNotes = curNotes.slice();
        nextNotes[idx] = (nextNotes[idx] ?? 0) ^ bit;
        setHistory((prev) => [...prev.slice(-49), { values: curValues, notes: curNotes }]);
        setNotes(nextNotes);
        sdk.audio.playCue?.('click');
        sdk.haptics.vibrate('tap');
        return;
      }

      if (curValues[idx] === digit) return;

      const nextValues = curValues.slice();
      nextValues[idx] = digit;
      const isCorrect = curPuzzle.solution[idx] === digit;

      setHistory((prev) => [...prev.slice(-49), { values: curValues, notes: curNotes }]);
      setValues(nextValues);
      setActiveHint((prev) => (prev?.index === idx ? null : prev));

      if (isCorrect) {
        const nextNotes = prunePeerNotes(curNotes, idx, digit);
        setNotes(nextNotes);
        sdk.audio.playCue?.('score');
        sdk.haptics.vibrate('tap');

        if (isPuzzleSolved(nextValues, curPuzzle.solution)) {
          void finishRun(true, nextValues, mistakesRef.current, hintsUsedRef.current);
        }
      } else {
        const nextMistakes = mistakesRef.current + 1;
        setMistakes(nextMistakes);
        sdk.audio.playCue?.('error');
        sdk.haptics.vibrate('error');
        sdk.hud.toast(t('status.mistakeToast', { penalty: MISTAKE_PENALTY }), 'warning');

        if (strictModeRef.current && nextMistakes >= MAX_MISTAKES) {
          void finishRun(false, nextValues, nextMistakes, hintsUsedRef.current);
        }
      }
    },
    [finishRun, notesMode, sdk, t],
  );

  const handleErase = useCallback(() => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return;
    const curPuzzle = puzzleRef.current;
    const idx = selectedIdxRef.current;
    if (!curPuzzle || idx === null) return;
    if ((curPuzzle.givens[idx] ?? 0) !== 0) return;

    const curValues = valuesRef.current;
    const curNotes = notesRef.current;
    if ((curValues[idx] ?? 0) === 0 && (curNotes[idx] ?? 0) === 0) return;

    const nextValues = curValues.slice();
    const nextNotes = curNotes.slice();
    nextValues[idx] = 0;
    nextNotes[idx] = 0;

    setHistory((prev) => [...prev.slice(-49), { values: curValues, notes: curNotes }]);
    setValues(nextValues);
    setNotes(nextNotes);
    sdk.audio.playCue?.('click');
    sdk.haptics.vibrate('tap');
  }, [sdk]);

  const handleUndo = useCallback(() => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return;
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      if (!last) return prev;
      setValues(last.values);
      setNotes(last.notes);
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
      return prev.slice(0, -1);
    });
  }, [sdk]);

  const canApplySmartHint = useCallback(() => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return false;
    const curPuzzle = puzzleRef.current;
    if (!curPuzzle) return false;
    return findSmartHint(valuesRef.current, curPuzzle.solution, selectedIdxRef.current) !== null;
  }, []);

  const applySmartHint = useCallback((): boolean => {
    if (phaseRef.current !== 'playing' || pausedRef.current) return false;
    const curPuzzle = puzzleRef.current;
    if (!curPuzzle) return false;

    const curValues = valuesRef.current;
    const curNotes = notesRef.current;
    const hint = findSmartHint(curValues, curPuzzle.solution, selectedIdxRef.current);
    if (!hint) return false;

    const nextValues = curValues.slice();
    nextValues[hint.index] = hint.digit;
    const nextNotes = prunePeerNotes(curNotes, hint.index, hint.digit);
    const nextHints = hintsUsedRef.current + 1;

    setHistory((prev) => [...prev.slice(-49), { values: curValues, notes: curNotes }]);
    setValues(nextValues);
    setNotes(nextNotes);
    setSelectedIdx(hint.index);
    setActiveHint(hint);
    setHintsUsed(nextHints);
    sdk.audio.playCue?.('combo');

    if (isPuzzleSolved(nextValues, curPuzzle.solution)) {
      void finishRun(true, nextValues, mistakesRef.current, nextHints);
    }
    return true;
  }, [finishRun, sdk]);

  const toggleStrictMode = useCallback(() => {
    setStrictMode((prev) => {
      const next = !prev;
      sdk.settings.update<SudokuSettings>({ strictMistakeLimit: next });
      return next;
    });
  }, [sdk]);

  // Physical keyboard controls strictly via KeyboardEvent.code.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing' || pausedRef.current || showRules) {
        return;
      }

      if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleUndo();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      const mappedDigit = DIGIT_KEY_MAP[e.code];
      if (mappedDigit !== undefined) {
        e.preventDefault();
        applyDigit(mappedDigit);
        return;
      }

      if (e.code === 'Backspace' || e.code === 'Delete') {
        e.preventDefault();
        handleErase();
        return;
      }

      if (e.code === 'KeyN') {
        e.preventDefault();
        setNotesMode((prev) => !prev);
        sdk.audio.playCue?.('click');
        return;
      }

      if (
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
        setSelectedIdx((prev) => {
          const cur = prev ?? 0;
          const r = Math.floor(cur / 9);
          const c = cur % 9;
          if (e.code === 'ArrowUp') return ((r + 8) % 9) * 9 + c;
          if (e.code === 'ArrowDown') return ((r + 1) % 9) * 9 + c;
          if (e.code === 'ArrowLeft') return r * 9 + ((c + 8) % 9);
          return r * 9 + ((c + 1) % 9);
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [applyDigit, handleErase, handleUndo, sdk, showRules]);

  const selectedValue = selectedIdx !== null ? (values[selectedIdx] ?? 0) : 0;
  const selectedRow = selectedIdx !== null ? Math.floor(selectedIdx / 9) : -1;
  const selectedCol = selectedIdx !== null ? selectedIdx % 9 : -1;
  const selectedBox = selectedIdx !== null ? boxIndexOf(selectedRow, selectedCol) : -1;

  if (phase === 'loading' || !puzzle) {
    return (
      <div className="flex h-full w-full items-center justify-center p-6 text-sm text-muted-foreground">
        {t('status.generating')}
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col items-center justify-between gap-2 overflow-x-hidden px-2 py-2 sm:px-4 sm:py-3">
      {/* Top status & quick controls */}
      <div className="flex w-full max-w-[500px] flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-indigo-500/15 px-2.5 py-1 text-xs font-bold text-indigo-700 dark:text-indigo-300">
            {t(`modes.${difficulty}`)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-card/80 px-2 py-1 text-xs font-semibold tabular-nums text-foreground">
            <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {sdk.format.time(elapsedSec * 1000)}
          </span>
          <button
            type="button"
            onClick={toggleStrictMode}
            title={t('actions.strictMode')}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold tabular-nums transition-colors ${
              mistakes > 0
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : strictMode
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-border/70 bg-card/80 text-muted-foreground hover:text-foreground'
            }`}
          >
            {strictMode ? (
              <ShieldAlert className="size-3.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="size-3.5" aria-hidden="true" />
            )}
            <span>{strictMode ? `${mistakes}/${MAX_MISTAKES}` : mistakes}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRules(true)}
            aria-label={t('actions.rules')}
            className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-card/80 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('actions.rules')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void startNewPuzzle();
            }}
            aria-label={t('actions.newPuzzle')}
            className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-card/80 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('actions.newPuzzle')}</span>
          </button>
        </div>
      </div>

      {/* Smart Hint logical explanation banner */}
      {activeHint && (
        <div className="flex w-full max-w-[500px] items-center justify-between gap-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-900 dark:text-indigo-200">
          <div className="flex items-center gap-2">
            <Sparkles
              className="size-4 shrink-0 text-indigo-600 dark:text-indigo-400"
              aria-hidden="true"
            />
            <span>{formatHintMessage(activeHint, t)}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveHint(null)}
            aria-label={t('actions.close')}
            className="rounded-md p-0.5 text-indigo-700/70 hover:bg-indigo-500/15 hover:text-indigo-900 dark:text-indigo-300"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 9x9 Sudoku Board */}
      <div className="relative w-full max-w-[460px] shrink-0">
        <section
          aria-label={t('status.boardLabel')}
          className={`grid aspect-square w-full grid-cols-9 overflow-hidden rounded-xl border-2 border-foreground/70 bg-card shadow-md select-none ${
            paused ? 'opacity-25 blur-sm pointer-events-none' : ''
          }`}
        >
          {CELL_IDS.map((cellId, idx) => {
            const row = Math.floor(idx / 9);
            const col = idx % 9;
            const box = boxIndexOf(row, col);
            const val = values[idx] ?? 0;
            const given = (puzzle.givens[idx] ?? 0) !== 0;
            const isWrong = val !== 0 && val !== puzzle.solution[idx];
            const isSelected = selectedIdx === idx;
            const isPeer =
              !isSelected &&
              selectedIdx !== null &&
              (row === selectedRow || col === selectedCol || box === selectedBox);
            const isSameDigit = !isSelected && selectedValue !== 0 && val === selectedValue;
            const isHintTarget = activeHint?.index === idx;
            const cellNoteMask = notes[idx] ?? 0;

            const borderRight =
              col === 8
                ? ''
                : col === 2 || col === 5
                  ? 'border-r-2 border-r-foreground/65'
                  : 'border-r border-r-border/70';
            const borderBottom =
              row === 8
                ? ''
                : row === 2 || row === 5
                  ? 'border-b-2 border-b-foreground/65'
                  : 'border-b border-b-border/70';

            let bgClass = 'bg-card hover:bg-muted/50';
            if (isSelected) {
              bgClass = 'bg-indigo-500/25';
            } else if (isWrong) {
              bgClass = 'bg-rose-500/18';
            } else if (isSameDigit) {
              bgClass = 'bg-indigo-500/18';
            } else if (isPeer) {
              bgClass = 'bg-muted/55';
            }

            let textClass = 'text-indigo-600 dark:text-indigo-400 font-semibold';
            if (given) {
              textClass = 'text-foreground font-bold';
            } else if (isWrong) {
              textClass = 'text-rose-600 dark:text-rose-400 font-bold';
            }

            return (
              <button
                key={cellId}
                type="button"
                aria-label={t('status.cellLabel', { row: row + 1, col: col + 1 })}
                aria-pressed={isSelected}
                onClick={() => {
                  setSelectedIdx(idx);
                }}
                className={`relative flex aspect-square items-center justify-center p-0.5 transition-colors focus:outline-none ${borderRight} ${borderBottom} ${bgClass} ${
                  isSelected ? 'ring-2 ring-inset ring-indigo-500 z-10' : ''
                } ${isHintTarget ? 'animate-pulse ring-2 ring-inset ring-amber-500 z-10' : ''}`}
              >
                {val !== 0 ? (
                  <span className={`text-lg leading-none tabular-nums sm:text-2xl ${textClass}`}>
                    {val}
                  </span>
                ) : cellNoteMask !== 0 ? (
                  <div className="grid h-full w-full grid-cols-3 grid-rows-3 place-items-center">
                    {DIGITS.map((d) => {
                      const hasNote = (cellNoteMask & (1 << (d - 1))) !== 0;
                      const isMatchedNote = hasNote && selectedValue === d;
                      return (
                        <span
                          key={`${cellId}-n${d}`}
                          className={`text-[8px] leading-none tabular-nums sm:text-[10px] ${
                            isMatchedNote
                              ? 'font-bold text-indigo-600 dark:text-indigo-300'
                              : hasNote
                                ? 'text-muted-foreground'
                                : 'opacity-0'
                          }`}
                        >
                          {d}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </button>
            );
          })}
        </section>

        {paused && (
          <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-background/60 backdrop-blur-xs">
            <span className="rounded-xl border border-border bg-card px-5 py-2.5 text-sm font-bold shadow-lg">
              {t('status.paused')}
            </span>
          </div>
        )}
      </div>

      {/* Action Toolbar + 1-9 Numpad */}
      <div className="flex w-full max-w-[500px] flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            disabled={history.length === 0 || phase !== 'playing' || paused}
            onClick={handleUndo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            <span>{t('actions.undo')}</span>
          </button>

          <button
            type="button"
            disabled={phase !== 'playing' || paused || selectedIdx === null}
            onClick={handleErase}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Eraser className="size-3.5" aria-hidden="true" />
            <span>{t('actions.erase')}</span>
          </button>

          <button
            type="button"
            disabled={phase !== 'playing' || paused}
            onClick={() => {
              setNotesMode((prev) => !prev);
              sdk.audio.playCue?.('click');
            }}
            aria-pressed={notesMode}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
              notesMode
                ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                : 'border-border/70 bg-card text-foreground hover:bg-muted'
            }`}
          >
            <Pencil className="size-3.5" aria-hidden="true" />
            <span>{t('actions.notes')}</span>
            <span
              className={`rounded px-1 py-0.5 text-[10px] font-bold ${
                notesMode ? 'bg-indigo-500 text-white' : 'bg-muted text-muted-foreground'
              }`}
            >
              {notesMode ? t('actions.notesOn') : t('actions.notesOff')}
            </span>
          </button>

          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            label={t('actions.hint')}
            onHint={applySmartHint}
            canApply={canApplySmartHint}
            disabled={phase !== 'playing' || paused}
          />
        </div>

        <div className="grid grid-cols-9 gap-1 sm:gap-1.5">
          {DIGITS.map((digit) => {
            const left = remainingByDigit[digit - 1] ?? 0;
            const exhausted = left === 0;
            const isHighlighted = selectedValue === digit;
            return (
              <button
                key={`numpad-${digit}`}
                type="button"
                disabled={phase !== 'playing' || paused || (exhausted && !notesMode)}
                aria-label={t('status.digitButton', { digit, left })}
                onClick={() => applyDigit(digit)}
                className={`flex flex-col items-center justify-center rounded-xl border py-1.5 transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-30 sm:py-2 ${
                  isHighlighted
                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : 'border-border/80 bg-card text-foreground hover:border-indigo-500/50 hover:bg-muted/60'
                }`}
              >
                <span className="text-base font-bold leading-none tabular-nums sm:text-lg">
                  {digit}
                </span>
                <span className="mt-0.5 text-[10px] font-medium leading-none tabular-nums text-muted-foreground">
                  {left}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Rules Modal */}
      {showRules && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">{t('rules.title')}</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={t('actions.close')}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2.5 text-sm text-muted-foreground">
              <p>{t('rules.goal')}</p>
              <p>{t('rules.notesTip')}</p>
              <p>{t('rules.hintTip')}</p>
              <p className="rounded-xl bg-muted/60 p-2.5 text-xs text-foreground">
                {t('rules.controls')}
              </p>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                {t('actions.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
