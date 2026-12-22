import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Flame, RotateCcw, Search, Swords, User, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { fetchGamesCatalog } from '@/lib/api';
import {
  CATALOG_FILTER_CATEGORIES,
  type CatalogFilterCategory,
  filterCatalogGames,
  getCatalogGames,
  mergeCatalogWithRemote,
  type RemoteGameOverride,
  resolveGameIcon,
} from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

const FILTER_LABEL_KEYS: Readonly<Record<CatalogFilterCategory, LocaleKey>> = {
  all: 'games.filter.all',
  arcade: 'games.filter.arcade',
  puzzle: 'games.filter.puzzle',
  strategy: 'games.filter.strategy',
  pvp: 'games.filter.pvp',
};

export interface MvpGamesGridProps {
  readonly remoteOverrides?: readonly RemoteGameOverride[];
}

export function MvpGamesGrid({ remoteOverrides }: MvpGamesGridProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<CatalogFilterCategory>('all');

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
    enabled: remoteOverrides === undefined,
  });

  const allGames = useMemo(() => {
    const localGames = getCatalogGames(remoteOverrides);
    if (remoteOverrides !== undefined) {
      return localGames;
    }
    return mergeCatalogWithRemote(localGames, remoteCatalog?.games);
  }, [remoteCatalog?.games, remoteOverrides]);
  const enabledCount = useMemo(() => allGames.filter((item) => item.enabled).length, [allGames]);

  const visibleGames = useMemo(
    () => filterCatalogGames(allGames, { query, filter: activeFilter, locale }),
    [allGames, query, activeFilter, locale],
  );

  const hasActiveFilters = query.trim().length > 0 || activeFilter !== 'all';

  return (
    <section aria-labelledby="mvp-games-heading" className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-3">
            <h2
              id="mvp-games-heading"
              className="text-lg font-semibold tracking-tight text-foreground sm:text-xl"
            >
              {t('games.sectionTitle')}
            </h2>
            <span
              data-testid="catalog-count"
              className="font-mono text-xs text-muted-foreground tabular-nums"
            >
              {t('games.countSummary', { visible: visibleGames.length, total: enabledCount })}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t('games.sectionSubtitle')}</p>
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('games.searchPlaceholder')}
            aria-label={t('games.searchAria')}
            data-testid="catalog-search-input"
            className="pl-9 pr-9"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('games.searchClearAria')}
              data-testid="catalog-search-clear"
              className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground cursor-pointer"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <fieldset
        aria-label={t('games.sectionTitle')}
        className="flex flex-wrap items-center gap-2 border-0 p-0 m-0"
      >
        {CATALOG_FILTER_CATEGORIES.map((category) => {
          const isSelected = activeFilter === category;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={isSelected}
              data-testid={`catalog-filter-${category}`}
              onClick={() => setActiveFilter(category)}
              className={cn(
                'inline-flex h-9 items-center rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isSelected
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-surface text-muted-foreground hover:bg-elevated hover:text-foreground',
              )}
            >
              {t(FILTER_LABEL_KEYS[category])}
            </button>
          );
        })}
      </fieldset>

      {visibleGames.length === 0 ? (
        <div
          data-testid="catalog-empty-state"
          className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-surface/60 px-6 py-12 text-center"
        >
          <p className="text-base font-medium text-foreground">{t('games.emptyTitle')}</p>
          <p className="max-w-md text-sm text-muted-foreground">{t('games.emptyDescription')}</p>
          {hasActiveFilters ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery('');
                setActiveFilter('all');
              }}
              data-testid="catalog-reset-filters"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              <span>{t('games.resetFilters')}</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          data-testid="catalog-grid"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {visibleGames.map((game) => {
            const Icon = resolveGameIcon(game.icon);
            const copy = game.localized[locale] ?? game.localized.en;

            return (
              <Card
                key={game.slug}
                data-game-accent={game.accent}
                data-testid={`game-card-${game.slug}`}
                className="game-accent-card group relative flex flex-col justify-between overflow-hidden"
              >
                <span
                  aria-hidden="true"
                  className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                />

                <div>
                  <CardHeader className="space-y-3 pl-6">
                    <div className="flex items-center justify-between gap-2">
                      <span className="game-accent-surface flex size-9 items-center justify-center rounded-lg border">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 rounded-full',
                            game.status === 'ready' ? 'bg-emerald-500' : 'bg-muted-foreground/50',
                          )}
                        />
                        <span>
                          {game.status === 'ready'
                            ? t('games.status.ready')
                            : t('games.status.planned')}
                        </span>
                      </span>
                    </div>

                    <div className="space-y-1">
                      <CardTitle>{copy.title}</CardTitle>
                      <CardDescription>{copy.description}</CardDescription>
                    </div>
                  </CardHeader>

                  <CardContent className="flex flex-wrap items-center gap-2 pl-6 pt-0">
                    {game.capabilities.solo ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-xs text-muted-foreground">
                        <User className="size-3.5" aria-hidden="true" />
                        <span>{t('games.capability.solo')}</span>
                      </span>
                    ) : null}
                    {game.capabilities.pvp ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-xs text-muted-foreground">
                        <Swords className="size-3.5" aria-hidden="true" />
                        <span>{t('games.capability.pvp')}</span>
                      </span>
                    ) : null}
                    {game.capabilities.daily ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-xs text-muted-foreground">
                        <Flame className="size-3.5" aria-hidden="true" />
                        <span>{t('games.capability.daily')}</span>
                      </span>
                    ) : null}
                  </CardContent>
                </div>

                <CardFooter className="flex items-center justify-end border-t border-border py-3 pl-6">
                  <Button variant="ghost" size="sm" asChild className="h-8 px-2.5 text-xs">
                    <Link
                      to="/games/$slug"
                      params={{ slug: game.slug }}
                      data-testid={`play-game-${game.slug}`}
                    >
                      <span>{t('games.playAction')}</span>
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}
