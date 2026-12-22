import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, ShieldOff, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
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
  const queryClient = useQueryClient();
  const status = useAuthStore((s) => s.status);
  const login = useAuthStore((s) => s.login);
  const isAuthenticated = status === 'authenticated';

  const [usernameInput, setUsernameInput] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const friendsQuery = useQuery({
    queryKey: ['friends-list'],
    queryFn: fetchFriends,
    enabled: isAuthenticated,
  });

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border/70 bg-card/90 p-8 text-center shadow-xs">
        <Users className="mx-auto size-10 text-indigo-500" aria-hidden="true" />
        <h1 className="mt-3 text-xl font-bold text-foreground">
          {isRu ? 'Друзья и соперники' : 'Friends & Rivals'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isRu
            ? 'Войдите в аккаунт, чтобы добавлять друзей, видеть историю встреч и приглашать их в комнаты.'
            : 'Sign in to add friends, track head-to-head results, and invite them to rooms.'}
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

  const handleAddFriend = async (event: FormEvent) => {
    event.preventDefault();
    const target = usernameInput.trim();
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
        setFeedback(
          isRu ? 'Игрок не найден или заявка недоступна' : 'Player not found or unavailable',
        );
      } else {
        setUsernameInput('');
        setFeedback(isRu ? 'Заявка отправлена' : 'Friend request sent');
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const acceptRequest = async (userId: string) => {
    await fetch(`/api/v1/friends/${userId}/accept`, { method: 'POST', headers: getAuthHeaders() });
    await refresh();
  };

  const removeFriend = async (userId: string) => {
    await fetch(`/api/v1/friends/${userId}`, { method: 'DELETE', headers: getAuthHeaders() });
    await refresh();
  };

  const blockUser = async (userId: string) => {
    await fetch(`/api/v1/users/${userId}/block`, { method: 'POST', headers: getAuthHeaders() });
    await refresh();
  };

  const unblockUser = async (userId: string) => {
    await fetch(`/api/v1/users/${userId}/block`, { method: 'DELETE', headers: getAuthHeaders() });
    await refresh();
  };

  const data = friendsQuery.data;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-8">
      <div>
        <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground">
          <Users className="size-6 text-indigo-500" aria-hidden="true" />
          {isRu ? 'Друзья' : 'Friends'}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isRu
            ? 'Добавляйте друзей по имени пользователя и следите за счётом личных встреч.'
            : 'Add friends by username and track your head-to-head match history.'}
        </p>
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
        {feedback ? <p className="w-full text-xs text-muted-foreground">{feedback}</p> : null}
      </form>

      {/* Incoming Requests */}
      {(data?.incoming_requests.length ?? 0) > 0 ? (
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold text-foreground">
            {isRu ? 'Входящие заявки' : 'Incoming requests'}
          </h2>
          <div className="space-y-2">
            {data?.incoming_requests.map((entry) => (
              <div
                key={entry.user_id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {entry.display_name}
                  </div>
                  <div className="text-xs text-muted-foreground">@{entry.username}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void acceptRequest(entry.user_id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <Check className="size-3.5" aria-hidden="true" />
                    {isRu ? 'Принять' : 'Accept'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeFriend(entry.user_id)}
                    aria-label={isRu ? 'Отклонить' : 'Decline'}
                    className="inline-flex size-8 items-center justify-center rounded-xl border border-border/70 bg-background text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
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
        {(data?.friends.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/70 bg-card/50 p-8 text-center text-sm text-muted-foreground">
            {isRu ? 'Список друзей пока пуст.' : 'No friends added yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {data?.friends.map((entry) => (
              <div
                key={entry.user_id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card/90 px-4 py-3 shadow-xs"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {entry.display_name}
                  </div>
                  <div className="text-xs text-muted-foreground">@{entry.username}</div>
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                    H2H: {entry.h2h.wins}W · {entry.h2h.draws}D · {entry.h2h.losses}L
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title={isRu ? 'Удалить из друзей' : 'Remove friend'}
                    onClick={() => void removeFriend(entry.user_id)}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground hover:text-foreground"
                  >
                    <UserMinus className="size-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title={isRu ? 'Заблокировать' : 'Block user'}
                    onClick={() => void blockUser(entry.user_id)}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border/70 bg-background text-muted-foreground hover:text-destructive"
                  >
                    <Ban className="size-3.5" aria-hidden="true" />
                  </button>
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
                  onClick={() => void unblockUser(entry.user_id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-background px-2.5 py-1 font-medium text-foreground hover:bg-muted"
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
