import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createAppQueryClient } from '@/app/query-client';
import { type TelegramMiniAppRouterLike, useTelegramMiniApp } from '@/hooks/use-telegram-miniapp';
import { patchMeProfilePreferences } from '@/lib/api';
import type { AuthAdapter, AuthMode } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import {
  applyColorblindPaletteToDocument,
  applyHighContrastToDocument,
  applyReducedMotionToDocument,
  buildProfilePreferencesPatch,
  usePreferencesStore,
} from '@/stores/preferences-store';
import { applyThemeToDocument, useThemeStore } from '@/stores/theme-store';

function ThemeAndLocaleSync() {
  const theme = useThemeStore((state) => state.theme);
  const locale = useLocaleStore((state) => state.locale);
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);
  const highContrast = usePreferencesStore((state) => state.highContrast);
  const colorblindPalette = usePreferencesStore((state) => state.colorblindPalette);

  useEffect(() => {
    applyThemeToDocument(theme);

    if (
      theme !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      applyThemeToDocument('system');
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => {
      mediaQuery.removeEventListener('change', handleChange);
    };
  }, [theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(() => {
    applyReducedMotionToDocument(reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    applyHighContrastToDocument(highContrast);
  }, [highContrast]);

  useEffect(() => {
    applyColorblindPaletteToDocument(colorblindPalette);
  }, [colorblindPalette]);

  return null;
}

export interface AuthProviderProps {
  readonly children?: ReactNode;
  readonly adapter?: AuthAdapter;
}

export function AuthProvider({ children, adapter }: AuthProviderProps) {
  const initialize = useAuthStore((state) => state.initialize);
  const mode = useAuthStore((state) => state.mode);
  const accessToken = useAuthStore((state) => state.accessToken);
  const user = useAuthStore((state) => state.user);
  const syncServerProfile = useAuthStore((state) => state.syncServerProfile);

  const prevModeRef = useRef<AuthMode>(mode);
  const syncAttemptedUserRef = useRef<string | null>(null);

  useEffect(() => {
    void initialize(adapter);
  }, [adapter, initialize]);

  useEffect(() => {
    if ((mode === 'oidc' || mode === 'telegram_miniapp') && accessToken) {
      void syncServerProfile();
    }
  }, [accessToken, mode, syncServerProfile]);

  useEffect(() => {
    const wasGuest = prevModeRef.current === 'guest';
    prevModeRef.current = mode;

    const isAuthenticated = mode === 'oidc' || mode === 'telegram_miniapp';
    if (!wasGuest || !isAuthenticated || !accessToken || !user) {
      return;
    }

    const prefs = usePreferencesStore.getState();
    if (prefs.syncedProfileUserId === user.id || syncAttemptedUserRef.current === user.id) {
      return;
    }

    syncAttemptedUserRef.current = user.id;
    const patch = buildProfilePreferencesPatch(
      useThemeStore.getState().theme,
      useLocaleStore.getState().locale,
      prefs,
    );

    void patchMeProfilePreferences(patch, undefined, accessToken)
      .then(() => {
        usePreferencesStore.getState().markProfileSynced(user.id);
      })
      .catch(() => {
        // Best-effort non-blocking migration on first sign-in.
      });
  }, [accessToken, mode, user]);

  return <>{children}</>;
}

function TelegramMiniAppBridge({ router }: { readonly router?: TelegramMiniAppRouterLike | null }) {
  useTelegramMiniApp(router);
  return null;
}

export interface AppProvidersProps {
  readonly children?: ReactNode;
  readonly queryClient?: QueryClient;
  readonly authAdapter?: AuthAdapter;
  readonly router?: TelegramMiniAppRouterLike | null;
}

export function AppProviders({ children, queryClient, authAdapter, router }: AppProvidersProps) {
  const [internalQueryClient] = useState(() => queryClient ?? createAppQueryClient());

  return (
    <QueryClientProvider client={internalQueryClient}>
      <ThemeAndLocaleSync />
      <AuthProvider adapter={authAdapter}>
        {router ? <TelegramMiniAppBridge router={router} /> : null}
        {children}
      </AuthProvider>
    </QueryClientProvider>
  );
}
