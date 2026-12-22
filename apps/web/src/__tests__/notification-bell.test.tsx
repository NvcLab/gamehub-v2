import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import * as apiModule from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import { useThemeStore } from '@/stores/theme-store';

describe('NotificationBell (Topbar)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
    vi.spyOn(apiModule, 'fetchHealth').mockResolvedValue({
      status: 'ok',
      postgres: 'ok',
      valkey: 'ok',
      version: '0.1.0-test',
    });
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('is hidden for guests in the Topbar', async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('app-shell-topbar')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-bell-trigger')).not.toBeInTheDocument();
  });

  it('shows unread count badge, opens notification popover, and marks individual and all notifications read', async () => {
    const user = userEvent.setup();

    vi.spyOn(apiModule, 'fetchNotifications').mockResolvedValue({
      unread_count: 2,
      items: [
        {
          id: 'notif-1',
          kind: 'achievement',
          created_at: new Date().toISOString(),
          read_at: null,
          payload: {
            achievement_id: 'snake_first_run',
            xp_reward: 100,
            tier: 1,
            locales: {
              en: {
                title: 'First bite',
                description: 'Complete your first Snake run',
              },
              ru: {
                title: 'Первый укус',
                description: 'Завершите первую игру в Змейку',
              },
            },
          },
        },
        {
          id: 'notif-2',
          kind: 'announcement',
          created_at: new Date().toISOString(),
          read_at: null,
          payload: {
            title: 'Season 1 live',
            message: 'Daily seeds now award bonus season XP',
          },
        },
      ],
    });

    const markReadSpy = vi
      .spyOn(apiModule, 'markNotificationsAsRead')
      .mockResolvedValueOnce({ marked_read: 1, unread_count: 1 })
      .mockResolvedValueOnce({ marked_read: 1, unread_count: 0 });

    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'notif-token',
      user: {
        id: 'u-notif',
        username: 'bell_player',
        displayName: 'Bell Player',
        role: 'user',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    const badge = await screen.findByTestId('notification-unread-badge');
    expect(badge).toHaveTextContent('2');

    await user.click(screen.getByTestId('notification-bell-trigger'));
    expect(await screen.findByTestId('notification-popover')).toBeInTheDocument();
    expect(screen.getByTestId('notification-item-notif-1')).toHaveTextContent('First bite');
    expect(screen.getByTestId('notification-item-notif-1')).toHaveTextContent('+100 XP');
    expect(screen.getByTestId('notification-item-notif-2')).toHaveTextContent('Season 1 live');

    // Mark single notification read
    await user.click(screen.getByTestId('notification-mark-read-notif-1'));
    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith({ ids: ['notif-1'] });
      expect(screen.getByTestId('notification-unread-badge')).toHaveTextContent('1');
    });

    // Mark all read
    await user.click(screen.getByTestId('notifications-mark-all-read'));
    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith({ all: true });
      expect(screen.queryByTestId('notification-unread-badge')).not.toBeInTheDocument();
    });
  });
});
