export type DungeonMode = 'classic' | 'rogue';

export type MonsterKind = 'slime' | 'skeleton' | 'orc' | 'vampire' | 'dragon';
export type WeaponKind = 'sword' | 'axe' | 'staff';

export type CardKind =
  | 'hero'
  | 'monster'
  | 'weapon'
  | 'shield'
  | 'potion'
  | 'gold'
  | 'ruby'
  | 'chest'
  | 'trap'
  | 'scroll';

export interface DungeonCard {
  readonly id: string;
  readonly kind: CardKind;
  readonly value: number;
  readonly monsterKind?: MonsterKind;
  readonly weaponKind?: WeaponKind;
  readonly armed?: boolean;
  readonly isBoss?: boolean;
}

export interface FeedbackBadge {
  readonly id: string;
  readonly text: string;
  readonly tone: 'damage' | 'heal' | 'gold' | 'weapon' | 'shield' | 'crit' | 'fire';
  readonly cellIndex: number;
}

export interface EventMessage {
  readonly key: string;
  readonly params: Record<string, string | number>;
  readonly tone: 'info' | 'success' | 'warning';
}

export type MoveSoundCue = 'move' | 'hit' | 'score' | 'combo' | 'level_up' | 'game_over';

export interface DungeonState {
  readonly mode: DungeonMode;
  readonly board: readonly DungeonCard[];
  readonly heroIndex: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly weapon: number;
  readonly weaponKind: WeaponKind | null;
  readonly shield: number;
  readonly gold: number;
  readonly turn: number;
  readonly floor: number;
  readonly monstersSlain: number;
  readonly bossesSlain: number;
  readonly maxWeapon: number;
  readonly gameOver: boolean;
  readonly rngState: number;
  readonly nextCardSeq: number;
}

export interface MoveResolution {
  readonly state: DungeonState;
  readonly feedback: readonly FeedbackBadge[];
  readonly eventMessage: EventMessage | null;
  readonly soundCue: MoveSoundCue;
  readonly bossSpawned: boolean;
}

export interface OracleRecommendation {
  readonly targetIndex: number;
  readonly reasonKey: string;
  readonly reasonParams: Record<string, string | number>;
}

const BOARD_SIZE = 9;
const GRID_DIM = 3;
const BOSS_INTERVAL_TURNS = 15;

export function normalizeDungeonMode(modeId: string): DungeonMode {
  return modeId === 'rogue' ? 'rogue' : 'classic';
}

export function hashSeedToUint32(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 0x9e3779b9 : h;
}

