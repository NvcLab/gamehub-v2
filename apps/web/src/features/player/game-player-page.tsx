import {
  type ChallengeContext,
  createGameSdkRuntime,
  createHttpSaveCloudAdapter,
  type GameRuns,
  type GameSdkRuntime,
  type GameSummaryPayload,
  type HudMetric,
  RESERVED_FULLSCREEN_CODE,
  type RewardedAdResult,
  type SaveConflict,
  type SaveConflictResolution,
  type SaveManager,
} from '@gamehub/game-sdk';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Maximize2,
  Minimize2,
  PanelRight,
  Pause,
  Play,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { fetchPlatformConfig } from '@/features/admin/admin-api';
import {
  createAuthenticatedRunsAdapter,
  fetchChallengeRun,
  fetchGamesCatalog,
  fetchLeaderboard,
  type RecentRunItem,
  recordGamePlaytime,
} from '@/lib/api';
import {
  type CatalogGameMode,
  getCatalogGames,
  getGameTranslations,
  mergeCatalogWithRemote,
  resolveGameIcon,
} from '@/lib/game-catalog';
import { buildShareUrl } from '@/lib/link-resolver';
import { getTelegramWebApp, isTelegramMiniApp } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useLibraryStore } from '@/stores/library-store';
import { useI18n } from '@/stores/locale-store';
import { toSdkColorblindPalette, usePreferencesStore } from '@/stores/preferences-store';
import { resolveTheme, useThemeStore } from '@/stores/theme-store';
import {
  type GameModuleLoader,
  loadDiscoveredGameModule,
  type ResolvedGameComponent,
} from './game-module-loader';
import {
  PauseOverlay,
  PlayerDrawer,
  SaveConflictModal,
  SummaryOverlay,
} from './game-player-overlays';
import { RewardSpotlightModal } from './reward-spotlight-modal';

export interface GamePlayerPageProps {
  readonly slug: string;
  readonly mode?: string;
  readonly challenge?: string;
  readonly isDaily?: boolean;
  readonly loadGameModule?: GameModuleLoader;
  readonly savesOverride?: SaveManager;
  readonly runsOverride?: GameRuns;
  readonly onModeChange?: (modeId: string) => void;
}

const DEFAULT_FALLBACK_MODE: CatalogGameMode = {
  id: 'default',
  sortOrder: 'desc',
  scoreUnit: 'points',
  dailyEligible: false,
  splitDeviceLeaderboard: false,
  rating: { strategy: 'none' },
  locales: {
    en: { title: 'Standard', description: 'Standard mode' },
    ru: { title: 'Стандарт', description: 'Стандартный режим' },
  },
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.tagName === 'string') {
    const tag = el.tagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }
  return false;
}

