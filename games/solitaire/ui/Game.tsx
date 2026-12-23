import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  BookOpen,
  Clock,
  Crown,
  Lightbulb,
  Move,
  RotateCcw,
  Sparkles,
  Trophy,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import {
  type Card,
  canAutoComplete,
  canPlaceOnFoundation,
  canPlaceOnTableau,
  computeFinalVictoryScore,
  computeSmartHint,
  createDeal,
  drawFromStock,
  formatCardLabel,
  getFoundationsCount,
  getRankLabel,
  getSuitColor,
  type HintSuggestion,
  moveSelectionToFoundation,
  moveSelectionToTableau,
  normalizeMode,
  type PileLocation,
  type Selection,
  type SolitaireMode,
  type SolitaireState,
  SUIT_ORDER,
  SUIT_SYMBOL,
  stepAutoComplete,
  trySmartMove,
} from './solitaire-engine.js';

const COLUMN_SLOTS = ['col-0', 'col-1', 'col-2', 'col-3', 'col-4', 'col-5', 'col-6'] as const;
const MAX_AUTOCOMPLETE_STEPS = 160;
const AUTOCOMPLETE_INTERVAL_MS = 80;

type LocaleTree = typeof enLocale;

function resolveLocaleValue(tree: LocaleTree, key: string): string | null {
  const parts = key.split('.');
  let current: unknown = tree;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null || !(part in current)) {
      return null;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : null;
}

function createTranslator(locale: 'en' | 'ru') {
  const dict = locale === 'ru' ? ruLocale : enLocale;
  return (key: string, params?: Record<string, string | number>): string => {
    const raw = resolveLocaleValue(dict, key) ?? resolveLocaleValue(enLocale, key) ?? key;
    if (!params) return raw;
    return raw.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (_match, name: string) => {
      const value = params[name];
      return value !== undefined ? String(value) : '';
    });
  };
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function createFallbackSeed(): string {
  return `solitaire-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function isSameHintLocation(
  loc: PileLocation | undefined,
  zone: PileLocation['zone'],
  index?: number,
): boolean {
  if (!loc || loc.zone !== zone) return false;
  if (zone === 'foundation' && loc.zone === 'foundation') {
    return loc.index === index;
  }
  if (zone === 'tableau' && loc.zone === 'tableau') {
    return loc.col === index;
  }
  return true;
}

function formatHintText(
  hint: HintSuggestion,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (hint.kind === 'to_foundation' && hint.card && hint.suit) {
    return t('hint.toFoundation', {
      card: formatCardLabel(hint.card),
      suit: SUIT_SYMBOL[hint.suit],
    });
  }
  if (hint.kind === 'to_tableau_card' && hint.card && hint.targetCard) {
    return t('hint.toTableauCard', {
      card: formatCardLabel(hint.card),
      target: formatCardLabel(hint.targetCard),
    });
  }
  if (hint.kind === 'to_empty_column' && hint.card) {
    return t('hint.toEmptyColumn', {
      card: formatCardLabel(hint.card),
    });
  }
  if (hint.kind === 'recycle_stock') {
    return t('hint.recycleStock');
  }
  return t('hint.drawStock');
}

interface PlayingCardFaceProps {
  readonly card: Card;
  readonly selected?: boolean;
  readonly hintRole?: 'source' | 'target' | null;
  readonly compactTop?: boolean;
}

function PlayingCardFace({
  card,
  selected = false,
  hintRole = null,
  compactTop = false,
}: PlayingCardFaceProps) {
  const isRed = getSuitColor(card.suit) === 'red';
  const rankText = getRankLabel(card.rank);
  const suitChar = SUIT_SYMBOL[card.suit];

  const ringClass = selected
    ? 'ring-2 ring-amber-400 shadow-[0_0_0_2px_rgba(251,191,36,0.35),0_8px_18px_rgba(0,0,0,0.45)] -translate-y-0.5'
    : hintRole === 'source'
      ? 'ring-2 ring-amber-400 animate-pulse shadow-[0_0_16px_rgba(251,191,36,0.65)]'
      : hintRole === 'target'
        ? 'ring-2 ring-emerald-300 animate-pulse shadow-[0_0_16px_rgba(110,231,183,0.65)]'
        : 'shadow-[0_2px_6px_rgba(0,0,0,0.38)] hover:brightness-[1.02]';

  return (
    <div
      className={`relative aspect-[5/7] w-full select-none rounded-lg sm:rounded-xl border border-slate-300/95 bg-gradient-to-b from-white via-white to-slate-50 transition-transform duration-150 ${ringClass}`}
    >
      {/* Top-left large high-contrast index for stacked readability on 360px+ */}
      <div
        className={`flex items-center justify-between px-1 sm:px-1.5 pt-0.5 sm:pt-1 leading-none font-extrabold tracking-tight ${
          isRed ? 'text-rose-600' : 'text-slate-900'
        }`}
      >
        <span className={compactTop ? 'text-[13px] sm:text-base' : 'text-sm sm:text-base'}>
          {rankText}
        </span>
        <span className={compactTop ? 'text-[12px] sm:text-sm' : 'text-xs sm:text-sm'}>
          {suitChar}
        </span>
      </div>

      {/* Center emblem: court medallions for J/Q/K, embossed Ace, crisp suit for numbers */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-1.5 sm:bottom-2.5 flex items-center justify-center ${
          isRed ? 'text-rose-600/95' : 'text-slate-900/95'
        }`}
      >
        {card.rank >= 11 && card.rank <= 13 ? (
          <div
            className={`flex size-7 sm:size-10 items-center justify-center rounded-md border ${
              isRed
                ? 'border-rose-300/70 bg-gradient-to-b from-rose-50 via-amber-50/70 to-rose-50'
                : 'border-slate-300/80 bg-gradient-to-b from-slate-100 via-amber-50/60 to-slate-100'
            }`}
          >
            <svg viewBox="0 0 40 40" aria-hidden="true" className="h-full w-full p-0.5">
              {card.rank === 13 ? (
                <>
                  <path
                    d="M8 22 L11 11 L17 17 L20 9 L23 17 L29 11 L32 22 Z"
                    fill="#d97706"
                    stroke="#92400e"
                    strokeWidth="1.2"
                  />
                  <rect
                    x="8"
                    y="23"
                    width="24"
                    height="4"
                    rx="1.5"
                    fill={isRed ? '#e11d48' : '#1e293b'}
                  />
                  <circle cx="20" cy="32" r="2.4" fill={isRed ? '#e11d48' : '#1e293b'} />
                </>
              ) : card.rank === 12 ? (
                <>
                  <path
                    d="M10 21 L13 12 L20 17 L27 12 L30 21 Z"
                    fill="#d97706"
                    stroke="#92400e"
                    strokeWidth="1.2"
                  />
                  <circle cx="13" cy="11" r="2" fill={isRed ? '#e11d48' : '#1e293b'} />
                  <circle cx="20" cy="9" r="2.3" fill={isRed ? '#e11d48' : '#1e293b'} />
                  <circle cx="27" cy="11" r="2" fill={isRed ? '#e11d48' : '#1e293b'} />
                  <path
                    d="M13 26 Q20 33 27 26"
                    fill="none"
                    stroke={isRed ? '#e11d48' : '#1e293b'}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </>
              ) : (
                <>
                  <path
                    d="M12 11 H28 V21 C28 27 20 32 20 32 C20 32 12 27 12 21 Z"
                    fill={isRed ? '#e11d48' : '#1e293b'}
                    fillOpacity="0.14"
                    stroke={isRed ? '#e11d48' : '#1e293b'}
                    strokeWidth="1.8"
                  />
                  <path
                    d="M20 14 V27 M15 19 H25"
                    stroke="#d97706"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                </>
              )}
            </svg>
          </div>
        ) : card.rank === 1 ? (
          <div className="relative flex size-8 sm:size-11 items-center justify-center rounded-full border border-amber-400/70 bg-amber-50/40 shadow-inner">
            <span className="text-xl sm:text-3xl leading-none">{suitChar}</span>
          </div>
        ) : (
          <span className="text-xl sm:text-3xl leading-none drop-shadow-[0_1px_0_rgba(255,255,255,0.8)]">
            {suitChar}
          </span>
        )}
      </div>
    </div>
  );
}

