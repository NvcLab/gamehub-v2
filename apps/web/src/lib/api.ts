import {
  type AchievementItemDto,
  type AchievementsListResponse,
  type BootstrapResponse,
  createGameHubApiClient,
  type DailyArchiveChallengeDto,
  type DailyArchiveResponse,
  type DailyChallengeItemDto,
  type DailyStreakSummaryDto,
  type DailyTodayResponse,
  type GamesListResponse,
  getBootstrap,
  getDailyArchive,
  getMe,
  getSeasonLeaderboard,
  type HealthResponse,
  healthCheck,
  listAchievements,
  listGames,
  listNotifications,
  type MarkNotificationsReadRequest,
  type MarkNotificationsReadResponse,
  type MeResponse,
  markNotificationsRead,
  type NotificationItemDto,
  type NotificationKind,
  type NotificationsListResponse,
  patchMeProfile,
  type SeasonLeaderboardEntryDto,
  type SeasonLeaderboardMeDto,
  type SeasonLeaderboardResponse,
} from '@gamehub/api-client';
import type { GameRuns, RunFinishPayload, RunResult, RunStartResult } from '@gamehub/game-sdk';
import { useAuthStore } from '@/stores/auth-store';
import { useLocaleStore } from '@/stores/locale-store';

export type {
  AchievementItemDto,
  AchievementsListResponse,
  DailyArchiveChallengeDto,
  DailyArchiveResponse,
  DailyChallengeItemDto,
  DailyStreakSummaryDto,
  DailyTodayResponse,
  MarkNotificationsReadRequest,
  MarkNotificationsReadResponse,
  NotificationItemDto,
  NotificationKind,
  NotificationsListResponse,
  SeasonLeaderboardEntryDto,
  SeasonLeaderboardMeDto,
  SeasonLeaderboardResponse,
};

export type LeaderboardScope = 'all' | 'friends' | 'around_me';
export type LeaderboardDevice = 'all' | 'desktop' | 'mobile';
export type LeaderboardPeriod = 'all_time' | 'weekly' | 'daily';

export interface LeaderboardEntry {
  readonly rank: number;
  readonly user_id: string;
  readonly username: string;
  readonly display_name: string;
  readonly avatar_url?: string | null;
  readonly score: number;
  readonly formatted_score?: string | null;
  readonly rating?: number | null;
  readonly rating_rd?: number | null;
  readonly device?: 'desktop' | 'mobile' | null;
  readonly run_id?: string | null;
  readonly achieved_at?: string | null;
  readonly is_current_user?: boolean;
}

export interface LeaderboardResponse {
  readonly slug: string;
  readonly mode: string;
  readonly scope: LeaderboardScope;
  readonly device: LeaderboardDevice;
  readonly period: LeaderboardPeriod;
  readonly total_players: number;
  readonly current_user_rank?: number | null;
  readonly entries: readonly LeaderboardEntry[];
}

export interface LeaderboardQueryParams {
  readonly scope: LeaderboardScope;
  readonly device: LeaderboardDevice;
  readonly period: LeaderboardPeriod;
  readonly limit?: number;
}

export interface ChallengeRunInfo {
  readonly runId: string;
  readonly seed: string;
  readonly targetScore: number;
  readonly challengerName: string;
  readonly modeId?: string;
}

export interface RecentRunItem {
  readonly runId: string;
  readonly modeId: string;
  readonly score: number;
  readonly formattedScore?: string;
  readonly durationMs?: number;
  readonly achievedAt: string;
  readonly rank?: number | null;
  readonly isNewBest?: boolean;
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export const apiClient = createGameHubApiClient({
  baseUrl: API_BASE_URL,
  getAccessToken: () => useAuthStore.getState().accessToken,
});

function buildApiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchWithAuthRetry(
  url: string,
  init: RequestInit,
  getToken: () => string | null,
): Promise<Response> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(url, { ...init, headers });
  if (response.status !== 401) {
    return response;
  }
  const refreshed = await useAuthStore
    .getState()
    .refreshSession()
    .catch(() => null);
  if (!refreshed) {
    return response;
  }
  const retryHeaders = new Headers(init.headers);
  retryHeaders.set('Authorization', `Bearer ${refreshed}`);
  return fetch(url, { ...init, headers: retryHeaders });
}

