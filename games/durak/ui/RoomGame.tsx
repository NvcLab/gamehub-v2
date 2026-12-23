import {
  ArrowRightLeft,
  BookOpen,
  Check,
  Hand,
  Play,
  RotateCcw,
  Shield,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import {
  CardBack,
  canCardBeat,
  DeckAndTrump,
  type DurakCard,
  type DurakModeId,
  DurakRulesModal,
  type DurakSuit,
  type DurakTablePair,
  formatDurakTemplate,
  getDurakCopy,
  PlayingCard,
} from './cards';

export interface DurakRoomPlayerSummary {
  readonly seat: number;
  readonly name: string;
  readonly card_count: number;
  readonly is_out: boolean;
  readonly finish_rank: number | null;
  readonly passed: boolean;
}

export interface DurakRoomState {
  readonly mode: DurakModeId;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly trump_suit: DurakSuit;
  readonly trump_card: DurakCard | null;
  readonly deck_count: number;
  readonly discard_count: number;
  readonly attacker_seat: number;
  readonly defender_seat: number;
  readonly bout_number: number;
  readonly bout_max_pairs: number;
  readonly table: readonly DurakTablePair[];
  readonly players: readonly DurakRoomPlayerSummary[];
  readonly your_seat: number | null;
  readonly your_hand: readonly DurakCard[];
  readonly finished_order: readonly number[];
  readonly winner_seat: number | null;
  readonly loser_seat: number | null;
  readonly last_event: string | null;
}

export interface DurakRoomSnapshot {
  readonly code: string;
  readonly mode_id: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: ReadonlyArray<{
    readonly seat: number;
    readonly display_name: string;
    readonly connected: boolean;
  }>;
  readonly rematch_votes?: readonly number[];
}

export interface DurakRoomGameProps {
  readonly room: DurakRoomSnapshot;
  readonly state: DurakRoomState | null;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart?: () => void;
  readonly onRematch?: () => void;
}

function nextActivePlayerAfter(
  players: readonly DurakRoomPlayerSummary[],
  seat: number,
): DurakRoomPlayerSummary | null {
  if (players.length === 0) return null;
  for (let offset = 1; offset <= players.length; offset += 1) {
    const candidate = players[(seat + offset) % players.length];
    if (candidate && !candidate.is_out) return candidate;
  }
  return null;
}

export function DurakRoomGame({
  room,
  state,
  locale,
  onAction,
  onStart,
  onRematch,
}: DurakRoomGameProps) {
  const copy = getDurakCopy(locale);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const mode: DurakModeId =
    state?.mode ?? (room.mode_id === 'perevodnoy' ? 'perevodnoy' : 'podkidnoy');
  const yourSeat = state?.your_seat ?? room.your_seat;
  const yourHand = state?.your_hand ?? [];
  const table = state?.table ?? [];
  const players = state?.players ?? [];
  const trumpSuit: DurakSuit = state?.trump_suit ?? 'H';

  const uncoveredIndices = useMemo(
    () => table.map((pair, idx) => (pair.defense === null ? idx : -1)).filter((idx) => idx !== -1),
    [table],
  );
  const allDefended = table.length > 0 && uncoveredIndices.length === 0;

  const isMeOut = yourSeat !== null && Boolean(players[yourSeat]?.is_out);
  const isPlaying = room.phase === 'playing' && state?.phase === 'playing';
  const isMyDefense = isPlaying && yourSeat !== null && state.defender_seat === yourSeat;
  const isMyAttack =
    isPlaying &&
    yourSeat !== null &&
    !isMeOut &&
    state.defender_seat !== yourSeat &&
    (table.length === 0 ? state.attacker_seat === yourSeat : true);

  const canTransferCard = useCallback(
    (card: DurakCard): boolean => {
      if (!state || !isMyDefense || state.mode !== 'perevodnoy') return false;
      if (table.length === 0 || table.some((pair) => pair.defense !== null)) return false;
      const firstRank = table[0]?.attack.rank;
      if (firstRank === undefined || card.rank !== firstRank) return false;
      const nextDef = nextActivePlayerAfter(players, state.defender_seat);
      if (!nextDef) return false;
      const needed = table.length + 1;
      return needed <= 6 && nextDef.card_count >= needed;
    },
    [isMyDefense, players, state, table],
  );

  const playableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!state || !isPlaying || yourSeat === null) return ids;

    if (isMyAttack) {
      const defenderCount = players[state.defender_seat]?.card_count ?? 0;
      const canAddMore =
        table.length < state.bout_max_pairs && uncoveredIndices.length < defenderCount;
      if (canAddMore) {
        const tableRanks = new Set<number>();
        for (const pair of table) {
          tableRanks.add(pair.attack.rank);
          if (pair.defense) tableRanks.add(pair.defense.rank);
        }
        for (const card of yourHand) {
          if (table.length === 0 || tableRanks.has(card.rank)) {
            ids.add(card.id);
          }
        }
      }
    } else if (isMyDefense && uncoveredIndices.length > 0) {
      for (const card of yourHand) {
        const canBeatAny = uncoveredIndices.some((idx) => {
          const attackCard = table[idx]?.attack;
          return attackCard ? canCardBeat(card, attackCard, trumpSuit) : false;
        });
        if (canBeatAny || canTransferCard(card)) {
          ids.add(card.id);
        }
      }
    }
    return ids;
  }, [
    canTransferCard,
    isMyAttack,
    isMyDefense,
    isPlaying,
    players,
    state,
    table,
    trumpSuit,
    uncoveredIndices,
    yourHand,
    yourSeat,
  ]);

  const selectedCard = useMemo(
    () => yourHand.find((c) => c.id === selectedCardId) ?? null,
    [selectedCardId, yourHand],
  );
  const canTransferSelected = selectedCard !== null && canTransferCard(selectedCard);

  const playerNameBySeat = (seat: number | null): string => {
    if (seat === null) return '';
    if (seat === yourSeat) return copy.table.you;
    return (
      players[seat]?.name ?? room.seats.find((s) => s.seat === seat)?.display_name ?? `#${seat + 1}`
    );
  };

  const handleCardTap = (card: DurakCard) => {
    if (!isPlaying) return;

    if (isMyAttack) {
      if (playableIds.has(card.id)) {
        onAction({ type: 'attack', card_id: card.id });
        setSelectedCardId(null);
      }
      return;
    }

    if (isMyDefense && uncoveredIndices.length > 0) {
      const transferable = canTransferCard(card);
      const beatableIndices = uncoveredIndices.filter((idx) => {
        const attackCard = table[idx]?.attack;
        return attackCard ? canCardBeat(card, attackCard, trumpSuit) : false;
      });

      if (beatableIndices.length === 1 && !transferable) {
        const targetIdx = beatableIndices[0];
        if (targetIdx !== undefined) {
          onAction({ type: 'defend', attack_index: targetIdx, card_id: card.id });
          setSelectedCardId(null);
          return;
        }
      }

      if (transferable && beatableIndices.length === 0) {
        onAction({ type: 'transfer', card_id: card.id });
        setSelectedCardId(null);
        return;
      }

      setSelectedCardId((prev) => (prev === card.id ? null : card.id));
    }
  };

  const handleTablePairTap = (pairIndex: number) => {
    if (!isMyDefense || !selectedCard) return;
    const pair = table[pairIndex];
    if (!pair || pair.defense !== null) return;
    if (!canCardBeat(selectedCard, pair.attack, trumpSuit)) return;
    onAction({ type: 'defend', attack_index: pairIndex, card_id: selectedCard.id });
    setSelectedCardId(null);
  };

  const opponents = players.filter((p) => p.seat !== yourSeat);

  // Waiting room state
  if (room.phase === 'waiting' || !state || state.phase === 'waiting') {
    const isHost = yourSeat === 0;
    const canStart = isHost && room.seats.length >= 2 && Boolean(onStart);

    return (
      <div className="relative flex min-h-[420px] w-full flex-col items-center justify-center gap-5 overflow-x-hidden rounded-2xl border border-emerald-500/30 bg-[radial-gradient(ellipse_at_center,#065f46_0%,#064e3b_55%,#022c22_100%)] p-6 text-center text-emerald-50 shadow-inner">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-950/60 px-3.5 py-1 text-xs font-semibold text-emerald-200">
          <Users className="size-3.5" aria-hidden="true" />
          <span>
            {formatDurakTemplate(copy.status.waitingRoom, {
              count: room.seats.length,
              max: room.max_players,
            })}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {(['podkidnoy', 'perevodnoy'] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={!isHost}
              onClick={() => onAction({ type: 'set_mode', mode: m })}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                mode === m
                  ? 'bg-rose-600 text-white shadow'
                  : 'bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900 disabled:opacity-60'
              }`}
            >
              {copy.modes[m]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {canStart ? (
            <button
              type="button"
              onClick={onStart}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-lg transition hover:bg-amber-300"
            >
              <Play className="size-4" aria-hidden="true" />
              {copy.actions.startMatch}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-950/60 px-4 py-2.5 text-sm font-semibold text-emerald-100 hover:bg-emerald-900"
          >
            <BookOpen className="size-4" aria-hidden="true" />
            {copy.setup.rules}
          </button>
        </div>

        <DurakRulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} copy={copy} />
      </div>
    );
  }

  const statusText = (() => {
    if (state.phase === 'finished') {
      if (state.loser_seat === null) return copy.status.draw;
      if (state.loser_seat === yourSeat) return copy.status.youLost;
      return formatDurakTemplate(copy.status.matchFinished, {
        loser: playerNameBySeat(state.loser_seat),
      });
    }
    if (isMyDefense) {
      return formatDurakTemplate(copy.status.yourDefense, {
        name: playerNameBySeat(state.attacker_seat),
      });
    }
    if (isMyAttack) {
      return table.length === 0 ? copy.status.yourAttack : copy.status.yourThrowIn;
    }
    const waitingSeat = uncoveredIndices.length > 0 ? state.defender_seat : state.attacker_seat;
    return formatDurakTemplate(copy.status.opponentTurn, {
      name: playerNameBySeat(waitingSeat),
    });
  })();

  return (
    <div className="relative flex min-h-[540px] w-full flex-col justify-between overflow-x-hidden rounded-2xl border border-emerald-500/30 bg-[radial-gradient(ellipse_at_center,#065f46_0%,#064e3b_55%,#022c22_100%)] p-3 text-emerald-50 shadow-inner sm:p-4">
      {/* Top Info Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/20 bg-emerald-950/55 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 font-semibold">
          <span className="rounded-md bg-rose-600/90 px-2 py-0.5 text-white">
            {copy.modes[mode]}
          </span>
          <span className="text-emerald-200/85">
            {formatDurakTemplate(copy.table.bout, { count: state.bout_number })}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setRulesOpen(true)}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/25 bg-emerald-900/70 px-2.5 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-800"
        >
          <BookOpen className="size-3.5" aria-hidden="true" />
          <span>{copy.setup.rules}</span>
        </button>
      </div>

      {/* Opponents Row */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
        {opponents.map((opp) => {
          const isAttacker = isPlaying && state.attacker_seat === opp.seat;
          const isDefender = isPlaying && state.defender_seat === opp.seat;

          return (
            <div
              key={opp.seat}
              className={`flex flex-col items-center rounded-xl border px-3 py-2 transition ${
                isDefender
                  ? 'border-amber-400/70 bg-amber-500/15'
                  : isAttacker
                    ? 'border-rose-400/70 bg-rose-500/15'
                    : 'border-emerald-400/20 bg-emerald-950/45'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <span className="max-w-[110px] truncate">{opp.name}</span>
                {isAttacker ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-rose-600/90 px-1.5 py-0.5 text-[10px] text-white">
                    <Swords className="size-2.5" aria-hidden="true" />
                    {copy.table.attackerBadge}
                  </span>
                ) : null}
                {isDefender ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] text-slate-950">
                    <Shield className="size-2.5" aria-hidden="true" />
                    {copy.table.defenderBadge}
                  </span>
                ) : null}
                {opp.finish_rank !== null ? (
                  <span className="rounded bg-emerald-500/90 px-1.5 py-0.5 text-[10px] text-emerald-950">
                    {formatDurakTemplate(copy.table.outBadge, { rank: opp.finish_rank })}
                  </span>
                ) : null}
              </div>

              <div className="mt-1.5 flex items-center">
                {opp.card_count > 0 ? (
                  <div className="flex -space-x-3">
                    {Array.from({ length: Math.min(opp.card_count, 6) }, (_, i) => i).map(
                      (slot) => (
                        <CardBack key={`opp-card-${opp.seat}-${slot}`} compact />
                      ),
                    )}
                  </div>
                ) : null}
                <span className="ml-2 text-[11px] font-medium text-emerald-200/85">
                  {formatDurakTemplate(copy.table.cardsCount, { count: opp.card_count })}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Center Felt: Deck + Status + Table Pairs */}
      <div className="my-3 flex flex-1 flex-col items-center justify-center gap-3">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-1 sm:px-3">
          <DeckAndTrump
            deckCount={state.deck_count}
            trumpCard={state.trump_card}
            trumpSuit={trumpSuit}
            discardCount={state.discard_count}
            copy={copy}
          />

          <div className="flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-950/65 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 shadow">
            {state.phase === 'finished' ? (
              <Trophy className="size-4 text-amber-400" aria-hidden="true" />
            ) : null}
            <span>{statusText}</span>
          </div>
        </div>

        <div className="flex min-h-[146px] w-full flex-wrap items-center justify-center gap-4 rounded-2xl border border-emerald-400/20 bg-emerald-950/30 p-3 sm:min-h-[164px] sm:gap-5 sm:p-4">
          {table.length === 0 ? (
            <p className="text-center text-xs font-medium text-emerald-200/70">
              {state.attacker_seat === yourSeat
                ? copy.table.emptyTable
                : formatDurakTemplate(copy.table.waitingAttack, {
                    name: playerNameBySeat(state.attacker_seat),
                  })}
            </p>
          ) : (
            table.map((pair, idx) => {
              const canTarget =
                isMyDefense &&
                pair.defense === null &&
                selectedCard !== null &&
                canCardBeat(selectedCard, pair.attack, trumpSuit);

              return (
                <div
                  key={pair.attack.id}
                  className="relative flex items-center justify-center pb-3 pr-3"
                >
                  <PlayingCard
                    card={pair.attack}
                    trumpSuit={trumpSuit}
                    compact
                    playable={canTarget}
                    onClick={canTarget ? () => handleTablePairTap(idx) : undefined}
                  />
                  {pair.defense ? (
                    <div className="pointer-events-none absolute left-4 top-4 rotate-6">
                      <PlayingCard card={pair.defense} trumpSuit={trumpSuit} compact />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Controls & Player Hand */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-center gap-2">
          {state.phase === 'finished' && onRematch ? (
            <button
              type="button"
              onClick={onRematch}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg transition hover:bg-amber-300"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {copy.actions.rematch}
            </button>
          ) : null}

          {isMyDefense && table.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSelectedCardId(null);
                onAction({ type: 'take' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-md transition hover:bg-rose-500"
            >
              <Hand className="size-4" aria-hidden="true" />
              {copy.actions.take}
            </button>
          ) : null}

          {canTransferSelected && selectedCard ? (
            <button
              type="button"
              onClick={() => {
                onAction({ type: 'transfer', card_id: selectedCard.id });
                setSelectedCardId(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 shadow-md transition hover:bg-amber-300"
            >
              <ArrowRightLeft className="size-4" aria-hidden="true" />
              {copy.actions.transfer}
            </button>
          ) : null}

          {isMyAttack && allDefended ? (
            <button
              type="button"
              onClick={() => {
                setSelectedCardId(null);
                onAction({ type: 'pass' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-bold text-emerald-950 shadow-md transition hover:bg-emerald-400"
            >
              <Check className="size-4" aria-hidden="true" />
              {copy.actions.bito}
            </button>
          ) : null}
        </div>

        {/* Viewer's Own Hand (Fog of War — empty for spectators) */}
        {yourHand.length > 0 ? (
          <div className="flex flex-wrap items-end justify-center gap-1.5 pt-2 sm:gap-2">
            {yourHand.map((card) => (
              <PlayingCard
                key={card.id}
                card={card}
                trumpSuit={trumpSuit}
                selected={selectedCardId === card.id}
                playable={playableIds.has(card.id)}
                disabled={!isPlaying || !playableIds.has(card.id)}
                onClick={() => handleCardTap(card)}
              />
            ))}
          </div>
        ) : null}
      </div>

      <DurakRulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} copy={copy} />
    </div>
  );
}
