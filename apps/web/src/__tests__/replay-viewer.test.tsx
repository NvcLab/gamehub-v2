import { decodeReplayBinary, ReplayRecorder, type ReplayViewProps } from '@gamehub/game-sdk';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import { decodeReplayInWorker } from '@/features/replays/replay-decoder';
import {
  hasDiscoveredReplayModule,
  loadDiscoveredReplayModule,
} from '@/features/replays/replay-module-loader';
import { ReplayViewerModal } from '@/features/replays/replay-viewer-modal';
import type { ReplayWorkerRequest, ReplayWorkerResponse } from '@/features/replays/replay-worker';
import * as apiModule from '@/lib/api';
import { ReplayFetchError } from '@/lib/api';
import { createAuthAdapter } from '@/lib/auth-adapter';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';
import { DEFAULT_USER_PREFERENCES, usePreferencesStore } from '@/stores/preferences-store';
import { useThemeStore } from '@/stores/theme-store';

function buildSampleReplayBlob(seed = 'daily-seed-42'): Uint8Array {
  const recorder = new ReplayRecorder({ seed, engineVersion: 1 });
  recorder.start(seed, 1);
  recorder.record(1, 0);
  recorder.record(4, 2);
  recorder.record(9, 1);
  return recorder.encode();
}

function StubReplayView({ blob, seed, modeId }: ReplayViewProps) {
  const parsed = decodeReplayBinary(blob);
  return (
    <div data-testid="stub-replay-view">
      <span data-testid="stub-replay-seed">{seed}</span>
      <span data-testid="stub-replay-mode">{modeId}</span>
      <span data-testid="stub-replay-count">{parsed.events.length}</span>
    </div>
  );
}

describe('Replay decoder & isolated Web Worker', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
    vi.restoreAllMocks();
  });

  it('decodes replay binary inline when Worker is unavailable (jsdom fallback)', async () => {
    // @ts-expect-error simulating environment without Web Worker
    globalThis.Worker = undefined;

    const blob = buildSampleReplayBlob('inline-seed-99');
    const summary = await decodeReplayInWorker(blob);

    expect(summary.decodedInWorker).toBe(false);
    expect(summary.decoded.seed).toBe('inline-seed-99');
    expect(summary.eventCount).toBe(3);
    expect(summary.lastTick).toBe(9);
    expect(summary.byteLength).toBe(blob.byteLength);
  });

  it('decodes replay binary via Web Worker when Worker is available without neutering source bytes', async () => {
    let terminated = false;

    class MockWorker {
      public onmessage: ((event: MessageEvent<ReplayWorkerResponse>) => void) | null = null;
      public onerror: ((event: ErrorEvent) => void) | null = null;

      public postMessage(request: ReplayWorkerRequest) {
        const bytes = new Uint8Array(request.buffer);
        const decoded = decodeReplayBinary(bytes);
        const lastEvent = decoded.events[decoded.events.length - 1];
        const response: ReplayWorkerResponse = {
          id: request.id,
          ok: true,
          decoded,
          byteLength: bytes.byteLength,
          lastTick: lastEvent ? lastEvent.tick : 0,
        };
        queueMicrotask(() => {
          this.onmessage?.({ data: response } as MessageEvent<ReplayWorkerResponse>);
        });
      }

      public terminate() {
        terminated = true;
      }
    }

    globalThis.Worker = MockWorker as unknown as typeof Worker;

    const blob = buildSampleReplayBlob('worker-seed-77');
    const originalLength = blob.byteLength;
    const summary = await decodeReplayInWorker(blob);

    expect(summary.decodedInWorker).toBe(true);
    expect(summary.decoded.seed).toBe('worker-seed-77');
    expect(summary.eventCount).toBe(3);
    expect(terminated).toBe(true);
    // Original buffer must stay intact for ReplayView
    expect(blob.byteLength).toBe(originalLength);
  });

  it('discovers ReplayView modules for all 3 Wave 1 games (snake, 2048, tetris)', async () => {
    expect(hasDiscoveredReplayModule('snake')).toBe(true);
    expect(hasDiscoveredReplayModule('2048')).toBe(true);
    expect(hasDiscoveredReplayModule('tetris')).toBe(true);
    expect(hasDiscoveredReplayModule('nonexistent-game')).toBe(false);

    const [snakeView, game2048View, tetrisView] = await Promise.all([
      loadDiscoveredReplayModule('snake'),
      loadDiscoveredReplayModule('2048'),
      loadDiscoveredReplayModule('tetris'),
    ]);
    expect(typeof snakeView).toBe('function');
    expect(typeof game2048View).toBe('function');
    expect(typeof tetrisView).toBe('function');
  });
});

