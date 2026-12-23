import type { TileFace } from './mahjong-engine.js';

interface MahjongTileArtProps {
  readonly face: TileFace;
}

const DOT_POSITIONS: Record<number, readonly (readonly [number, number, string])[]> = {
  1: [[50, 54, '#dc2626']],
  2: [
    [50, 34, '#059669'],
    [50, 74, '#2563eb'],
  ],
  3: [
    [30, 30, '#2563eb'],
    [50, 54, '#dc2626'],
    [70, 78, '#059669'],
  ],
  4: [
    [32, 34, '#2563eb'],
    [68, 34, '#059669'],
    [32, 74, '#059669'],
    [68, 74, '#2563eb'],
  ],
  5: [
    [30, 30, '#2563eb'],
    [70, 30, '#059669'],
    [50, 54, '#dc2626'],
    [30, 78, '#059669'],
    [70, 78, '#2563eb'],
  ],
  6: [
    [34, 28, '#059669'],
    [66, 28, '#059669'],
    [34, 58, '#dc2626'],
    [66, 58, '#dc2626'],
    [34, 80, '#dc2626'],
    [66, 80, '#dc2626'],
  ],
  7: [
    [28, 25, '#059669'],
    [50, 31, '#059669'],
    [72, 37, '#059669'],
    [34, 60, '#dc2626'],
    [66, 60, '#dc2626'],
    [34, 82, '#dc2626'],
    [66, 82, '#dc2626'],
  ],
  8: [
    [34, 24, '#2563eb'],
    [66, 24, '#2563eb'],
    [34, 44, '#2563eb'],
    [66, 44, '#2563eb'],
    [34, 64, '#2563eb'],
    [66, 64, '#2563eb'],
    [34, 84, '#2563eb'],
    [66, 84, '#2563eb'],
  ],
  9: [
    [26, 28, '#059669'],
    [50, 28, '#059669'],
    [74, 28, '#059669'],
    [26, 54, '#dc2626'],
    [50, 54, '#dc2626'],
    [74, 54, '#dc2626'],
    [26, 80, '#2563eb'],
    [50, 80, '#2563eb'],
    [74, 80, '#2563eb'],
  ],
};

const BAMBOO_STALKS: Record<number, readonly (readonly [number, number, number, string])[]> = {
  2: [
    [50, 24, 24, '#2563eb'],
    [50, 58, 24, '#059669'],
  ],
  3: [
    [50, 22, 24, '#2563eb'],
    [32, 58, 24, '#059669'],
    [68, 58, 24, '#059669'],
  ],
  4: [
    [34, 24, 24, '#2563eb'],
    [66, 24, 24, '#059669'],
    [34, 58, 24, '#059669'],
    [66, 58, 24, '#2563eb'],
  ],
  5: [
    [28, 24, 22, '#059669'],
    [72, 24, 22, '#2563eb'],
    [50, 42, 22, '#dc2626'],
    [28, 60, 22, '#2563eb'],
    [72, 60, 22, '#059669'],
  ],
  6: [
    [28, 24, 24, '#059669'],
    [50, 24, 24, '#059669'],
    [72, 24, 24, '#059669'],
    [28, 58, 24, '#2563eb'],
    [50, 58, 24, '#2563eb'],
    [72, 58, 24, '#2563eb'],
  ],
  7: [
    [50, 16, 18, '#dc2626'],
    [28, 40, 20, '#059669'],
    [50, 40, 20, '#2563eb'],
    [72, 40, 20, '#059669'],
    [28, 66, 20, '#059669'],
    [50, 66, 20, '#2563eb'],
    [72, 66, 20, '#059669'],
  ],
  8: [
    [26, 22, 22, '#059669'],
    [42, 22, 22, '#059669'],
    [58, 22, 22, '#059669'],
    [74, 22, 22, '#059669'],
    [26, 58, 22, '#2563eb'],
    [42, 58, 22, '#2563eb'],
    [58, 58, 22, '#2563eb'],
    [74, 58, 22, '#2563eb'],
  ],
  9: [
    [28, 16, 19, '#dc2626'],
    [50, 16, 19, '#2563eb'],
    [72, 16, 19, '#059669'],
    [28, 42, 19, '#dc2626'],
    [50, 42, 19, '#2563eb'],
    [72, 42, 19, '#059669'],
    [28, 68, 19, '#dc2626'],
    [50, 68, 19, '#2563eb'],
    [72, 68, 19, '#059669'],
  ],
};

function renderDots(rank: number) {
  const pips = DOT_POSITIONS[rank] ?? DOT_POSITIONS[1] ?? [];
  const radius = rank === 1 ? 22 : rank <= 4 ? 12.5 : rank <= 6 ? 10.5 : 8.8;

  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      {pips.map(([cx, cy, color]) => (
        <g key={`dot-${rank}-${cx}-${cy}`}>
          <circle cx={cx} cy={cy} r={radius} fill={color} />
          <circle
            cx={cx}
            cy={cy}
            r={radius * 0.52}
            fill="none"
            stroke="#fdf8ef"
            strokeWidth={rank === 1 ? 3.5 : 2.1}
          />
          {rank === 1 && <circle cx={cx} cy={cy} r={4.5} fill="#059669" />}
        </g>
      ))}
    </svg>
  );
}

