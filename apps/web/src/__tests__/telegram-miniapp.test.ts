import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import { type TelegramMiniAppRouterLike, useTelegramMiniApp } from '@/hooks/use-telegram-miniapp';
import * as apiModule from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import {
  isTelegramMiniApp,
  type TelegramWebApp,
  type TelegramWebAppEventType,
  triggerTmaHaptic,
} from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';

interface MockTelegramController {
  readonly webApp: TelegramWebApp;
  readonly emit: (event: TelegramWebAppEventType) => void;
  readonly triggerBackClick: () => void;
  readonly backButtonShow: ReturnType<typeof vi.fn>;
  readonly backButtonHide: ReturnType<typeof vi.fn>;
  readonly backButtonOnClick: ReturnType<typeof vi.fn>;
  readonly backButtonOffClick: ReturnType<typeof vi.fn>;
  readonly ready: ReturnType<typeof vi.fn>;
  readonly expand: ReturnType<typeof vi.fn>;
  readonly disableVerticalSwipes: ReturnType<typeof vi.fn>;
  readonly onEvent: ReturnType<typeof vi.fn>;
  readonly offEvent: ReturnType<typeof vi.fn>;
  readonly impactOccurred: ReturnType<typeof vi.fn>;
  readonly notificationOccurred: ReturnType<typeof vi.fn>;
  readonly selectionChanged: ReturnType<typeof vi.fn>;
  setInsets: (
    safe: { top?: number; bottom?: number },
    content: { top?: number; bottom?: number },
  ) => void;
}

function createMockTelegramWebApp(overrides: Partial<TelegramWebApp> = {}): MockTelegramController {
  const listeners = new Map<TelegramWebAppEventType, Set<() => void>>();
  let backHandler: (() => void) | null = null;

  const backButtonShow = vi.fn();
  const backButtonHide = vi.fn();
  const backButtonOnClick = vi.fn((cb: () => void) => {
    backHandler = cb;
  });
  const backButtonOffClick = vi.fn((cb: () => void) => {
    if (backHandler === cb) {
      backHandler = null;
    }
  });

  const ready = vi.fn();
  const expand = vi.fn();
  const disableVerticalSwipes = vi.fn();
  const onEvent = vi.fn((event: TelegramWebAppEventType, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
  });
  const offEvent = vi.fn((event: TelegramWebAppEventType, cb: () => void) => {
    listeners.get(event)?.delete(cb);
  });

  const impactOccurred = vi.fn();
  const notificationOccurred = vi.fn();
  const selectionChanged = vi.fn();

  let safeAreaInset = overrides.safeAreaInset ?? { top: 24, bottom: 16, left: 0, right: 0 };
  let contentSafeAreaInset = overrides.contentSafeAreaInset ?? {
    top: 44,
    bottom: 8,
    left: 0,
    right: 0,
  };

  const webApp: TelegramWebApp = {
    initData: 'query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=%7B%22id%22%3A42%7D&hash=abcdef',
    initDataUnsafe: overrides.initDataUnsafe,
    get safeAreaInset() {
      return safeAreaInset;
    },
    get contentSafeAreaInset() {
      return contentSafeAreaInset;
    },
    BackButton: {
      isVisible: false,
      show: backButtonShow,
      hide: backButtonHide,
      onClick: backButtonOnClick,
      offClick: backButtonOffClick,
    },
    HapticFeedback: {
      impactOccurred,
      notificationOccurred,
      selectionChanged,
    },
    ready,
    expand,
    disableVerticalSwipes,
    onEvent,
    offEvent,
    ...overrides,
  };

  return {
    webApp,
    emit(event) {
      for (const cb of listeners.get(event) ?? []) {
        cb();
      }
    },
    triggerBackClick() {
      backHandler?.();
    },
    backButtonShow,
    backButtonHide,
    backButtonOnClick,
    backButtonOffClick,
    ready,
    expand,
    disableVerticalSwipes,
    onEvent,
    offEvent,
    impactOccurred,
    notificationOccurred,
    selectionChanged,
    setInsets(safe, content) {
      safeAreaInset = { ...safeAreaInset, ...safe };
      contentSafeAreaInset = { ...contentSafeAreaInset, ...content };
    },
  };
}

function createMockRouter(initialPathname = '/') {
  let pathname = initialPathname;
  const resolvedListeners = new Set<() => void>();
  const back = vi.fn();

  const router: TelegramMiniAppRouterLike = {
    get state() {
      return { location: { pathname } };
    },
    history: {
      back,
    },
    subscribe: (_event, fn) => {
      resolvedListeners.add(fn);
      return () => {
        resolvedListeners.delete(fn);
      };
    },
  };

  return {
    router,
    back,
    navigateTo(nextPathname: string) {
      pathname = nextPathname;
      for (const listener of resolvedListeners) {
        listener();
      }
    },
  };
}

function MiniAppHookHarness({ router }: { readonly router: TelegramMiniAppRouterLike }) {
  const { isMiniApp, triggerHaptic } = useTelegramMiniApp(router);
  return createElement(
    'div',
    null,
    createElement('span', { 'data-testid': 'tma-flag' }, String(isMiniApp)),
    createElement('button', { type: 'button', onClick: () => triggerHaptic('light') }, 'Haptic'),
  );
}

