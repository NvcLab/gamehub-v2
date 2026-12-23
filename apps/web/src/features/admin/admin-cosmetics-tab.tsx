import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Palette, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AvatarWithFrame,
  COSMETIC_ICON_NAMES,
  type CosmeticAnimation,
  type CosmeticFrameShape,
  type CosmeticItemDto,
  type CosmeticKind,
  type CosmeticPattern,
  type CosmeticRarity,
  type CosmeticStyleConfig,
  CosmeticTitleBadge,
  getCosmeticLocalizedDescription,
  getCosmeticLocalizedName,
  getRarityAccentColors,
  ProfileBannerBackground,
} from '@/components/profile-cosmetics';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/stores/locale-store';
import {
  createAdminCosmetic,
  deleteAdminCosmetic,
  fetchAdminCosmetics,
  patchAdminCosmetic,
} from './admin-api';

interface CosmeticDraft {
  readonly id: string;
  readonly kind: CosmeticKind;
  readonly rarity: CosmeticRarity;
  readonly name_ru: string;
  readonly name_en: string;
  readonly description_ru: string;
  readonly description_en: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly shape: CosmeticFrameShape;
  readonly animation: CosmeticAnimation;
  readonly pattern: CosmeticPattern;
  readonly icon: string;
  readonly glow: boolean;
  readonly is_default: boolean;
  readonly sort_order: string;
}

const COLOR_PALETTE_SWATCHES: ReadonlyArray<{
  readonly label: string;
  readonly primary: string;
  readonly secondary: string;
}> = [
  { label: 'Emerald', primary: '#10b981', secondary: '#34d399' },
  { label: 'Gold', primary: '#f59e0b', secondary: '#fde047' },
  { label: 'Cyber', primary: '#06b6d4', secondary: '#8b5cf6' },
  { label: 'Sunset', primary: '#7c3aed', secondary: '#f43f5e' },
  { label: 'Crimson', primary: '#f43f5e', secondary: '#fb923c' },
  { label: 'Indigo', primary: '#4f46e5', secondary: '#1e293b' },
  { label: 'Midnight', primary: '#0f172a', secondary: '#06b6d4' },
];

const EMPTY_DRAFT: CosmeticDraft = {
  id: '',
  kind: 'frame',
  rarity: 'rare',
  name_ru: '',
  name_en: '',
  description_ru: '',
  description_en: '',
  primaryColor: '#06b6d4',
  secondaryColor: '#8b5cf6',
  shape: 'rounded',
  animation: 'pulse',
  pattern: 'grid',
  icon: 'Sparkles',
  glow: true,
  is_default: false,
  sort_order: '50',
};

function draftFromItem(item: CosmeticItemDto): CosmeticDraft {
  const s = item.style_json ?? {};
  return {
    id: item.id,
    kind: item.kind,
    rarity: item.rarity,
    name_ru: item.name_ru,
    name_en: item.name_en,
    description_ru: item.description_ru,
    description_en: item.description_en,
    primaryColor: s.primaryColor ?? '#6366f1',
    secondaryColor: s.secondaryColor ?? '#8b5cf6',
    shape: s.shape ?? 'rounded',
    animation: s.animation ?? 'none',
    pattern: s.pattern ?? 'grid',
    icon: s.icon ?? 'Sparkles',
    glow: Boolean(s.glow),
    is_default: item.is_default,
    sort_order: String(item.sort_order),
  };
}

function buildStyleConfig(draft: CosmeticDraft): CosmeticStyleConfig {
  if (draft.kind === 'frame') {
    return {
      primaryColor: draft.primaryColor,
      secondaryColor: draft.secondaryColor,
      shape: draft.shape,
      animation: draft.animation,
      glow: draft.glow,
    };
  }
  if (draft.kind === 'background') {
    return {
      primaryColor: draft.primaryColor,
      secondaryColor: draft.secondaryColor,
      pattern: draft.pattern,
      animation: draft.animation,
      glow: draft.glow,
    };
  }
  return {
    primaryColor: draft.primaryColor,
    secondaryColor: draft.secondaryColor,
    icon: draft.icon,
    glow: draft.glow,
  };
}

export interface AdminCosmeticsTabProps {
  readonly isAdmin: boolean;
}

