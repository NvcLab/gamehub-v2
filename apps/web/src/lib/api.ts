import { createGameHubApiClient, type HealthResponse, healthCheck } from '@gamehub/api-client';
import { useAuthStore } from '@/stores/auth-store';

export const apiClient = createGameHubApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? '',
  getAccessToken: () => useAuthStore.getState().accessToken,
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
