import type { GameLocale } from '@gamehub/game-sdk';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ThemePreference } from '@/stores/theme-store';

export interface UserPreferences {
  readonly audioMuted: boolean;
  readonly audioVolume: number;
  readonly hapticsEnabled: boolean;
  readonly reducedMotion: boolean;
  readonly guestBannerDismissed: boolean;
}

export interface ProfilePreferencesPatchPayload {
  readonly theme: ThemePreference;
  readonly locale: GameLocale;
  readonly audio_muted: boolean;
  readonly audio_volume: number;
  readonly haptics_enabled: boolean;
  readonly reduced_motion: boolean;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  audioMuted: false,
  audioVolume: 80,
  hapticsEnabled: true,
  reducedMotion: false,
  guestBannerDismissed: false,
};

interface PreferencesState extends UserPreferences {
  readonly setAudioMuted: (muted: boolean) => void;
  readonly toggleAudioMuted: () => void;
  readonly setAudioVolume: (volume: number) => void;
  readonly setHapticsEnabled: (enabled: boolean) => void;
  readonly setReducedMotion: (enabled: boolean) => void;
  readonly dismissGuestBanner: () => void;
  readonly resetGuestBanner: () => void;
  readonly resetPreferences: () => void;
}

export function clampAudioVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return DEFAULT_USER_PREFERENCES.audioVolume;
  }
  return Math.max(0, Math.min(100, Math.round(volume)));
}

export function applyReducedMotionToDocument(reducedMotion: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (reducedMotion) {
    root.classList.add('reduced-motion');
    root.dataset.reducedMotion = 'true';
  } else {
    root.classList.remove('reduced-motion');
    root.dataset.reducedMotion = 'false';
  }
}

/**
 * Formats local preferences into the payload shape expected by `PATCH /api/v1/me/profile`.
 */
export function buildProfilePreferencesPatch(
  theme: ThemePreference,
  locale: GameLocale,
  preferences: Pick<
    UserPreferences,
    'audioMuted' | 'audioVolume' | 'hapticsEnabled' | 'reducedMotion'
  >,
): ProfilePreferencesPatchPayload {
  return {
    theme,
    locale,
    audio_muted: preferences.audioMuted,
    audio_volume: clampAudioVolume(preferences.audioVolume),
    haptics_enabled: preferences.hapticsEnabled,
    reduced_motion: preferences.reducedMotion,
  };
}

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      ...DEFAULT_USER_PREFERENCES,
      setAudioMuted: (audioMuted) => set({ audioMuted }),
      toggleAudioMuted: () => set((state) => ({ audioMuted: !state.audioMuted })),
      setAudioVolume: (volume) => set({ audioVolume: clampAudioVolume(volume) }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      setReducedMotion: (reducedMotion) => set({ reducedMotion }),
      dismissGuestBanner: () => set({ guestBannerDismissed: true }),
      resetGuestBanner: () => set({ guestBannerDismissed: false }),
      resetPreferences: () =>
        set((state) => ({
          ...DEFAULT_USER_PREFERENCES,
          guestBannerDismissed: state.guestBannerDismissed,
        })),
    }),
    {
      name: 'gamehub-preferences',
    },
  ),
);
