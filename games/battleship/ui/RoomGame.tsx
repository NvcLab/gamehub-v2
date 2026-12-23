import {
  Anchor,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Crosshair,
  Eye,
  Flame,
  RotateCw,
  Shield,
  Shuffle,
  Trash2,
  Trophy,
  Undo2,
  Waves,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import { ShipSprite } from './ShipSprite';

const BOARD_SIZE = 10;
const BOARD_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const COL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
const FLEET_SPEC = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1] as const;
const SHIP_GROUPS = [
  { length: 4, count: 1, key: 'battleship' },
  { length: 3, count: 2, key: 'cruiser' },
  { length: 2, count: 3, key: 'destroyer' },
  { length: 1, count: 4, key: 'patrol' },
] as const;

type OwnCell = 'empty' | 'ship' | 'hit' | 'miss' | 'sunk';
type MaskedCell = 'unknown' | 'hit' | 'miss' | 'sunk';

interface ShipPayload {
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly horizontal: boolean;
  readonly sunk?: boolean;
}

interface LastShotPayload {
  readonly shooter: number;
  readonly x: number;
  readonly y: number;
  readonly result: 'miss' | 'hit' | 'sunk';
}

export interface BattleshipRoomState {
  readonly phase: 'placement' | 'battle' | 'finished';
  readonly mode: 'classic' | 'salvo';
  readonly size: number;
  readonly turn: number;
  readonly your_seat: number | null;
  readonly winner: number | null;
  readonly shots_remaining: number;
  readonly last_shot: LastShotPayload | null;
  readonly ready: readonly [boolean, boolean];
  readonly fleet_placed: readonly [boolean, boolean];
  readonly ships_remaining: readonly [number, number];
  readonly shots_fired: readonly [number, number];
  readonly hits_landed: readonly [number, number];
  readonly own_board?: readonly (readonly OwnCell[])[];
  readonly own_ships?: readonly ShipPayload[];
  readonly enemy_board?: readonly (readonly MaskedCell[])[];
  readonly enemy_sunk_ships?: readonly ShipPayload[];
  readonly boards?: readonly [
    readonly (readonly MaskedCell[])[],
    readonly (readonly MaskedCell[])[],
  ];
  readonly sunk_ships?: readonly [readonly ShipPayload[], readonly ShipPayload[]];
}

export interface BattleshipRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready?: boolean;
  readonly connected?: boolean;
}

export interface BattleshipRoomSnapshot {
  readonly code: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: readonly BattleshipRoomSeat[];
  readonly spectator_count: number;
  readonly rematch_votes: readonly number[];
}

export interface BattleshipRoomGameProps {
  readonly room: BattleshipRoomSnapshot;
  readonly state: unknown;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart?: () => void;
  readonly onRematch?: () => void;
}

function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

function getShipCells(ship: ShipPayload): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  for (let i = 0; i < ship.length; i += 1) {
    cells.push({
      x: ship.horizontal ? ship.x + i : ship.x,
      y: ship.horizontal ? ship.y : ship.y + i,
    });
  }
  return cells;
}

function canPlaceShip(
  ships: readonly ShipPayload[],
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

function buildDraftBoard(ships: readonly ShipPayload[]): OwnCell[][] {
  const grid: OwnCell[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => 'empty' as OwnCell),
  );
  for (const ship of ships) {
    for (const c of getShipCells(ship)) {
      const row = grid[c.y];
      if (row && c.x >= 0 && c.x < BOARD_SIZE) {
        row[c.x] = 'ship';
      }
    }
  }
  return grid;
}

