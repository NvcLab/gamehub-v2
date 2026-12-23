import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  ArrowRightLeft,
  BookOpen,
  Bot,
  Check,
  Hand,
  RotateCcw,
  Shield,
  Swords,
  Trophy,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

const SUITS: readonly DurakSuit[] = ['S', 'H', 'D', 'C'];
const RANKS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 6, label: '6' },
  { value: 7, label: '7' },
  { value: 8, label: '8' },
  { value: 9, label: '9' },
  { value: 10, label: '10' },
  { value: 11, label: 'J' },
  { value: 12, label: 'Q' },
  { value: 13, label: 'K' },
  { value: 14, label: 'A' },
];

const SUIT_SORT: Record<DurakSuit, number> = { S: 0, H: 1, C: 2, D: 3 };

interface SoloDurakState {
  readonly mode: DurakModeId;
  readonly playerCount: number;
  readonly deck: readonly DurakCard[];
  readonly trumpSuit: DurakSuit;
  readonly trumpCard: DurakCard | null;
  readonly discardCount: number;
  readonly hands: readonly (readonly DurakCard[])[];
  readonly attacker: number;
  readonly defender: number;
  readonly boutNumber: number;
  readonly boutMaxPairs: number;
  readonly table: readonly DurakTablePair[];
  readonly passedAttackers: readonly number[];
  readonly finishedOrder: readonly number[];
  readonly status: 'playing' | 'finished';
  readonly winnerSeat: number | null;
  readonly loserSeat: number | null;
}

function normalizeMode(modeId: string): DurakModeId {
  return modeId === 'perevodnoy' ? 'perevodnoy' : 'podkidnoy';
}

function sortHand(cards: readonly DurakCard[], trumpSuit: DurakSuit): DurakCard[] {
  return [...cards].sort((a, b) => {
    const ta = a.suit === trumpSuit ? 1 : 0;
    const tb = b.suit === trumpSuit ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (SUIT_SORT[a.suit] !== SUIT_SORT[b.suit]) {
      return SUIT_SORT[a.suit] - SUIT_SORT[b.suit];
    }
    return a.rank - b.rank;
  });
}

function createShuffledDeck(): DurakCard[] {
  const deck: DurakCard[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        id: `${rank.label}${suit}`,
        suit,
        rank: rank.value,
        label: rank.label,
      });
    }
  }
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = deck[i];
    const swap = deck[j];
    if (tmp && swap) {
      deck[i] = swap;
      deck[j] = tmp;
    }
  }
  return deck;
}

function findLowestTrumpSeat(
  hands: readonly (readonly DurakCard[])[],
  trumpSuit: DurakSuit,
): number {
  let bestSeat = 0;
  let bestRank = 99;
  for (let seat = 0; seat < hands.length; seat += 1) {
    for (const card of hands[seat] ?? []) {
      if (card.suit === trumpSuit && card.rank < bestRank) {
        bestRank = card.rank;
        bestSeat = seat;
      }
    }
  }
  return bestSeat;
}

function dealSoloMatch(mode: DurakModeId, botCount: number): SoloDurakState {
  const playerCount = Math.min(4, Math.max(2, botCount + 1));
  const deck = createShuffledDeck();
  const hands: DurakCard[][] = Array.from({ length: playerCount }, () => []);
  let lastDealt: DurakCard | null = null;

  for (let round = 0; round < 6; round += 1) {
    for (let seat = 0; seat < playerCount; seat += 1) {
      const card = deck.pop();
      if (card) {
        lastDealt = card;
        hands[seat]?.push(card);
      }
    }
  }

  const trumpCard = deck[0] ?? lastDealt;
  const trumpSuit: DurakSuit = trumpCard?.suit ?? 'H';
  const sortedHands = hands.map((h) => sortHand(h, trumpSuit));
  const attacker = findLowestTrumpSeat(sortedHands, trumpSuit);
  const defender = (attacker + 1) % playerCount;

  return {
    mode,
    playerCount,
    deck,
    trumpSuit,
    trumpCard,
    discardCount: 0,
    hands: sortedHands,
    attacker,
    defender,
    boutNumber: 1,
    boutMaxPairs: Math.min(6, sortedHands[defender]?.length ?? 6),
    table: [],
    passedAttackers: [],
    finishedOrder: [],
    status: 'playing',
    winnerSeat: null,
    loserSeat: null,
  };
}

