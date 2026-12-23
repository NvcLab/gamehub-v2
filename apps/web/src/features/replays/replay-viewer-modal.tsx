import { createGameSdkRuntime, type GameSdkRuntime } from '@gamehub/game-sdk';
import { AlertCircle, Film, Lock, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fetchRunReplay, ReplayFetchError } from '@/lib/api';
import { getCatalogGames } from '@/lib/game-catalog';
import { isTelegramMiniApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import { toSdkColorblindPalette, usePreferencesStore } from '@/stores/preferences-store';
import { resolveTheme, useThemeStore } from '@/stores/theme-store';
import {
  type DecodedReplaySummary,
  type DecodeReplayOptions,
  decodeReplayInWorker,
} from './replay-decoder';
import {
  loadDiscoveredReplayModule,
  type ReplayModuleLoader,
  type ResolvedReplayComponent,
} from './replay-module-loader';

export interface ReplayTarget {
  readonly runId: string;
  readonly gameSlug: string;
  readonly modeId: string;
  readonly playerName: string;
  readonly username?: string;
  readonly scoreLabel?: string;
  readonly seed?: string;
}

export interface ReplayViewerModalProps {
  readonly open: boolean;
  readonly target: ReplayTarget | null;
  readonly onClose: () => void;
  readonly loadReplayModule?: ReplayModuleLoader;
  readonly fetchReplay?: (runId: string, signal?: AbortSignal) => Promise<Uint8Array>;
  readonly decodeReplay?: (
    blob: Uint8Array,
    options?: DecodeReplayOptions,
  ) => Promise<DecodedReplaySummary>;
}

type ReplayModalState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      readonly blob: Uint8Array;
      readonly summary: DecodedReplaySummary;
      readonly ReplayComponent: ResolvedReplayComponent;
    }
  | {
      readonly status: 'daily_locked';
      readonly availableAt: string | null;
    }
  | { readonly status: 'not_found' }
  | { readonly status: 'unsupported' }
  | { readonly status: 'error'; readonly message: string };

function formatBytes(byteLength: number): string {
  if (byteLength < 1024) {
    return `${byteLength} B`;
  }
  return `${(byteLength / 1024).toFixed(1)} KB`;
}

function truncateSeed(seed: string): string {
  if (seed.length <= 16) {
    return seed;
  }
  return `${seed.slice(0, 10)}…${seed.slice(-4)}`;
}

