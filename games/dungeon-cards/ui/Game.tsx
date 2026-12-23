import type { GameComponentProps, SoundCue } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import {
  Axe,
  BookOpen,
  Coins,
  Crown,
  Ghost,
  Heart,
  RotateCcw,
  Shield,
  Skull,
  Sparkles,
  Sword,
  Swords,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeOracleRecommendation,
  coordsToIndex,
  createInitialDungeonState,
  type DungeonCard,
  type DungeonMode,
  type DungeonState,
  type FeedbackBadge,
  getCardNameKey,
  getEffectiveWeaponPower,
  getWeaponNameKey,
  indexToCoords,
  isAdjacent,
  normalizeDungeonMode,
  type OracleRecommendation,
  resolveDungeonMove,
  type WeaponKind,
} from './engine.js';

const SWIPE_THRESHOLD_PX = 28;
const BOSS_INTERVAL_TURNS = 15;

function createFallbackSeed(): string {
  return `dungeon-${Date.now().toString(36)}`;
}

function renderWeaponIcon(kind: WeaponKind | null, className: string) {
  switch (kind) {
    case 'axe':
      return <Axe className={className} aria-hidden="true" />;
    case 'staff':
      return <Wand2 className={className} aria-hidden="true" />;
    default:
      return <Sword className={className} aria-hidden="true" />;
  }
}

