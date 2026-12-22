import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import * as apiModule from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import {
  buildProfilePreferencesPatch,
  DEFAULT_USER_PREFERENCES,
  usePreferencesStore,
} from '@/stores/preferences-store';
import { useThemeStore } from '@/stores/theme-store';

describe('SettingsPage (/settings)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    document.documentElement.removeAttribute('data-high-contrast');
    document.documentElement.removeAttribute('data-colorblind-palette');
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates theme, language, master & SFX audio, haptics, accessibility (high-contrast & colorblind), favorites, privacy, and resets cleanly', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/settings'] }));

    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('settings-idwick-profile-link')).toHaveAttribute(
      'href',
      'https://id.nvclab.com/profile',
    );

    // Theme: dark -> light -> system
    await user.click(screen.getByTestId('settings-theme-light'));
    expect(useThemeStore.getState().theme).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);

    await user.click(screen.getByTestId('settings-theme-system'));
    expect(useThemeStore.getState().theme).toBe('system');

    // Language: EN -> RU
    await user.click(screen.getByTestId('settings-locale-ru'));
    expect(useLocaleStore.getState().locale).toBe('ru');
    expect(document.documentElement.lang).toBe('ru');
    expect(screen.getByRole('heading', { name: 'Настройки' })).toBeInTheDocument();

    // Master & SFX volume sliders
    const volumeSlider = screen.getByTestId('settings-audio-volume');
    fireEvent.change(volumeSlider, { target: { value: '45' } });
    expect(usePreferencesStore.getState().audioVolume).toBe(45);
    expect(screen.getByTestId('settings-audio-volume-value')).toHaveTextContent('45%');

    const sfxSlider = screen.getByTestId('settings-sfx-volume');
    fireEvent.change(sfxSlider, { target: { value: '60' } });
    expect(usePreferencesStore.getState().sfxVolume).toBe(60);
    expect(screen.getByTestId('settings-sfx-volume-value')).toHaveTextContent('60%');

    // Audio mute toggle
    await user.click(screen.getByTestId('settings-audio-mute'));
    expect(usePreferencesStore.getState().audioMuted).toBe(true);
    expect(screen.getByTestId('settings-audio-volume-value')).toHaveTextContent('0%');
    expect(volumeSlider).toBeDisabled();
    expect(sfxSlider).toBeDisabled();

    // Haptics toggle
    await user.click(screen.getByTestId('settings-haptics'));
    expect(usePreferencesStore.getState().hapticsEnabled).toBe(false);

    // Mobile layout toggle
    await user.click(screen.getByTestId('settings-mobile-layout-swipe_only'));
    expect(usePreferencesStore.getState().mobileControlsLayout).toBe('swipe_only');

    // Accessibility: reduced-motion, high-contrast, colorblind palette
    await user.click(screen.getByTestId('settings-reduced-motion'));
    expect(usePreferencesStore.getState().reducedMotion).toBe(true);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    await user.click(screen.getByTestId('settings-high-contrast'));
    expect(usePreferencesStore.getState().highContrast).toBe(true);
    expect(document.documentElement.dataset.highContrast).toBe('true');

    await user.click(screen.getByTestId('settings-colorblind-deuteranopia'));
    expect(usePreferencesStore.getState().colorblindPalette).toBe('deuteranopia');
    expect(document.documentElement.dataset.colorblindPalette).toBe('deuteranopia');

    // Favorite games toggle
    await user.click(screen.getByTestId('settings-favorite-tetris'));
    expect(usePreferencesStore.getState().favoriteGames).toEqual(['tetris']);

    // Privacy toggles
    await user.click(screen.getByTestId('settings-privacy-public-profile'));
    await user.click(screen.getByTestId('settings-privacy-match-history'));
    await user.click(screen.getByTestId('settings-privacy-friend-requests'));
    expect(usePreferencesStore.getState().privacy).toEqual({
      publicProfile: false,
      showMatchHistory: false,
      allowFriendRequests: false,
    });

    // Profile PATCH payload formatting
    const patch = buildProfilePreferencesPatch(
      useThemeStore.getState().theme,
      useLocaleStore.getState().locale,
      usePreferencesStore.getState(),
    );
    expect(patch).toMatchObject({
      theme: 'system',
      locale: 'ru',
      audio_muted: true,
      audio_volume: 45,
      sfx_volume: 60,
      haptics_enabled: false,
      reduced_motion: true,
      high_contrast: true,
      colorblind_palette: 'deuteranopia',
      mobile_controls_layout: 'swipe_only',
      favorite_games: ['tetris'],
      privacy: {
        public_profile: false,
        show_match_history: false,
        allow_friend_requests: false,
      },
    });

    // Reset defaults
    await user.click(screen.getByTestId('settings-reset'));
    expect(useThemeStore.getState().theme).toBe('dark');
    expect(useLocaleStore.getState().locale).toBe('en');
    expect(usePreferencesStore.getState().audioMuted).toBe(false);
    expect(usePreferencesStore.getState().audioVolume).toBe(80);
    expect(usePreferencesStore.getState().sfxVolume).toBe(80);
    expect(usePreferencesStore.getState().hapticsEnabled).toBe(true);
    expect(usePreferencesStore.getState().reducedMotion).toBe(false);
    expect(usePreferencesStore.getState().highContrast).toBe(false);
    expect(usePreferencesStore.getState().colorblindPalette).toBe('default');
    expect(usePreferencesStore.getState().favoriteGames).toEqual([]);
    expect(usePreferencesStore.getState().privacy).toEqual({
      publicProfile: true,
      showMatchHistory: true,
      allowFriendRequests: true,
    });
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
    expect(document.documentElement.dataset.highContrast).toBe('false');
    expect(document.documentElement.dataset.colorblindPalette).toBeUndefined();
  });

  it('remaps keybindings via KeyboardEvent.code, blocks KeyF with notice, and resets keybindings', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/settings'] }));

    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('settings-idwick-profile-link')).toHaveAttribute(
      'href',
      'https://id.nvclab.com/profile',
    );

    // Start remapping "up"
    await user.click(screen.getByTestId('keybind-remap-up'));

    // Attempting to bind KeyF must be blocked with clear alert message
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    expect(screen.getByTestId('settings-keybind-error')).toHaveTextContent(
      'F is reserved for fullscreen',
    );
    expect(usePreferencesStore.getState().keyBindings.up).toEqual(['ArrowUp', 'KeyW']);

    // Binding KeyI succeeds using KeyboardEvent.code
    fireEvent.keyDown(window, { code: 'KeyI', key: 'ш' });
    expect(screen.queryByTestId('settings-keybind-error')).not.toBeInTheDocument();
    expect(usePreferencesStore.getState().keyBindings.up).toEqual(['KeyI']);
    expect(screen.getByTestId('keybind-value-up')).toHaveTextContent('KeyI');

    // Reset keybindings restores defaults
    await user.click(screen.getByTestId('settings-keybindings-reset'));
    expect(usePreferencesStore.getState().keyBindings.up).toEqual(['ArrowUp', 'KeyW']);
  });

  it('automatically syncs local preferences via PATCH /api/v1/me/profile once on guest-to-authenticated transition', async () => {
    vi.spyOn(apiModule, 'fetchMe').mockResolvedValue({
      id: 'usr-sync-1',
      username: 'synced_player',
      display_name: 'Synced Player',
      avatar_url: null,
      role: 'user',
      xp: 0,
      level: 1,
      daily_streak: 0,
      streak_freezes_left: 1,
      profile_json: {},
      chat_muted_until: null,
      leaderboard_banned: false,
      unread_notifications: 0,
      unlocks: [],
    });

    const patchSpy = vi.spyOn(apiModule, 'patchMeProfilePreferences').mockResolvedValue({
      id: 'usr-sync-1',
      username: 'synced_player',
      display_name: 'Synced Player',
      avatar_url: null,
      role: 'user',
      xp: 0,
      level: 1,
      daily_streak: 0,
      streak_freezes_left: 1,
      profile_json: {},
      chat_muted_until: null,
      leaderboard_banned: false,
      unread_notifications: 0,
      unlocks: [],
    });

    usePreferencesStore.getState().setHighContrast(true);
    usePreferencesStore.getState().toggleFavoriteGame('snake');

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/settings'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('settings-idwick-profile-link')).toHaveAttribute(
      'href',
      'https://id.nvclab.com/profile',
    );
    expect(patchSpy).not.toHaveBeenCalled();

    // Transition from guest -> oidc authenticated
    act(() => {
      useAuthStore.setState({
        mode: 'oidc',
        status: 'authenticated',
        accessToken: 'oidc-sync-token',
        user: {
          id: 'usr-sync-1',
          username: 'synced_player',
          displayName: 'Synced Player',
          role: 'user',
        },
        initialized: true,
      });
    });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    expect(patchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        high_contrast: true,
        favorite_games: ['snake'],
      }),
      undefined,
      'oidc-sync-token',
    );
    await waitFor(() => {
      expect(usePreferencesStore.getState().syncedProfileUserId).toBe('usr-sync-1');
    });

    // Subsequent re-auth for the same user does not re-fire the one-time migration
    act(() => {
      useAuthStore.setState({ mode: 'guest', accessToken: null, user: null });
    });
    act(() => {
      useAuthStore.setState({
        mode: 'oidc',
        status: 'authenticated',
        accessToken: 'oidc-sync-token-2',
        user: {
          id: 'usr-sync-1',
          username: 'synced_player',
          displayName: 'Synced Player',
          role: 'user',
        },
      });
    });
    expect(patchSpy).toHaveBeenCalledTimes(1);
  });
});
