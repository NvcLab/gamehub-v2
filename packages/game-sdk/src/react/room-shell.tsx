import { Check, Copy, Eye, LogOut, RotateCcw, Send, Users } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';

export interface RoomShellSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly connected: boolean;
  readonly ready?: boolean;
}

export interface RoomShellChatMessage {
  readonly id: string;
  readonly sender_name: string;
  readonly seat: number | null;
  readonly text: string;
  readonly sent_at: string;
}

export interface RoomShellProps {
  readonly code: string;
  readonly title: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly seats: readonly RoomShellSeat[];
  readonly maxPlayers: number;
  readonly yourSeat: number | null;
  readonly spectatorCount: number;
  readonly chat: readonly RoomShellChatMessage[];
  readonly rematchVotes: readonly number[];
  readonly locale?: 'en' | 'ru';
  readonly onSendChat: (text: string) => void;
  readonly onSendEmoji: (emoji: string) => void;
  readonly onVoteRematch: () => void;
  readonly onLeave: () => void;
  readonly children: ReactNode;
}

const QUICK_EMOJIS = ['👋', '🔥', '👏', '😮', '🤝'] as const;

export function RoomShell({
  code,
  title,
  phase,
  seats,
  maxPlayers,
  yourSeat,
  spectatorCount,
  chat,
  rematchVotes,
  locale = 'en',
  onSendChat,
  onSendEmoji,
  onVoteRematch,
  onLeave,
  children,
}: RoomShellProps) {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState('');
  const isRu = locale === 'ru';

  const copyInvite = async () => {
    const shareUrl = `${window.location.origin}/join/${code}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleChatSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendChat(trimmed);
    setDraft('');
  };

  const phaseLabel =
    phase === 'waiting'
      ? isRu
        ? 'Ожидание игрока'
        : 'Waiting for opponent'
      : phase === 'playing'
        ? isRu
          ? 'Партия идёт'
          : 'Live match'
        : isRu
          ? 'Партия завершена'
          : 'Match finished';

  const alreadyVotedRematch = yourSeat !== null && rematchVotes.includes(yourSeat);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      {/* Room Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card/90 px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-foreground sm:text-lg">{title}</h1>
              <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                {phaseLabel}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Users className="size-3.5" aria-hidden="true" />
                {seats.length}/{maxPlayers}
              </span>
              {spectatorCount > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <Eye className="size-3.5" aria-hidden="true" />
                  {spectatorCount}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void copyInvite()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 font-mono text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            {copied ? (
              <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span>{code}</span>
          </button>

          {phase === 'finished' && yourSeat !== null ? (
            <button
              type="button"
              disabled={alreadyVotedRematch}
              onClick={onVoteRematch}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {alreadyVotedRematch
                ? isRu
                  ? `Ждём соперника (${rematchVotes.length}/${maxPlayers})`
                  : `Waiting (${rematchVotes.length}/${maxPlayers})`
                : isRu
                  ? 'Реванш'
                  : 'Rematch'}
            </button>
          ) : null}

          <button
            type="button"
            onClick={onLeave}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            {isRu ? 'Выйти' : 'Leave'}
          </button>
        </div>
      </div>

      {/* Main Content + Chat Sidebar */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/70 p-3 sm:p-4">
          {children}
        </div>

        <aside className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/85 p-3.5">
          {/* Players Roster */}
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {isRu ? 'Игроки' : 'Players'}
            </h2>
            <div className="space-y-1.5">
              {seats.map((seat) => (
                <div
                  key={`seat-${seat.seat}`}
                  className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`inline-flex size-5 shrink-0 items-center justify-center rounded-md font-bold ${
                        seat.seat === 0
                          ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {seat.seat === 0 ? 'X' : 'O'}
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {seat.display_name}
                      {yourSeat === seat.seat ? (isRu ? ' (вы)' : ' (you)') : ''}
                    </span>
                  </div>
                  <span
                    className={`size-2 rounded-full ${
                      seat.connected ? 'bg-emerald-500' : 'bg-muted-foreground/40'
                    }`}
                  />
                </div>
              ))}
              {seats.length < maxPlayers ? (
                <div className="rounded-xl border border-dashed border-border/70 px-3 py-2 text-center text-xs text-muted-foreground">
                  {isRu ? 'Свободное место — отправьте код другу' : 'Open seat — share room code'}
                </div>
              ) : null}
            </div>
          </div>

          {/* Quick Emojis */}
          <div className="flex items-center justify-between gap-1 rounded-xl bg-muted/40 p-1.5">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onSendEmoji(emoji)}
                className="flex size-8 items-center justify-center rounded-lg text-base transition-transform hover:scale-110 hover:bg-background"
              >
                {emoji}
              </button>
            ))}
          </div>

          {/* Room Chat */}
          <div className="flex flex-1 flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {isRu ? 'Чат комнаты' : 'Room chat'}
            </h2>
            <div className="flex h-48 flex-col gap-1.5 overflow-y-auto rounded-xl border border-border/60 bg-background/70 p-2.5 text-xs">
              {chat.length === 0 ? (
                <span className="my-auto text-center text-muted-foreground">
                  {isRu ? 'Пока нет сообщений' : 'No messages yet'}
                </span>
              ) : (
                chat.map((msg) => (
                  <div key={msg.id} className="leading-snug">
                    <span className="font-semibold text-foreground">{msg.sender_name}: </span>
                    <span className="break-words text-muted-foreground">{msg.text}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleChatSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={draft}
                maxLength={240}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={isRu ? 'Написать сообщение...' : 'Send a message...'}
                className="min-w-0 flex-1 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
              />
              <button
                type="submit"
                aria-label={isRu ? 'Отправить' : 'Send'}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition-colors hover:bg-indigo-500"
              >
                <Send className="size-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        </aside>
      </div>
    </div>
  );
}
