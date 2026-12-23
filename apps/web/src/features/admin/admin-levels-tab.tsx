import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Check, Plus, RefreshCw, Save, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/stores/locale-store';
import {
  fetchAdminLevelProgression,
  type LevelRewardConfig,
  type LevelTierConfig,
  putAdminLevelProgression,
  syncAdminLevelProgression,
} from './admin-api';

type RewardKind = LevelRewardConfig['kind'];

export function AdminLevelsTab({ isAdmin }: { readonly isAdmin: boolean }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const progressionQuery = useQuery({
    queryKey: ['admin', 'level-progression'],
    queryFn: ({ signal }) => fetchAdminLevelProgression(signal),
    enabled: isAdmin,
    retry: false,
  });

  const [levels, setLevels] = useState<LevelTierConfig[]>([]);
  const [formulaBaseStep, setFormulaBaseStep] = useState('100');
  const [addingForLevel, setAddingForLevel] = useState<number | null>(null);
  const [rewardKind, setRewardKind] = useState<RewardKind>('frame');
  const [rewardItemId, setRewardItemId] = useState('');
  const [rewardAmount, setRewardAmount] = useState('1');
  const [rewardLabel, setRewardLabel] = useState('');
  const [savedToast, setSavedToast] = useState(false);
  const [syncResult, setSyncResult] = useState<{
    readonly updated_users: number;
    readonly granted_unlocks: number;
  } | null>(null);

  useEffect(() => {
    if (progressionQuery.data?.levels) {
      setLevels(
        progressionQuery.data.levels.map((tier) => ({
          level: tier.level,
          xp_required: tier.xp_required,
          rewards: tier.rewards.map((r) => ({ ...r })),
        })),
      );
    }
  }, [progressionQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => putAdminLevelProgression({ levels }),
    onSuccess: (updated) => {
      setLevels(
        updated.levels.map((tier) => ({
          level: tier.level,
          xp_required: tier.xp_required,
          rewards: tier.rewards.map((r) => ({ ...r })),
        })),
      );
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'level-progression'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const syncMutation = useMutation({
    mutationFn: () => syncAdminLevelProgression(),
    onSuccess: (res) => {
      setSyncResult(res);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  if (!isAdmin) {
    return (
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.tabs.levels')}</CardTitle>
          <CardDescription>{t('admin.settings.adminOnly')}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const updateTierXp = (level: number, xpValue: string) => {
    const parsed = Math.max(0, Number.parseInt(xpValue, 10) || 0);
    setLevels((prev) =>
      prev.map((tier) => (tier.level === level ? { ...tier, xp_required: parsed } : tier)),
    );
  };

  const handleAddLevel = () => {
    setLevels((prev) => {
      const last = prev[prev.length - 1];
      const nextLevel = last ? last.level + 1 : 1;
      const step = Math.max(10, Number.parseInt(formulaBaseStep, 10) || 100);
      const prevXp = last ? last.xp_required : 0;
      const nextXp = nextLevel === 1 ? 0 : prevXp + step * (nextLevel - 1);
      return [...prev, { level: nextLevel, xp_required: nextXp, rewards: [] }];
    });
  };

  const handleAutoFillFormula = () => {
    const step = Math.max(10, Number.parseInt(formulaBaseStep, 10) || 100);
    setLevels((prev) =>
      prev.map((tier) => ({
        ...tier,
        xp_required: tier.level <= 1 ? 0 : Math.round((step * (tier.level - 1) * tier.level) / 2),
      })),
    );
  };

  const handleAddReward = (level: number) => {
    const cleanLabel = rewardLabel.trim();
    if (!cleanLabel) return;
    let nextReward: LevelRewardConfig;
    if (rewardKind === 'streak_freeze') {
      const amt = Math.max(1, Math.min(99, Number.parseInt(rewardAmount, 10) || 1));
      nextReward = { kind: 'streak_freeze', amount: amt, label: cleanLabel };
    } else {
      const cleanItem = rewardItemId.trim();
      if (!cleanItem) return;
      nextReward = { kind: rewardKind, item_id: cleanItem, label: cleanLabel };
    }
    setLevels((prev) =>
      prev.map((tier) =>
        tier.level === level ? { ...tier, rewards: [...tier.rewards, nextReward] } : tier,
      ),
    );
    setAddingForLevel(null);
    setRewardItemId('');
    setRewardAmount('1');
    setRewardLabel('');
  };

  const handleRemoveReward = (level: number, index: number) => {
    setLevels((prev) =>
      prev.map((tier) =>
        tier.level === level
          ? { ...tier, rewards: tier.rewards.filter((_, idx) => idx !== index) }
          : tier,
      ),
    );
  };

  return (
    <div className="space-y-4" data-testid="admin-levels-tab">
      <Card className="border-border bg-surface">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Award className="size-4 text-primary" aria-hidden="true" />
              <span>{t('admin.levels.title')}</span>
            </CardTitle>
            <CardDescription>{t('admin.levels.description')}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-border bg-canvas/60 px-2 py-1">
              <span className="text-xs text-muted-foreground">{t('admin.levels.baseStep')}</span>
              <Input
                type="number"
                min={10}
                max={10000}
                value={formulaBaseStep}
                onChange={(e) => setFormulaBaseStep(e.target.value)}
                className="h-7 w-20 text-xs font-mono"
              />
              <Button size="sm" variant="outline" onClick={handleAutoFillFormula}>
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span>{t('admin.levels.autofill')}</span>
              </Button>
            </div>
            <Button size="sm" variant="outline" onClick={handleAddLevel}>
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t('admin.levels.addLevel')}</span>
            </Button>
            <Button
              size="sm"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || levels.length === 0}
            >
              {savedToast ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : (
                <Save className="size-3.5" aria-hidden="true" />
              )}
              <span>{savedToast ? t('admin.settings.saved') : t('admin.levels.save')}</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
            >
              <RefreshCw
                className={`size-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{t('admin.levels.syncPlayers')}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {saveMutation.isError ? (
            <p className="text-xs text-destructive">{t('admin.levels.saveError')}</p>
          ) : null}
          {syncResult ? (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500">
              {t('admin.levels.syncResult', {
                users: String(syncResult.updated_users),
                unlocks: String(syncResult.granted_unlocks),
              })}
            </p>
          ) : null}

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-canvas/80 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('admin.levels.colLevel')}</th>
                  <th className="px-3 py-2 font-medium">{t('admin.levels.colXp')}</th>
                  <th className="px-3 py-2 font-medium">{t('admin.levels.colDelta')}</th>
                  <th className="px-3 py-2 font-medium">{t('admin.levels.colRewards')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {levels.map((tier, idx) => {
                  const prevXp = idx > 0 ? (levels[idx - 1]?.xp_required ?? 0) : 0;
                  const deltaXp = Math.max(0, tier.xp_required - prevXp);
                  const isAdding = addingForLevel === tier.level;
                  return (
                    <tr key={tier.level} className="bg-surface/60 align-top">
                      <td className="px-3 py-2.5 font-mono font-semibold text-foreground">
                        Lv.{tier.level}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          value={tier.xp_required}
                          onChange={(e) => updateTierXp(tier.level, e.target.value)}
                          className="h-7 w-28 font-mono text-xs"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-muted-foreground">
                        {idx === 0 ? '—' : `+${deltaXp.toLocaleString()} XP`}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tier.rewards.map((reward, rIdx) => (
                            <Badge
                              key={`${tier.level}-${reward.kind}-${reward.item_id ?? reward.amount ?? rIdx}`}
                              variant="secondary"
                              className="inline-flex items-center gap-1 pr-1 text-[11px]"
                            >
                              <span className="font-mono uppercase text-[10px] text-muted-foreground">
                                {reward.kind}
                              </span>
                              <span>{reward.label}</span>
                              {reward.kind === 'streak_freeze' ? (
                                <span className="font-mono">×{reward.amount ?? 1}</span>
                              ) : reward.item_id ? (
                                <span className="font-mono text-muted-foreground">
                                  ({reward.item_id})
                                </span>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => handleRemoveReward(tier.level, rIdx)}
                                aria-label={t('admin.levels.removeRewardAria')}
                                className="ml-0.5 rounded p-0.5 hover:bg-destructive/20 hover:text-destructive cursor-pointer"
                              >
                                <X className="size-3" aria-hidden="true" />
                              </button>
                            </Badge>
                          ))}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setAddingForLevel(isAdding ? null : tier.level)}
                          >
                            <Plus className="size-3" aria-hidden="true" />
                            <span>{t('admin.levels.addReward')}</span>
                          </Button>
                        </div>

                        {isAdding ? (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-canvas/80 p-2">
                            <select
                              value={rewardKind}
                              onChange={(e) => setRewardKind(e.target.value as RewardKind)}
                              className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                            >
                              <option value="frame">{t('admin.unlocks.kindFrame')}</option>
                              <option value="badge">{t('admin.unlocks.kindBadge')}</option>
                              <option value="title">{t('admin.unlocks.kindTitle')}</option>
                              <option value="streak_freeze">{t('admin.promos.kindFreeze')}</option>
                            </select>
                            {rewardKind === 'streak_freeze' ? (
                              <Input
                                type="number"
                                min={1}
                                max={99}
                                value={rewardAmount}
                                onChange={(e) => setRewardAmount(e.target.value)}
                                placeholder="1"
                                className="h-7 w-16 font-mono text-xs"
                              />
                            ) : (
                              <Input
                                value={rewardItemId}
                                onChange={(e) => setRewardItemId(e.target.value)}
                                placeholder={t('admin.levels.itemIdPlaceholder')}
                                className="h-7 w-36 font-mono text-xs"
                              />
                            )}
                            <Input
                              value={rewardLabel}
                              onChange={(e) => setRewardLabel(e.target.value)}
                              placeholder={t('admin.levels.labelPlaceholder')}
                              className="h-7 w-40 text-xs"
                            />
                            <Button
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              onClick={() => handleAddReward(tier.level)}
                            >
                              {t('admin.levels.confirmReward')}
                            </Button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
