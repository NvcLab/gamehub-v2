import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeft,
  Award,
  Ban,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  Flag,
  Gamepad2,
  Gift,
  LogIn,
  Megaphone,
  MessageSquareOff,
  Palette,
  ScrollText,
  Search,
  Send,
  Server,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { HealthCard } from '@/features/home/health-card';
import { WasmSmokeCard } from '@/features/home/wasm-smoke-card';
import { type ReplayTarget, ReplayViewerModal } from '@/features/replays/replay-viewer-modal';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import { AdminAchievementsTab } from './admin-achievements-tab';
import { AdminAnalyticsTab } from './admin-analytics-tab';
import {
  type AdminUserRow,
  createAdminAnnouncement,
  deleteAdminAnnouncement,
  fetchAdminAnnouncements,
  fetchAdminAuditLogs,
  fetchAdminGames,
  fetchAdminOverview,
  fetchAdminUsers,
  fetchFlaggedRuns,
  patchAdminAnnouncement,
  patchAdminGame,
  patchAdminUserProgression,
  patchAdminUserRole,
  patchAdminUserSanctions,
  reviewFlaggedRun,
  sendAdminNotification,
} from './admin-api';
import { AdminCosmeticsTab } from './admin-cosmetics-tab';
import { AdminLevelsTab } from './admin-levels-tab';
import { AdminOpsTab } from './admin-ops-tab';
import { AdminPromoTab } from './admin-promo-tab';
import { AdminReportsTab } from './admin-reports-tab';
import { AdminRoomsCard } from './admin-rooms-card';
import { AdminSettingsTab } from './admin-settings-tab';
import { AdminUserDetailsPanel } from './admin-user-details-panel';

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'levels'
  | 'cosmetics'
  | 'achievements'
  | 'ops'
  | 'settings'
  | 'users'
  | 'promos'
  | 'reports'
  | 'anticheat'
  | 'games'
  | 'announcements'
  | 'audit'
  | 'system';

type BanDurationOption = '24h' | '7d' | '30d' | 'permanent';

const XP_MULTIPLIER_OPTIONS = [0.5, 1, 1.5, 2, 3] as const;

