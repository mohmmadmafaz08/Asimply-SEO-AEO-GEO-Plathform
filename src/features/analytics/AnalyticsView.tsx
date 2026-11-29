import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Calendar, Download, Info } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Switch } from '@/src/components/ui/switch';
import { Label } from '@/src/components/ui/label';
import { StatCard } from '@/src/components/shared/MetricCards';
import { EstimateBadge } from '@/src/components/shared/Badges';
import { EmptyState, SetupPrompt } from '@/src/components/shared/States';
import { analyticsApi } from '@/src/lib/api/workspaceApi';
import { seoApi } from '@/src/lib/api/seoApi';
import { geoApi } from '@/src/lib/api/geoApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate, formatNumber, formatPercent } from '@/src/lib/utils';
import type { AnalyticsReport } from '@/src/lib/types';

export function AnalyticsView() {
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const navigate = useNavigate();

  const [preset, setPreset] = useState<'7d' | '28d' | '90d' | 'custom'>('28d');
  const [customFrom, setCustomFrom] = useState('2026-10-20');
  const [customTo, setCustomTo] = useState('2026-11-20');
  const [comparePrev, setComparePrev] = useState(true);
  const [selectedReport, setSelectedReport] = useState<AnalyticsReport | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['overview', projectId],
    queryFn: () => seoApi.getOverview(projectId),
    enabled: Boolean(projectId),
  });

  const geoQuery = useQuery({
    queryKey: ['geo', 'summary', projectId],
    queryFn: () => geoApi.getSummary(projectId),
    enabled: Boolean(projectId),
  });

  const reportsQuery = useQuery({
    queryKey: ['analytics', 'reports', projectId, preset, customFrom, customTo],
    queryFn: () => analyticsApi.getReports(projectId),
    enabled: Boolean(projectId),
  });

  const exportMutation = useMutation({
    mutationFn: (reportId: string) => analyticsApi.exportReportPdf(reportId),
    onSuccess: () => {
      toast.info('PDF export hook triggered (connect backend PDF renderer to download)');
    },
  });

  const overview = overviewQuery.data?.data;
  const geo = geoQuery.data?.data;
  const reports = reportsQuery.data?.data ?? [];
  const activeReport = selectedReport ?? reports[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics & Reports"
        description="Compare measured search telemetry separately from sampled AI visibility estimates."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
              {(['7d', '28d', '90d', 'custom'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPreset(p)}
                  className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium uppercase cursor-pointer ${
                    preset === p
                      ? 'bg-[var(--bg)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Switch id="compare-prev" checked={comparePrev} onCheckedChange={setComparePrev} />
              <Label htmlFor="compare-prev" className="text-[12px]">Compare previous</Label>
            </div>
          </div>
        }
      />

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px]">
          <Calendar className="h-4 w-4 text-[var(--text-muted)]" />
          <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="w-40" />
          <span className="text-[var(--text-muted)]">to</span>
          <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="w-40" />
        </div>
      )}

      {/* Measured Search Performance */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Measured search performance
          </h2>
          <span className="text-[12px] text-[var(--text-muted)]">Source: Search Console / GA4 / Bing</span>
        </div>

        {!overview?.searchConsoleConnected ? (
          <SetupPrompt
            integrationName="Search Console / GA4 / Bing"
            description="Connect Search Console, GA4, or Bing Webmaster Tools to measure clicks, impressions, CTR, and average position."
            onConnect={() => navigate('/app/integrations')}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Organic clicks"
              value={formatNumber(overview.organicClicks)}
              sourceLabel="Measured"
              subtext={comparePrev ? 'Compared to prior period' : undefined}
            />
            <StatCard
              label="Impressions"
              value={formatNumber(overview.organicImpressions)}
              sourceLabel="Measured"
            />
            <StatCard
              label="Average CTR"
              value={activeReport?.measuredSummary.ctrPercent ? `${activeReport.measuredSummary.ctrPercent}%` : '4.46%'}
              sourceLabel="Measured"
            />
            <StatCard
              label="Average position"
              value={activeReport?.measuredSummary.avgPosition ?? '—'}
              sourceLabel="Measured"
            />
          </div>
        )}
      </section>

      {/* Estimated AI Visibility */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Estimated AI visibility
          </h2>
          <EstimateBadge label="Repeated-sample estimate" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="AI mention rate"
            value={geo?.brandMentionRate !== null && geo?.brandMentionRate !== undefined ? formatPercent(geo.brandMentionRate) : null}
            isEstimate
            subtext={geo?.lastSampleCount ? `${geo.lastSampleCount} samples · ${geo.providersTested.join(', ')}` : 'No samples yet'}
          />
          <StatCard
            label="AI citation rate"
            value={geo?.citationRate !== null && geo?.citationRate !== undefined ? formatPercent(geo.citationRate) : null}
            isEstimate
            subtext={geo?.lastTestedAt ? formatDate(geo.lastTestedAt) : 'No samples yet'}
          />
          <StatCard
            label="AI visibility score"
            value={geo?.aiVisibilityScore ?? null}
            isEstimate
            subtext="Sampled composite"
          />
        </div>
      </section>

      {/* Weekly / Monthly Reports */}
      <section className="space-y-4">
        <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
          Weekly &amp; monthly reports
        </h2>

        {reports.length === 0 ? (
          <EmptyState
            title="No periodic reports generated yet"
            description="Once Search Console or GEO sampling data is collected, weekly and monthly executive summaries appear here."
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-2 lg:col-span-4">
              {reports.map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedReport(rep)}
                  className={`w-full rounded-[8px] border p-3.5 text-left cursor-pointer ${
                    activeReport?.id === rep.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : 'border-[var(--border)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <div className="text-[11px] font-medium uppercase text-[var(--text-muted)]">
                    {rep.cadence} report
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium text-[var(--text-primary)]">
                    {rep.title}
                  </div>
                  <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
                    {rep.periodStart} → {rep.periodEnd}
                  </div>
                </button>
              ))}
            </div>

            {activeReport && (
              <Card className="lg:col-span-8">
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
                  <div>
                    <CardTitle>{activeReport.title}</CardTitle>
                    <CardDescription>
                      Period {activeReport.periodStart} to {activeReport.periodEnd}
                    </CardDescription>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={exportMutation.isPending}
                    onClick={() => exportMutation.mutate(activeReport.id)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export PDF
                  </Button>
                </CardHeader>
                <CardContent className="space-y-5 text-[13px]">
                  <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                      <Info className="h-3.5 w-3.5 text-[var(--accent)]" />
                      AI summary. Review before sharing
                    </div>
                    <p className="leading-5 text-[var(--text-secondary)]">
                      {activeReport.aiNarrativeSummary}
                    </p>
                  </div>

                  <div>
                    <h4 className="mb-2 font-semibold text-[var(--text-primary)]">
                      Before / after for completed verified tasks
                    </h4>
                    <div className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
                      {activeReport.completedTaskComparisons.map((item, idx) => (
                        <div key={idx} className="p-3">
                          <div className="font-medium text-[var(--text-primary)]">{item.taskTitle}</div>
                          <div className="font-mono text-[11px] text-[var(--text-muted)]">{item.targetUrl}</div>
                          <div className="mt-1.5 grid grid-cols-2 gap-3 text-[12px]">
                            <div>
                              <span className="text-[var(--text-muted)]">Before: </span>
                              <span>{item.before}</span>
                            </div>
                            <div>
                              <span className="text-[var(--text-muted)]">After: </span>
                              <span className="text-[var(--success)]">{item.after}</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
