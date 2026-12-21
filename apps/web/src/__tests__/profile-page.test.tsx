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
});