function nextRandom(rngState: number): { readonly value: number; readonly nextState: number } {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

function randInt(
  rngState: number,
  min: number,
  max: number,
): { readonly value: number; readonly nextState: number } {
  const step = nextRandom(rngState);
  const span = Math.max(1, max - min + 1);
  return {
    value: min + Math.floor(step.value * span),
    nextState: step.nextState,
  };
}

export function indexToCoords(index: number): { readonly row: number; readonly col: number } {
  return {
    row: Math.floor(index / GRID_DIM),
    col: index % GRID_DIM,
  };
}

export function coordsToIndex(row: number, col: number): number | null {
  if (row < 0 || row >= GRID_DIM || col < 0 || col >= GRID_DIM) {
    return null;
  }
  return row * GRID_DIM + col;
}

export function isAdjacent(a: number, b: number): boolean {
  const ca = indexToCoords(a);
  const cb = indexToCoords(b);
  return Math.abs(ca.row - cb.row) + Math.abs(ca.col - cb.col) === 1;
}

export function getAdjacentIndices(index: number): readonly number[] {
  const { row, col } = indexToCoords(index);
  const candidates: readonly (readonly [number, number])[] = [
    [row - 1, col],
    [row + 1, col],
    [row, col - 1],
    [row, col + 1],
  ];
  const result: number[] = [];
  for (const [r, c] of candidates) {
    const idx = coordsToIndex(r, c);
    if (idx !== null) {
      result.push(idx);
    }
  }
  return result;
}

export function getCardNameKey(card: DungeonCard, mode: DungeonMode): string {
  switch (card.kind) {
    case 'hero':
      return mode === 'rogue' ? 'cards.heroRogue' : 'cards.heroKnight';
    case 'monster':
      return `cards.${card.monsterKind ?? 'slime'}`;
    case 'weapon':
      return `cards.${card.weaponKind ?? 'sword'}`;
    case 'shield':
      return 'cards.shield';
    case 'potion':
      return 'cards.potion';
    case 'gold':
      return 'cards.gold';
    case 'ruby':
      return 'cards.ruby';
    case 'chest':
      return 'cards.chest';
    case 'trap':
      return card.armed ? 'cards.trapArmed' : 'cards.trapSafe';
    case 'scroll':
      return 'cards.scroll';
  }
}

export function getWeaponNameKey(kind: WeaponKind | null): string {
  if (!kind) return 'hud.emptySlot';
  return `cards.${kind}`;
}

export function getEffectiveWeaponPower(weapon: number, mode: DungeonMode): number {
  if (weapon <= 0) return 0;
  return mode === 'rogue' ? Math.ceil(weapon * 1.5) : weapon;
}

function createCardId(seq: number): string {
  return `dc-card-${seq}`;
}

function generateDungeonCard(
  rngState: number,
  seq: number,
  floor: number,
  forceBoss: boolean,
  isInitialBoard: boolean,
): { readonly card: DungeonCard; readonly nextState: number; readonly nextSeq: number } {
  const id = createCardId(seq);
  const nextSeq = seq + 1;

  if (forceBoss) {
    const bossHp = 11 + floor * 4;
    return {
      card: {
        id,
        kind: 'monster',
        monsterKind: 'dragon',
        value: bossHp,
        isBoss: true,
      },
      nextState: rngState,
      nextSeq,
    };
  }

  let rng = rngState;
  const rollStep = nextRandom(rng);
  rng = rollStep.nextState;
  const roll = rollStep.value;

  // Balanced distribution for engaging 3x3 tactical decisions
  if (roll < 0.36) {
    // Monster
    const tierStep = nextRandom(rng);
    rng = tierStep.nextState;
    const t = tierStep.value;
    let monsterKind: MonsterKind = 'slime';
    let baseMin = 2;
    let baseMax = 4;

    if (t < 0.36 || isInitialBoard) {
      monsterKind = 'slime';
      baseMin = 2 + Math.floor((floor - 1) * 0.8);
      baseMax = 4 + floor;
    } else if (t < 0.66) {
      monsterKind = 'skeleton';
      baseMin = 3 + floor;
      baseMax = 6 + floor;
    } else if (t < 0.86) {
      monsterKind = 'orc';
      baseMin = 4 + floor;
      baseMax = 8 + Math.floor(floor * 1.3);
    } else {
      monsterKind = 'vampire';
      baseMin = 5 + floor;
      baseMax = 9 + Math.floor(floor * 1.5);
    }

    const valStep = randInt(rng, baseMin, baseMax);
    rng = valStep.nextState;
    return {
      card: { id, kind: 'monster', monsterKind, value: valStep.value },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.51) {
    // Weapon
    const kindStep = randInt(rng, 0, 2);
    rng = kindStep.nextState;
    const weaponKinds: readonly WeaponKind[] = ['sword', 'axe', 'staff'];
    const weaponKind = weaponKinds[kindStep.value] ?? 'sword';
    const powerStep = randInt(rng, 3 + Math.floor(floor * 0.7), 6 + floor);
    rng = powerStep.nextState;
    return {
      card: { id, kind: 'weapon', weaponKind, value: powerStep.value },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.62) {
    // Shield
    const armorStep = randInt(rng, 2 + Math.floor(floor * 0.5), 5 + Math.floor(floor * 0.8));
    rng = armorStep.nextState;
    return {
      card: { id, kind: 'shield', value: armorStep.value },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.75) {
    // Potion
    const healStep = randInt(rng, 3, 6 + Math.min(3, Math.floor(floor / 2)));
    rng = healStep.nextState;
    return {
      card: { id, kind: 'potion', value: healStep.value },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.86) {
    // Gold or Ruby
    const rubyStep = nextRandom(rng);
    rng = rubyStep.nextState;
    if (rubyStep.value < 0.28) {
      const valStep = randInt(rng, 10 + floor * 2, 18 + floor * 3);
      rng = valStep.nextState;
      return {
        card: { id, kind: 'ruby', value: valStep.value },
        nextState: rng,
        nextSeq,
      };
    }
    const valStep = randInt(rng, 4 + floor, 9 + floor * 2);
    rng = valStep.nextState;
    return {
      card: { id, kind: 'gold', value: valStep.value },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.92) {
    // Treasure Chest
    return {
      card: { id, kind: 'chest', value: 1 },
      nextState: rng,
      nextSeq,
    };
  }

  if (roll < 0.965) {
    // Spike Trap (toggles armed/safe each turn)
    const armedStep = nextRandom(rng);
    rng = armedStep.nextState;
    const dmgStep = randInt(rng, 2 + Math.floor(floor * 0.6), 4 + floor);
    rng = dmgStep.nextState;
    return {
      card: {
        id,
        kind: 'trap',
        value: dmgStep.value,
        armed: isInitialBoard ? false : armedStep.value < 0.5,
      },
      nextState: rng,
      nextSeq,
    };
  }

  // Fireball Scroll
  const dmgStep = randInt(rng, 4 + floor, 7 + floor);
  rng = dmgStep.nextState;
  return {
    card: { id, kind: 'scroll', value: dmgStep.value },
    nextState: rng,
    nextSeq,
  };
}

export function createInitialDungeonState(seed: string, mode: DungeonMode): DungeonState {
  let rng = hashSeedToUint32(`${seed}:${mode}`);
  let seq = 1;
  const maxHp = mode === 'rogue' ? 8 : 12;
  const heroIndex = 4; // Center of 3x3 board

  const board: DungeonCard[] = [];
  for (let i = 0; i < BOARD_SIZE; i += 1) {
    if (i === heroIndex) {
      board.push({ id: createCardId(seq), kind: 'hero', value: maxHp });
      seq += 1;
    } else if (i === 1) {
      // Guarantee a starter sword nearby so first turns feel empowering
      board.push({ id: createCardId(seq), kind: 'weapon', weaponKind: 'sword', value: 4 });
      seq += 1;
    } else if (i === 3) {
      // Guarantee a starter potion nearby
      board.push({ id: createCardId(seq), kind: 'potion', value: 4 });
      seq += 1;
    } else if (i === 5) {
      // Guarantee a starter slime nearby
      board.push({ id: createCardId(seq), kind: 'monster', monsterKind: 'slime', value: 3 });
      seq += 1;
    } else {
      const gen = generateDungeonCard(rng, seq, 1, false, true);
      board.push(gen.card);
      rng = gen.nextState;
      seq = gen.nextSeq;
    }
  }

  return {
    mode,
    board,
    heroIndex,
    hp: maxHp,
    maxHp,
    weapon: 0,
    weaponKind: null,
    shield: 0,
    gold: 0,
    turn: 0,
    floor: 1,
    monstersSlain: 0,
    bossesSlain: 0,
    maxWeapon: 0,
    gameOver: false,
    rngState: rng,
    nextCardSeq: seq,
  };
}

export function simulateCombat(
  hp: number,
  shield: number,
  weapon: number,
  monsterPower: number,
  mode: DungeonMode,
): {
  readonly nextHp: number;
  readonly nextShield: number;
  readonly nextWeapon: number;
  readonly hpDamage: number;
  readonly shieldAbsorbed: number;
  readonly usedCrit: boolean;
} {
  const effectiveWeapon = getEffectiveWeaponPower(weapon, mode);
  const usedCrit = mode === 'rogue' && weapon > 0;
  const leftover = Math.max(0, monsterPower - effectiveWeapon);
  const nextWeapon = weapon > 0 ? Math.max(0, weapon - monsterPower) : 0;
  const shieldAbsorbed = Math.min(shield, leftover);
  const nextShield = shield - shieldAbsorbed;
  const hpDamage = leftover - shieldAbsorbed;
  const nextHp = Math.max(0, hp - hpDamage);

  return {
    nextHp,
    nextShield,
    nextWeapon,
    hpDamage,
    shieldAbsorbed,
    usedCrit,
  };
}

export function resolveDungeonMove(
  state: DungeonState,
  targetIndex: number,
): MoveResolution | null {
  if (state.gameOver) return null;
  if (targetIndex < 0 || targetIndex >= BOARD_SIZE) return null;
  if (!isAdjacent(state.heroIndex, targetIndex)) return null;

  const targetCard = state.board[targetIndex];
  const heroCard = state.board[state.heroIndex];
  if (!targetCard || !heroCard) return null;

  const goldMultiplier = state.mode === 'rogue' ? 2 : 1;
  let rng = state.rngState;
  let seq = state.nextCardSeq;
  let hp = state.hp;
  let weapon = state.weapon;
  let weaponKind = state.weaponKind;
  let shield = state.shield;
  let gold = state.gold;
  let monstersSlain = state.monstersSlain;
  let bossesSlain = state.bossesSlain;
  let maxWeapon = state.maxWeapon;

  const feedback: FeedbackBadge[] = [];
  let eventMessage: EventMessage | null = null;
  let soundCue: MoveSoundCue = 'move';
  const nextBoard = state.board.slice();

  const pushBadge = (text: string, tone: FeedbackBadge['tone'], cellIndex: number) => {
    feedback.push({
      id: `fb-${state.turn + 1}-${feedback.length}-${cellIndex}`,
      text,
      tone,
      cellIndex,
    });
  };

  switch (targetCard.kind) {
    case 'monster': {
      const combat = simulateCombat(hp, shield, weapon, targetCard.value, state.mode);
      hp = combat.nextHp;
      shield = combat.nextShield;
      weapon = combat.nextWeapon;
      if (weapon === 0) {
        weaponKind = null;
      }

      if (combat.usedCrit) {
        pushBadge('CRIT!', 'crit', targetIndex);
      }
      if (combat.hpDamage > 0) {
        pushBadge(`-${combat.hpDamage} HP`, 'damage', targetIndex);
        soundCue = 'hit';
      } else {
        soundCue = 'combo';
      }

      if (hp > 0) {
        monstersSlain += 1;
        const baseDrop = targetCard.isBoss
          ? targetCard.value * 3
          : Math.max(2, Math.ceil(targetCard.value * 1.4));
        const earned = baseDrop * goldMultiplier;
        gold += earned;
        pushBadge(`+${earned}g`, 'gold', targetIndex);

        if (targetCard.isBoss) {
          bossesSlain += 1;
          soundCue = 'level_up';
          eventMessage = {
            key: 'events.bossSlain',
            params: { gold: earned },
            tone: 'success',
          };
        }
      }
      break;
    }

    case 'weapon': {
      const incoming = targetCard.value;
      if (incoming > weapon) {
        weapon = incoming;
        weaponKind = targetCard.weaponKind ?? 'sword';
        maxWeapon = Math.max(maxWeapon, weapon);
        pushBadge(`${weapon} ATK`, 'weapon', targetIndex);
      } else {
        const bonusGold = Math.max(2, Math.floor(incoming / 2)) * goldMultiplier;
        gold += bonusGold;
        pushBadge(`+${bonusGold}g`, 'gold', targetIndex);
      }
      soundCue = 'score';
      break;
    }

    case 'shield': {
      const incoming = targetCard.value;
      const nextShieldVal =
        incoming > shield ? incoming : Math.min(state.maxHp, shield + Math.ceil(incoming / 2));
      const gain = Math.max(1, nextShieldVal - shield);
      shield = nextShieldVal;
      pushBadge(`+${gain} DEF`, 'shield', targetIndex);
      soundCue = 'score';
      break;
    }

    case 'potion': {
      const healed = Math.min(state.maxHp - hp, targetCard.value);
      hp = Math.min(state.maxHp, hp + targetCard.value);
      if (healed > 0) {
        pushBadge(`+${healed} HP`, 'heal', targetIndex);
      } else {
        const bonusGold = 3 * goldMultiplier;
        gold += bonusGold;
        pushBadge(`+${bonusGold}g`, 'gold', targetIndex);
      }
      soundCue = 'score';
      break;
    }

    case 'gold':
    case 'ruby': {
      const earned = targetCard.value * goldMultiplier;
      gold += earned;
      pushBadge(`+${earned}g`, 'gold', targetIndex);
      soundCue = 'score';
      break;
    }

    case 'chest': {
      const lootRoll = nextRandom(rng);
      rng = lootRoll.nextState;
      if (lootRoll.value < 0.35) {
        const goldVal = randInt(rng, 10 + state.floor * 3, 20 + state.floor * 4);
        rng = goldVal.nextState;
        const earned = goldVal.value * goldMultiplier;
        gold += earned;
        pushBadge(`+${earned}g`, 'gold', targetIndex);
        eventMessage = { key: 'events.lootGold', params: { gold: earned }, tone: 'success' };
      } else if (lootRoll.value < 0.62) {
        const wKinds: readonly WeaponKind[] = ['sword', 'axe', 'staff'];
        const wIdx = randInt(rng, 0, 2);
        rng = wIdx.nextState;
        const wKind = wKinds[wIdx.value] ?? 'sword';
        const wPow = randInt(rng, 5 + state.floor, 8 + state.floor);
        rng = wPow.nextState;
        if (wPow.value > weapon) {
          weapon = wPow.value;
          weaponKind = wKind;
          maxWeapon = Math.max(maxWeapon, weapon);
        } else {
          weapon += 2;
          maxWeapon = Math.max(maxWeapon, weapon);
        }
        pushBadge(`${weapon} ATK`, 'weapon', targetIndex);
        eventMessage = {
          key: 'events.lootWeapon',
          params: { name: wKind, power: weapon },
          tone: 'success',
        };
      } else if (lootRoll.value < 0.82) {
        const armorVal = randInt(rng, 4 + Math.floor(state.floor * 0.7), 7 + state.floor);
        rng = armorVal.nextState;
        shield = Math.max(shield, armorVal.value);
        pushBadge(`+${shield} DEF`, 'shield', targetIndex);
        eventMessage = { key: 'events.lootShield', params: { armor: shield }, tone: 'info' };
      } else {
        const healAmt = Math.min(state.maxHp - hp, 6);
        hp = Math.min(state.maxHp, hp + 6);
        pushBadge(`+${Math.max(1, healAmt)} HP`, 'heal', targetIndex);
        eventMessage = { key: 'events.lootHeal', params: { heal: 6 }, tone: 'success' };
      }
      soundCue = 'level_up';
      break;
    }

    case 'trap': {
      if (targetCard.armed) {
        const shieldAbsorb = Math.min(shield, targetCard.value);
        shield -= shieldAbsorb;
        const hpDmg = targetCard.value - shieldAbsorb;
        hp = Math.max(0, hp - hpDmg);
        if (hpDmg > 0) {
          pushBadge(`-${hpDmg} HP`, 'damage', targetIndex);
        } else {
          pushBadge(`-${shieldAbsorb} DEF`, 'shield', targetIndex);
        }
        soundCue = 'hit';
      } else {
        const earned = 3 * goldMultiplier;
        gold += earned;
        pushBadge(`+${earned}g`, 'gold', targetIndex);
        soundCue = 'move';
      }
      break;
    }

    case 'scroll': {
      const fireDmg = targetCard.value;
      let hitCount = 0;
      let slainCount = 0;
      for (let i = 0; i < nextBoard.length; i += 1) {
        const cell = nextBoard[i];
        if (!cell || cell.kind !== 'monster' || i === targetIndex) continue;
        hitCount += 1;
        const remaining = cell.value - fireDmg;
        if (remaining <= 0) {
          slainCount += 1;
          monstersSlain += 1;
          if (cell.isBoss) {
            bossesSlain += 1;
          }
          const drop = cell.isBoss ? cell.value * 2 : Math.max(4, Math.ceil(cell.value * 1.2));
          nextBoard[i] = {
            id: createCardId(seq),
            kind: cell.isBoss ? 'ruby' : 'gold',
            value: drop,
          };
          seq += 1;
          pushBadge(`-${fireDmg}`, 'fire', i);
        } else {
          nextBoard[i] = { ...cell, value: remaining };
          pushBadge(`-${fireDmg}`, 'fire', i);
        }
      }
      if (hitCount > 0) {
        soundCue = 'combo';
        eventMessage = {
          key: 'events.fireball',
          params: { count: hitCount, slain: slainCount },
          tone: 'success',
        };
      } else {
        const bonusGold = 4 * goldMultiplier;
        gold += bonusGold;
        pushBadge(`+${bonusGold}g`, 'gold', targetIndex);
        soundCue = 'score';
      }
      break;
    }

    case 'hero':
      break;
  }

  const nextTurn = state.turn + 1;
  const nextFloor = Math.floor(nextTurn / BOSS_INTERVAL_TURNS) + 1;
  const gameOver = hp <= 0;

  if (gameOver) {
    soundCue = 'game_over';
    nextBoard[targetIndex] = { ...heroCard, value: 0 };
    return {
      state: {
        ...state,
        board: nextBoard,
        heroIndex: targetIndex,
        hp: 0,
        weapon,
        weaponKind,
        shield,
        gold,
        turn: nextTurn,
        floor: nextFloor,
        monstersSlain,
        bossesSlain,
        maxWeapon,
        gameOver: true,
        rngState: rng,
        nextCardSeq: seq,
      },
      feedback,
      eventMessage,
      soundCue,
      bossSpawned: false,
    };
  }

  // Toggle existing traps on the board before sliding/spawning
  for (let i = 0; i < nextBoard.length; i += 1) {
    const cell = nextBoard[i];
    if (cell && cell.kind === 'trap' && i !== targetIndex) {
      nextBoard[i] = { ...cell, armed: !cell.armed };
    }
  }

  // Classic 3x3 trailing slide
  const heroCoords = indexToCoords(state.heroIndex);
  const targetCoords = indexToCoords(targetIndex);
  const dr = targetCoords.row - heroCoords.row;
  const dc = targetCoords.col - heroCoords.col;

  const behindIndex = coordsToIndex(heroCoords.row - dr, heroCoords.col - dc);
  let slideSourceIndex: number | null = behindIndex;

  if (slideSourceIndex === null) {
    const perpA = coordsToIndex(heroCoords.row + dc, heroCoords.col + dr);
    const perpB = coordsToIndex(heroCoords.row - dc, heroCoords.col - dr);
    if (perpA !== null && perpB !== null) {
      const pick = nextRandom(rng);
      rng = pick.nextState;
      slideSourceIndex = pick.value < 0.5 ? perpA : perpB;
    } else {
      slideSourceIndex = perpA ?? perpB;
    }
  }

  // Move hero to targetIndex
  nextBoard[targetIndex] = { ...heroCard, value: hp };

  // Check if a Dragon Boss should spawn
  const hasDragonOnBoard = nextBoard.some(
    (c, idx) => idx !== targetIndex && c.kind === 'monster' && c.isBoss,
  );
  const shouldSpawnBoss = nextTurn > 0 && nextTurn % BOSS_INTERVAL_TURNS === 0 && !hasDragonOnBoard;

  const spawned = generateDungeonCard(rng, seq, nextFloor, shouldSpawnBoss, false);
  rng = spawned.nextState;
  seq = spawned.nextSeq;

  if (slideSourceIndex !== null && slideSourceIndex !== targetIndex) {
    const slidingCard = nextBoard[slideSourceIndex];
    if (slidingCard) {
      nextBoard[state.heroIndex] = slidingCard;
      nextBoard[slideSourceIndex] = spawned.card;
    } else {
      nextBoard[state.heroIndex] = spawned.card;
    }
  } else {
    nextBoard[state.heroIndex] = spawned.card;
  }

  if (shouldSpawnBoss) {
    eventMessage = {
      key: 'events.bossSpawn',
      params: { floor: nextFloor },
      tone: 'warning',
    };
  }

  return {
    state: {
      ...state,
      board: nextBoard,
      heroIndex: targetIndex,
      hp,
      weapon,
      weaponKind,
      shield,
      gold,
      turn: nextTurn,
      floor: nextFloor,
      monstersSlain,
      bossesSlain,
      maxWeapon,
      gameOver: false,
      rngState: rng,
      nextCardSeq: seq,
    },
    feedback,
    eventMessage,
    soundCue,
    bossSpawned: shouldSpawnBoss,
  };
}

export function computeOracleRecommendation(state: DungeonState): OracleRecommendation | null {
  if (state.gameOver) return null;
  const adjacent = getAdjacentIndices(state.heroIndex);
  if (adjacent.length === 0) return null;

  const goldMultiplier = state.mode === 'rogue' ? 2 : 1;
  const monstersOnBoard = state.board.filter((c) => c.kind === 'monster').length;
  const bossOnBoard = state.board.some((c) => c.kind === 'monster' && c.isBoss);
  const hpRatio = state.hp / state.maxHp;

  let bestScore = -Infinity;
  let bestRec: OracleRecommendation | null = null;

  for (const idx of adjacent) {
    const card = state.board[idx];
    if (!card || card.kind === 'hero') continue;

    let score = 0;
    let reasonKey = 'oracle.reason.survive';
    let reasonParams: Record<string, string | number> = { damage: 0 };

    switch (card.kind) {
      case 'potion': {
        const healAmount = Math.min(state.maxHp - state.hp, card.value);
        if (hpRatio <= 0.45 && healAmount > 0) {
          score = 1200 + healAmount * 45;
          reasonKey = 'oracle.reason.heal';
          reasonParams = { amount: healAmount };
        } else if (healAmount > 0) {
          score = 420 + healAmount * 30;
          reasonKey = 'oracle.reason.heal';
          reasonParams = { amount: healAmount };
        } else {
          score = 180;
          reasonKey = 'oracle.reason.gold';
          reasonParams = { gold: 3 * goldMultiplier };
        }
        break;
      }

      case 'scroll': {
        if (monstersOnBoard >= 2 || bossOnBoard) {
          score = 950 + monstersOnBoard * 120 + (bossOnBoard ? 250 : 0);
          reasonKey = 'oracle.reason.scroll';
          reasonParams = { count: monstersOnBoard };
        } else if (monstersOnBoard === 1) {
          score = 480;
          reasonKey = 'oracle.reason.scroll';
          reasonParams = { count: 1 };
        } else {
          score = 210;
          reasonKey = 'oracle.reason.gold';
          reasonParams = { gold: 4 * goldMultiplier };
        }
        break;
      }

      case 'weapon': {
        if (card.value > state.weapon) {
          const upgrade = card.value - state.weapon;
          score = 680 + upgrade * 55 + (state.weapon === 0 ? 220 : 0);
          reasonKey = 'oracle.reason.weapon';
          reasonParams = { name: card.weaponKind ?? 'sword', power: card.value };
        } else {
          const bonusGold = Math.max(2, Math.floor(card.value / 2)) * goldMultiplier;
          score = 220 + bonusGold * 4;
          reasonKey = 'oracle.reason.gold';
          reasonParams = { gold: bonusGold };
        }
        break;
      }

      case 'shield': {
        const nextShieldVal =
          card.value > state.shield
            ? card.value
            : Math.min(state.maxHp, state.shield + Math.ceil(card.value / 2));
        const gain = nextShieldVal - state.shield;
        if (gain > 0) {
          score = 540 + gain * 55 + (bossOnBoard ? 140 : 0) + (hpRatio < 0.6 ? 120 : 0);
          reasonKey = 'oracle.reason.shield';
          reasonParams = { armor: gain };
        } else {
          score = 140;
          reasonKey = 'oracle.reason.survive';
          reasonParams = { damage: 0 };
        }
        break;
      }

      case 'chest': {
        score = 620 + (hpRatio < 0.5 ? 60 : 0);
        reasonKey = 'oracle.reason.chest';
        reasonParams = {};
        break;
      }

      case 'ruby':
      case 'gold': {
        const earned = card.value * goldMultiplier;
        score = 460 + earned * 6;
        reasonKey = 'oracle.reason.gold';
        reasonParams = { gold: earned };
        break;
      }

      case 'trap': {
        if (!card.armed) {
          const earned = 3 * goldMultiplier;
          score = 490 + earned * 5;
          reasonKey = 'oracle.reason.safeTrap';
          reasonParams = { gold: earned };
        } else {
          const shieldAbsorb = Math.min(state.shield, card.value);
          const hpDmg = card.value - shieldAbsorb;
          if (state.hp - hpDmg <= 0) {
            score = -100000 - hpDmg * 100;
          } else {
            score = -250 - hpDmg * 90 - shieldAbsorb * 20;
          }
          reasonKey = 'oracle.reason.survive';
          reasonParams = { damage: hpDmg };
        }
        break;
      }

      case 'monster': {
        const combat = simulateCombat(state.hp, state.shield, state.weapon, card.value, state.mode);
        const dropGold =
          (card.isBoss ? card.value * 3 : Math.max(2, Math.ceil(card.value * 1.4))) *
          goldMultiplier;

        if (combat.nextHp <= 0) {
          score = -100000 - combat.hpDamage * 100;
          reasonKey = 'oracle.reason.survive';
          reasonParams = { damage: combat.hpDamage };
        } else if (card.isBoss && combat.nextHp >= 3) {
          score = 1050 + dropGold * 5 - combat.hpDamage * 45;
          reasonKey = 'oracle.reason.bossKill';
          reasonParams = { gold: dropGold };
        } else if (combat.hpDamage === 0) {
          score = 590 + dropGold * 8 - combat.shieldAbsorbed * 15;
          reasonKey = 'oracle.reason.killSafe';
          reasonParams = { enemy: card.monsterKind ?? 'slime' };
        } else {
          score = 180 + dropGold * 5 - combat.hpDamage * 85 - (combat.nextHp <= 2 ? 400 : 0);
          reasonKey = 'oracle.reason.survive';
          reasonParams = { damage: combat.hpDamage };
        }
        break;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestRec = {
        targetIndex: idx,
        reasonKey,
        reasonParams,
      };
    }
  }

  return bestRec;
}
