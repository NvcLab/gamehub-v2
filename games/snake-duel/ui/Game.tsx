import type { GameComponentProps, GameLocale } from '@gamehub/game-sdk';
import { HiDpiCanvas, type HiDpiCanvasSize } from '@gamehub/game-sdk/react';
import { Bot, Crown, Play, RotateCcw, Swords, Trophy, Users } from 'lucide-react';
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

const GRID_SIZE = 20;
const FRUIT_POINTS = 10;
const TARGET_SCORE = 150;
const TICK_MS = 140;
const SWIPE_THRESHOLD_PX = 22;

type DuelMode = 'classic' | 'wrap';
type OpponentMode = 'bot' | 'local';
type BotDifficulty = 'easy' | 'medium' | 'hard';
type Direction = 'up' | 'down' | 'left' | 'right';
type MatchPhase = 'ready' | 'playing' | 'finished';
type FinishReason =
  | 'target_score'
  | 'wall_collision'
  | 'body_collision'
  | 'head_to_head'
  | 'double_crash'
  | 'board_full';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface SnakeEntity {
  seat: 0 | 1;
  body: Point[];
  dir: Direction;
  queue: Direction[];
  score: number;
  apples: number;
  alive: boolean;
}

interface DuelState {
  mode: DuelMode;
  snakes: [SnakeEntity, SnakeEntity];
  fruit: Point;
  tick: number;
  finished: boolean;
  winnerSeat: 0 | 1 | null;
  finishReason: FinishReason | null;
}

interface DuelSnapshot {
  readonly snakes: readonly [
    { readonly body: readonly Point[]; readonly dir: Direction; readonly alive: boolean },
    { readonly body: readonly Point[]; readonly dir: Direction; readonly alive: boolean },
  ];
  readonly fruit: Point;
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

function flattenMessages(source: Record<string, unknown>, prefix = ''): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(flat, flattenMessages(value as Record<string, unknown>, nextKey));
    } else if (typeof value === 'string') {
      flat[nextKey] = value;
    }
  }
  return flat;
}

const LOCALE_MAPS: Readonly<Record<GameLocale, Readonly<Record<string, string>>>> = {
  en: flattenMessages(enLocale as Record<string, unknown>),
  ru: flattenMessages(ruLocale as Record<string, unknown>),
};

function createTranslator(locale: GameLocale) {
  const map = LOCALE_MAPS[locale] ?? LOCALE_MAPS.en;
  return (key: string, params?: Record<string, string | number>): string => {
    const template = map[key] ?? LOCALE_MAPS.en[key] ?? key;
    if (!params) return template;
    return template.replace(PLACEHOLDER_RE, (match, name: string) => {
      const value = params[name];
      return value === undefined ? match : String(value);
    });
  };
}

function isOpposite(a: Direction, b: Direction): boolean {
  return (
    (a === 'up' && b === 'down') ||
    (a === 'down' && b === 'up') ||
    (a === 'left' && b === 'right') ||
    (a === 'right' && b === 'left')
  );
}

function dirDelta(dir: Direction): readonly [number, number] {
  switch (dir) {
    case 'up':
      return [0, -1];
    case 'down':
      return [0, 1];
    case 'left':
      return [-1, 0];
    case 'right':
      return [1, 0];
  }
}

function stepPoint(pt: Point, dir: Direction, mode: DuelMode): Point | null {
  const [dx, dy] = dirDelta(dir);
  const nx = pt.x + dx;
  const ny = pt.y + dy;
  if (mode === 'classic') {
    if (nx < 0 || nx >= GRID_SIZE || ny < 0 || ny >= GRID_SIZE) return null;
    return { x: nx, y: ny };
  }
  return {
    x: ((nx % GRID_SIZE) + GRID_SIZE) % GRID_SIZE,
    y: ((ny % GRID_SIZE) + GRID_SIZE) % GRID_SIZE,
  };
}

