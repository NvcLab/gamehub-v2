import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import { HelpCircle, RotateCcw, Sparkles, Trophy, X, Zap } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  analyzeSmartHint,
  clampAimX,
  createSeededRng,
  DANGER_LIMIT_SEC,
  DANGER_Y,
  DROP_Y,
  FLOOR_Y,
  FRUIT_SPECS,
  type FruitBody,
  getFruitSpec,
  type HintOverlay,
  JAR_HEIGHT,
  JAR_WIDTH,
  MAX_FRUIT_TIER,
  type Particle,
  rollNextTier,
  type ScorePopup,
  WALL_PADDING,
} from './fruits';
import { drawFruit, renderJarScene } from './renderer';

interface PhysicsWorld {
  fruits: FruitBody[];
  particles: Particle[];
  popups: ScorePopup[];
  nextId: number;
  aimX: number;
  currentTier: number;
  nextTier: number;
  dropCooldown: number;
  dropsCount: number;
  mergesCount: number;
  maxTier: number;
  score: number;
  comboCount: number;
  comboTimer: number;
  dangerTimer: number;
  hintOverlay: HintOverlay | null;
  shakeTimer: number;
  shakeStrength: number;
  isGameOver: boolean;
  rng: () => number;
  startedAtMs: number;
  runToken: string | null;
  runSeed: string;
  runSubmitted: boolean;
}

interface HudSnapshot {
  readonly score: number;
  readonly bestScore: number;
  readonly nextTier: number;
  readonly maxTier: number;
  readonly mergesCount: number;
  readonly comboCount: number;
  readonly dangerRemainingSec: number | null;
  readonly isGameOver: boolean;
  readonly isPaused: boolean;
}

const SUBSTEPS = 6;
const RELAX_PASSES = 5;
const RESTITUTION = 0.22;
const WALL_FRICTION = 0.92;
const FLOOR_FRICTION = 0.88;
const AIR_DAMPING = 0.998;
const ANGULAR_DAMPING = 0.96;
const SETTLED_GRACE_SEC = 0.9;
const BEST_STORAGE_PREFIX = 'gamehub:suika-merge:best:';

