import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { createAppQueryClient } from '@/app/query-client';
import { useLocaleStore } from '@/stores/locale-store';
import { applyThemeToDocument, useThemeStore } from '@/stores/theme-store';

function ThemeAndLocaleSync() {
  const theme = useThemeStore((state) => state.theme);
  const locale = useLocaleStore((state) => state.locale);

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

  return null;
}

export interface AppProvidersProps {
  readonly children: ReactNode;
  readonly queryClient?: QueryClient;
}

export function AppProviders({ children, queryClient }: AppProvidersProps) {
  const [internalQueryClient] = useState(() => queryClient ?? createAppQueryClient());

  return (
    <QueryClientProvider client={internalQueryClient}>
      <ThemeAndLocaleSync />
      {children}
    </QueryClientProvider>
  );
}
