import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Lightbulb, Save, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { type LocaleKey, useI18n } from '@/stores/locale-store';
import {
  fetchAdminSettings,
  type GameHintLimits,
  type PlatformFeatureFlags,
  type PlatformHintsConfig,
  type PlatformLimits,
  type PlatformSettingsConfig,
  patchAdminSettings,
} from './admin-api';

const HINT_GAME_DEFAULTS: ReadonlyArray<{
  readonly slug: string;
  readonly nameRu: string;
  readonly nameEn: string;
  readonly free: number;
  readonly rewarded: number;
}> = [
  { slug: 'minesweeper', nameRu: 'Сапёр', nameEn: 'Minesweeper', free: 2, rewarded: 3 },
  { slug: 'wordle', nameRu: '5 букв (Wordle)', nameEn: '5 Letters (Wordle)', free: 1, rewarded: 2 },
  { slug: 'sudoku', nameRu: 'Судоку', nameEn: 'Sudoku', free: 2, rewarded: 3 },
  { slug: 'nonogram', nameRu: 'Нонограммы', nameEn: 'Nonogram', free: 2, rewarded: 3 },
  { slug: 'pipes', nameRu: 'Трубы', nameEn: 'Pipes', free: 2, rewarded: 3 },
  { slug: 'mahjong', nameRu: 'Маджонг', nameEn: 'Mahjong', free: 2, rewarded: 3 },
  { slug: 'dungeon-cards', nameRu: 'Подземелье 3×3', nameEn: 'Dungeon 3×3', free: 2, rewarded: 2 },
  { slug: 'suika-merge', nameRu: 'Слияние фруктов', nameEn: 'Fruit Merge', free: 1, rewarded: 2 },
  { slug: 'solitaire', nameRu: 'Косынка', nameEn: 'Solitaire', free: 2, rewarded: 3 },
];

function buildDefaultHintsConfig(): PlatformHintsConfig {
  const perGame: Record<string, GameHintLimits> = {};
  for (const item of HINT_GAME_DEFAULTS) {
    perGame[item.slug] = { enabled: true, free: item.free, rewarded: item.rewarded };
  }
  return { enabled: true, per_game: perGame };
}

const DEFAULT_SETTINGS: PlatformSettingsConfig = {
  maintenance_mode: false,
  maintenance_message: '',
  feature_flags: {
    guest_play: true,
    pvp_rooms: true,
    quick_match: true,
    room_chat: true,
    daily_challenges: true,
    replays: true,
  },
  limits: {
    max_active_rooms_per_user: 3,
    chat_cooldown_ms: 1500,
    max_chat_length: 240,
  },
  chat_banned_words: [],
  hints: buildDefaultHintsConfig(),
};

const FEATURE_FLAG_ITEMS: ReadonlyArray<{
  readonly key: keyof PlatformFeatureFlags;
  readonly labelKey: LocaleKey;
}> = [
  { key: 'guest_play', labelKey: 'admin.settings.flags.guestPlay' },
  { key: 'pvp_rooms', labelKey: 'admin.settings.flags.pvpRooms' },
  { key: 'quick_match', labelKey: 'admin.settings.flags.quickMatch' },
  { key: 'room_chat', labelKey: 'admin.settings.flags.roomChat' },
  { key: 'daily_challenges', labelKey: 'admin.settings.flags.dailyChallenges' },
  { key: 'replays', labelKey: 'admin.settings.flags.replays' },
];

