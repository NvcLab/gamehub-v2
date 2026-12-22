import type { ColorblindPalette } from '@gamehub/game-sdk';
import { getPieceCells, type PieceKind } from './engine-bridge.js';
import { resolvePieceSwatches } from './piece-palette.js';

export interface PiecePreviewProps {
  readonly kind: PieceKind | null;
  readonly colorblindPalette: ColorblindPalette;
  readonly size?: 'xs' | 'sm' | 'md';
  readonly dimmed?: boolean;
  readonly emptyLabel?: string;
}

/**
 * Crisp 4×2 / 4×4 SVG mini-grid preview for Hold and Next queue slots.
 */
export function PiecePreview({
  kind,
  colorblindPalette,
  size = 'md',
  dimmed = false,
  emptyLabel = '-',
}: PiecePreviewProps) {
  const boxClass = size === 'xs' ? 'h-6 w-11' : size === 'sm' ? 'h-8 w-14' : 'h-11 w-16';

  if (!kind) {
    return (
      <div
        className={`flex ${boxClass} items-center justify-center text-[10px] font-medium text-muted-foreground/70`}
      >
        {emptyLabel}
      </div>
    );
  }

  const swatches = resolvePieceSwatches(colorblindPalette);
  const swatch = swatches[kind];
  const cells = getPieceCells(kind, 0);
  const minX = Math.min(...cells.map(([x]) => x));
  const maxX = Math.max(...cells.map(([x]) => x));
  const minY = Math.min(...cells.map(([, y]) => y));
  const maxY = Math.max(...cells.map(([, y]) => y));
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;

  const cellPx = size === 'xs' ? 9 : size === 'sm' ? 11 : 14;
  const width = cols * cellPx;
  const height = rows * cellPx;

  return (
    <div
      className={`flex items-center justify-center ${boxClass} ${dimmed ? 'opacity-45' : ''}`}
      data-piece={kind}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="overflow-visible"
      >
        {cells.map(([x, y]) => {
          const px = (x - minX) * cellPx;
          const py = (y - minY) * cellPx;
          return (
            <g key={`${x}-${y}`}>
              <rect
                x={px + 1}
                y={py + 1}
                width={cellPx - 2}
                height={cellPx - 2}
                rx={2}
                fill={swatch.fill}
                stroke={swatch.stroke}
                strokeWidth={1}
              />
              <rect
                x={px + 2}
                y={py + 2}
                width={cellPx - 4}
                height={2}
                fill={swatch.highlight}
                opacity={0.7}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