function isSeatActive(state: SoloDurakState, seat: number): boolean {
  return seat >= 0 && seat < state.playerCount && !state.finishedOrder.includes(seat);
}

function nextActiveSeat(state: SoloDurakState, seat: number): number | null {
  for (let offset = 1; offset <= state.playerCount; offset += 1) {
    const candidate = (seat + offset) % state.playerCount;
    if (isSeatActive(state, candidate)) return candidate;
  }
  return null;
}

function tableHasRank(table: readonly DurakTablePair[], rank: number): boolean {
  return table.some((pair) => pair.attack.rank === rank || pair.defense?.rank === rank);
}

function refillAndAdvance(
  state: SoloDurakState,
  nextHands: DurakCard[][],
  nextDeck: DurakCard[],
  discardDelta: number,
  defenderTook: boolean,
): SoloDurakState {
  const order: number[] = [];
  for (let offset = 0; offset < state.playerCount; offset += 1) {
    const seat = (state.attacker + offset) % state.playerCount;
    if (!isSeatActive(state, seat)) continue;
    if (!defenderTook && seat === state.defender) continue;
    order.push(seat);
  }
  if (!defenderTook && isSeatActive(state, state.defender)) {
    order.push(state.defender);
  }

  for (const seat of order) {
    const hand = nextHands[seat];
    if (!hand) continue;
    while (hand.length < 6 && nextDeck.length > 0) {
      const card = nextDeck.pop();
      if (card) hand.push(card);
    }
    nextHands[seat] = sortHand(hand, state.trumpSuit);
  }

  const finishedOrder = [...state.finishedOrder];
  if (nextDeck.length === 0) {
    for (let offset = 0; offset < state.playerCount; offset += 1) {
      const seat = (state.attacker + offset) % state.playerCount;
      if (!finishedOrder.includes(seat) && (nextHands[seat]?.length ?? 0) === 0) {
        finishedOrder.push(seat);
      }
    }
  }

  const remaining = Array.from({ length: state.playerCount }, (_, idx) => idx).filter(
    (seat) => !finishedOrder.includes(seat),
  );

  if (remaining.length <= 1) {
    return {
      ...state,
      deck: nextDeck,
      hands: nextHands,
      discardCount: state.discardCount + discardDelta,
      table: [],
      passedAttackers: [],
      finishedOrder,
      status: 'finished',
      winnerSeat: finishedOrder[0] ?? null,
      loserSeat: remaining[0] ?? null,
    };
  }

  const tempState: SoloDurakState = { ...state, finishedOrder };
  const nextAttacker =
    !defenderTook && isSeatActive(tempState, state.defender)
      ? state.defender
      : nextActiveSeat(tempState, state.defender);
  const nextDefender = nextAttacker !== null ? nextActiveSeat(tempState, nextAttacker) : null;

  if (nextAttacker === null || nextDefender === null) {
    return {
      ...state,
      deck: nextDeck,
      hands: nextHands,
      discardCount: state.discardCount + discardDelta,
      table: [],
      passedAttackers: [],
      finishedOrder,
      status: 'finished',
      winnerSeat: finishedOrder[0] ?? null,
      loserSeat: nextAttacker,
    };
  }

  return {
    ...state,
    deck: nextDeck,
    hands: nextHands,
    discardCount: state.discardCount + discardDelta,
    attacker: nextAttacker,
    defender: nextDefender,
    boutNumber: state.boutNumber + 1,
    boutMaxPairs: Math.min(6, nextHands[nextDefender]?.length ?? 6),
    table: [],
    passedAttackers: [],
    finishedOrder,
  };
}