function renderCardIcon(card: DungeonCard, mode: DungeonMode) {
  const artClass = 'size-10 sm:size-12 shrink-0 drop-shadow-sm';
  switch (card.kind) {
    case 'hero':
      return mode === 'rogue' ? (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <path
            d="M24 6 C14 6 9 15 9 25 L11 40 L24 35 L37 40 L39 25 C39 15 34 6 24 6 Z"
            fill="#4c1d95"
            stroke="#c4b5fd"
            strokeWidth="2"
          />
          <path
            d="M15 22 Q24 27 33 22"
            fill="none"
            stroke="#1e1b4b"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="19" cy="21" r="2.2" fill="#e9d5ff" />
          <circle cx="29" cy="21" r="2.2" fill="#e9d5ff" />
        </svg>
      ) : (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <path
            d="M12 20 C12 11 17 7 24 7 C31 7 36 11 36 20 V34 L24 41 L12 34 Z"
            fill="#9a3412"
            stroke="#fdba74"
            strokeWidth="2"
          />
          <rect x="16" y="19" width="16" height="5" rx="2.5" fill="#1c1917" />
          <path d="M24 10 V36" stroke="#fbbf24" strokeWidth="2.5" strokeLinecap="round" />
          <path
            d="M19 6 Q24 2 29 6"
            fill="none"
            stroke="#f97316"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'monster':
      switch (card.monsterKind) {
        case 'dragon':
          return (
            <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
              <path
                d="M10 10 L17 18 L24 12 L31 18 L38 10 L36 28 L24 42 L12 28 Z"
                fill="#7f1d1d"
                stroke="#fbbf24"
                strokeWidth="2"
              />
              <polygon points="16,24 22,27 18,29" fill="#fde047" />
              <polygon points="32,24 26,27 30,29" fill="#fde047" />
              <path
                d="M18 34 L24 38 L30 34"
                fill="none"
                stroke="#f97316"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          );
        case 'skeleton':
          return (
            <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
              <circle cx="24" cy="21" r="13" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="2" />
              <rect
                x="17"
                y="31"
                width="14"
                height="9"
                rx="3"
                fill="#e2e8f0"
                stroke="#94a3b8"
                strokeWidth="2"
              />
              <circle cx="19" cy="20" r="3.2" fill="#0f172a" />
              <circle cx="29" cy="20" r="3.2" fill="#0f172a" />
              <path d="M22 26 L24 23 L26 26 Z" fill="#0f172a" />
              <line x1="21" y1="34" x2="21" y2="39" stroke="#475569" strokeWidth="1.8" />
              <line x1="27" y1="34" x2="27" y2="39" stroke="#475569" strokeWidth="1.8" />
            </svg>
          );
        case 'orc':
          return (
            <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
              <rect
                x="10"
                y="10"
                width="28"
                height="28"
                rx="9"
                fill="#365314"
                stroke="#84cc16"
                strokeWidth="2"
              />
              <circle cx="18" cy="21" r="2.6" fill="#fef08a" />
              <circle cx="30" cy="21" r="2.6" fill="#fef08a" />
              <path d="M15 31 H33" stroke="#1a2e05" strokeWidth="3" strokeLinecap="round" />
              <polygon points="17,31 19,25 21,31" fill="#f8fafc" />
              <polygon points="27,31 29,25 31,31" fill="#f8fafc" />
            </svg>
          );
        case 'vampire':
          return (
            <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
              <path
                d="M8 14 L24 22 L40 14 L36 38 L24 43 L12 38 Z"
                fill="#4c0519"
                stroke="#fb7185"
                strokeWidth="2"
              />
              <circle cx="24" cy="22" r="10" fill="#fce7f3" />
              <circle cx="20" cy="21" r="2" fill="#e11d48" />
              <circle cx="28" cy="21" r="2" fill="#e11d48" />
              <polygon
                points="20,27 21.5,31 23,27"
                fill="#ffffff"
                stroke="#e11d48"
                strokeWidth="0.8"
              />
              <polygon
                points="25,27 26.5,31 28,27"
                fill="#ffffff"
                stroke="#e11d48"
                strokeWidth="0.8"
              />
            </svg>
          );
        default:
          return (
            <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
              <path
                d="M10 34 C10 18 16 11 24 11 C32 11 38 18 38 34 C38 39 33 41 24 41 C15 41 10 39 10 34 Z"
                fill="#65a30d"
                stroke="#bef264"
                strokeWidth="2"
              />
              <circle cx="19" cy="25" r="2.6" fill="#1a2e05" />
              <circle cx="29" cy="25" r="2.6" fill="#1a2e05" />
              <ellipse cx="17" cy="17" rx="4" ry="2" fill="#ecfccb" opacity="0.7" />
            </svg>
          );
      }
    case 'weapon':
      return renderWeaponIcon(
        card.weaponKind ?? 'sword',
        'size-8 sm:size-9 shrink-0 text-amber-400',
      );
    case 'shield':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <path
            d="M24 6 L39 12 V24 C39 34 31 40 24 43 C17 40 9 34 9 24 V12 Z"
            fill="#0369a1"
            stroke="#7dd3fc"
            strokeWidth="2.2"
          />
          <path d="M24 12 V37 M15 22 H33" stroke="#e0f2fe" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'potion':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <rect x="20" y="7" width="8" height="6" rx="2" fill="#d97706" />
          <path
            d="M19 13 H29 V19 L37 31 C39 35 36 41 31 41 H17 C12 41 9 35 11 31 L19 19 Z"
            fill="#10b981"
            stroke="#a7f3d0"
            strokeWidth="2"
          />
          <circle cx="21" cy="31" r="2.5" fill="#d1fae5" opacity="0.8" />
          <circle cx="28" cy="34" r="1.8" fill="#d1fae5" opacity="0.8" />
        </svg>
      );
    case 'gold':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <circle cx="20" cy="28" r="11" fill="#eab308" stroke="#fef08a" strokeWidth="2" />
          <circle cx="29" cy="22" r="11" fill="#f59e0b" stroke="#fef08a" strokeWidth="2" />
          <text x="29" y="27" textAnchor="middle" fill="#78350f" fontSize="14" fontWeight="900">
            $
          </text>
        </svg>
      );
    case 'ruby':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <polygon
            points="24,6 39,18 32,40 16,40 9,18"
            fill="#ec4899"
            stroke="#fbcfe8"
            strokeWidth="2"
          />
          <polygon points="24,11 33,19 24,35 15,19" fill="#f472b6" opacity="0.7" />
        </svg>
      );
    case 'chest':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <rect
            x="8"
            y="14"
            width="32"
            height="24"
            rx="5"
            fill="#7c2d12"
            stroke="#fbbf24"
            strokeWidth="2.2"
          />
          <line x1="8" y1="24" x2="40" y2="24" stroke="#fbbf24" strokeWidth="2.5" />
          <rect x="20" y="21" width="8" height="8" rx="2" fill="#fde047" />
        </svg>
      );
    case 'trap':
      return card.armed ? (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <polygon points="10,38 16,14 22,38" fill="#ef4444" stroke="#fecaca" strokeWidth="1.5" />
          <polygon points="18,38 24,10 30,38" fill="#dc2626" stroke="#fecaca" strokeWidth="1.5" />
          <polygon points="26,38 32,14 38,38" fill="#ef4444" stroke="#fecaca" strokeWidth="1.5" />
          <rect x="8" y="36" width="32" height="5" rx="2" fill="#7f1d1d" />
        </svg>
      ) : (
        <Zap className="size-8 shrink-0 text-emerald-400/80" aria-hidden="true" />
      );
    case 'scroll':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true" className={artClass}>
          <rect
            x="11"
            y="10"
            width="26"
            height="28"
            rx="4"
            fill="#fef3c7"
            stroke="#f59e0b"
            strokeWidth="2"
          />
          <path
            d="M24 16 C28 21 30 24 27 29 C25 32 21 32 20 28 C19 25 22 22 24 16 Z"
            fill="#f97316"
          />
        </svg>
      );
  }
}

