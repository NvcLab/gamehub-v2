import {
  type ColorblindPalette,
  DEFAULT_KEY_BINDINGS,
  GAME_ACTIONS,
  type GameAction,
  type GameLocale,
  isReservedKeyCode,
} from '@gamehub/game-sdk';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ThemePreference } from '@/stores/theme-store';

export type MobileControlsLayout = 'dpad_right' | 'dpad_left' | 'swipe_only';

export type ColorblindPreference = 'default' | 'deuteranopia' | 'protanopia' | 'tritanopia';

export interface PrivacyPreferences {
  readonly publicProfile: boolean;
  readonly showMatchHistory: boolean;
  readonly allowFriendRequests: boolean;
}

export type StoredKeyBindings = Readonly<Record<GameAction, readonly string[]>>;

export interface UserPreferences {
  readonly audioMuted: boolean;
  readonly audioVolume: number;
  readonly sfxVolume: number;
  readonly hapticsEnabled: boolean;
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  readonly colorblindPalette: ColorblindPreference;
  readonly mobileControlsLayout: MobileControlsLayout;
  readonly keyBindings: StoredKeyBindings;
  readonly favoriteGames: readonly string[];
  readonly privacy: PrivacyPreferences;
  readonly guestBannerDismissed: boolean;
  readonly syncedProfileUserId: string | null;
}

export interface ProfilePreferencesPatchPayload extends Record<string, unknown> {
  readonly theme: ThemePreference;
  readonly locale: GameLocale;
  readonly audio_muted: boolean;
  readonly audio_volume: number;
  readonly sfx_volume: number;
  readonly haptics_enabled: boolean;
  readonly reduced_motion: boolean;
  readonly high_contrast: boolean;
  readonly colorblind_palette: ColorblindPreference;
  readonly mobile_controls_layout: MobileControlsLayout;
  readonly key_bindings: StoredKeyBindings;
  readonly favorite_games: readonly string[];
  readonly privacy: {
    readonly public_profile: boolean;
    readonly show_match_history: boolean;
    readonly allow_friend_requests: boolean;
  };
}

export interface RebindActionResult {
  readonly ok: boolean;
  readonly error?: 'reserved_key' | 'invalid_code';
}

function cloneDefaultKeyBindings(): StoredKeyBindings {
  const result = {} as Record<GameAction, readonly string[]>;
  for (const action of GAME_ACTIONS) {
    result[action] = [...DEFAULT_KEY_BINDINGS[action]];
  }
  return result;
}

export const DEFAULT_PRIVACY_PREFERENCES: PrivacyPreferences = {
  publicProfile: true,
  showMatchHistory: true,
  allowFriendRequests: true,
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  audioMuted: false,
  audioVolume: 80,
  sfxVolume: 80,
  hapticsEnabled: true,
  reducedMotion: false,
  highContrast: false,
  colorblindPalette: 'default',
  mobileControlsLayout: 'swipe_only',
  keyBindings: cloneDefaultKeyBindings(),
  favoriteGames: [],
  privacy: { ...DEFAULT_PRIVACY_PREFERENCES },
  guestBannerDismissed: false,
  syncedProfileUserId: null,
};

