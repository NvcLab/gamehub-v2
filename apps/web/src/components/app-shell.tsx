import { Link, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import {
  Flame,
  Gamepad2,
  Home,
  Languages,
  LogIn,
  Monitor,
  Moon,
  Settings,
  Sun,
  Swords,
  Trophy,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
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

  const { locale, toggleLocale, t } = useI18n();
  const theme = useThemeStore((state) => state.theme);
  const cycleTheme = useThemeStore((state) => state.cycleTheme);
  const authMode = useAuthStore((state) => state.mode);
  const authUser = useAuthStore((state) => state.user);
  const login = useAuthStore((state) => state.login);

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

  const themeLabelKey: LocaleKey =
    theme === 'light'
      ? 'controls.theme.light'
      : theme === 'system'
        ? 'controls.theme.system'
        : 'controls.theme.dark';
  const themeLabel = t(themeLabelKey);

  if (hideChrome) {
    return (
      <div
        data-testid="app-shell-immersive"
        className="min-h-dvh w-full overflow-x-clip bg-canvas text-foreground flex flex-col"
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
        <div className="mx-auto flex h-12 md:h-14 w-full max-w-7xl items-center justify-between gap-2 px-3 sm:px-4 md:px-6">
          <div className="flex items-center gap-4 lg:gap-6 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 font-semibold tracking-tight text-foreground hover:opacity-90 transition-opacity shrink-0"
            >
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary border border-primary/30">
                <Gamepad2 className="size-4" aria-hidden="true" />
              </span>
              <span className="text-sm sm:text-base font-bold tracking-tight">
                {t('brand.name')}
              </span>
              <span className="hidden sm:inline-flex rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground border border-border">
                {t('brand.version')}
              </span>
            </Link>

            <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
              {DESKTOP_NAV_ITEMS.map(({ to, labelKey, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  activeOptions={{ exact: to === '/' }}
                  activeProps={{
                    className: 'bg-elevated text-foreground font-medium',
                  }}
                  inactiveProps={{
                    className: 'text-muted-foreground hover:text-foreground hover:bg-elevated/60',
                  }}
                  className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors"
                >
                  <Icon className="size-4" aria-hidden="true" />
                  <span>{t(labelKey)}</span>
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={toggleLocale}
              aria-label={t('controls.locale.switchAria', { locale: locale.toUpperCase() })}
              data-testid="locale-toggle"
              className="h-9 px-2 sm:px-2.5 font-mono text-xs uppercase"
            >
              <Languages className="size-3.5" aria-hidden="true" />
              <span>{locale.toUpperCase()}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={cycleTheme}
              aria-label={t('controls.theme.switchAria', { theme: themeLabel })}
              data-testid="theme-toggle"
              className="h-9 px-2 sm:px-2.5 text-xs"
            >
              <ThemeIcon theme={theme} />
              <span className="hidden sm:inline">{themeLabel}</span>
            </Button>

            {authMode === 'guest' && !isMiniApp ? (
              <Button
                variant="default"
                size="sm"
                onClick={() => {
                  void login(router.state.location.href || '/');
                }}
                data-testid="sign-in-button"
                className="h-9 px-2.5 sm:px-3 text-xs"
              >
                <LogIn className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{t('auth.signIn')}</span>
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
                    <span className="flex size-5 items-center justify-center rounded-full bg-primary/20 font-mono text-[10px] font-bold text-primary">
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

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 md:px-6 md:py-8 md:pb-10">
        <Outlet />
      </main>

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
