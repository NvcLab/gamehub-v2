import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Database, RefreshCw, Swords, Trash2, Trophy } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/stores/locale-store';
import {
  clearAdminMatchmakingQueue,
  fetchAdminDailySchedule,
  fetchAdminGames,
  fetchAdminLeaderboardRuns,
  fetchAdminMatchmakingQueue,
  type LeaderboardRebuildResponse,
  putAdminDailyChallenge,
  rebuildAdminLeaderboards,
  revokeAdminLeaderboardRun,
} from './admin-api';

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function AdminOpsTab({ isAdmin }: { readonly isAdmin: boolean }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [gameFilter, setGameFilter] = useState('');
  const [modeFilter, setModeFilter] = useState('');
  const [rebuildStats, setRebuildStats] = useState<LeaderboardRebuildResponse | null>(null);

  const [dailyDate, setDailyDate] = useState(todayIsoDate);
  const [dailyGameSlug, setDailyGameSlug] = useState('2048');
  const [dailyModeId, setDailyModeId] = useState('classic');
  const [dailySeed, setDailySeed] = useState('');

  const gamesQuery = useQuery({
    queryKey: ['admin', 'games'],
    queryFn: ({ signal }) => fetchAdminGames(signal),
    retry: false,
  });

  const runsQuery = useQuery({
    queryKey: ['admin', 'leaderboard-runs', gameFilter, modeFilter],
    queryFn: ({ signal }) =>
      fetchAdminLeaderboardRuns(
        {
          game_slug: gameFilter || undefined,
          mode_id: modeFilter || undefined,
          limit: 30,
        },
        signal,
      ),
    retry: false,
  });

  const dailyQuery = useQuery({
    queryKey: ['admin', 'daily-schedule'],
    queryFn: ({ signal }) => fetchAdminDailySchedule(signal),
    retry: false,
  });

  const matchmakingQuery = useQuery({
    queryKey: ['admin', 'matchmaking-queue'],
    queryFn: ({ signal }) => fetchAdminMatchmakingQueue(signal),
    retry: false,
    refetchInterval: 10_000,
  });

  const revokeMutation = useMutation({
    mutationFn: (runId: string) => revokeAdminLeaderboardRun(runId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'leaderboard-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const rebuildMutation = useMutation({
    mutationFn: () => rebuildAdminLeaderboards(),
    onSuccess: (res) => {
      setRebuildStats(res);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const upsertDailyMutation = useMutation({
    mutationFn: () =>
      putAdminDailyChallenge(dailyDate, {
        game_slug: dailyGameSlug.trim(),
        mode_id: dailyModeId.trim(),
        seed: dailySeed.trim() || undefined,
      }),
    onSuccess: () => {
      setDailySeed('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'daily-schedule'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const clearQueueMutation = useMutation({
    mutationFn: () => clearAdminMatchmakingQueue(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'matchmaking-queue'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const gameSlugs = (gamesQuery.data?.games ?? []).map((g) => g.slug);

  return (
    <div className="space-y-4" data-testid="admin-ops-tab">
      {/* 1. Leaderboards & Valkey Cache */}
      <Card className="border-border bg-surface">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="size-4 text-primary" aria-hidden="true" />
              <span>{t('admin.ops.leaderboardsTitle')}</span>
            </CardTitle>
            <CardDescription>{t('admin.ops.leaderboardsDesc')}</CardDescription>
          </div>
          {isAdmin ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => rebuildMutation.mutate()}
              disabled={rebuildMutation.isPending}
            >
              <Database className="size-3.5" aria-hidden="true" />
              <span>{t('admin.ops.rebuildValkey')}</span>
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-3">
          {rebuildStats ? (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500">
              {t('admin.ops.rebuildResult', {
                keys: String(rebuildStats.keys_warmed),
                allTime: String(rebuildStats.all_time_entries),
                weekly: String(rebuildStats.weekly_entries),
                daily: String(rebuildStats.daily_entries),
              })}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={gameFilter}
              onChange={(e) => setGameFilter(e.target.value)}
              className="h-8 rounded-md border border-border bg-canvas px-2.5 text-xs text-foreground"
            >
              <option value="">{t('admin.ops.allGames')}</option>
              {gameSlugs.map((slug) => (
                <option key={slug} value={slug}>
                  {slug}
                </option>
              ))}
            </select>
            <Input
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              placeholder={t('admin.ops.modePlaceholder')}
              className="h-8 w-40 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            {(runsQuery.data?.runs ?? []).map((run) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="font-mono">
                    {run.score.toLocaleString()}
                  </Badge>
                  <span className="font-medium text-foreground">@{run.username}</span>
                  <span className="font-mono text-muted-foreground">
                    {run.game_slug}/{run.mode_id}
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {run.device_type}
                  </Badge>
                  <span className="text-muted-foreground">
                    {Math.round(run.duration_ms / 1000)}s
                  </span>
                </div>
                {isAdmin ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="h-7 px-2.5 text-xs"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(run.id)}
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                    <span>{t('admin.ops.revokeRun')}</span>
                  </Button>
                ) : null}
              </div>
            ))}
            {!runsQuery.isLoading && (runsQuery.data?.runs.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* 2. Daily Challenges Manager */}
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="size-4 text-primary" aria-hidden="true" />
            <span>{t('admin.ops.dailyTitle')}</span>
          </CardTitle>
          <CardDescription>{t('admin.ops.dailyDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-canvas/60 p-3">
              <Input
                type="date"
                value={dailyDate}
                onChange={(e) => setDailyDate(e.target.value)}
                className="h-8 w-36 font-mono text-xs"
              />
              <select
                value={dailyGameSlug}
                onChange={(e) => setDailyGameSlug(e.target.value)}
                className="h-8 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground"
              >
                {(gameSlugs.length > 0 ? gameSlugs : ['2048', 'snake', 'tetris']).map((slug) => (
                  <option key={slug} value={slug}>
                    {slug}
                  </option>
                ))}
              </select>
              <Input
                value={dailyModeId}
                onChange={(e) => setDailyModeId(e.target.value)}
                placeholder={t('admin.ops.modePlaceholder')}
                className="h-8 w-32 text-xs"
              />
              <Input
                value={dailySeed}
                onChange={(e) => setDailySeed(e.target.value)}
                placeholder={t('admin.ops.seedPlaceholder')}
                className="h-8 w-44 font-mono text-xs"
              />
              <Button
                size="sm"
                className="h-8 text-xs"
                disabled={upsertDailyMutation.isPending || !dailyGameSlug || !dailyModeId.trim()}
                onClick={() => upsertDailyMutation.mutate()}
              >
                <span>{t('admin.ops.upsertDaily')}</span>
              </Button>
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {(dailyQuery.data?.days ?? []).map((day) => (
              <div
                key={day.date}
                className="space-y-1.5 rounded-lg border border-border bg-canvas/60 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-foreground">{day.date}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {day.challenges.length}
                  </Badge>
                </div>
                {day.challenges.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">{t('admin.ops.dailyAuto')}</p>
                ) : (
                  day.challenges.map((ch) => (
                    <div
                      key={`${ch.daily_date}-${ch.game_slug}-${ch.mode_id}`}
                      className="rounded border border-border/70 bg-surface/80 px-2 py-1"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono font-medium text-foreground">
                          {ch.game_slug}/{ch.mode_id}
                        </span>
                        <span className="font-mono text-[10px] text-emerald-500">
                          {ch.completions} ✓
                        </span>
                      </div>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        {ch.seed.slice(0, 16)}…
                      </p>
                    </div>
                  ))
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 3. Quick Match Queue */}
      <Card className="border-border bg-surface">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Swords className="size-4 text-primary" aria-hidden="true" />
              <span>{t('admin.ops.matchmakingTitle')}</span>
              <Badge variant="secondary" className="font-mono text-xs">
                {matchmakingQuery.data?.entries.length ?? 0}
              </Badge>
            </CardTitle>
            <CardDescription>{t('admin.ops.matchmakingDesc')}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void matchmakingQuery.refetch()}
              disabled={matchmakingQuery.isFetching}
            >
              <RefreshCw
                className={`size-3.5 ${matchmakingQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{t('admin.ops.refresh')}</span>
            </Button>
            {isAdmin ? (
              <Button
                size="sm"
                variant="destructive"
                disabled={
                  clearQueueMutation.isPending || (matchmakingQuery.data?.entries.length ?? 0) === 0
                }
                onClick={() => clearQueueMutation.mutate()}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>{t('admin.ops.clearQueue')}</span>
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {(matchmakingQuery.data?.entries ?? []).map((entry) => (
            <div
              key={entry.session_key}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-foreground">{entry.session_key}</span>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {entry.game_slug}/{entry.mode_id}
                </Badge>
              </div>
              <span className="font-mono text-muted-foreground">{entry.waiting_secs}s</span>
            </div>
          ))}
          {!matchmakingQuery.isLoading && (matchmakingQuery.data?.entries.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground">{t('admin.ops.queueEmpty')}</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
