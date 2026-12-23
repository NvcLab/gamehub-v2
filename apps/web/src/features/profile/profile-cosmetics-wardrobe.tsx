import { Check, Palette, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  type CosmeticItemDto,
  getCosmeticLocalizedName,
  ProfileBannerBackground,
} from '@/components/profile-cosmetics';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  formatUnlockLabel,
  type ParsedProfileCustomizations,
} from '@/features/profile/profile-utils';
import { useI18n } from '@/stores/locale-store';

interface ProfileCosmeticsWardrobeProps {
  readonly availableUnlocks: readonly string[];
  readonly backgroundUnlocks: readonly string[];
  readonly frameUnlocks: readonly string[];
  readonly titleUnlocks: readonly string[];
  readonly badgeUnlocks: readonly string[];
  readonly cosmeticsById: ReadonlyMap<string, CosmeticItemDto>;
  readonly customizations: ParsedProfileCustomizations;
  readonly isPending: boolean;
  readonly onSelectBackground: (id: string | null) => void;
  readonly onSelectFrame: (id: string | null) => void;
  readonly onSelectTitle: (id: string | null) => void;
  readonly onSelectBadge: (id: string | null) => void;
}

export function ProfileCosmeticsWardrobe({
  availableUnlocks,
  backgroundUnlocks,
  frameUnlocks,
  titleUnlocks,
  badgeUnlocks,
  cosmeticsById,
  customizations,
  isPending,
  onSelectBackground,
  onSelectFrame,
  onSelectTitle,
  onSelectBadge,
}: ProfileCosmeticsWardrobeProps) {
  const { locale, t } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesQuery = useMemo(() => {
    if (!normalizedQuery) {
      return () => true;
    }
    return (id: string) => {
      const meta = cosmeticsById.get(id);
      const label = meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(id);
      return (
        label.toLowerCase().includes(normalizedQuery) || id.toLowerCase().includes(normalizedQuery)
      );
    };
  }, [cosmeticsById, locale, normalizedQuery]);

  const filteredBackgrounds = useMemo(
    () => backgroundUnlocks.filter(matchesQuery),
    [backgroundUnlocks, matchesQuery],
  );
  const filteredFrames = useMemo(
    () => frameUnlocks.filter(matchesQuery),
    [frameUnlocks, matchesQuery],
  );
  const filteredTitles = useMemo(
    () => titleUnlocks.filter(matchesQuery),
    [titleUnlocks, matchesQuery],
  );
  const filteredBadges = useMemo(
    () => badgeUnlocks.filter(matchesQuery),
    [badgeUnlocks, matchesQuery],
  );

  return (
    <Card id="profile-wardrobe" className="rounded-2xl" data-testid="profile-cosmetics-picker">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Palette className="size-4 text-primary" aria-hidden="true" />
              <CardTitle>{t('profile.cosmetics.title')}</CardTitle>
              {availableUnlocks.length > 0 ? (
                <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                  {availableUnlocks.length}
                </Badge>
              ) : null}
            </div>
            <CardDescription>{t('profile.cosmetics.subtitle')}</CardDescription>
          </div>

          {availableUnlocks.length > 8 ? (
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={locale === 'ru' ? 'Поиск оформления...' : 'Filter cosmetics...'}
                className="h-8 pl-8 text-xs"
              />
            </div>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {availableUnlocks.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="profile-cosmetics-empty">
            {t('profile.cosmetics.empty')}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Backgrounds */}
            <div className="space-y-2.5 rounded-xl border border-border/70 bg-canvas/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  {t('profile.cosmetics.backgroundsLabel')}
                </p>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {filteredBackgrounds.length}
                </span>
              </div>
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
                <Button
                  variant={customizations.selectedBackground === null ? 'default' : 'outline'}
                  size="sm"
                  disabled={isPending}
                  onClick={() => onSelectBackground(null)}
                  data-testid="cosmetic-background-default"
                  className="h-9 text-xs"
                >
                  {customizations.selectedBackground === null ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : null}
                  <span>{t('profile.cosmetics.defaultBackground')}</span>
                </Button>
                {filteredBackgrounds.map((bgId) => {
                  const meta = cosmeticsById.get(bgId);
                  const active = customizations.selectedBackground === bgId;
                  return (
                    <Button
                      key={bgId}
                      variant={active ? 'default' : 'outline'}
                      size="sm"
                      disabled={isPending}
                      onClick={() => onSelectBackground(bgId)}
                      data-testid={`cosmetic-background-${bgId}`}
                      className="h-9 gap-2 text-xs"
                    >
                      {meta ? (
                        <span className="h-4 w-6 shrink-0 overflow-hidden rounded border border-border/70">
                          <ProfileBannerBackground background={meta} className="h-full w-full" />
                        </span>
                      ) : null}
                      <span>
                        {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(bgId)}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Frames */}
            <div className="space-y-2.5 rounded-xl border border-border/70 bg-canvas/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  {t('profile.cosmetics.framesLabel')}
                </p>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {filteredFrames.length}
                </span>
              </div>
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
                <Button
                  variant={customizations.selectedFrame === null ? 'default' : 'outline'}
                  size="sm"
                  disabled={isPending}
                  onClick={() => onSelectFrame(null)}
                  data-testid="cosmetic-frame-default"
                  className="h-9 text-xs"
                >
                  {customizations.selectedFrame === null ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : null}
                  <span>{t('profile.cosmetics.defaultFrame')}</span>
                </Button>
                {filteredFrames.map((frameId) => {
                  const meta = cosmeticsById.get(frameId);
                  const active = customizations.selectedFrame === frameId;
                  return (
                    <Button
                      key={frameId}
                      variant={active ? 'default' : 'outline'}
                      size="sm"
                      disabled={isPending}
                      onClick={() => onSelectFrame(frameId)}
                      data-testid={`cosmetic-frame-${frameId}`}
                      className="h-9 gap-2 text-xs"
                    >
                      {meta?.style_json.primaryColor ? (
                        <span
                          aria-hidden="true"
                          className="size-3.5 shrink-0 rounded-full border border-border/80"
                          style={{
                            background: `linear-gradient(135deg, ${meta.style_json.primaryColor}, ${meta.style_json.secondaryColor ?? meta.style_json.primaryColor})`,
                          }}
                        />
                      ) : null}
                      <span>
                        {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(frameId)}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Titles */}
            <div className="space-y-2.5 rounded-xl border border-border/70 bg-canvas/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  {t('profile.cosmetics.titlesLabel')}
                </p>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {filteredTitles.length}
                </span>
              </div>
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
                <Button
                  variant={customizations.selectedTitle === null ? 'default' : 'outline'}
                  size="sm"
                  disabled={isPending}
                  onClick={() => onSelectTitle(null)}
                  data-testid="cosmetic-title-none"
                  className="h-9 text-xs"
                >
                  {customizations.selectedTitle === null ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : null}
                  <span>{t('profile.cosmetics.noTitle')}</span>
                </Button>
                {filteredTitles.map((titleId) => {
                  const meta = cosmeticsById.get(titleId);
                  const active = customizations.selectedTitle === titleId;
                  return (
                    <Button
                      key={titleId}
                      variant={active ? 'default' : 'outline'}
                      size="sm"
                      disabled={isPending}
                      onClick={() => onSelectTitle(titleId)}
                      data-testid={`cosmetic-title-${titleId}`}
                      className="h-9 text-xs"
                    >
                      {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(titleId)}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* Badges */}
            <div className="space-y-2.5 rounded-xl border border-border/70 bg-canvas/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  {t('profile.cosmetics.badgesLabel')}
                </p>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {filteredBadges.length}
                </span>
              </div>
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
                <Button
                  variant={customizations.selectedBadge === null ? 'default' : 'outline'}
                  size="sm"
                  disabled={isPending}
                  onClick={() => onSelectBadge(null)}
                  data-testid="cosmetic-badge-none"
                  className="h-9 text-xs"
                >
                  {customizations.selectedBadge === null ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : null}
                  <span>{t('profile.cosmetics.noBadge')}</span>
                </Button>
                {filteredBadges.map((badgeId) => {
                  const meta = cosmeticsById.get(badgeId);
                  const active = customizations.selectedBadge === badgeId;
                  return (
                    <Button
                      key={badgeId}
                      variant={active ? 'default' : 'outline'}
                      size="sm"
                      disabled={isPending}
                      onClick={() => onSelectBadge(badgeId)}
                      data-testid={`cosmetic-badge-${badgeId}`}
                      className="h-9 text-xs"
                    >
                      {meta ? getCosmeticLocalizedName(meta, locale) : formatUnlockLabel(badgeId)}
                    </Button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
