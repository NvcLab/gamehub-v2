export interface TelegramSafeAreaInset {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface TelegramBackButton {
  isVisible: boolean;
  show(): void;
  hide(): void;
  onClick(callback: () => void): void;
  offClick(callback: () => void): void;
}

export type TelegramImpactStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
export type TelegramNotificationType = 'error' | 'success' | 'warning';

export interface TelegramHapticFeedback {
  impactOccurred(style: TelegramImpactStyle): void;
  notificationOccurred(type: TelegramNotificationType): void;
  selectionChanged(): void;
}

export interface TelegramWebAppUser {
  readonly id: number;
  readonly first_name: string;
  readonly last_name?: string;
  readonly username?: string;
  readonly language_code?: string;
  readonly photo_url?: string;
  readonly is_premium?: boolean;
}

export interface TelegramInitDataUnsafe {
  readonly query_id?: string;
  readonly user?: TelegramWebAppUser;
  readonly start_param?: string;
  readonly auth_date?: number;
  readonly hash?: string;
}

export interface TelegramThemeParams {
  readonly bg_color?: string;
  readonly text_color?: string;
  readonly hint_color?: string;
  readonly link_color?: string;
  readonly button_color?: string;
  readonly button_text_color?: string;
  readonly secondary_bg_color?: string;
}

export type TelegramWebAppEventType =
  | 'viewportChanged'
  | 'safeAreaChanged'
  | 'contentSafeAreaChanged'
  | 'themeChanged'
  | 'fullscreenChanged'
  | 'activated'
  | 'deactivated';

export interface TelegramWebApp {
  readonly initData: string;
  readonly initDataUnsafe?: TelegramInitDataUnsafe;
  readonly version?: string;
  readonly platform?: string;
  readonly colorScheme?: 'light' | 'dark';
  readonly themeParams?: TelegramThemeParams;
  readonly isExpanded?: boolean;
  readonly viewportHeight?: number;
  readonly viewportStableHeight?: number;
  readonly safeAreaInset?: Partial<TelegramSafeAreaInset>;
  readonly contentSafeAreaInset?: Partial<TelegramSafeAreaInset>;
  readonly BackButton?: TelegramBackButton;
  readonly HapticFeedback?: TelegramHapticFeedback;
  ready(): void;
  expand(): void;
  close?(): void;
  disableVerticalSwipes?(): void;
  enableVerticalSwipes?(): void;
  requestFullscreen?(): void;
  exitFullscreen?(): void;
  onEvent?(eventType: TelegramWebAppEventType, callback: () => void): void;
  offEvent?(eventType: TelegramWebAppEventType, callback: () => void): void;
}

export type TmaHapticKind = TelegramImpactStyle | TelegramNotificationType | 'selection';

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

function sanitizeInsetPx(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return '0px';
  }
  return `${Math.round(value)}px`;
}

export function getTelegramWebApp(win?: Window | null): TelegramWebApp | null {
  const targetWindow = win === undefined ? (typeof window !== 'undefined' ? window : null) : win;
  return targetWindow?.Telegram?.WebApp ?? null;
}

export function isTelegramMiniApp(win?: Window | null): boolean {
  const tg = getTelegramWebApp(win);
  return typeof tg?.initData === 'string' && tg.initData.trim().length > 0;
}

export function syncTelegramSafeAreaCssVars(
  tg: TelegramWebApp | null,
  target?: HTMLElement | null,
): void {
  const element =
    target === undefined
      ? typeof document !== 'undefined'
        ? document.documentElement
        : null
      : target;
  if (!element) {
    return;
  }

  element.style.setProperty('--tg-safe-top', sanitizeInsetPx(tg?.safeAreaInset?.top));
  element.style.setProperty('--tg-safe-bottom', sanitizeInsetPx(tg?.safeAreaInset?.bottom));
  element.style.setProperty(
    '--tg-content-safe-top',
    sanitizeInsetPx(tg?.contentSafeAreaInset?.top),
  );
  element.style.setProperty(
    '--tg-content-safe-bottom',
    sanitizeInsetPx(tg?.contentSafeAreaInset?.bottom),
  );
}

export function triggerTmaHaptic(kind: TmaHapticKind, tg?: TelegramWebApp | null): boolean {
  const webApp = tg === undefined ? getTelegramWebApp() : tg;
  const haptics = webApp?.HapticFeedback;
  if (!haptics) {
    return false;
  }

  try {
    if (kind === 'selection') {
      haptics.selectionChanged();
      return true;
    }
    if (kind === 'success' || kind === 'warning' || kind === 'error') {
      haptics.notificationOccurred(kind);
      return true;
    }
    haptics.impactOccurred(kind);
    return true;
  } catch {
    return false;
  }
}
