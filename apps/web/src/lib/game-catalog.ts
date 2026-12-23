import type { GameCatalogItem as ApiGameCatalogItem } from '@gamehub/api-client';
import {
  type GameAccent,
  GameAccentSchema,
  type GameCategory,
  GameCategorySchema,
  type GameLocale,
  type GameManifest,
  type LocalizedPair,
  type RatingStrategy,
  RatingStrategySchema,
  type ScoreSortOrder,
  ScoreSortOrderSchema,
  type ScoreUnit,
  ScoreUnitSchema,
  safeParseGameManifest,
} from '@gamehub/game-sdk';
import {
  Blocks,
  Cpu,
  Dices,
  Gamepad2,
  Grid2x2,
  Hash,
  type LucideIcon,
  Puzzle,
  Sparkles,
  Swords,
  Trophy,
  Zap,
} from 'lucide-react';

export const CATALOG_FILTER_CATEGORIES = ['all', 'arcade', 'puzzle', 'strategy', 'pvp'] as const;
export type CoreCatalogFilterCategory = (typeof CATALOG_FILTER_CATEGORIES)[number];
export type CatalogFilterCategory = CoreCatalogFilterCategory | GameCategory;

export interface CatalogCapabilityFilters {
  readonly solo?: boolean;
  readonly pvp?: boolean;
  readonly daily?: boolean;
  readonly saves?: boolean;
  readonly favoritesOnly?: boolean;
}

export type CatalogSortBy = 'featured' | 'playable' | 'recent' | 'az';

export interface CatalogGameCapabilities {
  readonly solo: boolean;
  readonly pvp: boolean;
  readonly daily: boolean;
  readonly saves: boolean;
}

export interface CatalogGameMode {
  readonly id: string;
  readonly sortOrder: ScoreSortOrder;
  readonly scoreUnit: ScoreUnit;
  readonly dailyEligible: boolean;
  readonly splitDeviceLeaderboard: boolean;
  readonly rating: {
    readonly strategy: RatingStrategy;
  };
  readonly locales: LocalizedPair;
}

export interface CatalogGameItem {
  readonly slug: string;
  readonly accent: GameAccent;
  readonly category: GameCategory;
  readonly icon: string;
  readonly sortOrder: number;
  readonly enabled: boolean;
  readonly featured: boolean;
  readonly status: 'ready' | 'planned';
  readonly localized: LocalizedPair;
  readonly tags: readonly string[];
  readonly capabilities: CatalogGameCapabilities;
  readonly modes: readonly CatalogGameMode[];
  readonly modeCount: number;
}

export interface RemoteGameOverride {
  readonly slug: string;
  readonly enabled?: boolean;
  readonly featured?: boolean;
  readonly sortOrder?: number;
  readonly accent?: GameAccent;
  readonly category?: GameCategory;
}

export interface CatalogFilterOptions {
  readonly query: string;
  readonly filter: CatalogFilterCategory;
  readonly locale: GameLocale;
  readonly capabilities?: CatalogCapabilityFilters;
  readonly favoriteSlugs?: readonly string[];
}

const GAME_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  Blocks,
  Cpu,
  Dices,
  Gamepad2,
  Grid2x2,
  Hash,
  Puzzle,
  Sparkles,
  Swords,
  Trophy,
  Zap,
};

export function resolveGameIcon(iconName: string): LucideIcon {
  return GAME_ICON_MAP[iconName] ?? Gamepad2;
}

/**
 * Wave 1 MVP showcase metadata used until self-contained `games/<slug>/game.json`
 * folders are added in M4. Discovered `game.json` manifests automatically take
 * precedence over these showcase defaults.
 */
