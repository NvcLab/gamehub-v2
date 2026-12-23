import { Lightbulb, Sparkles } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { GameLocale, GameSDK } from '../types.js';

export interface HintBudgetConfig {
  /** Number of immediate free hints per run. */
  readonly free: number;
  /** Number of additional hints unlocked via the first-party spotlight card. */
  readonly rewarded: number;
  /** Placement identifier passed to sdk.ads.showRewarded. Defaults to 'hint'. */
  readonly placement?: string;
}

export type HintPhase = 'free' | 'rewarded' | 'exhausted';
export type HintRequestOutcome = 'granted' | 'unavailable' | 'dismissed' | 'exhausted';

export interface HintBudgetHandle {
  readonly enabled: boolean;
  readonly freeRemaining: number;
  readonly rewardedRemaining: number;
  readonly totalRemaining: number;
  readonly maxTotal: number;
  readonly phase: HintPhase;
  readonly isLoadingReward: boolean;
  readonly canRequestHint: boolean;
  /**
   * Attempts to grant a hint.
   * - If free hints remain, executes `applyHint` immediately.
   * - Otherwise, if rewarded hints remain, checks `canApply` first (when provided),
   *   shows the first-party spotlight modal via `sdk.ads.showRewarded`, and runs `applyHint` on completion.
   * - If `applyHint` returns `false`, the hint budget is NOT decremented.
   */
  readonly requestHint: (
    applyHint: () => boolean,
    canApply?: () => boolean,
  ) => Promise<HintRequestOutcome>;
  /** Resets the hint budget for a fresh run/puzzle. */
  readonly reset: () => void;
}

export function useHintBudget(sdk: GameSDK, config: HintBudgetConfig): HintBudgetHandle {
  const override = sdk.env.hintLimits;
  const enabled = override?.enabled !== false;
  const freeMax = enabled ? Math.max(0, Math.floor(override?.free ?? config.free)) : 0;
  const rewardedMax = enabled ? Math.max(0, Math.floor(override?.rewarded ?? config.rewarded)) : 0;
  const placement = config.placement ?? 'hint';

  const [freeUsed, setFreeUsed] = useState(0);
  const [rewardedUsed, setRewardedUsed] = useState(0);
  const [isLoadingReward, setIsLoadingReward] = useState(false);

  const freeUsedRef = useRef(0);
  const rewardedUsedRef = useRef(0);
  const busyRef = useRef(false);

  const freeRemaining = Math.max(0, freeMax - freeUsed);
  const rewardedAvailable = sdk.ads.isRewardedAvailable(placement);
  const rewardedRemaining = rewardedAvailable ? Math.max(0, rewardedMax - rewardedUsed) : 0;
  const totalRemaining = freeRemaining + rewardedRemaining;
  const maxTotal = freeMax + (rewardedAvailable ? rewardedMax : 0);

  const phase: HintPhase =
    freeRemaining > 0 ? 'free' : rewardedRemaining > 0 ? 'rewarded' : 'exhausted';

  const requestHint = useCallback(
    async (applyHint: () => boolean, canApply?: () => boolean): Promise<HintRequestOutcome> => {
      if (busyRef.current) return 'unavailable';

      if (freeUsedRef.current < freeMax) {
        if (canApply && !canApply()) return 'unavailable';
        const applied = applyHint();
        if (!applied) return 'unavailable';
        freeUsedRef.current += 1;
        setFreeUsed(freeUsedRef.current);
        sdk.haptics.vibrate('tap');
        return 'granted';
      }

      if (rewardedUsedRef.current < rewardedMax && sdk.ads.isRewardedAvailable(placement)) {
        if (canApply && !canApply()) return 'unavailable';
        busyRef.current = true;
        setIsLoadingReward(true);
        try {
          const result = await sdk.ads.showRewarded(placement);
          if (!result.rewarded) {
            return 'dismissed';
          }
          const applied = applyHint();
          if (!applied) return 'unavailable';
          rewardedUsedRef.current += 1;
          setRewardedUsed(rewardedUsedRef.current);
          sdk.haptics.vibrate('success');
          return 'granted';
        } finally {
          busyRef.current = false;
          setIsLoadingReward(false);
        }
      }

      return 'exhausted';
    },
    [freeMax, placement, rewardedMax, sdk],
  );

  const reset = useCallback(() => {
    freeUsedRef.current = 0;
    rewardedUsedRef.current = 0;
    busyRef.current = false;
    setFreeUsed(0);
    setRewardedUsed(0);
    setIsLoadingReward(false);
  }, []);

  const canRequestHint = enabled && totalRemaining > 0 && !isLoadingReward;

  return useMemo(
    () => ({
      enabled,
      freeRemaining,
      rewardedRemaining,
      totalRemaining,
      maxTotal,
      phase,
      isLoadingReward,
      canRequestHint,
      requestHint,
      reset,
    }),
    [
      canRequestHint,
      enabled,
      freeRemaining,
      isLoadingReward,
      maxTotal,
      phase,
      requestHint,
      reset,
      rewardedRemaining,
      totalRemaining,
    ],
  );
}

export interface HintButtonProps {
  readonly budget: HintBudgetHandle;
  readonly locale: GameLocale;
  readonly onHint: () => boolean;
  readonly canApply?: () => boolean;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly className?: string;
}

export function HintButton({
  budget,
  locale,
  onHint,
  canApply,
  disabled = false,
  label,
  className = '',
}: HintButtonProps) {
  if (!budget.enabled || budget.maxTotal <= 0) {
    return null;
  }

  const isRu = locale === 'ru';
  const isDisabled = disabled || !budget.canRequestHint;

  const baseLabel = label ?? (isRu ? 'Подсказка' : 'Hint');
  const titleText =
    budget.phase === 'free'
      ? isRu
        ? `Бесплатных подсказок: ${budget.freeRemaining}${budget.rewardedRemaining > 0 ? ` (+${budget.rewardedRemaining} за просмотр)` : ''}`
        : `Free hints: ${budget.freeRemaining}${budget.rewardedRemaining > 0 ? ` (+${budget.rewardedRemaining} bonus)` : ''}`
      : budget.phase === 'rewarded'
        ? isRu
          ? `Доступно ещё ${budget.rewardedRemaining} подсказок за короткий просмотр`
          : `${budget.rewardedRemaining} bonus hints left via short preview`
        : isRu
          ? 'Лимит подсказок на эту партию исчерпан'
          : 'Hint limit reached for this run';

  return (
    <button
      type="button"
      disabled={isDisabled}
      title={titleText}
      aria-label={titleText}
      onClick={() => {
        void budget.requestHint(onHint, canApply);
      }}
      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 ${
        budget.phase === 'rewarded'
          ? 'border-amber-500/45 bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
          : budget.phase === 'free'
            ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300'
            : 'border-border/70 bg-muted/60 text-muted-foreground'
      } ${className}`}
    >
      {budget.phase === 'rewarded' ? (
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <Lightbulb className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{baseLabel}</span>
      <span
        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
          budget.phase === 'rewarded'
            ? 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
            : budget.phase === 'free'
              ? 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-200'
              : 'bg-muted text-muted-foreground'
        }`}
      >
        {budget.phase === 'free'
          ? `${budget.freeRemaining}`
          : budget.phase === 'rewarded'
            ? `+${budget.rewardedRemaining}`
            : '0'}
      </span>
    </button>
  );
}
