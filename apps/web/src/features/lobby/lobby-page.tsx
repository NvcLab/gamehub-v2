import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Globe, Lock, Plus, RefreshCw, Swords, Users, Zap } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import {
  createPvpRoom,
  fetchMatchmakingQueueCounts,
  fetchMatchmakingStatus,
  fetchPublicRooms,
  getOrCreateGuestMatchmakingId,
  joinQuickMatch,
  leaveQuickMatch,
  type RoomSummaryDto,
} from './lobby-api';

const TTT_MODES = [
  { id: 'classic_3x3', labelEn: '3×3 (3 in a row)', labelRu: '3×3 (3 в ряд)' },
  { id: 'medium_9x9', labelEn: '9×9 (4 in a row)', labelRu: '9×9 (4 в ряд)' },
  { id: 'gomoku_15x15', labelEn: '15×15 (5 in a row)', labelRu: '15×15 (5 в ряд)' },
] as const;

function resolveGuestMmId(): string | undefined {
  return useAuthStore.getState().accessToken ? undefined : getOrCreateGuestMatchmakingId();
}

export function LobbyPage() {
  const { locale } = useI18n();
  const isRu = locale === 'ru';
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedMode, setSelectedMode] = useState<string>('classic_3x3');
  const [isPublic, setIsPublic] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const searchingRef = useRef(false);
  searchingRef.current = searching;

  useEffect(() => {
    if (!searching) return;
    let active = true;
    const poll = async () => {
      try {
        const status = await fetchMatchmakingStatus(resolveGuestMmId());
        if (!active) return;
        if (status.status === 'matched') {
          setSearching(false);
          void navigate({ to: '/join/$code', params: { code: status.room_code } });
        }
      } catch {
        // Keep polling on transient errors.
      }
    };
    const timer = window.setInterval(() => void poll(), 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [searching, navigate]);

  useEffect(() => {
    return () => {
      if (searchingRef.current) {
        void leaveQuickMatch(resolveGuestMmId());
      }
    };
  }, []);

  const roomsQuery = useQuery({
    queryKey: ['pvp-public-rooms'],
    queryFn: () => fetchPublicRooms(),
    refetchInterval: 5000,
  });

  const queueCountsQuery = useQuery({
    queryKey: ['pvp-matchmaking-queue-counts'],
    queryFn: () => fetchMatchmakingQueueCounts(),
    refetchInterval: 5000,
  });

  const inSelectedModeQueue =
    queueCountsQuery.data?.queues.find(
      (q) => q.game_slug === 'tic-tac-toe' && q.mode_id === selectedMode,
    )?.count ?? 0;
  const totalInQueue = queueCountsQuery.data?.total ?? 0;

  const handleCreateRoom = async () => {
    setErrorMsg(null);
    setCreating(true);
    try {
      const res = await createPvpRoom({
        game_slug: 'tic-tac-toe',
        mode_id: selectedMode,
        is_public: isPublic,
        is_ranked: true,
      });
      await queryClient.invalidateQueries({ queryKey: ['pvp-public-rooms'] });
      void navigate({ to: '/join/$code', params: { code: res.room.code } });
    } catch {
      setErrorMsg(isRu ? 'Не удалось создать комнату' : 'Could not create room');
    } finally {
      setCreating(false);
    }
  };

  const handleQuickMatch = async () => {
    setErrorMsg(null);
    const guestId = resolveGuestMmId();
    if (searching) {
      setSearching(false);
      await leaveQuickMatch(guestId);
      return;
    }
    setSearching(true);
    try {
      const outcome = await joinQuickMatch({
        game_slug: 'tic-tac-toe',
        mode_id: selectedMode,
        guest_session_id: guestId,
      });
      if (outcome.status === 'matched') {
        setSearching(false);
        void navigate({ to: '/join/$code', params: { code: outcome.room_code } });
      }
    } catch {
      setSearching(false);
      setErrorMsg(isRu ? 'Ошибка поиска соперника' : 'Quick match failed');
    }
  };

  const handleJoinByCode = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (cleaned.length < 4) return;
    void navigate({ to: '/join/$code', params: { code: cleaned } });
  };

  const modeLabel = (modeId: string) => {
    const found = TTT_MODES.find((m) => m.id === modeId);
    if (!found) return modeId;
    return isRu ? found.labelRu : found.labelEn;
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground">
            <Swords className="size-6 text-indigo-500" aria-hidden="true" />
            {isRu ? 'Онлайн-комнаты' : 'Online Rooms'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isRu
              ? 'Создайте комнату для игры с другом, войдите по коду или найдите соперника.'
              : 'Create a room to play with a friend, join by code, or find an opponent.'}
          </p>
        </div>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      {/* Create Room & Join by Code */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card/90 p-5 shadow-xs">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-foreground">
              {isRu ? 'Создать комнату' : 'Create a room'}
            </h2>

            <div className="flex flex-wrap gap-1.5">
              {TTT_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setSelectedMode(mode.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    selectedMode === mode.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-muted/60 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {isRu ? mode.labelRu : mode.labelEn}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPublic(true)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  isPublic
                    ? 'border-indigo-500/60 bg-indigo-500/10 text-foreground'
                    : 'border-border/70 bg-background text-muted-foreground'
                }`}
              >
                <Globe className="size-3.5" aria-hidden="true" />
                {isRu ? 'Открытая' : 'Public'}
              </button>
              <button
                type="button"
                onClick={() => setIsPublic(false)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  !isPublic
                    ? 'border-indigo-500/60 bg-indigo-500/10 text-foreground'
                    : 'border-border/70 bg-background text-muted-foreground'
                }`}
              >
                <Lock className="size-3.5" aria-hidden="true" />
                {isRu ? 'По коду' : 'Private'}
              </button>
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateRoom()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-indigo-500 disabled:opacity-60 sm:px-4 sm:text-sm"
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{isRu ? 'Создать комнату' : 'Create room'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleQuickMatch()}
                className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
                  searching
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-border/70 bg-background text-foreground hover:bg-muted'
                }`}
              >
                <Zap className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {searching
                    ? isRu
                      ? 'Поиск...'
                      : 'Searching...'
                    : isRu
                      ? 'Быстрый матч'
                      : 'Quick Match'}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-xs text-muted-foreground">
              <span>
                {isRu
                  ? 'Быстрый матч автоматически подбирает случайного соперника онлайн без кода.'
                  : 'Quick Match pairs you with a random online opponent automatically.'}
              </span>
              <span
                data-testid="quick-match-queue-count"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-0.5 font-mono text-[11px] font-semibold text-foreground"
              >
                <span
                  className={`size-2 rounded-full ${
                    inSelectedModeQueue > 0
                      ? 'bg-emerald-500 animate-pulse'
                      : 'bg-muted-foreground/40'
                  }`}
                  aria-hidden="true"
                />
                {isRu
                  ? `В поиске: ${inSelectedModeQueue}${totalInQueue > inSelectedModeQueue ? ` (всего ${totalInQueue})` : ''}`
                  : `In queue: ${inSelectedModeQueue}${totalInQueue > inSelectedModeQueue ? ` (${totalInQueue} total)` : ''}`}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card/90 p-5 shadow-xs">
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-foreground">
              {isRu ? 'Войти по коду' : 'Join by code'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isRu
                ? 'Введите 6-значный код комнаты от друга или перейдите по короткой ссылке.'
                : 'Enter a 6-character room code shared by a friend.'}
            </p>
          </div>

          <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
            <input
              type="text"
              value={joinCode}
              maxLength={8}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="A7K9P2"
              className="min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3.5 py-2.5 font-mono text-sm font-semibold uppercase tracking-widest text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
            />
            <button
              type="submit"
              disabled={joinCode.trim().length < 4}
              className="inline-flex items-center gap-1.5 rounded-xl bg-foreground px-4 py-2.5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {isRu ? 'Войти' : 'Join'}
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </form>
        </div>
      </div>

      {/* Public Lobbies List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">
            {isRu ? 'Открытые комнаты' : 'Open lobbies'}
          </h2>
          <button
            type="button"
            onClick={() => void roomsQuery.refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            {isRu ? 'Обновить' : 'Refresh'}
          </button>
        </div>

        {roomsQuery.isLoading ? (
          <div className="rounded-2xl border border-border/70 bg-card/60 p-8 text-center text-sm text-muted-foreground">
            {isRu ? 'Загрузка комнат...' : 'Loading rooms...'}
          </div>
        ) : roomsQuery.isError ? (
          <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-center text-sm text-destructive">
            {isRu
              ? 'Не удалось загрузить список комнат. Попробуйте обновить.'
              : 'Could not load open rooms. Please refresh.'}
          </div>
        ) : (roomsQuery.data?.length ?? 0) === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/70 bg-card/50 p-8 text-center text-sm text-muted-foreground">
            {isRu
              ? 'Сейчас нет открытых комнат — создайте первую!'
              : 'No open rooms right now — create the first one!'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(roomsQuery.data ?? []).map((room: RoomSummaryDto) => (
              <div
                key={room.code}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border/70 bg-card/90 p-4 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-foreground">
                      {isRu ? 'Крестики-нолики' : 'Tic-Tac-Toe'}
                    </div>
                    <div className="text-xs text-muted-foreground">{modeLabel(room.mode_id)}</div>
                  </div>
                  <span className="rounded-lg bg-muted px-2 py-0.5 font-mono text-xs font-bold text-foreground">
                    {room.code}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Users className="size-3.5" aria-hidden="true" />
                    {room.player_count}/{room.max_players}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void navigate({ to: '/join/$code', params: { code: room.code } })
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 font-semibold text-white transition-colors hover:bg-indigo-500"
                  >
                    {room.player_count < room.max_players
                      ? isRu
                        ? 'Играть'
                        : 'Play'
                      : isRu
                        ? 'Смотреть'
                        : 'Watch'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
