import { describe, expect, it, vi } from 'vitest';
import {
  type BootstrapResponse,
  createGameHubApiClient,
  type GameCatalogDetail,
  type GamesListResponse,
  getBootstrap,
  getGame,
  type HealthResponse,
  healthCheck,
  listGames,
} from '../index.js';

describe('@gamehub/api-client', () => {
  it('creates a configured client and calls GET /api/v1/health', async () => {
    const payload: HealthResponse = {
      status: 'ok',
      postgres: 'ok',
      valkey: 'ok',
      version: '0.1.0',
    };

    const mockFetch = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createGameHubApiClient({
      baseUrl: 'https://gamehub.nvclab.com',
      fetch: mockFetch,
    });

    const result = await healthCheck({ client });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const firstArg = mockFetch.mock.calls[0]?.[0];
    const requestUrl = firstArg instanceof Request ? firstArg.url : String(firstArg);
    expect(requestUrl).toBe('https://gamehub.nvclab.com/api/v1/health');
    expect(result.data).toEqual(payload);
    expect(result.error).toBeUndefined();
  });

  it('calls GET /api/v1/bootstrap, /api/v1/games, and /api/v1/games/{slug}', async () => {
    const bootstrapPayload: BootstrapResponse = {
      maintenance_mode: { enabled: false, message_en: '', message_ru: '' },
      feature_flags: {
        daily_enabled: true,
        pvp_enabled: true,
        guest_play_enabled: true,
        social_enabled: true,
      },
      banner: null,
      ads_config: { provider: 'disabled', rewarded_enabled: false },
      oidc: { issuer: 'https://id.nvclab.com', client_id: 'gamehub-dev' },
      current_season_id: 1,
      ws_protocol_version: 1,
    };
    const gamesPayload: GamesListResponse = {
      games: [],
    };
    const detailPayload: GameCatalogDetail = {
      slug: 'tetris',
      version: '1.0.0',
      engine_version: 1,
      current_season_id: 1,
      category: 'puzzle',
      icon: 'Grid2x2',
      accent: 'violet',
      display_mode: 'standard',
      is_featured: true,
      sort_order: 20,
      supported_devices: ['desktop', 'mobile'],
      tags: ['puzzle'],
      default_settings: {},
      modes: [
        {
          id: 'marathon',
          sort_order: 'desc',
          score_unit: 'points',
          daily_eligible: true,
          split_device_leaderboard: true,
          rating_strategy: 'none',
        },
      ],
      achievements: [],
      config_json: {},
      updated_at: '2026-12-21T00:00:00Z',
    };

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/api/v1/bootstrap')) {
        return new Response(JSON.stringify(bootstrapPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/v1/games')) {
        return new Response(JSON.stringify(gamesPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(detailPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createGameHubApiClient({
      baseUrl: 'https://gamehub.nvclab.com',
      fetch: mockFetch,
    });

    const bootstrap = await getBootstrap({ client });
    expect(bootstrap.data).toEqual(bootstrapPayload);

    const games = await listGames({ client });
    expect(games.data).toEqual(gamesPayload);

    const detail = await getGame({ client, path: { slug: 'tetris' } });
    expect(detail.data).toEqual(detailPayload);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('supports simple string baseUrl factory overload', () => {
    const client = createGameHubApiClient('https://gamehub.nvclab.com');
    expect(client.getConfig().baseUrl).toBe('https://gamehub.nvclab.com');
  });
});