export function AdminSettingsTab({ isAdmin }: { readonly isAdmin: boolean }) {
  const { t, locale } = useI18n();
  const isRu = locale === 'ru';
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: ({ signal }) => fetchAdminSettings(signal),
    enabled: isAdmin,
    retry: false,
  });

  const [draft, setDraft] = useState<PlatformSettingsConfig>(DEFAULT_SETTINGS);
  const [bannedWordsText, setBannedWordsText] = useState('');
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    if (settingsQuery.data) {
      const words = settingsQuery.data.chat_banned_words ?? [];
      const baseHints = buildDefaultHintsConfig();
      const incomingHints = settingsQuery.data.hints;
      const mergedPerGame: Record<string, GameHintLimits> = { ...baseHints.per_game };
      if (incomingHints?.per_game) {
        for (const [slug, cfg] of Object.entries(incomingHints.per_game)) {
          mergedPerGame[slug] = { ...cfg };
        }
      }
      setDraft({
        maintenance_mode: settingsQuery.data.maintenance_mode,
        maintenance_message: settingsQuery.data.maintenance_message,
        feature_flags: { ...settingsQuery.data.feature_flags },
        limits: { ...settingsQuery.data.limits },
        chat_banned_words: [...words],
        hints: {
          enabled: incomingHints?.enabled ?? true,
          per_game: mergedPerGame,
        },
        updated_at: settingsQuery.data.updated_at,
      });
      setBannedWordsText(words.join(', '));
    }
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const parsedWords = bannedWordsText
        .split(',')
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length > 0);
      return patchAdminSettings({
        maintenance_mode: draft.maintenance_mode,
        maintenance_message: draft.maintenance_message,
        feature_flags: draft.feature_flags,
        limits: draft.limits,
        chat_banned_words: parsedWords,
        hints: draft.hints ?? buildDefaultHintsConfig(),
      });
    },
    onSuccess: (updated) => {
      setDraft(updated);
      setBannedWordsText((updated.chat_banned_words ?? []).join(', '));
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  if (!isAdmin) {
    return (
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.tabs.settings')}</CardTitle>
          <CardDescription>{t('admin.settings.adminOnly')}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const updateFlag = (key: keyof PlatformFeatureFlags, value: boolean) => {
    setDraft((prev) => ({
      ...prev,
      feature_flags: {
        ...prev.feature_flags,
        [key]: value,
      },
    }));
  };

  const updateLimit = (key: keyof PlatformLimits, raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    setDraft((prev) => ({
      ...prev,
      limits: {
        ...prev.limits,
        [key]: Number.isFinite(parsed) ? parsed : 0,
      },
    }));
  };

  const hintsDraft = draft.hints ?? buildDefaultHintsConfig();

  const updateGameHint = (slug: string, patch: Partial<GameHintLimits>) => {
    setDraft((prev) => {
      const currentHints = prev.hints ?? buildDefaultHintsConfig();
      const existing = currentHints.per_game[slug] ?? { enabled: true, free: 2, rewarded: 3 };
      return {
        ...prev,
        hints: {
          ...currentHints,
          per_game: {
            ...currentHints.per_game,
            [slug]: {
              enabled: patch.enabled ?? existing.enabled,
              free:
                patch.free !== undefined ? Math.max(0, Math.min(20, patch.free)) : existing.free,
              rewarded:
                patch.rewarded !== undefined
                  ? Math.max(0, Math.min(20, patch.rewarded))
                  : existing.rewarded,
            },
          },
        },
      };
    });
  };

  return (
    <div className="space-y-4" data-testid="admin-settings-tab">
      <Card className="border-border bg-surface">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-amber-500" aria-hidden="true" />
              <span>{t('admin.settings.maintenanceTitle')}</span>
            </CardTitle>
            {draft.maintenance_mode ? (
              <Badge variant="destructive" className="text-[10px]">
                {t('admin.settings.maintenanceActive')}
              </Badge>
            ) : null}
          </div>
          <CardDescription>{t('admin.settings.maintenanceDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
            <span className="text-sm font-medium text-foreground">
              {t('admin.settings.maintenanceToggle')}
            </span>
            <Switch
              data-testid="admin-maintenance-switch"
              checked={draft.maintenance_mode}
              onCheckedChange={(checked) =>
                setDraft((prev) => ({ ...prev, maintenance_mode: checked }))
              }
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-maintenance-message"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('admin.settings.maintenanceMessageLabel')}
            </label>
            <Input
              id="admin-maintenance-message"
              value={draft.maintenance_message}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, maintenance_message: e.target.value }))
              }
              placeholder={t('admin.settings.maintenanceMessagePlaceholder')}
              className="h-9 text-sm"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
            <span>{t('admin.settings.flagsTitle')}</span>
          </CardTitle>
          <CardDescription>{t('admin.settings.flagsDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2.5 sm:grid-cols-2">
          {FEATURE_FLAG_ITEMS.map(({ key, labelKey }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5"
            >
              <span className="text-sm text-foreground">{t(labelKey)}</span>
              <Switch
                data-testid={`admin-flag-${key}`}
                checked={draft.feature_flags[key]}
                onCheckedChange={(checked) => updateFlag(key, checked)}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.settings.limitsTitle')}</CardTitle>
          <CardDescription>{t('admin.settings.limitsDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label
              htmlFor="admin-limit-rooms"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('admin.settings.limits.maxRooms')}
            </label>
            <Input
              id="admin-limit-rooms"
              type="number"
              min={1}
              max={20}
              value={draft.limits.max_active_rooms_per_user}
              onChange={(e) => updateLimit('max_active_rooms_per_user', e.target.value)}
              className="h-9 font-mono text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-limit-cooldown"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('admin.settings.limits.chatCooldownMs')}
            </label>
            <Input
              id="admin-limit-cooldown"
              type="number"
              min={200}
              max={30000}
              step={100}
              value={draft.limits.chat_cooldown_ms}
              onChange={(e) => updateLimit('chat_cooldown_ms', e.target.value)}
              className="h-9 font-mono text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-limit-chatlen"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('admin.settings.limits.maxChatLength')}
            </label>
            <Input
              id="admin-limit-chatlen"
              type="number"
              min={20}
              max={1000}
              value={draft.limits.max_chat_length}
              onChange={(e) => updateLimit('max_chat_length', e.target.value)}
              className="h-9 font-mono text-sm"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-3">
            <label
              htmlFor="admin-chat-banned-words"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('admin.settings.chatBannedWordsLabel')}
            </label>
            <Input
              id="admin-chat-banned-words"
              value={bannedWordsText}
              onChange={(e) => setBannedWordsText(e.target.value)}
              placeholder={t('admin.settings.chatBannedWordsPlaceholder')}
              className="h-9 text-sm"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-surface">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Lightbulb className="size-4 text-amber-500" aria-hidden="true" />
              <span>{isRu ? 'Подсказки в играх' : 'In-Game Hints'}</span>
            </CardTitle>
            {!hintsDraft.enabled ? (
              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                {isRu ? 'Отключены глобально' : 'Globally disabled'}
              </Badge>
            ) : null}
          </div>
          <CardDescription>
            {isRu
              ? 'Управляйте лимитами бесплатных подсказок и бонусных подсказок за просмотр для каждой игры или отключите подсказки полностью.'
              : 'Configure free and bonus-preview hint limits per game, or turn off hints globally.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5">
            <span className="text-sm font-medium text-foreground">
              {isRu ? 'Включить подсказки на платформе' : 'Enable hints across platform'}
            </span>
            <Switch
              data-testid="admin-hints-global-switch"
              checked={hintsDraft.enabled}
              onCheckedChange={(checked) =>
                setDraft((prev) => ({
                  ...prev,
                  hints: {
                    ...(prev.hints ?? buildDefaultHintsConfig()),
                    enabled: checked,
                  },
                }))
              }
            />
          </div>

          <div className="space-y-2">
            {HINT_GAME_DEFAULTS.map((item) => {
              const cfg = hintsDraft.per_game[item.slug] ?? {
                enabled: true,
                free: item.free,
                rewarded: item.rewarded,
              };
              const disabledRow = !hintsDraft.enabled;
              return (
                <div
                  key={item.slug}
                  className={`grid grid-cols-1 items-center gap-2 rounded-lg border border-border bg-canvas/50 px-3 py-2 sm:grid-cols-[1fr_auto_auto_auto] ${
                    disabledRow ? 'opacity-50' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 sm:justify-start">
                    <span className="text-sm font-medium text-foreground">
                      {isRu ? item.nameRu : item.nameEn}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">{item.slug}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor={`hint-free-${item.slug}`}
                      className="text-xs text-muted-foreground"
                    >
                      {isRu ? 'Бесплатно:' : 'Free:'}
                    </label>
                    <Input
                      id={`hint-free-${item.slug}`}
                      type="number"
                      min={0}
                      max={20}
                      disabled={disabledRow || !cfg.enabled}
                      value={cfg.free}
                      onChange={(e) => {
                        const n = Number.parseInt(e.target.value, 10);
                        updateGameHint(item.slug, { free: Number.isFinite(n) ? n : 0 });
                      }}
                      className="h-8 w-16 font-mono text-xs"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor={`hint-rewarded-${item.slug}`}
                      className="text-xs text-muted-foreground"
                    >
                      {isRu ? 'За просмотр:' : 'Preview:'}
                    </label>
                    <Input
                      id={`hint-rewarded-${item.slug}`}
                      type="number"
                      min={0}
                      max={20}
                      disabled={disabledRow || !cfg.enabled}
                      value={cfg.rewarded}
                      onChange={(e) => {
                        const n = Number.parseInt(e.target.value, 10);
                        updateGameHint(item.slug, { rewarded: Number.isFinite(n) ? n : 0 });
                      }}
                      className="h-8 w-16 font-mono text-xs"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <Switch
                      disabled={disabledRow}
                      checked={cfg.enabled}
                      onCheckedChange={(checked) => updateGameHint(item.slug, { enabled: checked })}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center gap-3">
        <Button
          size="sm"
          data-testid="admin-settings-save"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          {savedToast ? (
            <>
              <Check className="size-4 text-emerald-500" aria-hidden="true" />
              <span>{t('admin.settings.saved')}</span>
            </>
          ) : (
            <>
              <Save className="size-4" aria-hidden="true" />
              <span>{t('admin.settings.save')}</span>
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
