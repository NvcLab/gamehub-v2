import type { DependencyStatus, HealthStatus } from '@gamehub/api-client';
import { useQuery } from '@tanstack/react-query';
import { Activity, ChevronDown, ChevronUp, Cpu } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { HEALTH_POLLING_INTERVAL_MS, HealthCard } from '@/features/home/health-card';
import { WasmSmokeCard } from '@/features/home/wasm-smoke-card';
import { useVisibilityPollingInterval } from '@/hooks/use-page-visibility';
import { fetchHealth } from '@/lib/api';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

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

export function PlatformStatusStrip() {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const pollingInterval = useVisibilityPollingInterval(HEALTH_POLLING_INTERVAL_MS);

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: pollingInterval,
    refetchIntervalInBackground: false,
  });

  const data = healthQuery.data;

  const overallBadge = healthQuery.isLoading ? (
    <Badge variant="outline" data-testid="health-overall-status">
      {t('health.status.loading')}
    </Badge>
  ) : healthQuery.isError || !data ? (
    <Badge variant="destructive" data-testid="health-overall-status">
      {t('health.status.unreachable')}
    </Badge>
  ) : (
    <Badge variant={statusVariant(data.status)} data-testid="health-overall-status">
      {t(statusLabelKey(data.status))}
    </Badge>
  );

  return (
    <section
      aria-label={t('diagnostics.label')}
      className="rounded-2xl border border-border bg-surface/80 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Activity className="size-4 text-primary" aria-hidden="true" />
            <span>{t('diagnostics.label')}</span>
          </span>

          {overallBadge}

          {data?.version ? (
            <span className="rounded-md border border-border bg-canvas px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
              {t('health.version', { version: data.version })}
            </span>
          ) : null}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-controls="platform-diagnostics-panel"
          data-testid="diagnostics-toggle"
          className="h-8 text-xs"
        >
          <Cpu className="size-3.5" aria-hidden="true" />
          <span>{expanded ? t('diagnostics.hide') : t('diagnostics.show')}</span>
          {expanded ? (
            <ChevronUp className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="size-3.5" aria-hidden="true" />
          )}
        </Button>
      </div>

      {expanded ? (
        <div
          id="platform-diagnostics-panel"
          data-testid="platform-diagnostics-panel"
          className="grid grid-cols-1 gap-6 border-t border-border pt-4 lg:grid-cols-2"
        >
          <HealthCard badgeTestId="health-card-status" />
          <WasmSmokeCard />
        </div>
      ) : null}
    </section>
  );
}
