import type { DependencyStatus, HealthStatus } from '@gamehub/api-client';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { HEALTH_POLLING_INTERVAL_MS, HealthCard } from '@/features/home/health-card';
import { WasmSmokeCard } from '@/features/home/wasm-smoke-card';
import { useVisibilityPollingInterval } from '@/hooks/use-page-visibility';
import { fetchHealth } from '@/lib/api';
import { cn } from '@/lib/utils';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

type ProbeStatus = HealthStatus | DependencyStatus;

function statusDotClass(status: ProbeStatus | undefined, isError: boolean, isLoading: boolean) {
  if (isLoading) {
    return 'bg-muted-foreground/50';
  }
  if (isError || !status) {
    return 'bg-rose-500';
  }
  if (status === 'ok') {
    return 'bg-emerald-500';
  }
  if (status === 'degraded') {
    return 'bg-amber-500';
  }
  return 'bg-rose-500';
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

  const statusText = healthQuery.isLoading
    ? t('health.status.loading')
    : healthQuery.isError || !data
      ? t('health.status.unreachable')
      : t(statusLabelKey(data.status));

  return (
    <section
      aria-label={t('diagnostics.label')}
      className="rounded-xl border border-border bg-surface/60 px-4 py-3 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0 text-xs text-muted-foreground">
          <span className="font-medium text-muted-foreground">{t('diagnostics.label')}</span>

          <span
            data-testid="health-overall-status"
            className="inline-flex items-center gap-1.5 font-medium text-foreground"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-2 rounded-full',
                statusDotClass(data?.status, healthQuery.isError, healthQuery.isLoading),
              )}
            />
            <span>{statusText}</span>
          </span>

          {data?.version ? (
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {t('health.version', { version: data.version })}
            </span>
          ) : null}
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-controls="platform-diagnostics-panel"
          data-testid="diagnostics-toggle"
          className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <span>{expanded ? t('diagnostics.hide') : t('diagnostics.show')}</span>
          {expanded ? (
            <ChevronUp className="size-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="size-4" aria-hidden="true" />
          )}
        </Button>
      </div>

      {expanded ? (
        <div
          id="platform-diagnostics-panel"
          data-testid="platform-diagnostics-panel"
          className="grid grid-cols-1 gap-4 border-t border-border pt-4 lg:grid-cols-2"
        >
          <HealthCard badgeTestId="health-card-status" />
          <WasmSmokeCard />
        </div>
      ) : null}
    </section>
  );
}
