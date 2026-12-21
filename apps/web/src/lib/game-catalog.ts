import type { GameCatalogItem as ApiGameCatalogItem } from '@gamehub/api-client';
import {
  type GameAccent,
  GameAccentSchema,
  type GameCategory,
  GameCategorySchema,
  type GameLocale,
  type GameManifest,
  type LocalizedPair,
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
export type CatalogFilterCategory = (typeof CATALOG_FILTER_CATEGORIES)[number];

export interface CatalogGameCapabilities {
  readonly solo: boolean;
  readonly pvp: boolean;
  readonly daily: boolean;
  readonly saves: boolean;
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
        description: 'Classic grid survival, wrap-around & Daily seeds',
      },
      ru: {
        title: 'Змейка',
        description: 'Классическая аркада, режим без стен и Daily-сиды',
      },
    },
    tags: ['arcade', 'solo', 'daily', 'classic', 'snake', 'змейка'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: false,
    },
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
        description: 'Tactical tile merging with seeded boards & cloud saves',
      },
      ru: {
        title: '2048',
        description: 'Тактическое слияние плиток, сиды и облачные сейвы',
      },
    },
    tags: ['puzzle', 'solo', 'daily', 'tiles', 'saves', '2048'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: true,
    },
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
        description: 'SRS rotation, 7-bag RNG, Sprint & Marathon modes',
      },
      ru: {
        title: 'Тетрис',
        description: 'Вращение SRS, 7-bag ГСЧ, режимы Спринт и Марафон',
      },
    },
    tags: ['arcade', 'puzzle', 'solo', 'daily', 'tetris', 'тетрис'],
    capabilities: {
      solo: true,
      pvp: false,
      daily: true,
      saves: false,
    },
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
        description: 'Real-time PvP rooms, Glicko-2 rating & Alpha-Beta AI',
      },
      ru: {
        title: 'Крестики-нолики / Гомоку',
        description: 'PvP-комнаты в реальном времени, рейтинг Glicko-2 и ИИ',
      },
    },
    tags: ['strategy', 'board', 'pvp', 'ranked', 'gomoku', 'гомоку', 'крестики-нолики'],
    capabilities: {
      solo: true,
      pvp: true,
      daily: false,
      saves: false,
    },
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
    modeCount: manifest.modes.length,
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

function apiGameToCatalogItem(
  remote: ApiGameCatalogItem,
  existing?: CatalogGameItem,
): CatalogGameItem {
  const fallbackTitle = formatSlugTitle(remote.slug);
  const dailyEligible = remote.modes.some((mode) => mode.daily_eligible);
  const accent = parseRemoteAccent(remote.accent, existing?.accent ?? 'indigo');
  const category = parseRemoteCategory(remote.category, existing?.category ?? 'arcade');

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
      modeCount: remote.modes.length > 0 ? remote.modes.length : existing.modeCount,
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
    modeCount: remote.modes.length,
  };
}

/**
 * Merges live `GET /api/v1/games` items into the local auto-discovered/Wave 1 catalog.
 * When the remote catalog is empty or unavailable, returns `localItems` unchanged.
 */
export function mergeCatalogWithRemote(
  localItems: readonly CatalogGameItem[],
  remoteGames?: readonly ApiGameCatalogItem[] | null,
): readonly CatalogGameItem[] {
  if (!remoteGames || remoteGames.length === 0) {
    return localItems;
  }

  const bySlug = new Map<string, CatalogGameItem>(localItems.map((item) => [item.slug, item]));

  for (const remote of remoteGames) {
    const existing = bySlug.get(remote.slug);
    bySlug.set(remote.slug, apiGameToCatalogItem(remote, existing));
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

export function filterCatalogGames(
  items: readonly CatalogGameItem[],
  options: CatalogFilterOptions,
): readonly CatalogGameItem[] {
  const normalizedQuery = options.query.trim().toLowerCase();

  return items.filter((item) => {
    if (!item.enabled) {
      return false;
    }
    if (!matchesCatalogFilter(item, options.filter)) {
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
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}
