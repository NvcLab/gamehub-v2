import {
  BookOpen,
  Check,
  Clock,
  Crosshair,
  Crown,
  Eye,
  EyeOff,
  HelpCircle,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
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
  SPY_CATEGORIES,
  type SpyCategoryId,
  type SpyCategoryOption,
} from './packs';

export interface SpyRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready: boolean;
  readonly connected: boolean;
}

export interface SpyRoomMeta {
  readonly code: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly min_players?: number;
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: readonly SpyRoomSeat[];
  readonly spectator_count: number;
  readonly rematch_votes: readonly number[];
}

export interface SpyCandidateDto {
  readonly id: string;
  readonly title_en: string;
  readonly title_ru: string;
}

export interface SpySecretDto {
  readonly id: string;
  readonly title_en: string;
  readonly title_ru: string;
  readonly hint_en: string;
  readonly hint_ru: string;
}

export interface SpyRoomState {
  readonly phase: 'waiting' | 'discussion' | 'voting' | 'finished';
  readonly round_number: number;
  readonly config: {
    readonly category: SpyCategoryOption;
    readonly spy_count: number;
    readonly round_minutes: number;
  };
  readonly player_count: number;
  readonly your_seat: number | null;
  readonly role: 'spy' | 'civilian' | 'spectator' | null;
  readonly is_spy: boolean;
  readonly fellow_spies?: readonly number[];
  readonly spy_count?: number;
  readonly active_category?: {
    readonly id: SpyCategoryId;
    readonly title_en: string;
    readonly title_ru: string;
  };
  readonly secret: SpySecretDto | null;
  readonly candidates?: readonly SpyCandidateDto[];
  readonly starter_seat?: number | null;
  readonly round_started_at?: string | null;
  readonly round_minutes?: number;
  readonly vote_caller?: number | null;
  readonly voted_seats?: readonly number[];
  readonly your_vote?: number | null;
  readonly spies?: readonly number[];
  readonly winner_side?: 'civilians' | 'spies' | null;
  readonly end_reason?:
    | 'spy_caught'
    | 'civilian_voted_out'
    | 'vote_tied'
    | 'spy_guessed_secret'
    | 'spy_wrong_guess'
    | null;
  readonly accused_seat?: number | null;
  readonly vote_tally?: readonly { readonly seat: number; readonly votes: number }[];
  readonly spy_guess?: {
    readonly spy_seat: number;
    readonly guessed_id: string;
    readonly guessed_en: string;
    readonly guessed_ru: string;
    readonly correct: boolean;
  } | null;
}

