import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  BookOpen,
  Check,
  Eraser,
  Eye,
  EyeOff,
  Paintbrush,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Timer,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

type DifficultyKey = 'mixed' | 'easy' | 'medium' | 'hard';
type WordLang = 'ru' | 'en';

interface CanvasStroke {
  readonly color: string;
  readonly width: number;
  readonly points: readonly [number, number][];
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
const ROUND_TIMER_SECS = 60;

const WORD_BANK: Record<WordLang, Record<Exclude<DifficultyKey, 'mixed'>, readonly string[]>> = {
  ru: {
    easy: [
      'Кот',
      'Собака',
      'Солнце',
      'Дом',
      'Ракета',
      'Зонтик',
      'Пицца',
      'Дерево',
      'Яблоко',
      'Рыба',
      'Машина',
      'Бабочка',
      'Сердце',
      'Звезда',
      'Цветок',
      'Гриб',
      'Торт',
      'Мороженое',
      'Корабль',
      'Облако',
      'Луна',
      'Очки',
      'Корона',
      'Ключ',
      'Снеговик',
      'Воздушный шарик',
      'Кактус',
      'Черепаха',
      'Часы',
      'Книга',
      'Банан',
      'Радуга',
    ],
    medium: [
      'Космонавт',
      'Велосипед',
      'Пират',
      'Динозавр',
      'Робот',
      'Вулкан',
      'Гитара',
      'Маяк',
      'Скейтборд',
      'Вертолёт',
      'Осьминог',
      'Замок',
      'Кенгуру',
      'Пингвин',
      'Компас',
      'Фотоаппарат',
      'Палатка',
      'Поезд',
      'Кофемашина',
      'Скрипка',
      'Русалка',
      'Дракон',
      'Парашют',
      'Телескоп',
      'Светофор',
      'Акваланг',
      'Ноутбук',
      'Мельница',
      'Сфинкс',
      'Подводная лодка',
      'Барабан',
      'Крокодил',
    ],
    hard: [
      'Лабиринт',
      'Машина времени',
      'Дирижабль',
      'Чёрная дыра',
      'Иллюзионист',
      'Северное сияние',
      'Голограмма',
      'Колесо обозрения',
      'Бермудский треугольник',
      'Спутник',
      'Американские горки',
      'Дежавю',
      'Мираж',
      'Шахматный конь',
      'Катапульта',
      'Гравитация',
      'Невидимка',
      'Телепортация',
      'Вечный двигатель',
      'Хамелеон',
      'Сюрприз',
      'Архитектор',
      'Эхо',
      'Бессонница',
      'Кораблекрушение',
      'Изобретатель',
      'Карта сокровищ',
      'Ностальгия',
      'Затмение',
      'Метеорит',
      'Симфония',
      'Тайфун',
    ],
  },
  en: {
    easy: [
      'Cat',
      'Dog',
      'Sun',
      'House',
      'Rocket',
      'Umbrella',
      'Pizza',
      'Tree',
      'Apple',
      'Fish',
      'Car',
      'Butterfly',
      'Heart',
      'Star',
      'Flower',
      'Mushroom',
      'Cake',
      'Ice Cream',
      'Ship',
      'Cloud',
      'Moon',
      'Glasses',
      'Crown',
      'Key',
      'Snowman',
      'Balloon',
      'Cactus',
      'Turtle',
      'Clock',
      'Book',
      'Banana',
      'Rainbow',
    ],
    medium: [
      'Astronaut',
      'Bicycle',
      'Pirate',
      'Dinosaur',
      'Robot',
      'Volcano',
      'Guitar',
      'Lighthouse',
      'Skateboard',
      'Helicopter',
      'Octopus',
      'Castle',
      'Kangaroo',
      'Penguin',
      'Compass',
      'Camera',
      'Tent',
      'Train',
      'Coffee Machine',
      'Violin',
      'Mermaid',
      'Dragon',
      'Parachute',
      'Telescope',
      'Traffic Light',
      'Scuba Mask',
      'Laptop',
      'Windmill',
      'Sphinx',
      'Submarine',
      'Drum',
      'Crocodile',
    ],
    hard: [
      'Labyrinth',
      'Time Machine',
      'Airship',
      'Black Hole',
      'Magician',
      'Northern Lights',
      'Hologram',
      'Ferris Wheel',
      'Bermuda Triangle',
      'Satellite',
      'Roller Coaster',
      'Deja Vu',
      'Mirage',
      'Chess Knight',
      'Catapult',
      'Gravity',
      'Invisible Man',
      'Teleportation',
      'Perpetual Motion',
      'Chameleon',
      'Surprise',
      'Architect',
      'Echo',
      'Insomnia',
      'Shipwreck',
      'Inventor',
      'Treasure Map',
      'Nostalgia',
      'Eclipse',
      'Meteorite',
      'Symphony',
      'Typhoon',
    ],
  },
};

function normalizeMode(raw: string): DifficultyKey {
  if (raw === 'easy' || raw === 'medium' || raw === 'hard') return raw;
  return 'mixed';
}

function getWordPool(lang: WordLang, difficulty: DifficultyKey): readonly string[] {
  const bank = WORD_BANK[lang];
  if (difficulty === 'mixed') {
    return [...bank.easy, ...bank.medium, ...bank.hard];
  }
  return bank[difficulty];
}

function pickRandomWord(lang: WordLang, difficulty: DifficultyKey, previous?: string): string {
  const pool = getWordPool(lang, difficulty);
  if (pool.length === 0) return 'Crocodile';
  if (pool.length === 1) return pool[0] ?? 'Crocodile';
  let candidate = pool[Math.floor(Math.random() * pool.length)] ?? pool[0] ?? 'Crocodile';
  if (candidate === previous) {
    const idx = (pool.indexOf(candidate) + 1) % pool.length;
    candidate = pool[idx] ?? candidate;
  }
  return candidate;
}

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: CanvasStroke,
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
    const midX = (prevX + currX) / 2;
    const midY = (prevY + currY) / 2;
    ctx.quadraticCurveTo(prevX, prevY, midX, midY);
  }
  const last = stroke.points[stroke.points.length - 1];
  if (last) {
    ctx.lineTo((last[0] / MAX_COORD) * widthPx, (last[1] / MAX_COORD) * heightPx);
  }
  ctx.stroke();
}