describe('Telegram Mini App lifecycle & helpers', () => {
  beforeEach(() => {
    delete window.Telegram;
    document.documentElement.style.removeProperty('--tg-safe-top');
    document.documentElement.style.removeProperty('--tg-safe-bottom');
    document.documentElement.style.removeProperty('--tg-content-safe-top');
    document.documentElement.style.removeProperty('--tg-content-safe-bottom');
    useAuthStore.getState().resetForTesting();
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('detects Telegram Mini App only when non-empty initData is present', () => {
    expect(isTelegramMiniApp()).toBe(false);

    window.Telegram = { WebApp: createMockTelegramWebApp({ initData: '' }).webApp };
    expect(isTelegramMiniApp()).toBe(false);

    window.Telegram = { WebApp: createMockTelegramWebApp({ initData: '   ' }).webApp };
    expect(isTelegramMiniApp()).toBe(false);

    window.Telegram = { WebApp: createMockTelegramWebApp().webApp };
    expect(isTelegramMiniApp()).toBe(true);
  });

  it('is a zero-error no-op outside Telegram', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mockRouter = createMockRouter('/daily');

    const { unmount } = render(createElement(MiniAppHookHarness, { router: mockRouter.router }));
    expect(screen.getByTestId('tma-flag')).toHaveTextContent('false');
    expect(triggerTmaHaptic('light')).toBe(false);
    expect(triggerTmaHaptic('success')).toBe(false);
    expect(triggerTmaHaptic('selection')).toBe(false);

    unmount();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('initializes TMA lifecycle, syncs safe-area CSS vars, wires BackButton, and cleans up', () => {
    const tma = createMockTelegramWebApp();
    window.Telegram = { WebApp: tma.webApp };
    const mockRouter = createMockRouter('/');

    const { unmount } = render(createElement(MiniAppHookHarness, { router: mockRouter.router }));

    expect(screen.getByTestId('tma-flag')).toHaveTextContent('true');
    expect(tma.ready).toHaveBeenCalledTimes(1);
    expect(tma.expand).toHaveBeenCalledTimes(1);
    expect(tma.disableVerticalSwipes).toHaveBeenCalledTimes(1);

    // Initial safe area CSS custom properties
    expect(document.documentElement.style.getPropertyValue('--tg-safe-top')).toBe('24px');
    expect(document.documentElement.style.getPropertyValue('--tg-safe-bottom')).toBe('16px');
    expect(document.documentElement.style.getPropertyValue('--tg-content-safe-top')).toBe('44px');
    expect(document.documentElement.style.getPropertyValue('--tg-content-safe-bottom')).toBe('8px');

    // Safe area updates on Telegram events
    act(() => {
      tma.setInsets({ top: 32, bottom: 20 }, { top: 52, bottom: 12 });
      tma.emit('safeAreaChanged');
    });
    expect(document.documentElement.style.getPropertyValue('--tg-safe-top')).toBe('32px');
    expect(document.documentElement.style.getPropertyValue('--tg-safe-bottom')).toBe('20px');
    expect(document.documentElement.style.getPropertyValue('--tg-content-safe-top')).toBe('52px');
    expect(document.documentElement.style.getPropertyValue('--tg-content-safe-bottom')).toBe(
      '12px',
    );

    // BackButton hidden on root "/"
    expect(tma.backButtonHide).toHaveBeenCalledTimes(1);
    expect(tma.backButtonShow).not.toHaveBeenCalled();

    // Navigating away from "/" shows BackButton
    act(() => {
      mockRouter.navigateTo('/games/tetris');
    });
    expect(tma.backButtonShow).toHaveBeenCalledTimes(1);

    // Clicking BackButton invokes router.history.back()
    act(() => {
      tma.triggerBackClick();
    });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);

    // Returning to "/" hides BackButton again
    act(() => {
      mockRouter.navigateTo('/');
    });
    expect(tma.backButtonHide).toHaveBeenCalledTimes(2);

    // Haptics helper dispatches impact, notification, and selection
    expect(triggerTmaHaptic('heavy')).toBe(true);
    expect(tma.impactOccurred).toHaveBeenCalledWith('heavy');
    expect(triggerTmaHaptic('success')).toBe(true);
    expect(tma.notificationOccurred).toHaveBeenCalledWith('success');
    expect(triggerTmaHaptic('selection')).toBe(true);
    expect(tma.selectionChanged).toHaveBeenCalledTimes(1);

    // Cleanup removes listeners and hides BackButton
    unmount();
    expect(tma.offEvent).toHaveBeenCalledWith('viewportChanged', expect.any(Function));
    expect(tma.offEvent).toHaveBeenCalledWith('safeAreaChanged', expect.any(Function));
    expect(tma.offEvent).toHaveBeenCalledWith('contentSafeAreaChanged', expect.any(Function));
    expect(tma.backButtonOffClick).toHaveBeenCalledTimes(1);
  });

  it('redirects startapp deep link on boot inside AppShell and hides Sign In button in TMA', async () => {
    const tma = createMockTelegramWebApp({
      initDataUnsafe: {
        start_param: 'j_A7K9P2',
        user: { id: 77, first_name: 'Nora', username: 'nora_tg' },
      },
    });
    window.Telegram = { WebApp: tma.webApp };

    vi.spyOn(apiModule, 'fetchHealth').mockResolvedValue({
      status: 'ok',
      postgres: 'ok',
      valkey: 'ok',
      version: '0.1.0-test',
    });

    const mockFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            access_token: 'tma-jwt-token',
            expires_in: 3600,
            user: { id: 'usr-77', username: 'nora_tg', display_name: 'Nora', role: 'user' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const adapter = createAuthAdapter({
      fetch: mockFetch,
      getTelegramWebApp: () => tma.webApp,
    });
    useAuthStore.getState().resetForTesting(adapter);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      createElement(
        AppProviders,
        { queryClient, authAdapter: adapter },
        createElement(RouterProvider, { router }),
      ),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/join/A7K9P2');
    });

    expect(screen.queryByTestId('sign-in-button')).not.toBeInTheDocument();
  });
});
