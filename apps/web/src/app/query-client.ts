import { type DefaultOptions, QueryClient } from '@tanstack/react-query';

export const DEFAULT_QUERY_OPTIONS: DefaultOptions = {
  queries: {
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
  },
};

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: DEFAULT_QUERY_OPTIONS,
  });
}
