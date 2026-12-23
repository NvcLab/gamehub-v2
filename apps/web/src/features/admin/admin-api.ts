import type {
  CosmeticItemDto,
  CosmeticKind,
  CosmeticRarity,
  CosmeticStyleConfig,
} from '@/components/profile-cosmetics';
import { fetchWithAuthRetry } from '@/lib/api';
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
  readonly version?: string;
  readonly git_sha?: string | null;
  readonly built_at?: string;
  readonly started_at?: string;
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

export interface GameHintLimits {
  readonly enabled: boolean;
  readonly free: number;
  readonly rewarded: number;
}

export interface PlatformHintsConfig {
  readonly enabled: boolean;
  readonly per_game: Readonly<Record<string, GameHintLimits>>;
}

export interface PlatformSettingsConfig {
  readonly maintenance_mode: boolean;
  readonly maintenance_message: string;
  readonly feature_flags: PlatformFeatureFlags;
  readonly limits: PlatformLimits;
  readonly chat_banned_words?: readonly string[];
  readonly hints?: PlatformHintsConfig;
  readonly updated_at?: string | null;
}

export interface LevelRewardConfig {
  readonly kind: 'frame' | 'background' | 'badge' | 'title' | 'streak_freeze';
  readonly item_id?: string | null;
  readonly amount?: number | null;
  readonly label: string;
}

export interface LevelTierConfig {
  readonly level: number;
  readonly xp_required: number;
  readonly rewards: readonly LevelRewardConfig[];
}

export interface LevelProgressionConfig {
  readonly levels: readonly LevelTierConfig[];
}

export interface PlatformPublicConfig extends PlatformSettingsConfig {
  readonly announcements: readonly AdminAnnouncementRow[];
  readonly level_progression?: LevelProgressionConfig;
}

export interface SyncLevelProgressionResponse {
  readonly updated_users: number;
  readonly granted_unlocks: number;
}

export interface DailyActivityPoint {
  readonly date: string;
  readonly runs: number;
  readonly unique_players: number;
  readonly new_users: number;
}

export interface GameAnalyticsRow {
  readonly game_slug: string;
  readonly runs: number;
  readonly unique_players: number;
  readonly avg_duration_ms: number;
}

export interface DeviceAnalyticsRow {
  readonly device_type: string;
  readonly runs: number;
}

export interface RetentionSummary {
  readonly total_users: number;
  readonly active_7d: number;
  readonly streak_3_plus: number;
  readonly streak_7_plus: number;
  readonly streak_30_plus: number;
}

export interface AdminAnalyticsResponse {
  readonly days: number;
  readonly daily_activity: readonly DailyActivityPoint[];
  readonly by_game: readonly GameAnalyticsRow[];
  readonly by_device: readonly DeviceAnalyticsRow[];
  readonly retention: RetentionSummary;
}

export interface AdminLeaderboardRunRow {
  readonly id: string;
  readonly user_id: string;
  readonly username: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly score: number;
  readonly duration_ms: number;
  readonly device_type: string;
  readonly created_at: string;
}

export interface LeaderboardRebuildResponse {
  readonly keys_warmed: number;
  readonly all_time_entries: number;
  readonly weekly_entries: number;
  readonly daily_entries: number;
}

export interface AdminDailyChallengeRow {
  readonly daily_date: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly seed: string;
  readonly completions: number;
}

export interface AdminDailyScheduleDay {
  readonly date: string;
  readonly challenges: readonly AdminDailyChallengeRow[];
}

export interface MatchmakingQueueEntry {
  readonly session_key: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly waiting_secs: number;
}

export interface AdminUserRow {
  readonly id: string;
  readonly username: string;
  readonly display_name: string;
  readonly role: 'user' | 'moderator' | 'admin';
  readonly is_banned: boolean;
  readonly banned_until: string | null;
  readonly chat_muted_until?: string | null;
  readonly leaderboard_banned: boolean;
  readonly xp: number;
  readonly level: number;
  readonly streak_freezes_left?: number;
  readonly created_at: string;
  readonly last_seen_at: string;
}