export default function CrocodileGame({ sdk }: GameComponentProps) {
  const copy = sdk.env.locale === 'ru' ? ruLocale : enLocale;
  const difficulty = normalizeMode(sdk.modeId);

  const [paused, setPaused] = useState(false);
  const [wordLang, setWordLang] = useState<WordLang>(sdk.env.locale === 'ru' ? 'ru' : 'en');
  const [currentWord, setCurrentWord] = useState<string>(() =>
    pickRandomWord(sdk.env.locale === 'ru' ? 'ru' : 'en', difficulty),
  );
  const [wordVisible, setWordVisible] = useState(false);
  const [guessedCount, setGuessedCount] = useState(0);
  const [timerLeft, setTimerLeft] = useState(ROUND_TIMER_SECS);
  const [timerRunning, setTimerRunning] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const [color, setColor] = useState<string>(PALETTE[0]);
  const [brushSize, setBrushSize] = useState<number>(BRUSH_SIZES[1]);
  const [eraserActive, setEraserActive] = useState(false);
  const [strokes, setStrokes] = useState<CanvasStroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<CanvasStroke | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const draftStrokeRef = useRef<CanvasStroke | null>(null);

  useEffect(() => sdk.hud.onPauseChange(setPaused), [sdk.hud]);

  const resetRound = useCallback(
    (nextLang: WordLang = wordLang) => {
      setStrokes([]);
      setDraftStroke(null);
      draftStrokeRef.current = null;
      setTimerLeft(ROUND_TIMER_SECS);
      setTimerRunning(false);
      setWordVisible(false);
      setCurrentWord((prev) => pickRandomWord(nextLang, difficulty, prev));
    },
    [difficulty, wordLang],
  );

  useEffect(
    () =>
      sdk.hud.onRestart(() => {
        setGuessedCount(0);
        resetRound();
      }),
    [resetRound, sdk.hud],
  );

  useEffect(() => {
    sdk.hud.setScore(guessedCount, `${guessedCount}`);
    sdk.hud.setMetrics([
      { label: copy.solo.scoreLabel, value: guessedCount },
      { label: copy.solo.strokesLabel, value: strokes.length },
    ]);
  }, [copy.solo.scoreLabel, copy.solo.strokesLabel, guessedCount, sdk.hud, strokes.length]);

  useEffect(() => {
    if (!timerRunning || paused) return;
    if (timerLeft <= 0) {
      setTimerRunning(false);
      sdk.audio.playCue?.('click');
      return;
    }
    const id = window.setInterval(() => {
      setTimerLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [paused, sdk.audio, timerLeft, timerRunning]);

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

    for (const stroke of strokes) {
      drawStrokeOnContext(ctx, stroke, width, height);
    }
    if (draftStroke) {
      drawStrokeOnContext(ctx, draftStroke, width, height);
    }
  }, [draftStroke, strokes]);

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
      if (paused) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      activePointerIdRef.current = event.pointerId;
      const point = getNormalizedPoint(event);
      const next: CanvasStroke = {
        color: eraserActive ? ERASER_COLOR : color,
        width: eraserActive ? Math.max(14, brushSize + 6) : brushSize,
        points: [point],
      };
      draftStrokeRef.current = next;
      setDraftStroke(next);
    },
    [brushSize, color, eraserActive, getNormalizedPoint, paused],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (activePointerIdRef.current !== event.pointerId) return;
      const current = draftStrokeRef.current;
      if (!current) return;
      const pt = getNormalizedPoint(event);
      const last = current.points[current.points.length - 1];
      if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 4) return;
      const updated: CanvasStroke = {
        ...current,
        points: [...current.points, pt],
      };
      draftStrokeRef.current = updated;
      setDraftStroke(updated);
    },
    [getNormalizedPoint],
  );

  const finishStroke = useCallback((event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return;
    activePointerIdRef.current = null;
    const finished = draftStrokeRef.current;
    draftStrokeRef.current = null;
    setDraftStroke(null);
    if (finished && finished.points.length > 0) {
      setStrokes((prev) => [...prev, finished]);
    }
  }, []);

  const handleUndo = useCallback(() => {
    setStrokes((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setStrokes([]);
    setDraftStroke(null);
    draftStrokeRef.current = null;
  }, []);

  const handleMarkGuessed = useCallback(() => {
    setGuessedCount((prev) => prev + 1);
    sdk.audio.playCue?.('win');
    resetRound();
  }, [resetRound, sdk.audio]);

  const handleSwitchLang = useCallback(
    (nextLang: WordLang) => {
      setWordLang(nextLang);
      setWordVisible(false);
      setCurrentWord((prev) => pickRandomWord(nextLang, difficulty, prev));
    },
    [difficulty],
  );

  const formattedTimer = useMemo(() => {
    const mins = Math.floor(timerLeft / 60);
    const secs = timerLeft % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }, [timerLeft]);

  return (
    <div className="flex h-full min-h-[540px] w-full flex-col gap-2.5 overflow-x-hidden p-2 sm:p-3">
      {/* Top Party Word & Timer Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-orange-500/25 bg-card/90 px-3 py-2 shadow-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/15 px-2.5 py-1 text-xs font-semibold text-orange-600 dark:text-orange-400">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            {copy.solo.badge}
          </span>

          <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-muted/40 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => handleSwitchLang('ru')}
              className={`rounded-lg px-2 py-1 transition ${
                wordLang === 'ru'
                  ? 'bg-orange-500 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {copy.solo.wordLangRu}
            </button>
            <button
              type="button"
              onClick={() => handleSwitchLang('en')}
              className={`rounded-lg px-2 py-1 transition ${
                wordLang === 'en'
                  ? 'bg-orange-500 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {copy.solo.wordLangEn}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWordVisible((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl border border-orange-500/35 bg-orange-500/10 px-3 py-1.5 text-sm font-bold text-foreground transition hover:bg-orange-500/20"
          >
            {wordVisible ? (
              <EyeOff className="h-4 w-4 text-orange-500" />
            ) : (
              <Eye className="h-4 w-4 text-orange-500" />
            )}
            <span>{wordVisible ? currentWord : copy.solo.promptHidden}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCurrentWord((prev) => pickRandomWord(wordLang, difficulty, prev));
              setWordVisible(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
            title={copy.solo.newWord}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{copy.solo.newWord}</span>
          </button>

          <button
            type="button"
            onClick={handleMarkGuessed}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
          >
            <Check className="h-3.5 w-3.5" />
            {copy.solo.guessed}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (timerLeft === 0) setTimerLeft(ROUND_TIMER_SECS);
              setTimerRunning((r) => !r);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold tabular-nums transition ${
              timerLeft <= 10 && timerRunning
                ? 'bg-rose-500 text-white'
                : 'border border-border bg-background text-foreground hover:bg-muted'
            }`}
          >
            {timerRunning ? <Timer className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {formattedTimer}
          </button>
          <button
            type="button"
            onClick={() => {
              setTimerRunning(false);
              setTimerLeft(ROUND_TIMER_SECS);
            }}
            className="rounded-xl border border-border bg-background p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
            aria-label={copy.solo.timerReset}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{copy.solo.rules}</span>
          </button>
        </div>
      </div>

      {/* Full-bleed Smooth Touch/Mouse Canvas */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-[340px] w-full overflow-hidden rounded-2xl border-2 border-border/80 bg-white shadow-inner"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="h-full w-full cursor-crosshair touch-none select-none"
        />
      </div>

      {/* Compact Drawing Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/90 px-3 py-2 shadow-sm">
        {/* 10-color palette */}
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

        {/* Brush sizes + Eraser + Undo/Clear */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-muted/40 p-1">
            {BRUSH_SIZES.map((size) => {
              const active = brushSize === size;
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
                    active && !eraserActive
                      ? 'bg-orange-500 text-white'
                      : 'text-foreground hover:bg-muted'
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
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{copy.tools.undo}</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={strokes.length === 0}
            className="inline-flex items-center gap-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{copy.tools.clear}</span>
          </button>
        </div>
      </div>

      {/* Rules Modal */}
      {showRules && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={copy.rules.title}
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
                <Sparkles className="h-5 w-5 text-orange-500" />
                {copy.rules.title}
              </h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={copy.rules.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="space-y-2.5 text-sm text-muted-foreground">
              <li className="rounded-xl bg-muted/50 px-3 py-2">1. {copy.rules.step1}</li>
              <li className="rounded-xl bg-muted/50 px-3 py-2">2. {copy.rules.step2}</li>
              <li className="rounded-xl bg-muted/50 px-3 py-2">3. {copy.rules.step3}</li>
              <li className="rounded-xl bg-muted/50 px-3 py-2">4. {copy.rules.step4}</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowRules(false)}
              className="w-full rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-400"
            >
              {copy.rules.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
