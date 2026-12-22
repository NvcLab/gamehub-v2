import type { ColorblindPalette, GameTheme } from '@gamehub/game-sdk';

export interface TileStyleSpec {
  readonly bg: string;
  readonly fg: string;
  readonly border: string;
  readonly badgeDot?: string;
}

export interface BoardSurfacePalette {
  readonly frameBg: string;
  readonly frameBorder: string;
  readonly cellBg: string;
  readonly cellBorder: string;
  readonly cellShadow: string;
  readonly tileShadow: string;
  readonly accentBg: string;
  readonly accentText: string;
  readonly accentBorder: string;
}

const DARK_SURFACE: BoardSurfacePalette = {
  frameBg: '#141419',
  frameBorder: 'rgba(255, 255, 255, 0.09)',
  cellBg: '#1C1C24',
  cellBorder: 'rgba(255, 255, 255, 0.045)',
  cellShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.34)',
  tileShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 4px rgba(0, 0, 0, 0.28)',
  accentBg: '#F59E0B',
  accentText: '#09090B',
  accentBorder: 'rgba(245, 158, 11, 0.45)',
};

const LIGHT_SURFACE: BoardSurfacePalette = {
  frameBg: '#E2E8F0',
  frameBorder: 'rgba(15, 23, 42, 0.12)',
  cellBg: '#F1F5F9',
  cellBorder: 'rgba(15, 23, 42, 0.06)',
  cellShadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.08)',
  tileShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.48), 0 1px 2px rgba(15, 23, 42, 0.08)',
  accentBg: '#D97706',
  accentText: '#FFFFFF',
  accentBorder: 'rgba(217, 119, 6, 0.45)',
};

/**
 * Modern Arcade Clean-Contrast dark palette anchored on Amber (#F59E0B).
 * Strictly high contrast with matte surfaces and zero neon bloom.
 */
const DARK_STANDARD_TILES: Readonly<Record<number, TileStyleSpec>> = {
  2: { bg: '#23232D', fg: '#FAFAFA', border: 'rgba(255, 255, 255, 0.10)' },
  4: { bg: '#2D2B36', fg: '#FDE68A', border: 'rgba(253, 230, 138, 0.22)' },
  8: { bg: '#92400E', fg: '#FEF3C7', border: 'rgba(245, 158, 11, 0.38)' },
  16: { bg: '#B45309', fg: '#FFFBEB', border: 'rgba(251, 191, 36, 0.44)' },
  32: { bg: '#C2410C', fg: '#FFF7ED', border: 'rgba(251, 146, 60, 0.48)' },
  64: { bg: '#DC2626', fg: '#FEF2F2', border: 'rgba(248, 113, 113, 0.50)' },
  128: { bg: '#D97706', fg: '#09090B', border: 'rgba(253, 224, 71, 0.55)' },
  256: { bg: '#EAB308', fg: '#09090B', border: 'rgba(254, 240, 138, 0.65)' },
  512: { bg: '#F59E0B', fg: '#09090B', border: 'rgba(254, 243, 199, 0.72)' },
  1024: { bg: '#FB923C', fg: '#09090B', border: 'rgba(255, 237, 213, 0.78)' },
  2048: { bg: '#FBBF24', fg: '#09090B', border: '#FEF3C7' },
  4096: { bg: '#FAFAFA', fg: '#09090B', border: '#F59E0B' },
};

const LIGHT_STANDARD_TILES: Readonly<Record<number, TileStyleSpec>> = {
  2: { bg: '#FFFFFF', fg: '#09090B', border: 'rgba(15, 23, 42, 0.14)' },
  4: { bg: '#FEF3C7', fg: '#451A03', border: 'rgba(180, 83, 9, 0.24)' },
  8: { bg: '#FDE68A', fg: '#451A03', border: 'rgba(180, 83, 9, 0.34)' },
  16: { bg: '#FBBF24', fg: '#09090B', border: 'rgba(146, 64, 14, 0.35)' },
  32: { bg: '#F97316', fg: '#FFFFFF', border: 'rgba(154, 52, 18, 0.40)' },
  64: { bg: '#DC2626', fg: '#FFFFFF', border: 'rgba(153, 27, 27, 0.45)' },
  128: { bg: '#D97706', fg: '#FFFFFF', border: 'rgba(120, 53, 15, 0.45)' },
  256: { bg: '#B45309', fg: '#FFFFFF', border: 'rgba(120, 53, 15, 0.50)' },
  512: { bg: '#92400E', fg: '#FEF3C7', border: 'rgba(245, 158, 11, 0.55)' },
  1024: { bg: '#78350F', fg: '#FEF3C7', border: 'rgba(251, 191, 36, 0.65)' },
  2048: { bg: '#09090B', fg: '#FBBF24', border: '#D97706' },
  4096: { bg: '#18181F', fg: '#FAFAFA', border: '#D97706' },
};

