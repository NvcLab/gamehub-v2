import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  type RouterHistory,
} from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { AppShell } from '@/components/app-shell';
import { HomePage } from '@/features/home/home-page';
import { useI18n } from '@/stores/locale-store';

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-[240px] w-full items-center justify-center py-12"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="size-7 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
    </div>
  );
}

const LazyAdminPage = lazy(() =>
  import('@/features/admin/admin-page').then((m) => ({ default: m.AdminPage })),
);
const LazyAuthCallbackPage = lazy(() =>
  import('@/features/auth/auth-callback-page').then((m) => ({ default: m.AuthCallbackPage })),
);
const LazyDailyPage = lazy(() =>
  import('@/features/daily/daily-page').then((m) => ({ default: m.DailyPage })),
);
const LazyFriendsPage = lazy(() =>
  import('@/features/friends/friends-page').then((m) => ({ default: m.FriendsPage })),
);
const LazyLeaderboardsRoutePage = lazy(() =>
  import('@/features/leaderboards/leaderboards-page').then((m) => ({
    default: m.LeaderboardsRoutePage,
  })),
);
const LazyLobbyPage = lazy(() =>
  import('@/features/lobby/lobby-page').then((m) => ({ default: m.LobbyPage })),
);
const LazyRoomPage = lazy(() =>
  import('@/features/lobby/room-page').then((m) => ({ default: m.RoomPage })),
);
const LazyGamePlayerRoutePage = lazy(() =>
  import('@/features/player/game-player-page').then((m) => ({ default: m.GamePlayerRoutePage })),
);
const LazyProfilePage = lazy(() =>
  import('@/features/profile/profile-page').then((m) => ({ default: m.ProfilePage })),
);
const LazyPublicProfileRoutePage = lazy(() =>
  import('@/features/profile/profile-page').then((m) => ({ default: m.PublicProfileRoutePage })),
);
const LazySettingsPage = lazy(() =>
  import('@/features/settings/settings-page').then((m) => ({ default: m.SettingsPage })),
);

function AdminPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyAdminPage />
    </Suspense>
  );
}

function AuthCallbackPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyAuthCallbackPage />
    </Suspense>
  );
}

function DailyPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyDailyPage />
    </Suspense>
  );
}

function FriendsPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyFriendsPage />
    </Suspense>
  );
}

function LeaderboardsRoutePage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyLeaderboardsRoutePage />
    </Suspense>
  );
}

function LobbyPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyLobbyPage />
    </Suspense>
  );
}

function RoomPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyRoomPage />
    </Suspense>
  );
}

function GamePlayerRoutePage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyGamePlayerRoutePage />
    </Suspense>
  );
}

function ProfilePage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyProfilePage />
    </Suspense>
  );
}

function PublicProfileRoutePage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyPublicProfileRoutePage />
    </Suspense>
  );
}

function SettingsPage() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazySettingsPage />
    </Suspense>
  );
}

export interface GamePlayerSearchParams {
  readonly mode?: string;
  readonly challenge?: string;
  readonly daily?: boolean;
}

export interface LeaderboardsSearchParams {
  readonly game?: string;
  readonly mode?: string;
}

function readOptionalStringParam(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function NotFoundPage() {
  const { locale } = useI18n();
  const isRu = locale === 'ru';
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-surface p-8 text-center">
      <p className="font-mono text-4xl font-bold text-primary">404</p>
      <h1 className="text-lg font-semibold text-foreground">
        {isRu ? 'Страница не найдена' : 'Page not found'}
      </h1>
      <p className="text-sm text-muted-foreground">
        {isRu
          ? 'Возможно, ссылка устарела или в адресе допущена опечатка.'
          : 'The link may be outdated or the address might be mistyped.'}
      </p>
      <Link
        to="/"
        className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90"
      >
        {isRu ? 'На главную' : 'Back to catalog'}
      </Link>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
});

const authCallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/callback',
  component: AuthCallbackPage,
});

const dailyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/daily',
  component: DailyPage,
});

const lobbyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lobby',
  component: LobbyPage,
});

const joinRoomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/join/$code',
  component: RoomPage,
});

const gamePlayerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/games/$slug',
  validateSearch: (search: Record<string, unknown>): GamePlayerSearchParams => ({
    mode: readOptionalStringParam(search.mode),
    challenge: readOptionalStringParam(search.challenge),
    daily:
      search.daily === true || search.daily === 'true' || search.daily === '1' || search.daily === 1
        ? true
        : undefined,
  }),
  component: GamePlayerRoutePage,
});

const leaderboardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/leaderboards',
  validateSearch: (search: Record<string, unknown>): LeaderboardsSearchParams => ({
    game: readOptionalStringParam(search.game),
    mode: readOptionalStringParam(search.mode),
  }),
  component: LeaderboardsRoutePage,
});

const friendsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/friends',
  component: FriendsPage,
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile',
  component: ProfilePage,
});

const publicUserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/u/$username',
  component: PublicProfileRoutePage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsPage,
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  component: AdminPage,
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  authCallbackRoute,
  dailyRoute,
  lobbyRoute,
  joinRoomRoute,
  gamePlayerRoute,
  leaderboardsRoute,
  friendsRoute,
  profileRoute,
  publicUserRoute,
  settingsRoute,
  adminRoute,
]);

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    history,
    defaultPreload: 'intent',
  });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
