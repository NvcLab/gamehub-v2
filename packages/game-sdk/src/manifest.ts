import { z } from 'zod';

export const GAME_ACCENTS = [
  'emerald',
  'amber',
  'violet',
  'indigo',
  'rose',
  'cyan',
  'orange',
  'sky',
] as const;

export const GAME_CATEGORIES = [
  'arcade',
  'puzzle',
  'board',
  'card',
  'strategy',
  'simulator',
  'party',
  'trivia',
  'word',
  'action',
] as const;

export const GAME_DISPLAY_MODES = ['standard', 'immersive'] as const;

export const SUPPORTED_DEVICES = ['desktop', 'mobile'] as const;

export const ANTICHEAT_STRATEGIES = [
  'deterministic_replay',
  'invariants',
  'server_authoritative',
] as const;

export const SCORE_SORT_ORDERS = ['asc', 'desc'] as const;

export const SCORE_UNITS = ['points', 'time_ms', 'coins', 'elements', 'rating'] as const;

export const RATING_STRATEGIES = [
  'none',
  'glicko2_1v1',
  'glicko2_ffa',
  'openskill_team',
  'seasonal_points',
] as const;

export const ACHIEVEMENT_OPERATORS = ['>=', '<=', '>', '<', '=='] as const;

export const GameAccentSchema = z.enum(GAME_ACCENTS);
export type GameAccent = z.infer<typeof GameAccentSchema>;

export const GameCategorySchema = z.enum(GAME_CATEGORIES);
export type GameCategory = z.infer<typeof GameCategorySchema>;

export const GameDisplayModeSchema = z.enum(GAME_DISPLAY_MODES);
export type GameDisplayMode = z.infer<typeof GameDisplayModeSchema>;

export const SupportedDeviceSchema = z.enum(SUPPORTED_DEVICES);
export type SupportedDevice = z.infer<typeof SupportedDeviceSchema>;

export const AnticheatStrategySchema = z.enum(ANTICHEAT_STRATEGIES);
export type AnticheatStrategy = z.infer<typeof AnticheatStrategySchema>;

export const ScoreSortOrderSchema = z.enum(SCORE_SORT_ORDERS);
export type ScoreSortOrder = z.infer<typeof ScoreSortOrderSchema>;

export const ScoreUnitSchema = z.enum(SCORE_UNITS);
export type ScoreUnit = z.infer<typeof ScoreUnitSchema>;

export const RatingStrategySchema = z.enum(RATING_STRATEGIES);
export type RatingStrategy = z.infer<typeof RatingStrategySchema>;

export const AchievementOperatorSchema = z.enum(ACHIEVEMENT_OPERATORS);
export type AchievementOperator = z.infer<typeof AchievementOperatorSchema>;

export const LocalizedCopySchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
});
export type LocalizedCopy = z.infer<typeof LocalizedCopySchema>;

export const LocalizedPairSchema = z.object({
  en: LocalizedCopySchema,
  ru: LocalizedCopySchema,
});
export type LocalizedPair = z.infer<typeof LocalizedPairSchema>;

export const RatingTierSchema = z.object({
  id: z.string().min(1),
  minRating: z.number(),
});
export type RatingTier = z.infer<typeof RatingTierSchema>;

export const RatingConfigSchema = z.object({
  strategy: RatingStrategySchema,
  provisionalMatches: z.number().int().positive().optional(),
  initialRating: z.number().optional(),
  initialRd: z.number().positive().optional(),
  tiers: z.array(RatingTierSchema).optional(),
});
export type RatingConfig = z.infer<typeof RatingConfigSchema>;

export const GameModeManifestSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'Mode id must be lowercase alphanumeric with - or _'),
  sortOrder: ScoreSortOrderSchema,
  scoreUnit: ScoreUnitSchema,
  dailyEligible: z.boolean().default(false),
  splitDeviceLeaderboard: z.boolean().default(false),
  rating: RatingConfigSchema.default({ strategy: 'none' }),
  locales: LocalizedPairSchema,
});
export type GameModeManifest = z.infer<typeof GameModeManifestSchema>;

export const AchievementRuleSchema = z.object({
  modeId: z.string().min(1).optional(),
  metric: z.string().min(1),
  op: AchievementOperatorSchema,
  target: z.number().optional(),
});
export type AchievementRule = z.infer<typeof AchievementRuleSchema>;

export const AchievementTierSchema = z.object({
  tier: z.number().int().positive(),
  target: z.number(),
  xpReward: z.number().int().nonnegative(),
});
export type AchievementTier = z.infer<typeof AchievementTierSchema>;

const AchievementBaseSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/, 'Achievement id must be lowercase snake/kebab-case'),
  icon: z.string().min(1),
  rule: AchievementRuleSchema,
  locales: LocalizedPairSchema,
});

export const OneShotAchievementSchema = AchievementBaseSchema.extend({
  kind: z.literal('one_shot'),
  xpReward: z.number().int().nonnegative(),
  secret: z.boolean().optional(),
}).refine((value) => value.rule.target !== undefined, {
  message: 'one_shot achievement rule must define a numeric target',
  path: ['rule', 'target'],
});

export const SecretAchievementSchema = AchievementBaseSchema.extend({
  kind: z.literal('secret'),
  xpReward: z.number().int().nonnegative(),
  secret: z.literal(true).optional(),
}).refine((value) => value.rule.target !== undefined, {
  message: 'secret achievement rule must define a numeric target',
  path: ['rule', 'target'],
});

