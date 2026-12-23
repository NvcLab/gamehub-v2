import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  Anchor,
  BookOpen,
  Clock,
  Crosshair,
  Flag,
  Flame,
  Play,
  RotateCw,
  Shield,
  Shuffle,
  Trash2,
  Trophy,
  Undo2,
  Waves,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import { ShipSprite } from './ShipSprite';

const BOARD_SIZE = 10;
const BOARD_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const COL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;

type FleetPreset = 'classic' | 'blitz' | 'frigates' | 'armada';

const FLEET_PRESETS: Readonly<Record<FleetPreset, readonly number[]>> = {
  classic: [4, 3, 3, 2, 2, 2, 1, 1, 1, 1],
  blitz: [4, 3, 2, 2, 1, 1],
  frigates: [3, 3, 2, 2, 2, 1, 1],
  armada: [5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1],
};

const PRESET_LIST: readonly FleetPreset[] = ['classic', 'blitz', 'frigates', 'armada'];
const TURN_TIMER_OPTIONS: readonly number[] = [0, 15, 30, 60];

type ShipGroupKey = 'carrier' | 'battleship' | 'cruiser' | 'destroyer' | 'patrol';

function getShipKeyForLength(length: number): ShipGroupKey {
  switch (length) {
    case 5:
      return 'carrier';
    case 4:
      return 'battleship';
    case 3:
      return 'cruiser';
    case 2:
      return 'destroyer';
    default:
      return 'patrol';
  }
}

