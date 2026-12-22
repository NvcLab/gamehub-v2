import type { ColorblindPalette, GameTheme } from '@gamehub/game-sdk';
import { useMemo } from 'react';
import type { Snapshot2048 } from './engine-bridge.js';
import { getBoardSurfacePalette, getTileFontSizeClass, getTileStyleSpec } from './tile-palette.js';

export interface Board2048Props {
  readonly snapshot: Snapshot2048;
  readonly theme: GameTheme;
  readonly colorblindPalette: ColorblindPalette;
  readonly reducedMotion: boolean;
  readonly ariaLabel: string;
  readonly testId?: string;
}

interface PositionedTile {
  readonly id: number;
  readonly value: number;
  readonly index: number;
  readonly row: number;
  readonly col: number;
  readonly isSpawned: boolean;
  readonly isMerged: boolean;
}

const KEYFRAMES_CSS = `
@keyframes gh2048-spawn {
  0% { transform: scale(0.6); opacity: 0.25; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes gh2048-merge {
  0% { transform: scale(0.9); }
  55% { transform: scale(1.07); }
  100% { transform: scale(1); }
}
`;

export function Board2048({
  snapshot,
  theme,
  colorblindPalette,
  reducedMotion,
  ariaLabel,
  testId = 'game-2048-board',
}: Board2048Props) {
  const { size, board, tile_ids: tileIds, spawned_index: spawnedIndex, merged_indices } = snapshot;
  const surface = getBoardSurfacePalette(theme);
  const cellPadClass = size >= 5 ? 'p-0.5 sm:p-1' : 'p-1 sm:p-1.5';
  const tileRadiusClass = size >= 5 ? 'rounded-lg' : 'rounded-xl';

  const slotKeys = useMemo(() => {
    const keys: string[] = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        keys.push(`slot-r${row}-c${col}`);
      }
    }
    return keys;
  }, [size]);

  const mergedSet = useMemo(() => new Set<number>(merged_indices), [merged_indices]);

  const tiles = useMemo(() => {
    const items: PositionedTile[] = [];
    for (let idx = 0; idx < board.length; idx += 1) {
      const value = board[idx] ?? 0;
      if (value <= 0) {
        continue;
      }
      const tileId = tileIds[idx] ?? idx + 1;
      items.push({
        id: tileId,
        value,
        index: idx,
        row: Math.floor(idx / size),
        col: idx % size,
        isSpawned: spawnedIndex === idx,
        isMerged: mergedSet.has(idx),
      });
    }
    // Keep DOM ordering stable by tile ID so CSS transform transitions stay continuous.
    items.sort((a, b) => a.id - b.id);
    return items;
  }, [board, mergedSet, size, spawnedIndex, tileIds]);

  const cellPct = `${100 / size}%`;

  return (
    <section
      aria-label={ariaLabel}
      data-testid={testId}
      data-board-size={size}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      style={{
        backgroundColor: surface.frameBg,
        borderColor: surface.frameBorder,
      }}
      className="relative h-full w-full select-none rounded-2xl border p-2 sm:p-2.5"
    >
      <style>{KEYFRAMES_CSS}</style>

      <div className="relative h-full w-full">
        {/* Static background recessed cell wells */}
        <div
          aria-hidden="true"
          style={{
            gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${size}, minmax(0, 1fr))`,
          }}
          className="grid h-full w-full"
        >
          {slotKeys.map((slotKey) => (
            <div key={slotKey} className={cellPadClass}>
              <div
                style={{
                  backgroundColor: surface.cellBg,
                  borderColor: surface.cellBorder,
                  boxShadow: surface.cellShadow,
                }}
                className={`h-full w-full border ${tileRadiusClass}`}
              />
            </div>
          ))}
        </div>

        {/* Animated active tiles layer */}
        <div className="pointer-events-none absolute inset-0">
          {tiles.map((tile) => {
            const styleSpec = getTileStyleSpec(tile.value, theme, colorblindPalette);
            const fontSizeClass = getTileFontSizeClass(tile.value, size);
            const animationName = reducedMotion
              ? 'none'
              : tile.isMerged
                ? 'gh2048-merge 160ms cubic-bezier(0.22, 1, 0.36, 1)'
                : tile.isSpawned
                  ? 'gh2048-spawn 140ms ease-out'
                  : 'none';

            return (
              <div
                key={tile.id}
                data-testid={`game-2048-tile-${tile.index}`}
                data-tile-value={tile.value}
                style={{
                  width: cellPct,
                  height: cellPct,
                  transform: `translate3d(${tile.col * 100}%, ${tile.row * 100}%, 0)`,
                  transition: reducedMotion
                    ? 'none'
                    : 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                className={`absolute left-0 top-0 will-change-transform ${cellPadClass}`}
              >
                <div
                  style={{
                    backgroundColor: styleSpec.bg,
                    color: styleSpec.fg,
                    borderColor: styleSpec.border,
                    boxShadow: surface.tileShadow,
                    animation: animationName,
                  }}
                  className={`relative flex h-full w-full items-center justify-center border font-mono font-bold tabular-nums leading-none tracking-tight ${tileRadiusClass} ${fontSizeClass}`}
                >
                  <span>{tile.value}</span>
                  {styleSpec.badgeDot && (
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: styleSpec.badgeDot }}
                      className="absolute right-1.5 top-1.5 size-1.5 rounded-full"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