function getCardStyle(card: DungeonCard, reachable: boolean, isOracleTarget: boolean): string {
  if (card.kind === 'hero') {
    return 'border-orange-500/80 bg-gradient-to-b from-orange-500/20 via-card to-card shadow-[0_0_20px_-4px_rgba(249,115,22,0.45)]';
  }

  let base = 'border-border/70 bg-card/90';
  switch (card.kind) {
    case 'monster':
      base = card.isBoss
        ? 'border-amber-400/80 bg-gradient-to-b from-purple-950/75 via-rose-950/65 to-card shadow-[0_0_22px_-4px_rgba(245,158,11,0.45)]'
        : 'border-rose-500/40 bg-gradient-to-b from-rose-500/12 to-card';
      break;
    case 'weapon':
      base = 'border-amber-500/40 bg-gradient-to-b from-amber-500/12 to-card';
      break;
    case 'shield':
      base = 'border-sky-500/40 bg-gradient-to-b from-sky-500/12 to-card';
      break;
    case 'potion':
      base = 'border-emerald-500/40 bg-gradient-to-b from-emerald-500/12 to-card';
      break;
    case 'gold':
      base = 'border-yellow-500/40 bg-gradient-to-b from-yellow-500/12 to-card';
      break;
    case 'ruby':
      base = 'border-pink-500/45 bg-gradient-to-b from-pink-500/14 to-card';
      break;
    case 'chest':
      base = 'border-purple-500/45 bg-gradient-to-b from-purple-500/14 to-card';
      break;
    case 'trap':
      base = card.armed
        ? 'border-red-500/60 bg-gradient-to-b from-red-500/18 to-card'
        : 'border-emerald-500/35 bg-gradient-to-b from-emerald-500/8 to-card';
      break;
    case 'scroll':
      base = 'border-orange-500/45 bg-gradient-to-b from-orange-500/14 to-card';
      break;
  }

  if (isOracleTarget) {
    return `${base} ring-2 ring-amber-400 shadow-[0_0_24px_-2px_rgba(251,191,36,0.65)] scale-[1.02]`;
  }

  if (reachable) {
    return `${base} cursor-pointer hover:border-orange-400/80 hover:-translate-y-0.5 active:scale-95`;
  }

  return `${base} opacity-75`;
}

function getFeedbackToneClass(tone: FeedbackBadge['tone']): string {
  switch (tone) {
    case 'damage':
      return 'bg-red-500 text-white';
    case 'heal':
      return 'bg-emerald-500 text-white';
    case 'gold':
      return 'bg-amber-400 text-slate-950';
    case 'weapon':
      return 'bg-orange-500 text-white';
    case 'shield':
      return 'bg-sky-500 text-white';
    case 'crit':
      return 'bg-violet-500 text-white';
    case 'fire':
      return 'bg-rose-500 text-white';
  }
}

