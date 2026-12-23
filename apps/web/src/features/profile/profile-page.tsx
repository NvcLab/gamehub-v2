import type { MeResponse } from '@gamehub/api-client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import {
  Award,
  Calendar,
  Check,
  Clock,
  Cloud,
  Copy,
  ExternalLink,
  Flame,
  Gift,
  KeyRound,
  LogIn,
  LogOut,
  Palette,
  Settings,
  Shield,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AvatarWithFrame,
  type CosmeticItemDto,
  CosmeticTitleBadge,
  getCosmeticLocalizedName,
  ProfileBannerBackground,
} from '@/components/profile-cosmetics';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import {
  fetchPlatformConfig,
  fetchPublicCosmetics,
  fetchPublicLevelStats,
  type LevelProgressionConfig,
  redeemPromoCode,
} from '@/features/admin/admin-api';
import { AchievementsBrowser } from '@/features/profile/achievements-browser';
import {
  type AchievementItemDto,
  fetchAchievements,
  fetchGamesCatalog,
  fetchPublicUserProfile,
  fetchSeasonLeaderboard,
  patchMeProfilePreferences,
  type SeasonLeaderboardMeDto,
} from '@/lib/api';
import { getCatalogGames, mergeCatalogWithRemote, resolveGameIcon } from '@/lib/game-catalog';
import { isTelegramMiniApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

const SHOWCASE_SLOTS = [1, 2, 3] as const;

interface ProfileProgressionSummary {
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

interface ParsedProfileCustomizations {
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

function xpForLevel(level: number, progression?: LevelProgressionConfig): number {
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

function buildProgressionSummary(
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

function parseProfileCustomizations(profileJson: unknown): ParsedProfileCustomizations {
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

function formatUnlockLabel(itemId: string): string {
  return itemId
    .replace(/^(frame:|badge:|title:|accent:|bg:|background:)/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function isBackgroundUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.startsWith('bg:') || lower.startsWith('background:');
}

function isTitleUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.startsWith('title:');
}

function isFrameUnlock(itemId: string): boolean {
  const lower = itemId.toLowerCase();
  return lower.includes('frame') || lower.includes('accent') || lower.includes('border');
}

function formatPlaytime(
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

function getInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'GH';
  }
  if (parts.length === 1) {
    return (parts[0] ?? 'GH').slice(0, 2).toUpperCase();
  }
  return `${parts[0]?.charAt(0) ?? ''}${parts[1]?.charAt(0) ?? ''}`.toUpperCase();
}

const GUEST_BENEFITS: ReadonlyArray<{
  readonly key: LocaleKey;
  readonly icon: typeof ShieldCheck;
}> = [
  { key: 'profile.guest.benefit.security', icon: KeyRound },
  { key: 'profile.guest.benefit.saves', icon: Cloud },
  { key: 'profile.guest.benefit.ranked', icon: Trophy },
  { key: 'profile.guest.benefit.daily', icon: Flame },
  { key: 'profile.guest.benefit.friends', icon: Users },
];

export function ProfilePage() {
  const { locale, t } = useI18n();
  const mode = useAuthStore((state) => state.mode);
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const guest = useAuthStore((state) => state.guest);
  const login = useAuthStore((state) => state.login);
  const logout = useAuthStore((state) => state.logout);
  const getAccountManagementUrl = useAuthStore((state) => state.getAccountManagementUrl);

  const [copiedId, setCopiedId] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoFeedback, setPromoFeedback] = useState<{
    readonly kind: 'success' | 'error';
    readonly message: string;
  } | null>(null);

  const isAuthenticated = (mode === 'oidc' || mode === 'telegram_miniapp') && user !== null;
  const inMiniApp = isTelegramMiniApp() || mode === 'telegram_miniapp';

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    enabled: isAuthenticated,
    retry: false,
    staleTime: 60_000,
  });

  const {
    data: achievementsData,
    isLoading: achievementsLoading,
    isError: achievementsError,
    refetch: refetchAchievements,
  } = useQuery({
    queryKey: ['achievements', user?.id ?? 'guest'],
    queryFn: ({ signal }) => fetchAchievements(undefined, signal),
    enabled: isAuthenticated && Boolean(accessToken),
    retry: false,
    staleTime: 60_000,
  });

  const { data: platformConfig } = useQuery({
    queryKey: ['platform', 'config'],
    queryFn: ({ signal }) => fetchPlatformConfig(signal),
    retry: false,
    staleTime: 60_000,
  });

  const { data: cosmeticsData } = useQuery({
    queryKey: ['cosmetics', 'public'],
    queryFn: ({ signal }) => fetchPublicCosmetics(signal),
    retry: false,
    staleTime: 60_000,
  });

  const { data: levelStats } = useQuery({
    queryKey: ['platform', 'level-stats'],
    queryFn: ({ signal }) => fetchPublicLevelStats(signal),
    enabled: isAuthenticated,
    retry: false,
    staleTime: 60_000,
  });

  const { data: seasonLeaderboard } = useQuery({
    queryKey: ['leaderboards', 'platform', 'season', user?.id ?? 'guest'],
    queryFn: ({ signal }) => fetchSeasonLeaderboard({ limit: 5 }, signal),
    enabled: isAuthenticated && Boolean(accessToken),
    retry: false,
    staleTime: 60_000,
  });

  const profilePatchMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) => patchMeProfilePreferences(patch),
    onSuccess: (updatedProfile) => {
      useAuthStore.setState({ serverProfile: updatedProfile });
    },
  });

  const redeemPromoMutation = useMutation({
    mutationFn: (code: string) => redeemPromoCode(code),
    onSuccess: async (res) => {
      setPromoCodeInput('');
      let message: string;
      if (res.reward_kind === 'xp') {
        message = t('profile.promo.successXp', { code: res.code, value: res.reward_value });
      } else if (res.reward_kind === 'streak_freeze') {
        message = t('profile.promo.successFreeze', { code: res.code, value: res.reward_value });
      } else {
        message = t('profile.promo.successUnlock', {
          code: res.code,
          value: formatUnlockLabel(res.reward_value),
        });
      }
      setPromoFeedback({ kind: 'success', message });
      await useAuthStore.getState().syncServerProfile();
    },
    onError: (err) => {
      setPromoFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to redeem promo code',
      });
    },
  });

  const gamesBySlug = useMemo(() => {
    const merged = mergeCatalogWithRemote(getCatalogGames(), remoteCatalog?.games);
    return new Map(merged.map((game) => [game.slug, game]));
  }, [remoteCatalog?.games]);

  const customizations = useMemo(
    () => parseProfileCustomizations(serverProfile?.profile_json),
    [serverProfile?.profile_json],
  );

  const achievementsById = useMemo(() => {
    const map = new Map<string, AchievementItemDto>();
    for (const item of achievementsData?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [achievementsData?.items]);

  const cosmeticsById = useMemo(() => {
    const map = new Map<string, CosmeticItemDto>();
    for (const item of cosmeticsData?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [cosmeticsData?.items]);

  const levelPercentByLevel = useMemo(() => {
    const map = new Map<number, number>();
    for (const entry of levelStats?.distribution ?? []) {
      map.set(entry.level, entry.percent);
    }
    return map;
  }, [levelStats?.distribution]);

  const availableUnlocks = useMemo(() => {
    const merged = new Set<string>(serverProfile?.unlocks ?? []);
    for (const item of cosmeticsData?.items ?? []) {
      if (item.is_default) {
        merged.add(item.id);
      }
    }
    const level = serverProfile?.level ?? 1;
    const tiers = platformConfig?.level_progression?.levels;
    if (tiers && tiers.length > 0) {
      for (const tier of tiers) {
        if (tier.level > level) continue;
        for (const reward of tier.rewards) {
          if (
            (reward.kind === 'frame' ||
              reward.kind === 'background' ||
              reward.kind === 'badge' ||
              reward.kind === 'title') &&
            reward.item_id
          ) {
            const fullId = reward.item_id.includes(':')
              ? reward.item_id
              : `${reward.kind}:${reward.item_id}`;
            merged.add(fullId);
          }
        }
      }
    } else {
      if (level >= 5) merged.add('frame:level_5');
      if (level >= 10) merged.add('badge:veteran_10');
      if (level >= 15) merged.add('frame:level_15');
    }
    return Array.from(merged);
  }, [
    cosmeticsData?.items,
    platformConfig?.level_progression?.levels,
    serverProfile?.level,
    serverProfile?.unlocks,
  ]);

  const backgroundUnlocks = useMemo(
    () =>
      availableUnlocks.filter((id) => {
        const meta = cosmeticsById.get(id);
        return meta ? meta.kind === 'background' : isBackgroundUnlock(id);
      }),
    [availableUnlocks, cosmeticsById],
  );
  const frameUnlocks = useMemo(
    () =>
      availableUnlocks.filter((id) => {
        const meta = cosmeticsById.get(id);
        return meta ? meta.kind === 'frame' : isFrameUnlock(id);
      }),
    [availableUnlocks, cosmeticsById],
  );
  const titleUnlocks = useMemo(
    () =>
      availableUnlocks.filter((id) => {
        const meta = cosmeticsById.get(id);
        return meta ? meta.kind === 'title' : isTitleUnlock(id);
      }),
    [availableUnlocks, cosmeticsById],
  );
  const badgeUnlocks = useMemo(
    () =>
      availableUnlocks.filter((id) => {
        const meta = cosmeticsById.get(id);
        if (meta) {
          return meta.kind === 'badge';
        }
        return !isBackgroundUnlock(id) && !isFrameUnlock(id) && !isTitleUnlock(id);
      }),
    [availableUnlocks, cosmeticsById],
  );

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-3xl space-y-6" data-testid="profile-guest-view">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {t('profile.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('profile.subtitle')}</p>
        </div>

        <Card className="overflow-hidden">
          <div className="h-1 w-full bg-primary" aria-hidden="true" />
          <CardHeader className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-border bg-elevated text-muted-foreground">
                  <User className="size-7" aria-hidden="true" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-lg sm:text-xl">{guest.displayName}</CardTitle>
                    <Badge variant="outline">{t('profile.guest.badge')}</Badge>
                  </div>
                  <CardDescription>{t('profile.guest.description')}</CardDescription>
                </div>
              </div>

              <Button variant="outline" size="sm" asChild>
                <Link to="/settings">
                  <Settings className="size-3.5" aria-hidden="true" />
                  <span>{t('profile.settingsLink')}</span>
                </Link>
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/80 px-4 py-3">
              <span className="text-xs font-medium text-muted-foreground">
                {t('profile.guest.idLabel')}
              </span>
              <code
                data-testid="guest-id-value"
                className="font-mono text-xs text-foreground break-all tabular-nums"
              >
                {guest.id}
              </code>
            </div>
          </CardHeader>

          <Separator />

          <CardContent className="space-y-5 pt-5">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                {t('profile.guest.benefitsTitle')}
              </h2>
              <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {GUEST_BENEFITS.map(({ key, icon: Icon }) => (
                  <li
                    key={key}
                    className="flex items-start gap-2.5 rounded-xl border border-border bg-canvas/60 px-3.5 py-2.5 text-sm text-foreground"
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="text-xs sm:text-sm leading-snug text-muted-foreground">
                      {t(key)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                size="lg"
                onClick={() => {
                  void login('/profile');
                }}
                data-testid="profile-sign-in"
              >
                <LogIn className="size-4" aria-hidden="true" />
                <span>{t('profile.guest.signInCta')}</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const accountManagementUrl = getAccountManagementUrl();
  const progression = buildProgressionSummary(
    serverProfile,
    bootstrap?.current_season_id,
    seasonLeaderboard?.me,
    platformConfig?.level_progression,
  );
  const eternalPercent = Math.min(
    100,
    Math.max(0, Math.round((progression.eternalXp / progression.eternalNextXp) * 100)),
  );
  const seasonalPercent = Math.min(
    100,
    Math.max(0, Math.round((progression.seasonalXp / progression.seasonalNextXp) * 100)),
  );
  const effectiveRole = serverProfile?.role ?? user.role;
  const showRoleBadge = effectiveRole === 'admin' || effectiveRole === 'moderator';
  const playerMatchId = serverProfile?.id ?? user.id;

  const selectedBackgroundItem = customizations.selectedBackground
    ? (cosmeticsById.get(customizations.selectedBackground) ?? null)
    : null;
  const selectedFrameItem = customizations.selectedFrame
    ? (cosmeticsById.get(customizations.selectedFrame) ?? null)
    : null;
  const selectedTitleItem = customizations.selectedTitle
    ? (cosmeticsById.get(customizations.selectedTitle) ?? null)
    : null;
  const selectedBadgeItem = customizations.selectedBadge
    ? (cosmeticsById.get(customizations.selectedBadge) ?? null)
    : null;

  const handleCopyMatchId = async () => {
    try {
      await navigator.clipboard?.writeText(playerMatchId);
    } catch {
      // Clipboard may be unavailable in restricted contexts; still surface feedback cleanly.
    }
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 2000);
  };

  const handleTogglePinAchievement = (achievementId: string) => {
    const current = customizations.pinnedAchievements;
    const exists = current.includes(achievementId);
    const next = exists
      ? current.filter((id) => id !== achievementId)
      : [...current, achievementId].slice(0, 3);
    profilePatchMutation.mutate({ pinned_achievements: next });
  };

  const handleSelectBackground = (backgroundId: string | null) => {
    profilePatchMutation.mutate({ selected_background: backgroundId });
  };

  const handleSelectFrame = (frameId: string | null) => {
    profilePatchMutation.mutate({ selected_frame: frameId });
  };

  const handleSelectTitle = (titleId: string | null) => {
    profilePatchMutation.mutate({ selected_title: titleId });
  };

  const handleSelectBadge = (badgeId: string | null) => {
    profilePatchMutation.mutate({ selected_badge: badgeId });
  };

  const levelTrackTiers = platformConfig?.level_progression?.levels ?? [];

  return (
    <div className="space-y-6" data-testid="profile-authenticated-view">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t('profile.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('profile.subtitle')}</p>
      </div>

      <Card className="overflow-hidden">
        <ProfileBannerBackground background={selectedBackgroundItem}>
          <CardContent className="p-5 sm:p-6">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-4 min-w-0">
                <AvatarWithFrame
                  avatarUrl={user.avatarUrl}
                  displayName={user.displayName}
                  initials={getInitials(user.displayName)}
                  frame={selectedFrameItem}
                  fallbackFrameId={customizations.selectedFrame}
                  levelBadge={t('profile.levelBadge', { level: progression.eternalLevel })}
                  initialsTestId="profile-avatar-initials"
                />

                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      data-testid="profile-display-name"
                      className="text-xl font-bold tracking-tight text-foreground truncate"
                    >
                      {user.displayName}
                    </h2>

                    {customizations.selectedTitle ? (
                      <CosmeticTitleBadge
                        item={selectedTitleItem}
                        fallbackLabel={formatUnlockLabel(customizations.selectedTitle)}
                        locale={locale}
                        dataTestId="profile-equipped-title"
                      />
                    ) : null}

                    {customizations.selectedBadge ? (
                      <CosmeticTitleBadge
                        item={selectedBadgeItem}
                        fallbackLabel={formatUnlockLabel(customizations.selectedBadge)}
                        locale={locale}
                        dataTestId="profile-equipped-badge"
                      />
                    ) : null}

                    {showRoleBadge ? (
                      <Badge
                        variant={effectiveRole === 'admin' ? 'destructive' : 'warning'}
                        data-testid="profile-role-badge"
                      >
                        <Shield className="size-3" aria-hidden="true" />
                        <span>
                          {effectiveRole === 'admin'
                            ? t('profile.role.admin')
                            : t('profile.role.moderator')}
                        </span>
                      </Badge>
                    ) : null}

                    <Badge variant="secondary" className="text-[11px]">
                      {mode === 'telegram_miniapp'
                        ? t('profile.authMode.telegram')
                        : t('profile.authMode.oidc')}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
                    <span data-testid="profile-username" className="font-mono text-sm truncate">
                      @{user.username}
                    </span>

                    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/80 px-2 py-0.5 font-mono text-[11px] text-foreground tabular-nums">
                      <span className="text-muted-foreground">{t('profile.matchId.label')}:</span>
                      <code data-testid="profile-match-id" className="max-w-36 truncate">
                        {playerMatchId}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyMatchId()}
                        aria-label={t('profile.matchId.copy')}
                        data-testid="copy-match-id-button"
                        className="ml-0.5 inline-flex items-center text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {copiedId ? (
                          <Check className="size-3 text-emerald-500" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3" aria-hidden="true" />
                        )}
                      </button>
                    </span>

                    <span
                      data-testid="profile-playtime"
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-canvas/80 px-2 py-0.5 font-mono text-[11px] text-foreground tabular-nums"
                    >
                      <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                      <span>{t('profile.playtime.label')}:</span>
                      <span>
                        {formatPlaytime(
                          Math.max(
                            typeof serverProfile?.total_playtime_sec === 'number' &&
                              Number.isFinite(serverProfile.total_playtime_sec)
                              ? Math.floor(serverProfile.total_playtime_sec)
                              : 0,
                            customizations.totalPlaytimeSec,
                          ),
                          t,
                        )}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <Button variant="default" size="sm" asChild>
                  <a
                    href={accountManagementUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="manage-account-link"
                  >
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    <span>{t('profile.manageAccount')}</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                </Button>

                <Button variant="outline" size="sm" asChild>
                  <Link to="/settings">
                    <Settings className="size-4" aria-hidden="true" />
                    <span>{t('profile.settingsLink')}</span>
                  </Link>
                </Button>

                {!inMiniApp ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void logout();
                    }}
                    data-testid="profile-sign-out"
                  >
                    <LogOut className="size-4" aria-hidden="true" />
                    <span>{t('auth.signOut')}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </CardContent>
        </ProfileBannerBackground>
      </Card>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card data-testid="profile-eternal-xp-card">
          <CardHeader className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Trophy className="size-4 text-primary" aria-hidden="true" />
                <span>{t('profile.eternalXp.title')}</span>
              </CardTitle>
              <Badge variant="default" className="font-mono tabular-nums">
                {t('profile.levelBadge', { level: progression.eternalLevel })}
              </Badge>
            </div>
            <CardDescription className="text-xs">{t('profile.eternalXp.subtitle')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Progress value={eternalPercent} aria-label={t('profile.eternalXp.title')} />
            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
              <span className="font-mono text-foreground">
                {t('profile.xpProgress', {
                  current: progression.eternalXp,
                  next: progression.eternalNextXp,
                })}
              </span>
              <span className="font-mono">{eternalPercent}%</span>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="profile-seasonal-xp-card">
          <CardHeader className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Calendar className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{t('profile.seasonalXp.title')}</span>
              </CardTitle>
              <Badge variant="secondary" className="font-mono tabular-nums">
                {t('profile.levelBadge', { level: progression.seasonalLevel })}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              {t('profile.seasonalXp.subtitle', { season: progression.seasonNumber })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Progress value={seasonalPercent} aria-label={t('profile.seasonalXp.title')} />
            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
              <span className="font-mono text-foreground">
                {t('profile.xpProgress', {
                  current: progression.seasonalXp,
                  next: progression.seasonalNextXp,
                })}
              </span>
              <span className="font-mono">{seasonalPercent}%</span>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="profile-streak-card">
          <CardHeader className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Flame className="size-4 text-amber-500" aria-hidden="true" />
              <span>{t('profile.streak.title')}</span>
            </CardTitle>
            <CardDescription className="text-xs">{t('profile.streak.subtitle')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-border bg-canvas/70 px-3 py-2.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('profile.streak.daysLabel')}
                </p>
                <p
                  data-testid="profile-streak-days"
                  className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-foreground tabular-nums"
                >
                  <Flame className="size-4 text-amber-500" aria-hidden="true" />
                  <span>{progression.dailyStreak}</span>
                </p>
              </div>
              <div className="rounded-xl border border-border bg-canvas/70 px-3 py-2.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('profile.streak.freezesLabel')}
                </p>
                <p
                  data-testid="profile-streak-freezes"
                  className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-foreground tabular-nums"
                >
                  <Snowflake className="size-4 text-sky-500" aria-hidden="true" />
                  <span>{progression.streakFreezes}</span>
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      <Card data-testid="profile-achievement-showcase">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="size-4 text-primary" aria-hidden="true" />
              <CardTitle>{t('profile.showcase.title')}</CardTitle>
            </div>
            {profilePatchMutation.isPending ? (
              <span className="font-mono text-xs text-muted-foreground">
                {t('profile.showcase.saving')}
              </span>
            ) : null}
          </div>
          <CardDescription>{t('profile.showcase.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {SHOWCASE_SLOTS.map((slot, index) => {
              const pinnedId = customizations.pinnedAchievements[index];
              const achievement = pinnedId ? achievementsById.get(pinnedId) : undefined;
              if (!pinnedId || !achievement) {
                return (
                  <div
                    key={slot}
                    data-testid={`achievement-slot-${slot}`}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-canvas/60 px-4 py-6 text-center"
                  >
                    <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-elevated text-muted-foreground">
                      <Award className="size-5" aria-hidden="true" />
                    </span>
                    <p className="text-xs font-semibold text-foreground">
                      {t('profile.showcase.slotLabel', { slot })}
                    </p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {t('profile.showcase.slotEmpty')}
                    </p>
                  </div>
                );
              }

              const game = achievement.game_slug
                ? gamesBySlug.get(achievement.game_slug)
                : undefined;
              const Icon = resolveGameIcon(achievement.icon || 'Award');
              const copy = achievement.locales[locale] ?? achievement.locales.en;

              return (
                <div
                  key={slot}
                  data-game-accent={game?.accent ?? 'indigo'}
                  data-testid={`achievement-slot-${slot}`}
                  className="relative flex flex-col justify-between gap-2.5 overflow-hidden rounded-xl border border-border bg-canvas/80 px-4 py-4 pl-5"
                >
                  <span
                    aria-hidden="true"
                    className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                  />
                  <div className="flex items-start justify-between gap-2">
                    <span className="game-accent-surface flex size-9 shrink-0 items-center justify-center rounded-lg border">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <button
                      type="button"
                      onClick={() => handleTogglePinAchievement(achievement.id)}
                      disabled={profilePatchMutation.isPending}
                      aria-label={t('profile.showcase.unpin')}
                      data-testid={`unpin-slot-${slot}`}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground cursor-pointer"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground leading-snug">
                      {copy.title}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {t('profile.achievements.rarity', {
                        percent: achievement.rarity_percent.toFixed(1),
                      })}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {levelTrackTiers.length > 0 ? (
        <Card data-testid="profile-level-track">
          <CardHeader className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Trophy className="size-4 text-primary" aria-hidden="true" />
                <span>{t('profile.levelTrack.title')}</span>
              </CardTitle>
              {levelStats && levelStats.total_users > 0 ? (
                <Badge variant="outline" className="font-mono text-[11px] tabular-nums">
                  {t('profile.levelTrack.totalPlayers', { count: levelStats.total_users })}
                </Badge>
              ) : null}
            </div>
            <CardDescription>{t('profile.levelTrack.subtitle')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
              {levelTrackTiers.map((tier) => {
                const reached = progression.eternalLevel >= tier.level;
                const isCurrent = progression.eternalLevel === tier.level;
                const percent = levelPercentByLevel.get(tier.level);

                return (
                  <div
                    key={tier.level}
                    data-testid={`level-track-tier-${tier.level}`}
                    className={`flex flex-col justify-between gap-2 rounded-xl border p-3 transition-colors ${
                      isCurrent
                        ? 'border-primary bg-primary/10'
                        : reached
                          ? 'border-emerald-500/40 bg-emerald-500/5'
                          : 'border-border bg-canvas/60 opacity-80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-xs font-bold text-foreground tabular-nums">
                        {t('profile.levelBadge', { level: tier.level })}
                      </span>
                      {reached ? (
                        <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                      ) : null}
                    </div>

                    <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {tier.xp_required.toLocaleString()} XP
                    </p>

                    {tier.rewards.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {tier.rewards.map((reward) => {
                          const fullId = reward.item_id?.includes(':')
                            ? reward.item_id
                            : reward.item_id
                              ? `${reward.kind}:${reward.item_id}`
                              : null;
                          const cosmeticMeta = fullId ? cosmeticsById.get(fullId) : undefined;
                          const label = cosmeticMeta
                            ? getCosmeticLocalizedName(cosmeticMeta, locale)
                            : reward.label;
                          return (
                            <Badge
                              key={`${tier.level}-${reward.kind}-${reward.item_id ?? reward.label}`}
                              variant="secondary"
                              className="text-[10px] leading-tight"
                            >
                              <Sparkles
                                className="size-2.5 mr-0.5 text-primary"
                                aria-hidden="true"
                              />
                              <span className="truncate max-w-28">{label}</span>
                            </Badge>
                          );
                        })}
                      </div>
                    ) : null}

                    {typeof percent === 'number' && (levelStats?.total_users ?? 0) > 0 ? (
                      <span
                        data-testid={`level-track-percent-${tier.level}`}
                        className="inline-flex w-fit items-center rounded-md border border-border/70 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
                      >
                        {t('profile.levelTrack.playerPercent', {
                          percent: Number.isInteger(percent) ? String(percent) : percent.toFixed(1),
                        })}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card data-testid="profile-cosmetics-picker">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Palette className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{t('profile.cosmetics.title')}</CardTitle>
          </div>
          <CardDescription>{t('profile.cosmetics.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {availableUnlocks.length === 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="profile-cosmetics-empty">
              {t('profile.cosmetics.empty')}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {/* Backgrounds */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('profile.cosmetics.backgroundsLabel')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={customizations.selectedBackground === null ? 'default' : 'outline'}
                    size="sm"
                    disabled={profilePatchMutation.isPending}
                    onClick={() => handleSelectBackground(null)}
                    data-testid="cosmetic-background-default"
                    className="h-9 text-xs"
                  >
                    {t('profile.cosmetics.defaultBackground')}
                  </Button>
                  {backgroundUnlocks.map((bgId) => {
                    const meta = cosmeticsById.get(bgId);
                    return (
                      <Button
                        key={bgId}
                        variant={customizations.selectedBackground === bgId ? 'default' : 'outline'}
                        size="sm"
                        disabled={profilePatchMutation.isPending}
                        onClick={() => handleSelectBackground(bgId)}
                        data-testid={`cosmetic-background-${bgId}`}
                        className="h-9 gap-2 text-xs"
                      >
                        {meta ? (
                          <span className="h-4 w-6 overflow-hidden rounded border border-border/70 shrink-0">
                            <ProfileBannerBackground background={meta} className="h-full w-full" />
                          </span>
                        ) : null}
                        <span>
                          {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(bgId)}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Frames */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('profile.cosmetics.framesLabel')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={customizations.selectedFrame === null ? 'default' : 'outline'}
                    size="sm"
                    disabled={profilePatchMutation.isPending}
                    onClick={() => handleSelectFrame(null)}
                    data-testid="cosmetic-frame-default"
                    className="h-9 text-xs"
                  >
                    {t('profile.cosmetics.defaultFrame')}
                  </Button>
                  {frameUnlocks.map((frameId) => {
                    const meta = cosmeticsById.get(frameId);
                    return (
                      <Button
                        key={frameId}
                        variant={customizations.selectedFrame === frameId ? 'default' : 'outline'}
                        size="sm"
                        disabled={profilePatchMutation.isPending}
                        onClick={() => handleSelectFrame(frameId)}
                        data-testid={`cosmetic-frame-${frameId}`}
                        className="h-9 gap-2 text-xs"
                      >
                        {meta?.style_json.primaryColor ? (
                          <span
                            aria-hidden="true"
                            className="size-3.5 rounded-full border border-border/80 shrink-0"
                            style={{
                              background: `linear-gradient(135deg, ${meta.style_json.primaryColor}, ${meta.style_json.secondaryColor ?? meta.style_json.primaryColor})`,
                            }}
                          />
                        ) : null}
                        <span>
                          {meta
                            ? getCosmeticLocalizedName(meta, locale)
                            : formatUnlockLabel(frameId)}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Titles */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('profile.cosmetics.titlesLabel')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={customizations.selectedTitle === null ? 'default' : 'outline'}
                    size="sm"
                    disabled={profilePatchMutation.isPending}
                    onClick={() => handleSelectTitle(null)}
                    data-testid="cosmetic-title-none"
                    className="h-9 text-xs"
                  >
                    {t('profile.cosmetics.noTitle')}
                  </Button>
                  {titleUnlocks.map((titleId) => {
                    const meta = cosmeticsById.get(titleId);
                    return (
                      <Button
                        key={titleId}
                        variant={customizations.selectedTitle === titleId ? 'default' : 'outline'}
                        size="sm"
                        disabled={profilePatchMutation.isPending}
                        onClick={() => handleSelectTitle(titleId)}
                        data-testid={`cosmetic-title-${titleId}`}
                        className="h-9 text-xs"
                      >
                        {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(titleId)}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Badges */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('profile.cosmetics.badgesLabel')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={customizations.selectedBadge === null ? 'default' : 'outline'}
                    size="sm"
                    disabled={profilePatchMutation.isPending}
                    onClick={() => handleSelectBadge(null)}
                    data-testid="cosmetic-badge-none"
                    className="h-9 text-xs"
                  >
                    {t('profile.cosmetics.noBadge')}
                  </Button>
                  {badgeUnlocks.map((badgeId) => {
                    const meta = cosmeticsById.get(badgeId);
                    return (
                      <Button
                        key={badgeId}
                        variant={customizations.selectedBadge === badgeId ? 'default' : 'outline'}
                        size="sm"
                        disabled={profilePatchMutation.isPending}
                        onClick={() => handleSelectBadge(badgeId)}
                        data-testid={`cosmetic-badge-${badgeId}`}
                        className="h-9 text-xs"
                      >
                        {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(badgeId)}
                      </Button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card data-testid="profile-promo-card">
        <CardHeader className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Gift className="size-4 text-primary" aria-hidden="true" />
            <span>{t('profile.promo.title')}</span>
          </CardTitle>
          <CardDescription>{t('profile.promo.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = promoCodeInput.trim();
              if (!trimmed || redeemPromoMutation.isPending) return;
              setPromoFeedback(null);
              redeemPromoMutation.mutate(trimmed);
            }}
          >
            <Input
              value={promoCodeInput}
              onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
              placeholder={t('profile.promo.placeholder')}
              className="h-9 max-w-xs font-mono text-sm uppercase"
              data-testid="profile-promo-input"
            />
            <Button
              type="submit"
              size="sm"
              disabled={redeemPromoMutation.isPending || !promoCodeInput.trim()}
              data-testid="profile-promo-submit"
            >
              {t('profile.promo.redeem')}
            </Button>
          </form>
          {promoFeedback ? (
            <p
              data-testid="profile-promo-feedback"
              className={
                promoFeedback.kind === 'success'
                  ? 'text-xs font-medium text-emerald-500'
                  : 'text-xs font-medium text-destructive'
              }
            >
              {promoFeedback.message}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <AchievementsBrowser
        items={achievementsData?.items ?? []}
        total={achievementsData?.total ?? 0}
        unlockedCount={achievementsData?.unlocked_count ?? 0}
        isLoading={achievementsLoading}
        isError={achievementsError}
        onRetry={() => void refetchAchievements()}
        gamesBySlug={gamesBySlug}
        pinnedIds={customizations.pinnedAchievements}
        canPin
        isSavingPin={profilePatchMutation.isPending}
        onTogglePin={handleTogglePinAchievement}
      />
    </div>
  );
}

export function PublicProfileRoutePage() {
  const { username } = useParams({ from: '/u/$username' });
  const { locale, t } = useI18n();
  const user = useAuthStore((state) => state.user);
  const serverProfile = useAuthStore((state) => state.serverProfile);

  const isOwnProfile = Boolean(user && user.username.toLowerCase() === username.toLowerCase());

  const { data: publicProfile } = useQuery({
    queryKey: ['users', 'public', username.toLowerCase()],
    queryFn: ({ signal }) => fetchPublicUserProfile(username, signal),
    enabled: !isOwnProfile,
    retry: false,
    staleTime: 60_000,
  });

  const { data: cosmeticsData } = useQuery({
    queryKey: ['cosmetics', 'public'],
    queryFn: ({ signal }) => fetchPublicCosmetics(signal),
    retry: false,
    staleTime: 60_000,
  });

  const cosmeticsById = useMemo(() => {
    const map = new Map<string, CosmeticItemDto>();
    for (const item of cosmeticsData?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [cosmeticsData?.items]);

  const { data: seasonLeaderboard } = useQuery({
    queryKey: ['leaderboards', 'platform', 'season', 'public-lookup'],
    queryFn: ({ signal }) => fetchSeasonLeaderboard({ limit: 50 }, signal),
    retry: false,
    staleTime: 60_000,
  });

  const seasonMatch = useMemo(
    () =>
      seasonLeaderboard?.entries.find(
        (entry) => entry.username.toLowerCase() === username.toLowerCase(),
      ) ?? null,
    [seasonLeaderboard?.entries, username],
  );

  const hasRemoteProfile = Boolean(publicProfile || seasonMatch);
  const displayName = isOwnProfile
    ? (serverProfile?.display_name ?? user?.displayName ?? username)
    : (publicProfile?.display_name ?? seasonMatch?.display_name ?? username);
  const avatarUrl = isOwnProfile
    ? (serverProfile?.avatar_url ?? user?.avatarUrl ?? null)
    : (publicProfile?.avatar_url ?? seasonMatch?.avatar_url ?? null);
  const level = isOwnProfile
    ? (serverProfile?.level ?? 1)
    : (publicProfile?.level ?? seasonMatch?.eternal_level ?? null);
  const customizations = isOwnProfile
    ? parseProfileCustomizations(serverProfile?.profile_json)
    : publicProfile?.profile_json
      ? parseProfileCustomizations(publicProfile.profile_json)
      : null;

  const selectedBackgroundItem = customizations?.selectedBackground
    ? (cosmeticsById.get(customizations.selectedBackground) ?? null)
    : null;
  const selectedFrameItem = customizations?.selectedFrame
    ? (cosmeticsById.get(customizations.selectedFrame) ?? null)
    : null;
  const selectedTitleItem = customizations?.selectedTitle
    ? (cosmeticsById.get(customizations.selectedTitle) ?? null)
    : null;
  const selectedBadgeItem = customizations?.selectedBadge
    ? (cosmeticsById.get(customizations.selectedBadge) ?? null)
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="public-profile-view">
      <Card className="overflow-hidden">
        <ProfileBannerBackground background={selectedBackgroundItem}>
          <CardContent className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <AvatarWithFrame
                  avatarUrl={avatarUrl}
                  displayName={displayName}
                  initials={getInitials(displayName)}
                  frame={selectedFrameItem}
                  fallbackFrameId={customizations?.selectedFrame ?? null}
                />

                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-bold tracking-tight text-foreground truncate">
                      {displayName}
                    </h1>
                    {customizations?.selectedTitle ? (
                      <CosmeticTitleBadge
                        item={selectedTitleItem}
                        fallbackLabel={formatUnlockLabel(customizations.selectedTitle)}
                        locale={locale}
                      />
                    ) : null}
                    {customizations?.selectedBadge ? (
                      <CosmeticTitleBadge
                        item={selectedBadgeItem}
                        fallbackLabel={formatUnlockLabel(customizations.selectedBadge)}
                        locale={locale}
                      />
                    ) : null}
                    <Badge variant="outline">{t('profile.public.badge')}</Badge>
                    {level ? (
                      <Badge variant="default" className="font-mono tabular-nums">
                        {t('profile.levelBadge', { level })}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="font-mono text-sm text-muted-foreground">@{username}</p>
                  {seasonMatch ? (
                    <p className="font-mono text-xs text-primary tabular-nums">
                      {t('profile.public.seasonRank', {
                        rank: seasonMatch.rank,
                        level: seasonMatch.seasonal_level,
                      })}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isOwnProfile ? (
                  <Button size="sm" asChild>
                    <Link to="/profile">{t('profile.public.editOwn')}</Link>
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" asChild>
                  <Link to="/leaderboards">{t('profile.public.backLeaderboards')}</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </ProfileBannerBackground>
      </Card>

      {!isOwnProfile && !hasRemoteProfile ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('profile.public.unavailableTitle', { username })}
            </CardTitle>
            <CardDescription>{t('profile.public.unavailableDescription')}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}
    </div>
  );
}
