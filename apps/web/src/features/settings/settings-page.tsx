import type { GameLocale } from '@gamehub/game-sdk';
import {
  Cloud,
  Languages,
  Monitor,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  Vibrate,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';
import { usePreferencesStore } from '@/stores/preferences-store';
import { type ThemePreference, useThemeStore } from '@/stores/theme-store';

const THEME_OPTIONS: ReadonlyArray<{
  readonly value: ThemePreference;
  readonly labelKey: LocaleKey;
  readonly icon: typeof Moon;
}> = [
  { value: 'dark', labelKey: 'controls.theme.dark', icon: Moon },
  { value: 'light', labelKey: 'controls.theme.light', icon: Sun },
  { value: 'system', labelKey: 'controls.theme.system', icon: Monitor },
];

const LOCALE_OPTIONS: ReadonlyArray<{
  readonly value: GameLocale;
  readonly labelKey: LocaleKey;
  readonly code: string;
}> = [
  { value: 'en', labelKey: 'settings.language.en', code: 'EN' },
  { value: 'ru', labelKey: 'settings.language.ru', code: 'RU' },
];

export function SettingsPage() {
  const { locale, setLocale, t } = useI18n();
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const authMode = useAuthStore((state) => state.mode);

  const audioMuted = usePreferencesStore((state) => state.audioMuted);
  const audioVolume = usePreferencesStore((state) => state.audioVolume);
  const hapticsEnabled = usePreferencesStore((state) => state.hapticsEnabled);
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);
  const setAudioMuted = usePreferencesStore((state) => state.setAudioMuted);
  const setAudioVolume = usePreferencesStore((state) => state.setAudioVolume);
  const setHapticsEnabled = usePreferencesStore((state) => state.setHapticsEnabled);
  const setReducedMotion = usePreferencesStore((state) => state.setReducedMotion);
  const resetPreferences = usePreferencesStore((state) => state.resetPreferences);

  const handleReset = () => {
    setTheme('dark');
    setLocale('en');
    resetPreferences();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="settings-page">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {t('settings.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('settings.subtitle')}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('settings.appearance.title')}</CardTitle>
          <CardDescription>{t('settings.appearance.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2.5">
            <div>
              <p className="text-sm font-medium text-foreground">{t('settings.theme.label')}</p>
              <p className="text-xs text-muted-foreground">{t('settings.theme.hint')}</p>
            </div>
            <fieldset
              aria-label={t('settings.theme.label')}
              className="grid grid-cols-3 gap-2 border-0 p-0 m-0"
            >
              {THEME_OPTIONS.map(({ value, labelKey, icon: Icon }) => {
                const selected = theme === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`settings-theme-${value}`}
                    onClick={() => setTheme(value)}
                    className={cn(
                      'flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                );
              })}
            </fieldset>
          </div>

          <Separator />

          <div className="space-y-2.5">
            <div>
              <p className="text-sm font-medium text-foreground">{t('settings.language.label')}</p>
              <p className="text-xs text-muted-foreground">{t('settings.language.hint')}</p>
            </div>
            <fieldset
              aria-label={t('settings.language.label')}
              className="grid grid-cols-2 gap-2 border-0 p-0 m-0"
            >
              {LOCALE_OPTIONS.map(({ value, labelKey, code }) => {
                const selected = locale === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`settings-locale-${value}`}
                    onClick={() => setLocale(value)}
                    className={cn(
                      'flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <Languages className="size-4 shrink-0" aria-hidden="true" />
                    <span>{t(labelKey)}</span>
                    <span className="font-mono text-[11px] opacity-75">{code}</span>
                  </button>
                );
              })}
            </fieldset>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('settings.audio.title')}</CardTitle>
          <CardDescription>{t('settings.audio.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              {audioMuted ? (
                <VolumeX
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : (
                <Volume2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              )}
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-audio-mute"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.audio.muteLabel')}
                </label>
                <p className="text-xs text-muted-foreground">{t('settings.audio.muteHint')}</p>
              </div>
            </div>
            <Switch
              id="settings-audio-mute"
              checked={audioMuted}
              onCheckedChange={setAudioMuted}
              data-testid="settings-audio-mute"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="settings-audio-volume"
                className="text-sm font-medium text-foreground"
              >
                {t('settings.audio.volumeLabel')}
              </label>
              <span
                data-testid="settings-audio-volume-value"
                className="font-mono text-xs font-semibold text-foreground tabular-nums"
              >
                {audioMuted ? '0%' : `${audioVolume}%`}
              </span>
            </div>
            <input
              id="settings-audio-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={audioVolume}
              disabled={audioMuted}
              onChange={(event) => setAudioVolume(Number(event.target.value))}
              aria-label={t('settings.audio.volumeAria')}
              data-testid="settings-audio-volume"
              className="h-2 w-full cursor-pointer appearance-none rounded-full bg-elevated accent-primary disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <Vibrate className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-haptics"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.haptics.label')}
                </label>
                <p className="text-xs text-muted-foreground">{t('settings.haptics.hint')}</p>
              </div>
            </div>
            <Switch
              id="settings-haptics"
              checked={hapticsEnabled}
              onCheckedChange={setHapticsEnabled}
              data-testid="settings-haptics"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('settings.accessibility.title')}</CardTitle>
          <CardDescription>{t('settings.accessibility.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-reduced-motion"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.reducedMotion.label')}
                </label>
                <p className="text-xs text-muted-foreground">{t('settings.reducedMotion.hint')}</p>
              </div>
            </div>
            <Switch
              id="settings-reduced-motion"
              checked={reducedMotion}
              onCheckedChange={setReducedMotion}
              data-testid="settings-reduced-motion"
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Cloud className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>
            {authMode === 'guest' ? t('settings.sync.localOnly') : t('settings.sync.cloudReady')}
          </span>
        </p>

        <Button
          variant="outline"
          size="sm"
          onClick={handleReset}
          data-testid="settings-reset"
          className="w-fit shrink-0"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
          <span>{t('settings.resetDefaults')}</span>
        </Button>
      </div>
    </div>
  );
}