/**
 * Okabe-Ito inspired colorblind-safe tile ramps (high luminance separation across
 * Protanopia, Deuteranopia, and Tritanopia).
 */
const COLORBLIND_BLUE_ORANGE_TILES: Readonly<Record<number, TileStyleSpec>> = {
  2: { bg: '#262B36', fg: '#F8FAFC', border: 'rgba(148, 163, 184, 0.35)' },
  4: { bg: '#1E3A5F', fg: '#E0F2FE', border: 'rgba(56, 189, 248, 0.40)' },
  8: { bg: '#0369A1', fg: '#FFFFFF', border: 'rgba(125, 211, 252, 0.50)' },
  16: { bg: '#0284C7', fg: '#FFFFFF', border: 'rgba(186, 230, 253, 0.55)' },
  32: { bg: '#38BDF8', fg: '#09090B', border: 'rgba(224, 242, 254, 0.65)' },
  64: { bg: '#E69F00', fg: '#09090B', border: 'rgba(254, 243, 199, 0.65)' },
  128: { bg: '#D55E00', fg: '#FFFFFF', border: 'rgba(255, 237, 213, 0.65)' },
  256: { bg: '#F0E442', fg: '#09090B', border: 'rgba(254, 249, 195, 0.75)' },
  512: { bg: '#0072B2', fg: '#FFFFFF', border: '#F0E442', badgeDot: '#F0E442' },
  1024: { bg: '#CC79A7', fg: '#09090B', border: '#FFFFFF', badgeDot: '#09090B' },
  2048: { bg: '#F8FAFC', fg: '#09090B', border: '#E69F00', badgeDot: '#D55E00' },
  4096: { bg: '#09090B', fg: '#F0E442', border: '#38BDF8', badgeDot: '#38BDF8' },
};

const COLORBLIND_TRITANOPIA_TILES: Readonly<Record<number, TileStyleSpec>> = {
  2: { bg: '#262930', fg: '#F8FAFC', border: 'rgba(148, 163, 184, 0.35)' },
  4: { bg: '#134E4A', fg: '#CCFBF1', border: 'rgba(45, 212, 191, 0.40)' },
  8: { bg: '#0F766E', fg: '#FFFFFF', border: 'rgba(94, 234, 212, 0.50)' },
  16: { bg: '#0D9488', fg: '#FFFFFF', border: 'rgba(153, 246, 228, 0.55)' },
  32: { bg: '#2DD4BF', fg: '#09090B', border: 'rgba(204, 251, 241, 0.65)' },
  64: { bg: '#BE123C', fg: '#FFFFFF', border: 'rgba(253, 164, 175, 0.55)' },
  128: { bg: '#E11D48', fg: '#FFFFFF', border: 'rgba(254, 205, 211, 0.60)' },
  256: { bg: '#FB7185', fg: '#09090B', border: 'rgba(255, 228, 230, 0.75)' },
  512: { bg: '#9F1239', fg: '#FFFFFF', border: '#2DD4BF', badgeDot: '#2DD4BF' },
  1024: { bg: '#115E59', fg: '#FFFFFF', border: '#FB7185', badgeDot: '#FB7185' },
  2048: { bg: '#F8FAFC', fg: '#09090B', border: '#E11D48', badgeDot: '#E11D48' },
  4096: { bg: '#09090B', fg: '#2DD4BF', border: '#FB7185', badgeDot: '#FB7185' },
};

export function getBoardSurfacePalette(theme: GameTheme): BoardSurfacePalette {
  return theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE;
}

export function getTileStyleSpec(
  value: number,
  theme: GameTheme,
  colorblindPalette: ColorblindPalette,
): TileStyleSpec {
  const table =
    colorblindPalette === 'tritanopia'
      ? COLORBLIND_TRITANOPIA_TILES
      : colorblindPalette === 'protanopia' || colorblindPalette === 'deuteranopia'
        ? COLORBLIND_BLUE_ORANGE_TILES
        : theme === 'light'
          ? LIGHT_STANDARD_TILES
          : DARK_STANDARD_TILES;

  const exact = table[value];
  if (exact) {
    return exact;
  }
  return (
    table[4096] ?? {
      bg: '#FAFAFA',
      fg: '#09090B',
      border: '#F59E0B',
    }
  );
}

export function getTileFontSizeClass(value: number, boardSize: number): string {
  const digits = String(value).length;
  if (boardSize >= 5) {
    if (digits <= 2) return 'text-lg sm:text-2xl';
    if (digits === 3) return 'text-base sm:text-xl';
    if (digits === 4) return 'text-sm sm:text-lg';
    return 'text-xs sm:text-base';
  }
  if (digits <= 2) return 'text-2xl sm:text-4xl';
  if (digits === 3) return 'text-xl sm:text-3xl';
  if (digits === 4) return 'text-lg sm:text-2xl';
  return 'text-base sm:text-xl';
}
