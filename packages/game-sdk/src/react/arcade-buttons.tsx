import { Archive, ArrowDownToLine, type LucideIcon, Pause, RotateCw, Zap } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { GameAction, GameHaptics, HapticPattern } from '../types.js';

export type ArcadeButtonPreset = 'rotate' | 'drop' | 'hold' | 'action' | 'pause';

export interface ArcadeButtonConfig {
  readonly id?: string;
  readonly preset?: ArcadeButtonPreset;
  readonly action?: GameAction;
  readonly label?: string;
  readonly ariaLabel?: string;
  readonly icon?: LucideIcon;
  readonly disabled?: boolean;
}

export interface ArcadeButtonsProps {
  readonly buttons?: readonly (ArcadeButtonPreset | ArcadeButtonConfig)[];
  readonly onAction: (action: GameAction, pressed: boolean) => void;
  readonly haptics?: Pick<GameHaptics, 'vibrate'> | null;
  readonly hapticPattern?: HapticPattern;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly ariaLabel?: string;
}

interface PresetMetadata {
  readonly action: GameAction;
  readonly label: string;
  readonly icon: LucideIcon;
}

const PRESET_CONFIG: Readonly<Record<ArcadeButtonPreset, PresetMetadata>> = {
  rotate: { action: 'rotate_cw', label: 'Rotate', icon: RotateCw },
  drop: { action: 'hard_drop', label: 'Drop', icon: ArrowDownToLine },
  hold: { action: 'hold', label: 'Hold', icon: Archive },
  action: { action: 'primary', label: 'Action', icon: Zap },
  pause: { action: 'pause', label: 'Pause', icon: Pause },
};

const DEFAULT_BUTTONS: readonly ArcadeButtonPreset[] = [
  'rotate',
  'drop',
  'hold',
  'action',
  'pause',
];

interface ResolvedArcadeButton {
  readonly id: string;
  readonly preset?: ArcadeButtonPreset;
  readonly action: GameAction;
  readonly label: string;
  readonly ariaLabel: string;
  readonly icon: LucideIcon;
  readonly disabled: boolean;
}

function resolveButtons(
  items: readonly (ArcadeButtonPreset | ArcadeButtonConfig)[],
  groupDisabled: boolean,
): ResolvedArcadeButton[] {
  return items.map((item, index) => {
    if (typeof item === 'string') {
      const meta = PRESET_CONFIG[item];
      return {
        id: `${item}-${index}`,
        preset: item,
        action: meta.action,
        label: meta.label,
        ariaLabel: meta.label,
        icon: meta.icon,
        disabled: groupDisabled,
      };
    }

    const presetMeta = item.preset ? PRESET_CONFIG[item.preset] : PRESET_CONFIG.action;
    const action = item.action ?? presetMeta.action;
    const label = item.label ?? presetMeta.label;
    return {
      id: item.id ?? `${item.preset ?? action}-${index}`,
      preset: item.preset,
      action,
      label,
      ariaLabel: item.ariaLabel ?? label,
      icon: item.icon ?? presetMeta.icon,
      disabled: groupDisabled || (item.disabled ?? false),
    };
  });
}

/**
 * Configurable tactile arcade action buttons (`rotate`, `drop`, `hold`, `action`, `pause`)
 * built with Pointer Events, `touch-action: none`, `lucide-react` icons, and accessible labels.
 */
export function ArcadeButtons({
  buttons = DEFAULT_BUTTONS,
  onAction,
  haptics = null,
  hapticPattern = 'tap',
  disabled = false,
  className,
  style,
  ariaLabel = 'Arcade action buttons',
}: ArcadeButtonsProps) {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  const activePointersRef = useRef(new Map<number, { id: string; action: GameAction }>());
  const [pressedIds, setPressedIds] = useState<ReadonlySet<string>>(() => new Set());

  const resolvedButtons = resolveButtons(buttons, disabled);

  const syncPressedIds = useCallback(() => {
    const next = new Set<string>();
    for (const entry of activePointersRef.current.values()) {
      next.add(entry.id);
    }
    setPressedIds(next);
  }, []);

  const releaseAll = useCallback(() => {
    if (activePointersRef.current.size === 0) {
      return;
    }
    const uniqueActions = new Set<GameAction>();
    for (const entry of activePointersRef.current.values()) {
      uniqueActions.add(entry.action);
    }
    activePointersRef.current.clear();
    syncPressedIds();
    for (const action of uniqueActions) {
      onActionRef.current(action, false);
    }
  }, [syncPressedIds]);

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
      const uniqueActions = new Set<GameAction>();
      for (const entry of activePointersRef.current.values()) {
        uniqueActions.add(entry.action);
      }
      activePointersRef.current.clear();
      for (const action of uniqueActions) {
        onActionRef.current(action, false);
      }
    };
  }, []);

  const handlePointerDown =
    (button: ResolvedArcadeButton) => (event: PointerEvent<HTMLButtonElement>) => {
      if (button.disabled) {
        return;
      }
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore synthetic PointerEvents without capture support.
      }

      const alreadyActive = [...activePointersRef.current.values()].some(
        (entry) => entry.action === button.action,
      );
      activePointersRef.current.set(event.pointerId, { id: button.id, action: button.action });
      syncPressedIds();
      if (!alreadyActive) {
        haptics?.vibrate(hapticPattern);
        onActionRef.current(button.action, true);
      }
    };

  const handlePointerRelease = (event: PointerEvent<HTMLButtonElement>) => {
    const entry = activePointersRef.current.get(event.pointerId);
    if (!entry) {
      return;
    }
    event.preventDefault();
    activePointersRef.current.delete(event.pointerId);
    syncPressedIds();

    const stillActive = [...activePointersRef.current.values()].some(
      (item) => item.action === entry.action,
    );
    if (!stillActive) {
      onActionRef.current(entry.action, false);
    }
  };

  return (
    <fieldset
      aria-label={ariaLabel}
      className={className}
      style={{
        border: 0,
        margin: 0,
        padding: 0,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        maxWidth: '100%',
        ...style,
      }}
    >
      {resolvedButtons.map((button) => {
        const Icon = button.icon;
        const isPressed = pressedIds.has(button.id);
        return (
          <button
            key={button.id}
            type="button"
            disabled={button.disabled}
            aria-label={button.ariaLabel}
            aria-pressed={isPressed}
            data-action={button.action}
            data-preset={button.preset}
            data-pressed={isPressed ? 'true' : 'false'}
            onPointerDown={handlePointerDown(button)}
            onPointerUp={handlePointerRelease}
            onPointerCancel={handlePointerRelease}
            onLostPointerCapture={handlePointerRelease}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              minWidth: 48,
              minHeight: 48,
              paddingInline: 12,
              borderRadius: 12,
              touchAction: 'none',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              cursor: button.disabled ? 'not-allowed' : 'pointer',
              opacity: button.disabled ? 0.5 : 1,
              transform: isPressed ? 'scale(0.95)' : 'scale(1)',
            }}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{button.label}</span>
          </button>
        );
      })}
    </fieldset>
  );
}