function formatAchievementFallbackTitle(id: string): string {
  return id
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function buildAuthHeaders(accessTokenOverride?: string | null): Record<string, string> {
  const token = accessTokenOverride ?? useAuthStore.getState().accessToken;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function clearAllNotifications(): Promise<{
  readonly deleted: number;
  readonly unread_count: number;
}> {
  const response = await fetch(buildApiUrl('/api/v1/notifications'), {
    method: 'DELETE',
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(),
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to clear notifications (${response.status})`);
  }
  return (await response.json()) as {
    readonly deleted: number;
    readonly unread_count: number;
  };
}

export async function deleteNotificationById(id: string): Promise<{
  readonly deleted: number;
  readonly unread_count: number;
}> {
  const response = await fetch(buildApiUrl(`/api/v1/notifications/${encodeURIComponent(id)}`), {
    method: 'DELETE',
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(),
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to delete notification (${response.status})`);
  }
  return (await response.json()) as {
    readonly deleted: number;
    readonly unread_count: number;
  };
}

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

export async function patchMeProfilePreferences(
  patch: Record<string, unknown>,
  signal?: AbortSignal,
  accessTokenOverride?: string | null,
): Promise<MeResponse> {
  const token = accessTokenOverride ?? useAuthStore.getState().accessToken;
  if (!token) {
    throw new Error('Not authenticated');
  }

  const response = await patchMeProfile({
    client: apiClient,
    signal,
    body: patch,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Failed to sync profile preferences');
}

export async function fetchLeaderboard(
  slug: string,
  mode: string,
  params: LeaderboardQueryParams,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const query = new URLSearchParams({
    scope: params.scope,
    device: params.device,
    period: params.period,
    limit: String(params.limit ?? 50),
  });

  const response = await fetch(
    buildApiUrl(
      `/api/v1/leaderboards/${encodeURIComponent(slug)}/${encodeURIComponent(mode)}?${query.toString()}`,
    ),
    {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
        ...buildAuthHeaders(),
      },
    },
  );

  if (!response.ok) {
    throw new Error(`Leaderboard unavailable (${response.status})`);
  }

  const body = (await response.json()) as Partial<LeaderboardResponse> & {
    readonly game_slug?: string;
    readonly mode_id?: string;
    readonly me?: {
      readonly rank?: number;
      readonly total_players?: number;
      readonly score?: number;
    } | null;
    readonly entries?: ReadonlyArray<LeaderboardEntry & { readonly is_me?: boolean }>;
  };
  return {
    slug: body.game_slug ?? body.slug ?? slug,
    mode: body.mode_id ?? body.mode ?? mode,
    scope: body.scope ?? params.scope,
    device: body.device ?? params.device,
    period: body.period ?? params.period,
    total_players: typeof body.total_players === 'number' ? body.total_players : 0,
    current_user_rank: body.me?.rank ?? body.current_user_rank ?? null,
    entries: Array.isArray(body.entries)
      ? body.entries.map((entry) => ({
          ...entry,
          is_current_user: entry.is_me ?? entry.is_current_user ?? false,
        }))
      : [],
  };
}

export async function fetchChallengeRun(
  runId: string,
  signal?: AbortSignal,
): Promise<ChallengeRunInfo | null> {
  const response = await fetch(buildApiUrl(`/api/v1/runs/${encodeURIComponent(runId)}`), {
    method: 'GET',
    signal,
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(),
    },
  });

  if (!response.ok) {
    return null;
  }

  const body = (await response.json()) as {
    readonly id?: string;
    readonly run_id?: string;
    readonly seed?: string;
    readonly score?: number;
    readonly mode_id?: string;
    readonly username?: string;
    readonly display_name?: string;
  };

  return {
    runId: body.run_id ?? body.id ?? runId,
    seed: body.seed ?? runId,
    targetScore: typeof body.score === 'number' ? body.score : 0,
    challengerName: body.display_name ?? body.username ?? 'Challenger',
    modeId: body.mode_id,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

export function createAuthenticatedRunsAdapter(
  slug: string,
  options: {
    readonly defaultModeId: string;
    readonly challengeRunId?: string | null;
    readonly isDaily?: boolean;
    readonly deviceType?: 'desktop' | 'mobile';
    readonly getAccessToken?: () => string | null;
  },
): GameRuns {
  const getToken = options.getAccessToken ?? (() => useAuthStore.getState().accessToken);

  return {
    async start(modeId?: string): Promise<RunStartResult> {
      const token = getToken();
      if (!token) {
        return {
          runToken: null,
          seed: options.challengeRunId ?? `${Date.now().toString(16)}`,
        };
      }

      const validChallengeRunId =
        options.challengeRunId && UUID_RE.test(options.challengeRunId)
          ? options.challengeRunId
          : undefined;

      const response = await fetchWithAuthRetry(
        buildApiUrl('/api/v1/runs/start'),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            game_slug: slug,
            mode_id: modeId ?? options.defaultModeId,
            device_type: options.deviceType,
            is_daily: options.isDaily ?? false,
            challenge_run_id: validChallengeRunId,
          }),
        },
        getToken,
      );

      if (!response.ok) {
        throw new Error(`Failed to start run (${response.status})`);
      }

      const body = (await response.json()) as {
        readonly run_token?: string | null;
        readonly seed?: string;
      };
      return {
        runToken: body.run_token ?? null,
        seed: body.seed ?? `${Date.now().toString(16)}`,
      };
    },

    async finish(payload: RunFinishPayload): Promise<RunResult | null> {
      const token = getToken();
      if (!token || !payload.runToken) {
        return null;
      }

      const response = await fetchWithAuthRetry(
        buildApiUrl('/api/v1/runs/submit'),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            run_token: payload.runToken,
            mode_id: payload.modeId ?? options.defaultModeId,
            score: payload.score,
            duration_ms: payload.durationMs,
            metadata: payload.metadata ?? {},
            replay_blob: payload.replay ? bytesToBase64(payload.replay) : undefined,
          }),
        },
        getToken,
      );

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        console.warn(
          `[GameHub] Failed to submit run (${response.status}):`,
          errorText.slice(0, 300),
        );
        return null;
      }

      interface RawUnlockedAchievement {
        readonly id?: string;
        readonly achievement_id?: string;
        readonly title?: string;
        readonly tier?: number;
        readonly xpReward?: number;
        readonly xp_reward?: number;
        readonly icon?: string;
        readonly locales?: Record<
          string,
          { readonly title?: string; readonly description?: string }
        >;
      }

      const body = (await response.json()) as {
        readonly run_id: string;
        readonly score: number;
        readonly is_new_best?: boolean;
        readonly rank?: number | null;
        readonly total_players?: number | null;
        readonly xp_gained?: number;
        readonly anticheat_status?: 'verified' | 'flagged' | 'rejected';
        readonly unlocked_achievements?: readonly RawUnlockedAchievement[];
      };

      const locale = useLocaleStore.getState().locale;
      const unlockedAchievements = (body.unlocked_achievements ?? []).map((raw) => {
        const id = raw.id ?? raw.achievement_id ?? 'achievement';
        return {
          id,
          title:
            raw.locales?.[locale]?.title ??
            raw.locales?.en?.title ??
            raw.title ??
            formatAchievementFallbackTitle(id),
          tier: typeof raw.tier === 'number' ? raw.tier : 1,
          xpReward: raw.xpReward ?? raw.xp_reward ?? 0,
          icon: raw.icon ?? 'trophy',
        };
      });

      return {
        runId: body.run_id,
        score: body.score,
        isNewBest: body.is_new_best ?? false,
        rank: body.rank ?? null,
        totalPlayers: body.total_players ?? null,
        xpGained: body.xp_gained ?? 0,
        anticheatStatus: body.anticheat_status ?? 'verified',
        unlockedAchievements,
      };
    },
  };
}

