import { useId } from 'react';

export type ShipOrientation = 'H' | 'V';

export type ShipSpriteVariant = 'ally' | 'enemy' | 'sunk' | 'preview-valid' | 'preview-invalid';

export interface ShipSpriteProps {
  /** Number of cells the vessel spans (1..5). */
  readonly size: number;
  readonly orientation?: ShipOrientation;
  readonly variant?: ShipSpriteVariant;
  /** Compact mode for dock buttons & fleet status silhouettes. */
  readonly compact?: boolean;
  readonly className?: string;
}

interface ShipPalette {
  readonly hullTop: string;
  readonly hullMid: string;
  readonly hullBot: string;
  readonly hullStroke: string;
  readonly deck: string;
  readonly deckLine: string;
  readonly superTop: string;
  readonly superBot: string;
  readonly glass: string;
  readonly turret: string;
  readonly turretStroke: string;
  readonly accent: string;
  readonly wake: string;
}

const PALETTES: Record<ShipSpriteVariant, ShipPalette> = {
  ally: {
    hullTop: '#94a3b8',
    hullMid: '#64748b',
    hullBot: '#334155',
    hullStroke: '#0f172a',
    deck: '#475569',
    deckLine: 'rgba(226,232,240,0.32)',
    superTop: '#e2e8f0',
    superBot: '#94a3b8',
    glass: '#0ea5e9',
    turret: '#cbd5e1',
    turretStroke: '#1e293b',
    accent: '#38bdf8',
    wake: 'rgba(224,242,254,0.58)',
  },
  enemy: {
    hullTop: '#a8a29e',
    hullMid: '#57534e',
    hullBot: '#292524',
    hullStroke: '#1c1917',
    deck: '#44403c',
    deckLine: 'rgba(254,215,170,0.28)',
    superTop: '#d6d3d1',
    superBot: '#78716c',
    glass: '#f59e0b',
    turret: '#a8a29e',
    turretStroke: '#1c1917',
    accent: '#f59e0b',
    wake: 'rgba(254,243,199,0.45)',
  },
  sunk: {
    hullTop: '#451a1a',
    hullMid: '#2a1215',
    hullBot: '#18090c',
    hullStroke: '#9f1239',
    deck: '#3b151a',
    deckLine: 'rgba(251,113,133,0.35)',
    superTop: '#5b1e26',
    superBot: '#2d0d12',
    glass: '#fb7185',
    turret: '#4c1d24',
    turretStroke: '#881337',
    accent: '#f43f5e',
    wake: 'rgba(244,63,94,0.25)',
  },
  'preview-valid': {
    hullTop: '#34d399',
    hullMid: '#10b981',
    hullBot: '#059669',
    hullStroke: '#047857',
    deck: '#10b981',
    deckLine: 'rgba(236,253,245,0.48)',
    superTop: '#a7f3d0',
    superBot: '#34d399',
    glass: '#ecfdf5',
    turret: '#6ee7b7',
    turretStroke: '#065f46',
    accent: '#6ee7b7',
    wake: 'rgba(167,243,208,0.45)',
  },
  'preview-invalid': {
    hullTop: '#fb7185',
    hullMid: '#f43f5e',
    hullBot: '#be123c',
    hullStroke: '#9f1239',
    deck: '#e11d48',
    deckLine: 'rgba(255,228,230,0.48)',
    superTop: '#fecdd3',
    superBot: '#fb7185',
    glass: '#fff1f2',
    turret: '#fda4af',
    turretStroke: '#881337',
    accent: '#fda4af',
    wake: 'rgba(254,205,211,0.4)',
  },
};

/**
 * Top-down vector naval vessel artwork tailored to every Battleship class:
 * - Size 1: Fast Patrol Boat (Катер)
 * - Size 2: Stealth Destroyer (Эсминец)
 * - Size 3: Armored Cruiser (Крейсер)
 * - Size 4: Heavy Dreadnought Battleship (Линкор)
 * - Size 5: Aircraft Carrier (Авианосец)
 */
