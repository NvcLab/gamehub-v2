import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  Anchor,
  BookOpen,
  Crosshair,
  Flame,
  Play,
  RotateCw,
  Shield,
  Shuffle,
  Trash2,
  Trophy,
  Waves,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

const BOARD_SIZE = 10;
const COL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
const FLEET_SPEC = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1] as const;
const SHIP_GROUPS = [
  { length: 4, count: 1, key: 'battleship' },
  { length: 3, count: 2, key: 'cruiser' },
  { length: 2, count: 3, key: 'destroyer' },
  { length: 1, count: 4, key: 'patrol' },
] as const;

type GameMode = 'classic' | 'salvo';
type Phase = 'placement' | 'battle' | 'finished';
type ShotCell = 'unknown' | 'miss' | 'hit' | 'sunk';
type MobileTab = 'enemy' | 'own';

interface Ship {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly horizontal: boolean;
  readonly sunk: boolean;
}

interface Coord {
  readonly x: number;
  readonly y: number;
}

interface LastShotInfo {
  readonly by: 'player' | 'bot';
  readonly x: number;
  readonly y: number;
  readonly result: 'miss' | 'hit' | 'sunk';
}

function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

function createEmptyShots(): ShotCell[][] {
  return Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => 'unknown' as ShotCell),
  );
}

function getShipCells(ship: Pick<Ship, 'x' | 'y' | 'length' | 'horizontal'>): Coord[] {
  const cells: Coord[] = [];
  for (let i = 0; i < ship.length; i += 1) {
    cells.push({
      x: ship.horizontal ? ship.x + i : ship.x,
      y: ship.horizontal ? ship.y : ship.y + i,
    });
  }
  return cells;
}

function buildShipGrid(ships: readonly Ship[]): (number | null)[][] {
  const grid: (number | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null),
  );
  for (const ship of ships) {
    for (const { x, y } of getShipCells(ship)) {
      if (y >= 0 && y < BOARD_SIZE && x >= 0 && x < BOARD_SIZE) {
        const row = grid[y];
        if (row) row[x] = ship.id;
      }
    }
  }
  return grid;
}

function canPlaceShip(
  ships: readonly Ship[],
  x: number,
  y: number,
  length: number,
  horizontal: boolean,
): boolean {
  const endX = horizontal ? x + length : x + 1;
  const endY = horizontal ? y + 1 : y + length;
  if (x < 0 || y < 0 || endX > BOARD_SIZE || endY > BOARD_SIZE) {
    return false;
  }

  const occupied = new Set<string>();
  for (const ship of ships) {
    for (const c of getShipCells(ship)) {
      occupied.add(`${c.x},${c.y}`);
    }
  }

  for (let cy = Math.max(0, y - 1); cy <= Math.min(BOARD_SIZE - 1, endY); cy += 1) {
    for (let cx = Math.max(0, x - 1); cx <= Math.min(BOARD_SIZE - 1, endX); cx += 1) {
      if (occupied.has(`${cx},${cy}`)) {
        return false;
      }
    }
  }
  return true;
}

function generateRandomFleet(): Ship[] {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const placed: Ship[] = [];
    let ok = true;
    for (let i = 0; i < FLEET_SPEC.length; i += 1) {
      const length = FLEET_SPEC[i] ?? 1;
      const candidates: { x: number; y: number; horizontal: boolean }[] = [];
      for (const horizontal of [true, false]) {
        const maxX = horizontal ? BOARD_SIZE - length : BOARD_SIZE - 1;
        const maxY = horizontal ? BOARD_SIZE - 1 : BOARD_SIZE - length;
        for (let y = 0; y <= maxY; y += 1) {
          for (let x = 0; x <= maxX; x += 1) {
            if (canPlaceShip(placed, x, y, length, horizontal)) {
              candidates.push({ x, y, horizontal });
            }
          }
        }
      }
      if (candidates.length === 0) {
        ok = false;
        break;
      }
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      if (!chosen) {
        ok = false;
        break;
      }
      placed.push({
        id: i + 1,
        x: chosen.x,
        y: chosen.y,
        length,
        horizontal: chosen.horizontal,
        sunk: false,
      });
    }
    if (ok && placed.length === FLEET_SPEC.length) {
      return placed;
    }
  }

  // Deterministic valid fallback.
  return [
    { id: 1, x: 0, y: 0, length: 4, horizontal: true, sunk: false },
    { id: 2, x: 0, y: 2, length: 3, horizontal: true, sunk: false },
    { id: 3, x: 5, y: 2, length: 3, horizontal: true, sunk: false },
    { id: 4, x: 0, y: 4, length: 2, horizontal: true, sunk: false },
    { id: 5, x: 4, y: 4, length: 2, horizontal: true, sunk: false },
    { id: 6, x: 8, y: 4, length: 2, horizontal: true, sunk: false },
    { id: 7, x: 0, y: 6, length: 1, horizontal: true, sunk: false },
    { id: 8, x: 2, y: 6, length: 1, horizontal: true, sunk: false },
    { id: 9, x: 4, y: 6, length: 1, horizontal: true, sunk: false },
    { id: 10, x: 6, y: 6, length: 1, horizontal: true, sunk: false },
  ];
}

