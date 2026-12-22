import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Clock, Flame, History, Star, Swords } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { GuestBanner } from '@/features/home/guest-banner';
import { MvpGamesGrid } from '@/features/home/mvp-games-grid';
import { fetchDailyToday, fetchGamesCatalog } from '@/lib/api';
import {
  type CatalogGameItem,
  getCatalogGames,
  mergeCatalogWithRemote,
  resolveGameIcon,
} from '@/lib/game-catalog';
import { useLibraryStore } from '@/stores/library-store';
import { useI18n } from '@/stores/locale-store';

function formatUtcCountdown(nowMs: number): string {
  const nextUtcMidnight = Date.UTC(
    new Date(nowMs).getUTCFullYear(),
    new Date(nowMs).getUTCMonth(),
    new Date(nowMs).getUTCDate() + 1,
    0,
    0,
    0,
  );
  const diffSec = Math.max(0, Math.floor((nextUtcMidnight - nowMs) / 1000));
  const hours = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const seconds = String(diffSec % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function QuickShelfCard({
  game,
  locale,
  meta,
  isFavorite,
  onToggleFavorite,
  favoriteAria,
}: {
  readonly game: CatalogGameItem;
  readonly locale: 'en' | 'ru';
  readonly meta: string;
  readonly isFavorite: boolean;
  readonly onToggleFavorite: () => void;
  readonly favoriteAria: string;
}) {
  const Icon = resolveGameIcon(game.icon);
  const copy = game.localized[locale] ?? game.localized.en;

  return (
    <div
      data-game-accent={game.accent}
      className="game-accent-card relative flex min-w-[210px] sm:min-w-0 shrink-0 items-center justify-between gap-2.5 overflow-hidden rounded-xl border border-border bg-surface px-3.5 py-2.5 pl-4"
    >
      <span aria-hidden="true" className="game-accent-rail absolute inset-y-0 left-0 w-[3px]" />
      <Link
        to="/games/$slug"
        params={{ slug: game.slug }}
        className="flex min-w-0 flex-1 items-center gap-2.5 focus-visible:outline-none"
      >
        <span className="game-accent-surface flex size-8 shrink-0 items-center justify-center rounded-lg border">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{copy.title}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
            {meta}
          </p>
        </div>
      </Link>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-pressed={isFavorite}
          aria-label={favoriteAria}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground cursor-pointer"
        >
          <Star
            className={isFavorite ? 'size-3.5 fill-amber-400 text-amber-400' : 'size-3.5'}
            aria-hidden="true"
          />
        </button>
        <Link
          to="/games/$slug"
          params={{ slug: game.slug }}
          aria-label={copy.title}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground"
        >
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function HomePage() {
  const { locale, t } = useI18n();
  const favorites = useLibraryStore((state) => state.favorites);
  const recent = useLibraryStore((state) => state.recent);
  const toggleFavorite = useLibraryStore((state) => state.toggleFavorite);
  const [countdown, setCountdown] = useState(() => formatUtcCountdown(Date.now()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdown(formatUtcCountdown(Date.now()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
  });

  const { data: dailyToday } = useQuery({
    queryKey: ['daily', 'today'],
    queryFn: ({ signal }) => fetchDailyToday(signal),
    retry: false,
    staleTime: 60_000,
  });

  const allGames = useMemo(() => {
    const localGames = getCatalogGames();
    return mergeCatalogWithRemote(localGames, remoteCatalog?.games);
  }, [remoteCatalog?.games]);

  const gamesBySlug = useMemo(() => new Map(allGames.map((game) => [game.slug, game])), [allGames]);

  const recentGames = useMemo(
    () =>
      recent
        .map((entry) => {
          const game = gamesBySlug.get(entry.slug);
          return game?.enabled ? { game, entry } : null;
        })
        .filter(
          (item): item is { game: CatalogGameItem; entry: (typeof recent)[number] } =>
            item !== null,
        )
        .slice(0, 4),
    [gamesBySlug, recent],
  );

  const favoriteGames = useMemo(
    () =>
      favorites
        .map((slug) => gamesBySlug.get(slug))
        .filter((game): game is CatalogGameItem => Boolean(game?.enabled))
        .slice(0, 8),
    [favorites, gamesBySlug],
  );

  const primaryDaily = dailyToday?.challenges[0] ?? null;
  const primaryDailyGame = primaryDaily
    ? (gamesBySlug.get(primaryDaily.game_slug) ?? null)
    : (allGames.find((g) => g.capabilities.daily && g.status === 'ready') ?? null);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  return (
    <div className="space-y-6">
      <GuestBanner />

      <section aria-label={t('hero.badge')} className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:col-span-7">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{t('hero.badge')}</p>
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {t('hero.title')}
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed max-w-xl">
              {t('hero.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button asChild size="default">
              <Link to="/daily">
                <Flame className="size-4" aria-hidden="true" />
                <span>{t('hero.ctaPlay')}</span>
              </Link>
            </Button>

            <Button asChild variant="outline" size="default">
              <Link to="/lobby">
                <Swords className="size-4" aria-hidden="true" />
                <span>{t('hero.ctaLobby')}</span>
              </Link>
            </Button>
          </div>
        </div>

        <div
          data-game-accent={primaryDailyGame?.accent ?? 'indigo'}
          data-testid="home-daily-spotlight"
          className="relative flex flex-col justify-between gap-3.5 overflow-hidden rounded-xl border border-border bg-surface p-5 pl-6 sm:p-6 sm:pl-7 lg:col-span-5"
        >
          <span aria-hidden="true" className="game-accent-rail absolute inset-y-0 left-0 w-[3px]" />
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                <Flame className="size-3.5" aria-hidden="true" />
                <span>{t('home.dailySpotlight.eyebrow')}</span>
              </p>
              <h2 className="truncate text-base font-semibold tracking-tight text-foreground">
                {primaryDailyGame
                  ? (primaryDailyGame.localized[locale] ?? primaryDailyGame.localized.en).title
                  : t('placeholder.daily.title')}
                {primaryDaily ? ` · ${primaryDaily.mode_id}` : ''}
              </h2>
              <p className="text-xs text-muted-foreground">
                {dailyToday && dailyToday.challenges.length > 0
                  ? t('home.dailySpotlight.count', { count: dailyToday.challenges.length })
                  : t('home.dailySpotlight.fallback')}
              </p>
            </div>
            <div className="shrink-0 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-right">
              <span className="flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                <Clock className="size-3" aria-hidden="true" />
                <span>{t('home.dailySpotlight.resetsIn')}</span>
              </span>
              <span className="font-mono text-xs font-medium text-foreground tabular-nums">
                {countdown}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            {dailyToday?.streak?.current_streak ? (
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {t('home.dailySpotlight.streak', { days: dailyToday.streak.current_streak })}
              </span>
            ) : (
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                UTC 00:00
              </span>
            )}
            <Button variant="outline" size="sm" asChild className="h-8 px-3 text-xs">
              {primaryDailyGame ? (
                <Link
                  to="/games/$slug"
                  params={{ slug: primaryDailyGame.slug }}
                  search={{
                    ...(primaryDaily?.mode_id ? { mode: primaryDaily.mode_id } : {}),
                    daily: true,
                  }}
                >
                  <span>{t('games.playAction')}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <Link to="/daily">
                  <span>{t('hero.ctaPlay')}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              )}
            </Button>
          </div>
        </div>
      </section>

      {recentGames.length > 0 ? (
        <section
          aria-labelledby="home-recent-heading"
          className="space-y-3"
          data-testid="home-recent-shelf"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="home-recent-heading"
              className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
            >
              <History className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>{t('home.shelves.recent')}</span>
              <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                {recentGames.length}
              </span>
            </h2>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible">
            {recentGames.map(({ game, entry }) => (
              <QuickShelfCard
                key={game.slug}
                game={game}
                locale={locale}
                meta={
                  entry.lastMode ? entry.lastMode : t('games.modesCount', { count: game.modeCount })
                }
                isFavorite={favoriteSet.has(game.slug)}
                onToggleFavorite={() => toggleFavorite(game.slug)}
                favoriteAria={t('games.favoriteToggleAria')}
              />
            ))}
          </div>
        </section>
      ) : null}

      {favoriteGames.length > 0 ? (
        <section
          aria-labelledby="home-favorites-heading"
          className="space-y-3"
          data-testid="home-favorites-shelf"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="home-favorites-heading"
              className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
            >
              <Star className="size-4 text-amber-400" aria-hidden="true" />
              <span>{t('home.shelves.favorites')}</span>
              <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                {favoriteGames.length}
              </span>
            </h2>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible">
            {favoriteGames.map((game) => (
              <QuickShelfCard
                key={game.slug}
                game={game}
                locale={locale}
                meta={t('games.modesCount', { count: game.modeCount })}
                isFavorite={true}
                onToggleFavorite={() => toggleFavorite(game.slug)}
                favoriteAria={t('games.favoriteToggleAria')}
              />
            ))}
          </div>
        </section>
      ) : null}

      <MvpGamesGrid />
    </div>
  );
}
