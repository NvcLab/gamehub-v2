import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Clock, Flame, Gamepad2, History, Star, Swords } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GameCoverArt } from '@/components/game-cover-art';
import { Button } from '@/components/ui/button';
import { GuestBanner } from '@/features/home/guest-banner';
import { MvpGamesGrid } from '@/features/home/mvp-games-grid';
import { fetchDailyToday, fetchGamesCatalog } from '@/lib/api';
import { type CatalogGameItem, getCatalogGames, mergeCatalogWithRemote } from '@/lib/game-catalog';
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
  const copy = game.localized[locale] ?? game.localized.en;

  return (
    <div
      data-game-accent={game.accent}
      className="game-accent-card group relative flex min-w-[220px] sm:min-w-0 shrink-0 items-center justify-between gap-2.5 overflow-hidden rounded-xl border border-border bg-surface p-2 pr-2.5 transition-all hover:-translate-y-0.5 hover:shadow-sm"
    >
      <Link
        to="/games/$slug"
        params={{ slug: game.slug }}
        className="flex min-w-0 flex-1 items-center gap-2.5 focus-visible:outline-none"
      >
        <span className="relative h-10 w-14 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-elevated">
          <GameCoverArt
            slug={game.slug}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{copy.title}</p>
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

      <section aria-label={t('hero.badge')} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-indigo-500/8 p-5 shadow-xs sm:p-6 lg:col-span-7">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                <Gamepad2 className="size-3.5" aria-hidden="true" />
                {t('hero.badge')}
              </span>
              <span className="rounded-full border border-border/80 bg-elevated/80 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
                {allGames.filter((g) => g.enabled).length} {locale === 'ru' ? 'игр' : 'games'}
              </span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {t('hero.title')}
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed max-w-xl">
              {t('hero.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button asChild size="default" className="shadow-xs">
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
          className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border bg-surface shadow-xs lg:col-span-5"
        >
          {primaryDailyGame ? (
            <div className="relative h-24 w-full overflow-hidden border-b border-border/60">
              <GameCoverArt slug={primaryDailyGame.slug} className="h-full w-full object-cover" />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
              <div className="absolute inset-x-4 bottom-2.5 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                    <Flame className="size-3.5" aria-hidden="true" />
                    <span>{t('home.dailySpotlight.eyebrow')}</span>
                  </p>
                  <h2 className="truncate text-base font-bold tracking-tight text-white">
                    {(primaryDailyGame.localized[locale] ?? primaryDailyGame.localized.en).title}
                    {primaryDaily ? ` · ${primaryDaily.mode_id}` : ''}
                  </h2>
                </div>
                <div className="shrink-0 rounded-lg border border-white/20 bg-black/55 px-2.5 py-1 text-right backdrop-blur-xs">
                  <span className="flex items-center justify-end gap-1 text-[10px] text-white/75">
                    <Clock className="size-2.5" aria-hidden="true" />
                    <span>{t('home.dailySpotlight.resetsIn')}</span>
                  </span>
                  <span className="font-mono text-xs font-bold text-white tabular-nums">
                    {countdown}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          <div className="flex flex-1 flex-col justify-between gap-3 p-4 sm:px-5">
            <p className="text-xs text-muted-foreground">
              {dailyToday && dailyToday.challenges.length > 0
                ? t('home.dailySpotlight.count', { count: dailyToday.challenges.length })
                : t('home.dailySpotlight.fallback')}
            </p>

            <div className="flex items-center justify-between gap-2">
              {dailyToday?.streak?.current_streak ? (
                <span className="rounded-full bg-amber-500/12 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                  {t('home.dailySpotlight.streak', { days: dailyToday.streak.current_streak })}
                </span>
              ) : (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  UTC 00:00
                </span>
              )}
              <Button variant="default" size="sm" asChild className="h-8 px-3.5 text-xs">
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
