import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  AlertTriangle,
  Backpack,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Clock,
  Dna,
  Eye,
  EyeOff,
  Flame,
  Ghost,
  HeartPulse,
  HelpCircle,
  Lock,
  Plus,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserMinus,
  Users,
  Vote,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import {
  ACTION_DECK,
  type BunkerScenario,
  CORE_FIELDS,
  type CoreField,
  computeLocalSurvivalReport,
  DECKS,
  formatTemplate,
  type LocalPlayer,
  SCENARIOS,
  type SurvivalReport,
  shuffleCopy,
} from './bunker-data';

type LocalPhase = 'setup' | 'handoff' | 'dossier' | 'voting' | 'finished';

interface LocalLogEntry {
  readonly round: number;
  readonly text: string;
}

const FIELD_ICON: Record<CoreField, typeof Briefcase> = {
  profession: Briefcase,
  health: HeartPulse,
  biology: Dna,
  hobby: Sparkles,
  phobia: Ghost,
  luggage: Backpack,
  fact: BookOpen,
};

function defaultPlayerNames(count: number, isRu: boolean): string[] {
  return Array.from({ length: count }, (_, idx) =>
    isRu ? `Выживший ${idx + 1}` : `Survivor ${idx + 1}`,
  );
}

export default function BunkerGame({ sdk }: GameComponentProps) {
  const isRu = sdk.env.locale === 'ru';
  const copy = isRu ? ruLocale : enLocale;

  const initialMode = useMemo(() => {
    const m = sdk.modeId?.trim() ?? 'random';
    return m === 'random' || SCENARIOS.some((s) => s.id === m) ? m : 'random';
  }, [sdk.modeId]);

  const [selectedMode, setSelectedMode] = useState<string>(initialMode);
  const [playerNames, setPlayerNames] = useState<string[]>(() => defaultPlayerNames(6, isRu));
  const [phase, setPhase] = useState<LocalPhase>('setup');
  const [showRules, setShowRules] = useState(false);

  const [scenario, setScenario] = useState<BunkerScenario>(SCENARIOS[0] as BunkerScenario);
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [round, setRound] = useState(1);
  const [bunkerCapacity, setBunkerCapacity] = useState(3);
  const [activeTurnIdx, setActiveTurnIdx] = useState(0);
  const [revealedThisTurn, setRevealedThisTurn] = useState(false);
  const [immuneIds, setImmuneIds] = useState<number[]>([]);
  const [doubleVoteIds, setDoubleVoteIds] = useState<number[]>([]);
  const [actionTargetId, setActionTargetId] = useState<number | null>(null);
  const [actionTargetField, setActionTargetField] = useState<CoreField>('profession');
  const [logs, setLogs] = useState<LocalLogEntry[]>([]);
  const [report, setReport] = useState<SurvivalReport | null>(null);

  const runTokenRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(Date.now());
  const submittedRef = useRef<boolean>(false);

  useEffect(() => {
    setSelectedMode(initialMode);
  }, [initialMode]);

  const alivePlayers = useMemo(() => players.filter((p) => p.alive), [players]);
  const activePlayer = alivePlayers[activeTurnIdx] ?? null;

  useEffect(() => {
    sdk.hud.setPlaying(phase !== 'setup' && phase !== 'finished');
    if (phase === 'finished' && report) {
      sdk.hud.setScore(report.probability, `${report.probability}%`);
    } else {
      sdk.hud.setScore(round, isRu ? `Раунд ${round}` : `Round ${round}`);
    }
    sdk.hud.setMetrics([
      {
        label: isRu ? 'В бункере' : 'Alive',
        value: `${alivePlayers.length}/${bunkerCapacity}`,
      },
      {
        label: isRu ? 'Раунд' : 'Round',
        value: round,
      },
    ]);
  }, [alivePlayers.length, bunkerCapacity, isRu, phase, report, round, sdk.hud]);

  const resetToSetup = useCallback(() => {
    setPhase('setup');
    setPlayers([]);
    setRound(1);
    setActiveTurnIdx(0);
    setRevealedThisTurn(false);
    setImmuneIds([]);
    setDoubleVoteIds([]);
    setLogs([]);
    setReport(null);
    submittedRef.current = false;
  }, []);

  useEffect(() => sdk.hud.onRestart(resetToSetup), [resetToSetup, sdk.hud]);

  const startLocalMatch = useCallback(async () => {
    const cleanNames = playerNames.map((name, idx) => {
      const trimmed = name.trim();
      return trimmed || (isRu ? `Выживший ${idx + 1}` : `Survivor ${idx + 1}`);
    });
    const count = Math.max(4, Math.min(12, cleanNames.length));
    const chosenScenario =
      SCENARIOS.find((s) => s.id === selectedMode) ??
      (SCENARIOS[Math.floor(Math.random() * SCENARIOS.length)] as BunkerScenario);

    const profs = shuffleCopy(DECKS.profession);
    const healths = shuffleCopy(DECKS.health);
    const bios = shuffleCopy(DECKS.biology);
    const hobbies = shuffleCopy(DECKS.hobby);
    const phobias = shuffleCopy(DECKS.phobia);
    const luggages = shuffleCopy(DECKS.luggage);
    const facts = shuffleCopy(DECKS.fact);
    const actions = shuffleCopy(ACTION_DECK);

    const dealt: LocalPlayer[] = Array.from({ length: count }, (_, i) => ({
      id: i,
      name: cleanNames[i] ?? `Player ${i + 1}`,
      alive: true,
      exiledRound: null,
      cards: {
        profession: { ...(profs[i] ?? DECKS.profession[0]!), revealed: false },
        health: { ...(healths[i] ?? DECKS.health[0]!), revealed: false },
        biology: { ...(bios[i] ?? DECKS.biology[0]!), revealed: false },
        hobby: { ...(hobbies[i] ?? DECKS.hobby[0]!), revealed: false },
        phobia: { ...(phobias[i] ?? DECKS.phobia[0]!), revealed: false },
        luggage: { ...(luggages[i] ?? DECKS.luggage[0]!), revealed: false },
        fact: { ...(facts[i] ?? DECKS.fact[0]!), revealed: false },
      },
      actionCard: { ...(actions[i] ?? ACTION_DECK[0]!), used: false },
    }));

    const cap = Math.ceil(count / 2);
    setScenario(chosenScenario);
    setPlayers(dealt);
    setBunkerCapacity(cap);
    setRound(1);
    setActiveTurnIdx(0);
    setRevealedThisTurn(false);
    setImmuneIds([]);
    setDoubleVoteIds([]);
    setReport(null);
    submittedRef.current = false;
    startedAtRef.current = Date.now();
    setLogs([
      {
        round: 1,
        text: isRu
          ? `Катастрофа: ${chosenScenario.title_ru}. Мест в бункере: ${cap} из ${count}.`
          : `Catastrophe: ${chosenScenario.title_en}. Bunker seats: ${cap} of ${count}.`,
      },
    ]);
    setPhase('handoff');

    try {
      const started = await sdk.runs.start(selectedMode);
      runTokenRef.current = started.runToken;
    } catch {
      runTokenRef.current = null;
    }
  }, [isRu, playerNames, sdk.runs, selectedMode]);

  const appendLog = useCallback((r: number, text: string) => {
    setLogs((prev) => [...prev.slice(-15), { round: r, text }]);
  }, []);

  const handleRevealCard = (playerId: number, field: CoreField) => {
    if (revealedThisTurn) return;
    const targetPlayer = players.find((p) => p.id === playerId);
    if (!targetPlayer || targetPlayer.cards[field].revealed) return;

    const card = targetPlayer.cards[field];
    setPlayers((prev) =>
      prev.map((p) =>
        p.id === playerId
          ? {
              ...p,
              cards: {
                ...p.cards,
                [field]: { ...p.cards[field], revealed: true },
              },
            }
          : p,
      ),
    );
    setRevealedThisTurn(true);
    const label = isRu ? card.label_ru : card.label_en;
    const fieldName = copy.fields[field];
    appendLog(
      round,
      isRu
        ? `${targetPlayer.name} открыл(а) «${fieldName}»: ${label}`
        : `${targetPlayer.name} revealed ${fieldName}: ${label}`,
    );
  };

  const handleUseLocalAction = (actor: LocalPlayer) => {
    if (actor.actionCard.used) return;
    const eff = actor.actionCard.effect;
    const resolvedTarget =
      actionTargetId !== null
        ? players.find((p) => p.id === actionTargetId && p.alive)
        : (alivePlayers.find((p) => p.id !== actor.id) ?? actor);

    if (actor.actionCard.needs_target && !resolvedTarget) return;

    if (eff === 'heal_health' && resolvedTarget) {
      setPlayers((prev) =>
        prev.map((p) =>
          p.id === resolvedTarget.id
            ? {
                ...p,
                cards: {
                  ...p.cards,
                  health: {
                    id: 'hlth_cured',
                    label_en: 'Perfectly healthy (cured)',
                    label_ru: 'Идеально здоров (вылечен)',
                    tags: ['medical'],
                    revealed: true,
                  },
                },
              }
            : p,
        ),
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} вылечил(а) здоровье игрока ${resolvedTarget.name}!`
          : `${actor.name} cured ${resolvedTarget.name}'s health!`,
      );
    } else if (eff === 'remove_phobia' && resolvedTarget) {
      setPlayers((prev) =>
        prev.map((p) =>
          p.id === resolvedTarget.id
            ? {
                ...p,
                cards: {
                  ...p.cards,
                  phobia: {
                    id: 'pho_cleared',
                    label_en: 'No phobias (overcome)',
                    label_ru: 'Нет фобий (преодолена)',
                    tags: ['morale'],
                    revealed: true,
                  },
                },
              }
            : p,
        ),
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} снял(а) фобию у игрока ${resolvedTarget.name}!`
          : `${actor.name} cleared ${resolvedTarget.name}'s phobia!`,
      );
    } else if ((eff === 'swap_profession' || eff === 'swap_luggage') && resolvedTarget) {
      if (resolvedTarget.id === actor.id) return;
      const swapKey: CoreField = eff === 'swap_profession' ? 'profession' : 'luggage';
      const actorCard = actor.cards[swapKey];
      const targetCard = resolvedTarget.cards[swapKey];
      setPlayers((prev) =>
        prev.map((p) => {
          if (p.id === actor.id) {
            return { ...p, cards: { ...p.cards, [swapKey]: { ...targetCard } } };
          }
          if (p.id === resolvedTarget.id) {
            return { ...p, cards: { ...p.cards, [swapKey]: { ...actorCard } } };
          }
          return p;
        }),
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} обменялся(ась) картой «${copy.fields[swapKey]}» с ${resolvedTarget.name}!`
          : `${actor.name} swapped ${copy.fields[swapKey]} with ${resolvedTarget.name}!`,
      );
    } else if (eff === 'force_reveal' && resolvedTarget) {
      const targetCard = resolvedTarget.cards[actionTargetField];
      setPlayers((prev) =>
        prev.map((p) =>
          p.id === resolvedTarget.id
            ? {
                ...p,
                cards: {
                  ...p.cards,
                  [actionTargetField]: { ...p.cards[actionTargetField], revealed: true },
                },
              }
            : p,
        ),
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} вскрыл(а) «${copy.fields[actionTargetField]}» у ${resolvedTarget.name}: ${targetCard.label_ru}`
          : `${actor.name} exposed ${resolvedTarget.name}'s ${copy.fields[actionTargetField]}: ${targetCard.label_en}`,
      );
    } else if (eff === 'double_vote') {
      setDoubleVoteIds((prev) => (prev.includes(actor.id) ? prev : [...prev, actor.id]));
      appendLog(
        round,
        isRu
          ? `${actor.name} активировал(а) 2× голос в этом раунде!`
          : `${actor.name} activated 2× Vote for this round!`,
      );
    } else if (eff === 'immunity' && resolvedTarget) {
      setImmuneIds((prev) =>
        prev.includes(resolvedTarget.id) ? prev : [...prev, resolvedTarget.id],
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} выдал(а) иммунитет от изгнания игроку ${resolvedTarget.name}!`
          : `${actor.name} granted exile immunity to ${resolvedTarget.name}!`,
      );
    } else if (eff === 'hidden_stash') {
      setPlayers((prev) =>
        prev.map((p) =>
          p.id === actor.id
            ? {
                ...p,
                cards: {
                  ...p.cards,
                  luggage: {
                    id: 'lug_emergency_crate',
                    label_en: 'Emergency Survival Crate (rations, meds & tools)',
                    label_ru: 'Аварийный контейнер выживания (пайки, аптечка и инструменты)',
                    tags: ['food', 'medical', 'engineering'],
                    revealed: true,
                  },
                },
              }
            : p,
        ),
      );
      appendLog(
        round,
        isRu
          ? `${actor.name} открыл(а) тайник с аварийным контейнером выживания!`
          : `${actor.name} uncovered a Hidden Supply Crate!`,
      );
    }

    setPlayers((prev) =>
      prev.map((p) =>
        p.id === actor.id ? { ...p, actionCard: { ...p.actionCard, used: true } } : p,
      ),
    );
  };

  const handleFinishTurn = () => {
    const nextIdx = activeTurnIdx + 1;
    setRevealedThisTurn(false);
    setActionTargetId(null);
    if (nextIdx < alivePlayers.length) {
      setActiveTurnIdx(nextIdx);
      setPhase('handoff');
    } else {
      setPhase('voting');
    }
  };

  const handleExilePlayer = async (targetId: number) => {
    if (immuneIds.includes(targetId)) return;
    const victim = players.find((p) => p.id === targetId);
    if (!victim || !victim.alive) return;

    const updatedPlayers = players.map((p) => {
      if (p.id !== targetId) return p;
      const revealedCards = { ...p.cards };
      for (const f of CORE_FIELDS) {
        revealedCards[f] = { ...revealedCards[f], revealed: true };
      }
      return { ...p, alive: false, exiledRound: round, cards: revealedCards };
    });

    const remainingAlive = updatedPlayers.filter((p) => p.alive);
    appendLog(
      round,
      isRu
        ? `${victim.name} изгнан(а) из бункера по итогам голосования.`
        : `${victim.name} was exiled from the bunker.`,
    );

    setImmuneIds([]);
    setDoubleVoteIds([]);

    if (remainingAlive.length <= bunkerCapacity) {
      const fullyRevealed = updatedPlayers.map((p) => {
        const revealedCards = { ...p.cards };
        for (const f of CORE_FIELDS) {
          revealedCards[f] = { ...revealedCards[f], revealed: true };
        }
        return { ...p, cards: revealedCards };
      });
      const finalSurvivors = fullyRevealed.filter((p) => p.alive);
      const computed = computeLocalSurvivalReport(scenario, finalSurvivors);
      setPlayers(fullyRevealed);
      setReport(computed);
      setPhase('finished');

      if (!submittedRef.current && runTokenRef.current) {
        submittedRef.current = true;
        try {
          await sdk.runs.finish({
            runToken: runTokenRef.current,
            modeId: selectedMode,
            score: computed.probability,
            durationMs: Math.max(1500, Date.now() - startedAtRef.current),
            metadata: {
              matches_completed: 1,
              scenario: scenario.id,
              verdict: computed.verdict,
              survivors: finalSurvivors.length,
            },
          });
        } catch {
          // Offline or guest local run — ignore submission errors cleanly.
        }
      }
    } else {
      setPlayers(updatedPlayers);
      setRound((r) => r + 1);
      setActiveTurnIdx(0);
      setRevealedThisTurn(false);
      setPhase('handoff');
    }
  };

  const verdictBadgeClass = (verdict: SurvivalReport['verdict']) => {
    if (verdict === 'thrived') {
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    }
    if (verdict === 'barely_survived') {
      return 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300';
    }
    return 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300';
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 overflow-x-hidden px-3 py-4 sm:px-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-gradient-to-r from-amber-500/12 via-orange-500/8 to-transparent p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400">
            <Shield className="size-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight text-foreground sm:text-xl">
              {copy.title}
            </h1>
            <p className="text-xs text-muted-foreground">{copy.tagline}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition hover:border-amber-500/50 hover:bg-amber-500/10"
          >
            <HelpCircle className="size-4 text-amber-500" aria-hidden="true" />
            {copy.setup.rulesButton}
          </button>
          {phase !== 'setup' && (
            <button
              type="button"
              onClick={resetToSetup}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              {copy.actions.playAgain}
            </button>
          )}
        </div>
      </div>

      {/* SETUP PHASE */}
      {phase === 'setup' && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Scenario selector */}
          <div className="space-y-3 rounded-2xl border border-border bg-card p-5 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-foreground">{copy.setup.scenarioLabel}</h2>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                {copy.setup.subtitle}
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSelectedMode('random')}
                className={`flex flex-col gap-1 rounded-xl border p-3.5 text-left transition ${
                  selectedMode === 'random'
                    ? 'border-amber-500 bg-amber-500/12 ring-2 ring-amber-500/30'
                    : 'border-border bg-background/60 hover:border-amber-500/40'
                }`}
              >
                <span className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Flame className="size-4 text-amber-500" aria-hidden="true" />
                  {copy.setup.randomScenario}
                </span>
                <span className="text-xs text-muted-foreground">
                  {isRu
                    ? 'Случайный выбор из 6 проработанных катастроф'
                    : 'Surprise pick from all 6 catastrophe briefings'}
                </span>
              </button>

              {SCENARIOS.map((sc) => {
                const active = selectedMode === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSelectedMode(sc.id)}
                    className={`flex flex-col gap-1 rounded-xl border p-3.5 text-left transition ${
                      active
                        ? 'border-amber-500 bg-amber-500/12 ring-2 ring-amber-500/30'
                        : 'border-border bg-background/60 hover:border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {isRu ? sc.title_ru : sc.title_en}
                      </span>
                      <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {isRu ? sc.duration_ru : sc.duration_en}
                      </span>
                    </div>
                    <span className="line-clamp-2 text-xs text-muted-foreground">
                      {isRu ? sc.description_ru : sc.description_en}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Players setup */}
          <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-border bg-card p-5 lg:col-span-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
                  <Users className="size-4 text-amber-500" aria-hidden="true" />
                  {formatTemplate(copy.setup.playersLabel, { count: playerNames.length })}
                </h2>
                {playerNames.length < 12 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPlayerNames((prev) => [
                        ...prev,
                        isRu ? `Выживший ${prev.length + 1}` : `Survivor ${prev.length + 1}`,
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    {copy.setup.addPlayer}
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                {formatTemplate(copy.setup.capacityHint, {
                  capacity: Math.ceil(playerNames.length / 2),
                  total: playerNames.length,
                })}
              </div>

              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {Array.from({ length: playerNames.length }, (_, i) => i).map((slot) => {
                  const name = playerNames[slot] ?? '';
                  return (
                    <div key={`bunker-slot-${slot}`} className="flex items-center gap-2">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-bold text-muted-foreground">
                        {slot + 1}
                      </span>
                      <input
                        type="text"
                        value={name}
                        maxLength={24}
                        placeholder={formatTemplate(copy.setup.playerPlaceholder, {
                          index: slot + 1,
                        })}
                        onChange={(ev) => {
                          const val = ev.target.value;
                          setPlayerNames((prev) => prev.map((n, i) => (i === slot ? val : n)));
                        }}
                        className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-1.5 text-sm text-foreground outline-none focus:border-amber-500"
                      />
                      {playerNames.length > 4 && (
                        <button
                          type="button"
                          aria-label={isRu ? 'Удалить игрока' : 'Remove player'}
                          onClick={() =>
                            setPlayerNames((prev) => prev.filter((_, i) => i !== slot))
                          }
                          className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-rose-500/15 hover:text-rose-500"
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void startLocalMatch()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-sm transition hover:bg-amber-400"
            >
              <ShieldCheck className="size-5" aria-hidden="true" />
              {copy.setup.startGame}
            </button>
          </div>
        </div>
      )}

      {/* CATASTROPHE BANNER (active & finished) */}
      {phase !== 'setup' && (
        <div className="rounded-2xl border border-amber-500/35 bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  {isRu ? scenario.title_ru : scenario.title_en}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
                  <Clock className="size-3.5" aria-hidden="true" />
                  {isRu ? scenario.duration_ru : scenario.duration_en}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                  <Users className="size-3.5" aria-hidden="true" />
                  {isRu
                    ? `Живых: ${alivePlayers.length} • Мест: ${bunkerCapacity}`
                    : `Alive: ${alivePlayers.length} • Seats: ${bunkerCapacity}`}
                </span>
              </div>
              <p className="text-sm text-foreground">
                {isRu ? scenario.description_ru : scenario.description_en}
              </p>
              <p className="text-xs text-muted-foreground">
                <strong className="text-foreground">{isRu ? 'Бункер:' : 'Shelter:'}</strong>{' '}
                {isRu ? scenario.bunker_condition_ru : scenario.bunker_condition_en}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-background/80 px-3 py-2 text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {isRu ? 'Фаза' : 'Phase'}
              </div>
              <div className="text-xs font-bold text-amber-600 dark:text-amber-400">
                {phase === 'voting'
                  ? formatTemplate(copy.phases.voting, { round })
                  : phase === 'finished'
                    ? copy.phases.finished
                    : formatTemplate(copy.phases.reveal, { round })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HANDOFF CURTAIN (Pass-and-Play privacy) */}
      {phase === 'handoff' && activePlayer && (
        <div className="mx-auto max-w-lg space-y-5 rounded-2xl border border-amber-500/40 bg-card p-7 text-center shadow-md">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
            <EyeOff className="size-7" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold text-foreground">
              {formatTemplate(copy.actions.nextPlayer, { name: activePlayer.name })}
            </h2>
            <p className="text-sm text-muted-foreground">
              {isRu
                ? 'Остальные игроки, не подглядывайте! Нажмите кнопку ниже, чтобы посмотреть своё секретное досье и открыть 1 карту.'
                : 'Other players look away! Tap below to view your private dossier and reveal 1 trait card.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPhase('dossier')}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
          >
            <Eye className="size-4" aria-hidden="true" />
            {formatTemplate(copy.actions.showDossier, { name: activePlayer.name })}
          </button>
        </div>
      )}

      {/* PRIVATE DOSSIER & REVEAL PHASE */}
      {phase === 'dossier' && activePlayer && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-500/40 bg-card p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-foreground">
                  {activePlayer.name} — {isRu ? 'Ваше секретное досье' : 'Your Secret Dossier'}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {revealedThisTurn
                    ? isRu
                      ? 'Карта открыта! Вы можете сыграть карту действия или передать экран.'
                      : 'Trait revealed! You may play your action card or pass the device.'
                    : isRu
                      ? 'Выберите ровно 1 скрытую характеристику, чтобы открыть её всем игрокам.'
                      : 'Choose 1 hidden trait card to reveal to the table this round.'}
                </p>
              </div>
              <button
                type="button"
                disabled={
                  !revealedThisTurn && CORE_FIELDS.some((f) => !activePlayer.cards[f].revealed)
                }
                onClick={handleFinishTurn}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <EyeOff className="size-4" aria-hidden="true" />
                {copy.actions.hideDossier}
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {CORE_FIELDS.map((field) => {
                const card = activePlayer.cards[field];
                const Icon = FIELD_ICON[field];
                return (
                  <div
                    key={field}
                    className={`flex flex-col justify-between gap-2 rounded-xl border p-3.5 ${
                      card.revealed
                        ? 'border-emerald-500/40 bg-emerald-500/8'
                        : 'border-border bg-background/70'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                          <Icon className="size-3.5 text-amber-500" aria-hidden="true" />
                          {copy.fields[field]}
                        </span>
                        {card.revealed && (
                          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            {copy.actions.revealed}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-foreground">
                        {isRu ? card.label_ru : card.label_en}
                      </p>
                    </div>
                    {!card.revealed && (
                      <button
                        type="button"
                        disabled={revealedThisTurn}
                        onClick={() => handleRevealCard(activePlayer.id, field)}
                        className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-800 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40 dark:text-amber-200"
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        {copy.actions.revealCard}
                      </button>
                    )}
                  </div>
                );
              })}

              {/* Action Card */}
              <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-violet-500/40 bg-violet-500/10 p-3.5 sm:col-span-2 lg:col-span-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-violet-600 dark:text-violet-300">
                      <Zap className="size-3.5" aria-hidden="true" />
                      {copy.fields.action}
                    </span>
                    {activePlayer.actionCard.used && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                        {copy.actions.actionUsed}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-bold text-foreground">
                    {isRu ? activePlayer.actionCard.label_ru : activePlayer.actionCard.label_en}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {isRu ? activePlayer.actionCard.desc_ru : activePlayer.actionCard.desc_en}
                  </p>
                </div>

                {!activePlayer.actionCard.used && (
                  <div className="flex flex-wrap items-center gap-2">
                    {activePlayer.actionCard.needs_target && (
                      <select
                        value={actionTargetId ?? ''}
                        onChange={(ev) =>
                          setActionTargetId(ev.target.value === '' ? null : Number(ev.target.value))
                        }
                        className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground"
                      >
                        <option value="">{isRu ? 'Выберите игрока...' : 'Select player...'}</option>
                        {alivePlayers
                          .filter((p) =>
                            activePlayer.actionCard.effect === 'swap_profession' ||
                            activePlayer.actionCard.effect === 'swap_luggage'
                              ? p.id !== activePlayer.id
                              : true,
                          )
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    )}
                    {activePlayer.actionCard.needs_field && (
                      <select
                        value={actionTargetField}
                        onChange={(ev) => setActionTargetField(ev.target.value as CoreField)}
                        className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground"
                      >
                        {CORE_FIELDS.map((f) => (
                          <option key={f} value={f}>
                            {copy.fields[f]}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={activePlayer.actionCard.needs_target && actionTargetId === null}
                      onClick={() => handleUseLocalAction(activePlayer)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Zap className="size-3.5" aria-hidden="true" />
                      {copy.actions.useAction}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VOTING & TABLE OVERVIEW */}
      {phase === 'voting' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <Vote className="size-4 text-rose-500" aria-hidden="true" />
              <span>
                {isRu
                  ? 'Обсудите открытые досье и выберите одного участника на изгнание из бункера.'
                  : 'Debate the revealed dossiers and choose one survivor to exile from the bunker.'}
              </span>
            </div>
            {doubleVoteIds.length > 0 && (
              <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-bold text-violet-700 dark:text-violet-300">
                {isRu ? 'Активен 2× голос!' : '2× Vote active!'}
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {players.map((p) => {
              const isImmune = immuneIds.includes(p.id);
              return (
                <div
                  key={p.id}
                  className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 ${
                    !p.alive
                      ? 'border-border/60 bg-muted/40 opacity-65'
                      : isImmune
                        ? 'border-emerald-500/50 bg-emerald-500/5'
                        : 'border-border bg-card'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-bold text-foreground">{p.name}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {isImmune && p.alive && (
                          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            {copy.actions.immune}
                          </span>
                        )}
                        {doubleVoteIds.includes(p.id) && p.alive && (
                          <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                            {copy.actions.doubleVote}
                          </span>
                        )}
                        {!p.alive && (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            {formatTemplate(copy.actions.exiled, { round: p.exiledRound ?? round })}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      {CORE_FIELDS.map((field) => {
                        const card = p.cards[field];
                        return (
                          <div
                            key={field}
                            className="flex items-start justify-between gap-2 rounded-lg bg-background/70 px-2.5 py-1.5"
                          >
                            <span className="shrink-0 font-semibold text-muted-foreground">
                              {copy.fields[field]}:
                            </span>
                            {card.revealed ? (
                              <span className="text-right font-medium text-foreground">
                                {isRu ? card.label_ru : card.label_en}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-muted-foreground/70">
                                <Lock className="size-3" aria-hidden="true" />
                                {copy.actions.hidden}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {p.alive && (
                    <button
                      type="button"
                      disabled={isImmune}
                      onClick={() => void handleExilePlayer(p.id)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-300"
                    >
                      <UserMinus className="size-3.5" aria-hidden="true" />
                      {isImmune ? copy.actions.immune : copy.actions.voteExile}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* FINISHED: CONTEXTUAL SURVIVAL REPORT */}
      {phase === 'finished' && report && (
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Probability Gauge & Verdict */}
            <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-amber-500/35 bg-card p-5 lg:col-span-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {copy.report.survivalChance}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${verdictBadgeClass(report.verdict)}`}
                  >
                    {isRu ? report.verdict_title_ru : report.verdict_title_en}
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-5xl font-black tracking-tight text-foreground">
                    {report.probability}%
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${
                      report.verdict === 'thrived'
                        ? 'bg-emerald-500'
                        : report.verdict === 'barely_survived'
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                    }`}
                    style={{ width: `${report.probability}%` }}
                  />
                </div>
                <p className="text-sm text-foreground">
                  {isRu ? report.verdict_summary_ru : report.verdict_summary_en}
                </p>
              </div>

              <div className="flex flex-wrap gap-2 text-xs">
                {report.synergy_bonus > 0 && (
                  <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                    {formatTemplate(copy.report.synergyBonus, { value: report.synergy_bonus })}
                  </span>
                )}
                {report.hazard_penalty > 0 && (
                  <span className="rounded-lg bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-700 dark:text-rose-300">
                    {formatTemplate(copy.report.hazardPenalty, { value: report.hazard_penalty })}
                  </span>
                )}
              </div>
            </div>

            {/* Pillar Breakdown + Strengths/Vulnerabilities */}
            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 lg:col-span-7">
              <h3 className="text-sm font-bold text-foreground">{copy.report.pillars}</h3>
              <div className="space-y-2.5">
                {report.pillars.map((pillar) => (
                  <div key={pillar.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">
                        {isRu ? pillar.label_ru : pillar.label_en}{' '}
                        <span className="font-normal text-muted-foreground">
                          ({pillar.weight}%)
                        </span>
                      </span>
                      <span className="font-bold text-foreground">{pillar.score}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${
                          pillar.score >= 70
                            ? 'bg-emerald-500'
                            : pillar.score >= 45
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                        }`}
                        style={{ width: `${pillar.score}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    {copy.report.strengths}
                  </div>
                  <ul className="space-y-1 text-xs text-foreground">
                    {(isRu ? report.strengths_ru : report.strengths_en).map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5 rounded-xl border border-rose-500/25 bg-rose-500/8 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    {copy.report.vulnerabilities}
                  </div>
                  <ul className="space-y-1 text-xs text-foreground">
                    {(isRu ? report.vulnerabilities_ru : report.vulnerabilities_en).map((item) => (
                      <li key={item}>• {item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Full Unmasked Crew Dossiers */}
          <div className="space-y-3">
            <h3 className="text-base font-bold text-foreground">
              {formatTemplate(copy.report.crewHeading, {
                alive: alivePlayers.length,
                capacity: bunkerCapacity,
              })}
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {players.map((p) => (
                <div
                  key={p.id}
                  className={`space-y-2 rounded-2xl border p-4 ${
                    p.alive
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : 'border-border bg-muted/40 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-foreground">{p.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        p.alive
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {p.alive
                        ? copy.actions.survived
                        : formatTemplate(copy.actions.exiled, { round: p.exiledRound ?? round })}
                    </span>
                  </div>
                  <div className="space-y-1 text-xs">
                    {CORE_FIELDS.map((field) => (
                      <div
                        key={field}
                        className="flex items-start justify-between gap-2 rounded-lg bg-background/70 px-2.5 py-1"
                      >
                        <span className="shrink-0 font-semibold text-muted-foreground">
                          {copy.fields[field]}:
                        </span>
                        <span className="text-right text-foreground">
                          {isRu ? p.cards[field].label_ru : p.cards[field].label_en}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* EVENT LOG */}
      {phase !== 'setup' && logs.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {isRu ? 'Журнал бункера' : 'Bunker Log'}
          </h3>
          <div className="max-h-36 space-y-1 overflow-y-auto text-xs text-muted-foreground">
            {[...logs].reverse().map((entry) => (
              <div key={`${entry.round}-${entry.text}`} className="flex gap-2">
                <span className="shrink-0 font-bold text-amber-600 dark:text-amber-400">
                  R{entry.round}
                </span>
                <span className="text-foreground">{entry.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RULES & STRATEGY MODAL */}
      {showRules && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-border bg-card p-6 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
                <Shield className="size-5 text-amber-500" aria-hidden="true" />
                {copy.rules.title}
              </h2>
              <button
                type="button"
                aria-label={copy.actions.close}
                onClick={() => setShowRules(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <p className="text-sm text-foreground">{copy.rules.goal}</p>
            <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <li>{copy.rules.step1}</li>
              <li>{copy.rules.step2}</li>
              <li>{copy.rules.step3}</li>
              <li>{copy.rules.step4}</li>
              <li>{copy.rules.step5}</li>
            </ul>
            <button
              type="button"
              onClick={() => setShowRules(false)}
              className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
            >
              {copy.actions.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
