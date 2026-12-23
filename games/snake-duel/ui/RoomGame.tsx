import { HiDpiCanvas, type HiDpiCanvasSize } from '@gamehub/game-sdk/react';
import { Crown, Play, RotateCcw, Swords, Trophy } from 'lucide-react';
import { type PointerEvent, useEffect, useMemo, useRef } from 'react';

const DEFAULT_GRID_SIZE = 20;
const DEFAULT_TARGET_SCORE = 150;
const TICK_INTERVAL_MS = 140;
const SWIPE_THRESHOLD_PX = 22;

type Direction = 'up' | 'down' | 'left' | 'right';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface ServerSnakeState {
  readonly seat: number;
  readonly body: readonly Point[];
  readonly dir: Direction;
  readonly score: number;
  readonly apples?: number;
  readonly length?: number;
  readonly alive: boolean;
}

interface SnakeDuelServerState {
  readonly mode: 'classic' | 'wrap';
  readonly grid_size: number;
  readonly target_score: number;
  readonly tick: number;
  readonly fruit: Point;
  readonly snakes: readonly ServerSnakeState[];
  readonly status: 'playing' | 'finished';
  readonly winner_seat: number | null;
  readonly finish_reason: string | null;
  readonly your_seat: number | null;
}

export interface SnakeDuelRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready: boolean;
  readonly connected: boolean;
}

export interface SnakeDuelRoomSnapshot {
  readonly code: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: readonly SnakeDuelRoomSeat[];
  readonly rematch_votes: readonly number[];
}

export interface SnakeDuelRoomGameProps {
  readonly room: SnakeDuelRoomSnapshot;
  readonly state: unknown;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart?: () => void;
  readonly onRematch?: () => void;
}

