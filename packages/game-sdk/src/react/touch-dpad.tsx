import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { GameHaptics, HapticPattern } from '../types.js';

export type DPadDirection = 'up' | 'down' | 'left' | 'right';

export interface TouchDPadProps {
  readonly onAction: (action: DPadDirection, pressed: boolean) => void;
  readonly haptics?: Pick<GameHaptics, 'vibrate'> | null;
  readonly hapticPattern?: HapticPattern;
  readonly disabled?: boolean;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly ariaLabel?: string;
  readonly labels?: Partial<Record<DPadDirection, string>>;
}

const DEFAULT_LABELS: Readonly<Record<DPadDirection, string>> = {
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
};

const CELL_SIZES: Readonly<Record<'sm' | 'md' | 'lg', number>> = {
  sm: 44,
  md: 52,
  lg: 60,
};

const DIRECTION_ICONS = {
  up: ChevronUp,
  down: ChevronDown,
  left: ChevronLeft,
  right: ChevronRight,
} as const;

const GRID_POSITIONS: Readonly<Record<DPadDirection, { gridColumn: number; gridRow: number }>> = {
  up: { gridColumn: 2, gridRow: 1 },
  left: { gridColumn: 1, gridRow: 2 },
  right: { gridColumn: 3, gridRow: 2 },
  down: { gridColumn: 2, gridRow: 3 },
};

const DIRECTIONS: readonly DPadDirection[] = ['up', 'left', 'right', 'down'];

/**
 * Responsive 4-way arcade touch D-Pad using Pointer Events (zero 300ms tap delay, `touch-action: none`).
 */
export function TouchDPad({
  onAction,
  haptics = null,
  hapticPattern = 'tap',
  disabled = false,
  size = 'md',
  className,
  style,
  ariaLabel = 'Directional pad',
  labels,
}: TouchDPadProps) {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  const activePointersRef = useRef(new Map<number, DPadDirection>());
  const [pressedDirs, setPressedDirs] = useState<Readonly<Record<DPadDirection, boolean>>>({
    up: false,
    down: false,
    left: false,
    right: false,
  });

  const syncPressedState = useCallback(() => {
    const activeSet = new Set(activePointersRef.current.values());
    setPressedDirs({
      up: activeSet.has('up'),
      down: activeSet.has('down'),
      left: activeSet.has('left'),
      right: activeSet.has('right'),
    });
  }, []);

  const releaseAll = useCallback(() => {
    if (activePointersRef.current.size === 0) {
      return;
    }
    const uniqueActive = new Set(activePointersRef.current.values());
    activePointersRef.current.clear();
    syncPressedState();
    for (const dir of uniqueActive) {
      onActionRef.current(dir, false);
    }
  }, [syncPressedState]);

  useEffect(() => {
    if (disabled) {
      releaseAll();
    }
  }, [disabled, releaseAll]);

  useEffect(() => {
    return () => {
      if (activePointersRef.current.size === 0) {
        return;
      }
      const uniqueActive = new Set(activePointersRef.current.values());
      activePointersRef.current.clear();
      for (const dir of uniqueActive) {
        onActionRef.current(dir, false);
      }
    };
  }, []);

  const handlePointerDown =
    (direction: DPadDirection) => (event: PointerEvent<HTMLButtonElement>) => {
      if (disabled) {
        return;
      }
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic PointerEvents without active pointer capture support.
      }

      const alreadyPressed = [...activePointersRef.current.values()].includes(direction);
      activePointersRef.current.set(event.pointerId, direction);
      if (!alreadyPressed) {
        syncPressedState();
        haptics?.vibrate(hapticPattern);
        onActionRef.current(direction, true);
      }
    };

  const handlePointerRelease = (event: PointerEvent<HTMLButtonElement>) => {
    const direction = activePointersRef.current.get(event.pointerId);
    if (!direction) {
      return;
    }
    event.preventDefault();
    activePointersRef.current.delete(event.pointerId);
    const stillPressed = [...activePointersRef.current.values()].includes(direction);
    if (!stillPressed) {
      syncPressedState();
      onActionRef.current(direction, false);
    }
  };

  const cellPx = CELL_SIZES[size];

  return (
    <fieldset
      aria-label={ariaLabel}
      className={className}
      style={{
        border: 0,
        margin: 0,
        padding: 0,
        display: 'grid',
        gridTemplateColumns: `repeat(3, ${cellPx}px)`,
        gridTemplateRows: `repeat(3, ${cellPx}px)`,
        gap: 6,
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        width: 'fit-content',
        maxWidth: '100%',
        ...style,
      }}
    >
      {DIRECTIONS.map((direction) => {
        const Icon = DIRECTION_ICONS[direction];
        const isPressed = pressedDirs[direction];
        const position = GRID_POSITIONS[direction];
        const label = labels?.[direction] ?? DEFAULT_LABELS[direction];

        return (
          <button
            key={direction}
            type="button"
            disabled={disabled}
            aria-label={label}
            aria-pressed={isPressed}
            data-action={direction}
            data-pressed={isPressed ? 'true' : 'false'}
            onPointerDown={handlePointerDown(direction)}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
            onLostPointerCapture={handlePointerRelease}
            style={{
              gridColumn: position.gridColumn,
              gridRow: position.gridRow,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 44,
              minHeight: 44,
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              borderRadius: 12,
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled ? 0.5 : 1,
              transform: isPressed ? 'scale(0.94)' : 'scale(1)',
            }}
          >
            <Icon size={20} aria-hidden="true" />
          </button>
        );
      })}
    </fieldset>
  );
}