interface PreferencesState extends UserPreferences {
  readonly setAudioMuted: (muted: boolean) => void;
  readonly toggleAudioMuted: () => void;
  readonly setAudioVolume: (volume: number) => void;
  readonly setSfxVolume: (volume: number) => void;
  readonly setHapticsEnabled: (enabled: boolean) => void;
  readonly setReducedMotion: (enabled: boolean) => void;
  readonly setHighContrast: (enabled: boolean) => void;
  readonly setColorblindPalette: (palette: ColorblindPreference) => void;
  readonly setMobileControlsLayout: (layout: MobileControlsLayout) => void;
  readonly rebindAction: (action: GameAction, code: string) => RebindActionResult;
  readonly resetKeyBindings: () => void;
  readonly toggleFavoriteGame: (slug: string) => void;
  readonly setPrivacySetting: <K extends keyof PrivacyPreferences>(
    key: K,
    value: PrivacyPreferences[K],
  ) => void;
  readonly markProfileSynced: (userId: string) => void;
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

export function toSdkColorblindPalette(palette: ColorblindPreference): ColorblindPalette {
  return palette === 'default' ? 'none' : palette;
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

export function applyHighContrastToDocument(highContrast: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (highContrast) {
    root.classList.add('high-contrast');
    root.dataset.highContrast = 'true';
  } else {
    root.classList.remove('high-contrast');
    root.dataset.highContrast = 'false';
  }
}

export function applyColorblindPaletteToDocument(palette: ColorblindPreference): void {
  if (typeof document === 'undefined') {
    return;
  }
  const root = document.documentElement;
  if (palette === 'default') {
    delete root.dataset.colorblindPalette;
  } else {
    root.dataset.colorblindPalette = palette;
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
    | 'audioMuted'
    | 'audioVolume'
    | 'sfxVolume'
    | 'hapticsEnabled'
    | 'reducedMotion'
    | 'highContrast'
    | 'colorblindPalette'
    | 'mobileControlsLayout'
    | 'keyBindings'
    | 'favoriteGames'
    | 'privacy'
  >,
): ProfilePreferencesPatchPayload {
  return {
    theme,
    locale,
    audio_muted: preferences.audioMuted,
    audio_volume: clampAudioVolume(preferences.audioVolume),
    sfx_volume: clampAudioVolume(preferences.sfxVolume),
    haptics_enabled: preferences.hapticsEnabled,
    reduced_motion: preferences.reducedMotion,
    high_contrast: preferences.highContrast,
    colorblind_palette: preferences.colorblindPalette,
    mobile_controls_layout: preferences.mobileControlsLayout,
    key_bindings: preferences.keyBindings,
    favorite_games: [...preferences.favoriteGames],
    privacy: {
      public_profile: preferences.privacy.publicProfile,
      show_match_history: preferences.privacy.showMatchHistory,
      allow_friend_requests: preferences.privacy.allowFriendRequests,
    },
  };
}

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      ...DEFAULT_USER_PREFERENCES,
      setAudioMuted: (audioMuted) => set({ audioMuted }),
      toggleAudioMuted: () => set((state) => ({ audioMuted: !state.audioMuted })),
      setAudioVolume: (volume) => set({ audioVolume: clampAudioVolume(volume) }),
      setSfxVolume: (volume) => set({ sfxVolume: clampAudioVolume(volume) }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
      setReducedMotion: (reducedMotion) => set({ reducedMotion }),
      setHighContrast: (highContrast) => set({ highContrast }),
      setColorblindPalette: (colorblindPalette) => set({ colorblindPalette }),
      setMobileControlsLayout: (mobileControlsLayout) => set({ mobileControlsLayout }),
      rebindAction: (action, code) => {
        const trimmed = code.trim();
        if (!trimmed) {
          return { ok: false, error: 'invalid_code' };
        }
        if (isReservedKeyCode(trimmed)) {
          return { ok: false, error: 'reserved_key' };
        }
        set((state) => ({
          keyBindings: {
            ...state.keyBindings,
            [action]: [trimmed],
          },
        }));
        return { ok: true };
      },
      resetKeyBindings: () => set({ keyBindings: cloneDefaultKeyBindings() }),
      toggleFavoriteGame: (slug) =>
        set((state) => {
          const exists = state.favoriteGames.includes(slug);
          return {
            favoriteGames: exists
              ? state.favoriteGames.filter((item) => item !== slug)
              : [...state.favoriteGames, slug],
          };
        }),
      setPrivacySetting: (key, value) =>
        set((state) => ({
          privacy: {
            ...state.privacy,
            [key]: value,
          },
        })),
      markProfileSynced: (userId) => set({ syncedProfileUserId: userId }),
      dismissGuestBanner: () => set({ guestBannerDismissed: true }),
      resetGuestBanner: () => set({ guestBannerDismissed: false }),
      resetPreferences: () =>
        set((state) => ({
          ...DEFAULT_USER_PREFERENCES,
          keyBindings: cloneDefaultKeyBindings(),
          privacy: { ...DEFAULT_PRIVACY_PREFERENCES },
          guestBannerDismissed: state.guestBannerDismissed,
          syncedProfileUserId: state.syncedProfileUserId,
        })),
    }),
    {
      name: 'gamehub-preferences',
    },
  ),
);
