import type { GameHaptics, HapticPattern } from './types.js';

export interface TelegramHapticFeedback {
  impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
  notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
  selectionChanged?: () => void;
}

export interface HapticsManagerOptions {
  readonly enabled?: boolean;
  readonly getTelegramHaptics?: () => TelegramHapticFeedback | null;
  readonly vibrateFn?: ((pattern: number | number[]) => boolean) | null;
}

export const VIBRATION_PRESETS: Record<'tap' | 'success' | 'error', number | number[]> = {
  tap: 25,
  success: [30, 45, 55],
  error: [50, 40, 50, 40, 70],
};

function defaultGetTelegramHaptics(): TelegramHapticFeedback | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const win = globalThis as unknown as {
    Telegram?: { WebApp?: { HapticFeedback?: TelegramHapticFeedback } };
  };
  return win.Telegram?.WebApp?.HapticFeedback ?? null;
}

function isIosTouchDevice(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent ?? '';
  const maxTouchPoints =
    typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
}

/**
 * Safe iOS Safari 17.4+ Taptic Engine fallback using the native `<input type="checkbox" switch>`
 * control when `navigator.vibrate` is unavailable on touch iOS devices.
 */
function triggerIosSwitchTaptic(): boolean {
  if (typeof document === 'undefined' || !document.body || !isIosTouchDevice()) {
    return false;
  }
  try {
    const label = document.createElement('label');
    label.style.position = 'fixed';
    label.style.opacity = '0';
    label.style.pointerEvents = 'none';
    label.style.width = '1px';
    label.style.height = '1px';
    label.style.overflow = 'hidden';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);

    document.body.appendChild(label);
    label.click();
    label.remove();
    return true;
  } catch {
    return false;
  }
}

function defaultVibrateFn(pattern: number | number[]): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    return navigator.vibrate(pattern);
  }
  return triggerIosSwitchTaptic();
}

export class HapticsManager implements GameHaptics {
  private enabled: boolean;
  private readonly getTelegramHaptics: () => TelegramHapticFeedback | null;
  private readonly vibrateFn: ((pattern: number | number[]) => boolean) | null;

  constructor(options: HapticsManagerOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.getTelegramHaptics = options.getTelegramHaptics ?? defaultGetTelegramHaptics;
    this.vibrateFn = options.vibrateFn === undefined ? defaultVibrateFn : options.vibrateFn;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isSupported(): boolean {
    if (this.getTelegramHaptics() !== null) {
      return true;
    }
    if (this.vibrateFn !== null && this.vibrateFn !== defaultVibrateFn) {
      return true;
    }
    return (
      (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') ||
      isIosTouchDevice()
    );
  }

  public vibrate(pattern: HapticPattern): void {
    if (!this.enabled) {
      return;
    }

    const tg = this.getTelegramHaptics();
    if (tg) {
      if (pattern === 'tap') {
        tg.impactOccurred('light');
        return;
      }
      if (pattern === 'success') {
        tg.notificationOccurred('success');
        return;
      }
      if (pattern === 'error') {
        tg.notificationOccurred('error');
        return;
      }
      tg.impactOccurred('medium');
      return;
    }

    if (!this.vibrateFn) {
      return;
    }

    const resolved = typeof pattern === 'string' ? VIBRATION_PRESETS[pattern] : pattern;
    try {
      this.vibrateFn(resolved);
    } catch {
      // Silently ignore environments where vibration is disallowed.
    }
  }
}
