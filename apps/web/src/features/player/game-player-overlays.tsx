import type {
  GameLocale,
  GameSummaryPayload,
  SaveConflict,
  SaveConflictResolution,
} from '@gamehub/game-sdk';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  Award,
  Check,
  Clock,
  Cloud,
  ExternalLink,
  History,
  Home,
  Laptop,
  Layers,
  Play,
  RotateCcw,
  Share2,
  Trophy,
  Vibrate,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import type { LeaderboardEntry, RecentRunItem } from '@/lib/api';
import type { CatalogGameMode } from '@/lib/game-catalog';
import { cn } from '@/lib/utils';
import { useI18n } from '@/stores/locale-store';

export interface PauseOverlayProps {
  readonly open: boolean;
  readonly audioMuted: boolean;
  readonly hapticsEnabled: boolean;
  readonly onResume: () => void;
  readonly onRestart: () => void;
  readonly onToggleAudio: (muted: boolean) => void;
  readonly onToggleHaptics: (enabled: boolean) => void;
}

export function PauseOverlay({
  open,
  audioMuted,
  hapticsEnabled,
  onResume,
  onRestart,
  onToggleAudio,
  onToggleHaptics,
}: PauseOverlayProps) {
  const { t } = useI18n();

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-overlay-title"
      data-testid="player-pause-overlay"
      className="absolute inset-0 z-30 flex items-center justify-center bg-canvas/85 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-2xl space-y-5">
        <div className="space-y-1 text-center">
          <h2
            id="pause-overlay-title"
            className="text-xl font-semibold tracking-tight text-foreground"
          >
            {t('player.pause.title')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('player.pause.subtitle')}</p>
        </div>

        <div className="space-y-2.5">
          <Button className="w-full" size="lg" onClick={onResume} data-testid="pause-resume-button">
            <Play className="size-4" aria-hidden="true" />
            <span>{t('player.pause.resume')}</span>
            <kbd className="kbd-keycap ml-1">Esc</kbd>
          </Button>
          <Button
            variant="outline"
            className="w-full"
            onClick={onRestart}
            data-testid="pause-restart-button"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span>{t('player.pause.restart')}</span>
          </Button>
        </div>

        <Separator />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-foreground">
              {audioMuted ? (
                <VolumeX className="size-4 text-muted-foreground" aria-hidden="true" />
              ) : (
                <Volume2 className="size-4 text-primary" aria-hidden="true" />
              )}
              <span>{t('player.pause.sound')}</span>
            </div>
            <Switch
              checked={!audioMuted}
              onCheckedChange={(checked) => onToggleAudio(!checked)}
              aria-label={t('player.pause.sound')}
              data-testid="pause-sound-toggle"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-foreground">
              <Vibrate className="size-4 text-primary" aria-hidden="true" />
              <span>{t('player.pause.haptics')}</span>
            </div>
            <Switch
              checked={hapticsEnabled}
              onCheckedChange={onToggleHaptics}
              aria-label={t('player.pause.haptics')}
              data-testid="pause-haptics-toggle"
            />
          </div>
        </div>

        <Separator />

        <Button variant="ghost" className="w-full" asChild data-testid="pause-exit-link">
          <Link to="/">
            <Home className="size-4" aria-hidden="true" />
            <span>{t('player.pause.exit')}</span>
          </Link>
        </Button>
      </div>
    </div>
  );
}

export interface SummaryOverlayProps {
  readonly summary: GameSummaryPayload | null;
  readonly challengeCopied: boolean;
  readonly challengeShareUrl: string | null;
  readonly onPlayAgain: () => void;
  readonly onChallengeSeed: () => void;
}