function applyAttack(state: SoloDurakState, seat: number, cardId: string): SoloDurakState {
  if (state.status !== 'playing' || !isSeatActive(state, seat) || seat === state.defender) {
    return state;
  }
  if (state.table.length === 0 && seat !== state.attacker) return state;
  if (state.table.length >= state.boutMaxPairs) return state;

  const uncovered = state.table.filter((p) => p.defense === null).length;
  if (uncovered >= (state.hands[state.defender]?.length ?? 0)) return state;

  const hand = state.hands[seat] ?? [];
  const card = hand.find((c) => c.id === cardId);
  if (!card) return state;
  if (state.table.length > 0 && !tableHasRank(state.table, card.rank)) return state;

  const nextHands = state.hands.map((h, idx) =>
    idx === seat ? h.filter((c) => c.id !== cardId) : [...h],
  );
  return {
    ...state,
    hands: nextHands,
    table: [...state.table, { attack: card, defense: null }],
    passedAttackers: [],
  };
}

function applyDefend(
  state: SoloDurakState,
  seat: number,
  attackIndex: number,
  cardId: string,
): SoloDurakState {
  if (state.status !== 'playing' || seat !== state.defender) return state;
  const pair = state.table[attackIndex];
  if (!pair || pair.defense !== null) return state;

  const hand = state.hands[seat] ?? [];
  const card = hand.find((c) => c.id === cardId);
  if (!card || !canCardBeat(card, pair.attack, state.trumpSuit)) return state;

  const nextHands = state.hands.map((h, idx) =>
    idx === seat ? h.filter((c) => c.id !== cardId) : [...h],
  );
  const nextTable = state.table.map((p, idx) =>
    idx === attackIndex ? { ...p, defense: card } : p,
  );
  const allDefended = nextTable.length > 0 && nextTable.every((p) => p.defense !== null);
  const defenderEmpty = (nextHands[seat]?.length ?? 0) === 0;

  if (allDefended && defenderEmpty) {
    return refillAndAdvance(state, nextHands, [...state.deck], nextTable.length * 2, false);
  }

  return {
    ...state,
    hands: nextHands,
    table: nextTable,
  };
}

function canTransferNow(state: SoloDurakState, seat: number, card: DurakCard): boolean {
  if (state.mode !== 'perevodnoy' || state.status !== 'playing' || seat !== state.defender) {
    return false;
  }
  if (state.table.length === 0 || state.table.some((p) => p.defense !== null)) return false;
  const firstAttack = state.table[0]?.attack;
  if (!firstAttack || card.rank !== firstAttack.rank) return false;
  const nextDef = nextActiveSeat(state, state.defender);
  if (nextDef === null) return false;
  const needed = state.table.length + 1;
  return needed <= 6 && (state.hands[nextDef]?.length ?? 0) >= needed;
}

function applyTransfer(state: SoloDurakState, seat: number, cardId: string): SoloDurakState {
  const hand = state.hands[seat] ?? [];
  const card = hand.find((c) => c.id === cardId);
  if (!card || !canTransferNow(state, seat, card)) return state;

  const nextDef = nextActiveSeat(state, state.defender);
  if (nextDef === null) return state;

  const nextHands = state.hands.map((h, idx) =>
    idx === seat ? h.filter((c) => c.id !== cardId) : [...h],
  );
  const finishedOrder = [...state.finishedOrder];
  if (
    state.deck.length === 0 &&
    (nextHands[seat]?.length ?? 0) === 0 &&
    !finishedOrder.includes(seat)
  ) {
    finishedOrder.push(seat);
  }

  const remaining = Array.from({ length: state.playerCount }, (_, idx) => idx).filter(
    (idx) => !finishedOrder.includes(idx) && (nextHands[idx]?.length ?? 0) > 0,
  );
  if (state.deck.length === 0 && remaining.length <= 1) {
    const loser = remaining.length === 1 ? (remaining[0] ?? null) : null;
    return {
      ...state,
      status: 'finished',
      hands: nextHands,
      table: [],
      attacker: seat,
      defender: nextDef,
      passedAttackers: [],
      finishedOrder,
      winnerSeat: finishedOrder[0] ?? null,
      loserSeat: loser,
    };
  }

  return {
    ...state,
    hands: nextHands,
    table: [...state.table, { attack: card, defense: null }],
    attacker: seat,
    defender: nextDef,
    boutMaxPairs: Math.min(6, nextHands[nextDef]?.length ?? 6),
    passedAttackers: [],
    finishedOrder,
  };
}

