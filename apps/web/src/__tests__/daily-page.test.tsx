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

describe('DailyPage (/daily)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('renders live UTC countdown, streak & freezes, active daily challenge cards, archive date navigation, and season XP leaderboard', async () => {
    const user = userEvent.setup();

    vi.spyOn(apiModule, 'fetchDailyToday').mockResolvedValue({
      date: '2026-12-22',
      resets_at_utc: '2026-12-23T00:00:00Z',
      seconds_until_reset: 3725,
      streak: {
        current_streak: 7,
        freezes_left: 2,
        completed_today: true,
        last_completed_date: '2026-12-22',
      },
      challenges: [
        {
          game_slug: 'snake',
          mode_id: 'classic',
          seed: 'daily:2026-12-22:snake:classic',
          config: {},
          total_players: 42,
          user_best_score: 1850,
          user_rank: 4,
        },
        {
          game_slug: '2048',
          mode_id: 'classic_4x4',
          seed: 'daily:2026-12-22:2048:classic_4x4',
          config: {},
          total_players: 31,
          user_best_score: null,
          user_rank: null,
        },
      ],
    });

    const archiveSpy = vi
      .spyOn(apiModule, 'fetchDailyArchive')
      .mockImplementation(async (date) => ({
        date,
        is_practice: true,
        challenges: [
          {
            game_slug: 'snake',
            mode_id: 'classic',
            seed: `daily:${date}:snake:classic`,
            config: {},
            is_practice: true,
          },
        ],
      }));

    vi.spyOn(apiModule, 'fetchSeasonLeaderboard').mockResolvedValue({
      season_id: 1,
      season_name: 'Season 1',
      total_players: 120,
      me: {
        rank: 9,
        seasonal_level: 4,
        seasonal_xp: 920,
        total_players: 120,
      },
      entries: [
        {
          rank: 1,
          user_id: 'u-top',
          username: 'arcade_king',
          display_name: 'Arcade King',
          avatar_url: null,
          eternal_level: 12,
          seasonal_level: 8,
          seasonal_xp: 2450,
          is_me: false,
        },
        {
          rank: 9,
          user_id: 'u-me',
          username: 'nova_player',
          display_name: 'Nova Player',
          avatar_url: null,
          eternal_level: 5,
          seasonal_level: 4,
          seasonal_xp: 920,
          is_me: true,
        },
      ],
    });

    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'daily-token',
      user: {
        id: 'u-me',
        username: 'nova_player',
        displayName: 'Nova Player',
        role: 'user',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/daily'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('daily-page')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('daily-utc-countdown')).toHaveTextContent('01:02:05');
      expect(screen.getByTestId('daily-streak-count')).toHaveTextContent('7d');
      expect(screen.getByTestId('daily-freezes-left')).toHaveTextContent('2');
    });

    // Today's active challenges with Play links and completion state
    const snakeCard = await screen.findByTestId('daily-challenge-card-snake');
    expect(snakeCard).toHaveAttribute('data-game-accent', 'emerald');
    expect(snakeCard).toHaveTextContent('Completed');
    expect(snakeCard).toHaveTextContent('1,850');
    expect(snakeCard).toHaveTextContent('#4 of 42');
    expect(screen.getByTestId('daily-play-snake')).toHaveAttribute(
      'href',
      '/games/snake?mode=classic&daily=true',
    );

    const tileCard = screen.getByTestId('daily-challenge-card-2048');
    expect(tileCard).toHaveAttribute('data-game-accent', 'amber');
    expect(tileCard).toHaveTextContent('Open');
    expect(tileCard).toHaveTextContent('31 players');

    // Archive date navigation (previous day loads an earlier date; next day is disabled at yesterday)
    const initialArchiveDate = screen.getByTestId('archive-selected-date').textContent;
    expect(screen.getByTestId('archive-next-day')).toBeDisabled();
    expect(await screen.findByTestId('archive-item-snake')).toBeInTheDocument();

    await user.click(screen.getByTestId('archive-prev-day'));
    await waitFor(() => {
      const nextArchiveDate = screen.getByTestId('archive-selected-date').textContent;
      expect(nextArchiveDate).not.toBe(initialArchiveDate);
      expect(archiveSpy).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByTestId('archive-next-day')).not.toBeDisabled();

    // Season Platform XP Leaderboard preview
    expect(await screen.findByTestId('season-leaderboard-me')).toHaveTextContent(
      'Your rank #9 of 120 · Lv. 4 (920 XP)',
    );
    expect(screen.getByTestId('season-row-arcade_king')).toHaveTextContent('2,450');
    expect(screen.getByTestId('season-row-nova_player')).toHaveTextContent('You');
  });
});
