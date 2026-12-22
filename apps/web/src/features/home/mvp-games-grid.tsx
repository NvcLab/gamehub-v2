import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  ArrowUpDown,
  Cloud,
  Flame,
  LayoutGrid,
  List,
  RotateCcw,
  Search,
  Star,
  Swords,
  User,
  X,
} from 'lucide-react';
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
  type CatalogCapabilityFilters,
  type CatalogFilterCategory,
  type CatalogSortBy,
  filterCatalogGames,
  getCatalogCategoryCounts,
  getCatalogGames,
  getVisibleFilterCategories,
  mergeCatalogWithRemote,
  type RemoteGameOverride,
  resolveGameIcon,
  sortCatalogGames,
} from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useLibraryStore } from '@/stores/library-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

const FILTER_LABEL_KEYS: Readonly<Record<CatalogFilterCategory, LocaleKey>> = {
  all: 'games.filter.all',
  arcade: 'games.filter.arcade',
  puzzle: 'games.filter.puzzle',
  strategy: 'games.filter.strategy',
  pvp: 'games.filter.pvp',
  board: 'games.filter.board',
  card: 'games.filter.card',
  simulator: 'games.filter.simulator',
  party: 'games.filter.party',
  trivia: 'games.filter.trivia',
  word: 'games.filter.word',
  action: 'games.filter.action',
};

const PAGE_SIZE = 16;

export interface MvpGamesGridProps {
  readonly remoteOverrides?: readonly RemoteGameOverride[];
}

