import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  History,
  Play,
  Snowflake,
  Trophy,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  fetchDailyArchive,
  fetchDailyToday,
  fetchGamesCatalog,
  fetchSeasonLeaderboard,
} from '@/lib/api';
import { getCatalogGames, mergeCatalogWithRemote, resolveGameIcon } from '@/lib/game-catalog';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';

const ARCHIVE_MAX_DAYS_BACK = 30;

function formatUtcDateOffset(daysBack: number, nowMs = Date.now()): string {
  const date = new Date(nowMs);
  const utcMs = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysBack);
  return new Date(utcMs).toISOString().slice(0, 10);
}

function formatSecondsHms(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = String(Math.floor(safe / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const seconds = String(safe % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function computeSecondsUntilUtcMidnight(nowMs: number): number {
  const now = new Date(nowMs);
  const nextUtcMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
  );
  return Math.max(0, Math.floor((nextUtcMidnight - nowMs) / 1000));
}

export function DailyPage() {
  const { locale, t } = useI18n();
  const mode = useAuthStore((state) => state.mode);
  const user = useAuthStore((state) => state.user);
  const isAuthenticated = (mode === 'oidc' || mode === 'telegram_miniapp') && user !== null;

  const [daysBack, setDaysBack] = useState(1);
  const [secondsLeft, setSecondsLeft] = useState(() => computeSecondsUntilUtcMidnight(Date.now()));

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
  });

  const {
    data: dailyToday,
    isLoading: dailyLoading,
    isError: dailyError,
    refetch: refetchDaily,
  } = useQuery({
    queryKey: ['daily', 'today', user?.id ?? 'guest'],
    queryFn: ({ signal }) => fetchDailyToday(signal),
    retry: false,
    staleTime: 30_000,
  });

  const archiveDate = useMemo(() => formatUtcDateOffset(daysBack), [daysBack]);

  const {
    data: archiveData,
    isLoading: archiveLoading,
    isError: archiveError,
    refetch: refetchArchive,
  } = useQuery({
    queryKey: ['daily', 'archive', archiveDate],
    queryFn: ({ signal }) => fetchDailyArchive(archiveDate, signal),
    retry: false,
    staleTime: 5 * 60_000,
  });

  const {
    data: seasonLeaderboard,
    isLoading: seasonLoading,
    isError: seasonError,
    refetch: refetchSeason,
  } = useQuery({
    queryKey: ['leaderboards', 'platform', 'season', user?.id ?? 'guest'],
    queryFn: ({ signal }) => fetchSeasonLeaderboard({ limit: 10 }, signal),
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (typeof dailyToday?.seconds_until_reset === 'number') {
      setSecondsLeft(Math.max(0, dailyToday.seconds_until_reset));
    }
  }, [dailyToday?.seconds_until_reset]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : computeSecondsUntilUtcMidnight(Date.now())));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const gamesBySlug = useMemo(() => {
    const merged = mergeCatalogWithRemote(getCatalogGames(), remoteCatalog?.games);
    return new Map(merged.map((game) => [game.slug, game]));
  }, [remoteCatalog?.games]);

  const todayUtcDate = dailyToday?.date ?? formatUtcDateOffset(0);
  const streak = dailyToday?.streak ?? null;
  const currentStreak = streak?.current_streak ?? 0;
  const freezesLeft = streak?.freezes_left ?? 0;
  const completedToday = streak?.completed_today ?? false;

  return (
    <div className="space-y-6" data-testid="daily-page">
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:col-span-7">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                <Flame className="size-3.5" aria-hidden="true" />
                <span>{t('daily.countdown.utcDate', { date: todayUtcDate })}</span>
              </span>
              {isAuthenticated ? (
                <Badge variant={completedToday ? 'success' : 'secondary'}>
                  {completedToday ? t('daily.streak.completedToday') : t('daily.streak.openToday')}
                </Badge>
              ) : null}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {t('daily.title')}
            </h1>
            <p className="text-sm text-muted-foreground">{t('daily.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="inline-flex items-center gap-2.5 rounded-lg border border-border bg-elevated px-3 py-2">
              <Clock className="size-4 text-primary shrink-0" aria-hidden="true" />
              <div className="flex items-baseline gap-2">
                <span className="text-xs text-muted-foreground">{t('daily.countdown.label')}</span>
                <span
                  data-testid="daily-utc-countdown"
                  className="font-mono text-base font-semibold text-foreground tabular-nums"
                >
                  {formatSecondsHms(secondsLeft)}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:col-span-5">
          <div className="flex flex-col justify-between rounded-xl border border-border bg-canvas/70 p-3.5">
            <p className="text-xs font-medium text-muted-foreground">{t('daily.streak.title')}</p>
            <div className="mt-2 flex items-center gap-2">
              <Flame className="size-5 text-amber-500 shrink-0" aria-hidden="true" />
              <span
                data-testid="daily-streak-count"
                className="font-mono text-2xl font-semibold text-foreground tabular-nums"
              >
                {t('daily.streak.days', { days: currentStreak })}
              </span>
            </div>
            {!isAuthenticated ? (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {t('daily.streak.guestHint')}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-border bg-canvas/70 p-3.5">
            <p className="text-xs font-medium text-muted-foreground">
              {t('profile.streak.freezesLabel')}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <Snowflake className="size-5 text-sky-500 shrink-0" aria-hidden="true" />
              <span
                data-testid="daily-freezes-left"
                className="font-mono text-2xl font-semibold text-foreground tabular-nums"
              >
                {freezesLeft}
              </span>
            </div>
            <p className="mt-2 font-mono text-[11px] text-muted-foreground tabular-nums">
              {t('daily.streak.freezes', { count: freezesLeft })}
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="daily-today-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="daily-today-heading" className="text-lg font-semibold tracking-tight">
            {t('daily.today.heading')}
          </h2>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {todayUtcDate}
          </span>
        </div>

        {dailyLoading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-testid="daily-today-loading">
            {[1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="h-44 rounded-xl border border-border bg-surface animate-pulse"
              />
            ))}
          </div>
        ) : dailyError ? (
          <Card data-testid="daily-today-error">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <p className="text-sm text-muted-foreground">{t('daily.today.error')}</p>
              <Button variant="outline" size="sm" onClick={() => void refetchDaily()}>
                {t('daily.today.retry')}
              </Button>
            </CardContent>
          </Card>
        ) : !dailyToday || dailyToday.challenges.length === 0 ? (
          <Card data-testid="daily-today-empty">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {t('daily.today.empty')}
            </CardContent>
          </Card>
        ) : (
          <div
            className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fit,minmax(300px,1fr))]"
            data-testid="daily-today-grid"
          >
            {dailyToday.challenges.map((challenge) => {
              const game = gamesBySlug.get(challenge.game_slug);
              const Icon = resolveGameIcon(game?.icon ?? 'Gamepad2');
              const gameTitle = game
                ? (game.localized[locale] ?? game.localized.en).title
                : challenge.game_slug;
              const matchedMode = game?.modes.find((m) => m.id === challenge.mode_id);
              const modeTitle = matchedMode
                ? (matchedMode.locales[locale] ?? matchedMode.locales.en).title
                : challenge.mode_id;
              const isCompleted =
                typeof challenge.user_best_score === 'number' ||
                typeof challenge.user_rank === 'number';

              return (
                <Card
                  key={`${challenge.game_slug}:${challenge.mode_id}`}
                  data-game-accent={game?.accent ?? 'indigo'}
                  data-testid={`daily-challenge-card-${challenge.game_slug}`}
                  className="game-accent-card relative overflow-hidden pl-1"
                >
                  <span
                    aria-hidden="true"
                    className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                  />
                  <CardHeader className="space-y-2 pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="game-accent-surface flex size-9 shrink-0 items-center justify-center rounded-lg border">
                          <Icon className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <CardTitle className="truncate text-base">{gameTitle}</CardTitle>
                          <CardDescription className="truncate text-xs">
                            {modeTitle}
                          </CardDescription>
                        </div>
                      </div>
                      <Badge variant={isCompleted ? 'success' : 'outline'} className="shrink-0">
                        {isCompleted ? (
                          <>
                            <CheckCircle2 className="size-3" aria-hidden="true" />
                            <span>{t('daily.card.completed')}</span>
                          </>
                        ) : (
                          <span>{t('daily.card.open')}</span>
                        )}
                      </Badge>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-canvas/70 p-2.5">
                      <div>
                        <p className="text-[11px] text-muted-foreground">
                          {t('daily.card.bestScore')}
                        </p>
                        <p className="font-mono text-sm font-semibold text-foreground tabular-nums">
                          {typeof challenge.user_best_score === 'number'
                            ? challenge.user_best_score.toLocaleString()
                            : t('daily.card.noScore')}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] text-muted-foreground">{t('daily.card.seed')}</p>
                        <p className="truncate font-mono text-xs text-foreground tabular-nums">
                          {challenge.seed}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        <Users className="size-3.5" aria-hidden="true" />
                        <span>
                          {typeof challenge.user_rank === 'number'
                            ? t('daily.card.rank', {
                                rank: challenge.user_rank,
                                total: challenge.total_players,
                              })
                            : t('daily.card.participants', { count: challenge.total_players })}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button asChild size="sm" className="flex-1">
                        <Link
                          to="/games/$slug"
                          params={{ slug: challenge.game_slug }}
                          search={{ mode: challenge.mode_id, daily: true }}
                          data-testid={`daily-play-${challenge.game_slug}`}
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          <span>{t('daily.card.play')}</span>
                        </Link>
                      </Button>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          to="/leaderboards"
                          search={{ game: challenge.game_slug, mode: challenge.mode_id }}
                        >
                          <Trophy className="size-3.5" aria-hidden="true" />
                          <span>{t('daily.card.leaderboard')}</span>
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-6" data-testid="daily-archive-section">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="size-4 text-primary" aria-hidden="true" />
                <CardTitle>{t('daily.archive.heading')}</CardTitle>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setDaysBack((prev) => Math.min(ARCHIVE_MAX_DAYS_BACK, prev + 1))}
                  disabled={daysBack >= ARCHIVE_MAX_DAYS_BACK}
                  aria-label={t('daily.archive.prevDay')}
                  data-testid="archive-prev-day"
                  className="size-8"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Button>
                <span
                  data-testid="archive-selected-date"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-canvas px-2.5 font-mono text-xs text-foreground tabular-nums"
                >
                  <Calendar className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>{archiveDate}</span>
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setDaysBack((prev) => Math.max(1, prev - 1))}
                  disabled={daysBack <= 1}
                  aria-label={t('daily.archive.nextDay')}
                  data-testid="archive-next-day"
                  className="size-8"
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <CardDescription>{t('daily.archive.subtitle')}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-2.5">
            {archiveLoading ? (
              <div className="space-y-2">
                <div className="h-14 rounded-lg bg-elevated animate-pulse" />
                <div className="h-14 rounded-lg bg-elevated animate-pulse" />
              </div>
            ) : archiveError ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <p className="text-xs text-muted-foreground">
                  {t('daily.archive.error', { date: archiveDate })}
                </p>
                <Button variant="outline" size="sm" onClick={() => void refetchArchive()}>
                  {t('daily.today.retry')}
                </Button>
              </div>
            ) : !archiveData || archiveData.challenges.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {t('daily.archive.empty', { date: archiveDate })}
              </p>
            ) : (
              archiveData.challenges.map((item) => {
                const game = gamesBySlug.get(item.game_slug);
                const Icon = resolveGameIcon(game?.icon ?? 'Gamepad2');
                const gameTitle = game
                  ? (game.localized[locale] ?? game.localized.en).title
                  : item.game_slug;

                return (
                  <div
                    key={`${archiveDate}:${item.game_slug}:${item.mode_id}`}
                    data-game-accent={game?.accent ?? 'indigo'}
                    data-testid={`archive-item-${item.game_slug}`}
                    className="relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border border-border bg-canvas/60 px-3.5 py-2.5 pl-4"
                  >
                    <span
                      aria-hidden="true"
                      className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                    />
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="game-accent-surface flex size-8 shrink-0 items-center justify-center rounded-lg border">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-foreground">
                            {gameTitle}
                          </p>
                          <Badge variant="outline" className="text-[10px]">
                            {t('daily.archive.practiceBadge')}
                          </Badge>
                        </div>
                        <p className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                          {item.mode_id} · {item.seed}
                        </p>
                      </div>
                    </div>

                    <Button variant="outline" size="sm" asChild className="h-8 px-2.5 text-xs">
                      <Link
                        to="/games/$slug"
                        params={{ slug: item.game_slug }}
                        search={{ mode: item.mode_id }}
                      >
                        <span>{t('daily.archive.practiceAction')}</span>
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-6" data-testid="daily-season-leaderboard">
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="size-4 text-primary" aria-hidden="true" />
                <CardTitle>{t('daily.season.heading')}</CardTitle>
              </div>
              <Button variant="ghost" size="sm" asChild className="h-8 px-2 text-xs">
                <Link to="/leaderboards">
                  <span>{t('daily.season.viewAll')}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
            {seasonLeaderboard ? (
              <CardDescription>
                {t('daily.season.subtitle', {
                  season: seasonLeaderboard.season_name,
                  count: seasonLeaderboard.total_players,
                })}
              </CardDescription>
            ) : null}
          </CardHeader>

          <CardContent className="space-y-3">
            {seasonLeaderboard?.me ? (
              <div
                data-testid="season-leaderboard-me"
                className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 font-mono text-xs text-foreground tabular-nums"
              >
                {t('daily.season.yourStanding', {
                  rank: seasonLeaderboard.me.rank,
                  total: seasonLeaderboard.me.total_players,
                  level: seasonLeaderboard.me.seasonal_level,
                  xp: seasonLeaderboard.me.seasonal_xp.toLocaleString(),
                })}
              </div>
            ) : null}

            {seasonLoading ? (
              <div className="space-y-2">
                <div className="h-10 rounded-lg bg-elevated animate-pulse" />
                <div className="h-10 rounded-lg bg-elevated animate-pulse" />
                <div className="h-10 rounded-lg bg-elevated animate-pulse" />
              </div>
            ) : seasonError ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <p className="text-xs text-muted-foreground">{t('daily.season.error')}</p>
                <Button variant="outline" size="sm" onClick={() => void refetchSeason()}>
                  {t('daily.today.retry')}
                </Button>
              </div>
            ) : !seasonLeaderboard || seasonLeaderboard.entries.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {t('daily.season.empty')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-2 font-medium">{t('daily.season.column.rank')}</th>
                      <th className="py-2 px-2 font-medium">{t('daily.season.column.player')}</th>
                      <th className="py-2 px-2 text-right font-medium">
                        {t('daily.season.column.level')}
                      </th>
                      <th className="py-2 pl-2 text-right font-medium">
                        {t('daily.season.column.xp')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {seasonLeaderboard.entries.map((entry) => (
                      <tr
                        key={entry.user_id}
                        data-testid={`season-row-${entry.username}`}
                        className={entry.is_me ? 'bg-primary/10' : undefined}
                      >
                        <td className="py-2 pr-2 font-mono font-semibold text-foreground tabular-nums">
                          #{entry.rank}
                        </td>
                        <td className="py-2 px-2 min-w-0">
                          <Link
                            to="/u/$username"
                            params={{ username: entry.username }}
                            className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary transition-colors"
                          >
                            <span className="truncate max-w-36">{entry.display_name}</span>
                            {entry.is_me ? (
                              <Badge variant="default" className="text-[10px] px-1.5 py-0">
                                {t('leaderboards.youBadge')}
                              </Badge>
                            ) : null}
                          </Link>
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-muted-foreground tabular-nums">
                          {t('profile.levelBadge', { level: entry.seasonal_level })}
                        </td>
                        <td className="py-2 pl-2 text-right font-mono font-medium text-foreground tabular-nums">
                          {entry.seasonal_xp.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