function renderBamboo(rank: number) {
  if (rank === 1) {
    // Classic Jade Peacock / Bamboo 1 emblem
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
        <circle cx="50" cy="56" r="24" fill="#ecfdf5" stroke="#059669" strokeWidth="4" />
        <path
          d="M50 32 C62 36, 67 48, 59 62 C55 70, 45 70, 41 62 C33 48, 38 36, 50 32 Z"
          fill="#059669"
        />
        <circle cx="50" cy="44" r="6" fill="#dc2626" />
        <circle cx="50" cy="44" r="2.4" fill="#fef3c7" />
        <path
          d="M36 74 L50 64 L64 74"
          fill="none"
          stroke="#b45309"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  const stalks = BAMBOO_STALKS[rank] ?? BAMBOO_STALKS[2] ?? [];
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      {stalks.map(([x, y, h, color]) => (
        <g key={`bam-${rank}-${x}-${y}`}>
          <rect x={x - 4.2} y={y} width={8.4} height={h} rx={4.2} fill={color} />
          <line
            x1={x - 3.6}
            y1={y + h / 2}
            x2={x + 3.6}
            y2={y + h / 2}
            stroke="#fdf8ef"
            strokeWidth="2.2"
          />
        </g>
      ))}
    </svg>
  );
}

function renderCharacter(face: TileFace) {
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <text
        x="50"
        y="46"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#1e293b"
        fontSize="36"
        fontWeight="800"
        fontFamily="serif"
      >
        {face.symbol}
      </text>
      <text
        x="50"
        y="79"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#dc2626"
        fontSize="28"
        fontWeight="800"
        fontFamily="serif"
      >
        萬
      </text>
    </svg>
  );
}

function renderWind(face: TileFace) {
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <circle
        cx="50"
        cy="55"
        r="29"
        fill="#eff6ff"
        stroke="#1d4ed8"
        strokeWidth="2.5"
        strokeDasharray="4 3"
      />
      <text
        x="50"
        y="57"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#1e3a8a"
        fontSize="44"
        fontWeight="800"
        fontFamily="serif"
      >
        {face.symbol}
      </text>
    </svg>
  );
}

function renderDragon(face: TileFace) {
  if (face.faceId === 'dragon-white') {
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
        <rect
          x="22"
          y="22"
          width="56"
          height="62"
          rx="8"
          fill="#f8fafc"
          stroke="#1d4ed8"
          strokeWidth="5"
        />
        <rect
          x="30"
          y="30"
          width="40"
          height="46"
          rx="4"
          fill="none"
          stroke="#3b82f6"
          strokeWidth="2.4"
          strokeDasharray="6 3"
        />
      </svg>
    );
  }

  const color = face.faceId === 'dragon-red' ? '#dc2626' : '#047857';
  const bg = face.faceId === 'dragon-red' ? '#fef2f2' : '#ecfdf5';

  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <rect
        x="20"
        y="22"
        width="60"
        height="62"
        rx="10"
        fill={bg}
        stroke={color}
        strokeWidth="2.5"
      />
      <text
        x="50"
        y="55"
        textAnchor="middle"
        dominantBaseline="central"
        fill={color}
        fontSize="46"
        fontWeight="800"
        fontFamily="serif"
      >
        {face.symbol}
      </text>
    </svg>
  );
}

function renderBonus(face: TileFace) {
  const isFlower = face.suit === 'flower';
  const accent = isFlower ? '#db2777' : '#d97706';
  const soft = isFlower ? '#fdf2f8' : '#fffbeb';

  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <circle cx="50" cy="56" r="27" fill={soft} stroke={accent} strokeWidth="3" />
      {isFlower ? (
        <g fill={accent}>
          <circle cx="50" cy="41" r="9" />
          <circle cx="64" cy="53" r="9" />
          <circle cx="58" cy="68" r="9" />
          <circle cx="42" cy="68" r="9" />
          <circle cx="36" cy="53" r="9" />
          <circle cx="50" cy="56" r="7" fill="#fde047" />
        </g>
      ) : (
        <g>
          <circle cx="50" cy="56" r="13" fill="#f59e0b" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={`ray-${face.rank}-${deg}`}
              x1="50"
              y1="56"
              x2={50 + Math.cos((deg * Math.PI) / 180) * 23}
              y2={56 + Math.sin((deg * Math.PI) / 180) * 23}
              stroke="#d97706"
              strokeWidth="4"
              strokeLinecap="round"
            />
          ))}
        </g>
      )}
    </svg>
  );
}

export function MahjongTileArt({ face }: MahjongTileArtProps) {
  switch (face.suit) {
    case 'dots':
      return renderDots(face.rank);
    case 'bamboo':
      return renderBamboo(face.rank);
    case 'char':
      return renderCharacter(face);
    case 'wind':
      return renderWind(face);
    case 'dragon':
      return renderDragon(face);
    case 'flower':
    case 'season':
      return renderBonus(face);
  }
}

export function getSuitCornerColor(suit: TileFace['suit']): string {
  switch (suit) {
    case 'dots':
      return 'text-blue-700';
    case 'bamboo':
      return 'text-emerald-700';
    case 'char':
      return 'text-red-700';
    case 'wind':
      return 'text-indigo-800';
    case 'dragon':
      return 'text-rose-700';
    case 'flower':
      return 'text-pink-700';
    case 'season':
      return 'text-amber-700';
  }
}
