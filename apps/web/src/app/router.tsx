import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { Flame, Settings, Swords, Trophy, User, Users } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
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
  dailyRoute,
  lobbyRoute,
  leaderboardsRoute,
  friendsRoute,
  profileRoute,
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
