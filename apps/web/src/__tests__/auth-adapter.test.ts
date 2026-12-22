import type { DiscoveryDocument, TokenResponse, UserInfoResponse } from '@idwick/sdk';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import * as apiModule from '@/lib/api';
import {
  createAuthAdapter,
  DEFAULT_IDWICK_CLIENT_ID,
  DEFAULT_IDWICK_ISSUER,
  GUEST_ID_STORAGE_KEY,
  GUEST_NAME_STORAGE_KEY,
} from '@/lib/auth-adapter';
import type { TelegramWebApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';

const MOCK_DISCOVERY: DiscoveryDocument = {
  issuer: 'https://id.nvclab.com',
  authorization_endpoint: 'https://id.nvclab.com/oauth/authorize',
  token_endpoint: 'https://id.nvclab.com/oauth/token',
  userinfo_endpoint: 'https://id.nvclab.com/oauth/userinfo',
  jwks_uri: 'https://id.nvclab.com/.well-known/jwks.json',
  revocation_endpoint: 'https://id.nvclab.com/oauth/revoke',
  end_session_endpoint: 'https://id.nvclab.com/oauth/logout',
  response_types_supported: ['code'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['EdDSA'],
  scopes_supported: ['openid', 'profile', 'email'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  claims_supported: ['sub', 'preferred_username', 'name', 'picture', 'role'],
};

describe('Unified AuthAdapter & AuthStore (Guest / Telegram Mini App / OIDC PKCE)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete window.Telegram;
    useAuthStore.getState().resetForTesting();
  });

  afterEach(() => {
    delete window.Telegram;
    vi.restoreAllMocks();
  });

  describe('Guest mode', () => {
    it('generates and persists a stable UUID guest_id in localStorage with zero network calls', async () => {
      const fetchSpy = vi.fn();
      const adapter = createAuthAdapter({
        fetch: fetchSpy,
        getTelegramWebApp: () => null,
      });

      useAuthStore.getState().resetForTesting(adapter);
      await useAuthStore.getState().initialize(adapter);

      const state = useAuthStore.getState();
      expect(state.mode).toBe('guest');
      expect(state.status).toBe('guest');
      expect(state.accessToken).toBeNull();
      expect(state.user).toBeNull();
      expect(state.guest.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(localStorage.getItem(GUEST_ID_STORAGE_KEY)).toBe(state.guest.id);
      expect(state.guest.displayName).toMatch(/^Guest-[0-9A-F]{4}$/);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Re-reading preserves the exact same guest_id
      const secondRead = adapter.getGuestIdentity();
      expect(secondRead.id).toBe(state.guest.id);

      // Updating guest display name persists it cleanly
      useAuthStore.getState().setGuestDisplayName('ArcadeFox');
      expect(useAuthStore.getState().guest.displayName).toBe('ArcadeFox');
      expect(localStorage.getItem(GUEST_NAME_STORAGE_KEY)).toBe('ArcadeFox');
    });
  });

  describe('Telegram Mini App mode', () => {
    it('auto-detects initData, exchanges via POST /api/v1/auth/telegram-miniapp, and keeps token in memory only', async () => {
      const tgWebApp: TelegramWebApp = {
        initData:
          'auth_date=1700000000&user=%7B%22id%22%3A101%2C%22first_name%22%3A%22Mila%22%7D&hash=deadbeef',
        initDataUnsafe: {
          user: { id: 101, first_name: 'Mila', username: 'mila_dev' },
        },
        ready: vi.fn(),
        expand: vi.fn(),
      };

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://api.example.test/api/v1/auth/telegram-miniapp');
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({
          init_data: tgWebApp.initData,
        });

        return new Response(
          JSON.stringify({
            access_token: 'tma-session-secret-token',
            expires_in: 1800,
            user: {
              id: 'user-101',
              username: 'mila_dev',
              display_name: 'Mila Dev',
              avatar_url: 'https://cdn.nvclab.com/avatars/mila.png',
              role: 'moderator',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const adapter = createAuthAdapter({
        apiBaseUrl: 'https://api.example.test',
        fetch: fetchMock,
        getTelegramWebApp: () => tgWebApp,
      });

      useAuthStore.getState().resetForTesting(adapter);
      await useAuthStore.getState().initialize(adapter);

      const state = useAuthStore.getState();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(state.mode).toBe('telegram_miniapp');
      expect(state.status).toBe('authenticated');
      expect(state.accessToken).toBe('tma-session-secret-token');
      expect(state.user).toEqual({
        id: 'user-101',
        username: 'mila_dev',
        displayName: 'Mila Dev',
        avatarUrl: 'https://cdn.nvclab.com/avatars/mila.png',
        role: 'moderator',
      });

      // Verify token is NOT persisted in web storage
      expect(JSON.stringify(localStorage)).not.toContain('tma-session-secret-token');
      expect(JSON.stringify(sessionStorage)).not.toContain('tma-session-secret-token');
    });

    it('records error and falls back safely to guest when TMA exchange fails', async () => {
      const tgWebApp: TelegramWebApp = {
        initData: 'invalid-signature',
        ready: vi.fn(),
        expand: vi.fn(),
      };

      const fetchMock = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: 'unauthorized', message: 'Invalid Telegram signature' },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
      );

      const adapter = createAuthAdapter({
        fetch: fetchMock,
        getTelegramWebApp: () => tgWebApp,
      });

      useAuthStore.getState().resetForTesting(adapter);
      await useAuthStore.getState().initialize(adapter);

      const state = useAuthStore.getState();
      expect(state.mode).toBe('guest');
      expect(state.status).toBe('error');
      expect(state.accessToken).toBeNull();
      expect(state.error).toBe('Invalid Telegram signature');
    });
  });

  describe('OIDC PKCE mode (@idwick/sdk)', () => {
    it('completes login redirect, /auth/callback code exchange, silent refresh, logout, and account URL', async () => {
      let currentNow = 1_700_000_000_000;
      const navigatedUrls: string[] = [];

      const fetchDiscoveryMock = vi.fn(async () => MOCK_DISCOVERY);
      const exchangeCodeMock = vi.fn(
        async (): Promise<TokenResponse> => ({
          access_token: 'oidc-access-token-1',
          token_type: 'Bearer',
          expires_in: 300,
          refresh_token: 'oidc-refresh-token-1',
          id_token: 'oidc-id-token-1',
          scope: 'openid profile email',
        }),
      );
      const fetchUserInfoMock = vi.fn(
        async (): Promise<UserInfoResponse> => ({
          sub: 'sub-42',
          preferred_username: 'alex',
          name: 'Alex Arcade',
          picture: 'https://id.nvclab.com/avatars/alex.png',
          email: 'alex@nvclab.com',
          locale: 'ru-RU',
          zoneinfo: 'Europe/Moscow',
          roles: ['admin'],
        }),
      );

      const refreshFetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe(MOCK_DISCOVERY.token_endpoint);
        expect(init?.method).toBe('POST');
        const body = init?.body as URLSearchParams;
        expect(body.get('grant_type')).toBe('refresh_token');
        expect(body.get('refresh_token')).toBe('oidc-refresh-token-1');

        return new Response(
          JSON.stringify({
            access_token: 'oidc-access-token-2',
            token_type: 'Bearer',
            expires_in: 600,
            refresh_token: 'oidc-refresh-token-2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const adapter = createAuthAdapter({
        issuer: 'https://id.nvclab.com',
        clientId: 'gamehub-web',
        redirectUri: 'https://gamehub.nvclab.com/auth/callback',
        fetch: refreshFetchMock,
        navigate: (url) => {
          navigatedUrls.push(url);
        },
        getTelegramWebApp: () => null,
        idwickClient: {
          fetchDiscovery: fetchDiscoveryMock,
        },
        oidcSdk: {
          exchangeAuthorizationCode: exchangeCodeMock,
          fetchUserInfo: fetchUserInfoMock,
        },
        now: () => currentNow,
      });

      useAuthStore.getState().resetForTesting(adapter);
      expect(useAuthStore.getState().getAccountManagementUrl()).toBe(
        'https://id.nvclab.com/profile',
      );

      // 1. Start OIDC PKCE login
      const authorizeUrl = await useAuthStore.getState().loginWithOidc('/daily');
      expect(fetchDiscoveryMock).toHaveBeenCalledTimes(1);
      expect(navigatedUrls).toEqual([authorizeUrl]);

      const parsedAuthUrl = new URL(authorizeUrl);
      expect(parsedAuthUrl.origin + parsedAuthUrl.pathname).toBe(
        MOCK_DISCOVERY.authorization_endpoint,
      );
      expect(parsedAuthUrl.searchParams.get('client_id')).toBe('gamehub-web');
      expect(parsedAuthUrl.searchParams.get('redirect_uri')).toBe(
        'https://gamehub.nvclab.com/auth/callback',
      );
      expect(parsedAuthUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(parsedAuthUrl.searchParams.get('code_challenge')).toBeTruthy();
      const sentState = parsedAuthUrl.searchParams.get('state');
      expect(sentState).toBeTruthy();

      // 2. Complete /auth/callback exchange
      const returnTo = await useAuthStore
        .getState()
        .handleOidcCallback(`?code=auth-code-xyz&state=${encodeURIComponent(sentState ?? '')}`);

      expect(returnTo).toBe('/daily');
      expect(exchangeCodeMock).toHaveBeenCalledWith(
        expect.objectContaining({
          tokenEndpoint: MOCK_DISCOVERY.token_endpoint,
          clientId: 'gamehub-web',
          redirectUri: 'https://gamehub.nvclab.com/auth/callback',
          code: 'auth-code-xyz',
          codeVerifier: expect.any(String),
        }),
        expect.any(Object),
      );
      expect(fetchUserInfoMock).toHaveBeenCalledWith(
        MOCK_DISCOVERY.userinfo_endpoint,
        'oidc-access-token-1',
        expect.any(Object),
      );

      const authenticatedState = useAuthStore.getState();
      expect(authenticatedState.mode).toBe('oidc');
      expect(authenticatedState.status).toBe('authenticated');
      expect(authenticatedState.accessToken).toBe('oidc-access-token-1');
      expect(authenticatedState.user).toEqual({
        id: 'sub-42',
        username: 'alex',
        displayName: 'Alex Arcade',
        avatarUrl: 'https://id.nvclab.com/avatars/alex.png',
        email: 'alex@nvclab.com',
        locale: 'ru-RU',
        zoneinfo: 'Europe/Moscow',
        role: 'admin',
      });

      // 3. Fresh token returns immediately without refresh network call
      const freshToken = await useAuthStore.getState().refreshSession();
      expect(freshToken).toBe('oidc-access-token-1');
      expect(refreshFetchMock).not.toHaveBeenCalled();

      // 4. Advance clock near expiration -> triggers silent refresh_token exchange
      currentNow += 280_000;
      const refreshedToken = await useAuthStore.getState().refreshSession();
      expect(refreshedToken).toBe('oidc-access-token-2');
      expect(refreshFetchMock).toHaveBeenCalledTimes(1);
      expect(useAuthStore.getState().accessToken).toBe('oidc-access-token-2');

      // 5. Logout clears session and optionally redirects to provider end_session_endpoint
      await useAuthStore.getState().logout({ redirectToProvider: true });
      expect(useAuthStore.getState().mode).toBe('guest');
      expect(useAuthStore.getState().accessToken).toBeNull();
      expect(useAuthStore.getState().user).toBeNull();
      expect(navigatedUrls[1]).toContain(MOCK_DISCOVERY.end_session_endpoint);
      expect(navigatedUrls[1]).toContain('id_token_hint=oidc-id-token-1');
    });

    it('rejects callback with mismatched state and consumes PKCE transaction', async () => {
      const adapter = createAuthAdapter({
        issuer: 'https://id.nvclab.com',
        clientId: 'gamehub-web',
        navigate: vi.fn(),
        getTelegramWebApp: () => null,
        idwickClient: {
          fetchDiscovery: vi.fn(async () => MOCK_DISCOVERY),
        },
      });

      await adapter.startOidcLogin({ returnTo: '/lobby' });
      await expect(adapter.completeOidcCallback('?code=abc&state=wrong-state')).rejects.toThrow(
        /state mismatch/i,
      );

      // Replaying after failure must also fail (transaction consumed)
      await expect(adapter.completeOidcCallback('?code=abc&state=wrong-state')).rejects.toThrow(
        /missing or already consumed/i,
      );
    });

    it('renders /auth/callback route and redirects to returnTo after OIDC exchange', async () => {
      vi.spyOn(apiModule, 'fetchHealth').mockResolvedValue({
        status: 'ok',
        postgres: 'ok',
        valkey: 'ok',
        version: '0.1.0-test',
      });

      const adapter = createAuthAdapter({
        issuer: 'https://id.nvclab.com',
        clientId: 'gamehub-web',
        navigate: vi.fn(),
        getTelegramWebApp: () => null,
        idwickClient: {
          fetchDiscovery: vi.fn(async () => MOCK_DISCOVERY),
        },
        oidcSdk: {
          generateRandomState: () => 'fixed-state-1234567890',
          exchangeAuthorizationCode: vi.fn(async () => ({
            access_token: 'cb-token-1',
            token_type: 'Bearer',
            expires_in: 600,
          })),
          fetchUserInfo: vi.fn(async () => ({
            sub: 'sub-99',
            preferred_username: 'callback_user',
            name: 'Callback User',
          })),
        },
      });

      await adapter.startOidcLogin({ returnTo: '/daily' });
      useAuthStore.getState().resetForTesting(adapter);

      const router = createAppRouter(
        createMemoryHistory({
          initialEntries: ['/auth/callback?code=code-99&state=fixed-state-1234567890'],
        }),
      );
      const queryClient = createAppQueryClient();

      render(
        createElement(
          AppProviders,
          { queryClient, authAdapter: adapter },
          createElement(RouterProvider, { router }),
        ),
      );

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/daily');
      });
      expect(useAuthStore.getState().mode).toBe('oidc');
      expect(useAuthStore.getState().user?.username).toBe('callback_user');
      expect(screen.getByTestId('user-profile-chip')).toHaveTextContent('Callback User');
    });

    it('overrides DEFAULT_IDWICK_CLIENT_ID and issuer from runtime GET /api/v1/bootstrap', async () => {
      const fetchBootstrapSpy = vi.spyOn(apiModule, 'fetchBootstrap').mockResolvedValue({
        maintenance_mode: { enabled: false, message_en: '', message_ru: '' },
        feature_flags: {
          daily_enabled: true,
          pvp_enabled: true,
          guest_play_enabled: true,
          social_enabled: true,
        },
        banner: null,
        ads_config: { provider: 'disabled', rewarded_enabled: false },
        oidc: {
          issuer: 'https://id.runtime.example',
          client_id: 'gamehub-prod-runtime',
        },
        current_season_id: 3,
        ws_protocol_version: 1,
      });

      useAuthStore.getState().resetForTesting();
      expect(useAuthStore.getState().getAdapterForTesting().issuer).toBe(DEFAULT_IDWICK_ISSUER);
      expect(useAuthStore.getState().getAdapterForTesting().clientId).toBe(
        DEFAULT_IDWICK_CLIENT_ID,
      );

      await useAuthStore.getState().initialize();

      await waitFor(() => {
        expect(fetchBootstrapSpy).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().getAdapterForTesting().clientId).toBe(
          'gamehub-prod-runtime',
        );
      });

      expect(useAuthStore.getState().getAdapterForTesting().issuer).toBe(
        'https://id.runtime.example',
      );
      expect(useAuthStore.getState().getAccountManagementUrl()).toBe(
        'https://id.runtime.example/profile',
      );
      expect(useAuthStore.getState().bootstrap?.current_season_id).toBe(3);
    });

    it('syncs live GET /api/v1/me progression and role for authenticated users', async () => {
      const fetchMeSpy = vi.spyOn(apiModule, 'fetchMe').mockResolvedValue({
        id: 'usr-live-1',
        username: 'live_ace',
        display_name: 'Live Ace',
        avatar_url: null,
        role: 'moderator',
        xp: 420,
        level: 4,
        daily_streak: 7,
        streak_freezes_left: 2,
        profile_json: {},
        chat_muted_until: null,
        leaderboard_banned: false,
        unread_notifications: 1,
        unlocks: [],
      });

      const adapter = createAuthAdapter({ getTelegramWebApp: () => null });
      useAuthStore.getState().resetForTesting(adapter);
      useAuthStore.setState({
        mode: 'oidc',
        status: 'authenticated',
        accessToken: 'live-bearer-token',
        user: {
          id: 'usr-live-1',
          username: 'live_ace',
          displayName: 'Live Ace',
          role: 'user',
        },
        initialized: true,
      });

      const me = await useAuthStore.getState().syncServerProfile();
      expect(fetchMeSpy).toHaveBeenCalledTimes(1);
      expect(me?.level).toBe(4);
      expect(useAuthStore.getState().serverProfile?.xp).toBe(420);
      expect(useAuthStore.getState().serverProfile?.daily_streak).toBe(7);
      expect(useAuthStore.getState().serverProfile?.streak_freezes_left).toBe(2);
      expect(useAuthStore.getState().user?.role).toBe('moderator');
    });

    it('awaits runtime /api/v1/bootstrap before handleOidcCallback even when initialize has not run yet', async () => {
      const fetchBootstrapSpy = vi.spyOn(apiModule, 'fetchBootstrap').mockResolvedValue({
        maintenance_mode: { enabled: false, message_en: '', message_ru: '' },
        feature_flags: {
          daily_enabled: true,
          pvp_enabled: true,
          guest_play_enabled: true,
          social_enabled: true,
        },
        banner: null,
        ads_config: { provider: 'disabled', rewarded_enabled: false },
        oidc: {
          issuer: 'https://id.nvclab.com',
          client_id: 'gamehub',
        },
        current_season_id: 1,
        ws_protocol_version: 1,
      });

      useAuthStore.getState().resetForTesting();
      expect(useAuthStore.getState().getAdapterForTesting().clientId).toBe(
        DEFAULT_IDWICK_CLIENT_ID,
      );

      // Simulate full-page load directly into /auth/callback before AuthProvider.initialize() runs.
      await expect(
        useAuthStore.getState().handleOidcCallback('?code=abc&state=missing-tx'),
      ).rejects.toThrow(/missing or already consumed/i);

      expect(fetchBootstrapSpy).toHaveBeenCalledTimes(1);
      expect(useAuthStore.getState().getAdapterForTesting().clientId).toBe('gamehub');
    });
  });
});