function applyShot(
  ships: readonly Ship[],
  shots: readonly (readonly ShotCell[])[],
  x: number,
  y: number,
): {
  readonly nextShips: Ship[];
  readonly nextShots: ShotCell[][];
  readonly result: 'miss' | 'hit' | 'sunk';
} {
  const nextShots = shots.map((row) => [...row]);
  const grid = buildShipGrid(ships);
  const shipId = grid[y]?.[x] ?? null;

  if (shipId === null) {
    const targetRow = nextShots[y];
    if (targetRow) targetRow[x] = 'miss';
    return { nextShips: [...ships], nextShots, result: 'miss' };
  }

  const targetRow = nextShots[y];
  if (targetRow) targetRow[x] = 'hit';

  const targetShip = ships.find((s) => s.id === shipId);
  if (!targetShip) {
    return { nextShips: [...ships], nextShots, result: 'hit' };
  }

  const cells = getShipCells(targetShip);
  const allHit = cells.every((c) => {
    const cell = nextShots[c.y]?.[c.x];
    return cell === 'hit' || cell === 'sunk';
  });

  if (!allHit) {
    return { nextShips: [...ships], nextShots, result: 'hit' };
  }

  const nextShips = ships.map((s) => (s.id === shipId ? { ...s, sunk: true } : s));
  for (const c of cells) {
    const r = nextShots[c.y];
    if (r) r[c.x] = 'sunk';
  }
  for (const c of cells) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const ny = c.y + dy;
        const nx = c.x + dx;
        if (ny >= 0 && ny < BOARD_SIZE && nx >= 0 && nx < BOARD_SIZE) {
          const r = nextShots[ny];
          if (r && r[nx] === 'unknown') {
            r[nx] = 'miss';
          }
        }
      }
    }
  }

  return { nextShips, nextShots, result: 'sunk' };
}

function countUnknown(shots: readonly (readonly ShotCell[])[]): number {
  let count = 0;
  for (const row of shots) {
    for (const cell of row) {
      if (cell === 'unknown') count += 1;
    }
  }
  return count;
}

/**
 * Hunt/Target AI:
 * - Target mode: tracks unsunk hits, locks onto row/column axis once 2+ hits align,
 *   and prioritizes orthogonal neighbors.
 * - Hunt mode: prefers checkerboard parity cells with high open-water clearance
 *   for the largest surviving player ship.
 */