export const WAVE_1_SHOWCASE_GAMES: readonly CatalogGameItem[] = [
  {
    slug: 'snake',
    accent: 'emerald',
    category: 'arcade',
    icon: 'Gamepad2',
    sortOrder: 10,
    enabled: true,
    featured: true,
    status: 'planned',
    localized: {
      en: {
        title: 'Snake',
        description: 'Classic grid survival with no-walls mode and daily seeds',
      },
      ru: {
        title: 'Змейка',
        description: 'Классическая змейка с режимом без стен и ежедневными сидами',
      },
    },
    tags: ['arcade', 'solo', 'daily', 'classic', 'snake', 'змейка'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: false,
    },
    modes: [
      {
        id: 'classic',
        sortOrder: 'desc',
        scoreUnit: 'points',
        dailyEligible: true,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: 'Classic',
            description: 'Wall collision & rising speed survival',
          },
          ru: {
            title: 'Классика',
            description: 'Стены и ускоряющееся выживание',
          },
        },
      },
      {
        id: 'no_walls',
        sortOrder: 'desc',
        scoreUnit: 'points',
        dailyEligible: false,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: 'No Walls',
            description: 'Wrap-around edges for endless survival',
          },
          ru: {
            title: 'Без стен',
            description: 'Проход сквозь границы поля',
          },
        },
      },
    ],
    modeCount: 2,
  },
  {
    slug: '2048',
    accent: 'amber',
    category: 'puzzle',
    icon: 'Grid2x2',
    sortOrder: 20,
    enabled: true,
    featured: true,
    status: 'planned',
    localized: {
      en: {
        title: '2048',
        description: 'Merge tiles on shared seeds with cloud saves',
      },
      ru: {
        title: '2048',
        description: 'Складывай плитки на общем сиде с облачными сохранениями',
      },
    },
    tags: ['puzzle', 'solo', 'daily', 'tiles', 'saves', '2048'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: true,
    },
    modes: [
      {
        id: 'classic_4x4',
        sortOrder: 'desc',
        scoreUnit: 'points',
        dailyEligible: true,
        splitDeviceLeaderboard: false,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: 'Classic 4×4',
            description: 'Standard 4×4 grid with cloud saves',
          },
          ru: {
            title: 'Классика 4×4',
            description: 'Стандартное поле 4×4 с облачными сейвами',
          },
        },
      },
      {
        id: 'speed_2048',
        sortOrder: 'asc',
        scoreUnit: 'time_ms',
        dailyEligible: false,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: 'Speedrun 2048',
            description: 'Fastest time to forge the 2048 tile',
          },
          ru: {
            title: 'Спидран 2048',
            description: 'Минимальное время до плитки 2048',
          },
        },
      },
    ],
    modeCount: 2,
  },
  {
    slug: 'tetris',
    accent: 'violet',
    category: 'arcade',
    icon: 'Blocks',
    sortOrder: 30,
    enabled: true,
    featured: true,
    status: 'planned',
    localized: {
      en: {
        title: 'Tetris',
        description: 'Standard SRS rotation with Sprint and Marathon modes',
      },
      ru: {
        title: 'Тетрис',
        description: 'Тетрис с вращением SRS, Спринтом и Марафоном',
      },
    },
    tags: ['arcade', 'puzzle', 'solo', 'daily', 'tetris', 'тетрис'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: false,
    },
    modes: [
      {
        id: 'marathon',
        sortOrder: 'desc',
        scoreUnit: 'points',
        dailyEligible: true,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: 'Marathon',
            description: 'Endless SRS survival & high score chase',
          },
          ru: {
            title: 'Марафон',
            description: 'Бесконечная игра по правилам SRS на рекорд',
          },
        },
      },
      {
        id: 'sprint_40',
        sortOrder: 'asc',
        scoreUnit: 'time_ms',
        dailyEligible: true,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: {
            title: '40-Line Sprint',
            description: 'Clear 40 lines in the fastest time',
          },
          ru: {
            title: 'Спринт 40 линий',
            description: 'Очистите 40 линий за минимальное время',
          },
        },
      },
    ],
    modeCount: 2,
  },
  {
    slug: 'tic-tac-toe',
    accent: 'indigo',
    category: 'strategy',
    icon: 'Hash',
    sortOrder: 40,
    enabled: true,
    featured: false,
    status: 'planned',
    localized: {
      en: {
        title: 'Tic-Tac-Toe / Gomoku',
        description: 'Live PvP rooms, Glicko-2 rating, and built-in AI',
      },
      ru: {
        title: 'Крестики-нолики / Гомоку',
        description: 'PvP-комнаты, рейтинг Glicko-2 и игра против ИИ',
      },
    },
    tags: ['strategy', 'board', 'pvp', 'ranked', 'gomoku', 'гомоку', 'крестики-нолики'],
    capabilities: {
      solo: true,
      pvp: true,
      daily: false,
      saves: false,
    },
    modes: [
      {
        id: 'gomoku_ranked',
        sortOrder: 'desc',
        scoreUnit: 'rating',
        dailyEligible: false,
        splitDeviceLeaderboard: false,
        rating: { strategy: 'glicko2_1v1' },
        locales: {
          en: {
            title: 'Gomoku Ranked',
            description: '15×15 five-in-a-row with Glicko-2 rating',
          },
          ru: {
            title: 'Гомоку Рейтинг',
            description: 'Поле 15×15, пять в ряд с рейтингом Glicko-2',
          },
        },
      },
      {
        id: 'classic_3x3',
        sortOrder: 'desc',
        scoreUnit: 'rating',
        dailyEligible: false,
        splitDeviceLeaderboard: false,
        rating: { strategy: 'glicko2_1v1' },
        locales: {
          en: {
            title: 'Classic 3×3',
            description: 'Fast 3×3 duels vs players or AI',
          },
          ru: {
            title: 'Классика 3×3',
            description: 'Быстрые дуэли 3×3 с игроками или ИИ',
          },
        },
      },
    ],
    modeCount: 2,
  },
];