export function ShipSprite({
  size,
  orientation = 'H',
  variant = 'ally',
  compact = false,
  className = '',
}: ShipSpriteProps) {
  const uid = useId().replace(/:/g, '');
  const clampedSize = Math.max(1, Math.min(5, Math.round(size)));
  const w = clampedSize * 100;
  const h = 100;
  const isVertical = orientation === 'V';
  const pal = PALETTES[variant];

  const isPreview = variant === 'preview-valid' || variant === 'preview-invalid';
  const isSunk = variant === 'sunk';

  const hullGradId = `hull-${uid}`;
  const superGradId = `super-${uid}`;
  const deckGradId = `deck-${uid}`;

  const dropShadowStyle =
    !compact && !isPreview
      ? {
          filter: isSunk
            ? 'drop-shadow(0 0 4px rgba(244,63,94,0.6))'
            : 'drop-shadow(0 2px 3px rgba(2,6,23,0.5))',
        }
      : undefined;

  return (
    <svg
      viewBox={isVertical ? `0 0 ${h} ${w}` : `0 0 ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      style={dropShadowStyle}
      className={`block h-full w-full overflow-visible ${isPreview ? 'opacity-80' : ''} ${className}`}
    >
      <defs>
        <linearGradient id={hullGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.hullTop} />
          <stop offset="48%" stopColor={pal.hullMid} />
          <stop offset="100%" stopColor={pal.hullBot} />
        </linearGradient>
        <linearGradient id={superGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={pal.superTop} />
          <stop offset="100%" stopColor={pal.superBot} />
        </linearGradient>
        <linearGradient id={deckGradId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={pal.hullBot} />
          <stop offset="50%" stopColor={pal.deck} />
          <stop offset="100%" stopColor={pal.hullMid} />
        </linearGradient>
      </defs>

      <g transform={isVertical ? `translate(${h}, 0) rotate(90)` : undefined}>
        {/* Water wake ripples around intact ships */}
        {!compact && !isSunk && !isPreview && (
          <g fill="none" stroke={pal.wake} strokeLinecap="round">
            <path
              d={`M ${w - 18} 20 Q ${w - 4} 50 ${w - 18} 80`}
              strokeWidth="2.4"
              opacity="0.65"
            />
            <path d="M 14 26 Q 4 50 14 74" strokeWidth="2" opacity="0.4" />
          </g>
        )}

        {/* SIZE 1: PATROL BOAT */}
        {clampedSize === 1 && (
          <g>
            <path
              d="M 14 30 L 58 22 C 74 23 86 35 92 50 C 86 65 74 77 58 78 L 14 70 C 10 62 10 38 14 30 Z"
              fill={`url(#${hullGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <path
              d="M 20 35 L 57 29 C 69 30 78 39 83 50 C 78 61 69 70 57 71 L 20 65 Z"
              fill={`url(#${deckGradId})`}
              opacity="0.85"
            />
            <rect
              x="30"
              y="35"
              width="28"
              height="30"
              rx="6"
              fill={`url(#${superGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="2.5"
            />
            <path d="M 52 38 C 57 42 57 58 52 62 L 47 60 C 50 56 50 44 47 40 Z" fill={pal.glass} />
            <circle
              cx="71"
              cy="50"
              r="6"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2"
            />
            <line
              x1="74"
              y1="50"
              x2="86"
              y2="50"
              stroke={pal.turretStroke}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <rect x="11" y="38" width="5" height="7" rx="1.5" fill={pal.hullStroke} />
            <rect x="11" y="55" width="5" height="7" rx="1.5" fill={pal.hullStroke} />
          </g>
        )}

        {/* SIZE 2: DESTROYER */}
        {clampedSize === 2 && (
          <g>
            <path
              d="M 14 28 L 136 18 L 188 50 L 136 82 L 14 72 C 9 62 9 38 14 28 Z"
              fill={`url(#${hullGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <path
              d="M 22 34 L 134 25 L 176 50 L 134 75 L 22 66 Z"
              fill={`url(#${deckGradId})`}
              opacity="0.88"
            />
            {!compact && (
              <>
                <circle cx="38" cy="50" r="11" fill="none" stroke={pal.deckLine} strokeWidth="2" />
                <path
                  d="M 34 45 V 55 M 42 45 V 55 M 34 50 H 42"
                  stroke={pal.deckLine}
                  strokeWidth="1.8"
                />
                <line
                  x1="56"
                  y1="50"
                  x2="165"
                  y2="50"
                  stroke={pal.deckLine}
                  strokeWidth="1.4"
                  strokeDasharray="5 5"
                />
              </>
            )}
            <polygon
              points="64,31 116,33 124,42 124,58 116,67 64,69 58,58 58,42"
              fill={`url(#${superGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="2.5"
            />
            <rect x="108" y="38" width="9" height="24" rx="2.5" fill={pal.glass} />
            <rect
              x="68"
              y="42"
              width="16"
              height="16"
              rx="4"
              fill={pal.hullBot}
              stroke={pal.hullStroke}
              strokeWidth="2"
            />
            <circle cx="96" cy="50" r="5.5" fill={pal.accent} opacity="0.85" />
            <circle
              cx="144"
              cy="50"
              r="9.5"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.2"
            />
            <line
              x1="150"
              y1="47"
              x2="170"
              y2="47"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <line
              x1="150"
              y1="53"
              x2="170"
              y2="53"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* SIZE 3: CRUISER */}
        {clampedSize === 3 && (
          <g>
            <path
              d="M 16 32 C 12 42 12 58 16 68 L 58 78 L 222 80 C 254 78 278 65 290 50 C 278 35 254 22 222 20 L 58 22 Z"
              fill={`url(#${hullGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <path
              d="M 25 36 L 62 28 L 220 27 C 246 29 266 39 276 50 C 266 61 246 71 220 73 L 62 72 L 25 64 Z"
              fill={`url(#${deckGradId})`}
              opacity="0.88"
            />
            {!compact && (
              <g stroke={pal.deckLine} strokeWidth="1.5">
                <line x1="88" y1="29" x2="88" y2="71" />
                <line x1="196" y1="28" x2="196" y2="72" />
                <line x1="230" y1="30" x2="230" y2="70" />
              </g>
            )}
            <circle
              cx="56"
              cy="50"
              r="10.5"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.2"
            />
            <line
              x1="48"
              y1="46.5"
              x2="26"
              y2="46.5"
              stroke={pal.turretStroke}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <line
              x1="48"
              y1="53.5"
              x2="26"
              y2="53.5"
              stroke={pal.turretStroke}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <rect
              x="96"
              y="30"
              width="98"
              height="40"
              rx="8"
              fill={`url(#${superGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="2.5"
            />
            <path d="M 176 35 L 188 40 V 60 L 176 65 Z" fill={pal.glass} />
            <ellipse
              cx="122"
              cy="50"
              rx="11"
              ry="8"
              fill={pal.hullBot}
              stroke={pal.hullStroke}
              strokeWidth="2"
            />
            <ellipse
              cx="154"
              cy="50"
              rx="11"
              ry="8"
              fill={pal.hullBot}
              stroke={pal.hullStroke}
              strokeWidth="2"
            />
            <circle
              cx="234"
              cy="50"
              r="11.5"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.2"
            />
            <line
              x1="242"
              y1="46"
              x2="268"
              y2="46"
              stroke={pal.turretStroke}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <line
              x1="242"
              y1="54"
              x2="268"
              y2="54"
              stroke={pal.turretStroke}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* SIZE 4: DREADNOUGHT BATTLESHIP */}
        {clampedSize === 4 && (
          <g>
            <path
              d="M 18 33 C 10 43 10 57 18 67 C 34 78 66 84 110 84 L 290 84 C 334 83 368 68 389 50 C 368 32 334 17 290 16 L 110 16 C 66 16 34 22 18 33 Z"
              fill={`url(#${hullGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="3.8"
              strokeLinejoin="round"
            />
            <path
              d="M 28 37 C 44 28 74 24 112 24 L 288 24 C 324 25 352 36 372 50 C 352 64 324 75 288 76 L 112 76 C 74 76 44 72 28 63 Z"
              fill={`url(#${deckGradId})`}
              opacity="0.9"
            />
            {!compact && (
              <g stroke={pal.deckLine} strokeWidth="1.5">
                <line x1="94" y1="25" x2="94" y2="75" />
                <line x1="252" y1="25" x2="252" y2="75" />
                <line x1="306" y1="26" x2="306" y2="74" />
              </g>
            )}
            <rect
              x="52"
              y="37"
              width="26"
              height="26"
              rx="7"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.4"
            />
            <line
              x1="52"
              y1="43"
              x2="24"
              y2="43"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <line
              x1="52"
              y1="50"
              x2="22"
              y2="50"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <line
              x1="52"
              y1="57"
              x2="24"
              y2="57"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <rect
              x="110"
              y="28"
              width="132"
              height="44"
              rx="10"
              fill={`url(#${superGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="2.8"
            />
            <rect
              x="176"
              y="34"
              width="52"
              height="32"
              rx="6"
              fill={pal.hullTop}
              stroke={pal.hullStroke}
              strokeWidth="2"
            />
            <path d="M 218 37 L 230 41 V 59 L 218 63 Z" fill={pal.glass} />
            <ellipse
              cx="136"
              cy="50"
              rx="13"
              ry="9"
              fill={pal.hullBot}
              stroke={pal.hullStroke}
              strokeWidth="2.2"
            />
            <ellipse
              cx="164"
              cy="50"
              rx="11"
              ry="8"
              fill={pal.hullBot}
              stroke={pal.hullStroke}
              strokeWidth="2"
            />
            <circle cx="198" cy="50" r="6" fill={pal.accent} />
            <rect
              x="262"
              y="38"
              width="24"
              height="24"
              rx="6"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.2"
            />
            <line
              x1="286"
              y1="44"
              x2="310"
              y2="44"
              stroke={pal.turretStroke}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <line
              x1="286"
              y1="50"
              x2="312"
              y2="50"
              stroke={pal.turretStroke}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <line
              x1="286"
              y1="56"
              x2="310"
              y2="56"
              stroke={pal.turretStroke}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <rect
              x="314"
              y="37"
              width="26"
              height="26"
              rx="7"
              fill={pal.turret}
              stroke={pal.turretStroke}
              strokeWidth="2.4"
            />
            <line
              x1="340"
              y1="43"
              x2="368"
              y2="43"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <line
              x1="340"
              y1="50"
              x2="371"
              y2="50"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <line
              x1="340"
              y1="57"
              x2="368"
              y2="57"
              stroke={pal.turretStroke}
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* SIZE 5: AIRCRAFT CARRIER */}
        {clampedSize === 5 && (
          <g>
            <path
              d="M 16 20 L 448 16 L 486 30 L 486 70 L 448 84 L 16 80 L 10 68 L 10 32 Z"
              fill={`url(#${hullGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <path
              d="M 22 25 L 446 21 L 478 34 L 478 66 L 446 79 L 22 75 Z"
              fill={`url(#${deckGradId})`}
              opacity="0.94"
            />
            <line
              x1="34"
              y1="56"
              x2="458"
              y2="56"
              stroke="rgba(255,255,255,0.68)"
              strokeWidth="2.8"
              strokeDasharray="16 12"
            />
            <line
              x1="32"
              y1="44"
              x2="296"
              y2="74"
              stroke="rgba(250,204,21,0.72)"
              strokeWidth="2.4"
              strokeDasharray="10 8"
            />
            <rect
              x="252"
              y="18"
              width="78"
              height="22"
              rx="5"
              fill={`url(#${superGradId})`}
              stroke={pal.hullStroke}
              strokeWidth="2.6"
            />
            <rect x="298" y="21" width="14" height="16" rx="2" fill={pal.glass} />
            <circle cx="272" cy="29" r="5" fill={pal.accent} />
            {!compact && (
              <>
                <g
                  transform="translate(152, 34)"
                  fill={pal.superTop}
                  stroke={pal.hullStroke}
                  strokeWidth="1.2"
                >
                  <polygon points="20,0 4,-9 7,-2 -10,-6 -7,0 -10,6 7,2 4,9" />
                </g>
                <g
                  transform="translate(388, 34)"
                  fill={pal.superTop}
                  stroke={pal.hullStroke}
                  strokeWidth="1.2"
                >
                  <polygon points="20,0 4,-9 7,-2 -10,-6 -7,0 -10,6 7,2 4,9" />
                </g>
              </>
            )}
          </g>
        )}

        {/* Sunk battle-damage cracks */}
        {isSunk && !compact && (
          <g stroke="#fb7185" strokeWidth="2.6" strokeLinecap="round" opacity="0.9">
            <path d={`M ${w * 0.35} 26 L ${w * 0.42} 48 L ${w * 0.38} 72`} fill="none" />
            {clampedSize >= 2 && (
              <path d={`M ${w * 0.68} 28 L ${w * 0.62} 54 L ${w * 0.7} 74`} fill="none" />
            )}
          </g>
        )}
      </g>
    </svg>
  );
}
