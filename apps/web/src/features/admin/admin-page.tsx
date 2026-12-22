import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Gamepad2,
  LogIn,
  Megaphone,
  ScrollText,
  Search,
  Server,
  Shield,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { HealthCard } from '@/features/home/health-card';
import { WasmSmokeCard } from '@/features/home/wasm-smoke-card';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import {
  createAdminAnnouncement,
  deleteAdminAnnouncement,
  fetchAdminAnnouncements,
  fetchAdminAuditLogs,
  fetchAdminGames,
  fetchAdminOverview,
  fetchAdminUsers,
  fetchFlaggedRuns,
  patchAdminGame,
  patchAdminUserSanctions,
  reviewFlaggedRun,
} from './admin-api';

type AdminTab = 'overview' | 'users' | 'anticheat' | 'games' | 'announcements' | 'audit' | 'system';

export function AdminPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const authUser = useAuthStore((state) => state.user);
  const authMode = useAuthStore((state) => state.mode);
  const login = useAuthStore((state) => state.login);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const effectiveRole = serverProfile?.role ?? authUser?.role ?? 'user';
  const isStaff = effectiveRole === 'admin' || effectiveRole === 'moderator';
  const isAdmin = effectiveRole === 'admin';

  const [tab, setTab] = useState<AdminTab>('overview');
  const [userSearch, setUserSearch] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annKind, setAnnKind] = useState<'info' | 'warning' | 'event' | 'maintenance'>('info');

  const overviewQuery = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: ({ signal }) => fetchAdminOverview(signal),
    enabled: isStaff,
    retry: false,
  });

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', userSearch],
    queryFn: ({ signal }) => fetchAdminUsers(userSearch, signal),
    enabled: isStaff && tab === 'users',
    retry: false,
  });

  const flaggedQuery = useQuery({
    queryKey: ['admin', 'flagged-runs'],
    queryFn: ({ signal }) => fetchFlaggedRuns(signal),
    enabled: isStaff && tab === 'anticheat',
    retry: false,
  });

  const gamesQuery = useQuery({
    queryKey: ['admin', 'games'],
    queryFn: ({ signal }) => fetchAdminGames(signal),
    enabled: isStaff && tab === 'games',
    retry: false,
  });

  const announcementsQuery = useQuery({
    queryKey: ['admin', 'announcements'],
    queryFn: ({ signal }) => fetchAdminAnnouncements(signal),
    enabled: isStaff && tab === 'announcements',
    retry: false,
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs'],
    queryFn: ({ signal }) => fetchAdminAuditLogs(signal),
    enabled: isStaff && tab === 'audit',
    retry: false,
  });

  const sanctionMutation = useMutation({
    mutationFn: (vars: {
      readonly userId: string;
      readonly is_banned?: boolean;
      readonly leaderboard_banned?: boolean;
    }) =>
      patchAdminUserSanctions(vars.userId, {
        is_banned: vars.is_banned,
        leaderboard_banned: vars.leaderboard_banned,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (vars: { readonly runId: string; readonly decision: 'verified' | 'rejected' }) =>
      reviewFlaggedRun(vars.runId, vars.decision),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'flagged-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const gameMutation = useMutation({
    mutationFn: (vars: {
      readonly slug: string;
      readonly is_enabled?: boolean;
      readonly is_featured?: boolean;
    }) =>
      patchAdminGame(vars.slug, {
        is_enabled: vars.is_enabled,
        is_featured: vars.is_featured,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'games'] });
      void queryClient.invalidateQueries({ queryKey: ['games', 'catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const createAnnouncementMutation = useMutation({
    mutationFn: () =>
      createAdminAnnouncement({
        title: annTitle.trim(),
        body: annBody.trim(),
        kind: annKind,
      }),
    onSuccess: () => {
      setAnnTitle('');
      setAnnBody('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const deleteAnnouncementMutation = useMutation({
    mutationFn: (id: string) => deleteAdminAnnouncement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  if (!isStaff) {
    return (
      <Card data-testid="admin-forbidden" className="mx-auto max-w-lg border-border bg-surface">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-5 text-destructive" aria-hidden="true" />
            <span>{t('admin.forbiddenTitle')}</span>
          </CardTitle>
          <CardDescription>{t('admin.forbiddenDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          {authMode === 'guest' ? (
            <Button size="sm" onClick={() => void login('/admin')}>
              <LogIn className="size-4" aria-hidden="true" />
              <span>{t('auth.signIn')}</span>
            </Button>
          ) : null}
          <Button variant="outline" size="sm" asChild>
            <a href="/">
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>{t('nav.games')}</span>
            </a>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const tabs: ReadonlyArray<{
    readonly id: AdminTab;
    readonly label: string;
    readonly icon: typeof Activity;
  }> = [
    { id: 'overview', label: t('admin.tabs.overview'), icon: Activity },
    { id: 'users', label: t('admin.tabs.users'), icon: Users },
    { id: 'anticheat', label: t('admin.tabs.anticheat'), icon: ShieldAlert },
    { id: 'games', label: t('admin.tabs.games'), icon: Gamepad2 },
    { id: 'announcements', label: t('admin.tabs.announcements'), icon: Megaphone },
    { id: 'audit', label: t('admin.tabs.audit'), icon: ScrollText },
    { id: 'system', label: t('admin.tabs.system'), icon: Server },
  ];

  return (
    <div className="space-y-5" data-testid="admin-page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Shield className="size-5 text-primary" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {t('admin.title')}
            </h1>
            <Badge variant="outline" className="font-mono text-[11px] uppercase">
              {effectiveRole}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">{t('admin.subtitle')}</p>
        </div>
      </header>

      <div
        role="tablist"
        aria-label={t('admin.title')}
        className="flex gap-1.5 overflow-x-auto pb-1"
      >
        {tabs.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`admin-tab-${id}`}
              onClick={() => setTab(id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                active
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'border-border bg-surface text-muted-foreground hover:bg-elevated hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'overview' ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="admin-overview">
          {[
            { label: t('admin.metrics.users'), value: overviewQuery.data?.total_users ?? 0 },
            { label: t('admin.metrics.totalRuns'), value: overviewQuery.data?.total_runs ?? 0 },
            {
              label: t('admin.metrics.verifiedRuns'),
              value: overviewQuery.data?.verified_runs ?? 0,
            },
            { label: t('admin.metrics.flaggedRuns'), value: overviewQuery.data?.flagged_runs ?? 0 },
            {
              label: t('admin.metrics.enabledGames'),
              value: overviewQuery.data?.enabled_games ?? 0,
            },
            {
              label: t('admin.metrics.announcements'),
              value: overviewQuery.data?.active_announcements ?? 0,
            },
          ].map((metric) => (
            <Card key={metric.label} className="border-border bg-surface">
              <CardHeader className="pb-2">
                <CardDescription className="text-xs">{metric.label}</CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {overviewQuery.isLoading ? '—' : metric.value.toLocaleString()}
                </CardTitle>
              </CardHeader>
            </Card>
          ))}
        </section>
      ) : null}

      {tab === 'users' ? (
        <Card className="border-border bg-surface">
          <CardHeader className="space-y-3">
            <CardTitle className="text-base">{t('admin.tabs.users')}</CardTitle>
            <div className="relative max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={t('admin.users.searchPlaceholder')}
                className="h-9 pl-9 text-sm"
              />
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {(usersQuery.data?.users ?? []).map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{u.display_name}</span>
                    <span className="font-mono text-xs text-muted-foreground">@{u.username}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {u.role}
                    </Badge>
                    {u.is_banned ? (
                      <Badge variant="destructive" className="text-[10px]">
                        {t('admin.users.banned')}
                      </Badge>
                    ) : null}
                    {u.leaderboard_banned ? (
                      <Badge variant="secondary" className="text-[10px]">
                        {t('admin.users.lbBanned')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    Lv. {u.level} · {u.xp.toLocaleString()} XP
                  </p>
                </div>
                {isAdmin && u.id !== authUser?.id ? (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={sanctionMutation.isPending}
                      onClick={() =>
                        sanctionMutation.mutate({
                          userId: u.id,
                          leaderboard_banned: !u.leaderboard_banned,
                        })
                      }
                    >
                      {u.leaderboard_banned
                        ? t('admin.users.unbanLeaderboard')
                        : t('admin.users.banLeaderboard')}
                    </Button>
                    <Button
                      variant={u.is_banned ? 'outline' : 'destructive'}
                      size="sm"
                      disabled={sanctionMutation.isPending}
                      onClick={() =>
                        sanctionMutation.mutate({
                          userId: u.id,
                          is_banned: !u.is_banned,
                        })
                      }
                    >
                      <Ban className="size-3.5" aria-hidden="true" />
                      <span>{u.is_banned ? t('admin.users.unban') : t('admin.users.ban')}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
            {!usersQuery.isLoading && (usersQuery.data?.users.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t('admin.empty')}</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {tab === 'anticheat' ? (
        <Card className="border-border bg-surface">
          <CardHeader>
            <CardTitle className="text-base">{t('admin.tabs.anticheat')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(flaggedQuery.data?.runs ?? []).map((run) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">
                      {run.game_slug} / {run.mode_id}
                    </span>
                    <span className="text-xs text-muted-foreground">@{run.username}</span>
                    <Badge variant="outline" className="font-mono text-xs tabular-nums">
                      {run.score.toLocaleString()}
                    </Badge>
                  </div>
                  <p className="font-mono text-xs text-muted-foreground">
                    {run.anticheat_reason ?? 'flagged'} · {(run.duration_ms / 1000).toFixed(1)}s
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={reviewMutation.isPending}
                    onClick={() => reviewMutation.mutate({ runId: run.id, decision: 'verified' })}
                  >
                    <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
                    <span>{t('admin.anticheat.approve')}</span>
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={reviewMutation.isPending}
                    onClick={() => reviewMutation.mutate({ runId: run.id, decision: 'rejected' })}
                  >
                    <XCircle className="size-3.5" aria-hidden="true" />
                    <span>{t('admin.anticheat.reject')}</span>
                  </Button>
                </div>
              </div>
            ))}
            {!flaggedQuery.isLoading && (flaggedQuery.data?.runs.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t('admin.anticheat.empty')}</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {tab === 'games' ? (
        <Card className="border-border bg-surface">
          <CardHeader>
            <CardTitle className="text-base">{t('admin.tabs.games')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(gamesQuery.data?.games ?? []).map((game) => (
              <div
                key={game.slug}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-foreground">{game.slug}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    v{game.version}
                  </Badge>
                  <Badge variant="secondary" className="text-[10px]">
                    {game.category}
                  </Badge>
                </div>
                {isAdmin ? (
                  <div className="flex items-center gap-2">
                    <Button
                      variant={game.is_featured ? 'default' : 'outline'}
                      size="sm"
                      disabled={gameMutation.isPending}
                      onClick={() =>
                        gameMutation.mutate({ slug: game.slug, is_featured: !game.is_featured })
                      }
                    >
                      {game.is_featured ? t('admin.games.featured') : t('admin.games.feature')}
                    </Button>
                    <Button
                      variant={game.is_enabled ? 'outline' : 'destructive'}
                      size="sm"
                      disabled={gameMutation.isPending}
                      onClick={() =>
                        gameMutation.mutate({ slug: game.slug, is_enabled: !game.is_enabled })
                      }
                    >
                      {game.is_enabled ? t('admin.games.disable') : t('admin.games.enable')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === 'announcements' ? (
        <div className="space-y-4">
          {isAdmin ? (
            <Card className="border-border bg-surface">
              <CardHeader>
                <CardTitle className="text-base">{t('admin.announcements.createTitle')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder={t('admin.announcements.titlePlaceholder')}
                    className="h-9 text-sm"
                  />
                  <select
                    value={annKind}
                    onChange={(e) =>
                      setAnnKind(e.target.value as 'info' | 'warning' | 'event' | 'maintenance')
                    }
                    className="h-9 rounded-lg border border-border bg-canvas px-3 text-xs text-foreground"
                  >
                    <option value="info">info</option>
                    <option value="event">event</option>
                    <option value="warning">warning</option>
                    <option value="maintenance">maintenance</option>
                  </select>
                </div>
                <Input
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder={t('admin.announcements.bodyPlaceholder')}
                  className="h-9 text-sm"
                />
                <Button
                  size="sm"
                  disabled={
                    createAnnouncementMutation.isPending || !annTitle.trim() || !annBody.trim()
                  }
                  onClick={() => createAnnouncementMutation.mutate()}
                >
                  {t('admin.announcements.publish')}
                </Button>
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-border bg-surface">
            <CardContent className="space-y-2 pt-5">
              {(announcementsQuery.data?.announcements ?? []).map((ann) => (
                <div
                  key={ann.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{ann.title}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {ann.kind}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{ann.body}</p>
                  </div>
                  {isAdmin ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={deleteAnnouncementMutation.isPending}
                      onClick={() => deleteAnnouncementMutation.mutate(ann.id)}
                      aria-label={t('admin.announcements.deleteAria')}
                    >
                      <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              ))}
              {!announcementsQuery.isLoading &&
              (announcementsQuery.data?.announcements.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">{t('admin.empty')}</p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'audit' ? (
        <Card className="border-border bg-surface">
          <CardHeader>
            <CardTitle className="text-base">{t('admin.tabs.audit')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(auditQuery.data?.logs ?? []).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {entry.action}
                  </Badge>
                  <span className="font-mono text-foreground">
                    {entry.target_type}:{entry.target_id}
                  </span>
                  <span className="text-muted-foreground">by @{entry.actor_username}</span>
                </div>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {new Date(entry.created_at).toLocaleString()}
                </span>
              </div>
            ))}
            {!auditQuery.isLoading && (auditQuery.data?.logs.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">{t('admin.empty')}</p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {tab === 'system' ? (
        <section
          data-testid="admin-system-diagnostics"
          className="grid grid-cols-1 gap-4 lg:grid-cols-2"
        >
          <HealthCard badgeTestId="health-card-status" />
          <WasmSmokeCard />
        </section>
      ) : null}
    </div>
  );
}