export const TieredAchievementSchema = AchievementBaseSchema.extend({
  kind: z.literal('tiered'),
  secret: z.boolean().optional(),
  tiers: z.array(AchievementTierSchema).min(1),
}).superRefine((value, ctx) => {
  let prevTier = 0;
  for (const [index, entry] of value.tiers.entries()) {
    if (entry.tier <= prevTier) {
      ctx.addIssue({
        code: 'custom',
        message: 'Achievement tiers must have strictly increasing tier numbers',
        path: ['tiers', index, 'tier'],
      });
    }
    prevTier = entry.tier;
  }
});

export const AchievementManifestSchema = z.discriminatedUnion('kind', [
  OneShotAchievementSchema,
  TieredAchievementSchema,
  SecretAchievementSchema,
]);
export type AchievementManifest = z.infer<typeof AchievementManifestSchema>;

export const GameAnticheatConfigSchema = z.object({
  strategy: AnticheatStrategySchema,
  minDurationMs: z.number().int().nonnegative().optional(),
  minScoreForXp: z.number().nonnegative().optional(),
});
export type GameAnticheatConfig = z.infer<typeof GameAnticheatConfigSchema>;

export const GameSavesConfigSchema = z.object({
  enabled: z.boolean(),
  schemaVersion: z.number().int().positive(),
});
export type GameSavesConfig = z.infer<typeof GameSavesConfigSchema>;

export const GameMultiplayerConfigSchema = z
  .object({
    enabled: z.boolean(),
    minPlayers: z.number().int().positive(),
    maxPlayers: z.number().int().positive(),
    supportsSpectators: z.boolean().default(false),
    supportsAi: z.boolean().default(false),
  })
  .refine((value) => value.maxPlayers >= value.minPlayers, {
    message: 'multiplayer.maxPlayers must be >= multiplayer.minPlayers',
    path: ['maxPlayers'],
  });
export type GameMultiplayerConfig = z.infer<typeof GameMultiplayerConfigSchema>;

export const GameCapabilitiesSchema = z.object({
  replay: z.boolean().optional(),
  saves: z.boolean().optional(),
  daily: z.boolean().optional(),
  challenge: z.boolean().optional(),
  multiplayer: z.boolean().optional(),
  offline: z.boolean().optional(),
  touchControls: z.boolean().optional(),
});
export type GameCapabilities = z.infer<typeof GameCapabilitiesSchema>;

export const GameDailyConfigSchema = z.object({
  enabled: z.boolean(),
  defaultModeId: z.string().min(1).optional(),
});
export type GameDailyConfig = z.infer<typeof GameDailyConfigSchema>;

export const GameSettingValueSchema = z.union([z.boolean(), z.number(), z.string()]);
export type GameSettingValue = z.infer<typeof GameSettingValueSchema>;

export const GameManifestSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Game slug must be kebab-case'),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Game version must follow semver'),
    engineVersion: z.number().int().positive(),
    category: GameCategorySchema,
    icon: z.string().min(1),
    accent: GameAccentSchema,
    displayMode: GameDisplayModeSchema.default('standard'),
    defaultEnabled: z.boolean().default(true),
    sortOrder: z.number().int().default(100),
    supportedDevices: z.array(SupportedDeviceSchema).min(1),
    tags: z.array(z.string().min(1)).default([]),
    anticheat: GameAnticheatConfigSchema,
    saves: GameSavesConfigSchema.default({ enabled: false, schemaVersion: 1 }),
    multiplayer: GameMultiplayerConfigSchema.default({
      enabled: false,
      minPlayers: 2,
      maxPlayers: 2,
      supportsSpectators: false,
      supportsAi: false,
    }),
    capabilities: GameCapabilitiesSchema.optional(),
    daily: GameDailyConfigSchema.optional(),
    modes: z.array(GameModeManifestSchema).min(1),
    defaultSettings: z.record(z.string(), GameSettingValueSchema).optional(),
    achievements: z.array(AchievementManifestSchema).default([]),
  })
  .superRefine((manifest, ctx) => {
    const modeIds = new Set<string>();
    for (const [index, mode] of manifest.modes.entries()) {
      if (modeIds.has(mode.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate mode id "${mode.id}"`,
          path: ['modes', index, 'id'],
        });
      }
      modeIds.add(mode.id);
    }

    if (manifest.daily?.defaultModeId && !modeIds.has(manifest.daily.defaultModeId)) {
      ctx.addIssue({
        code: 'custom',
        message: `daily.defaultModeId "${manifest.daily.defaultModeId}" does not match any declared mode`,
        path: ['daily', 'defaultModeId'],
      });
    }

    const achievementIds = new Set<string>();
    for (const [index, achievement] of manifest.achievements.entries()) {
      if (achievementIds.has(achievement.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate achievement id "${achievement.id}"`,
          path: ['achievements', index, 'id'],
        });
      }
      achievementIds.add(achievement.id);

      if (achievement.rule.modeId && !modeIds.has(achievement.rule.modeId)) {
        ctx.addIssue({
          code: 'custom',
          message: `Achievement "${achievement.id}" references unknown modeId "${achievement.rule.modeId}"`,
          path: ['achievements', index, 'rule', 'modeId'],
        });
      }
    }
  });

export type GameManifestInput = z.input<typeof GameManifestSchema>;
export type GameManifest = z.output<typeof GameManifestSchema>;

export function parseGameManifest(input: unknown): GameManifest {
  return GameManifestSchema.parse(input);
}

export function safeParseGameManifest(input: unknown) {
  return GameManifestSchema.safeParse(input);
}
