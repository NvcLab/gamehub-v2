import {
  BookOpen,
  Crosshair,
  Crown,
  Eye,
  HeartPulse,
  Search,
  Shield,
  Skull,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { ComponentType } from 'react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

export type MafiaRole =
  'citizen' | 'mafia' | 'don' | 'detective' | 'doctor' | 'maniac' | 'beauty' | 'bodyguard';

export type ConfigurableRoleKey = Exclude<MafiaRole, 'citizen'>;

export type MafiaFaction = 'town' | 'mafia' | 'maniac' | 'draw';

export interface RoleConfig {
  readonly mafia: number;
  readonly don: number;
  readonly detective: number;
  readonly doctor: number;
  readonly maniac: number;
  readonly beauty: number;
  readonly bodyguard: number;
  readonly reveal_roles_on_death: boolean;
}

export type MafiaLocaleCopy = typeof enLocale;

export function getMafiaCopy(locale: 'en' | 'ru'): MafiaLocaleCopy {
  return locale === 'ru' ? ruLocale : enLocale;
}

export function formatTemplate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

/**
 * Smart recommended role preset based on player count N (4-16).
 * Mirrors `RoleConfig::recommended` in `apps/api/src/modules/pvp/games/mafia.rs`.
 */
export function recommendedRoles(playerCount: number, revealRolesOnDeath = true): RoleConfig {
  if (playerCount <= 5) {
    return {
      mafia: 1,
      don: 0,
      detective: 1,
      doctor: 1,
      maniac: 0,
      beauty: 0,
      bodyguard: 0,
      reveal_roles_on_death: revealRolesOnDeath,
    };
  }
  if (playerCount <= 7) {
    return {
      mafia: 1,
      don: 1,
      detective: 1,
      doctor: 1,
      maniac: 0,
      beauty: 0,
      bodyguard: 0,
      reveal_roles_on_death: revealRolesOnDeath,
    };
  }
  if (playerCount <= 10) {
    return {
      mafia: 1,
      don: 1,
      detective: 1,
      doctor: 1,
      maniac: 1,
      beauty: 1,
      bodyguard: 0,
      reveal_roles_on_death: revealRolesOnDeath,
    };
  }
  if (playerCount <= 13) {
    return {
      mafia: 2,
      don: 1,
      detective: 1,
      doctor: 1,
      maniac: 1,
      beauty: 1,
      bodyguard: 1,
      reveal_roles_on_death: revealRolesOnDeath,
    };
  }
  return {
    mafia: 3,
    don: 1,
    detective: 1,
    doctor: 1,
    maniac: 1,
    beauty: 1,
    bodyguard: 1,
    reveal_roles_on_death: revealRolesOnDeath,
  };
}

export function countSpecialRoles(config: RoleConfig): number {
  return (
    config.don +
    config.mafia +
    config.detective +
    config.doctor +
    config.maniac +
    config.beauty +
    config.bodyguard
  );
}

export function validateRoleConfig(
  config: RoleConfig,
  playerCount: number,
): { readonly valid: boolean; readonly citizens: number; readonly killers: number } {
  const special = countSpecialRoles(config);
  const citizens = playerCount - special;
  const killers = config.don + config.mafia + config.maniac;
  const valid = playerCount >= 4 && playerCount <= 16 && citizens >= 1 && killers >= 1;
  return { valid, citizens, killers };
}

export const CONFIGURABLE_ROLES: readonly {
  readonly key: ConfigurableRoleKey;
  readonly max: number;
}[] = [
  { key: 'don', max: 1 },
  { key: 'mafia', max: 5 },
  { key: 'detective', max: 1 },
  { key: 'doctor', max: 1 },
  { key: 'maniac', max: 1 },
  { key: 'beauty', max: 1 },
  { key: 'bodyguard', max: 1 },
];

export const ALL_ROLES: readonly MafiaRole[] = [
  'citizen',
  'don',
  'mafia',
  'detective',
  'doctor',
  'maniac',
  'beauty',
  'bodyguard',
];

export interface RoleVisualMeta {
  readonly icon: ComponentType<{ readonly className?: string }>;
  readonly faction: 'town' | 'mafia' | 'neutral';
  readonly badgeClass: string;
  readonly cardClass: string;
}

export const ROLE_META: Record<MafiaRole, RoleVisualMeta> = {
  citizen: {
    icon: User,
    faction: 'town',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    cardClass: 'border-sky-500/35 bg-sky-500/8',
  },
  mafia: {
    icon: Crosshair,
    faction: 'mafia',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    cardClass: 'border-rose-500/40 bg-rose-500/10',
  },
  don: {
    icon: Crown,
    faction: 'mafia',
    badgeClass: 'bg-red-600/20 text-red-700 dark:text-red-300 border-red-500/40',
    cardClass: 'border-red-500/45 bg-red-600/12',
  },
  detective: {
    icon: Search,
    faction: 'town',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    cardClass: 'border-indigo-500/40 bg-indigo-500/10',
  },
  doctor: {
    icon: HeartPulse,
    faction: 'town',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    cardClass: 'border-emerald-500/40 bg-emerald-500/10',
  },
  maniac: {
    icon: Skull,
    faction: 'neutral',
    badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30',
    cardClass: 'border-purple-500/40 bg-purple-500/10',
  },
  beauty: {
    icon: Sparkles,
    faction: 'town',
    badgeClass: 'bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30',
    cardClass: 'border-pink-500/40 bg-pink-500/10',
  },
  bodyguard: {
    icon: Shield,
    faction: 'town',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    cardClass: 'border-amber-500/40 bg-amber-500/10',
  },
};

export function isMafiaTeam(role: MafiaRole | null | undefined): boolean {
  return role === 'mafia' || role === 'don';
}

export function RoleBadge({
  role,
  copy,
  compact = false,
}: {
  readonly role: MafiaRole;
  readonly copy: MafiaLocaleCopy;
  readonly compact?: boolean;
}) {
  const meta = ROLE_META[role];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border font-semibold ${meta.badgeClass} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs'
      }`}
    >
      <Icon className={compact ? 'size-3' : 'size-3.5'} />
      <span>{copy.roles[role].name}</span>
    </span>
  );
}

export function RulesModal({
  open,
  onClose,
  copy,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly copy: MafiaLocaleCopy;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.common.rules}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 text-rose-500" aria-hidden="true" />
            <h2 className="text-base font-bold text-foreground">{copy.common.rules}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.common.close}
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mb-4 rounded-xl border border-border/70 bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          {copy.common.roleActionOrder}
        </p>

        <div className="space-y-2.5">
          {ALL_ROLES.map((role) => {
            const meta = ROLE_META[role];
            const Icon = meta.icon;
            const info = copy.roles[role];
            const factionLabel =
              meta.faction === 'mafia'
                ? copy.factions.mafia
                : meta.faction === 'neutral'
                  ? copy.factions.neutral
                  : copy.factions.town;
            return (
              <div key={role} className={`rounded-xl border p-3 ${meta.cardClass}`}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                    <Icon className="size-4 shrink-0" />
                    <span>{info.name}</span>
                  </div>
                  <span className="rounded-full bg-background/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {factionLabel}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{info.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
          >
            <Eye className="size-3.5" aria-hidden="true" />
            {copy.common.close}
          </button>
        </div>
      </div>
    </div>
  );
}
