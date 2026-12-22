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

describe('ProfilePage (/profile)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('renders guest profile with local guest_id, benefits, and working Sign In CTA', async () => {
    const user = userEvent.setup();
    const adapter = createAuthAdapter({
      getTelegramWebApp: () => null,
    });
    const startLoginSpy = vi
      .spyOn(adapter, 'startOidcLogin')
      .mockResolvedValue('https://id.nvclab.com/oauth/authorize?mock=1');

    useAuthStore.getState().resetForTesting(adapter);
    await useAuthStore.getState().initialize(adapter);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/profile'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()} authAdapter={adapter}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('profile-guest-view')).toBeInTheDocument();
    expect(screen.getByTestId('guest-id-value')).toHaveTextContent(
      useAuthStore.getState().guest.id,
    );
    expect(screen.getByText(/Passkeys & 2FA/i)).toBeInTheDocument();

    await user.click(screen.getByTestId('profile-sign-in'));
    await waitFor(() => {
      expect(startLoginSpy).toHaveBeenCalledWith({ returnTo: '/profile' });
    });
  });

  it('renders authenticated OIDC profile with display name, @username, role badge, XP/streak cards, showcase, idwick account link, and sign out', async () => {
    const user = userEvent.setup();
    const adapter = createAuthAdapter({
      issuer: 'https://id.nvclab.com',
      getTelegramWebApp: () => null,
    });
    const logoutSpy = vi.spyOn(adapter, 'logout').mockResolvedValue();

    useAuthStore.getState().resetForTesting(adapter);
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'oidc-test-token',
      user: {
        id: 'usr-01',
        username: 'nova_player',
        displayName: 'Nova Player',
        role: 'admin',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/profile'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('profile-authenticated-view')).toBeInTheDocument();
    expect(screen.getByTestId('profile-display-name')).toHaveTextContent('Nova Player');
    expect(screen.getByTestId('profile-username')).toHaveTextContent('@nova_player');
    expect(screen.getByTestId('profile-avatar-initials')).toHaveTextContent('NP');
    expect(screen.getByTestId('profile-role-badge')).toHaveTextContent('Admin');

    // External idwick account management link
    const manageLink = screen.getByTestId('manage-account-link');
    expect(manageLink).toHaveAttribute('href', 'https://id.nvclab.com/account');
    expect(manageLink).toHaveAttribute('target', '_blank');
    expect(manageLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Progression, streak, and 3 achievement showcase slots
    expect(screen.getByTestId('profile-eternal-xp-card')).toHaveTextContent('0 / 250 XP');
    expect(screen.getByTestId('profile-seasonal-xp-card')).toHaveTextContent('0 / 150 XP');
    expect(screen.getByTestId('profile-streak-days')).toHaveTextContent('0');
    expect(screen.getByTestId('profile-streak-freezes')).toHaveTextContent('1');
    expect(screen.getByTestId('achievement-slot-1')).toBeInTheDocument();
    expect(screen.getByTestId('achievement-slot-2')).toBeInTheDocument();
    expect(screen.getByTestId('achievement-slot-3')).toBeInTheDocument();

    // Sign out works and transitions back to guest view
    await user.click(screen.getByTestId('profile-sign-out'));
    await waitFor(() => {
      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('profile-guest-view')).toBeInTheDocument();
    });
  });

  it('hides the Sign Out button when authenticated inside Telegram Mini App', async () => {
    const adapter = createAuthAdapter({
      issuer: 'https://id.nvclab.com',
      getTelegramWebApp: () => null,
    });
    useAuthStore.getState().resetForTesting(adapter);
    useAuthStore.setState({
      mode: 'telegram_miniapp',
      status: 'authenticated',
      accessToken: 'tma-test-token',
      user: {
        id: 'usr-tg',
        username: 'tg_runner',
        displayName: 'TG Runner',
        role: 'user',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/profile'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('profile-authenticated-view')).toBeInTheDocument();
    expect(screen.queryByTestId('profile-role-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-sign-out')).not.toBeInTheDocument();
    expect(screen.getByTestId('manage-account-link')).toHaveAttribute(
      'href',
      'https://id.nvclab.com/account',
    );
  });

  it('displays live server progression and role fetched from GET /api/v1/me', async () => {
    vi.spyOn(apiModule, 'fetchMe').mockResolvedValue({
      id: 'usr-live',
      username: 'nova_live',
      display_name: 'Nova Live',
      avatar_url: null,
      role: 'moderator',
      xp: 350,
      level: 3,
      daily_streak: 5,
      streak_freezes_left: 2,
      profile_json: {},
      chat_muted_until: null,
      leaderboard_banned: false,
      unread_notifications: 0,
      unlocks: [],
    });

    const adapter = createAuthAdapter({
      issuer: 'https://id.nvclab.com',
      getTelegramWebApp: () => null,
    });
    useAuthStore.getState().resetForTesting(adapter);
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'live-oidc-token',
      user: {
        id: 'usr-live',
        username: 'nova_live',
        displayName: 'Nova Live',
        role: 'user',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/profile'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('profile-authenticated-view')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('profile-role-badge')).toHaveTextContent('Moderator');
      expect(screen.getByTestId('profile-eternal-xp-card')).toHaveTextContent('Lv. 3');
      expect(screen.getByTestId('profile-eternal-xp-card')).toHaveTextContent('350 / 1000 XP');
      expect(screen.getByTestId('profile-streak-days')).toHaveTextContent('5');
      expect(screen.getByTestId('profile-streak-freezes')).toHaveTextContent('2');
    });
  });

  it('supports pinning achievements, equipping cosmetic unlocks, copying Player ID, and browsing/filtering achievements including masked secrets', async () => {
    const user = userEvent.setup();
    const baseProfile = {
      id: 'usr-showcase-99',
      username: 'showcase_pro',
      display_name: 'Showcase Pro',
      avatar_url: null,
      role: 'user' as const,
      xp: 1200,
      level: 5,
      daily_streak: 4,
      streak_freezes_left: 2,
      profile_json: {
        pinned_achievements: ['snake_first_run'],
        total_playtime_sec: 5400,
      },
      chat_muted_until: null,
      leaderboard_banned: false,
      unread_notifications: 0,
      unlocks: ['level_5_frame', 'level_10_title'],
    };

    vi.spyOn(apiModule, 'fetchMe').mockResolvedValue(baseProfile);
    vi.spyOn(apiModule, 'fetchAchievements').mockResolvedValue({
      total: 3,
      unlocked_count: 2,
      items: [
        {
          id: 'snake_first_run',
          game_slug: 'snake',
          icon: 'Gamepad2',
          kind: 'one_shot',
          is_secret: false,
          is_hidden: false,
          rarity_percent: 42.5,
          xp_reward: 50,
          unlocked: true,
          unlocked_at: '2026-12-20T12:00:00Z',
          progress_value: 1,
          tier_unlocked: 1,
          locales: {
            en: { title: 'First bite', description: 'Finish your first Snake game' },
            ru: { title: 'Первый укус', description: 'Завершите первую игру в Змейку' },
          },
        },
        {
          id: 'tile_master',
          game_slug: '2048',
          icon: 'Grid2x2',
          kind: 'tiered',
          is_secret: false,
          is_hidden: false,
          rarity_percent: 12.3,
          xp_reward: 150,
          unlocked: true,
          unlocked_at: '2026-12-21T12:00:00Z',
          progress_value: 2048,
          tier_unlocked: 1,
          tiers: [
            { tier: 1, target: 2048, xp_reward: 150 },
            { tier: 2, target: 4096, xp_reward: 300 },
          ],
          locales: {
            en: { title: 'Tile master', description: 'Merge high value tiles in 2048' },
            ru: { title: 'Мастер плиток', description: 'Собирайте старшие плитки в 2048' },
          },
        },
        {
          id: 'secret_void',
          game_slug: null,
          icon: 'Sparkles',
          kind: 'secret',
          is_secret: true,
          is_hidden: true,
          rarity_percent: 0.4,
          xp_reward: 500,
          unlocked: false,
          unlocked_at: null,
          progress_value: 0,
          tier_unlocked: 0,
          locales: {
            en: { title: 'Secret title', description: 'Secret description' },
            ru: { title: 'Секрет', description: 'Секретное описание' },
          },
        },
      ],
    });

    const patchSpy = vi
      .spyOn(apiModule, 'patchMeProfilePreferences')
      .mockImplementation(async (patch) => {
        const current = useAuthStore.getState().serverProfile ?? baseProfile;
        const currentJson =
          current.profile_json && typeof current.profile_json === 'object'
            ? (current.profile_json as Record<string, unknown>)
            : {};
        return {
          ...current,
          profile_json: {
            ...currentJson,
            ...patch,
          },
        };
      });

    const adapter = createAuthAdapter({
      issuer: 'https://id.nvclab.com',
      getTelegramWebApp: () => null,
    });
    useAuthStore.getState().resetForTesting(adapter);
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'showcase-token',
      serverProfile: baseProfile,
      user: {
        id: 'usr-showcase-99',
        username: 'showcase_pro',
        displayName: 'Showcase Pro',
        role: 'user',
      },
      initialized: true,
    });

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/profile'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('profile-authenticated-view')).toBeInTheDocument();
    expect(screen.getByTestId('profile-match-id')).toHaveTextContent('usr-showcase-99');
    expect(screen.getByTestId('profile-playtime')).toHaveTextContent('1h 30m');

    // Pinned achievement renders in slot 1, rarity and tiered progress render in browser, secret is masked
    await waitFor(() => {
      expect(screen.getByTestId('achievement-slot-1')).toHaveTextContent('First bite');
      expect(screen.getByTestId('achievement-rarity-tile_master')).toHaveTextContent('12.3%');
      expect(screen.getByTestId('achievement-tier-tile_master')).toHaveTextContent(
        'Tier 1 · 2048 / 4096',
      );
    });
    expect(screen.getByTestId('achievement-card-secret_void')).toHaveTextContent(
      'Hidden achievement',
    );
    expect(screen.getByTestId('achievement-card-secret_void')).not.toHaveTextContent(
      'Secret title',
    );

    // Pin second earned achievement -> persists via PATCH /api/v1/me/profile
    await user.click(screen.getByTestId('pin-achievement-tile_master'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith({
        pinned_achievements: ['snake_first_run', 'tile_master'],
      });
      expect(screen.getByTestId('achievement-slot-2')).toHaveTextContent('Tile master');
    });

    // Equip unlocked frame and badge
    await user.click(screen.getByTestId('cosmetic-frame-level_5_frame'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith({ selected_frame: 'level_5_frame' });
    });

    await user.click(screen.getByTestId('cosmetic-badge-level_10_title'));
    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith({ selected_badge: 'level_10_title' });
      expect(screen.getByTestId('profile-equipped-badge')).toHaveTextContent('Level 10 Title');
    });

    // Filter achievements to Locked -> only secret_void remains
    await user.click(screen.getByTestId('achievements-filter-locked'));
    expect(screen.getByTestId('achievement-card-secret_void')).toBeInTheDocument();
    expect(screen.queryByTestId('achievement-card-snake_first_run')).not.toBeInTheDocument();
  });

  it('renders public profile view on /u/$username', async () => {
    vi.spyOn(apiModule, 'fetchSeasonLeaderboard').mockResolvedValue({
      season_id: 1,
      season_name: 'Season 1',
      total_players: 50,
      me: null,
      entries: [
        {
          rank: 2,
          user_id: 'u-pub',
          username: 'pixel_ace',
          display_name: 'Pixel Ace',
          avatar_url: null,
          eternal_level: 9,
          seasonal_level: 6,
          seasonal_xp: 1700,
          is_me: false,
        },
      ],
    });

    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/u/pixel_ace'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    const view = await screen.findByTestId('public-profile-view');
    expect(view).toHaveTextContent('@pixel_ace');
    await waitFor(() => {
      expect(view).toHaveTextContent('Pixel Ace');
      expect(view).toHaveTextContent('Season rank #2 · Lv. 6');
    });
  });
});
