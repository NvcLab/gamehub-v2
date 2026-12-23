import { RoomShell, type RoomShellChatMessage, type RoomShellSeat } from '@gamehub/game-sdk/react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { RefreshCw, Trophy, WifiOff } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import { fetchWsTicket } from './lobby-api';

const BattleshipRoomGame = lazy(() =>
  import('../../../../../games/battleship/ui/RoomGame').then((m) => ({
    default: m.BattleshipRoomGame,
  })),
);
const SnakeDuelRoomGame = lazy(() =>
  import('../../../../../games/snake-duel/ui/RoomGame').then((m) => ({
    default: m.SnakeDuelRoomGame,
  })),
);
const SpyRoomGame = lazy(() =>
  import('../../../../../games/spy/ui/RoomGame').then((m) => ({ default: m.SpyRoomGame })),
);
const BunkerRoomGame = lazy(() =>
  import('../../../../../games/bunker/ui/RoomGame').then((m) => ({ default: m.BunkerRoomGame })),
);
const MafiaRoomGame = lazy(() =>
  import('../../../../../games/mafia/ui/RoomGame').then((m) => ({ default: m.MafiaRoomGame })),
);
const CrocodileRoomGame = lazy(() =>
  import('../../../../../games/crocodile/ui/RoomGame').then((m) => ({
    default: m.CrocodileRoomGame,
  })),
);
const DurakRoomGame = lazy(() =>
  import('../../../../../games/durak/ui/RoomGame').then((m) => ({ default: m.DurakRoomGame })),
);

interface RoomSnapshotPayload {
  readonly code: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly min_players?: number;
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly winner_seat?: number | null;
  readonly seats: readonly RoomShellSeat[];
  readonly spectator_count: number;
  readonly rematch_votes: readonly number[];
  readonly chat: readonly RoomShellChatMessage[];
}

interface TttRoomGameState {
  readonly mode: string;
  readonly size: number;
  readonly win_length: number;
  readonly board: readonly ('X' | 'O' | null)[];
  readonly turn: 'X' | 'O';
  readonly status:
    | { readonly kind: 'in_progress' }
    | { readonly kind: 'won'; readonly winner: 'X' | 'O'; readonly line: readonly number[] }
    | { readonly kind: 'draw' };
  readonly move_count: number;
  readonly last_move: number | null;
  readonly your_mark: 'X' | 'O' | null;
}

const GUEST_TOKEN_STORAGE_KEY = 'gamehub.ws.guest_seat_token';

function formatRoomTitle(slug: string, isRu: boolean, rawState: Record<string, unknown>): string {
  switch (slug) {
    case 'tic-tac-toe': {
      const size = typeof rawState.size === 'number' ? rawState.size : 3;
      return isRu ? `Крестики-нолики ${size}×${size}` : `Tic-Tac-Toe ${size}×${size}`;
    }
    case 'battleship':
      return isRu ? 'Морской бой' : 'Battleship';
    case 'snake-duel':
      return isRu ? 'Змейка 1v1' : 'Snake Duel';
    case 'spy':
      return isRu ? 'Шпион' : 'Spy';
    case 'bunker':
      return isRu ? 'Бункер' : 'Bunker';
    case 'mafia':
      return isRu ? 'Мафия' : 'Mafia';
    case 'crocodile':
      return isRu ? 'Крокодил' : 'Crocodile';
    case 'durak':
      return isRu ? 'Дурак' : 'Durak';
    default:
      return slug;
  }
}

