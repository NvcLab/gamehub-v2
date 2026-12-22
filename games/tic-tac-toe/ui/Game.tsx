import type { GameComponentProps, ReplayViewProps } from '@gamehub/game-sdk';
import { ArrowLeftRight, Bot, Pause, Play, RotateCcw, Trophy, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import {
  type AiDifficulty,
  applyMove,
  type BoardMode,
  chooseAiMove,
  createInitialSnapshot,
  type Mark,
  normalizeBoardMode,
  opponentMark,
  replayMoves,
  type TicTacToeSnapshot,
} from './engine-bridge';

type OpponentKind = 'bot' | 'local';

const MEDIUM_9X9_STAR_POINTS = new Set([2 * 9 + 2, 2 * 9 + 6, 4 * 9 + 4, 6 * 9 + 2, 6 * 9 + 6]);

const GOMOKU_STAR_POINTS = new Set([
  3 * 15 + 3,
  3 * 15 + 11,
  7 * 15 + 7,
  11 * 15 + 3,
  11 * 15 + 11,
]);

function centerCellForMode(mode: BoardMode): number {
  if (mode === 'gomoku_15x15') return 7 * 15 + 7;
  if (mode === 'medium_9x9') return 4 * 9 + 4;
  return 4;
}

function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

function MarkSvg({
  mark,
  compact,
  winning,
}: {
  readonly mark: Mark;
  readonly compact: boolean;
  readonly winning: boolean;
}) {
  if (mark === 'X') {
    return (
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        className={`${compact ? 'h-[66%] w-[66%]' : 'h-[58%] w-[58%]'} ${
          winning ? 'text-indigo-500 dark:text-indigo-300' : 'text-indigo-600 dark:text-indigo-400'
        } transition-transform duration-150`}
      >
        <path
          d="M16 16L48 48M48 16L16 48"
          stroke="currentColor"
          strokeWidth={compact ? 10 : 8}
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={`${compact ? 'h-[66%] w-[66%]' : 'h-[58%] w-[58%]'} ${
        winning
          ? 'text-emerald-500 dark:text-emerald-300'
          : 'text-emerald-600 dark:text-emerald-400'
      } transition-transform duration-150`}
    >
      <circle
        cx="32"
        cy="32"
        r="19"
        fill="none"
        stroke="currentColor"
        strokeWidth={compact ? 10 : 8}
      />
    </svg>
  );
}

export default function TicTacToeGame({ sdk }: GameComponentProps) {
  const mode: BoardMode = normalizeBoardMode(sdk.modeId);
  const copy = sdk.env.locale === 'ru' ? ruLocale : enLocale;

  const [paused, setPaused] = useState(false);
  const [opponent, setOpponent] = useState<OpponentKind>('bot');
  const [difficulty, setDifficulty] = useState<AiDifficulty>('medium');
  const [humanMark, setHumanMark] = useState<Mark>('X');
  const [snapshot, setSnapshot] = useState<TicTacToeSnapshot>(() => createInitialSnapshot(mode));
  const [cursorIndex, setCursorIndex] = useState<number>(() => centerCellForMode(mode));
  const [botThinking, setBotThinking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scores, setScores] = useState<{ X: number; O: number; draws: number }>({
    X: 0,
    O: 0,
    draws: 0,
  });
  const [winStreak, setWinStreak] = useState(0);
  const [matchSeed, setMatchSeed] = useState<string>(() => `ttt-${Date.now()}`);

  const moveHistoryRef = useRef<number[]>([]);
  const matchStartedAtRef = useRef<number>(Date.now());
  const runTokenRef = useRef<string | null>(null);
  const submittedMatchRef = useRef<boolean>(false);

  const startRunSession = useCallback(
    async (targetMode: BoardMode) => {
      try {
        const started = await sdk.runs.start(targetMode);
        runTokenRef.current = started.runToken;
        setMatchSeed(started.seed || `ttt-${Date.now()}`);
      } catch {
        runTokenRef.current = null;
        setMatchSeed(`ttt-${Date.now()}`);
      }
    },
    [sdk.runs],
  );

  useEffect(() => sdk.hud.onPauseChange(setPaused), [sdk.hud]);

  const resetMatch = useCallback(
    (targetMode: BoardMode = mode) => {
      moveHistoryRef.current = [];
      matchStartedAtRef.current = Date.now();
      submittedMatchRef.current = false;
      setBotThinking(false);
      setSnapshot(createInitialSnapshot(targetMode));
      setCursorIndex(centerCellForMode(targetMode));
      void startRunSession(targetMode);
    },
    [mode, startRunSession],
  );

  // Reset board when mode changes or player clicks Restart in shell.
  useEffect(() => {
    resetMatch(mode);
  }, [mode, resetMatch]);

  useEffect(() => sdk.hud.onRestart(() => resetMatch(mode)), [mode, resetMatch, sdk.hud]);

  useEffect(() => {
    const isRu = sdk.env.locale === 'ru';
    sdk.hud.setScore(winStreak, isRu ? `${winStreak} сер.` : `${winStreak} streak`);
    sdk.hud.setMetrics([
      { label: isRu ? 'Счёт' : 'Score', value: `${scores.X}:${scores.O}` },
      { label: isRu ? 'Цель' : 'Goal', value: `${snapshot.winLength}` },
    ]);
  }, [scores.O, scores.X, sdk.env.locale, sdk.hud, snapshot.winLength, winStreak]);

  const isBotTurn =
    opponent === 'bot' && snapshot.status.kind === 'in_progress' && snapshot.turn !== humanMark;

  const commitMove = useCallback(
    (index: number) => {
      setSnapshot((prev) => {
        const next = applyMove(prev, index);
        if (!next) return prev;
        moveHistoryRef.current.push(index);
        if (next.status.kind === 'won') {
          sdk.audio.playCue?.('win');
          const winner = next.status.winner;
          setScores((s) => ({ ...s, [winner]: s[winner] + 1 }));
        } else if (next.status.kind === 'draw') {
          sdk.audio.playCue?.('click');
          setScores((s) => ({ ...s, draws: s.draws + 1 }));
        } else {
          sdk.audio.playCue?.('click');
        }
        return next;
      });
    },
    [sdk.audio],
  );

  // Bot turn effect with natural thinking delay.
  useEffect(() => {
    if (!isBotTurn || paused) {
      setBotThinking(false);
      return;
    }
    setBotThinking(true);
    const delayMs = mode === 'gomoku_15x15' ? 280 : 320;
    const timer = window.setTimeout(() => {
      const moveIdx = chooseAiMove(snapshot, difficulty, matchSeed);
      setBotThinking(false);
      if (moveIdx !== null) {
        commitMove(moveIdx);
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [commitMove, difficulty, isBotTurn, matchSeed, mode, paused, snapshot]);

  // Submit run on bot match completion to award XP & achievements.
  useEffect(() => {
    if (snapshot.status.kind === 'in_progress' || submittedMatchRef.current) {
      return;
    }
    if (opponent !== 'bot') {
      return;
    }
    submittedMatchRef.current = true;

    const didHumanWin = snapshot.status.kind === 'won' && snapshot.status.winner === humanMark;
    const nextStreak = didHumanWin ? winStreak + 1 : 0;
    setWinStreak(nextStreak);

    if (!didHumanWin) {
      return;
    }

    const token = runTokenRef.current;
    if (!token) {
      return;
    }

    const durationMs = Math.max(1000, Date.now() - matchStartedAtRef.current);
    const difficultyScore = difficulty === 'hard' ? 300 : difficulty === 'medium' ? 200 : 100;
    const modeBonus = mode === 'gomoku_15x15' ? 150 : mode === 'medium_9x9' ? 75 : 0;

    setSubmitting(true);
    void sdk.runs
      .finish({
        runToken: token,
        modeId: mode,
        score: difficultyScore + modeBonus,
        durationMs,
        metadata: {
          wins: 1,
          win_streak: nextStreak,
          difficulty,
          moves: snapshot.moveCount,
          human_mark: humanMark,
        },
      })
      .catch(() => {
        // Offline or unauthenticated play continues smoothly.
      })
      .finally(() => {
        setSubmitting(false);
      });
  }, [
    difficulty,
    humanMark,
    mode,
    opponent,
    sdk.runs,
    snapshot.moveCount,
    snapshot.status,
    winStreak,
  ]);

  // Keyboard navigation using KeyboardEvent.code (preserves KeyF for fullscreen).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (paused || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      ) {
        return;
      }
      const isFocusedInteractive =
        event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement;

      const size = snapshot.size;
      const row = Math.floor(cursorIndex / size);
      const col = cursorIndex % size;

      switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
          event.preventDefault();
          setCursorIndex(((row - 1 + size) % size) * size + col);
          break;
        case 'ArrowDown':
        case 'KeyS':
          event.preventDefault();
          setCursorIndex(((row + 1) % size) * size + col);
          break;
        case 'ArrowLeft':
        case 'KeyA':
          event.preventDefault();
          setCursorIndex(row * size + ((col - 1 + size) % size));
          break;
        case 'ArrowRight':
        case 'KeyD':
          event.preventDefault();
          setCursorIndex(row * size + ((col + 1) % size));
          break;
        case 'Enter':
        case 'Space':
          if (isFocusedInteractive) return;
          if (snapshot.status.kind === 'in_progress' && !isBotTurn) {
            event.preventDefault();
            commitMove(cursorIndex);
          }
          break;
        case 'KeyR':
          event.preventDefault();
          resetMatch(mode);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    commitMove,
    cursorIndex,
    isBotTurn,
    mode,
    paused,
    resetMatch,
    snapshot.size,
    snapshot.status.kind,
  ]);

  const winningCells = useMemo(() => {
    if (snapshot.status.kind === 'won') {
      return new Set<number>(snapshot.status.line);
    }
    return new Set<number>();
  }, [snapshot.status]);

  const playerXName =
    opponent === 'bot'
      ? humanMark === 'X'
        ? copy.players.you
        : copy.players.bot
      : copy.players.playerX;
  const playerOName =
    opponent === 'bot'
      ? humanMark === 'O'
        ? copy.players.you
        : copy.players.bot
      : copy.players.playerO;

  const statusHeadline = useMemo(() => {
    if (snapshot.status.kind === 'won') {
      const winnerName = snapshot.status.winner === 'X' ? playerXName : playerOName;
      return formatTemplate(copy.status.win, { name: winnerName });
    }
    if (snapshot.status.kind === 'draw') {
      return copy.status.draw;
    }
    if (botThinking) {
      return copy.hud.thinking;
    }
    return snapshot.turn === 'X'
      ? formatTemplate(copy.hud.turnX, { name: playerXName })
      : formatTemplate(copy.hud.turnO, { name: playerOName });
  }, [
    botThinking,
    copy.hud,
    copy.status,
    playerOName,
    playerXName,
    snapshot.status,
    snapshot.turn,
  ]);

  const isGomoku = mode === 'gomoku_15x15';
  const isMedium = mode === 'medium_9x9';
  const isCompactGrid = isGomoku || isMedium;
  const starPoints = isGomoku ? GOMOKU_STAR_POINTS : isMedium ? MEDIUM_9X9_STAR_POINTS : null;

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col items-center gap-3 overflow-y-auto px-2 py-2 sm:px-4">
      {/* Opponent & difficulty controls */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/85 px-3 py-2.5 shadow-sm">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setOpponent('bot');
              resetMatch(mode);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
              opponent === 'bot'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-muted/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Bot className="size-3.5" aria-hidden="true" />
            {copy.opponent.bot}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpponent('local');
              resetMatch(mode);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
              opponent === 'local'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-muted/60 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Users className="size-3.5" aria-hidden="true" />
            {copy.opponent.local}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {opponent === 'bot' ? (
            <>
              <div className="inline-flex rounded-xl bg-muted/60 p-0.5">
                {(['easy', 'medium', 'hard'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => {
                      setDifficulty(level);
                      resetMatch(mode);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      difficulty === level
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {copy.opponent[level]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setHumanMark((prev) => opponentMark(prev));
                  resetMatch(mode);
                }}
                title={copy.status.swapSides}
                className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <ArrowLeftRight className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{copy.status.swapSides}</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => resetMatch(mode)}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{copy.status.newMatch}</span>
          </button>
        </div>
      </div>

      {/* 2-Player Scoreboard Strip */}
      <div className="grid w-full grid-cols-3 gap-2">
        <div
          className={`flex items-center justify-between rounded-2xl border px-3 py-2.5 transition-all ${
            snapshot.status.kind === 'in_progress' && snapshot.turn === 'X'
              ? 'border-indigo-500/70 bg-indigo-500/10 shadow-sm'
              : 'border-border/70 bg-card/80'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 font-black text-indigo-600 dark:text-indigo-400">
              X
            </span>
            <span className="truncate text-xs font-semibold text-foreground sm:text-sm">
              {playerXName}
            </span>
          </div>
          <span className="font-mono text-base font-bold tabular-nums text-foreground">
            {scores.X}
          </span>
        </div>

        <div className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/70 px-2 py-2 text-center">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {copy.players.draws}
          </span>
          <span className="font-mono text-base font-bold tabular-nums text-foreground">
            {scores.draws}
          </span>
        </div>

        <div
          className={`flex items-center justify-between rounded-2xl border px-3 py-2.5 transition-all ${
            snapshot.status.kind === 'in_progress' && snapshot.turn === 'O'
              ? 'border-emerald-500/70 bg-emerald-500/10 shadow-sm'
              : 'border-border/70 bg-card/80'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 font-black text-emerald-600 dark:text-emerald-400">
              O
            </span>
            <span className="truncate text-xs font-semibold text-foreground sm:text-sm">
              {playerOName}
            </span>
          </div>
          <span className="font-mono text-base font-bold tabular-nums text-foreground">
            {scores.O}
          </span>
        </div>
      </div>

      {/* Turn / Goal Hint Banner */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-500/25 bg-indigo-500/8 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {snapshot.status.kind === 'won' ? (
            <Trophy className="size-4 text-amber-500" aria-hidden="true" />
          ) : (
            <span
              className={`size-2.5 rounded-full ${
                snapshot.status.kind === 'draw'
                  ? 'bg-muted-foreground'
                  : snapshot.turn === 'X'
                    ? 'bg-indigo-500'
                    : 'bg-emerald-500'
              }`}
            />
          )}
          <span className="text-sm font-semibold text-foreground">{statusHeadline}</span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center rounded-full bg-indigo-600/15 px-2.5 py-0.5 font-semibold text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200">
            {formatTemplate(copy.hud.goalBadge, { count: snapshot.winLength })}
          </span>
          <span className="font-mono tabular-nums text-muted-foreground">
            {formatTemplate(copy.hud.moves, { count: snapshot.moveCount })}
          </span>
        </div>
      </div>

      {/* Interactive Board */}
      <section
        aria-label={copy.controls.boardLabel}
        className={`w-full select-none rounded-3xl border border-border/80 bg-card/90 shadow-md ${
          isGomoku
            ? 'max-w-[560px] p-2 sm:p-3'
            : isMedium
              ? 'max-w-[480px] p-2.5 sm:p-3.5'
              : 'max-w-[400px] p-3 sm:p-4'
        }`}
      >
        <div
          className={`grid aspect-square w-full ${
            isGomoku
              ? 'gap-[2px] rounded-xl bg-border/40 p-[2px]'
              : isMedium
                ? 'gap-1 rounded-2xl bg-border/35 p-1'
                : 'gap-2.5 sm:gap-3'
          }`}
          style={{
            gridTemplateColumns: `repeat(${snapshot.size}, minmax(0, 1fr))`,
          }}
        >
          {snapshot.board.map((cell, idx) => {
            const row = Math.floor(idx / snapshot.size);
            const col = idx % snapshot.size;
            const isWinning = winningCells.has(idx);
            const isLastMove = snapshot.lastMove === idx;
            const isCursor = cursorIndex === idx && snapshot.status.kind === 'in_progress';
            const isStarPoint = cell === null && (starPoints?.has(idx) ?? false);
            const disabled =
              paused || isBotTurn || snapshot.status.kind !== 'in_progress' || cell !== null;

            return (
              <button
                key={`cell-${row}-${col}`}
                type="button"
                aria-label={formatTemplate(copy.controls.cellLabel, {
                  row: row + 1,
                  col: col + 1,
                })}
                disabled={disabled}
                onClick={() => {
                  setCursorIndex(idx);
                  commitMove(idx);
                }}
                className={`relative flex aspect-square items-center justify-center transition-all focus-visible:outline-none ${
                  isGomoku ? 'rounded-[4px]' : isMedium ? 'rounded-lg' : 'rounded-2xl border'
                } ${
                  isWinning
                    ? 'bg-amber-500/20 ring-2 ring-amber-500/80 border-amber-500/70'
                    : isLastMove
                      ? 'bg-indigo-500/10 ring-1 ring-indigo-500/50 border-indigo-500/40'
                      : isCompactGrid
                        ? 'bg-background hover:bg-muted/70'
                        : 'border-border/70 bg-background/90 hover:border-indigo-500/50 hover:bg-muted/50'
                } ${isCursor && !disabled ? 'ring-2 ring-indigo-500/60' : ''} ${
                  !disabled ? 'cursor-pointer active:scale-95' : 'cursor-default'
                }`}
              >
                {cell ? (
                  <MarkSvg mark={cell} compact={isCompactGrid} winning={isWinning} />
                ) : isStarPoint ? (
                  <span className="size-1.5 rounded-full bg-muted-foreground/45" />
                ) : null}
                {isLastMove && cell ? (
                  <span
                    className={`pointer-events-none absolute right-1 top-1 rounded-full ${
                      isGomoku ? 'size-1' : isMedium ? 'size-1.5' : 'size-2'
                    } ${cell === 'X' ? 'bg-indigo-500' : 'bg-emerald-500'}`}
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Post-Match Action Bar */}
      {snapshot.status.kind !== 'in_progress' ? (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => resetMatch(mode)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            {copy.status.rematch}
          </button>
          {submitting ? (
            <span className="text-xs text-muted-foreground">{copy.status.submitting}</span>
          ) : null}
        </div>
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          {formatTemplate(copy.hud.goalHint, { count: snapshot.winLength })}
        </p>
      )}
    </div>
  );
}

export function ReplayView({ sdk, blob, modeId }: ReplayViewProps) {
  const mode = normalizeBoardMode(modeId);
  const copy = sdk.env.locale === 'ru' ? ruLocale : enLocale;

  const moves = useMemo(() => {
    try {
      const text = new TextDecoder().decode(blob);
      const parsed: unknown = JSON.parse(text);
      if (
        Array.isArray(parsed) &&
        parsed.every((n) => typeof n === 'number' && Number.isInteger(n))
      ) {
        return parsed as number[];
      }
      return [];
    } catch {
      return [];
    }
  }, [blob]);

  const [step, setStep] = useState(moves.length);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (step >= moves.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStep((prev) => Math.min(moves.length, prev + 1));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [moves.length, playing, step]);

  const snapshot = useMemo(() => replayMoves(mode, moves.slice(0, step)), [mode, moves, step]);
  const isCompactReplay = mode === 'gomoku_15x15' || mode === 'medium_9x9';

  if (moves.length === 0) {
    return (
      <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">
        {copy.replay.invalidBlob}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 p-2">
      <div className="flex w-full items-center justify-between text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{copy.replay.title}</span>
        <span className="font-mono tabular-nums">
          {formatTemplate(copy.replay.moveProgress, { current: step, total: moves.length })}
        </span>
      </div>

      <div
        className="grid aspect-square w-full gap-1.5 rounded-2xl border border-border/70 bg-card p-2.5"
        style={{
          gridTemplateColumns: `repeat(${snapshot.size}, minmax(0, 1fr))`,
        }}
      >
        {snapshot.board.map((cell, idx) => {
          const r = Math.floor(idx / snapshot.size);
          const c = idx % snapshot.size;
          return (
            <div
              key={`replay-${r}-${c}`}
              className="flex aspect-square items-center justify-center rounded-lg border border-border/60 bg-background"
            >
              {cell ? <MarkSvg mark={cell} compact={isCompactReplay} winning={false} /> : null}
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (step >= moves.length) setStep(0);
            setPlaying((p) => !p);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          {playing ? copy.replay.pause : copy.replay.play}
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setStep(0);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-medium text-foreground"
        >
          <RotateCcw className="size-3.5" />
          {copy.replay.restart}
        </button>
      </div>
    </div>
  );
}
