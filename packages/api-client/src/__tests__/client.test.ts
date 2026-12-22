import { describe, expect, it, vi } from 'vitest';
import {
  type BootstrapResponse,
  createGameHubApiClient,
  type DeleteGameSaveResponse,
  deleteGameSave,
  type GameCatalogDetail,
  type GameSaveResponse,
  type GamesListResponse,
  getBootstrap,
  getGame,
  getGameSave,
  getLeaderboard,
  type HealthResponse,
  healthCheck,
  type LeaderboardResponse,
  listGames,
  putGameSave,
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

  it('calls GET /api/v1/leaderboards/{slug}/{mode} and cloud save endpoints', async () => {
    const lbPayload: LeaderboardResponse = {
      game_slug: 'tetris',
      mode_id: 'sprint',
      season_id: 1,
      sort_order: 'asc',
      device: 'all',
      period: 'all_time',
      period_key: 'all_time',
      scope: 'all',
      total_players: 1,
      entries: [
        {
          rank: 1,
          user_id: '0194b7d2-0000-7000-8000-000000000001',
          username: 'alice',
          display_name: 'Alice',
          level: 5,
          score: 38500,
          is_me: false,
        },
      ],
    };
    const savePayload: GameSaveResponse = {
      schema_version: 1,
      revision: 2,
      device_label: 'Desktop Chrome',
      payload_json: { level: 4 },
      updated_at: '2026-12-22T00:00:00Z',
      elapsed_sec: 45,
    };
    const deletePayload: DeleteGameSaveResponse = { deleted: true };

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      if (req.url.includes('/api/v1/leaderboards/tetris/sprint')) {
        return new Response(JSON.stringify(lbPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (req.url.endsWith('/api/v1/games/tetris/save') && req.method === 'DELETE') {
        return new Response(JSON.stringify(deletePayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(savePayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = createGameHubApiClient({
      baseUrl: 'https://gamehub.nvclab.com',
      fetch: mockFetch,
    });

    const lb = await getLeaderboard({
      client,
      path: { slug: 'tetris', mode: 'sprint' },
      query: { device: 'all', period: 'all_time', scope: 'all', limit: 25 },
    });
    expect(lb.data).toEqual(lbPayload);

    const saved = await putGameSave({
      client,
      path: { slug: 'tetris' },
      body: {
        schema_version: 1,
        expected_revision: 1,
        device_label: 'Desktop Chrome',
        payload_json: { level: 4 },
      },
    });
    expect(saved.data).toEqual(savePayload);

    const fetched = await getGameSave({ client, path: { slug: 'tetris' } });
    expect(fetched.data).toEqual(savePayload);

    const removed = await deleteGameSave({ client, path: { slug: 'tetris' } });
    expect(removed.data).toEqual(deletePayload);
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});
