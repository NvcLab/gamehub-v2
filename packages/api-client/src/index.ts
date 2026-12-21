import { type Client, type Config, createClient, createConfig } from './generated/client/index.js';
import type { ClientOptions } from './generated/types.gen.js';

export type { Client, Config } from './generated/client/index.js';
export { client as defaultApiClient } from './generated/client.gen.js';
export * from './generated/index.js';

export interface GameHubApiClientOptions {
  readonly baseUrl: string;
  readonly getAccessToken?: () => string | null | Promise<string | null>;
  readonly headers?: Record<string, string>;
  readonly fetch?: typeof fetch;
}

/**
 * Creates a configured `@hey-api/client-fetch` instance targeting a GameHub v2 API server.
 * Pass either a `baseUrl` string or full options (including dynamic Bearer auth).
 */
export function createGameHubApiClient(baseUrlOrOptions: string | GameHubApiClientOptions): Client {
  const options: GameHubApiClientOptions =
    typeof baseUrlOrOptions === 'string' ? { baseUrl: baseUrlOrOptions } : baseUrlOrOptions;

  const config: Config<ClientOptions> = createConfig<ClientOptions>({
    baseUrl: options.baseUrl,
    headers: options.headers,
    fetch: options.fetch,
    auth: options.getAccessToken
      ? async () => (await options.getAccessToken?.()) ?? undefined
      : undefined,
  });

  return createClient(config);
}
