import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Dices, Gift, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/stores/locale-store';
import {
  createAdminPromoCode,
  deleteAdminPromoCode,
  fetchAdminPromoCodes,
  patchAdminPromoCode,
} from './admin-api';

const PROMO_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateLocalCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += PROMO_CHARS[(bytes[i] ?? 0) & 31];
    part2 += PROMO_CHARS[(bytes[i + 4] ?? 0) & 31];
  }
  return `GH-${part1}-${part2}`;
}

export function AdminPromoTab({ isAdmin }: { readonly isAdmin: boolean }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [code, setCode] = useState('');
  const [rewardKind, setRewardKind] = useState<'xp' | 'streak_freeze' | 'unlock'>('xp');
  const [unlockKind, setUnlockKind] = useState<'frame' | 'badge' | 'title'>('frame');
  const [rewardValue, setRewardValue] = useState('500');
  const [maxUses, setMaxUses] = useState('10');
  const [expiryDays, setExpiryDays] = useState('');
  const [note, setNote] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const promosQuery = useQuery({
    queryKey: ['admin', 'promo-codes'],
    queryFn: ({ signal }) => fetchAdminPromoCodes(signal),
    enabled: isAdmin,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const days = Number.parseInt(expiryDays, 10);
      const expiresAt =
        Number.isFinite(days) && days > 0
          ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
          : null;
      return createAdminPromoCode({
        code: code.trim() || undefined,
        reward_kind: rewardKind,
        reward_value: rewardValue.trim(),
        unlock_kind: rewardKind === 'unlock' ? unlockKind : undefined,
        max_uses: Math.max(1, Number.parseInt(maxUses, 10) || 1),
        expires_at: expiresAt,
        note: note.trim() || undefined,
      });
    },
    onSuccess: () => {
      setCode('');
      setNote('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'promo-codes'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (vars: { readonly id: string; readonly is_active: boolean }) =>
      patchAdminPromoCode(vars.id, { is_active: vars.is_active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'promo-codes'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAdminPromoCode(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'promo-codes'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const handleCopy = (id: string, value: string) => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(value);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  if (!isAdmin) {
    return (
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.tabs.promos')}</CardTitle>
          <CardDescription>{t('admin.settings.adminOnly')}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-4" data-testid="admin-promo-tab">
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Gift className="size-4 text-primary" aria-hidden="true" />
            <span>{t('admin.promos.createTitle')}</span>
          </CardTitle>
          <CardDescription>{t('admin.promos.createDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex gap-1.5 sm:col-span-2">
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder={t('admin.promos.codePlaceholder')}
                className="h-9 font-mono text-sm"
                data-testid="admin-promo-code-input"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0"
                onClick={() => setCode(generateLocalCode())}
              >
                <Dices className="size-3.5" aria-hidden="true" />
                <span>{t('admin.promos.generate')}</span>
              </Button>
            </div>

            <select
              aria-label={t('admin.promos.rewardKindLabel')}
              value={rewardKind}
              onChange={(e) => {
                const next = e.target.value as 'xp' | 'streak_freeze' | 'unlock';
                setRewardKind(next);
                if (next === 'xp') setRewardValue('500');
                else if (next === 'streak_freeze') setRewardValue('2');
                else setRewardValue('frame:neon_gold');
              }}
              className="h-9 rounded-lg border border-border bg-canvas px-3 text-xs text-foreground"
            >
              <option value="xp">{t('admin.promos.kindXp')}</option>
              <option value="streak_freeze">{t('admin.promos.kindFreeze')}</option>
              <option value="unlock">{t('admin.promos.kindUnlock')}</option>
            </select>

            {rewardKind === 'unlock' ? (
              <select
                aria-label={t('admin.promos.unlockKindLabel')}
                value={unlockKind}
                onChange={(e) => setUnlockKind(e.target.value as 'frame' | 'badge' | 'title')}
                className="h-9 rounded-lg border border-border bg-canvas px-3 text-xs text-foreground"
              >
                <option value="frame">{t('admin.unlocks.kindFrame')}</option>
                <option value="badge">{t('admin.unlocks.kindBadge')}</option>
                <option value="title">{t('admin.unlocks.kindTitle')}</option>
              </select>
            ) : null}

            <Input
              value={rewardValue}
              onChange={(e) => setRewardValue(e.target.value)}
              placeholder={t('admin.promos.valuePlaceholder')}
              className="h-9 font-mono text-sm"
            />
            <Input
              type="number"
              min={1}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              placeholder={t('admin.promos.maxUsesPlaceholder')}
              className="h-9 font-mono text-sm"
            />
            <Input
              type="number"
              min={1}
              value={expiryDays}
              onChange={(e) => setExpiryDays(e.target.value)}
              placeholder={t('admin.promos.expiryDaysPlaceholder')}
              className="h-9 font-mono text-sm"
            />
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('admin.promos.notePlaceholder')}
              className="h-9 text-sm sm:col-span-2"
            />
          </div>

          <div className="flex items-center gap-3">
            <Button
              size="sm"
              data-testid="admin-promo-create-btn"
              disabled={createMutation.isPending || !rewardValue.trim()}
              onClick={() => createMutation.mutate()}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t('admin.promos.create')}</span>
            </Button>
            {createMutation.isError ? (
              <span className="text-xs text-destructive">{createMutation.error.message}</span>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.promos.listTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {(promosQuery.data?.codes ?? []).map((promo) => (
            <div
              key={promo.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-foreground">{promo.code}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t('admin.promos.copyAria')}
                    onClick={() => handleCopy(promo.id, promo.code)}
                  >
                    {copiedId === promo.id ? (
                      <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    )}
                  </Button>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {promo.reward_kind}
                    {promo.unlock_kind ? `:${promo.unlock_kind}` : ''} = {promo.reward_value}
                  </Badge>
                  <Badge variant="secondary" className="font-mono text-[10px] tabular-nums">
                    {promo.used_count}/{promo.max_uses}
                  </Badge>
                  {!promo.is_active ? (
                    <Badge variant="destructive" className="text-[10px]">
                      {t('admin.announcements.inactive')}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {promo.note ? `${promo.note} · ` : ''}
                  {promo.expires_at
                    ? `${t('admin.promos.expiresAt')} ${new Date(promo.expires_at).toLocaleDateString()}`
                    : t('admin.promos.noExpiry')}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={toggleMutation.isPending}
                  onClick={() =>
                    toggleMutation.mutate({ id: promo.id, is_active: !promo.is_active })
                  }
                >
                  {promo.is_active
                    ? t('admin.announcements.deactivate')
                    : t('admin.announcements.activate')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(promo.id)}
                  aria-label={t('admin.promos.deleteAria')}
                >
                  <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
          {!promosQuery.isLoading && (promosQuery.data?.codes.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">{t('admin.empty')}</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
