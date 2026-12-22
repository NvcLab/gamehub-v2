import { useAuthStore } from '@/stores/auth-store';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function adminHeaders(withJson = false): Record<string, string> {
  const token = useAuthStore.getState().accessToken;
  return {
    Accept: 'application/json',
    ...(withJson ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export interface AdminOverview {
  readonly total_users: number;
  readonly total_runs: number;
  readonly verified_runs: number;
  readonly flagged_runs: number;
  readonly enabled_games: number;
  readonly active_announcements: number;
}

export interface PlatformFeatureFlags {
  readonly guest_play: boolean;
  readonly pvp_rooms: boolean;
  readonly quick_match: boolean;
  readonly room_chat: boolean;
  readonly daily_challenges: boolean;
  readonly replays: boolean;
}

export interface PlatformLimits {
  readonly max_active_rooms_per_user: number;
  readonly chat_cooldown_ms: number;
  readonly max_chat_length: number;
}

export interface PlatformSettingsConfig {
  readonly maintenance_mode: boolean;
  readonly maintenance_message: string;
  readonly feature_flags: PlatformFeatureFlags;
  readonly limits: PlatformLimits;
  readonly updated_at?: string | null;
}

export interface PlatformPublicConfig extends PlatformSettingsConfig {
  readonly announcements: readonly AdminAnnouncementRow[];
}

export interface AdminUserRow {
  readonly id: string;
  readonly username: string;
  readonly display_name: string;
  readonly role: 'user' | 'moderator' | 'admin';
  readonly is_banned: boolean;
  readonly banned_until: string | null;
  readonly leaderboard_banned: boolean;
  readonly xp: number;
  readonly level: number;
  readonly streak_freezes_left?: number;
  readonly created_at: string;
  readonly last_seen_at: string;
}

export interface FlaggedRunRow {
  readonly id: string;
  readonly user_id: string;
  readonly username: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly score: number;
  readonly duration_ms: number;
  readonly anticheat_status: string;
  readonly anticheat_reason: string | null;
  readonly created_at: string;
}

export interface AdminGameRow {
  readonly slug: string;
  readonly version: string;
  readonly category: string;
  readonly accent: string;
  readonly is_enabled: boolean;
  readonly is_featured: boolean;
  readonly sort_order: number;
  readonly xp_multiplier?: number;
  readonly disabled_modes?: readonly string[];
  readonly updated_at: string;
}

export interface AdminAnnouncementRow {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly kind: 'info' | 'warning' | 'event' | 'maintenance';
  readonly is_active: boolean;
  readonly starts_at: string;
  readonly ends_at: string | null;
  readonly created_at: string;
}

export interface AdminRoomRow {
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

export interface AdminAuditLogRow {
  readonly id: string;
  readonly actor_id: string;
  readonly actor_username: string;
  readonly action: string;
  readonly target_type: string;
  readonly target_id: string;
  readonly details_json: Record<string, unknown>;
  readonly created_at: string;
}

async function adminFetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...adminHeaders(Boolean(init?.body)),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(`Admin request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

export async function fetchPlatformConfig(signal?: AbortSignal): Promise<PlatformPublicConfig> {
  const response = await fetch(`${API_BASE_URL}/api/v1/platform/config`, {
    method: 'GET',
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Platform config request failed (${response.status})`);
  }
  return (await response.json()) as PlatformPublicConfig;
}

export function fetchAdminOverview(signal?: AbortSignal): Promise<AdminOverview> {
  return adminFetchJson<AdminOverview>('/api/v1/admin/overview', { signal });
}

export function fetchAdminSettings(signal?: AbortSignal): Promise<PlatformSettingsConfig> {
  return adminFetchJson<PlatformSettingsConfig>('/api/v1/admin/settings', { signal });
}

export function patchAdminSettings(body: {
  readonly maintenance_mode?: boolean;
  readonly maintenance_message?: string;
  readonly feature_flags?: PlatformFeatureFlags;
  readonly limits?: PlatformLimits;
}): Promise<PlatformSettingsConfig> {
  return adminFetchJson<PlatformSettingsConfig>('/api/v1/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function fetchAdminUsers(
  q?: string,
  signal?: AbortSignal,
): Promise<{ readonly users: readonly AdminUserRow[] }> {
  const query = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return adminFetchJson(`/api/v1/admin/users${query}`, { signal });
}

export function patchAdminUserSanctions(
  userId: string,
  body: {
    readonly is_banned?: boolean;
    readonly leaderboard_banned?: boolean;
    readonly banned_until?: string | null;
    readonly reason?: string;
  },
): Promise<AdminUserRow> {
  return adminFetchJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/sanctions`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function patchAdminUserRole(
  userId: string,
  role: 'user' | 'moderator' | 'admin',
): Promise<AdminUserRow> {
  return adminFetchJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export function patchAdminUserProgression(
  userId: string,
  body: {
    readonly xp?: number;
    readonly level?: number;
    readonly streak_freezes_left?: number;
    readonly reason?: string;
  },
): Promise<AdminUserRow> {
  return adminFetchJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/progression`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function fetchFlaggedRuns(
  signal?: AbortSignal,
): Promise<{ readonly runs: readonly FlaggedRunRow[] }> {
  return adminFetchJson('/api/v1/admin/runs/flagged', { signal });
}

export function reviewFlaggedRun(
  runId: string,
  decision: 'verified' | 'rejected',
  note?: string,
): Promise<{ readonly run_id: string; readonly anticheat_status: string }> {
  return adminFetchJson(`/api/v1/admin/runs/${encodeURIComponent(runId)}/review`, {
    method: 'POST',
    body: JSON.stringify({ decision, note }),
  });
}

export function fetchAdminGames(
  signal?: AbortSignal,
): Promise<{ readonly games: readonly AdminGameRow[] }> {
  return adminFetchJson('/api/v1/admin/games', { signal });
}

export function patchAdminGame(
  slug: string,
  body: {
    readonly is_enabled?: boolean;
    readonly is_featured?: boolean;
    readonly sort_order?: number;
    readonly xp_multiplier?: number;
    readonly disabled_modes?: readonly string[];
  },
): Promise<AdminGameRow> {
  return adminFetchJson(`/api/v1/admin/games/${encodeURIComponent(slug)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function fetchAdminAnnouncements(
  signal?: AbortSignal,
): Promise<{ readonly announcements: readonly AdminAnnouncementRow[] }> {
  return adminFetchJson('/api/v1/admin/announcements', { signal });
}

export function createAdminAnnouncement(body: {
  readonly title: string;
  readonly body: string;
  readonly kind: 'info' | 'warning' | 'event' | 'maintenance';
}): Promise<AdminAnnouncementRow> {
  return adminFetchJson('/api/v1/admin/announcements', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchAdminAnnouncement(
  id: string,
  body: {
    readonly is_active?: boolean;
    readonly ends_at?: string | null;
  },
): Promise<AdminAnnouncementRow> {
  return adminFetchJson(`/api/v1/admin/announcements/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAdminAnnouncement(id: string): Promise<{ readonly deleted: boolean }> {
  return adminFetchJson(`/api/v1/admin/announcements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchAdminRooms(
  signal?: AbortSignal,
): Promise<{ readonly rooms: readonly AdminRoomRow[] }> {
  return adminFetchJson('/api/v1/admin/rooms', { signal });
}

export function forceCloseAdminRoom(
  code: string,
): Promise<{ readonly closed: boolean; readonly code: string }> {
  return adminFetchJson(`/api/v1/admin/rooms/${encodeURIComponent(code)}`, {
    method: 'DELETE',
  });
}

export function fetchAdminAuditLogs(
  signal?: AbortSignal,
): Promise<{ readonly logs: readonly AdminAuditLogRow[] }> {
  return adminFetchJson('/api/v1/admin/audit-logs', { signal });
}
