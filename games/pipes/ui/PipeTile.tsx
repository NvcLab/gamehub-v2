import { Lock } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { PipeShape, PipeTileState } from './pipes-engine.js';

export interface PipeTileProps {
  readonly tile: PipeTileState;
  readonly powered: boolean;
  readonly hasLeak: boolean;
  readonly inLoop: boolean;
  readonly isHighlighted: boolean;
  readonly isFocused: boolean;
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
  readonly compact: boolean;
  readonly ariaLabel: string;
  readonly onActivate: (index: number) => void;
  readonly onToggleLock: (index: number) => void;
  readonly onFocusTile: (index: number) => void;
}

/**
 * Renders the canonical base SVG paths for each pipe shape at rotation 0:
 * - end: N
 * - straight: N + S
 * - elbow: N + E
 * - tee: N + E + W
 * - cross: N + E + S + W
 */
function renderPipePaths(shape: PipeShape) {
  switch (shape) {
    case 'end':
      return <path d="M 50 0 L 50 44" />;
    case 'straight':
      return <path d="M 50 0 L 50 100" />;
    case 'elbow':
      return <path d="M 50 0 L 50 42 Q 50 50 58 50 L 100 50" />;
    case 'tee':
      return (
        <>
          <path d="M 0 50 L 100 50" />
          <path d="M 50 0 L 50 50" />
        </>
      );
    case 'cross':
      return (
        <>
          <path d="M 50 0 L 50 100" />
          <path d="M 0 50 L 100 50" />
        </>
      );
  }
}

export function PipeTile({
  tile,
  powered,
  hasLeak,
  inLoop,
  isHighlighted,
  isFocused,
  isDark,
  reducedMotion,
  compact,
  ariaLabel,
  onActivate,
  onToggleLock,
  onFocusTile,
}: PipeTileProps) {
  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    onToggleLock(tile.index);
  };

  const casingColor = isDark ? '#1e293b' : '#cbd5e1';
  const dryChannelColor = isDark ? '#475569' : '#64748b';
  const dryHighlightColor = isDark ? '#64748b' : '#94a3b8';

  const waterOuterColor = inLoop ? '#f59e0b' : '#0891b2';
  const waterCoreColor = inLoop ? '#fde68a' : '#22d3ee';
  const waterFlowColor = inLoop ? '#fffbeb' : '#cffafe';

  const tileSurfaceClass = isHighlighted
    ? 'bg-amber-400/20 ring-2 ring-amber-400 dark:bg-amber-400/15'
    : inLoop
      ? 'bg-amber-500/12 ring-1 ring-amber-500/50'
      : powered
        ? isDark
          ? 'bg-cyan-950/45 hover:bg-cyan-900/50'
          : 'bg-cyan-50/90 hover:bg-cyan-100/80'
        : isDark
          ? 'bg-slate-900/75 hover:bg-slate-800/85'
          : 'bg-slate-100/85 hover:bg-slate-200/80';

  const focusClass = isFocused
    ? 'z-10 outline-none ring-2 ring-cyan-400 ring-offset-1 ring-offset-background'
    : 'focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400';

  const lockBorderClass = tile.locked
    ? tile.pinnedByHint
      ? 'border-amber-400/60'
      : 'border-cyan-500/45'
    : isDark
      ? 'border-slate-800/90'
      : 'border-slate-300/75';

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={tile.locked}
      onClick={() => onActivate(tile.index)}
      onContextMenu={handleContextMenu}
      onFocus={() => onFocusTile(tile.index)}
      className={`group relative aspect-square w-full select-none overflow-hidden rounded-lg border transition-colors ${tileSurfaceClass} ${lockBorderClass} ${focusClass} ${
        tile.locked ? 'cursor-default' : 'cursor-pointer active:scale-[0.97]'
      }`}
    >
      {/* Rotating SVG pipe layer */}
      <svg
        viewBox="0 0 100 100"
        aria-hidden="true"
        className={`h-full w-full ${
          reducedMotion ? '' : 'transition-transform duration-150 ease-out'
        }`}
        style={{ transform: `rotate(${tile.visualTurns * 90}deg)` }}
      >
        {/* Outer pipe casing */}
        <g
          fill="none"
          stroke={casingColor}
          strokeWidth={34}
          strokeLinecap="butt"
          strokeLinejoin="round"
        >
          {renderPipePaths(tile.shape)}
        </g>

        {/* Inner pipe wall */}
        <g
          fill="none"
          stroke={powered ? waterOuterColor : dryChannelColor}
          strokeWidth={24}
          strokeLinecap="butt"
          strokeLinejoin="round"
        >
          {renderPipePaths(tile.shape)}
        </g>

        {/* Center core (glowing cyan water when powered, subtle sheen when dry) */}
        <g
          fill="none"
          stroke={powered ? waterCoreColor : dryHighlightColor}
          strokeWidth={powered ? 13 : 6}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={powered ? 0.95 : 0.45}
        >
          {renderPipePaths(tile.shape)}
        </g>

        {/* Animated water flow stream dashes when powered */}
        {powered && !reducedMotion && (
          <g
            fill="none"
            stroke={waterFlowColor}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="10 14"
            opacity={0.9}
            className="pipes-water-flow"
          >
            {renderPipePaths(tile.shape)}
          </g>
        )}

        {/* Endpoint valve cap */}
        {tile.shape === 'end' && !tile.isSource && (
          <g>
            <circle
              cx={50}
              cy={50}
              r={21}
              fill={casingColor}
              stroke={powered ? waterCoreColor : dryChannelColor}
              strokeWidth={4}
            />
            <circle
              cx={50}
              cy={50}
              r={11}
              fill={powered ? '#34d399' : isDark ? '#334155' : '#94a3b8'}
            />
            {powered && <circle cx={46} cy={46} r={3.5} fill="#ecfeff" opacity={0.85} />}
          </g>
        )}

        {/* Central Water Source turbine hub */}
        {tile.isSource && (
          <g>
            <circle cx={50} cy={50} r={26} fill="#0e7490" stroke="#67e8f9" strokeWidth={4.5} />
            <circle cx={50} cy={50} r={14} fill="#22d3ee" />
            <circle cx={50} cy={50} r={6} fill="#ecfeff" />
          </g>
        )}
      </svg>

      {/* Leak indicator dot (top-left) when active water leaks out an open port */}
      {hasLeak && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1 left-1 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] ${
            compact ? 'size-1.5' : 'size-2'
          } ${reducedMotion ? '' : 'animate-pulse'}`}
        />
      )}

      {/* Lock pin badge (top-right) */}
      {tile.locked && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0.5 right-0.5 flex items-center justify-center rounded-md ${
            tile.pinnedByHint ? 'bg-amber-500/90 text-slate-950' : 'bg-cyan-500/85 text-slate-950'
          } ${compact ? 'p-0.5' : 'p-1'}`}
        >
          <Lock className={compact ? 'size-2.5' : 'size-3'} strokeWidth={2.6} />
        </span>
      )}
    </button>
  );
}
