import { fetchWithAuthRetry } from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';

export interface RoomSummaryDto {
  readonly code: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly is_public: boolean;
  readonly is_ranked: boolean;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly player_count: number;
  readonly max_players: number;
  readonly spectator_count: number;
  readonly host_name: string;
  readonly created_at: string;
}

export interface CreateRoomResponseDto {
  readonly room: RoomSummaryDto;
  readonly join_url: string;
}

export type MatchmakingJoinResponseDto =
  | { readonly status: 'matched'; readonly room_code: string }
  | { readonly status: 'queued'; readonly position: number };

export type MatchmakingStatusResponseDto =
  | { readonly status: 'matched'; readonly room_code: string }
  | { readonly status: 'queued'; readonly position: number }
  | { readonly status: 'idle' };

const GUEST_MM_STORAGE_KEY = 'gamehub.mm.guest_session_id';

export function getOrCreateGuestMatchmakingId(): string {
  if (typeof window === 'undefined') return 'guest-ssr';
  try {
    const existing = window.sessionStorage.getItem(GUEST_MM_STORAGE_KEY);
    if (existing && existing.trim().length > 0) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `g-${crypto.randomUUID()}`
        : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(GUEST_MM_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

const getAccessToken = () => useAuthStore.getState().accessToken;

function authHeaders(): HeadersInit {
  const token = useAuthStore.getState().accessToken;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchPublicRooms(gameSlug?: string): Promise<RoomSummaryDto[]> {
  const params = new URLSearchParams();
  if (gameSlug) params.set('game_slug', gameSlug);
  const qs = params.toString();
  const res = await fetchWithAuthRetry(
    `/api/v1/rooms${qs ? `?${qs}` : ''}`,
    {
      headers: authHeaders(),
    },
    getAccessToken,
  );
  if (!res.ok) {
    throw new Error(`Failed to load rooms (${res.status})`);
  }
  const data = (await res.json()) as { items?: RoomSummaryDto[] };
  return data.items ?? [];
}

export async function createPvpRoom(input: {
  readonly game_slug: string;
  readonly mode_id: string;
  readonly is_public: boolean;
  readonly is_ranked: boolean;
}): Promise<CreateRoomResponseDto> {
  const res = await fetchWithAuthRetry(
    '/api/v1/rooms',
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    },
    getAccessToken,
  );
  if (!res.ok) {
    throw new Error(`Failed to create room (${res.status})`);
  }
  return (await res.json()) as CreateRoomResponseDto;
}

export async function fetchRoomByCode(code: string): Promise<RoomSummaryDto> {
  const res = await fetchWithAuthRetry(
    `/api/v1/rooms/${encodeURIComponent(code.trim().toUpperCase())}`,
    {
      headers: authHeaders(),
    },
    getAccessToken,
  );
  if (!res.ok) {
    throw new Error(`Room not found (${res.status})`);
  }
  return (await res.json()) as RoomSummaryDto;
}

export async function joinQuickMatch(input: {
  readonly game_slug: string;
  readonly mode_id: string;
  readonly guest_session_id?: string;
}): Promise<MatchmakingJoinResponseDto> {
  const res = await fetchWithAuthRetry(
    '/api/v1/matchmaking/join',
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    },
    getAccessToken,
  );
  if (!res.ok) {
    throw new Error(`Matchmaking error (${res.status})`);
  }
  return (await res.json()) as MatchmakingJoinResponseDto;
}

export async function leaveQuickMatch(guestSessionId?: string): Promise<void> {
  const qs = guestSessionId ? `?guest_session_id=${encodeURIComponent(guestSessionId)}` : '';
  await fetchWithAuthRetry(
    `/api/v1/matchmaking/leave${qs}`,
    {
      method: 'DELETE',
      headers: authHeaders(),
    },
    getAccessToken,
  );
}

export async function fetchMatchmakingStatus(
  guestSessionId?: string,
): Promise<MatchmakingStatusResponseDto> {
  const qs = guestSessionId ? `?guest_session_id=${encodeURIComponent(guestSessionId)}` : '';
  const res = await fetchWithAuthRetry(
    `/api/v1/matchmaking/status${qs}`,
    {
      headers: authHeaders(),
    },
    getAccessToken,
  );
  if (!res.ok) {
    return { status: 'idle' };
  }
  return (await res.json()) as MatchmakingStatusResponseDto;
}

export interface QueueBucketCountDto {
  readonly game_slug: string;
  readonly mode_id: string;
  readonly count: number;
}

export interface MatchmakingQueueCountsDto {
  readonly total: number;
  readonly queues: ReadonlyArray<QueueBucketCountDto>;
}

export async function fetchMatchmakingQueueCounts(): Promise<MatchmakingQueueCountsDto> {
  try {
    const res = await fetch('/api/v1/matchmaking/queue-counts', {
      headers: authHeaders(),
    });
    if (!res.ok) {
      return { total: 0, queues: [] };
    }
    return (await res.json()) as MatchmakingQueueCountsDto;
  } catch {
    return { total: 0, queues: [] };
  }
}

export async function fetchWsTicket(): Promise<string | null> {
  const token = useAuthStore.getState().accessToken;
  if (!token) return null;
  try {
    const res = await fetchWithAuthRetry(
      '/api/v1/ws/ticket',
      {
        method: 'POST',
        headers: authHeaders(),
      },
      getAccessToken,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { ticket?: string };
    return data.ticket ?? null;
  } catch {
    return null;
  }
}