export function MvpGamesGrid({ remoteOverrides }: MvpGamesGridProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<CatalogFilterCategory>('all');
  const [capabilities, setCapabilities] = useState<CatalogCapabilityFilters>({});
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const favorites = useLibraryStore((state) => state.favorites);
  const recent = useLibraryStore((state) => state.recent);
  const viewMode = useLibraryStore((state) => state.viewMode);
  const sortBy = useLibraryStore((state) => state.sortBy);
  const toggleFavorite = useLibraryStore((state) => state.toggleFavorite);
  const setViewMode = useLibraryStore((state) => state.setViewMode);
  const setSortBy = useLibraryStore((state) => state.setSortBy);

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
  const visibleCategories = useMemo(() => getVisibleFilterCategories(allGames), [allGames]);
  const categoryCounts = useMemo(() => getCatalogCategoryCounts(allGames), [allGames]);

  const recentBySlug = useMemo(
    () => new Map(recent.map((entry) => [entry.slug, entry.lastPlayedAt])),
    [recent],
  );

  const filteredGames = useMemo(
    () =>
      filterCatalogGames(allGames, {
        query,
        filter: activeFilter,
        locale,
        capabilities,
        favoriteSlugs: favorites,
      }),
    [allGames, query, activeFilter, locale, capabilities, favorites],
  );

  const sortedGames = useMemo(
    () => sortCatalogGames(filteredGames, sortBy, locale, recentBySlug),
    [filteredGames, sortBy, locale, recentBySlug],
  );

  const visibleGames = useMemo(
    () => sortedGames.slice(0, visibleLimit),
    [sortedGames, visibleLimit],
  );
  const remainingCount = Math.max(0, sortedGames.length - visibleGames.length);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const hasCapabilityFilters = Boolean(
    capabilities.solo ||
      capabilities.pvp ||
      capabilities.daily ||
      capabilities.saves ||
      capabilities.favoritesOnly,
  );
  const hasActiveFilters =
    query.trim().length > 0 || activeFilter !== 'all' || hasCapabilityFilters;

  const toggleCapability = (key: keyof CatalogCapabilityFilters) => {
    setCapabilities((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
    setVisibleLimit(PAGE_SIZE);
  };

  const resetAllFilters = () => {
    setQuery('');
    setActiveFilter('all');
    setCapabilities({});
    setVisibleLimit(PAGE_SIZE);
  };

  return (
    <section aria-labelledby="mvp-games-heading" className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-2.5">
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
              {t('games.countSummary', { visible: sortedGames.length, total: enabledCount })}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t('games.sectionSubtitle')}</p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-64 sm:flex-none">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              placeholder={t('games.searchPlaceholder')}
              aria-label={t('games.searchAria')}
              data-testid="catalog-search-input"
              className="h-10 sm:h-9 w-full pl-9 pr-9 text-sm"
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

          <div className="inline-flex h-10 sm:h-9 w-full sm:w-auto items-center justify-between sm:justify-start gap-1.5 rounded-lg border border-border bg-surface px-3 sm:px-2.5 text-xs text-muted-foreground">
            <ArrowUpDown className="size-3.5 shrink-0" aria-hidden="true" />
            <label htmlFor="catalog-sort-select" className="sr-only">
              {t('games.sort.label')}
            </label>
            <select
              id="catalog-sort-select"
              data-testid="catalog-sort-select"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as CatalogSortBy)}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none cursor-pointer"
            >
              <option value="featured" className="bg-surface text-foreground">
                {t('games.sort.featured')}
              </option>
              <option value="playable" className="bg-surface text-foreground">
                {t('games.sort.playable')}
              </option>
              <option value="recent" className="bg-surface text-foreground">
                {t('games.sort.recent')}
              </option>
              <option value="az" className="bg-surface text-foreground">
                {t('games.sort.az')}
              </option>
            </select>
          </div>

          <fieldset
            aria-label={t('games.viewMode.label')}
            className="hidden sm:inline-flex h-9 items-center rounded-lg border border-border bg-surface p-0.5 m-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label={t('games.viewMode.grid')}
              data-testid="catalog-view-grid"
              className={cn(
                'flex size-8 items-center justify-center rounded-md transition-colors cursor-pointer',
                viewMode === 'grid'
                  ? 'bg-elevated text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <LayoutGrid className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              aria-label={t('games.viewMode.list')}
              data-testid="catalog-view-list"
              className={cn(
                'flex size-8 items-center justify-center rounded-md transition-colors cursor-pointer',
                viewMode === 'list'
                  ? 'bg-elevated text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <List className="size-4" aria-hidden="true" />
            </button>
          </fieldset>
        </div>
      </div>

      <div className="space-y-2.5">
        <fieldset
          aria-label={t('games.sectionTitle')}
          className="flex items-center gap-1.5 overflow-x-auto pb-1 border-0 p-0 m-0"
        >
          {visibleCategories.map((category) => {
            const isSelected = activeFilter === category;
            const count = categoryCounts[category];
            return (
              <button
                key={category}
                type="button"
                aria-pressed={isSelected}
                data-testid={`catalog-filter-${category}`}
                onClick={() => {
                  setActiveFilter(category);
                  setVisibleLimit(PAGE_SIZE);
                }}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isSelected
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-surface text-muted-foreground hover:bg-elevated hover:text-foreground',
                )}
              >
                <span>{t(FILTER_LABEL_KEYS[category])}</span>
                <span
                  className={cn(
                    'font-mono text-[11px] tabular-nums',
                    isSelected ? 'text-background/75' : 'text-muted-foreground/80',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </fieldset>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'daily', icon: Flame, labelKey: 'games.capability.daily' },
              { key: 'saves', icon: Cloud, labelKey: 'games.capability.saves' },
              { key: 'pvp', icon: Swords, labelKey: 'games.capability.pvp' },
              { key: 'solo', icon: User, labelKey: 'games.capability.solo' },
              { key: 'favoritesOnly', icon: Star, labelKey: 'games.filter.favorites' },
            ] as const
          ).map(({ key, icon: CapIcon, labelKey }) => {
            const active = Boolean(capabilities[key]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                data-testid={`catalog-cap-${key}`}
                onClick={() => toggleCapability(key)}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                  active
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                )}
              >
                <CapIcon className="size-3" aria-hidden="true" />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>{t('games.resetFilters')}</span>
            </button>
          ) : null}
        </div>
      </div>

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
              onClick={resetAllFilters}
              data-testid="catalog-reset-filters"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              <span>{t('games.resetFilters')}</span>
            </Button>
          ) : null}
        </div>
      ) : viewMode === 'list' ? (
        <div
          data-testid="catalog-list"
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface"
        >
          {visibleGames.map((game) => {
            const Icon = resolveGameIcon(game.icon);
            const copy = game.localized[locale] ?? game.localized.en;
            const isFav = favoriteSet.has(game.slug);

            return (
              <div
                key={game.slug}
                data-game-accent={game.accent}
                data-testid={`game-card-${game.slug}`}
                className="game-accent-card relative flex items-center justify-between gap-3 px-4 py-3 pl-5"
              >
                <span
                  aria-hidden="true"
                  className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                />
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="game-accent-surface flex size-9 shrink-0 items-center justify-center rounded-lg border">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-foreground">
                        {copy.title}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground shrink-0">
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
                    <p className="truncate text-xs text-muted-foreground">{copy.description}</p>
                  </div>
                </div>

                <div className="hidden md:flex items-center gap-1.5 shrink-0">
                  {game.capabilities.solo ? (
                    <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t('games.capability.solo')}
                    </span>
                  ) : null}
                  {game.capabilities.pvp ? (
                    <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t('games.capability.pvp')}
                    </span>
                  ) : null}
                  {game.capabilities.daily ? (
                    <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t('games.capability.daily')}
                    </span>
                  ) : null}
                  {game.capabilities.saves ? (
                    <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t('games.capability.saves')}
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="hidden lg:inline font-mono text-xs text-muted-foreground tabular-nums mr-1">
                    {t('games.modesCount', { count: game.modeCount })}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleFavorite(game.slug)}
                    aria-pressed={isFav}
                    aria-label={t('games.favoriteToggleAria')}
                    data-testid={`favorite-game-${game.slug}`}
                    className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground cursor-pointer"
                  >
                    <Star
                      className={isFav ? 'size-4 fill-amber-400 text-amber-400' : 'size-4'}
                      aria-hidden="true"
                    />
                  </button>
                  <Button variant="ghost" size="sm" asChild className="h-8 px-2.5 text-xs">
                    <Link
                      to="/games/$slug"
                      params={{ slug: game.slug }}
                      data-testid={`play-game-${game.slug}`}
                    >
                      <span>{t('games.playAction')}</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          data-testid="catalog-grid"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {visibleGames.map((game) => {
            const Icon = resolveGameIcon(game.icon);
            const copy = game.localized[locale] ?? game.localized.en;
            const isFav = favoriteSet.has(game.slug);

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
                  <CardHeader className="space-y-2.5 p-4 pl-5 pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="game-accent-surface flex size-9 items-center justify-center rounded-lg border">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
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
                        <button
                          type="button"
                          onClick={() => toggleFavorite(game.slug)}
                          aria-pressed={isFav}
                          aria-label={t('games.favoriteToggleAria')}
                          data-testid={`favorite-game-${game.slug}`}
                          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground cursor-pointer"
                        >
                          <Star
                            className={
                              isFav ? 'size-3.5 fill-amber-400 text-amber-400' : 'size-3.5'
                            }
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <CardTitle className="text-base">{copy.title}</CardTitle>
                      <CardDescription className="line-clamp-2 text-xs leading-relaxed">
                        {copy.description}
                      </CardDescription>
                    </div>
                  </CardHeader>

                  <CardContent className="flex flex-wrap items-center gap-1.5 px-4 pl-5 pb-3 pt-0">
                    {game.capabilities.solo ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                        <User className="size-3" aria-hidden="true" />
                        <span>{t('games.capability.solo')}</span>
                      </span>
                    ) : null}
                    {game.capabilities.pvp ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                        <Swords className="size-3" aria-hidden="true" />
                        <span>{t('games.capability.pvp')}</span>
                      </span>
                    ) : null}
                    {game.capabilities.daily ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                        <Flame className="size-3" aria-hidden="true" />
                        <span>{t('games.capability.daily')}</span>
                      </span>
                    ) : null}
                    {game.capabilities.saves ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                        <Cloud className="size-3" aria-hidden="true" />
                        <span>{t('games.capability.saves')}</span>
                      </span>
                    ) : null}
                  </CardContent>
                </div>

                <CardFooter className="flex items-center justify-between border-t border-border px-4 py-2.5 pl-5">
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {t('games.modesCount', { count: game.modeCount })}
                  </span>
                  <Button variant="ghost" size="sm" asChild className="h-8 px-2.5 text-xs">
                    <Link
                      to="/games/$slug"
                      params={{ slug: game.slug }}
                      data-testid={`play-game-${game.slug}`}
                    >
                      <span>{t('games.playAction')}</span>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {remainingCount > 0 ? (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {t('games.paginationSummary', {
              shown: visibleGames.length,
              total: sortedGames.length,
            })}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
            data-testid="catalog-show-more"
          >
            {t('games.showMore', { count: Math.min(PAGE_SIZE, remainingCount) })}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
