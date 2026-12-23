export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';
export type CardColor = 'red' | 'black';
export type SolitaireMode = 'draw1' | 'draw3';

export interface Card {
  readonly id: string;
  readonly suit: Suit;
  readonly rank: number; // 1 (A) .. 13 (K)
  readonly faceUp: boolean;
}

export type PileLocation =
  | { readonly zone: 'stock' }
  | { readonly zone: 'waste' }
  | { readonly zone: 'foundation'; readonly index: number }
  | { readonly zone: 'tableau'; readonly col: number; readonly cardIndex?: number };

export interface Selection {
  readonly zone: 'waste' | 'tableau' | 'foundation';
  readonly col: number; // unused (0) for waste, foundation index for foundation, tableau col for tableau
  readonly cardIndex: number;
}

export interface SolitaireState {
  readonly mode: SolitaireMode;
  readonly seed: string;
  readonly stock: readonly Card[];
  readonly waste: readonly Card[];
  readonly foundations: readonly (readonly Card[])[]; // 4 piles: spades, hearts, diamonds, clubs
  readonly tableau: readonly (readonly Card[])[]; // 7 columns
  readonly moves: number;
  readonly score: number;
  readonly recycleCount: number;
  readonly won: boolean;
}

export type HintKind =
  'to_foundation' | 'to_tableau_card' | 'to_empty_column' | 'draw_stock' | 'recycle_stock';

export interface HintSuggestion {
  readonly kind: HintKind;
  readonly source: PileLocation;
  readonly target: PileLocation;
  readonly card?: Card;
  readonly targetCard?: Card;
  readonly suit?: Suit;
}

export const SUIT_ORDER: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];

export const SUIT_SYMBOL: Readonly<Record<Suit, string>> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export function normalizeMode(modeId: string | undefined): SolitaireMode {
  return modeId === 'draw3' ? 'draw3' : 'draw1';
}

export function getSuitColor(suit: Suit): CardColor {
  return suit === 'hearts' || suit === 'diamonds' ? 'red' : 'black';
}

export function getRankLabel(rank: number): string {
  switch (rank) {
    case 1:
      return 'A';
    case 11:
      return 'J';
    case 12:
      return 'Q';
    case 13:
      return 'K';
    default:
      return String(rank);
  }
}

export function formatCardLabel(card: Card): string {
  return `${SUIT_SYMBOL[card.suit]}${getRankLabel(card.rank)}`;
}