function bodyContains(body: readonly Point[], pt: Point, ignoreTail: boolean): boolean {
  const limit = ignoreTail && body.length > 1 ? body.length - 1 : body.length;
  for (let i = 0; i < limit; i += 1) {
    const seg = body[i];
    if (seg && seg.x === pt.x && seg.y === pt.y) return true;
  }
  return false;
}

function spawnFruit(s0: SnakeEntity, s1: SnakeEntity): Point | null {
  const free: Point[] = [];
  for (let y = 0; y < GRID_SIZE; y += 1) {
    for (let x = 0; x < GRID_SIZE; x += 1) {
      const pt = { x, y };
      if (!bodyContains(s0.body, pt, false) && !bodyContains(s1.body, pt, false)) {
        free.push(pt);
      }
    }
  }
  if (free.length === 0) return null;
  const idx = Math.floor(Math.random() * free.length);
  return free[idx] ?? free[0] ?? null;
}

function createInitialState(mode: DuelMode): DuelState {
  return {
    mode,
    snakes: [
      {
        seat: 0,
        body: [
          { x: 4, y: 9 },
          { x: 3, y: 9 },
          { x: 2, y: 9 },
        ],
        dir: 'right',
        queue: [],
        score: 0,
        apples: 0,
        alive: true,
      },
      {
        seat: 1,
        body: [
          { x: 15, y: 10 },
          { x: 16, y: 10 },
          { x: 17, y: 10 },
        ],
        dir: 'left',
        queue: [],
        score: 0,
        apples: 0,
        alive: true,
      },
    ],
    fruit: { x: 10, y: 5 },
    tick: 0,
    finished: false,
    winnerSeat: null,
    finishReason: null,
  };
}

function cloneSnapshot(state: DuelState): DuelSnapshot {
  return {
    snakes: [
      {
        body: state.snakes[0].body.map((p) => ({ x: p.x, y: p.y })),
        dir: state.snakes[0].dir,
        alive: state.snakes[0].alive,
      },
      {
        body: state.snakes[1].body.map((p) => ({ x: p.x, y: p.y })),
        dir: state.snakes[1].dir,
        alive: state.snakes[1].alive,
      },
    ],
    fruit: { x: state.fruit.x, y: state.fruit.y },
  };
}

function queueDirection(snake: SnakeEntity, next: Direction): void {
  const ref = snake.queue.length > 0 ? snake.queue[snake.queue.length - 1] : snake.dir;
  if (!ref || next === ref || isOpposite(next, ref)) return;
  if (snake.queue.length < 2) {
    snake.queue.push(next);
  } else {
    snake.queue[1] = next;
  }
}

function gridDistance(a: Point, b: Point, mode: DuelMode): number {
  let dx = Math.abs(a.x - b.x);
  let dy = Math.abs(a.y - b.y);
  if (mode === 'wrap') {
    dx = Math.min(dx, GRID_SIZE - dx);
    dy = Math.min(dy, GRID_SIZE - dy);
  }
  return dx + dy;
}

