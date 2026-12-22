import type { ColorblindPalette, GameTheme } from '@gamehub/game-sdk';
import {
  BOARD_WIDTH,
  codeToPieceKind,
  getPieceCells,
  HIDDEN_ROWS,
  type TetrisSnapshot,
  VISIBLE_HEIGHT,
} from './engine-bridge.js';
import { type PieceSwatch, resolveBoardPalette } from './piece-palette.js';

export interface RenderTetrisOptions {
  readonly theme: GameTheme;
  readonly colorblindPalette: ColorblindPalette;
  readonly reducedMotion: boolean;
  readonly showGrid: boolean;
  readonly showGhost: boolean;
  readonly flashAlpha?: number;
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  size: number,
  swatch: PieceSwatch,
): void {
  const inset = Math.max(1, Math.floor(size * 0.05));
  const inner = Math.max(2, size - inset * 2);
  const bevel = Math.max(2, Math.floor(size * 0.14));

  ctx.fillStyle = swatch.fill;
  ctx.fillRect(px + inset, py + inset, inner, inner);

  // Top-left tactile bevel highlight
  ctx.fillStyle = swatch.highlight;
  ctx.fillRect(px + inset, py + inset, inner, bevel);
  ctx.fillRect(px + inset, py + inset, bevel, inner);

  // Bottom-right depth shadow
  ctx.fillStyle = swatch.shadow;
  ctx.fillRect(px + inset, py + inset + inner - bevel, inner, bevel);
  ctx.fillRect(px + inset + inner - bevel, py + inset, bevel, inner);

  // Inner specular highlight hairline along top edge
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.fillRect(px + inset + 1, py + inset + 1, Math.max(1, inner - 2), 1);

  // Crisp inner border
  ctx.strokeStyle = swatch.stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(px + inset + 0.5, py + inset + 0.5, inner - 1, inner - 1);
}

/**
 * Renders the 10×20 visible Tetris board onto a HiDPI-scaled `<canvas>` context.
 */
export function renderTetrisBoard(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  snapshot: TetrisSnapshot,
  options: RenderTetrisOptions,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || cssWidth <= 0 || cssHeight <= 0) {
    return;
  }

  const palette = resolveBoardPalette(options.theme, options.colorblindPalette);
  const cellSize = Math.floor(Math.min(cssWidth / BOARD_WIDTH, cssHeight / VISIBLE_HEIGHT));
  const boardPxW = cellSize * BOARD_WIDTH;
  const boardPxH = cellSize * VISIBLE_HEIGHT;
  const offsetX = Math.floor((cssWidth - boardPxW) / 2);
  const offsetY = Math.floor((cssHeight - boardPxH) / 2);

  // Outer canvas background
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  // Playfield well
  ctx.fillStyle = palette.cellEmpty;
  ctx.fillRect(offsetX, offsetY, boardPxW, boardPxH);

  // Optional subtle grid lines
  if (options.showGrid && cellSize >= 8) {
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let col = 1; col < BOARD_WIDTH; col += 1) {
      const x = offsetX + col * cellSize + 0.5;
      ctx.moveTo(x, offsetY);
      ctx.lineTo(x, offsetY + boardPxH);
    }
    for (let row = 1; row < VISIBLE_HEIGHT; row += 1) {
      const y = offsetY + row * cellSize + 0.5;
      ctx.moveTo(offsetX, y);
      ctx.lineTo(offsetX + boardPxW, y);
    }
    ctx.stroke();
  }

  // Locked blocks
  for (let row = 0; row < VISIBLE_HEIGHT; row += 1) {
    for (let col = 0; col < BOARD_WIDTH; col += 1) {
      const code = snapshot.board[row * BOARD_WIDTH + col] ?? 0;
      if (code === 0) {
        continue;
      }
      const kind = codeToPieceKind(code);
      if (!kind) {
        continue;
      }
      drawBlock(
        ctx,
        offsetX + col * cellSize,
        offsetY + row * cellSize,
        cellSize,
        palette.pieces[kind],
      );
    }
  }

  // Clean dashed ghost piece silhouette
  if (options.showGhost && snapshot.active && snapshot.ghost_y !== null) {
    const ghostY = snapshot.ghost_y;
    const cells = getPieceCells(snapshot.active.kind, snapshot.active.rotation);
    const pad = Math.max(2, Math.floor(cellSize * 0.12));
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.25;
    for (const [dx, dy] of cells) {
      const cx = snapshot.active.x + dx;
      const visibleRow = ghostY + dy - HIDDEN_ROWS;
      if (cx < 0 || cx >= BOARD_WIDTH || visibleRow < 0 || visibleRow >= VISIBLE_HEIGHT) {
        continue;
      }
      const px = offsetX + cx * cellSize;
      const py = offsetY + visibleRow * cellSize;
      ctx.fillStyle = palette.ghostFill;
      ctx.fillRect(px + pad, py + pad, cellSize - pad * 2, cellSize - pad * 2);
      ctx.strokeStyle = palette.ghostStroke;
      ctx.strokeRect(
        px + pad + 0.5,
        py + pad + 0.5,
        cellSize - pad * 2 - 1,
        cellSize - pad * 2 - 1,
      );
    }
    ctx.restore();
  }

  // Active falling piece
  if (snapshot.active) {
    const swatch = palette.pieces[snapshot.active.kind];
    for (const [dx, dy] of getPieceCells(snapshot.active.kind, snapshot.active.rotation)) {
      const cx = snapshot.active.x + dx;
      const visibleRow = snapshot.active.y + dy - HIDDEN_ROWS;
      if (cx < 0 || cx >= BOARD_WIDTH || visibleRow < 0 || visibleRow >= VISIBLE_HEIGHT) {
        continue;
      }
      drawBlock(ctx, offsetX + cx * cellSize, offsetY + visibleRow * cellSize, cellSize, swatch);
    }
  }

  // Subtle line-clear flash (respects reducedMotion)
  if (!options.reducedMotion && options.flashAlpha && options.flashAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, options.flashAlpha);
    ctx.fillStyle = palette.flashOverlay;
    ctx.fillRect(offsetX, offsetY, boardPxW, boardPxH);
    ctx.restore();
  }

  // Playfield border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, boardPxW - 1, boardPxH - 1);
}