export function getFoundationIndexForSuit(suit: Suit): number {
  const idx = SUIT_ORDER.indexOf(suit);
  return idx >= 0 ? idx : 0;
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createPrng(seed: string): () => number {
  let state = hashSeed(seed) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createShuffledDeck(seed: string): Card[] {
  const deck: Card[] = [];
  for (const suit of SUIT_ORDER) {
    for (let rank = 1; rank <= 13; rank += 1) {
      deck.push({
        id: `${suit}-${rank}`,
        suit,
        rank,
        faceUp: false,
      });
    }
  }
  const rng = createPrng(seed);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = deck[i];
    const swapped = deck[j];
    if (current && swapped) {
      deck[i] = swapped;
      deck[j] = current;
    }
  }
  return deck;
}

export function createDeal(mode: SolitaireMode, seed: string): SolitaireState {
  const deck = createShuffledDeck(`${mode}:${seed}`);
  const tableau: Card[][] = [[], [], [], [], [], [], []];
  let cursor = 0;

  for (let col = 0; col < 7; col += 1) {
    const column = tableau[col];
    if (!column) continue;
    for (let row = 0; row <= col; row += 1) {
      const card = deck[cursor];
      cursor += 1;
      if (!card) continue;
      column.push({
        ...card,
        faceUp: row === col,
      });
    }
  }

  const stock = deck.slice(cursor).map((c) => ({ ...c, faceUp: false }));

  return {
    mode,
    seed,
    stock,
    waste: [],
    foundations: [[], [], [], []],
    tableau,
    moves: 0,
    score: 0,
    recycleCount: 0,
    won: false,
  };
}

export function canPlaceOnFoundation(
  card: Card,
  pile: readonly Card[],
  pileIndex: number,
): boolean {
  const expectedSuit = SUIT_ORDER[pileIndex];
  if (expectedSuit !== card.suit) {
    return false;
  }
  const top = pile[pile.length - 1];
  if (!top) {
    return card.rank === 1;
  }
  return card.rank === top.rank + 1;
}

export function canPlaceOnTableau(movingLead: Card, column: readonly Card[]): boolean {
  const top = column[column.length - 1];
  if (!top) {
    return movingLead.rank === 13;
  }
  if (!top.faceUp) {
    return false;
  }
  return (
    getSuitColor(movingLead.suit) !== getSuitColor(top.suit) && movingLead.rank === top.rank - 1
  );
}

export function isGameWon(foundations: readonly (readonly Card[])[]): boolean {
  return foundations.every((pile) => pile.length === 13);
}

export function getFoundationsCount(state: SolitaireState): number {
  let total = 0;
  for (const pile of state.foundations) {
    total += pile.length;
  }
  return total;
}

export function drawFromStock(state: SolitaireState): SolitaireState {
  if (state.won) return state;

  if (state.stock.length === 0) {
    if (state.waste.length === 0) return state;
    const recycled = [...state.waste].reverse().map((card) => ({ ...card, faceUp: false }));
    const penalty =
      state.mode === 'draw1'
        ? state.recycleCount >= 1
          ? 20
          : 0
        : state.recycleCount >= 3
          ? 15
          : 0;
    return {
      ...state,
      stock: recycled,
      waste: [],
      moves: state.moves + 1,
      score: Math.max(0, state.score - penalty),
      recycleCount: state.recycleCount + 1,
    };
  }

  const count = state.mode === 'draw3' ? Math.min(3, state.stock.length) : 1;
  const drawn = state.stock.slice(0, count).map((card) => ({ ...card, faceUp: true }));
  const remainingStock = state.stock.slice(count);

  return {
    ...state,
    stock: remainingStock,
    waste: [...state.waste, ...drawn],
    moves: state.moves + 1,
  };
}

export function moveSelectionToFoundation(
  state: SolitaireState,
  selection: Selection,
  foundationIndex: number,
): SolitaireState | null {
  if (state.won) return null;
  const targetPile = state.foundations[foundationIndex];
  if (!targetPile) return null;

  if (selection.zone === 'waste') {
    const topWaste = state.waste[state.waste.length - 1];
    if (!topWaste || !canPlaceOnFoundation(topWaste, targetPile, foundationIndex)) {
      return null;
    }
    const nextFoundations = state.foundations.map((pile, idx) =>
      idx === foundationIndex ? [...pile, { ...topWaste, faceUp: true }] : pile,
    );
    return {
      ...state,
      waste: state.waste.slice(0, -1),
      foundations: nextFoundations,
      moves: state.moves + 1,
      score: state.score + 15,
      won: isGameWon(nextFoundations),
    };
  }

  if (selection.zone === 'tableau') {
    const sourceCol = state.tableau[selection.col];
    if (!sourceCol || selection.cardIndex !== sourceCol.length - 1) {
      return null;
    }
    const movingCard = sourceCol[selection.cardIndex];
    if (
      !movingCard ||
      !movingCard.faceUp ||
      !canPlaceOnFoundation(movingCard, targetPile, foundationIndex)
    ) {
      return null;
    }

    let revealedBonus = 0;
    const nextSourceCol = sourceCol.slice(0, -1).map((card, idx, arr) => {
      if (idx === arr.length - 1 && !card.faceUp) {
        revealedBonus = 5;
        return { ...card, faceUp: true };
      }
      return card;
    });

    const nextTableau = state.tableau.map((col, idx) =>
      idx === selection.col ? nextSourceCol : col,
    );
    const nextFoundations = state.foundations.map((pile, idx) =>
      idx === foundationIndex ? [...pile, { ...movingCard, faceUp: true }] : pile,
    );

    return {
      ...state,
      tableau: nextTableau,
      foundations: nextFoundations,
      moves: state.moves + 1,
      score: state.score + 15 + revealedBonus,
      won: isGameWon(nextFoundations),
    };
  }

  return null;
}

export function moveSelectionToTableau(
  state: SolitaireState,
  selection: Selection,
  targetColIndex: number,
): SolitaireState | null {
  if (state.won) return null;
  const targetCol = state.tableau[targetColIndex];
  if (!targetCol) return null;

  if (selection.zone === 'waste') {
    const topWaste = state.waste[state.waste.length - 1];
    if (!topWaste || !canPlaceOnTableau(topWaste, targetCol)) {
      return null;
    }
    const nextTableau = state.tableau.map((col, idx) =>
      idx === targetColIndex ? [...col, { ...topWaste, faceUp: true }] : col,
    );
    return {
      ...state,
      waste: state.waste.slice(0, -1),
      tableau: nextTableau,
      moves: state.moves + 1,
      score: state.score + 10,
    };
  }

  if (selection.zone === 'foundation') {
    const sourcePile = state.foundations[selection.col];
    if (!sourcePile || sourcePile.length === 0) return null;
    const topCard = sourcePile[sourcePile.length - 1];
    if (!topCard || !canPlaceOnTableau(topCard, targetCol)) {
      return null;
    }
    const nextFoundations = state.foundations.map((pile, idx) =>
      idx === selection.col ? pile.slice(0, -1) : pile,
    );
    const nextTableau = state.tableau.map((col, idx) =>
      idx === targetColIndex ? [...col, { ...topCard, faceUp: true }] : col,
    );
    return {
      ...state,
      foundations: nextFoundations,
      tableau: nextTableau,
      moves: state.moves + 1,
      score: Math.max(0, state.score - 15),
    };
  }

  if (selection.zone === 'tableau') {
    if (selection.col === targetColIndex) return null;
    const sourceCol = state.tableau[selection.col];
    if (!sourceCol || selection.cardIndex < 0 || selection.cardIndex >= sourceCol.length) {
      return null;
    }
    const movingStack = sourceCol.slice(selection.cardIndex);
    const leadCard = movingStack[0];
    if (!leadCard || !leadCard.faceUp || !canPlaceOnTableau(leadCard, targetCol)) {
      return null;
    }

    let revealedBonus = 0;
    const nextSourceCol = sourceCol.slice(0, selection.cardIndex).map((card, idx, arr) => {
      if (idx === arr.length - 1 && !card.faceUp) {
        revealedBonus = 5;
        return { ...card, faceUp: true };
      }
      return card;
    });

    const nextTableau = state.tableau.map((col, idx) => {
      if (idx === selection.col) return nextSourceCol;
      if (idx === targetColIndex) return [...col, ...movingStack];
      return col;
    });

    return {
      ...state,
      tableau: nextTableau,
      moves: state.moves + 1,
      score: state.score + revealedBonus,
    };
  }

  return null;
}

export function trySmartMove(state: SolitaireState, selection: Selection): SolitaireState | null {
  if (state.won) return null;

  // 1. Try moving single top card to its matching foundation first
  if (selection.zone === 'waste') {
    const top = state.waste[state.waste.length - 1];
    if (top) {
      const fIdx = getFoundationIndexForSuit(top.suit);
      const toFound = moveSelectionToFoundation(state, selection, fIdx);
      if (toFound) return toFound;
    }
  } else if (selection.zone === 'tableau') {
    const col = state.tableau[selection.col];
    if (col && selection.cardIndex === col.length - 1) {
      const top = col[col.length - 1];
      if (top) {
        const fIdx = getFoundationIndexForSuit(top.suit);
        const toFound = moveSelectionToFoundation(state, selection, fIdx);
        if (toFound) return toFound;
      }
    }
  }

  // 2. Try non-empty tableau columns first, then empty columns
  const nonEmptyTargets: number[] = [];
  const emptyTargets: number[] = [];
  for (let col = 0; col < 7; col += 1) {
    if (selection.zone === 'tableau' && col === selection.col) continue;
    const column = state.tableau[col];
    if (!column) continue;
    if (column.length > 0) {
      nonEmptyTargets.push(col);
    } else {
      emptyTargets.push(col);
    }
  }

  for (const col of [...nonEmptyTargets, ...emptyTargets]) {
    const next = moveSelectionToTableau(state, selection, col);
    if (next) return next;
  }

  return null;
}

export function canAutoComplete(state: SolitaireState): boolean {
  if (state.won) return false;
  const allTableauFaceUp = state.tableau.every((col) => col.every((card) => card.faceUp));
  if (!allTableauFaceUp) return false;
  if (state.mode === 'draw1') {
    return true;
  }
  return state.stock.length === 0 && state.waste.length <= 1;
}

export function stepAutoComplete(state: SolitaireState): SolitaireState | null {
  if (state.won) return null;

  // Pick the lowest-rank available top card from waste or tableau that can go to foundation
  let bestCandidate: {
    readonly selection: Selection;
    readonly foundationIndex: number;
    readonly rank: number;
  } | null = null;

  const topWaste = state.waste[state.waste.length - 1];
  if (topWaste) {
    const fIdx = getFoundationIndexForSuit(topWaste.suit);
    const fPile = state.foundations[fIdx];
    if (fPile && canPlaceOnFoundation(topWaste, fPile, fIdx)) {
      bestCandidate = {
        selection: { zone: 'waste', col: 0, cardIndex: state.waste.length - 1 },
        foundationIndex: fIdx,
        rank: topWaste.rank,
      };
    }
  }

  for (let col = 0; col < 7; col += 1) {
    const column = state.tableau[col];
    if (!column || column.length === 0) continue;
    const topCard = column[column.length - 1];
    if (!topCard || !topCard.faceUp) continue;
    const fIdx = getFoundationIndexForSuit(topCard.suit);
    const fPile = state.foundations[fIdx];
    if (fPile && canPlaceOnFoundation(topCard, fPile, fIdx)) {
      if (!bestCandidate || topCard.rank < bestCandidate.rank) {
        bestCandidate = {
          selection: { zone: 'tableau', col, cardIndex: column.length - 1 },
          foundationIndex: fIdx,
          rank: topCard.rank,
        };
      }
    }
  }

  if (bestCandidate) {
    return moveSelectionToFoundation(state, bestCandidate.selection, bestCandidate.foundationIndex);
  }

  // In Draw 1 mode, cycle stock/waste to surface the next foundation card
  if (state.mode === 'draw1' && (state.stock.length > 0 || state.waste.length > 0)) {
    return drawFromStock(state);
  }

  return null;
}

export function computeFinalVictoryScore(
  baseScore: number,
  elapsedMs: number,
  moves: number,
): number {
  const seconds = Math.max(1, Math.floor(elapsedMs / 1000));
  const timeBonus = Math.max(0, Math.round(1800 - seconds * 3));
  const efficiencyBonus = Math.max(0, Math.round(700 - Math.max(0, moves - 80) * 4));
  const completionBonus = 500;
  return Math.min(49999, Math.max(100, baseScore + completionBonus + timeBonus + efficiencyBonus));
}

/**
 * Smart Logical Hint Engine.
 * Ranks legal moves by strategic priority:
 * 1. Move card to Foundation (Tableau or Waste)
 * 2. Move Tableau stack that uncovers a face-down card
 * 3. Move Waste card to Tableau
 * 4. Move King to empty column if it frees a hidden card (or from Waste)
 * 5. Move a full face-up Tableau column to open an empty column when a King with hidden cards is waiting
 * 6. Draw from Stock / Recycle Waste
 */
export function computeSmartHint(state: SolitaireState): HintSuggestion | null {
  if (state.won) return null;

  // Priority 1: Move card to Foundation (prefer lowest rank first so Aces/Twos go up immediately)
  let foundationHint: { readonly hint: HintSuggestion; readonly rank: number } | null = null;

  for (let col = 0; col < 7; col += 1) {
    const column = state.tableau[col];
    if (!column || column.length === 0) continue;
    const topCard = column[column.length - 1];
    if (!topCard || !topCard.faceUp) continue;
    const fIdx = getFoundationIndexForSuit(topCard.suit);
    const fPile = state.foundations[fIdx];
    if (fPile && canPlaceOnFoundation(topCard, fPile, fIdx)) {
      if (!foundationHint || topCard.rank < foundationHint.rank) {
        foundationHint = {
          rank: topCard.rank,
          hint: {
            kind: 'to_foundation',
            source: { zone: 'tableau', col, cardIndex: column.length - 1 },
            target: { zone: 'foundation', index: fIdx },
            card: topCard,
            suit: topCard.suit,
          },
        };
      }
    }
  }

  const topWaste = state.waste[state.waste.length - 1];
  if (topWaste) {
    const fIdx = getFoundationIndexForSuit(topWaste.suit);
    const fPile = state.foundations[fIdx];
    if (fPile && canPlaceOnFoundation(topWaste, fPile, fIdx)) {
      if (!foundationHint || topWaste.rank < foundationHint.rank) {
        foundationHint = {
          rank: topWaste.rank,
          hint: {
            kind: 'to_foundation',
            source: { zone: 'waste' },
            target: { zone: 'foundation', index: fIdx },
            card: topWaste,
            suit: topWaste.suit,
          },
        };
      }
    }
  }

  if (foundationHint) {
    return foundationHint.hint;
  }

  // Priority 2: Move Tableau stack that uncovers a face-down card (onto a non-empty column)
  for (let col = 0; col < 7; col += 1) {
    const column = state.tableau[col];
    if (!column || column.length === 0) continue;
    const firstFaceUpIndex = column.findIndex((c) => c.faceUp);
    if (firstFaceUpIndex <= 0) continue; // no face-down card directly underneath
    const leadCard = column[firstFaceUpIndex];
    if (!leadCard) continue;

    for (let targetCol = 0; targetCol < 7; targetCol += 1) {
      if (targetCol === col) continue;
      const dest = state.tableau[targetCol];
      if (!dest || dest.length === 0) continue;
      if (canPlaceOnTableau(leadCard, dest)) {
        const targetCard = dest[dest.length - 1];
        return {
          kind: 'to_tableau_card',
          source: { zone: 'tableau', col, cardIndex: firstFaceUpIndex },
          target: { zone: 'tableau', col: targetCol, cardIndex: dest.length - 1 },
          card: leadCard,
          targetCard,
        };
      }
    }
  }

  // Priority 3: Move Waste card to Tableau (non-empty first, then empty for King)
  if (topWaste) {
    for (let targetCol = 0; targetCol < 7; targetCol += 1) {
      const dest = state.tableau[targetCol];
      if (!dest || dest.length === 0) continue;
      if (canPlaceOnTableau(topWaste, dest)) {
        const targetCard = dest[dest.length - 1];
        return {
          kind: 'to_tableau_card',
          source: { zone: 'waste' },
          target: { zone: 'tableau', col: targetCol, cardIndex: dest.length - 1 },
          card: topWaste,
          targetCard,
        };
      }
    }
  }

  // Priority 4: Move King to an empty column ONLY if it frees a hidden card (or comes from Waste)
  const emptyColIndex = state.tableau.findIndex((col) => col.length === 0);
  if (emptyColIndex >= 0) {
    for (let col = 0; col < 7; col += 1) {
      const column = state.tableau[col];
      if (!column || column.length === 0) continue;
      const firstFaceUpIndex = column.findIndex((c) => c.faceUp);
      if (firstFaceUpIndex <= 0) continue; // King already at base of column — moving it is pointless
      const leadCard = column[firstFaceUpIndex];
      if (leadCard && leadCard.rank === 13) {
        return {
          kind: 'to_empty_column',
          source: { zone: 'tableau', col, cardIndex: firstFaceUpIndex },
          target: { zone: 'tableau', col: emptyColIndex },
          card: leadCard,
        };
      }
    }

    if (topWaste && topWaste.rank === 13) {
      return {
        kind: 'to_empty_column',
        source: { zone: 'waste' },
        target: { zone: 'tableau', col: emptyColIndex },
        card: topWaste,
      };
    }
  }

  // Priority 4.5: Move a full face-up non-King column onto another column if a King with hidden cards (or in waste) can use the freed space
  const hasWaitingKing =
    (topWaste !== undefined && topWaste.rank === 13) ||
    state.tableau.some((column) => {
      const idx = column.findIndex((c) => c.faceUp);
      if (idx <= 0) return false;
      const lead = column[idx];
      return lead !== undefined && lead.rank === 13;
    });

  if (hasWaitingKing) {
    for (let col = 0; col < 7; col += 1) {
      const column = state.tableau[col];
      if (!column || column.length === 0) continue;
      const firstCard = column[0];
      if (!firstCard || !firstCard.faceUp || firstCard.rank === 13) continue;
      for (let targetCol = 0; targetCol < 7; targetCol += 1) {
        if (targetCol === col) continue;
        const dest = state.tableau[targetCol];
        if (!dest || dest.length === 0) continue;
        if (canPlaceOnTableau(firstCard, dest)) {
          const targetCard = dest[dest.length - 1];
          return {
            kind: 'to_tableau_card',
            source: { zone: 'tableau', col, cardIndex: 0 },
            target: { zone: 'tableau', col: targetCol, cardIndex: dest.length - 1 },
            card: firstCard,
            targetCard,
          };
        }
      }
    }
  }

  // Priority 5: Draw from Stock or Recycle Waste
  if (state.stock.length > 0) {
    return {
      kind: 'draw_stock',
      source: { zone: 'stock' },
      target: { zone: 'waste' },
    };
  }

  if (state.waste.length > 0) {
    return {
      kind: 'recycle_stock',
      source: { zone: 'stock' },
      target: { zone: 'stock' },
    };
  }

  return null;
}