const SHOWCASE_BY_SLUG = new Map<string, CatalogGameItem>(
  WAVE_1_SHOWCASE_GAMES.map((game) => [game.slug, game]),
);

const DISCOVERED_MANIFEST_MODULES = import.meta.glob<Record<string, unknown>>(
  '../../../../games/*/game.json',
  { eager: true },
);

const DISCOVERED_LOCALE_MODULES = import.meta.glob<Record<string, unknown>>(
  '../../../../games/*/locales/*.json',
  { eager: true },
);

function flattenLocaleMessages(
  source: unknown,
  prefix = '',
  target: Record<string, string> = {},
): Record<string, string> {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return target;
  }
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      target[nextKey] = value;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      flattenLocaleMessages(value, nextKey, target);
    }
  }
  return target;
}

const GAME_TRANSLATION_INDEX: Map<
  string,
  Record<GameLocale, Readonly<Record<string, string>>>
> = (() => {
  const map = new Map<string, Record<GameLocale, Record<string, string>>>();
  for (const [modulePath, mod] of Object.entries(DISCOVERED_LOCALE_MODULES)) {
    const match = modulePath.match(/games\/([^/]+)\/locales\/(en|ru)\.json$/);
    if (!match) continue;
    const slug = match[1];
    const lang = match[2] as GameLocale;
    if (!slug) continue;
    const raw = unwrapJsonModule(mod);
    const entry = map.get(slug) ?? { en: {}, ru: {} };
    entry[lang] = flattenLocaleMessages(raw);
    map.set(slug, entry);
  }
  return map;
})();

export function getGameTranslations(
  slug: string,
  locale: GameLocale,
): Readonly<Record<string, string>> {
  const entry = GAME_TRANSLATION_INDEX.get(slug);
  if (!entry) {
    return {};
  }
  if (locale === 'ru') {
    return { ...entry.en, ...entry.ru };
  }
  return entry.en;
}

function formatSlugTitle(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((segment) => `${segment.charAt(0).toUpperCase()}${segment.slice(1)}`)
    .join(' ');
}

