import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import {
  AlertCircle,
  AlertTriangle,
  Flame,
  Gamepad2,
  Home,
  Languages,
  LogIn,
  Megaphone,
  Monitor,
  Moon,
  Search,
  Settings,
  Shield,
  Sun,
  Swords,
  Trophy,
  User,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CommandPalette } from '@/components/command-palette';
import { NotificationBell } from '@/components/notification-bell';
import { Button } from '@/components/ui/button';
import { fetchPlatformConfig } from '@/features/admin/admin-api';
import { useTelegramMiniApp } from '@/hooks/use-telegram-miniapp';
import { extractStartAppParam, resolveStartAppParam } from '@/lib/link-resolver';
import { getTelegramWebApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';
import { type ThemePreference, useThemeStore } from '@/stores/theme-store';

interface DesktopNavItem {
  readonly to: '/' | '/daily' | '/lobby' | '/leaderboards' | '/friends';
  readonly labelKey: LocaleKey;
  readonly icon: typeof Gamepad2;
}

interface MobileNavItem {
  readonly to: '/' | '/daily' | '/lobby' | '/leaderboards' | '/profile';
  readonly labelKey: LocaleKey;
  readonly icon: typeof Home;
}

const DESKTOP_NAV_ITEMS: readonly DesktopNavItem[] = [
  { to: '/', labelKey: 'nav.games', icon: Gamepad2 },
  { to: '/daily', labelKey: 'nav.daily', icon: Flame },
  { to: '/lobby', labelKey: 'nav.lobby', icon: Swords },
  { to: '/leaderboards', labelKey: 'nav.leaderboards', icon: Trophy },
  { to: '/friends', labelKey: 'nav.friends', icon: Users },
];

const MOBILE_NAV_ITEMS: readonly MobileNavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: Home },
  { to: '/daily', labelKey: 'nav.daily', icon: Flame },
  { to: '/lobby', labelKey: 'nav.lobby', icon: Swords },
  { to: '/leaderboards', labelKey: 'nav.leaderboards', icon: Trophy },
  { to: '/profile', labelKey: 'nav.profile', icon: User },
];

