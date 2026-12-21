import type { MeResponse } from '@gamehub/api-client';
import { Link } from '@tanstack/react-router';
import {
  Award,
  Cloud,
  ExternalLink,
  Flame,
  KeyRound,
  LogIn,
  LogOut,
  Settings,
  Shield,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Trophy,
  User,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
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

function xpForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return Math.round((100 * safeLevel * (safeLevel + 1)) / 2);
}

function buildProgressionSummary(
  serverProfile: MeResponse | null,
  currentSeasonId?: number,
): ProfileProgressionSummary {
  const seasonNumber =
    typeof currentSeasonId === 'number' && currentSeasonId >= 1
      ? currentSeasonId
      : DEFAULT_PROGRESSION.seasonNumber;

  if (!serverProfile) {
    return {
      ...DEFAULT_PROGRESSION,
      seasonNumber,
    };
  }

  const eternalLevel = Math.max(1, serverProfile.level);
  const eternalXp = Math.max(0, serverProfile.xp);
  const eternalNextXp = Math.max(xpForLevel(eternalLevel + 1), eternalXp + 1);

  return {
    eternalLevel,
    eternalXp,
    eternalNextXp,
    seasonNumber,
    seasonalLevel: DEFAULT_PROGRESSION.seasonalLevel,
    seasonalXp: DEFAULT_PROGRESSION.seasonalXp,
    seasonalNextXp: DEFAULT_PROGRESSION.seasonalNextXp,
    dailyStreak: Math.max(0, serverProfile.daily_streak),
    streakFreezes: Math.max(0, serverProfile.streak_freezes_left),
  };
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
  const { t } = useI18n();
  const mode = useAuthStore((state) => state.mode);
  const user = useAuthStore((state) => state.user);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const guest = useAuthStore((state) => state.guest);
  const login = useAuthStore((state) => state.login);
  const logout = useAuthStore((state) => state.logout);
  const getAccountManagementUrl = useAuthStore((state) => state.getAccountManagementUrl);

  const isAuthenticated = (mode === 'oidc' || mode === 'telegram_miniapp') && user !== null;
  const inMiniApp = isTelegramMiniApp() || mode === 'telegram_miniapp';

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
              <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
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
  const progression = buildProgressionSummary(serverProfile, bootstrap?.current_season_id);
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

  return (
    <div className="space-y-6" data-testid="profile-authenticated-view">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t('profile.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('profile.subtitle')}</p>
      </div>

      <Card className="overflow-hidden">
        <div className="h-1 w-full bg-primary" aria-hidden="true" />
        <CardContent className="p-5 sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-4 min-w-0">
              <div className="relative shrink-0">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    referrerPolicy="no-referrer"
                    className="size-16 rounded-2xl border-2 border-primary/50 object-cover"
                  />
                ) : (
                  <div
                    data-testid="profile-avatar-initials"
                    className="flex size-16 items-center justify-center rounded-2xl border-2 border-primary/50 bg-primary/15 font-mono text-xl font-bold text-primary"
                  >
                    {getInitials(user.displayName)}
                  </div>
                )}
                <span className="absolute -bottom-1.5 -right-1.5 rounded-full border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-foreground tabular-nums">
                  {t('profile.levelBadge', { level: progression.eternalLevel })}
                </span>
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    data-testid="profile-display-name"
                    className="text-xl font-bold tracking-tight text-foreground truncate"
                  >
                    {user.displayName}
                  </h2>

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

                <p
                  data-testid="profile-username"
                  className="font-mono text-sm text-muted-foreground truncate"
                >
                  @{user.username}
                </p>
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
                <Sparkles className="size-4 text-violet-500" aria-hidden="true" />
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
          <div className="flex items-center gap-2">
            <Award className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{t('profile.showcase.title')}</CardTitle>
          </div>
          <CardDescription>{t('profile.showcase.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {SHOWCASE_SLOTS.map((slot) => (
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
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
