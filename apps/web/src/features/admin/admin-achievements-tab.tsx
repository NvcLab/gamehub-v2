import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, Search, Trash2, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getCatalogGames } from '@/lib/game-catalog';
import { useI18n } from '@/stores/locale-store';
import {
  type AdminAchievementKind,
  type AdminAchievementRow,
  createAdminAchievement,
  deleteAdminAchievement,
  fetchAdminAchievements,
  patchAdminAchievement,
} from './admin-api';

interface AchievementEditDraft {
  readonly ruTitle: string;
  readonly ruDescription: string;
  readonly enTitle: string;
  readonly enDescription: string;
  readonly xpReward: string;
  readonly icon: string;
}

function buildDraftFromRow(row: AdminAchievementRow): AchievementEditDraft {
  return {
    ruTitle: row.locales_json?.ru?.title ?? '',
    ruDescription: row.locales_json?.ru?.description ?? '',
    enTitle: row.locales_json?.en?.title ?? '',
    enDescription: row.locales_json?.en?.description ?? '',
    xpReward: String(row.xp_reward),
    icon: row.icon,
  };
}

export interface AdminAchievementsTabProps {
  readonly isAdmin: boolean;
}

export function AdminAchievementsTab({ isAdmin }: AdminAchievementsTabProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const catalogGames = useMemo(() => getCatalogGames(), []);

  const [searchQuery, setSearchQuery] = useState('');
  const [gameFilter, setGameFilter] = useState<string>('all');

  // Create form state
  const [newId, setNewId] = useState('');
  const [newGameSlug, setNewGameSlug] = useState<string>('');
  const [newKind, setNewKind] = useState<AdminAchievementKind>('one_shot');
  const [newXpReward, setNewXpReward] = useState('50');
  const [newIcon, setNewIcon] = useState('trophy');
  const [newRuTitle, setNewRuTitle] = useState('');
  const [newRuDescription, setNewRuDescription] = useState('');
  const [newEnTitle, setNewEnTitle] = useState('');
  const [newEnDescription, setNewEnDescription] = useState('');
  const [newRuleMetric, setNewRuleMetric] = useState('score');
  const [newRuleOp, setNewRuleOp] = useState('>=');
  const [newRuleTarget, setNewRuleTarget] = useState('1000');
  const [formError, setFormError] = useState<string | null>(null);

  // Per-row edit drafts
  const [drafts, setDrafts] = useState<Record<string, AchievementEditDraft>>({});

  const achievementsQuery = useQuery({
    queryKey: ['admin', 'achievements'],
    queryFn: ({ signal }) => fetchAdminAchievements(signal),
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: createAdminAchievement,
    onSuccess: () => {
      setNewId('');
      setNewRuTitle('');
      setNewRuDescription('');
      setNewEnTitle('');
      setNewEnDescription('');
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'achievements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : t('admin.achievements.saveError'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: (vars: {
      readonly id: string;
      readonly draft: AchievementEditDraft;
      readonly existing: AdminAchievementRow;
    }) => {
      const parsedXp = Number.parseInt(vars.draft.xpReward, 10);
      return patchAdminAchievement(vars.id, {
        xp_reward: Number.isFinite(parsedXp) && parsedXp >= 0 ? parsedXp : vars.existing.xp_reward,
        icon: vars.draft.icon.trim() || vars.existing.icon,
        locales_json: {
          ...vars.existing.locales_json,
          ru: {
            title: vars.draft.ruTitle.trim(),
            description: vars.draft.ruDescription.trim(),
          },
          en: {
            title: vars.draft.enTitle.trim(),
            description: vars.draft.enDescription.trim(),
          },
        },
      });
    },
    onSuccess: (_, vars) => {
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[vars.id];
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'achievements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAdminAchievement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'achievements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const achievements = achievementsQuery.data?.achievements ?? [];

  const filteredAchievements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return achievements.filter((row) => {
      if (gameFilter === 'platform' && row.game_slug !== null) {
        return false;
      }
      if (gameFilter !== 'all' && gameFilter !== 'platform' && row.game_slug !== gameFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const haystack = [
        row.id,
        row.game_slug ?? 'platform',
        row.locales_json?.ru?.title ?? '',
        row.locales_json?.en?.title ?? '',
        row.locales_json?.ru?.description ?? '',
        row.locales_json?.en?.description ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [achievements, gameFilter, searchQuery]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const id = newId.trim();
    if (!id) {
      setFormError(t('admin.achievements.idRequired'));
      return;
    }
    const xpReward = Number.parseInt(newXpReward, 10);
    const targetNum = Number(newRuleTarget);
    createMutation.mutate({
      id,
      game_slug: newGameSlug || null,
      kind: newKind,
      xp_reward: Number.isFinite(xpReward) && xpReward >= 0 ? xpReward : 50,
      icon: newIcon.trim() || 'trophy',
      rule_json: {
        metric: newRuleMetric.trim() || 'score',
        op: newRuleOp,
        target: Number.isFinite(targetNum) ? targetNum : 1,
      },
      tiers_json: [],
      locales_json: {
        ru: {
          title: newRuTitle.trim() || id,
          description: newRuDescription.trim(),
        },
        en: {
          title: newEnTitle.trim() || id,
          description: newEnDescription.trim(),
        },
      },
    });
  };

  const updateDraft = (row: AdminAchievementRow, patch: Partial<AchievementEditDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [row.id]: {
        ...(prev[row.id] ?? buildDraftFromRow(row)),
        ...patch,
      },
    }));
  };

  return (
    <div className="space-y-4" data-testid="admin-achievements-tab">
      {isAdmin ? (
        <Card className="border-border bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="size-4 text-primary" aria-hidden="true" />
              <span>{t('admin.achievements.createTitle')}</span>
            </CardTitle>
            <CardDescription className="text-xs">
              {t('admin.achievements.createDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-1">
                  <label htmlFor="ach-new-id" className="text-xs text-muted-foreground">
                    {t('admin.achievements.fieldId')}
                  </label>
                  <Input
                    id="ach-new-id"
                    value={newId}
                    onChange={(e) => setNewId(e.target.value)}
                    placeholder="snake_score_500"
                    className="h-9 font-mono text-xs"
                    required
                  />
                </div>

                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    {t('admin.achievements.fieldGame')}
                  </span>
                  <select
                    value={newGameSlug}
                    onChange={(e) => setNewGameSlug(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                  >
                    <option value="">{t('admin.achievements.platformScope')}</option>
                    {catalogGames.map((g) => (
                      <option key={g.slug} value={g.slug}>
                        {g.localized[locale]?.title ?? g.localized.en.title} ({g.slug})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    {t('admin.achievements.fieldKind')}
                  </span>
                  <select
                    value={newKind}
                    onChange={(e) => setNewKind(e.target.value as AdminAchievementKind)}
                    className="flex h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                  >
                    <option value="one_shot">one_shot</option>
                    <option value="tiered">tiered</option>
                    <option value="secret">secret</option>
                  </select>
                </label>

                <div className="space-y-1">
                  <label htmlFor="ach-new-xp" className="text-xs text-muted-foreground">
                    {t('admin.achievements.fieldXp')}
                  </label>
                  <Input
                    id="ach-new-xp"
                    type="number"
                    min={0}
                    value={newXpReward}
                    onChange={(e) => setNewXpReward(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="ach-new-icon" className="text-xs text-muted-foreground">
                    {t('admin.achievements.fieldIcon')}
                  </label>
                  <Input
                    id="ach-new-icon"
                    value={newIcon}
                    onChange={(e) => setNewIcon(e.target.value)}
                    placeholder="trophy"
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2 rounded-lg border border-border bg-canvas/50 p-3">
                  <p className="text-xs font-medium text-foreground">RU</p>
                  <Input
                    value={newRuTitle}
                    onChange={(e) => setNewRuTitle(e.target.value)}
                    placeholder={t('admin.achievements.ruTitlePlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={newRuDescription}
                    onChange={(e) => setNewRuDescription(e.target.value)}
                    placeholder={t('admin.achievements.ruDescPlaceholder')}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-2 rounded-lg border border-border bg-canvas/50 p-3">
                  <p className="text-xs font-medium text-foreground">EN</p>
                  <Input
                    value={newEnTitle}
                    onChange={(e) => setNewEnTitle(e.target.value)}
                    placeholder={t('admin.achievements.enTitlePlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={newEnDescription}
                    onChange={(e) => setNewEnDescription(e.target.value)}
                    placeholder={t('admin.achievements.enDescPlaceholder')}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="ach-new-metric" className="text-xs text-muted-foreground">
                    {t('admin.achievements.ruleMetric')}
                  </label>
                  <Input
                    id="ach-new-metric"
                    value={newRuleMetric}
                    onChange={(e) => setNewRuleMetric(e.target.value)}
                    placeholder="score"
                    className="h-8 font-mono text-xs"
                  />
                </div>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    {t('admin.achievements.ruleOp')}
                  </span>
                  <select
                    value={newRuleOp}
                    onChange={(e) => setNewRuleOp(e.target.value)}
                    className="flex h-8 w-full rounded-md border border-border bg-canvas px-2 text-xs font-mono text-foreground"
                  >
                    <option value=">=">&gt;=</option>
                    <option value=">">&gt;</option>
                    <option value="==">==</option>
                    <option value="<=">&lt;=</option>
                    <option value="<">&lt;</option>
                  </select>
                </label>
                <div className="space-y-1">
                  <label htmlFor="ach-new-target" className="text-xs text-muted-foreground">
                    {t('admin.achievements.ruleTarget')}
                  </label>
                  <Input
                    id="ach-new-target"
                    type="number"
                    value={newRuleTarget}
                    onChange={(e) => setNewRuleTarget(e.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                </div>
              </div>

              {formError ? <p className="text-xs text-destructive">{formError}</p> : null}

              <Button type="submit" size="sm" disabled={createMutation.isPending}>
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{t('admin.achievements.createButton')}</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-border bg-surface">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="size-4 text-primary" aria-hidden="true" />
              <span>{t('admin.achievements.listTitle')}</span>
              <Badge variant="outline" className="font-mono text-[11px]">
                {filteredAchievements.length}
              </Badge>
            </CardTitle>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('admin.achievements.searchPlaceholder')}
                className="h-8 w-52 pl-8 text-xs"
              />
            </div>

            <select
              aria-label={t('admin.achievements.fieldGame')}
              value={gameFilter}
              onChange={(e) => setGameFilter(e.target.value)}
              className="flex h-8 rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
            >
              <option value="all">{t('admin.ops.allGames')}</option>
              <option value="platform">{t('admin.achievements.platformScope')}</option>
              {catalogGames.map((g) => (
                <option key={g.slug} value={g.slug}>
                  {g.localized[locale]?.title ?? g.localized.en.title}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {filteredAchievements.map((row) => {
            const draft = drafts[row.id] ?? buildDraftFromRow(row);
            return (
              <div
                key={row.id}
                className="space-y-2.5 rounded-lg border border-border bg-canvas/60 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {row.id}
                    </span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {row.game_slug ?? t('admin.achievements.platformScope')}
                    </Badge>
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {row.kind}
                    </Badge>
                  </div>

                  {isAdmin ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: row.id,
                            draft,
                            existing: row,
                          })
                        }
                      >
                        <Save className="size-3.5" aria-hidden="true" />
                        <span>{t('admin.levels.save')}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(row.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <Input
                    value={draft.ruTitle}
                    disabled={!isAdmin}
                    onChange={(e) => updateDraft(row, { ruTitle: e.target.value })}
                    placeholder={t('admin.achievements.ruTitlePlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={draft.ruDescription}
                    disabled={!isAdmin}
                    onChange={(e) => updateDraft(row, { ruDescription: e.target.value })}
                    placeholder={t('admin.achievements.ruDescPlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={draft.enTitle}
                    disabled={!isAdmin}
                    onChange={(e) => updateDraft(row, { enTitle: e.target.value })}
                    placeholder={t('admin.achievements.enTitlePlaceholder')}
                    className="h-8 text-xs"
                  />
                  <Input
                    value={draft.enDescription}
                    disabled={!isAdmin}
                    onChange={(e) => updateDraft(row, { enDescription: e.target.value })}
                    placeholder={t('admin.achievements.enDescPlaceholder')}
                    className="h-8 text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <label htmlFor={`ach-xp-${row.id}`}>{t('admin.achievements.fieldXp')}:</label>
                    <Input
                      id={`ach-xp-${row.id}`}
                      type="number"
                      min={0}
                      value={draft.xpReward}
                      disabled={!isAdmin}
                      onChange={(e) => updateDraft(row, { xpReward: e.target.value })}
                      className="h-7 w-24 font-mono text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <label htmlFor={`ach-icon-${row.id}`}>
                      {t('admin.achievements.fieldIcon')}:
                    </label>
                    <Input
                      id={`ach-icon-${row.id}`}
                      value={draft.icon}
                      disabled={!isAdmin}
                      onChange={(e) => updateDraft(row, { icon: e.target.value })}
                      className="h-7 w-32 font-mono text-xs"
                    />
                  </div>
                </div>
              </div>
            );
          })}

          {!achievementsQuery.isLoading && filteredAchievements.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('admin.empty')}</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
