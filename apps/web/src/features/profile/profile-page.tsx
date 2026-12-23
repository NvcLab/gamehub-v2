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
  redeemPromoCode,
} from '@/features/admin/admin-api';
import { AchievementsBrowser } from '@/features/profile/achievements-browser';
import { ProfileCosmeticsWardrobe } from '@/features/profile/profile-cosmetics-wardrobe';
import { ProfileLevelTrack } from '@/features/profile/profile-level-track';
import {
  buildProgressionSummary,
  formatPlaytime,
  formatUnlockLabel,
  getInitials,
  isBackgroundUnlock,
  isFrameUnlock,
  isTitleUnlock,
  parseProfileCustomizations,
  SHOWCASE_SLOTS,
} from '@/features/profile/profile-utils';
import {
  type AchievementItemDto,
  fetchAchievements,
  fetchGamesCatalog,
  fetchPublicUserProfile,
  fetchSeasonLeaderboard,
  patchMeProfilePreferences,
} from '@/lib/api';
import { getCatalogGames, mergeCatalogWithRemote, resolveGameIcon } from '@/lib/game-catalog';
import { isTelegramMiniApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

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
  const isRu = locale === 'ru';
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
        <section className="relative overflow-hidden rounded-2xl border border-border/80 bg-gradient-to-br from-primary/10 via-surface to-surface px-5 py-5 sm:px-7 sm:py-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                {t('profile.title')}
              </h1>
              <p className="text-sm text-muted-foreground">{t('profile.subtitle')}</p>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings">
                <Settings className="size-3.5" aria-hidden="true" />
                <span>{t('profile.settingsLink')}</span>
              </Link>
            </Button>
          </div>
        </section>

        <Card className="overflow-hidden rounded-2xl">
          <CardHeader className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-border bg-elevated text-muted-foreground">
                  <User className="size-7" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-lg sm:text-xl">{guest.displayName}</CardTitle>
                    <Badge variant="outline">{t('profile.guest.badge')}</Badge>
                  </div>
                  <CardDescription>{t('profile.guest.description')}</CardDescription>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas/80 px-4 py-3">
              <span className="text-xs font-medium text-muted-foreground">
                {t('profile.guest.idLabel')}
              </span>
              <code
                data-testid="guest-id-value"
                className="break-all font-mono text-xs text-foreground tabular-nums"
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
                    <span className="text-xs leading-snug text-muted-foreground sm:text-sm">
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

  const totalPlaytimeSec = Math.max(
    typeof serverProfile?.total_playtime_sec === 'number' &&
      Number.isFinite(serverProfile.total_playtime_sec)
      ? Math.floor(serverProfile.total_playtime_sec)
      : 0,
    customizations.totalPlaytimeSec,
  );

  const achievementsTotal = achievementsData?.total ?? 0;
  const achievementsUnlocked = achievementsData?.unlocked_count ?? 0;
  const achievementsPercent =
    achievementsTotal > 0 ? Math.round((achievementsUnlocked / achievementsTotal) * 100) : 0;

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
  const jumpLinks = [
    { href: '#profile-showcase', label: isRu ? 'Витрина' : 'Showcase', icon: Award },
    ...(levelTrackTiers.length > 0
      ? [{ href: '#profile-levels', label: isRu ? 'Уровни' : 'Levels', icon: Trophy }]
      : []),
    { href: '#profile-wardrobe', label: isRu ? 'Оформление' : 'Wardrobe', icon: Palette },
    { href: '#profile-promo', label: isRu ? 'Промокод' : 'Promo', icon: Gift },
    { href: '#profile-achievements', label: isRu ? 'Достижения' : 'Achievements', icon: Sparkles },
  ];

  return (
    <div className="space-y-6" data-testid="profile-authenticated-view">
      {/* Steam-style Hero Profile Card */}
      <Card className="overflow-hidden rounded-2xl border-border/80 shadow-xs">
        <ProfileBannerBackground background={selectedBackgroundItem}>
          <div className="bg-gradient-to-t from-surface/90 via-surface/55 to-surface/20 backdrop-blur-[1px]">
            <CardContent className="p-5 sm:p-7">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-center gap-4 sm:gap-5">
                  <AvatarWithFrame
                    avatarUrl={user.avatarUrl}
                    displayName={user.displayName}
                    initials={getInitials(user.displayName)}
                    frame={selectedFrameItem}
                    fallbackFrameId={customizations.selectedFrame}
                    levelBadge={t('profile.levelBadge', { level: progression.eternalLevel })}
                    initialsTestId="profile-avatar-initials"
                  />

                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1
                        data-testid="profile-display-name"
                        className="truncate text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
                      >
                        {user.displayName}
                      </h1>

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
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span
                        data-testid="profile-username"
                        className="truncate font-mono text-sm font-medium text-foreground/85"
                      >
                        @{user.username}
                      </span>

                      <Badge variant="secondary" className="text-[11px]">
                        {mode === 'telegram_miniapp'
                          ? t('profile.authMode.telegram')
                          : t('profile.authMode.oidc')}
                      </Badge>

                      <span className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-canvas/85 px-2.5 py-1 font-mono text-[11px] text-foreground tabular-nums">
                        <span className="text-muted-foreground">{t('profile.matchId.label')}:</span>
                        <code data-testid="profile-match-id" className="max-w-32 truncate">
                          {playerMatchId}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyMatchId()}
                          aria-label={t('profile.matchId.copy')}
                          data-testid="copy-match-id-button"
                          className="ml-0.5 inline-flex cursor-pointer items-center text-muted-foreground hover:text-foreground"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-canvas/85 px-2.5 py-1 font-mono text-[11px] text-foreground tabular-nums"
                      >
                        <Clock className="size-3 text-primary" aria-hidden="true" />
                        <span>{t('profile.playtime.label')}:</span>
                        <span>{formatPlaytime(totalPlaytimeSec, t)}</span>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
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
                    <Link to="/u/$username" params={{ username: user.username }}>
                      <User className="size-4" aria-hidden="true" />
                      <span>{isRu ? 'Вид для других' : 'Public view'}</span>
                    </Link>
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
          </div>
        </ProfileBannerBackground>
      </Card>

      {/* Quick Section Navigation Strip */}
      <nav
        aria-label={isRu ? 'Разделы профиля' : 'Profile sections'}
        className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none]"
      >
        {jumpLinks.map(({ href, label, icon: Icon }) => (
          <a
            key={href}
            href={href}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-surface/85 px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
          >
            <Icon className="size-3.5 text-primary" aria-hidden="true" />
            <span>{label}</span>
          </a>
        ))}
      </nav>

      {/* Progression & Activity Cards */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="rounded-2xl" data-testid="profile-eternal-xp-card">
          <CardHeader className="space-y-1 pb-3">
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
              <span className="font-mono font-semibold text-primary">{eternalPercent}%</span>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl" data-testid="profile-seasonal-xp-card">
          <CardHeader className="space-y-1 pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Calendar className="size-4 text-indigo-500" aria-hidden="true" />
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

        <Card className="rounded-2xl" data-testid="profile-streak-card">
          <CardHeader className="space-y-1 pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Flame className="size-4 text-amber-500" aria-hidden="true" />
              <span>{t('profile.streak.title')}</span>
            </CardTitle>
            <CardDescription className="text-xs">{t('profile.streak.subtitle')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2.5">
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
              <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-2.5">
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

      {/* Bento Row: Showcase (Left) + Promo & Collection Summary (Right) */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card
          id="profile-showcase"
          className="rounded-2xl lg:col-span-8"
          data-testid="profile-achievement-showcase"
        >
          <CardHeader className="pb-3">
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
                      <p className="text-xs leading-relaxed text-muted-foreground">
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
                    className="relative flex flex-col justify-between gap-2.5 overflow-hidden rounded-xl border border-border bg-canvas/85 px-4 py-4 pl-5 shadow-2xs"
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
                        className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold leading-snug text-foreground">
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

        <div className="flex flex-col gap-4 lg:col-span-4">
          <Card
            id="profile-promo"
            className="rounded-2xl border-primary/20 bg-gradient-to-br from-primary/5 via-surface to-surface"
            data-testid="profile-promo-card"
          >
            <CardHeader className="space-y-1 pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Gift className="size-4 text-primary" aria-hidden="true" />
                <span>{t('profile.promo.title')}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {t('profile.promo.description')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <form
                className="flex items-center gap-2"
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
                  className="h-9 min-w-0 flex-1 font-mono text-sm uppercase"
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

          <Card className="rounded-2xl">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-muted-foreground">
                  {isRu ? 'Прогресс достижений' : 'Achievements progress'}
                </span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {achievementsUnlocked} / {achievementsTotal} ({achievementsPercent}%)
                </span>
              </div>
              <Progress value={achievementsPercent} />
              <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                <span>{isRu ? 'Открыто оформлений' : 'Unlocked cosmetics'}</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {availableUnlocks.length}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Horizontal Level Track */}
      <ProfileLevelTrack
        tiers={levelTrackTiers}
        currentLevel={progression.eternalLevel}
        levelStats={levelStats}
        levelPercentByLevel={levelPercentByLevel}
        cosmeticsById={cosmeticsById}
      />

      {/* Cosmetics Wardrobe */}
      <ProfileCosmeticsWardrobe
        availableUnlocks={availableUnlocks}
        backgroundUnlocks={backgroundUnlocks}
        frameUnlocks={frameUnlocks}
        titleUnlocks={titleUnlocks}
        badgeUnlocks={badgeUnlocks}
        cosmeticsById={cosmeticsById}
        customizations={customizations}
        isPending={profilePatchMutation.isPending}
        onSelectBackground={handleSelectBackground}
        onSelectFrame={handleSelectFrame}
        onSelectTitle={handleSelectTitle}
        onSelectBadge={handleSelectBadge}
      />

      {/* Achievements Browser */}
      <div id="profile-achievements">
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
    </div>
  );
}

export function PublicProfileRoutePage() {
  const { username } = useParams({ from: '/u/$username' });
  const { locale, t } = useI18n();
  const isRu = locale === 'ru';
  const user = useAuthStore((state) => state.user);
  const serverProfile = useAuthStore((state) => state.serverProfile);

  const isOwnProfile = Boolean(user && user.username.toLowerCase() === username.toLowerCase());

  const { data: publicProfile, isLoading: publicProfileLoading } = useQuery({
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
    <div className="mx-auto max-w-4xl space-y-6" data-testid="public-profile-view">
      <Card className="overflow-hidden rounded-2xl border-border/80 shadow-xs">
        <ProfileBannerBackground background={selectedBackgroundItem}>
          <div className="bg-gradient-to-t from-surface/90 via-surface/55 to-surface/20 backdrop-blur-[1px]">
            <CardContent className="p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                  <AvatarWithFrame
                    avatarUrl={avatarUrl}
                    displayName={displayName}
                    initials={getInitials(displayName)}
                    frame={selectedFrameItem}
                    fallbackFrameId={customizations?.selectedFrame ?? null}
                    levelBadge={level ? t('profile.levelBadge', { level }) : undefined}
                  />

                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="truncate text-2xl font-bold tracking-tight text-foreground">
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
          </div>
        </ProfileBannerBackground>
      </Card>

      {hasRemoteProfile || isOwnProfile ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {level ? (
            <Card className="rounded-2xl">
              <CardContent className="flex items-center gap-3 p-4">
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Trophy className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {isRu ? 'Уровень игрока' : 'Player level'}
                  </p>
                  <p className="font-mono text-lg font-bold text-foreground tabular-nums">
                    {t('profile.levelBadge', { level })}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {seasonMatch ? (
            <Card className="rounded-2xl">
              <CardContent className="flex items-center gap-3 p-4">
                <span className="flex size-10 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-500">
                  <Calendar className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {isRu ? 'Место в сезоне' : 'Season rank'}
                  </p>
                  <p className="font-mono text-lg font-bold text-foreground tabular-nums">
                    #{seasonMatch.rank}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {customizations && customizations.totalPlaytimeSec > 0 ? (
            <Card className="rounded-2xl">
              <CardContent className="flex items-center gap-3 p-4">
                <span className="flex size-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-500">
                  <Clock className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">{t('profile.playtime.label')}</p>
                  <p className="font-mono text-lg font-bold text-foreground tabular-nums">
                    {formatPlaytime(customizations.totalPlaytimeSec, t)}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {!isOwnProfile && !hasRemoteProfile && !publicProfileLoading ? (
        <Card className="rounded-2xl">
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