function computeBannedUntil(duration: BanDurationOption): string | null {
  const now = Date.now();
  if (duration === '24h') {
    return new Date(now + 24 * 60 * 60 * 1000).toISOString();
  }
  if (duration === '7d') {
    return new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (duration === '30d') {
    return new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  return null;
}

export function AdminPage() {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const authUser = useAuthStore((state) => state.user);
  const authMode = useAuthStore((state) => state.mode);
  const authStatus = useAuthStore((state) => state.status);
  const login = useAuthStore((state) => state.login);
  const serverProfile = useAuthStore((state) => state.serverProfile);
  const effectiveRole = serverProfile?.role ?? authUser?.role ?? 'user';
  const isStaff = effectiveRole === 'admin' || effectiveRole === 'moderator';
  const isAdmin = effectiveRole === 'admin';

  const [tab, setTab] = useState<AdminTab>('overview');
  const [userSearch, setUserSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [banDurationByUser, setBanDurationByUser] = useState<Record<string, BanDurationOption>>({});
  const [banReasonByUser, setBanReasonByUser] = useState<Record<string, string>>({});
  const [editingProgressionUserId, setEditingProgressionUserId] = useState<string | null>(null);
  const [expandedDetailsUserId, setExpandedDetailsUserId] = useState<string | null>(null);
  const [progDraft, setProgDraft] = useState({ xp: '0', level: '1', freezes: '0' });
  const [replayTarget, setReplayTarget] = useState<ReplayTarget | null>(null);
  const [sortOrderDraft, setSortOrderDraft] = useState<Record<string, string>>({});
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annKind, setAnnKind] = useState<'info' | 'warning' | 'event' | 'maintenance'>('info');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastSentCount, setBroadcastSentCount] = useState<number | null>(null);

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
    queryKey: ['admin', 'audit-logs', auditActionFilter, auditSearch],
    queryFn: ({ signal }) =>
      fetchAdminAuditLogs(
        {
          action: auditActionFilter || undefined,
          q: auditSearch || undefined,
        },
        signal,
      ),
    enabled: isStaff && tab === 'audit',
    retry: false,
  });

  const sanctionMutation = useMutation({
    mutationFn: (vars: {
      readonly userId: string;
      readonly is_banned?: boolean;
      readonly leaderboard_banned?: boolean;
      readonly banned_until?: string | null;
      readonly chat_muted_until?: string | null;
      readonly reason?: string;
    }) =>
      patchAdminUserSanctions(vars.userId, {
        is_banned: vars.is_banned,
        leaderboard_banned: vars.leaderboard_banned,
        banned_until: vars.banned_until,
        chat_muted_until: vars.chat_muted_until,
        reason: vars.reason,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const roleMutation = useMutation({
    mutationFn: (vars: {
      readonly userId: string;
      readonly role: 'user' | 'moderator' | 'admin';
    }) => patchAdminUserRole(vars.userId, vars.role),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const progressionMutation = useMutation({
    mutationFn: (vars: {
      readonly userId: string;
      readonly xp: number;
      readonly level: number;
      readonly streak_freezes_left: number;
    }) =>
      patchAdminUserProgression(vars.userId, {
        xp: vars.xp,
        level: vars.level,
        streak_freezes_left: vars.streak_freezes_left,
      }),
    onSuccess: () => {
      setEditingProgressionUserId(null);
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
      readonly sort_order?: number;
      readonly xp_multiplier?: number;
    }) =>
      patchAdminGame(vars.slug, {
        is_enabled: vars.is_enabled,
        is_featured: vars.is_featured,
        sort_order: vars.sort_order,
        xp_multiplier: vars.xp_multiplier,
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
      void queryClient.invalidateQueries({ queryKey: ['platform', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const toggleAnnouncementMutation = useMutation({
    mutationFn: (vars: { readonly id: string; readonly is_active: boolean }) =>
      patchAdminAnnouncement(vars.id, { is_active: vars.is_active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const deleteAnnouncementMutation = useMutation({
    mutationFn: (id: string) => deleteAdminAnnouncement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'announcements'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const broadcastNotificationMutation = useMutation({
    mutationFn: () =>
      sendAdminNotification({
        target_user_id: null,
        title: broadcastTitle.trim(),
        body: broadcastBody.trim(),
      }),
    onSuccess: (res) => {
      setBroadcastTitle('');
      setBroadcastBody('');
      setBroadcastSentCount(res.sent_count);
      setTimeout(() => setBroadcastSentCount(null), 4000);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const openProgressionEditor = (u: AdminUserRow) => {
    if (editingProgressionUserId === u.id) {
      setEditingProgressionUserId(null);
      return;
    }
    setEditingProgressionUserId(u.id);
    setProgDraft({
      xp: String(u.xp),
      level: String(u.level),
      freezes: String(u.streak_freezes_left ?? 0),
    });
  };

  if (authStatus === 'initializing' || authStatus === 'authenticating') {
    return (
      <Card className="mx-auto max-w-lg border-border bg-surface">
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          {locale === 'ru' ? 'Загрузка панели управления...' : 'Loading admin panel...'}
        </CardContent>
      </Card>
    );
  }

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
    { id: 'analytics', label: t('admin.tabs.analytics'), icon: BarChart3 },
    { id: 'levels', label: t('admin.tabs.levels'), icon: Award },
    { id: 'cosmetics', label: t('admin.tabs.cosmetics'), icon: Palette },
    { id: 'achievements', label: t('admin.tabs.achievements'), icon: Trophy },
    { id: 'ops', label: t('admin.tabs.ops'), icon: Wrench },
    { id: 'settings', label: t('admin.tabs.settings'), icon: SlidersHorizontal },
    { id: 'users', label: t('admin.tabs.users'), icon: Users },
    { id: 'promos', label: t('admin.tabs.promos'), icon: Gift },
    { id: 'reports', label: t('admin.tabs.reports'), icon: Flag },
    { id: 'anticheat', label: t('admin.tabs.anticheat'), icon: ShieldAlert },
    { id: 'games', label: t('admin.tabs.games'), icon: Gamepad2 },
    { id: 'announcements', label: t('admin.tabs.announcements'), icon: Megaphone },
    { id: 'audit', label: t('admin.tabs.audit'), icon: ScrollText },
    { id: 'system', label: t('admin.tabs.system'), icon: Server },
  ];

  const dateLocale = locale === 'ru' ? 'ru-RU' : 'en-US';
  const releaseVersion = overviewQuery.data?.version;
  const releaseSha = overviewQuery.data?.git_sha;
  const releaseBuiltAt = overviewQuery.data?.built_at ?? overviewQuery.data?.started_at;
  const formattedBuiltAt = releaseBuiltAt
    ? new Date(releaseBuiltAt).toLocaleString(dateLocale, {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="space-y-5" data-testid="admin-page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Shield className="size-5 text-primary" aria-hidden="true" />
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {t('admin.title')}
            </h1>
            <Badge variant="outline" className="font-mono text-[11px] uppercase">
              {effectiveRole}
            </Badge>
            {releaseVersion ? (
              <Badge
                variant="secondary"
                data-testid="admin-release-badge"
                className="font-mono text-[11px] tabular-nums"
              >
                v{releaseVersion}
                {releaseSha ? ` (${releaseSha})` : ''}
                {formattedBuiltAt
                  ? ` · ${t('admin.release.updatedAt', { date: formattedBuiltAt })}`
                  : ''}
              </Badge>
            ) : null}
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

      {tab === 'settings' ? <AdminSettingsTab isAdmin={isAdmin} /> : null}

      {tab === 'promos' ? <AdminPromoTab isAdmin={isAdmin} /> : null}

      {tab === 'reports' ? <AdminReportsTab /> : null}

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
          <CardContent className="space-y-2.5">
            {(usersQuery.data?.users ?? []).map((u) => {
              const isSelf = u.id === authUser?.id;
              const banDuration = banDurationByUser[u.id] ?? '24h';
              const banReason = banReasonByUser[u.id] ?? '';
              const isEditingProg = editingProgressionUserId === u.id;
              const isExpandedDetails = expandedDetailsUserId === u.id;
              const isChatMuted = Boolean(
                u.chat_muted_until && Date.parse(u.chat_muted_until) > Date.now(),
              );
              return (
                <div
                  key={u.id}
                  className="space-y-2 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{u.display_name}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          @{u.username}
                        </span>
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
                        {isChatMuted ? (
                          <Badge variant="secondary" className="text-[10px]">
                            {t('admin.users.chatMuted')}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="font-mono text-xs text-muted-foreground">
                        Lv. {u.level} · {u.xp.toLocaleString()} XP
                        {typeof u.streak_freezes_left === 'number'
                          ? ` · ${u.streak_freezes_left} ${t('admin.users.freezesLabel')}`
                          : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setExpandedDetailsUserId((prev) => (prev === u.id ? null : u.id))
                        }
                      >
                        {isExpandedDetails ? (
                          <ChevronUp className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{t('admin.users.details')}</span>
                      </Button>

                      {isAdmin ? (
                        <>
                          {!isSelf ? (
                            <select
                              aria-label={`${t('admin.users.roleLabel')} ${u.username}`}
                              value={u.role}
                              disabled={roleMutation.isPending}
                              onChange={(e) =>
                                roleMutation.mutate({
                                  userId: u.id,
                                  role: e.target.value as 'user' | 'moderator' | 'admin',
                                })
                              }
                              className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-xs text-foreground"
                            >
                              <option value="user">user</option>
                              <option value="moderator">moderator</option>
                              <option value="admin">admin</option>
                            </select>
                          ) : null}

                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openProgressionEditor(u)}
                          >
                            <Sparkles className="size-3.5" aria-hidden="true" />
                            <span>{t('admin.users.editProgression')}</span>
                          </Button>

                          {!isSelf ? (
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
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>

                  {isAdmin && !isSelf ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                      {!u.is_banned ? (
                        <>
                          <select
                            value={banDuration}
                            onChange={(e) =>
                              setBanDurationByUser((prev) => ({
                                ...prev,
                                [u.id]: e.target.value as BanDurationOption,
                              }))
                            }
                            className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                          >
                            <option value="24h">{t('admin.users.banDuration24h')}</option>
                            <option value="7d">{t('admin.users.banDuration7d')}</option>
                            <option value="30d">{t('admin.users.banDuration30d')}</option>
                            <option value="permanent">
                              {t('admin.users.banDurationPermanent')}
                            </option>
                          </select>
                          <Input
                            value={banReason}
                            onChange={(e) =>
                              setBanReasonByUser((prev) => ({ ...prev, [u.id]: e.target.value }))
                            }
                            placeholder={t('admin.users.banReasonPlaceholder')}
                            className="h-8 w-44 text-xs sm:w-56"
                          />
                        </>
                      ) : null}
                      <Button
                        variant={u.is_banned ? 'outline' : 'destructive'}
                        size="sm"
                        disabled={sanctionMutation.isPending}
                        onClick={() =>
                          sanctionMutation.mutate({
                            userId: u.id,
                            is_banned: !u.is_banned,
                            banned_until: u.is_banned ? null : computeBannedUntil(banDuration),
                            reason: banReason.trim() || undefined,
                          })
                        }
                      >
                        <Ban className="size-3.5" aria-hidden="true" />
                        <span>{u.is_banned ? t('admin.users.unban') : t('admin.users.ban')}</span>
                      </Button>

                      <div className="ml-auto flex flex-wrap items-center gap-1">
                        <MessageSquareOff
                          className="size-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        {isChatMuted ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={sanctionMutation.isPending}
                            onClick={() =>
                              sanctionMutation.mutate({
                                userId: u.id,
                                chat_muted_until: null,
                              })
                            }
                          >
                            {t('admin.users.unmuteChat')}
                          </Button>
                        ) : (
                          (
                            [
                              ['1h', 1 * 60 * 60 * 1000],
                              ['24h', 24 * 60 * 60 * 1000],
                              ['7d', 7 * 24 * 60 * 60 * 1000],
                            ] as const
                          ).map(([label, ms]) => (
                            <Button
                              key={label}
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 font-mono text-[11px]"
                              disabled={sanctionMutation.isPending}
                              onClick={() =>
                                sanctionMutation.mutate({
                                  userId: u.id,
                                  chat_muted_until: new Date(Date.now() + ms).toISOString(),
                                })
                              }
                            >
                              {t('admin.users.muteChatPrefix')} {label}
                            </Button>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {isExpandedDetails ? (
                    <AdminUserDetailsPanel userId={u.id} isAdmin={isAdmin} />
                  ) : null}

                  {isAdmin && isEditingProg ? (
                    <div className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-2">
                      <div className="space-y-1">
                        <span className="block text-[11px] text-muted-foreground">XP</span>
                        <Input
                          type="number"
                          min={0}
                          value={progDraft.xp}
                          onChange={(e) =>
                            setProgDraft((prev) => ({ ...prev, xp: e.target.value }))
                          }
                          className="h-8 w-28 font-mono text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] text-muted-foreground">Lv</span>
                        <Input
                          type="number"
                          min={1}
                          value={progDraft.level}
                          onChange={(e) =>
                            setProgDraft((prev) => ({ ...prev, level: e.target.value }))
                          }
                          className="h-8 w-20 font-mono text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] text-muted-foreground">
                          {t('admin.users.freezesLabel')}
                        </span>
                        <Input
                          type="number"
                          min={0}
                          max={99}
                          value={progDraft.freezes}
                          onChange={(e) =>
                            setProgDraft((prev) => ({ ...prev, freezes: e.target.value }))
                          }
                          className="h-8 w-20 font-mono text-xs"
                        />
                      </div>
                      <Button
                        size="sm"
                        disabled={progressionMutation.isPending}
                        onClick={() =>
                          progressionMutation.mutate({
                            userId: u.id,
                            xp: Math.max(0, Number.parseInt(progDraft.xp, 10) || 0),
                            level: Math.max(1, Number.parseInt(progDraft.level, 10) || 1),
                            streak_freezes_left: Math.max(
                              0,
                              Math.min(99, Number.parseInt(progDraft.freezes, 10) || 0),
                            ),
                          })
                        }
                      >
                        {t('admin.users.saveProgression')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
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
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid={`admin-watch-replay-${run.id}`}
                    onClick={() =>
                      setReplayTarget({
                        runId: run.id,
                        gameSlug: run.game_slug,
                        modeId: run.mode_id,
                        playerName: run.username,
                        username: run.username,
                        scoreLabel: run.score.toLocaleString(),
                      })
                    }
                  >
                    <Film className="size-3.5" aria-hidden="true" />
                    <span>{t('admin.anticheat.watchReplay')}</span>
                  </Button>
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
            {(gamesQuery.data?.games ?? []).map((game) => {
              const currentOrder = sortOrderDraft[game.slug] ?? String(game.sort_order);
              const currentMultiplier = game.xp_multiplier ?? 1;
              return (
                <div
                  key={game.slug}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-foreground">{game.slug}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      v{game.version}
                    </Badge>
                    <Badge variant="secondary" className="text-[10px]">
                      {game.category}
                    </Badge>
                    {game.updated_at ? (
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {new Date(game.updated_at).toLocaleString(dateLocale, {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    ) : null}
                  </div>
                  {isAdmin ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <label htmlFor={`admin-game-order-${game.slug}`}>
                          {t('admin.games.sortOrder')}
                        </label>
                        <Input
                          id={`admin-game-order-${game.slug}`}
                          type="number"
                          value={currentOrder}
                          onChange={(e) =>
                            setSortOrderDraft((prev) => ({
                              ...prev,
                              [game.slug]: e.target.value,
                            }))
                          }
                          onBlur={() => {
                            const parsed = Number.parseInt(currentOrder, 10);
                            if (Number.isFinite(parsed) && parsed !== game.sort_order) {
                              gameMutation.mutate({ slug: game.slug, sort_order: parsed });
                            }
                          }}
                          className="h-8 w-16 font-mono text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <label htmlFor={`admin-game-xp-${game.slug}`}>
                          {t('admin.games.xpMultiplier')}
                        </label>
                        <select
                          id={`admin-game-xp-${game.slug}`}
                          aria-label={`${t('admin.games.xpMultiplier')} ${game.slug}`}
                          value={String(currentMultiplier)}
                          disabled={gameMutation.isPending}
                          onChange={(e) => {
                            const val = Number.parseFloat(e.target.value);
                            if (Number.isFinite(val)) {
                              gameMutation.mutate({ slug: game.slug, xp_multiplier: val });
                            }
                          }}
                          className="h-8 rounded-md border border-border bg-surface px-2 font-mono text-xs text-foreground"
                        >
                          {XP_MULTIPLIER_OPTIONS.map((m) => (
                            <option key={m} value={String(m)}>
                              {m}x
                            </option>
                          ))}
                        </select>
                      </div>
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
              );
            })}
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

          {isAdmin ? (
            <Card className="border-border bg-surface">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Bell className="size-4 text-primary" aria-hidden="true" />
                  <span>{t('admin.notifications.broadcastTitle')}</span>
                </CardTitle>
                <CardDescription>{t('admin.notifications.broadcastDescription')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                <Input
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  placeholder={t('admin.notifications.titlePlaceholder')}
                  className="h-9 text-sm"
                />
                <Input
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  placeholder={t('admin.notifications.bodyPlaceholder')}
                  className="h-9 text-sm"
                />
                <div className="flex items-center gap-3">
                  <Button
                    size="sm"
                    disabled={
                      broadcastNotificationMutation.isPending ||
                      !broadcastTitle.trim() ||
                      !broadcastBody.trim()
                    }
                    onClick={() => broadcastNotificationMutation.mutate()}
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    <span>{t('admin.notifications.sendBroadcast')}</span>
                  </Button>
                  {broadcastSentCount !== null ? (
                    <span className="text-xs text-emerald-500">
                      {t('admin.notifications.broadcastSent', { count: broadcastSentCount })}
                    </span>
                  ) : null}
                </div>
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{ann.title}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {ann.kind}
                      </Badge>
                      {!ann.is_active ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {t('admin.announcements.inactive')}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">{ann.body}</p>
                  </div>
                  {isAdmin ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={toggleAnnouncementMutation.isPending}
                        onClick={() =>
                          toggleAnnouncementMutation.mutate({
                            id: ann.id,
                            is_active: !ann.is_active,
                          })
                        }
                      >
                        {ann.is_active
                          ? t('admin.announcements.deactivate')
                          : t('admin.announcements.activate')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={deleteAnnouncementMutation.isPending}
                        onClick={() => deleteAnnouncementMutation.mutate(ann.id)}
                        aria-label={t('admin.announcements.deleteAria')}
                      >
                        <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                      </Button>
                    </div>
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

      {tab === 'analytics' ? <AdminAnalyticsTab /> : null}

      {tab === 'levels' ? <AdminLevelsTab isAdmin={isAdmin} /> : null}

      {tab === 'cosmetics' ? <AdminCosmeticsTab isAdmin={isAdmin} /> : null}

      {tab === 'achievements' ? <AdminAchievementsTab isAdmin={isAdmin} /> : null}

      {tab === 'ops' ? <AdminOpsTab isAdmin={isAdmin} /> : null}

      {tab === 'audit' ? (
        <Card className="border-border bg-surface">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">{t('admin.tabs.audit')}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                placeholder={t('admin.audit.actionPlaceholder')}
                className="h-8 w-44 font-mono text-xs"
              />
              <Input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder={t('admin.audit.searchPlaceholder')}
                className="h-8 w-52 text-xs"
              />
            </div>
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
        <div className="space-y-4">
          {releaseVersion ? (
            <Card className="border-border bg-surface" data-testid="admin-system-release-card">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{t('admin.release.title')}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2">
                  <p className="text-muted-foreground">{t('admin.release.versionLabel')}</p>
                  <p className="mt-1 font-mono font-semibold text-foreground">
                    v{releaseVersion}
                    {releaseSha ? ` (${releaseSha})` : ''}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2">
                  <p className="text-muted-foreground">{t('admin.release.builtAtLabel')}</p>
                  <p className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                    {releaseBuiltAt ? new Date(releaseBuiltAt).toLocaleString(dateLocale) : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-canvas/60 px-3 py-2">
                  <p className="text-muted-foreground">{t('admin.release.startedAtLabel')}</p>
                  <p className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                    {overviewQuery.data?.started_at
                      ? new Date(overviewQuery.data.started_at).toLocaleString(dateLocale)
                      : '—'}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}
          <AdminRoomsCard />
          <section
            data-testid="admin-system-diagnostics"
            className="grid grid-cols-1 gap-4 lg:grid-cols-2"
          >
            <HealthCard badgeTestId="health-card-status" />
            <WasmSmokeCard />
          </section>
        </div>
      ) : null}

      <ReplayViewerModal
        open={Boolean(replayTarget)}
        target={replayTarget}
        onClose={() => setReplayTarget(null)}
      />
    </div>
  );
}