function unwrapJsonModule(moduleExports: unknown): unknown {
  if (moduleExports !== null && typeof moduleExports === 'object' && 'default' in moduleExports) {
    return (moduleExports as { readonly default: unknown }).default;
  }
  return moduleExports;
}

function manifestToCatalogItem(manifest: GameManifest): CatalogGameItem {
  const showcaseFallback = SHOWCASE_BY_SLUG.get(manifest.slug);
  const firstMode = manifest.modes[0];
  const fallbackTitle = formatSlugTitle(manifest.slug);

  const localized: LocalizedPair = showcaseFallback?.localized ?? {
    en: {
      title: fallbackTitle,
      description: firstMode?.locales.en.description ?? fallbackTitle,
    },
    ru: {
      title: fallbackTitle,
      description: firstMode?.locales.ru.description ?? fallbackTitle,
    },
  };

  const dailyEligible =
    manifest.daily?.enabled === true ||
    manifest.capabilities?.daily === true ||
    manifest.modes.some((mode) => mode.dailyEligible);
  const pvpEnabled = manifest.multiplayer.enabled || manifest.capabilities?.multiplayer === true;
  const soloEnabled = !pvpEnabled || manifest.multiplayer.supportsAi;

  const modes: CatalogGameMode[] = manifest.modes.map((mode) => ({
    id: mode.id,
    sortOrder: mode.sortOrder,
    scoreUnit: mode.scoreUnit,
    dailyEligible: mode.dailyEligible,
    splitDeviceLeaderboard: mode.splitDeviceLeaderboard,
    rating: { strategy: mode.rating.strategy },
    locales: mode.locales,
  }));

  return {
    slug: manifest.slug,
    accent: manifest.accent,
    category: manifest.category,
    icon: manifest.icon,
    sortOrder: manifest.sortOrder,
    enabled: manifest.defaultEnabled,
    featured: showcaseFallback?.featured ?? false,
    status: 'ready',
    localized,
    tags: manifest.tags,
    capabilities: {
      solo: soloEnabled,
      pvp: pvpEnabled,
      daily: dailyEligible,
      saves: manifest.saves.enabled || manifest.capabilities?.saves === true,
    },
    modes,
    modeCount: modes.length,
  };
}

/**
 * Merges auto-discovered `games/<slug>/game.json` manifests with Wave 1 MVP showcase
 * metadata and optional remote `/api/v1/games` overrides.
 */
export function buildGameCatalog(
  discoveredModules: Readonly<Record<string, unknown>> = DISCOVERED_MANIFEST_MODULES,
  remoteOverrides?: readonly RemoteGameOverride[],
): readonly CatalogGameItem[] {
  const bySlug = new Map<string, CatalogGameItem>(
    WAVE_1_SHOWCASE_GAMES.map((item) => [item.slug, item]),
  );

  for (const rawModule of Object.values(discoveredModules)) {
    const parsed = safeParseGameManifest(unwrapJsonModule(rawModule));
    if (!parsed.success) {
      continue;
    }
    const item = manifestToCatalogItem(parsed.data);
    bySlug.set(item.slug, item);
  }

  const merged = Array.from(bySlug.values());
  const withOverrides = remoteOverrides
    ? mergeCatalogWithRemoteOverrides(merged, remoteOverrides)
    : merged;

  return [...withOverrides].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.slug.localeCompare(b.slug);
  });
}

export function mergeCatalogWithRemoteOverrides(
  items: readonly CatalogGameItem[],
  overrides: readonly RemoteGameOverride[],
): readonly CatalogGameItem[] {
  if (overrides.length === 0) {
    return items;
  }

  const overrideMap = new Map(overrides.map((entry) => [entry.slug, entry]));
  return items.map((item) => {
    const remote = overrideMap.get(item.slug);
    if (!remote) {
      return item;
    }
    return {
      ...item,
      enabled: remote.enabled ?? item.enabled,
      featured: remote.featured ?? item.featured,
      sortOrder: remote.sortOrder ?? item.sortOrder,
      accent: remote.accent ?? item.accent,
      category: remote.category ?? item.category,
    };
  });
}