export default function DungeonCardsGame({ sdk }: GameComponentProps) {
  const mode: DungeonMode = normalizeDungeonMode(sdk.modeId);
  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 2, placement: 'dungeon_oracle' });

  const [state, setState] = useState<DungeonState>(() =>
    createInitialDungeonState(sdk.env.daily?.seed ?? createFallbackSeed(), mode),
  );
  const [paused, setPaused] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [oracle, setOracle] = useState<OracleRecommendation | null>(null);
  const [feedbackBadges, setFeedbackBadges] = useState<readonly FeedbackBadge[]>([]);
  const [eventBanner, setEventBanner] = useState<{
    readonly text: string;
    readonly tone: 'info' | 'success' | 'warning';
  } | null>(null);

  const stateRef = useRef<DungeonState>(state);
  const pausedRef = useRef(false);
  const rulesOpenRef = useRef(false);
  const runTokenRef = useRef<string | null>(null);
  const activeSeedRef = useRef<string>(sdk.env.daily?.seed ?? createFallbackSeed());
  const startedAtMsRef = useRef<number>(Date.now());
  const runGenerationRef = useRef<number>(0);
  const finishDispatchedRef = useRef<boolean>(false);
  const badgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeOriginRef = useRef<{
    readonly x: number;
    readonly y: number;
    readonly id: number;
  } | null>(null);

  stateRef.current = state;
  pausedRef.current = paused;
  rulesOpenRef.current = rulesOpen;

  const playCue = useCallback(
    (cue: SoundCue) => {
      if (sdk.audio.playCue) {
        sdk.audio.playCue(cue);
      } else {
        const freqMap: Record<SoundCue, number> = {
          click: 360,
          move: 280,
          rotate: 320,
          drop: 240,
          score: 520,
          combo: 660,
          level_up: 780,
          hit: 160,
          win: 880,
          game_over: 120,
          error: 180,
        };
        sdk.audio.playBeep(freqMap[cue] ?? 320, 75, 'triangle');
      }
    },
    [sdk],
  );

  const syncHud = useCallback(
    (next: DungeonState) => {
      sdk.hud.setScore(next.gold, sdk.format.number(next.gold));
      sdk.hud.setMetrics([
        { label: sdk.t('hud.floor'), value: next.floor },
        { label: sdk.t('hud.hp'), value: `${next.hp}/${next.maxHp}` },
        { label: sdk.t('hud.kills'), value: next.monstersSlain },
      ]);
    },
    [sdk],
  );

  const startFreshRun = useCallback(async () => {
    runGenerationRef.current += 1;
    const gen = runGenerationRef.current;
    finishDispatchedRef.current = false;
    setSubmitting(false);
    setOracle(null);
    setFeedbackBadges([]);
    setEventBanner(null);
    hintBudget.reset();

    let seed = sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? createFallbackSeed();
    runTokenRef.current = null;

    try {
      const started = await sdk.runs.start(mode);
      if (gen !== runGenerationRef.current) return;
      runTokenRef.current = started.runToken;
      if (started.seed) {
        seed = started.seed;
      }
    } catch {
      // Offline / local fallback
    }

    if (gen !== runGenerationRef.current) return;
    activeSeedRef.current = seed;
    startedAtMsRef.current = Date.now();

    const initial = createInitialDungeonState(seed, mode);
    stateRef.current = initial;
    setState(initial);
    syncHud(initial);
    sdk.hud.setPlaying(true);
  }, [hintBudget.reset, mode, sdk, syncHud]);

  const finalizeRun = useCallback(
    async (finalState: DungeonState, gen: number) => {
      if (finishDispatchedRef.current) return;
      finishDispatchedRef.current = true;
      sdk.hud.setPlaying(false);
      setSubmitting(true);

      const durationMs = Math.max(1000, Date.now() - startedAtMsRef.current);
      const metrics = [
        { label: sdk.t('hud.floor'), value: finalState.floor },
        { label: sdk.t('hud.turn'), value: finalState.turn },
        { label: sdk.t('hud.kills'), value: finalState.monstersSlain },
      ];

      try {
        const result = await sdk.runs.finish({
          runToken: runTokenRef.current,
          modeId: mode,
          score: finalState.gold,
          durationMs,
          metadata: {
            turns: finalState.turn,
            floor: finalState.floor,
            monsters_slain: finalState.monstersSlain,
            bosses_slain: finalState.bossesSlain,
            max_weapon: finalState.maxWeapon,
            mode,
          },
        });
        if (gen !== runGenerationRef.current) return;

        sdk.hud.showSummary({
          score: result?.score ?? finalState.gold,
          formattedScore: sdk.format.number(result?.score ?? finalState.gold),
          isNewBest: result?.isNewBest ?? false,
          outcome: 'finished',
          rank: result?.rank ?? null,
          totalPlayers: result?.totalPlayers ?? null,
          xpGained: result?.xpGained ?? 0,
          unlockedAchievements: result?.unlockedAchievements ?? [],
          metrics,
          challengeSeed: activeSeedRef.current,
          runId: result?.runId ?? null,
        });
      } catch {
        if (gen !== runGenerationRef.current) return;
        sdk.hud.showSummary({
          score: finalState.gold,
          formattedScore: sdk.format.number(finalState.gold),
          outcome: 'finished',
          metrics,
          challengeSeed: activeSeedRef.current,
        });
      } finally {
        if (gen === runGenerationRef.current) {
          setSubmitting(false);
        }
      }
    },
    [mode, sdk],
  );

  const performMove = useCallback(
    (targetIndex: number) => {
      if (pausedRef.current || rulesOpenRef.current) return;
      const current = stateRef.current;
      if (current.gameOver) return;

      const resolution = resolveDungeonMove(current, targetIndex);
      if (!resolution) return;

      stateRef.current = resolution.state;
      setState(resolution.state);
      setOracle(null);
      syncHud(resolution.state);
      playCue(resolution.soundCue);

      if (resolution.soundCue === 'hit' || resolution.soundCue === 'game_over') {
        sdk.haptics.vibrate('error');
      } else if (resolution.soundCue === 'level_up' || resolution.soundCue === 'combo') {
        sdk.haptics.vibrate('success');
      } else {
        sdk.haptics.vibrate('tap');
      }

      if (resolution.feedback.length > 0) {
        setFeedbackBadges(resolution.feedback);
        if (badgeTimerRef.current !== null) {
          clearTimeout(badgeTimerRef.current);
        }
        badgeTimerRef.current = setTimeout(() => {
          setFeedbackBadges([]);
          badgeTimerRef.current = null;
        }, 780);
      }

      if (resolution.eventMessage) {
        const translatedParams: Record<string, string | number> = {
          ...resolution.eventMessage.params,
        };
        if (typeof translatedParams.name === 'string') {
          translatedParams.name = sdk.t(`cards.${translatedParams.name}`);
        }
        const text = sdk.t(resolution.eventMessage.key, translatedParams);
        setEventBanner({ text, tone: resolution.eventMessage.tone });
        if (resolution.bossSpawned) {
          sdk.hud.toast(text, 'warning');
        }
      } else {
        setEventBanner(null);
      }

      if (resolution.state.gameOver) {
        void finalizeRun(resolution.state, runGenerationRef.current);
      }
    },
    [finalizeRun, playCue, sdk, syncHud],
  );

  const stepDirection = useCallback(
    (dr: number, dc: number) => {
      const current = stateRef.current;
      const { row, col } = indexToCoords(current.heroIndex);
      const nextIdx = coordsToIndex(row + dr, col + dc);
      if (nextIdx !== null) {
        performMove(nextIdx);
      }
    },
    [performMove],
  );

  const applyOracleHint = useCallback((): boolean => {
    const current = stateRef.current;
    if (current.gameOver || pausedRef.current) return false;
    const rec = computeOracleRecommendation(current);
    if (!rec) return false;
    setOracle(rec);
    playCue('click');
    return true;
  }, [playCue]);

  const canApplyOracle = useCallback((): boolean => {
    return !stateRef.current.gameOver && !pausedRef.current;
  }, []);

  // Initialize run on mount / mode change
  useEffect(() => {
    void startFreshRun();
    return () => {
      if (badgeTimerRef.current !== null) {
        clearTimeout(badgeTimerRef.current);
      }
      sdk.hud.setPlaying(false);
    };
  }, [sdk, startFreshRun]);

  // SDK pause & restart hooks
  useEffect(() => {
    const offPause = sdk.hud.onPauseChange((nextPaused) => {
      pausedRef.current = nextPaused;
      setPaused(nextPaused);
    });
    const offRestart = sdk.hud.onRestart(() => {
      void startFreshRun();
    });
    return () => {
      offPause();
      offRestart();
    };
  }, [sdk, startFreshRun]);

  // Keyboard controls strictly via KeyboardEvent.code
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.code === 'Escape' && rulesOpenRef.current) {
        event.preventDefault();
        setRulesOpen(false);
        return;
      }

      if (pausedRef.current || rulesOpenRef.current) return;

      switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
          event.preventDefault();
          stepDirection(-1, 0);
          break;
        case 'ArrowDown':
        case 'KeyS':
          event.preventDefault();
          stepDirection(1, 0);
          break;
        case 'ArrowLeft':
        case 'KeyA':
          event.preventDefault();
          stepDirection(0, -1);
          break;
        case 'ArrowRight':
        case 'KeyD':
          event.preventDefault();
          stepDirection(0, 1);
          break;
        case 'KeyH':
          event.preventDefault();
          if (hintBudget.canRequestHint) {
            void hintBudget.requestHint(applyOracleHint, canApplyOracle);
          }
          break;
        case 'KeyR':
          if (stateRef.current.gameOver) {
            event.preventDefault();
            void startFreshRun();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyOracleHint, canApplyOracle, hintBudget, startFreshRun, stepDirection]);

  // Touch / pointer swipe handling on board
  const handlePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    swipeOriginRef.current = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
    };
  }, []);

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const origin = swipeOriginRef.current;
      swipeOriginRef.current = null;
      if (!origin || origin.id !== event.pointerId) return;

      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) {
        return;
      }

      if (Math.abs(dx) > Math.abs(dy)) {
        stepDirection(0, dx > 0 ? 1 : -1);
      } else {
        stepDirection(dy > 0 ? 1 : -1, 0);
      }
    },
    [stepDirection],
  );

  const oracleReasonText = useMemo(() => {
    if (!oracle) return null;
    const params: Record<string, string | number> = { ...oracle.reasonParams };
    if (typeof params.name === 'string') {
      params.name = sdk.t(`cards.${params.name}`);
    }
    if (typeof params.enemy === 'string') {
      params.enemy = sdk.t(`cards.${params.enemy}`);
    }
    return sdk.t(oracle.reasonKey, params);
  }, [oracle, sdk]);

  const hasBossOnBoard = useMemo(
    () => state.board.some((c) => c.kind === 'monster' && c.isBoss),
    [state.board],
  );

  const turnsUntilBoss = BOSS_INTERVAL_TURNS - (state.turn % BOSS_INTERVAL_TURNS);
  const hpPercent = Math.max(0, Math.min(100, Math.round((state.hp / state.maxHp) * 100)));
  const hpBarColor =
    hpPercent > 55 ? 'bg-emerald-500' : hpPercent > 28 ? 'bg-amber-500' : 'bg-red-500';
  const effectiveWeapon = getEffectiveWeaponPower(state.weapon, mode);

  const formatCardSubtitle = (card: DungeonCard): string => {
    const mult = mode === 'rogue' ? 2 : 1;
    switch (card.kind) {
      case 'hero':
        return `${state.hp}/${state.maxHp} ${sdk.t('hud.hp')}`;
      case 'monster':
        return sdk.t('cardSub.monster', { value: card.value });
      case 'weapon':
        return sdk.t('cardSub.weapon', { value: card.value });
      case 'shield':
        return sdk.t('cardSub.shield', { value: card.value });
      case 'potion':
        return sdk.t('cardSub.potion', { value: card.value });
      case 'gold':
      case 'ruby':
        return sdk.t('cardSub.gold', { value: card.value * mult });
      case 'chest':
        return sdk.t('cardSub.chest');
      case 'trap':
        return card.armed
          ? sdk.t('cardSub.trapArmed', { value: card.value })
          : sdk.t('cardSub.trapSafe', { value: 3 * mult });
      case 'scroll':
        return sdk.t('cardSub.scroll', { value: card.value });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[460px] flex-col gap-3 overflow-x-hidden px-3 py-3 select-none">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/35 bg-orange-500/12 px-2.5 py-1 text-xs font-bold text-orange-600 dark:text-orange-300">
            {mode === 'rogue' ? (
              <Ghost className="size-3.5" aria-hidden="true" />
            ) : (
              <Swords className="size-3.5" aria-hidden="true" />
            )}
            {sdk.t(`modes.${mode}`)}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[11px] font-bold tabular-nums ${
              hasBossOnBoard
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'border-border/70 bg-muted/50 text-muted-foreground'
            }`}
          >
            <Crown className="size-3" aria-hidden="true" />
            {hasBossOnBoard
              ? sdk.t('hud.bossActive')
              : sdk.t('hud.bossIn', { turns: turnsUntilBoss })}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            label={sdk.t('oracle.button')}
            onHint={applyOracleHint}
            canApply={canApplyOracle}
            disabled={state.gameOver || paused}
          />
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            aria-label={sdk.t('controls.rulesButton')}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{sdk.t('controls.rulesButton')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void startFreshRun();
            }}
            aria-label={sdk.t('controls.restartButton')}
            className="inline-flex items-center gap-1 rounded-xl border border-border/70 bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Hero Vitals & Gear Strip */}
      <div className="rounded-2xl border border-border/70 bg-card/90 p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-bold">
            <Heart className="size-4 fill-red-500 text-red-500" aria-hidden="true" />
            <span className="tabular-nums">
              {state.hp} / {state.maxHp} {sdk.t('hud.hp')}
            </span>
          </div>
          <div className="flex items-center gap-3 tabular-nums text-muted-foreground">
            <span>
              {sdk.t('hud.floor')} <strong className="text-foreground">{state.floor}</strong>
            </span>
            <span>
              {sdk.t('hud.turn')} <strong className="text-foreground">{state.turn}</strong>
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-amber-500">
              <Coins className="size-3.5" aria-hidden="true" />
              {sdk.format.number(state.gold)}
            </span>
          </div>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full rounded-full transition-all duration-300 ${hpBarColor}`}
            style={{ width: `${hpPercent}%` }}
          />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 font-semibold text-amber-700 dark:text-amber-300">
              {renderWeaponIcon(state.weaponKind, 'size-3.5')}
              <span>{sdk.t(getWeaponNameKey(state.weaponKind))}</span>
              {state.weapon > 0 ? (
                <span className="rounded bg-amber-500/20 px-1 text-[11px] font-bold tabular-nums">
                  {effectiveWeapon}
                  {mode === 'rogue' ? '!' : ''}
                </span>
              ) : null}
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 font-semibold text-sky-700 dark:text-sky-300">
              <Shield className="size-3.5" aria-hidden="true" />
              <span>{sdk.t('hud.shield')}</span>
              <span className="rounded bg-sky-500/20 px-1 text-[11px] font-bold tabular-nums">
                {state.shield}
              </span>
            </div>
          </div>

          {mode === 'rogue' ? (
            <span className="rounded-md border border-violet-500/35 bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-violet-600 dark:text-violet-300">
              {sdk.t('hud.critBadge')}
            </span>
          ) : null}
        </div>
      </div>

      {/* Oracle Hint Banner or Event Banner */}
      {oracleReasonText ? (
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/12 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
          <Sparkles className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span className="leading-snug">{oracleReasonText}</span>
        </div>
      ) : eventBanner ? (
        <div
          className={`rounded-xl border px-3 py-2 text-xs font-medium ${
            eventBanner.tone === 'warning'
              ? 'border-red-500/45 bg-red-500/12 text-red-700 dark:text-red-300'
              : eventBanner.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-border/70 bg-muted/60 text-foreground'
          }`}
        >
          {eventBanner.text}
        </div>
      ) : null}

      {/* 3x3 Dungeon Card Grid */}
      <div
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        className="relative grid grid-cols-3 gap-2.5 touch-none sm:gap-3"
      >
        {state.board.map((card, index) => {
          const isHero = card.kind === 'hero';
          const reachable = !state.gameOver && !paused && isAdjacent(state.heroIndex, index);
          const isOracleTarget = oracle !== null && oracle.targetIndex === index;
          const cellBadges = feedbackBadges.filter((b) => b.cellIndex === index);

          return (
            <button
              key={card.id}
              type="button"
              disabled={!reachable}
              onClick={() => performMove(index)}
              aria-label={`${sdk.t(getCardNameKey(card, mode))} ${formatCardSubtitle(card)}`}
              className={`relative flex aspect-[4/4.35] flex-col items-center justify-between rounded-2xl border-2 p-2.5 text-center transition-all duration-150 ${getCardStyle(card, reachable, isOracleTarget)}`}
            >
              {/* Top Corner Value Badge */}
              <div className="flex w-full items-center justify-between gap-1">
                {card.isBoss ? (
                  <span className="rounded-md bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider text-amber-300 uppercase">
                    BOSS
                  </span>
                ) : isOracleTarget ? (
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-400 px-1.5 py-0.5 text-[9px] font-extrabold text-slate-950">
                    <Sparkles className="size-2.5" aria-hidden="true" />
                    {sdk.t('oracle.badge')}
                  </span>
                ) : (
                  <span />
                )}

                {card.kind !== 'chest' ? (
                  <span
                    className={`rounded-lg px-1.5 py-0.5 text-xs font-extrabold tabular-nums ${
                      card.kind === 'hero'
                        ? 'bg-orange-500/20 text-orange-600 dark:text-orange-300'
                        : card.kind === 'monster'
                          ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                          : card.kind === 'potion'
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                            : card.kind === 'shield'
                              ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300'
                              : card.kind === 'trap'
                                ? card.armed
                                  ? 'bg-red-500/25 text-red-500'
                                  : 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {card.kind === 'hero'
                      ? state.hp
                      : card.kind === 'gold' || card.kind === 'ruby'
                        ? card.value * (mode === 'rogue' ? 2 : 1)
                        : card.kind === 'trap' && !card.armed
                          ? 0
                          : card.value}
                  </span>
                ) : null}
              </div>

              {/* Center Icon */}
              <div className="my-auto flex flex-col items-center justify-center gap-1">
                {renderCardIcon(card, mode)}
                <span className="line-clamp-1 text-[11px] font-bold leading-tight text-foreground sm:text-xs">
                  {sdk.t(getCardNameKey(card, mode))}
                </span>
              </div>

              {/* Bottom Stat Line */}
              <span className="line-clamp-1 text-[10px] font-semibold text-muted-foreground tabular-nums">
                {formatCardSubtitle(card)}
              </span>

              {/* Reachable Subtle Indicator */}
              {reachable && !isHero && !isOracleTarget ? (
                <span
                  className="pointer-events-none absolute inset-x-4 bottom-1 h-0.5 rounded-full bg-orange-400/50"
                  aria-hidden="true"
                />
              ) : null}

              {/* Floating Feedback Badges */}
              {cellBadges.length > 0 ? (
                <div className="pointer-events-none absolute inset-x-1 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-1">
                  {cellBadges.map((badge) => (
                    <span
                      key={badge.id}
                      className={`animate-bounce rounded-full px-2 py-0.5 text-[11px] font-extrabold shadow-md tabular-nums ${getFeedbackToneClass(badge.tone)}`}
                    >
                      {badge.text}
                    </span>
                  ))}
                </div>
              ) : null}
            </button>
          );
        })}

        {/* Paused Overlay */}
        {paused ? (
          <div className="absolute inset-0 z-30 flex items-center justify-center rounded-2xl bg-background/80 backdrop-blur-sm">
            <span className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-bold shadow-md">
              {sdk.t('status.paused')}
            </span>
          </div>
        ) : null}

        {/* Game Over Overlay */}
        {state.gameOver ? (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 rounded-2xl bg-background/85 p-5 text-center backdrop-blur-sm">
            <Skull className="size-10 text-red-500" aria-hidden="true" />
            <div>
              <h3 className="text-base font-extrabold text-foreground">
                {sdk.t('status.gameOverTitle')}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {sdk.t('status.gameOverSubtitle', {
                  floor: state.floor,
                  turn: state.turn,
                  gold: sdk.format.number(state.gold),
                })}
              </p>
            </div>
            {submitting ? (
              <span className="text-xs font-medium text-muted-foreground">
                {sdk.t('status.submitting')}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                void startFreshRun();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white shadow-sm transition-transform hover:bg-orange-600 active:scale-95"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {sdk.t('controls.restartButton')}
            </button>
          </div>
        ) : null}
      </div>

      {/* Controls Hint */}
      <p className="text-center text-[11px] text-muted-foreground">
        {sdk.env.device === 'mobile' ? sdk.t('controls.hintMobile') : sdk.t('controls.hintDesktop')}
      </p>

      {/* Rules Modal */}
      {rulesOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-foreground">
                <Swords className="size-4 text-orange-500" aria-hidden="true" />
                {sdk.t('rules.title')}
              </h2>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                aria-label={sdk.t('controls.close')}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
              <p className="text-foreground">{sdk.t('rules.intro')}</p>
              <p>{sdk.t('rules.combat')}</p>
              <p>{sdk.t('rules.traps')}</p>
              <p>{sdk.t('rules.bosses')}</p>
              <p>{sdk.t('rules.rogue')}</p>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-orange-600"
              >
                {sdk.t('controls.close')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
