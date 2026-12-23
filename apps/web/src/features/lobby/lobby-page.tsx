import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowRight,
  Crown,
  Dices,
  Globe,
  Hash,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Swords,
  Users,
  Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { GameCoverArt } from '@/components/game-cover-art';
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

interface LobbyGameOption {
  readonly slug: string;
  readonly group: 'duel' | 'party';
  readonly nameRu: string;
  readonly nameEn: string;
  readonly playersLabel: string;
  readonly quickMatchSupported: boolean;
  readonly icon: typeof Swords;
  readonly modes: ReadonlyArray<{
    readonly id: string;
    readonly labelRu: string;
    readonly labelEn: string;
  }>;
}

const LOBBY_GAMES: readonly LobbyGameOption[] = [
  {
    slug: 'tic-tac-toe',
    group: 'duel',
    nameRu: 'Крестики-нолики',
    nameEn: 'Tic-Tac-Toe',
    playersLabel: '2',
    quickMatchSupported: true,
    icon: Hash,
    modes: [
      { id: 'classic_3x3', labelRu: '3×3 (3 в ряд)', labelEn: '3×3 (3 in a row)' },
      { id: 'medium_9x9', labelRu: '9×9 (4 в ряд)', labelEn: '9×9 (4 in a row)' },
      { id: 'gomoku_15x15', labelRu: '15×15 (5 в ряд)', labelEn: '15×15 (5 in a row)' },
    ],
  },
  {
    slug: 'battleship',
    group: 'duel',
    nameRu: 'Морской бой',
    nameEn: 'Battleship',
    playersLabel: '2',
    quickMatchSupported: true,
    icon: Swords,
    modes: [
      { id: 'classic', labelRu: 'Классика 10×10', labelEn: 'Classic 10×10' },
      { id: 'salvo', labelRu: 'Залповый огонь', labelEn: 'Salvo' },
    ],
  },
  {
    slug: 'snake-duel',
    group: 'duel',
    nameRu: 'Змейка 1v1',
    nameEn: 'Snake Duel',
    playersLabel: '2',
    quickMatchSupported: true,
    icon: Zap,
    modes: [
      { id: 'classic', labelRu: 'Со стенами', labelEn: 'Solid Walls' },
      { id: 'wrap', labelRu: 'Без стен', labelEn: 'Wrap-Around' },
    ],
  },
  {
    slug: 'durak',
    group: 'party',
    nameRu: 'Дурак',
    nameEn: 'Durak',
    playersLabel: '2–6',
    quickMatchSupported: true,
    icon: Dices,
    modes: [
      { id: 'podkidnoy', labelRu: 'Подкидной', labelEn: 'Podkidnoy' },
      { id: 'perevodnoy', labelRu: 'Переводной', labelEn: 'Perevodnoy' },
    ],
  },
  {
    slug: 'spy',
    group: 'party',
    nameRu: 'Шпион',
    nameEn: 'Spy',
    playersLabel: '3–12',
    quickMatchSupported: false,
    icon: Sparkles,
    modes: [
      { id: 'mixed', labelRu: 'Все категории', labelEn: 'All categories' },
      { id: 'locations', labelRu: 'Локации', labelEn: 'Locations' },
      { id: 'items', labelRu: 'Предметы', labelEn: 'Objects' },
      { id: 'characters', labelRu: 'Персонажи', labelEn: 'Characters' },
      { id: 'professions', labelRu: 'Профессии', labelEn: 'Professions' },
      { id: 'worlds', labelRu: 'Фильмы и миры', labelEn: 'Movies & Worlds' },
    ],
  },
  {
    slug: 'bunker',
    group: 'party',
    nameRu: 'Бункер',
    nameEn: 'Bunker',
    playersLabel: '4–12',
    quickMatchSupported: false,
    icon: Shield,
    modes: [
      { id: 'random', labelRu: 'Случайная катастрофа', labelEn: 'Random catastrophe' },
      { id: 'nuclear_winter', labelRu: 'Ядерная зима', labelEn: 'Nuclear winter' },
      { id: 'zombie_outbreak', labelRu: 'Зомби-пандемия', labelEn: 'Zombie pandemic' },
      { id: 'ai_uprising', labelRu: 'Восстание ИИ', labelEn: 'AI uprising' },
      { id: 'global_flood', labelRu: 'Всемирный потоп', labelEn: 'Global flood' },
      { id: 'orbital_failure', labelRu: 'Орбитальная станция', labelEn: 'Orbital station' },
      { id: 'alien_spores', labelRu: 'Инопланетные споры', labelEn: 'Alien spores' },
    ],
  },
  {
    slug: 'mafia',
    group: 'party',
    nameRu: 'Мафия',
    nameEn: 'Mafia',
    playersLabel: '4–16',
    quickMatchSupported: false,
    icon: Crown,
    modes: [
      { id: 'classic', labelRu: 'Классика', labelEn: 'Classic' },
      { id: 'extended', labelRu: 'Расширенная (роли)', labelEn: 'Extended roles' },
    ],
  },
  {
    slug: 'crocodile',
    group: 'party',
    nameRu: 'Крокодил',
    nameEn: 'Crocodile',
    playersLabel: '2–12',
    quickMatchSupported: false,
    icon: Palette,
    modes: [
      { id: 'mixed', labelRu: 'Смешанный', labelEn: 'Mixed' },
      { id: 'easy', labelRu: 'Лёгкие слова', labelEn: 'Easy words' },
      { id: 'medium', labelRu: 'Средние слова', labelEn: 'Medium words' },
      { id: 'hard', labelRu: 'Сложные слова', labelEn: 'Hard words' },
    ],
  },
];