function chooseAiTarget(
  shots: readonly (readonly ShotCell[])[],
  playerShips: readonly Ship[],
): Coord | null {
  const activeHits: Coord[] = [];
  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (shots[y]?.[x] === 'hit') {
        activeHits.push({ x, y });
      }
    }
  }

  const isUnknown = (x: number, y: number) =>
    x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE && shots[y]?.[x] === 'unknown';

  // Target mode: follow up on unsunk hits.
  if (activeHits.length > 0) {
    const axisCandidates: Coord[] = [];
    if (activeHits.length >= 2) {
      const sameRow = activeHits.every((h) => h.y === activeHits[0]?.y);
      const sameCol = activeHits.every((h) => h.x === activeHits[0]?.x);
      if (sameRow && activeHits[0]) {
        const y = activeHits[0].y;
        const minX = Math.min(...activeHits.map((h) => h.x));
        const maxX = Math.max(...activeHits.map((h) => h.x));
        if (isUnknown(minX - 1, y)) axisCandidates.push({ x: minX - 1, y });
        if (isUnknown(maxX + 1, y)) axisCandidates.push({ x: maxX + 1, y });
      } else if (sameCol && activeHits[0]) {
        const x = activeHits[0].x;
        const minY = Math.min(...activeHits.map((h) => h.y));
        const maxY = Math.max(...activeHits.map((h) => h.y));
        if (isUnknown(x, minY - 1)) axisCandidates.push({ x, y: minY - 1 });
        if (isUnknown(x, maxY + 1)) axisCandidates.push({ x, y: maxY + 1 });
      }
    }

    if (axisCandidates.length > 0) {
      return axisCandidates[Math.floor(Math.random() * axisCandidates.length)] ?? null;
    }

    const neighborMap = new Map<string, Coord>();
    const dirs = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
    ];
    for (const hit of activeHits) {
      for (const { dx, dy } of dirs) {
        const nx = hit.x + dx;
        const ny = hit.y + dy;
        if (isUnknown(nx, ny)) {
          neighborMap.set(`${nx},${ny}`, { x: nx, y: ny });
        }
      }
    }
    const neighbors = [...neighborMap.values()];
    if (neighbors.length > 0) {
      return neighbors[Math.floor(Math.random() * neighbors.length)] ?? null;
    }
  }

  // Hunt mode: score each unknown cell by how many placements of remaining ships can cover it.
  const remainingLengths = playerShips.filter((s) => !s.sunk).map((s) => s.length);
  const maxRemaining = remainingLengths.length > 0 ? Math.max(...remainingLengths) : 1;

  let bestScore = -1;
  let bestCells: Coord[] = [];

  for (let y = 0; y < BOARD_SIZE; y += 1) {
    for (let x = 0; x < BOARD_SIZE; x += 1) {
      if (!isUnknown(x, y)) continue;

      let score = 0;
      for (const len of remainingLengths) {
        // Horizontal spans covering (x, y)
        for (
          let startX = Math.max(0, x - len + 1);
          startX <= Math.min(x, BOARD_SIZE - len);
          startX += 1
        ) {
          let fits = true;
          for (let step = 0; step < len; step += 1) {
            if (!isUnknown(startX + step, y)) {
              fits = false;
              break;
            }
          }
          if (fits) score += len;
        }
        // Vertical spans covering (x, y)
        if (len > 1) {
          for (
            let startY = Math.max(0, y - len + 1);
            startY <= Math.min(y, BOARD_SIZE - len);
            startY += 1
          ) {
            let fits = true;
            for (let step = 0; step < len; step += 1) {
              if (!isUnknown(x, startY + step)) {
                fits = false;
                break;
              }
            }
            if (fits) score += len;
          }
        }
      }

      // Checkerboard parity bonus when ships of length >= 2 remain.
      if (maxRemaining >= 2 && (x + y) % 2 === 0) {
        score += 3;
      }

      if (score > bestScore) {
        bestScore = score;
        bestCells = [{ x, y }];
      } else if (score === bestScore) {
        bestCells.push({ x, y });
      }
    }
  }

  if (bestCells.length === 0) return null;
  return bestCells[Math.floor(Math.random() * bestCells.length)] ?? null;
}

