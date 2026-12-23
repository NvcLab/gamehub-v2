import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  BookOpen,
  Check,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  HelpCircle,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Vote,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import {
  formatSpyTemplate,
  getCategoryMeta,
  getEntriesForCategory,
  SPY_CATEGORIES,
  type SpyCategoryId,
  type SpyCategoryOption,
  type SpyPackEntry,
} from './packs';

type LocalPhase = 'setup' | 'pass' | 'discussion' | 'voting' | 'finished';

interface LocalRound {
  readonly category: SpyCategoryId;
  readonly secret: SpyPackEntry;
  readonly spyIndices: readonly number[];
  readonly starterIndex: number;
  readonly totalSeconds: number;
}

interface LocalResult {
  readonly winner: 'civilians' | 'spies';
  readonly reason: 'spy_caught' | 'civilian_voted_out' | 'spy_guessed' | 'spy_wrong_guess';
  readonly accusedIndex: number | null;
  readonly guessInfo: {
    readonly spyIndex: number;
    readonly guessedEntry: SpyPackEntry;
  } | null;
}

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;

function randomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return (arr[0] ?? 0) % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function normalizeInitialCategory(modeId: string): SpyCategoryOption {
  if (
    modeId === 'locations' ||
    modeId === 'items' ||
    modeId === 'characters' ||
    modeId === 'professions' ||
    modeId === 'worlds'
  ) {
    return modeId;
  }
  return 'all';
}