function ThemeIcon({ theme }: { readonly theme: ThemePreference }) {
  if (theme === 'light') {
    return <Sun className="size-4" aria-hidden="true" />;
  }
  if (theme === 'system') {
    return <Monitor className="size-4" aria-hidden="true" />;
  }
  return <Moon className="size-4" aria-hidden="true" />;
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

export function isGamePlayerRoute(pathname: string): boolean {
  return /^\/games\/[^/]+(?:\/.*)?$/.test(pathname);
}

export function AppShell() {
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { isMiniApp } = useTelegramMiniApp(router);
  const startAppHandledRef = useRef(false);
  const hideChrome = isGamePlayerRoute(pathname);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dismissedAnnouncementId, setDismissedAnnouncementId] = useState<string | null>(null);

  const { locale, toggleLocale, t } = useI18n();

  const platformConfigQuery = useQuery({
    queryKey: ['platform', 'config'],
    queryFn: ({ signal }) => fetchPlatformConfig(signal),
    staleTime: 60_000,
    retry: false,
    enabled: !hideChrome,
  });

  const maintenanceActive = Boolean(platformConfigQuery.data?.maintenance_mode);
  const maintenanceMessage =
    platformConfigQuery.data?.maintenance_message?.trim() ||
    t('platform.banner.maintenanceDefault');
  const topAnnouncement =
    (platformConfigQuery.data?.announcements ?? []).find(
      (item) => item.is_active && item.id !== dismissedAnnouncementId,
    ) ?? null;
  const theme = useThemeStore((state) => state.theme);
  const cycleTheme = useThemeStore((state) => state.cycleTheme);
  const authMode = useAuthStore((state) => state.mode);
  const authStatus = useAuthStore((state) => state.status);
  const authError = useAuthStore((state) => state.error);
  const authUser = useAuthStore((state) => state.user);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const isStaff =
    (serverProfile?.role ?? authUser?.role) === 'admin' ||
    (serverProfile?.role ?? authUser?.role) === 'moderator';
  const login = useAuthStore((state) => state.login);
  const clearAuthError = useAuthStore((state) => state.clearError);

  useEffect(() => {
    if (startAppHandledRef.current) {
      return;
    }
    startAppHandledRef.current = true;

    if (router.state.location.pathname !== '/') {
      return;
    }

    const locationSearch =
      router.state.location.searchStr ||
      (typeof window !== 'undefined' ? window.location.search : '');
    const startParam = extractStartAppParam(locationSearch, getTelegramWebApp());
    if (!startParam) {
      return;
    }

    const resolvedPath = resolveStartAppParam(startParam);
    if (resolvedPath !== '/') {
      router.history.replace(resolvedPath);
    }
  }, [router]);

  useEffect(() => {
    if (hideChrome) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyK') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [hideChrome]);

  const themeLabelKey: LocaleKey =
    theme === 'light'
      ? 'controls.theme.light'
      : theme === 'system'
        ? 'controls.theme.system'
        : 'controls.theme.dark';
  const themeLabel = t(themeLabelKey);

  const triggerSignIn = () => {
    void login(router.state.location.href || '/').catch(() => {
      // Error is stored in useAuthStore and surfaced in the alert bar.
    });
  };

  if (hideChrome) {
    return (
      <div
        data-testid="app-shell-immersive"
        className="h-dvh w-full overflow-hidden bg-canvas text-foreground flex flex-col"
      >
        <Outlet />
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full overflow-x-clip bg-canvas text-foreground flex flex-col">
      <header
        data-testid="app-shell-topbar"
        className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur-md pt-[calc(var(--tg-safe-top)+var(--tg-content-safe-top))]"
      >
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-2 px-3 sm:px-4 md:px-6">
          <div className="flex items-center gap-2 sm:gap-3 lg:gap-5 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 font-medium tracking-tight text-foreground hover:opacity-90 transition-opacity min-w-0 shrink"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-elevated text-foreground">
                <Gamepad2 className="size-4" aria-hidden="true" />
              </span>
              <span className="truncate text-[15px] sm:text-base font-semibold tracking-tight">
                {t('brand.name')}
              </span>
            </Link>

            <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
              {DESKTOP_NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  activeOptions={{ exact: to === '/' }}
                  activeProps={{
                    className: 'border-border bg-elevated text-foreground font-medium',
                  }}
                  inactiveProps={{
                    className:
                      'border-transparent text-muted-foreground hover:text-foreground hover:bg-elevated/60',
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors"
                >
                  <Icon className="size-4" aria-hidden="true" />
                  <span>{t(labelKey)}</span>
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={t('commandPalette.triggerAria')}
              data-testid="topbar-search-trigger"
              className="inline-flex size-9 sm:w-auto items-center justify-center gap-2 rounded-lg border border-border bg-canvas/80 sm:px-3 text-xs text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Search className="size-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('commandPalette.triggerLabel')}</span>
              <kbd className="kbd-keycap hidden lg:inline-flex">Ctrl K</kbd>
            </button>

            <Button
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              aria-label={t('controls.locale.switchAria', { locale: locale.toUpperCase() })}
              data-testid="locale-toggle"
              className="hidden sm:inline-flex h-9 px-2.5 font-mono text-xs"
            >
              <Languages className="size-4" aria-hidden="true" />
              <span>{locale.toUpperCase()}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={cycleTheme}
              aria-label={t('controls.theme.switchAria', { theme: themeLabel })}
              data-testid="theme-toggle"
              className="hidden sm:inline-flex h-9 px-2.5 text-xs"
            >
              <ThemeIcon theme={theme} />
              <span className="hidden xl:inline">{themeLabel}</span>
            </Button>

            <Button variant="ghost" size="icon" asChild className="md:hidden size-9">
              <Link to="/friends" aria-label={t('nav.friends')}>
                <Users className="size-4" aria-hidden="true" />
              </Link>
            </Button>

            <NotificationBell />

            {isStaff ? (
              <Button variant="outline" size="sm" asChild className="h-9 px-2 sm:px-2.5 text-xs">
                <Link to="/admin" aria-label={t('nav.admin')} data-testid="admin-nav-link">
                  <Shield className="size-4 text-primary" aria-hidden="true" />
                  <span className="hidden lg:inline">{t('nav.admin')}</span>
                </Link>
              </Button>
            ) : null}

            {authMode === 'guest' && !isMiniApp ? (
              <Button
                variant="default"
                size="sm"
                onClick={triggerSignIn}
                disabled={authStatus === 'authenticating'}
                data-testid="sign-in-button"
                className="h-9 px-3 text-xs font-medium"
              >
                <LogIn className="size-3.5" aria-hidden="true" />
                <span>{t('auth.signIn')}</span>
              </Button>
            ) : null}

            {authUser ? (
              <Button variant="outline" size="sm" asChild className="h-9 px-2 sm:px-2.5 text-xs">
                <Link to="/profile" aria-label={t('nav.profile')} data-testid="user-profile-chip">
                  {authUser.avatarUrl ? (
                    <img
                      src={authUser.avatarUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="size-5 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex size-5 items-center justify-center rounded-full border border-border bg-elevated font-mono text-[10px] font-semibold text-foreground">
                      {getInitials(authUser.displayName)}
                    </span>
                  )}
                  <span className="hidden sm:inline max-w-28 truncate">{authUser.displayName}</span>
                </Link>
              </Button>
            ) : (
              <Button variant="ghost" size="icon" asChild className="hidden md:inline-flex">
                <Link to="/profile" aria-label={t('nav.profile')}>
                  <User className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            )}

            <Button variant="ghost" size="icon" asChild className="size-9">
              <Link to="/settings" aria-label={t('nav.settings')}>
                <Settings className="size-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      {maintenanceActive ? (
        <div
          role="status"
          data-testid="platform-maintenance-banner"
          className="border-b border-amber-500/30 bg-amber-500/10"
        >
          <div className="mx-auto flex w-full max-w-7xl items-center gap-2 px-4 py-2 text-xs text-amber-700 dark:text-amber-300 md:px-6">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">{maintenanceMessage}</span>
          </div>
        </div>
      ) : topAnnouncement ? (
        <div
          role="status"
          data-testid="platform-announcement-banner"
          className="border-b border-primary/25 bg-primary/10"
        >
          <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-4 py-2 text-xs text-foreground md:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <Megaphone className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="font-semibold shrink-0">{topAnnouncement.title}:</span>
              <span className="truncate text-muted-foreground">{topAnnouncement.body}</span>
            </div>
            <button
              type="button"
              onClick={() => setDismissedAnnouncementId(topAnnouncement.id)}
              aria-label={t('platform.banner.dismissAria')}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {authStatus === 'error' && authError && pathname !== '/auth/callback' ? (
        <div
          role="alert"
          data-testid="auth-error-banner"
          className="border-b border-destructive/30 bg-destructive/10"
        >
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs md:px-6">
            <div className="flex min-w-0 items-center gap-2 text-destructive">
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate font-medium">
                {t('auth.errorBannerPrefix')}: {authError}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={triggerSignIn}
                className="h-7 px-2.5 text-xs"
              >
                {t('auth.callback.retry')}
              </Button>
              <button
                type="button"
                onClick={clearAuthError}
                aria-label={t('auth.errorBannerDismissAria')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground cursor-pointer"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 pb-24 md:px-6 md:py-6 md:pb-10">
        <Outlet />
      </main>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />

      <nav
        aria-label="Mobile"
        data-testid="mobile-bottom-nav"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur-md md:hidden pb-[max(env(safe-area-inset-bottom),var(--tg-safe-bottom),var(--tg-content-safe-bottom))]"
      >
        <div className="grid h-[60px] grid-cols-5 items-center px-1">
          {MOBILE_NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === '/' }}
              activeProps={{
                className: 'text-primary',
              }}
              inactiveProps={{
                className: 'text-muted-foreground',
              }}
              className="flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors"
            >
              <Icon className="size-5" aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{t(labelKey)}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