export async function recordGamePlaytime(
  slug: string,
  deltaSec: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const token = useAuthStore.getState().accessToken;
  const clamped = Math.min(60, Math.max(1, Math.floor(deltaSec)));
  if (!token || clamped <= 0) {
    return false;
  }

  try {
    const response = await fetch(
      buildApiUrl(`/api/v1/games/${encodeURIComponent(slug)}/playtime`),
      {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ delta_sec: clamped }),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

export async function fetchDailyToday(signal?: AbortSignal): Promise<DailyTodayResponse> {
  const response = await fetchWithAuthRetry(
    buildApiUrl('/api/v1/daily/today'),
    {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json' },
    },
    () => useAuthStore.getState().accessToken,
  );

  if (response.ok) {
    return (await response.json()) as DailyTodayResponse;
  }

  throw new Error('Daily endpoint unavailable');
}

export async function fetchDailyArchive(
  date: string,
  signal?: AbortSignal,
): Promise<DailyArchiveResponse> {
  const response = await getDailyArchive({
    client: apiClient,
    path: { date },
    signal,
    headers: buildAuthHeaders(),
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Daily archive unavailable');
}

export async function fetchAchievements(
  options?: { readonly gameSlug?: string },
  signal?: AbortSignal,
): Promise<AchievementsListResponse> {
  const response = await listAchievements({
    client: apiClient,
    query: options?.gameSlug ? { game_slug: options.gameSlug } : undefined,
    signal,
    headers: buildAuthHeaders(),
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Achievements endpoint unavailable');
}

export async function fetchNotifications(
  options?: { readonly limit?: number; readonly unreadOnly?: boolean },
  signal?: AbortSignal,
): Promise<NotificationsListResponse> {
  const response = await listNotifications({
    client: apiClient,
    query: {
      limit: options?.limit,
      unread_only: options?.unreadOnly,
    },
    signal,
    headers: buildAuthHeaders(),
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Notifications endpoint unavailable');
}

export async function markNotificationsAsRead(
  body: MarkNotificationsReadRequest,
  signal?: AbortSignal,
): Promise<MarkNotificationsReadResponse> {
  const response = await markNotificationsRead({
    client: apiClient,
    body,
    signal,
    headers: buildAuthHeaders(),
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Failed to mark notifications as read');
}

export type ReplayFetchErrorCode = 'daily_locked' | 'not_found' | 'network';

export class ReplayFetchError extends Error {
  public readonly code: ReplayFetchErrorCode;
  public readonly status: number;
  public readonly availableAt: string | null;

  constructor(
    code: ReplayFetchErrorCode,
    status: number,
    message: string,
    availableAt: string | null = null,
  ) {
    super(message);
    this.name = 'ReplayFetchError';
    this.code = code;
    this.status = status;
    this.availableAt = availableAt;
  }
}

export async function fetchRunReplay(runId: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(buildApiUrl(`/api/v1/runs/${encodeURIComponent(runId)}/replay`), {
    method: 'GET',
    signal,
    headers: {
      Accept: 'application/octet-stream, application/json',
      ...buildAuthHeaders(),
    },
  });

  if (!response.ok) {
    let availableAt: string | null = null;
    let message = `Replay unavailable (${response.status})`;
    try {
      const body = (await response.json()) as {
        readonly error?: {
          readonly message?: string;
          readonly details?: { readonly available_at?: string };
        };
      };
      if (typeof body.error?.message === 'string' && body.error.message.length > 0) {
        message = body.error.message;
      }
      if (typeof body.error?.details?.available_at === 'string') {
        availableAt = body.error.details.available_at;
      }
    } catch {
      // Response body may not be JSON; keep default message.
    }

    if (response.status === 403) {
      throw new ReplayFetchError('daily_locked', response.status, message, availableAt);
    }
    if (response.status === 404) {
      throw new ReplayFetchError('not_found', response.status, message);
    }
    throw new ReplayFetchError('network', response.status, message);
  }

  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function fetchSeasonLeaderboard(
  options?: { readonly limit?: number; readonly season?: number },
  signal?: AbortSignal,
): Promise<SeasonLeaderboardResponse> {
  const response = await getSeasonLeaderboard({
    client: apiClient,
    query: {
      limit: options?.limit,
      season: options?.season,
    },
    signal,
    headers: buildAuthHeaders(),
  });

  if (response.data) {
    return response.data;
  }

  throw new Error('Season leaderboard unavailable');
}

export interface PublicUserProfileResponse {
  readonly id?: string;
  readonly username: string;
  readonly display_name: string;
  readonly avatar_url?: string | null;
  readonly level?: number;
  readonly xp?: number;
  readonly daily_streak?: number;
  readonly profile_json?: Record<string, unknown> | null;
  readonly created_at?: string;
}

export async function fetchPublicUserProfile(
  username: string,
  signal?: AbortSignal,
): Promise<PublicUserProfileResponse | null> {
  const response = await fetch(buildApiUrl(`/api/v1/users/${encodeURIComponent(username)}`), {
    method: 'GET',
    signal,
    headers: {
      Accept: 'application/json',
      ...buildAuthHeaders(),
    },
  });

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Public profile request failed (${response.status})`);
  }
  return (await response.json()) as PublicUserProfileResponse;
}
