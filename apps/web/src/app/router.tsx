import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { Flame, Gamepad2, Settings, Swords, Trophy, User, Users } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { AuthCallbackPage } from '@/features/auth/auth-callback-page';
import { HomePage } from '@/features/home/home-page';
import { PlaceholderPage } from '@/features/placeholder/placeholder-page';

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
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.daily.title"
      descriptionKey="placeholder.daily.description"
      icon={Flame}
    />
  ),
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
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.game.title"
      descriptionKey="placeholder.game.description"
      icon={Gamepad2}
    />
  ),
});

const leaderboardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/leaderboards',
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.leaderboards.title"
      descriptionKey="placeholder.leaderboards.description"
      icon={Trophy}
    />
  ),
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
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.profile.title"
      descriptionKey="placeholder.profile.description"
      icon={User}
    />
  ),
});

const publicUserRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/u/$username',
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.user.title"
      descriptionKey="placeholder.user.description"
      icon={User}
    />
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: () => (
    <PlaceholderPage
      titleKey="placeholder.settings.title"
      descriptionKey="placeholder.settings.description"
      icon={Settings}
    />
  ),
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