export function ReplayViewerModal({
  open,
  target,
  onClose,
  loadReplayModule = loadDiscoveredReplayModule,
  fetchReplay = fetchRunReplay,
  decodeReplay = decodeReplayInWorker,
}: ReplayViewerModalProps) {
  const { locale, t } = useI18n();
  const userRole = useAuthStore((state) => state.serverProfile?.role ?? state.user?.role ?? 'user');
  const isStaff = userRole === 'admin' || userRole === 'moderator';
  const themePreference = useThemeStore((state) => state.theme);
  const resolvedTheme = resolveTheme(
    themePreference,
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);
  const colorblindPalette = usePreferencesStore((state) => state.colorblindPalette);

  const [state, setState] = useState<ReplayModalState>({ status: 'idle' });
  const [reloadNonce, setReloadNonce] = useState(0);

  const gameMeta = useMemo(
    () =>
      target ? (getCatalogGames().find((item) => item.slug === target.gameSlug) ?? null) : null,
    [target],
  );
  const modeMeta = useMemo(
    () => gameMeta?.modes.find((mode) => mode.id === target?.modeId) ?? null,
    [gameMeta, target?.modeId],
  );

  // Close on Escape key
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape' || event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  // Fetch, decode in worker, and lazy-load ReplayView when modal opens
  useEffect(() => {
    void reloadNonce;
    if (!open || !target) {
      setState({ status: 'idle' });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setState({ status: 'loading' });

    const run = async () => {
      try {
        const [ReplayComponent, blob] = await Promise.all([
          loadReplayModule(target.gameSlug),
          fetchReplay(target.runId, controller.signal),
        ]);

        if (cancelled) {
          return;
        }

        if (!ReplayComponent) {
          setState({ status: 'unsupported' });
          return;
        }

        const summary = await decodeReplay(blob, { signal: controller.signal });
        if (cancelled) {
          return;
        }

        setState({
          status: 'ready',
          blob,
          summary,
          ReplayComponent,
        });
      } catch (err) {
        if (cancelled) {
          return;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (err instanceof ReplayFetchError) {
          if (err.code === 'daily_locked') {
            setState({ status: 'daily_locked', availableAt: err.availableAt });
            return;
          }
          if (err.code === 'not_found') {
            setState({ status: 'not_found' });
            return;
          }
        }
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Unable to load replay',
        });
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [decodeReplay, fetchReplay, loadReplayModule, open, reloadNonce, target]);

  // Read-only SDK runtime for the embedded ReplayView
  const runtime: GameSdkRuntime | null = useMemo(() => {
    if (!open || !target) {
      return null;
    }
    return createGameSdkRuntime({
      slug: target.gameSlug,
      modeId: target.modeId,
      env: {
        platform: isTelegramMiniApp() ? 'tg_miniapp' : 'web',
        locale,
        theme: resolvedTheme,
        device: typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop',
        isFullscreen: false,
        reducedMotion,
        colorblindPalette: toSdkColorblindPalette(colorblindPalette),
        daily: null,
        challenge: null,
        initialRoomCode: null,
      },
      auth: {
        isGuest: true,
        user: null,
        promptSignIn: () => {},
      },
      autoAttachListeners: false,
    });
  }, [colorblindPalette, locale, open, reducedMotion, resolvedTheme, target]);

  useEffect(() => {
    return () => {
      runtime?.dispose();
    };
  }, [runtime]);

  if (!open || !target) {
    return null;
  }

  const gameTitle = gameMeta
    ? (gameMeta.localized[locale]?.title ?? gameMeta.localized.en.title)
    : target.gameSlug;
  const modeTitle = modeMeta
    ? (modeMeta.locales[locale]?.title ?? modeMeta.locales.en.title)
    : target.modeId;

  const effectiveSeed =
    state.status === 'ready' && state.summary.decoded.seed
      ? state.summary.decoded.seed
      : (target.seed ?? '');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="replay-viewer-modal-title"
      data-testid="replay-viewer-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('replay.modal.closeAria')}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-canvas/85 backdrop-blur-md"
      />
      <div className="relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Film className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <h2
                id="replay-viewer-modal-title"
                className="truncate text-base font-semibold tracking-tight text-foreground"
              >
                {t('replay.modal.title', { game: gameTitle })}
              </h2>
              <Badge variant="outline" className="text-[11px]">
                {modeTitle}
              </Badge>
              {target.scoreLabel ? (
                <Badge variant="default" className="font-mono text-[11px] tabular-nums">
                  {target.scoreLabel}
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {target.playerName}
              {target.username ? ` (@${target.username})` : ''}
            </p>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t('replay.modal.closeAria')}
            data-testid="replay-modal-close"
            className="shrink-0"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Technical replay metadata (staff/admin only) */}
        {state.status === 'ready' && isStaff ? (
          <div
            data-testid="replay-modal-metadata"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-canvas/50 px-4 py-2 text-[11px] text-muted-foreground sm:px-5"
          >
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
              {effectiveSeed ? (
                <span data-testid="replay-meta-seed">
                  {t('replay.modal.seed', { seed: truncateSeed(effectiveSeed) })}
                </span>
              ) : null}
              <span data-testid="replay-meta-events">
                {t('replay.modal.events', { count: state.summary.eventCount })}
              </span>
              <span data-testid="replay-meta-size">
                {t('replay.modal.size', { size: formatBytes(state.summary.byteLength) })}
              </span>
            </div>
          </div>
        ) : null}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5">
          {state.status === 'loading' || state.status === 'idle' ? (
            <div
              data-testid="replay-modal-loading"
              className="flex min-h-[260px] items-center justify-center text-sm text-muted-foreground"
            >
              {t('replay.modal.loading')}
            </div>
          ) : state.status === 'daily_locked' ? (
            <div
              data-testid="replay-modal-daily-locked"
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center"
            >
              <Lock className="size-8 text-amber-400" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                {t('replay.modal.dailyLockedTitle')}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t('replay.modal.dailyLockedDescription')}
              </p>
              {state.availableAt ? (
                <Badge variant="outline" className="font-mono text-[11px]">
                  {state.availableAt}
                </Badge>
              ) : null}
            </div>
          ) : state.status === 'not_found' ? (
            <div
              data-testid="replay-modal-not-found"
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center"
            >
              <AlertCircle className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                {t('replay.modal.notFoundTitle')}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t('replay.modal.notFoundDescription')}
              </p>
            </div>
          ) : state.status === 'unsupported' ? (
            <div
              data-testid="replay-modal-unsupported"
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center"
            >
              <Film className="size-8 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                {t('replay.modal.unsupportedTitle')}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t('replay.modal.unsupportedDescription', { game: gameTitle })}
              </p>
            </div>
          ) : state.status === 'error' ? (
            <div
              data-testid="replay-modal-error"
              className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center"
            >
              <AlertCircle className="size-8 text-rose-400" aria-hidden="true" />
              <p className="text-sm font-semibold text-foreground">
                {t('replay.modal.decodeErrorTitle')}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t('replay.modal.decodeErrorDescription')}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setReloadNonce((n) => n + 1)}
                data-testid="replay-modal-retry"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{t('replay.modal.retry')}</span>
              </Button>
            </div>
          ) : runtime ? (
            <div data-testid="replay-modal-stage" className="w-full">
              <state.ReplayComponent
                sdk={runtime.sdk}
                blob={state.blob}
                seed={effectiveSeed}
                modeId={target.modeId}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
