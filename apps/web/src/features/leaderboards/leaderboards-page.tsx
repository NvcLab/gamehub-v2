import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import {
  ArrowDown,
  ArrowUp,
  Film,
  Globe,
  LogIn,
  Monitor,
  Play,
  RotateCcw,
  Smartphone,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { type ReplayTarget, ReplayViewerModal } from '@/features/replays/replay-viewer-modal';
import {
  fetchGamesCatalog,
  fetchLeaderboard,
  type LeaderboardDevice,
  type LeaderboardEntry,
  type LeaderboardPeriod,
  type LeaderboardScope,
} from '@/lib/api';
import {
  type CatalogGameMode,
  getCatalogGames,
  mergeCatalogWithRemote,
  resolveGameIcon,
} from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

const SCOPE_OPTIONS: ReadonlyArray<{
  readonly value: LeaderboardScope;
  readonly labelKey: LocaleKey;
  readonly icon: typeof Globe;
}> = [
  { value: 'all', labelKey: 'leaderboards.scope.all', icon: Globe },
  { value: 'friends', labelKey: 'leaderboards.scope.friends', icon: Users },
  { value: 'around_me', labelKey: 'leaderboards.scope.around_me', icon: Target },
];

const DEVICE_OPTIONS: ReadonlyArray<{
  readonly value: LeaderboardDevice;
  readonly labelKey: LocaleKey;
}> = [
  { value: 'all', labelKey: 'leaderboards.device.all' },
  { value: 'desktop', labelKey: 'leaderboards.device.desktop' },
  { value: 'mobile', labelKey: 'leaderboards.device.mobile' },
];

const PERIOD_OPTIONS: ReadonlyArray<{
  readonly value: LeaderboardPeriod;
  readonly labelKey: LocaleKey;
}> = [
  { value: 'all_time', labelKey: 'leaderboards.period.all_time' },
  { value: 'weekly', labelKey: 'leaderboards.period.weekly' },
  { value: 'daily', labelKey: 'leaderboards.period.daily' },
];

export function resolveScoreColumnHeaderKey(mode: CatalogGameMode | undefined): LocaleKey {
  if (!mode) {
    return 'leaderboards.column.score';
  }
  if (mode.rating.strategy === 'glicko2_1v1' || mode.rating.strategy === 'glicko2_ffa') {
    return 'leaderboards.column.glicko2';
  }
  if (mode.rating.strategy !== 'none' || mode.scoreUnit === 'rating') {
    return 'leaderboards.column.rating';
  }
  if (mode.scoreUnit === 'time_ms') {
    return 'leaderboards.column.bestTime';
  }
  if (mode.scoreUnit === 'coins') {
    return 'leaderboards.column.coins';
  }
  if (mode.scoreUnit === 'elements') {
    return 'leaderboards.column.elements';
  }
  return 'leaderboards.column.score';
}

function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const centis = Math.floor((safe % 1000) / 10);
  const totalSec = Math.floor(safe / 1000);
  const seconds = totalSec % 60;
  const minutes = Math.floor(totalSec / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

function formatLeaderboardValue(
  entry: LeaderboardEntry,
  mode: CatalogGameMode | undefined,
): string {
  if (entry.formatted_score) {
    return entry.formatted_score;
  }
  if (
    mode &&
    (mode.rating.strategy !== 'none' || mode.scoreUnit === 'rating') &&
    typeof entry.rating === 'number'
  ) {
    const rdSuffix = typeof entry.rating_rd === 'number' ? ` ±${Math.round(entry.rating_rd)}` : '';
    return `${Math.round(entry.rating)}${rdSuffix}`;
  }
  if (mode?.scoreUnit === 'time_ms') {
    return formatDurationMs(entry.score);
  }
  return entry.score.toLocaleString();
}

export interface LeaderboardsPageProps {
  readonly initialGameSlug?: string;
  readonly initialModeId?: string;
}

export function LeaderboardsPage({ initialGameSlug, initialModeId }: LeaderboardsPageProps) {
  const { locale, t } = useI18n();
  const authMode = useAuthStore((state) => state.mode);
  const login = useAuthStore((state) => state.login);

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
  });

  const games = useMemo(
    () =>
      mergeCatalogWithRemote(getCatalogGames(), remoteCatalog?.games).filter(
        (item) => item.enabled,
      ),
    [remoteCatalog?.games],
  );

  const [selectedSlug, setSelectedSlug] = useState<string>(
    initialGameSlug ?? games[0]?.slug ?? 'snake',
  );

  const activeGame = useMemo(
    () => games.find((item) => item.slug === selectedSlug) ?? games[0] ?? null,
    [games, selectedSlug],
  );

  const [selectedModeId, setSelectedModeId] = useState<string>(
    initialModeId ?? activeGame?.modes[0]?.id ?? 'classic',
  );

  useEffect(() => {
    if (!activeGame) {
      return;
    }
    const modeExists = activeGame.modes.some((m) => m.id === selectedModeId);
    if (!modeExists && activeGame.modes[0]) {
      setSelectedModeId(activeGame.modes[0].id);
    }
  }, [activeGame, selectedModeId]);

  const activeMode = useMemo(
    () => activeGame?.modes.find((m) => m.id === selectedModeId) ?? activeGame?.modes[0],
    [activeGame, selectedModeId],
  );

  const [scope, setScope] = useState<LeaderboardScope>('all');
  const [device, setDevice] = useState<LeaderboardDevice>('all');
  const [period, setPeriod] = useState<LeaderboardPeriod>('all_time');
  const [activeReplay, setActiveReplay] = useState<ReplayTarget | null>(null);

  const isGuestRestrictedScope = authMode === 'guest' && scope !== 'all';

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['leaderboards', activeGame?.slug ?? '', activeMode?.id ?? '', scope, device, period],
    queryFn: ({ signal }) =>
      fetchLeaderboard(
        activeGame?.slug ?? 'snake',
        activeMode?.id ?? 'classic',
        { scope, device, period, limit: 50 },
        signal,
      ),
    enabled: Boolean(activeGame && activeMode) && !isGuestRestrictedScope,
    retry: false,
    staleTime: 15_000,
  });

  const scoreColumnHeader = t(resolveScoreColumnHeaderKey(activeMode));
  const sortDirectionLabel =
    activeMode?.sortOrder === 'asc' ? t('leaderboards.sort.asc') : t('leaderboards.sort.desc');

  const scopeLabel =
    scope === 'friends'
      ? t('leaderboards.scope.friends')
      : scope === 'around_me'
        ? t('leaderboards.scope.around_me')
        : t('leaderboards.scope.all');

  return (
    <div className="space-y-6" data-testid="leaderboards-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {t('leaderboards.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('leaderboards.subtitle')}</p>
        </div>

        {activeGame && activeMode ? (
          <Button variant="default" size="sm" asChild className="w-fit shrink-0">
            <Link
              to="/games/$slug"
              params={{ slug: activeGame.slug }}
              search={{ mode: activeMode.id }}
              data-testid="leaderboards-play-mode"
            >
              <Play className="size-3.5" aria-hidden="true" />
              <span>{t('leaderboards.playMode')}</span>
            </Link>
          </Button>
        ) : null}
      </div>

      {/* Game & Mode Selector */}
      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              {t('leaderboards.selectGame')}
            </p>
            <div className="flex flex-wrap gap-2" data-testid="leaderboards-game-selector">
              {games.map((game) => {
                const selected = game.slug === activeGame?.slug;
                const Icon = resolveGameIcon(game.icon);
                const copy = game.localized[locale] ?? game.localized.en;
                return (
                  <button
                    key={game.slug}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`lb-game-${game.slug}`}
                    data-game-accent={game.accent}
                    onClick={() => {
                      setSelectedSlug(game.slug);
                      if (game.modes[0]) {
                        setSelectedModeId(game.modes[0].id);
                      }
                    }}
                    className={cn(
                      'inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer',
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span>{copy.title}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {activeGame && activeGame.modes.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.selectMode')}
              </p>
              <div className="flex flex-wrap gap-2" data-testid="leaderboards-mode-selector">
                {activeGame.modes.map((mode) => {
                  const selected = mode.id === activeMode?.id;
                  const copy = mode.locales[locale] ?? mode.locales.en;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`lb-mode-${mode.id}`}
                      onClick={() => setSelectedModeId(mode.id)}
                      className={cn(
                        'inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-surface text-muted-foreground hover:bg-elevated hover:text-foreground',
                      )}
                    >
                      <span>{copy.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Filter controls: Scope, Device, Period */}
          <div className="grid grid-cols-1 gap-3 pt-1 lg:grid-cols-3">
            <fieldset
              aria-label={t('leaderboards.filter.scope')}
              className="space-y-1.5 border-0 p-0 m-0"
            >
              <legend className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.scope')}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {SCOPE_OPTIONS.map(({ value, labelKey, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={scope === value}
                    data-testid={`lb-scope-${value}`}
                    onClick={() => setScope(value)}
                    className={cn(
                      'inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
                      scope === value
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/60 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset
              aria-label={t('leaderboards.filter.device')}
              className="space-y-1.5 border-0 p-0 m-0"
            >
              <legend className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.device')}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {DEVICE_OPTIONS.map(({ value, labelKey }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={device === value}
                    data-testid={`lb-device-${value}`}
                    onClick={() => setDevice(value)}
                    className={cn(
                      'inline-flex min-h-[36px] items-center justify-center rounded-lg border px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
                      device === value
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/60 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset
              aria-label={t('leaderboards.filter.period')}
              className="space-y-1.5 border-0 p-0 m-0"
            >
              <legend className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.period')}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {PERIOD_OPTIONS.map(({ value, labelKey }) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    data-testid={`lb-period-${value}`}
                    onClick={() => setPeriod(value)}
                    className={cn(
                      'inline-flex min-h-[36px] items-center justify-center rounded-lg border px-2 py-1 text-xs font-medium transition-colors cursor-pointer',
                      period === value
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/60 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </CardContent>
      </Card>

      {/* Leaderboard Table / States */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Trophy className="size-4 text-primary" aria-hidden="true" />
              <span>
                {activeGame
                  ? (activeGame.localized[locale]?.title ?? activeGame.localized.en.title)
                  : ''}
                {activeMode
                  ? ` · ${activeMode.locales[locale]?.title ?? activeMode.locales.en.title}`
                  : ''}
              </span>
            </CardTitle>
            <CardDescription className="flex flex-wrap items-center gap-2 text-xs">
              <span
                data-testid="lb-sort-direction"
                className="inline-flex items-center gap-1 text-muted-foreground"
              >
                {activeMode?.sortOrder === 'asc' ? (
                  <ArrowUp className="size-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <ArrowDown className="size-3.5 text-primary" aria-hidden="true" />
                )}
                <span>{sortDirectionLabel}</span>
              </span>
              {data ? (
                <Badge variant="outline" className="font-mono text-[11px]">
                  {t('leaderboards.playersCount', { count: data.total_players })}
                </Badge>
              ) : null}
              {typeof data?.current_user_rank === 'number' ? (
                <Badge variant="default" className="font-mono text-[11px]">
                  {t('leaderboards.yourRank', { rank: data.current_user_rank })}
                </Badge>
              ) : null}
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          {isGuestRestrictedScope ? (
            <div
              data-testid="lb-guest-prompt"
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-canvas/60 px-6 py-10 text-center"
            >
              <Trophy className="size-8 text-primary" aria-hidden="true" />
              <p className="text-base font-semibold text-foreground">
                {t('leaderboards.guestPrompt.title', { scope: scopeLabel })}
              </p>
              <p className="max-w-md text-xs sm:text-sm text-muted-foreground">
                {t('leaderboards.guestPrompt.description')}
              </p>
              <Button
                size="sm"
                onClick={() => {
                  void login('/leaderboards');
                }}
                data-testid="lb-guest-signin-cta"
              >
                <LogIn className="size-4" aria-hidden="true" />
                <span>{t('leaderboards.guestPrompt.cta')}</span>
              </Button>
            </div>
          ) : isLoading ? (
            <div
              data-testid="lb-loading"
              className="flex items-center justify-center py-10 text-sm text-muted-foreground"
            >
              {t('leaderboards.loading')}
            </div>
          ) : isError ? (
            <div
              data-testid="lb-error"
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border py-10 text-center"
            >
              <p className="text-sm font-semibold text-foreground">
                {t('leaderboards.errorTitle')}
              </p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{t('leaderboards.retry')}</span>
              </Button>
            </div>
          ) : !data || data.entries.length === 0 ? (
            <div
              data-testid="lb-empty"
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-10 text-center"
            >
              <p className="text-sm font-semibold text-foreground">
                {t('leaderboards.emptyTitle')}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t('leaderboards.emptyDescription')}
              </p>
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm" data-testid="lb-table">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="py-2.5 pr-3 font-medium">{t('leaderboards.column.rank')}</th>
                    <th className="py-2.5 px-3 font-medium">{t('leaderboards.column.player')}</th>
                    <th className="hidden sm:table-cell py-2.5 px-3 font-medium">
                      {t('leaderboards.column.device')}
                    </th>
                    <th
                      data-testid="lb-score-column-header"
                      className="py-2.5 pl-3 text-right font-medium"
                    >
                      {scoreColumnHeader}
                    </th>
                    <th className="py-2.5 pl-3 text-right font-medium">
                      {t('leaderboards.column.replay')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.entries.map((entry) => {
                    const formattedValue = formatLeaderboardValue(entry, activeMode);
                    return (
                      <tr
                        key={`${entry.rank}-${entry.user_id}`}
                        data-testid={`lb-row-${entry.rank}`}
                        className={cn(
                          'transition-colors hover:bg-elevated/50',
                          entry.is_current_user && 'bg-primary/10',
                        )}
                      >
                        <td className="py-3 pr-3 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                          #{entry.rank}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate font-medium text-foreground">
                              {entry.display_name}
                            </span>
                            <span className="hidden md:inline truncate font-mono text-xs text-muted-foreground">
                              @{entry.username}
                            </span>
                            {entry.is_current_user ? (
                              <Badge variant="default" className="text-[10px]">
                                {t('leaderboards.youBadge')}
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="hidden sm:table-cell py-3 px-3 text-xs text-muted-foreground">
                          {entry.device === 'mobile' ? (
                            <span className="inline-flex items-center gap-1">
                              <Smartphone className="size-3.5" aria-hidden="true" />
                              <span>{t('leaderboards.device.mobile')}</span>
                            </span>
                          ) : entry.device === 'desktop' ? (
                            <span className="inline-flex items-center gap-1">
                              <Monitor className="size-3.5" aria-hidden="true" />
                              <span>{t('leaderboards.device.desktop')}</span>
                            </span>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono font-semibold text-foreground tabular-nums">
                          {formattedValue}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          {entry.run_id && activeGame && activeMode ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              data-testid={`lb-watch-replay-${entry.rank}`}
                              aria-label={t('leaderboards.watchReplayAria', {
                                player: entry.display_name,
                              })}
                              onClick={() =>
                                setActiveReplay({
                                  runId: entry.run_id as string,
                                  gameSlug: activeGame.slug,
                                  modeId: activeMode.id,
                                  playerName: entry.display_name,
                                  username: entry.username,
                                  scoreLabel: formattedValue,
                                })
                              }
                              className="h-7 gap-1.5 px-2.5 text-xs"
                            >
                              <Film className="size-3.5" aria-hidden="true" />
                              <span className="hidden sm:inline">
                                {t('leaderboards.watchReplay')}
                              </span>
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <ReplayViewerModal
        open={Boolean(activeReplay)}
        target={activeReplay}
        onClose={() => setActiveReplay(null)}
      />
    </div>
  );
}

export function LeaderboardsRoutePage() {
  const search = useSearch({ strict: false }) as { game?: string; mode?: string };
  return <LeaderboardsPage initialGameSlug={search.game} initialModeId={search.mode} />;
}
