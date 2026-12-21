import { useQuery } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient, DEFAULT_QUERY_OPTIONS } from '@/app/query-client';
import { useVisibilityPollingInterval } from '@/hooks/use-page-visibility';

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function PollingProbe({ fetcher }: { readonly fetcher: () => Promise<number> }) {
  const interval = useVisibilityPollingInterval(1_000);
  const query = useQuery({
    queryKey: ['visibility-probe'],
    queryFn: fetcher,
    refetchInterval: interval,
  });

  return (
    <div>
      <span data-testid="interval-value">{String(interval)}</span>
      <span data-testid="fetch-count">{query.data ?? 0}</span>
    </div>
  );
}

describe('TanStack Query configuration & visibility-aware polling', () => {
  beforeEach(() => {
    setDocumentVisibility('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    setDocumentVisibility('visible');
  });

  it('disables background refetch intervals by default on QueryClient', () => {
    const client = createAppQueryClient();
    expect(DEFAULT_QUERY_OPTIONS.queries?.refetchIntervalInBackground).toBe(false);
    expect(client.getDefaultOptions().queries?.refetchIntervalInBackground).toBe(false);
  });

  it('pauses polling when document.visibilityState becomes hidden and resumes when visible', async () => {
    vi.useFakeTimers();

    let callCount = 0;
    const fetcher = vi.fn(async () => {
      callCount += 1;
      return callCount;
    });

    const queryClient = createAppQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <PollingProbe fetcher={fetcher} />
      </AppProviders>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('interval-value')).toHaveTextContent('1000');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_050);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    act(() => {
      setDocumentVisibility('hidden');
    });
    expect(screen.getByTestId('interval-value')).toHaveTextContent('false');

    const countWhenHidden = fetcher.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(countWhenHidden);

    act(() => {
      setDocumentVisibility('visible');
    });
    expect(screen.getByTestId('interval-value')).toHaveTextContent('1000');
  });
});
