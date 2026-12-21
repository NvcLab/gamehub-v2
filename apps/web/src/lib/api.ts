import {
  type BootstrapResponse,
  createGameHubApiClient,
  type GamesListResponse,
  getBootstrap,
  getMe,
  type HealthResponse,
  healthCheck,
  listGames,
  type MeResponse,
} from '@gamehub/api-client';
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

export async function fetchBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
  const response = await getBootstrap({
    client: apiClient,
    signal,
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Bootstrap endpoint unavailable');
}

export async function fetchGamesCatalog(signal?: AbortSignal): Promise<GamesListResponse> {
  const response = await listGames({
    client: apiClient,
    signal,
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Games catalog endpoint unavailable');
}

export async function fetchMe(
  signal?: AbortSignal,
  accessTokenOverride?: string | null,
): Promise<MeResponse> {
  const token = accessTokenOverride ?? useAuthStore.getState().accessToken;
  if (!token) {
    throw new Error('Not authenticated');
  }

  const response = await getMe({
    client: apiClient,
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Profile endpoint unavailable');
}