function detectDeviceType(): 'desktop' | 'mobile' {
  if (typeof window === 'undefined') {
    return 'desktop';
  }
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

function detectPlatform(): 'web' | 'pwa' | 'tg_miniapp' {
  if (isTelegramMiniApp()) {
    return 'tg_miniapp';
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  ) {
    return 'pwa';
  }
  return 'web';
}

export function GamePlayerPage({
  slug,
  mode,
  challenge,
  isDaily = false,
  loadGameModule = loadDiscoveredGameModule,
  savesOverride,
  runsOverride,
  onModeChange,
}: GamePlayerPageProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const themePreference = useThemeStore((state) => state.theme);
  const resolvedTheme = resolveTheme(
    themePreference,
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );

  const authMode = useAuthStore((state) => state.mode);
  const authUser = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const login = useAuthStore((state) => state.login);

  const audioMuted = usePreferencesStore((state) => state.audioMuted);
  const audioVolume = usePreferencesStore((state) => state.audioVolume);
  const sfxVolume = usePreferencesStore((state) => state.sfxVolume);
  const hapticsEnabled = usePreferencesStore((state) => state.hapticsEnabled);
  const reducedMotion = usePreferencesStore((state) => state.reducedMotion);
  const colorblindPalette = usePreferencesStore((state) => state.colorblindPalette);
  const mobileControlsLayout = usePreferencesStore((state) => state.mobileControlsLayout);
  const keyBindings = usePreferencesStore((state) => state.keyBindings);
  const setAudioMuted = usePreferencesStore((state) => state.setAudioMuted);
  const toggleAudioMuted = usePreferencesStore((state) => state.toggleAudioMuted);
  const setHapticsEnabled = usePreferencesStore((state) => state.setHapticsEnabled);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<GameSdkRuntime | null>(null);

  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [spotlightRotation, setSpotlightRotation] = useState(0);
  const spotlightResolverRef = useRef<((result: RewardedAdResult) => void) | null>(null);
  const [scoreDisplay, setScoreDisplay] = useState<string>('0');
  const [hudMetrics, setHudMetrics] = useState<readonly HudMetric[]>([]);
  const [toastBanner, setToastBanner] = useState<{
    readonly message: string;
    readonly kind: 'info' | 'success' | 'warning';
  } | null>(null);
  const [summary, setSummary] = useState<GameSummaryPayload | null>(null);
  const [challengeCopied, setChallengeCopied] = useState(false);
  const [challengeShareUrl, setChallengeShareUrl] = useState<string | null>(null);
  const [saveConflict, setSaveConflict] = useState<SaveConflict<unknown> | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [recentRuns, setRecentRuns] = useState<readonly RecentRunItem[]>([]);
  const [selectedModeLocal, setSelectedModeLocal] = useState<string | undefined>(mode);

  const [GameComponent, setGameComponent] = useState<ResolvedGameComponent | null>(null);
  const [moduleState, setModuleState] = useState<'loading' | 'ready' | 'coming_soon'>('loading');

  useEffect(() => {
    setSelectedModeLocal(mode);
  }, [mode]);

  const { data: remoteCatalog } = useQuery({
    queryKey: ['games', 'catalog'],
    queryFn: ({ signal }) => fetchGamesCatalog(signal),
    retry: false,
    staleTime: 30_000,
  });

  const { data: platformConfig } = useQuery({
    queryKey: ['platform', 'config'],
    queryFn: ({ signal }) => fetchPlatformConfig(signal),
    retry: false,
    staleTime: 30_000,
  });

  const hintConfig = platformConfig?.hints;
  const perGameHints = hintConfig?.per_game?.[slug];
  const hintLimitsEnabled = hintConfig
    ? hintConfig.enabled
      ? (perGameHints?.enabled ?? true)
      : false
    : undefined;
  const hintLimitsFree = hintConfig ? (hintConfig.enabled ? perGameHints?.free : 0) : undefined;
  const hintLimitsRewarded = hintConfig
    ? hintConfig.enabled
      ? perGameHints?.rewarded
      : 0
    : undefined;

  const resolvedHintLimits = useMemo(() => {
    if (hintLimitsEnabled === undefined) return undefined;
    if (!hintLimitsEnabled) {
      return { enabled: false, free: 0, rewarded: 0 } as const;
    }
    if (hintLimitsFree === undefined || hintLimitsRewarded === undefined) return undefined;
    return {
      enabled: hintLimitsEnabled,
      free: hintLimitsFree,
      rewarded: hintLimitsRewarded,
    } as const;
  }, [hintLimitsEnabled, hintLimitsFree, hintLimitsRewarded]);

  const catalog = useMemo(
    () => mergeCatalogWithRemote(getCatalogGames(), remoteCatalog?.games),
    [remoteCatalog?.games],
  );

  const game = useMemo(() => catalog.find((item) => item.slug === slug) ?? null, [catalog, slug]);

  const modes = useMemo<readonly CatalogGameMode[]>(
    () => (game && game.modes.length > 0 ? game.modes : [DEFAULT_FALLBACK_MODE]),
    [game],
  );

  const activeMode = useMemo(() => {
    const requested = selectedModeLocal ?? mode;
    if (requested) {
      const match = modes.find((entry) => entry.id === requested);
      if (match) {
        return match;
      }
    }
    return modes[0] ?? DEFAULT_FALLBACK_MODE;
  }, [mode, modes, selectedModeLocal]);

  useEffect(() => {
    if (slug) {
      useLibraryStore.getState().recordRecentGame(slug, activeMode.id);
    }
  }, [activeMode.id, slug]);

  // Track active playtime for authenticated players (reports 60s chunks while tab is visible & unpaused).
  useEffect(() => {
    const isAuthenticated = (authMode === 'oidc' || authMode === 'telegram_miniapp') && accessToken;
    if (!slug || !isAuthenticated || moduleState !== 'ready') {
      return;
    }

    let activeSeconds = 0;
    const interval = window.setInterval(() => {
      if (isPaused || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) {
        return;
      }
      activeSeconds += 1;
      if (activeSeconds >= 60) {
        const delta = activeSeconds;
        activeSeconds = 0;
        void recordGamePlaytime(slug, delta).then((ok) => {
          if (ok) {
            void useAuthStore.getState().syncServerProfile();
          }
        });
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
      if (activeSeconds >= 5) {
        const delta = Math.min(60, activeSeconds);
        activeSeconds = 0;
        void recordGamePlaytime(slug, delta);
      }
    };
  }, [accessToken, authMode, isPaused, moduleState, slug]);

  const { data: challengeInfo, isLoading: challengeLoading } = useQuery({
    queryKey: ['challenge-run', challenge],
    queryFn: ({ signal }) => (challenge ? fetchChallengeRun(challenge, signal) : null),
    enabled: Boolean(challenge),
    retry: false,
    staleTime: 60_000,
  });

  const challengeContext = useMemo<ChallengeContext | null>(() => {
    if (!challenge) {
      return null;
    }
    if (challengeInfo) {
      return {
        runId: challengeInfo.runId,
        seed: challengeInfo.seed,
        targetScore: challengeInfo.targetScore,
        challengerName: challengeInfo.challengerName,
      };
    }
    return {
      runId: challenge,
      seed: challenge,
      targetScore: 0,
      challengerName: 'Challenger',
    };
  }, [challenge, challengeInfo]);

  const { data: drawerLeaderboard, isLoading: drawerLeaderboardLoading } = useQuery({
    queryKey: ['leaderboard-preview', slug, activeMode.id],
    queryFn: ({ signal }) =>
      fetchLeaderboard(
        slug,
        activeMode.id,
        { scope: 'all', device: 'all', period: 'all_time', limit: 10 },
        signal,
      ),
    enabled: drawerOpen,
    retry: false,
    staleTime: 15_000,
  });

  // Telegram Mini App fullscreen lifecycle on game player mount/unmount.
  useEffect(() => {
    if (!isTelegramMiniApp()) {
      return;
    }
    const tg = getTelegramWebApp();
    if (!tg) {
      return;
    }

    try {
      tg.disableVerticalSwipes?.();
    } catch {
      // Optional Telegram capability.
    }
    try {
      tg.requestFullscreen?.();
    } catch {
      // Optional Bot API 8.0+ capability.
    }

    return () => {
      try {
        tg.exitFullscreen?.();
      } catch {
        // Optional Bot API 8.0+ capability.
      }
      try {
        tg.enableVerticalSwipes?.();
      } catch {
        // Optional Telegram capability.
      }
    };
  }, []);

  // Lazy-load self-contained game UI module.
  useEffect(() => {
    let cancelled = false;
    setModuleState('loading');
    setGameComponent(null);

    void Promise.resolve()
      .then(() => loadGameModule(slug))
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        if (loaded && typeof loaded.default === 'function') {
          setGameComponent(() => loaded.default);
          setModuleState('ready');
        } else {
          setGameComponent(null);
          setModuleState('coming_soon');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGameComponent(null);
          setModuleState('coming_soon');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loadGameModule, slug]);

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') {
      setIsFullscreen((prev) => !prev);
      return;
    }

    const doc = document as Document & {
      fullscreenElement?: Element | null;
      exitFullscreen?: () => Promise<void>;
    };

    if (doc.fullscreenElement) {
      if (typeof doc.exitFullscreen === 'function') {
        void Promise.resolve(doc.exitFullscreen())
          .then(() => setIsFullscreen(false))
          .catch(() => setIsFullscreen(false));
      } else {
        setIsFullscreen(false);
      }
      return;
    }

    const target = stageContainerRef.current ?? document.documentElement;
    if (target && typeof target.requestFullscreen === 'function') {
      void Promise.resolve(target.requestFullscreen())
        .then(() => setIsFullscreen(true))
        .catch(() => setIsFullscreen((prev) => !prev));
      return;
    }

    setIsFullscreen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  // Mount and cleanly dispose GameSDK v2 runtime.
  const [sdkRuntime, setSdkRuntime] = useState<GameSdkRuntime | null>(null);

  const runtimeSnapshotRef = useRef({
    locale,
    resolvedTheme,
    reducedMotion,
    colorblindPalette,
    mobileControlsLayout,
    challengeContext,
    authUser,
    level: serverProfile?.level ?? 1,
  });
  runtimeSnapshotRef.current = {
    locale,
    resolvedTheme,
    reducedMotion,
    colorblindPalette,
    mobileControlsLayout,
    challengeContext,
    authUser,
    level: serverProfile?.level ?? 1,
  };

  const isAuthenticatedSession = Boolean(
    (authMode === 'oidc' || authMode === 'telegram_miniapp') && accessToken,
  );
  const isTextInputGame = slug === 'wordle';

  useEffect(() => {
    if (challenge && challengeLoading) {
      return;
    }

    setScoreDisplay('0');
    setHudMetrics([]);
    setSummary(null);
    setIsPaused(false);
    setSaveConflict(null);
    setChallengeCopied(false);
    setChallengeShareUrl(null);

    const snap = runtimeSnapshotRef.current;
    const apiBase = `${(import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')}/api/v1`;
    const isAuthenticated = isAuthenticatedSession;
    const utcDateKey = new Date().toISOString().slice(0, 10);
    const dailyContext =
      isDaily && !challenge && activeMode.dailyEligible
        ? {
            date: utcDateKey,
            seed: `${utcDateKey}:${slug}:${activeMode.id}`,
            isArchive: false,
          }
        : null;

    const savesConfig =
      savesOverride ??
      (isAuthenticated
        ? {
            userId: snap.authUser?.id ?? null,
            cloud: createHttpSaveCloudAdapter({
              baseUrl: apiBase,
              getAuthHeaders: (): Record<string, string> => {
                const token = useAuthStore.getState().accessToken;
                return token ? { Authorization: `Bearer ${token}` } : {};
              },
            }),
          }
        : {
            userId: null,
          });

    const runsConfig =
      runsOverride ??
      (isAuthenticated
        ? createAuthenticatedRunsAdapter(slug, {
            defaultModeId: activeMode.id,
            challengeRunId: challenge ?? null,
            isDaily: isDaily && !challenge && activeMode.dailyEligible,
            deviceType: detectDeviceType(),
          })
        : undefined);

    const initialPrefs = usePreferencesStore.getState();

    const runtime = createGameSdkRuntime({
      slug,
      modeId: activeMode.id,
      translations: getGameTranslations(slug, snap.locale),
      t: (key, params) => {
        const dict = getGameTranslations(slug, runtimeSnapshotRef.current.locale);
        const template = dict[key] ?? key;
        if (!params) {
          return template;
        }
        return template.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, name: string) => {
          const value = params[name];
          return value === undefined ? match : String(value);
        });
      },
      env: {
        platform: detectPlatform(),
        locale: snap.locale,
        theme: snap.resolvedTheme,
        device: detectDeviceType(),
        isFullscreen: Boolean(typeof document !== 'undefined' && document.fullscreenElement),
        reducedMotion: snap.reducedMotion,
        colorblindPalette: toSdkColorblindPalette(snap.colorblindPalette),
        mobileControlsLayout: snap.mobileControlsLayout,
        hintLimits: resolvedHintLimits,
        daily: dailyContext,
        challenge: snap.challengeContext,
      },
      auth: {
        isGuest: authMode === 'guest',
        user: snap.authUser
          ? {
              id: snap.authUser.id,
              username: snap.authUser.username,
              displayName: snap.authUser.displayName,
              avatarUrl: snap.authUser.avatarUrl,
              level: snap.level,
            }
          : null,
        promptSignIn: () => {
          void login(`/games/${slug}`);
        },
      },
      audio: {
        muted: initialPrefs.audioMuted,
        masterVolume: initialPrefs.audioVolume / 100,
        sfxVolume: initialPrefs.sfxVolume / 100,
      },
      haptics: {
        enabled: initialPrefs.hapticsEnabled,
      },
      input: {
        bindings: initialPrefs.keyBindings,
        onFullscreenShortcut: isTextInputGame
          ? undefined
          : () => {
              toggleFullscreen();
            },
      },
      saves: savesConfig,
      runs: runsConfig,
      ads: {
        isRewardedAvailable: () => true,
        showRewarded: () =>
          new Promise<RewardedAdResult>((resolve) => {
            if (spotlightResolverRef.current) {
              spotlightResolverRef.current({ rewarded: false, reason: 'dismissed' });
            }
            spotlightResolverRef.current = resolve;
            setSpotlightRotation((prev) => prev + 1);
            setSpotlightOpen(true);
          }),
      },
      hud: {
        onScoreChange: (score, formatted) => {
          setScoreDisplay(formatted ?? score.toLocaleString());
        },
        onMetricsChange: (items) => {
          setHudMetrics(items);
        },
        onToast: (message, kind) => {
          setToastBanner({ message, kind });
        },
        onShowSummary: (payload) => {
          setIsPaused(false);
          setSummary(payload);
          setChallengeCopied(false);
          setChallengeShareUrl(null);
          void queryClient.invalidateQueries({ queryKey: ['leaderboard-preview'] });
          void queryClient.invalidateQueries({ queryKey: ['leaderboards'] });
          void queryClient.invalidateQueries({ queryKey: ['daily'] });
          if (isAuthenticated) {
            void useAuthStore.getState().syncServerProfile();
          }
          setRecentRuns((prev) => [
            {
              runId: payload.runId ?? `local-${Date.now()}`,
              modeId: activeMode.id,
              score: payload.score,
              formattedScore: payload.formattedScore,
              achievedAt: new Date().toISOString(),
              rank: payload.rank ?? null,
              isNewBest: payload.isNewBest,
            },
            ...prev.slice(0, 9),
          ]);
        },
      },
    });

    const unsubConflict = runtime.saves.onConflict((conflict) => {
      setSaveConflict(conflict);
    });

    runtimeRef.current = runtime;
    setSdkRuntime(runtime);

    return () => {
      unsubConflict();
      runtimeRef.current = null;
      setSdkRuntime(null);
      void runtime.dispose();
    };
  }, [
    activeMode.dailyEligible,
    activeMode.id,
    authMode,
    challenge,
    challengeLoading,
    isAuthenticatedSession,
    isDaily,
    isTextInputGame,
    login,
    queryClient,
    resolvedHintLimits,
    runsOverride,
    savesOverride,
    slug,
    toggleFullscreen,
  ]);

  // Sync live audio / haptics / keybindings preference updates into active SDK runtime.
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) {
      return;
    }
    rt.audio.setMuted(audioMuted);
    rt.audio.setMasterVolume(audioVolume / 100);
    rt.audio.setSfxVolume(sfxVolume / 100);
  }, [audioMuted, audioVolume, sfxVolume]);

  useEffect(() => {
    runtimeRef.current?.haptics.setEnabled(hapticsEnabled);
  }, [hapticsEnabled]);

  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) {
      return;
    }
    try {
      rt.input.setBindings(keyBindings);
    } catch {
      // Ignore invalid persisted bindings.
    }
  }, [keyBindings]);

  useEffect(() => {
    if (!toastBanner) {
      return;
    }
    const timer = setTimeout(() => {
      setToastBanner(null);
    }, 3_500);
    return () => clearTimeout(timer);
  }, [toastBanner]);

  const handleTogglePause = useCallback(() => {
    if (summary || saveConflict) {
      return;
    }
    setIsPaused((prev) => {
      const next = !prev;
      runtimeRef.current?.emitPauseChange(next);
      return next;
    });
  }, [saveConflict, summary]);

  const handleResume = useCallback(() => {
    setIsPaused(false);
    runtimeRef.current?.emitPauseChange(false);
  }, []);

  const handleRestart = useCallback(() => {
    setIsPaused(false);
    setSummary(null);
    setChallengeCopied(false);
    setChallengeShareUrl(null);
    runtimeRef.current?.emitPauseChange(false);
    runtimeRef.current?.emitRestart();
  }, []);

  const overlayBlocksGameInput = Boolean(summary || saveConflict || drawerOpen || isPaused);

  useEffect(() => {
    if (!sdkRuntime || !overlayBlocksGameInput) {
      return;
    }
    sdkRuntime.input.detach();
    return () => {
      if (!sdkRuntime.isDisposed()) {
        sdkRuntime.input.attach();
      }
    };
  }, [overlayBlocksGameInput, sdkRuntime]);

  // Global keyboard shortcuts: Escape / KeyP toggle Pause, KeyF toggles Fullscreen (via KeyboardEvent.code).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.code === RESERVED_FULLSCREEN_CODE) {
        if (isTextInputGame) {
          return;
        }
        // InputManager handles KeyF when attached; guard fallback when no game runtime exists.
        if (!runtimeRef.current || overlayBlocksGameInput) {
          event.preventDefault();
          toggleFullscreen();
        }
        return;
      }

      if (event.code === 'Escape') {
        if (drawerOpen) {
          setDrawerOpen(false);
          return;
        }
        handleTogglePause();
        return;
      }

      if (event.code === 'KeyP' && !drawerOpen && !isTextInputGame) {
        event.preventDefault();
        handleTogglePause();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerOpen, handleTogglePause, isTextInputGame, overlayBlocksGameInput, toggleFullscreen]);

  const handleSelectMode = useCallback(
    (nextModeId: string) => {
      setSelectedModeLocal(nextModeId);
      setDrawerOpen(false);
      onModeChange?.(nextModeId);
    },
    [onModeChange],
  );

  const handleChallengeSeed = useCallback(() => {
    const challengeId = summary?.runId ?? summary?.challengeSeed;
    if (!challengeId) {
      return;
    }
    const targetPath = `/games/${slug}?challenge=${encodeURIComponent(challengeId)}`;
    const shareUrl = buildShareUrl(targetPath);
    setChallengeShareUrl(shareUrl);
    setChallengeCopied(true);

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(shareUrl).catch(() => {
        // Clipboard access may be unavailable in restricted contexts.
      });
    }
  }, [slug, summary]);

  const handleResolveConflict = useCallback(async (resolution: SaveConflictResolution) => {
    const rt = runtimeRef.current;
    if (!rt) {
      setSaveConflict(null);
      return;
    }

    setResolvingConflict(true);
    try {
      await rt.saves.resolveConflict(resolution);
      setSaveConflict(null);
    } finally {
      setResolvingConflict(false);
    }
  }, []);

  const gameTitle = game ? (game.localized[locale]?.title ?? game.localized.en.title) : slug;
  const activeModeTitle = activeMode.locales[locale]?.title ?? activeMode.locales.en.title;
  const GameIcon = game ? resolveGameIcon(game.icon) : Gamepad2;
  const isGameDisabled = Boolean(game && !game.enabled);

  return (
    <div
      ref={stageContainerRef}
      data-testid="game-player-page"
      data-game-accent={game?.accent ?? 'indigo'}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      className="relative flex h-dvh w-full flex-col overflow-hidden bg-canvas text-foreground pt-[calc(var(--tg-safe-top)+var(--tg-content-safe-top))]"
    >
      {/* Collapsible 44px thin HUD */}
      {hudCollapsed ? (
        <div
          data-testid="player-hud-collapsed"
          className="absolute right-3 top-2 z-20 flex items-center gap-1.5"
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => setHudCollapsed(false)}
            aria-label={t('player.hud.expandAria')}
            data-testid="hud-expand-button"
            className="h-8 gap-1.5 bg-surface/90 px-2.5 text-xs backdrop-blur-md"
          >
            <ChevronDown className="size-3.5" aria-hidden="true" />
            <span className="font-mono font-semibold tabular-nums">{scoreDisplay}</span>
          </Button>
        </div>
      ) : (
        <header
          data-testid="player-hud-bar"
          className="z-20 flex h-[44px] shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/95 px-2 sm:px-3 backdrop-blur-md"
        >
          {/* Left: Back link, Game title & active mode selector badge */}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              asChild
              className="h-8 px-2 text-xs shrink-0"
              data-testid="hud-back-link"
            >
              <Link to="/">
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{t('player.back')}</span>
              </Link>
            </Button>

            <span className="game-accent-surface hidden sm:flex size-6 shrink-0 items-center justify-center rounded-md border">
              <GameIcon className="size-3.5" aria-hidden="true" />
            </span>

            <h1
              data-testid="hud-game-title"
              className="truncate text-xs sm:text-sm font-bold tracking-tight text-foreground max-w-28 sm:max-w-44"
            >
              {gameTitle}
            </h1>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={t('player.hud.modeSwitchAria', { mode: activeModeTitle })}
              data-testid="hud-mode-badge"
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border bg-elevated px-2 text-[11px] font-medium text-foreground hover:border-primary/50 transition-colors cursor-pointer"
            >
              <span className="max-w-24 truncate">{activeModeTitle}</span>
              <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
            </button>
          </div>

          {/* Center: Score + HUD stat pills + Challenge target */}
          <div
            data-testid="hud-stats-bar"
            className="flex min-w-0 items-center justify-center gap-1.5 sm:gap-2 overflow-hidden"
          >
            <div
              data-testid="hud-score-pill"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated/90 px-2.5 py-0.5 text-xs"
            >
              <span className="hidden md:inline text-xs text-muted-foreground">
                {t('player.scoreLabel')}
              </span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {scoreDisplay}
              </span>
            </div>

            {hudMetrics.map((metric) => (
              <div
                key={metric.label}
                data-testid={`hud-metric-${metric.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                className="hidden sm:inline-flex items-center gap-1 rounded-full border border-border bg-canvas/80 px-2 py-0.5 text-[11px]"
              >
                <span className="text-muted-foreground">{metric.label}:</span>
                <span className="font-mono font-semibold text-foreground tabular-nums">
                  {metric.value}
                </span>
              </div>
            ))}

            {challengeContext ? (
              <Badge
                variant="warning"
                data-testid="hud-challenge-badge"
                className="hidden lg:inline-flex gap-1 text-[11px]"
              >
                <Swords className="size-3" aria-hidden="true" />
                <span>
                  {challengeContext.targetScore > 0
                    ? t('player.challengeTarget', {
                        score: challengeContext.targetScore.toLocaleString(),
                        challenger: challengeContext.challengerName,
                      })
                    : t('player.challengeActive', { runId: challengeContext.runId })}
                </span>
              </Badge>
            ) : null}
          </div>

          {/* Right: Audio mute, Pause, Fullscreen (KeyF), Drawer, Collapse */}
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleAudioMuted}
              aria-label={t('player.hud.muteAria')}
              data-testid="hud-mute-button"
              className="size-8"
            >
              {audioMuted ? (
                <VolumeX className="size-4 text-muted-foreground" aria-hidden="true" />
              ) : (
                <Volume2 className="size-4" aria-hidden="true" />
              )}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={handleTogglePause}
              aria-label={t('player.hud.pauseAria')}
              data-testid="hud-pause-button"
              className="size-8"
            >
              {isPaused ? (
                <Play className="size-4 text-primary" aria-hidden="true" />
              ) : (
                <Pause className="size-4" aria-hidden="true" />
              )}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={toggleFullscreen}
              aria-label={t('player.hud.fullscreenAria')}
              data-testid="hud-fullscreen-button"
              className="size-8"
            >
              {isFullscreen ? (
                <Minimize2 className="size-4 text-primary" aria-hidden="true" />
              ) : (
                <Maximize2 className="size-4" aria-hidden="true" />
              )}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-label={t('player.hud.drawerAria')}
              data-testid="hud-drawer-button"
              className="size-8"
            >
              <PanelRight className="size-4" aria-hidden="true" />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => setHudCollapsed(true)}
              aria-label={t('player.hud.collapseAria')}
              data-testid="hud-collapse-button"
              className="hidden sm:inline-flex size-8"
            >
              <ChevronUp className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </header>
      )}

      {/* Toast notification banner driven by sdk.hud.toast */}
      {toastBanner ? (
        <div
          role="status"
          data-testid="player-toast"
          className={cn(
            'pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-lg backdrop-blur-md',
            toastBanner.kind === 'success'
              ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
              : toastBanner.kind === 'warning'
                ? 'border-amber-500/40 bg-amber-500/20 text-amber-300'
                : 'border-border bg-elevated/95 text-foreground',
          )}
        >
          {toastBanner.message}
        </div>
      ) : null}

      {/* Main Game Stage */}
      <main
        data-testid="player-stage"
        className="relative flex flex-1 min-h-0 w-full items-center justify-center overflow-y-auto overflow-x-hidden overscroll-y-contain bg-canvas"
      >
        {isGameDisabled ? (
          <div
            data-testid="player-stage-disabled"
            className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-surface p-6 text-center shadow-sm"
          >
            <span className="flex size-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-500">
              <GameIcon className="size-6" aria-hidden="true" />
            </span>
            <h2 className="text-base font-semibold text-foreground">
              {t('player.stage.disabledTitle')}
            </h2>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {t('player.stage.disabledDescription')}
            </p>
            <Button variant="default" size="sm" asChild className="mt-1">
              <Link to="/">
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>{t('player.back')}</span>
              </Link>
            </Button>
          </div>
        ) : null}

        {!isGameDisabled && moduleState === 'loading' ? (
          <div
            data-testid="player-stage-loading"
            className="flex flex-col items-center gap-3 p-6 text-center"
          >
            <span className="game-accent-surface flex size-12 items-center justify-center rounded-xl border">
              <GameIcon className="size-6" aria-hidden="true" />
            </span>
            <p className="text-sm text-muted-foreground">{t('player.stage.loading')}</p>
          </div>
        ) : null}

        {!isGameDisabled && moduleState === 'ready' && GameComponent && sdkRuntime ? (
          <div
            data-testid="player-game-mount"
            className="h-full w-full overflow-y-auto overflow-x-hidden overscroll-y-contain"
          >
            <GameComponent sdk={sdkRuntime.sdk} />
          </div>
        ) : null}

        {moduleState === 'coming_soon' ? (
          <div
            data-testid="player-coming-soon"
            className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-surface/90 p-6 text-center shadow-lg"
          >
            <span className="game-accent-surface flex size-14 items-center justify-center rounded-2xl border">
              <GameIcon className="size-7" aria-hidden="true" />
            </span>
            <Badge variant="outline">{t('player.stage.comingSoonBadge')}</Badge>
            <div className="space-y-1.5">
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                {game
                  ? t('player.stage.comingSoonTitle', { game: gameTitle })
                  : t('player.stage.unknownTitle')}
              </h2>
              <p className="text-sm text-muted-foreground">
                {game
                  ? t('player.stage.comingSoonDescription')
                  : t('player.stage.unknownDescription', { slug })}
              </p>
            </div>
            {challengeContext ? (
              <Badge variant="warning" className="font-mono text-xs">
                <Swords className="size-3.5" aria-hidden="true" />
                <span>{t('player.challengeActive', { runId: challengeContext.runId })}</span>
              </Badge>
            ) : null}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button variant="default" size="sm" onClick={() => setDrawerOpen(true)}>
                <PanelRight className="size-4" aria-hidden="true" />
                <span>{t('player.stage.openDrawer')}</span>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/leaderboards" search={{ game: slug, mode: activeMode.id }}>
                  <Trophy className="size-4" aria-hidden="true" />
                  <span>{t('player.stage.viewLeaderboard')}</span>
                </Link>
              </Button>
            </div>
          </div>
        ) : null}

        {/* System Overlays */}
        <PauseOverlay
          open={isPaused}
          audioMuted={audioMuted}
          hapticsEnabled={hapticsEnabled}
          onResume={handleResume}
          onRestart={handleRestart}
          onToggleAudio={setAudioMuted}
          onToggleHaptics={setHapticsEnabled}
        />

        <SummaryOverlay
          summary={summary}
          challengeCopied={challengeCopied}
          challengeShareUrl={challengeShareUrl}
          onPlayAgain={handleRestart}
          onChallengeSeed={handleChallengeSeed}
        />

        <SaveConflictModal
          conflict={saveConflict}
          resolving={resolvingConflict}
          onResolve={(resolution) => {
            void handleResolveConflict(resolution);
          }}
        />

        <PlayerDrawer
          open={drawerOpen}
          slug={slug}
          modes={modes}
          activeModeId={activeMode.id}
          leaderboardEntries={drawerLeaderboard?.entries ?? []}
          leaderboardLoading={drawerLeaderboardLoading}
          recentRuns={recentRuns}
          onSelectMode={handleSelectMode}
          onClose={() => setDrawerOpen(false)}
        />

        <RewardSpotlightModal
          open={spotlightOpen}
          locale={locale === 'ru' ? 'ru' : 'en'}
          rotationIndex={spotlightRotation}
          onComplete={() => {
            setSpotlightOpen(false);
            const resolver = spotlightResolverRef.current;
            spotlightResolverRef.current = null;
            resolver?.({ rewarded: true, claimToken: `spotlight-${Date.now()}` });
          }}
          onDismiss={() => {
            setSpotlightOpen(false);
            const resolver = spotlightResolverRef.current;
            spotlightResolverRef.current = null;
            resolver?.({ rewarded: false, reason: 'dismissed' });
          }}
        />
      </main>
    </div>
  );
}

export function GamePlayerRoutePage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const search = useSearch({ strict: false }) as {
    mode?: string;
    challenge?: string;
    daily?: boolean | string;
  };
  const navigate = useNavigate();
  const isDaily = search.daily === true || search.daily === '1' || search.daily === 'true';

  const handleModeChange = useCallback(
    (nextModeId: string) => {
      void navigate({
        to: '/games/$slug',
        params: { slug },
        search: {
          mode: nextModeId,
          ...(search.challenge ? { challenge: search.challenge } : {}),
        },
        replace: true,
      });
    },
    [navigate, search.challenge, slug],
  );

  return (
    <GamePlayerPage
      slug={slug}
      mode={search.mode}
      challenge={search.challenge}
      isDaily={isDaily}
      onModeChange={handleModeChange}
    />
  );
}