describe('ReplayViewerModal & LeaderboardsPage integration', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    usePreferencesStore.setState({ ...DEFAULT_USER_PREFERENCES });
    const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
    useAuthStore.getState().resetForTesting(adapter);
    vi.spyOn(apiModule, 'fetchGamesCatalog').mockRejectedValue(new Error('offline'));
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  it('fetches, decodes, renders ReplayView with metadata, and closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const blob = buildSampleReplayBlob('modal-seed-123');

    render(
      <ReplayViewerModal
        open
        target={{
          runId: 'run-abc',
          gameSlug: 'snake',
          modeId: 'classic',
          playerName: 'Ada',
          username: 'ada',
          scoreLabel: '420',
        }}
        onClose={onClose}
        fetchReplay={async () => blob}
        loadReplayModule={async () => StubReplayView}
      />,
    );

    expect(await screen.findByTestId('replay-modal-stage')).toBeInTheDocument();
    expect(screen.getByTestId('stub-replay-seed')).toHaveTextContent('modal-seed-123');
    expect(screen.getByTestId('stub-replay-mode')).toHaveTextContent('classic');
    expect(screen.getByTestId('stub-replay-count')).toHaveTextContent('3');
    expect(screen.getByTestId('replay-meta-events')).toHaveTextContent('3 inputs');

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows daily-locked (403) and not-found (404) states cleanly', async () => {
    const { rerender } = render(
      <ReplayViewerModal
        open
        target={{
          runId: 'run-daily',
          gameSlug: 'tetris',
          modeId: 'sprint',
          playerName: 'Nova',
        }}
        onClose={() => {}}
        fetchReplay={async () => {
          throw new ReplayFetchError(
            'daily_locked',
            403,
            'Daily run replay is hidden until 00:00 UTC the next day',
            '2026-12-23T00:00:00+00:00',
          );
        }}
        loadReplayModule={async () => StubReplayView}
      />,
    );

    expect(await screen.findByTestId('replay-modal-daily-locked')).toBeInTheDocument();
    expect(screen.getByText('2026-12-23T00:00:00+00:00')).toBeInTheDocument();

    rerender(
      <ReplayViewerModal
        open
        target={{
          runId: 'run-missing',
          gameSlug: '2048',
          modeId: 'classic',
          playerName: 'Ghost',
        }}
        onClose={() => {}}
        fetchReplay={async () => {
          throw new ReplayFetchError('not_found', 404, 'Replay not found');
        }}
        loadReplayModule={async () => StubReplayView}
      />,
    );

    expect(await screen.findByTestId('replay-modal-not-found')).toBeInTheDocument();
  });

  it('wires Watch replay button on LeaderboardsPage when entry.run_id is present and opens the modal', async () => {
    const user = userEvent.setup();
    const blob = buildSampleReplayBlob('lb-replay-seed');

    vi.spyOn(apiModule, 'fetchLeaderboard').mockResolvedValue({
      slug: 'snake',
      mode: 'classic',
      scope: 'all',
      device: 'all',
      period: 'all_time',
      total_players: 2,
      entries: [
        {
          rank: 1,
          user_id: 'usr-1',
          username: 'viper',
          display_name: 'Viper',
          score: 880,
          device: 'desktop',
          run_id: 'run-verified-1',
        },
        {
          rank: 2,
          user_id: 'usr-2',
          username: 'rookie',
          display_name: 'Rookie',
          score: 120,
          device: 'mobile',
          run_id: null,
        },
      ],
    });
    const fetchReplaySpy = vi.spyOn(apiModule, 'fetchRunReplay').mockResolvedValue(blob);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/leaderboards'] }));
    render(
      <AppProviders queryClient={createAppQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    expect(await screen.findByTestId('lb-watch-replay-1')).toBeInTheDocument();
    expect(screen.queryByTestId('lb-watch-replay-2')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('lb-watch-replay-1'));

    expect(await screen.findByTestId('replay-viewer-modal')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchReplaySpy).toHaveBeenCalledWith('run-verified-1', expect.any(AbortSignal));
      expect(screen.getByTestId('snake-replay-view')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('replay-modal-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('replay-viewer-modal')).not.toBeInTheDocument();
    });
  });
});
