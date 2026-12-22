import {
  type GameComponentProps,
  type GameSDK,
  MemorySaveStore,
  type SaveCloudAdapter,
  SaveManager,
} from '@gamehub/game-sdk';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import { GamePlayerPage, type GamePlayerPageProps } from '@/features/player/game-player-page';
import * as apiModule from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import type { TelegramWebApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import { DEFAULT_USER_PREFERENCES, usePreferencesStore } from '@/stores/preferences-store';
import { useThemeStore } from '@/stores/theme-store';

let activeTestSdk: GameSDK | null = null;
let activeTestPauseSpy: ((paused: boolean) => void) | null = null;
let activeTestRestartSpy: (() => void) | null = null;

function FakeSdkGame({ sdk }: GameComponentProps) {
  useEffect(() => {
    activeTestSdk = sdk;
    sdk.hud.setScore(9500);
    sdk.hud.setMetrics([
      { label: 'Lines', value: 42 },
      { label: 'Level', value: 7 },
    ]);
    const unsubPause = sdk.hud.onPauseChange((paused) => {
      activeTestPauseSpy?.(paused);
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      activeTestRestartSpy?.();
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk]);

  return <div data-testid="fake-game-canvas">Active Canvas ({sdk.modeId})</div>;
}

function renderPlayerPageInRouter(props: GamePlayerPageProps) {
  const rootRoute = createRootRoute({
    component: () => <GamePlayerPage {...props} />,
  });
  const testRouter = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [`/games/${props.slug}`] }),
  });

  return render(
    <AppProviders queryClient={createAppQueryClient()}>
      <RouterProvider router={testRouter} />
    </AppProviders>,
  );
}

