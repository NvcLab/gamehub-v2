import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/stores/locale-store';
import {
  fetchAdminUserDetails,
  grantAdminUserUnlock,
  revokeAdminUserUnlock,
  sendAdminNotification,
} from './admin-api';

export function AdminUserDetailsPanel({
  userId,
  isAdmin,
}: {
  readonly userId: string;
  readonly isAdmin: boolean;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [unlockKind, setUnlockKind] = useState<'frame' | 'badge' | 'title'>('frame');
  const [unlockItemId, setUnlockItemId] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifSent, setNotifSent] = useState(false);

  const detailsQuery = useQuery({
    queryKey: ['admin', 'user-details', userId],
    queryFn: ({ signal }) => fetchAdminUserDetails(userId, signal),
    retry: false,
  });

  const grantUnlockMutation = useMutation({
    mutationFn: () =>
      grantAdminUserUnlock(userId, { kind: unlockKind, item_id: unlockItemId.trim() }),
    onSuccess: () => {
      setUnlockItemId('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'user-details', userId] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const revokeUnlockMutation = useMutation({
    mutationFn: (itemId: string) => revokeAdminUserUnlock(userId, itemId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'user-details', userId] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const sendNotifMutation = useMutation({
    mutationFn: () =>
      sendAdminNotification({
        target_user_id: userId,
        title: notifTitle.trim(),
        body: notifBody.trim(),
      }),
    onSuccess: () => {
      setNotifTitle('');
      setNotifBody('');
      setNotifSent(true);
      setTimeout(() => setNotifSent(false), 2500);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  if (detailsQuery.isLoading) {
    return (
      <div className="border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
        {t('admin.users.detailsLoading')}
      </div>
    );
  }

  const data = detailsQuery.data;

  return (
    <div
      className="space-y-3 border-t border-border/60 pt-3 text-xs"
      data-testid={`admin-user-details-${userId}`}
    >
      {/* Unlocks */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            <span>
              {t('admin.unlocks.title')} ({data?.unlocks.length ?? 0})
            </span>
          </span>
          <span className="font-mono text-muted-foreground">
            {t('admin.users.savesCount', { count: data?.saves_count ?? 0 })}
          </span>
        </div>

        {(data?.unlocks.length ?? 0) > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {data?.unlocks.map((u) => (
              <div
                key={`${u.kind}:${u.item_id}`}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 font-mono text-[11px]"
              >
                <span className="text-muted-foreground">{u.kind}:</span>
                <span className="text-foreground">{u.item_id}</span>
                {isAdmin ? (
                  <button
                    type="button"
                    disabled={revokeUnlockMutation.isPending}
                    onClick={() => revokeUnlockMutation.mutate(u.item_id)}
                    aria-label={t('admin.unlocks.deleteAria')}
                    className="ml-0.5 text-muted-foreground hover:text-destructive cursor-pointer"
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t('admin.unlocks.empty')}</p>
        )}

        {isAdmin ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={unlockKind}
              onChange={(e) => setUnlockKind(e.target.value as 'frame' | 'badge' | 'title')}
              className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
            >
              <option value="frame">{t('admin.unlocks.kindFrame')}</option>
              <option value="badge">{t('admin.unlocks.kindBadge')}</option>
              <option value="title">{t('admin.unlocks.kindTitle')}</option>
            </select>
            <Input
              value={unlockItemId}
              onChange={(e) => setUnlockItemId(e.target.value)}
              placeholder={t('admin.unlocks.itemPlaceholder')}
              className="h-8 w-44 font-mono text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={grantUnlockMutation.isPending || !unlockItemId.trim()}
              onClick={() => grantUnlockMutation.mutate()}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t('admin.unlocks.grant')}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {/* Recent Runs */}
      <div className="space-y-1.5">
        <span className="block font-medium text-foreground">{t('admin.users.recentRuns')}</span>
        {(data?.recent_runs.length ?? 0) > 0 ? (
          <div className="space-y-1">
            {data?.recent_runs.map((run) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 bg-surface/60 px-2 py-1 font-mono text-[11px]"
              >
                <span>
                  {run.game_slug} / {run.mode_id} · <strong>{run.score.toLocaleString()}</strong> ·{' '}
                  {(run.duration_ms / 1000).toFixed(1)}s
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px]">
                    {run.anticheat_status}
                  </Badge>
                  <span className="text-muted-foreground">
                    {new Date(run.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{t('admin.empty')}</p>
        )}
      </div>

      {/* Direct Notification */}
      {isAdmin ? (
        <div className="space-y-1.5 border-t border-border/60 pt-2">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Bell className="size-3.5 text-primary" aria-hidden="true" />
            <span>{t('admin.notifications.directTitle')}</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              placeholder={t('admin.notifications.titlePlaceholder')}
              className="h-8 w-44 text-xs"
            />
            <Input
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              placeholder={t('admin.notifications.bodyPlaceholder')}
              className="h-8 flex-1 min-w-48 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={sendNotifMutation.isPending || !notifTitle.trim() || !notifBody.trim()}
              onClick={() => sendNotifMutation.mutate()}
            >
              <Send className="size-3.5" aria-hidden="true" />
              <span>
                {notifSent ? t('admin.notifications.sent') : t('admin.notifications.send')}
              </span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
