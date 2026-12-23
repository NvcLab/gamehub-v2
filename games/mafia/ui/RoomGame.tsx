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
  Search,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Trophy,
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

export interface MafiaRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready: boolean;
  readonly connected: boolean;
}

export interface MafiaRoomInfo {
  readonly code: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly min_players?: number;
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: readonly MafiaRoomSeat[];
}

export interface MafiaRoomGameProps {
  readonly room: MafiaRoomInfo;
  readonly state: Record<string, unknown>;
  readonly locale: 'en' | 'ru';
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart?: () => void;
  readonly onRematch?: () => void;
}

interface ProjectedPlayer {
  readonly seat: number;
  readonly name: string;
  readonly alive: boolean;
  readonly role: MafiaRole | null;
}

interface PrivateCheckResult {
  readonly round: number;
  readonly kind: 'detective_check' | 'don_check';
  readonly target_seat: number;
  readonly target_name: string;
  readonly positive: boolean;
}

interface PublicEvent {
  readonly round: number;
  readonly phase: string;
  readonly kind: string;
  readonly seat?: number;
  readonly name?: string;
  readonly revealed_role?: MafiaRole;
}

interface MafiaProjectedState {
  readonly mode: string;
  readonly phase: 'waiting' | 'night' | 'day' | 'voting' | 'finished';
  readonly round: number;
  readonly config: RoleConfig;
  readonly use_recommended: boolean;
  readonly players: readonly ProjectedPlayer[];
  readonly your_role: MafiaRole | null;
  readonly teammates: readonly number[];
  readonly private_results: readonly PrivateCheckResult[];
  readonly your_night_target: number | null;
  readonly your_don_check_target: number | null;
  readonly doctor_last_healed: number | null;
  readonly mafia_night_votes: Record<string, number>;
  readonly night_progress: { readonly acted: number; readonly total: number };
  readonly start_vote_count: number;
  readonly votes: Record<string, number | null>;
  readonly events: readonly PublicEvent[];
  readonly last_night: {
    readonly killed: readonly number[];
    readonly saved: boolean;
    readonly bodyguard_sacrificed: boolean;
  };
  readonly last_day_lynched: number | null;
  readonly winner: MafiaFaction | null;
}

function parseState(raw: Record<string, unknown>): MafiaProjectedState {
  const s = raw as Partial<MafiaProjectedState>;
  return {
    mode: typeof s.mode === 'string' ? s.mode : 'classic',
    phase: s.phase ?? 'waiting',
    round: typeof s.round === 'number' ? s.round : 0,
    config: s.config ?? recommendedRoles(6),
    use_recommended: s.use_recommended ?? true,
    players: Array.isArray(s.players) ? s.players : [],
    your_role: s.your_role ?? null,
    teammates: Array.isArray(s.teammates) ? s.teammates : [],
    private_results: Array.isArray(s.private_results) ? s.private_results : [],
    your_night_target: typeof s.your_night_target === 'number' ? s.your_night_target : null,
    your_don_check_target:
      typeof s.your_don_check_target === 'number' ? s.your_don_check_target : null,
    doctor_last_healed: typeof s.doctor_last_healed === 'number' ? s.doctor_last_healed : null,
    mafia_night_votes: s.mafia_night_votes ?? {},
    night_progress: s.night_progress ?? { acted: 0, total: 0 },
    start_vote_count: typeof s.start_vote_count === 'number' ? s.start_vote_count : 0,
    votes: s.votes ?? {},
    events: Array.isArray(s.events) ? s.events : [],
    last_night: s.last_night ?? { killed: [], saved: false, bodyguard_sacrificed: false },
    last_day_lynched: typeof s.last_day_lynched === 'number' ? s.last_day_lynched : null,
    winner: s.winner ?? null,
  };
}