export function RoomPage() {
  const { code } = useParams({ from: '/join/$code' });
  const navigate = useNavigate();
  const { locale } = useI18n();
  const isRu = locale === 'ru';

  const [room, setRoom] = useState<RoomSnapshotPayload | null>(null);
  const [rawState, setRawState] = useState<Record<string, unknown> | null>(null);
  const [chat, setChat] = useState<RoomShellChatMessage[]>([]);
  const [floatingEmoji, setFloatingEmoji] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [disconnected, setDisconnected] = useState(false);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const emojiTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const isRuRef = useRef(isRu);
  isRuRef.current = isRu;

  useEffect(() => {
    void reconnectNonce;
    let active = true;
    const normalizedCode = code.trim().toUpperCase();

    async function connect() {
      setConnecting(true);
      setDisconnected(false);
      setErrorMsg(null);
      const ticket = await fetchWsTicket();
      if (!active) return;

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      if (ticket) {
        params.set('ticket', ticket);
      } else {
        const savedGuest = window.sessionStorage.getItem(GUEST_TOKEN_STORAGE_KEY);
        if (savedGuest) params.set('guest_token', savedGuest);
        const guestName = useAuthStore.getState().guest.displayName?.trim();
        if (guestName) params.set('guest_name', guestName);
      }

      const wsUrl = `${wsProto}//${window.location.host}/ws${params.toString() ? `?${params.toString()}` : ''}`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        setConnecting(false);
        setDisconnected(true);
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (!active) return;
        setConnecting(false);
        setDisconnected(false);
        socket.send(
          JSON.stringify({
            v: 1,
            type: 'room.join',
            code: normalizedCode,
            as_spectator: false,
          }),
        );
      };

      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          if (msg.type === 'welcome' && typeof msg.guest_seat_token === 'string') {
            window.sessionStorage.setItem(GUEST_TOKEN_STORAGE_KEY, msg.guest_seat_token);
          } else if (msg.type === 'room.state') {
            const r = msg.room as RoomSnapshotPayload;
            const s = (msg.state ?? {}) as Record<string, unknown>;
            setRoom(r);
            setRawState(s);
            setChat([...r.chat]);
            setErrorMsg(null);
          } else if (msg.type === 'room.chat' && msg.message) {
            setChat((prev) => [...prev.slice(-29), msg.message as RoomShellChatMessage]);
          } else if (msg.type === 'room.emoji' && typeof msg.emoji === 'string') {
            setFloatingEmoji(`${String(msg.sender_name ?? '')} ${msg.emoji}`);
            if (emojiTimerRef.current !== null) {
              window.clearTimeout(emojiTimerRef.current);
            }
            emojiTimerRef.current = window.setTimeout(() => {
              setFloatingEmoji(null);
              emojiTimerRef.current = null;
            }, 2200);
          } else if (msg.type === 'room.error' && typeof msg.message === 'string') {
            setErrorMsg(msg.message);
          }
        } catch {
          // Ignore malformed WS frame.
        }
      };

      socket.onerror = () => {
        if (!active) return;
        setErrorMsg(isRuRef.current ? 'Ошибка подключения к комнате' : 'Room connection error');
        setConnecting(false);
      };

      socket.onclose = () => {
        if (!active) return;
        setConnecting(false);
        setDisconnected(true);
      };
    }

    void connect();

    return () => {
      active = false;
      if (emojiTimerRef.current !== null) {
        window.clearTimeout(emojiTimerRef.current);
        emojiTimerRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify({ v: 1, type: 'room.leave' }));
      }
      sock?.close();
      wsRef.current = null;
    };
  }, [code, reconnectNonce]);

  const sendWs = (payload: Record<string, unknown>) => {
    const sock = wsRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify({ v: 1, ...payload }));
    }
  };

  if (connecting && !room) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border/70 bg-card p-8 text-center text-sm text-muted-foreground">
        {isRu
          ? `Подключаемся к комнате ${code.toUpperCase()}...`
          : `Connecting to room ${code.toUpperCase()}...`}
      </div>
    );
  }

  if (!room || !rawState) {
    return (
      <div className="mx-auto max-w-md space-y-4 rounded-2xl border border-border/70 bg-card p-8 text-center">
        <p className="text-sm font-medium text-foreground">
          {errorMsg ?? (isRu ? 'Комната не найдена' : 'Room not found')}
        </p>
        <button
          type="button"
          onClick={() => void navigate({ to: '/lobby' })}
          className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          {isRu ? 'Вернуться в лобби' : 'Back to lobby'}
        </button>
      </div>
    );
  }

  const normalizedRoom = {
    ...room,
    min_players: room.min_players ?? 2,
    seats: room.seats.map((s) => ({
      ...s,
      ready: Boolean(s.ready),
    })),
  };

  const renderGameBody = () => {
    const commonProps = {
      room: normalizedRoom,
      state: rawState as never,
      locale,
      onAction: (action: Record<string, unknown>) => sendWs({ type: 'room.action', action }),
      onStart: () => sendWs({ type: 'room.start' }),
      onRematch: () => sendWs({ type: 'room.rematch' }),
    };

    switch (room.game_slug) {
      case 'battleship':
        return <BattleshipRoomGame {...commonProps} />;
      case 'snake-duel':
        return <SnakeDuelRoomGame {...commonProps} />;
      case 'spy':
        return <SpyRoomGame {...commonProps} />;
      case 'bunker':
        return <BunkerRoomGame {...commonProps} />;
      case 'mafia':
        return <MafiaRoomGame {...commonProps} />;
      case 'crocodile':
        return <CrocodileRoomGame {...commonProps} />;
      case 'durak':
        return <DurakRoomGame {...commonProps} />;
      default: {
        const gameState = rawState as unknown as Partial<TttRoomGameState> | null;
        if (
          !gameState?.status ||
          !Array.isArray(gameState.board) ||
          typeof gameState.size !== 'number'
        ) {
          return (
            <div className="rounded-xl border border-border/70 bg-card/80 p-6 text-center text-sm text-muted-foreground">
              {isRu ? 'Ожидание состояния игры...' : 'Waiting for game state...'}
            </div>
          );
        }
        const boardSize = gameState.size;
        const winningSet = new Set<number>(
          gameState.status.kind === 'won' ? gameState.status.line : [],
        );
        const isMyTurn =
          room.phase === 'playing' &&
          gameState.status.kind === 'in_progress' &&
          gameState.your_mark !== null &&
          gameState.turn === gameState.your_mark;
        const isCompact = boardSize > 3;

        return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/8 px-3 py-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                {gameState.status.kind === 'won' ? (
                  <>
                    <Trophy className="size-4 text-amber-500" aria-hidden="true" />
                    <span>
                      {isRu
                        ? `Победил ${gameState.status.winner}!`
                        : `${gameState.status.winner} wins!`}
                    </span>
                  </>
                ) : gameState.status.kind === 'draw' ? (
                  <span>{isRu ? 'Ничья' : 'Draw'}</span>
                ) : room.phase === 'waiting' ? (
                  <span>
                    {isRu ? 'Ожидаем второго игрока...' : 'Waiting for opponent to join...'}
                  </span>
                ) : isMyTurn ? (
                  <span className="text-indigo-600 dark:text-indigo-300">
                    {isRu
                      ? `Ваш ход (${gameState.your_mark})`
                      : `Your turn (${gameState.your_mark})`}
                  </span>
                ) : (
                  <span>
                    {isRu
                      ? `Ход соперника (${gameState.turn})`
                      : `Opponent's turn (${gameState.turn})`}
                  </span>
                )}
              </div>

              <span className="rounded-full bg-indigo-600/15 px-2.5 py-0.5 font-semibold text-indigo-700 dark:text-indigo-200">
                {isRu
                  ? `Цель: ${gameState.win_length} в ряд`
                  : `Goal: ${gameState.win_length} in a row`}
              </span>
            </div>

            <div
              className={`mx-auto w-full select-none rounded-2xl border border-border/80 bg-card p-2.5 sm:p-3 ${
                gameState.size === 15
                  ? 'max-w-[540px]'
                  : gameState.size === 9
                    ? 'max-w-[460px]'
                    : 'max-w-[380px]'
              }`}
            >
              <div
                className={`grid aspect-square w-full ${
                  gameState.size === 15
                    ? 'gap-[2px] bg-border/40 p-[2px]'
                    : gameState.size === 9
                      ? 'gap-1 bg-border/35 p-1'
                      : 'gap-2.5'
                }`}
                style={{ gridTemplateColumns: `repeat(${gameState.size}, minmax(0, 1fr))` }}
              >
                {gameState.board.map((cell, idx) => {
                  const row = Math.floor(idx / boardSize);
                  const col = idx % boardSize;
                  const isWin = winningSet.has(idx);
                  const isLast = gameState.last_move === idx;
                  const disabled = !isMyTurn || cell !== null;
                  return (
                    <button
                      key={`pvp-cell-${row}-${col}`}
                      type="button"
                      disabled={disabled}
                      onClick={() => sendWs({ type: 'room.action', action: { index: idx } })}
                      className={`relative flex aspect-square items-center justify-center font-black transition-all ${
                        isCompact
                          ? 'rounded-[4px] text-xs sm:text-sm'
                          : 'rounded-2xl border text-3xl sm:text-4xl'
                      } ${
                        isWin
                          ? 'bg-amber-500/20 ring-2 ring-amber-500/80'
                          : isLast
                            ? 'bg-indigo-500/10 ring-1 ring-indigo-500/50'
                            : 'border-border/70 bg-background hover:bg-muted/60'
                      } ${!disabled ? 'cursor-pointer active:scale-95' : 'cursor-default'}`}
                    >
                      {cell === 'X' ? (
                        <span className="text-indigo-600 dark:text-indigo-400">X</span>
                      ) : cell === 'O' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">O</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        );
      }
    }
  };

  return (
    <RoomShell
      code={room.code}
      title={formatRoomTitle(room.game_slug, isRu, rawState)}
      phase={room.phase}
      seats={room.seats}
      maxPlayers={room.max_players}
      yourSeat={room.your_seat}
      spectatorCount={room.spectator_count}
      chat={chat}
      rematchVotes={room.rematch_votes}
      locale={locale}
      onSendChat={(text) => sendWs({ type: 'room.chat', text })}
      onSendEmoji={(emoji) => sendWs({ type: 'room.emoji', emoji })}
      onVoteRematch={() => sendWs({ type: 'room.rematch' })}
      onForfeit={() => sendWs({ type: 'room.forfeit' })}
      onLeave={() => {
        sendWs({ type: 'room.leave' });
        void navigate({ to: '/lobby' });
      }}
    >
      <div className="relative w-full space-y-3">
        {floatingEmoji ? (
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3"
          >
            <span className="rounded-full border border-border/80 bg-card/95 px-3.5 py-1 text-sm font-semibold text-foreground shadow-md backdrop-blur-sm">
              {floatingEmoji}
            </span>
          </div>
        ) : null}

        {errorMsg ? (
          <div
            role="alert"
            className="pointer-events-none absolute inset-x-3 bottom-2 z-20 flex justify-center"
          >
            <span className="rounded-xl border border-destructive/40 bg-card/95 px-3 py-1.5 text-center text-xs font-medium text-destructive shadow-md backdrop-blur-sm">
              {errorMsg}
            </span>
          </div>
        ) : null}

        {disconnected ? (
          <div
            role="alert"
            className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 rounded-2xl bg-card/85 p-4 text-center backdrop-blur-sm"
          >
            <WifiOff className="size-6 text-destructive" aria-hidden="true" />
            <p className="text-sm font-semibold text-foreground">
              {isRu ? 'Соединение с комнатой потеряно' : 'Disconnected from room'}
            </p>
            <button
              type="button"
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-500"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {isRu ? 'Переподключиться' : 'Reconnect'}
            </button>
          </div>
        ) : null}

        <Suspense
          fallback={
            <div className="flex min-h-[260px] items-center justify-center">
              <div className="size-7 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
            </div>
          }
        >
          {renderGameBody()}
        </Suspense>
      </div>
    </RoomShell>
  );
}
