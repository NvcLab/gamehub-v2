import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '@/features/admin/admin-page';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';

function renderAdmin() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AdminPage />
    </QueryClientProvider>,
  );
}

describe('AdminPage (/admin)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      mode: 'guest',
      status: 'guest',
      accessToken: null,
      user: null,
      serverProfile: null,
    });
    useLocaleStore.setState({ locale: 'en' });
  });

  it('blocks non-staff users with a restricted access card', () => {
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'tok-user',
      user: {
        id: 'u-1',
        username: 'player',
        displayName: 'Player',
        avatarUrl: undefined,
        role: 'user',
      },
      serverProfile: null,
    });

    renderAdmin();
    expect(screen.getByTestId('admin-forbidden')).toBeInTheDocument();
  });

  it('renders admin console tabs and overview metrics for admins', async () => {
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'tok-admin',
      user: {
        id: 'u-admin',
        username: 'nuncvc1v0',
        displayName: 'nuncvc1v0',
        avatarUrl: undefined,
        role: 'admin',
      },
      serverProfile: null,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          total_users: 42,
          total_runs: 120,
          verified_runs: 118,
          flagged_runs: 2,
          enabled_games: 3,
          active_announcements: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    renderAdmin();
    expect(screen.getByTestId('admin-page')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-overview')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-settings')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-users')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-anticheat')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-games')).toBeInTheDocument();
    expect(screen.getByTestId('admin-tab-system')).toBeInTheDocument();
    expect(await screen.findByText('42')).toBeInTheDocument();
  });

  it('loads and renders the Settings tab with maintenance switch and feature flags', async () => {
    useAuthStore.setState({
      mode: 'oidc',
      status: 'authenticated',
      accessToken: 'tok-admin',
      user: {
        id: 'u-admin',
        username: 'nuncvc1v0',
        displayName: 'nuncvc1v0',
        avatarUrl: undefined,
        role: 'admin',
      },
      serverProfile: null,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/admin/settings')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              maintenance_mode: true,
              maintenance_message: 'Scheduled maintenance',
              feature_flags: {
                guest_play: true,
                pvp_rooms: true,
                quick_match: true,
                room_chat: true,
                daily_challenges: true,
                replays: true,
              },
              limits: {
                max_active_rooms_per_user: 4,
                chat_cooldown_ms: 1500,
                max_chat_length: 240,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            total_users: 10,
            total_runs: 20,
            verified_runs: 19,
            flagged_runs: 1,
            enabled_games: 4,
            active_announcements: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    renderAdmin();
    fireEvent.click(screen.getByTestId('admin-tab-settings'));
    expect(await screen.findByTestId('admin-settings-tab')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('Scheduled maintenance')).toBeInTheDocument();
    expect(screen.getByTestId('admin-flag-pvp_rooms')).toBeInTheDocument();
    expect(screen.getByTestId('admin-settings-save')).toBeInTheDocument();
  });
});
