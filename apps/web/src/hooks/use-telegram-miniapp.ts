import { useEffect } from 'react';
import {
  getTelegramWebApp,
  isTelegramMiniApp,
  syncTelegramSafeAreaCssVars,
  type TelegramWebApp,
  type TelegramWebAppEventType,
  type TmaHapticKind,
  triggerTmaHaptic,
} from '@/lib/telegram';

export interface TelegramMiniAppRouterLike {
  readonly state: {
    readonly location: {
      readonly pathname: string;
    };
  };
  readonly history: {
    back: () => void;
    subscribe?: (cb: () => void) => () => void;
  };
  readonly subscribe?: (eventType: 'onResolved', fn: () => void) => () => void;
}

export interface UseTelegramMiniAppResult {
  readonly isMiniApp: boolean;
  readonly webApp: TelegramWebApp | null;
  readonly triggerHaptic: (kind: TmaHapticKind) => boolean;
}

const SAFE_AREA_EVENTS: readonly TelegramWebAppEventType[] = [
  'viewportChanged',
  'safeAreaChanged',
  'contentSafeAreaChanged',
];

export function useTelegramMiniApp(
  router?: TelegramMiniAppRouterLike | null,
): UseTelegramMiniAppResult {
  const isMiniApp = isTelegramMiniApp();
  const webApp = isMiniApp ? getTelegramWebApp() : null;

  useEffect(() => {
    if (!isMiniApp || !webApp) {
      return;
    }

    try {
      webApp.ready();
    } catch {
      // Ignore host errors when ready() is unavailable in stubbed environments.
    }

    try {
      webApp.expand();
    } catch {
      // Ignore host errors when expand() is unavailable.
    }

    try {
      webApp.disableVerticalSwipes?.();
    } catch {
      // Optional Bot API 7.7+ capability.
    }

    const handleSafeAreaChange = () => {
      syncTelegramSafeAreaCssVars(webApp);
    };

    handleSafeAreaChange();

    for (const eventName of SAFE_AREA_EVENTS) {
      webApp.onEvent?.(eventName, handleSafeAreaChange);
    }

    return () => {
      for (const eventName of SAFE_AREA_EVENTS) {
        webApp.offEvent?.(eventName, handleSafeAreaChange);
      }
    };
  }, [isMiniApp, webApp]);

  useEffect(() => {
    if (!isMiniApp || !webApp?.BackButton || !router) {
      return;
    }

    const backButton = webApp.BackButton;

    const syncBackButtonVisibility = () => {
      const pathname = router.state.location.pathname;
      if (pathname === '/' || pathname === '') {
        backButton.hide();
      } else {
        backButton.show();
      }
    };

    const handleBackClick = () => {
      router.history.back();
    };

    syncBackButtonVisibility();
    backButton.onClick(handleBackClick);

    const unsubscribeRouter = router.subscribe?.('onResolved', syncBackButtonVisibility);
    const unsubscribeHistory = router.history.subscribe?.(syncBackButtonVisibility);

    return () => {
      unsubscribeRouter?.();
      unsubscribeHistory?.();
      backButton.offClick(handleBackClick);
      backButton.hide();
    };
  }, [isMiniApp, webApp, router]);

  return {
    isMiniApp,
    webApp,
    triggerHaptic: (kind: TmaHapticKind) => triggerTmaHaptic(kind, webApp),
  };
}