export interface PromoCodeRow {
  readonly id: string;
  readonly code: string;
  readonly reward_kind: 'xp' | 'streak_freeze' | 'unlock';
  readonly reward_value: string;
  readonly unlock_kind: string | null;
  readonly max_uses: number;
  readonly used_count: number;
  readonly expires_at: string | null;
  readonly is_active: boolean;
  readonly note: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
}

export interface RedeemPromoCodeResponse {
  readonly ok: boolean;
  readonly code: string;
  readonly reward_kind: 'xp' | 'streak_freeze' | 'unlock';
  readonly reward_value: string;
  readonly unlock_kind: string | null;
}

export interface UserRecentRunRow {
  readonly id: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly score: number;
  readonly duration_ms: number;
  readonly anticheat_status: string;
  readonly created_at: string;
}

export interface UserUnlockRow {
  readonly kind: string;
  readonly item_id: string;
  readonly source: string;
  readonly unlocked_at: string;
}

export interface AdminUserDetailsResponse {
  readonly recent_runs: readonly UserRecentRunRow[];
  readonly unlocks: readonly UserUnlockRow[];
  readonly saves_count: number;
  readonly save_slugs: readonly string[];
}

export interface AdminReportRow {
  readonly id: string;
  readonly reporter_id: string;
  readonly reporter_username: string;
  readonly target_type: string;
  readonly target_id: string;
  readonly target_username: string | null;
  readonly room_code: string | null;
  readonly reason: string;
  readonly details: string;
  readonly status: 'open' | 'resolved' | 'dismissed';
  readonly resolved_by: string | null;
  readonly resolved_by_username: string | null;
  readonly review_note: string | null;
  readonly created_at: string;
  readonly resolved_at: string | null;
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
  const response = await fetchWithAuthRetry(
    `${API_BASE_URL}${path}`,
    {
      ...init,
      headers: {
        ...adminHeaders(Boolean(init?.body)),
        ...(init?.headers ?? {}),
      },
    },
    () => useAuthStore.getState().accessToken,
  );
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
  readonly chat_banned_words?: readonly string[];
  readonly hints?: PlatformHintsConfig;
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
    readonly chat_muted_until?: string | null;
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
  params?: { readonly action?: string; readonly q?: string; readonly limit?: number },
  signal?: AbortSignal,
): Promise<{ readonly logs: readonly AdminAuditLogRow[] }> {
  const sp = new URLSearchParams();
  if (params?.action?.trim()) sp.set('action', params.action.trim());
  if (params?.q?.trim()) sp.set('q', params.q.trim());
  if (typeof params?.limit === 'number') sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return adminFetchJson(`/api/v1/admin/audit-logs${qs ? `?${qs}` : ''}`, { signal });
}

export function fetchAdminLevelProgression(signal?: AbortSignal): Promise<LevelProgressionConfig> {
  return adminFetchJson('/api/v1/admin/level-progression', { signal });
}

