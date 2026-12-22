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
  readonly cellAlt: string;
  readonly grid: string;
  readonly border: string;
  readonly cornerTick: string;
  readonly wrapBorder: string;
  readonly snakeHead: string;
  readonly snakeHeadHighlight: string;
  readonly snakeBodyStart: readonly [number, number, number];
  readonly snakeBodyEnd: readonly [number, number, number];
  readonly eyeWhite: string;
  readonly eyePupil: string;
  readonly foodFill: string;
  readonly foodRim: string;
  readonly foodHighlight: string;
  readonly foodStem: string;
  readonly foodLeaf: string;
}

function resolvePalette(theme: GameTheme, colorblind: ColorblindPalette): BoardPalette {
  const isLight = theme === 'light';

  if (colorblind === 'protanopia' || colorblind === 'deuteranopia') {
    return {
      background: isLight ? '#F8FAFC' : '#0B0D11',
      cellAlt: isLight ? 'rgba(15, 23, 42, 0.018)' : 'rgba(255, 255, 255, 0.014)',
      grid: isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.045)',
      border: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.09)',
      cornerTick: '#0EA5E9',
      wrapBorder: '#38BDF8',
      snakeHead: '#38BDF8',
      snakeHeadHighlight: 'rgba(224, 242, 254, 0.35)',
      snakeBodyStart: [14, 165, 233],
      snakeBodyEnd: [3, 105, 161],
      eyeWhite: '#F8FAFC',
      eyePupil: '#0F172A',
      foodFill: '#F59E0B',
      foodRim: '#B45309',
      foodHighlight: '#FEF3C7',
      foodStem: '#78350F',
      foodLeaf: '#0EA5E9',
    };
  }

  if (colorblind === 'tritanopia') {
    return {
      background: isLight ? '#F8FAFC' : '#0B0D11',
      cellAlt: isLight ? 'rgba(15, 23, 42, 0.018)' : 'rgba(255, 255, 255, 0.014)',
      grid: isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.045)',
      border: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.09)',
      cornerTick: '#14B8A6',
      wrapBorder: '#2DD4BF',
      snakeHead: '#2DD4BF',
      snakeHeadHighlight: 'rgba(204, 251, 241, 0.35)',
      snakeBodyStart: [20, 184, 166],
      snakeBodyEnd: [15, 118, 110],
      eyeWhite: '#F8FAFC',
      eyePupil: '#0F172A',
      foodFill: '#F43F5E',
      foodRim: '#BE123C',
      foodHighlight: '#FFE4E6',
      foodStem: '#881337',
      foodLeaf: '#14B8A6',
    };
  }

  return {
    background: isLight ? '#F8FAFC' : '#0B0D11',
    cellAlt: isLight ? 'rgba(15, 23, 42, 0.03)' : 'rgba(255, 255, 255, 0.032)',
    grid: isLight ? 'rgba(15, 23, 42, 0.075)' : 'rgba(255, 255, 255, 0.065)',
    border: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.09)',
    cornerTick: '#10B981',
    wrapBorder: '#10B981',
    snakeHead: '#34D399',
    snakeHeadHighlight: 'rgba(209, 250, 229, 0.32)',
    snakeBodyStart: [16, 185, 129],
    snakeBodyEnd: [6, 95, 70],
    eyeWhite: '#F8FAFC',
    eyePupil: '#022C22',
    foodFill: '#F43F5E',
    foodRim: '#BE123C',
    foodHighlight: '#FECDD3',
    foodStem: '#713F12',
    foodLeaf: '#22C55E',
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

  // Subtle low-contrast grid cells + hairline grid lines
  if (showGrid) {
    ctx.fillStyle = palette.cellAlt;
    for (let y = 0; y < snapshot.height; y += 1) {
      for (let x = 0; x < snapshot.width; x += 1) {
        if ((x + y) % 2 === 1) {
          ctx.fillRect(offsetX + x * cellW, offsetY + y * cellH, cellW, cellH);
        }
      }
    }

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

  // Crisp 1px hairline arena frame (dashed portal accent for wrap mode, zero bloom)
  ctx.save();
  if (snapshot.mode === 'wrap') {
    ctx.strokeStyle = palette.wrapBorder;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(offsetX + 0.75, offsetY + 0.75, boardPx - 1.5, boardPx - 1.5);
  } else {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, boardPx - 1, boardPx - 1);
  }
  ctx.restore();

  // Subtle emerald corner ticks
  const tickLen = Math.max(8, Math.min(14, Math.round(cellW * 0.6)));
  const tickInset = 1.5;
  const x0 = offsetX + tickInset;
  const y0 = offsetY + tickInset;
  const x1 = offsetX + boardPx - tickInset;
  const y1 = offsetY + boardPx - tickInset;
  ctx.save();
  ctx.strokeStyle = palette.cornerTick;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'square';
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x0, y0 + tickLen);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + tickLen, y0);
  // Top-right
  ctx.moveTo(x1 - tickLen, y0);
  ctx.lineTo(x1, y0);
  ctx.lineTo(x1, y0 + tickLen);
  // Bottom-left
  ctx.moveTo(x0, y1 - tickLen);
  ctx.lineTo(x0, y1);
  ctx.lineTo(x0 + tickLen, y1);
  // Bottom-right
  ctx.moveTo(x1 - tickLen, y1);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1, y1 - tickLen);
  ctx.stroke();
  ctx.restore();

  // Crisp ruby-red apple with specular highlight, tiny leaf, and stem (no neon bloom)
  if (snapshot.food) {
    const cx = offsetX + (snapshot.food.x + 0.5) * cellW;
    const cy = offsetY + (snapshot.food.y + 0.5) * cellH + cellH * 0.03;
    const now = options.nowMs ?? 0;
    const pulse = options.reducedMotion ? 1 : 1 + 0.04 * Math.sin(now / 260);
    const radius = Math.min(cellW, cellH) * 0.34 * pulse;

    ctx.save();
    ctx.fillStyle = palette.foodFill;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.foodRim;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle specular highlight
    ctx.fillStyle = palette.foodHighlight;
    ctx.beginPath();
    ctx.ellipse(
      cx - radius * 0.28,
      cy - radius * 0.28,
      Math.max(1.4, radius * 0.22),
      Math.max(1.1, radius * 0.14),
      -Math.PI / 5,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Stem
    ctx.strokeStyle = palette.foodStem;
    ctx.lineWidth = Math.max(1.3, cellW * 0.07);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy - radius * 0.82);
    ctx.lineTo(cx + radius * 0.12, cy - radius * 1.24);
    ctx.stroke();

    // Tiny leaf
    ctx.fillStyle = palette.foodLeaf;
    ctx.beginPath();
    ctx.ellipse(
      cx + radius * 0.32,
      cy - radius * 1.04,
      Math.max(1.8, radius * 0.26),
      Math.max(1.1, radius * 0.13),
      -Math.PI / 6,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();
  }

  // Smooth rounded connected emerald snake body with gradient/depth and soft tail taper
  const total = snapshot.snake.length;
  const basePad = Math.max(1.5, Math.min(cellW, cellH) * 0.1);
  const segRect = (index: number) => {
    const seg = snapshot.snake[index];
    const progress = total > 1 ? index / (total - 1) : 0;
    // Soft tail taper on the final ~30% of the snake
    const taperRatio = progress > 0.7 ? (progress - 0.7) / 0.3 : 0;
    const extraPad = taperRatio * Math.min(cellW, cellH) * 0.14;
    const pad = basePad + extraPad;
    const x = offsetX + (seg?.x ?? 0) * cellW + pad;
    const y = offsetY + (seg?.y ?? 0) * cellH + pad;
    const w = Math.max(3, cellW - pad * 2);
    const h = Math.max(3, cellH - pad * 2);
    return { x, y, w, h, progress };
  };

  // Pass 1: Connected body bridges + rounded segments (tail -> head)
  for (let i = total - 1; i >= 0; i -= 1) {
    const seg = snapshot.snake[i];
    if (!seg) {
      continue;
    }
    const isHead = i === 0;
    const { x, y, w, h, progress } = segRect(i);
    const segColor = isHead
      ? palette.snakeHead
      : lerpColor(palette.snakeBodyStart, palette.snakeBodyEnd, progress);

    // Draw connecting bridge to the next segment (towards head) if directly adjacent
    if (i > 0) {
      const prev = snapshot.snake[i - 1];
      if (prev && Math.abs(prev.x - seg.x) + Math.abs(prev.y - seg.y) === 1) {
        const prevBox = segRect(i - 1);
        const bridgeColor = lerpColor(
          palette.snakeBodyStart,
          palette.snakeBodyEnd,
          Math.max(0, progress - 0.5 / Math.max(1, total - 1)),
        );
        ctx.fillStyle = bridgeColor;
        if (prev.x !== seg.x) {
          const bx = Math.min(x + w / 2, prevBox.x + prevBox.w / 2);
          const bw = Math.abs(prevBox.x + prevBox.w / 2 - (x + w / 2));
          const by = Math.max(y, prevBox.y);
          const bh = Math.min(y + h, prevBox.y + prevBox.h) - by;
          if (bh > 0 && bw > 0) {
            ctx.fillRect(bx, by, bw, bh);
          }
        } else {
          const by = Math.min(y + h / 2, prevBox.y + prevBox.h / 2);
          const bh = Math.abs(prevBox.y + prevBox.h / 2 - (y + h / 2));
          const bx = Math.max(x, prevBox.x);
          const bw = Math.min(x + w, prevBox.x + prevBox.w) - bx;
          if (bw > 0 && bh > 0) {
            ctx.fillRect(bx, by, bw, bh);
          }
        }
      }
    }

    const radius = isHead ? Math.min(w, h) * 0.36 : Math.min(w, h) * 0.32;
    ctx.fillStyle = segColor;
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.fill();

    // Subtle top bevel highlight on head for crisp tactile depth
    if (isHead) {
      ctx.fillStyle = palette.snakeHeadHighlight;
      drawRoundedRect(ctx, x + 1, y + 1, Math.max(1, w - 2), Math.max(2, h * 0.24), radius * 0.6);
      ctx.fill();

      // Clean directional eyes on head
      const eyeRadius = Math.max(1.6, Math.min(w, h) * 0.14);
      const pupilRadius = Math.max(0.9, eyeRadius * 0.55);
      const cx = x + w / 2;
      const cy = y + h / 2;
      const forward = Math.min(w, h) * 0.2;
      const side = Math.min(w, h) * 0.21;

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