function parseServerState(raw: unknown): SnakeDuelServerState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.snakes) || !obj.fruit || typeof obj.fruit !== 'object') {
    return null;
  }
  const fruitObj = obj.fruit as Record<string, unknown>;
  const fx = typeof fruitObj.x === 'number' ? fruitObj.x : 10;
  const fy = typeof fruitObj.y === 'number' ? fruitObj.y : 5;

  return {
    mode: obj.mode === 'wrap' ? 'wrap' : 'classic',
    grid_size: typeof obj.grid_size === 'number' ? obj.grid_size : DEFAULT_GRID_SIZE,
    target_score: typeof obj.target_score === 'number' ? obj.target_score : DEFAULT_TARGET_SCORE,
    tick: typeof obj.tick === 'number' ? obj.tick : 0,
    fruit: { x: fx, y: fy },
    snakes: obj.snakes as readonly ServerSnakeState[],
    status: obj.status === 'finished' ? 'finished' : 'playing',
    winner_seat: typeof obj.winner_seat === 'number' ? obj.winner_seat : null,
    finish_reason: typeof obj.finish_reason === 'string' ? obj.finish_reason : null,
    your_seat: typeof obj.your_seat === 'number' ? obj.your_seat : null,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function interpCell(prev: Point | undefined, curr: Point, alpha: number): Point {
  if (!prev) return curr;
  const dx = curr.x - prev.x;
  const dy = curr.y - prev.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return curr;
  return { x: prev.x + dx * alpha, y: prev.y + dy * alpha };
}

function renderRoomArena(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  currState: SnakeDuelServerState,
  prevState: SnakeDuelServerState | null,
  alpha: number,
  nowMs: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || cssWidth <= 0 || cssHeight <= 0) return;

  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const gridSize = currState.grid_size || DEFAULT_GRID_SIZE;
  const size = Math.min(cssWidth, cssHeight);
  const offsetX = Math.floor((cssWidth - size) / 2);
  const offsetY = Math.floor((cssHeight - size) / 2);
  const cell = size / gridSize;

  ctx.clearRect(0, 0, cssWidth, cssHeight);

  ctx.fillStyle = isDark ? '#0b1220' : '#f1f5f9';
  drawRoundedRect(ctx, offsetX, offsetY, size, size, 14);
  ctx.fill();

  for (let y = 0; y < gridSize; y += 1) {
    for (let x = 0; x < gridSize; x += 1) {
      if ((x + y) % 2 === 0) {
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.03)';
        ctx.fillRect(offsetX + x * cell, offsetY + y * cell, cell, cell);
      }
    }
  }

  ctx.save();
  ctx.lineWidth = 2;
  if (currState.mode === 'wrap') {
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.45)' : 'rgba(2, 132, 199, 0.4)';
  } else {
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.35)';
  }
  drawRoundedRect(ctx, offsetX + 1, offsetY + 1, size - 2, size - 2, 14);
  ctx.stroke();
  ctx.restore();

  // Shared pulsing apple
  const pulse = 1 + 0.1 * Math.sin(nowMs * 0.007);
  const fx = offsetX + (currState.fruit.x + 0.5) * cell;
  const fy = offsetY + (currState.fruit.y + 0.5) * cell;
  const appleRadius = cell * 0.37 * pulse;

  const halo = ctx.createRadialGradient(fx, fy, appleRadius * 0.2, fx, fy, cell * 0.95);
  halo.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
  halo.addColorStop(0.55, 'rgba(239, 68, 68, 0.22)');
  halo.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(fx, fy, cell * 0.95, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.arc(fx, fy, appleRadius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.arc(fx - appleRadius * 0.28, fy - appleRadius * 0.28, appleRadius * 0.24, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#22c55e';
  ctx.beginPath();
  ctx.ellipse(
    fx + appleRadius * 0.22,
    fy - appleRadius * 0.9,
    appleRadius * 0.34,
    appleRadius * 0.18,
    -0.5,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  const palettes = [
    { head: '#10b981', body: '#059669', tail: '#047857', glow: 'rgba(16, 185, 129, 0.35)' },
    { head: '#f43f5e', body: '#e11d48', tail: '#be123c', glow: 'rgba(244, 63, 94, 0.35)' },
  ] as const;

  for (let sIdx = 0; sIdx < currState.snakes.length; sIdx += 1) {
    const snake = currState.snakes[sIdx];
    const palette = palettes[sIdx] ?? palettes[0];
    if (!snake) continue;
    const prevSnake = prevState?.snakes[sIdx];
    const total = snake.body.length;

    ctx.save();
    if (!snake.alive) {
      ctx.globalAlpha = 0.45;
    }

    for (let i = total - 1; i >= 0; i -= 1) {
      const curr = snake.body[i];
      if (!curr) continue;
      const prevPt = prevSnake?.body[i] ?? prevSnake?.body[i - 1] ?? curr;
      const pos = interpCell(prevPt, curr, alpha);
      const isHead = i === 0;
      const taper = isHead ? 0.9 : Math.max(0.64, 0.86 - (i / Math.max(1, total)) * 0.2);
      const segSize = cell * taper;
      const px = offsetX + (pos.x + 0.5) * cell - segSize / 2;
      const py = offsetY + (pos.y + 0.5) * cell - segSize / 2;

      if (isHead) {
        ctx.shadowColor = palette.glow;
        ctx.shadowBlur = 10;
        ctx.fillStyle = palette.head;
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = i > total * 0.65 ? palette.tail : palette.body;
      }

      drawRoundedRect(ctx, px, py, segSize, segSize, segSize * 0.34);
      ctx.fill();

      if (isHead) {
        ctx.shadowBlur = 0;
        const cx = offsetX + (pos.x + 0.5) * cell;
        const cy = offsetY + (pos.y + 0.5) * cell;
        const eyeOffset = segSize * 0.22;
        const eyeForward = segSize * 0.16;
        let e1x = cx;
        let e1y = cy;
        let e2x = cx;
        let e2y = cy;
        if (snake.dir === 'right') {
          e1x = cx + eyeForward;
          e1y = cy - eyeOffset;
          e2x = cx + eyeForward;
          e2y = cy + eyeOffset;
        } else if (snake.dir === 'left') {
          e1x = cx - eyeForward;
          e1y = cy - eyeOffset;
          e2x = cx - eyeForward;
          e2y = cy + eyeOffset;
        } else if (snake.dir === 'up') {
          e1x = cx - eyeOffset;
          e1y = cy - eyeForward;
          e2x = cx + eyeOffset;
          e2y = cy - eyeForward;
        } else {
          e1x = cx - eyeOffset;
          e1y = cy + eyeForward;
          e2x = cx + eyeOffset;
          e2y = cy + eyeForward;
        }
        const eyeR = Math.max(1.8, segSize * 0.13);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(e1x, e1y, eyeR, 0, Math.PI * 2);
        ctx.arc(e2x, e2y, eyeR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(e1x, e1y, eyeR * 0.55, 0, Math.PI * 2);
        ctx.arc(e2x, e2y, eyeR * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}

export function SnakeDuelRoomGame({
  room,
  state,
  locale,
  onAction,
  onStart,
  onRematch,
}: SnakeDuelRoomGameProps) {
  const isRu = locale === 'ru';
  const parsed = useMemo(() => parseServerState(state), [state]);

  const currStateRef = useRef<SnakeDuelServerState | null>(null);
  const prevStateRef = useRef<SnakeDuelServerState | null>(null);
  const lastTickTimeRef = useRef<number>(performance.now());
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 460,
    cssHeight: 460,
    pixelWidth: 460,
    pixelHeight: 460,
    dpr: 1,
  });
  const swipeOriginRef = useRef<{ x: number; y: number; id: number } | null>(null);

  const isSeatedPlayer = room.your_seat === 0 || room.your_seat === 1;
  const isLivePlaying = room.phase === 'playing' && parsed?.status === 'playing';

  // Track tick transitions for smooth 60fps interpolation between 140ms server ticks
  useEffect(() => {
    if (!parsed) return;
    const prev = currStateRef.current;
    if (prev && parsed.tick !== prev.tick) {
      prevStateRef.current = prev;
      lastTickTimeRef.current = performance.now();
    } else if (!prev) {
      prevStateRef.current = parsed;
      lastTickTimeRef.current = performance.now();
    }
    currStateRef.current = parsed;
  }, [parsed]);

  // Drive server tick every 140ms from host (seat 0) while playing to avoid double-tick jitter
  useEffect(() => {
    if (!isLivePlaying || room.your_seat !== 0) return;
    const timer = window.setInterval(() => {
      onActionRef.current({ type: 'tick' });
    }, TICK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isLivePlaying, room.your_seat]);

  // Keyboard controls strictly via KeyboardEvent.code
  useEffect(() => {
    if (!isLivePlaying || !isSeatedPlayer) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      let dir: Direction | null = null;
      switch (event.code) {
        case 'KeyW':
        case 'ArrowUp':
          dir = 'up';
          break;
        case 'KeyS':
        case 'ArrowDown':
          dir = 'down';
          break;
        case 'KeyA':
        case 'ArrowLeft':
          dir = 'left';
          break;
        case 'KeyD':
        case 'ArrowRight':
          dir = 'right';
          break;
        default:
          return;
      }

      event.preventDefault();
      onActionRef.current({ type: 'dir', dir });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLivePlaying, isSeatedPlayer]);

  // 60fps canvas animation loop
  useEffect(() => {
    let rafId = 0;
    const frame = (now: number) => {
      const canvas = canvasRef.current;
      const curr = currStateRef.current;
      if (canvas && curr) {
        const { cssWidth, cssHeight } = canvasSizeRef.current;
        const alpha =
          curr.status === 'playing'
            ? Math.max(0, Math.min(1, (now - lastTickTimeRef.current) / TICK_INTERVAL_MS))
            : 1;
        renderRoomArena(canvas, cssWidth, cssHeight, curr, prevStateRef.current, alpha, now);
      }
      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!isLivePlaying || !isSeatedPlayer) return;
    swipeOriginRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const origin = swipeOriginRef.current;
    if (!origin || origin.id !== event.pointerId || !isLivePlaying || !isSeatedPlayer) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (Math.hypot(dx, dy) < SWIPE_THRESHOLD_PX) return;

    const dir: Direction =
      Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    swipeOriginRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    onActionRef.current({ type: 'dir', dir });
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (swipeOriginRef.current?.id === event.pointerId) {
      swipeOriginRef.current = null;
    }
  };

  const seat0 = room.seats.find((s) => s.seat === 0);
  const seat1 = room.seats.find((s) => s.seat === 1);
  const snake0 = parsed?.snakes[0];
  const snake1 = parsed?.snakes[1];
  const targetScore = parsed?.target_score ?? DEFAULT_TARGET_SCORE;

  const p0Name = seat0?.display_name ?? (isRu ? 'Игрок 1' : 'Player 1');
  const p1Name = seat1?.display_name ?? (isRu ? 'Игрок 2' : 'Player 2');

  const winnerName = parsed?.winner_seat === 0 ? p0Name : parsed?.winner_seat === 1 ? p1Name : null;

  return (
    <div className="flex w-full flex-col items-center gap-3 overflow-hidden select-none">
      {/* Status & Mode Bar */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          {room.phase === 'waiting' ? (
            <>
              <Swords className="size-4 text-emerald-500" aria-hidden="true" />
              <span>{isRu ? 'Ожидаем второго игрока...' : 'Waiting for second player...'}</span>
            </>
          ) : parsed?.status === 'finished' || room.phase === 'finished' ? (
            <>
              <Trophy className="size-4 text-amber-500" aria-hidden="true" />
              <span>
                {winnerName
                  ? isRu
                    ? `Победил ${winnerName}!`
                    : `${winnerName} wins!`
                  : isRu
                    ? 'Ничья!'
                    : "It's a draw!"}
              </span>
            </>
          ) : (
            <span className="text-emerald-600 dark:text-emerald-300">
              {isSeatedPlayer
                ? room.your_seat === 0
                  ? isRu
                    ? 'Вы играете за Изумрудную змейку'
                    : 'You are the Emerald snake'
                  : isRu
                    ? 'Вы играете за Рубиновую змейку'
                    : 'You are the Rose snake'
                : isRu
                  ? 'Режим наблюдателя'
                  : 'Spectator mode'}
            </span>
          )}
        </div>

        <span className="rounded-full bg-emerald-600/15 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-200">
          {parsed?.mode === 'wrap'
            ? isRu
              ? `Без стен • До ${targetScore}`
              : `Wrap • First to ${targetScore}`
            : isRu
              ? `Стены • До ${targetScore}`
              : `Walls • First to ${targetScore}`}
        </span>
      </div>

      {/* Both Players Score / Length / Color Strip */}
      <div className="grid w-full grid-cols-2 gap-2">
        <div
          className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
            room.your_seat === 0
              ? 'border-emerald-500 bg-emerald-500/15'
              : 'border-emerald-500/30 bg-emerald-500/8'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="size-3 shrink-0 rounded-full bg-emerald-500 shadow-sm shadow-emerald-500/50" />
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">
                {p0Name}
                {room.your_seat === 0 ? (isRu ? ' (Вы)' : ' (You)') : ''}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {isRu ? 'Длина' : 'Len'} {snake0?.length ?? snake0?.body.length ?? 3}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-extrabold tabular-nums text-emerald-600 dark:text-emerald-300">
              {snake0?.score ?? 0}
            </div>
            <div className="text-[10px] text-muted-foreground">/ {targetScore}</div>
          </div>
        </div>

        <div
          className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
            room.your_seat === 1
              ? 'border-rose-500 bg-rose-500/15'
              : 'border-rose-500/30 bg-rose-500/8'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="size-3 shrink-0 rounded-full bg-rose-500 shadow-sm shadow-rose-500/50" />
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">
                {p1Name}
                {room.your_seat === 1 ? (isRu ? ' (Вы)' : ' (You)') : ''}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {isRu ? 'Длина' : 'Len'} {snake1?.length ?? snake1?.body.length ?? 3}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-extrabold tabular-nums text-rose-600 dark:text-rose-300">
              {snake1?.score ?? 0}
            </div>
            <div className="text-[10px] text-muted-foreground">/ {targetScore}</div>
          </div>
        </div>
      </div>

      {/* Live 20x20 Shared-Board Canvas */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative aspect-square w-full max-w-[480px] touch-none overflow-hidden rounded-2xl border border-border/80 bg-card p-1.5"
      >
        <HiDpiCanvas
          canvasRef={canvasRef}
          aria-label={isRu ? 'Арена Дуэли змеек 20 на 20' : 'Snake Duel 20 by 20 arena'}
          containerClassName="h-full w-full"
          onResize={(size) => {
            canvasSizeRef.current = size;
          }}
        />

        {room.phase === 'waiting' && onStart && room.seats.length >= 2 ? (
          <div className="absolute inset-0 flex items-center justify-center bg-background/70 backdrop-blur-xs">
            <button
              type="button"
              onClick={onStart}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-emerald-500"
            >
              <Play className="size-4" aria-hidden="true" />
              {isRu ? 'Начать дуэль' : 'Start Duel'}
            </button>
          </div>
        ) : null}

        {(room.phase === 'finished' || parsed?.status === 'finished') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/75 p-4 text-center backdrop-blur-xs">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
              {winnerName ? (
                <Trophy className="size-6" aria-hidden="true" />
              ) : (
                <Crown className="size-6" aria-hidden="true" />
              )}
            </div>
            <p className="text-lg font-extrabold text-foreground">
              {winnerName
                ? isRu
                  ? `Победил ${winnerName}!`
                  : `${winnerName} wins!`
                : isRu
                  ? 'Ничья!'
                  : "It's a draw!"}
            </p>
            {onRematch && isSeatedPlayer ? (
              <button
                type="button"
                onClick={onRematch}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-md hover:bg-emerald-500"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {isRu ? 'Реванш' : 'Rematch'}
              </button>
            ) : null}
          </div>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground">
        {isRu
          ? 'WASD, стрелки или свайп по арене • 1 общее яблоко (+10 очков)'
          : 'WASD, Arrow keys, or swipe the arena • 1 shared apple (+10 pts)'}
      </p>
    </div>
  );
}