function parseRemoteAccent(raw: string, fallback: GameAccent): GameAccent {
  const parsed = GameAccentSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

function parseRemoteCategory(raw: string, fallback: GameCategory): GameCategory {
  const parsed = GameCategorySchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

function formatModeIdTitle(modeId: string): string {
  return modeId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((segment) => `${segment.charAt(0).toUpperCase()}${segment.slice(1)}`)
    .join(' ');
}

function parseRemoteModeLocales(
  rawLocales: unknown,
  fallbackId: string,
  existingMode?: CatalogGameMode,
): LocalizedPair {
  if (rawLocales && typeof rawLocales === 'object') {
    const record = rawLocales as Record<string, unknown>;
    const enObj = record.en as Record<string, unknown> | undefined;
    const ruObj = record.ru as Record<string, unknown> | undefined;
    const enTitle = typeof enObj?.title === 'string' && enObj.title.trim() ? enObj.title : null;
    const enDesc =
      typeof enObj?.description === 'string' && enObj.description.trim() ? enObj.description : null;
    const ruTitle = typeof ruObj?.title === 'string' && ruObj.title.trim() ? ruObj.title : null;
    const ruDesc =
      typeof ruObj?.description === 'string' && ruObj.description.trim() ? ruObj.description : null;

    if (enTitle || ruTitle) {
      const label = formatModeIdTitle(fallbackId);
      return {
        en: {
          title: enTitle ?? existingMode?.locales.en.title ?? label,
          description: enDesc ?? existingMode?.locales.en.description ?? label,
        },
        ru: {
          title: ruTitle ?? existingMode?.locales.ru.title ?? enTitle ?? label,
          description: ruDesc ?? existingMode?.locales.ru.description ?? enDesc ?? label,
        },
      };
    }
  }

  if (existingMode) {
    return existingMode.locales;
  }

  const label = formatModeIdTitle(fallbackId);
  return {
    en: { title: label, description: label },
    ru: { title: label, description: label },
  };
}

function mapRemoteModes(
  remoteModes: ApiGameCatalogItem['modes'],
  existingModes?: readonly CatalogGameMode[],
): readonly CatalogGameMode[] {
  if (remoteModes.length === 0) {
    return existingModes ?? [];
  }
  const existingById = new Map((existingModes ?? []).map((m) => [m.id, m]));
  return remoteModes.map((mode) => {
    const existing = existingById.get(mode.id);
    const parsedSort = ScoreSortOrderSchema.safeParse(mode.sort_order);
    const parsedUnit = ScoreUnitSchema.safeParse(mode.score_unit);
    const parsedRating = RatingStrategySchema.safeParse(mode.rating_strategy);
    return {
      id: mode.id,
      sortOrder: parsedSort.success ? parsedSort.data : (existing?.sortOrder ?? 'desc'),
      scoreUnit: parsedUnit.success ? parsedUnit.data : (existing?.scoreUnit ?? 'points'),
      dailyEligible: mode.daily_eligible,
      splitDeviceLeaderboard: mode.split_device_leaderboard,
      rating: {
        strategy: parsedRating.success ? parsedRating.data : (existing?.rating.strategy ?? 'none'),
      },
      locales: parseRemoteModeLocales(mode.locales, mode.id, existing),
    };
  });
}

function apiGameToCatalogItem(
  remote: ApiGameCatalogItem,
  existing?: CatalogGameItem,
): CatalogGameItem {
  const fallbackTitle = formatSlugTitle(remote.slug);
  const dailyEligible = remote.modes.some((mode) => mode.daily_eligible);
  const accent = parseRemoteAccent(remote.accent, existing?.accent ?? 'indigo');
  const category = parseRemoteCategory(remote.category, existing?.category ?? 'arcade');
  const mappedModes = mapRemoteModes(remote.modes, existing?.modes);

  if (existing) {
    return {
      ...existing,
      accent,
      category,
      icon: remote.icon || existing.icon,
      sortOrder: remote.sort_order,
      enabled: true,
      featured: remote.is_featured,
      tags: remote.tags.length > 0 ? remote.tags : existing.tags,
      capabilities: {
        ...existing.capabilities,
        pvp: remote.multiplayer_enabled,
        saves: remote.saves_enabled,
        daily: remote.modes.length > 0 ? dailyEligible : existing.capabilities.daily,
      },
      modes: mappedModes,
      modeCount: mappedModes.length > 0 ? mappedModes.length : existing.modeCount,
    };
  }

  return {
    slug: remote.slug,
    accent,
    category,
    icon: remote.icon || 'Gamepad2',
    sortOrder: remote.sort_order,
    enabled: true,
    featured: remote.is_featured,
    status: 'ready',
    localized: {
      en: {
        title: fallbackTitle,
        description: fallbackTitle,
      },
      ru: {
        title: fallbackTitle,
        description: fallbackTitle,
      },
    },
    tags: remote.tags,
    capabilities: {
      solo: !remote.multiplayer_enabled,
      pvp: remote.multiplayer_enabled,
      daily: dailyEligible,
      saves: remote.saves_enabled,
    },
    modes: mappedModes,
    modeCount: mappedModes.length,
  };
}

/**
 * Merges live `GET /api/v1/games` items into the local auto-discovered/Wave 1 catalog.
 * When `remoteGames` is unavailable (`null`/`undefined`), returns `localItems` unchanged.
 * When `remoteGames` is provided (even if empty), any local game omitted from the server
 * catalog is marked `enabled: false` because `/api/v1/games` only returns enabled games.
 */
export function mergeCatalogWithRemote(
  localItems: readonly CatalogGameItem[],
  remoteGames?: readonly ApiGameCatalogItem[] | null,
): readonly CatalogGameItem[] {
  if (!Array.isArray(remoteGames)) {
    return localItems;
  }

  const remoteBySlug = new Map<string, ApiGameCatalogItem>(
    remoteGames.map((remote) => [remote.slug, remote]),
  );
  const bySlug = new Map<string, CatalogGameItem>();

  for (const local of localItems) {
    const remote = remoteBySlug.get(local.slug);
    if (remote) {
      bySlug.set(local.slug, apiGameToCatalogItem(remote, local));
    } else {
      bySlug.set(local.slug, { ...local, enabled: false });
    }
  }

  for (const remote of remoteGames) {
    if (!bySlug.has(remote.slug)) {
      bySlug.set(remote.slug, apiGameToCatalogItem(remote, undefined));
    }
  }

  return Array.from(bySlug.values()).sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.slug.localeCompare(b.slug);
  });
}