function buildShipGroups(spec: readonly number[]) {
  const counts = new Map<number, number>();
  for (const len of spec) {
    counts.set(len, (counts.get(len) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([length, count]) => ({
      length,
      count,
      key: getShipKeyForLength(length),
    }));
}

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

function generateRandomFleet(spec: readonly number[] = FLEET_PRESETS.classic): Ship[] {
  const ordered = [...spec].sort((a, b) => b - a);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const placed: Ship[] = [];
    let ok = true;
    for (let i = 0; i < ordered.length; i += 1) {
      const length = ordered[i] ?? 1;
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
    if (ok && placed.length === ordered.length) {
      return placed;
    }
  }

  return [];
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
  const [fleetPreset, setFleetPreset] = useState<FleetPreset>('classic');
  const activeSpec = FLEET_PRESETS[fleetPreset];
  const shipGroups = useMemo(() => buildShipGroups(activeSpec), [activeSpec]);

  const [playerShips, setPlayerShips] = useState<Ship[]>(() =>
    generateRandomFleet(FLEET_PRESETS.classic),
  );
  const [enemyShips, setEnemyShips] = useState<Ship[]>([]);
  const [playerShots, setPlayerShots] = useState<ShotCell[][]>(() => createEmptyShots());
  const [aiShots, setAiShots] = useState<ShotCell[][]>(() => createEmptyShots());

  const [selectedLength, setSelectedLength] = useState<number>(4);
  const [horizontal, setHorizontal] = useState<boolean>(true);
  const [hoverCell, setHoverCell] = useState<Coord | null>(null);
  const [turnTimerSec, setTurnTimerSec] = useState<number>(0);
  const [turnSecondsLeft, setTurnSecondsLeft] = useState<number>(0);
  const [confirmSurrender, setConfirmSurrender] = useState(false);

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

  const resetToPlacement = useCallback(
    (nextPreset?: FleetPreset) => {
      const targetPreset = nextPreset ?? fleetPreset;
      const spec = FLEET_PRESETS[targetPreset];
      setPhase('placement');
      setPlayerShips(generateRandomFleet(spec));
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
      setConfirmSurrender(false);
      setTurnSecondsLeft(turnTimerSec);
      setSelectedLength(spec[0] ?? 4);
      submittedRef.current = false;
      startedAtRef.current = Date.now();
      void startRunSession(mode);
    },
    [fleetPreset, mode, startRunSession, turnTimerSec],
  );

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
    for (const group of shipGroups) {
      const placed = playerShips.filter((s) => s.length === group.length).length;
      counts.set(group.length, Math.max(0, group.count - placed));
    }
    return counts;
  }, [playerShips, shipGroups]);

  const nextAvailableLength = useCallback(
    (ships: readonly Ship[]): number => {
      for (const group of shipGroups) {
        const placed = ships.filter((s) => s.length === group.length).length;
        if (placed < group.count) return group.length;
      }
      return 1;
    },
    [shipGroups],
  );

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
    if (playerShips.length !== activeSpec.length) return;
    const botFleet = generateRandomFleet(activeSpec);
    setEnemyShips(botFleet);
    setPlayerShots(createEmptyShots());
    setAiShots(createEmptyShots());
    setPhase('battle');
    setTurn('player');
    setShotsRemaining(mode === 'salvo' ? activeSpec.length : 1);
    setTurnSecondsLeft(turnTimerSec);
    setConfirmSurrender(false);
    setLastShot(null);
    setShotsFired(0);
    setHitsLanded(0);
    setMobileTab('enemy');
    startedAtRef.current = Date.now();
    submittedRef.current = false;
    sdk.audio.playCue?.('level_up');
  };

  const handleSelectPreset = (preset: FleetPreset) => {
    setFleetPreset(preset);
    const spec = FLEET_PRESETS[preset];
    setPlayerShips(generateRandomFleet(spec));
    setSelectedLength(spec[0] ?? 4);
    setHoverCell(null);
    sdk.audio.playCue?.('click');
  };

  const handleUndoPlacement = () => {
    if (phase !== 'placement' || playerShips.length === 0) return;
    const removed = playerShips[playerShips.length - 1];
    setPlayerShips((prev) => prev.slice(0, -1));
    if (removed) setSelectedLength(removed.length);
    sdk.audio.playCue?.('click');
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
    if (turnTimerSec > 0) {
      setTurnSecondsLeft(turnTimerSec);
    }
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

  // Player turn timer countdown (when enabled).
  useEffect(() => {
    if (phase !== 'battle' || turn !== 'player' || turnTimerSec <= 0) {
      return;
    }
    setTurnSecondsLeft(turnTimerSec);
  }, [phase, turn, turnTimerSec]);

  const handlePlayerShootRef = useRef(handlePlayerShoot);
  handlePlayerShootRef.current = handlePlayerShoot;
  const playerShotsRef = useRef(playerShots);
  playerShotsRef.current = playerShots;

  useEffect(() => {
    if (phase !== 'battle' || turn !== 'player' || paused || turnTimerSec <= 0) {
      return;
    }
    if (turnSecondsLeft <= 0) {
      const shots = playerShotsRef.current;
      const candidates: Coord[] = [];
      for (let y = 0; y < BOARD_SIZE; y += 1) {
        for (let x = 0; x < BOARD_SIZE; x += 1) {
          if (shots[y]?.[x] === 'unknown') candidates.push({ x, y });
        }
      }
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      if (chosen) {
        handlePlayerShootRef.current(chosen.x, chosen.y);
      }
      return;
    }
    const id = window.setTimeout(() => {
      setTurnSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [paused, phase, turn, turnSecondsLeft, turnTimerSec]);

  const renderGrid = (kind: 'own' | 'enemy') => {
    const isEnemy = kind === 'enemy';
    const shots = isEnemy ? playerShots : aiShots;
    const fleet = isEnemy ? enemyShips : playerShips;
    const visibleShips = isEnemy ? fleet.filter((s) => s.sunk || phase === 'finished') : fleet;
    const isInteractive =
      (phase === 'placement' && !isEnemy && !paused) ||
      (phase === 'battle' && isEnemy && turn === 'player' && !paused);

    const showGhostSprite =
      !isEnemy &&
      phase === 'placement' &&
      hoverCell !== null &&
      (remainingByLength.get(selectedLength) ?? 0) > 0;

    return (
      <div className="w-full max-w-[440px] select-none rounded-2xl border border-sky-500/25 bg-card/90 p-2 shadow-sm sm:p-3">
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
              {formatTemplate(copy.status.shipsAfloat, {
                left: isEnemy ? enemyShipsLeft : playerShipsLeft,
                total: fleet.length || activeSpec.length,
              })}
            </span>
          ) : (
            <span className="rounded-full bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              {formatTemplate(copy.placement.placedCount, {
                placed: playerShips.length,
                total: activeSpec.length,
              })}
            </span>
          )}
        </div>

        {/* Column headers A-J */}
        <div className="grid grid-cols-[20px_1fr] gap-1">
          <div />
          <div className="grid grid-cols-10 text-center text-[10px] font-semibold text-muted-foreground">
            {COL_LABELS.map((label) => (
              <div key={`${kind}-col-${label}`} className="pb-0.5">
                {label}
              </div>
            ))}
          </div>
        </div>

        {/* Row numbers 1-10 + 10x10 board with aligned SVG ShipSprite overlay */}
        <div className="grid grid-cols-[20px_1fr] gap-1">
          <div className="grid grid-rows-10 text-center text-[10px] font-semibold text-muted-foreground">
            {BOARD_INDICES.map((y) => (
              <div key={`${kind}-row-${y}`} className="flex items-center justify-center">
                {y + 1}
              </div>
            ))}
          </div>

          <div
            role="application"
            aria-label={isEnemy ? copy.boards.enemyRadar : copy.boards.yourFleet}
            className="relative aspect-square w-full overflow-hidden rounded-xl border border-sky-500/25 bg-sky-950/10 dark:bg-sky-950/40"
            onMouseLeave={() => {
              if (!isEnemy) setHoverCell(null);
            }}
            onContextMenu={(e) => {
              if (phase === 'placement' && !isEnemy) {
                e.preventDefault();
                setHorizontal((h) => !h);
              }
            }}
          >
            {/* Base 10x10 cells */}
            <div className="grid h-full w-full grid-cols-10 grid-rows-10">
              {BOARD_INDICES.map((y) =>
                BOARD_INDICES.map((x) => {
                  const shot = shots[y]?.[x] ?? 'unknown';
                  const isPreview = !isEnemy && previewInfo.cells.has(`${x},${y}`);
                  const isLast =
                    lastShot !== null &&
                    lastShot.x === x &&
                    lastShot.y === y &&
                    ((isEnemy && lastShot.by === 'player') || (!isEnemy && lastShot.by === 'bot'));

                  let cellStyle = 'border-sky-500/15 bg-transparent';
                  if (shot === 'miss') {
                    cellStyle = 'border-sky-500/15 bg-slate-500/15 text-muted-foreground';
                  } else if (shot === 'hit') {
                    cellStyle = 'border-amber-400/50 bg-amber-500/20 text-amber-400';
                  } else if (shot === 'sunk') {
                    cellStyle = 'border-rose-500/50 bg-rose-600/25 text-rose-400';
                  }

                  if (isPreview) {
                    cellStyle = previewInfo.valid
                      ? 'border-emerald-400/70 bg-emerald-500/20'
                      : 'border-rose-400/70 bg-rose-500/25';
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
                      className={`relative z-20 flex items-center justify-center border-[0.5px] transition-colors ${cellStyle} ${
                        isLast ? 'ring-2 ring-inset ring-sky-400' : ''
                      } ${
                        canClick
                          ? 'cursor-pointer hover:bg-sky-400/15 active:scale-95'
                          : isInteractive
                            ? 'cursor-default'
                            : 'cursor-default'
                      }`}
                    >
                      {shot === 'sunk' ? (
                        <Flame
                          className="size-3.5 text-rose-400 drop-shadow-sm sm:size-4"
                          aria-hidden="true"
                        />
                      ) : shot === 'hit' ? (
                        <Crosshair
                          className="size-3.5 text-amber-400 drop-shadow-sm sm:size-4"
                          aria-hidden="true"
                        />
                      ) : shot === 'miss' ? (
                        <span className="size-1.5 rounded-full bg-sky-300/70 dark:bg-sky-400/60" />
                      ) : null}
                    </button>
                  );
                }),
              )}
            </div>

            {/* ShipSprite vector overlay layer */}
            <div className="pointer-events-none absolute inset-0 z-10">
              {visibleShips.map((ship) => (
                <div
                  key={`${kind}-ship-${ship.id}`}
                  style={{
                    left: `${ship.x * 10}%`,
                    top: `${ship.y * 10}%`,
                    width: `${(ship.horizontal ? ship.length : 1) * 10}%`,
                    height: `${(ship.horizontal ? 1 : ship.length) * 10}%`,
                  }}
                  className="absolute p-[2px]"
                >
                  <ShipSprite
                    size={ship.length}
                    orientation={ship.horizontal ? 'H' : 'V'}
                    variant={ship.sunk ? 'sunk' : isEnemy ? 'enemy' : 'ally'}
                  />
                </div>
              ))}

              {/* Hover Ghost ShipSprite Preview */}
              {showGhostSprite && hoverCell ? (
                <div
                  style={{
                    left: `${hoverCell.x * 10}%`,
                    top: `${hoverCell.y * 10}%`,
                    width: `${(horizontal ? selectedLength : 1) * 10}%`,
                    height: `${(horizontal ? 1 : selectedLength) * 10}%`,
                  }}
                  className="absolute p-[2px] transition-all duration-75"
                >
                  <ShipSprite
                    size={selectedLength}
                    orientation={horizontal ? 'H' : 'V'}
                    variant={previewInfo.valid ? 'preview-valid' : 'preview-invalid'}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Fleet status silhouettes strip during battle & finished */}
        {phase !== 'placement' && fleet.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-1">
            {fleet.map((ship) => (
              <div
                key={`${kind}-status-${ship.id}`}
                style={{ width: `${Math.max(20, ship.length * 14)}px`, height: '14px' }}
                className={ship.sunk ? 'opacity-55' : ''}
                title={copy.ships[getShipKeyForLength(ship.length)]}
              >
                <ShipSprite
                  size={ship.length}
                  orientation="H"
                  variant={ship.sunk ? 'sunk' : isEnemy ? 'enemy' : 'ally'}
                  compact
                />
              </div>
            ))}
          </div>
        ) : null}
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

        <div className="flex flex-wrap items-center gap-1.5">
          {phase === 'battle' && turn === 'player' && turnTimerSec > 0 ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[11px] font-bold tabular-nums ${
                turnSecondsLeft <= 5
                  ? 'bg-rose-500/20 text-rose-500'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
              }`}
            >
              <Clock className="size-3" aria-hidden="true" />
              {formatTemplate(copy.timer.seconds, { sec: turnSecondsLeft })}
            </span>
          ) : null}
          <span className="rounded-full bg-sky-500/12 px-2.5 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
            {mode === 'salvo' ? copy.modes.salvo : copy.modes.classic}
          </span>
          {phase === 'battle' ? (
            <button
              type="button"
              onClick={() => setConfirmSurrender(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
            >
              <Flag className="size-3.5" aria-hidden="true" />
              <span>{copy.status.surrender}</span>
            </button>
          ) : null}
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
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,440px)_1fr] lg:justify-items-center">
          <div className="flex w-full justify-center">{renderGrid('own')}</div>

          <div className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border/70 bg-card/90 p-3.5 shadow-sm">
            {/* Fleet Preset Selector */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {copy.presets.label}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESET_LIST.map((preset) => {
                  const active = fleetPreset === preset;
                  const titleKey = preset as 'classic' | 'blitz' | 'frigates' | 'armada';
                  const descKey = `${preset}Desc` as
                    | 'classicDesc'
                    | 'blitzDesc'
                    | 'frigatesDesc'
                    | 'armadaDesc';
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-500/15 text-foreground'
                          : 'border-border/70 bg-background/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      }`}
                    >
                      <p className="text-xs font-bold text-foreground">{copy.presets[titleKey]}</p>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {copy.presets[descKey]}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Turn Timer Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/60 px-2.5 py-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Clock className="size-3.5 text-sky-500" aria-hidden="true" />
                {copy.timer.label}
              </span>
              <div className="flex items-center gap-1">
                {TURN_TIMER_OPTIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setTurnTimerSec(sec)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                      turnTimerSec === sec
                        ? 'bg-sky-600 text-white'
                        : 'bg-muted/70 text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {sec === 0 ? copy.timer.noLimit : formatTemplate(copy.timer.seconds, { sec })}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-0.5">
              <p className="text-xs font-medium text-foreground">{copy.placement.hint}</p>
              <p className="text-[11px] text-muted-foreground">{copy.placement.clickRemoveHint}</p>
            </div>

            {/* Ship dock with ShipSprite silhouettes */}
            <div className="grid grid-cols-2 gap-2">
              {shipGroups.map((group) => {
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
                          ? 'border-border/40 bg-muted/30 text-muted-foreground opacity-55'
                          : 'border-border/70 bg-background/70 text-foreground hover:bg-muted/60'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="truncate">{copy.ships[group.key]}</span>
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px]">×{rem}</span>
                    </div>
                    <div style={{ width: `${Math.min(115, group.length * 22)}px`, height: '20px' }}>
                      <ShipSprite
                        size={group.length}
                        orientation="H"
                        variant={active ? 'preview-valid' : 'ally'}
                        compact
                      />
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

              <button
                type="button"
                disabled={playerShips.length === 0}
                onClick={handleUndoPlacement}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-45"
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
                <span>{copy.placement.undo}</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPlayerShips(generateRandomFleet(activeSpec));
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
                  setSelectedLength(activeSpec[0] ?? 4);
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
              disabled={playerShips.length !== activeSpec.length}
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

          {/* Legend */}
          <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Flame className="size-3.5 text-rose-400" aria-hidden="true" />
              {copy.status.legendSunk}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Crosshair className="size-3.5 text-amber-400" aria-hidden="true" />
              {copy.status.legendHit}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-sky-400/70" />
              {copy.status.legendMiss}
            </span>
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
                    {winner === 'bot' ? ` · ${copy.status.enemyFleetRevealed}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => resetToPlacement()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-sky-500"
              >
                <Waves className="size-3.5" aria-hidden="true" />
                <span>{copy.status.playAgain}</span>
              </button>
            </div>
          ) : null}
        </>
      )}

      {/* Surrender Confirmation Modal */}
      {confirmSurrender ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.status.confirmSurrenderTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmSurrender(false);
          }}
          onKeyDown={(e) => {
            if (e.code === 'Escape') setConfirmSurrender(false);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-foreground">
                {copy.status.confirmSurrenderTitle}
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {copy.status.confirmSurrenderDesc}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSurrender(false)}
                className="rounded-xl border border-border px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {copy.status.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmSurrender(false);
                  finishMatch('bot', shotsFired, hitsLanded, playerShipsLeft);
                }}
                className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500"
              >
                {copy.status.surrender}
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
