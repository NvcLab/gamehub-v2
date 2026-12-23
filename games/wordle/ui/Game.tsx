import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  BookOpen,
  Check,
  CornerDownLeft,
  Delete,
  Globe,
  RotateCcw,
  Share2,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enCopy from '../locales/en.json';
import ruCopy from '../locales/ru.json';
import {
  getDailyWordIndex,
  isValidGuess,
  normalizeWordleInput,
  pickSeededWord,
  type WordleLang,
} from './words.js';

type TileMark = 'exact' | 'present' | 'absent' | 'empty';

const WORD_LENGTH = 5;
const MAX_ATTEMPTS = 6;

const RU_KEYBOARD_ROWS: readonly (readonly string[])[] = [
  ['Й', 'Ц', 'У', 'К', 'Е', 'Н', 'Г', 'Ш', 'Щ', 'З', 'Х', 'Ъ'],
  ['Ф', 'Ы', 'В', 'А', 'П', 'Р', 'О', 'Л', 'Д', 'Ж', 'Э'],
  ['ENTER', 'Я', 'Ч', 'С', 'М', 'И', 'Т', 'Ь', 'Б', 'Ю', 'BACKSPACE'],
];

const EN_KEYBOARD_ROWS: readonly (readonly string[])[] = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACKSPACE'],
];

const CODE_TO_EN: Readonly<Record<string, string>> = {
  KeyA: 'A',
  KeyB: 'B',
  KeyC: 'C',
  KeyD: 'D',
  KeyE: 'E',
  KeyF: 'F',
  KeyG: 'G',
  KeyH: 'H',
  KeyI: 'I',
  KeyJ: 'J',
  KeyK: 'K',
  KeyL: 'L',
  KeyM: 'M',
  KeyN: 'N',
  KeyO: 'O',
  KeyP: 'P',
  KeyQ: 'Q',
  KeyR: 'R',
  KeyS: 'S',
  KeyT: 'T',
  KeyU: 'U',
  KeyV: 'V',
  KeyW: 'W',
  KeyX: 'X',
  KeyY: 'Y',
  KeyZ: 'Z',
};

const CODE_TO_RU: Readonly<Record<string, string>> = {
  KeyQ: 'Й',
  KeyW: 'Ц',
  KeyE: 'У',
  KeyR: 'К',
  KeyT: 'Е',
  KeyY: 'Н',
  KeyU: 'Г',
  KeyI: 'Ш',
  KeyO: 'Щ',
  KeyP: 'З',
  BracketLeft: 'Х',
  BracketRight: 'Ъ',
  KeyA: 'Ф',
  KeyS: 'Ы',
  KeyD: 'В',
  KeyF: 'А',
  KeyG: 'П',
  KeyH: 'Р',
  KeyJ: 'О',
  KeyK: 'Л',
  KeyL: 'Д',
  Semicolon: 'Ж',
  Quote: 'Э',
  KeyZ: 'Я',
  KeyX: 'Ч',
  KeyC: 'С',
  KeyV: 'М',
  KeyB: 'И',
  KeyN: 'Т',
  KeyM: 'Ь',
  Comma: 'Б',
  Period: 'Ю',
  Backquote: 'Е',
};

const MARK_PRIORITY: Readonly<Record<TileMark, number>> = {
  empty: 0,
  absent: 1,
  present: 2,
  exact: 3,
};

function evaluateGuess(guess: string, target: string): readonly TileMark[] {
  const result: TileMark[] = ['absent', 'absent', 'absent', 'absent', 'absent'];
  const remaining: Record<string, number> = {};

  for (let i = 0; i < WORD_LENGTH; i += 1) {
    const g = guess[i];
    const t = target[i];
    if (g && t && g === t) {
      result[i] = 'exact';
    } else if (t) {
      remaining[t] = (remaining[t] ?? 0) + 1;
    }
  }

  for (let i = 0; i < WORD_LENGTH; i += 1) {
    if (result[i] === 'exact') continue;
    const g = guess[i];
    if (g && (remaining[g] ?? 0) > 0) {
      result[i] = 'present';
      remaining[g] = (remaining[g] ?? 1) - 1;
    }
  }

  return result;
}