export function AdminCosmeticsTab({ isAdmin }: AdminCosmeticsTabProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const [kindFilter, setKindFilter] = useState<'all' | CosmeticKind>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CosmeticDraft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const cosmeticsQuery = useQuery({
    queryKey: ['admin', 'cosmetics'],
    queryFn: ({ signal }) => fetchAdminCosmetics(signal),
    retry: false,
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'cosmetics'] });
    void queryClient.invalidateQueries({ queryKey: ['cosmetics', 'public'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
  };

  const createMutation = useMutation({
    mutationFn: createAdminCosmetic,
    onSuccess: () => {
      setFormError(null);
      setFormSuccess(t('admin.cosmetics.saved'));
      setEditingId(null);
      setDraft(EMPTY_DRAFT);
      invalidateAll();
    },
    onError: (err: unknown) => {
      setFormSuccess(null);
      setFormError(err instanceof Error ? err.message : t('admin.cosmetics.saveError'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: (vars: {
      readonly id: string;
      readonly payload: Parameters<typeof patchAdminCosmetic>[1];
    }) => patchAdminCosmetic(vars.id, vars.payload),
    onSuccess: () => {
      setFormError(null);
      setFormSuccess(t('admin.cosmetics.saved'));
      invalidateAll();
    },
    onError: (err: unknown) => {
      setFormSuccess(null);
      setFormError(err instanceof Error ? err.message : t('admin.cosmetics.saveError'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteAdminCosmetic,
    onSuccess: (_res, deletedId) => {
      if (editingId === deletedId) {
        setEditingId(null);
        setDraft(EMPTY_DRAFT);
      }
      invalidateAll();
    },
  });

  const items = cosmeticsQuery.data?.items ?? [];
  const filteredItems = useMemo(
    () => (kindFilter === 'all' ? items : items.filter((item) => item.kind === kindFilter)),
    [items, kindFilter],
  );

  const liveStyle = useMemo(() => buildStyleConfig(draft), [draft]);
  const liveLabel =
    (locale === 'ru'
      ? draft.name_ru.trim() || draft.name_en.trim()
      : draft.name_en.trim() || draft.name_ru.trim()) || t('admin.cosmetics.previewUntitled');

  const isBusy = createMutation.isPending || updateMutation.isPending;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const parsedSort = Number.parseInt(draft.sort_order, 10);
    const sortOrder = Number.isFinite(parsedSort) ? parsedSort : 0;
    const styleJson = buildStyleConfig(draft);

    if (!draft.name_ru.trim() || !draft.name_en.trim()) {
      setFormError(t('admin.cosmetics.validationRequired'));
      return;
    }

    if (editingId) {
      updateMutation.mutate({
        id: editingId,
        payload: {
          kind: draft.kind,
          rarity: draft.rarity,
          name_ru: draft.name_ru.trim(),
          name_en: draft.name_en.trim(),
          description_ru: draft.description_ru.trim(),
          description_en: draft.description_en.trim(),
          style_json: styleJson,
          is_default: draft.is_default,
          sort_order: sortOrder,
        },
      });
      return;
    }

    if (!draft.id.trim()) {
      setFormError(t('admin.cosmetics.validationRequired'));
      return;
    }

    createMutation.mutate({
      id: draft.id.trim(),
      kind: draft.kind,
      rarity: draft.rarity,
      name_ru: draft.name_ru.trim(),
      name_en: draft.name_en.trim(),
      description_ru: draft.description_ru.trim(),
      description_en: draft.description_en.trim(),
      style_json: styleJson,
      is_default: draft.is_default,
      sort_order: sortOrder,
    });
  };

  return (
    <div className="space-y-6" data-testid="admin-cosmetics-tab">
      {isAdmin ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Interactive Editor Form */}
          <Card className="xl:col-span-7">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Palette className="size-4 text-primary" aria-hidden="true" />
                    <span>
                      {editingId
                        ? t('admin.cosmetics.editTitle', { id: editingId })
                        : t('admin.cosmetics.createTitle')}
                    </span>
                  </CardTitle>
                  <CardDescription>{t('admin.cosmetics.editorHint')}</CardDescription>
                </div>
                {editingId ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingId(null);
                      setDraft(EMPTY_DRAFT);
                      setFormError(null);
                      setFormSuccess(null);
                    }}
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    <span>{t('admin.cosmetics.cancelEdit')}</span>
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-id"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.id')}
                    </label>
                    <Input
                      id="cosmetic-id"
                      value={draft.id}
                      disabled={Boolean(editingId)}
                      onChange={(e) => setDraft((d) => ({ ...d, id: e.target.value }))}
                      placeholder="frame:neon_pulse"
                      className="h-9 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-kind"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.kind')}
                    </label>
                    <select
                      id="cosmetic-kind"
                      value={draft.kind}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, kind: e.target.value as CosmeticKind }))
                      }
                      className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                    >
                      <option value="frame">{t('admin.cosmetics.kind.frame')}</option>
                      <option value="background">{t('admin.cosmetics.kind.background')}</option>
                      <option value="title">{t('admin.cosmetics.kind.title')}</option>
                      <option value="badge">{t('admin.cosmetics.kind.badge')}</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-rarity"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.rarity')}
                    </label>
                    <select
                      id="cosmetic-rarity"
                      value={draft.rarity}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, rarity: e.target.value as CosmeticRarity }))
                      }
                      className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                    >
                      <option value="common">{t('admin.cosmetics.rarity.common')}</option>
                      <option value="rare">{t('admin.cosmetics.rarity.rare')}</option>
                      <option value="epic">{t('admin.cosmetics.rarity.epic')}</option>
                      <option value="legendary">{t('admin.cosmetics.rarity.legendary')}</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-name-ru"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.nameRu')}
                    </label>
                    <Input
                      id="cosmetic-name-ru"
                      value={draft.name_ru}
                      onChange={(e) => setDraft((d) => ({ ...d, name_ru: e.target.value }))}
                      placeholder="Неоновый импульс"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-name-en"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.nameEn')}
                    </label>
                    <Input
                      id="cosmetic-name-en"
                      value={draft.name_en}
                      onChange={(e) => setDraft((d) => ({ ...d, name_en: e.target.value }))}
                      placeholder="Neon Pulse"
                      className="h-9 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-desc-ru"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.descRu')}
                    </label>
                    <Input
                      id="cosmetic-desc-ru"
                      value={draft.description_ru}
                      onChange={(e) => setDraft((d) => ({ ...d, description_ru: e.target.value }))}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-desc-en"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.descEn')}
                    </label>
                    <Input
                      id="cosmetic-desc-en"
                      value={draft.description_en}
                      onChange={(e) => setDraft((d) => ({ ...d, description_en: e.target.value }))}
                      className="h-9 text-xs"
                    />
                  </div>
                </div>

                {/* Colors + Quick Palette */}
                <div className="space-y-2 rounded-xl border border-border bg-canvas/60 p-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <span>{t('admin.cosmetics.field.primaryColor')}</span>
                      <input
                        type="color"
                        value={draft.primaryColor}
                        onChange={(e) => setDraft((d) => ({ ...d, primaryColor: e.target.value }))}
                        className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent"
                      />
                      <code className="font-mono text-[11px] text-muted-foreground">
                        {draft.primaryColor}
                      </code>
                    </label>

                    <label className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <span>{t('admin.cosmetics.field.secondaryColor')}</span>
                      <input
                        type="color"
                        value={draft.secondaryColor}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, secondaryColor: e.target.value }))
                        }
                        className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent"
                      />
                      <code className="font-mono text-[11px] text-muted-foreground">
                        {draft.secondaryColor}
                      </code>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-muted-foreground mr-1">
                      {t('admin.cosmetics.field.palettes')}:
                    </span>
                    {COLOR_PALETTE_SWATCHES.map((swatch) => (
                      <button
                        key={swatch.label}
                        type="button"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            primaryColor: swatch.primary,
                            secondaryColor: swatch.secondary,
                          }))
                        }
                        title={swatch.label}
                        className="h-6 w-8 rounded-md border border-border/80 cursor-pointer transition-transform hover:scale-105"
                        style={{
                          background: `linear-gradient(135deg, ${swatch.primary}, ${swatch.secondary})`,
                        }}
                      />
                    ))}
                  </div>
                </div>

                {/* Kind-specific style controls */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {draft.kind === 'frame' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="cosmetic-shape"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {t('admin.cosmetics.field.shape')}
                      </label>
                      <select
                        id="cosmetic-shape"
                        value={draft.shape}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, shape: e.target.value as CosmeticFrameShape }))
                        }
                        className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                      >
                        <option value="rounded">Rounded</option>
                        <option value="circle">Circle</option>
                        <option value="hex">Hexagon</option>
                        <option value="diamond">Diamond</option>
                      </select>
                    </div>
                  ) : null}

                  {draft.kind === 'background' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="cosmetic-pattern"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {t('admin.cosmetics.field.pattern')}
                      </label>
                      <select
                        id="cosmetic-pattern"
                        value={draft.pattern}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, pattern: e.target.value as CosmeticPattern }))
                        }
                        className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                      >
                        <option value="none">None</option>
                        <option value="grid">Grid</option>
                        <option value="stars">Stars</option>
                        <option value="blocks">Blocks</option>
                        <option value="wave">Wave</option>
                      </select>
                    </div>
                  ) : null}

                  {draft.kind === 'title' || draft.kind === 'badge' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="cosmetic-icon"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {t('admin.cosmetics.field.icon')}
                      </label>
                      <select
                        id="cosmetic-icon"
                        value={draft.icon}
                        onChange={(e) => setDraft((d) => ({ ...d, icon: e.target.value }))}
                        className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                      >
                        {COSMETIC_ICON_NAMES.map((iconName) => (
                          <option key={iconName} value={iconName}>
                            {iconName}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  {draft.kind === 'frame' || draft.kind === 'background' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="cosmetic-animation"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        {t('admin.cosmetics.field.animation')}
                      </label>
                      <select
                        id="cosmetic-animation"
                        value={draft.animation}
                        onChange={(e) =>
                          setDraft((d) => ({
                            ...d,
                            animation: e.target.value as CosmeticAnimation,
                          }))
                        }
                        className="h-9 w-full rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
                      >
                        <option value="none">None</option>
                        <option value="pulse">Pulse</option>
                        <option value="spin">Spin</option>
                        <option value="shimmer">Shimmer</option>
                      </select>
                    </div>
                  ) : null}

                  <div className="space-y-1">
                    <label
                      htmlFor="cosmetic-sort"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t('admin.cosmetics.field.sortOrder')}
                    </label>
                    <Input
                      id="cosmetic-sort"
                      type="number"
                      value={draft.sort_order}
                      onChange={(e) => setDraft((d) => ({ ...d, sort_order: e.target.value }))}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 pt-1">
                  <div className="flex items-center gap-2">
                    <Switch
                      id="cosmetic-glow"
                      checked={draft.glow}
                      onCheckedChange={(checked) => setDraft((d) => ({ ...d, glow: checked }))}
                    />
                    <label
                      htmlFor="cosmetic-glow"
                      className="text-xs font-medium text-foreground cursor-pointer"
                    >
                      {t('admin.cosmetics.field.glow')}
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      id="cosmetic-is-default"
                      checked={draft.is_default}
                      onCheckedChange={(checked) =>
                        setDraft((d) => ({ ...d, is_default: checked }))
                      }
                    />
                    <label
                      htmlFor="cosmetic-is-default"
                      className="text-xs font-medium text-foreground cursor-pointer"
                    >
                      {t('admin.cosmetics.field.isDefault')}
                    </label>
                  </div>
                </div>

                {formError ? (
                  <p className="text-xs font-medium text-destructive">{formError}</p>
                ) : null}
                {formSuccess ? (
                  <p className="text-xs font-medium text-emerald-500">{formSuccess}</p>
                ) : null}

                <div className="flex items-center gap-2 pt-1">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isBusy}
                    data-testid="cosmetic-save-button"
                  >
                    {editingId ? (
                      <>
                        <Save className="size-3.5" aria-hidden="true" />
                        <span>{t('admin.cosmetics.updateButton')}</span>
                      </>
                    ) : (
                      <>
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>{t('admin.cosmetics.createButton')}</span>
                      </>
                    )}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* LIVE PREVIEW Card */}
          <Card className="xl:col-span-5" data-testid="cosmetic-live-preview">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="size-4 text-primary" aria-hidden="true" />
                <span>{t('admin.cosmetics.previewTitle')}</span>
              </CardTitle>
              <CardDescription>{t('admin.cosmetics.previewHint')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="overflow-hidden rounded-2xl border border-border shadow-sm">
                <ProfileBannerBackground
                  styleOverride={
                    draft.kind === 'background'
                      ? liveStyle
                      : {
                          primaryColor: '#312e81',
                          secondaryColor: '#0f172a',
                          pattern: 'grid',
                          glow: false,
                        }
                  }
                >
                  <div className="flex items-center gap-4 p-5">
                    <AvatarWithFrame
                      displayName="Arcade Ace"
                      initials="AA"
                      levelBadge="Lv. 15"
                      size="lg"
                      styleOverride={draft.kind === 'frame' ? liveStyle : null}
                    />

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg font-bold tracking-tight text-foreground truncate">
                          Arcade Ace
                        </span>
                        {draft.kind === 'badge' || draft.kind === 'title' ? (
                          <CosmeticTitleBadge
                            fallbackLabel={liveLabel}
                            rarity={draft.rarity}
                            styleOverride={liveStyle}
                            locale={locale}
                          />
                        ) : null}
                      </div>
                      <p className="font-mono text-xs text-muted-foreground">@arcade_ace</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className={getRarityAccentColors(draft.rarity).badgeClass}
                        >
                          {t(`admin.cosmetics.rarity.${draft.rarity}`)}
                        </Badge>
                        <Badge variant="secondary" className="text-[11px]">
                          {t(`admin.cosmetics.kind.${draft.kind}`)}
                        </Badge>
                      </div>
                    </div>
                  </div>
                </ProfileBannerBackground>
              </div>

              <div className="rounded-xl border border-border bg-canvas/70 p-3 space-y-1">
                <p className="text-xs font-semibold text-foreground">{liveLabel}</p>
                <p className="text-xs text-muted-foreground">
                  {(locale === 'ru'
                    ? draft.description_ru.trim() || draft.description_en.trim()
                    : draft.description_en.trim() || draft.description_ru.trim()) ||
                    t('admin.cosmetics.previewNoDesc')}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Catalog List */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">{t('admin.cosmetics.catalogTitle')}</CardTitle>
              <CardDescription>
                {t('admin.cosmetics.catalogCount', { count: filteredItems.length })}
              </CardDescription>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['all', 'frame', 'background', 'title', 'badge'] as const).map((filterKey) => (
                <Button
                  key={filterKey}
                  type="button"
                  size="sm"
                  variant={kindFilter === filterKey ? 'default' : 'outline'}
                  onClick={() => setKindFilter(filterKey)}
                  className="h-8 text-xs"
                >
                  {t(`admin.cosmetics.filter.${filterKey}`)}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {cosmeticsQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">{t('admin.cosmetics.loading')}</p>
          ) : filteredItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('admin.cosmetics.empty')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filteredItems.map((item) => (
                <div
                  key={item.id}
                  data-testid={`admin-cosmetic-card-${item.id}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-canvas/70 p-3.5"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {item.kind === 'frame' ? (
                      <AvatarWithFrame
                        displayName={getCosmeticLocalizedName(item, locale)}
                        initials="GH"
                        frame={item}
                        size="sm"
                      />
                    ) : item.kind === 'background' ? (
                      <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg border border-border">
                        <ProfileBannerBackground background={item} className="h-full w-full" />
                      </div>
                    ) : (
                      <div className="pt-1 shrink-0">
                        <CosmeticTitleBadge item={item} locale={locale} />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-semibold text-foreground truncate">
                          {getCosmeticLocalizedName(item, locale)}
                        </p>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${getRarityAccentColors(item.rarity).badgeClass}`}
                        >
                          {t(`admin.cosmetics.rarity.${item.rarity}`)}
                        </Badge>
                        {item.is_default ? (
                          <Badge variant="secondary" className="text-[10px]">
                            {t('admin.cosmetics.defaultTag')}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground truncate">
                        {item.id}
                      </p>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {getCosmeticLocalizedDescription(item, locale)}
                      </p>
                    </div>
                  </div>

                  {isAdmin ? (
                    <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-2.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          setEditingId(item.id);
                          setDraft(draftFromItem(item));
                          setFormError(null);
                          setFormSuccess(null);
                        }}
                      >
                        <Edit3 className="size-3" aria-hidden="true" />
                        <span>{t('admin.cosmetics.editButton')}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs text-destructive hover:text-destructive"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(item.id)}
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
