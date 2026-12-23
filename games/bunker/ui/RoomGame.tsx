import {
  AlertTriangle,
  Backpack,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Clock,
  Dna,
  Eye,
  Flame,
  Ghost,
  HeartPulse,
  Lock,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sparkles,
  UserMinus,
  Users,
  Vote,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';
import { CORE_FIELDS, type CoreField, formatTemplate, type SurvivalReport } from './bunker-data';

export interface BunkerRoomSeat {
  readonly seat: number;
  readonly display_name: string;
  readonly ready?: boolean;
  readonly connected?: boolean;
}

export interface BunkerRoomSnapshot {
  readonly code: string;
  readonly game_slug: string;
  readonly mode_id: string;
  readonly phase: 'waiting' | 'playing' | 'finished';
  readonly min_players?: number;
  readonly max_players: number;
  readonly your_seat: number | null;
  readonly seats: readonly BunkerRoomSeat[];
  readonly spectator_count?: number;
  readonly rematch_votes?: readonly number[];
}

interface ProjectedCard {
  readonly id?: string;
  readonly label_en?: string;
  readonly label_ru?: string;
  readonly revealed: boolean;
  readonly hidden: boolean;
}

interface ProjectedActionCard {
  readonly id?: string;
  readonly effect?: string;
  readonly needs_target?: boolean;
  readonly needs_field?: boolean;
  readonly label_en?: string;
  readonly label_ru?: string;
  readonly desc_en?: string;
  readonly desc_ru?: string;
  readonly used: boolean;
  readonly hidden: boolean;
}

interface ProjectedPlayer {
  readonly seat: number;
  readonly name: string;
  readonly alive: boolean;
  readonly exiled_round: number | null;
  readonly revealed_this_round: boolean;
  readonly has_voted: boolean;
  readonly is_immune: boolean;
  readonly has_double_vote: boolean;
  readonly cards: Partial<Record<CoreField, ProjectedCard>>;
  readonly action_card: ProjectedActionCard;
}

interface ProjectedScenario {
  readonly id: string;
  readonly title_en: string;
  readonly title_ru: string;
  readonly description_en: string;
  readonly description_ru: string;
  readonly duration_en: string;
  readonly duration_ru: string;
  readonly bunker_condition_en: string;
  readonly bunker_condition_ru: string;
}

interface ProjectedScenarioOption {
  readonly id: string;
  readonly title_en: string;
  readonly title_ru: string;
}

interface ProjectedLogEntry {
  readonly round: number;
  readonly text_en: string;
  readonly text_ru: string;
}

interface BunkerServerState {
  readonly phase: 'waiting' | 'reveal' | 'voting' | 'finished';
  readonly round: number;
  readonly configured_mode: string;
  readonly bunker_capacity: number;
  readonly alive_count: number;
  readonly scenario: ProjectedScenario | null;
  readonly scenarios: readonly ProjectedScenarioOption[];
  readonly players: readonly ProjectedPlayer[];
  readonly voted_seats: readonly number[];
  readonly your_vote: number | null;
  readonly last_exiled: {
    readonly round: number;
    readonly seat: number;
    readonly name: string;
    readonly votes: number;
  } | null;
  readonly action_log: readonly ProjectedLogEntry[];
  readonly survival_report: SurvivalReport | null;
}

export interface BunkerRoomGameProps {
  readonly room: BunkerRoomSnapshot;
  readonly state: unknown;
  readonly locale: string;
  readonly onAction: (action: Record<string, unknown>) => void;
  readonly onStart?: () => void;
  readonly onRematch?: () => void;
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

export function BunkerRoomGame({
  room,
  state,
  locale,
  onAction,
  onStart,
  onRematch,
}: BunkerRoomGameProps) {
  const isRu = locale === 'ru';
  const copy = isRu ? ruLocale : enLocale;
  const gameState = state as BunkerServerState | null;

  const [actionTargetSeat, setActionTargetSeat] = useState<number | null>(null);
  const [actionTargetField, setActionTargetField] = useState<CoreField>('profession');

  if (!gameState) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        {isRu ? 'Загрузка данных бункера...' : 'Loading bunker dossier...'}
      </div>
    );
  }

  const isHost = room.your_seat === 0;
  const minPlayers = room.min_players ?? 4;
  const canStart = room.seats.length >= minPlayers;
  const me =
    room.your_seat !== null
      ? (gameState.players.find((p) => p.seat === room.your_seat) ?? null)
      : null;
  const alivePlayers = gameState.players.filter((p) => p.alive);

  const verdictBadgeClass = (verdict: SurvivalReport['verdict']) => {
    if (verdict === 'thrived') {
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    }
    if (verdict === 'barely_survived') {
      return 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300';
    }
    return 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300';
  };

  // WAITING LOBBY VIEW
  if (room.phase === 'waiting' || gameState.phase === 'waiting') {
    return (
      <div className="w-full space-y-4 overflow-x-hidden">
        <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-500/12 via-orange-500/8 to-transparent p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400">
                <Shield className="size-6" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-foreground">{copy.title}</h2>
                <p className="text-xs text-muted-foreground">
                  {isRu
                    ? `Игроков: ${room.seats.length}/${room.max_players} (минимум ${minPlayers})`
                    : `Players: ${room.seats.length}/${room.max_players} (minimum ${minPlayers})`}
                </p>
              </div>
            </div>

            {isHost && onStart && (
              <button
                type="button"
                disabled={!canStart}
                onClick={onStart}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="size-4" aria-hidden="true" />
                {isRu ? 'Начать партию' : 'Start match'}
              </button>
            )}
          </div>
        </div>

        {/* Scenario Configuration */}
        <div className="space-y-3 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">{copy.setup.scenarioLabel}</h3>
            {!isHost && (
              <span className="text-xs text-muted-foreground">
                {isRu
                  ? 'Хост выбирает сценарий катастрофы'
                  : 'Host selects the catastrophe scenario'}
              </span>
            )}
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <button
              type="button"
              disabled={!isHost}
              onClick={() => onAction({ type: 'set_scenario', scenario: 'random' })}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                gameState.configured_mode === 'random'
                  ? 'border-amber-500 bg-amber-500/15 text-foreground'
                  : 'border-border bg-background/60 text-muted-foreground hover:border-amber-500/40'
              } disabled:cursor-default`}
            >
              <Flame className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
              {copy.setup.randomScenario}
            </button>

            {gameState.scenarios.map((sc) => {
              const active = gameState.configured_mode === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  disabled={!isHost}
                  onClick={() => onAction({ type: 'set_scenario', scenario: sc.id })}
                  className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                    active
                      ? 'border-amber-500 bg-amber-500/15 text-foreground'
                      : 'border-border bg-background/60 text-muted-foreground hover:border-amber-500/40'
                  } disabled:cursor-default`}
                >
                  {isRu ? sc.title_ru : sc.title_en}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ACTIVE & FINISHED ROOM VIEW
  return (
    <div className="w-full space-y-4 overflow-x-hidden">
      {/* Catastrophe Header Banner */}
      {gameState.scenario && (
        <div className="rounded-2xl border border-amber-500/35 bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  {isRu ? gameState.scenario.title_ru : gameState.scenario.title_en}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
                  <Clock className="size-3.5" aria-hidden="true" />
                  {isRu ? gameState.scenario.duration_ru : gameState.scenario.duration_en}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                  <Users className="size-3.5" aria-hidden="true" />
                  {isRu
                    ? `Живых: ${gameState.alive_count} • Мест: ${gameState.bunker_capacity}`
                    : `Alive: ${gameState.alive_count} • Seats: ${gameState.bunker_capacity}`}
                </span>
              </div>
              <p className="text-sm text-foreground">
                {isRu ? gameState.scenario.description_ru : gameState.scenario.description_en}
              </p>
              <p className="text-xs text-muted-foreground">
                <strong className="text-foreground">{isRu ? 'Бункер:' : 'Shelter:'}</strong>{' '}
                {isRu
                  ? gameState.scenario.bunker_condition_ru
                  : gameState.scenario.bunker_condition_en}
              </p>
            </div>

            <div className="flex flex-col items-end gap-2">
              <div className="rounded-xl border border-border bg-background/80 px-3 py-1.5 text-right">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {isRu ? `Раунд ${gameState.round}` : `Round ${gameState.round}`}
                </div>
                <div className="text-xs font-bold text-amber-600 dark:text-amber-400">
                  {gameState.phase === 'reveal'
                    ? formatTemplate(copy.phases.reveal, { round: gameState.round })
                    : gameState.phase === 'voting'
                      ? formatTemplate(copy.phases.voting, { round: gameState.round })
                      : copy.phases.finished}
                </div>
              </div>

              {isHost && gameState.phase === 'reveal' && (
                <button
                  type="button"
                  onClick={() => onAction({ type: 'advance_phase' })}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                >
                  {copy.actions.openVoting}
                </button>
              )}
              {isHost && gameState.phase === 'voting' && gameState.voted_seats.length > 0 && (
                <button
                  type="button"
                  onClick={() => onAction({ type: 'finish_voting' })}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-500"
                >
                  {copy.actions.finishVoting}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FINISHED SURVIVAL REPORT */}
      {gameState.phase === 'finished' && gameState.survival_report && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="flex flex-col justify-between space-y-4 rounded-2xl border border-amber-500/35 bg-card p-5 lg:col-span-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {copy.report.survivalChance}
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${verdictBadgeClass(gameState.survival_report.verdict)}`}
                >
                  {isRu
                    ? gameState.survival_report.verdict_title_ru
                    : gameState.survival_report.verdict_title_en}
                </span>
              </div>
              <div className="text-5xl font-black tracking-tight text-foreground">
                {gameState.survival_report.probability}%
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full ${
                    gameState.survival_report.verdict === 'thrived'
                      ? 'bg-emerald-500'
                      : gameState.survival_report.verdict === 'barely_survived'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${gameState.survival_report.probability}%` }}
                />
              </div>
              <p className="text-sm text-foreground">
                {isRu
                  ? gameState.survival_report.verdict_summary_ru
                  : gameState.survival_report.verdict_summary_en}
              </p>
            </div>

            {onRematch && (
              <button
                type="button"
                onClick={onRematch}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 transition hover:bg-amber-400"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                {copy.actions.playAgain}
              </button>
            )}
          </div>

          <div className="space-y-4 rounded-2xl border border-border bg-card p-5 lg:col-span-7">
            <h3 className="text-sm font-bold text-foreground">{copy.report.pillars}</h3>
            <div className="space-y-2">
              {gameState.survival_report.pillars.map((pillar) => (
                <div key={pillar.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      {isRu ? pillar.label_ru : pillar.label_en}{' '}
                      <span className="font-normal text-muted-foreground">({pillar.weight}%)</span>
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

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {copy.report.strengths}
                </div>
                <ul className="space-y-1 text-xs text-foreground">
                  {(isRu
                    ? gameState.survival_report.strengths_ru
                    : gameState.survival_report.strengths_en
                  ).map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
              </div>
              <div className="space-y-1 rounded-xl border border-rose-500/25 bg-rose-500/8 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  {copy.report.vulnerabilities}
                </div>
                <ul className="space-y-1 text-xs text-foreground">
                  {(isRu
                    ? gameState.survival_report.vulnerabilities_ru
                    : gameState.survival_report.vulnerabilities_en
                  ).map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* YOUR PRIVATE DOSSIER (when seated & alive during active game) */}
      {me && me.alive && gameState.phase !== 'finished' && (
        <div className="space-y-3 rounded-2xl border border-amber-500/45 bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">
              {isRu
                ? 'Ваше личное досье (скрытые карты видите только вы)'
                : 'Your Private Dossier (only you see hidden cards)'}
            </h3>
            {gameState.phase === 'reveal' && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  me.revealed_this_round
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                }`}
              >
                {me.revealed_this_round
                  ? isRu
                    ? 'Вы уже открыли карту в этом раунде'
                    : 'You revealed a card this round'
                  : isRu
                    ? 'Откройте 1 карту сейчас'
                    : 'Reveal 1 trait card now'}
              </span>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {CORE_FIELDS.map((field) => {
              const card = me.cards[field];
              if (!card) return null;
              const Icon = FIELD_ICON[field];
              const canReveal =
                gameState.phase === 'reveal' && !me.revealed_this_round && !card.revealed;
              return (
                <div
                  key={field}
                  className={`flex flex-col justify-between gap-2 rounded-xl border p-3 ${
                    card.revealed
                      ? 'border-emerald-500/40 bg-emerald-500/8'
                      : 'border-border bg-background/70'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-muted-foreground">
                        <Icon className="size-3.5 text-amber-500" aria-hidden="true" />
                        {copy.fields[field]}
                      </span>
                      {card.revealed && (
                        <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          {copy.actions.revealed}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-foreground">
                      {isRu ? card.label_ru : card.label_en}
                    </p>
                  </div>
                  {canReveal && (
                    <button
                      type="button"
                      onClick={() => onAction({ type: 'reveal_card', field })}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-zinc-950 transition hover:bg-amber-400"
                    >
                      <Eye className="size-3.5" aria-hidden="true" />
                      {copy.actions.revealCard}
                    </button>
                  )}
                </div>
              );
            })}

            {/* Tactical Action Card */}
            {!me.action_card.hidden && (
              <div className="flex flex-col justify-between gap-2 rounded-xl border border-violet-500/40 bg-violet-500/10 p-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-violet-600 dark:text-violet-300">
                      <Zap className="size-3.5" aria-hidden="true" />
                      {copy.fields.action}
                    </span>
                    {me.action_card.used && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
                        {copy.actions.actionUsed}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-foreground">
                    {isRu ? me.action_card.label_ru : me.action_card.label_en}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {isRu ? me.action_card.desc_ru : me.action_card.desc_en}
                  </p>
                </div>

                {!me.action_card.used && (
                  <div className="space-y-1.5">
                    {me.action_card.needs_target && (
                      <select
                        value={actionTargetSeat ?? ''}
                        onChange={(ev) =>
                          setActionTargetSeat(
                            ev.target.value === '' ? null : Number(ev.target.value),
                          )
                        }
                        className="w-full rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground"
                      >
                        <option value="">{isRu ? 'Цель...' : 'Target...'}</option>
                        {alivePlayers
                          .filter((p) =>
                            me.action_card.effect === 'swap_profession' ||
                            me.action_card.effect === 'swap_luggage'
                              ? p.seat !== me.seat
                              : true,
                          )
                          .map((p) => (
                            <option key={p.seat} value={p.seat}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    )}
                    {me.action_card.needs_field && (
                      <select
                        value={actionTargetField}
                        onChange={(ev) => setActionTargetField(ev.target.value as CoreField)}
                        className="w-full rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground"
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
                      disabled={Boolean(me.action_card.needs_target && actionTargetSeat === null)}
                      onClick={() =>
                        onAction({
                          type: 'use_action',
                          ...(me.action_card.needs_target ? { target_seat: actionTargetSeat } : {}),
                          ...(me.action_card.needs_field
                            ? { target_field: actionTargetField }
                            : {}),
                        })
                      }
                      className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Zap className="size-3.5" aria-hidden="true" />
                      {copy.actions.useAction}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VOTING BANNER */}
      {gameState.phase === 'voting' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-foreground">
          <span className="flex items-center gap-2">
            <Vote className="size-4 text-rose-500" aria-hidden="true" />
            {isRu
              ? `Голосование за изгнание: проголосовали ${gameState.voted_seats.length} из ${gameState.alive_count}`
              : `Exile vote in progress: ${gameState.voted_seats.length} of ${gameState.alive_count} voted`}
          </span>
          {gameState.your_vote !== null && (
            <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
              {isRu ? 'Ваш голос учтён' : 'Your vote is locked'}
            </span>
          )}
        </div>
      )}

      {/* ALL PLAYERS DOSSIER GRID */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {gameState.players.map((p) => {
          const isMe = room.your_seat === p.seat;
          const canVoteFor =
            gameState.phase === 'voting' && Boolean(me?.alive) && p.alive && !isMe && !p.is_immune;
          const isMyVoteTarget = gameState.your_vote === p.seat;

          return (
            <div
              key={p.seat}
              className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 ${
                !p.alive
                  ? 'border-border/60 bg-muted/40 opacity-65'
                  : isMe
                    ? 'border-amber-500/50 bg-amber-500/5'
                    : 'border-border bg-card'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="truncate text-sm font-bold text-foreground">
                    {p.name} {isMe ? (isRu ? '(вы)' : '(you)') : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {p.alive && p.is_immune && (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        {copy.actions.immune}
                      </span>
                    )}
                    {p.alive && p.has_double_vote && (
                      <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
                        {copy.actions.doubleVote}
                      </span>
                    )}
                    {p.alive && gameState.phase === 'reveal' && p.revealed_this_round && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        {copy.actions.revealed}
                      </span>
                    )}
                    {p.alive && gameState.phase === 'voting' && p.has_voted && (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                        {copy.actions.voted}
                      </span>
                    )}
                    {!p.alive && (
                      <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                        {formatTemplate(copy.actions.exiled, {
                          round: p.exiled_round ?? gameState.round,
                        })}
                      </span>
                    )}
                    {p.alive && gameState.phase === 'finished' && (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        {copy.actions.survived}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  {CORE_FIELDS.map((field) => {
                    const card = p.cards[field];
                    const visible = card && !card.hidden;
                    return (
                      <div
                        key={field}
                        className="flex items-start justify-between gap-2 rounded-lg bg-background/70 px-2.5 py-1.5"
                      >
                        <span className="shrink-0 font-semibold text-muted-foreground">
                          {copy.fields[field]}:
                        </span>
                        {visible ? (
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

              {canVoteFor && (
                <button
                  type="button"
                  onClick={() => onAction({ type: 'vote', target_seat: p.seat })}
                  className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition ${
                    isMyVoteTarget
                      ? 'bg-rose-600 text-white'
                      : 'bg-rose-500/15 text-rose-600 hover:bg-rose-500 hover:text-white dark:text-rose-300'
                  }`}
                >
                  <UserMinus className="size-3.5" aria-hidden="true" />
                  {isMyVoteTarget
                    ? isRu
                      ? 'Выбрано на изгнание'
                      : 'Selected for exile'
                    : copy.actions.voteExile}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* EVENT LOG */}
      {gameState.action_log.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {isRu ? 'Журнал бункера' : 'Bunker Log'}
          </h3>
          <div className="max-h-36 space-y-1 overflow-y-auto text-xs">
            {[...gameState.action_log].reverse().map((entry) => (
              <div key={`${entry.round}-${entry.text_en}`} className="flex gap-2">
                <span className="shrink-0 font-bold text-amber-600 dark:text-amber-400">
                  R{entry.round}
                </span>
                <span className="text-foreground">{isRu ? entry.text_ru : entry.text_en}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
