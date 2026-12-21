import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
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
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
  });

  it('updates theme, language, audio mute/volume, haptics, reduced motion, and resets cleanly', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/settings'] }));

    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('settings-page')).toBeInTheDocument();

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

    // Audio volume slider
    const volumeSlider = screen.getByTestId('settings-audio-volume');
    fireEvent.change(volumeSlider, { target: { value: '45' } });
    expect(usePreferencesStore.getState().audioVolume).toBe(45);
    expect(screen.getByTestId('settings-audio-volume-value')).toHaveTextContent('45%');

    // Audio mute toggle
    await user.click(screen.getByTestId('settings-audio-mute'));
    expect(usePreferencesStore.getState().audioMuted).toBe(true);
    expect(screen.getByTestId('settings-audio-volume-value')).toHaveTextContent('0%');
    expect(volumeSlider).toBeDisabled();

    // Haptics toggle
    await user.click(screen.getByTestId('settings-haptics'));
    expect(usePreferencesStore.getState().hapticsEnabled).toBe(false);

    // Reduced motion toggle
    await user.click(screen.getByTestId('settings-reduced-motion'));
    expect(usePreferencesStore.getState().reducedMotion).toBe(true);
    expect(document.documentElement.dataset.reducedMotion).toBe('true');

    // Profile PATCH payload formatting
    const patch = buildProfilePreferencesPatch(
      useThemeStore.getState().theme,
      useLocaleStore.getState().locale,
      usePreferencesStore.getState(),
    );
    expect(patch).toEqual({
      theme: 'system',
      locale: 'ru',
      audio_muted: true,
      audio_volume: 45,
      haptics_enabled: false,
      reduced_motion: true,
    });

    // Reset defaults
    await user.click(screen.getByTestId('settings-reset'));
    expect(useThemeStore.getState().theme).toBe('dark');
    expect(useLocaleStore.getState().locale).toBe('en');
    expect(usePreferencesStore.getState().audioMuted).toBe(false);
    expect(usePreferencesStore.getState().audioVolume).toBe(80);
    expect(usePreferencesStore.getState().hapticsEnabled).toBe(true);
    expect(usePreferencesStore.getState().reducedMotion).toBe(false);
    expect(document.documentElement.dataset.reducedMotion).toBe('false');
  });
});
