import type { ColorblindPalette, GameTheme } from '@gamehub/game-sdk';
import type { PieceKind } from './engine-bridge.js';

export interface PieceSwatch {
  readonly fill: string;
  readonly highlight: string;
  readonly shadow: string;
  readonly stroke: string;
}

export interface TetrisBoardPalette {
  readonly background: string;
  readonly cellEmpty: string;
  readonly gridLine: string;
  readonly border: string;
  readonly ghostStroke: string;
  readonly ghostFill: string;
  readonly flashOverlay: string;
  readonly pieces: Readonly<Record<PieceKind, PieceSwatch>>;
}

function swatch(fill: string, highlight: string, shadow: string, stroke: string): PieceSwatch {
  return { fill, highlight, shadow, stroke };
}

const STANDARD_PIECES: Readonly<Record<PieceKind, PieceSwatch>> = {
  I: swatch('#22d3ee', '#67e8f9', '#0891b2', '#0e7490'),
  O: swatch('#facc15', '#fef08a', '#ca8a04', '#a16207'),
  T: swatch('#a855f7', '#d8b4fe', '#7e22ce', '#6b21a8'),
  S: swatch('#22c55e', '#86efac', '#15803d', '#166534'),
  Z: swatch('#f43f5e', '#fda4af', '#be123c', '#9f1239'),
  J: swatch('#3b82f6', '#93c5fd', '#1d4ed8', '#1e40af'),
  L: swatch('#f97316', '#fdba74', '#c2410c', '#9a3412'),
};

const PROTANOPIA_DEUTERANOPIA_PIECES: Readonly<Record<PieceKind, PieceSwatch>> = {
  I: swatch('#38bdf8', '#bae6fd', '#0284c7', '#0369a1'),
  O: swatch('#fde047', '#fef9c3', '#ca8a04', '#854d0e'),
  T: swatch('#a78bfa', '#ddd6fe', '#6d28d9', '#5b21b6'),
  S: swatch('#06b6d4', '#a5f3fc', '#0e7490', '#155e75'),
  Z: swatch('#fb923c', '#fed7aa', '#c2410c', '#9a3412'),
  J: swatch('#2563eb', '#93c5fd', '#1d4ed8', '#1e3a8a'),
  L: swatch('#f59e0b', '#fde68a', '#b45309', '#78350f'),
};

const TRITANOPIA_PIECES: Readonly<Record<PieceKind, PieceSwatch>> = {
  I: swatch('#2dd4bf', '#99f6e4', '#0f766e', '#115e59'),
  O: swatch('#fda4af', '#ffe4e6', '#e11d48', '#be123c'),
  T: swatch('#c084fc', '#e9d5ff', '#7e22ce', '#581c87'),
  S: swatch('#14b8a6', '#5eead4', '#0d9488', '#134e4a'),
  Z: swatch('#ef4444', '#fca5a5', '#b91c1c', '#991b1b'),
  J: swatch('#6366f1', '#a5b4fc', '#4338ca', '#312e81'),
  L: swatch('#fb7185', '#fecdd3', '#be123c', '#881337'),
};

export function resolvePieceSwatches(
  palette: ColorblindPalette,
): Readonly<Record<PieceKind, PieceSwatch>> {
  switch (palette) {
    case 'protanopia':
    case 'deuteranopia':
      return PROTANOPIA_DEUTERANOPIA_PIECES;
    case 'tritanopia':
      return TRITANOPIA_PIECES;
    default:
      return STANDARD_PIECES;
  }
}

export function resolveBoardPalette(
  theme: GameTheme,
  colorblindPalette: ColorblindPalette,
): TetrisBoardPalette {
  const pieces = resolvePieceSwatches(colorblindPalette);
  if (theme === 'light') {
    return {
      background: '#F8FAFC',
      cellEmpty: '#F8FAFC',
      gridLine: 'rgba(15, 23, 42, 0.06)',
      border: 'rgba(15, 23, 42, 0.12)',
      ghostStroke: 'rgba(15, 23, 42, 0.42)',
      ghostFill: 'rgba(15, 23, 42, 0.04)',
      flashOverlay: 'rgba(124, 58, 237, 0.18)',
      pieces,
    };
  }
  return {
    background: '#0A0B10',
    cellEmpty: '#0A0B10',
    gridLine: 'rgba(255, 255, 255, 0.045)',
    border: 'rgba(255, 255, 255, 0.09)',
    ghostStroke: 'rgba(226, 232, 240, 0.5)',
    ghostFill: 'rgba(255, 255, 255, 0.04)',
    flashOverlay: 'rgba(167, 139, 250, 0.22)',
    pieces,
  };
}
