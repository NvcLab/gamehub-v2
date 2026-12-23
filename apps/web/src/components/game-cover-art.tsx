interface GameCoverArtProps {
  readonly slug: string;
  readonly className?: string;
}

/**
 * Handcrafted lightweight SVG cover illustrations for all 20 GameHub games.
 * Zero external requests, instant render, crisp at any DPI, theme-safe.
 */
export function GameCoverArt({ slug, className = 'h-full w-full' }: GameCoverArtProps) {
  switch (slug) {
    case 'snake':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-snake" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#052e16" />
              <stop offset="100%" stopColor="#064e3b" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-snake)" />
          <g stroke="#10b981" strokeOpacity="0.14" strokeWidth="1">
            <path d="M0 35H320M0 70H320M0 105H320M40 0V140M80 0V140M120 0V140M160 0V140M200 0V140M240 0V140M280 0V140" />
          </g>
          <path
            d="M42 104 H122 V52 H202 V86"
            fill="none"
            stroke="#10b981"
            strokeWidth="22"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M42 104 H122 V52 H202 V86"
            fill="none"
            stroke="#34d399"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="202" cy="86" r="13" fill="#34d399" />
          <circle cx="198" cy="83" r="2.6" fill="#022c22" />
          <circle cx="206" cy="83" r="2.6" fill="#022c22" />
          <circle cx="262" cy="86" r="13" fill="#f43f5e" />
          <circle cx="258" cy="81" r="4" fill="#fda4af" opacity="0.7" />
          <path
            d="M262 72 Q268 63 275 67"
            stroke="#4ade80"
            strokeWidth="3"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'snake-duel':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-snakeduel" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#1e1b4b" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-snakeduel)" />
          <path
            d="M28 106 H96 V58 H126"
            fill="none"
            stroke="#10b981"
            strokeWidth="18"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="126" cy="58" r="11" fill="#34d399" />
          <circle cx="129" cy="55" r="2.2" fill="#022c22" />
          <path
            d="M292 34 H224 V82 H194"
            fill="none"
            stroke="#f43f5e"
            strokeWidth="18"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="194" cy="82" r="11" fill="#fb7185" />
          <circle cx="191" cy="79" r="2.2" fill="#4c0519" />
          <circle cx="160" cy="70" r="16" fill="#f59e0b" opacity="0.22" />
          <circle cx="160" cy="70" r="10" fill="#fbbf24" />
          <circle cx="157" cy="66" r="3" fill="#fef3c7" />
        </svg>
      );

    case '2048':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-2048" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#451a03" />
              <stop offset="100%" stopColor="#78350f" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-2048)" />
          <rect x="44" y="20" width="54" height="46" rx="10" fill="#fde68a" />
          <text x="71" y="49" textAnchor="middle" fill="#78350f" fontSize="18" fontWeight="900">
            128
          </text>
          <rect x="108" y="20" width="54" height="46" rx="10" fill="#fb923c" />
          <text x="135" y="49" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="900">
            512
          </text>
          <rect
            x="172"
            y="20"
            width="104"
            height="100"
            rx="14"
            fill="#f59e0b"
            stroke="#fef08a"
            strokeWidth="3"
          />
          <text x="224" y="79" textAnchor="middle" fill="#fff" fontSize="28" fontWeight="900">
            2048
          </text>
          <rect x="44" y="74" width="54" height="46" rx="10" fill="#f97316" />
          <text x="71" y="103" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="900">
            256
          </text>
          <rect x="108" y="74" width="54" height="46" rx="10" fill="#ef4444" />
          <text x="135" y="103" textAnchor="middle" fill="#fff" fontSize="16" fontWeight="900">
            1024
          </text>
        </svg>
      );

    case 'tetris':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#0f172a" />
          <g stroke="#334155" strokeWidth="1" opacity="0.45">
            <path d="M0 35H320M0 70H320M0 105H320M80 0V140M160 0V140M240 0V140" />
          </g>
          {/* I piece */}
          <g fill="#06b6d4" stroke="#67e8f9" strokeWidth="1.5">
            <rect x="34" y="96" width="26" height="26" rx="5" />
            <rect x="62" y="96" width="26" height="26" rx="5" />
            <rect x="90" y="96" width="26" height="26" rx="5" />
            <rect x="118" y="96" width="26" height="26" rx="5" />
          </g>
          {/* T piece */}
          <g fill="#a855f7" stroke="#d8b4fe" strokeWidth="1.5">
            <rect x="148" y="34" width="26" height="26" rx="5" />
            <rect x="120" y="62" width="26" height="26" rx="5" />
            <rect x="148" y="62" width="26" height="26" rx="5" />
            <rect x="176" y="62" width="26" height="26" rx="5" />
          </g>
          {/* L piece */}
          <g fill="#f59e0b" stroke="#fde68a" strokeWidth="1.5">
            <rect x="220" y="68" width="26" height="26" rx="5" />
            <rect x="220" y="96" width="26" height="26" rx="5" />
            <rect x="248" y="96" width="26" height="26" rx="5" />
            <rect x="276" y="96" width="26" height="26" rx="5" />
          </g>
        </svg>
      );

    case 'tic-tac-toe':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1e1b4b" />
          <g stroke="#6366f1" strokeWidth="4" strokeLinecap="round" opacity="0.55">
            <line x1="128" y1="18" x2="128" y2="122" />
            <line x1="192" y1="18" x2="192" y2="122" />
            <line x1="76" y1="52" x2="244" y2="52" />
            <line x1="76" y1="88" x2="244" y2="88" />
          </g>
          <g stroke="#818cf8" strokeWidth="6" strokeLinecap="round">
            <line x1="90" y1="24" x2="114" y2="44" />
            <line x1="114" y1="24" x2="90" y2="44" />
            <line x1="148" y1="60" x2="172" y2="80" />
            <line x1="172" y1="60" x2="148" y2="80" />
            <line x1="206" y1="96" x2="230" y2="116" />
            <line x1="230" y1="96" x2="206" y2="116" />
          </g>
          <circle cx="218" cy="34" r="12" fill="none" stroke="#34d399" strokeWidth="5.5" />
          <circle cx="102" cy="106" r="12" fill="none" stroke="#34d399" strokeWidth="5.5" />
          <line
            x1="84"
            y1="20"
            x2="236"
            y2="120"
            stroke="#fbbf24"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'battleship':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-bs" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#051c2c" />
              <stop offset="55%" stopColor="#082f49" />
              <stop offset="100%" stopColor="#0c4a6e" />
            </linearGradient>
            <linearGradient id="bs-hull" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#cbd5e1" />
              <stop offset="50%" stopColor="#64748b" />
              <stop offset="100%" stopColor="#334155" />
            </linearGradient>
            <radialGradient id="bs-radar" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-bs)" />
          {/* Subtle ocean tactical grid */}
          <g stroke="#38bdf8" strokeOpacity="0.09" strokeWidth="1">
            <line x1="0" y1="28" x2="320" y2="28" />
            <line x1="0" y1="56" x2="320" y2="56" />
            <line x1="0" y1="84" x2="320" y2="84" />
            <line x1="0" y1="112" x2="320" y2="112" />
            <line x1="40" y1="0" x2="40" y2="140" />
            <line x1="80" y1="0" x2="80" y2="140" />
            <line x1="120" y1="0" x2="120" y2="140" />
            <line x1="160" y1="0" x2="160" y2="140" />
            <line x1="200" y1="0" x2="200" y2="140" />
            <line x1="240" y1="0" x2="240" y2="140" />
            <line x1="280" y1="0" x2="280" y2="140" />
          </g>
          {/* Radar display on the right */}
          <circle cx="242" cy="70" r="54" fill="url(#bs-radar)" />
          <circle
            cx="242"
            cy="70"
            r="50"
            fill="none"
            stroke="#38bdf8"
            strokeOpacity="0.32"
            strokeWidth="1.2"
          />
          <circle
            cx="242"
            cy="70"
            r="31"
            fill="none"
            stroke="#38bdf8"
            strokeOpacity="0.4"
            strokeWidth="1.2"
          />
          <circle
            cx="242"
            cy="70"
            r="14"
            fill="none"
            stroke="#38bdf8"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <line x1="186" y1="70" x2="298" y2="70" stroke="#38bdf8" strokeOpacity="0.22" />
          <line x1="242" y1="14" x2="242" y2="126" stroke="#38bdf8" strokeOpacity="0.22" />
          <path d="M242 70 L278 36" stroke="#7dd3fc" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="264" cy="50" r="7" fill="#f43f5e" fillOpacity="0.25" />
          <circle cx="264" cy="50" r="3.8" fill="#fb7185" />
          {/* Wake foam behind main battleship */}
          <path
            d="M16 58 Q30 78 16 98"
            fill="none"
            stroke="#bae6fd"
            strokeOpacity="0.35"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M186 64 Q198 78 186 92"
            fill="none"
            stroke="#e0f2fe"
            strokeOpacity="0.55"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* Detailed Top-Down Dreadnought Battleship */}
          <g transform="translate(22 50) scale(0.42)">
            <path
              d="M 18 33 C 10 43 10 57 18 67 C 34 78 66 84 110 84 L 290 84 C 334 83 368 68 389 50 C 368 32 334 17 290 16 L 110 16 C 66 16 34 22 18 33 Z"
              fill="url(#bs-hull)"
              stroke="#0f172a"
              strokeWidth="4"
            />
            <path
              d="M 28 37 C 44 28 74 24 112 24 L 288 24 C 324 25 352 36 372 50 C 352 64 324 75 288 76 L 112 76 C 74 76 44 72 28 63 Z"
              fill="#475569"
              opacity="0.9"
            />
            <rect
              x="52"
              y="37"
              width="26"
              height="26"
              rx="7"
              fill="#cbd5e1"
              stroke="#1e293b"
              strokeWidth="2.5"
            />
            <line x1="52" y1="43" x2="22" y2="43" stroke="#1e293b" strokeWidth="3.5" />
            <line x1="52" y1="50" x2="20" y2="50" stroke="#1e293b" strokeWidth="3.5" />
            <line x1="52" y1="57" x2="22" y2="57" stroke="#1e293b" strokeWidth="3.5" />
            <rect
              x="110"
              y="28"
              width="132"
              height="44"
              rx="10"
              fill="#e2e8f0"
              stroke="#0f172a"
              strokeWidth="3"
            />
            <path d="M 218 37 L 230 41 V 59 L 218 63 Z" fill="#0ea5e9" />
            <ellipse cx="136" cy="50" rx="13" ry="9" fill="#334155" />
            <ellipse cx="164" cy="50" rx="11" ry="8" fill="#334155" />
            <circle cx="198" cy="50" r="6" fill="#38bdf8" />
            <rect
              x="262"
              y="38"
              width="24"
              height="24"
              rx="6"
              fill="#cbd5e1"
              stroke="#1e293b"
              strokeWidth="2.5"
            />
            <line x1="286" y1="44" x2="312" y2="44" stroke="#1e293b" strokeWidth="3.2" />
            <line x1="286" y1="50" x2="314" y2="50" stroke="#1e293b" strokeWidth="3.2" />
            <line x1="286" y1="56" x2="312" y2="56" stroke="#1e293b" strokeWidth="3.2" />
            <rect
              x="314"
              y="37"
              width="26"
              height="26"
              rx="7"
              fill="#cbd5e1"
              stroke="#1e293b"
              strokeWidth="2.5"
            />
            <line x1="340" y1="43" x2="370" y2="43" stroke="#1e293b" strokeWidth="3.5" />
            <line x1="340" y1="50" x2="373" y2="50" stroke="#1e293b" strokeWidth="3.5" />
            <line x1="340" y1="57" x2="370" y2="57" stroke="#1e293b" strokeWidth="3.5" />
          </g>
          {/* Escort destroyer above */}
          <g transform="translate(56 22) scale(0.32)" opacity="0.88">
            <path
              d="M 14 28 L 136 18 L 188 50 L 136 82 L 14 72 C 9 62 9 38 14 28 Z"
              fill="url(#bs-hull)"
              stroke="#0f172a"
              strokeWidth="4"
            />
            <polygon points="64,31 116,33 124,42 124,58 116,67 64,69 58,58 58,42" fill="#e2e8f0" />
            <circle cx="144" cy="50" r="10" fill="#cbd5e1" stroke="#1e293b" strokeWidth="2.5" />
            <line x1="150" y1="50" x2="174" y2="50" stroke="#1e293b" strokeWidth="4" />
          </g>
        </svg>
      );

    case 'durak':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-durak" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#064e3b" />
              <stop offset="100%" stopColor="#022c22" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-durak)" />
          <g transform="translate(88 22) rotate(-12)">
            <rect width="62" height="88" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
            <text x="10" y="22" fill="#0f172a" fontSize="16" fontWeight="900">
              A
            </text>
            <text x="31" y="58" textAnchor="middle" fill="#0f172a" fontSize="30">
              ♠
            </text>
          </g>
          <g transform="translate(132 16) rotate(4)">
            <rect
              width="66"
              height="94"
              rx="10"
              fill="#fffbeb"
              stroke="#fbbf24"
              strokeWidth="2.5"
            />
            <text x="10" y="23" fill="#e11d48" fontSize="16" fontWeight="900">
              K
            </text>
            <text x="33" y="62" textAnchor="middle" fill="#e11d48" fontSize="32">
              ♥
            </text>
          </g>
          <g transform="translate(182 26) rotate(14)">
            <rect width="60" height="86" rx="10" fill="#9f1239" stroke="#fda4af" strokeWidth="2" />
            <rect
              x="6"
              y="6"
              width="48"
              height="74"
              rx="6"
              fill="none"
              stroke="#fecdd3"
              strokeDasharray="3 3"
            />
          </g>
        </svg>
      );

    case 'solitaire':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#065f46" />
          <g transform="translate(46 22)">
            <rect width="54" height="78" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
            <text x="9" y="20" fill="#e11d48" fontSize="14" fontWeight="900">
              A♦
            </text>
            <text x="27" y="54" textAnchor="middle" fill="#e11d48" fontSize="26">
              ♦
            </text>
          </g>
          <g transform="translate(114 18)">
            <rect width="54" height="78" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
            <text x="9" y="20" fill="#0f172a" fontSize="14" fontWeight="900">
              Q♣
            </text>
            <text x="27" y="54" textAnchor="middle" fill="#0f172a" fontSize="26">
              ♣
            </text>
          </g>
          <g transform="translate(130 38)">
            <rect width="54" height="78" rx="8" fill="#ffffff" stroke="#fbbf24" strokeWidth="2.2" />
            <text x="9" y="20" fill="#e11d48" fontSize="14" fontWeight="900">
              J♥
            </text>
            <text x="27" y="54" textAnchor="middle" fill="#e11d48" fontSize="26">
              ♥
            </text>
          </g>
          <g transform="translate(212 24)">
            <rect width="54" height="78" rx="8" fill="#1d4ed8" stroke="#93c5fd" strokeWidth="2" />
            <rect
              x="6"
              y="6"
              width="42"
              height="66"
              rx="5"
              fill="none"
              stroke="#bfdbfe"
              strokeDasharray="4 3"
            />
          </g>
        </svg>
      );

    case 'spy':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-spy" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1e1b4b" />
              <stop offset="100%" stopColor="#3b0764" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-spy)" />
          <ellipse
            cx="130"
            cy="64"
            rx="52"
            ry="11"
            fill="#0f172a"
            stroke="#a78bfa"
            strokeWidth="2"
          />
          <path
            d="M98 62 L108 30 Q130 22 152 30 L162 62 Z"
            fill="#1e293b"
            stroke="#a78bfa"
            strokeWidth="2"
          />
          <rect x="102" y="51" width="56" height="7" rx="3" fill="#8b5cf6" />
          <circle
            cx="212"
            cy="68"
            r="24"
            fill="#0f172a"
            fillOpacity="0.6"
            stroke="#c4b5fd"
            strokeWidth="5"
          />
          <line
            x1="230"
            y1="86"
            x2="254"
            y2="110"
            stroke="#c4b5fd"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <text x="212" y="76" textAnchor="middle" fill="#e9d5ff" fontSize="24" fontWeight="900">
            ?
          </text>
        </svg>
      );

    case 'mafia':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-mafia" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#18181b" />
              <stop offset="100%" stopColor="#4c0519" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-mafia)" />
          <circle cx="246" cy="38" r="22" fill="#fda4af" opacity="0.22" />
          <circle cx="246" cy="38" r="15" fill="#fecdd3" />
          <path
            d="M0 140 V88 H34 V68 H68 V96 H102 V56 H142 V102 H184 V74 H222 V92 H268 V64 H320 V140 Z"
            fill="#09090b"
            opacity="0.85"
          />
          <ellipse cx="148" cy="72" rx="46" ry="9" fill="#e11d48" />
          <path
            d="M122 70 L130 42 Q148 36 166 42 L174 70 Z"
            fill="#18181b"
            stroke="#fb7185"
            strokeWidth="2"
          />
        </svg>
      );

    case 'bunker':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1c1917" />
          <circle cx="160" cy="70" r="50" fill="#292524" stroke="#f59e0b" strokeWidth="5" />
          <circle
            cx="160"
            cy="70"
            r="34"
            fill="#44403c"
            stroke="#fbbf24"
            strokeWidth="2"
            strokeDasharray="8 6"
          />
          <circle cx="160" cy="70" r="10" fill="#f59e0b" />
          <g stroke="#f59e0b" strokeWidth="5" strokeLinecap="round">
            <line x1="160" y1="42" x2="160" y2="98" />
            <line x1="132" y1="70" x2="188" y2="70" />
          </g>
          <rect x="22" y="24" width="66" height="14" rx="4" fill="#f59e0b" opacity="0.8" />
          <rect x="232" y="102" width="66" height="14" rx="4" fill="#10b981" opacity="0.8" />
        </svg>
      );

    case 'crocodile':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#2e1065" />
          <rect x="52" y="18" width="216" height="104" rx="14" fill="#ffffff" />
          <path
            d="M78 88 Q112 36 146 78 T214 66"
            fill="none"
            stroke="#f97316"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <circle cx="228" cy="48" r="10" fill="#10b981" />
          <circle cx="94" cy="46" r="8" fill="#ec4899" />
          <circle cx="184" cy="96" r="9" fill="#3b82f6" />
        </svg>
      );

    case 'minesweeper':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1e293b" />
          <g transform="translate(76 16)">
            {[0, 1, 2, 3].map((r) =>
              [0, 1, 2, 3, 4].map((c) => (
                <rect
                  key={`ms-${r}-${c}`}
                  x={c * 34}
                  y={r * 27}
                  width="30"
                  height="23"
                  rx="5"
                  fill={(r + c) % 3 === 0 ? '#334155' : '#475569'}
                  stroke="#64748b"
                  strokeWidth="1"
                />
              )),
            )}
            <text x="15" y="17" textAnchor="middle" fill="#38bdf8" fontSize="14" fontWeight="900">
              1
            </text>
            <text x="49" y="17" textAnchor="middle" fill="#4ade80" fontSize="14" fontWeight="900">
              2
            </text>
            <text x="83" y="44" textAnchor="middle" fill="#fb7185" fontSize="14" fontWeight="900">
              3
            </text>
            <circle cx="117" cy="66" r="8" fill="#f43f5e" />
            <polygon points="151,32 162,38 151,44" fill="#f43f5e" />
            <line x1="151" y1="32" x2="151" y2="48" stroke="#f8fafc" strokeWidth="2" />
          </g>
        </svg>
      );

    case 'wordle':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#064e3b" />
          <g transform="translate(46 24)">
            {[
              { id: 'c0', x: 0, ch: 'С', bg: '#10b981' },
              { id: 'c1', x: 46, ch: 'Л', bg: '#f59e0b' },
              { id: 'c2', x: 92, ch: 'О', bg: '#475569' },
              { id: 'c3', x: 138, ch: 'В', bg: '#10b981' },
              { id: 'c4', x: 184, ch: 'О', bg: '#10b981' },
            ].map((tile) => (
              <g key={tile.id} transform={`translate(${tile.x} 0)`}>
                <rect width="40" height="42" rx="8" fill={tile.bg} />
                <text x="20" y="28" textAnchor="middle" fill="#fff" fontSize="20" fontWeight="900">
                  {tile.ch}
                </text>
              </g>
            ))}
            {[0, 1, 2, 3, 4].map((slot) => (
              <rect
                key={`wd2-${slot}`}
                x={slot * 46}
                y="50"
                width="40"
                height="42"
                rx="8"
                fill="#10b981"
                fillOpacity="0.25"
                stroke="#34d399"
                strokeWidth="2"
              />
            ))}
          </g>
        </svg>
      );

    case 'sudoku':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1e1b4b" />
          <g transform="translate(106 16)">
            <rect
              width="108"
              height="108"
              rx="12"
              fill="#312e81"
              stroke="#818cf8"
              strokeWidth="2.5"
            />
            <line x1="36" y1="0" x2="36" y2="108" stroke="#6366f1" strokeWidth="1.5" />
            <line x1="72" y1="0" x2="72" y2="108" stroke="#6366f1" strokeWidth="1.5" />
            <line x1="0" y1="36" x2="108" y2="36" stroke="#6366f1" strokeWidth="1.5" />
            <line x1="0" y1="72" x2="108" y2="72" stroke="#6366f1" strokeWidth="1.5" />
            <rect x="36" y="36" width="36" height="36" fill="#4f46e5" />
            <text x="18" y="25" textAnchor="middle" fill="#e0e7ff" fontSize="18" fontWeight="800">
              5
            </text>
            <text x="90" y="25" textAnchor="middle" fill="#e0e7ff" fontSize="18" fontWeight="800">
              3
            </text>
            <text x="54" y="61" textAnchor="middle" fill="#fef08a" fontSize="20" fontWeight="900">
              9
            </text>
            <text x="18" y="97" textAnchor="middle" fill="#e0e7ff" fontSize="18" fontWeight="800">
              7
            </text>
            <text x="90" y="97" textAnchor="middle" fill="#a5b4fc" fontSize="18" fontWeight="800">
              2
            </text>
          </g>
        </svg>
      );

    case 'nonogram':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#2e1065" />
          <g transform="translate(100 20)">
            {[
              { id: 'r0c0', x: 0, y: 0, on: false },
              { id: 'r0c1', x: 24, y: 0, on: true },
              { id: 'r0c2', x: 48, y: 0, on: false },
              { id: 'r0c3', x: 72, y: 0, on: true },
              { id: 'r0c4', x: 96, y: 0, on: false },
              { id: 'r1c0', x: 0, y: 20, on: true },
              { id: 'r1c1', x: 24, y: 20, on: true },
              { id: 'r1c2', x: 48, y: 20, on: true },
              { id: 'r1c3', x: 72, y: 20, on: true },
              { id: 'r1c4', x: 96, y: 20, on: true },
              { id: 'r2c0', x: 0, y: 40, on: true },
              { id: 'r2c1', x: 24, y: 40, on: true },
              { id: 'r2c2', x: 48, y: 40, on: true },
              { id: 'r2c3', x: 72, y: 40, on: true },
              { id: 'r2c4', x: 96, y: 40, on: true },
              { id: 'r3c0', x: 0, y: 60, on: false },
              { id: 'r3c1', x: 24, y: 60, on: true },
              { id: 'r3c2', x: 48, y: 60, on: true },
              { id: 'r3c3', x: 72, y: 60, on: true },
              { id: 'r3c4', x: 96, y: 60, on: false },
              { id: 'r4c0', x: 0, y: 80, on: false },
              { id: 'r4c1', x: 24, y: 80, on: false },
              { id: 'r4c2', x: 48, y: 80, on: true },
              { id: 'r4c3', x: 72, y: 80, on: false },
              { id: 'r4c4', x: 96, y: 80, on: false },
            ].map((cell) => (
              <rect
                key={cell.id}
                x={cell.x}
                y={cell.y}
                width="21"
                height="17"
                rx="4"
                fill={cell.on ? '#a855f7' : '#4c1d95'}
                stroke="#c084fc"
                strokeOpacity="0.4"
              />
            ))}
          </g>
        </svg>
      );

    case 'pipes':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#083344" />
          <path
            d="M24 96 H112 V42 H214 V96 H296"
            fill="none"
            stroke="#0e7490"
            strokeWidth="22"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 96 H112 V42 H214 V96 H296"
            fill="none"
            stroke="#22d3ee"
            strokeWidth="10"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="112" cy="42" r="14" fill="#06b6d4" stroke="#cffafe" strokeWidth="3" />
          <circle cx="214" cy="96" r="14" fill="#06b6d4" stroke="#cffafe" strokeWidth="3" />
        </svg>
      );

    case 'mahjong':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#064e3b" />
          <g transform="translate(92 22)">
            <rect x="6" y="6" width="58" height="78" rx="9" fill="#b45309" />
            <rect width="58" height="78" rx="9" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2" />
            <text x="29" y="52" textAnchor="middle" fill="#dc2626" fontSize="34" fontWeight="900">
              中
            </text>
          </g>
          <g transform="translate(164 30)">
            <rect x="6" y="6" width="58" height="78" rx="9" fill="#047857" />
            <rect width="58" height="78" rx="9" fill="#fef3c7" stroke="#10b981" strokeWidth="2" />
            <circle cx="29" cy="30" r="9" fill="#059669" />
            <circle cx="29" cy="54" r="9" fill="#2563eb" />
          </g>
        </svg>
      );

    case 'dungeon-cards':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1c1917" />
          <g transform="translate(56 18)">
            <rect width="60" height="98" rx="10" fill="#292524" stroke="#f97316" strokeWidth="2" />
            <circle cx="30" cy="44" r="16" fill="#fb923c" />
            <rect x="16" y="72" width="28" height="8" rx="4" fill="#ef4444" />
          </g>
          <g transform="translate(130 14)">
            <rect
              width="60"
              height="106"
              rx="10"
              fill="#431407"
              stroke="#fbbf24"
              strokeWidth="2.5"
            />
            <polygon points="30,30 46,56 30,82 14,56" fill="#fbbf24" />
          </g>
          <g transform="translate(204 18)">
            <rect width="60" height="98" rx="10" fill="#292524" stroke="#10b981" strokeWidth="2" />
            <circle cx="30" cy="52" r="15" fill="#10b981" />
            <rect x="24" y="28" width="12" height="12" rx="3" fill="#6ee7b7" />
          </g>
        </svg>
      );

    case 'suika-merge':
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <defs>
            <linearGradient id="bg-suika" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7c2d12" />
              <stop offset="100%" stopColor="#be123c" />
            </linearGradient>
          </defs>
          <rect width="320" height="140" fill="url(#bg-suika)" />
          <circle cx="176" cy="86" r="42" fill="#16a34a" stroke="#14532d" strokeWidth="4" />
          <circle cx="176" cy="86" r="33" fill="#f43f5e" />
          <circle cx="166" cy="78" r="3" fill="#1e293b" />
          <circle cx="186" cy="78" r="3" fill="#1e293b" />
          <path
            d="M170 90 Q176 96 182 90"
            stroke="#1e293b"
            strokeWidth="2.5"
            fill="none"
            strokeLinecap="round"
          />
          <circle cx="106" cy="96" r="24" fill="#fb923c" />
          <circle cx="98" cy="92" r="2.5" fill="#431407" />
          <circle cx="114" cy="92" r="2.5" fill="#431407" />
          <circle cx="242" cy="100" r="18" fill="#a855f7" />
          <circle cx="130" cy="48" r="13" fill="#ef4444" />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 320 140" className={className} aria-hidden="true">
          <rect width="320" height="140" fill="#1e293b" />
          <circle
            cx="160"
            cy="70"
            r="36"
            fill="#6366f1"
            fillOpacity="0.3"
            stroke="#818cf8"
            strokeWidth="3"
          />
        </svg>
      );
  }
}