export default function SpyGame({ sdk }: GameComponentProps) {
  const isRu = sdk.env.locale === 'ru';
  const copy = isRu ? ruLocale : enLocale;

  const [phase, setPhase] = useState<LocalPhase>('setup');
  const [players, setPlayers] = useState<string[]>(() => [
    formatSpyTemplate(copy.setup.playerPlaceholder, { index: 1 }),
    formatSpyTemplate(copy.setup.playerPlaceholder, { index: 2 }),
    formatSpyTemplate(copy.setup.playerPlaceholder, { index: 3 }),
    formatSpyTemplate(copy.setup.playerPlaceholder, { index: 4 }),
  ]);
  const [categoryOption, setCategoryOption] = useState<SpyCategoryOption>(() =>
    normalizeInitialCategory(sdk.modeId),
  );
  const [spyCount, setSpyCount] = useState(1);
  const [roundMinutes, setRoundMinutes] = useState(6);

  const [round, setRound] = useState<LocalRound | null>(null);
  const [passIndex, setPassIndex] = useState(0);
  const [cardRevealed, setCardRevealed] = useState(false);

  const [secondsLeft, setSecondsLeft] = useState(360);
  const [timerPaused, setTimerPaused] = useState(false);
  const [crossedIds, setCrossedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedVoteIndex, setSelectedVoteIndex] = useState<number | null>(null);
  const [result, setResult] = useState<LocalResult | null>(null);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [guessModalOpen, setGuessModalOpen] = useState(false);
  const [guessQuery, setGuessQuery] = useState('');
  const [guessSpyIndex, setGuessSpyIndex] = useState(0);
  const [guessEntryId, setGuessEntryId] = useState<string | null>(null);

  const cleanPlayers = useMemo(
    () =>
      players.map((name, idx) => {
        const trimmed = name.trim();
        return trimmed.length > 0
          ? trimmed
          : formatSpyTemplate(copy.setup.playerPlaceholder, { index: idx + 1 });
      }),
    [players, copy.setup.playerPlaceholder],
  );

  const maxSpiesForCount = Math.max(1, Math.min(3, Math.floor(cleanPlayers.length / 3)));
  const effectiveSpyCount = Math.min(spyCount, maxSpiesForCount);

  useEffect(() => {
    sdk.hud.setPlaying(phase === 'pass' || phase === 'discussion' || phase === 'voting');
  }, [phase, sdk]);

  useEffect(() => {
    if (phase !== 'discussion' || timerPaused) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase, timerPaused]);

  const activeCategoryMeta = useMemo(
    () =>
      getCategoryMeta(round?.category ?? (categoryOption === 'all' ? 'locations' : categoryOption)),
    [round?.category, categoryOption],
  );

  const activeCandidates = useMemo(
    () => (round ? getEntriesForCategory(round.category) : []),
    [round],
  );

  const filteredGuessCandidates = useMemo(() => {
    const q = guessQuery.trim().toLowerCase();
    if (!q) return activeCandidates;
    return activeCandidates.filter(
      (entry) => entry.titleEn.toLowerCase().includes(q) || entry.titleRu.toLowerCase().includes(q),
    );
  }, [activeCandidates, guessQuery]);

  const startNewRound = () => {
    if (cleanPlayers.length < MIN_PLAYERS) return;
    const chosenCategory: SpyCategoryId =
      categoryOption === 'all'
        ? (SPY_CATEGORIES[randomInt(SPY_CATEGORIES.length)]?.id ?? 'locations')
        : categoryOption;
    const pool = getEntriesForCategory(chosenCategory);
    const secret = pool[randomInt(pool.length)] ?? pool[0];
    if (!secret) return;

    const indices = cleanPlayers.map((_, idx) => idx);
    for (let i = indices.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      const tmp = indices[i];
      indices[i] = indices[j] ?? i;
      indices[j] = tmp ?? j;
    }
    const spyIndices = indices.slice(0, effectiveSpyCount).sort((a, b) => a - b);
    const starterIndex = randomInt(cleanPlayers.length);

    setRound({
      category: chosenCategory,
      secret,
      spyIndices,
      starterIndex,
      totalSeconds: roundMinutes * 60,
    });
    setPassIndex(0);
    setCardRevealed(false);
    setSecondsLeft(roundMinutes * 60);
    setTimerPaused(false);
    setCrossedIds(new Set());
    setSelectedVoteIndex(null);
    setResult(null);
    setGuessModalOpen(false);
    setGuessQuery('');
    setGuessEntryId(null);
    setGuessSpyIndex(0);
    setPhase('pass');
    sdk.haptics.vibrate('tap');
  };

  const handleNextPass = () => {
    setCardRevealed(false);
    if (passIndex + 1 < cleanPlayers.length) {
      setPassIndex((prev) => prev + 1);
    } else {
      setPhase('discussion');
    }
    sdk.haptics.vibrate('tap');
  };

  const handleToggleCross = (id: string) => {
    setCrossedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleConfirmVote = () => {
    if (!round || selectedVoteIndex === null) return;
    const caught = round.spyIndices.includes(selectedVoteIndex);
    setResult({
      winner: caught ? 'civilians' : 'spies',
      reason: caught ? 'spy_caught' : 'civilian_voted_out',
      accusedIndex: selectedVoteIndex,
      guessInfo: null,
    });
    setPhase('finished');
    sdk.haptics.vibrate(caught ? 'success' : 'error');
  };

  const handleSubmitSpyGuess = () => {
    if (!round || !guessEntryId) return;
    const guessedEntry = activeCandidates.find((entry) => entry.id === guessEntryId);
    if (!guessedEntry) return;
    const isCorrect = guessedEntry.id === round.secret.id;
    setResult({
      winner: isCorrect ? 'spies' : 'civilians',
      reason: isCorrect ? 'spy_guessed' : 'spy_wrong_guess',
      accusedIndex: null,
      guessInfo: {
        spyIndex: guessSpyIndex,
        guessedEntry,
      },
    });
    setGuessModalOpen(false);
    setPhase('finished');
    sdk.haptics.vibrate(isCorrect ? 'success' : 'error');
  };

  const currentPassIsSpy = round ? round.spyIndices.includes(passIndex) : false;
  const currentPassFellowSpies = useMemo(() => {
    if (!round || !currentPassIsSpy) return [];
    return round.spyIndices
      .filter((idx) => idx !== passIndex)
      .map((idx) => cleanPlayers[idx] ?? '');
  }, [round, currentPassIsSpy, passIndex, cleanPlayers]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 overflow-x-hidden px-2 py-3 sm:px-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-500/25 bg-card/90 px-4 py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-500">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-foreground">{copy.title}</h1>
            <p className="text-xs text-muted-foreground">
              {phase === 'setup'
                ? copy.setup.heading
                : `${isRu ? activeCategoryMeta.titleRu : activeCategoryMeta.titleEn} · ${cleanPlayers.length}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setRulesOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background/80 px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-violet-500/50 hover:text-violet-500"
        >
          <BookOpen className="h-3.5 w-3.5" />
          {copy.setup.rulesButton}
        </button>
      </div>

      {/* SETUP PHASE */}
      {phase === 'setup' && (
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
          <p className="text-sm text-muted-foreground">{copy.setup.subheading}</p>

          {/* Players List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Users className="h-3.5 w-3.5 text-violet-500" />
                {formatSpyTemplate(copy.setup.playersLabel, { count: players.length })}
              </span>
              <button
                type="button"
                disabled={players.length >= MAX_PLAYERS}
                onClick={() =>
                  setPlayers((prev) =>
                    prev.length >= MAX_PLAYERS
                      ? prev
                      : [
                          ...prev,
                          formatSpyTemplate(copy.setup.playerPlaceholder, {
                            index: prev.length + 1,
                          }),
                        ],
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-violet-600/15 px-2.5 py-1 text-xs font-semibold text-violet-600 transition hover:bg-violet-600/25 disabled:opacity-40 dark:text-violet-300"
              >
                <Plus className="h-3.5 w-3.5" />
                {copy.setup.addPlayer}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {Array.from({ length: players.length }, (_, i) => i).map((slot) => {
                const name = players[slot] ?? '';
                return (
                  <div key={`player-slot-${slot + 1}`} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={name}
                      maxLength={24}
                      onChange={(ev) => {
                        const val = ev.target.value;
                        setPlayers((prev) => prev.map((item, i) => (i === slot ? val : item)));
                      }}
                      placeholder={formatSpyTemplate(copy.setup.playerPlaceholder, {
                        index: slot + 1,
                      })}
                      className="w-full rounded-xl border border-border/80 bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:border-violet-500"
                    />
                    {players.length > MIN_PLAYERS && (
                      <button
                        type="button"
                        aria-label={copy.setup.removePlayer}
                        onClick={() => setPlayers((prev) => prev.filter((_, i) => i !== slot))}
                        className="rounded-xl border border-border/70 p-2 text-muted-foreground transition hover:border-rose-500/40 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Category Picker */}
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {copy.setup.categoryLabel}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCategoryOption('all')}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  categoryOption === 'all'
                    ? 'border-violet-500 bg-violet-600 text-white shadow-sm'
                    : 'border-border/80 bg-background text-foreground hover:border-violet-500/40'
                }`}
              >
                {copy.modes.mixed}
              </button>
              {SPY_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryOption(cat.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    categoryOption === cat.id
                      ? 'border-violet-500 bg-violet-600 text-white shadow-sm'
                      : 'border-border/80 bg-background text-foreground hover:border-violet-500/40'
                  }`}
                >
                  {isRu ? cat.titleRu : cat.titleEn}
                </button>
              ))}
            </div>
          </div>

          {/* Spy Count & Timer */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-background/60 p-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.setup.spyCountLabel}
              </span>
              <div className="flex gap-2">
                {[1, 2, 3].map((count) => {
                  const disabled = count > maxSpiesForCount;
                  return (
                    <button
                      key={count}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSpyCount(count)}
                      className={`flex-1 rounded-lg border py-1.5 text-sm font-bold transition ${
                        effectiveSpyCount === count
                          ? 'border-violet-500 bg-violet-600 text-white'
                          : 'border-border/80 bg-card text-foreground hover:border-violet-500/40'
                      } disabled:opacity-35`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-border/70 bg-background/60 p-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.setup.timerLabel}
              </span>
              <div className="flex gap-2">
                {[3, 5, 6, 8, 10].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setRoundMinutes(mins)}
                    className={`flex-1 rounded-lg border py-1.5 text-xs font-bold transition ${
                      roundMinutes === mins
                        ? 'border-violet-500 bg-violet-600 text-white'
                        : 'border-border/80 bg-card text-foreground hover:border-violet-500/40'
                    }`}
                  >
                    {formatSpyTemplate(copy.setup.minutesShort, { count: mins })}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {cleanPlayers.length < MIN_PLAYERS && (
            <p className="text-xs font-medium text-amber-500">{copy.setup.needMorePlayers}</p>
          )}

          <button
            type="button"
            disabled={cleanPlayers.length < MIN_PLAYERS}
            onClick={startNewRound}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-45"
          >
            <Sparkles className="h-4 w-4" />
            {copy.setup.startRound}
          </button>
        </div>
      )}

      {/* PASS-AND-REVEAL PHASE */}
      {phase === 'pass' && round && (
        <div className="space-y-4 rounded-2xl border border-violet-500/30 bg-card p-5 text-center shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/10 px-3 py-1 text-xs font-semibold text-violet-600 dark:text-violet-300">
            {formatSpyTemplate(copy.pass.progress, {
              current: passIndex + 1,
              total: cleanPlayers.length,
            })}
          </div>

          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">
              {copy.pass.handTo}
            </p>
            <h2 className="text-2xl font-extrabold text-foreground">{cleanPlayers[passIndex]}</h2>
          </div>

          {!cardRevealed ? (
            <button
              type="button"
              onClick={() => {
                setCardRevealed(true);
                sdk.haptics.vibrate('tap');
              }}
              className="mx-auto flex w-full max-w-sm flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-violet-500/50 bg-violet-500/5 px-6 py-10 transition hover:bg-violet-500/10"
            >
              <Eye className="h-9 w-9 text-violet-500" />
              <span className="text-base font-bold text-foreground">{copy.pass.tapToReveal}</span>
              <span className="text-xs text-muted-foreground">{copy.pass.keepHidden}</span>
            </button>
          ) : (
            <div
              className={`mx-auto w-full max-w-sm space-y-3 rounded-2xl border p-5 text-left ${
                currentPassIsSpy
                  ? 'border-rose-500/40 bg-rose-500/10'
                  : 'border-emerald-500/40 bg-emerald-500/10'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 text-sm font-extrabold uppercase tracking-wide ${
                    currentPassIsSpy
                      ? 'text-rose-600 dark:text-rose-300'
                      : 'text-emerald-600 dark:text-emerald-300'
                  }`}
                >
                  {currentPassIsSpy ? (
                    <ShieldAlert className="h-4 w-4" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {currentPassIsSpy ? copy.pass.spyTitle : copy.pass.civilianTitle}
                </span>
                <span className="rounded-lg bg-background/80 px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  {formatSpyTemplate(copy.pass.categoryBadge, {
                    category: isRu ? activeCategoryMeta.titleRu : activeCategoryMeta.titleEn,
                  })}
                </span>
              </div>

              {currentPassIsSpy ? (
                <div className="space-y-2">
                  <p className="text-sm text-foreground/90">{copy.pass.spySubtitle}</p>
                  {currentPassFellowSpies.length > 0 && (
                    <p className="rounded-lg bg-background/70 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-300">
                      {formatSpyTemplate(copy.pass.fellowSpies, {
                        names: currentPassFellowSpies.join(', '),
                      })}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-2xl font-black text-foreground">
                    {isRu ? round.secret.titleRu : round.secret.titleEn}
                  </p>
                  <p className="rounded-xl bg-background/75 px-3 py-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{copy.pass.hintLabel}: </span>
                    {isRu ? round.secret.hintRu : round.secret.hintEn}
                  </p>
                </div>
              )}
            </div>
          )}

          {cardRevealed && (
            <button
              type="button"
              onClick={handleNextPass}
              className="mx-auto inline-flex w-full max-w-sm items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-violet-500"
            >
              <EyeOff className="h-4 w-4" />
              {passIndex + 1 < cleanPlayers.length ? copy.pass.hideAndNext : copy.pass.hideAndStart}
            </button>
          )}
        </div>
      )}

      {/* DISCUSSION PHASE */}
      {phase === 'discussion' && round && (
        <div className="space-y-4">
          <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground">{copy.discussion.heading}</h2>
                <p className="text-xs font-medium text-violet-600 dark:text-violet-300">
                  {formatSpyTemplate(copy.discussion.startsFirst, {
                    name: cleanPlayers[round.starterIndex] ?? '',
                  })}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-lg font-extrabold ${
                    secondsLeft <= 30
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                      : 'border-border/80 bg-background text-foreground'
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  {formatTimer(secondsLeft)}
                </div>
                <button
                  type="button"
                  onClick={() => setTimerPaused((p) => !p)}
                  aria-label={timerPaused ? copy.discussion.resume : copy.discussion.pause}
                  className="rounded-xl border border-border/80 bg-background p-2 text-foreground transition hover:border-violet-500/50"
                >
                  {timerPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedVoteIndex(null);
                  setPhase('voting');
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-violet-500"
              >
                <Vote className="h-4 w-4" />
                {copy.discussion.callVote}
              </button>
              <button
                type="button"
                onClick={() => setGuessModalOpen(true)}
                className="flex items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm font-bold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
              >
                <Crosshair className="h-4 w-4" />
                {copy.discussion.spyGuess}
              </button>
            </div>
          </div>

          {/* Interactive Candidate Checklist */}
          <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-4">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {formatSpyTemplate(copy.discussion.candidatesTitle, {
                  category: isRu ? activeCategoryMeta.titleRu : activeCategoryMeta.titleEn,
                  count: activeCandidates.length,
                })}
              </h3>
              <p className="text-xs text-muted-foreground">{copy.discussion.candidatesHint}</p>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {activeCandidates.map((entry) => {
                const crossed = crossedIds.has(entry.id);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => handleToggleCross(entry.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition ${
                      crossed
                        ? 'border-border/40 bg-muted/40 text-muted-foreground line-through opacity-60'
                        : 'border-border/70 bg-background text-foreground hover:border-violet-500/40'
                    }`}
                  >
                    {isRu ? entry.titleRu : entry.titleEn}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VOTING PHASE */}
      {phase === 'voting' && round && (
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-foreground">{copy.voting.heading}</h2>
            <p className="text-xs text-muted-foreground">{copy.voting.localHint}</p>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {Array.from({ length: cleanPlayers.length }, (_, i) => i).map((slot) => {
              const name = cleanPlayers[slot] ?? '';
              const selected = selectedVoteIndex === slot;
              return (
                <button
                  key={`vote-${slot + 1}`}
                  type="button"
                  onClick={() => setSelectedVoteIndex(slot)}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-3 text-left text-sm font-semibold transition ${
                    selected
                      ? 'border-violet-500 bg-violet-600/15 text-violet-700 dark:text-violet-200'
                      : 'border-border/80 bg-background text-foreground hover:border-violet-500/40'
                  }`}
                >
                  <span>{name}</span>
                  {selected && <Check className="h-4 w-4 text-violet-500" />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={selectedVoteIndex === null}
              onClick={handleConfirmVote}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-violet-500 disabled:opacity-45"
            >
              <Vote className="h-4 w-4" />
              {copy.voting.confirmEliminate}
            </button>
            <button
              type="button"
              onClick={() => setPhase('discussion')}
              className="rounded-xl border border-border/80 px-4 py-3 text-sm font-semibold text-foreground hover:bg-muted/50"
            >
              {copy.guess.cancel}
            </button>
          </div>
        </div>
      )}

      {/* FINISHED PHASE */}
      {phase === 'finished' && round && result && (
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-5">
          <div
            className={`rounded-2xl border p-4 text-center ${
              result.winner === 'civilians'
                ? 'border-emerald-500/40 bg-emerald-500/10'
                : 'border-rose-500/40 bg-rose-500/10'
            }`}
          >
            <Trophy
              className={`mx-auto mb-2 h-8 w-8 ${
                result.winner === 'civilians' ? 'text-emerald-500' : 'text-rose-500'
              }`}
            />
            <h2 className="text-xl font-black text-foreground">
              {result.winner === 'civilians' ? copy.results.civiliansWin : copy.results.spiesWin}
            </h2>
            <p className="mt-1 text-xs font-medium text-muted-foreground">
              {result.reason === 'spy_caught' && copy.results.reasonSpyCaught}
              {result.reason === 'civilian_voted_out' && copy.results.reasonCivilianOut}
              {result.reason === 'spy_guessed' && copy.results.reasonSpyGuessed}
              {result.reason === 'spy_wrong_guess' && copy.results.reasonSpyWrongGuess}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border/70 bg-background/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.results.secretWas}
              </p>
              <p className="mt-1 text-lg font-extrabold text-foreground">
                {isRu ? round.secret.titleRu : round.secret.titleEn}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {isRu ? round.secret.hintRu : round.secret.hintEn}
              </p>
            </div>

            <div className="rounded-xl border border-border/70 bg-background/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {round.spyIndices.length > 1
                  ? copy.results.spiesWerePlural
                  : copy.results.spiesWere}
              </p>
              <p className="mt-1 text-lg font-extrabold text-rose-500">
                {round.spyIndices.map((idx) => cleanPlayers[idx]).join(', ')}
              </p>
              {result.accusedIndex !== null && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatSpyTemplate(copy.results.accusedWas, {
                    name: cleanPlayers[result.accusedIndex] ?? '',
                  })}
                </p>
              )}
              {result.guessInfo && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatSpyTemplate(copy.results.guessedWas, {
                    name: cleanPlayers[result.guessInfo.spyIndex] ?? '',
                    guess: isRu
                      ? result.guessInfo.guessedEntry.titleRu
                      : result.guessInfo.guessedEntry.titleEn,
                  })}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={startNewRound}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-violet-500"
            >
              <RotateCcw className="h-4 w-4" />
              {copy.results.playAgain}
            </button>
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="rounded-xl border border-border/80 px-4 py-3 text-sm font-semibold text-foreground hover:bg-muted/50"
            >
              {copy.results.backToSetup}
            </button>
          </div>
        </div>
      )}

      {/* SPY FINAL GUESS MODAL */}
      {guessModalOpen && round && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-foreground">{copy.guess.title}</h3>
                <p className="text-xs text-muted-foreground">{copy.guess.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setGuessModalOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                {copy.guess.selectSpy}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: cleanPlayers.length }, (_, i) => i).map((slot) => {
                  const name = cleanPlayers[slot] ?? '';
                  return (
                    <button
                      key={`claim-${slot + 1}`}
                      type="button"
                      onClick={() => setGuessSpyIndex(slot)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                        guessSpyIndex === slot
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-border/80 bg-background text-foreground'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={guessQuery}
                onChange={(ev) => setGuessQuery(ev.target.value)}
                placeholder={copy.guess.searchPlaceholder}
                className="w-full rounded-xl border border-border/80 bg-background py-2 pr-3 pl-9 text-sm text-foreground outline-none focus:border-violet-500"
              />
            </div>

            <div className="grid max-h-60 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              {filteredGuessCandidates.map((entry) => {
                const selected = guessEntryId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setGuessEntryId(entry.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition ${
                      selected
                        ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                        : 'border-border/70 bg-background text-foreground hover:border-violet-500/40'
                    }`}
                  >
                    {isRu ? entry.titleRu : entry.titleEn}
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={!guessEntryId}
                onClick={handleSubmitSpyGuess}
                className="flex-1 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-rose-500 disabled:opacity-45"
              >
                {copy.guess.submit}
              </button>
              <button
                type="button"
                onClick={() => setGuessModalOpen(false)}
                className="rounded-xl border border-border/80 px-4 py-2.5 text-sm font-semibold text-foreground"
              >
                {copy.guess.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RULES & QUESTION TIPS MODAL */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="max-h-[85vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-foreground">
                <HelpCircle className="h-4 w-4 text-violet-500" />
                {copy.rules.title}
              </h3>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed text-muted-foreground">
              <div className="rounded-xl border border-border/70 bg-background/70 p-3">
                <p className="font-bold text-foreground">{copy.rules.step1Title}</p>
                <p className="mt-0.5">{copy.rules.step1Body}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-background/70 p-3">
                <p className="font-bold text-foreground">{copy.rules.step2Title}</p>
                <p className="mt-0.5">{copy.rules.step2Body}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-background/70 p-3">
                <p className="font-bold text-foreground">{copy.rules.step3Title}</p>
                <p className="mt-0.5">{copy.rules.step3Body}</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-violet-500">
                {copy.rules.tipsHeading} (
                {isRu ? activeCategoryMeta.titleRu : activeCategoryMeta.titleEn})
              </p>
              <ul className="space-y-1.5 text-xs text-foreground/90">
                {(isRu ? activeCategoryMeta.tipsRu : activeCategoryMeta.tipsEn).map((tip) => (
                  <li
                    key={tip}
                    className="rounded-lg border border-border/60 bg-background/60 px-3 py-1.5"
                  >
                    “{tip}”
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => setRulesOpen(false)}
              className="w-full rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-violet-500"
            >
              {copy.rules.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
