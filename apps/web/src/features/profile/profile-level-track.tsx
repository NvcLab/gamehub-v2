import { Check, Sparkles, Trophy } from 'lucide-react';
import { type CosmeticItemDto, getCosmeticLocalizedName } from '@/components/profile-cosmetics';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { LevelProgressionConfig, LevelStatsResponse } from '@/features/admin/admin-api';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

interface ProfileLevelTrackProps {
  readonly tiers: LevelProgressionConfig['levels'];
  readonly currentLevel: number;
  readonly levelStats?: LevelStatsResponse;
  readonly levelPercentByLevel: ReadonlyMap<number, number>;
  readonly cosmeticsById: ReadonlyMap<string, CosmeticItemDto>;
}

export function ProfileLevelTrack({
  tiers,
  currentLevel,
  levelStats,
  levelPercentByLevel,
  cosmeticsById,
}: ProfileLevelTrackProps) {
  const { locale, t } = useI18n();

  if (tiers.length === 0) {
    return null;
  }

  return (
    <Card id="profile-levels" className="rounded-2xl" data-testid="profile-level-track">
      <CardHeader className="space-y-1 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Trophy className="size-4 text-primary" aria-hidden="true" />
            <span>{t('profile.levelTrack.title')}</span>
          </CardTitle>
          {levelStats && levelStats.total_users > 0 ? (
            <Badge variant="outline" className="font-mono text-[11px] tabular-nums">
              {t('profile.levelTrack.totalPlayers', { count: levelStats.total_users })}
            </Badge>
          ) : null}
        </div>
        <CardDescription>{t('profile.levelTrack.subtitle')}</CardDescription>
      </CardHeader>

      <CardContent className="pt-0">
        <div className="flex gap-2.5 overflow-x-auto pb-2 [scrollbar-width:thin]">
          {tiers.map((tier) => {
            const reached = currentLevel >= tier.level;
            const isCurrent = currentLevel === tier.level;
            const percent = levelPercentByLevel.get(tier.level);

            return (
              <div
                key={tier.level}
                data-testid={`level-track-tier-${tier.level}`}
                className={`flex w-40 shrink-0 flex-col justify-between gap-2 rounded-xl border p-3 transition-all ${
                  isCurrent
                    ? 'border-primary bg-primary/10 shadow-xs ring-1 ring-primary/30'
                    : reached
                      ? 'border-emerald-500/35 bg-emerald-500/5'
                      : 'border-border/80 bg-canvas/60 opacity-80'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-xs font-bold text-foreground tabular-nums">
                      {t('profile.levelBadge' as LocaleKey, { level: tier.level })}
                    </span>
                    {isCurrent ? (
                      <span className="rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-foreground">
                        {locale === 'ru' ? 'Сейчас' : 'Now'}
                      </span>
                    ) : reached ? (
                      <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
                    ) : null}
                  </div>

                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {tier.xp_required.toLocaleString()} XP
                  </p>
                </div>

                {tier.rewards.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {tier.rewards.map((reward) => {
                      const fullId = reward.item_id?.includes(':')
                        ? reward.item_id
                        : reward.item_id
                          ? `${reward.kind}:${reward.item_id}`
                          : null;
                      const cosmeticMeta = fullId ? cosmeticsById.get(fullId) : undefined;
                      const label = cosmeticMeta
                        ? getCosmeticLocalizedName(cosmeticMeta, locale)
                        : reward.label;
                      return (
                        <Badge
                          key={`${tier.level}-${reward.kind}-${reward.item_id ?? reward.label}`}
                          variant="secondary"
                          className="max-w-full text-[10px] leading-tight"
                        >
                          <Sparkles
                            className="mr-0.5 size-2.5 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                          <span className="truncate">{label}</span>
                        </Badge>
                      );
                    })}
                  </div>
                ) : (
                  <div className="h-4" aria-hidden="true" />
                )}

                {typeof percent === 'number' && (levelStats?.total_users ?? 0) > 0 ? (
                  <span
                    data-testid={`level-track-percent-${tier.level}`}
                    className="inline-flex w-fit items-center rounded-md border border-border/70 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
                  >
                    {t('profile.levelTrack.playerPercent', {
                      percent: Number.isInteger(percent) ? String(percent) : percent.toFixed(1),
                    })}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