function resolveGuestMmId(): string | undefined {
  return useAuthStore.getState().accessToken ? undefined : getOrCreateGuestMatchmakingId();
}

export function LobbyPage() {
  const { locale } = useI18n();
  const isRu = locale === 'ru';
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedGameSlug, setSelectedGameSlug] = useState<string>('battleship');
  const activeGame = LOBBY_GAMES.find((g) => g.slug === selectedGameSlug) ?? LOBBY_GAMES[0];
  const [selectedMode, setSelectedMode] = useState<string>(activeGame?.modes[0]?.id ?? 'classic');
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
      (q) => q.game_slug === selectedGameSlug && q.mode_id === selectedMode,
    )?.count ?? 0;
  const totalInQueue = queueCountsQuery.data?.total ?? 0;

  const handleSelectGame = (game: LobbyGameOption) => {
    setSelectedGameSlug(game.slug);
    setSelectedMode(game.modes[0]?.id ?? 'classic');
    if (searching) {
      setSearching(false);
      void leaveQuickMatch(resolveGuestMmId());
    }
  };

  const handleCreateRoom = async () => {
    setErrorMsg(null);
    setCreating(true);
    try {
      const res = await createPvpRoom({
        game_slug: selectedGameSlug,
        mode_id: selectedMode,
        is_public: isPublic,
        is_ranked: activeGame?.group === 'duel',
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
        game_slug: selectedGameSlug,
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

  const formatRoomGameName = (slug: string) => {
    const found = LOBBY_GAMES.find((g) => g.slug === slug);
    if (!found) return slug;
    return isRu ? found.nameRu : found.nameEn;
  };

  const formatRoomModeLabel = (slug: string, modeId: string) => {
    const game = LOBBY_GAMES.find((g) => g.slug === slug);
    const mode = game?.modes.find((m) => m.id === modeId);
    if (!mode) return modeId;
    return isRu ? mode.labelRu : mode.labelEn;
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-indigo-500/8 p-5 shadow-xs">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-foreground">
            <Swords className="size-6 text-indigo-500" aria-hidden="true" />
            {isRu ? 'Онлайн-комнаты и игры для компании' : 'Online Rooms & Party Games'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isRu
              ? 'Дуэли 1 на 1 и компанейские игры до 16 человек — создайте комнату или зайдите по коду.'
              : '1v1 duels and party games up to 16 players — create a room or join with a code.'}
          </p>
        </div>
        {totalInQueue > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Zap className="size-3.5" aria-hidden="true" />
            {isRu ? `В поиске сейчас: ${totalInQueue}` : `In queue now: ${totalInQueue}`}
          </span>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      {/* Create Room & Join by Code */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card/90 p-5 shadow-xs lg:col-span-7">
          <div className="space-y-3.5">
            <h2 className="text-base font-semibold text-foreground">
              {isRu ? 'Создать комнату' : 'Create a room'}
            </h2>

            {/* Game selector grid */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {LOBBY_GAMES.map((game) => {
                const Icon = game.icon;
                const active = game.slug === selectedGameSlug;
                return (
                  <button
                    key={game.slug}
                    type="button"
                    onClick={() => handleSelectGame(game)}
                    className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-600/12 text-foreground ring-2 ring-indigo-500/35 shadow-sm'
                        : 'border-border/70 bg-background/60 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground'
                    }`}
                  >
                    <div className="relative h-14 w-full overflow-hidden border-b border-border/50 bg-elevated">
                      <GameCoverArt
                        slug={game.slug}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
                      <span className="absolute right-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-xs">
                        {game.playersLabel}
                      </span>
                      <Icon
                        className="absolute bottom-1.5 left-1.5 size-3.5 text-white drop-shadow"
                        aria-hidden="true"
                      />
                    </div>
                    <span className="truncate w-full px-2.5 py-2 text-xs font-semibold">
                      {isRu ? game.nameRu : game.nameEn}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Mode pills */}
            <div className="flex flex-wrap gap-1.5">
              {(activeGame?.modes ?? []).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    if (searching) {
                      void handleQuickMatch();
                    }
                    setSelectedMode(mode.id);
                  }}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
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
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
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
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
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
            <div
              className={`grid gap-2 ${activeGame?.quickMatchSupported ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}
            >
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateRoom()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-indigo-500 disabled:opacity-60 sm:px-4 sm:text-sm cursor-pointer"
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{isRu ? 'Создать комнату' : 'Create room'}</span>
              </button>
              {activeGame?.quickMatchSupported ? (
                <button
                  type="button"
                  onClick={() => void handleQuickMatch()}
                  className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold whitespace-nowrap transition-colors sm:px-4 sm:text-sm cursor-pointer ${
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
              ) : null}
            </div>

            {activeGame?.quickMatchSupported ? (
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
            ) : (
              <p className="rounded-xl border border-border/60 bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                {isRu
                  ? 'Создайте комнату и поделитесь 6-значным кодом или ссылкой с друзьями — настройки ролей и старт игры доступны внутри комнаты.'
                  : 'Create a room and share the 6-character code or link with friends — role setup and start controls are inside the room.'}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card/90 p-5 shadow-xs lg:col-span-5">
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-foreground">
              {isRu ? 'Войти по коду' : 'Join by code'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isRu
                ? 'Введите 6-значный код комнаты от друга или перейдите по короткой ссылке gh.nvclab.com/КОД.'
                : 'Enter a 6-character room code shared by a friend or open a short invite link.'}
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
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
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
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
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
                      {formatRoomGameName(room.game_slug)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatRoomModeLabel(room.game_slug, room.mode_id)}
                    </div>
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
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 font-semibold text-white transition-colors hover:bg-indigo-500 cursor-pointer"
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
