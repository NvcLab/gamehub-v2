import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  Bell,
  Check,
  CheckCheck,
  Flame,
  Megaphone,
  Swords,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  clearAllNotifications,
  deleteNotificationById,
  fetchNotifications,
  markNotificationsAsRead,
  type NotificationItemDto,
  type NotificationKind,
  type NotificationsListResponse,
} from '@/lib/api';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

interface ParsedNotificationCopy {
  readonly title: string;
  readonly body: string | null;
  readonly xpReward: number | null;
  readonly tier: number | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record) {
    return null;
  }
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readNumber(record: Record<string, unknown> | null, key: string): number | null {
  if (!record) {
    return null;
  }
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseNotificationCopy(
  item: NotificationItemDto,
  locale: 'en' | 'ru',
  t: (key: LocaleKey, params?: Record<string, string | number>) => string,
): ParsedNotificationCopy {
  const payload = asRecord(item.payload);
  const locales = asRecord(payload?.locales);
  const localized = asRecord(locales?.[locale]) ?? asRecord(locales?.en);

  const fallbackTitleKey: LocaleKey = `notifications.kind.${item.kind}`;
  const title =
    readString(localized, 'title') ?? readString(payload, 'title') ?? t(fallbackTitleKey);

  const body =
    readString(localized, 'description') ??
    readString(payload, 'message') ??
    readString(payload, 'body') ??
    null;

  const xpReward = readNumber(payload, 'xp_reward');
  const tier = readNumber(payload, 'tier');

  return {
    title,
    body,
    xpReward: xpReward && xpReward > 0 ? xpReward : null,
    tier: tier && tier > 1 ? tier : null,
  };
}

function NotificationKindIcon({ kind }: { readonly kind: NotificationKind }) {
  switch (kind) {
    case 'achievement':
      return <Award className="size-4 text-primary" aria-hidden="true" />;
    case 'invite':
      return <Swords className="size-4 text-emerald-500" aria-hidden="true" />;
    case 'friend_request':
      return <UserPlus className="size-4 text-sky-500" aria-hidden="true" />;
    case 'challenge':
      return <Flame className="size-4 text-amber-500" aria-hidden="true" />;
    case 'announcement':
      return <Megaphone className="size-4 text-muted-foreground" aria-hidden="true" />;
    case 'system':
      return <Bell className="size-4 text-primary" aria-hidden="true" />;
  }
}

function formatRelativeTime(
  isoDate: string,
  t: (key: LocaleKey, params?: Record<string, string | number>) => string,
): string {
  const parsedMs = Date.parse(isoDate);
  if (!Number.isFinite(parsedMs)) {
    return '';
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - parsedMs) / 1000));
  if (diffSec < 60) {
    return t('notifications.justNow');
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return t('notifications.minutesAgo', { count: diffMin });
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return t('notifications.hoursAgo', { count: diffHours });
  }
  const diffDays = Math.floor(diffHours / 24);
  return t('notifications.daysAgo', { count: diffDays });
}

