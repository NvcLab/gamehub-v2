import type { ColorblindPalette, GameTheme } from '@gamehub/game-sdk';
import type { SnakeSnapshot } from './engine-bridge.js';

export interface SnakeRenderOptions {
  readonly theme: GameTheme;
  readonly colorblindPalette: ColorblindPalette;
  readonly reducedMotion: boolean;
  readonly showGrid?: boolean;
  readonly nowMs?: number;
}

interface BoardPalette {
  readonly background: string;
  readonly grid: string;
  readonly border: string;
  readonly wrapBorder: string;
  readonly snakeHead: string;
  readonly snakeBodyStart: readonly [number, number, number];
  readonly snakeBodyEnd: readonly [number, number, number];
  readonly snakeGlow: string;
  readonly eyeWhite: string;
  readonly eyePupil: string;
  readonly foodFill: string;
  readonly foodGlow: string;
  readonly foodHighlight: string;
  readonly foodStem: string;
}

function resolvePalette(theme: GameTheme, colorblind: ColorblindPalette): BoardPalette {
  const isLight = theme === 'light';

  if (colorblind === 'protanopia' || colorblind === 'deuteranopia') {
    return {
      background: isLight ? '#f8fafc' : '#090d16',
      grid: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.09)',
      border: isLight ? '#cbd5e1' : '#1e293b',
      wrapBorder: '#38bdf8',
      snakeHead: '#0284c7',
      snakeBodyStart: [14, 165, 233],
      snakeBodyEnd: [3, 105, 161],
      snakeGlow: 'rgba(14, 165, 233, 0.45)',
      eyeWhite: '#f8fafc',
      eyePupil: '#0f172a',
      foodFill: '#f59e0b',
      foodGlow: 'rgba(245, 158, 11, 0.45)',
      foodHighlight: '#fef3c7',
      foodStem: '#78350f',
    };
  }

  if (colorblind === 'tritanopia') {
    return {
      background: isLight ? '#f8fafc' : '#090d16',
      grid: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.09)',
      border: isLight ? '#cbd5e1' : '#1e293b',
      wrapBorder: '#06b6d4',
      snakeHead: '#0d9488',
      snakeBodyStart: [20, 184, 166],
      snakeBodyEnd: [15, 118, 110],
      snakeGlow: 'rgba(20, 184, 166, 0.45)',
      eyeWhite: '#f8fafc',
      eyePupil: '#0f172a',
      foodFill: '#f43f5e',
      foodGlow: 'rgba(244, 63, 94, 0.45)',
      foodHighlight: '#ffe4e6',
      foodStem: '#881337',
    };
  }

  return {
    background: isLight ? '#f1f5f9' : '#070b12',
    grid: isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(148, 163, 184, 0.08)',
    border: isLight ? '#cbd5e1' : '#1e293b',
    wrapBorder: '#10b981',
    snakeHead: '#34d399',
    snakeBodyStart: [16, 185, 129],
    snakeBodyEnd: [6, 95, 70],
    snakeGlow: 'rgba(52, 211, 153, 0.5)',
    eyeWhite: '#f8fafc',
    eyePupil: '#022c22',
    foodFill: '#f43f5e',
    foodGlow: 'rgba(244, 63, 94, 0.52)',
    foodHighlight: '#fda4af',
    foodStem: '#22c55e',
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

function lerpColor(
  start: readonly [number, number, number],
  end: readonly [number, number, number],
  t: number,
): string {
  const clamped = Math.min(1, Math.max(0, t));
  const r = Math.round(start[0] + (end[0] - start[0]) * clamped);
  const g = Math.round(start[1] + (end[1] - start[1]) * clamped);
  const b = Math.round(start[2] + (end[2] - start[2]) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Renders the current Snake arena snapshot onto a HiDPI 2D canvas context.
 */
export function renderSnakeBoard(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  snapshot: SnakeSnapshot,
  options: SnakeRenderOptions,
): void {
  if (cssWidth <= 0 || cssHeight <= 0) {
    return;
  }

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return;
  }
  if (!ctx) {
    return;
  }

  const palette = resolvePalette(options.theme, options.colorblindPalette);
  const showGrid = options.showGrid ?? true;
  const boardPx = Math.min(cssWidth, cssHeight);
  const offsetX = Math.floor((cssWidth - boardPx) / 2);
  const offsetY = Math.floor((cssHeight - boardPx) / 2);
  const cellW = boardPx / snapshot.width;
  const cellH = boardPx / snapshot.height;

  ctx.save();
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  // Subtle grid lines
  if (showGrid) {
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < snapshot.width; x += 1) {
      const gx = offsetX + Math.round(x * cellW) + 0.5;
      ctx.moveTo(gx, offsetY);
      ctx.lineTo(gx, offsetY + boardPx);
    }
    for (let y = 1; y < snapshot.height; y += 1) {
      const gy = offsetY + Math.round(y * cellH) + 0.5;
      ctx.moveTo(offsetX, gy);
      ctx.lineTo(offsetX + boardPx, gy);
    }
    ctx.stroke();
  }

  // Arena frame (solid for classic, glowing dashed portal for wrap)
  ctx.save();
  if (snapshot.mode === 'wrap') {
    ctx.strokeStyle = palette.wrapBorder;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.shadowColor = palette.snakeGlow;
    ctx.shadowBlur = 8;
  } else {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 2;
  }
  ctx.strokeRect(offsetX + 1, offsetY + 1, boardPx - 2, boardPx - 2);
  ctx.restore();

  // Pulsing apple
  if (snapshot.food) {
    const cx = offsetX + (snapshot.food.x + 0.5) * cellW;
    const cy = offsetY + (snapshot.food.y + 0.5) * cellH;
    const now = options.nowMs ?? 0;
    const pulse = options.reducedMotion ? 1 : 1 + 0.08 * Math.sin(now / 180);
    const radius = Math.min(cellW, cellH) * 0.36 * pulse;

    ctx.save();
    ctx.shadowColor = palette.foodGlow;
    ctx.shadowBlur = Math.max(8, cellW * 0.55);
    ctx.fillStyle = palette.foodFill;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp highlight & leaf stem
    ctx.fillStyle = palette.foodHighlight;
    ctx.beginPath();
    ctx.arc(cx - radius * 0.28, cy - radius * 0.28, Math.max(1.5, radius * 0.24), 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.foodStem;
    ctx.lineWidth = Math.max(1.5, cellW * 0.08);
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius * 0.8);
    ctx.lineTo(cx + radius * 0.22, cy - radius * 1.2);
    ctx.stroke();
  }

  // Snake segments (tail -> head so head glow sits on top)
  const total = snapshot.snake.length;
  const pad = Math.max(1, Math.min(cellW, cellH) * 0.09);

  for (let i = total - 1; i >= 0; i -= 1) {
    const seg = snapshot.snake[i];
    if (!seg) {
      continue;
    }
    const isHead = i === 0;
    const progress = total > 1 ? i / (total - 1) : 0;
    const x = offsetX + seg.x * cellW + pad;
    const y = offsetY + seg.y * cellH + pad;
    const w = Math.max(2, cellW - pad * 2);
    const h = Math.max(2, cellH - pad * 2);
    const radius = isHead ? Math.min(w, h) * 0.36 : Math.min(w, h) * 0.28;

    ctx.save();
    if (isHead) {
      ctx.fillStyle = palette.snakeHead;
      ctx.shadowColor = palette.snakeGlow;
      ctx.shadowBlur = Math.max(8, cellW * 0.5);
    } else {
      ctx.fillStyle = lerpColor(palette.snakeBodyStart, palette.snakeBodyEnd, progress);
    }
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.restore();

    // Directional eyes on head
    if (isHead) {
      const eyeRadius = Math.max(1.6, Math.min(w, h) * 0.14);
      const pupilRadius = Math.max(0.9, eyeRadius * 0.55);
      const cx = x + w / 2;
      const cy = y + h / 2;
      const forward = Math.min(w, h) * 0.2;
      const side = Math.min(w, h) * 0.2;

      let eyes: readonly [readonly [number, number], readonly [number, number]];
      let lookX = 0;
      let lookY = 0;
      switch (snapshot.direction) {
        case 'up':
          eyes = [
            [cx - side, cy - forward],
            [cx + side, cy - forward],
          ];
          lookY = -pupilRadius * 0.35;
          break;
        case 'down':
          eyes = [
            [cx - side, cy + forward],
            [cx + side, cy + forward],
          ];
          lookY = pupilRadius * 0.35;
          break;
        case 'left':
          eyes = [
            [cx - forward, cy - side],
            [cx - forward, cy + side],
          ];
          lookX = -pupilRadius * 0.35;
          break;
        case 'right':
          eyes = [
            [cx + forward, cy - side],
            [cx + forward, cy + side],
          ];
          lookX = pupilRadius * 0.35;
          break;
      }

      for (const [ex, ey] of eyes) {
        ctx.fillStyle = palette.eyeWhite;
        ctx.beginPath();
        ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = palette.eyePupil;
        ctx.beginPath();
        ctx.arc(ex + lookX, ey + lookY, pupilRadius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}
