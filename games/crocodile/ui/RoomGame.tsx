import {
  CheckCircle2,
  Crown,
  Eraser,
  Paintbrush,
  Play,
  RefreshCw,
  Send,
  SkipForward,
  Sparkles,
  Timer,
  Trash2,
  Trophy,
  Undo2,
  Users,
} from 'lucide-react';
import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

export interface CrocodileRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready?: boolean;
  readonly connected: boolean;
}

export interface CrocodileRoomSnapshot {
  readonly code: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly min_players?: number;
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly winner_seat?: number | null;
  readonly seats: readonly CrocodileRoomSeat[];
  readonly rematch_votes: readonly number[];
}

interface DrawStroke {
  readonly color: string;
  readonly width: number;
  readonly points: readonly [number, number][];
}

interface GuessFeedback {
  readonly seat: number;
  readonly text: string;
}

interface CrocodileServerState {
  readonly phase: 'waiting' | 'choosing' | 'drawing' | 'finished';
  readonly difficulty: 'mixed' | 'easy' | 'medium' | 'hard';
  readonly language: 'ru' | 'en';
  readonly rounds: number;
  readonly current_round: number;
  readonly drawer_seat: number;
  readonly turn_number: number;
  readonly total_turns: number;
  readonly turn_duration_secs: number;
  readonly turn_started_at_ms: number | null;
  readonly scores: readonly number[];
  readonly guessed_seats: readonly number[];
  readonly word_hint: string | null;
  readonly word_length: number | null;
  readonly secret_word: string | null;
  readonly word_choices: readonly string[] | null;
  readonly last_turn_word: string | null;
  readonly strokes: readonly DrawStroke[];
  readonly recent_guesses: readonly GuessFeedback[];
  readonly winner_seat: number | null;
}

export interface CrocodileRoomGameProps {
  readonly room: CrocodileRoomSnapshot;
  readonly state: Record<string, unknown> | null;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart: () => void;
  readonly onRematch: () => void;
}

const PALETTE = [
  '#18181b',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#92400e',
] as const;

const BRUSH_SIZES = [4, 8, 14, 22] as const;
const ERASER_COLOR = '#ffffff';
const MAX_COORD = 1000;
const MAX_POINTS_PER_SEND = 240;

function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

function parseState(raw: Record<string, unknown> | null): CrocodileServerState {
  const s = (raw ?? {}) as Partial<CrocodileServerState>;
  return {
    phase: s.phase ?? 'waiting',
    difficulty: s.difficulty ?? 'mixed',
    language: s.language ?? 'ru',
    rounds: typeof s.rounds === 'number' ? s.rounds : 3,
    current_round: typeof s.current_round === 'number' ? s.current_round : 1,
    drawer_seat: typeof s.drawer_seat === 'number' ? s.drawer_seat : 0,
    turn_number: typeof s.turn_number === 'number' ? s.turn_number : 0,
    total_turns: typeof s.total_turns === 'number' ? s.total_turns : 0,
    turn_duration_secs: typeof s.turn_duration_secs === 'number' ? s.turn_duration_secs : 75,
    turn_started_at_ms: typeof s.turn_started_at_ms === 'number' ? s.turn_started_at_ms : null,
    scores: Array.isArray(s.scores) ? s.scores : [],
    guessed_seats: Array.isArray(s.guessed_seats) ? s.guessed_seats : [],
    word_hint: typeof s.word_hint === 'string' ? s.word_hint : null,
    word_length: typeof s.word_length === 'number' ? s.word_length : null,
    secret_word: typeof s.secret_word === 'string' ? s.secret_word : null,
    word_choices: Array.isArray(s.word_choices) ? s.word_choices : null,
    last_turn_word: typeof s.last_turn_word === 'string' ? s.last_turn_word : null,
    strokes: Array.isArray(s.strokes) ? s.strokes : [],
    recent_guesses: Array.isArray(s.recent_guesses) ? s.recent_guesses : [],
    winner_seat: typeof s.winner_seat === 'number' ? s.winner_seat : null,
  };
}

function downsamplePoints(points: readonly [number, number][]): [number, number][] {
  if (points.length <= MAX_POINTS_PER_SEND) {
    return points.map(([x, y]) => [x, y]);
  }
  const result: [number, number][] = [];
  const step = (points.length - 1) / (MAX_POINTS_PER_SEND - 1);
  for (let i = 0; i < MAX_POINTS_PER_SEND; i += 1) {
    const pt = points[Math.round(i * step)];
    if (pt) result.push([pt[0], pt[1]]);
  }
  return result;
}

