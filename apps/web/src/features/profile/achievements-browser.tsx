import { Award, CheckCircle2, Lock, Pin, PinOff, Sparkles, Trophy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { AchievementItemDto } from '@/lib/api';
import type { CatalogGameItem } from '@/lib/game-catalog';
import { resolveGameIcon } from '@/lib/game-catalog';
import { useI18n } from '@/stores/locale-store';

type StatusFilter = 'all' | 'unlocked' | 'locked';

export interface AchievementsBrowserProps {
  readonly items: readonly AchievementItemDto[];
  readonly total: number;
  readonly unlockedCount: number;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry: () => void;
  readonly gamesBySlug: ReadonlyMap<string, CatalogGameItem>;
  readonly pinnedIds: readonly string[];
  readonly canPin: boolean;
  readonly isSavingPin: boolean;
  readonly onTogglePin: (achievementId: string) => void;
}

function resolveTierProgress(item: AchievementItemDto): {
  readonly currentTier: number;
  readonly target: number;
  readonly percent: number;
} | null {
  if (item.kind !== 'tiered' || !item.tiers || item.tiers.length === 0) {
    return null;
  }
  const sorted = [...item.tiers].sort((a, b) => a.tier - b.tier);
  const nextTier =
    sorted.find((tier) => tier.tier > item.tier_unlocked) ?? sorted[sorted.length - 1];
  if (!nextTier || nextTier.target <= 0) {
    return null;
  }
  const percent = Math.min(
    100,
    Math.max(0, Math.round((item.progress_value / nextTier.target) * 100)),
  );
  return {
    currentTier: Math.max(item.tier_unlocked, 0),
    target: nextTier.target,
    percent,
  };
}

export function AchievementsBrowser({
  items,
  total,
  unlockedCount,
  isLoading,
  isError,
  onRetry,
  gamesBySlug,
  pinnedIds,
  canPin,
  isSavingPin,
  onTogglePin,
}: AchievementsBrowserProps) {
  const { locale, t } = useI18n();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [gameFilter, setGameFilter] = useState<string>('all');

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const gameFilterOptions = useMemo(() => {
    const slugs = new Set<string>();
    let hasPlatform = false;
    for (const item of items) {
      if (item.game_slug) {
        slugs.add(item.game_slug);
      } else {
        hasPlatform = true;
      }
    }
    return {
      hasPlatform,
      slugs: [...slugs].sort(),
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (statusFilter === 'unlocked' && !item.unlocked) {
        return false;
      }
      if (statusFilter === 'locked' && item.unlocked) {
        return false;
      }
      if (gameFilter === 'platform' && item.game_slug) {
        return false;
      }
      if (gameFilter !== 'all' && gameFilter !== 'platform' && item.game_slug !== gameFilter) {
        return false;
      }
      return true;
    });
  }, [gameFilter, items, statusFilter]);

  return (
    <Card data-testid="profile-achievements-browser">
      <CardHeader className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{t('profile.achievements.title')}</CardTitle>
          </div>
          <span
            data-testid="achievements-summary-count"
            className="font-mono text-xs text-muted-foreground tabular-nums"
          >
            {t('profile.achievements.summary', { unlocked: unlockedCount, total })}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <fieldset
            className="flex flex-wrap items-center gap-1.5 border-0 p-0 m-0"
            aria-label={t('profile.achievements.title')}
          >
            {(['all', 'unlocked', 'locked'] as const).map((filter) => (
              <Button
                key={filter}
                variant={statusFilter === filter ? 'default' : 'outline'}
                size="sm"
                onClick={() => setStatusFilter(filter)}
                data-testid={`achievements-filter-${filter}`}
                className="h-8 px-3 text-xs"
              >
                {t(`profile.achievements.filter.${filter}`)}
              </Button>
            ))}
          </fieldset>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant={gameFilter === 'all' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setGameFilter('all')}
              data-testid="achievements-game-all"
              className="h-8 px-2.5 text-xs"
            >
              {t('profile.achievements.gameAll')}
            </Button>
            {gameFilterOptions.hasPlatform ? (
              <Button
                variant={gameFilter === 'platform' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setGameFilter('platform')}
                data-testid="achievements-game-platform"
                className="h-8 px-2.5 text-xs"
              >
                {t('profile.achievements.gamePlatform')}
              </Button>
            ) : null}
            {gameFilterOptions.slugs.map((slug) => {
              const game = gamesBySlug.get(slug);
              const label = game ? (game.localized[locale] ?? game.localized.en).title : slug;
              return (
                <Button
                  key={slug}
                  variant={gameFilter === slug ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() => setGameFilter(slug)}
                  data-testid={`achievements-game-${slug}`}
                  className="h-8 px-2.5 text-xs"
                >
                  {label}
                </Button>
              );
            })}
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {[1, 2, 3, 4].map((slot) => (
              <div
                key={slot}
                className="h-28 rounded-xl border border-border bg-canvas/60 animate-pulse"
              />
            ))}
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <p className="text-xs text-muted-foreground">{t('profile.achievements.error')}</p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              {t('profile.achievements.retry')}
            </Button>
          </div>
        ) : filteredItems.length === 0 ? (
          <p
            className="py-8 text-center text-xs text-muted-foreground"
            data-testid="achievements-empty"
          >
            {t('profile.achievements.empty')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredItems.map((item) => {
              const game = item.game_slug ? gamesBySlug.get(item.game_slug) : undefined;
              const accent = game?.accent ?? 'indigo';
              const isHiddenSecret = item.is_hidden && !item.unlocked;
              const Icon = isHiddenSecret ? Lock : resolveGameIcon(item.icon || 'Award');
              const copy = item.locales[locale] ?? item.locales.en;
              const title = isHiddenSecret ? t('profile.achievements.hiddenTitle') : copy.title;
              const description = isHiddenSecret
                ? t('profile.achievements.hiddenDescription')
                : copy.description;
              const tierInfo = isHiddenSecret ? null : resolveTierProgress(item);
              const isPinned = pinnedSet.has(item.id);
              const pinDisabled = isSavingPin || (!isPinned && pinnedIds.length >= 3);

              return (
                <div
                  key={item.id}
                  data-game-accent={accent}
                  data-testid={`achievement-card-${item.id}`}
                  className={`relative flex flex-col justify-between gap-3 overflow-hidden rounded-xl border border-border px-4 py-3.5 pl-5 ${
                    item.unlocked ? 'bg-canvas/80' : 'bg-canvas/40 opacity-85'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="game-accent-rail absolute inset-y-0 left-0 w-[3px]"
                  />

                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border ${
                          item.unlocked
                            ? 'game-accent-surface'
                            : 'border-border bg-elevated text-muted-foreground'
                        }`}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-semibold text-foreground leading-snug">
                            {title}
                          </h3>
                          {item.unlocked ? (
                            <CheckCircle2
                              className="size-3.5 text-emerald-500 shrink-0"
                              aria-hidden="true"
                            />
                          ) : null}
                        </div>
                        <CardDescription className="text-xs leading-relaxed">
                          {description}
                        </CardDescription>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        data-testid={`achievement-rarity-${item.id}`}
                        className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums"
                      >
                        {t('profile.achievements.rarity', {
                          percent: item.rarity_percent.toFixed(1),
                        })}
                      </span>
                      {!isHiddenSecret && item.xp_reward > 0 ? (
                        <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
                          <Sparkles className="size-2.5" aria-hidden="true" />
                          <span>+{item.xp_reward} XP</span>
                        </Badge>
                      ) : null}
                    </div>
                  </div>

                  {tierInfo ? (
                    <div className="space-y-1.5" data-testid={`achievement-tier-${item.id}`}>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-mono tabular-nums">
                          {t('profile.achievements.tierProgress', {
                            tier: tierInfo.currentTier,
                            current: item.progress_value,
                            target: tierInfo.target,
                          })}
                        </span>
                        <span className="font-mono tabular-nums">{tierInfo.percent}%</span>
                      </div>
                      <Progress value={tierInfo.percent} aria-label={title} />
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Award className="size-3" aria-hidden="true" />
                      <span>
                        {game
                          ? (game.localized[locale] ?? game.localized.en).title
                          : t('profile.achievements.gamePlatform')}
                      </span>
                    </span>

                    {canPin && item.unlocked ? (
                      <Button
                        variant={isPinned ? 'secondary' : 'outline'}
                        size="sm"
                        disabled={pinDisabled}
                        onClick={() => onTogglePin(item.id)}
                        data-testid={`pin-achievement-${item.id}`}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {isPinned ? (
                          <>
                            <PinOff className="size-3" aria-hidden="true" />
                            <span>{t('profile.showcase.pinned')}</span>
                          </>
                        ) : (
                          <>
                            <Pin className="size-3" aria-hidden="true" />
                            <span>
                              {pinnedIds.length >= 3
                                ? t('profile.showcase.full')
                                : t('profile.showcase.pin')}
                            </span>
                          </>
                        )}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
