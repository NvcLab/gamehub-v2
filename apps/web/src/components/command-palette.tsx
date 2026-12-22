import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import {
  ArrowRight,
  Flame,
  type Gamepad2,
  Search,
  Settings,
  Star,
  Swords,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchGamesCatalog } from '@/lib/api';
import {
  filterCatalogGames,
  getCatalogGames,
  mergeCatalogWithRemote,
  resolveGameIcon,
} from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useLibraryStore } from '@/stores/library-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface QuickRouteItem {
  readonly to: '/' | '/daily' | '/lobby' | '/leaderboards' | '/friends' | '/profile' | '/settings';
  readonly labelKey: LocaleKey;
  readonly icon: typeof Gamepad2;
  readonly keywords: string;
}

const QUICK_ROUTES: readonly QuickRouteItem[] = [
  { to: '/daily', labelKey: 'nav.daily', icon: Flame, keywords: 'daily challenge seed сид дня' },
  { to: '/lobby', labelKey: 'nav.lobby', icon: Swords, keywords: 'pvp lobby room лобби комната' },
  {
    to: '/leaderboards',
    labelKey: 'nav.leaderboards',
    icon: Trophy,
    keywords: 'leaderboard top rank лидерборд рейтинг',
  },
  { to: '/friends', labelKey: 'nav.friends', icon: Users, keywords: 'friends друзья' },
  { to: '/profile', labelKey: 'nav.profile', icon: User, keywords: 'profile account профиль' },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings, keywords: 'settings настройки' },
];

type PaletteOption =
  | { readonly kind: 'game'; readonly id: string; readonly slug: string }
  | { readonly kind: 'route'; readonly id: string; readonly to: QuickRouteItem['to'] };

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const { locale, t } = useI18n();
  const favorites = useLibraryStore((state) => state.favorites);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
    enabled: open,
  });

  const allGames = useMemo(() => {
    const localGames = getCatalogGames();
    return mergeCatalogWithRemote(localGames, remoteCatalog?.games);
  }, [remoteCatalog?.games]);

  const matchedGames = useMemo(() => {
    const filtered = filterCatalogGames(allGames, { query, filter: 'all', locale });
    const favSet = new Set(favorites);
    return [...filtered]
      .sort((a, b) => {
        const aFav = favSet.has(a.slug);
        const bFav = favSet.has(b.slug);
        if (aFav !== bFav) {
          return aFav ? -1 : 1;
        }
        if (a.status !== b.status) {
          return a.status === 'ready' ? -1 : 1;
        }
        return a.sortOrder - b.sortOrder;
      })
      .slice(0, 12);
  }, [allGames, favorites, locale, query]);

  const matchedRoutes = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return QUICK_ROUTES;
    }
    return QUICK_ROUTES.filter((route) => {
      const label = t(route.labelKey).toLowerCase();
      return label.includes(normalized) || route.keywords.includes(normalized);
    });
  }, [query, t]);

  const options = useMemo<readonly PaletteOption[]>(() => {
    const gameOptions: PaletteOption[] = matchedGames.map((game) => ({
      kind: 'game',
      id: `game:${game.slug}`,
      slug: game.slug,
    }));
    const routeOptions: PaletteOption[] = matchedRoutes.map((route) => ({
      kind: 'route',
      id: `route:${route.to}`,
      to: route.to,
    }));
    return [...gameOptions, ...routeOptions];
  }, [matchedGames, matchedRoutes]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open]);

  useEffect(() => {
    if (activeIndex >= options.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, options.length]);

  const selectOption = (option: PaletteOption) => {
    onOpenChange(false);
    if (option.kind === 'game') {
      void router.navigate({ to: '/games/$slug', params: { slug: option.slug } });
      return;
    }
    void router.navigate({ to: option.to });
  };

  if (!open) {
    return null;
  }

  const favoriteSet = new Set(favorites);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('commandPalette.ariaLabel')}
      data-testid="command-palette-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onOpenChange(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onOpenChange(false);
          return;
        }
        if (event.key === 'ArrowDown' && options.length > 0) {
          event.preventDefault();
          setActiveIndex((prev) => (prev + 1) % options.length);
          return;
        }
        if (event.key === 'ArrowUp' && options.length > 0) {
          event.preventDefault();
          setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
          return;
        }
        if (event.key === 'Enter' && options.length > 0) {
          const target = options[activeIndex];
          if (target) {
            event.preventDefault();
            selectOption(target);
          }
        }
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder={t('commandPalette.placeholder')}
            aria-label={t('commandPalette.placeholder')}
            data-testid="command-palette-input"
            className="h-9 w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('games.searchClearAria')}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground cursor-pointer"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : (
            <kbd className="kbd-keycap hidden sm:inline-flex">Esc</kbd>
          )}
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
          {options.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t('commandPalette.empty')}
            </div>
          ) : null}

          {matchedGames.length > 0 ? (
            <div className="space-y-1">
              <p className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {t('commandPalette.gamesHeading')}
              </p>
              {matchedGames.map((game, idx) => {
                const Icon = resolveGameIcon(game.icon);
                const copy = game.localized[locale] ?? game.localized.en;
                const isSelected = activeIndex === idx;
                const isFav = favoriteSet.has(game.slug);

                return (
                  <button
                    key={game.slug}
                    type="button"
                    data-game-accent={game.accent}
                    data-testid={`command-palette-game-${game.slug}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() =>
                      selectOption({ kind: 'game', id: `game:${game.slug}`, slug: game.slug })
                    }
                    className={cn(
                      'relative flex w-full items-center justify-between gap-3 overflow-hidden rounded-lg px-3 py-2 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-elevated text-foreground'
                        : 'text-foreground/90 hover:bg-elevated/60',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="game-accent-rail absolute inset-y-1.5 left-0 w-[3px] rounded-r-full"
                    />
                    <div className="flex min-w-0 items-center gap-2.5 pl-1.5">
                      <span className="game-accent-surface flex size-8 shrink-0 items-center justify-center rounded-md border">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">{copy.title}</span>
                          {isFav ? (
                            <Star
                              className="size-3.5 shrink-0 fill-amber-400 text-amber-400"
                              aria-hidden="true"
                            />
                          ) : null}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{copy.description}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="hidden sm:inline font-mono text-[11px] text-muted-foreground">
                        {t('games.modesCount', { count: game.modeCount })}
                      </span>
                      <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {matchedRoutes.length > 0 ? (
            <div className="space-y-1">
              <p className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {t('commandPalette.sectionsHeading')}
              </p>
              {matchedRoutes.map((route, idx) => {
                const optionIndex = matchedGames.length + idx;
                const Icon = route.icon;
                const isSelected = activeIndex === optionIndex;
                return (
                  <button
                    key={route.to}
                    type="button"
                    onMouseEnter={() => setActiveIndex(optionIndex)}
                    onClick={() =>
                      selectOption({ kind: 'route', id: `route:${route.to}`, to: route.to })
                    }
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors cursor-pointer',
                      isSelected
                        ? 'bg-elevated text-foreground'
                        : 'text-muted-foreground hover:bg-elevated/60 hover:text-foreground',
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span>{t(route.labelKey)}</span>
                    </span>
                    <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="hidden sm:flex items-center justify-between border-t border-border bg-canvas/60 px-3.5 py-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-keycap">↑↓</kbd>
              <span>{t('commandPalette.hintNavigate')}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-keycap">↵</kbd>
              <span>{t('commandPalette.hintOpen')}</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd-keycap">Esc</kbd>
            <span>{t('commandPalette.hintClose')}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
