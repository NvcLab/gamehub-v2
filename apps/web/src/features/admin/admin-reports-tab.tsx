import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Flag, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/stores/locale-store';
import { fetchAdminReports, reviewAdminReport } from './admin-api';

export function AdminReportsTab() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [noteByReport, setNoteByReport] = useState<Record<string, string>>({});

  const reportsQuery = useQuery({
    queryKey: ['admin', 'reports'],
    queryFn: ({ signal }) => fetchAdminReports(signal),
    retry: false,
  });

  const reviewMutation = useMutation({
    mutationFn: (vars: {
      readonly reportId: string;
      readonly status: 'resolved' | 'dismissed';
      readonly review_note?: string;
    }) =>
      reviewAdminReport(vars.reportId, {
        status: vars.status,
        review_note: vars.review_note,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  return (
    <Card className="border-border bg-surface" data-testid="admin-reports-tab">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Flag className="size-4 text-amber-500" aria-hidden="true" />
          <span>{t('admin.tabs.reports')}</span>
        </CardTitle>
        <CardDescription>{t('admin.reports.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {(reportsQuery.data?.reports ?? []).map((report) => {
          const noteDraft = noteByReport[report.id] ?? '';
          const isOpen = report.status === 'open';
          return (
            <div
              key={report.id}
              className="space-y-2 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        report.status === 'open'
                          ? 'destructive'
                          : report.status === 'resolved'
                            ? 'default'
                            : 'secondary'
                      }
                      className="font-mono text-[10px] uppercase"
                    >
                      {report.status}
                    </Badge>
                    <span className="font-medium text-foreground">{report.reason}</span>
                    {report.room_code ? (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {report.room_code}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    @{report.reporter_username} →{' '}
                    {report.target_username ? `@${report.target_username}` : report.target_id} ·{' '}
                    {new Date(report.created_at).toLocaleString()}
                  </p>
                  {report.details ? (
                    <p className="text-xs text-foreground/90">{report.details}</p>
                  ) : null}
                  {report.review_note ? (
                    <p className="font-mono text-xs text-muted-foreground">
                      {t('admin.reports.notePrefix')} {report.review_note}
                      {report.resolved_by_username ? ` (@${report.resolved_by_username})` : ''}
                    </p>
                  ) : null}
                </div>
              </div>

              {isOpen ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
                  <Input
                    value={noteDraft}
                    onChange={(e) =>
                      setNoteByReport((prev) => ({ ...prev, [report.id]: e.target.value }))
                    }
                    placeholder={t('admin.reports.notePlaceholder')}
                    className="h-8 w-56 text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={reviewMutation.isPending}
                    onClick={() =>
                      reviewMutation.mutate({
                        reportId: report.id,
                        status: 'resolved',
                        review_note: noteDraft.trim() || undefined,
                      })
                    }
                  >
                    <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
                    <span>{t('admin.reports.resolve')}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={reviewMutation.isPending}
                    onClick={() =>
                      reviewMutation.mutate({
                        reportId: report.id,
                        status: 'dismissed',
                        review_note: noteDraft.trim() || undefined,
                      })
                    }
                  >
                    <XCircle className="size-3.5" aria-hidden="true" />
                    <span>{t('admin.reports.dismiss')}</span>
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
        {!reportsQuery.isLoading && (reportsQuery.data?.reports.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">{t('admin.reports.empty')}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
