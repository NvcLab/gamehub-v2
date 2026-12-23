import type { MeResponse } from '@gamehub/api-client';
import type { LevelProgressionConfig } from '@/features/admin/admin-api';
import type { SeasonLeaderboardMeDto } from '@/lib/api';
import type { LocaleKey } from '@/stores/locale-store';

export const SHOWCASE_SLOTS = [1, 2, 3] as const;

export interface ProfileProgressionSummary {
  readonly eternalLevel: number;
  readonly eternalXp: number;
  readonly eternalNextXp: number;
  readonly seasonNumber: number;
  readonly seasonalLevel: number;
  readonly seasonalXp: number;
  readonly seasonalNextXp: number;
  readonly dailyStreak: number;
  readonly streakFreezes: number;
}

export interface ParsedProfileCustomizations {
  readonly pinnedAchievements: readonly string[];
  readonly selectedBackground: string | null;
  readonly selectedFrame: string | null;
  readonly selectedTitle: string | null;
  readonly selectedBadge: string | null;
  readonly totalPlaytimeSec: number;
}

const DEFAULT_PROGRESSION: ProfileProgressionSummary = {
  eternalLevel: 1,
  eternalXp: 0,
  eternalNextXp: 250,
  seasonNumber: 1,
  seasonalLevel: 1,
  seasonalXp: 0,
  seasonalNextXp: 150,
  dailyStreak: 0,
  streakFreezes: 1,
};

export function xpForLevel(level: number, progression?: LevelProgressionConfig): number {
  const safeLevel = Math.max(1, Math.floor(level));
  const configured = progression?.levels.find((tier) => tier.level === safeLevel);
  if (configured) {
    return configured.xp_required;
  }
  if (safeLevel <= 1) {
    return 0;
  }
  return Math.round(250 * (1.4 ** (safeLevel - 1) - 1));
}

export function buildProgressionSummary(
  serverProfile: MeResponse | null,
  currentSeasonId?: number,
  seasonMe?: SeasonLeaderboardMeDto | null,
  levelProgression?: LevelProgressionConfig,
): ProfileProgressionSummary {
  const seasonNumber =
    typeof currentSeasonId === 'number' && currentSeasonId >= 1
      ? currentSeasonId
      : DEFAULT_PROGRESSION.seasonNumber;

  const seasonalLevel =
    seasonMe && seasonMe.seasonal_level >= 1
      ? seasonMe.seasonal_level
      : DEFAULT_PROGRESSION.seasonalLevel;
  const seasonalXp =
    seasonMe && seasonMe.seasonal_xp >= 0 ? seasonMe.seasonal_xp : DEFAULT_PROGRESSION.seasonalXp;
  const seasonalNextXp =
    seasonMe && seasonMe.seasonal_xp > 0
      ? Math.max(xpForLevel(seasonalLevel + 1, levelProgression), seasonalXp + 1)
      : DEFAULT_PROGRESSION.seasonalNextXp;

  if (!serverProfile) {
    return {
      ...DEFAULT_PROGRESSION,
      seasonNumber,
      seasonalLevel,
      seasonalXp,
      seasonalNextXp,
    };
  }

  const eternalLevel = Math.max(1, serverProfile.level);
  const eternalXp = Math.max(0, serverProfile.xp);
  const eternalNextXp = Math.max(xpForLevel(eternalLevel + 1, levelProgression), eternalXp + 1);

  return {
    eternalLevel,
    eternalXp,
    eternalNextXp,
    seasonNumber,
    seasonalLevel,
    seasonalXp,
    seasonalNextXp,
    dailyStreak: Math.max(0, serverProfile.daily_streak),
    streakFreezes: Math.max(0, serverProfile.streak_freezes_left),
  };
}

export function parseProfileCustomizations(profileJson: unknown): ParsedProfileCustomizations {
  if (!profileJson || typeof profileJson !== 'object' || Array.isArray(profileJson)) {
    return {
      pinnedAchievements: [],
      selectedBackground: null,
      selectedFrame: null,
      selectedTitle: null,
      selectedBadge: null,
      totalPlaytimeSec: 0,
    };
  }
  const record = profileJson as Record<string, unknown>;
  const rawPinned = Array.isArray(record.pinned_achievements) ? record.pinned_achievements : [];
  const pinnedAchievements = rawPinned
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .slice(0, 3);

  const selectedBackground =
    typeof record.selected_background === 'string' && record.selected_background.trim().length > 0
      ? record.selected_background.trim()
      : null;

  const selectedFrame =
    typeof record.selected_frame === 'string' && record.selected_frame.trim().length > 0
      ? record.selected_frame.trim()
      : null;

  const selectedTitle =
    typeof record.selected_title === 'string' && record.selected_title.trim().length > 0
      ? record.selected_title.trim()
      : null;

  const selectedBadge =
    typeof record.selected_badge === 'string' && record.selected_badge.trim().length > 0
      ? record.selected_badge.trim()
      : null;

  const rawPlaytime = record.total_playtime_sec ?? record.playtime_sec;
  const totalPlaytimeSec =
    typeof rawPlaytime === 'number' && Number.isFinite(rawPlaytime) && rawPlaytime > 0
      ? Math.floor(rawPlaytime)
      : 0;

  return {
    pinnedAchievements,
    selectedBackground,
    selectedFrame,
    selectedTitle,
    selectedBadge,
    totalPlaytimeSec,
  };
}

export function formatUnlockLabel(itemId: string): string {
  return itemId
    .replace(/^(frame:|badge:|title:|accent:|bg:|background:)/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function isBackgroundUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.startsWith('bg:') || lower.startsWith('background:');
}

export function isTitleUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.startsWith('title:');
}

export function isFrameUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.includes('frame') || lower.includes('accent') || lower.includes('border');
}

export function formatPlaytime(
  totalSeconds: number,
  t: (key: LocaleKey, params?: Record<string, string | number>) => string,
): string {
  const totalMinutes = Math.floor(Math.max(0, totalSeconds) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return t('profile.playtime.hoursMinutes', { hours, minutes });
  }
  return t('profile.playtime.minutes', { minutes });
}

export function getInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'GH';
  }
  if (parts.length === 1) {
    return (parts[0] ?? 'GH').slice(0, 2).toUpperCase();
  }
  return `${parts[0]?.charAt(0) ?? ''}${parts[1]?.charAt(0) ?? ''}`.toUpperCase();
}