export function putAdminLevelProgression(
  config: LevelProgressionConfig,
): Promise<LevelProgressionConfig> {
  return adminFetchJson('/api/v1/admin/level-progression', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function syncAdminLevelProgression(): Promise<SyncLevelProgressionResponse> {
  return adminFetchJson('/api/v1/admin/level-progression/sync', { method: 'POST' });
}

export function fetchAdminAnalytics(
  days = 14,
  signal?: AbortSignal,
): Promise<AdminAnalyticsResponse> {
  return adminFetchJson(`/api/v1/admin/analytics?days=${encodeURIComponent(String(days))}`, {
    signal,
  });
}

export function fetchAdminLeaderboardRuns(
  params: { readonly game_slug?: string; readonly mode_id?: string; readonly limit?: number },
  signal?: AbortSignal,
): Promise<{ readonly runs: readonly AdminLeaderboardRunRow[] }> {
  const sp = new URLSearchParams();
  if (params.game_slug?.trim()) sp.set('game_slug', params.game_slug.trim());
  if (params.mode_id?.trim()) sp.set('mode_id', params.mode_id.trim());
  if (typeof params.limit === 'number') sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return adminFetchJson(`/api/v1/admin/leaderboards/runs${qs ? `?${qs}` : ''}`, { signal });
}

export function revokeAdminLeaderboardRun(
  runId: string,
): Promise<{ readonly revoked: boolean; readonly run_id: string }> {
  return adminFetchJson(`/api/v1/admin/leaderboards/runs/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
  });
}

export function rebuildAdminLeaderboards(): Promise<LeaderboardRebuildResponse> {
  return adminFetchJson('/api/v1/admin/leaderboards/rebuild', { method: 'POST' });
}

export function fetchAdminDailySchedule(
  signal?: AbortSignal,
): Promise<{ readonly days: readonly AdminDailyScheduleDay[] }> {
  return adminFetchJson('/api/v1/admin/daily', { signal });
}

export function putAdminDailyChallenge(
  date: string,
  body: { readonly game_slug: string; readonly mode_id: string; readonly seed?: string },
): Promise<AdminDailyChallengeRow> {
  return adminFetchJson(`/api/v1/admin/daily/${encodeURIComponent(date)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function fetchAdminMatchmakingQueue(
  signal?: AbortSignal,
): Promise<{ readonly entries: readonly MatchmakingQueueEntry[] }> {
  return adminFetchJson('/api/v1/admin/matchmaking', { signal });
}

export function clearAdminMatchmakingQueue(): Promise<{ readonly cleared: number }> {
  return adminFetchJson('/api/v1/admin/matchmaking', { method: 'DELETE' });
}

export function fetchAdminPromoCodes(
  signal?: AbortSignal,
): Promise<{ readonly codes: readonly PromoCodeRow[] }> {
  return adminFetchJson('/api/v1/admin/promo-codes', { signal });
}

export function createAdminPromoCode(body: {
  readonly code?: string;
  readonly reward_kind: 'xp' | 'streak_freeze' | 'unlock';
  readonly reward_value: string;
  readonly unlock_kind?: 'frame' | 'badge' | 'title';
  readonly max_uses?: number;
  readonly expires_at?: string | null;
  readonly note?: string;
}): Promise<PromoCodeRow> {
  return adminFetchJson('/api/v1/admin/promo-codes', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchAdminPromoCode(
  id: string,
  body: {
    readonly is_active?: boolean;
    readonly max_uses?: number;
    readonly expires_at?: string | null;
  },
): Promise<PromoCodeRow> {
  return adminFetchJson(`/api/v1/admin/promo-codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAdminPromoCode(id: string): Promise<{ readonly deleted: boolean }> {
  return adminFetchJson(`/api/v1/admin/promo-codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function redeemPromoCode(code: string): Promise<RedeemPromoCodeResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/promo-codes/redeem`, {
    method: 'POST',
    headers: adminHeaders(true),
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as { error?: { message?: string } };
      if (payload?.error?.message) {
        message = payload.error.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await response.json()) as RedeemPromoCodeResponse;
}

export function fetchAdminUserDetails(
  userId: string,
  signal?: AbortSignal,
): Promise<AdminUserDetailsResponse> {
  return adminFetchJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/details`, { signal });
}

export function grantAdminUserUnlock(
  userId: string,
  body: { readonly kind: 'frame' | 'badge' | 'title'; readonly item_id: string },
): Promise<UserUnlockRow> {
  return adminFetchJson(`/api/v1/admin/users/${encodeURIComponent(userId)}/unlocks`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function revokeAdminUserUnlock(
  userId: string,
  itemId: string,
): Promise<{ readonly deleted: boolean }> {
  return adminFetchJson(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/unlocks/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
  );
}

export function fetchAdminReports(
  signal?: AbortSignal,
): Promise<{ readonly reports: readonly AdminReportRow[] }> {
  return adminFetchJson('/api/v1/admin/reports', { signal });
}

export function reviewAdminReport(
  reportId: string,
  body: { readonly status: 'resolved' | 'dismissed'; readonly review_note?: string },
): Promise<{ readonly id: string; readonly status: string }> {
  return adminFetchJson(`/api/v1/admin/reports/${encodeURIComponent(reportId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function sendAdminNotification(body: {
  readonly target_user_id: string | null;
  readonly title: string;
  readonly body: string;
}): Promise<{ readonly sent_count: number }> {
  return adminFetchJson('/api/v1/admin/notifications/send', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export type AdminAchievementKind = 'one_shot' | 'tiered' | 'secret';

export interface AdminAchievementLocaleEntry {
  readonly title?: string;
  readonly description?: string;
}

export interface AdminAchievementRow {
  readonly id: string;
  readonly game_slug: string | null;
  readonly kind: AdminAchievementKind;
  readonly tiers_json: unknown;
  readonly xp_reward: number;
  readonly icon: string;
  readonly rule_json: Record<string, unknown>;
  readonly locales_json: Record<string, AdminAchievementLocaleEntry>;
  readonly updated_at: string;
}

export function fetchAdminAchievements(
  signal?: AbortSignal,
): Promise<{ readonly achievements: readonly AdminAchievementRow[] }> {
  return adminFetchJson('/api/v1/admin/achievements', { signal });
}

export function createAdminAchievement(body: {
  readonly id: string;
  readonly game_slug: string | null;
  readonly kind: AdminAchievementKind;
  readonly xp_reward: number;
  readonly icon: string;
  readonly rule_json: Record<string, unknown>;
  readonly tiers_json?: unknown;
  readonly locales_json: Record<string, AdminAchievementLocaleEntry>;
}): Promise<AdminAchievementRow> {
  return adminFetchJson('/api/v1/admin/achievements', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchAdminAchievement(
  id: string,
  body: {
    readonly game_slug?: string | null;
    readonly kind?: AdminAchievementKind;
    readonly xp_reward?: number;
    readonly icon?: string;
    readonly rule_json?: Record<string, unknown>;
    readonly tiers_json?: unknown;
    readonly locales_json?: Record<string, AdminAchievementLocaleEntry>;
  },
): Promise<AdminAchievementRow> {
  return adminFetchJson(`/api/v1/admin/achievements/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAdminAchievement(id: string): Promise<{ readonly deleted: boolean }> {
  return adminFetchJson(`/api/v1/admin/achievements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export interface LevelDistributionPoint {
  readonly level: number;
  readonly users_at_or_above: number;
  readonly percent: number;
}

export interface LevelStatsResponse {
  readonly total_users: number;
  readonly distribution: readonly LevelDistributionPoint[];
}

export async function fetchPublicCosmetics(
  signal?: AbortSignal,
): Promise<{ readonly items: readonly CosmeticItemDto[] }> {
  const response = await fetch(`${API_BASE_URL}/api/v1/cosmetics`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    return { items: [] };
  }
  return (await response.json()) as { readonly items: readonly CosmeticItemDto[] };
}

export async function fetchPublicLevelStats(signal?: AbortSignal): Promise<LevelStatsResponse> {
  const response = await fetch(`${API_BASE_URL}/api/v1/platform/level-stats`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    return { total_users: 0, distribution: [] };
  }
  return (await response.json()) as LevelStatsResponse;
}

export function fetchAdminCosmetics(
  signal?: AbortSignal,
): Promise<{ readonly items: readonly CosmeticItemDto[] }> {
  return adminFetchJson('/api/v1/admin/cosmetics', { signal });
}

export function createAdminCosmetic(body: {
  readonly id: string;
  readonly kind: CosmeticKind;
  readonly rarity: CosmeticRarity;
  readonly name_ru: string;
  readonly name_en: string;
  readonly description_ru: string;
  readonly description_en: string;
  readonly style_json: CosmeticStyleConfig;
  readonly is_default: boolean;
  readonly sort_order: number;
}): Promise<CosmeticItemDto> {
  return adminFetchJson('/api/v1/admin/cosmetics', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchAdminCosmetic(
  id: string,
  body: {
    readonly kind?: CosmeticKind;
    readonly rarity?: CosmeticRarity;
    readonly name_ru?: string;
    readonly name_en?: string;
    readonly description_ru?: string;
    readonly description_en?: string;
    readonly style_json?: CosmeticStyleConfig;
    readonly is_default?: boolean;
    readonly sort_order?: number;
  },
): Promise<CosmeticItemDto> {
  return adminFetchJson(`/api/v1/admin/cosmetics/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAdminCosmetic(id: string): Promise<{ readonly deleted: boolean }> {
  return adminFetchJson(`/api/v1/admin/cosmetics/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
