import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { Swords, Users } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { AdminPage } from '@/features/admin/admin-page';
import { AuthCallbackPage } from '@/features/auth/auth-callback-page';
import { DailyPage } from '@/features/daily/daily-page';
import { HomePage } from '@/features/home/home-page';
import { LeaderboardsRoutePage } from '@/features/leaderboards/leaderboards-page';
import { PlaceholderPage } from '@/features/placeholder/placeholder-page';
import { GamePlayerRoutePage } from '@/features/player/game-player-page';
import { ProfilePage, PublicProfileRoutePage } from '@/features/profile/profile-page';
import { SettingsPage } from '@/features/settings/settings-page';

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

const rootRoute = createRootRoute({
  component: AppShell,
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
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.lobby.title"
      descriptionKey="placeholder.lobby.description"
      icon={Swords}
    />
  ),
});

const joinRoomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/join/$code',
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.join.title"
      descriptionKey="placeholder.join.description"
      icon={Swords}
    />
  ),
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
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.friends.title"
      descriptionKey="placeholder.friends.description"
      icon={Users}
    />
  ),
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
