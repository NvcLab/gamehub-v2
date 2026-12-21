import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { createAppQueryClient } from '@/app/query-client';
import { type TelegramMiniAppRouterLike, useTelegramMiniApp } from '@/hooks/use-telegram-miniapp';
import type { AuthAdapter } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import { applyReducedMotionToDocument, usePreferencesStore } from '@/stores/preferences-store';
import { applyThemeToDocument, useThemeStore } from '@/stores/theme-store';

function ThemeAndLocaleSync() {
  const theme = useThemeStore((state) => state.theme);
  const locale = useLocaleStore((state) => state.locale);
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);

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
  const syncServerProfile = useAuthStore((state) => state.syncServerProfile);

  useEffect(() => {
    void initialize(adapter);
  }, [adapter, initialize]);

  useEffect(() => {
    if ((mode === 'oidc' || mode === 'telegram_miniapp') && accessToken) {
      void syncServerProfile();
    }
  }, [accessToken, mode, syncServerProfile]);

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