function renderStroke(
  ctx: CanvasRenderingContext2D,
  stroke: DrawStroke,
  widthPx: number,
  heightPx: number,
): void {
  if (stroke.points.length === 0) return;
  const scale = Math.min(widthPx, heightPx) / 600;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(2, stroke.width * scale);

  const first = stroke.points[0];
  if (!first) return;
  const startX = (first[0] / MAX_COORD) * widthPx;
  const startY = (first[1] / MAX_COORD) * heightPx;

  if (stroke.points.length === 1) {
    ctx.beginPath();
    ctx.arc(startX, startY, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let i = 1; i < stroke.points.length; i += 1) {
    const prev = stroke.points[i - 1];
    const curr = stroke.points[i];
    if (!prev || !curr) continue;
    const prevX = (prev[0] / MAX_COORD) * widthPx;
    const prevY = (prev[1] / MAX_COORD) * heightPx;
    const currX = (curr[0] / MAX_COORD) * widthPx;
    const currY = (curr[1] / MAX_COORD) * heightPx;
    ctx.quadraticCurveTo(prevX, prevY, (prevX + currX) / 2, (prevY + currY) / 2);
  }
  const last = stroke.points[stroke.points.length - 1];
  if (last) {
    ctx.lineTo((last[0] / MAX_COORD) * widthPx, (last[1] / MAX_COORD) * heightPx);
  }
  ctx.stroke();
}

export function CrocodileRoomGame({
  room,
  state,
  locale,
  onAction,
  onStart,
  onRematch,
}: CrocodileRoomGameProps) {
  const copy = locale === 'ru' ? ruLocale : enLocale;
  const game = useMemo(() => parseState(state), [state]);

  const isHost = room.your_seat === 0;
  const isDrawer = room.your_seat !== null && room.your_seat === game.drawer_seat;
  const hasGuessed = room.your_seat !== null && game.guessed_seats.includes(room.your_seat);
  const canDraw = room.phase === 'playing' && game.phase === 'drawing' && isDrawer;

  const [color, setColor] = useState<string>(PALETTE[0]);
  const [brushSize, setBrushSize] = useState<number>(BRUSH_SIZES[1]);
  const [eraserActive, setEraserActive] = useState(false);
  const [draftStroke, setDraftStroke] = useState<DrawStroke | null>(null);
  const [guessInput, setGuessInput] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const draftStrokeRef = useRef<DrawStroke | null>(null);

  // Tick every 500ms while drawing so the countdown bar stays live.
  useEffect(() => {
    if (game.phase !== 'drawing' || game.turn_started_at_ms === null) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [game.phase, game.turn_started_at_ms]);

  const secondsLeft = useMemo(() => {
    if (game.phase !== 'drawing' || game.turn_started_at_ms === null) {
      return game.turn_duration_secs;
    }
    const elapsed = Math.floor((nowMs - game.turn_started_at_ms) / 1000);
    return Math.max(0, game.turn_duration_secs - elapsed);
  }, [game.phase, game.turn_duration_secs, game.turn_started_at_ms, nowMs]);

  const seatName = useCallback(
    (seatIdx: number): string => {
      const found = room.seats.find((s) => s.seat === seatIdx);
      return found ? found.display_name : `#${seatIdx + 1}`;
    },
    [room.seats],
  );

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const rect = container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    for (const stroke of game.strokes) {
      renderStroke(ctx, stroke, width, height);
    }
    if (draftStroke) {
      renderStroke(ctx, draftStroke, width, height);
    }
  }, [draftStroke, game.strokes]);

  useEffect(() => {
    redrawCanvas();
  }, [redrawCanvas]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => redrawCanvas());
    observer.observe(container);
    return () => observer.disconnect();
  }, [redrawCanvas]);

  const getNormalizedPoint = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
      const canvas = canvasRef.current;
      if (!canvas) return [0, 0];
      const rect = canvas.getBoundingClientRect();
      const x = Math.round(
        Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width))) * MAX_COORD,
      );
      const y = Math.round(
        Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height))) * MAX_COORD,
      );
      return [x, y];
    },
    [],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!canDraw) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      activePointerIdRef.current = event.pointerId;
      const point = getNormalizedPoint(event);
      const next: DrawStroke = {
        color: eraserActive ? ERASER_COLOR : color,
        width: eraserActive ? Math.min(24, Math.max(14, brushSize + 6)) : brushSize,
        points: [point],
      };
      draftStrokeRef.current = next;
      setDraftStroke(next);
    },
    [brushSize, canDraw, color, eraserActive, getNormalizedPoint],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!canDraw || activePointerIdRef.current !== event.pointerId) return;
      const current = draftStrokeRef.current;
      if (!current) return;
      const pt = getNormalizedPoint(event);
      const last = current.points[current.points.length - 1];
      if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 5) return;
      const updated: DrawStroke = {
        ...current,
        points: [...current.points, pt],
      };
      draftStrokeRef.current = updated;
      setDraftStroke(updated);
    },
    [canDraw, getNormalizedPoint],
  );

  const finishStroke = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (activePointerIdRef.current !== event.pointerId) return;
      activePointerIdRef.current = null;
      const finished = draftStrokeRef.current;
      draftStrokeRef.current = null;
      setDraftStroke(null);
      if (finished && finished.points.length > 0 && canDraw) {
        onAction({
          type: 'stroke',
          color: finished.color,
          width: finished.width,
          points: downsamplePoints(finished.points),
        });
      }
    },
    [canDraw, onAction],
  );

  const handleGuessSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = guessInput.trim();
      if (!trimmed) return;
      onAction({ type: 'guess', text: trimmed });
      setGuessInput('');
    },
    [guessInput, onAction],
  );

  const sortedScoreboard = useMemo(() => {
    return room.seats
      .map((s) => ({
        ...s,
        score: game.scores[s.seat] ?? 0,
        isDrawing: room.phase === 'playing' && s.seat === game.drawer_seat,
        guessed: game.guessed_seats.includes(s.seat),
      }))
      .sort((a, b) => b.score - a.score || a.seat - b.seat);
  }, [game.drawer_seat, game.guessed_seats, game.scores, room.phase, room.seats]);

  // Waiting Lobby View
  if (room.phase === 'waiting' || game.phase === 'waiting') {
    const canStart = isHost && room.seats.length >= (room.min_players ?? 2);
    const difficulties: readonly ('mixed' | 'easy' | 'medium' | 'hard')[] = [
      'mixed',
      'easy',
      'medium',
      'hard',
    ];
    const roundOptions = [2, 3, 4, 5] as const;

    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-2 sm:p-4">
        <div className="rounded-2xl border border-orange-500/30 bg-card p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-orange-500">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-foreground">{copy.room.waitingTitle}</h2>
              <p className="text-xs text-muted-foreground">{copy.room.waitingSubtitle}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {/* Difficulty */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                {copy.room.difficulty}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {difficulties.map((diff) => {
                  const active = game.difficulty === diff;
                  return (
                    <button
                      key={diff}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onAction({ type: 'configure', difficulty: diff })}
                      className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'bg-orange-500 text-white shadow-xs'
                          : 'border border-border bg-background text-foreground hover:bg-muted disabled:opacity-60'
                      }`}
                    >
                      {copy.modes[diff]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rounds */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                {copy.room.rounds}
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {roundOptions.map((r) => {
                  const active = game.rounds === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onAction({ type: 'configure', rounds: r })}
                      className={`rounded-xl py-1.5 text-xs font-bold transition ${
                        active
                          ? 'bg-orange-500 text-white shadow-xs'
                          : 'border border-border bg-background text-foreground hover:bg-muted disabled:opacity-60'
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-muted-foreground">
                {copy.room.language}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(['ru', 'en'] as const).map((lang) => {
                  const active = game.language === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onAction({ type: 'configure', language: lang })}
                      className={`rounded-xl py-1.5 text-xs font-bold uppercase transition ${
                        active
                          ? 'bg-orange-500 text-white shadow-xs'
                          : 'border border-border bg-background text-foreground hover:bg-muted disabled:opacity-60'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Users className="h-4 w-4 text-orange-500" />
              <span>
                {room.seats.length} / {room.max_players}
              </span>
            </div>

            {isHost ? (
              <button
                type="button"
                disabled={!canStart}
                onClick={onStart}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="h-4 w-4" />
                {canStart ? copy.room.startGame : copy.room.needPlayers}
              </button>
            ) : (
              <span className="text-xs font-medium text-muted-foreground">
                {copy.room.waitingTitle}...
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const effectiveWinner = room.winner_seat ?? game.winner_seat;
  const hasVotedRematch = room.your_seat !== null && room.rematch_votes.includes(room.your_seat);

  return (
    <div className="flex h-full min-h-[540px] w-full flex-col gap-2.5 overflow-x-hidden">
      {/* Top HUD Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-orange-500/25 bg-card/95 px-3 py-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-orange-500/15 px-2.5 py-1 text-xs font-bold text-orange-600 dark:text-orange-400">
            {formatTemplate(copy.room.roundBadge, {
              current: game.current_round,
              total: game.rounds,
            })}
          </span>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Paintbrush className="h-3.5 w-3.5 text-orange-500" />
            {isDrawer
              ? copy.room.youDraw
              : formatTemplate(copy.room.drawerBanner, { name: seatName(game.drawer_seat) })}
          </span>
        </div>

        {/* Center Word / Masked Hint */}
        <div className="flex items-center gap-2">
          {game.secret_word ? (
            <span className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-sm font-extrabold tracking-wide text-emerald-700 dark:text-emerald-300">
              {formatTemplate(copy.room.yourWord, { word: game.secret_word })}
            </span>
          ) : game.word_hint ? (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/50 px-3 py-1">
              <span className="font-mono text-sm font-bold tracking-widest text-foreground">
                {game.word_hint}
              </span>
              {game.word_length !== null && (
                <span className="text-[11px] font-semibold text-muted-foreground">
                  ({formatTemplate(copy.room.lettersCount, { count: game.word_length })})
                </span>
              )}
            </div>
          ) : null}
        </div>

        {/* Timer + Skip */}
        <div className="flex items-center gap-2">
          {game.phase === 'drawing' && (
            <span
              className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold tabular-nums ${
                secondsLeft <= 12
                  ? 'bg-rose-500 text-white'
                  : 'border border-border bg-background text-foreground'
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              {secondsLeft}s
            </span>
          )}
          {(isDrawer || isHost) && room.phase === 'playing' && (
            <button
              type="button"
              onClick={() => onAction({ type: 'next_turn' })}
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              <SkipForward className="h-3.5 w-3.5" />
              {copy.room.skipTurn}
            </button>
          )}
        </div>
      </div>

      {/* Live Scoreboard Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
        {sortedScoreboard.map((p) => (
          <div
            key={p.seat}
            className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold ${
              p.isDrawing
                ? 'border-orange-500/60 bg-orange-500/10 text-foreground'
                : p.guessed
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border/70 bg-card text-foreground'
            }`}
          >
            {p.isDrawing && <Paintbrush className="h-3 w-3 text-orange-500" />}
            {p.guessed && <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
            <span className="max-w-[110px] truncate">{p.display_name}</span>
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-bold tabular-nums">
              {p.score}
            </span>
          </div>
        ))}
      </div>

      {/* Main Canvas Stage with Overlays */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[320px] w-full overflow-hidden rounded-2xl border-2 border-border/80 bg-white shadow-inner"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`h-full w-full touch-none select-none ${
            canDraw ? 'cursor-crosshair' : 'cursor-default'
          }`}
        />

        {/* Word Pick Overlay */}
        {room.phase === 'playing' && game.phase === 'choosing' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-950/75 p-4 text-center backdrop-blur-xs">
            {game.last_turn_word && (
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-orange-300">
                {formatTemplate(copy.room.lastWord, { word: game.last_turn_word })}
              </span>
            )}
            {isDrawer && game.word_choices ? (
              <>
                <h3 className="text-lg font-bold text-white">{copy.room.pickWordTitle}</h3>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {game.word_choices.map((choice, idx) => (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => onAction({ type: 'pick_word', index: idx })}
                      className="rounded-2xl border border-orange-400/50 bg-orange-500 px-5 py-3 text-base font-extrabold text-white shadow-lg transition hover:scale-[1.03] hover:bg-orange-400"
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 text-white">
                <Sparkles className="h-7 w-7 animate-pulse text-orange-400" />
                <p className="text-base font-bold">
                  {formatTemplate(copy.room.waitingForPick, { name: seatName(game.drawer_seat) })}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Finished Overlay */}
        {(room.phase === 'finished' || game.phase === 'finished') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-950/80 p-5 text-center backdrop-blur-xs">
            <Trophy className="h-10 w-10 text-amber-400" />
            <div className="space-y-1">
              <h3 className="text-xl font-extrabold text-white">{copy.room.finishedTitle}</h3>
              <p className="text-sm font-semibold text-orange-300">
                {effectiveWinner !== null && effectiveWinner !== undefined
                  ? formatTemplate(copy.room.winnerBanner, { name: seatName(effectiveWinner) })
                  : copy.room.drawBanner}
              </p>
            </div>

            <div className="w-full max-w-sm space-y-1.5 rounded-2xl border border-white/10 bg-white/5 p-3">
              {sortedScoreboard.slice(0, 6).map((p, rank) => (
                <div
                  key={p.seat}
                  className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-1.5 text-sm text-white"
                >
                  <span className="flex items-center gap-2 font-semibold">
                    {rank === 0 && <Crown className="h-4 w-4 text-amber-400" />}
                    {p.display_name}
                  </span>
                  <span className="font-bold tabular-nums text-orange-300">
                    {formatTemplate(copy.room.points, { count: p.score })}
                  </span>
                </div>
              ))}
            </div>

            {room.your_seat !== null && (
              <button
                type="button"
                onClick={onRematch}
                disabled={hasVotedRematch}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-md transition hover:bg-orange-400 disabled:opacity-60"
              >
                <RefreshCw className="h-4 w-4" />
                {hasVotedRematch
                  ? formatTemplate(copy.room.rematchVoted, {
                      count: room.rematch_votes.length,
                      total: room.seats.length,
                    })
                  : copy.room.rematch}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Drawer Toolbar OR Guesser Quick Guess Bar */}
      {canDraw ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/95 px-3 py-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            {PALETTE.map((swatch) => {
              const selected = !eraserActive && color === swatch;
              return (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => {
                    setColor(swatch);
                    setEraserActive(false);
                  }}
                  aria-label={swatch}
                  className={`h-7 w-7 rounded-full border-2 transition-transform ${
                    selected
                      ? 'scale-110 border-orange-500 ring-2 ring-orange-400/50'
                      : 'border-border/80 hover:scale-105'
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-muted/40 p-1">
              {BRUSH_SIZES.map((size) => {
                const active = !eraserActive && brushSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    onClick={() => {
                      setBrushSize(size);
                      setEraserActive(false);
                    }}
                    aria-label={`${copy.tools.size} ${size}`}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                      active ? 'bg-orange-500 text-white' : 'text-foreground hover:bg-muted'
                    }`}
                  >
                    <span
                      className="rounded-full bg-current"
                      style={{
                        width: `${Math.min(18, Math.max(5, Math.round(size * 0.75)))}px`,
                        height: `${Math.min(18, Math.max(5, Math.round(size * 0.75)))}px`,
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setEraserActive((e) => !e)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                eraserActive
                  ? 'border-orange-500 bg-orange-500 text-white'
                  : 'border-border bg-background text-foreground hover:bg-muted'
              }`}
            >
              {eraserActive ? (
                <Paintbrush className="h-3.5 w-3.5" />
              ) : (
                <Eraser className="h-3.5 w-3.5" />
              )}
              <span>{eraserActive ? copy.tools.brush : copy.tools.eraser}</span>
            </button>

            <button
              type="button"
              onClick={() => onAction({ type: 'undo' })}
              disabled={game.strokes.length === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{copy.tools.undo}</span>
            </button>

            <button
              type="button"
              onClick={() => onAction({ type: 'clear' })}
              disabled={game.strokes.length === 0}
              className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{copy.tools.clear}</span>
            </button>
          </div>
        </div>
      ) : room.phase === 'playing' && game.phase === 'drawing' ? (
        <div className="space-y-1.5 rounded-2xl border border-border/70 bg-card/95 p-2.5 shadow-sm">
          {game.recent_guesses.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {game.recent_guesses.map((entry) => (
                <span
                  key={`${entry.seat}-${entry.text}`}
                  className="rounded-lg bg-muted px-2 py-0.5 text-muted-foreground"
                >
                  <strong className="text-foreground">{seatName(entry.seat)}:</strong> {entry.text}
                </span>
              ))}
            </div>
          )}

          {room.your_seat === null ? (
            <p className="text-center text-xs font-medium text-muted-foreground">
              {copy.room.spectatorHint}
            </p>
          ) : hasGuessed ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500/15 py-2 text-sm font-bold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {copy.room.alreadyGuessed}
            </div>
          ) : (
            <form onSubmit={handleGuessSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value)}
                maxLength={80}
                placeholder={copy.room.guessPlaceholder}
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25"
              />
              <button
                type="submit"
                disabled={!guessInput.trim()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-sm font-bold text-white transition hover:bg-orange-400 disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
                {copy.room.guessSubmit}
              </button>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default CrocodileRoomGame;
