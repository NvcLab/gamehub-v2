import { describe, expect, it, vi } from 'vitest';
import { createGameHubApiClient, type HealthResponse, healthCheck } from '../index.js';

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

  it('supports simple string baseUrl factory overload', () => {
    const client = createGameHubApiClient('https://gamehub.nvclab.com');
    expect(client.getConfig().baseUrl).toBe('https://gamehub.nvclab.com');
  });
});