describe('GamePlayerPage (/games/$slug)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
    vi.spyOn(apiModule, 'fetchGamesCatalog').mockResolvedValue({ games: [] });
    vi.spyOn(apiModule, 'fetchLeaderboard').mockResolvedValue({
      slug: 'tetris',
      mode: 'marathon',
      scope: 'all',
      device: 'all',
      period: 'all_time',
      total_players: 2,
      entries: [
        {
          rank: 1,
          user_id: 'u1',
          username: 'alex',
          display_name: 'Alex',
          score: 12400,
          device: 'desktop',
        },
      ],
    });
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('hides the main AppShell topbar & mobile bottom nav on /games/$slug and switches mode via Drawer', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(
      createMemoryHistory({ initialEntries: ['/games/tetris?mode=marathon&challenge=run-42'] }),
    );
    vi.spyOn(apiModule, 'fetchChallengeRun').mockResolvedValue({
      runId: 'run-42',
      seed: 'seed-xyz',
      targetScore: 4200,
      challengerName: 'Alex',
      modeId: 'marathon',
    });

    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('game-player-page')).toBeInTheDocument();
    expect(screen.getByTestId('app-shell-immersive')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell-topbar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-bottom-nav')).not.toBeInTheDocument();

    // Thin 44px HUD bar with game title, active mode, and coming soon preview fallback
    expect(screen.getByTestId('player-hud-bar')).toHaveClass('h-[44px]');
    expect(screen.getByTestId('hud-game-title')).toHaveTextContent('Tetris');
    expect(screen.getByTestId('hud-mode-badge')).toHaveTextContent('Marathon');
    expect(await screen.findByTestId('player-coming-soon')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('hud-challenge-badge')).toHaveTextContent('Target: 4,200 by Alex');
    });

    // Open Drawer and switch mode to sprint_40 -> updates route search ?mode=sprint_40
    await user.click(screen.getByTestId('hud-drawer-button'));
    expect(screen.getByTestId('player-drawer')).toBeInTheDocument();

    await user.click(screen.getByTestId('drawer-mode-sprint_40'));
    await waitFor(() => {
      expect(screen.getByTestId('hud-mode-badge')).toHaveTextContent('40-Line Sprint');
      expect(router.state.location.searchStr).toContain('mode=sprint_40');
    });

    // Collapse & expand HUD
    await user.click(screen.getByTestId('hud-collapse-button'));
    expect(screen.getByTestId('player-hud-collapsed')).toBeInTheDocument();
    await user.click(screen.getByTestId('hud-expand-button'));
    expect(screen.getByTestId('player-hud-bar')).toBeInTheDocument();
  });

  it('wires GameSDK HUD stats, Pause/Restart overlays, Summary with Challenge on Same Seed, and KeyF Fullscreen shortcut', async () => {
    const user = userEvent.setup();
    activeTestSdk = null;
    const onPauseSpy = vi.fn();
    const onRestartSpy = vi.fn();
    activeTestPauseSpy = onPauseSpy;
    activeTestRestartSpy = onRestartSpy;

    const requestFullscreenMock = vi.fn().mockResolvedValue(undefined);
    const originalRequestFs = HTMLElement.prototype.requestFullscreen;
    HTMLElement.prototype.requestFullscreen = requestFullscreenMock;

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    try {
      renderPlayerPageInRouter({
        slug: 'tetris',
        mode: 'marathon',
        loadGameModule: async () => ({ default: FakeSdkGame }),
      });

      expect(await screen.findByTestId('fake-game-canvas')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('hud-score-pill')).toHaveTextContent('9,500');
      });
      expect(screen.getByTestId('hud-metric-lines')).toHaveTextContent('Lines:42');
      expect(screen.getByTestId('hud-metric-level')).toHaveTextContent('Level:7');

      // KeyF triggers Fullscreen via InputManager
      fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
      await waitFor(() => {
        expect(requestFullscreenMock).toHaveBeenCalledTimes(1);
      });

      // Escape opens Pause overlay and notifies sdk.hud.onPauseChange(true)
      fireEvent.keyDown(window, { code: 'Escape', key: 'Escape' });
      expect(await screen.findByTestId('player-pause-overlay')).toBeInTheDocument();
      expect(onPauseSpy).toHaveBeenCalledWith(true);

      // Quick toggles inside Pause overlay
      await user.click(screen.getByTestId('pause-sound-toggle'));
      expect(usePreferencesStore.getState().audioMuted).toBe(true);
      await user.click(screen.getByTestId('pause-haptics-toggle'));
      expect(usePreferencesStore.getState().hapticsEnabled).toBe(false);

      // Resume closes Pause overlay
      await user.click(screen.getByTestId('pause-resume-button'));
      expect(screen.queryByTestId('player-pause-overlay')).not.toBeInTheDocument();
      expect(onPauseSpy).toHaveBeenLastCalledWith(false);

      // Game triggers Summary overlay
      act(() => {
        activeTestSdk?.hud.showSummary({
          score: 12450,
          isNewBest: true,
          rank: 14,
          totalPlayers: 320,
          xpGained: 65,
          runId: 'run-seed-99',
          unlockedAchievements: [
            { id: 'tetris_master', xpReward: 40, icon: 'Trophy', title: 'Tetris Master' },
          ],
        });
      });

      expect(await screen.findByTestId('player-summary-overlay')).toBeInTheDocument();
      expect(screen.getByTestId('summary-new-best')).toBeInTheDocument();
      expect(screen.getByTestId('summary-score-value')).toHaveTextContent('12,450');
      expect(screen.getByTestId('summary-rank-value')).toHaveTextContent('#14 of 320');
      expect(screen.getByTestId('summary-xp-badge')).toHaveTextContent('+65 XP');
      expect(screen.getByTestId('summary-achievements')).toHaveTextContent('Tetris Master');

      // Challenge on Same Seed copies Dual-Launch URL
      await user.click(screen.getByTestId('summary-challenge-seed'));
      expect(screen.getByTestId('summary-challenge-url')).toHaveTextContent(
        '/games/tetris?challenge=run-seed-99',
      );
      expect(writeTextMock).toHaveBeenCalledWith(
        expect.stringContaining('/games/tetris?challenge=run-seed-99'),
      );

      // Play Again triggers sdk.hud.onRestart and closes Summary
      await user.click(screen.getByTestId('summary-play-again'));
      expect(screen.queryByTestId('player-summary-overlay')).not.toBeInTheDocument();
      expect(onRestartSpy).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.requestFullscreen = originalRequestFs;
    }
  });

  it('shows 409 Save Conflict modal on SaveManager conflict and resolves both Keep Local (use_local) and Load Server (use_server)', async () => {
    const user = userEvent.setup();

    const makeConflictManager = () => {
      const putSpy = vi.fn(
        async (
          _slug: string,
          req: {
            readonly schemaVersion: number;
            readonly expectedRevision: number;
            readonly deviceLabel: string;
            readonly data: unknown;
            readonly force?: boolean;
          },
        ) => {
          if (!req.force) {
            return {
              status: 'conflict' as const,
              remote: {
                schemaVersion: 1,
                revision: 7,
                deviceLabel: 'iPhone Safari',
                updatedAt: '2026-12-21T16:10:00Z',
                data: { board: [2048] },
              },
            };
          }
          return {
            status: 'ok' as const,
            revision: 8,
            updatedAt: '2026-12-21T16:12:00Z',
          };
        },
      );

      const cloud: SaveCloudAdapter = {
        get: vi.fn().mockResolvedValue(null),
        put: putSpy as unknown as SaveCloudAdapter['put'],
        delete: vi.fn().mockResolvedValue(undefined),
      };

      const manager = new SaveManager({
        slug: '2048',
        userId: 'usr-1',
        deviceLabel: 'Linux Firefox',
        localStore: new MemorySaveStore(),
        cloud,
      });

      return { manager, putSpy };
    };

    // 1. Test Keep Local (use_local)
    const first = makeConflictManager();
    const { unmount } = renderPlayerPageInRouter({
      slug: '2048',
      mode: 'classic_4x4',
      savesOverride: first.manager,
      loadGameModule: async () => null,
    });

    expect(await screen.findByTestId('game-player-page')).toBeInTheDocument();

    await act(async () => {
      first.manager.save({ board: [1024] }, 1);
      await first.manager.flushNow();
    });

    expect(await screen.findByTestId('player-conflict-modal')).toBeInTheDocument();
    expect(screen.getByTestId('conflict-local-card')).toHaveTextContent('Linux Firefox');
    expect(screen.getByTestId('conflict-server-card')).toHaveTextContent('iPhone Safari');
    expect(screen.getByTestId('conflict-server-card')).toHaveTextContent('Revision v7');

    await user.click(screen.getByTestId('conflict-keep-local'));
    await waitFor(() => {
      expect(screen.queryByTestId('player-conflict-modal')).not.toBeInTheDocument();
    });
    expect(first.putSpy).toHaveBeenLastCalledWith(
      '2048',
      expect.objectContaining({ force: true, expectedRevision: 7 }),
    );
    unmount();

    // 2. Test Load Server (use_server)
    const second = makeConflictManager();
    renderPlayerPageInRouter({
      slug: '2048',
      mode: 'classic_4x4',
      savesOverride: second.manager,
      loadGameModule: async () => null,
    });

    expect(await screen.findByTestId('game-player-page')).toBeInTheDocument();

    await act(async () => {
      second.manager.save({ board: [512] }, 1);
      await second.manager.flushNow();
    });

    expect(await screen.findByTestId('player-conflict-modal')).toBeInTheDocument();
    await user.click(screen.getByTestId('conflict-load-server'));
    await waitFor(() => {
      expect(screen.queryByTestId('player-conflict-modal')).not.toBeInTheDocument();
    });
    const loaded = await second.manager.load<{ board: number[] }>(1);
    expect(loaded?.data).toEqual({ board: [2048] });
  });

  it('invokes Telegram Mini App fullscreen & swipe-lock lifecycle on mount and restores on unmount', async () => {
    const disableVerticalSwipes = vi.fn();
    const enableVerticalSwipes = vi.fn();
    const requestFullscreen = vi.fn();
    const exitFullscreen = vi.fn();

    const mockTg: TelegramWebApp = {
      initData: 'user=%7B%22id%22%3A1%7D&hash=abc',
      ready: vi.fn(),
      expand: vi.fn(),
      disableVerticalSwipes,
      enableVerticalSwipes,
      requestFullscreen,
      exitFullscreen,
    };
    window.Telegram = { WebApp: mockTg };

    const { unmount } = renderPlayerPageInRouter({
      slug: 'snake',
      loadGameModule: async () => null,
    });

    expect(await screen.findByTestId('game-player-page')).toBeInTheDocument();
    expect(disableVerticalSwipes).toHaveBeenCalled();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    unmount();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(enableVerticalSwipes).toHaveBeenCalledTimes(1);
  });
});
