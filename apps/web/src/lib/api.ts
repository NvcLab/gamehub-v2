import { createGameHubApiClient, getHealth, type HealthResponse } from '@gamehub/api-client';

export const apiClient = createGameHubApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
});

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await getHealth({
    client: apiClient,
    signal,
  });

  if (response.data) {
    return response.data;
  }

  const message =
    response.error && 'error' in response.error
      ? response.error.error.message
      : 'Health endpoint unavailable';
  throw new Error(message);
}