export function SummaryOverlay({
  summary,
  challengeCopied,
  challengeShareUrl,
  onPlayAgain,
  onChallengeSeed,
}: SummaryOverlayProps) {
  const { t } = useI18n();

  if (!summary) {
    return null;
  }

  const outcomeTitle =
    summary.outcome === 'win'
      ? t('player.summary.win')
      : summary.outcome === 'loss'
        ? t('player.summary.loss')
        : summary.outcome === 'draw'
          ? t('player.summary.draw')
          : t('player.summary.title');

  const displayScore = summary.formattedScore ?? summary.score.toLocaleString();
  const canChallenge = Boolean(summary.runId || summary.challengeSeed);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="summary-overlay-title"
      data-testid="player-summary-overlay"
      className="absolute inset-0 z-30 flex items-center justify-center bg-canvas/90 p-4 backdrop-blur-md overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl space-y-5 my-auto">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex items-center gap-2">
            {summary.isNewBest ? (
              <Badge variant="warning" data-testid="summary-new-best">
                <Trophy className="size-3.5" aria-hidden="true" />
                <span>{t('player.summary.newBest')}</span>
              </Badge>
            ) : null}
            {typeof summary.xpGained === 'number' && summary.xpGained > 0 ? (
              <Badge variant="success" data-testid="summary-xp-badge">
                {t('player.summary.xpGained', { xp: summary.xpGained })}
              </Badge>
            ) : null}
          </div>

          <h2
            id="summary-overlay-title"
            className="text-2xl font-semibold tracking-tight text-foreground"
          >
            {outcomeTitle}
          </h2>

          <div className="mt-1 rounded-xl border border-border bg-elevated/70 px-5 py-3 w-full">
            <p className="text-xs font-medium text-muted-foreground">
              {t('player.summary.finalScore')}
            </p>
            <p
              data-testid="summary-score-value"
              className="mt-0.5 font-mono text-3xl font-semibold text-foreground tabular-nums"
            >
              {displayScore}
            </p>
            {typeof summary.rank === 'number' ? (
              <p
                data-testid="summary-rank-value"
                className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-primary tabular-nums"
              >
                <Trophy className="size-3.5" aria-hidden="true" />
                <span>
                  {typeof summary.totalPlayers === 'number'
                    ? t('player.summary.rank', {
                        rank: summary.rank,
                        total: summary.totalPlayers,
                      })
                    : t('player.summary.rankSimple', { rank: summary.rank })}
                </span>
              </p>
            ) : null}
          </div>
        </div>

        {summary.metrics && summary.metrics.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {summary.metrics.map((metric) => (
              <div
                key={metric.label}
                className="rounded-lg border border-border bg-canvas/60 px-3 py-2 text-center"
              >
                <p className="text-[11px] text-muted-foreground truncate">{metric.label}</p>
                <p className="font-mono text-sm font-semibold text-foreground tabular-nums">
                  {metric.value}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        {summary.unlockedAchievements && summary.unlockedAchievements.length > 0 ? (
          <div className="space-y-2" data-testid="summary-achievements">
            <p className="text-xs font-medium text-muted-foreground">
              {t('player.summary.achievementsTitle')}
            </p>
            <div className="space-y-1.5">
              {summary.unlockedAchievements.map((ach) => (
                <div
                  key={ach.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-elevated/60 px-3 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Award className="size-4 shrink-0 text-amber-400" aria-hidden="true" />
                    <span className="truncate text-xs font-medium text-foreground">
                      {ach.title}
                    </span>
                  </div>
                  <Badge variant="success" className="shrink-0 font-mono text-[11px]">
                    +{ach.xpReward} XP
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-2.5">
          <Button
            className="w-full"
            size="lg"
            onClick={onPlayAgain}
            data-testid="summary-play-again"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            <span>{t('player.summary.playAgain')}</span>
          </Button>

          {canChallenge ? (
            <Button
              variant="secondary"
              className="w-full"
              onClick={onChallengeSeed}
              data-testid="summary-challenge-seed"
            >
              {challengeCopied ? (
                <Check className="size-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <Share2 className="size-4" aria-hidden="true" />
              )}
              <span>
                {challengeCopied
                  ? t('player.summary.challengeCopied')
                  : t('player.summary.challengeSeed')}
              </span>
            </Button>
          ) : null}

          {challengeCopied && challengeShareUrl ? (
            <p
              data-testid="summary-challenge-url"
              className="break-all rounded-lg border border-border bg-canvas/70 px-3 py-1.5 font-mono text-[11px] text-muted-foreground"
            >
              {challengeShareUrl}
            </p>
          ) : null}

          <Button variant="ghost" className="w-full" asChild data-testid="summary-exit-link">
            <Link to="/">
              <Home className="size-4" aria-hidden="true" />
              <span>{t('player.summary.exit')}</span>
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

export interface SaveConflictModalProps {
  readonly conflict: SaveConflict<unknown> | null;
  readonly resolving: boolean;
  readonly onResolve: (resolution: SaveConflictResolution) => void;
}

function formatConflictTimestamp(iso: string, locale: GameLocale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function SaveConflictModal({ conflict, resolving, onResolve }: SaveConflictModalProps) {
  const { locale, t } = useI18n();

  if (!conflict) {
    return null;
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="save-conflict-title"
      data-testid="player-conflict-modal"
      className="absolute inset-0 z-40 flex items-center justify-center bg-canvas/90 p-4 backdrop-blur-md"
    >
      <div className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-surface p-6 shadow-2xl space-y-5">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-400">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h2
              id="save-conflict-title"
              className="text-lg font-bold tracking-tight text-foreground"
            >
              {t('player.conflict.title')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('player.conflict.description')}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div
            data-testid="conflict-local-card"
            className="rounded-xl border border-border bg-elevated/60 p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Laptop className="size-3.5 text-primary" aria-hidden="true" />
                {t('player.conflict.localTitle')}
              </span>
              <Badge variant="outline" className="font-mono text-[11px]">
                {t('player.conflict.revision', { revision: conflict.local.revision })}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('player.conflict.device', { device: conflict.local.deviceLabel })}
            </p>
            <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Clock className="size-3 shrink-0" aria-hidden="true" />
              <span>
                {t('player.conflict.updated', {
                  time: formatConflictTimestamp(conflict.local.updatedAt, locale),
                })}
              </span>
            </p>
          </div>

          <div
            data-testid="conflict-server-card"
            className="rounded-xl border border-primary/40 bg-primary/5 p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Cloud className="size-3.5 text-primary" aria-hidden="true" />
                {t('player.conflict.serverTitle')}
              </span>
              <Badge variant="default" className="font-mono text-[11px]">
                {t('player.conflict.revision', { revision: conflict.remote.revision })}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('player.conflict.device', { device: conflict.remote.deviceLabel })}
            </p>
            <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Clock className="size-3 shrink-0" aria-hidden="true" />
              <span>
                {t('player.conflict.updated', {
                  time: formatConflictTimestamp(conflict.remote.updatedAt, locale),
                })}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            disabled={resolving}
            onClick={() => onResolve('use_local')}
            data-testid="conflict-keep-local"
          >
            {resolving ? t('player.conflict.resolving') : t('player.conflict.keepLocal')}
          </Button>
          <Button
            variant="default"
            disabled={resolving}
            onClick={() => onResolve('use_server')}
            data-testid="conflict-load-server"
          >
            {resolving ? t('player.conflict.resolving') : t('player.conflict.loadServer')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export type DrawerTab = 'modes' | 'leaderboard' | 'history';

export interface PlayerDrawerProps {
  readonly open: boolean;
  readonly initialTab?: DrawerTab;
  readonly slug: string;
  readonly modes: readonly CatalogGameMode[];
  readonly activeModeId: string;
  readonly leaderboardEntries: readonly LeaderboardEntry[];
  readonly leaderboardLoading: boolean;
  readonly recentRuns: readonly RecentRunItem[];
  readonly onSelectMode: (modeId: string) => void;
  readonly onClose: () => void;
}

export function PlayerDrawer({
  open,
  initialTab = 'modes',
  slug,
  modes,
  activeModeId,
  leaderboardEntries,
  leaderboardLoading,
  recentRuns,
  onSelectMode,
  onClose,
}: PlayerDrawerProps) {
  const { locale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<DrawerTab>(initialTab);

  if (!open) {
    return null;
  }

  return (
    <div
      data-testid="player-drawer-backdrop"
      className="absolute inset-0 z-30 flex justify-end bg-canvas/65 backdrop-blur-xs"
    >
      <button
        type="button"
        aria-label={t('player.drawer.closeAria')}
        onClick={onClose}
        className="flex-1 cursor-default bg-transparent"
      />
      <aside
        aria-label={t('player.drawer.title')}
        data-testid="player-drawer"
        className="flex h-full w-full max-w-sm flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex h-12 items-center justify-between border-b border-border px-4">
          <h2 className="text-sm font-semibold text-foreground">{t('player.drawer.title')}</h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t('player.drawer.closeAria')}
            data-testid="player-drawer-close"
            className="size-8"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-1 border-b border-border p-2">
          {(
            [
              { id: 'modes', label: t('player.drawer.tab.modes'), icon: Layers },
              { id: 'leaderboard', label: t('player.drawer.tab.leaderboard'), icon: Trophy },
              { id: 'history', label: t('player.drawer.tab.history'), icon: History },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              data-testid={`drawer-tab-${id}`}
              aria-pressed={activeTab === id}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors cursor-pointer',
                activeTab === id
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-elevated hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {activeTab === 'modes' ? (
            <div className="space-y-2" data-testid="drawer-modes-panel">
              {modes.map((mode) => {
                const isSelected = mode.id === activeModeId;
                const copy = mode.locales[locale] ?? mode.locales.en;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onSelectMode(mode.id)}
                    data-testid={`drawer-mode-${mode.id}`}
                    aria-pressed={isSelected}
                    className={cn(
                      'w-full rounded-xl border p-3 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'border-primary bg-primary/10'
                        : 'border-border bg-canvas/60 hover:bg-elevated',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground">{copy.title}</span>
                      {isSelected ? (
                        <Badge variant="default" className="text-[10px]">
                          {t('player.drawer.modes.active')}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{copy.description}</p>
                  </button>
                );
              })}
            </div>
          ) : null}

          {activeTab === 'leaderboard' ? (
            <div className="space-y-3" data-testid="drawer-leaderboard-panel">
              {leaderboardLoading ? (
                <p className="text-xs text-muted-foreground">{t('leaderboards.loading')}</p>
              ) : leaderboardEntries.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  {t('player.drawer.leaderboard.empty')}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {leaderboardEntries.slice(0, 10).map((entry) => (
                    <div
                      key={`${entry.rank}-${entry.user_id}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 font-mono font-semibold text-muted-foreground tabular-nums">
                          #{entry.rank}
                        </span>
                        <span className="truncate font-medium text-foreground">
                          {entry.display_name}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {entry.formatted_score ?? entry.score.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <Button variant="outline" size="sm" asChild className="w-full">
                <Link to="/leaderboards" search={{ game: slug, mode: activeModeId }}>
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  <span>{t('player.drawer.leaderboard.openFull')}</span>
                </Link>
              </Button>
            </div>
          ) : null}

          {activeTab === 'history' ? (
            <div className="space-y-2" data-testid="drawer-history-panel">
              {recentRuns.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  {t('player.drawer.history.empty')}
                </p>
              ) : (
                recentRuns.map((run) => (
                  <div
                    key={run.runId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-foreground tabular-nums">
                        {run.formattedScore ?? run.score.toLocaleString()}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">{run.modeId}</p>
                    </div>
                    {typeof run.rank === 'number' ? (
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        #{run.rank}
                      </Badge>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