export function NotificationBell() {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const mode = useAuthStore((state) => state.mode);
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const serverProfile = useAuthStore((state) => state.serverProfile);

  const isAuthenticated = (mode === 'oidc' || mode === 'telegram_miniapp') && user !== null;
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications', user?.id ?? 'anon'],
    queryFn: ({ signal }) => fetchNotifications({ limit: 20 }, signal),
    enabled: isAuthenticated && Boolean(accessToken),
    retry: false,
    staleTime: 30_000,
    refetchInterval: open ? 30_000 : 60_000,
  });

  const markReadMutation = useMutation({
    mutationFn: (payload: { readonly all?: boolean; readonly ids?: string[] }) =>
      markNotificationsAsRead(payload),
    onSuccess: (result, variables) => {
      const nowIso = new Date().toISOString();
      queryClient.setQueryData<NotificationsListResponse>(
        ['notifications', user?.id ?? 'anon'],
        (prev) => {
          if (!prev) {
            return prev;
          }
          const markedSet = new Set(variables.ids ?? []);
          return {
            unread_count: result.unread_count,
            items: prev.items.map((item) => {
              if (variables.all || markedSet.has(item.id)) {
                return item.read_at ? item : { ...item, read_at: nowIso };
              }
              return item;
            }),
          };
        },
      );
      const currentProfile = useAuthStore.getState().serverProfile;
      if (currentProfile) {
        useAuthStore.setState({
          serverProfile: {
            ...currentProfile,
            unread_notifications: result.unread_count,
          },
        });
      }
    },
  });

  const clearAllMutation = useMutation({
    mutationFn: () => clearAllNotifications(),
    onSuccess: () => {
      queryClient.setQueryData<NotificationsListResponse>(['notifications', user?.id ?? 'anon'], {
        unread_count: 0,
        items: [],
      });
      const currentProfile = useAuthStore.getState().serverProfile;
      if (currentProfile) {
        useAuthStore.setState({
          serverProfile: {
            ...currentProfile,
            unread_notifications: 0,
          },
        });
      }
    },
  });

  const deleteOneMutation = useMutation({
    mutationFn: (id: string) => deleteNotificationById(id),
    onSuccess: (result, id) => {
      queryClient.setQueryData<NotificationsListResponse>(
        ['notifications', user?.id ?? 'anon'],
        (prev) => {
          if (!prev) {
            return prev;
          }
          return {
            unread_count: result.unread_count,
            items: prev.items.filter((item) => item.id !== id),
          };
        },
      );
      const currentProfile = useAuthStore.getState().serverProfile;
      if (currentProfile) {
        useAuthStore.setState({
          serverProfile: {
            ...currentProfile,
            unread_notifications: result.unread_count,
          },
        });
      }
    },
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!isAuthenticated) {
    return null;
  }

  const unreadCount = data?.unread_count ?? serverProfile?.unread_notifications ?? 0;
  const items = data?.items ?? [];
  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <div ref={containerRef} className="relative" data-testid="notification-bell-container">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? t('notifications.bellUnreadAria', { count: unreadCount })
            : t('notifications.bellAria')
        }
        data-testid="notification-bell-trigger"
        className="relative size-9"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            data-testid="notification-unread-badge"
            className="absolute -right-0.5 -top-0.5 flex min-w-4 h-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold leading-none text-primary-foreground tabular-nums"
          >
            {badgeText}
          </span>
        ) : null}
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label={t('notifications.title')}
          data-testid="notification-popover"
          className="fixed inset-x-3 top-[calc(3.5rem+var(--tg-safe-top)+var(--tg-content-safe-top))] z-50 rounded-xl border border-border bg-surface shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
              <h2 className="truncate text-sm font-semibold text-foreground">
                {t('notifications.title')}
              </h2>
              {unreadCount > 0 ? (
                <span className="rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary tabular-nums">
                  {unreadCount}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {unreadCount > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => markReadMutation.mutate({ all: true })}
                  disabled={markReadMutation.isPending}
                  data-testid="notifications-mark-all-read"
                  className="h-7 px-2 text-xs text-primary hover:text-primary"
                >
                  <CheckCheck className="size-3.5" aria-hidden="true" />
                  <span>{t('notifications.markAllRead')}</span>
                </Button>
              ) : null}
              {items.length > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => clearAllMutation.mutate()}
                  disabled={clearAllMutation.isPending}
                  data-testid="notifications-clear-all"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>{t('notifications.clearAll')}</span>
                </Button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('commandPalette.hintClose')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-foreground cursor-pointer"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border">
            {isLoading ? (
              <div className="space-y-2 p-3.5" data-testid="notifications-loading">
                <div className="h-12 rounded-lg bg-elevated animate-pulse" />
                <div className="h-12 rounded-lg bg-elevated animate-pulse" />
              </div>
            ) : isError ? (
              <div className="space-y-2 p-4 text-center" data-testid="notifications-error">
                <p className="text-xs text-muted-foreground">{t('notifications.error')}</p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>
                  {t('notifications.retry')}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center" data-testid="notifications-empty">
                <p className="text-xs text-muted-foreground">{t('notifications.empty')}</p>
              </div>
            ) : (
              items.map((item) => {
                const copy = parseNotificationCopy(item, locale, t);
                const isUnread = !item.read_at;
                const relativeTime = formatRelativeTime(item.created_at, t);
                return (
                  <div
                    key={item.id}
                    data-testid={`notification-item-${item.id}`}
                    className={`flex items-start gap-3 px-3.5 py-3 transition-colors ${
                      isUnread ? 'bg-elevated/60' : 'bg-surface'
                    }`}
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-canvas">
                      <NotificationKindIcon kind={item.kind} />
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-medium text-foreground leading-snug">
                          {copy.title}
                        </p>
                        {isUnread ? (
                          <span
                            aria-hidden="true"
                            className="mt-1 size-2 shrink-0 rounded-full bg-primary"
                          />
                        ) : null}
                      </div>

                      {copy.body ? (
                        <p className="text-xs text-muted-foreground leading-relaxed">{copy.body}</p>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {relativeTime ? <span>{relativeTime}</span> : null}
                          {copy.xpReward ? (
                            <span className="text-emerald-500">
                              {t('notifications.achievementXp', { xp: copy.xpReward })}
                            </span>
                          ) : null}
                          {copy.tier ? (
                            <span>{t('notifications.tierBadge', { tier: copy.tier })}</span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1">
                          {isUnread ? (
                            <button
                              type="button"
                              onClick={() => markReadMutation.mutate({ ids: [item.id] })}
                              disabled={markReadMutation.isPending}
                              data-testid={`notification-mark-read-${item.id}`}
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-elevated cursor-pointer"
                            >
                              <Check className="size-3" aria-hidden="true" />
                              <span>{t('notifications.markRead')}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => deleteOneMutation.mutate(item.id)}
                            disabled={deleteOneMutation.isPending}
                            aria-label={t('notifications.deleteAria')}
                            data-testid={`notification-delete-${item.id}`}
                            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-elevated hover:text-destructive cursor-pointer"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