export function BattleshipRoomGame({
  room,
  state,
  locale,
  onAction,
  onRematch,
}: BattleshipRoomGameProps) {
  const copy = locale === 'ru' ? ruLocale : enLocale;
  const bs = state as BattleshipRoomState | null;

  const [mobileTab, setMobileTab] = useState<'primary' | 'secondary'>('primary');
  const [draftShips, setDraftShips] = useState<ShipPayload[]>([]);
  const [selectedLength, setSelectedLength] = useState<number>(4);
  const [horizontal, setHorizontal] = useState<boolean>(true);
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null);

  const lastServerShipsKeyRef = useRef<string>('');

  // Sync draft ships only when server own_ships content genuinely changes (auto_place / rematch),
  // avoiding wiping manual placement on unrelated opponent ready broadcasts.
  useEffect(() => {
    if (bs?.phase === 'placement' && Array.isArray(bs.own_ships)) {
      const nextKey = JSON.stringify(bs.own_ships);
      if (nextKey !== lastServerShipsKeyRef.current) {
        lastServerShipsKeyRef.current = nextKey;
        setDraftShips([...bs.own_ships]);
      }
    } else if (bs?.phase !== 'placement') {
      lastServerShipsKeyRef.current = '';
    }
  }, [bs?.phase, bs?.own_ships]);

  // Keyboard shortcut KeyR rotates ship during placement (uses KeyboardEvent.code; reserves KeyF).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      ) {
        return;
      }
      if (event.code === 'KeyR' && bs?.phase === 'placement') {
        event.preventDefault();
        setHorizontal((h) => !h);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [bs?.phase]);

  const remainingByLength = useMemo(() => {
    const counts = new Map<number, number>();
    for (const group of SHIP_GROUPS) {
      const placed = draftShips.filter((s) => s.length === group.length).length;
      counts.set(group.length, Math.max(0, group.count - placed));
    }
    return counts;
  }, [draftShips]);

  const previewInfo = useMemo(() => {
    if (bs?.phase !== 'placement' || !hoverCell) {
      return { cells: new Set<string>(), valid: false };
    }
    const rem = remainingByLength.get(selectedLength) ?? 0;
    if (rem <= 0) {
      return { cells: new Set<string>(), valid: false };
    }
    const valid = canPlaceShip(draftShips, hoverCell.x, hoverCell.y, selectedLength, horizontal);
    const cells = new Set<string>();
    for (let i = 0; i < selectedLength; i += 1) {
      const cx = horizontal ? hoverCell.x + i : hoverCell.x;
      const cy = horizontal ? hoverCell.y : hoverCell.y + i;
      if (cx >= 0 && cx < BOARD_SIZE && cy >= 0 && cy < BOARD_SIZE) {
        cells.add(`${cx},${cy}`);
      }
    }
    return { cells, valid };
  }, [bs?.phase, draftShips, horizontal, hoverCell, remainingByLength, selectedLength]);

  if (!bs) {
    return null;
  }

  const yourSeat = bs.your_seat;
  const isSpectator = yourSeat === null;
  const enemySeat = yourSeat === 0 ? 1 : 0;

  const seatName = (seatIdx: number) =>
    room.seats.find((s) => s.seat === seatIdx)?.display_name ??
    (locale === 'ru' ? `Игрок ${seatIdx + 1}` : `Player ${seatIdx + 1}`);

  const yourReady = yourSeat !== null ? (bs.ready[yourSeat] ?? false) : false;
  const opponentReady = yourSeat !== null ? (bs.ready[enemySeat] ?? false) : false;
  const yourFleetPlacedOnServer = yourSeat !== null ? (bs.fleet_placed[yourSeat] ?? false) : false;
  const isMyTurn =
    room.phase === 'playing' && bs.phase === 'battle' && yourSeat !== null && bs.turn === yourSeat;
  const hasVotedRematch = yourSeat !== null && room.rematch_votes.includes(yourSeat);

  const handlePlacementClick = (x: number, y: number) => {
    if (bs.phase !== 'placement' || isSpectator || yourReady) return;

    // Check if clicking an existing draft ship to remove it.
    const existingIdx = draftShips.findIndex((ship) =>
      getShipCells(ship).some((c) => c.x === x && c.y === y),
    );
    if (existingIdx >= 0) {
      const removed = draftShips[existingIdx];
      const next = draftShips.filter((_, idx) => idx !== existingIdx);
      setDraftShips(next);
      if (removed) setSelectedLength(removed.length);
      return;
    }

    const rem = remainingByLength.get(selectedLength) ?? 0;
    if (rem <= 0) return;
    if (!canPlaceShip(draftShips, x, y, selectedLength, horizontal)) return;

    const next: ShipPayload[] = [...draftShips, { x, y, length: selectedLength, horizontal }];
    setDraftShips(next);

    // Select next remaining ship length automatically.
    for (const group of SHIP_GROUPS) {
      const placed = next.filter((s) => s.length === group.length).length;
      if (placed < group.count) {
        setSelectedLength(group.length);
        break;
      }
    }

    // As soon as all 10 ships are placed locally, sync fleet to server.
    if (next.length === FLEET_SPEC.length) {
      onAction({ type: 'place_fleet', ships: next });
    }
  };

  const handleConfirmReady = () => {
    if (draftShips.length !== FLEET_SPEC.length) return;
    if (!yourFleetPlacedOnServer) {
      onAction({ type: 'place_fleet', ships: draftShips });
    }
    onAction({ type: 'ready' });
  };

  const renderBoard = (
    cells: readonly (readonly (OwnCell | MaskedCell)[])[],
    opts: {
      readonly title: string;
      readonly shipsLeft: number;
      readonly interactive: boolean;
      readonly isEnemyRadar: boolean;
      readonly ships?: readonly ShipPayload[];
      readonly showPlacementPreview?: boolean;
      readonly highlightLastShot?: boolean;
      readonly onCellClick?: (x: number, y: number) => void;
    },
  ) => {
    const showGhostSprite =
      Boolean(opts.showPlacementPreview) &&
      hoverCell !== null &&
      (remainingByLength.get(selectedLength) ?? 0) > 0;

    return (
      <div className="w-full max-w-[420px] select-none rounded-2xl border border-sky-500/25 bg-card/90 p-2 shadow-sm sm:p-3">
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-foreground sm:text-sm">
            {opts.isEnemyRadar ? (
              <Crosshair className="size-4 shrink-0 text-sky-500" aria-hidden="true" />
            ) : (
              <Shield className="size-4 shrink-0 text-emerald-500" aria-hidden="true" />
            )}
            <span className="truncate">{opts.title}</span>
          </div>
          <span className="shrink-0 rounded-full bg-sky-500/12 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
            {formatTemplate(copy.boards.shipsLeft, { count: opts.shipsLeft })}
          </span>
        </div>

        <div className="grid grid-cols-[20px_1fr] gap-1">
          <div />
          <div className="grid grid-cols-10 text-center text-[10px] font-semibold text-muted-foreground">
            {COL_LABELS.map((label) => (
              <div key={`${opts.title}-col-${label}`} className="pb-0.5">
                {label}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[20px_1fr] gap-1">
          <div className="grid grid-rows-10 text-center text-[10px] font-semibold text-muted-foreground">
            {BOARD_INDICES.map((y) => (
              <div key={`${opts.title}-row-${y}`} className="flex items-center justify-center">
                {y + 1}
              </div>
            ))}
          </div>

          <div
            role="application"
            aria-label={opts.title}
            className="relative aspect-square w-full overflow-hidden rounded-xl border border-sky-500/25 bg-sky-950/10 dark:bg-sky-950/40"
            onMouseLeave={() => {
              if (opts.showPlacementPreview) setHoverCell(null);
            }}
            onContextMenu={(e) => {
              if (opts.showPlacementPreview) {
                e.preventDefault();
                setHorizontal((h) => !h);
              }
            }}
          >
            <div className="grid h-full w-full grid-cols-10 grid-rows-10">
              {BOARD_INDICES.map((y) =>
                BOARD_INDICES.map((x) => {
                  const cell = cells[y]?.[x] ?? 'unknown';
                  const isPreview = opts.showPlacementPreview && previewInfo.cells.has(`${x},${y}`);
                  const isLast =
                    Boolean(opts.highlightLastShot) &&
                    bs.last_shot !== null &&
                    bs.last_shot.x === x &&
                    bs.last_shot.y === y;

                  let cellStyle = 'border-sky-500/15 bg-transparent';
                  if (cell === 'sunk') {
                    cellStyle = 'border-rose-500/50 bg-rose-600/25 text-rose-400';
                  } else if (cell === 'hit') {
                    cellStyle = 'border-amber-400/50 bg-amber-500/20 text-amber-400';
                  } else if (cell === 'miss') {
                    cellStyle = 'border-sky-500/15 bg-slate-500/15 text-muted-foreground';
                  }

                  if (isPreview) {
                    cellStyle = previewInfo.valid
                      ? 'border-emerald-400/70 bg-emerald-500/20'
                      : 'border-rose-400/70 bg-rose-500/25';
                  }

                  const canClick =
                    opts.interactive && (opts.showPlacementPreview || cell === 'unknown');

                  return (
                    <button
                      key={`${opts.title}-${x}-${y}`}
                      type="button"
                      disabled={!canClick}
                      aria-label={`${COL_LABELS[x]}${y + 1}`}
                      onMouseEnter={() => {
                        if (opts.showPlacementPreview) setHoverCell({ x, y });
                      }}
                      onClick={() => {
                        if (canClick) opts.onCellClick?.(x, y);
                      }}
                      className={`relative z-20 flex items-center justify-center border-[0.5px] transition-colors ${cellStyle} ${
                        isLast ? 'ring-2 ring-inset ring-sky-400' : ''
                      } ${canClick ? 'cursor-pointer hover:bg-sky-400/15 active:scale-95' : 'cursor-default'}`}
                    >
                      {cell === 'sunk' ? (
                        <Flame className="size-3.5 text-rose-400 sm:size-4" aria-hidden="true" />
                      ) : cell === 'hit' ? (
                        <Crosshair
                          className="size-3.5 text-amber-400 sm:size-4"
                          aria-hidden="true"
                        />
                      ) : cell === 'miss' ? (
                        <span className="size-1.5 rounded-full bg-sky-300/70 dark:bg-sky-400/60" />
                      ) : null}
                    </button>
                  );
                }),
              )}
            </div>

            {/* ShipSprite overlay */}
            <div className="pointer-events-none absolute inset-0 z-10">
              {(opts.ships ?? []).map((ship) => (
                <div
                  key={`${opts.title}-ship-${ship.x}-${ship.y}-${ship.length}-${ship.horizontal ? 'H' : 'V'}`}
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
                    variant={ship.sunk ? 'sunk' : opts.isEnemyRadar ? 'enemy' : 'ally'}
                  />
                </div>
              ))}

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
      </div>
    );
  };

  const statusHeadline = (() => {
    if (room.phase === 'waiting') return copy.room.waiting;
    if (bs.phase === 'placement') {
      if (isSpectator) return copy.room.spectator;
      return yourReady ? copy.placement.waitingOpponent : copy.phases.placement;
    }
    if (bs.phase === 'finished') {
      if (bs.winner !== null && yourSeat !== null) {
        return bs.winner === yourSeat ? copy.status.victory : copy.status.defeat;
      }
      if (bs.winner !== null) {
        return formatTemplate(copy.status.winnerBanner, { name: seatName(bs.winner) });
      }
      return copy.phases.finished;
    }
    if (isSpectator) {
      return `${seatName(bs.turn)} — ${copy.phases.battle}`;
    }
    if (isMyTurn) {
      return bs.mode === 'salvo'
        ? formatTemplate(copy.hud.yourTurnSalvo, { shots: bs.shots_remaining })
        : copy.hud.yourTurn;
    }
    return copy.hud.opponentTurn;
  })();

  const draftBoard = buildDraftBoard(draftShips);
  const ownSunkCount = yourSeat !== null ? 10 - (bs.ships_remaining[enemySeat] ?? 10) : 0;

  return (
    <div className="flex w-full flex-col gap-3 overflow-x-hidden">
      {/* Turn & Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/25 bg-sky-500/8 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 font-semibold text-foreground">
          {bs.phase === 'finished' ? (
            <Trophy className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
          ) : isSpectator ? (
            <Eye className="size-4 shrink-0 text-sky-500" aria-hidden="true" />
          ) : (
            <Anchor className="size-4 shrink-0 text-sky-500" aria-hidden="true" />
          )}
          <span className="truncate">{statusHeadline}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="rounded-full bg-sky-600/15 px-2.5 py-0.5 font-semibold text-sky-700 dark:text-sky-200">
            {bs.mode === 'salvo' ? copy.modes.salvo : copy.modes.classic}
          </span>
          {bs.phase === 'battle' && !isSpectator ? (
            <span className="rounded-full bg-emerald-600/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              {formatTemplate(copy.hud.sunk, { count: ownSunkCount })}
            </span>
          ) : null}
        </div>
      </div>

      {/* Waiting for second player */}
      {room.phase === 'waiting' ? (
        <div className="rounded-2xl border border-border/70 bg-card/85 p-6 text-center text-sm text-muted-foreground">
          {copy.room.waiting}
        </div>
      ) : bs.phase === 'placement' ? (
        isSpectator ? (
          <div className="space-y-3 rounded-2xl border border-border/70 bg-card/85 p-5 text-center">
            <p className="text-sm font-medium text-foreground">{copy.room.spectator}</p>
            <div className="flex flex-wrap justify-center gap-2 text-xs">
              {[0, 1].map((idx) => (
                <span
                  key={`spec-ready-${idx}`}
                  className={`rounded-full px-3 py-1 font-semibold ${
                    bs.ready[idx]
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {seatName(idx)}: {bs.ready[idx] ? copy.room.readyBadge : copy.room.placingBadge}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,400px)_1fr] lg:justify-items-center">
            <div className="flex w-full justify-center">
              {renderBoard(draftBoard, {
                title: copy.boards.yourFleet,
                shipsLeft: draftShips.length,
                interactive: !yourReady,
                isEnemyRadar: false,
                ships: draftShips,
                showPlacementPreview: !yourReady,
                onCellClick: handlePlacementClick,
              })}
            </div>

            <div className="flex w-full max-w-md flex-col gap-3 rounded-2xl border border-border/70 bg-card/90 p-3.5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  {formatTemplate(copy.placement.placedCount, {
                    placed: draftShips.length,
                    total: FLEET_SPEC.length,
                  })}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    opponentReady
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {seatName(enemySeat)}:{' '}
                  {opponentReady ? copy.room.readyBadge : copy.room.placingBadge}
                </span>
              </div>

              <p className="text-xs text-muted-foreground">{copy.placement.hint}</p>

              {/* Ship dock */}
              <div className="grid grid-cols-2 gap-2">
                {SHIP_GROUPS.map((group) => {
                  const rem = remainingByLength.get(group.length) ?? 0;
                  const active = selectedLength === group.length && rem > 0 && !yourReady;
                  return (
                    <button
                      key={`room-dock-${group.key}`}
                      type="button"
                      disabled={rem === 0 || yourReady}
                      onClick={() => setSelectedLength(group.length)}
                      className={`flex flex-col gap-1.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-sky-500 bg-sky-500/15 text-foreground'
                          : rem === 0 || yourReady
                            ? 'border-border/40 bg-muted/30 text-muted-foreground opacity-60'
                            : 'border-border/70 bg-background/70 text-foreground hover:bg-muted/60'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>{copy.ships[group.key]}</span>
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px]">
                          ×{rem}
                        </span>
                      </div>
                      <div
                        style={{ width: `${Math.min(115, group.length * 22)}px`, height: '20px' }}
                      >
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

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={yourReady}
                  onClick={() => setHorizontal((h) => !h)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  <RotateCw className="size-3.5" aria-hidden="true" />
                  <span>
                    {copy.placement.rotate} ·{' '}
                    {horizontal ? copy.placement.horizontal : copy.placement.vertical}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={yourReady || draftShips.length === 0}
                  onClick={() => {
                    const removed = draftShips[draftShips.length - 1];
                    setDraftShips((prev) => prev.slice(0, -1));
                    if (removed) setSelectedLength(removed.length);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  <Undo2 className="size-3.5" aria-hidden="true" />
                  <span>{copy.placement.undo}</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={yourReady}
                  onClick={() => onAction({ type: 'auto_place' })}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-500/20 disabled:opacity-50 dark:text-sky-300"
                >
                  <Shuffle className="size-3.5" aria-hidden="true" />
                  <span>{copy.placement.autoPlace}</span>
                </button>
                <button
                  type="button"
                  disabled={yourReady}
                  onClick={() => {
                    setDraftShips([]);
                    setSelectedLength(4);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>{copy.placement.clear}</span>
                </button>
              </div>

              <button
                type="button"
                disabled={yourReady || draftShips.length !== FLEET_SPEC.length}
                onClick={handleConfirmReady}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircle2 className="size-4" aria-hidden="true" />
                <span>{yourReady ? copy.placement.waitingOpponent : copy.placement.ready}</span>
              </button>
            </div>
          </div>
        )
      ) : (
        /* Battle or Finished Phase */
        <>
          {/* Mobile tab switcher */}
          <div className="grid grid-cols-2 gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileTab('primary')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                mobileTab === 'primary'
                  ? 'border-sky-500 bg-sky-600 text-white shadow-sm'
                  : 'border-border/70 bg-card text-foreground'
              }`}
            >
              <Crosshair className="size-3.5" aria-hidden="true" />
              <span className="truncate">{isSpectator ? seatName(0) : copy.boards.enemyRadar}</span>
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                {isSpectator ? bs.ships_remaining[0] : bs.ships_remaining[enemySeat]}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('secondary')}
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                mobileTab === 'secondary'
                  ? 'border-emerald-500 bg-emerald-600 text-white shadow-sm'
                  : 'border-border/70 bg-card text-foreground'
              }`}
            >
              <Shield className="size-3.5" aria-hidden="true" />
              <span className="truncate">{isSpectator ? seatName(1) : copy.boards.yourFleet}</span>
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[10px]">
                {isSpectator ? bs.ships_remaining[1] : bs.ships_remaining[yourSeat]}
              </span>
            </button>
          </div>

          {/* Boards */}
          {isSpectator && bs.boards ? (
            <div className="grid grid-cols-1 justify-items-center gap-4 lg:grid-cols-2">
              <div
                className={`flex w-full justify-center ${mobileTab === 'primary' ? 'flex' : 'hidden lg:flex'}`}
              >
                {renderBoard(bs.boards[0], {
                  title: formatTemplate(copy.boards.playerBoard, { name: seatName(0) }),
                  shipsLeft: bs.ships_remaining[0],
                  interactive: false,
                  isEnemyRadar: true,
                  highlightLastShot: bs.last_shot?.shooter === 1,
                })}
              </div>
              <div
                className={`flex w-full justify-center ${mobileTab === 'secondary' ? 'flex' : 'hidden lg:flex'}`}
              >
                {renderBoard(bs.boards[1], {
                  title: formatTemplate(copy.boards.playerBoard, { name: seatName(1) }),
                  shipsLeft: bs.ships_remaining[1],
                  interactive: false,
                  isEnemyRadar: false,
                  highlightLastShot: bs.last_shot?.shooter === 0,
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 justify-items-center gap-4 lg:grid-cols-2">
              <div
                className={`flex w-full justify-center ${mobileTab === 'primary' ? 'flex' : 'hidden lg:flex'}`}
              >
                {renderBoard(bs.enemy_board ?? [], {
                  title: copy.boards.enemyRadar,
                  shipsLeft: bs.ships_remaining[enemySeat] ?? 0,
                  interactive: isMyTurn,
                  isEnemyRadar: true,
                  ships: (bs.enemy_sunk_ships ?? []).map((s) => ({ ...s, sunk: true })),
                  highlightLastShot: bs.last_shot?.shooter === yourSeat,
                  onCellClick: (x, y) => onAction({ type: 'shoot', x, y }),
                })}
              </div>
              <div
                className={`flex w-full justify-center ${mobileTab === 'secondary' ? 'flex' : 'hidden lg:flex'}`}
              >
                {renderBoard(bs.own_board ?? [], {
                  title: copy.boards.yourFleet,
                  shipsLeft: yourSeat !== null ? (bs.ships_remaining[yourSeat] ?? 0) : 0,
                  interactive: false,
                  isEnemyRadar: false,
                  ships: bs.own_ships ?? [],
                  highlightLastShot: bs.last_shot?.shooter === enemySeat,
                })}
              </div>
            </div>
          )}

          {/* Finished rematch bar */}
          {bs.phase === 'finished' && !isSpectator && onRematch ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Trophy
                  className={`size-5 ${bs.winner === yourSeat ? 'text-amber-500' : 'text-muted-foreground'}`}
                  aria-hidden="true"
                />
                <span className="text-sm font-bold text-foreground">
                  {bs.winner === yourSeat ? copy.status.victory : copy.status.defeat}
                </span>
              </div>
              <button
                type="button"
                disabled={hasVotedRematch}
                onClick={onRematch}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-sky-500 disabled:opacity-60"
              >
                <Waves className="size-3.5" aria-hidden="true" />
                <span>{hasVotedRematch ? copy.status.rematchVoted : copy.status.rematch}</span>
              </button>
            </div>
          ) : null}
        </>
      )}

      {/* Collapsible Rules */}
      <details className="group rounded-xl border border-border/70 bg-card/70 px-3 py-2 text-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-foreground">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="size-3.5 text-sky-500" aria-hidden="true" />
            {copy.rules.title}
          </span>
          <ChevronDown
            className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <ul className="mt-2 space-y-1.5 text-muted-foreground">
          <li>• {copy.rules.fleet}</li>
          <li>• {copy.rules.spacing}</li>
          <li>• {copy.rules.classic}</li>
          <li>• {copy.rules.salvo}</li>
          <li>• {copy.rules.autoMark}</li>
        </ul>
      </details>
    </div>
  );
}

export default BattleshipRoomGame;
