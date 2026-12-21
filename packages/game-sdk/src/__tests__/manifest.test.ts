import { describe, expect, it } from 'vitest';
import { type GameManifestInput, parseGameManifest, safeParseGameManifest } from '../manifest.js';

function createValidManifest(overrides: Partial<GameManifestInput> = {}): GameManifestInput {
  return {
    slug: 'tetris',
    version: '1.0.0',
    engineVersion: 1,
    category: 'puzzle',
    icon: 'Grid2x2',
    accent: 'violet',
    displayMode: 'standard',
    defaultEnabled: true,
    sortOrder: 20,
    supportedDevices: ['desktop', 'mobile'],
    tags: ['puzzle', 'arcade', 'daily'],
    anticheat: {
      strategy: 'deterministic_replay',
      minDurationMs: 15000,
      minScoreForXp: 100,
    },
    saves: {
      enabled: false,
      schemaVersion: 1,
    },
    multiplayer: {
      enabled: false,
      minPlayers: 2,
      maxPlayers: 2,
      supportsSpectators: false,
      supportsAi: false,
    },
    capabilities: {
      replay: true,
      daily: true,
      challenge: true,
      offline: true,
    },
    daily: {
      enabled: true,
      defaultModeId: 'marathon',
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
          en: { title: 'Marathon', description: 'Endless blocks with rising speed.' },
          ru: { title: 'Марафон', description: 'Бесконечный режим с ростом скорости.' },
        },
      },
      {
        id: 'sprint',
        sortOrder: 'asc',
        scoreUnit: 'time_ms',
        dailyEligible: true,
        splitDeviceLeaderboard: true,
        rating: { strategy: 'none' },
        locales: {
          en: { title: 'Sprint 40', description: 'Clear 40 lines as fast as possible.' },
          ru: { title: 'Спринт 40', description: 'Соберите 40 линий как можно быстрее.' },
        },
      },
    ],
    defaultSettings: {
      ghostPiece: true,
      gridLines: true,
    },
    achievements: [
      {
        id: 'tetris_first_tetris',
        kind: 'one_shot',
        xpReward: 75,
        icon: 'Zap',
        rule: { metric: 'metadata.tetrises', op: '>=', target: 1 },
        locales: {
          en: { title: 'Clean Sweep', description: 'Clear 4 lines at once.' },
          ru: { title: 'Тетрис!', description: 'Уберите 4 линии за один ход.' },
        },
      },
      {
        id: 'tetris_sprint_master',
        kind: 'tiered',
        icon: 'Timer',
        tiers: [
          { tier: 1, target: 120000, xpReward: 100 },
          { tier: 2, target: 90000, xpReward: 200 },
          { tier: 3, target: 60000, xpReward: 400 },
        ],
        rule: { modeId: 'sprint', metric: 'score', op: '<=' },
        locales: {
          en: { title: 'Speedrunner', description: 'Finish Sprint 40 faster than target.' },
          ru: { title: 'Спидраннер', description: 'Пройдите Спринт 40 быстрее цели.' },
        },
      },
      {
        id: 'tetris_t_spin_triple',
        kind: 'secret',
        xpReward: 250,
        icon: 'Sparkles',
        rule: { metric: 'metadata.tSpinTriples', op: '>=', target: 1 },
        locales: {
          en: { title: 'Hidden Twist', description: 'Land a T-Spin Triple.' },
          ru: { title: 'Скрытый поворот', description: 'Выполните T-Spin Triple.' },
        },
      },
    ],
    ...overrides,
  };
}