function loadBestScore(modeId: string): number {
  try {
    const raw = window.localStorage.getItem(`${BEST_STORAGE_PREFIX}${modeId}`);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function saveBestScore(modeId: string, score: number): void {
  try {
    window.localStorage.setItem(`${BEST_STORAGE_PREFIX}${modeId}`, String(Math.floor(score)));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function FruitBadgeCanvas({ tier, size }: { readonly tier: number; readonly size: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const spec = getFruitSpec(tier);
    const targetRadius = size * 0.37;
    const scale = targetRadius / spec.radius;
    drawFruit(ctx, spec, size / 2, size / 2 + size * 0.04, 0, scale);
  }, [size, tier]);

  return (
    <canvas ref={canvasRef} width={size} height={size} style={{ width: size, height: size }} />
  );
}

const RULE_STEPS = [
  { id: 'step1', key: 'rules.step1' },
  { id: 'step2', key: 'rules.step2' },
  { id: 'step3', key: 'rules.step3' },
  { id: 'step4', key: 'rules.step4' },
  { id: 'step5', key: 'rules.step5' },
] as const;

export default function SuikaMergeGame({ sdk }: GameComponentProps) {
  const isTurbo = sdk.modeId === 'turbo';
  const gravity = isTurbo ? 1680 : 1320;
  const dropCooldownSec = isTurbo ? 0.26 : 0.44;
  const comboWindowSec = isTurbo ? 2.7 : 1.35;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(false);
  const pointerActiveRef = useRef(false);
  const heldDirRef = useRef<-1 | 0 | 1>(0);
  const bestScoreRef = useRef(loadBestScore(sdk.modeId));

  const [showRules, setShowRules] = useState(false);
  const [hintBanner, setHintBanner] = useState<string | null>(null);
  const hintBannerTimerRef = useRef<number | null>(null);

  const hintBudget = useHintBudget(sdk, { free: 1, rewarded: 2, placement: 'hint' });

  const createFreshWorld = useCallback((seed: string): PhysicsWorld => {
    const rng = createSeededRng(seed);
    const firstTier = rollNextTier(rng, 0);
    const secondTier = rollNextTier(rng, 1);
    return {
      fruits: [],
      particles: [],
      popups: [],
      nextId: 1,
      aimX: JAR_WIDTH / 2,
      currentTier: firstTier,
      nextTier: secondTier,
      dropCooldown: 0,
      dropsCount: 0,
      mergesCount: 0,
      maxTier: firstTier,
      score: 0,
      comboCount: 0,
      comboTimer: 0,
      dangerTimer: 0,
      hintOverlay: null,
      shakeTimer: 0,
      shakeStrength: 0,
      isGameOver: false,
      rng,
      startedAtMs: performance.now(),
      runToken: null,
      runSeed: seed,
      runSubmitted: false,
    };
  }, []);

  const initialSeed =
    sdk.env.daily?.seed ?? sdk.env.challenge?.seed ?? `suika-${Date.now().toString(36)}`;
  const worldRef = useRef<PhysicsWorld>(createFreshWorld(initialSeed));

  const [hud, setHud] = useState<HudSnapshot>(() => ({
    score: 0,
    bestScore: bestScoreRef.current,
    nextTier: worldRef.current.nextTier,
    maxTier: worldRef.current.maxTier,
    mergesCount: 0,
    comboCount: 0,
    dangerRemainingSec: null,
    isGameOver: false,
    isPaused: false,
  }));

  const showTemporaryTip = useCallback((text: string) => {
    setHintBanner(text);
    if (hintBannerTimerRef.current !== null) {
      window.clearTimeout(hintBannerTimerRef.current);
    }
    hintBannerTimerRef.current = window.setTimeout(() => {
      setHintBanner(null);
      hintBannerTimerRef.current = null;
    }, 4500);
  }, []);

  const syncHudToSdk = useCallback(
    (w: PhysicsWorld) => {
      if (w.score > bestScoreRef.current) {
        bestScoreRef.current = w.score;
        saveBestScore(sdk.modeId, w.score);
      }
      sdk.hud.setScore(w.score, sdk.format.number(w.score));
      sdk.hud.setMetrics([
        { label: sdk.t('hud.merges'), value: w.mergesCount },
        { label: sdk.t('hud.topFruit'), value: sdk.t(`fruits.${w.maxTier}`) },
      ]);
      setHud({
        score: w.score,
        bestScore: bestScoreRef.current,
        nextTier: w.nextTier,
        maxTier: w.maxTier,
        mergesCount: w.mergesCount,
        comboCount: w.comboCount,
        dangerRemainingSec:
          w.dangerTimer > 0.25 ? Math.max(0.1, DANGER_LIMIT_SEC - w.dangerTimer) : null,
        isGameOver: w.isGameOver,
        isPaused: pausedRef.current,
      });
    },
    [sdk],
  );

  const startNewRun = useCallback(async () => {
    const fallbackSeed =
      sdk.env.daily?.seed ??
      sdk.env.challenge?.seed ??
      `suika-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    hintBudget.reset();
    setHintBanner(null);
    pausedRef.current = false;

    const fresh = createFreshWorld(fallbackSeed);
    worldRef.current = fresh;
    sdk.hud.setPlaying(true);
    syncHudToSdk(fresh);

    try {
      const started = await sdk.runs.start(sdk.modeId);
      if (worldRef.current === fresh) {
        fresh.runToken = started.runToken;
        if (started.seed && started.seed !== fresh.runSeed && fresh.dropsCount === 0) {
          const seededRng = createSeededRng(started.seed);
          fresh.rng = seededRng;
          fresh.runSeed = started.seed;
          fresh.currentTier = rollNextTier(seededRng, 0);
          fresh.nextTier = rollNextTier(seededRng, 1);
          fresh.maxTier = fresh.currentTier;
          syncHudToSdk(fresh);
        }
      }
    } catch {
      // Offline / guest fallback still plays cleanly
    }
  }, [createFreshWorld, hintBudget.reset, sdk, syncHudToSdk]);

  const finishCurrentRun = useCallback(
    async (w: PhysicsWorld) => {
      if (w.runSubmitted) return;
      w.runSubmitted = true;
      w.isGameOver = true;
      sdk.hud.setPlaying(false);
      sdk.audio.playCue?.('game_over');
      sdk.haptics.vibrate('error');
      syncHudToSdk(w);

      const durationMs = Math.max(500, Math.round(performance.now() - w.startedAtMs));
      const metrics = [
        { label: sdk.t('hud.merges'), value: w.mergesCount },
        { label: sdk.t('hud.topFruit'), value: sdk.t(`fruits.${w.maxTier}`) },
      ];

      try {
        const result = await sdk.runs.finish({
          runToken: w.runToken,
          modeId: sdk.modeId,
          score: w.score,
          durationMs,
          metadata: {
            max_tier: w.maxTier,
            merges: w.mergesCount,
            drops: w.dropsCount,
            mode: sdk.modeId,
          },
        });

        sdk.hud.showSummary({
          score: w.score,
          formattedScore: sdk.format.number(w.score),
          isNewBest: result?.isNewBest ?? w.score >= bestScoreRef.current,
          outcome: 'finished',
          rank: result?.rank ?? null,
          totalPlayers: result?.totalPlayers ?? null,
          xpGained: result?.xpGained,
          unlockedAchievements: result?.unlockedAchievements,
          metrics,
          challengeSeed: w.runSeed,
          runId: result?.runId ?? null,
        });
      } catch {
        sdk.hud.showSummary({
          score: w.score,
          formattedScore: sdk.format.number(w.score),
          isNewBest: w.score >= bestScoreRef.current,
          outcome: 'finished',
          metrics,
          challengeSeed: w.runSeed,
        });
      }
    },
    [sdk, syncHudToSdk],
  );

  // Start initial run and wire HUD pause/restart callbacks
  useEffect(() => {
    void startNewRun();
    const unsubPause = sdk.hud.onPauseChange((paused) => {
      pausedRef.current = paused;
      setHud((prev) => ({ ...prev, isPaused: paused }));
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      void startNewRun();
    });
    return () => {
      unsubPause();
      unsubRestart();
      sdk.hud.setPlaying(false);
      if (hintBannerTimerRef.current !== null) {
        window.clearTimeout(hintBannerTimerRef.current);
      }
    };
  }, [sdk.hud, startNewRun]);

  const spawnBurst = useCallback(
    (w: PhysicsWorld, x: number, y: number, color: string, count: number, speedScale = 1) => {
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const speed = (65 + Math.random() * 145) * speedScale;
        const maxLife = 0.35 + Math.random() * 0.35;
        w.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 45,
          radius: 2.5 + Math.random() * 4.5,
          color,
          alpha: 1,
          life: maxLife,
          maxLife,
        });
      }
    },
    [],
  );

  const dropFruit = useCallback(() => {
    const w = worldRef.current;
    if (w.isGameOver || pausedRef.current || showRules || w.dropCooldown > 0) return;

    const spec = getFruitSpec(w.currentTier);
    const clampedX = clampAimX(w.aimX, spec.radius);
    w.fruits.push({
      id: w.nextId,
      tier: w.currentTier,
      x: clampedX,
      y: DROP_Y,
      vx: (Math.random() - 0.5) * 8,
      vy: isTurbo ? 120 : 40,
      angle: (Math.random() - 0.5) * 0.2,
      omega: (Math.random() - 0.5) * 0.6,
      radius: spec.radius,
      age: 0,
      spawnPop: 0.7,
      merged: false,
    });
    w.nextId += 1;
    w.dropsCount += 1;
    w.dropCooldown = dropCooldownSec;
    w.currentTier = w.nextTier;
    w.nextTier = rollNextTier(w.rng, w.dropsCount + 1);
    w.aimX = clampAimX(w.aimX, getFruitSpec(w.currentTier).radius);
    if (w.hintOverlay && w.hintOverlay.kind !== 'shake') {
      w.hintOverlay = null;
    }

    sdk.audio.playCue?.('drop');
    sdk.audio.playBeep(280 + spec.tier * 35, 45, 'sine');
    sdk.haptics.vibrate('tap');
    syncHudToSdk(w);
  }, [dropCooldownSec, isTurbo, sdk, showRules, syncHudToSdk]);

  const applySmartHint = useCallback((): boolean => {
    const w = worldRef.current;
    if (w.isGameOver || pausedRef.current) return false;

    const analysis = analyzeSmartHint(w.fruits, w.currentTier, w.dangerTimer);

    if (analysis.kind === 'shake') {
      // Apply a gentle settling impulse to all fruits to spark chain merges and clear overflow
      for (const fruit of w.fruits) {
        const pushX = (Math.random() - 0.5) * 210;
        const pushY = -120 - Math.random() * 140;
        fruit.vx += pushX;
        fruit.vy += pushY;
        fruit.omega += (Math.random() - 0.5) * 4;
      }
      w.dangerTimer = Math.max(0, w.dangerTimer - 0.9);
      w.shakeTimer = 0.45;
      w.shakeStrength = 7;
      w.hintOverlay = {
        kind: 'shake',
        targetX: JAR_WIDTH / 2,
        targetFruitId: null,
        targetTier: w.currentTier,
        ttl: 1.5,
        maxTtl: 1.5,
      };
      sdk.audio.playCue?.('combo');
      sdk.haptics.vibrate([25, 35, 25]);
      showTemporaryTip(sdk.t('hint.jarShake'));
      return true;
    }

    w.aimX = analysis.targetX;
    w.hintOverlay = {
      kind: analysis.kind,
      targetX: analysis.targetX,
      targetFruitId: analysis.targetFruitId,
      targetTier: analysis.targetTier,
      ttl: 4.5,
      maxTtl: 4.5,
    };
    sdk.audio.playBeep(660, 70, 'triangle');

    const fruitName = sdk.t(`fruits.${analysis.targetTier}`);
    if (analysis.kind === 'direct') {
      showTemporaryTip(sdk.t('hint.directMerge', { fruit: fruitName }));
    } else if (analysis.kind === 'setup') {
      showTemporaryTip(sdk.t('hint.setupDrop', { fruit: fruitName }));
    } else {
      showTemporaryTip(sdk.t('hint.valleyDrop'));
    }
    return true;
  }, [sdk, showTemporaryTip]);

  // Keyboard controls strictly via KeyboardEvent.code
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Escape' && showRules) {
        setShowRules(false);
        return;
      }
      if (showRules || pausedRef.current) return;

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        heldDirRef.current = -1;
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        heldDirRef.current = 1;
      } else if (
        e.code === 'Space' ||
        e.code === 'Enter' ||
        e.code === 'ArrowDown' ||
        e.code === 'KeyS'
      ) {
        e.preventDefault();
        dropFruit();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        if (hintBudget.canRequestHint) {
          void hintBudget.requestHint(applySmartHint);
        }
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        void startNewRun();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.code === 'ArrowLeft' || e.code === 'KeyA') && heldDirRef.current === -1) {
        heldDirRef.current = 0;
      } else if ((e.code === 'ArrowRight' || e.code === 'KeyD') && heldDirRef.current === 1) {
        heldDirRef.current = 0;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [applySmartHint, dropFruit, hintBudget, showRules, startNewRun]);

  // 60fps Canvas Physics & Render Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncAccum = 0;

    const stepPhysics = (w: PhysicsWorld, dt: number) => {
      if (w.dropCooldown > 0) {
        w.dropCooldown = Math.max(0, w.dropCooldown - dt);
      }

      if (heldDirRef.current !== 0 && !w.isGameOver) {
        const aimSpeed = 320;
        const spec = getFruitSpec(w.currentTier);
        w.aimX = clampAimX(w.aimX + heldDirRef.current * aimSpeed * dt, spec.radius);
      }

      if (w.comboTimer > 0) {
        w.comboTimer = Math.max(0, w.comboTimer - dt);
        if (w.comboTimer === 0 && w.comboCount > 0) {
          w.comboCount = 0;
        }
      }

      if (w.hintOverlay) {
        w.hintOverlay.ttl -= dt;
        if (w.hintOverlay.ttl <= 0) {
          w.hintOverlay = null;
        }
      }

      if (w.shakeTimer > 0) {
        w.shakeTimer = Math.max(0, w.shakeTimer - dt);
      }

      const subDt = dt / SUBSTEPS;
      let scoreChanged = false;
      const pendingMerges: Array<{
        a: FruitBody;
        b: FruitBody;
      }> = [];

      for (let sub = 0; sub < SUBSTEPS; sub += 1) {
        // Integrate motion
        for (const f of w.fruits) {
          f.age += subDt;
          if (f.spawnPop > 0) {
            f.spawnPop = Math.max(0, f.spawnPop - subDt * 3.4);
          }
          f.vy += gravity * subDt;
          f.vx *= AIR_DAMPING;
          f.vy *= AIR_DAMPING;
          f.omega *= ANGULAR_DAMPING;

          f.x += f.vx * subDt;
          f.y += f.vy * subDt;
          f.angle += f.omega * subDt;

          // Wall & floor constraints
          const minX = WALL_PADDING + f.radius;
          const maxX = JAR_WIDTH - WALL_PADDING - f.radius;
          const maxY = FLOOR_Y - f.radius;

          if (f.x < minX) {
            f.x = minX;
            if (f.vx < 0) f.vx = -f.vx * RESTITUTION;
            f.vy *= WALL_FRICTION;
          } else if (f.x > maxX) {
            f.x = maxX;
            if (f.vx > 0) f.vx = -f.vx * RESTITUTION;
            f.vy *= WALL_FRICTION;
          }

          if (f.y > maxY) {
            f.y = maxY;
            if (f.vy > 0) {
              f.vy = -f.vy * RESTITUTION;
              if (Math.abs(f.vy) < 18) f.vy = 0;
            }
            f.vx *= FLOOR_FRICTION;
            f.omega = f.vx / Math.max(12, f.radius);
          }
        }

        // Iterative circle-circle collision resolution
        const count = w.fruits.length;
        for (let pass = 0; pass < RELAX_PASSES; pass += 1) {
          for (let i = 0; i < count; i += 1) {
            const a = w.fruits[i];
            if (!a || a.merged) continue;
            for (let j = i + 1; j < count; j += 1) {
              const b = w.fruits[j];
              if (!b || b.merged) continue;

              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const distSq = dx * dx + dy * dy;
              const minDist = a.radius + b.radius;

              if (distSq < minDist * minDist) {
                // Same-tier merge detection on first pass
                if (pass === 0 && a.tier === b.tier) {
                  a.merged = true;
                  b.merged = true;
                  pendingMerges.push({ a, b });
                  continue;
                }

                const dist = Math.sqrt(distSq) || 0.001;
                const nx = dx / dist;
                const ny = dy / dist;
                const overlap = minDist - dist;

                const invMassA = 1 / (a.radius * a.radius);
                const invMassB = 1 / (b.radius * b.radius);
                const invMassSum = invMassA + invMassB;

                // Positional separation
                const corr = (overlap / invMassSum) * 0.85;
                a.x -= nx * corr * invMassA;
                a.y -= ny * corr * invMassA;
                b.x += nx * corr * invMassB;
                b.y += ny * corr * invMassB;

                // Velocity impulse on first pass
                if (pass === 0) {
                  const rvx = b.vx - a.vx;
                  const rvy = b.vy - a.vy;
                  const velAlongNormal = rvx * nx + rvy * ny;
                  if (velAlongNormal < 0) {
                    const impulse = (-(1 + RESTITUTION) * velAlongNormal) / invMassSum;
                    a.vx -= impulse * nx * invMassA;
                    a.vy -= impulse * ny * invMassA;
                    b.vx += impulse * nx * invMassB;
                    b.vy += impulse * ny * invMassB;

                    // Tangential rolling coupling
                    const tx = -ny;
                    const ty = nx;
                    const tangentVel = rvx * tx + rvy * ty;
                    const frictionImpulse = (-tangentVel * 0.14) / invMassSum;
                    a.vx -= frictionImpulse * tx * invMassA;
                    a.vy -= frictionImpulse * ty * invMassA;
                    b.vx += frictionImpulse * tx * invMassB;
                    b.vy += frictionImpulse * ty * invMassB;
                    a.omega -= (tangentVel * 0.012) / Math.max(12, a.radius);
                    b.omega += (tangentVel * 0.012) / Math.max(12, b.radius);
                  }
                }
              }
            }
          }
        }

        // Resolve merges immediately after substep
        if (pendingMerges.length > 0) {
          w.fruits = w.fruits.filter((f) => !f.merged);

          for (const { a, b } of pendingMerges) {
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            w.mergesCount += 1;
            w.comboCount = w.comboTimer > 0 ? w.comboCount + 1 : 1;
            w.comboTimer = comboWindowSec;
            const comboMult = Math.min(3, 1 + (w.comboCount - 1) * 0.25);

            if (a.tier >= MAX_FRUIT_TIER) {
              // Double Watermelon Supernova!
              const bonus = Math.round(4096 * comboMult);
              w.score += bonus;
              w.maxTier = MAX_FRUIT_TIER;
              w.shakeTimer = 0.5;
              w.shakeStrength = 9;
              spawnBurst(w, mx, my, '#facc15', 22, 1.5);
              spawnBurst(w, mx, my, '#4ade80', 18, 1.35);
              spawnBurst(w, mx, my, '#f43f5e', 16, 1.2);
              w.popups.push({
                x: mx,
                y: my - 12,
                text: `+${bonus}`,
                color: '#facc15',
                life: 1.35,
                maxLife: 1.35,
                scale: 1.45,
              });
              sdk.audio.playCue?.('win');
              sdk.haptics.vibrate('success');
              sdk.hud.toast(sdk.t('hint.supernova', { points: bonus }), 'success');
              scoreChanged = true;
              continue;
            }

            const nextTier = a.tier + 1;
            const nextSpec = getFruitSpec(nextTier);
            const clampedX = clampAimX(mx, nextSpec.radius);
            const clampedY = Math.min(FLOOR_Y - nextSpec.radius, my);

            w.fruits.push({
              id: w.nextId,
              tier: nextTier,
              x: clampedX,
              y: clampedY,
              vx: (a.vx + b.vx) * 0.35,
              vy: Math.min(-60, (a.vy + b.vy) * 0.35 - 45),
              angle: 0,
              omega: (a.omega + b.omega) * 0.4,
              radius: nextSpec.radius,
              age: 0.4,
              spawnPop: 1.0,
              merged: false,
            });
            w.nextId += 1;

            // Gentle radial impulse to neighbors for tactile juice
            for (const other of w.fruits) {
              const odx = other.x - clampedX;
              const ody = other.y - clampedY;
              const odist = Math.sqrt(odx * odx + ody * ody);
              const blastR = nextSpec.radius * 2.2;
              if (odist > 1 && odist < blastR) {
                const factor = (1 - odist / blastR) * 75;
                other.vx += (odx / odist) * factor;
                other.vy += (ody / odist) * factor - 18;
              }
            }

            const gained = Math.round(nextSpec.score * comboMult);
            w.score += gained;
            if (nextTier > w.maxTier) {
              w.maxTier = nextTier;
            }
            if (nextTier >= 7) {
              w.shakeTimer = 0.2;
              w.shakeStrength = 3.5;
            }

            spawnBurst(w, clampedX, clampedY, nextSpec.fill, 10 + nextTier, 0.9 + nextTier * 0.05);
            spawnBurst(w, clampedX, clampedY, nextSpec.fillLight, 5, 0.75);
            w.popups.push({
              x: clampedX,
              y: clampedY - nextSpec.radius * 0.4,
              text: w.comboCount > 1 ? `+${gained} ×${w.comboCount}` : `+${gained}`,
              color: w.comboCount > 1 ? '#f59e0b' : nextSpec.fill,
              life: 0.95,
              maxLife: 0.95,
              scale: w.comboCount > 1 ? 1.18 : 1.0,
            });

            if (w.comboCount > 1) {
              sdk.audio.playCue?.('combo');
            } else {
              sdk.audio.playCue?.('score');
            }
            sdk.audio.playBeep(330 + nextTier * 55 + w.comboCount * 30, 75, 'triangle');
            sdk.haptics.vibrate(nextTier >= 6 ? 'success' : 'tap');
            scoreChanged = true;
          }
          pendingMerges.length = 0;
        }
      }

      // Update particles & floating popups
      for (const p of w.particles) {
        p.life -= dt;
        p.vy += 420 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.alpha = Math.max(0, p.life / p.maxLife);
      }
      w.particles = w.particles.filter((p) => p.life > 0);

      for (const popup of w.popups) {
        popup.life -= dt;
        popup.y -= 42 * dt;
      }
      w.popups = w.popups.filter((popup) => popup.life > 0);

      // Danger line overflow check (only settled fruits older than grace period)
      let anyAboveDanger = false;
      for (const f of w.fruits) {
        if (f.age > SETTLED_GRACE_SEC && f.y - f.radius < DANGER_Y) {
          anyAboveDanger = true;
          break;
        }
      }

      if (anyAboveDanger) {
        w.dangerTimer += dt;
        if (w.dangerTimer >= DANGER_LIMIT_SEC) {
          void finishCurrentRun(w);
        }
      } else {
        w.dangerTimer = Math.max(0, w.dangerTimer - dt * 1.8);
      }

      if (scoreChanged) {
        syncHudToSdk(w);
      }
    };

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(0.04, Math.max(0.001, rawDt));
      const w = worldRef.current;

      if (!pausedRef.current && !showRules && !w.isGameOver) {
        stepPhysics(w, dt);
        hudSyncAccum += dt;
        if (hudSyncAccum >= 0.12) {
          hudSyncAccum = 0;
          setHud((prev) => {
            const nextDanger =
              w.dangerTimer > 0.25 ? Math.max(0.1, DANGER_LIMIT_SEC - w.dangerTimer) : null;
            if (
              prev.dangerRemainingSec === nextDanger &&
              prev.comboCount === w.comboCount &&
              prev.score === w.score
            ) {
              return prev;
            }
            return {
              ...prev,
              score: w.score,
              bestScore: bestScoreRef.current,
              comboCount: w.comboCount,
              dangerRemainingSec: nextDanger,
            };
          });
        }
      }

      // Render canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.round(JAR_WIDTH * dpr);
        const targetH = Math.round(JAR_HEIGHT * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const shakeAmp = w.shakeTimer > 0 ? w.shakeStrength * (w.shakeTimer / 0.45) : 0;
          renderJarScene(ctx, {
            fruits: w.fruits,
            particles: w.particles,
            popups: w.popups,
            aimX: w.aimX,
            currentTier: w.currentTier,
            canDrop: w.dropCooldown <= 0.05,
            dangerTimer: w.dangerTimer,
            hintOverlay: w.hintOverlay,
            shakeOffsetX: shakeAmp > 0 ? (Math.random() - 0.5) * shakeAmp * 2 : 0,
            shakeOffsetY: shakeAmp > 0 ? (Math.random() - 0.5) * shakeAmp * 1.4 : 0,
            isDark: sdk.env.theme === 'dark',
            nowSec: now / 1000,
            isGameOver: w.isGameOver,
          });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [comboWindowSec, finishCurrentRun, gravity, sdk, showRules, spawnBurst, syncHudToSdk]);

  // Pointer helpers (unified mouse + touch drag-to-aim & release-to-drop)
  const updateAimFromClientX = useCallback((clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const logicalX = ((clientX - rect.left) / rect.width) * JAR_WIDTH;
    const w = worldRef.current;
    const spec = getFruitSpec(w.currentTier);
    w.aimX = clampAimX(logicalX, spec.radius);
  }, []);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (worldRef.current.isGameOver || pausedRef.current || showRules) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      pointerActiveRef.current = true;
      updateAimFromClientX(e.clientX);
    },
    [showRules, updateAimFromClientX],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (worldRef.current.isGameOver || pausedRef.current || showRules) return;
      if (e.pointerType === 'mouse' || pointerActiveRef.current) {
        updateAimFromClientX(e.clientX);
      }
    },
    [showRules, updateAimFromClientX],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!pointerActiveRef.current) return;
      pointerActiveRef.current = false;
      updateAimFromClientX(e.clientX);
      dropFruit();
    },
    [dropFruit, updateAimFromClientX],
  );

  const handlePointerCancel = useCallback(() => {
    pointerActiveRef.current = false;
  }, []);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-between overflow-x-hidden px-3 py-2 select-none sm:px-4 sm:py-3">
      {/* Top arcade bar */}
      <div className="flex w-full max-w-[680px] flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5">
            <div className="text-[10px] font-semibold tracking-wider text-amber-600 uppercase dark:text-amber-300">
              {sdk.t('hud.score')}
            </div>
            <div className="text-lg leading-tight font-extrabold tabular-nums">
              {sdk.format.number(hud.score)}
            </div>
          </div>

          <div className="rounded-xl border border-border/70 bg-card/70 px-3 py-1.5">
            <div className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
              <Trophy className="size-3 text-amber-500" aria-hidden="true" />
              <span>{sdk.t('hud.best')}</span>
            </div>
            <div className="text-lg leading-tight font-bold tabular-nums">
              {sdk.format.number(hud.bestScore)}
            </div>
          </div>

          {isTurbo && (
            <span className="inline-flex items-center gap-1 rounded-full border border-orange-500/40 bg-orange-500/15 px-2.5 py-1 text-xs font-bold text-orange-600 dark:text-orange-300">
              <Zap className="size-3.5" aria-hidden="true" />
              {sdk.t('modes.turbo')}
            </span>
          )}

          {hud.comboCount > 1 && (
            <span className="inline-flex animate-bounce items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-xs font-extrabold text-amber-950 shadow-sm">
              <Sparkles className="size-3.5" aria-hidden="true" />
              {sdk.t('hud.combo', { count: hud.comboCount })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            onHint={applySmartHint}
            disabled={hud.isGameOver || hud.isPaused || showRules}
            label={sdk.t('hint.label')}
          />

          <button
            type="button"
            onClick={() => setShowRules(true)}
            aria-label={sdk.t('hud.rules')}
            title={sdk.t('hud.rules')}
            className="inline-flex items-center justify-center rounded-xl border border-border/70 bg-card/70 p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <HelpCircle className="size-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              void startNewRun();
            }}
            aria-label={sdk.t('hud.restart')}
            title={sdk.t('hud.restart')}
            className="inline-flex items-center justify-center rounded-xl border border-border/70 bg-card/70 p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Status / Danger / Smart Tip Strip */}
      <div className="mt-1.5 flex min-h-7 w-full max-w-[680px] items-center justify-center">
        {hud.dangerRemainingSec !== null ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-red-500/50 bg-red-500/15 px-3 py-1 text-xs font-bold text-red-600 dark:text-red-300">
            <span>
              {sdk.t('hud.dangerWarning', {
                seconds: hud.dangerRemainingSec.toFixed(1),
              })}
            </span>
          </div>
        ) : hintBanner ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/45 bg-cyan-500/12 px-3 py-1 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{hintBanner}</span>
          </div>
        ) : (
          <p className="text-center text-xs text-muted-foreground">
            {sdk.env.device === 'mobile'
              ? sdk.t('controls.hintMobile')
              : sdk.t('controls.hintDesktop')}
          </p>
        )}
      </div>

      {/* Main Play Area: Jar Canvas + Side Panel */}
      <div className="my-1 flex w-full max-w-[680px] flex-1 flex-col items-center justify-center gap-3 sm:flex-row sm:items-start">
        {/* Physics Jar Container */}
        <div className="relative flex w-full max-w-[380px] items-center justify-center">
          <canvas
            ref={canvasRef}
            width={JAR_WIDTH}
            height={JAR_HEIGHT}
            aria-label={sdk.t('controls.canvasLabel')}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            className="aspect-[400/540] max-h-[68vh] w-auto max-w-full cursor-crosshair touch-none rounded-3xl border border-amber-500/25 bg-gradient-to-b from-amber-500/5 to-amber-900/10 shadow-lg"
          />

          {/* Paused Overlay */}
          {hud.isPaused && !hud.isGameOver && (
            <div className="absolute inset-0 flex items-center justify-center rounded-3xl bg-background/75 backdrop-blur-xs">
              <div className="rounded-2xl border border-border bg-card px-6 py-4 text-center shadow-lg">
                <div className="text-lg font-extrabold">{sdk.t('hud.paused')}</div>
              </div>
            </div>
          )}

          {/* Game Over Overlay */}
          {hud.isGameOver && (
            <div className="absolute inset-0 flex items-center justify-center rounded-3xl bg-background/80 p-4 backdrop-blur-xs">
              <div className="flex w-full max-w-[270px] flex-col items-center gap-3 rounded-2xl border border-amber-500/40 bg-card p-5 text-center shadow-xl">
                <div className="text-xl font-extrabold text-amber-600 dark:text-amber-400">
                  {sdk.t('hud.gameOver')}
                </div>
                <div>
                  <div className="text-xs font-semibold text-muted-foreground uppercase">
                    {sdk.t('hud.finalScore')}
                  </div>
                  <div className="text-3xl font-black tabular-nums">
                    {sdk.format.number(hud.score)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void startNewRun();
                  }}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-amber-950 transition hover:bg-amber-400 active:scale-95"
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  <span>{sdk.t('hud.playAgain')}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Side Info: Next Fruit + Evolution Ring */}
        <div className="flex w-full max-w-[380px] flex-row items-stretch gap-2.5 sm:w-44 sm:flex-col">
          {/* Next Fruit Preview */}
          <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl border border-amber-500/25 bg-card/80 px-3 py-2.5 shadow-xs">
            <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
              {sdk.t('hud.next')}
            </span>
            <div className="my-1 flex items-center justify-center">
              <FruitBadgeCanvas tier={hud.nextTier} size={46} />
            </div>
            <span className="text-xs font-semibold text-foreground">
              {sdk.t(`fruits.${hud.nextTier}`)}
            </span>
          </div>

          {/* Evolution Ring Legend */}
          <div className="flex flex-1 flex-col rounded-2xl border border-border/70 bg-card/80 p-2.5 shadow-xs">
            <div className="mb-1.5 text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
              {sdk.t('hud.evolution')}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1">
              {FRUIT_SPECS.map((spec) => {
                const unlocked = spec.tier <= hud.maxTier;
                return (
                  <div
                    key={spec.tier}
                    title={sdk.t(`fruits.${spec.tier}`)}
                    className={`flex items-center justify-center rounded-full border p-0.5 transition ${
                      unlocked
                        ? 'border-amber-500/45 bg-amber-500/10 opacity-100'
                        : 'border-border/50 bg-muted/40 opacity-45'
                    }`}
                  >
                    <FruitBadgeCanvas tier={spec.tier} size={22} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Rules Modal */}
      {showRules && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="suika-rules-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="suika-rules-title" className="text-lg font-extrabold">
                {sdk.t('rules.title')}
              </h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={sdk.t('rules.close')}
                className="rounded-lg p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {RULE_STEPS.map((step) => (
                <li key={step.id} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>{sdk.t(step.key)}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => setShowRules(false)}
              className="mt-4 w-full rounded-xl bg-amber-500 py-2 text-sm font-bold text-amber-950 transition hover:bg-amber-400"
            >
              {sdk.t('rules.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