function applyTake(state: SoloDurakState, seat: number): SoloDurakState {
  if (state.status !== 'playing' || seat !== state.defender || state.table.length === 0) {
    return state;
  }
  const picked: DurakCard[] = [];
  for (const pair of state.table) {
    picked.push(pair.attack);
    if (pair.defense) picked.push(pair.defense);
  }
  const nextHands = state.hands.map((h, idx) =>
    idx === seat ? sortHand([...h, ...picked], state.trumpSuit) : [...h],
  );
  return refillAndAdvance(state, nextHands, [...state.deck], 0, true);
}

function applyPass(state: SoloDurakState, seat: number): SoloDurakState {
  if (state.status !== 'playing' || seat === state.defender) return state;
  if (state.table.length === 0 || state.table.some((p) => p.defense === null)) return state;

  const passed = state.passedAttackers.includes(seat)
    ? state.passedAttackers
    : [...state.passedAttackers, seat];
  const allPassed = Array.from({ length: state.playerCount }, (_, idx) => idx)
    .filter((s) => isSeatActive(state, s) && s !== state.defender)
    .every((s) => passed.includes(s));

  if (allPassed) {
    const nextHands = state.hands.map((h) => [...h]);
    return refillAndAdvance(state, nextHands, [...state.deck], state.table.length * 2, false);
  }

  return {
    ...state,
    passedAttackers: passed,
  };
}

function cardCost(card: DurakCard, trumpSuit: DurakSuit): number {
  return card.suit === trumpSuit ? card.rank + 20 : card.rank;
}

function stepAiTurn(state: SoloDurakState): SoloDurakState | null {
  if (state.status !== 'playing') return null;

  // 1. If there are uncovered cards and defender is a bot, defender acts.
  const uncoveredIdx = state.table.findIndex((p) => p.defense === null);
  if (uncoveredIdx !== -1 && state.defender !== 0) {
    const botSeat = state.defender;
    const hand = state.hands[botSeat] ?? [];

    // Try transfer first in perevodnoy if available and cheap.
    if (state.mode === 'perevodnoy' && state.table.every((p) => p.defense === null)) {
      const transferCandidates = hand
        .filter((c) => canTransferNow(state, botSeat, c))
        .sort((a, b) => cardCost(a, state.trumpSuit) - cardCost(b, state.trumpSuit));
      const bestTransfer = transferCandidates[0];
      if (bestTransfer && (bestTransfer.suit !== state.trumpSuit || state.deck.length === 0)) {
        return applyTransfer(state, botSeat, bestTransfer.id);
      }
    }

    const attackCard = state.table[uncoveredIdx]?.attack;
    if (attackCard) {
      const beaters = hand
        .filter((c) => canCardBeat(c, attackCard, state.trumpSuit))
        .sort((a, b) => cardCost(a, state.trumpSuit) - cardCost(b, state.trumpSuit));
      const bestDefense = beaters[0];
      if (bestDefense) {
        return applyDefend(state, botSeat, uncoveredIdx, bestDefense.id);
      }
    }
    return applyTake(state, botSeat);
  }

  // 2. If table is empty and lead attacker is a bot, bot opens attack.
  if (state.table.length === 0 && state.attacker !== 0) {
    const hand = state.hands[state.attacker] ?? [];
    const sorted = [...hand].sort(
      (a, b) => cardCost(a, state.trumpSuit) - cardCost(b, state.trumpSuit),
    );
    const opener = sorted[0];
    if (opener) {
      return applyAttack(state, state.attacker, opener.id);
    }
    return null;
  }

  // 3. If all cards on table are defended, bots may throw in or pass.
  if (state.table.length > 0 && state.table.every((p) => p.defense !== null)) {
    const canThrowMore =
      state.table.length < state.boutMaxPairs && (state.hands[state.defender]?.length ?? 0) > 0;

    // Check bot attackers (lead attacker first, then co-attackers).
    const botAttackers: number[] = [];
    for (let offset = 0; offset < state.playerCount; offset += 1) {
      const seat = (state.attacker + offset) % state.playerCount;
      if (seat === 0 || seat === state.defender || !isSeatActive(state, seat)) continue;
      if (state.passedAttackers.includes(seat)) continue;
      botAttackers.push(seat);
    }

    const actingBot = botAttackers[0];
    if (actingBot !== undefined) {
      if (canThrowMore) {
        const hand = state.hands[actingBot] ?? [];
        const throwIns = hand
          .filter((c) => tableHasRank(state.table, c.rank))
          .sort((a, b) => cardCost(a, state.trumpSuit) - cardCost(b, state.trumpSuit));
        const candidate = throwIns[0];
        if (candidate && (candidate.suit !== state.trumpSuit || state.deck.length === 0)) {
          return applyAttack(state, actingBot, candidate.id);
        }
      }
      // If human is still an active non-defender who hasn't passed and bot is NOT lead attacker,
      // bot records pass; if bot IS lead attacker, bot waits if human has throw-ins? No, lead
      // attacker passing ends the bout cleanly once bots are done.
      return applyPass(state, actingBot);
    }
  }

  return null;
}

