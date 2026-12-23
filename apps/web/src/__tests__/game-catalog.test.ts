import { describe, expect, it } from 'vitest';
import {
  buildGameCatalog,
  filterCatalogGames,
  getCatalogCategoryCounts,
  mergeCatalogWithRemote,
  sortCatalogGames,
  WAVE_1_SHOWCASE_GAMES,
} from '@/lib/game-catalog';

const SAMPLE_SNAKE_MANIFEST = {
  slug: 'snake',
  version: '1.0.0',
  engineVersion: 1,
  category: 'arcade',
  icon: 'Gamepad2',
  accent: 'emerald',
  displayMode: 'standard',
  defaultEnabled: true,
  sortOrder: 5,
  supportedDevices: ['desktop', 'mobile'],
  tags: ['arcade', 'snake', 'daily'],
  anticheat: {
    strategy: 'deterministic_replay',
    minDurationMs: 5000,
    minScoreForXp: 10,
  },
  saves: { enabled: false, schemaVersion: 1 },
  multiplayer: {
    enabled: false,
    minPlayers: 2,
    maxPlayers: 2,
    supportsSpectators: false,
    supportsAi: false,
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
        en: { title: 'Classic', description: 'Classic grid survival' },
        ru: { title: 'Классика', description: 'Классическое выживание' },
      },
    },
  ],
  achievements: [],
};

describe('Auto-discovered game catalog', () => {
  it('falls back cleanly to Wave 1 MVP showcase games when no game.json manifests exist yet', () => {
    const catalog = buildGameCatalog({});
    expect(catalog.map((g) => g.slug)).toEqual(['snake', '2048', 'tetris', 'tic-tac-toe']);
    expect(catalog.every((g) => g.status === 'planned')).toBe(true);
  });

  it('merges valid discovered game.json manifests and skips invalid ones', () => {
    const catalog = buildGameCatalog({
      '../../../../games/snake/game.json': { default: SAMPLE_SNAKE_MANIFEST },
      '../../../../games/broken/game.json': { default: { slug: 'INVALID SLUG' } },
    });

    const snake = catalog.find((g) => g.slug === 'snake');
    expect(snake?.status).toBe('ready');
    expect(snake?.sortOrder).toBe(5);
    expect(catalog[0]?.slug).toBe('snake');
    expect(catalog.some((g) => g.slug === 'broken')).toBe(false);
  });

  it('merges remote /api/v1/games overrides and excludes disabled games when filtering', () => {
    const catalog = buildGameCatalog({}, [
      { slug: '2048', enabled: false },
      { slug: 'tetris', sortOrder: 1 },
    ]);

    expect(catalog[0]?.slug).toBe('tetris');
    const visible = filterCatalogGames(catalog, { query: '', filter: 'all', locale: 'en' });
    expect(visible.some((g) => g.slug === '2048')).toBe(false);
    expect(visible).toHaveLength(WAVE_1_SHOWCASE_GAMES.length - 1);
  });

  it('supports bilingual search across EN and RU titles and tags', () => {
    const ruMatch = filterCatalogGames(WAVE_1_SHOWCASE_GAMES, {
      query: 'змейка',
      filter: 'all',
      locale: 'en',
    });
    expect(ruMatch.map((g) => g.slug)).toEqual(['snake']);
  });

  it('merges live /api/v1/games payloads via mergeCatalogWithRemote and disables games omitted by server', () => {
    expect(mergeCatalogWithRemote(WAVE_1_SHOWCASE_GAMES, undefined)).toBe(WAVE_1_SHOWCASE_GAMES);
    expect(mergeCatalogWithRemote(WAVE_1_SHOWCASE_GAMES, null)).toBe(WAVE_1_SHOWCASE_GAMES);

    const allDisabled = mergeCatalogWithRemote(WAVE_1_SHOWCASE_GAMES, []);
    expect(allDisabled.every((g) => !g.enabled)).toBe(true);
    expect(
      filterCatalogGames(allDisabled, { query: '', filter: 'all', locale: 'en' }),
    ).toHaveLength(0);

    const merged = mergeCatalogWithRemote(WAVE_1_SHOWCASE_GAMES, [
      {
        slug: 'tetris',
        version: '1.1.0',
        engine_version: 1,
        current_season_id: 2,
        category: 'puzzle',
        icon: 'Blocks',
        accent: 'violet',
        display_mode: 'standard',
        is_featured: true,
        sort_order: 1,
        supported_devices: ['desktop', 'mobile'],
        tags: ['tetris', 'ranked'],
        multiplayer_enabled: false,
        saves_enabled: false,
        modes: [
          {
            id: 'marathon',
            sort_order: 'desc',
            score_unit: 'points',
            daily_eligible: true,
            split_device_leaderboard: true,
            rating_strategy: 'none',
          },
        ],
        achievements: [],
        updated_at: '2026-12-21T00:00:00Z',
      },
    ]);

    expect(merged[0]?.slug).toBe('tetris');
    expect(merged[0]?.enabled).toBe(true);
    expect(merged[0]?.sortOrder).toBe(1);
    expect(merged[0]?.category).toBe('puzzle');
    expect(merged[0]?.modeCount).toBe(1);

    const snake = merged.find((g) => g.slug === 'snake');
    expect(snake?.enabled).toBe(false);

    const visible = filterCatalogGames(merged, { query: '', filter: 'all', locale: 'en' });
    expect(visible.map((g) => g.slug)).toEqual(['tetris']);
  });

  it('computes category counts, filters by capabilities/favorites, and sorts cleanly for large libraries', () => {
    const counts = getCatalogCategoryCounts(WAVE_1_SHOWCASE_GAMES);
    expect(counts.all).toBe(4);
    expect(counts.arcade).toBe(2);
    expect(counts.puzzle).toBe(1);
    expect(counts.pvp).toBe(1);

    const cloudGames = filterCatalogGames(WAVE_1_SHOWCASE_GAMES, {
      query: '',
      filter: 'all',
      locale: 'en',
      capabilities: { saves: true },
    });
    expect(cloudGames.map((g) => g.slug)).toEqual(['2048']);

    const sortedAz = sortCatalogGames(WAVE_1_SHOWCASE_GAMES, 'az', 'en');
    expect(sortedAz[0]?.slug).toBe('2048');

    const recentMap = new Map<string, number>([
      ['tic-tac-toe', 200],
      ['2048', 100],
    ]);
    const sortedRecent = sortCatalogGames(WAVE_1_SHOWCASE_GAMES, 'recent', 'en', recentMap);
    expect(sortedRecent.slice(0, 2).map((g) => g.slug)).toEqual(['tic-tac-toe', '2048']);
  });
});
