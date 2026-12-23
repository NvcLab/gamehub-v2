import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  Ban,
  Check,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldOff,
  Swords,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { createPvpRoom } from '@/features/lobby/lobby-api';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';

interface H2hRecord {
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
}

interface FriendEntry {
  readonly user_id: string;
  readonly username: string;
  readonly display_name: string;
  readonly avatar_url: string | null;
  readonly status: 'pending' | 'accepted' | 'blocked';
  readonly since: string;
  readonly h2h: H2hRecord;
}

interface FriendsListResponse {
  readonly friends: readonly FriendEntry[];
  readonly incoming_requests: readonly FriendEntry[];
  readonly outgoing_requests: readonly FriendEntry[];
  readonly blocked: readonly FriendEntry[];
}

function getAuthHeaders(): HeadersInit {
  const token = useAuthStore.getState().accessToken;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchFriends(): Promise<FriendsListResponse> {
  const res = await fetch('/api/v1/friends', { headers: getAuthHeaders() });
  if (!res.ok) {
    throw new Error(`Failed to load friends (${res.status})`);
  }
  return (await res.json()) as FriendsListResponse;
}

export function FriendsPage() {
  const { locale } = useI18n();
  const isRu = locale === 'ru';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useAuthStore((s) => s.status);
  const login = useAuthStore((s) => s.login);
  const isAuthenticated = status === 'authenticated';
  const isInitializing = status === 'initializing' || status === 'authenticating';

  const [usernameInput, setUsernameInput] = useState('');
  const [feedback, setFeedback] = useState<{
    readonly kind: 'info' | 'error';
    readonly text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [inviteGame, setInviteGame] = useState('battleship');

  const friendsQuery = useQuery({
    queryKey: ['friends-list'],
    queryFn: fetchFriends,
    enabled: isAuthenticated,
  });

  if (isInitializing) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border/70 bg-card/80 p-8 text-center text-sm text-muted-foreground">
        {isRu ? 'Загрузка профиля...' : 'Loading session...'}
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border/70 bg-card/90 p-8 text-center shadow-xs">
        <Users className="mx-auto size-10 text-indigo-500" aria-hidden="true" />
        <h1 className="mt-3 text-xl font-bold text-foreground">
          {isRu ? 'Друзья и соперники' : 'Friends & Rivals'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isRu
            ? 'Войдите в аккаунт, чтобы добавлять друзей, просматривать их профили, видеть счёт встреч и приглашать в игры.'
            : 'Sign in to add friends, view their profiles, track head-to-head results, and invite them to games.'}
        </p>
        <button
          type="button"
          onClick={() => void login('/friends')}
          className="mt-5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          {isRu ? 'Войти' : 'Sign in'}
        </button>
      </div>
    );
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['friends-list'] });

  const runAction = async (
    url: string,
    method: 'POST' | 'DELETE',
    errorText: string,
    successText?: string,
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(url, { method, headers: getAuthHeaders() });
      if (!res.ok) {
        setFeedback({ kind: 'error', text: errorText });
        return;
      }
      if (successText) {
        setFeedback({ kind: 'info', text: successText });
      }
      await refresh();
    } catch {
      setFeedback({ kind: 'error', text: errorText });
    } finally {
      setBusy(false);
    }
  };

  const handleAddFriend = async (event: FormEvent) => {
    event.preventDefault();
    const target = usernameInput.trim().replace(/^@/, '');
    if (!target) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/friends/request', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ username: target }),
      });
      if (!res.ok) {
        setFeedback({
          kind: 'error',
          text: isRu ? 'Игрок не найден или заявка недоступна' : 'Player not found or unavailable',
        });
      } else {
        setUsernameInput('');
        setFeedback({
          kind: 'info',
          text: isRu ? 'Заявка отправлена' : 'Friend request sent',
        });
        await refresh();
      }
    } catch {
      setFeedback({
        kind: 'error',
        text: isRu ? 'Ошибка сети при отправке заявки' : 'Network error sending request',
      });
    } finally {
      setBusy(false);
    }
  };

  const INVITE_GAMES = [
    { slug: 'battleship', mode: 'classic', ru: 'Морской бой', en: 'Battleship' },
    { slug: 'durak', mode: 'podkidnoy', ru: 'Дурак', en: 'Durak' },
    { slug: 'snake-duel', mode: 'classic', ru: 'Змейка Дуэль', en: 'Snake Duel' },
    { slug: 'bunker', mode: 'random', ru: 'Бункер', en: 'Bunker' },
    { slug: 'mafia', mode: 'classic', ru: 'Мафия', en: 'Mafia' },
    { slug: 'spy', mode: 'mixed', ru: 'Шпион', en: 'Spy' },
    { slug: 'crocodile', mode: 'mixed', ru: 'Крокодил', en: 'Crocodile' },
    { slug: 'tic-tac-toe', mode: 'classic_3x3', ru: 'Крестики-нолики', en: 'Tic-Tac-Toe' },
  ] as const;

  const handleInviteToGame = async (entry: FriendEntry) => {
    setInvitingId(entry.user_id);
    setFeedback(null);
    const chosen = INVITE_GAMES.find((g) => g.slug === inviteGame) ?? INVITE_GAMES[0];
    try {
      const created = await createPvpRoom({
        game_slug: chosen.slug,
        mode_id: chosen.mode,
        is_public: false,
        is_ranked:
          chosen.slug === 'battleship' ||
          chosen.slug === 'snake-duel' ||
          chosen.slug === 'tic-tac-toe',
      });
      await fetch(`/api/v1/friends/${entry.user_id}/invite`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          room_code: created.room.code,
          game_slug: chosen.slug,
        }),
      }).catch(() => {
        // Best-effort invite notification; room link is still valid.
      });
      void navigate({ to: '/join/$code', params: { code: created.room.code } });
    } catch {
      setFeedback({
        kind: 'error',
        text: isRu ? 'Не удалось создать комнату для приглашения' : 'Could not create invite room',
      });
    } finally {
      setInvitingId(null);
    }
  };

  const data = friendsQuery.data;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-indigo-500/8 p-5 shadow-xs">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground">
            <Users className="size-6 text-indigo-500" aria-hidden="true" />
            {isRu ? 'Друзья' : 'Friends'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isRu
              ? 'Добавляйте друзей по имени пользователя, открывайте профили и приглашайте в любую онлайн-игру.'
              : 'Add friends by username, inspect profiles, and invite them to any online game.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={isRu ? 'Игра для приглашения' : 'Game for invites'}
            value={inviteGame}
            onChange={(e) => setInviteGame(e.target.value)}
            className="h-8 rounded-xl border border-border/70 bg-card px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            {INVITE_GAMES.map((g) => (
              <option key={g.slug} value={g.slug}>
                {isRu ? `Приглашать в: ${g.ru}` : `Invite to: ${g.en}`}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void friendsQuery.refetch()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/70 bg-card px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {isRu ? 'Обновить' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Add Friend Form */}
      <form
        onSubmit={handleAddFriend}
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-card/90 p-4 shadow-xs"
      >
        <input
          type="text"
          value={usernameInput}
          onChange={(e) => setUsernameInput(e.target.value)}
          placeholder={isRu ? 'Имя пользователя (например, alex)' : 'Username (e.g. alex)'}
          className="min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        />
        <button
          type="submit"
          disabled={busy || !usernameInput.trim()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
        >
          <UserPlus className="size-4" aria-hidden="true" />
          {isRu ? 'Добавить' : 'Add friend'}
        </button>
        {feedback ? (
          <p
            className={`w-full text-xs ${
              feedback.kind === 'error'
                ? 'text-destructive'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {feedback.text}
          </p>
        ) : null}
      </form>

      {friendsQuery.isError ? (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
          <p>{isRu ? 'Не удалось загрузить список друзей.' : 'Could not load friends list.'}</p>
          <button
            type="button"
            onClick={() => void friendsQuery.refetch()}
            className="mt-3 rounded-xl border border-destructive/40 bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
          >
            {isRu ? 'Повторить' : 'Retry'}
          </button>
        </div>
      ) : null}

      {/* Incoming Requests */}
      {(data?.incoming_requests.length ?? 0) > 0 ? (
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold text-foreground">
            {isRu ? 'Входящие заявки' : 'Incoming requests'} ({data?.incoming_requests.length})
          </h2>
          <div className="space-y-2">
            {data?.incoming_requests.map((entry) => (
              <div
                key={entry.user_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 px-4 py-3"
              >
                <div className="min-w-0">
                  <Link
                    to="/u/$username"
                    params={{ username: entry.username }}
                    className="truncate text-sm font-semibold text-foreground hover:underline"
                  >
                    {entry.display_name}
                  </Link>
                  <div className="text-xs text-muted-foreground">@{entry.username}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        `/api/v1/friends/${entry.user_id}/accept`,
                        'POST',
                        isRu ? 'Не удалось принять заявку' : 'Failed to accept request',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Check className="size-3.5" aria-hidden="true" />
                    {isRu ? 'Принять' : 'Accept'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        `/api/v1/friends/${entry.user_id}`,
                        'DELETE',
                        isRu ? 'Не удалось отклонить заявку' : 'Failed to decline request',
                      )
                    }
                    aria-label={isRu ? 'Отклонить' : 'Decline'}
                    className="inline-flex size-8 items-center justify-center rounded-xl border border-border/70 bg-background text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Outgoing Requests */}
      {(data?.outgoing_requests.length ?? 0) > 0 ? (
        <section className="space-y-2.5">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-muted-foreground">
            <Clock className="size-3.5" aria-hidden="true" />
            {isRu ? 'Исходящие заявки' : 'Sent requests'} ({data?.outgoing_requests.length})
          </h2>
          <div className="space-y-2">
            {data?.outgoing_requests.map((entry) => (
              <div
                key={entry.user_id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card/70 px-4 py-2.5"
              >
                <div className="min-w-0">
                  <Link
                    to="/u/$username"
                    params={{ username: entry.username }}
                    className="truncate text-sm font-medium text-foreground hover:underline"
                  >
                    {entry.display_name}
                  </Link>
                  <div className="text-xs text-muted-foreground">@{entry.username}</div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      `/api/v1/friends/${entry.user_id}`,
                      'DELETE',
                      isRu ? 'Не удалось отменить заявку' : 'Failed to cancel request',
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  {isRu ? 'Отменить' : 'Cancel'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Accepted Friends */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-foreground">
          {isRu ? 'Список друзей' : 'Your friends'} ({data?.friends.length ?? 0})
        </h2>
        {friendsQuery.isLoading ? (
          <div className="rounded-2xl border border-border/70 bg-card/50 p-8 text-center text-sm text-muted-foreground">
            {isRu ? 'Загрузка списка друзей...' : 'Loading friends...'}
          </div>
        ) : (data?.friends.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/70 bg-card/50 p-8 text-center text-sm text-muted-foreground">
            {isRu ? 'Список друзей пока пуст.' : 'No friends added yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {data?.friends.map((entry) => (
              <div
                key={entry.user_id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border/70 bg-card/90 p-4 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      to="/u/$username"
                      params={{ username: entry.username }}
                      className="truncate text-sm font-semibold text-foreground hover:underline"
                    >
                      {entry.display_name}
                    </Link>
                    <div className="text-xs text-muted-foreground">@{entry.username}</div>
                    <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                      {isRu
                        ? `Личные встречи: ${entry.h2h.wins}В · ${entry.h2h.draws}Н · ${entry.h2h.losses}П`
                        : `H2H: ${entry.h2h.wins}W · ${entry.h2h.draws}D · ${entry.h2h.losses}L`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={isRu ? 'Удалить из друзей' : 'Remove friend'}
                      title={isRu ? 'Удалить из друзей' : 'Remove friend'}
                      onClick={() =>
                        void runAction(
                          `/api/v1/friends/${entry.user_id}`,
                          'DELETE',
                          isRu ? 'Не удалось удалить друга' : 'Failed to remove friend',
                        )
                      }
                      className="inline-flex size-8 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      <UserMinus className="size-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={isRu ? 'Заблокировать' : 'Block user'}
                      title={isRu ? 'Заблокировать' : 'Block user'}
                      onClick={() =>
                        void runAction(
                          `/api/v1/users/${entry.user_id}/block`,
                          'POST',
                          isRu ? 'Не удалось заблокировать' : 'Failed to block user',
                        )
                      }
                      className="inline-flex size-8 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground hover:text-destructive disabled:opacity-50"
                    >
                      <Ban className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={invitingId === entry.user_id}
                    onClick={() => void handleInviteToGame(entry)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Swords className="size-3.5" aria-hidden="true" />
                    {invitingId === entry.user_id
                      ? isRu
                        ? 'Создаём...'
                        : 'Creating...'
                      : isRu
                        ? 'Пригласить в игру'
                        : 'Invite to game'}
                  </button>
                  <Link
                    to="/u/$username"
                    params={{ username: entry.username }}
                    className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    {isRu ? 'Профиль' : 'Profile'}
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Blocked Users */}
      {(data?.blocked.length ?? 0) > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">
            {isRu ? 'Заблокированные' : 'Blocked'}
          </h2>
          <div className="space-y-1.5">
            {data?.blocked.map((entry) => (
              <div
                key={entry.user_id}
                className="flex items-center justify-between rounded-xl border border-border/60 bg-card/60 px-3.5 py-2 text-xs"
              >
                <span className="text-muted-foreground">@{entry.username}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      `/api/v1/users/${entry.user_id}/block`,
                      'DELETE',
                      isRu ? 'Не удалось разблокировать' : 'Failed to unblock user',
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-background px-2.5 py-1 font-medium text-foreground hover:bg-muted disabled:opacity-50"
                >
                  <ShieldOff className="size-3" aria-hidden="true" />
                  {isRu ? 'Разблокировать' : 'Unblock'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
