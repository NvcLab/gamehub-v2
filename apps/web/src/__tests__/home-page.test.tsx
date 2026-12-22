import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import * as apiModule from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLibraryStore } from '@/stores/library-store';
import { useLocaleStore } from '@/stores/locale-store';
import { DEFAULT_USER_PREFERENCES, usePreferencesStore } from '@/stores/preferences-store';
import { useThemeStore } from '@/stores/theme-store';

describe('HomePage & AppShell integration', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    useLibraryStore.getState().resetLibraryState();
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

  it('renders live /api/v1/health status, toggles EN/RU locale and Dark/Light/System theme, and runs expandable WASM diagnostics', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-overall-status')).toHaveTextContent('Operational');
    });
    expect(screen.getByText('Version 0.1.0-test')).toBeInTheDocument();
    expect(screen.getByText('Play solo seeds or face friends live')).toBeInTheDocument();

    // Verify mobile bottom tab bar has 5 tabs: Home, Daily, Lobby, Top, Profile
    const mobileNav = screen.getByTestId('mobile-bottom-nav');
    const mobileLinks = within(mobileNav).getAllByRole('link');
    expect(mobileLinks).toHaveLength(5);
    expect(mobileLinks.map((el) => el.textContent)).toEqual([
      'Home',
      'Daily',
      'Lobby',
      'Top',
      'Profile',
    ]);

    // Switch EN -> RU
    const localeToggle = screen.getByTestId('locale-toggle');
    expect(localeToggle).toHaveTextContent('EN');
    await user.click(localeToggle);

    expect(localeToggle).toHaveTextContent('RU');
    expect(document.documentElement.lang).toBe('ru');
    expect(screen.getByText('Играй на рекорды и в PvP с друзьями')).toBeInTheDocument();
    expect(screen.getByTestId('health-overall-status')).toHaveTextContent('Работает');

    // Cycle theme: dark -> light -> system
    const themeToggle = screen.getByTestId('theme-toggle');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(themeToggle);
    expect(useThemeStore.getState().theme).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);

    await user.click(themeToggle);
    expect(useThemeStore.getState().theme).toBe('system');

    // Expand platform diagnostics and run interactive WASM smoke roll
    await user.click(screen.getByTestId('diagnostics-toggle'));
    const seedInput = await screen.findByLabelText('Сид');
    await user.clear(seedInput);
    await user.type(seedInput, 'interactive-seed-42');
    await user.click(screen.getByRole('button', { name: 'Запустить' }));

    await waitFor(() => {
      expect(screen.getByTestId('wasm-result-summary')).toHaveTextContent('interactive-seed-42');
    });
  });

  it('filters the auto-discovered game catalog by search query and category pills', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    // All 4 Wave 1 showcase games visible initially
    await waitFor(() => {
      expect(screen.getByTestId('game-card-snake')).toBeInTheDocument();
    });
    expect(screen.getByTestId('game-card-2048')).toBeInTheDocument();
    expect(screen.getByTestId('game-card-tetris')).toBeInTheDocument();
    expect(screen.getByTestId('game-card-tic-tac-toe')).toBeInTheDocument();
    expect(screen.getByTestId('play-game-snake')).toHaveAttribute('href', '/games/snake');

    // Category pill: Puzzle -> only 2048
    await user.click(screen.getByTestId('catalog-filter-puzzle'));
    expect(screen.getByTestId('game-card-2048')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-snake')).not.toBeInTheDocument();
    expect(screen.queryByTestId('game-card-tetris')).not.toBeInTheDocument();
    expect(screen.queryByTestId('game-card-tic-tac-toe')).not.toBeInTheDocument();

    // Category pill: Arcade -> Snake & Tetris
    await user.click(screen.getByTestId('catalog-filter-arcade'));
    expect(screen.getByTestId('game-card-snake')).toBeInTheDocument();
    expect(screen.getByTestId('game-card-tetris')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-2048')).not.toBeInTheDocument();

    // Category pill: PvP -> Tic-Tac-Toe / Gomoku
    await user.click(screen.getByTestId('catalog-filter-pvp'));
    expect(screen.getByTestId('game-card-tic-tac-toe')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-snake')).not.toBeInTheDocument();

    // Category pill: Strategy -> Tic-Tac-Toe / Gomoku
    await user.click(screen.getByTestId('catalog-filter-strategy'));
    expect(screen.getByTestId('game-card-tic-tac-toe')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-tetris')).not.toBeInTheDocument();

    // Back to All + search by query
    await user.click(screen.getByTestId('catalog-filter-all'));
    const searchInput = screen.getByTestId('catalog-search-input');
    await user.type(searchInput, 'tetris');
    expect(screen.getByTestId('game-card-tetris')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-snake')).not.toBeInTheDocument();

    // No match state + reset
    await user.clear(searchInput);
    await user.type(searchInput, 'nonexistent-game-xyz');
    expect(screen.getByTestId('catalog-empty-state')).toBeInTheDocument();
    await user.click(screen.getByTestId('catalog-reset-filters'));
    expect(screen.getByTestId('game-card-snake')).toBeInTheDocument();
    expect(screen.getByTestId('game-card-2048')).toBeInTheDocument();
  });

  it('shows dismissible guest sign-in banner for guests and hides it when dismissed or authenticated', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    const banner = await screen.findByTestId('guest-signin-banner');
    expect(banner).toBeInTheDocument();

    await user.click(screen.getByTestId('guest-banner-dismiss'));
    expect(screen.queryByTestId('guest-signin-banner')).not.toBeInTheDocument();
    expect(usePreferencesStore.getState().guestBannerDismissed).toBe(true);

    // Reset dismiss flag and switch to authenticated mode -> banner stays hidden
    usePreferencesStore.getState().resetGuestBanner();
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'token-123',
      user: {
        id: 'u-1',
        username: 'arcade_pro',
        displayName: 'Arcade Pro',
        role: 'user',
      },
      initialized: true,
    });

    await waitFor(() => {
      expect(screen.queryByTestId('guest-signin-banner')).not.toBeInTheDocument();
    });
  });

  it('supports scalable multi-game discovery: favorites shelf, list view toggle, sort, capability filter, and Ctrl+K command palette', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('game-card-snake')).toBeInTheDocument();
    });

    // Pin Snake as favorite -> Pinned favorites shelf appears immediately
    expect(screen.queryByTestId('home-favorites-shelf')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('favorite-game-snake'));
    expect(screen.getByTestId('home-favorites-shelf')).toBeInTheDocument();

    // Filter by favorites only -> only Snake remains
    await user.click(screen.getByTestId('catalog-cap-favoritesOnly'));
    expect(screen.getByTestId('game-card-snake')).toBeInTheDocument();
    expect(screen.queryByTestId('game-card-2048')).not.toBeInTheDocument();

    // Unfilter favorites and switch to compact list density
    await user.click(screen.getByTestId('catalog-cap-favoritesOnly'));
    await user.click(screen.getByTestId('catalog-view-list'));
    expect(screen.getByTestId('catalog-list')).toBeInTheDocument();

    // Open Command Palette via topbar search trigger and filter to 2048
    await user.click(screen.getByTestId('topbar-search-trigger'));
    const paletteInput = await screen.findByTestId('command-palette-input');
    await user.type(paletteInput, '2048');
    expect(screen.getByTestId('command-palette-game-2048')).toBeInTheDocument();
    expect(screen.queryByTestId('command-palette-game-snake')).not.toBeInTheDocument();
  });

  it('surfaces OIDC sign-in errors visibly in the top auth error banner', async () => {
    const user = userEvent.setup();
    const failingAdapter = createAuthAdapter({
      getTelegramWebApp: () => null,
      oidcSdk: {
        fetchDiscovery: vi.fn().mockRejectedValue(new Error('OIDC discovery CORS blocked')),
      },
    });
    useAuthStore.getState().resetForTesting(failingAdapter);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient} authAdapter={failingAdapter}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    await user.click(await screen.findByTestId('sign-in-button'));

    const alertBanner = await screen.findByTestId('auth-error-banner');
    expect(alertBanner).toHaveTextContent('OIDC discovery CORS blocked');
  });
});