describe('GameManifestSchema', () => {
  it('parses a complete manifest matching GAME_AUTHORING.md', () => {
    const parsed = parseGameManifest(createValidManifest());
    expect(parsed.slug).toBe('tetris');
    expect(parsed.modes).toHaveLength(2);
    expect(parsed.modes[1]?.sortOrder).toBe('asc');
    expect(parsed.achievements).toHaveLength(3);
    expect(parsed.daily?.defaultModeId).toBe('marathon');
  });

  it('supports multiplayer rating strategies (glicko2_1v1, seasonal_points)', () => {
    const manifest = createValidManifest({
      slug: 'tic-tac-toe',
      category: 'board',
      accent: 'indigo',
      anticheat: { strategy: 'server_authoritative' },
      multiplayer: {
        enabled: true,
        minPlayers: 2,
        maxPlayers: 2,
        supportsSpectators: true,
        supportsAi: true,
      },
      daily: undefined,
      modes: [
        {
          id: 'gomoku-15x15',
          sortOrder: 'desc',
          scoreUnit: 'rating',
          dailyEligible: false,
          splitDeviceLeaderboard: false,
          rating: {
            strategy: 'glicko2_1v1',
            provisionalMatches: 10,
            initialRating: 1500,
            initialRd: 350,
          },
          locales: {
            en: { title: 'Gomoku 15x15', description: 'Five in a row.' },
            ru: { title: 'Гомоку 15x15', description: 'Пять в ряд.' },
          },
        },
      ],
      achievements: [],
    });

    const parsed = parseGameManifest(manifest);
    expect(parsed.multiplayer.enabled).toBe(true);
    expect(parsed.modes[0]?.rating.strategy).toBe('glicko2_1v1');
  });

  it('rejects invalid slugs, semver, accents, and maxPlayers < minPlayers', () => {
    expect(safeParseGameManifest(createValidManifest({ slug: 'Bad_Slug' })).success).toBe(false);
    expect(safeParseGameManifest(createValidManifest({ version: '1.0' })).success).toBe(false);
    expect(safeParseGameManifest(createValidManifest({ accent: 'neon' as never })).success).toBe(
      false,
    );
    expect(
      safeParseGameManifest(
        createValidManifest({
          multiplayer: {
            enabled: true,
            minPlayers: 4,
            maxPlayers: 2,
            supportsSpectators: false,
            supportsAi: false,
          },
        }),
      ).success,
    ).toBe(false);
  });

  it('rejects duplicate mode ids and unknown modeId references', () => {
    const dupMode = createValidManifest();
    const firstMode = dupMode.modes[0];
    if (!firstMode) {
      throw new Error('Expected at least one mode in fixture');
    }
    dupMode.modes = [firstMode, { ...firstMode }];
    expect(safeParseGameManifest(dupMode).success).toBe(false);

    const badDaily = createValidManifest({
      daily: { enabled: true, defaultModeId: 'nonexistent' },
    });
    expect(safeParseGameManifest(badDaily).success).toBe(false);

    const badAchievementRef = createValidManifest({
      achievements: [
        {
          id: 'bad_ref',
          kind: 'one_shot',
          xpReward: 50,
          icon: 'Award',
          rule: { modeId: 'missing_mode', metric: 'score', op: '>=', target: 100 },
          locales: {
            en: { title: 'Bad', description: 'Bad ref' },
            ru: { title: 'Ошибка', description: 'Неверный режим' },
          },
        },
      ],
    });
    expect(safeParseGameManifest(badAchievementRef).success).toBe(false);
  });

  it('enforces target on one_shot/secret achievements and strictly increasing tiers', () => {
    const missingTarget = createValidManifest({
      achievements: [
        {
          id: 'no_target',
          kind: 'one_shot',
          xpReward: 50,
          icon: 'Award',
          rule: { metric: 'score', op: '>=' },
          locales: {
            en: { title: 'No target', description: 'Missing target' },
            ru: { title: 'Без цели', description: 'Нет цели' },
          },
        },
      ],
    });
    expect(safeParseGameManifest(missingTarget).success).toBe(false);

    const unorderedTiers = createValidManifest({
      achievements: [
        {
          id: 'bad_tiers',
          kind: 'tiered',
          icon: 'Timer',
          tiers: [
            { tier: 2, target: 100, xpReward: 50 },
            { tier: 1, target: 200, xpReward: 100 },
          ],
          rule: { metric: 'score', op: '>=' },
          locales: {
            en: { title: 'Bad tiers', description: 'Wrong order' },
            ru: { title: 'Плохие уровни', description: 'Неверный порядок' },
          },
        },
      ],
    });
    expect(safeParseGameManifest(unorderedTiers).success).toBe(false);
  });
});