export interface SpyRoomGameProps {
  readonly room: SpyRoomMeta;
  readonly state: SpyRoomState;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart: () => void;
  readonly onRematch: () => void;
}

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SpyRoomGame({
  room,
  state,
  locale,
  onAction,
  onStart,
  onRematch,
}: SpyRoomGameProps) {
  const isRu = locale === 'ru';
  const copy = isRu ? ruLocale : enLocale;

  const [cardHidden, setCardHidden] = useState(true);
  const [crossedIds, setCrossedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [guessModalOpen, setGuessModalOpen] = useState(false);
  const [guessQuery, setGuessQuery] = useState('');
  const [guessSelectedId, setGuessSelectedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isHost = room.your_seat === 0;
  const minPlayers = room.min_players ?? 3;
  const hostName = room.seats[0]?.display_name ?? 'Host';

  // Reset local checklist & shoulder-surf cover on each new round.
  useEffect(() => {
    void state.round_number;
    setCardHidden(true);
    setCrossedIds(new Set());
    setGuessModalOpen(false);
    setGuessQuery('');
    setGuessSelectedId(null);
  }, [state.round_number]);

  // Live countdown ticker synced to server `round_started_at`.
  useEffect(() => {
    if (state.phase !== 'discussion' && state.phase !== 'voting') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [state.phase]);

  const secondsLeft = useMemo(() => {
    const mins = state.round_minutes ?? state.config.round_minutes;
    const total = mins * 60;
    if (!state.round_started_at) return total;
    const started = Date.parse(state.round_started_at);
    if (Number.isNaN(started)) return total;
    const elapsed = Math.floor((nowMs - started) / 1000);
    return Math.max(0, total - Math.max(0, elapsed));
  }, [state.round_started_at, state.round_minutes, state.config.round_minutes, nowMs]);

  const seatName = (seat: number | null | undefined): string => {
    if (seat === null || seat === undefined) return '—';
    return room.seats.find((s) => s.seat === seat)?.display_name ?? `#${seat + 1}`;
  };

  const activeCategoryMeta = useMemo(
    () =>
      getCategoryMeta(
        state.active_category?.id ??
          (state.config.category === 'all' ? 'locations' : state.config.category),
      ),
    [state.active_category?.id, state.config.category],
  );

  const candidates = state.candidates ?? [];
  const filteredCandidates = useMemo(() => {
    const q = guessQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) => c.title_en.toLowerCase().includes(q) || c.title_ru.toLowerCase().includes(q),
    );
  }, [candidates, guessQuery]);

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

  const maxSpiesAllowed = Math.max(1, Math.min(3, Math.floor(Math.max(3, room.seats.length) / 3)));

  return (
    <div className="space-y-4 overflow-x-hidden">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-500/25 bg-card/90 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-500">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-foreground">{copy.title}</h2>
            <p className="text-xs text-muted-foreground">
              {state.phase === 'waiting'
                ? copy.room.waitingTitle
                : `${isRu ? (state.active_category?.title_ru ?? activeCategoryMeta.titleRu) : (state.active_category?.title_en ?? activeCategoryMeta.titleEn)} · #${state.round_number}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(state.phase === 'discussion' || state.phase === 'voting') && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 font-mono text-sm font-extrabold ${
                secondsLeft <= 30
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-500'
                  : 'border-border/80 bg-background text-foreground'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {formatTimer(secondsLeft)}
            </div>
          )}
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-violet-500/50 hover:text-violet-500"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {copy.setup.rulesButton}
          </button>
        </div>
      </div>

      {/* WAITING LOBBY & HOST SETUP */}
      {state.phase === 'waiting' && (
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-foreground">{copy.room.waitingTitle}</h3>
            <p className="text-xs text-muted-foreground">
              {formatSpyTemplate(copy.room.waitingHint, {
                min: minPlayers,
                max: room.max_players,
              })}
            </p>
          </div>

          {/* Connected Players */}
          <div className="flex flex-wrap gap-2">
            {room.seats.map((seat) => (
              <div
                key={seat.seat}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 py-1.5 text-xs font-semibold text-foreground"
              >
                {seat.seat === 0 && <Crown className="h-3.5 w-3.5 text-amber-500" />}
                <span>{seat.display_name}</span>
                {seat.seat === room.your_seat && (
                  <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-500">
                    {isRu ? 'Вы' : 'You'}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Host Configuration Panel */}
          <div className="space-y-3 rounded-xl border border-border/70 bg-background/60 p-3.5">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {copy.room.hostSettings}
            </p>

            {/* Category */}
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {copy.setup.categoryLabel}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onAction({ type: 'configure', category: 'all' })}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    state.config.category === 'all'
                      ? 'border-violet-500 bg-violet-600 text-white'
                      : 'border-border/80 bg-card text-foreground'
                  } disabled:cursor-default disabled:opacity-80`}
                >
                  {copy.room.categoryAll}
                </button>
                {SPY_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => onAction({ type: 'configure', category: cat.id })}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                      state.config.category === cat.id
                        ? 'border-violet-500 bg-violet-600 text-white'
                        : 'border-border/80 bg-card text-foreground'
                    } disabled:cursor-default disabled:opacity-80`}
                  >
                    {isRu ? cat.titleRu : cat.titleEn}
                  </button>
                ))}
              </div>
            </div>

            {/* Spy count & timer */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {copy.setup.spyCountLabel}
                </span>
                <div className="flex gap-1.5">
                  {[1, 2, 3].map((count) => (
                    <button
                      key={count}
                      type="button"
                      disabled={!isHost || count > maxSpiesAllowed}
                      onClick={() => onAction({ type: 'configure', spy_count: count })}
                      className={`flex-1 rounded-lg border py-1 text-xs font-bold transition ${
                        state.config.spy_count === count
                          ? 'border-violet-500 bg-violet-600 text-white'
                          : 'border-border/80 bg-card text-foreground'
                      } disabled:opacity-45`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {copy.setup.timerLabel}
                </span>
                <div className="flex gap-1.5">
                  {[3, 5, 6, 8, 10].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onAction({ type: 'configure', round_minutes: mins })}
                      className={`flex-1 rounded-lg border py-1 text-xs font-bold transition ${
                        state.config.round_minutes === mins
                          ? 'border-violet-500 bg-violet-600 text-white'
                          : 'border-border/80 bg-card text-foreground'
                      } disabled:opacity-60`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {isHost ? (
            <button
              type="button"
              disabled={room.seats.length < minPlayers}
              onClick={onStart}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-45"
            >
              <Play className="h-4 w-4" />
              {copy.room.startMatch} ({room.seats.length}/{minPlayers}+)
            </button>
          ) : (
            <p className="rounded-xl border border-border/60 bg-background/60 px-3 py-2.5 text-center text-xs font-medium text-muted-foreground">
              {formatSpyTemplate(copy.room.onlyHostStarts, { name: hostName })}
            </p>
          )}
        </div>
      )}

      {/* ACTIVE PLAY: SECRET CARD (TAP-TO-HIDE SHOULDER-SURF PROTECTION) */}
      {(state.phase === 'discussion' || state.phase === 'voting') && (
        <div className="space-y-4">
          {state.role === 'spectator' ? (
            <div className="rounded-2xl border border-border/70 bg-card p-4 text-center text-xs text-muted-foreground">
              {copy.discussion.spectatorNotice}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCardHidden((h) => !h)}
              className={`w-full rounded-2xl border p-4 text-left transition ${
                cardHidden
                  ? 'border-dashed border-violet-500/45 bg-violet-500/5 hover:bg-violet-500/10'
                  : state.is_spy
                    ? 'border-rose-500/40 bg-rose-500/10'
                    : 'border-emerald-500/40 bg-emerald-500/10'
              }`}
            >
              {cardHidden ? (
                <div className="flex items-center justify-between gap-3 py-2">
                  <div className="flex items-center gap-3">
                    <Eye className="h-5 w-5 text-violet-500" />
                    <div>
                      <p className="text-sm font-bold text-foreground">
                        {copy.discussion.tapToPeek}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {copy.discussion.hiddenPrompt}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide ${
                        state.is_spy
                          ? 'text-rose-600 dark:text-rose-300'
                          : 'text-emerald-600 dark:text-emerald-300'
                      }`}
                    >
                      {state.is_spy ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {state.is_spy ? copy.pass.spyTitle : copy.pass.civilianTitle}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                      <EyeOff className="h-3.5 w-3.5" />
                      {copy.discussion.tapToHide}
                    </span>
                  </div>

                  {state.is_spy ? (
                    <div className="space-y-1.5">
                      <p className="text-xs text-foreground/90">{copy.pass.spySubtitle}</p>
                      {state.fellow_spies && state.fellow_spies.length > 0 && (
                        <p className="text-xs font-semibold text-rose-500">
                          {formatSpyTemplate(copy.pass.fellowSpies, {
                            names: state.fellow_spies.map((s) => seatName(s)).join(', '),
                          })}
                        </p>
                      )}
                    </div>
                  ) : (
                    state.secret && (
                      <div className="space-y-1.5">
                        <p className="text-2xl font-black text-foreground">
                          {isRu ? state.secret.title_ru : state.secret.title_en}
                        </p>
                        <p className="rounded-xl bg-background/75 px-3 py-1.5 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {copy.pass.hintLabel}:{' '}
                          </span>
                          {isRu ? state.secret.hint_ru : state.secret.hint_en}
                        </p>
                      </div>
                    )
                  )}
                </div>
              )}
            </button>
          )}

          {/* DISCUSSION CONTROLS */}
          {state.phase === 'discussion' && (
            <div className="space-y-3 rounded-2xl border border-border/70 bg-card p-4">
              {state.starter_seat !== null && state.starter_seat !== undefined && (
                <p className="text-xs font-semibold text-violet-600 dark:text-violet-300">
                  {formatSpyTemplate(copy.discussion.startsFirst, {
                    name: seatName(state.starter_seat),
                  })}
                </p>
              )}
              {state.role !== 'spectator' && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => onAction({ type: 'start_vote' })}
                    className="flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-violet-500"
                  >
                    <Vote className="h-4 w-4" />
                    {copy.discussion.callVote}
                  </button>
                  {state.is_spy && (
                    <button
                      type="button"
                      onClick={() => setGuessModalOpen(true)}
                      className="flex items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm font-bold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
                    >
                      <Crosshair className="h-4 w-4" />
                      {copy.discussion.spyGuess}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* VOTING PANEL */}
          {state.phase === 'voting' && (
            <div className="space-y-3 rounded-2xl border border-violet-500/35 bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-foreground">{copy.voting.heading}</h3>
                  {state.vote_caller !== null && state.vote_caller !== undefined && (
                    <p className="text-xs text-muted-foreground">
                      {formatSpyTemplate(copy.voting.calledBy, {
                        name: seatName(state.vote_caller),
                      })}
                    </p>
                  )}
                </div>
                <span className="rounded-lg bg-violet-500/15 px-2.5 py-1 text-xs font-bold text-violet-600 dark:text-violet-300">
                  {formatSpyTemplate(copy.voting.votedCount, {
                    voted: state.voted_seats?.length ?? 0,
                    total: state.player_count,
                  })}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {room.seats.map((seat) => {
                  const isSelf = seat.seat === room.your_seat;
                  const isSelected = state.your_vote === seat.seat;
                  const hasVoted = state.voted_seats?.includes(seat.seat) ?? false;
                  return (
                    <button
                      key={seat.seat}
                      type="button"
                      disabled={isSelf || state.role === 'spectator'}
                      onClick={() => onAction({ type: 'vote', target_seat: seat.seat })}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${
                        isSelected
                          ? 'border-violet-500 bg-violet-600/15 text-violet-700 dark:text-violet-200'
                          : 'border-border/80 bg-background text-foreground hover:border-violet-500/40'
                      } disabled:opacity-50`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-muted-foreground" />
                        {seat.display_name}
                        {isSelf && (
                          <span className="text-[10px] text-muted-foreground">
                            ({isRu ? 'Вы' : 'You'})
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1">
                        {hasVoted && <Check className="h-3.5 w-3.5 text-emerald-500" />}
                        {isSelected && (
                          <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] text-white">
                            {isRu ? 'Голос' : 'Vote'}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {state.is_spy && (
                <button
                  type="button"
                  onClick={() => setGuessModalOpen(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  {copy.discussion.spyGuess}
                </button>
              )}
            </div>
          )}

          {/* INTERACTIVE CANDIDATE CHECKLIST */}
          {candidates.length > 0 && (
            <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
                  {formatSpyTemplate(copy.discussion.candidatesTitle, {
                    category: isRu
                      ? (state.active_category?.title_ru ?? activeCategoryMeta.titleRu)
                      : (state.active_category?.title_en ?? activeCategoryMeta.titleEn),
                    count: candidates.length,
                  })}
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  {copy.discussion.candidatesHint}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {candidates.map((entry) => {
                  const crossed = crossedIds.has(entry.id);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => handleToggleCross(entry.id)}
                      className={`rounded-xl border px-2.5 py-1.5 text-left text-xs font-medium transition ${
                        crossed
                          ? 'border-border/40 bg-muted/40 text-muted-foreground line-through opacity-60'
                          : 'border-border/70 bg-background text-foreground hover:border-violet-500/40'
                      }`}
                    >
                      {isRu ? entry.title_ru : entry.title_en}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* FINISHED RESULTS */}
      {state.phase === 'finished' && (
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-5">
          <div
            className={`rounded-2xl border p-4 text-center ${
              state.winner_side === 'civilians'
                ? 'border-emerald-500/40 bg-emerald-500/10'
                : 'border-rose-500/40 bg-rose-500/10'
            }`}
          >
            <Trophy
              className={`mx-auto mb-2 h-8 w-8 ${
                state.winner_side === 'civilians' ? 'text-emerald-500' : 'text-rose-500'
              }`}
            />
            <h3 className="text-xl font-black text-foreground">
              {state.winner_side === 'civilians'
                ? copy.results.civiliansWin
                : copy.results.spiesWin}
            </h3>
            <p className="mt-1 text-xs font-medium text-muted-foreground">
              {state.end_reason === 'spy_caught' && copy.results.reasonSpyCaught}
              {state.end_reason === 'civilian_voted_out' && copy.results.reasonCivilianOut}
              {state.end_reason === 'vote_tied' && copy.results.reasonVoteTied}
              {state.end_reason === 'spy_guessed_secret' && copy.results.reasonSpyGuessed}
              {state.end_reason === 'spy_wrong_guess' && copy.results.reasonSpyWrongGuess}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {state.secret && (
              <div className="rounded-xl border border-border/70 bg-background/70 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {copy.results.secretWas}
                </p>
                <p className="mt-1 text-lg font-extrabold text-foreground">
                  {isRu ? state.secret.title_ru : state.secret.title_en}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {isRu ? state.secret.hint_ru : state.secret.hint_en}
                </p>
              </div>
            )}

            <div className="rounded-xl border border-border/70 bg-background/70 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {(state.spies?.length ?? 0) > 1
                  ? copy.results.spiesWerePlural
                  : copy.results.spiesWere}
              </p>
              <p className="mt-1 text-lg font-extrabold text-rose-500">
                {(state.spies ?? []).map((s) => seatName(s)).join(', ')}
              </p>
              {state.accused_seat !== null && state.accused_seat !== undefined && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatSpyTemplate(copy.results.accusedWas, {
                    name: seatName(state.accused_seat),
                  })}
                </p>
              )}
              {state.spy_guess && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatSpyTemplate(copy.results.guessedWas, {
                    name: seatName(state.spy_guess.spy_seat),
                    guess: isRu ? state.spy_guess.guessed_ru : state.spy_guess.guessed_en,
                  })}
                </p>
              )}
            </div>
          </div>

          {state.vote_tally && state.vote_tally.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-background/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {copy.results.voteBreakdown}
              </p>
              <div className="space-y-1">
                {state.vote_tally.map((row) => (
                  <div
                    key={row.seat}
                    className="flex items-center justify-between text-xs text-foreground"
                  >
                    <span className="font-medium">{seatName(row.seat)}</span>
                    <span className="font-bold text-violet-500">
                      {formatSpyTemplate(copy.results.votesCount, { count: row.votes })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {room.your_seat !== null && (
            <button
              type="button"
              onClick={onRematch}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-violet-500"
            >
              <RotateCcw className="h-4 w-4" />
              {room.rematch_votes.length > 0
                ? formatSpyTemplate(copy.results.rematchVotes, {
                    voted: room.rematch_votes.length,
                    total: room.seats.length,
                  })
                : copy.results.playAgain}
            </button>
          )}
        </div>
      )}

      {/* SPY FINAL GUESS MODAL */}
      {guessModalOpen && state.is_spy && (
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

            <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              {filteredCandidates.map((entry) => {
                const selected = guessSelectedId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setGuessSelectedId(entry.id)}
                    className={`rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition ${
                      selected
                        ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                        : 'border-border/70 bg-background text-foreground hover:border-violet-500/40'
                    }`}
                  >
                    {isRu ? entry.title_ru : entry.title_en}
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={!guessSelectedId}
                onClick={() => {
                  if (!guessSelectedId) return;
                  onAction({ type: 'spy_guess', secret_id: guessSelectedId });
                  setGuessModalOpen(false);
                }}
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

      {/* RULES & TIPS MODAL */}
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