function formatTpl(template: string, params: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{{${k}}}`, String(v));
  }
  return out;
}

export default function WordleGame({ sdk }: GameComponentProps) {
  const copy = sdk.env.locale === 'ru' ? ruCopy : enCopy;
  const isEndless = sdk.modeId === 'endless';
  const dailyMeta = useMemo(() => getDailyWordIndex(), []);

  const [wordLang, setWordLang] = useState<WordleLang>(sdk.env.locale === 'ru' ? 'ru' : 'en');
  const [roundNonce, setRoundNonce] = useState(0);
  const [targetWord, setTargetWord] = useState<string>(() =>
    pickSeededWord(
      sdk.env.locale === 'ru' ? 'ru' : 'en',
      isEndless ? `endless-${Date.now()}` : `daily-${dailyMeta.dateKey}`,
    ),
  );

  const [guesses, setGuesses] = useState<readonly string[]>([]);
  const [currentGuess, setCurrentGuess] = useState('');
  const [roundStatus, setRoundStatus] = useState<'playing' | 'won' | 'lost'>('playing');
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [solvedCount, setSolvedCount] = useState(0);
  const [shakeRow, setShakeRow] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  // Smart hint state: revealed exact positions & eliminated absent keyboard letters
  const [hintRevealedPositions, setHintRevealedPositions] = useState<
    Readonly<Record<number, string>>
  >({});
  const [hintEliminatedLetters, setHintEliminatedLetters] = useState<readonly string[]>([]);
  const [hintBanner, setHintBanner] = useState<string | null>(null);

  const hintBudget = useHintBudget(sdk, { free: 1, rewarded: 2, placement: 'wordle_hint' });
  const runIdRef = useRef<string | null>(null);
  const runGenRef = useRef<number>(0);
  const startedAtRef = useRef<number>(Date.now());
  const submittedRef = useRef(false);

  const initRound = useCallback(
    (lang: WordleLang, endless: boolean, nonce: number, keepStreak: boolean) => {
      runGenRef.current += 1;
      const gen = runGenRef.current;
      const seed = endless
        ? `endless-${Date.now()}-${nonce}`
        : (sdk.env.challenge?.seed ?? `daily-${dailyMeta.dateKey}`);
      const nextWord = pickSeededWord(lang, seed);
      setTargetWord(nextWord);
      setGuesses([]);
      setCurrentGuess('');
      setRoundStatus('playing');
      setHintRevealedPositions({});
      setHintEliminatedLetters([]);
      setHintBanner(null);
      setCopiedShare(false);
      hintBudget.reset();

      if (!keepStreak) {
        setScore(0);
        setStreak(0);
        setSolvedCount(0);
        startedAtRef.current = Date.now();
        submittedRef.current = false;
        void sdk.runs
          .start(endless ? 'endless' : 'daily')
          .then((res) => {
            if (runGenRef.current !== gen) return;
            runIdRef.current = res.runToken;
            if (!endless && res.seed) {
              setTargetWord(pickSeededWord(lang, res.seed));
            }
          })
          .catch(() => {
            if (runGenRef.current !== gen) return;
            runIdRef.current = null;
          });
      }
    },
    [dailyMeta.dateKey, hintBudget.reset, sdk],
  );

  useEffect(() => {
    initRound(wordLang, isEndless, roundNonce, false);
  }, [initRound, isEndless, wordLang, roundNonce]);

  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const unsubPause = sdk.hud.onPauseChange(setPaused);
    const unsubRestart = sdk.hud.onRestart(() => {
      setRoundNonce((n) => n + 1);
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk.hud]);

  useEffect(() => {
    sdk.hud.setScore(score);
    sdk.hud.setMetrics([
      { label: copy.hud.attempts, value: `${guesses.length}/${MAX_ATTEMPTS}` },
      { label: copy.hud.streak, value: streak },
      { label: copy.hud.solved, value: solvedCount },
      { label: copy.hud.language, value: wordLang.toUpperCase() },
    ]);
  }, [copy.hud, guesses.length, score, sdk.hud, solvedCount, streak, wordLang]);

  const evaluatedRows = useMemo(
    () => guesses.map((g) => evaluateGuess(g, targetWord)),
    [guesses, targetWord],
  );

  const keyMarks = useMemo(() => {
    const map: Record<string, TileMark> = {};
    for (const letter of hintEliminatedLetters) {
      map[letter] = 'absent';
    }
    for (let r = 0; r < guesses.length; r += 1) {
      const word = guesses[r];
      const marks = evaluatedRows[r];
      if (!word || !marks) continue;
      for (let i = 0; i < WORD_LENGTH; i += 1) {
        const ch = word[i];
        const mk = marks[i];
        if (!ch || !mk) continue;
        const prev = map[ch] ?? 'empty';
        if (MARK_PRIORITY[mk] > MARK_PRIORITY[prev]) {
          map[ch] = mk;
        }
      }
    }
    return map;
  }, [evaluatedRows, guesses, hintEliminatedLetters]);

  const submitFinalRun = useCallback(
    async (finalScore: number, finalSolved: number, finalStreak: number) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      const durationMs = Math.max(1000, Date.now() - startedAtRef.current);

      try {
        if (runIdRef.current) {
          const result = await sdk.runs.finish({
            runToken: runIdRef.current,
            modeId: isEndless ? 'endless' : 'daily',
            score: finalScore,
            durationMs,
            metadata: {
              solved: finalSolved,
              streak: finalStreak,
              lang: wordLang,
              mode: isEndless ? 'endless' : 'daily',
            },
          });
          if (result) {
            sdk.hud.showSummary({
              score: finalScore,
              formattedScore: finalScore.toLocaleString(),
              isNewBest: result.isNewBest,
              outcome: finalSolved > 0 ? 'win' : 'loss',
              rank: result.rank,
              totalPlayers: result.totalPlayers,
              xpGained: result.xpGained,
              unlockedAchievements: result.unlockedAchievements,
              runId: result.runId,
              metrics: [
                { label: copy.hud.solved, value: finalSolved },
                { label: copy.hud.streak, value: finalStreak },
              ],
            });
            return;
          }
        }
      } catch {
        // fallback summary
      }
      sdk.hud.showSummary({
        score: finalScore,
        formattedScore: finalScore.toLocaleString(),
        isNewBest: false,
        outcome: finalSolved > 0 ? 'win' : 'loss',
        metrics: [
          { label: copy.hud.solved, value: finalSolved },
          { label: copy.hud.streak, value: finalStreak },
        ],
      });
    },
    [copy.hud.solved, copy.hud.streak, isEndless, sdk, wordLang],
  );

  const triggerShake = useCallback(() => {
    setShakeRow(true);
    sdk.audio.playCue?.('error');
    sdk.haptics.vibrate('error');
    window.setTimeout(() => setShakeRow(false), 380);
  }, [sdk]);

  const handleSubmitGuess = useCallback(() => {
    if (roundStatus !== 'playing') return;
    const normalized = normalizeWordleInput(currentGuess, wordLang);
    if (normalized.length < WORD_LENGTH) {
      triggerShake();
      sdk.hud.toast(copy.status.notEnoughLetters, 'warning');
      return;
    }
    if (!isValidGuess(normalized, wordLang)) {
      triggerShake();
      sdk.hud.toast(copy.status.notInWordList, 'warning');
      return;
    }

    const nextGuesses = [...guesses, normalized];
    setGuesses(nextGuesses);
    setCurrentGuess('');

    if (normalized === targetWord) {
      const attemptNum = nextGuesses.length;
      const attemptBonus = (MAX_ATTEMPTS + 1 - attemptNum) * 200;
      const nextStreak = streak + 1;
      const nextSolved = solvedCount + 1;
      const gained = attemptBonus + nextStreak * 100;
      const nextScore = Math.min(50000, score + gained);

      setScore(nextScore);
      setStreak(nextStreak);
      setSolvedCount(nextSolved);
      setRoundStatus('won');
      sdk.audio.playCue?.('win');
      sdk.haptics.vibrate('success');
      sdk.hud.toast(
        formatTpl(copy.status.wonBody, {
          word: targetWord,
          attempts: attemptNum,
          points: gained,
        }),
        'success',
      );

      if (!isEndless) {
        void submitFinalRun(nextScore, nextSolved, nextStreak);
      }
    } else if (nextGuesses.length >= MAX_ATTEMPTS) {
      setRoundStatus('lost');
      sdk.audio.playCue?.('game_over');
      sdk.haptics.vibrate('error');
      void submitFinalRun(score, solvedCount, streak);
    } else {
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
    }
  }, [
    copy.status,
    currentGuess,
    guesses,
    isEndless,
    roundStatus,
    score,
    sdk,
    solvedCount,
    streak,
    submitFinalRun,
    targetWord,
    triggerShake,
    wordLang,
  ]);

  const handleLetterInput = useCallback(
    (letter: string) => {
      if (roundStatus !== 'playing') return;
      if (letter === 'ENTER') {
        handleSubmitGuess();
        return;
      }
      if (letter === 'BACKSPACE') {
        setCurrentGuess((prev) => prev.slice(0, -1));
        sdk.audio.playCue?.('click');
        return;
      }
      setCurrentGuess((prev) => {
        if (prev.length >= WORD_LENGTH) return prev;
        return prev + letter;
      });
      sdk.audio.playCue?.('click');
      sdk.haptics.vibrate('tap');
    },
    [handleSubmitGuess, roundStatus, sdk],
  );

  // Physical keyboard support strictly using KeyboardEvent.code
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Escape') {
        setShowRules(false);
        return;
      }
      if (showRules || paused || roundStatus !== 'playing') return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        handleSubmitGuess();
        return;
      }
      if (e.code === 'Backspace') {
        e.preventDefault();
        handleLetterInput('BACKSPACE');
        return;
      }
      const mapped = wordLang === 'ru' ? CODE_TO_RU[e.code] : CODE_TO_EN[e.code];
      if (mapped) {
        e.preventDefault();
        handleLetterInput(mapped);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleLetterInput, handleSubmitGuess, paused, roundStatus, showRules, wordLang]);

  const handleApplyHint = useCallback((): boolean => {
    if (roundStatus !== 'playing') return false;

    // Collect positions already proven exact either by guesses or previous hints
    const knownExact = new Set<number>(Object.keys(hintRevealedPositions).map((k) => Number(k)));
    for (let r = 0; r < evaluatedRows.length; r += 1) {
      const marks = evaluatedRows[r];
      if (!marks) continue;
      for (let i = 0; i < WORD_LENGTH; i += 1) {
        if (marks[i] === 'exact') knownExact.add(i);
      }
    }

    const unknownPositions: number[] = [];
    for (let i = 0; i < WORD_LENGTH; i += 1) {
      if (!knownExact.has(i)) unknownPositions.push(i);
    }

    if (unknownPositions.length > 1) {
      const pos = unknownPositions[0];
      if (pos !== undefined) {
        const ch = targetWord[pos];
        if (ch) {
          setHintRevealedPositions((prev) => ({ ...prev, [pos]: ch }));
          setHintBanner(formatTpl(copy.status.hintRevealed, { letter: ch, pos: pos + 1 }));
          sdk.audio.playCue?.('score');
          return true;
        }
      }
    }

    // If 4+ positions are already known, eliminate 4 unused absent letters from the keyboard
    const alphabet =
      wordLang === 'ru'
        ? RU_KEYBOARD_ROWS.flat().filter((k) => k.length === 1)
        : EN_KEYBOARD_ROWS.flat().filter((k) => k.length === 1);
    const candidates = alphabet.filter(
      (ch) => !targetWord.includes(ch) && keyMarks[ch] !== 'absent',
    );
    if (candidates.length > 0) {
      const picked = candidates.slice(0, 4);
      setHintEliminatedLetters((prev) => [...prev, ...picked]);
      setHintBanner(formatTpl(copy.status.hintEliminated, { letters: picked.join(', ') }));
      sdk.audio.playCue?.('score');
      return true;
    }

    sdk.hud.toast(copy.status.hintNoneLeft, 'info');
    return false;
  }, [
    copy.status.hintEliminated,
    copy.status.hintNoneLeft,
    copy.status.hintRevealed,
    evaluatedRows,
    hintRevealedPositions,
    keyMarks,
    roundStatus,
    sdk,
    targetWord,
    wordLang,
  ]);

  const handleShare = useCallback(async () => {
    const emojiGrid = evaluatedRows
      .map((row) => row.map((m) => (m === 'exact' ? '🟩' : m === 'present' ? '🟨' : '⬛')).join(''))
      .join('\n');
    const header = isEndless
      ? `${copy.title} (${wordLang.toUpperCase()}) · ${guesses.length}/6`
      : `${copy.title} #${dailyMeta.dayNumber} (${wordLang.toUpperCase()}) · ${guesses.length}/6`;
    try {
      await navigator.clipboard.writeText(`${header}\n${emojiGrid}`);
      setCopiedShare(true);
      sdk.hud.toast(copy.actions.copied, 'success');
      window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // clipboard unavailable
    }
  }, [
    copy.actions.copied,
    copy.title,
    dailyMeta.dayNumber,
    evaluatedRows,
    guesses.length,
    isEndless,
    sdk.hud,
    wordLang,
  ]);

  const keyboardRows = wordLang === 'ru' ? RU_KEYBOARD_ROWS : EN_KEYBOARD_ROWS;
  const rowSlots = [0, 1, 2, 3, 4, 5] as const;
  const colSlots = [0, 1, 2, 3, 4] as const;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-between gap-3 px-2 py-3 select-none sm:px-4">
      {/* Top Toolbar */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/90 px-3 py-2 shadow-sm">
        <div className="flex items-center gap-1.5">
          <span className="rounded-lg bg-emerald-500/12 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            {isEndless
              ? formatTpl(copy.status.endlessTag, { streak })
              : formatTpl(copy.status.dailyTag, { day: dailyMeta.dayNumber })}
          </span>

          <button
            type="button"
            aria-label={copy.accessibility.langSwitch}
            onClick={() => setWordLang((prev) => (prev === 'ru' ? 'en' : 'ru'))}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-2.5 py-1 text-xs font-bold text-foreground transition hover:bg-muted"
          >
            <Globe className="size-3.5 text-emerald-500" aria-hidden="true" />
            <span>{wordLang.toUpperCase()}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            onHint={handleApplyHint}
            canApply={() => roundStatus === 'playing'}
            disabled={roundStatus !== 'playing'}
            label={copy.actions.hint}
          />
          <button
            type="button"
            onClick={() => setShowRules(true)}
            aria-label={copy.actions.rules}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setRoundNonce((n) => n + 1)}
            aria-label={copy.actions.newGame}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Smart Hint Banner */}
      {hintBanner ? (
        <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          <span className="flex items-center gap-1.5">
            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
            {hintBanner}
          </span>
          <button
            type="button"
            onClick={() => setHintBanner(null)}
            aria-label={copy.actions.close}
            className="rounded-md p-0.5 hover:bg-emerald-500/20"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* 6x5 Wordle Grid */}
      <section
        aria-label={copy.accessibility.boardLabel}
        className="grid w-full max-w-[340px] grid-rows-6 gap-1.5 sm:max-w-[370px] sm:gap-2"
      >
        {rowSlots.map((r) => {
          const submittedWord = guesses[r];
          const isActiveRow = r === guesses.length && roundStatus === 'playing';
          const marks = evaluatedRows[r];

          return (
            <div
              key={`row-${r}`}
              className={`grid grid-cols-5 gap-1.5 sm:gap-2 ${
                isActiveRow && shakeRow ? 'animate-pulse' : ''
              }`}
            >
              {colSlots.map((c) => {
                const ch = submittedWord
                  ? (submittedWord[c] ?? '')
                  : isActiveRow
                    ? (currentGuess[c] ?? '')
                    : '';
                const mark: TileMark = marks?.[c] ?? 'empty';
                const ghostHint = isActiveRow && !ch ? hintRevealedPositions[c] : undefined;

                let tileStyle = 'border-border/80 bg-card text-foreground';
                if (mark === 'exact') {
                  tileStyle = 'border-emerald-500 bg-emerald-600 text-white shadow-sm';
                } else if (mark === 'present') {
                  tileStyle = 'border-amber-500 bg-amber-500 text-white shadow-sm';
                } else if (mark === 'absent') {
                  tileStyle = 'border-slate-500/40 bg-slate-600/80 text-white/95';
                } else if (ch) {
                  tileStyle = 'border-foreground/50 bg-card text-foreground scale-[1.02]';
                } else if (ghostHint) {
                  tileStyle = 'border-emerald-500/60 bg-emerald-500/10 text-emerald-500/70';
                }

                return (
                  <div
                    key={`cell-${r}-${c}`}
                    className={`flex aspect-square items-center justify-center rounded-xl border-2 text-2xl font-black uppercase transition-all duration-200 sm:text-3xl ${tileStyle}`}
                  >
                    {ch || ghostHint || ''}
                  </div>
                );
              })}
            </div>
          );
        })}
      </section>

      {/* Round Result Card */}
      {roundStatus !== 'playing' ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/80 bg-card px-4 py-3 shadow-sm">
          <div className="flex items-center gap-2.5">
            <Trophy
              className={`size-5 shrink-0 ${roundStatus === 'won' ? 'text-amber-500' : 'text-muted-foreground'}`}
              aria-hidden="true"
            />
            <div>
              <p className="text-sm font-bold text-foreground">
                {roundStatus === 'won' ? copy.status.wonTitle : copy.status.lostTitle}
              </p>
              <p className="text-xs text-muted-foreground">
                {roundStatus === 'won'
                  ? formatTpl(copy.status.wonBody, {
                      word: targetWord,
                      attempts: guesses.length,
                      points: score,
                    })
                  : formatTpl(copy.status.lostBody, { word: targetWord })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
            >
              {copiedShare ? (
                <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
              ) : (
                <Share2 className="size-3.5" aria-hidden="true" />
              )}
              <span>{copy.actions.share}</span>
            </button>

            {isEndless && roundStatus === 'won' ? (
              <>
                <button
                  type="button"
                  onClick={() => initRound(wordLang, true, roundNonce + 1, true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  <span>{copy.actions.nextWord}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void submitFinalRun(score, solvedCount, streak)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <span>{copy.actions.finishRun}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setRoundNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{copy.actions.newGame}</span>
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* On-Screen Keyboard */}
      <section
        aria-label={copy.accessibility.keyboardLabel}
        className="flex w-full flex-col gap-1.5 pb-1"
      >
        {keyboardRows.map((row) => (
          <div key={row.join('-')} className="flex w-full justify-center gap-1">
            {row.map((key) => {
              const isAction = key === 'ENTER' || key === 'BACKSPACE';
              const mark = isAction ? 'empty' : (keyMarks[key] ?? 'empty');

              let keyStyle = 'bg-muted/90 text-foreground hover:bg-muted border-border/60';
              if (key === 'ENTER') {
                keyStyle = 'bg-emerald-600 text-white hover:bg-emerald-500 border-emerald-500';
              } else if (mark === 'exact') {
                keyStyle = 'bg-emerald-600 text-white border-emerald-500';
              } else if (mark === 'present') {
                keyStyle = 'bg-amber-500 text-white border-amber-500';
              } else if (mark === 'absent') {
                keyStyle = 'bg-slate-700/75 text-white/55 border-slate-600/40';
              }

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleLetterInput(key)}
                  aria-label={
                    key === 'ENTER'
                      ? copy.actions.enter
                      : key === 'BACKSPACE'
                        ? copy.actions.backspace
                        : key
                  }
                  className={`flex h-11 items-center justify-center rounded-lg border font-bold transition active:scale-95 ${
                    isAction
                      ? 'min-w-[42px] px-2 text-xs sm:min-w-[54px]'
                      : 'min-w-0 flex-1 text-xs sm:text-sm'
                  } ${keyStyle}`}
                >
                  {key === 'ENTER' ? (
                    <CornerDownLeft className="size-4" aria-hidden="true" />
                  ) : key === 'BACKSPACE' ? (
                    <Delete className="size-4" aria-hidden="true" />
                  ) : (
                    key
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </section>

      {/* Rules Modal */}
      {showRules ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.rules.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRules(false);
          }}
          onKeyDown={(e) => {
            if (e.code === 'Escape') setShowRules(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">{copy.rules.title}</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={copy.actions.close}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{copy.rules.intro}</p>
            <ul className="space-y-2 text-xs text-foreground">
              <li className="flex items-center gap-2">
                <span className="size-4 shrink-0 rounded bg-emerald-600" />
                <span>{copy.rules.exact}</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-4 shrink-0 rounded bg-amber-500" />
                <span>{copy.rules.present}</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-4 shrink-0 rounded bg-slate-600" />
                <span>{copy.rules.absent}</span>
              </li>
            </ul>
            <p className="text-xs text-muted-foreground">{copy.rules.keyboardNote}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
