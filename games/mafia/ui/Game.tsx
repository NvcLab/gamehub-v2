import type { GameComponentProps } from '@gamehub/game-sdk';
import {
  BookOpen,
  Check,
  Crown,
  Eye,
  EyeOff,
  Minus,
  Moon,
  Play,
  Plus,
  RotateCcw,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Vote,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CONFIGURABLE_ROLES,
  type ConfigurableRoleKey,
  formatTemplate,
  getMafiaCopy,
  isMafiaTeam,
  type MafiaFaction,
  type MafiaRole,
  ROLE_META,
  RoleBadge,
  type RoleConfig,
  RulesModal,
  recommendedRoles,
  validateRoleConfig,
} from './mafia-shared';

interface LocalPlayer {
  readonly id: number;
  readonly name: string;
  readonly role: MafiaRole;
  readonly alive: boolean;
}

type LocalPhase = 'setup' | 'pass' | 'night' | 'day' | 'voting' | 'finished';

interface NightStep {
  readonly role: MafiaRole;
  readonly kind:
    | 'block'
    | 'heal'
    | 'guard'
    | 'mafia_kill'
    | 'maniac_kill'
    | 'detective_check'
    | 'don_check';
}

interface MorningReport {
  readonly killedIds: readonly number[];
  readonly saved: boolean;
  readonly bodyguardSacrificed: boolean;
  readonly checkNotes: readonly string[];
}

function buildRoleDeck(config: RoleConfig, playerCount: number): MafiaRole[] {
  const deck: MafiaRole[] = [];
  for (let i = 0; i < config.don; i += 1) deck.push('don');
  for (let i = 0; i < config.mafia; i += 1) deck.push('mafia');
  for (let i = 0; i < config.detective; i += 1) deck.push('detective');
  for (let i = 0; i < config.doctor; i += 1) deck.push('doctor');
  for (let i = 0; i < config.maniac; i += 1) deck.push('maniac');
  for (let i = 0; i < config.beauty; i += 1) deck.push('beauty');
  for (let i = 0; i < config.bodyguard; i += 1) deck.push('bodyguard');
  while (deck.length < playerCount) deck.push('citizen');
  // Fisher-Yates shuffle
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = deck[i];
    const swap = deck[j];
    if (tmp !== undefined && swap !== undefined) {
      deck[i] = swap;
      deck[j] = tmp;
    }
  }
  return deck;
}

function checkWinner(players: readonly LocalPlayer[]): MafiaFaction | null {
  let aliveMafia = 0;
  let aliveManiac = 0;
  let aliveTown = 0;
  for (const p of players) {
    if (!p.alive) continue;
    if (isMafiaTeam(p.role)) aliveMafia += 1;
    else if (p.role === 'maniac') aliveManiac += 1;
    else aliveTown += 1;
  }
  const total = aliveMafia + aliveManiac + aliveTown;
  if (total === 0) return 'draw';
  if (aliveManiac > 0 && total <= 2) return 'maniac';
  if (aliveMafia === 0 && aliveManiac === 0) return 'town';
  if (aliveMafia > 0 && aliveManiac === 0 && aliveMafia >= aliveTown) return 'mafia';
  return null;
}

function buildNightSteps(players: readonly LocalPlayer[]): NightStep[] {
  const hasAlive = (role: MafiaRole) => players.some((p) => p.alive && p.role === role);
  const steps: NightStep[] = [];
  if (hasAlive('beauty')) steps.push({ role: 'beauty', kind: 'block' });
  if (hasAlive('doctor')) steps.push({ role: 'doctor', kind: 'heal' });
  if (hasAlive('bodyguard')) steps.push({ role: 'bodyguard', kind: 'guard' });
  if (players.some((p) => p.alive && isMafiaTeam(p.role))) {
    steps.push({ role: hasAlive('don') ? 'don' : 'mafia', kind: 'mafia_kill' });
  }
  if (hasAlive('maniac')) steps.push({ role: 'maniac', kind: 'maniac_kill' });
  if (hasAlive('detective')) steps.push({ role: 'detective', kind: 'detective_check' });
  if (hasAlive('don')) steps.push({ role: 'don', kind: 'don_check' });
  return steps;
}