function CardBack({ hintActive = false }: { readonly hintActive?: boolean }) {
  return (
    <div
      className={`relative aspect-[5/7] w-full select-none rounded-lg sm:rounded-xl border-2 border-amber-200/70 bg-gradient-to-br from-indigo-800 via-blue-900 to-slate-950 p-1 shadow-[0_2px_6px_rgba(0,0,0,0.42)] ${
        hintActive
          ? 'ring-2 ring-amber-400 animate-pulse shadow-[0_0_16px_rgba(251,191,36,0.65)]'
          : ''
      }`}
    >
      <div
        className="flex h-full w-full items-center justify-center rounded-[5px] sm:rounded-lg border border-amber-300/45"
        style={{
          backgroundImage:
            'repeating-linear-gradient(45deg, rgba(251,191,36,0.14) 0px, rgba(251,191,36,0.14) 2px, transparent 2px, transparent 7px), repeating-linear-gradient(-45deg, rgba(251,191,36,0.14) 0px, rgba(251,191,36,0.14) 2px, transparent 2px, transparent 7px)',
        }}
      >
        <div className="size-3.5 sm:size-5 rotate-45 border border-amber-300/80 bg-indigo-700/80 shadow-inner" />
      </div>
    </div>
  );
}

export default function SolitaireGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createTranslator(sdk.env.locale), [sdk.env.locale]);
  const mode: SolitaireMode = normalizeMode(sdk.modeId);
  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3 });

  const initialSeed = sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? createFallbackSeed();
  const [state, setState] = useState<SolitaireState>(() => createDeal(mode, initialSeed));
  const [history, setHistory] = useState<readonly SolitaireState[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [activeHint, setActiveHint] = useState<HintSuggestion | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [autoCompleting, setAutoCompleting] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const stateRef = useRef(state);
  stateRef.current = state;
  const runTokenRef = useRef<string | null>(null);
  const runGenRef = useRef(0);
  const startedAtRef = useRef<number>(Date.now());
  const finishDispatchedRef = useRef(false);
  const autoCompleteStepsRef = useRef(0);

  const syncHud = useCallback(
    (next: SolitaireState, timeMs: number) => {
      const fCount = getFoundationsCount(next);
      sdk.hud.setScore(next.score, sdk.format.number(next.score));
      sdk.hud.setMetrics([
        { label: t('hud.moves'), value: next.moves },
        { label: t('hud.foundations'), value: `${fCount}/52` },
        { label: t('hud.time'), value: formatClock(timeMs) },
      ]);
    },
    [sdk, t],
  );

  const startNewDeal = useCallback(
    async (explicitSeed?: string) => {
      const generation = runGenRef.current + 1;
      runGenRef.current = generation;
      finishDispatchedRef.current = false;
      autoCompleteStepsRef.current = 0;

      setAutoCompleting(false);
      setSelection(null);
      setActiveHint(null);
      setHistory([]);
      setElapsedMs(0);
      hintBudget.reset();

      let dealSeed =
        explicitSeed ?? sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? createFallbackSeed();
      runTokenRef.current = null;

      try {
        const started = await sdk.runs.start(mode);
        if (runGenRef.current !== generation) return;
        runTokenRef.current = started.runToken;
        if (!explicitSeed && started.seed) {
          dealSeed = started.seed;
        }
      } catch {
        // Offline / guest fallback: continue with local deterministic seed
      }

      if (runGenRef.current !== generation) return;
      const fresh = createDeal(mode, dealSeed);
      startedAtRef.current = Date.now();
      setState(fresh);
      sdk.hud.setPlaying(true);
      syncHud(fresh, 0);
    },
    [hintBudget.reset, mode, sdk, syncHud],
  );

  // Start initial run on mount or mode change
  useEffect(() => {
    void startNewDeal(sdk.env.daily?.seed ?? sdk.env.challenge?.seed);
  }, [sdk.env.daily?.seed, sdk.env.challenge?.seed, startNewDeal]);

  const [paused, setPaused] = useState(false);
  const pausedAtRef = useRef<number | null>(null);

  // Listen for shell pause & restart requests
  useEffect(() => {
    const unsubPause = sdk.hud.onPauseChange((nextPaused) => {
      setPaused(nextPaused);
      if (nextPaused) {
        pausedAtRef.current = Date.now();
      } else if (pausedAtRef.current !== null) {
        startedAtRef.current += Date.now() - pausedAtRef.current;
        pausedAtRef.current = null;
      }
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      void startNewDeal();
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk, startNewDeal]);

  // Timer tick while playing
  useEffect(() => {
    if (state.won || paused) return;
    const timer = window.setInterval(() => {
      const nextMs = Date.now() - startedAtRef.current;
      setElapsedMs(nextMs);
      syncHud(stateRef.current, nextMs);
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [paused, state.won, syncHud]);

  // Finalize run on victory
  const handleVictory = useCallback(
    async (wonState: SolitaireState) => {
      if (finishDispatchedRef.current) return;
      finishDispatchedRef.current = true;
      setAutoCompleting(false);
      setSelection(null);
      setActiveHint(null);

      const finalElapsedMs = Math.max(2000, Date.now() - startedAtRef.current);
      setElapsedMs(finalElapsedMs);
      const finalScore = computeFinalVictoryScore(wonState.score, finalElapsedMs, wonState.moves);
      const scoredState: SolitaireState = { ...wonState, score: finalScore };
      setState(scoredState);
      syncHud(scoredState, finalElapsedMs);
      sdk.hud.setPlaying(false);
      sdk.audio.playCue?.('win');
      sdk.haptics.vibrate('success');

      let runResult = null;
      try {
        runResult = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: mode,
          score: finalScore,
          durationMs: finalElapsedMs,
          metadata: {
            won: 1,
            moves: wonState.moves,
            recycles: wonState.recycleCount,
            mode,
            seed: wonState.seed,
          },
        });
      } catch {
        runResult = null;
      }

      sdk.hud.showSummary({
        score: finalScore,
        formattedScore: sdk.format.number(finalScore),
        outcome: 'win',
        isNewBest: runResult?.isNewBest ?? false,
        rank: runResult?.rank ?? null,
        totalPlayers: runResult?.totalPlayers ?? null,
        xpGained: runResult?.xpGained ?? 0,
        unlockedAchievements: runResult?.unlockedAchievements ?? [],
        challengeSeed: wonState.seed,
        runId: runResult?.runId ?? null,
        metrics: [
          { label: t('hud.moves'), value: wonState.moves },
          { label: t('hud.time'), value: formatClock(finalElapsedMs) },
          { label: t('hud.foundations'), value: '52/52' },
        ],
      });
    },
    [mode, sdk, syncHud, t],
  );

  const commitState = useCallback(
    (next: SolitaireState, cue: 'move' | 'score' | 'click' = 'move') => {
      const prev = stateRef.current;
      setHistory((existing) => [...existing, prev]);
      setState(next);
      setSelection(null);
      setActiveHint(null);
      syncHud(next, Date.now() - startedAtRef.current);
      sdk.audio.playCue?.(cue);
      sdk.haptics.vibrate('tap');

      if (next.won) {
        void handleVictory(next);
      }
    },
    [handleVictory, sdk, syncHud],
  );

  const handleUndo = useCallback(() => {
    if (autoCompleting || state.won) return;
    setHistory((existing) => {
      if (existing.length === 0) return existing;
      const previous = existing[existing.length - 1];
      if (!previous) return existing;
      setState(previous);
      setSelection(null);
      setActiveHint(null);
      syncHud(previous, Date.now() - startedAtRef.current);
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
      return existing.slice(0, -1);
    });
  }, [autoCompleting, sdk, state.won, syncHud]);

  const handleStockClick = useCallback(() => {
    if (autoCompleting || state.won) return;
    if (state.stock.length === 0 && state.waste.length === 0) return;
    const next = drawFromStock(state);
    commitState(next, 'click');
  }, [autoCompleting, commitState, state]);

  const handleWasteClick = useCallback(() => {
    if (autoCompleting || state.won || state.waste.length === 0) return;
    const wasteSel: Selection = { zone: 'waste', col: 0, cardIndex: state.waste.length - 1 };

    // Tapping an already-selected waste card triggers smart auto-move!
    if (selection && selection.zone === 'waste') {
      const moved = trySmartMove(state, wasteSel);
      if (moved) {
        commitState(
          moved,
          getFoundationsCount(moved) > getFoundationsCount(state) ? 'score' : 'move',
        );
      } else {
        setSelection(null);
      }
      return;
    }

    setSelection(wasteSel);
    sdk.audio.playCue?.('click');
    sdk.haptics.vibrate('tap');
  }, [autoCompleting, commitState, sdk, selection, state]);

  const handleWasteDoubleClick = useCallback(() => {
    if (autoCompleting || state.won || state.waste.length === 0) return;
    const wasteSel: Selection = { zone: 'waste', col: 0, cardIndex: state.waste.length - 1 };
    const moved = trySmartMove(state, wasteSel);
    if (moved) {
      commitState(
        moved,
        getFoundationsCount(moved) > getFoundationsCount(state) ? 'score' : 'move',
      );
    }
  }, [autoCompleting, commitState, state]);

  const handleFoundationClick = useCallback(
    (foundationIndex: number) => {
      if (autoCompleting || state.won) return;

      if (selection) {
        if (selection.zone === 'foundation' && selection.col === foundationIndex) {
          setSelection(null);
          return;
        }
        const moved = moveSelectionToFoundation(state, selection, foundationIndex);
        if (moved) {
          commitState(moved, 'score');
          return;
        }
      }

      // Allow selecting top card of a foundation to bring back to tableau if needed
      const pile = state.foundations[foundationIndex];
      if (pile && pile.length > 0) {
        setSelection({ zone: 'foundation', col: foundationIndex, cardIndex: pile.length - 1 });
        sdk.audio.playCue?.('click');
      } else {
        setSelection(null);
      }
    },
    [autoCompleting, commitState, sdk, selection, state],
  );

  const handleTableauColumnClick = useCallback(
    (colIndex: number) => {
      if (autoCompleting || state.won) return;
      if (!selection) return;
      const moved = moveSelectionToTableau(state, selection, colIndex);
      if (moved) {
        commitState(moved, 'move');
      } else {
        setSelection(null);
      }
    },
    [autoCompleting, commitState, selection, state],
  );

  const handleTableauCardClick = useCallback(
    (colIndex: number, cardIndex: number) => {
      if (autoCompleting || state.won) return;
      const column = state.tableau[colIndex];
      const clickedCard = column?.[cardIndex];
      if (!column || !clickedCard?.faceUp) return;

      // If something is already selected:
      if (selection) {
        // Clicking the exact same selected card triggers smart move!
        if (
          selection.zone === 'tableau' &&
          selection.col === colIndex &&
          selection.cardIndex === cardIndex
        ) {
          const moved = trySmartMove(state, selection);
          if (moved) {
            commitState(
              moved,
              getFoundationsCount(moved) > getFoundationsCount(state) ? 'score' : 'move',
            );
          } else {
            setSelection(null);
          }
          return;
        }

        // Try placing current selection onto this column
        const moved = moveSelectionToTableau(state, selection, colIndex);
        if (moved) {
          commitState(moved, 'move');
          return;
        }
      }

      // Otherwise select this card (and stack beneath it)
      setSelection({ zone: 'tableau', col: colIndex, cardIndex });
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
    },
    [autoCompleting, commitState, sdk, selection, state],
  );

  const handleTableauCardDoubleClick = useCallback(
    (colIndex: number, cardIndex: number) => {
      if (autoCompleting || state.won) return;
      const column = state.tableau[colIndex];
      const clickedCard = column?.[cardIndex];
      if (!column || !clickedCard?.faceUp) return;
      const sel: Selection = { zone: 'tableau', col: colIndex, cardIndex };
      const moved = trySmartMove(state, sel);
      if (moved) {
        commitState(
          moved,
          getFoundationsCount(moved) > getFoundationsCount(state) ? 'score' : 'move',
        );
      }
    },
    [autoCompleting, commitState, state],
  );

  const handleRequestHint = useCallback((): boolean => {
    if (autoCompleting || stateRef.current.won) return false;
    const suggestion = computeSmartHint(stateRef.current);
    if (!suggestion) {
      sdk.hud.toast(t('hint.noMoves'), 'warning');
      sdk.audio.playCue?.('error');
      return false;
    }
    setSelection(null);
    setActiveHint(suggestion);
    sdk.audio.playCue?.('combo');
    return true;
  }, [autoCompleting, sdk, t]);

  const canApplyHint = useCallback((): boolean => {
    if (autoCompleting || stateRef.current.won) return false;
    return computeSmartHint(stateRef.current) !== null;
  }, [autoCompleting]);

  // Auto-complete runner
  const autoCompleteReady = useMemo(() => canAutoComplete(state), [state]);

  useEffect(() => {
    if (!autoCompleting) return;
    if (state.won || paused) {
      if (state.won) setAutoCompleting(false);
      return;
    }

    const timer = window.setTimeout(() => {
      if (autoCompleteStepsRef.current >= MAX_AUTOCOMPLETE_STEPS) {
        setAutoCompleting(false);
        return;
      }
      const next = stepAutoComplete(stateRef.current);
      if (!next) {
        setAutoCompleting(false);
        return;
      }
      autoCompleteStepsRef.current += 1;
      setState(next);
      setSelection(null);
      setActiveHint(null);
      syncHud(next, Date.now() - startedAtRef.current);
      sdk.audio.playCue?.('score');
      if (next.won) {
        void handleVictory(next);
      }
    }, AUTOCOMPLETE_INTERVAL_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [autoCompleting, handleVictory, paused, sdk, state, syncHud]);

  // Keyboard shortcuts using physical key codes
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (ev.code === 'Escape') {
        if (showRules) {
          setShowRules(false);
        } else {
          setSelection(null);
          setActiveHint(null);
        }
        return;
      }
      if (showRules || paused || autoCompleting || stateRef.current.won) return;

      if (ev.code === 'KeyZ') {
        ev.preventDefault();
        handleUndo();
      } else if (ev.code === 'Space' || ev.code === 'KeyD') {
        ev.preventDefault();
        handleStockClick();
      } else if (ev.code === 'KeyH') {
        ev.preventDefault();
        void hintBudget.requestHint(handleRequestHint, canApplyHint);
      } else if (ev.code === 'KeyA' && canAutoComplete(stateRef.current)) {
        ev.preventDefault();
        autoCompleteStepsRef.current = 0;
        setAutoCompleting(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    autoCompleting,
    canApplyHint,
    handleRequestHint,
    handleStockClick,
    handleUndo,
    hintBudget,
    paused,
    showRules,
  ]);

  // Selected card for subtle destination highlighting
  const selectedLeadCard = useMemo((): Card | null => {
    if (!selection) return null;
    if (selection.zone === 'waste') {
      return state.waste[state.waste.length - 1] ?? null;
    }
    if (selection.zone === 'foundation') {
      const pile = state.foundations[selection.col];
      return pile?.[pile.length - 1] ?? null;
    }
    const col = state.tableau[selection.col];
    return col?.[selection.cardIndex] ?? null;
  }, [selection, state]);

  const isSingleSelectedCard = useMemo(() => {
    if (!selection) return false;
    if (selection.zone === 'waste' || selection.zone === 'foundation') return true;
    const col = state.tableau[selection.col];
    return col !== undefined && selection.cardIndex === col.length - 1;
  }, [selection, state.tableau]);

  // Visible waste fan (up to 3 cards in draw3, 1 card in draw1)
  const visibleWaste = useMemo(() => {
    const count = state.mode === 'draw3' ? 3 : 1;
    return state.waste.slice(-count);
  }, [state.mode, state.waste]);

  const hintMessage = useMemo(() => {
    if (!activeHint) return null;
    return formatHintText(activeHint, t);
  }, [activeHint, t]);

  const stockHintActive =
    isSameHintLocation(activeHint?.source, 'stock') ||
    isSameHintLocation(activeHint?.target, 'stock');
  const wasteHintRole: 'source' | 'target' | null = isSameHintLocation(activeHint?.source, 'waste')
    ? 'source'
    : isSameHintLocation(activeHint?.target, 'waste')
      ? 'target'
      : null;

  return (
    <div className="relative flex min-h-full w-full flex-col overflow-x-hidden bg-gradient-to-b from-emerald-950 via-emerald-900 to-emerald-950 text-emerald-50 select-none">
      {/* Subtle casino felt radial spotlight */}
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 55% at 50% 20%, rgba(16, 185, 129, 0.24), transparent 72%)',
        }}
      />

      <div className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col gap-2.5 px-2 py-2.5 sm:gap-3.5 sm:px-4 sm:py-4">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/20 bg-emerald-950/65 px-2.5 py-2 backdrop-blur-md sm:px-3.5">
          {/* Stats & Mode */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5">
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2 py-1 text-[11px] font-bold tracking-wide text-emerald-200">
              {t(`modes.${mode}`)}
            </span>
            {sdk.env.daily && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2 py-1 text-[11px] font-bold text-amber-200">
                <Crown className="size-3" aria-hidden="true" />
                {t('hud.dailyBadge')}
              </span>
            )}
            <div className="flex items-center gap-2.5 pl-0.5 text-xs font-semibold tabular-nums text-emerald-100/90 sm:gap-3.5 sm:text-sm">
              <span className="inline-flex items-center gap-1" title={t('hud.score')}>
                <Trophy className="size-3.5 text-amber-300" aria-hidden="true" />
                {sdk.format.number(state.score)}
              </span>
              <span className="inline-flex items-center gap-1" title={t('hud.moves')}>
                <Move className="size-3.5 text-emerald-300" aria-hidden="true" />
                {state.moves}
              </span>
              <span className="inline-flex items-center gap-1" title={t('hud.time')}>
                <Clock className="size-3.5 text-emerald-300" aria-hidden="true" />
                {formatClock(elapsedMs)}
              </span>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0 || autoCompleting || state.won}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/25 bg-emerald-900/70 px-2.5 py-1.5 text-xs font-semibold text-emerald-50 transition hover:bg-emerald-800/80 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              title={`${t('actions.undo')} (Z)`}
            >
              <Undo2 className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('actions.undo')}</span>
            </button>

            <HintButton
              budget={hintBudget}
              locale={sdk.env.locale}
              onHint={handleRequestHint}
              canApply={canApplyHint}
              disabled={autoCompleting || state.won}
              label={t('actions.hint')}
              className="!border-amber-400/40 !bg-amber-500/15 !text-amber-100 hover:!bg-amber-500/25"
            />

            <button
              type="button"
              onClick={() => setShowRules(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/25 bg-emerald-900/70 px-2.5 py-1.5 text-xs font-semibold text-emerald-50 transition hover:bg-emerald-800/80 active:scale-95"
              title={t('actions.rules')}
              aria-label={t('actions.rules')}
            >
              <BookOpen className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">{t('actions.rules')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void startNewDeal();
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-emerald-300/35 bg-emerald-500/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-50 transition hover:bg-emerald-500/30 active:scale-95"
              title={t('actions.newDeal')}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t('actions.newDeal')}</span>
            </button>
          </div>
        </div>

        {/* Dynamic Status / Hint / Auto-Complete Banner */}
        {(hintMessage || autoCompleteReady || autoCompleting) && !state.won && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-emerald-950/75 px-3 py-2 text-xs sm:text-sm">
            {hintMessage ? (
              <div className="flex items-center gap-2 font-semibold text-amber-200">
                <Lightbulb className="size-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>{hintMessage}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 font-semibold text-emerald-200">
                <Sparkles className="size-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>{autoCompleting ? t('status.autoCompleting') : t('status.tapTip')}</span>
              </div>
            )}

            {autoCompleteReady && !autoCompleting && (
              <button
                type="button"
                onClick={() => {
                  autoCompleteStepsRef.current = 0;
                  setAutoCompleting(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-emerald-400 px-3 py-1.5 text-xs font-extrabold text-emerald-950 shadow-md transition hover:brightness-105 active:scale-95"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                {t('actions.autoComplete')}
              </button>
            )}
          </div>
        )}

        {/* Top Row: Stock + Waste + Spacer + 4 Suit Foundations (aligned to 7-col grid) */}
        <div className="grid grid-cols-7 items-start gap-1 sm:gap-2">
          {/* Stock Pile */}
          <button
            type="button"
            onClick={handleStockClick}
            disabled={
              autoCompleting || state.won || (state.stock.length === 0 && state.waste.length === 0)
            }
            className="group relative w-full text-left focus:outline-none disabled:cursor-default"
            aria-label={state.stock.length > 0 ? t('hint.drawStock') : t('hint.recycleStock')}
          >
            {state.stock.length > 0 ? (
              <div className="relative">
                <CardBack hintActive={stockHintActive} />
                <span className="absolute right-1 bottom-1 rounded-md bg-emerald-950/85 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-emerald-100 ring-1 ring-emerald-300/30">
                  {state.stock.length}
                </span>
              </div>
            ) : (
              <div
                className={`flex aspect-[5/7] w-full flex-col items-center justify-center gap-1 rounded-lg sm:rounded-xl border-2 border-dashed border-emerald-400/35 bg-emerald-950/35 text-emerald-200/80 transition group-hover:border-emerald-300/60 group-hover:bg-emerald-900/45 ${
                  stockHintActive ? 'ring-2 ring-amber-400 animate-pulse' : ''
                }`}
              >
                <RotateCcw className="size-4 sm:size-5" aria-hidden="true" />
                <span className="text-[9px] sm:text-[11px] font-semibold">
                  {t('status.stockEmpty')}
                </span>
              </div>
            )}
          </button>

          {/* Waste Pile (spans 2 cols visually on draw3 fan, occupies 1 grid cell + overflows safely into empty col 3) */}
          <div className="relative col-span-2">
            {visibleWaste.length === 0 ? (
              <div className="w-[calc((100%-0.25rem)/2)] sm:w-[calc((100%-0.5rem)/2)] aspect-[5/7] rounded-lg sm:rounded-xl border border-emerald-400/20 bg-emerald-950/25" />
            ) : (
              <div className="relative w-[calc((100%-0.25rem)/2)] sm:w-[calc((100%-0.5rem)/2)] aspect-[5/7]">
                {visibleWaste.map((card, offset) => {
                  const isTop = offset === visibleWaste.length - 1;
                  const fanPx = state.mode === 'draw3' ? offset * 14 : 0;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      disabled={!isTop}
                      onClick={isTop ? handleWasteClick : undefined}
                      onDoubleClick={isTop ? handleWasteDoubleClick : undefined}
                      style={{ left: `${fanPx}px`, zIndex: offset + 1 }}
                      className="absolute top-0 w-full text-left focus:outline-none disabled:cursor-default"
                      aria-label={formatCardLabel(card)}
                    >
                      <PlayingCardFace
                        card={card}
                        selected={isTop && selection?.zone === 'waste'}
                        hintRole={isTop ? wasteHintRole : null}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 4 Suit Foundations */}
          {SUIT_ORDER.map((suit, fIdx) => {
            const pile = state.foundations[fIdx] ?? [];
            const topCard = pile[pile.length - 1];
            const isValidDrop =
              selectedLeadCard !== null &&
              isSingleSelectedCard &&
              canPlaceOnFoundation(selectedLeadCard, pile, fIdx);
            const fHintRole: 'source' | 'target' | null = isSameHintLocation(
              activeHint?.source,
              'foundation',
              fIdx,
            )
              ? 'source'
              : isSameHintLocation(activeHint?.target, 'foundation', fIdx)
                ? 'target'
                : null;
            const isRedSuit = getSuitColor(suit) === 'red';

            return (
              <button
                key={suit}
                type="button"
                onClick={() => handleFoundationClick(fIdx)}
                className="relative w-full text-left focus:outline-none"
                aria-label={`${SUIT_SYMBOL[suit]} ${pile.length}/13`}
              >
                {topCard ? (
                  <PlayingCardFace
                    card={topCard}
                    selected={selection?.zone === 'foundation' && selection.col === fIdx}
                    hintRole={fHintRole}
                  />
                ) : (
                  <div
                    className={`flex aspect-[5/7] w-full items-center justify-center rounded-lg sm:rounded-xl border-2 border-dashed transition ${
                      fHintRole === 'target'
                        ? 'border-emerald-300 bg-emerald-500/25 ring-2 ring-emerald-300 animate-pulse'
                        : isValidDrop
                          ? 'border-amber-300/80 bg-amber-400/15'
                          : 'border-emerald-400/30 bg-emerald-950/35 hover:border-emerald-300/50'
                    }`}
                  >
                    <span
                      className={`text-xl sm:text-3xl opacity-45 ${
                        isRedSuit ? 'text-rose-300' : 'text-emerald-200'
                      }`}
                    >
                      {SUIT_SYMBOL[suit]}
                    </span>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* 7 Tableau Columns */}
        <div className="grid flex-1 grid-cols-7 items-start gap-1 pb-24 sm:gap-2 sm:pb-28">
          {COLUMN_SLOTS.map((slotKey, colIdx) => {
            const column = state.tableau[colIdx] ?? [];
            const isEmptyColumnDrop =
              column.length === 0 &&
              selectedLeadCard !== null &&
              canPlaceOnTableau(selectedLeadCard, column);
            const isEmptyColumnHintTarget =
              column.length === 0 && isSameHintLocation(activeHint?.target, 'tableau', colIdx);

            // Compute cumulative vertical offsets (compact for face-down, generous for face-up readability)
            let runningOffsetPx = 0;
            const cardOffsets = column.map((card, idx) => {
              const offset = runningOffsetPx;
              if (idx < column.length - 1) {
                runningOffsetPx += card.faceUp ? 26 : 10;
              }
              return offset;
            });

            return (
              <div key={slotKey} className="relative min-h-[120px] w-full">
                {column.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => handleTableauColumnClick(colIdx)}
                    className={`flex aspect-[5/7] w-full items-center justify-center rounded-lg sm:rounded-xl border-2 border-dashed transition focus:outline-none ${
                      isEmptyColumnHintTarget
                        ? 'border-emerald-300 bg-emerald-500/25 ring-2 ring-emerald-300 animate-pulse'
                        : isEmptyColumnDrop
                          ? 'border-amber-300/80 bg-amber-400/15'
                          : 'border-emerald-400/20 bg-emerald-950/20 hover:border-emerald-300/35'
                    }`}
                    aria-label={`Column ${colIdx + 1}`}
                  >
                    <span className="text-xs font-bold text-emerald-300/35">K</span>
                  </button>
                ) : (
                  <div
                    className="relative w-full"
                    style={{ paddingBottom: `${runningOffsetPx + 115}px` }}
                  >
                    {column.map((card, cardIdx) => {
                      const topPx = cardOffsets[cardIdx] ?? 0;
                      const isSelectedInStack =
                        selection?.zone === 'tableau' &&
                        selection.col === colIdx &&
                        cardIdx >= selection.cardIndex;

                      const isHintSource =
                        activeHint?.source.zone === 'tableau' &&
                        activeHint.source.col === colIdx &&
                        (activeHint.source.cardIndex === undefined ||
                          cardIdx >= activeHint.source.cardIndex);

                      const isHintTarget =
                        activeHint?.target.zone === 'tableau' &&
                        activeHint.target.col === colIdx &&
                        cardIdx === column.length - 1;

                      const cardHintRole: 'source' | 'target' | null = isHintSource
                        ? 'source'
                        : isHintTarget
                          ? 'target'
                          : null;

                      if (!card.faceUp) {
                        return (
                          <div
                            key={card.id}
                            style={{ top: `${topPx}px`, zIndex: cardIdx + 1 }}
                            className="absolute inset-x-0"
                          >
                            <CardBack />
                          </div>
                        );
                      }

                      return (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => handleTableauCardClick(colIdx, cardIdx)}
                          onDoubleClick={() => handleTableauCardDoubleClick(colIdx, cardIdx)}
                          style={{ top: `${topPx}px`, zIndex: cardIdx + 1 }}
                          className="absolute inset-x-0 w-full text-left focus:outline-none"
                          aria-label={formatCardLabel(card)}
                        >
                          <PlayingCardFace
                            card={card}
                            selected={isSelectedInStack}
                            hintRole={cardHintRole}
                            compactTop={cardIdx < column.length - 1}
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer tip */}
        {!state.won && !hintMessage && !autoCompleteReady && (
          <p className="text-center text-[11px] text-emerald-200/65">{t('status.tapTip')}</p>
        )}
      </div>

      {/* Victory Banner Overlay (inline fallback alongside SDK summary) */}
      {state.won && (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto flex w-[calc(100%-2rem)] max-w-md items-center justify-between gap-3 rounded-2xl border border-amber-300/45 bg-emerald-950/95 px-4 py-3 shadow-2xl backdrop-blur-md">
          <div>
            <p className="text-sm font-extrabold text-amber-300">{t('status.victoryTitle')}</p>
            <p className="text-xs text-emerald-100/85">
              {t('status.victorySubtitle', { moves: state.moves, time: formatClock(elapsedMs) })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void startNewDeal();
            }}
            className="shrink-0 rounded-xl bg-emerald-400 px-3.5 py-2 text-xs font-extrabold text-emerald-950 transition hover:bg-emerald-300 active:scale-95"
          >
            {t('actions.playAgain')}
          </button>
        </div>
      )}

      {/* Rules Modal */}
      {showRules && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="solitaire-rules-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-emerald-400/30 bg-emerald-950 p-5 text-emerald-50 shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="solitaire-rules-title" className="text-base font-extrabold text-emerald-100">
                {t('rules.title')}
              </h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-lg p-1 text-emerald-200/80 transition hover:bg-emerald-900 hover:text-white"
                aria-label={t('actions.close')}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-emerald-100/90 sm:text-sm">
              <li>• {t('rules.point1')}</li>
              <li>• {t('rules.point2')}</li>
              <li>• {t('rules.point3')}</li>
              <li>• {t('rules.point4')}</li>
              <li>• {t('rules.point5')}</li>
            </ul>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-extrabold text-emerald-950 transition hover:bg-emerald-300 active:scale-95"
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
