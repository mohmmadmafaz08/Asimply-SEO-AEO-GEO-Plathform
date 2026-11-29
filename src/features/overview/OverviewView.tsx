import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Play, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { ScoreCard, StatCard } from '@/src/components/shared/MetricCards';
import { EmptyState, ErrorState, SetupPrompt } from '@/src/components/shared/States';
import { ActivityTimeline } from '@/src/components/shared/ActivityTimeline';
import { EstimateBadge, SeverityBadge } from '@/src/components/shared/Badges';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { seoApi } from '@/src/lib/api/seoApi';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { competitorsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime, formatNumber, formatPercent } from '@/src/lib/utils';
import { RunCrawlDialog } from '@/src/features/seo/CrawlControls';
import type { CrawlJob } from '@/src/lib/types';

export function OverviewView() {
  const { activeProject } = useAppSession();
  const navigate = useNavigate();
  const [crawlOpen, setCrawlOpen] = useState(false);
  const [, setStartedCrawl] = useState<CrawlJob | null>(null);

  const projectId = activeProject?.id ?? '';

  const overviewQuery = useQuery({
    queryKey: ['overview', projectId],
    queryFn: () => seoApi.getOverview(projectId),
    enabled: Boolean(projectId),
  });

  const issuesQuery = useQuery({
    queryKey: ['seo', 'issues', projectId],
    queryFn: () => seoApi.getIssues(projectId),
    enabled: Boolean(projectId),
  });

  const logsQuery = useQuery({
    queryKey: ['autopilot', 'logs', projectId],
    queryFn: () => autopilotApi.getExecutionLogs(projectId),
    enabled: Boolean(projectId),
  });

  const competitorsQuery = useQuery({
    queryKey: ['competitors', projectId],
    queryFn: () => competitorsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const overview = overviewQuery.data?.data;
  const issues = (issuesQuery.data?.data ?? []).filter((i) => i.status === 'open').slice(0, 4);
  const logs = (logsQuery.data?.data ?? []).slice(0, 5);
  const competitors = competitorsQuery.data?.data ?? [];

  // Derive top Next Best Action strictly from real state
  const nextAction = (() => {
    if (!activeProject) {
      return {
        title: 'Add a website to begin',
        description: 'Add and verify your domain before running technical audits.',
        cta: 'Add website',
        onClick: () => navigate('/onboarding?step=2'),
      };
    }
    if (activeProject.verificationStatus !== 'verified') {
      return {
        title: `Verify ownership for ${activeProject.domain}`,
        description: 'Crawling and live checks are paused until domain verification is confirmed.',
        cta: 'Verify website',
        onClick: () => navigate('/onboarding?step=3'),
      };
    }
    if (!overview?.pagesAnalysed) {
      return {
        title: 'Run your first website crawl',
        description: 'Audit indexability, metadata, headings, and structured data across your site.',
        cta: 'Run first crawl',
        onClick: () => setCrawlOpen(true),
      };
    }
    if (!overview.searchConsoleConnected) {
      return {
        title: 'Connect Google Search Console',
        description: 'Pull measured organic clicks, impressions, and search query positions.',
        cta: 'Connect Search Console',
        onClick: () => navigate('/app/integrations'),
      };
    }
    if (overview.pendingApprovals > 0) {
      return {
        title: `${overview.pendingApprovals} optimization tasks awaiting approval`,
        description: 'Review proposed diffs and approve safe execution in AI Autopilot.',
        cta: 'Review approvals',
        onClick: () => navigate('/app/autopilot'),
      };
    }
    return {
      title: 'Run a sampled GEO visibility check',
      description: 'Measure brand mentions and citations across OpenAI, Gemini, and Perplexity.',
      cta: 'Open GEO Intelligence',
      onClick: () => navigate('/app/geo'),
    };
  })();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description={
          activeProject
            ? `Search visibility workspace for ${activeProject.domain}`
            : 'Unified SEO, AEO, and GEO monitoring'
        }
        actions={
          <>
            {activeProject?.verificationStatus !== 'verified' && (
              <Button variant="outline" onClick={() => navigate('/onboarding?step=3')}>
                <ShieldCheck className="h-4 w-4" />
                Verify ownership
              </Button>
            )}
            <RoleRestricted requiredRole="editor">
              {(allowed) => (
                <Button disabled={!allowed} onClick={() => setCrawlOpen(true)}>
                  <Play className="h-4 w-4" />
                  Run crawl
                </Button>
              )}
            </RoleRestricted>
          </>
        }
      />

      {/* Next Best Action strip */}
      <div className="flex flex-col justify-between gap-4 rounded-[10px] border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 px-5 py-4 sm:flex-row sm:items-center">
        <div>
          <div className="text-[11px] font-semibold text-[var(--accent)]">Next best action</div>
          <div className="mt-0.5 text-[15px] font-semibold text-[var(--text-primary)]">
            {nextAction.title}
          </div>
          <p className="text-[13px] text-[var(--text-secondary)]">{nextAction.description}</p>
        </div>
        <Button size="sm" onClick={nextAction.onClick}>
          {nextAction.cta}
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      {overviewQuery.isError ? (
        <ErrorState message="Failed to load overview metrics." onRetry={() => overviewQuery.refetch()} />
      ) : (
        <>
          {/* 4 Primary ScoreCards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ScoreCard
              title="Overall Search Visibility"
              score={overview?.overallScore ?? null}
              measuredLabel={overview?.overallScore !== null ? 'Composite' : undefined}
              ctaLabel="Run first crawl"
              onCtaClick={() => setCrawlOpen(true)}
              loading={overviewQuery.isLoading}
            />
            <ScoreCard
              title="SEO Health"
              score={overview?.seoHealthScore ?? null}
              measuredLabel={overview?.seoHealthScore !== null ? 'Measured crawl' : undefined}
              ctaLabel="View SEO audit"
              onCtaClick={() => navigate('/app/seo')}
              loading={overviewQuery.isLoading}
            />
            <ScoreCard
              title="AEO Readiness"
              score={overview?.aeoReadinessScore ?? null}
              measuredLabel={overview?.aeoReadinessScore !== null ? 'Page & schema' : undefined}
              ctaLabel="Open AEO"
              onCtaClick={() => navigate('/app/aeo')}
              loading={overviewQuery.isLoading}
            />
            <ScoreCard
              title="GEO Visibility"
              score={overview?.geoVisibilityEstimate ?? null}
              isEstimate
              metaText={
                overview?.geoLastSampledAt
                  ? `Sampled ${overview.geoSampleCount ?? 0} runs · ${formatDateTime(overview.geoLastSampledAt)}`
                  : undefined
              }
              ctaLabel="Run GEO test"
              onCtaClick={() => navigate('/app/geo')}
              loading={overviewQuery.isLoading}
            />
          </div>

          {/* Measured vs Estimated separation */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Measured Search Performance */}
            <div className="space-y-4 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                  Measured search & crawl telemetry
                </h2>
                <span className="text-[12px] text-[var(--text-muted)]">
                  Search Console & crawler
                </span>
              </div>

              {!overview?.searchConsoleConnected && !overviewQuery.isLoading && (
                <SetupPrompt
                  integrationName="Google Search Console"
                  description="Connect Search Console to display measured organic clicks, impressions, and query rankings."
                  onConnect={() => navigate('/app/integrations')}
                />
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <StatCard
                  label="Pages analysed"
                  value={overview?.pagesAnalysed !== null && overview?.pagesAnalysed !== undefined ? formatNumber(overview.pagesAnalysed) : null}
                  sourceLabel="Crawler"
                  loading={overviewQuery.isLoading}
                />
                <StatCard
                  label="Organic clicks"
                  value={overview?.organicClicks !== null && overview?.organicClicks !== undefined ? formatNumber(overview.organicClicks) : null}
                  sourceLabel="Search Console"
                  loading={overviewQuery.isLoading}
                />
                <StatCard
                  label="Impressions"
                  value={overview?.organicImpressions !== null && overview?.organicImpressions !== undefined ? formatNumber(overview.organicImpressions) : null}
                  sourceLabel="Search Console"
                  loading={overviewQuery.isLoading}
                />
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Organic click trend</CardTitle>
                  <CardDescription>
                    Measured weekly clicks from connected search analytics
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {overview && overview.trendSeries.length > 0 ? (
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={overview.trendSeries}>
                          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="date" tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                          <RechartsTooltip
                            contentStyle={{
                              backgroundColor: 'var(--surface-elevated)',
                              border: '1px solid var(--border)',
                              borderRadius: '8px',
                              fontSize: '12px',
                            }}
                          />
                          <Line
                            type="monotone"
                            dataKey="clicks"
                            name="Measured clicks"
                            stroke="var(--accent)"
                            strokeWidth={2}
                            dot={{ r: 3 }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <EmptyState
                      title="No measured click trend yet"
                      description="Connect Google Search Console or Bing Webmaster Tools to chart real organic clicks."
                      actionLabel="Connect Search Console"
                      onAction={() => navigate('/app/integrations')}
                    />
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Estimated AI Visibility + Execution Summary */}
            <div className="space-y-4 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                  Estimated AI visibility & tasks
                </h2>
                <EstimateBadge label="Sampled estimates" />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <StatCard
                  label="AI mention rate"
                  value={
                    overview?.aiMentionRateEstimate !== null &&
                    overview?.aiMentionRateEstimate !== undefined
                      ? formatPercent(overview.aiMentionRateEstimate)
                      : null
                  }
                  isEstimate
                  subtext={
                    overview?.geoSampleCount
                      ? `${overview.geoSampleCount} samples`
                      : 'Not sampled yet'
                  }
                  loading={overviewQuery.isLoading}
                />
                <StatCard
                  label="AI citation rate"
                  value={
                    overview?.aiCitationRateEstimate !== null &&
                    overview?.aiCitationRateEstimate !== undefined
                      ? formatPercent(overview.aiCitationRateEstimate)
                      : null
                  }
                  isEstimate
                  subtext={
                    overview?.geoLastSampledAt
                      ? formatDateTime(overview.geoLastSampledAt)
                      : 'Not sampled yet'
                  }
                  loading={overviewQuery.isLoading}
                />
                <StatCard
                  label="Completed tasks"
                  value={overview?.completedVerifiedTasks ?? 0}
                  subtext="Verified after execution"
                  loading={overviewQuery.isLoading}
                />
                <StatCard
                  label="Pending approvals"
                  value={overview?.pendingApprovals ?? 0}
                  subtext="Waiting in AI Autopilot"
                  action={
                    (overview?.pendingApprovals ?? 0) > 0 ? (
                      <Button variant="outline" size="sm" onClick={() => navigate('/app/autopilot')}>
                        Review queue
                      </Button>
                    ) : undefined
                  }
                  loading={overviewQuery.isLoading}
                />
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Competitor snapshot</CardTitle>
                  <CardDescription>Tracked domains compared against your workspace</CardDescription>
                </CardHeader>
                <CardContent>
                  {competitors.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-muted)]">
                      No competitors tracked yet.{' '}
                      <button
                        type="button"
                        onClick={() => navigate('/app/competitors')}
                        className="text-[var(--accent)] hover:underline cursor-pointer"
                      >
                        Add competitors
                      </button>
                    </p>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {competitors.slice(0, 3).map((c) => (
                        <div key={c.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                          <div>
                            <div className="text-[13px] font-medium text-[var(--text-primary)]">{c.name}</div>
                            <div className="font-mono text-[11px] text-[var(--text-muted)]">{c.domain}</div>
                          </div>
                          <div className="text-right text-[12px] tabular-nums">
                            <div className="text-[var(--text-primary)]">
                              AI share: {c.aiMentionShareEstimate !== null ? formatPercent(c.aiMentionShareEstimate) : '—'}
                            </div>
                            <div className="text-[var(--text-muted)]">
                              Overlap: {c.keywordOverlapCount ?? '—'}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Recommendations & Recent Activity */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Top prioritized findings</CardTitle>
                  <CardDescription>Issues detected during technical and answer-readiness checks</CardDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => navigate('/app/seo')}>
                  View all
                </Button>
              </CardHeader>
              <CardContent>
                {issues.length === 0 ? (
                  <p className="py-4 text-[13px] text-[var(--text-muted)]">
                    No open issues detected yet. Run a website crawl to populate prioritized recommendations.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {issues.map((issue) => (
                      <div key={issue.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[var(--text-primary)]">{issue.title}</div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                            {issue.affectedUrl} · {issue.detectedBy}
                          </div>
                        </div>
                        <SeverityBadge severity={issue.severity} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Recent activity</CardTitle>
                  <CardDescription>Verified executions and approval decisions</CardDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => navigate('/app/audit-log')}>
                  Audit log
                </Button>
              </CardHeader>
              <CardContent>
                <ActivityTimeline
                  items={logs.map((l) => ({
                    id: l.id,
                    actor: l.actor,
                    description: l.action,
                    timestamp: l.timestamp,
                    target: l.targetUrl,
                  }))}
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <RunCrawlDialog
        open={crawlOpen}
        onOpenChange={setCrawlOpen}
        onStarted={(job) => {
          setStartedCrawl(job);
          navigate('/app/seo?tab=crawls');
        }}
      />
    </div>
  );
}