function floodFillCount(
  start: Point,
  blocked: ReadonlySet<number>,
  mode: DuelMode,
  limit: number,
): number {
  const visited = new Set<number>();
  const queue: Point[] = [start];
  visited.add(start.y * GRID_SIZE + start.x);
  let count = 0;

  while (queue.length > 0 && count < limit) {
    const cur = queue.shift();
    if (!cur) break;
    count += 1;
    for (const dir of ['up', 'down', 'left', 'right'] as const) {
      const next = stepPoint(cur, dir, mode);
      if (!next) continue;
      const key = next.y * GRID_SIZE + next.x;
      if (visited.has(key) || blocked.has(key)) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return count;
}

function chooseBotDirection(state: DuelState, difficulty: BotDifficulty): Direction {
  const bot = state.snakes[1];
  const rival = state.snakes[0];
  const head = bot.body[0];
  if (!head) return bot.dir;

  const candidates: Direction[] = (['up', 'down', 'left', 'right'] as const).filter(
    (d) => !isOpposite(d, bot.dir),
  );

  const blocked = new Set<number>();
  for (let i = 0; i < bot.body.length - 1; i += 1) {
    const seg = bot.body[i];
    if (seg) blocked.add(seg.y * GRID_SIZE + seg.x);
  }
  for (let i = 0; i < rival.body.length - 1; i += 1) {
    const seg = rival.body[i];
    if (seg) blocked.add(seg.y * GRID_SIZE + seg.x);
  }

  const rivalHead = rival.body[0];
  const rivalNextSet = new Set<number>();
  if (rivalHead) {
    for (const d of ['up', 'down', 'left', 'right'] as const) {
      if (isOpposite(d, rival.dir)) continue;
      const np = stepPoint(rivalHead, d, state.mode);
      if (np) rivalNextSet.add(np.y * GRID_SIZE + np.x);
    }
  }

  const floodLimit = difficulty === 'hard' ? 60 : difficulty === 'medium' ? 32 : 14;
  const scored: { dir: Direction; score: number }[] = [];

  for (const dir of candidates) {
    const next = stepPoint(head, dir, state.mode);
    if (!next) continue;
    const key = next.y * GRID_SIZE + next.x;
    if (blocked.has(key)) continue;

    const dist = gridDistance(next, state.fruit, state.mode);
    const space = floodFillCount(next, blocked, state.mode, floodLimit);
    let score = space * 3.2 - dist * 5.0;

    if (next.x === state.fruit.x && next.y === state.fruit.y) {
      score += 45;
    }

    if (rivalNextSet.has(key)) {
      if (bot.body.length > rival.body.length) {
        score += difficulty === 'hard' ? 12 : 0;
      } else {
        score -= difficulty === 'easy' ? 12 : 40;
      }
    }

    if (state.mode === 'classic') {
      const edgeDist = Math.min(next.x, next.y, GRID_SIZE - 1 - next.x, GRID_SIZE - 1 - next.y);
      if (edgeDist === 0) score -= 4;
    }

    if (difficulty === 'easy') {
      score += (Math.random() - 0.5) * 18;
    } else if (difficulty === 'medium') {
      score += (Math.random() - 0.5) * 5;
    }

    scored.push({ dir, score });
  }

  if (scored.length === 0) return bot.dir;
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.dir ?? bot.dir;
}

function stepDuel(state: DuelState): { ateBy: 0 | 1 | null } {
  if (state.finished) return { ateBy: null };
  state.tick += 1;

  const [s0, s1] = state.snakes;
  const nextDir0 = s0.queue.shift();
  if (nextDir0 && !isOpposite(nextDir0, s0.dir)) s0.dir = nextDir0;
  const nextDir1 = s1.queue.shift();
  if (nextDir1 && !isOpposite(nextDir1, s1.dir)) s1.dir = nextDir1;

  const oldHead0 = s0.body[0];
  const oldHead1 = s1.body[0];
  if (!oldHead0 || !oldHead1) {
    state.finished = true;
    state.finishReason = 'body_collision';
    return { ateBy: null };
  }

  const next0 = stepPoint(oldHead0, s0.dir, state.mode);
  const next1 = stepPoint(oldHead1, s1.dir, state.mode);

  if (
    next0 &&
    next1 &&
    ((next0.x === next1.x && next0.y === next1.y) ||
      (next0.x === oldHead1.x &&
        next0.y === oldHead1.y &&
        next1.x === oldHead0.x &&
        next1.y === oldHead0.y))
  ) {
    state.finished = true;
    state.finishReason = 'head_to_head';
    if (s0.body.length > s1.body.length) {
      s1.alive = false;
      state.winnerSeat = 0;
    } else if (s1.body.length > s0.body.length) {
      s0.alive = false;
      state.winnerSeat = 1;
    } else {
      s0.alive = false;
      s1.alive = false;
      state.winnerSeat = null;
    }
    return { ateBy: null };
  }

  const eat0 = next0 !== null && next0.x === state.fruit.x && next0.y === state.fruit.y;
  const eat1 = next1 !== null && next1.x === state.fruit.x && next1.y === state.fruit.y;

  const wall0 = next0 === null;
  const wall1 = next1 === null;
  const body0 =
    next0 !== null && (bodyContains(s0.body, next0, !eat0) || bodyContains(s1.body, next0, !eat1));
  const body1 =
    next1 !== null && (bodyContains(s1.body, next1, !eat1) || bodyContains(s0.body, next1, !eat0));

  const dead0 = wall0 || body0;
  const dead1 = wall1 || body1;

  if (dead0 || dead1) {
    if (dead0) s0.alive = false;
    if (dead1) s1.alive = false;
    state.finished = true;
    if (dead0 && dead1) {
      state.winnerSeat = null;
      state.finishReason = 'double_crash';
    } else if (dead0) {
      state.winnerSeat = 1;
      state.finishReason = wall0 ? 'wall_collision' : 'body_collision';
    } else {
      state.winnerSeat = 0;
      state.finishReason = wall1 ? 'wall_collision' : 'body_collision';
    }
    return { ateBy: null };
  }

  if (next0) {
    s0.body.unshift(next0);
    if (eat0) {
      s0.score += FRUIT_POINTS;
      s0.apples += 1;
    } else {
      s0.body.pop();
    }
  }
  if (next1) {
    s1.body.unshift(next1);
    if (eat1) {
      s1.score += FRUIT_POINTS;
      s1.apples += 1;
    } else {
      s1.body.pop();
    }
  }

  const ateBy: 0 | 1 | null = eat0 ? 0 : eat1 ? 1 : null;

  if (s0.score >= TARGET_SCORE) {
    state.finished = true;
    state.winnerSeat = 0;
    state.finishReason = 'target_score';
    return { ateBy };
  }
  if (s1.score >= TARGET_SCORE) {
    state.finished = true;
    state.winnerSeat = 1;
    state.finishReason = 'target_score';
    return { ateBy };
  }

  if (eat0 || eat1) {
    const nextFruit = spawnFruit(s0, s1);
    if (nextFruit) {
      state.fruit = nextFruit;
    } else {
      state.finished = true;
      state.finishReason = 'board_full';
      state.winnerSeat = s0.score > s1.score ? 0 : s1.score > s0.score ? 1 : null;
    }
  }

  return { ateBy };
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
  // Avoid streaking across the board on wrap-around teleports.
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return curr;
  return { x: prev.x + dx * alpha, y: prev.y + dy * alpha };
}

function renderArena(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  state: DuelState,
  prevSnap: DuelSnapshot | null,
  alpha: number,
  nowMs: number,
  isDark: boolean,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || cssWidth <= 0 || cssHeight <= 0) return;

  const size = Math.min(cssWidth, cssHeight);
  const offsetX = Math.floor((cssWidth - size) / 2);
  const offsetY = Math.floor((cssHeight - size) / 2);
  const cell = size / GRID_SIZE;

  ctx.clearRect(0, 0, cssWidth, cssHeight);

  // Arena backdrop
  ctx.fillStyle = isDark ? '#0b1220' : '#f1f5f9';
  drawRoundedRect(ctx, offsetX, offsetY, size, size, 14);
  ctx.fill();

  // Subtle checkerboard grid
  for (let y = 0; y < GRID_SIZE; y += 1) {
    for (let x = 0; x < GRID_SIZE; x += 1) {
      if ((x + y) % 2 === 0) {
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.025)' : 'rgba(15,23,42,0.03)';
        ctx.fillRect(offsetX + x * cell, offsetY + y * cell, cell, cell);
      }
    }
  }

  // Border (solid emerald/slate for classic, dashed cyan for wrap)
  ctx.save();
  ctx.lineWidth = 2;
  if (state.mode === 'wrap') {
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
  const fx = offsetX + (state.fruit.x + 0.5) * cell;
  const fy = offsetY + (state.fruit.y + 0.5) * cell;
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

  // Apple highlight + leaf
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

  // Render both snakes
  const palettes = [
    { head: '#10b981', body: '#059669', tail: '#047857', glow: 'rgba(16, 185, 129, 0.35)' },
    { head: '#f43f5e', body: '#e11d48', tail: '#be123c', glow: 'rgba(244, 63, 94, 0.35)' },
  ] as const;

  for (let sIdx = 0; sIdx < 2; sIdx += 1) {
    const snake = state.snakes[sIdx];
    const palette = palettes[sIdx];
    if (!snake || !palette) continue;
    const prevSnake = prevSnap?.snakes[sIdx];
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

export default function SnakeDuelGame({ sdk }: GameComponentProps) {
  const t = useMemo(() => createTranslator(sdk.env.locale), [sdk.env.locale]);
  const mode: DuelMode = sdk.modeId === 'wrap' ? 'wrap' : 'classic';

  const [opponentMode, setOpponentMode] = useState<OpponentMode>('bot');
  const [difficulty, setDifficulty] = useState<BotDifficulty>('medium');
  const [phase, setPhase] = useState<MatchPhase>('ready');
  const [paused, setPaused] = useState(false);
  const [scores, setScores] = useState<readonly [number, number]>([0, 0]);
  const [lengths, setLengths] = useState<readonly [number, number]>([3, 3]);
  const [winnerSeat, setWinnerSeat] = useState<0 | 1 | null>(null);
  const [finishReason, setFinishReason] = useState<FinishReason | null>(null);
  const [winStreak, setWinStreak] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const stateRef = useRef<DuelState>(createInitialState(mode));
  const prevSnapRef = useRef<DuelSnapshot | null>(null);
  const phaseRef = useRef<MatchPhase>('ready');
  const pausedRef = useRef<boolean>(false);
  const opponentModeRef = useRef<OpponentMode>('bot');
  const difficultyRef = useRef<BotDifficulty>('medium');
  const accumulatorMsRef = useRef<number>(0);
  const runTokenRef = useRef<string | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const winStreakRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);

  phaseRef.current = phase;
  pausedRef.current = paused;
  opponentModeRef.current = opponentMode;
  difficultyRef.current = difficulty;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasSizeRef = useRef<HiDpiCanvasSize>({
    cssWidth: 480,
    cssHeight: 480,
    pixelWidth: 480,
    pixelHeight: 480,
    dpr: 1,
  });
  const swipeOriginRef = useRef<{ x: number; y: number; id: number } | null>(null);

  const syncHud = useCallback(
    (st: DuelState) => {
      const p1 = st.snakes[0];
      const p2 = st.snakes[1];
      setScores([p1.score, p2.score]);
      setLengths([p1.body.length, p2.body.length]);
      sdk.hud.setScore(p1.score, sdk.format.number(p1.score));
      sdk.hud.setMetrics([
        { label: t('players.emerald'), value: `${p1.score}/${TARGET_SCORE}` },
        { label: t('players.rose'), value: `${p2.score}/${TARGET_SCORE}` },
        { label: t('hud.streak', { count: winStreakRef.current }), value: winStreakRef.current },
      ]);
    },
    [sdk, t],
  );

  const finalizeMatch = useCallback(
    async (st: DuelState) => {
      if (finishDispatchedRef.current) return;
      finishDispatchedRef.current = true;
      sdk.hud.setPlaying(false);
      setPhase('finished');
      setWinnerSeat(st.winnerSeat);
      setFinishReason(st.finishReason);

      const p1Won = st.winnerSeat === 0;
      const isDraw = st.winnerSeat === null;
      const nextStreak = p1Won ? winStreakRef.current + 1 : 0;
      winStreakRef.current = nextStreak;
      setWinStreak(nextStreak);

      if (p1Won) {
        sdk.audio.playCue?.('win');
        sdk.haptics.vibrate('success');
      } else if (isDraw) {
        sdk.audio.playCue?.('click');
      } else {
        sdk.audio.playCue?.('game_over');
        sdk.haptics.vibrate('error');
      }

      const durationMs = Math.max(2000, Math.round(performance.now() - startedAtMsRef.current));
      setSubmitting(true);
      try {
        await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: st.mode,
          score: st.snakes[0].score,
          durationMs,
          metadata: {
            wins: p1Won ? 1 : 0,
            win_streak: nextStreak,
            apples: st.snakes[0].apples,
            opponent: opponentModeRef.current,
            difficulty: difficultyRef.current,
            winner_seat: st.winnerSeat,
            finish_reason: st.finishReason,
          },
        });
      } catch {
        // Offline / guest fallback
      } finally {
        setSubmitting(false);
      }
    },
    [sdk],
  );

  const startMatch = useCallback(async () => {
    const fresh = createInitialState(mode);
    stateRef.current = fresh;
    prevSnapRef.current = cloneSnapshot(fresh);
    accumulatorMsRef.current = 0;
    finishDispatchedRef.current = false;
    startedAtMsRef.current = performance.now();
    setWinnerSeat(null);
    setFinishReason(null);
    setPaused(false);
    setPhase('playing');
    sdk.hud.setPlaying(true);
    syncHud(fresh);

    try {
      const started = await sdk.runs.start(mode);
      runTokenRef.current = started.runToken;
    } catch {
      runTokenRef.current = null;
    }
  }, [mode, sdk, syncHud]);

  // Reset board when mode changes
  useEffect(() => {
    const fresh = createInitialState(mode);
    stateRef.current = fresh;
    prevSnapRef.current = cloneSnapshot(fresh);
    accumulatorMsRef.current = 0;
    setPhase('ready');
    setWinnerSeat(null);
    setFinishReason(null);
    sdk.hud.setPlaying(false);
    syncHud(fresh);
  }, [mode, sdk, syncHud]);

  // Subscribe to HUD pause/restart
  useEffect(() => {
    const offPause = sdk.hud.onPauseChange((nextPaused) => {
      setPaused(nextPaused);
    });
    const offRestart = sdk.hud.onRestart(() => {
      void startMatch();
    });
    return () => {
      offPause();
      offRestart();
    };
  }, [sdk, startMatch]);

  // Keyboard controls strictly via KeyboardEvent.code (KeyF reserved for fullscreen)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const code = event.code;

      if (code === 'Space' || code === 'Enter') {
        if (phaseRef.current !== 'playing') {
          event.preventDefault();
          void startMatch();
        }
        return;
      }

      const wasdDir: Direction | null =
        code === 'KeyW'
          ? 'up'
          : code === 'KeyS'
            ? 'down'
            : code === 'KeyA'
              ? 'left'
              : code === 'KeyD'
                ? 'right'
                : null;

      const arrowDir: Direction | null =
        code === 'ArrowUp'
          ? 'up'
          : code === 'ArrowDown'
            ? 'down'
            : code === 'ArrowLeft'
              ? 'left'
              : code === 'ArrowRight'
                ? 'right'
                : null;

      if (!wasdDir && !arrowDir) return;
      event.preventDefault();

      if (phaseRef.current === 'ready') {
        void startMatch();
      }
      if (phaseRef.current !== 'playing' || pausedRef.current) return;

      if (opponentModeRef.current === 'local') {
        if (wasdDir) queueDirection(stateRef.current.snakes[0], wasdDir);
        if (arrowDir) queueDirection(stateRef.current.snakes[1], arrowDir);
      } else {
        const dir = wasdDir ?? arrowDir;
        if (dir) queueDirection(stateRef.current.snakes[0], dir);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startMatch]);

  // 60fps simulation + smooth interpolated canvas render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTime));
      lastTime = now;

      const st = stateRef.current;
      if (phaseRef.current === 'playing' && !pausedRef.current && !st.finished) {
        accumulatorMsRef.current += dt;
        while (accumulatorMsRef.current >= TICK_MS && !st.finished) {
          accumulatorMsRef.current -= TICK_MS;
          prevSnapRef.current = cloneSnapshot(st);

          if (opponentModeRef.current === 'bot') {
            const botDir = chooseBotDirection(st, difficultyRef.current);
            queueDirection(st.snakes[1], botDir);
          }

          const { ateBy } = stepDuel(st);
          if (ateBy !== null) {
            sdk.audio.playCue?.(ateBy === 0 ? 'score' : 'move');
            if (ateBy === 0) sdk.haptics.vibrate('tap');
          }
          syncHud(st);

          if (st.finished) {
            void finalizeMatch(st);
            break;
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const { cssWidth, cssHeight } = canvasSizeRef.current;
        const alpha =
          phaseRef.current === 'playing' && !pausedRef.current && !st.finished
            ? Math.max(0, Math.min(1, accumulatorMsRef.current / TICK_MS))
            : 1;
        renderArena(
          canvas,
          cssWidth,
          cssHeight,
          st,
          prevSnapRef.current,
          alpha,
          now,
          sdk.env.theme === 'dark',
        );
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [finalizeMatch, sdk, syncHud]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swipeOriginRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const origin = swipeOriginRef.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (Math.hypot(dx, dy) < SWIPE_THRESHOLD_PX) return;

    const dir: Direction =
      Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';

    swipeOriginRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };

    if (phaseRef.current === 'ready') {
      void startMatch();
    }
    if (phaseRef.current === 'playing' && !pausedRef.current) {
      queueDirection(stateRef.current.snakes[0], dir);
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (swipeOriginRef.current?.id === event.pointerId) {
      swipeOriginRef.current = null;
    }
  };

  const p1Name = opponentMode === 'bot' ? t('players.you') : t('players.p1');
  const p2Name = opponentMode === 'bot' ? t('players.bot') : t('players.p2');

  const winnerLabel = winnerSeat === 0 ? p1Name : winnerSeat === 1 ? p2Name : null;
  const loserLabel = winnerSeat === 0 ? p2Name : winnerSeat === 1 ? p1Name : p1Name;

  const reasonText = useMemo(() => {
    if (!finishReason) return '';
    switch (finishReason) {
      case 'target_score':
        return t('status.reason.target_score', { target: TARGET_SCORE });
      case 'wall_collision':
        return t('status.reason.wall_collision', { loser: loserLabel });
      case 'body_collision':
        return t('status.reason.body_collision', { loser: loserLabel });
      case 'head_to_head':
        return winnerSeat === null
          ? t('status.reason.head_to_head_draw')
          : t('status.reason.head_to_head_win');
      case 'double_crash':
        return t('status.reason.double_crash');
      case 'board_full':
        return t('status.reason.board_full');
    }
  }, [finishReason, loserLabel, t, winnerSeat]);

  return (
    <div className="mx-auto flex h-full w-full max-w-2xl flex-col items-center gap-3 overflow-hidden px-2 py-2 select-none">
      {/* Top Controls & Scoreboard */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/90 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setOpponentMode('bot');
              if (phase === 'playing') void startMatch();
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors ${
              opponentMode === 'bot'
                ? 'bg-emerald-600 text-white'
                : 'bg-muted/70 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Bot className="size-3.5" aria-hidden="true" />
            {t('opponent.bot')}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpponentMode('local');
              if (phase === 'playing') void startMatch();
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors ${
              opponentMode === 'local'
                ? 'bg-emerald-600 text-white'
                : 'bg-muted/70 text-muted-foreground hover:text-foreground'
            }`}
          >
            <Users className="size-3.5" aria-hidden="true" />
            {t('opponent.local')}
          </button>
        </div>

        {opponentMode === 'bot' ? (
          <div className="flex items-center gap-1">
            {(['easy', 'medium', 'hard'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setDifficulty(lvl)}
                className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                  difficulty === lvl
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                    : 'text-muted-foreground hover:bg-muted/60'
                }`}
              >
                {t(`opponent.${lvl}`)}
              </button>
            ))}
          </div>
        ) : (
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            {t(`modes.${mode}`)}
          </span>
        )}
      </div>

      {/* Live Dual Score Strip */}
      <div className="grid w-full grid-cols-2 gap-2">
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="size-3 rounded-full bg-emerald-500 shadow-sm shadow-emerald-500/50" />
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">{p1Name}</div>
              <div className="text-[11px] text-muted-foreground">
                {t('hud.length', { len: lengths[0] })}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-extrabold tabular-nums text-emerald-600 dark:text-emerald-300">
              {scores[0]}
            </div>
            <div className="text-[10px] font-medium text-muted-foreground">/ {TARGET_SCORE}</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="size-3 rounded-full bg-rose-500 shadow-sm shadow-rose-500/50" />
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-foreground">{p2Name}</div>
              <div className="text-[11px] text-muted-foreground">
                {t('hud.length', { len: lengths[1] })}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-base font-extrabold tabular-nums text-rose-600 dark:text-rose-300">
              {scores[1]}
            </div>
            <div className="text-[10px] font-medium text-muted-foreground">/ {TARGET_SCORE}</div>
          </div>
        </div>
      </div>

      {/* Responsive Full-Stage HiDPI Arena with Swipe Controls */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative flex aspect-square w-full max-w-[min(86vw,520px)] flex-1 touch-none items-center justify-center overflow-hidden rounded-2xl"
      >
        <HiDpiCanvas
          canvasRef={canvasRef}
          aria-label={t('controls.arenaLabel')}
          containerClassName="h-full w-full"
          onResize={(size) => {
            canvasSizeRef.current = size;
          }}
        />

        {phase === 'ready' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-2xl bg-background/75 p-5 text-center backdrop-blur-xs">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500">
              <Swords className="size-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold text-foreground">{t('title')}</h2>
              <p className="max-w-xs text-xs text-muted-foreground">
                {t('rules.summary', { target: TARGET_SCORE })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void startMatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md transition-transform hover:bg-emerald-500 active:scale-95"
            >
              <Play className="size-4" aria-hidden="true" />
              {t('status.start')}
            </button>
          </div>
        ) : null}

        {phase === 'playing' && paused ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-background/70 backdrop-blur-xs">
            <span className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-bold text-foreground shadow-md">
              {t('status.paused')}
            </span>
          </div>
        ) : null}

        {phase === 'finished' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-2xl bg-background/80 p-5 text-center backdrop-blur-xs">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
              {winnerSeat !== null ? (
                <Trophy className="size-6" aria-hidden="true" />
              ) : (
                <Crown className="size-6" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1">
              <h3 className="text-lg font-extrabold text-foreground">
                {winnerLabel ? t('status.win', { name: winnerLabel }) : t('status.draw')}
              </h3>
              <p className="text-xs text-muted-foreground">{reasonText}</p>
              {submitting ? (
                <p className="text-[11px] text-muted-foreground">{t('status.submitting')}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => void startMatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-md transition-transform hover:bg-emerald-500 active:scale-95"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {t('status.rematch')}
            </button>
          </div>
        ) : null}
      </div>

      {/* Controls & Rules Hint */}
      <p className="text-center text-xs text-muted-foreground">
        {sdk.env.device === 'mobile'
          ? t('controls.mobile')
          : opponentMode === 'local'
            ? t('controls.localDesktop')
            : t('controls.botDesktop')}
      </p>
    </div>
  );
}
