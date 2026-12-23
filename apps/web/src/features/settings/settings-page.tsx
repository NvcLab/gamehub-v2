import { GAME_ACTIONS, type GameAction, type GameLocale } from '@gamehub/game-sdk';
import {
  AlertCircle,
  Cloud,
  Contrast,
  ExternalLink,
  Eye,
  Heart,
  History,
  Keyboard,
  Languages,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sun,
  UserPlus,
  Vibrate,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { getCatalogGames, resolveGameIcon } from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { type LocaleKey, useI18n } from '@/stores/locale-store';
import {
  type ColorblindPreference,
  type MobileControlsLayout,
  usePreferencesStore,
} from '@/stores/preferences-store';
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

const MOBILE_LAYOUT_OPTIONS: ReadonlyArray<{
  readonly value: MobileControlsLayout;
  readonly labelKey: LocaleKey;
}> = [
  { value: 'dpad_right', labelKey: 'settings.controls.mobileLayout.dpad_right' },
  { value: 'dpad_left', labelKey: 'settings.controls.mobileLayout.dpad_left' },
  { value: 'swipe_only', labelKey: 'settings.controls.mobileLayout.swipe_only' },
];

const COLORBLIND_OPTIONS: ReadonlyArray<{
  readonly value: ColorblindPreference;
  readonly labelKey: LocaleKey;
}> = [
  { value: 'default', labelKey: 'settings.colorblind.default' },
  { value: 'deuteranopia', labelKey: 'settings.colorblind.deuteranopia' },
  { value: 'protanopia', labelKey: 'settings.colorblind.protanopia' },
  { value: 'tritanopia', labelKey: 'settings.colorblind.tritanopia' },
];

const ACTION_LABEL_KEYS: Readonly<Record<GameAction, LocaleKey>> = {
  up: 'settings.controls.action.up',
  down: 'settings.controls.action.down',
  left: 'settings.controls.action.left',
  right: 'settings.controls.action.right',
  primary: 'settings.controls.action.primary',
  secondary: 'settings.controls.action.secondary',
  rotate_cw: 'settings.controls.action.rotate_cw',
  rotate_ccw: 'settings.controls.action.rotate_ccw',
  hard_drop: 'settings.controls.action.hard_drop',
  hold: 'settings.controls.action.hold',
  pause: 'settings.controls.action.pause',
  restart: 'settings.controls.action.restart',
};

export function SettingsPage() {
  const { locale, setLocale, t } = useI18n();
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const authMode = useAuthStore((state) => state.mode);
  const getAccountManagementUrl = useAuthStore((state) => state.getAccountManagementUrl);
  const accountManagementUrl = getAccountManagementUrl();

  const audioMuted = usePreferencesStore((state) => state.audioMuted);
  const audioVolume = usePreferencesStore((state) => state.audioVolume);
  const sfxVolume = usePreferencesStore((state) => state.sfxVolume);
  const [hapticsTestResult, setHapticsTestResult] = useState<'ok' | 'blocked' | null>(null);
  const hapticsEnabled = usePreferencesStore((state) => state.hapticsEnabled);
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);
  const highContrast = usePreferencesStore((state) => state.highContrast);
  const colorblindPalette = usePreferencesStore((state) => state.colorblindPalette);
  const mobileControlsLayout = usePreferencesStore((state) => state.mobileControlsLayout);
  const keyBindings = usePreferencesStore((state) => state.keyBindings);
  const favoriteGames = usePreferencesStore((state) => state.favoriteGames);
  const privacy = usePreferencesStore((state) => state.privacy);

  const setAudioMuted = usePreferencesStore((state) => state.setAudioMuted);
  const setAudioVolume = usePreferencesStore((state) => state.setAudioVolume);
  const setSfxVolume = usePreferencesStore((state) => state.setSfxVolume);
  const setHapticsEnabled = usePreferencesStore((state) => state.setHapticsEnabled);
  const setReducedMotion = usePreferencesStore((state) => state.setReducedMotion);
  const setHighContrast = usePreferencesStore((state) => state.setHighContrast);
  const setColorblindPalette = usePreferencesStore((state) => state.setColorblindPalette);
  const setMobileControlsLayout = usePreferencesStore((state) => state.setMobileControlsLayout);
  const rebindAction = usePreferencesStore((state) => state.rebindAction);
  const resetKeyBindings = usePreferencesStore((state) => state.resetKeyBindings);
  const toggleFavoriteGame = usePreferencesStore((state) => state.toggleFavoriteGame);
  const setPrivacySetting = usePreferencesStore((state) => state.setPrivacySetting);
  const resetPreferences = usePreferencesStore((state) => state.resetPreferences);

  const [listeningAction, setListeningAction] = useState<GameAction | null>(null);
  const [keybindError, setKeybindError] = useState<string | null>(null);

  const catalogGames = useMemo(() => getCatalogGames().filter((game) => game.enabled), []);

  useEffect(() => {
    if (!listeningAction) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.code === 'Escape') {
        setListeningAction(null);
        setKeybindError(null);
        return;
      }

      const result = rebindAction(listeningAction, event.code);
      if (!result.ok) {
        if (result.error === 'reserved_key') {
          setKeybindError(t('settings.controls.reservedKeyError'));
        }
        return;
      }

      setKeybindError(null);
      setListeningAction(null);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [listeningAction, rebindAction, t]);

  const handleReset = () => {
    setTheme('dark');
    setLocale('en');
    setListeningAction(null);
    setKeybindError(null);
    resetPreferences();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="settings-page">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-indigo-500/8 p-5 shadow-xs">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {t('settings.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('settings.subtitle')}</p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <a
            href={accountManagementUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="settings-idwick-profile-link"
          >
            <span>{t('profile.manageAccount')}</span>
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </Button>
      </div>

      {/* Appearance & Language */}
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

      {/* Audio & Haptics */}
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

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="settings-sfx-volume" className="text-sm font-medium text-foreground">
                {t('settings.audio.sfxVolumeLabel')}
              </label>
              <span
                data-testid="settings-sfx-volume-value"
                className="font-mono text-xs font-semibold text-foreground tabular-nums"
              >
                {audioMuted ? '0%' : `${sfxVolume}%`}
              </span>
            </div>
            <input
              id="settings-sfx-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={sfxVolume}
              disabled={audioMuted}
              onChange={(event) => setSfxVolume(Number(event.target.value))}
              aria-label={t('settings.audio.sfxVolumeAria')}
              data-testid="settings-sfx-volume"
              className="h-2 w-full cursor-pointer appearance-none rounded-full bg-elevated accent-primary disabled:cursor-not-allowed disabled:opacity-50"
            />
          </div>

          <Separator />

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-4">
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
              <div className="flex items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="settings-haptics-test"
                  onClick={() => {
                    const win = globalThis as unknown as {
                      Telegram?: {
                        WebApp?: {
                          HapticFeedback?: {
                            notificationOccurred: (type: 'success') => void;
                          };
                        };
                      };
                    };
                    const tg = win.Telegram?.WebApp?.HapticFeedback;
                    if (tg) {
                      tg.notificationOccurred('success');
                      setHapticsTestResult('ok');
                      return;
                    }
                    if (
                      typeof navigator !== 'undefined' &&
                      typeof navigator.vibrate === 'function'
                    ) {
                      try {
                        const ok = navigator.vibrate([35, 50, 55]);
                        setHapticsTestResult(ok ? 'ok' : 'blocked');
                      } catch {
                        setHapticsTestResult('blocked');
                      }
                      return;
                    }
                    setHapticsTestResult('blocked');
                  }}
                >
                  <Vibrate className="size-3.5" aria-hidden="true" />
                  <span>{t('settings.haptics.testButton')}</span>
                </Button>
                <Switch
                  id="settings-haptics"
                  checked={hapticsEnabled}
                  onCheckedChange={setHapticsEnabled}
                  data-testid="settings-haptics"
                />
              </div>
            </div>
            {hapticsTestResult ? (
              <p
                data-testid="settings-haptics-test-status"
                className={
                  hapticsTestResult === 'ok'
                    ? 'text-xs font-medium text-emerald-500'
                    : 'text-xs font-medium text-amber-500'
                }
              >
                {hapticsTestResult === 'ok'
                  ? t('settings.haptics.testOk')
                  : t('settings.haptics.testUnsupported')}
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Controls & Keybindings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Keyboard className="size-4 text-primary" aria-hidden="true" />
            <span>{t('settings.controls.title')}</span>
          </CardTitle>
          <CardDescription>{t('settings.controls.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('settings.controls.keybindingsLabel')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('settings.controls.keybindingsHint')}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setListeningAction(null);
                  setKeybindError(null);
                  resetKeyBindings();
                }}
                data-testid="settings-keybindings-reset"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{t('settings.controls.resetKeybindings')}</span>
              </Button>
            </div>

            {keybindError ? (
              <div
                role="alert"
                data-testid="settings-keybind-error"
                className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-500 dark:text-rose-400"
              >
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{keybindError}</span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {GAME_ACTIONS.map((action) => {
                const isListening = listeningAction === action;
                const codes = keyBindings[action] ?? [];
                return (
                  <div
                    key={action}
                    data-testid={`keybind-row-${action}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/60 px-3 py-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-xs font-medium text-foreground">
                        {t(ACTION_LABEL_KEYS[action])}
                      </p>
                      <div
                        data-testid={`keybind-value-${action}`}
                        className="flex flex-wrap items-center gap-1"
                      >
                        {codes.map((code) => (
                          <kbd key={code} className="kbd-keycap">
                            {code}
                          </kbd>
                        ))}
                      </div>
                    </div>
                    <Button
                      variant={isListening ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => {
                        setKeybindError(null);
                        setListeningAction(isListening ? null : action);
                      }}
                      data-testid={`keybind-remap-${action}`}
                      className="h-7 shrink-0 px-2.5 text-[11px]"
                    >
                      {isListening
                        ? t('settings.controls.listening')
                        : t('settings.controls.remap')}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>

          <Separator />

          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('settings.controls.mobileLayoutLabel')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('settings.controls.mobileLayoutHint')}
                </p>
              </div>
            </div>
            <fieldset
              aria-label={t('settings.controls.mobileLayoutLabel')}
              className="grid grid-cols-1 gap-2 sm:grid-cols-3 border-0 p-0 m-0"
            >
              {MOBILE_LAYOUT_OPTIONS.map(({ value, labelKey }) => {
                const selected = mobileControlsLayout === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`settings-mobile-layout-${value}`}
                    onClick={() => setMobileControlsLayout(value)}
                    className={cn(
                      'flex min-h-[40px] items-center justify-center rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <span>{t(labelKey)}</span>
                  </button>
                );
              })}
            </fieldset>
          </div>
        </CardContent>
      </Card>

      {/* Accessibility */}
      <Card>
        <CardHeader>
          <CardTitle>{t('settings.accessibility.title')}</CardTitle>
          <CardDescription>{t('settings.accessibility.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <SlidersHorizontal
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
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

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <Contrast className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-high-contrast"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.highContrast.label')}
                </label>
                <p className="text-xs text-muted-foreground">{t('settings.highContrast.hint')}</p>
              </div>
            </div>
            <Switch
              id="settings-high-contrast"
              checked={highContrast}
              onCheckedChange={setHighContrast}
              data-testid="settings-high-contrast"
            />
          </div>

          <Separator />

          <div className="space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Palette className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('settings.colorblind.label')}
                </p>
                <p className="text-xs text-muted-foreground">{t('settings.colorblind.hint')}</p>
              </div>
            </div>
            <fieldset
              aria-label={t('settings.colorblind.label')}
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 border-0 p-0 m-0"
            >
              {COLORBLIND_OPTIONS.map(({ value, labelKey }) => {
                const selected = colorblindPalette === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`settings-colorblind-${value}`}
                    onClick={() => setColorblindPalette(value)}
                    className={cn(
                      'flex min-h-[40px] items-center justify-center rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer',
                      selected
                        ? 'border-primary bg-primary/15 text-primary'
                        : 'border-border bg-canvas/70 text-muted-foreground hover:bg-elevated hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                );
              })}
            </fieldset>
          </div>
        </CardContent>
      </Card>

      {/* Favorite Games */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Heart className="size-4 text-primary" aria-hidden="true" />
            <span>{t('settings.favorites.title')}</span>
          </CardTitle>
          <CardDescription>{t('settings.favorites.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {catalogGames.map((game) => {
              const pinned = favoriteGames.includes(game.slug);
              const Icon = resolveGameIcon(game.icon);
              const copy = game.localized[locale] ?? game.localized.en;
              return (
                <button
                  key={game.slug}
                  type="button"
                  aria-pressed={pinned}
                  data-testid={`settings-favorite-${game.slug}`}
                  onClick={() => toggleFavoriteGame(game.slug)}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer',
                    pinned
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-canvas/60 hover:bg-elevated',
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate text-sm font-medium text-foreground">
                      {copy.title}
                    </span>
                  </div>
                  <Badge variant={pinned ? 'default' : 'outline'} className="shrink-0 text-[11px]">
                    {pinned ? t('settings.favorites.pinned') : t('settings.favorites.pin')}
                  </Badge>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Privacy */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="size-4 text-primary" aria-hidden="true" />
            <span>{t('settings.privacy.title')}</span>
          </CardTitle>
          <CardDescription>{t('settings.privacy.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <Eye className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-privacy-public-profile"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.privacy.publicProfile.label')}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t('settings.privacy.publicProfile.hint')}
                </p>
              </div>
            </div>
            <Switch
              id="settings-privacy-public-profile"
              checked={privacy.publicProfile}
              onCheckedChange={(checked) => setPrivacySetting('publicProfile', checked)}
              data-testid="settings-privacy-public-profile"
            />
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <History
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-privacy-match-history"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.privacy.showMatchHistory.label')}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t('settings.privacy.showMatchHistory.hint')}
                </p>
              </div>
            </div>
            <Switch
              id="settings-privacy-match-history"
              checked={privacy.showMatchHistory}
              onCheckedChange={(checked) => setPrivacySetting('showMatchHistory', checked)}
              data-testid="settings-privacy-match-history"
            />
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <UserPlus className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="space-y-0.5">
                <label
                  htmlFor="settings-privacy-friend-requests"
                  className="text-sm font-medium text-foreground cursor-pointer"
                >
                  {t('settings.privacy.allowFriendRequests.label')}
                </label>
                <p className="text-xs text-muted-foreground">
                  {t('settings.privacy.allowFriendRequests.hint')}
                </p>
              </div>
            </div>
            <Switch
              id="settings-privacy-friend-requests"
              checked={privacy.allowFriendRequests}
              onCheckedChange={(checked) => setPrivacySetting('allowFriendRequests', checked)}
              data-testid="settings-privacy-friend-requests"
            />
          </div>
        </CardContent>
      </Card>

      {/* Cloud Sync & Reset */}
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