export function MafiaRoomGame({
  room,
  state: rawState,
  locale,
  onAction,
  onStart,
  onRematch,
}: MafiaRoomGameProps) {
  const copy = getMafiaCopy(locale);
  const state = useMemo(() => parseState(rawState), [rawState]);
  const [roleHidden, setRoleHidden] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

  const isHost = room.your_seat === 0;
  const playerCount = Math.max(room.seats.length, 4);
  const effectiveConfig = state.use_recommended
    ? recommendedRoles(playerCount, state.config.reveal_roles_on_death)
    : state.config;
  const validation = validateRoleConfig(effectiveConfig, playerCount);

  const me = useMemo(
    () =>
      room.your_seat !== null
        ? (state.players.find((p) => p.seat === room.your_seat) ?? null)
        : null,
    [room.your_seat, state.players],
  );
  const myAlive = me?.alive ?? false;
  const myRole = state.your_role;
  const myVote =
    room.your_seat !== null && String(room.your_seat) in state.votes
      ? state.votes[String(room.your_seat)]
      : undefined;

  const voteCounts = useMemo(() => {
    const counts = new Map<number | 'skip', number>();
    for (const target of Object.values(state.votes)) {
      const key = target === null ? 'skip' : target;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [state.votes]);

  const sendConfigUpdate = (next: RoleConfig, useRecommended = false) => {
    onAction({
      type: 'configure_roles',
      player_count: playerCount,
      use_recommended: useRecommended,
      don: next.don,
      mafia: next.mafia,
      detective: next.detective,
      doctor: next.doctor,
      maniac: next.maniac,
      beauty: next.beauty,
      bodyguard: next.bodyguard,
      reveal_roles_on_death: next.reveal_roles_on_death,
    });
  };

  const adjustRole = (key: ConfigurableRoleKey, delta: number, max: number) => {
    const nextVal = Math.max(0, Math.min(max, effectiveConfig[key] + delta));
    const nextConfig: RoleConfig = { ...effectiveConfig, [key]: nextVal };
    if (validateRoleConfig(nextConfig, playerCount).valid) {
      sendConfigUpdate(nextConfig, false);
    }
  };

  // Phase header styling
  const phaseTheme =
    state.phase === 'night'
      ? 'border-indigo-500/40 bg-gradient-to-r from-slate-950 via-indigo-950/90 to-rose-950/70 text-slate-100'
      : state.phase === 'day'
        ? 'border-amber-500/35 bg-gradient-to-r from-amber-500/12 via-orange-500/8 to-card text-foreground'
        : state.phase === 'voting'
          ? 'border-rose-500/40 bg-gradient-to-r from-rose-500/15 via-amber-500/10 to-card text-foreground'
          : state.phase === 'finished'
            ? 'border-emerald-500/40 bg-gradient-to-r from-emerald-500/15 via-amber-500/10 to-card text-foreground'
            : 'border-border/80 bg-card text-foreground';

  const phaseTitle =
    state.phase === 'waiting'
      ? copy.phases.waiting
      : state.phase === 'night'
        ? formatTemplate(copy.phases.night, { round: state.round })
        : state.phase === 'day'
          ? formatTemplate(copy.phases.day, { round: state.round })
          : state.phase === 'voting'
            ? formatTemplate(copy.phases.voting, { round: state.round })
            : copy.phases.finished;

  const canActAtNight =
    state.phase === 'night' && myAlive && myRole !== null && myRole !== 'citizen';

  return (
    <div className="mx-auto w-full max-w-2xl space-y-3 overflow-x-hidden">
      {/* Atmospheric Phase Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3.5 ${phaseTheme}`}
      >
        <div className="flex items-center gap-2.5">
          {state.phase === 'night' ? (
            <Moon className="size-5 text-indigo-300" aria-hidden="true" />
          ) : state.phase === 'day' ? (
            <Sun className="size-5 text-amber-500" aria-hidden="true" />
          ) : state.phase === 'voting' ? (
            <Vote className="size-5 text-rose-500" aria-hidden="true" />
          ) : state.phase === 'finished' ? (
            <Trophy className="size-5 text-amber-500" aria-hidden="true" />
          ) : (
            <Crown className="size-5 text-rose-500" aria-hidden="true" />
          )}
          <div>
            <div className="text-sm font-bold leading-tight">{phaseTitle}</div>
            <div
              className={`text-xs ${
                state.phase === 'night' ? 'text-slate-300' : 'text-muted-foreground'
              }`}
            >
              {state.phase === 'night'
                ? copy.night.banner
                : state.phase === 'day'
                  ? copy.day.banner
                  : state.phase === 'voting'
                    ? copy.voting.banner
                    : state.phase === 'finished' && state.winner
                      ? copy.winner[state.winner]
                      : copy.tagline}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setRulesOpen(true)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
            state.phase === 'night'
              ? 'border-white/20 bg-white/10 text-white hover:bg-white/20'
              : 'border-border/80 bg-background/80 text-foreground hover:bg-muted'
          }`}
        >
          <BookOpen className="size-3.5" aria-hidden="true" />
          {copy.common.rules}
        </button>
      </div>

      {/* WAITING LOBBY: Live Recommended Roles & Host Configurator */}
      {room.phase === 'waiting' || state.phase === 'waiting' ? (
        <div className="space-y-3 rounded-2xl border border-border/80 bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="size-4 text-rose-500" aria-hidden="true" />
              <h3 className="text-sm font-bold text-foreground">
                {isHost ? copy.setup.hostControls : copy.setup.title}
              </h3>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-muted px-2.5 py-0.5 font-semibold text-foreground">
                {formatTemplate(copy.setup.playersCount, { count: room.seats.length })}
              </span>
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                {formatTemplate(copy.setup.citizensLeft, {
                  count: Math.max(0, validation.citizens),
                })}
              </span>
            </div>
          </div>

          {isHost ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/8 px-3 py-2">
              <span className="text-xs font-medium text-foreground">
                {state.use_recommended
                  ? formatTemplate(copy.setup.recommended, { count: playerCount })
                  : copy.setup.customActive}
              </span>
              <button
                type="button"
                onClick={() =>
                  sendConfigUpdate(
                    recommendedRoles(playerCount, effectiveConfig.reveal_roles_on_death),
                    true,
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                {copy.setup.applyRecommended}
              </button>
            </div>
          ) : (
            <p className="rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              {formatTemplate(copy.setup.waitingForHost, {
                count: room.seats.length,
                min: room.min_players ?? 4,
              })}
            </p>
          )}

          {/* Role grid */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CONFIGURABLE_ROLES.map(({ key, max }) => {
              const meta = ROLE_META[key];
              const Icon = meta.icon;
              const count = effectiveConfig[key];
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

                  {isHost ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={count <= 0}
                        onClick={() => adjustRole(key, -1, max)}
                        aria-label={`Decrease ${copy.roles[key].name}`}
                        className="flex size-7 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-muted disabled:opacity-40"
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
                        className="flex size-7 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="rounded-full bg-background/80 px-2.5 py-0.5 text-xs font-bold tabular-nums">
                      {count}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {isHost ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={effectiveConfig.reveal_roles_on_death}
                  onChange={(ev) =>
                    sendConfigUpdate(
                      { ...effectiveConfig, reveal_roles_on_death: ev.target.checked },
                      state.use_recommended,
                    )
                  }
                  className="size-4 rounded border-border accent-rose-600"
                />
                {copy.setup.revealOnDeath}
              </label>

              <button
                type="button"
                disabled={room.seats.length < (room.min_players ?? 4) || !validation.valid}
                onClick={() => onStart?.()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="size-3.5" aria-hidden="true" />
                {room.seats.length < (room.min_players ?? 4)
                  ? formatTemplate(copy.setup.needMorePlayers, { min: room.min_players ?? 4 })
                  : copy.setup.startGame}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAP-TO-HIDE SECRET ROLE CARD (Playing) */}
      {state.phase !== 'waiting' && myRole ? (
        <button
          type="button"
          onClick={() => setRoleHidden((h) => !h)}
          className={`w-full rounded-2xl border p-3.5 text-left transition-all ${
            roleHidden
              ? 'border-border/80 bg-muted/40 hover:bg-muted/60'
              : `${ROLE_META[myRole].cardClass} hover:brightness-105`
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {copy.card.yourRole}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              {roleHidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              {roleHidden ? copy.card.tapToShow : copy.card.tapToHide}
            </span>
          </div>

          {roleHidden ? (
            <p className="mt-1.5 text-sm font-semibold text-muted-foreground">
              {copy.card.hiddenLabel}
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <RoleBadge role={myRole} copy={copy} />
                {!myAlive ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                    <Skull className="size-3" />
                    {copy.common.eliminated}
                  </span>
                ) : null}
              </div>
              <p className="text-xs leading-relaxed text-foreground/90">
                {copy.roles[myRole].desc}
              </p>
              {isMafiaTeam(myRole) && state.teammates.length > 0 ? (
                <p className="text-xs font-semibold text-rose-600 dark:text-rose-300">
                  {formatTemplate(copy.pass.mafiaAllies, {
                    names: state.teammates
                      .map((s) => state.players.find((p) => p.seat === s)?.name ?? `#${s + 1}`)
                      .join(', '),
                  })}
                </p>
              ) : null}
            </div>
          )}
        </button>
      ) : null}

      {/* PRIVATE NIGHT CHECK RESULTS (Detective / Don only) */}
      {state.private_results.length > 0 ? (
        <div className="space-y-1.5 rounded-2xl border border-indigo-500/30 bg-indigo-500/8 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">
            <Search className="size-3.5" aria-hidden="true" />
            {copy.card.privateChecks}
          </div>
          <ul className="space-y-1 text-xs">
            {state.private_results.map((res, idx) => {
              const template =
                res.kind === 'detective_check'
                  ? res.positive
                    ? copy.card.checkMafia
                    : copy.card.checkClean
                  : res.positive
                    ? copy.card.checkDetective
                    : copy.card.checkNotDetective;
              return (
                <li
                  key={`${res.round}-${res.target_seat}-${res.target_name}`}
                  className={`font-medium ${
                    res.positive
                      ? 'text-rose-600 dark:text-rose-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {formatTemplate(template, { round: res.round, name: res.target_name })}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* NIGHT PHASE */}
      {state.phase === 'night' ? (
        <div className="space-y-3 rounded-2xl border border-indigo-500/30 bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {canActAtNight
                ? copy.night.chooseTarget
                : !myAlive
                  ? copy.night.deadSpectate
                  : copy.night.citizenSleep}
            </span>
            <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
              {formatTemplate(copy.night.actedProgress, {
                acted: state.night_progress.acted,
                total: state.night_progress.total,
              })}
            </span>
          </div>

          {canActAtNight ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {state.players.map((p) => {
                const isSelf = p.seat === room.your_seat;
                const isMafiaAlly = isMafiaTeam(myRole) && isMafiaTeam(p.role);
                const isDocCooldown = myRole === 'doctor' && state.doctor_last_healed === p.seat;
                const selfBlocked = isSelf && myRole !== 'doctor';
                const disabled = !p.alive || isMafiaAlly || isDocCooldown || selfBlocked;
                const selected = state.your_night_target === p.seat;
                return (
                  <button
                    key={p.seat}
                    type="button"
                    disabled={disabled}
                    onClick={() => onAction({ type: 'night_action', target_seat: p.seat })}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                      selected
                        ? 'border-rose-500 bg-rose-500/15 ring-2 ring-rose-500/40'
                        : !p.alive
                          ? 'border-border/40 bg-muted/30 opacity-50'
                          : disabled
                            ? 'border-border/50 bg-muted/20 opacity-60'
                            : 'border-border/80 bg-background hover:border-rose-500/60 hover:bg-muted/50'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="truncate text-xs font-bold text-foreground">{p.name}</span>
                      {selected ? <Check className="size-3.5 shrink-0 text-rose-500" /> : null}
                    </div>
                    {isDocCooldown ? (
                      <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        {copy.night.doctorCooldown}
                      </span>
                    ) : !p.alive ? (
                      <span className="text-[10px] text-muted-foreground">
                        {copy.common.eliminated}
                      </span>
                    ) : p.role ? (
                      <RoleBadge role={p.role} copy={copy} compact />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Don's optional Sheriff check */}
          {canActAtNight && myRole === 'don' ? (
            <div className="space-y-2 rounded-xl border border-red-500/25 bg-red-500/8 p-3">
              <div className="text-xs font-bold text-red-700 dark:text-red-300">
                {copy.night.donCheckTitle}
              </div>
              <p className="text-[11px] text-muted-foreground">{copy.night.donCheckHint}</p>
              <div className="flex flex-wrap gap-1.5">
                {state.players
                  .filter((p) => p.alive && !isMafiaTeam(p.role))
                  .map((p) => {
                    const checked = state.your_don_check_target === p.seat;
                    return (
                      <button
                        key={`don-check-${p.seat}`}
                        type="button"
                        onClick={() => onAction({ type: 'don_check', target_seat: p.seat })}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          checked
                            ? 'border-red-500 bg-red-600 text-white'
                            : 'border-border bg-background text-foreground hover:bg-muted'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : null}

          {/* Mafia team live vote coordination */}
          {isMafiaTeam(myRole) && Object.keys(state.mafia_night_votes).length > 0 ? (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/8 px-3 py-2 text-xs">
              <span className="font-semibold text-rose-700 dark:text-rose-300">
                {copy.night.mafiaTeamVotes}:{' '}
              </span>
              {Object.entries(state.mafia_night_votes)
                .map(([voterStr, targetSeat]) => {
                  const voter = state.players.find((p) => p.seat === Number(voterStr))?.name ?? '?';
                  const target = state.players.find((p) => p.seat === targetSeat)?.name ?? '?';
                  return `${voter} → ${target}`;
                })
                .join(' · ')}
            </div>
          ) : null}

          {isHost ? (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => onAction({ type: 'resolve_phase' })}
                className="rounded-xl border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
              >
                {copy.night.resolveNow}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* DAY PHASE (Morning report + discussion) */}
      {state.phase === 'day' ? (
        <div className="space-y-3 rounded-2xl border border-amber-500/30 bg-card p-4">
          <div className="space-y-1.5 rounded-xl border border-amber-500/25 bg-amber-500/8 p-3 text-xs">
            {state.last_night.killed.length > 0 ? (
              state.last_night.killed.map((seat) => {
                const p = state.players.find((pl) => pl.seat === seat);
                return (
                  <div
                    key={`killed-${seat}`}
                    className="flex flex-wrap items-center gap-2 font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <Skull className="size-3.5 shrink-0" />
                    <span>
                      {formatTemplate(copy.day.killedMsg, { name: p?.name ?? `#${seat + 1}` })}
                    </span>
                    {p?.role ? <RoleBadge role={p.role} copy={copy} compact /> : null}
                  </div>
                );
              })
            ) : state.last_night.saved ? (
              <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                {copy.day.savedMsg}
              </p>
            ) : (
              <p className="font-semibold text-foreground">{copy.day.peacefulMsg}</p>
            )}
            {state.last_night.bodyguard_sacrificed ? (
              <p className="flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                <Shield className="size-3.5 shrink-0" />
                {copy.day.bodyguardMsg}
              </p>
            ) : null}
          </div>

          <p className="text-xs text-muted-foreground">{copy.day.discussionHint}</p>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {state.start_vote_count > 0 ? (
              <span className="text-xs font-medium text-muted-foreground">
                {formatTemplate(copy.day.voteRequests, { count: state.start_vote_count })}
              </span>
            ) : (
              <span />
            )}
            {isHost || myAlive ? (
              <button
                type="button"
                onClick={() => onAction({ type: 'start_vote' })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-rose-500"
              >
                <Vote className="size-3.5" aria-hidden="true" />
                {copy.day.startVote}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* VOTING PHASE */}
      {state.phase === 'voting' ? (
        <div className="space-y-3 rounded-2xl border border-rose-500/35 bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">{copy.voting.chooseLynch}</span>
            {myVote !== undefined ? (
              <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {myVote === null
                  ? copy.voting.votedSkip
                  : formatTemplate(copy.voting.votedFor, {
                      name: state.players.find((p) => p.seat === myVote)?.name ?? `#${myVote + 1}`,
                    })}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {state.players.map((p) => {
              const isSelf = p.seat === room.your_seat;
              const disabled = !myAlive || !p.alive || isSelf;
              const selected = myVote === p.seat;
              const count = voteCounts.get(p.seat) ?? 0;
              return (
                <button
                  key={`vote-${p.seat}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => onAction({ type: 'vote', target_seat: p.seat })}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                    selected
                      ? 'border-rose-500 bg-rose-500/15 ring-2 ring-rose-500/40'
                      : !p.alive
                        ? 'border-border/40 bg-muted/30 opacity-50'
                        : 'border-border/80 bg-background hover:border-rose-500/60 hover:bg-muted/50'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="truncate text-xs font-bold text-foreground">{p.name}</span>
                    {count > 0 ? (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {count}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    {!p.alive
                      ? copy.common.eliminated
                      : isSelf
                        ? copy.common.you
                        : copy.common.alive}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {myAlive ? (
              <button
                type="button"
                onClick={() => onAction({ type: 'vote', target_seat: null })}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  myVote === null
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {copy.voting.skipVote}
                {(voteCounts.get('skip') ?? 0) > 0 ? ` (${voteCounts.get('skip')})` : ''}
              </button>
            ) : (
              <span />
            )}

            {isHost ? (
              <button
                type="button"
                onClick={() => onAction({ type: 'resolve_phase' })}
                className="rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-rose-500"
              >
                {copy.voting.resolveNow}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* FINISHED: Full Role Reveal & Rematch */}
      {state.phase === 'finished' ? (
        <div className="space-y-3 rounded-2xl border border-emerald-500/35 bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-extrabold text-foreground">
              <Trophy className="size-5 text-amber-500" aria-hidden="true" />
              <span>{state.winner ? copy.winner[state.winner] : copy.phases.finished}</span>
            </div>
            {onRematch ? (
              <button
                type="button"
                onClick={onRematch}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-rose-500"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {copy.winner.playAgain}
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {state.players.map((p) => (
              <div
                key={`final-${p.seat}`}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                  p.alive
                    ? 'border-border/80 bg-background'
                    : 'border-border/40 bg-muted/30 opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-foreground">
                    {p.name}
                    {p.seat === room.your_seat ? ` (${copy.common.you})` : ''}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {p.alive ? copy.common.alive : copy.common.eliminated}
                  </div>
                </div>
                {p.role ? <RoleBadge role={p.role} copy={copy} compact /> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* CITY CHRONICLE (Recent Events) */}
      {state.events.length > 0 ? (
        <div className="space-y-1.5 rounded-2xl border border-border/70 bg-card/80 p-3.5">
          <div className="text-xs font-bold text-muted-foreground">{copy.common.events}</div>
          <ul className="max-h-36 space-y-1 overflow-y-auto text-xs">
            {[...state.events].reverse().map((ev, idx) => {
              let text = '';
              if (ev.kind === 'killed') {
                text = formatTemplate(copy.day.killedMsg, { name: ev.name ?? '?' });
              } else if (ev.kind === 'saved') {
                text = copy.day.savedMsg;
              } else if (ev.kind === 'bodyguard_sacrifice') {
                text = copy.day.bodyguardMsg;
              } else if (ev.kind === 'peaceful_night') {
                text = copy.day.peacefulMsg;
              } else if (ev.kind === 'lynched') {
                text = formatTemplate(copy.voting.lynchedMsg, { name: ev.name ?? '?' });
              } else if (ev.kind === 'no_lynch') {
                text = copy.voting.noLynchMsg;
              }
              return (
                <li
                  key={`ev-${ev.round}-${ev.kind}-${ev.name ?? 'none'}`}
                  className="flex flex-wrap items-center gap-1.5 text-foreground/90"
                >
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    R{ev.round}
                  </span>
                  <span>{text}</span>
                  {ev.revealed_role ? (
                    <RoleBadge role={ev.revealed_role} copy={copy} compact />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} copy={copy} />
    </div>
  );
}