export function Game({ sdk }: GameComponentProps) {
  const mode: GameMode = sdk.modeId === 'salvo' ? 'salvo' : 'classic';
  const copy = sdk.env.locale === 'ru' ? ruLocale : enLocale;

  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<Phase>('placement');
  const [playerShips, setPlayerShips] = useState<Ship[]>(() => generateRandomFleet());
  const [enemyShips, setEnemyShips] = useState<Ship[]>([]);
  const [playerShots, setPlayerShots] = useState<ShotCell[][]>(() => createEmptyShots());
  const [aiShots, setAiShots] = useState<ShotCell[][]>(() => createEmptyShots());

  const [selectedLength, setSelectedLength] = useState<number>(4);
  const [horizontal, setHorizontal] = useState<boolean>(true);
  const [hoverCell, setHoverCell] = useState<Coord | null>(null);

  const [turn, setTurn] = useState<'player' | 'bot'>('player');
  const [shotsRemaining, setShotsRemaining] = useState<number>(1);
  const [winner, setWinner] = useState<'player' | 'bot' | null>(null);
  const [lastShot, setLastShot] = useState<LastShotInfo | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('enemy');
  const [showRules, setShowRules] = useState(false);

  const [shotsFired, setShotsFired] = useState(0);
  const [hitsLanded, setHitsLanded] = useState(0);
  const [winStreak, setWinStreak] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const runTokenRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(Date.now());
  const submittedRef = useRef<boolean>(false);

  const startRunSession = useCallback(
    async (targetMode: GameMode) => {
      try {
        const res = await sdk.runs.start(targetMode);
        runTokenRef.current = res.runToken;
      } catch {
        runTokenRef.current = null;
      }
    },
    [sdk.runs],
  );

  const resetToPlacement = useCallback(() => {
    setPhase('placement');
    setPlayerShips(generateRandomFleet());
    setEnemyShips([]);
    setPlayerShots(createEmptyShots());
    setAiShots(createEmptyShots());
    setTurn('player');
    setShotsRemaining(1);
    setWinner(null);
    setLastShot(null);
    setShotsFired(0);
    setHitsLanded(0);
    setHoverCell(null);
    submittedRef.current = false;
    startedAtRef.current = Date.now();
    void startRunSession(mode);
  }, [mode, startRunSession]);

  useEffect(() => sdk.hud.onPauseChange(setPaused), [sdk.hud]);
  useEffect(() => sdk.hud.onRestart(() => resetToPlacement()), [resetToPlacement, sdk.hud]);

  useEffect(() => {
    resetToPlacement();
  }, [resetToPlacement]);

  const playerShipsLeft = useMemo(() => playerShips.filter((s) => !s.sunk).length, [playerShips]);
  const enemyShipsLeft = useMemo(() => enemyShips.filter((s) => !s.sunk).length, [enemyShips]);
  const accuracyPct = shotsFired > 0 ? Math.round((hitsLanded / shotsFired) * 100) : 0;

  useEffect(() => {
    const isRu = sdk.env.locale === 'ru';
    sdk.hud.setScore(winStreak, isRu ? `${winStreak} сер.` : `${winStreak} streak`);
    sdk.hud.setMetrics([
      { label: copy.hud.shots, value: shotsFired },
      { label: copy.hud.accuracy, value: `${accuracyPct}%` },
    ]);
  }, [
    accuracyPct,
    copy.hud.accuracy,
    copy.hud.shots,
    sdk.env.locale,
    sdk.hud,
    shotsFired,
    winStreak,
  ]);

  // Keyboard shortcut: KeyR rotates ship during placement (uses KeyboardEvent.code; reserves KeyF).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (paused || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      ) {
        return;
      }
      if (event.code === 'KeyR' && phase === 'placement') {
        event.preventDefault();
        setHorizontal((h) => !h);
      } else if (event.code === 'Escape' && showRules) {
        event.preventDefault();
        setShowRules(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paused, phase, showRules]);

  const remainingByLength = useMemo(() => {
    const counts = new Map<number, number>();
    for (const group of SHIP_GROUPS) {
      const placed = playerShips.filter((s) => s.length === group.length).length;
      counts.set(group.length, Math.max(0, group.count - placed));
    }
    return counts;
  }, [playerShips]);

  const nextAvailableLength = useCallback((ships: readonly Ship[]): number => {
    for (const group of SHIP_GROUPS) {
      const placed = ships.filter((s) => s.length === group.length).length;
      if (placed < group.count) return group.length;
    }
    return 1;
  }, []);

  const playerShipGrid = useMemo(() => buildShipGrid(playerShips), [playerShips]);

  const previewInfo = useMemo(() => {
    if (phase !== 'placement' || !hoverCell) {
      return { cells: new Set<string>(), valid: false };
    }
    const rem = remainingByLength.get(selectedLength) ?? 0;
    if (rem <= 0) {
      return { cells: new Set<string>(), valid: false };
    }
    const valid = canPlaceShip(playerShips, hoverCell.x, hoverCell.y, selectedLength, horizontal);
    const cells = new Set<string>();
    for (let i = 0; i < selectedLength; i += 1) {
      const cx = horizontal ? hoverCell.x + i : hoverCell.x;
      const cy = horizontal ? hoverCell.y : hoverCell.y + i;
      if (cx >= 0 && cx < BOARD_SIZE && cy >= 0 && cy < BOARD_SIZE) {
        cells.add(`${cx},${cy}`);
      }
    }
    return { cells, valid };
  }, [horizontal, hoverCell, phase, playerShips, remainingByLength, selectedLength]);

  const handlePlacementCellClick = (x: number, y: number) => {
    if (phase !== 'placement' || paused) return;
    const existingId = playerShipGrid[y]?.[x] ?? null;
    if (existingId !== null) {
      const removed = playerShips.find((s) => s.id === existingId);
      const next = playerShips.filter((s) => s.id !== existingId);
      setPlayerShips(next);
      if (removed) setSelectedLength(removed.length);
      sdk.audio.playCue?.('click');
      return;
    }

    const rem = remainingByLength.get(selectedLength) ?? 0;
    if (rem <= 0) return;
    if (!canPlaceShip(playerShips, x, y, selectedLength, horizontal)) {
      sdk.audio.playCue?.('error');
      sdk.haptics.vibrate('error');
      return;
    }

    const nextId = playerShips.reduce((max, s) => Math.max(max, s.id), 0) + 1;
    const nextShips: Ship[] = [
      ...playerShips,
      { id: nextId, x, y, length: selectedLength, horizontal, sunk: false },
    ];
    setPlayerShips(nextShips);
    sdk.audio.playCue?.('click');
    sdk.haptics.vibrate('tap');
    setSelectedLength(nextAvailableLength(nextShips));
  };

  const handleStartBattle = () => {
    if (playerShips.length !== FLEET_SPEC.length) return;
    const botFleet = generateRandomFleet();
    setEnemyShips(botFleet);
    setPlayerShots(createEmptyShots());
    setAiShots(createEmptyShots());
    setPhase('battle');
    setTurn('player');
    setShotsRemaining(mode === 'salvo' ? FLEET_SPEC.length : 1);
    setLastShot(null);
    setShotsFired(0);
    setHitsLanded(0);
    setMobileTab('enemy');
    startedAtRef.current = Date.now();
    submittedRef.current = false;
    sdk.audio.playCue?.('level_up');
  };

  const finishMatch = useCallback(
    (
      matchWinner: 'player' | 'bot',
      finalShots: number,
      finalHits: number,
      survivingShips: number,
    ) => {
      setPhase('finished');
      setWinner(matchWinner);
      setShotsRemaining(0);

      if (matchWinner === 'player') {
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
        const nextStreak = winStreak + 1;
        setWinStreak(nextStreak);

        if (!submittedRef.current && runTokenRef.current) {
          submittedRef.current = true;
          const acc = finalShots > 0 ? Math.round((finalHits / finalShots) * 100) : 0;
          const score = Math.max(100, 1000 - finalShots * 8 + survivingShips * 40);
          const durationMs = Math.max(5000, Date.now() - startedAtRef.current);
          setSubmitting(true);
          void sdk.runs
            .finish({
              runToken: runTokenRef.current,
              modeId: mode,
              score,
              durationMs,
              metadata: {
                wins: 1,
                win_streak: nextStreak,
                accuracy_pct: acc,
                shots: finalShots,
                hits: finalHits,
                ships_remaining: survivingShips,
                mode,
              },
            })
            .catch(() => {
              // Offline or unauthenticated play continues smoothly.
            })
            .finally(() => {
              setSubmitting(false);
            });
        }
      } else {
        sdk.audio.playCue?.('game_over');
        sdk.haptics.vibrate('error');
        setWinStreak(0);
      }
    },
    [mode, sdk.audio, sdk.haptics, sdk.runs, winStreak],
  );

  const handlePlayerShoot = (x: number, y: number) => {
    if (phase !== 'battle' || turn !== 'player' || paused) return;
    if (playerShots[y]?.[x] !== 'unknown') return;

    const { nextShips, nextShots, result } = applyShot(enemyShips, playerShots, x, y);
    const nextTotalShots = shotsFired + 1;
    const nextTotalHits = hitsLanded + (result === 'miss' ? 0 : 1);

    setEnemyShips(nextShips);
    setPlayerShots(nextShots);
    setShotsFired(nextTotalShots);
    setHitsLanded(nextTotalHits);
    setLastShot({ by: 'player', x, y, result });

    if (result === 'sunk') {
      sdk.audio.playCue?.('combo');
      sdk.haptics.vibrate('success');
    } else if (result === 'hit') {
      sdk.audio.playCue?.('hit');
      sdk.haptics.vibrate('tap');
    } else {
      sdk.audio.playCue?.('click');
    }

    const remainingEnemy = nextShips.filter((s) => !s.sunk).length;
    if (remainingEnemy === 0) {
      finishMatch('player', nextTotalShots, nextTotalHits, playerShipsLeft);
      return;
    }

    if (mode === 'classic') {
      if (result === 'miss') {
        setTurn('bot');
        setShotsRemaining(1);
      }
    } else {
      const unknownLeft = countUnknown(nextShots);
      const nextBudget = Math.min(shotsRemaining - 1, unknownLeft);
      if (nextBudget <= 0) {
        setTurn('bot');
        setShotsRemaining(Math.max(1, remainingEnemy));
      } else {
        setShotsRemaining(nextBudget);
      }
    }
  };

  // Smart AI turn loop.
  useEffect(() => {
    if (phase !== 'battle' || turn !== 'bot' || paused) return;

    const timer = window.setTimeout(() => {
      const target = chooseAiTarget(aiShots, playerShips);
      if (!target) {
        setTurn('player');
        setShotsRemaining(mode === 'salvo' ? Math.max(1, playerShipsLeft) : 1);
        return;
      }

      const { nextShips, nextShots, result } = applyShot(playerShips, aiShots, target.x, target.y);
      setPlayerShips(nextShips);
      setAiShots(nextShots);
      setLastShot({ by: 'bot', x: target.x, y: target.y, result });

      if (result === 'sunk') {
        sdk.audio.playCue?.('error');
        sdk.haptics.vibrate('error');
      } else if (result === 'hit') {
        sdk.audio.playCue?.('hit');
      }

      const remainingPlayer = nextShips.filter((s) => !s.sunk).length;
      if (remainingPlayer === 0) {
        finishMatch('bot', shotsFired, hitsLanded, 0);
        return;
      }

      if (mode === 'classic') {
        if (result === 'miss') {
          setTurn('player');
          setShotsRemaining(1);
        }
      } else {
        const unknownLeft = countUnknown(nextShots);
        const nextBudget = Math.min(shotsRemaining - 1, unknownLeft);
        if (nextBudget <= 0) {
          setTurn('player');
          setShotsRemaining(Math.max(1, remainingPlayer));
        } else {
          setShotsRemaining(nextBudget);
        }
      }
    }, 420);

    return () => window.clearTimeout(timer);
  }, [
    aiShots,
    finishMatch,
    hitsLanded,
    mode,
    paused,
    phase,
    playerShips,
    playerShipsLeft,
    sdk.audio,
    sdk.haptics,
    shotsFired,
    shotsRemaining,
    turn,
  ]);

  const feedbackText = useMemo(() => {
    if (!lastShot) return null;
    if (lastShot.by === 'player') {
      if (lastShot.result === 'sunk') return copy.feedback.sunk;
      if (lastShot.result === 'hit') return copy.feedback.hit;
      return copy.feedback.miss;
    }
    if (lastShot.result === 'sunk') return copy.feedback.enemySunk;
    if (lastShot.result === 'hit') return copy.feedback.enemyHit;
    return copy.feedback.enemyMiss;
  }, [copy.feedback, lastShot]);

  const statusHeadline = useMemo(() => {
    if (phase === 'placement') return copy.phases.placement;
    if (phase === 'finished') {
      return winner === 'player' ? copy.status.victory : copy.status.defeat;
    }
    if (turn === 'bot') return copy.hud.botThinking;
    if (mode === 'salvo') {
      return formatTemplate(copy.hud.yourTurnSalvo, { shots: shotsRemaining });
    }
    return copy.hud.yourTurn;
  }, [copy.hud, copy.phases.placement, copy.status, mode, phase, shotsRemaining, turn, winner]);

  const renderGrid = (kind: 'own' | 'enemy') => {
    const isEnemy = kind === 'enemy';
    const shots = isEnemy ? playerShots : aiShots;
    const isInteractive =
      (phase === 'placement' && !isEnemy && !paused) ||
      (phase === 'battle' && isEnemy && turn === 'player' && !paused);

    return (
      <div className="w-full max-w-[420px] select-none rounded-2xl border border-sky-500/25 bg-card/90 p-2 shadow-sm sm:p-3">
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-foreground sm:text-sm">
            {isEnemy ? (
              <Crosshair className="size-4 text-sky-500" aria-hidden="true" />
            ) : (
              <Shield className="size-4 text-emerald-500" aria-hidden="true" />
            )}
            <span>{isEnemy ? copy.boards.enemyRadar : copy.boards.yourFleet}</span>
          </div>
          {phase !== 'placement' ? (
            <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              {formatTemplate(copy.boards.shipsLeft, {
                count: isEnemy ? enemyShipsLeft : playerShipsLeft,
              })}
            </span>
          ) : (
            <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              {formatTemplate(copy.placement.placedCount, {
                placed: playerShips.length,
                total: FLEET_SPEC.length,
              })}
            </span>
          )}
        </div>

        {/* Column headers A-J */}
        <div className="grid grid-cols-11 gap-[2px] text-center text-[10px] font-semibold text-muted-foreground">
          <div />
          {COL_LABELS.map((label) => (
            <div key={`${kind}-col-${label}`} className="pb-0.5">
              {label}
            </div>
          ))}
        </div>

        {/* 10x10 cells with row numbers 1-10 */}
        <div
          role="application"
          aria-label={isEnemy ? copy.boards.enemyRadar : copy.boards.yourFleet}
          className="grid grid-cols-11 gap-[2px]"
          onMouseLeave={() => {
            if (!isEnemy) setHoverCell(null);
          }}
        >
          {Array.from({ length: BOARD_SIZE }, (_, i) => i).map((y) => (
            <div key={`${kind}-row-wrap-${y}`} className="contents">
              <div className="flex items-center justify-center text-[10px] font-semibold text-muted-foreground">
                {y + 1}
              </div>
              {Array.from({ length: BOARD_SIZE }, (_, i) => i).map((x) => {
                const shot = shots[y]?.[x] ?? 'unknown';
                const hasOwnShip = !isEnemy && playerShipGrid[y]?.[x] !== null;
                const isPreview = !isEnemy && previewInfo.cells.has(`${x},${y}`);
                const isLast =
                  lastShot !== null &&
                  lastShot.x === x &&
                  lastShot.y === y &&
                  ((isEnemy && lastShot.by === 'player') || (!isEnemy && lastShot.by === 'bot'));

                let cellStyle = 'bg-sky-950/5 dark:bg-sky-950/35 border-border/60';
                if (shot === 'sunk') {
                  cellStyle = 'bg-rose-600/85 border-rose-500 text-white';
                } else if (shot === 'hit') {
                  cellStyle = 'bg-amber-500/85 border-amber-400 text-white';
                } else if (shot === 'miss') {
                  cellStyle = 'bg-muted/70 border-border/50 text-muted-foreground';
                } else if (hasOwnShip) {
                  cellStyle = 'bg-sky-600/85 border-sky-500 text-white';
                }

                if (isPreview) {
                  cellStyle = previewInfo.valid
                    ? 'bg-emerald-500/40 border-emerald-500 ring-1 ring-emerald-400'
                    : 'bg-rose-500/40 border-rose-500 ring-1 ring-rose-400';
                }

                const canClick =
                  (phase === 'placement' && !isEnemy && !paused) ||
                  (phase === 'battle' &&
                    isEnemy &&
                    turn === 'player' &&
                    !paused &&
                    shot === 'unknown');

                return (
                  <button
                    key={`${kind}-${x}-${y}`}
                    type="button"
                    disabled={!canClick}
                    aria-label={`${COL_LABELS[x]}${y + 1}`}
                    onMouseEnter={() => {
                      if (phase === 'placement' && !isEnemy) {
                        setHoverCell({ x, y });
                      }
                    }}
                    onClick={() => {
                      if (phase === 'placement' && !isEnemy) {
                        handlePlacementCellClick(x, y);
                      } else if (phase === 'battle' && isEnemy) {
                        handlePlayerShoot(x, y);
                      }
                    }}
                    className={`relative flex aspect-square items-center justify-center rounded-[5px] border transition-all ${cellStyle} ${
                      isLast ? 'ring-2 ring-sky-400 ring-offset-1 ring-offset-background' : ''
                    } ${
                      canClick
                        ? 'cursor-pointer hover:brightness-110 active:scale-95'
                        : isInteractive
                          ? 'cursor-default'
                          : 'cursor-default'
                    }`}
                  >
                    {shot === 'sunk' ? (
                      <Flame className="size-3.5 sm:size-4" aria-hidden="true" />
                    ) : shot === 'hit' ? (
                      <Crosshair className="size-3.5 sm:size-4" aria-hidden="true" />
                    ) : shot === 'miss' ? (
                      <span className="size-1.5 rounded-full bg-current opacity-70" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col gap-3 overflow-x-hidden overflow-y-auto px-2 py-2 sm:px-4">
      {/* Top status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-500/25 bg-card/90 px-3 py-2.5 shadow-sm">
        <div className="flex min-w-0 items-center gap-2">
          {phase === 'finished' ? (
            <Trophy
              className={`size-4 shrink-0 ${winner === 'player' ? 'text-amber-500' : 'text-muted-foreground'}`}
              aria-hidden="true"
            />
          ) : (
            <Anchor className="size-4 shrink-0 text-sky-500" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-foreground sm:text-sm">
              {statusHeadline}
            </p>
            {feedbackText && phase !== 'placement' ? (
              <p className="truncate text-[11px] text-muted-foreground">{feedbackText}</p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-sky-500/12 px-2.5 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
            {mode === 'salvo' ? copy.modes.salvo : copy.modes.classic}
          </span>
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background/80 px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span>{copy.rules.button}</span>
          </button>
        </div>
      </div>

      {/* Placement phase */}
      {phase === 'placement' ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,420px)_1fr] lg:justify-items-center">
          <div className="flex w-full justify-center">{renderGrid('own')}</div>

          <div className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border/70 bg-card/90 p-3.5 shadow-sm">
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">{copy.placement.hint}</p>
              <p className="text-[11px] text-muted-foreground">{copy.placement.clickRemoveHint}</p>
            </div>

            {/* Ship dock */}
            <div className="grid grid-cols-2 gap-2">
              {SHIP_GROUPS.map((group) => {
                const rem = remainingByLength.get(group.length) ?? 0;
                const active = selectedLength === group.length && rem > 0;
                return (
                  <button
                    key={group.key}
                    type="button"
                    disabled={rem === 0}
                    onClick={() => setSelectedLength(group.length)}
                    className={`flex flex-col gap-1.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-sky-500 bg-sky-500/15 text-foreground'
                        : rem === 0
                          ? 'border-border/40 bg-muted/30 text-muted-foreground opacity-60'
                          : 'border-border/70 bg-background/70 text-foreground hover:bg-muted/60'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{copy.ships[group.key]}</span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px]">×{rem}</span>
                    </div>
                    <div className="flex gap-1">
                      {Array.from({ length: group.length }, (_, i) => i).map((seg) => (
                        <span
                          key={`${group.key}-seg-${seg}`}
                          className="h-2.5 w-4 rounded-[3px] bg-sky-500/80"
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Placement controls */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setHorizontal((h) => !h)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                <span>
                  {copy.placement.rotate} ·{' '}
                  {horizontal ? copy.placement.horizontal : copy.placement.vertical}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPlayerShips(generateRandomFleet());
                  sdk.audio.playCue?.('click');
                }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-500/20 dark:text-sky-300"
              >
                <Shuffle className="size-3.5" aria-hidden="true" />
                <span>{copy.placement.autoPlace}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPlayerShips([]);
                  setSelectedLength(4);
                  sdk.audio.playCue?.('click');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>{copy.placement.clear}</span>
              </button>
            </div>

            <button
              type="button"
              disabled={playerShips.length !== FLEET_SPEC.length}
              onClick={handleStartBattle}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="size-4" aria-hidden="true" />
              <span>{copy.placement.startBattle}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile board switcher */}
          <div className="grid grid-cols-2 gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTab('enemy')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                mobileTab === 'enemy'
                  ? 'border-sky-500 bg-sky-600 text-white shadow-sm'
                  : 'border-border/70 bg-card text-foreground'
              }`}
            >
              <Crosshair className="size-3.5" aria-hidden="true" />
              <span>{copy.boards.enemyRadar}</span>
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                {enemyShipsLeft}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('own')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                mobileTab === 'own'
                  ? 'border-emerald-500 bg-emerald-600 text-white shadow-sm'
                  : 'border-border/70 bg-card text-foreground'
              }`}
            >
              <Shield className="size-3.5" aria-hidden="true" />
              <span>{copy.boards.yourFleet}</span>
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                {playerShipsLeft}
              </span>
            </button>
          </div>

          {/* Boards: side-by-side on desktop, tabbed on mobile */}
          <div className="grid grid-cols-1 justify-items-center gap-4 lg:grid-cols-2">
            <div
              className={`flex w-full justify-center ${mobileTab === 'enemy' ? 'flex' : 'hidden lg:flex'}`}
            >
              {renderGrid('enemy')}
            </div>
            <div
              className={`flex w-full justify-center ${mobileTab === 'own' ? 'flex' : 'hidden lg:flex'}`}
            >
              {renderGrid('own')}
            </div>
          </div>

          {/* Finished banner */}
          {phase === 'finished' ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Trophy
                  className={`size-5 ${winner === 'player' ? 'text-amber-500' : 'text-muted-foreground'}`}
                  aria-hidden="true"
                />
                <div>
                  <p className="text-sm font-bold text-foreground">
                    {winner === 'player' ? copy.status.victory : copy.status.defeat}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {copy.hud.shots}: {shotsFired} · {copy.hud.accuracy}: {accuracyPct}%
                    {submitting ? ` · ${copy.status.saving}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetToPlacement}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-sky-500"
              >
                <Waves className="size-3.5" aria-hidden="true" />
                <span>{copy.status.playAgain}</span>
              </button>
            </div>
          ) : null}
        </>
      )}

      {/* Rules Modal */}
      {showRules ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.rules.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRules(false);
          }}
          onKeyDown={(e) => {
            if (e.code === 'Escape') setShowRules(false);
          }}
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">{copy.rules.title}</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={copy.rules.close}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">
              <li>• {copy.rules.fleet}</li>
              <li>• {copy.rules.spacing}</li>
              <li>• {copy.rules.classic}</li>
              <li>• {copy.rules.salvo}</li>
              <li>• {copy.rules.autoMark}</li>
            </ul>
            <button
              type="button"
              onClick={() => setShowRules(false)}
              className="w-full rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
            >
              {copy.rules.close}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default Game;
