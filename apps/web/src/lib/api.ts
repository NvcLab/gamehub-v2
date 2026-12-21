import { createGameHubApiClient, type HealthResponse, healthCheck } from '@gamehub/api-client';

export const apiClient = createGameHubApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
});

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await healthCheck({
    client: apiClient,
    signal,
  });

  if (response.data) {
    return response.data;
  }

  if (response.error && 'status' in response.error) {
    return response.error;
  }

  throw new Error('Health endpoint unavailable');
}
