import { useQuery } from '@tanstack/react-query';
import { BarChart3, Flame, Monitor, Smartphone, Users } from 'lucide-react';
import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/stores/locale-store';
import { fetchAdminAnalytics } from './admin-api';

const PERIOD_OPTIONS = [7, 14, 30] as const;

export function AdminAnalyticsTab() {
  const { t } = useI18n();
  const [days, setDays] = useState<(typeof PERIOD_OPTIONS)[number]>(14);

  const analyticsQuery = useQuery({
    queryKey: ['admin', 'analytics', days],
    queryFn: ({ signal }) => fetchAdminAnalytics(days, signal),
    retry: false,
  });

  const data = analyticsQuery.data;
  const retention = data?.retention;
  const totalDeviceRuns = (data?.by_device ?? []).reduce((sum, row) => sum + row.runs, 0);

  return (
    <div className="space-y-4" data-testid="admin-analytics-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">{t('admin.analytics.title')}</h2>
        </div>
        <div className="flex items-center gap-1.5">
          {PERIOD_OPTIONS.map((period) => (
            <Button
              key={period}
              size="sm"
              variant={days === period ? 'default' : 'outline'}
              onClick={() => setDays(period)}
            >
              {period}d
            </Button>
          ))}
        </div>
      </div>

      {/* Retention KPIs */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="border-border bg-surface">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5 text-xs">
              <Users className="size-3.5 text-primary" aria-hidden="true" />
              <span>{t('admin.analytics.totalUsers')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {retention ? retention.total_users.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-surface">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">{t('admin.analytics.active7d')}</CardDescription>
            <CardTitle className="font-mono text-2xl text-emerald-500">
              {retention ? retention.active_7d.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-surface">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1 text-xs">
              <Flame className="size-3.5 text-amber-500" aria-hidden="true" />
              <span>{t('admin.analytics.streak3')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {retention ? retention.streak_3_plus.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-surface">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1 text-xs">
              <Flame className="size-3.5 text-orange-500" aria-hidden="true" />
              <span>{t('admin.analytics.streak7')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {retention ? retention.streak_7_plus.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card className="border-border bg-surface">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1 text-xs">
              <Flame className="size-3.5 text-rose-500" aria-hidden="true" />
              <span>{t('admin.analytics.streak30')}</span>
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {retention ? retention.streak_30_plus.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
      </section>

      {/* Daily Activity AreaChart */}
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.analytics.dailyActivityTitle')}</CardTitle>
          <CardDescription>{t('admin.analytics.dailyActivityDesc')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={[...(data?.daily_activity ?? [])]}
                margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.12} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(value: string) => value.slice(5)}
                />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--color-surface, #18181b)',
                    borderColor: 'var(--color-border, #27272a)',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="runs"
                  name={t('admin.analytics.seriesRuns')}
                  stroke="#6366f1"
                  fill="#6366f1"
                  fillOpacity={0.22}
                />
                <Area
                  type="monotone"
                  dataKey="unique_players"
                  name={t('admin.analytics.seriesPlayers')}
                  stroke="#10b981"
                  fill="#10b981"
                  fillOpacity={0.18}
                />
                <Area
                  type="monotone"
                  dataKey="new_users"
                  name={t('admin.analytics.seriesNewUsers')}
                  stroke="#f59e0b"
                  fill="#f59e0b"
                  fillOpacity={0.15}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* By Game BarChart + Device Split */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="border-border bg-surface lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">{t('admin.analytics.byGameTitle')}</CardTitle>
            <CardDescription>{t('admin.analytics.byGameDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[...(data?.by_game ?? [])]}
                  margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.12} />
                  <XAxis dataKey="game_slug" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--color-surface, #18181b)',
                      borderColor: 'var(--color-border, #27272a)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="runs"
                    name={t('admin.analytics.seriesRuns')}
                    fill="#6366f1"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="unique_players"
                    name={t('admin.analytics.seriesPlayers')}
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-surface">
          <CardHeader>
            <CardTitle className="text-base">{t('admin.analytics.byDeviceTitle')}</CardTitle>
            <CardDescription>{t('admin.analytics.byDeviceDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(data?.by_device ?? []).map((row) => {
              const pct = totalDeviceRuns > 0 ? Math.round((row.runs / totalDeviceRuns) * 100) : 0;
              const isMobile = row.device_type === 'mobile';
              return (
                <div
                  key={row.device_type}
                  className="space-y-1.5 rounded-lg border border-border bg-canvas/60 p-3"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-medium capitalize text-foreground">
                      {isMobile ? (
                        <Smartphone className="size-3.5 text-primary" aria-hidden="true" />
                      ) : (
                        <Monitor className="size-3.5 text-primary" aria-hidden="true" />
                      )}
                      <span>{row.device_type}</span>
                    </span>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {row.runs.toLocaleString()} ({pct}%)
                    </Badge>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {!analyticsQuery.isLoading && (data?.by_device.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">{t('admin.empty')}</p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