let cachedDefaultCatalog: readonly CatalogGameItem[] | null = null;

export function getCatalogGames(
  remoteOverrides?: readonly RemoteGameOverride[],
): readonly CatalogGameItem[] {
  if (!cachedDefaultCatalog) {
    cachedDefaultCatalog = buildGameCatalog();
  }
  if (!remoteOverrides || remoteOverrides.length === 0) {
    return cachedDefaultCatalog;
  }
  return buildGameCatalog(DISCOVERED_MANIFEST_MODULES, remoteOverrides);
}

export function matchesCatalogFilter(
  item: CatalogGameItem,
  filter: CatalogFilterCategory,
): boolean {
  if (filter === 'all') {
    return true;
  }
  if (filter === 'pvp') {
    return item.capabilities.pvp;
  }
  if (filter === 'strategy') {
    return item.category === 'strategy' || item.category === 'board';
  }
  return item.category === filter;
}

export function getVisibleFilterCategories(
  items: readonly CatalogGameItem[],
): readonly CatalogFilterCategory[] {
  const enabled = items.filter((item) => item.enabled);
  const categories: CatalogFilterCategory[] = [...CATALOG_FILTER_CATEGORIES];
  const extras: readonly GameCategory[] = [
    'board',
    'card',
    'simulator',
    'party',
    'trivia',
    'word',
    'action',
  ];

  for (const extra of extras) {
    if (enabled.some((item) => item.category === extra)) {
      categories.push(extra);
    }
  }

  return categories;
}