export default function MafiaGame({ sdk }: GameComponentProps) {
  const locale = sdk.env.locale === 'ru' ? 'ru' : 'en';
  const copy = getMafiaCopy(locale);

  const defaultNames = useMemo(
    () =>
      locale === 'ru'
        ? ['Алексей', 'Мария', 'Дмитрий', 'Елена', 'Иван', 'Ольга']
        : ['Alex', 'Maya', 'Daniel', 'Elena', 'Liam', 'Sophia'],
    [locale],
  );

  const [playerNames, setPlayerNames] = useState<string[]>(() => defaultNames);
  const [newName, setNewName] = useState('');
  const [useRecommended, setUseRecommended] = useState(true);
  const [customConfig, setCustomConfig] = useState<RoleConfig>(() => recommendedRoles(6));
  const [rulesOpen, setRulesOpen] = useState(false);

  const [phase, setPhase] = useState<LocalPhase>('setup');
  const [round, setRound] = useState(1);
  const [players, setPlayers] = useState<LocalPlayer[]>([]);
  const [passIndex, setPassIndex] = useState(0);
  const [passRevealed, setPassRevealed] = useState(false);

  // Night tracker state
  const [nightSteps, setNightSteps] = useState<NightStep[]>([]);
  const [nightStepIdx, setNightStepIdx] = useState(0);
  const [nightChoices, setNightChoices] = useState<
    Partial<Record<NightStep['kind'], number | null>>
  >({});
  const [doctorLastHealed, setDoctorLastHealed] = useState<number | null>(null);
  const [morningReport, setMorningReport] = useState<MorningReport | null>(null);
  const [winner, setWinner] = useState<MafiaFaction | null>(null);

  const activeConfig = useRecommended
    ? recommendedRoles(playerNames.length, customConfig.reveal_roles_on_death)
    : customConfig;
  const validation = validateRoleConfig(activeConfig, playerNames.length);

  const addPlayer = () => {
    const trimmed = newName.trim();
    if (!trimmed || playerNames.length >= 16) return;
    setPlayerNames((prev) => [...prev, trimmed]);
    setNewName('');
  };

  const removePlayer = (idx: number) => {
    if (playerNames.length <= 4) return;
    setPlayerNames((prev) => prev.filter((_, i) => i !== idx));
  };

  const adjustRole = (key: ConfigurableRoleKey, delta: number, max: number) => {
    const base = activeConfig;
    const nextVal = Math.max(0, Math.min(max, base[key] + delta));
    const nextConfig: RoleConfig = { ...base, [key]: nextVal };
    if (validateRoleConfig(nextConfig, playerNames.length).valid) {
      setCustomConfig(nextConfig);
      setUseRecommended(false);
    }
  };

  const startNewGame = () => {
    if (!validation.valid) return;
    const deck = buildRoleDeck(activeConfig, playerNames.length);
    const dealt: LocalPlayer[] = playerNames.map((name, idx) => ({
      id: idx,
      name,
      role: deck[idx] ?? 'citizen',
      alive: true,
    }));
    setPlayers(dealt);
    setRound(1);
    setPassIndex(0);
    setPassRevealed(false);
    setDoctorLastHealed(null);
    setMorningReport(null);
    setWinner(null);
    setPhase('pass');
  };

  const beginNight = (currentPlayers: readonly LocalPlayer[], nextRound: number) => {
    const steps = buildNightSteps(currentPlayers);
    setRound(nextRound);
    setNightSteps(steps);
    setNightStepIdx(0);
    setNightChoices({});
    setPhase('night');
  };

  const resolveLocalNight = (choices: Partial<Record<NightStep['kind'], number | null>>) => {
    const beauty = players.find((p) => p.alive && p.role === 'beauty');
    const blockedId = beauty ? (choices.block ?? null) : null;
    const isBlocked = (id: number) => blockedId === id;

    const doctor = players.find((p) => p.alive && p.role === 'doctor');
    const healedId = doctor && !isBlocked(doctor.id) ? (choices.heal ?? null) : null;
    setDoctorLastHealed(healedId);

    const bg = players.find((p) => p.alive && p.role === 'bodyguard');
    const guardedId = bg && !isBlocked(bg.id) ? (choices.guard ?? null) : null;

    const attacks: number[] = [];
    const mafiaActors = players.filter((p) => p.alive && isMafiaTeam(p.role));
    const anyUnblockedMafia = mafiaActors.some((p) => !isBlocked(p.id));
    if (anyUnblockedMafia && typeof choices.mafia_kill === 'number') {
      attacks.push(choices.mafia_kill);
    }

    const maniac = players.find((p) => p.alive && p.role === 'maniac');
    if (maniac && !isBlocked(maniac.id) && typeof choices.maniac_kill === 'number') {
      attacks.push(choices.maniac_kill);
    }

    const killedSet = new Set<number>();
    let saved = false;
    let bodyguardSacrificed = false;
    let bgUsed = false;

    for (const targetId of attacks) {
      if (healedId === targetId) {
        saved = true;
        continue;
      }
      if (bg && guardedId === targetId && !bgUsed) {
        bgUsed = true;
        bodyguardSacrificed = true;
        if (healedId === bg.id) {
          saved = true;
        } else {
          killedSet.add(bg.id);
        }
        continue;
      }
      killedSet.add(targetId);
    }

    const checkNotes: string[] = [];
    const det = players.find((p) => p.alive && p.role === 'detective');
    if (det && !isBlocked(det.id) && typeof choices.detective_check === 'number') {
      const target = players.find((p) => p.id === choices.detective_check);
      if (target) {
        checkNotes.push(
          formatTemplate(isMafiaTeam(target.role) ? copy.card.checkMafia : copy.card.checkClean, {
            round,
            name: target.name,
          }),
        );
      }
    }
    const don = players.find((p) => p.alive && p.role === 'don');
    if (don && !isBlocked(don.id) && typeof choices.don_check === 'number') {
      const target = players.find((p) => p.id === choices.don_check);
      if (target) {
        checkNotes.push(
          formatTemplate(
            target.role === 'detective' ? copy.card.checkDetective : copy.card.checkNotDetective,
            { round, name: target.name },
          ),
        );
      }
    }

    const nextPlayers = players.map((p) => (killedSet.has(p.id) ? { ...p, alive: false } : p));
    setPlayers(nextPlayers);
    setMorningReport({
      killedIds: Array.from(killedSet),
      saved,
      bodyguardSacrificed,
      checkNotes,
    });

    const w = checkWinner(nextPlayers);
    if (w) {
      setWinner(w);
      setPhase('finished');
    } else {
      setPhase('day');
    }
  };

  const commitNightStep = (targetId: number | null) => {
    const step = nightSteps[nightStepIdx];
    if (!step) return;
    const nextChoices = { ...nightChoices, [step.kind]: targetId };
    setNightChoices(nextChoices);
    if (nightStepIdx + 1 >= nightSteps.length) {
      resolveLocalNight(nextChoices);
    } else {
      setNightStepIdx((idx) => idx + 1);
    }
  };

  const resolveLocalLynch = (targetId: number | null) => {
    const nextPlayers =
      targetId === null
        ? players
        : players.map((p) => (p.id === targetId ? { ...p, alive: false } : p));
    setPlayers(nextPlayers);

    const w = checkWinner(nextPlayers);
    if (w) {
      setWinner(w);
      setPhase('finished');
    } else {
      beginNight(nextPlayers, round + 1);
    }
  };

  const currentPassPlayer = players[passIndex];
  const currentNightStep = nightSteps[nightStepIdx];

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-x-hidden p-2 sm:p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-gradient-to-r from-rose-500/12 via-card to-card p-3.5">
        <div className="flex items-center gap-2.5">
          <Crown className="size-5 text-rose-500" aria-hidden="true" />
          <div>
            <div className="text-sm font-extrabold text-foreground">{copy.title}</div>
            <div className="text-xs text-muted-foreground">{copy.common.moderatorMode}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setRulesOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
        >
          <BookOpen className="size-3.5" aria-hidden="true" />
          {copy.common.rules}
        </button>
      </div>

      {/* SETUP PHASE */}
      {phase === 'setup' ? (
        <div className="space-y-4">
          {/* Players List */}
          <div className="space-y-3 rounded-2xl border border-border/80 bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Users className="size-4 text-rose-500" aria-hidden="true" />
                {formatTemplate(copy.setup.playersCount, { count: playerNames.length })}
              </div>
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                {formatTemplate(copy.setup.citizensLeft, {
                  count: Math.max(0, validation.citizens),
                })}
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newName}
                maxLength={24}
                onChange={(ev) => setNewName(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.code === 'Enter') {
                    ev.preventDefault();
                    addPlayer();
                  }
                }}
                placeholder={copy.setup.playerPlaceholder}
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-rose-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={!newName.trim() || playerNames.length >= 16}
                onClick={addPlayer}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-500 disabled:opacity-50"
              >
                <UserPlus className="size-3.5" aria-hidden="true" />
                {copy.setup.addPlayer}
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: playerNames.length }, (_, i) => i).map((slot) => {
                const name = playerNames[slot] ?? '';
                return (
                  <span
                    key={`mafia-player-${slot}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background px-2.5 py-1 text-xs font-medium text-foreground"
                  >
                    <span>
                      {slot + 1}. {name}
                    </span>
                    {playerNames.length > 4 ? (
                      <button
                        type="button"
                        onClick={() => removePlayer(slot)}
                        aria-label={`Remove ${name}`}
                        className="text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    ) : null}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Role Configurator */}
          <div className="space-y-3 rounded-2xl border border-border/80 bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/8 px-3 py-2">
              <span className="text-xs font-semibold text-foreground">
                {useRecommended
                  ? formatTemplate(copy.setup.recommended, { count: playerNames.length })
                  : copy.setup.customActive}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCustomConfig(
                    recommendedRoles(playerNames.length, customConfig.reveal_roles_on_death),
                  );
                  setUseRecommended(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                {copy.setup.applyRecommended}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CONFIGURABLE_ROLES.map(({ key, max }) => {
                const meta = ROLE_META[key];
                const Icon = meta.icon;
                const count = activeConfig[key];
                return (
                  <div
                    key={key}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                      count > 0 ? meta.cardClass : 'border-border/60 bg-background/60 opacity-75'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Icon className="size-3.5 shrink-0" />
                        <span className="truncate">{copy.roles[key].name}</span>
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {copy.roles[key].short}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={count <= 0}
                        onClick={() => adjustRole(key, -1, max)}
                        aria-label={`Decrease ${copy.roles[key].name}`}
                        className="flex size-7 items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-muted disabled:opacity-40"
                      >
                        <Minus className="size-3.5" />
                      </button>
                      <span className="w-5 text-center text-xs font-bold tabular-nums">
                        {count}
                      </span>
                      <button
                        type="button"
                        disabled={count >= max || validation.citizens <= 1}
                        onClick={() => adjustRole(key, 1, max)}
                        aria-label={`Increase ${copy.roles[key].name}`}
                        className="flex size-7 items-center justify-center rounded-lg border border-border bg-background text-foreground hover:bg-muted disabled:opacity-40"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={customConfig.reveal_roles_on_death}
                  onChange={(ev) =>
                    setCustomConfig((prev) => ({
                      ...prev,
                      reveal_roles_on_death: ev.target.checked,
                    }))
                  }
                  className="size-4 rounded border-border accent-rose-600"
                />
                {copy.setup.revealOnDeath}
              </label>

              <button
                type="button"
                disabled={!validation.valid}
                onClick={startNewGame}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-rose-500 disabled:opacity-50"
              >
                <Play className="size-3.5" aria-hidden="true" />
                {copy.setup.startGame}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* PASS-AROUND ROLE DISTRIBUTION */}
      {phase === 'pass' && currentPassPlayer ? (
        <div className="space-y-4 rounded-2xl border border-border/80 bg-card p-6 text-center">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {formatTemplate(copy.pass.progress, {
              current: passIndex + 1,
              total: players.length,
            })}
          </div>
          <h2 className="text-xl font-extrabold text-foreground">
            {formatTemplate(copy.pass.handTo, { name: currentPassPlayer.name })}
          </h2>

          {!passRevealed ? (
            <button
              type="button"
              onClick={() => setPassRevealed(true)}
              className="mx-auto inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3.5 text-sm font-bold text-white shadow-md transition-transform hover:bg-rose-500 active:scale-95"
            >
              <Eye className="size-4" aria-hidden="true" />
              {copy.pass.tapToReveal}
            </button>
          ) : (
            <div className="mx-auto max-w-sm space-y-3">
              <div
                className={`rounded-2xl border p-4 text-left ${ROLE_META[currentPassPlayer.role].cardClass}`}
              >
                <div className="mb-2 flex items-center justify-between">
                  <RoleBadge role={currentPassPlayer.role} copy={copy} />
                </div>
                <p className="text-xs leading-relaxed text-foreground/90">
                  {copy.roles[currentPassPlayer.role].desc}
                </p>
                {isMafiaTeam(currentPassPlayer.role) ? (
                  <p className="mt-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
                    {formatTemplate(copy.pass.mafiaAllies, {
                      names:
                        players
                          .filter((p) => p.id !== currentPassPlayer.id && isMafiaTeam(p.role))
                          .map((p) => p.name)
                          .join(', ') || '—',
                    })}
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => {
                  setPassRevealed(false);
                  if (passIndex + 1 >= players.length) {
                    beginNight(players, 1);
                  } else {
                    setPassIndex((i) => i + 1);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-foreground px-5 py-2.5 text-xs font-bold text-background transition-opacity hover:opacity-90"
              >
                <EyeOff className="size-3.5" aria-hidden="true" />
                {passIndex + 1 >= players.length
                  ? copy.pass.startFirstNight
                  : copy.pass.hideAndNext}
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* GUIDED NIGHT TRACKER */}
      {phase === 'night' && currentNightStep ? (
        <div className="space-y-4 rounded-2xl border border-indigo-500/40 bg-gradient-to-b from-slate-950 to-indigo-950/90 p-5 text-slate-100">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Moon className="size-5 text-indigo-300" aria-hidden="true" />
              <span className="text-sm font-extrabold">
                {formatTemplate(copy.phases.night, { round })}
              </span>
            </div>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold">
              {nightStepIdx + 1} / {nightSteps.length}
            </span>
          </div>

          <div className="space-y-1 rounded-xl border border-white/15 bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <RoleBadge role={currentNightStep.role} copy={copy} />
              {currentNightStep.kind === 'don_check' ? (
                <span className="text-xs font-semibold text-rose-300">
                  {copy.night.donCheckTitle}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-300">{copy.roles[currentNightStep.role].desc}</p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {players.map((p) => {
              const isDocCooldown = currentNightStep.kind === 'heal' && doctorLastHealed === p.id;
              const disabled = !p.alive || isDocCooldown;
              return (
                <button
                  key={`night-pick-${p.id}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => commitNightStep(p.id)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                    disabled
                      ? 'border-white/10 bg-white/5 opacity-40'
                      : 'border-white/20 bg-white/10 hover:border-rose-400 hover:bg-rose-500/20'
                  }`}
                >
                  <span className="truncate text-xs font-bold">{p.name}</span>
                  {isDocCooldown ? (
                    <span className="text-[10px] text-amber-300">{copy.night.doctorCooldown}</span>
                  ) : !p.alive ? (
                    <span className="text-[10px] text-slate-400">{copy.common.eliminated}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => commitNightStep(null)}
              className="rounded-xl border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
            >
              {copy.common.skip}
            </button>
          </div>
        </div>
      ) : null}

      {/* DAY MORNING REPORT */}
      {phase === 'day' && morningReport ? (
        <div className="space-y-4 rounded-2xl border border-amber-500/35 bg-card p-5">
          <div className="flex items-center gap-2">
            <Sun className="size-5 text-amber-500" aria-hidden="true" />
            <h2 className="text-base font-extrabold text-foreground">
              {formatTemplate(copy.phases.day, { round })}
            </h2>
          </div>

          <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/8 p-3.5 text-xs">
            {morningReport.killedIds.length > 0 ? (
              morningReport.killedIds.map((id) => {
                const p = players.find((pl) => pl.id === id);
                return (
                  <div
                    key={`m-kill-${id}`}
                    className="flex flex-wrap items-center gap-2 font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <Skull className="size-4 shrink-0" />
                    <span>{formatTemplate(copy.day.killedMsg, { name: p?.name ?? '?' })}</span>
                    {p && activeConfig.reveal_roles_on_death ? (
                      <RoleBadge role={p.role} copy={copy} compact />
                    ) : null}
                  </div>
                );
              })
            ) : morningReport.saved ? (
              <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                {copy.day.savedMsg}
              </p>
            ) : (
              <p className="font-semibold text-foreground">{copy.day.peacefulMsg}</p>
            )}
            {morningReport.bodyguardSacrificed ? (
              <p className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                <Shield className="size-3.5 shrink-0" />
                {copy.day.bodyguardMsg}
              </p>
            ) : null}
          </div>

          {morningReport.checkNotes.length > 0 ? (
            <div className="space-y-1 rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-3 text-xs">
              <div className="font-bold text-indigo-700 dark:text-indigo-300">
                {copy.card.privateChecks}
              </div>
              {morningReport.checkNotes.map((note) => (
                <p key={note} className="text-foreground/90">
                  {note}
                </p>
              ))}
            </div>
          ) : null}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setPhase('voting')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-500"
            >
              <Vote className="size-3.5" aria-hidden="true" />
              {copy.day.startVote}
            </button>
          </div>
        </div>
      ) : null}

      {/* DAY VOTING */}
      {phase === 'voting' ? (
        <div className="space-y-4 rounded-2xl border border-rose-500/35 bg-card p-5">
          <div className="flex items-center gap-2">
            <Vote className="size-5 text-rose-500" aria-hidden="true" />
            <h2 className="text-base font-extrabold text-foreground">
              {formatTemplate(copy.phases.voting, { round })}
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">{copy.voting.chooseLynch}</p>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {players.map((p) => (
              <button
                key={`lynch-${p.id}`}
                type="button"
                disabled={!p.alive}
                onClick={() => resolveLocalLynch(p.id)}
                className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                  !p.alive
                    ? 'border-border/40 bg-muted/30 opacity-50'
                    : 'border-border/80 bg-background hover:border-rose-500 hover:bg-rose-500/10'
                }`}
              >
                <span className="truncate text-xs font-bold text-foreground">{p.name}</span>
                <span className="text-[10px] text-muted-foreground">
                  {p.alive ? copy.common.alive : copy.common.eliminated}
                </span>
              </button>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => resolveLocalLynch(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted"
            >
              <Check className="size-3.5" aria-hidden="true" />
              {copy.voting.skipVote}
            </button>
          </div>
        </div>
      ) : null}

      {/* FINISHED */}
      {phase === 'finished' ? (
        <div className="space-y-4 rounded-2xl border border-emerald-500/35 bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-lg font-extrabold text-foreground">
              <Trophy className="size-5 text-amber-500" aria-hidden="true" />
              <span>{winner ? copy.winner[winner] : copy.phases.finished}</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={startNewGame}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {copy.winner.playAgain}
              </button>
              <button
                type="button"
                onClick={() => setPhase('setup')}
                className="rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted"
              >
                {copy.winner.newSetup}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {players.map((p) => (
              <div
                key={`done-${p.id}`}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                  p.alive
                    ? 'border-border/80 bg-background'
                    : 'border-border/40 bg-muted/30 opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-foreground">{p.name}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {p.alive ? copy.common.alive : copy.common.eliminated}
                  </div>
                </div>
                <RoleBadge role={p.role} copy={copy} compact />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} copy={copy} />
    </div>
  );
}
