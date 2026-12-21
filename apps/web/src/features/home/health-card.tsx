import type { DependencyStatus, HealthStatus } from '@gamehub/api-client';
import { useQuery } from '@tanstack/react-query';
import { Activity, Database, RefreshCw, Server, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { usePageVisibility, useVisibilityPollingInterval } from '@/hooks/use-page-visibility';
import { fetchHealth } from '@/lib/api';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

export const HEALTH_POLLING_INTERVAL_MS = 15_000;

type ProbeStatus = HealthStatus | DependencyStatus;

function statusVariant(status: ProbeStatus | undefined): 'success' | 'warning' | 'destructive' {
  if (status === 'ok') {
    return 'success';
  }
  if (status === 'degraded') {
    return 'warning';
  }
  return 'destructive';
}

function statusLabelKey(status: ProbeStatus | undefined): LocaleKey {
  if (status === 'ok') {
    return 'health.status.ok';
  }
  if (status === 'degraded') {
    return 'health.status.degraded';
  }
  return 'health.status.down';
}

export interface HealthCardProps {
  readonly badgeTestId?: string;
}

export function HealthCard({ badgeTestId = 'health-overall-status' }: HealthCardProps) {
  const { t } = useI18n();
  const isVisible = usePageVisibility();
  const pollingInterval = useVisibilityPollingInterval(HEALTH_POLLING_INTERVAL_MS);

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: pollingInterval,
    refetchIntervalInBackground: false,
  });

  const data = healthQuery.data;

  const summaryBadge = healthQuery.isLoading ? (
    <Badge variant="outline" data-testid={badgeTestId}>
      {t('health.status.loading')}
    </Badge>
  ) : healthQuery.isError || !data ? (
    <Badge variant="destructive" data-testid={badgeTestId}>
      {t('health.status.unreachable')}
    </Badge>
  ) : (
    <Badge variant={statusVariant(data.status)} data-testid={badgeTestId}>
      {t(statusLabelKey(data.status))}
    </Badge>
  );

  const services: ReadonlyArray<{
    readonly id: string;
    readonly labelKey: LocaleKey;
    readonly icon: typeof Server;
    readonly status: ProbeStatus | undefined;
  }> = [
    { id: 'api', labelKey: 'health.service.api', icon: Server, status: data?.status },
    { id: 'postgres', labelKey: 'health.service.postgres', icon: Database, status: data?.postgres },
    { id: 'valkey', labelKey: 'health.service.valkey', icon: Zap, status: data?.valkey },
  ];

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Activity className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{t('health.title')}</CardTitle>
          </div>
          <CardDescription>{t('health.description')}</CardDescription>
        </div>
        <div className="shrink-0">{summaryBadge}</div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {services.map(({ id, labelKey, icon: Icon, status }) => (
            <div
              key={id}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-canvas/70 px-3 py-2.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Icon className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                <span className="truncate text-xs font-medium text-foreground">{t(labelKey)}</span>
              </div>
              <Badge
                variant={status ? statusVariant(status) : 'outline'}
                className="shrink-0 text-[11px]"
              >
                {status ? t(statusLabelKey(status)) : '—'}
              </Badge>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span className="tabular-nums" data-testid="health-polling-status">
              {isVisible
                ? t('health.polling.active', { seconds: HEALTH_POLLING_INTERVAL_MS / 1000 })
                : t('health.polling.paused')}
            </span>
            {data?.version ? (
              <span className="font-mono text-[11px] text-foreground/80">
                {t('health.version', { version: data.version })}
              </span>
            ) : null}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void healthQuery.refetch();
            }}
            disabled={healthQuery.isFetching}
          >
            <RefreshCw
              className={healthQuery.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'}
              aria-hidden="true"
            />
            <span>{t('health.refresh')}</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