export function getCatalogCategoryCounts(
  items: readonly CatalogGameItem[],
): Readonly<Record<CatalogFilterCategory, number>> {
  const enabled = items.filter((item) => item.enabled);
  return {
    all: enabled.length,
    arcade: enabled.filter((item) => matchesCatalogFilter(item, 'arcade')).length,
    puzzle: enabled.filter((item) => matchesCatalogFilter(item, 'puzzle')).length,
    strategy: enabled.filter((item) => matchesCatalogFilter(item, 'strategy')).length,
    pvp: enabled.filter((item) => matchesCatalogFilter(item, 'pvp')).length,
    board: enabled.filter((item) => item.category === 'board').length,
    card: enabled.filter((item) => item.category === 'card').length,
    simulator: enabled.filter((item) => item.category === 'simulator').length,
    party: enabled.filter((item) => item.category === 'party').length,
    trivia: enabled.filter((item) => item.category === 'trivia').length,
    word: enabled.filter((item) => item.category === 'word').length,
    action: enabled.filter((item) => item.category === 'action').length,
  };
}

export function filterCatalogGames(
  items: readonly CatalogGameItem[],
  options: CatalogFilterOptions,
): readonly CatalogGameItem[] {
  const normalizedQuery = options.query.trim().toLowerCase();
  const favoriteSet = options.favoriteSlugs ? new Set(options.favoriteSlugs) : null;
  const caps = options.capabilities;

  return items.filter((item) => {
    if (!item.enabled) {
      return false;
    }
    if (!matchesCatalogFilter(item, options.filter)) {
      return false;
    }
    if (caps?.solo && !item.capabilities.solo) {
      return false;
    }
    if (caps?.pvp && !item.capabilities.pvp) {
      return false;
    }
    if (caps?.daily && !item.capabilities.daily) {
      return false;
    }
    if (caps?.saves && !item.capabilities.saves) {
      return false;
    }
    if (caps?.favoritesOnly && !(favoriteSet?.has(item.slug) ?? false)) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }

    const activeCopy = item.localized[options.locale] ?? item.localized.en;
    const haystack = [
      item.slug,
      item.category,
      activeCopy.title,
      activeCopy.description,
      item.localized.en.title,
      item.localized.en.description,
      item.localized.ru.title,
      item.localized.ru.description,
      ...item.tags,
      ...item.modes.flatMap((mode) => [mode.id, mode.locales.en.title, mode.locales.ru.title]),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export function sortCatalogGames(
  items: readonly CatalogGameItem[],
  sortBy: CatalogSortBy,
  locale: GameLocale,
  recentBySlug?: ReadonlyMap<string, number>,
): readonly CatalogGameItem[] {
  const copy = [...items];

  if (sortBy === 'az') {
    return copy.sort((a, b) => {
      const aTitle = (a.localized[locale] ?? a.localized.en).title;
      const bTitle = (b.localized[locale] ?? b.localized.en).title;
      return aTitle.localeCompare(bTitle, locale);
    });
  }

  if (sortBy === 'playable') {
    return copy.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'ready' ? -1 : 1;
      }
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.slug.localeCompare(b.slug);
    });
  }

  if (sortBy === 'recent') {
    return copy.sort((a, b) => {
      const aTime = recentBySlug?.get(a.slug) ?? 0;
      const bTime = recentBySlug?.get(b.slug) ?? 0;
      if (aTime !== bTime) {
        return bTime - aTime;
      }
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.slug.localeCompare(b.slug);
    });
  }

  // 'featured': featured + playable priority, then sortOrder
  return copy.sort((a, b) => {
    if (a.featured !== b.featured) {
      return a.featured ? -1 : 1;
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.slug.localeCompare(b.slug);
  });
}
