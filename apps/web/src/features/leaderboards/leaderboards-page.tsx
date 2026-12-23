import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import {
  ArrowDown,
  ArrowUp,
  Crown,
  Film,
  LogIn,
  Medal,
  Monitor,
  Play,
  RotateCcw,
  Smartphone,
  Trophy,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GameCoverArt } from '@/components/game-cover-art';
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
import { type CatalogGameMode, getCatalogGames, mergeCatalogWithRemote } from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

const SCOPE_OPTIONS: ReadonlyArray<{
  readonly value: LeaderboardScope;
  readonly labelKey: LocaleKey;
}> = [
  { value: 'all', labelKey: 'leaderboards.scope.all' },
  { value: 'friends', labelKey: 'leaderboards.scope.friends' },
  { value: 'around_me', labelKey: 'leaderboards.scope.around_me' },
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

function getPlayerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'GH';
  if (parts.length === 1) return (parts[0] ?? 'GH').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

function rankBadgeStyle(rank: number): string {
  if (rank === 1) {
    return 'border-amber-400/50 bg-amber-400/15 text-amber-400';
  }
  if (rank === 2) {
    return 'border-slate-300/45 bg-slate-300/15 text-slate-300';
  }
  if (rank === 3) {
    return 'border-orange-400/45 bg-orange-400/15 text-orange-400';
  }
  return 'border-transparent bg-transparent text-muted-foreground';
}

function podiumCardStyle(rank: number): string {
  if (rank === 1) {
    return 'border-amber-400/45 bg-gradient-to-b from-amber-500/12 via-surface to-surface sm:order-2 sm:-mt-2 shadow-md shadow-amber-500/5';
  }
  if (rank === 2) {
    return 'border-slate-300/35 bg-gradient-to-b from-slate-400/10 via-surface to-surface sm:order-1';
  }
  return 'border-orange-400/35 bg-gradient-to-b from-orange-500/10 via-surface to-surface sm:order-3';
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
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-amber-500/8 p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5 min-w-0">
          {activeGame ? (
            <div className="hidden sm:block h-14 w-24 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-elevated shadow-xs">
              <GameCoverArt slug={activeGame.slug} className="h-full w-full object-cover" />
            </div>
          ) : null}
          <div className="space-y-1 min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {t('leaderboards.title')}
            </h1>
            <p className="text-sm text-muted-foreground">{t('leaderboards.subtitle')}</p>
          </div>
        </div>

        {activeGame && activeMode ? (
          <Button variant="default" size="sm" asChild className="w-fit shrink-0 shadow-xs">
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

      {/* Compact Dropdown Filters */}
      <Card>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.selectGame')}
              </span>
              <select
                data-testid="leaderboard-game-select"
                value={activeGame?.slug ?? ''}
                onChange={(e) => {
                  const nextSlug = e.target.value;
                  setSelectedSlug(nextSlug);
                  const nextGame = games.find((g) => g.slug === nextSlug);
                  if (nextGame?.modes[0]) {
                    setSelectedModeId(nextGame.modes[0].id);
                  }
                }}
                className="flex h-9 w-full rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                {games.map((game) => {
                  const copy = game.localized[locale] ?? game.localized.en;
                  return (
                    <option key={game.slug} value={game.slug}>
                      {copy.title}
                    </option>
                  );
                })}
              </select>
            </label>

            {activeGame && activeGame.modes.length > 0 ? (
              <label className="space-y-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t('leaderboards.selectMode')}
                </span>
                <select
                  data-testid="leaderboard-mode-select"
                  value={activeMode?.id ?? ''}
                  onChange={(e) => setSelectedModeId(e.target.value)}
                  className="flex h-9 w-full rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  {activeGame.modes.map((mode) => {
                    const copy = mode.locales[locale] ?? mode.locales.en;
                    return (
                      <option key={mode.id} value={mode.id}>
                        {copy.title}
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : null}

            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.scope')}
              </span>
              <select
                data-testid="leaderboard-scope-select"
                value={scope}
                onChange={(e) => setScope(e.target.value as LeaderboardScope)}
                className="flex h-9 w-full rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                {SCOPE_OPTIONS.map(({ value, labelKey }) => (
                  <option key={value} value={value}>
                    {t(labelKey)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.device')}
              </span>
              <select
                data-testid="leaderboard-device-select"
                value={device}
                onChange={(e) => setDevice(e.target.value as LeaderboardDevice)}
                className="flex h-9 w-full rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                {DEVICE_OPTIONS.map(({ value, labelKey }) => (
                  <option key={value} value={value}>
                    {t(labelKey)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                {t('leaderboards.filter.period')}
              </span>
              <select
                data-testid="leaderboard-period-select"
                value={period}
                onChange={(e) => setPeriod(e.target.value as LeaderboardPeriod)}
                className="flex h-9 w-full rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                {PERIOD_OPTIONS.map(({ value, labelKey }) => (
                  <option key={value} value={value}>
                    {t(labelKey)}
                  </option>
                ))}
              </select>
            </label>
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
            <div className="space-y-5">
              {/* Top-3 Podium for global scope */}
              {scope === 'all' && data.entries.length >= 2 ? (
                <div
                  data-testid="lb-podium"
                  className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end pt-1"
                >
                  {data.entries.slice(0, 3).map((entry) => {
                    const formattedValue = formatLeaderboardValue(entry, activeMode);
                    return (
                      <div
                        key={`podium-${entry.rank}-${entry.user_id}`}
                        className={cn(
                          'relative flex flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-colors',
                          podiumCardStyle(entry.rank),
                          entry.is_current_user && 'ring-1 ring-primary/60',
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          {entry.rank === 1 ? (
                            <Crown className="size-4 text-amber-400" aria-hidden="true" />
                          ) : (
                            <Medal
                              className={cn(
                                'size-4',
                                entry.rank === 2 ? 'text-slate-300' : 'text-orange-400',
                              )}
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-mono text-xs font-bold tabular-nums text-muted-foreground">
                            #{entry.rank}
                          </span>
                        </div>

                        <div className="flex size-11 items-center justify-center overflow-hidden rounded-full border border-border bg-elevated text-xs font-bold text-foreground">
                          {entry.avatar_url ? (
                            <img
                              src={entry.avatar_url}
                              alt={entry.display_name}
                              className="size-full object-cover"
                            />
                          ) : (
                            getPlayerInitials(entry.display_name)
                          )}
                        </div>

                        <div className="min-w-0 max-w-full">
                          <Link
                            to="/u/$username"
                            params={{ username: entry.username }}
                            className="block truncate text-sm font-semibold text-foreground hover:text-primary transition-colors"
                          >
                            {entry.display_name}
                          </Link>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            @{entry.username}
                          </p>
                        </div>

                        <div className="font-mono text-lg font-bold tracking-tight text-foreground tabular-nums">
                          {formattedValue}
                        </div>

                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                          {entry.device === 'mobile' ? (
                            <Smartphone className="size-3.5" aria-hidden="true" />
                          ) : entry.device === 'desktop' ? (
                            <Monitor className="size-3.5" aria-hidden="true" />
                          ) : null}
                          {entry.is_current_user ? (
                            <Badge variant="default" className="text-[10px]">
                              {t('leaderboards.youBadge')}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Structured Leaderboard Table */}
              <div className="w-full overflow-x-auto rounded-xl border border-border bg-canvas/40">
                <table
                  className="w-full min-w-[360px] border-collapse text-left text-sm sm:table-fixed"
                  data-testid="lb-table"
                >
                  <thead>
                    <tr className="border-b border-border bg-surface/80 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <th className="w-14 sm:w-16 py-2.5 pl-3 pr-2 font-semibold">
                        {t('leaderboards.column.rank')}
                      </th>
                      <th className="py-2.5 px-2 sm:px-3 font-semibold">
                        {t('leaderboards.column.player')}
                      </th>
                      <th className="hidden sm:table-cell w-28 py-2.5 px-3 font-semibold">
                        {t('leaderboards.column.device')}
                      </th>
                      <th
                        data-testid="lb-score-column-header"
                        className="w-24 sm:w-32 py-2.5 px-2 sm:px-3 text-right font-semibold"
                      >
                        {scoreColumnHeader}
                      </th>
                      <th className="w-14 sm:w-28 py-2.5 pl-2 pr-3 text-right font-semibold">
                        {t('leaderboards.column.replay')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {data.entries.map((entry) => {
                      const formattedValue = formatLeaderboardValue(entry, activeMode);
                      const isTop3 = entry.rank >= 1 && entry.rank <= 3;
                      return (
                        <tr
                          key={`${entry.rank}-${entry.user_id}`}
                          data-testid={`lb-row-${entry.rank}`}
                          className={cn(
                            'transition-colors hover:bg-elevated/50',
                            entry.is_current_user &&
                              'bg-primary/10 shadow-[inset_3px_0_0_var(--color-primary)]',
                          )}
                        >
                          <td className="py-2.5 pl-3 pr-2">
                            <span
                              className={cn(
                                'inline-flex h-6 min-w-8 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-semibold tabular-nums',
                                rankBadgeStyle(entry.rank),
                                !isTop3 && 'justify-start px-0',
                              )}
                            >
                              #{entry.rank}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 sm:px-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-elevated text-[11px] font-bold text-foreground">
                                {entry.avatar_url ? (
                                  <img
                                    src={entry.avatar_url}
                                    alt={entry.display_name}
                                    className="size-full object-cover"
                                  />
                                ) : (
                                  getPlayerInitials(entry.display_name)
                                )}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Link
                                    to="/u/$username"
                                    params={{ username: entry.username }}
                                    className="truncate font-medium text-foreground hover:text-primary transition-colors"
                                  >
                                    {entry.display_name}
                                  </Link>
                                  {entry.is_current_user ? (
                                    <Badge variant="default" className="shrink-0 text-[10px]">
                                      {t('leaderboards.youBadge')}
                                    </Badge>
                                  ) : null}
                                </div>
                                <span className="hidden md:block truncate font-mono text-[11px] text-muted-foreground">
                                  @{entry.username}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="hidden sm:table-cell py-2.5 px-3 text-xs text-muted-foreground">
                            {entry.device === 'mobile' ? (
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[11px]">
                                <Smartphone className="size-3" aria-hidden="true" />
                                <span>{t('leaderboards.device.mobile')}</span>
                              </span>
                            ) : entry.device === 'desktop' ? (
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[11px]">
                                <Monitor className="size-3" aria-hidden="true" />
                                <span>{t('leaderboards.device.desktop')}</span>
                              </span>
                            ) : (
                              <span className="text-muted-foreground/50">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 sm:px-3 text-right font-mono text-sm font-bold text-foreground tabular-nums">
                            {formattedValue}
                          </td>
                          <td className="py-2.5 pl-2 pr-3 text-right">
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
                                className="h-7 gap-1.5 px-2 sm:px-2.5 text-xs"
                              >
                                <Film className="size-3.5" aria-hidden="true" />
                                <span className="hidden sm:inline">
                                  {t('leaderboards.watchReplay')}
                                </span>
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground/40">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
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
