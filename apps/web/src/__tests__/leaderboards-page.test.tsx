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
import { DEFAULT_USER_PREFERENCES, usePreferencesStore } from '@/stores/preferences-store';
import { useThemeStore } from '@/stores/theme-store';

describe('LeaderboardsPage (/leaderboards)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
    vi.spyOn(apiModule, 'fetchGamesCatalog').mockRejectedValue(new Error('offline'));
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('adapts column headers dynamically across Score (desc), Best Time (asc), and Glicko-2 Rating modes, and passes filter params', async () => {
    const user = userEvent.setup();
    const fetchLbSpy = vi
      .spyOn(apiModule, 'fetchLeaderboard')
      .mockImplementation(async (slug, mode, params) => ({
        slug,
        mode,
        scope: params.scope,
        device: params.device,
        period: params.period,
        total_players: 120,
        entries: [
          {
            rank: 1,
            user_id: 'usr-1',
            username: 'speedster',
            display_name: 'Speedster',
            score: mode === 'sprint' ? 42_350 : 18_400,
            rating: mode === 'classic_3x3' ? 1742 : null,
            rating_rd: mode === 'classic_3x3' ? 45 : null,
            device: 'desktop',
          },
        ],
      }));

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/leaderboards'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('leaderboards-page')).toBeInTheDocument();

    // Default: Snake -> Classic (points, desc)
    await waitFor(() => {
      expect(screen.getByTestId('lb-score-column-header')).toHaveTextContent('Score');
    });
    expect(screen.getByTestId('lb-sort-direction')).toHaveTextContent('Highest first');
    expect(screen.getByTestId('lb-row-1')).toHaveTextContent('Speedster');

    // Switch to Tetris -> 40-Line Sprint (time_ms, asc)
    await user.selectOptions(screen.getByTestId('leaderboard-game-select'), 'tetris');
    await user.selectOptions(screen.getByTestId('leaderboard-mode-select'), 'sprint');

    await waitFor(() => {
      expect(screen.getByTestId('lb-score-column-header')).toHaveTextContent('Best time');
    });
    expect(screen.getByTestId('lb-sort-direction')).toHaveTextContent('Fastest first');
    expect(screen.getByTestId('lb-row-1')).toHaveTextContent('00:42.35');

    // Switch to Tic-Tac-Toe / Gomoku -> Gomoku Ranked (glicko2_1v1)
    await user.selectOptions(screen.getByTestId('leaderboard-game-select'), 'tic-tac-toe');
    await waitFor(() => {
      expect(screen.getByTestId('lb-score-column-header')).toHaveTextContent('Glicko-2 rating');
    });
    expect(screen.getByTestId('lb-row-1')).toHaveTextContent('1742 ±45');

    // Filter by Device=mobile and Period=weekly
    await user.selectOptions(screen.getByTestId('leaderboard-device-select'), 'mobile');
    await user.selectOptions(screen.getByTestId('leaderboard-period-select'), 'weekly');

    await waitFor(() => {
      expect(fetchLbSpy).toHaveBeenLastCalledWith(
        'tic-tac-toe',
        'classic_3x3',
        expect.objectContaining({
          scope: 'all',
          device: 'mobile',
          period: 'weekly',
        }),
        expect.any(AbortSignal),
      );
    });
  });

  it('shows a guest sign-in prompt when selecting friends or around_me scopes as a guest, and loads them when authenticated', async () => {
    const user = userEvent.setup();
    const fetchLbSpy = vi
      .spyOn(apiModule, 'fetchLeaderboard')
      .mockImplementation(async (slug, mode, params) => ({
        slug,
        mode,
        scope: params.scope,
        device: params.device,
        period: params.period,
        total_players: 5,
        current_user_rank: 2,
        entries: [
          {
            rank: 2,
            user_id: 'usr-me',
            username: 'nova',
            display_name: 'Nova',
            score: 8800,
            is_current_user: true,
          },
        ],
      }));

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/leaderboards'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('lb-table')).toBeInTheDocument();
    const callsBeforeGuestScope = fetchLbSpy.mock.calls.length;

    // Guest selecting Friends -> shows sign-in prompt and does not query backend
    await user.selectOptions(screen.getByTestId('leaderboard-scope-select'), 'friends');
    expect(screen.getByTestId('lb-guest-prompt')).toBeInTheDocument();
    expect(screen.getByTestId('lb-guest-signin-cta')).toBeInTheDocument();
    expect(fetchLbSpy.mock.calls.length).toBe(callsBeforeGuestScope);

    // Guest selecting Around Me -> also shows sign-in prompt
    await user.selectOptions(screen.getByTestId('leaderboard-scope-select'), 'around_me');
    expect(screen.getByTestId('lb-guest-prompt')).toBeInTheDocument();
    expect(fetchLbSpy.mock.calls.length).toBe(callsBeforeGuestScope);

    // Switch to authenticated -> around_me query executes and renders current user row
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'oidc-lb-token',
      user: {
        id: 'usr-me',
        username: 'nova',
        displayName: 'Nova',
        role: 'user',
      },
      initialized: true,
    });

    await waitFor(() => {
      expect(screen.queryByTestId('lb-guest-prompt')).not.toBeInTheDocument();
      expect(screen.getByTestId('lb-row-2')).toHaveTextContent('Nova');
      expect(screen.getByTestId('lb-row-2')).toHaveTextContent('You');
    });
    expect(fetchLbSpy).toHaveBeenLastCalledWith(
      'snake',
      'classic',
      expect.objectContaining({ scope: 'around_me' }),
      expect.any(AbortSignal),
    );
  });
});