export default function DurakGame({ sdk }: GameComponentProps) {
  const copy = getDurakCopy(sdk.env.locale);
  const [mode, setMode] = useState<DurakModeId>(() => normalizeMode(sdk.modeId));
  const [botCount, setBotCount] = useState<number>(1);
  const [state, setState] = useState<SoloDurakState>(() =>
    dealSoloMatch(normalizeMode(sdk.modeId), 1),
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [wins, setWins] = useState(0);

  const startedAtRef = useRef<number>(Date.now());
  const runTokenRef = useRef<string | null>(null);
  const submittedRef = useRef<boolean>(false);

  const startNewDeal = useCallback(
    (nextMode: DurakModeId, nextBots: number) => {
      setMode(nextMode);
      setBotCount(nextBots);
      setState(dealSoloMatch(nextMode, nextBots));
      setSelectedCardId(null);
      startedAtRef.current = Date.now();
      submittedRef.current = false;
      sdk.hud.setPlaying(true);
      void sdk.runs
        .start(nextMode)
        .then((res) => {
          runTokenRef.current = res.runToken;
        })
        .catch(() => {
          runTokenRef.current = null;
        });
    },
    [sdk],
  );

  useEffect(() => {
    sdk.hud.setPlaying(true);
    void sdk.runs
      .start(mode)
      .then((res) => {
        runTokenRef.current = res.runToken;
      })
      .catch(() => {
        runTokenRef.current = null;
      });
    return sdk.hud.onRestart(() => {
      startNewDeal(mode, botCount);
    });
  }, [botCount, mode, sdk, startNewDeal]);

  // Keep HUD metrics fresh.
  useEffect(() => {
    sdk.hud.setScore(wins);
    sdk.hud.setMetrics([
      { label: copy.table.deck, value: state.deck.length },
      { label: copy.table.discard, value: state.discardCount },
    ]);
  }, [copy.table.deck, copy.table.discard, sdk, state.deck.length, state.discardCount, wins]);

  // Drive AI bot turns with a natural pacing delay.
  useEffect(() => {
    if (state.status !== 'playing') return;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        const next = stepAiTurn(prev);
        return next ?? prev;
      });
    }, 620);
    return () => window.clearTimeout(timer);
  }, [state]);

  // Report finished match to GameSDK v2.
  useEffect(() => {
    if (state.status !== 'finished' || submittedRef.current) return;
    submittedRef.current = true;
    sdk.hud.setPlaying(false);

    const humanLost = state.loserSeat === 0;
    const humanWon = !humanLost && state.loserSeat !== null;
    if (humanWon) {
      setWins((prev) => prev + 1);
    }

    const durationMs = Math.max(2100, Date.now() - startedAtRef.current);
    const outcome = state.loserSeat === null ? 'draw' : humanWon ? 'win' : 'loss';

    void sdk.runs
      .finish({
        runToken: runTokenRef.current,
        modeId: state.mode,
        score: humanWon ? 100 + state.playerCount * 25 : 0,
        durationMs,
        metadata: {
          wins: humanWon ? 1 : 0,
          mode: state.mode,
          bots: state.playerCount - 1,
          bouts: state.boutNumber,
        },
      })
      .then((result) => {
        sdk.hud.showSummary({
          score: result?.score ?? (humanWon ? 100 : 0),
          outcome,
          xpGained: result?.xpGained,
          unlockedAchievements: result?.unlockedAchievements,
          metrics: [
            { label: copy.table.discard, value: state.discardCount },
            { label: copy.modes[state.mode], value: state.boutNumber },
          ],
        });
      })
      .catch(() => {
        // Offline/guest fallback — local banner already communicates result.
      });
  }, [copy.modes, copy.table.discard, sdk, state]);

  const humanHand = state.hands[0] ?? [];
  const uncoveredIndices = useMemo(
    () =>
      state.table
        .map((pair, idx) => (pair.defense === null ? idx : -1))
        .filter((idx) => idx !== -1),
    [state.table],
  );
  const allDefended = state.table.length > 0 && uncoveredIndices.length === 0;

  const isHumanAttacking =
    state.status === 'playing' &&
    isSeatActive(state, 0) &&
    state.defender !== 0 &&
    (state.table.length === 0 ? state.attacker === 0 : true);
  const isHumanDefending =
    state.status === 'playing' && state.defender === 0 && uncoveredIndices.length > 0;

  const playableIds = useMemo(() => {
    const ids = new Set<string>();
    if (state.status !== 'playing') return ids;

    if (isHumanAttacking) {
      const canAddMore =
        state.table.length < state.boutMaxPairs &&
        uncoveredIndices.length < (state.hands[state.defender]?.length ?? 0);
      if (canAddMore) {
        for (const card of humanHand) {
          if (state.table.length === 0 || tableHasRank(state.table, card.rank)) {
            ids.add(card.id);
          }
        }
      }
    } else if (isHumanDefending) {
      for (const card of humanHand) {
        const canBeatAny = uncoveredIndices.some((idx) => {
          const attackCard = state.table[idx]?.attack;
          return attackCard ? canCardBeat(card, attackCard, state.trumpSuit) : false;
        });
        if (canBeatAny || canTransferNow(state, 0, card)) {
          ids.add(card.id);
        }
      }
    }
    return ids;
  }, [humanHand, isHumanAttacking, isHumanDefending, state, uncoveredIndices]);

  const selectedCard = useMemo(
    () => humanHand.find((c) => c.id === selectedCardId) ?? null,
    [humanHand, selectedCardId],
  );

  const canTransferSelected = selectedCard !== null && canTransferNow(state, 0, selectedCard);

  const getPlayerLabel = useCallback(
    (seat: number): string =>
      seat === 0 ? copy.table.you : formatDurakTemplate(copy.table.botName, { index: seat }),
    [copy.table.botName, copy.table.you],
  );

  const handleCardTap = (card: DurakCard) => {
    if (state.status !== 'playing') return;

    if (isHumanAttacking) {
      if (playableIds.has(card.id)) {
        setState((prev) => applyAttack(prev, 0, card.id));
        setSelectedCardId(null);
      }
      return;
    }

    if (isHumanDefending) {
      const transferable = canTransferNow(state, 0, card);
      const beatableIndices = uncoveredIndices.filter((idx) => {
        const attackCard = state.table[idx]?.attack;
        return attackCard ? canCardBeat(card, attackCard, state.trumpSuit) : false;
      });

      // One-tap fast defense when unambiguous (1 uncovered card & not ambiguous with transfer).
      if (beatableIndices.length === 1 && !transferable) {
        const targetIdx = beatableIndices[0];
        if (targetIdx !== undefined) {
          setState((prev) => applyDefend(prev, 0, targetIdx, card.id));
          setSelectedCardId(null);
          return;
        }
      }

      // One-tap transfer if card can only transfer and not beat.
      if (transferable && beatableIndices.length === 0) {
        setState((prev) => applyTransfer(prev, 0, card.id));
        setSelectedCardId(null);
        return;
      }

      setSelectedCardId((prev) => (prev === card.id ? null : card.id));
    }
  };

  const handleTablePairTap = (pairIndex: number) => {
    if (!isHumanDefending || !selectedCard) return;
    const pair = state.table[pairIndex];
    if (!pair || pair.defense !== null) return;
    if (!canCardBeat(selectedCard, pair.attack, state.trumpSuit)) return;
    setState((prev) => applyDefend(prev, 0, pairIndex, selectedCard.id));
    setSelectedCardId(null);
  };

  const statusBanner = useMemo(() => {
    if (state.status === 'finished') {
      if (state.loserSeat === null) return copy.status.draw;
      if (state.loserSeat === 0) return copy.status.youLost;
      return formatDurakTemplate(copy.status.youWon, {
        loser: getPlayerLabel(state.loserSeat),
      });
    }
    if (isHumanDefending) {
      return formatDurakTemplate(copy.status.yourDefense, {
        name: getPlayerLabel(state.attacker),
      });
    }
    if (isHumanAttacking) {
      return state.table.length === 0 ? copy.status.yourAttack : copy.status.yourThrowIn;
    }
    const activeName =
      uncoveredIndices.length > 0 ? getPlayerLabel(state.defender) : getPlayerLabel(state.attacker);
    return formatDurakTemplate(copy.status.opponentTurn, { name: activeName });
  }, [
    copy.status,
    getPlayerLabel,
    isHumanAttacking,
    isHumanDefending,
    state,
    uncoveredIndices.length,
  ]);

  return (
    <div className="relative flex min-h-[calc(100dvh-5.5rem)] w-full flex-col justify-between overflow-x-hidden rounded-2xl border border-emerald-500/30 bg-[radial-gradient(ellipse_at_center,#065f46_0%,#064e3b_55%,#022c22_100%)] p-3 text-emerald-50 shadow-inner sm:p-4">
      {/* Top Bar: Mode & Bot Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/20 bg-emerald-950/55 px-3 py-2 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['podkidnoy', 'perevodnoy'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => startNewDeal(m, botCount)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                mode === m
                  ? 'bg-rose-600 text-white shadow'
                  : 'bg-emerald-900/70 text-emerald-200 hover:bg-emerald-800/80'
              }`}
            >
              {copy.modes[m]}
            </button>
          ))}

          <div className="ml-1 flex items-center gap-1 rounded-lg bg-emerald-900/60 p-0.5">
            <Bot className="ml-1.5 size-3.5 text-emerald-300" aria-hidden="true" />
            {[1, 2, 3].map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => startNewDeal(mode, count)}
                className={`rounded-md px-2 py-0.5 text-xs font-bold transition ${
                  botCount === count
                    ? 'bg-emerald-500 text-emerald-950'
                    : 'text-emerald-200 hover:bg-emerald-800/80'
                }`}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/25 bg-emerald-900/70 px-2.5 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-800"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span>{copy.setup.rules}</span>
          </button>
          <button
            type="button"
            onClick={() => startNewDeal(mode, botCount)}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/25 bg-emerald-900/70 px-2.5 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-800"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{copy.setup.newDeal}</span>
          </button>
        </div>
      </div>

      {/* Opponents Row */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:gap-4">
        {Array.from({ length: state.playerCount - 1 }, (_, i) => i + 1).map((seat) => {
          const cardsCount = state.hands[seat]?.length ?? 0;
          const finishIdx = state.finishedOrder.indexOf(seat);
          const isAttacker = state.status === 'playing' && state.attacker === seat;
          const isDefender = state.status === 'playing' && state.defender === seat;

          return (
            <div
              key={seat}
              className={`flex flex-col items-center rounded-xl border px-3 py-2 transition ${
                isDefender
                  ? 'border-amber-400/70 bg-amber-500/15'
                  : isAttacker
                    ? 'border-rose-400/70 bg-rose-500/15'
                    : 'border-emerald-400/20 bg-emerald-950/45'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <span>{getPlayerLabel(seat)}</span>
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
                {finishIdx !== -1 ? (
                  <span className="rounded bg-emerald-500/90 px-1.5 py-0.5 text-[10px] text-emerald-950">
                    {formatDurakTemplate(copy.table.outBadge, { rank: finishIdx + 1 })}
                  </span>
                ) : null}
              </div>

              <div className="mt-1.5 flex items-center">
                {cardsCount > 0 ? (
                  <div className="flex -space-x-3">
                    {Array.from({ length: Math.min(cardsCount, 6) }, (_, i) => i).map((slot) => (
                      <CardBack key={`card-back-${slot}`} compact />
                    ))}
                  </div>
                ) : null}
                <span className="ml-2 text-[11px] font-medium text-emerald-200/85">
                  {formatDurakTemplate(copy.table.cardsCount, { count: cardsCount })}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Center Felt Area: Deck + Table Pairs */}
      <div className="my-3 flex flex-1 flex-col items-center justify-center gap-4">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-1 sm:px-4">
          <DeckAndTrump
            deckCount={state.deck.length}
            trumpCard={state.trumpCard}
            trumpSuit={state.trumpSuit}
            discardCount={state.discardCount}
            copy={copy}
          />

          <div className="flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-950/65 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 shadow">
            {state.status === 'finished' ? (
              <Trophy className="size-4 text-amber-400" aria-hidden="true" />
            ) : null}
            <span>{statusBanner}</span>
          </div>
        </div>

        {/* Table Pairs */}
        <div className="flex min-h-[146px] w-full flex-wrap items-center justify-center gap-4 rounded-2xl border border-emerald-400/20 bg-emerald-950/30 p-3 sm:min-h-[164px] sm:gap-5 sm:p-4">
          {state.table.length === 0 ? (
            <p className="text-center text-xs font-medium text-emerald-200/70">
              {state.attacker === 0
                ? copy.table.emptyTable
                : formatDurakTemplate(copy.table.waitingAttack, {
                    name: getPlayerLabel(state.attacker),
                  })}
            </p>
          ) : (
            state.table.map((pair, idx) => {
              const canTarget =
                isHumanDefending &&
                pair.defense === null &&
                selectedCard !== null &&
                canCardBeat(selectedCard, pair.attack, state.trumpSuit);

              return (
                <div
                  key={pair.attack.id}
                  className="relative flex items-center justify-center pb-3 pr-3"
                >
                  <PlayingCard
                    card={pair.attack}
                    trumpSuit={state.trumpSuit}
                    compact
                    playable={canTarget}
                    onClick={canTarget ? () => handleTablePairTap(idx) : undefined}
                  />
                  {pair.defense ? (
                    <div className="pointer-events-none absolute left-4 top-4 rotate-6">
                      <PlayingCard card={pair.defense} trumpSuit={state.trumpSuit} compact />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom: Action Buttons + Player Hand */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-center gap-2">
          {state.status === 'finished' ? (
            <button
              type="button"
              onClick={() => startNewDeal(mode, botCount)}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg transition hover:bg-amber-300"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {copy.actions.rematch}
            </button>
          ) : null}

          {isHumanDefending && state.table.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSelectedCardId(null);
                setState((prev) => applyTake(prev, 0));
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
                setState((prev) => applyTransfer(prev, 0, selectedCard.id));
                setSelectedCardId(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 shadow-md transition hover:bg-amber-300"
            >
              <ArrowRightLeft className="size-4" aria-hidden="true" />
              {copy.actions.transfer}
            </button>
          ) : null}

          {isHumanAttacking && allDefended ? (
            <button
              type="button"
              onClick={() => {
                setSelectedCardId(null);
                setState((prev) => applyPass(prev, 0));
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-bold text-emerald-950 shadow-md transition hover:bg-emerald-400"
            >
              <Check className="size-4" aria-hidden="true" />
              {copy.actions.bito}
            </button>
          ) : null}
        </div>

        {/* Interactive Fanned Hand */}
        <div className="flex flex-wrap items-end justify-center gap-1.5 pt-2 sm:gap-2">
          {humanHand.map((card) => (
            <PlayingCard
              key={card.id}
              card={card}
              trumpSuit={state.trumpSuit}
              selected={selectedCardId === card.id}
              playable={playableIds.has(card.id)}
              disabled={state.status !== 'playing' || !playableIds.has(card.id)}
              onClick={() => handleCardTap(card)}
            />
          ))}
        </div>
      </div>

      <DurakRulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} copy={copy} />
    </div>
  );
}
