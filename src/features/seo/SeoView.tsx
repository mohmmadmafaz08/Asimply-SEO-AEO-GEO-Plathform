import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Check, Copy, Play, Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { FilterBar } from '@/src/components/shared/FilterBar';
import { SeverityBadge, StatusBadge, TrendBadge } from '@/src/components/shared/Badges';
import { EmptyState, ErrorState, SetupPrompt } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { seoApi } from '@/src/lib/api/seoApi';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime, formatNumber } from '@/src/lib/utils';
import { CrawlHistorySection, RunCrawlDialog } from './CrawlControls';
import type { CrawlJob, IssueCategory, IssueStatus, Keyword, SeoIssue, Severity, WebsitePage } from '@/src/lib/types';

const keywordSchema = z.object({
  term: z.string().min(2, 'Enter a keyword phrase'),
  targetUrl: z.string().optional(),
});

export function SeoView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') ?? 'issues';
  const navigate = useNavigate();
  const { activeProject } = useAppSession();
  const queryClient = useQueryClient();
  const projectId = activeProject?.id ?? '';

  const [crawlOpen, setCrawlOpen] = useState(false);
  const [activeCrawl, setActiveCrawl] = useState<CrawlJob | null>(null);
  const [severityFilter, setSeverityFilter] = useState<Severity | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<IssueCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<IssueStatus | 'all'>('all');
  const [issueSearch, setIssueSearch] = useState('');
  const [selectedIssue, setSelectedIssue] = useState<SeoIssue | null>(null);
  const [selectedPage, setSelectedPage] = useState<WebsitePage | null>(null);
  const [kwDialogOpen, setKwDialogOpen] = useState(false);
  const [copiedFix, setCopiedFix] = useState(false);

  const issuesQuery = useQuery({
    queryKey: ['seo', 'issues', projectId, severityFilter, categoryFilter, statusFilter, issueSearch],
    queryFn: () =>
      seoApi.getIssues(projectId, {
        severity: severityFilter,
        category: categoryFilter,
        status: statusFilter,
        search: issueSearch,
      }),
    enabled: Boolean(projectId),
  });

  const pagesQuery = useQuery({
    queryKey: ['seo', 'pages', projectId],
    queryFn: () => seoApi.getPages(projectId),
    enabled: Boolean(projectId),
  });

  const keywordsQuery = useQuery({
    queryKey: ['seo', 'keywords', projectId],
    queryFn: () => seoApi.getKeywords(projectId),
    enabled: Boolean(projectId),
  });

  const techQuery = useQuery({
    queryKey: ['seo', 'technical', projectId],
    queryFn: () => seoApi.getTechnicalSummary(projectId),
    enabled: Boolean(projectId),
  });

  const cwvQuery = useQuery({
    queryKey: ['seo', 'cwv', projectId],
    queryFn: () => seoApi.getCoreWebVitals(projectId),
    enabled: Boolean(projectId),
  });

  const updateIssueMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: IssueStatus }) =>
      seoApi.updateIssueStatus(id, status),
    onSuccess: (res) => {
      if (res.ok && res.data) {
        toast.success(`Issue marked as ${res.data.status.replace('_', ' ')}`);
        setSelectedIssue((cur) => (cur ? { ...cur, status: res.data!.status } : null));
        queryClient.invalidateQueries({ queryKey: ['seo', 'issues'] });
      }
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (issue: SeoIssue) =>
      autopilotApi.createTaskFromFinding({
        projectId,
        title: issue.title,
        objective: issue.recommendedSolution,
        reason: issue.whyItMatters,
        affectedUrl: issue.affectedUrl,
        module: 'SEO',
        riskLevel: issue.severity === 'critical' ? 'high' : issue.severity === 'high' ? 'medium' : 'low',
        expectedBenefit: `Estimated ${issue.estimatedImpact} search impact`,
        confidence: 'high',
        effort: issue.effort,
        status: 'awaiting_approval',
        agentSource: 'SEO Agent',
        requiresExplicitApproval: issue.category === 'technical',
        neverAutomated: false,
        actionType: issue.category === 'technical' ? 'canonical_robots_indexing' : 'low_risk_metadata',
        beforeValue: '// Detected current state from crawl',
        afterValue: issue.copyReadyFix,
        rollbackAvailable: true,
      }),
    onSuccess: () => {
      toast.success('Task added to AI Autopilot');
      queryClient.invalidateQueries({ queryKey: ['autopilot', 'tasks'] });
    },
  });

  const kwForm = useForm<z.infer<typeof keywordSchema>>({
    resolver: zodResolver(keywordSchema),
    defaultValues: { term: '', targetUrl: '' },
  });

  const addKeywordMutation = useMutation({
    mutationFn: (vals: z.infer<typeof keywordSchema>) => seoApi.addKeyword(projectId, vals),
    onSuccess: () => {
      toast.success('Keyword added');
      kwForm.reset();
      setKwDialogOpen(false);
      queryClient.invalidateQueries({ queryKey: ['seo', 'keywords'] });
    },
  });

  const issues = issuesQuery.data?.data ?? [];
  const pages = pagesQuery.data?.data ?? [];
  const keywords = keywordsQuery.data?.data ?? [];
  const keywordsConfigured = keywordsQuery.data?.meta?.configured ?? false;
  const tech = techQuery.data?.data;
  const cwv = cwvQuery.data?.data;

  // Impact vs Effort ranked recommendations
  const prioritized = useMemo(() => {
    const scoreMap = { high: 3, medium: 2, low: 1 };
    return [...issues]
      .filter((i) => i.status !== 'fixed' && i.status !== 'ignored')
      .sort((a, b) => {
        const aScore = scoreMap[a.estimatedImpact] * 2 - scoreMap[a.effort];
        const bScore = scoreMap[b.estimatedImpact] * 2 - scoreMap[b.effort];
        return bScore - aScore;
      });
  }, [issues]);

  const issueCols: DataTableColumn<SeoIssue>[] = [
    {
      key: 'title',
      header: 'Issue name',
      sticky: true,
      sortable: true,
      sortValue: (r) => r.title,
      render: (r) => <span className="font-medium text-[var(--text-primary)]">{r.title}</span>,
    },
    {
      key: 'url',
      header: 'Affected URL',
      render: (r) => (
        <span className="block max-w-[260px] truncate font-mono text-[12px] text-[var(--text-secondary)]">
          {r.affectedUrl}
        </span>
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      sortable: true,
      sortValue: (r) => ({ critical: 4, high: 3, medium: 2, low: 1 }[r.severity]),
      render: (r) => <SeverityBadge severity={r.severity} />,
    },
    {
      key: 'category',
      header: 'Category',
      render: (r) => <span className="capitalize text-[var(--text-secondary)]">{r.category}</span>,
    },
    {
      key: 'impact',
      header: 'Est. impact',
      render: (r) => <span className="capitalize text-[var(--text-secondary)]">{r.estimatedImpact}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
  ];

  const pageCols: DataTableColumn<WebsitePage>[] = [
    {
      key: 'url',
      header: 'URL',
      sticky: true,
      sortable: true,
      sortValue: (p) => p.url,
      render: (p) => <span className="block max-w-[260px] truncate font-mono text-[12px]">{p.url}</span>,
    },
    {
      key: 'statusCode',
      header: 'Status',
      align: 'right',
      render: (p) => <span className="font-mono text-[12px] tabular-nums">{p.statusCode}</span>,
    },
    {
      key: 'title',
      header: 'Title',
      render: (p) => <span className="block max-w-[220px] truncate">{p.title ?? 'Missing title'}</span>,
    },
    {
      key: 'wordCount',
      header: 'Words',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.wordCount,
      render: (p) => <span className="tabular-nums">{formatNumber(p.wordCount)}</span>,
    },
    {
      key: 'indexable',
      header: 'Indexable',
      render: (p) => <StatusBadge status={p.indexable ? 'verified' : 'ignored'} />,
    },
    {
      key: 'issues',
      header: 'Issues',
      align: 'right',
      sortable: true,
      sortValue: (p) => p.issuesCount,
      render: (p) => <span className="tabular-nums">{p.issuesCount}</span>,
    },
  ];

  const kwCols: DataTableColumn<Keyword>[] = [
    {
      key: 'term',
      header: 'Keyword',
      sticky: true,
      sortable: true,
      sortValue: (k) => k.term,
      render: (k) => <span className="font-medium">{k.term}</span>,
    },
    {
      key: 'volume',
      header: 'Volume',
      align: 'right',
      sortable: true,
      sortValue: (k) => k.searchVolume ?? -1,
      render: (k) => <span className="tabular-nums">{formatNumber(k.searchVolume)}</span>,
    },
    {
      key: 'difficulty',
      header: 'Difficulty',
      align: 'right',
      render: (k) => <span className="tabular-nums">{k.difficulty ?? '—'}</span>,
    },
    {
      key: 'position',
      header: 'Position',
      align: 'right',
      sortable: true,
      sortValue: (k) => k.currentPosition ?? 999,
      render: (k) => <span className="tabular-nums">{k.currentPosition ?? '—'}</span>,
    },
    {
      key: 'change',
      header: 'Change',
      align: 'right',
      render: (k) => <TrendBadge delta={k.change} />,
    },
    {
      key: 'url',
      header: 'Target URL',
      render: (k) => (
        <span className="block max-w-[220px] truncate font-mono text-[12px] text-[var(--text-secondary)]">
          {k.targetUrl ?? '—'}
        </span>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (k) => <span className="text-[12px] text-[var(--text-muted)]">{k.source}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="SEO Intelligence"
        description="Technical crawl diagnostics, page metadata, keyword tracking, and prioritized fixes."
        actions={
          <RoleRestricted requiredRole="editor">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setCrawlOpen(true)}>
                <Play className="h-4 w-4" />
                Run crawl
              </Button>
            )}
          </RoleRestricted>
        }
      />

      <Tabs
        value={initialTab}
        onValueChange={(val) => setSearchParams({ tab: val })}
      >
        <TabsList>
          <TabsTrigger value="issues">Issues</TabsTrigger>
          <TabsTrigger value="pages">Pages</TabsTrigger>
          <TabsTrigger value="keywords">Keywords</TabsTrigger>
          <TabsTrigger value="technical">Technical</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="priority">Prioritized plan</TabsTrigger>
          <TabsTrigger value="crawls">Crawl history</TabsTrigger>
        </TabsList>

        {/* Issues Tab */}
        <TabsContent value="issues" className="space-y-4">
          <FilterBar
            search={issueSearch}
            onSearchChange={setIssueSearch}
            searchPlaceholder="Filter by issue or URL..."
          >
            <div className="flex flex-wrap items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
              {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`rounded-[5px] px-2.5 py-1 text-[12px] font-medium capitalize transition-colors cursor-pointer ${
                    severityFilter === sev
                      ? 'bg-[var(--bg)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>

            <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as IssueCategory | 'all')}>
              <SelectTrigger className="w-[140px]">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                <SelectItem value="technical">Technical</SelectItem>
                <SelectItem value="metadata">Metadata</SelectItem>
                <SelectItem value="indexability">Indexability</SelectItem>
                <SelectItem value="headings">Headings</SelectItem>
                <SelectItem value="links">Links</SelectItem>
                <SelectItem value="schema">Schema</SelectItem>
                <SelectItem value="media">Media</SelectItem>
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as IssueStatus | 'all')}>
              <SelectTrigger className="w-[130px]">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="in_progress">In progress</SelectItem>
                <SelectItem value="fixed">Fixed</SelectItem>
                <SelectItem value="ignored">Ignored</SelectItem>
              </SelectContent>
            </Select>
          </FilterBar>

          {issuesQuery.isError ? (
            <ErrorState message="Failed to load SEO issues." onRetry={() => issuesQuery.refetch()} />
          ) : (
            <DataTable
              rows={issues}
              columns={issueCols}
              getRowKey={(r) => r.id}
              onRowClick={(r) => setSelectedIssue(r)}
              loading={issuesQuery.isLoading}
              emptyTitle="No crawl issues found"
              emptyDescription="Run a website crawl to inspect indexability, metadata, canonicals, and schema errors."
              emptyActionLabel="Run crawl"
              onEmptyAction={() => setCrawlOpen(true)}
            />
          )}
        </TabsContent>

        {/* Pages Tab */}
        <TabsContent value="pages">
          <DataTable
            rows={pages}
            columns={pageCols}
            getRowKey={(p) => p.id}
            onRowClick={(p) => setSelectedPage(p)}
            loading={pagesQuery.isLoading}
            emptyTitle="No crawled pages yet"
            emptyDescription="Pages discovered during a crawl appear here with heading outlines, metadata, and link counts."
            emptyActionLabel="Run crawl"
            onEmptyAction={() => setCrawlOpen(true)}
          />
        </TabsContent>

        {/* Keywords Tab */}
        <TabsContent value="keywords" className="space-y-4">
          {!keywordsConfigured && !keywordsQuery.isLoading && (
            <SetupPrompt
              integrationName="Search Console or Keyword Provider"
              description="Connect Google Search Console or Bing Webmaster Tools for live query impressions and position data, or add target keywords manually."
              onConnect={() => navigate('/app/integrations')}
            />
          )}

          <div className="flex justify-end">
            <RoleRestricted requiredRole="editor">
              {(allowed) => (
                <Button variant="outline" size="sm" disabled={!allowed} onClick={() => setKwDialogOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Add keyword
                </Button>
              )}
            </RoleRestricted>
          </div>

          <DataTable
            rows={keywords}
            columns={kwCols}
            getRowKey={(k) => k.id}
            loading={keywordsQuery.isLoading}
            emptyTitle="No keywords tracked yet"
            emptyDescription="Add target keywords manually or connect Google Search Console to sync real queries."
            emptyActionLabel="Add keyword"
            onEmptyAction={() => setKwDialogOpen(true)}
          />
        </TabsContent>

        {/* Technical Tab */}
        <TabsContent value="technical">
          {!tech ? (
            <EmptyState
              title="Technical audit not run yet"
              description="Run a crawl to inspect robots.txt, sitemap.xml, canonical tags, redirect chains, and indexability."
              actionLabel="Run crawl"
              onAction={() => setCrawlOpen(true)}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Indexing & crawlability</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-[13px]">
                  <div className="flex justify-between border-b border-[var(--border)] pb-2">
                    <span className="text-[var(--text-secondary)]">Indexable pages</span>
                    <span className="font-mono font-medium tabular-nums">{formatNumber(tech.indexablePagesCount)}</span>
                  </div>
                  <div className="flex justify-between border-b border-[var(--border)] pb-2">
                    <span className="text-[var(--text-secondary)]">Non-indexable pages</span>
                    <span className="font-mono font-medium tabular-nums">{formatNumber(tech.nonIndexablePagesCount)}</span>
                  </div>
                  <div className="flex justify-between border-b border-[var(--border)] pb-2">
                    <span className="text-[var(--text-secondary)]">Redirect chains</span>
                    <span className="font-mono font-medium tabular-nums">{formatNumber(tech.redirectChainsCount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Canonical mismatches</span>
                    <span className="font-mono font-medium tabular-nums">{formatNumber(tech.canonicalMismatchesCount)}</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>robots.txt & sitemap.xml</CardTitle>
                  <CardDescription>
                    Sitemap: <span className="font-mono">{tech.sitemapUrl ?? 'Not found'}</span> ({formatNumber(tech.sitemapUrlsCount)} URLs)
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-[12px] leading-5 text-[var(--text-primary)] whitespace-pre-wrap">
                    {tech.robotsTxtPreview ?? 'No robots.txt detected'}
                  </pre>
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* Performance Tab */}
        <TabsContent value="performance">
          {!cwv?.measured ? (
            <EmptyState
              title="Core Web Vitals not measured yet"
              description="Field or lab Core Web Vitals (LCP, INP, CLS) appear once connected to Search Console / PageSpeed measurements."
              actionLabel="Connect Search Console"
              onAction={() => navigate('/app/integrations')}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Card>
                <CardHeader>
                  <CardTitle>LCP (Largest Contentful Paint)</CardTitle>
                  <CardDescription>{cwv.source}</CardDescription>
                </CardHeader>
                <CardContent className="font-display text-[28px] font-semibold tabular-nums">
                  {cwv.lcpSeconds}s
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>INP (Interaction to Next Paint)</CardTitle>
                  <CardDescription>{cwv.source}</CardDescription>
                </CardHeader>
                <CardContent className="font-display text-[28px] font-semibold tabular-nums">
                  {cwv.inpMs} ms
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>CLS (Cumulative Layout Shift)</CardTitle>
                  <CardDescription>{cwv.source}</CardDescription>
                </CardHeader>
                <CardContent className="font-display text-[28px] font-semibold tabular-nums">
                  {cwv.cls}
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* Prioritized Plan Tab */}
        <TabsContent value="priority" className="space-y-6">
          {prioritized.length === 0 ? (
            <EmptyState
              title="No prioritized recommendations yet"
              description="Run a crawl to generate an impact-versus-effort priority ranking."
              actionLabel="Run crawl"
              onAction={() => setCrawlOpen(true)}
            />
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-5">
                <CardHeader>
                  <CardTitle>Impact vs effort matrix</CardTitle>
                  <CardDescription>Open findings grouped by expected search impact and implementation effort</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-3 text-[12px]">
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                      <div className="font-semibold text-[var(--text-primary)]">Quick wins</div>
                      <div className="text-[var(--text-muted)]">High impact · Low effort</div>
                      <div className="mt-2 font-mono text-[20px] font-semibold tabular-nums">
                        {prioritized.filter((i) => i.estimatedImpact === 'high' && i.effort === 'low').length}
                      </div>
                    </div>
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                      <div className="font-semibold text-[var(--text-primary)]">Strategic work</div>
                      <div className="text-[var(--text-muted)]">High impact · Med/High effort</div>
                      <div className="mt-2 font-mono text-[20px] font-semibold tabular-nums">
                        {prioritized.filter((i) => i.estimatedImpact === 'high' && i.effort !== 'low').length}
                      </div>
                    </div>
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                      <div className="font-semibold text-[var(--text-primary)]">Easy hygiene</div>
                      <div className="text-[var(--text-muted)]">Med/Low impact · Low effort</div>
                      <div className="mt-2 font-mono text-[20px] font-semibold tabular-nums">
                        {prioritized.filter((i) => i.estimatedImpact !== 'high' && i.effort === 'low').length}
                      </div>
                    </div>
                    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                      <div className="font-semibold text-[var(--text-primary)]">Backlog</div>
                      <div className="text-[var(--text-muted)]">Lower impact · Higher effort</div>
                      <div className="mt-2 font-mono text-[20px] font-semibold tabular-nums">
                        {prioritized.filter((i) => i.estimatedImpact !== 'high' && i.effort !== 'low').length}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-7">
                <CardHeader>
                  <CardTitle>Ranked recommendation queue</CardTitle>
                </CardHeader>
                <CardContent className="divide-y divide-[var(--border)]">
                  {prioritized.map((item, idx) => (
                    <div key={item.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div>
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {idx + 1}. {item.title}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                          Impact: {item.estimatedImpact} · Effort: {item.effort} ·{' '}
                          <span className="font-mono">{item.affectedUrl}</span>
                        </div>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => setSelectedIssue(item)}>
                        Inspect
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* Crawl History Tab */}
        <TabsContent value="crawls">
          <CrawlHistorySection
            activeCrawl={activeCrawl}
            onClearActiveCrawl={() => setActiveCrawl(null)}
            onOpenRunDialog={() => setCrawlOpen(true)}
          />
        </TabsContent>
      </Tabs>

      {/* Issue Detail Drawer */}
      <Sheet open={Boolean(selectedIssue)} onOpenChange={(o) => !o && setSelectedIssue(null)}>
        <SheetContent>
          {selectedIssue && (
            <>
              <SheetHeader>
                <div className="mb-2 flex items-center gap-2">
                  <SeverityBadge severity={selectedIssue.severity} />
                  <StatusBadge status={selectedIssue.status} />
                </div>
                <SheetTitle>{selectedIssue.title}</SheetTitle>
                <div className="mt-1 font-mono text-[12px] text-[var(--text-muted)] break-all">
                  {selectedIssue.affectedUrl}
                </div>
              </SheetHeader>
              <SheetBody className="space-y-5 text-[13px]">
                <div>
                  <h4 className="font-semibold text-[var(--text-primary)]">Explanation</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">{selectedIssue.explanation}</p>
                </div>
                <div>
                  <h4 className="font-semibold text-[var(--text-primary)]">Why it matters</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">{selectedIssue.whyItMatters}</p>
                </div>
                <div>
                  <h4 className="font-semibold text-[var(--text-primary)]">Recommended solution</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">{selectedIssue.recommendedSolution}</p>
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <h4 className="font-semibold text-[var(--text-primary)]">Copy-ready fix</h4>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(selectedIssue.copyReadyFix);
                        setCopiedFix(true);
                        setTimeout(() => setCopiedFix(false), 1500);
                      }}
                    >
                      {copiedFix ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedFix ? 'Copied' : 'Copy snippet'}
                    </Button>
                  </div>
                  <pre className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-[12px] whitespace-pre-wrap break-all">
                    {selectedIssue.copyReadyFix}
                  </pre>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Estimated impact</div>
                    <div className="font-medium capitalize">{selectedIssue.estimatedImpact}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Source agent</div>
                    <div className="font-medium">{selectedIssue.detectedBy}</div>
                  </div>
                </div>

                <div>
                  <h4 className="mb-2 font-semibold text-[var(--text-primary)]">History</h4>
                  <div className="space-y-2 border-l border-[var(--border)] pl-3">
                    {selectedIssue.history.map((h, i) => (
                      <div key={i} className="text-[12px]">
                        <div className="text-[var(--text-primary)]">{h.note}</div>
                        <div className="text-[var(--text-muted)] tabular-nums">
                          {h.actor} · {formatDateTime(h.timestamp)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
                  <RoleRestricted requiredRole="editor">
                    {(allowed) => (
                      <>
                        <Button
                          size="sm"
                          disabled={!allowed || createTaskMutation.isPending}
                          onClick={() => createTaskMutation.mutate(selectedIssue)}
                        >
                          Create task
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!allowed || updateIssueMutation.isPending}
                          onClick={() =>
                            updateIssueMutation.mutate({ id: selectedIssue.id, status: 'fixed' })
                          }
                        >
                          Mark fixed (will be verified on next crawl)
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!allowed || updateIssueMutation.isPending}
                          onClick={() =>
                            updateIssueMutation.mutate({ id: selectedIssue.id, status: 'ignored' })
                          }
                        >
                          Ignore
                        </Button>
                      </>
                    )}
                  </RoleRestricted>
                </div>
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Page Detail Drawer */}
      <Sheet open={Boolean(selectedPage)} onOpenChange={(o) => !o && setSelectedPage(null)}>
        <SheetContent>
          {selectedPage && (
            <>
              <SheetHeader>
                <SheetTitle>Page inspection</SheetTitle>
                <div className="mt-1 font-mono text-[12px] text-[var(--text-muted)] break-all">
                  {selectedPage.url}
                </div>
              </SheetHeader>
              <SheetBody className="space-y-5 text-[13px]">
                <div>
                  <h4 className="font-semibold">Metadata</h4>
                  <div className="mt-2 space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                    <div>
                      <span className="text-[11px] text-[var(--text-muted)]">Title: </span>
                      <span>{selectedPage.title ?? 'Missing'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--text-muted)]">Meta description: </span>
                      <span>{selectedPage.metaDescription ?? 'Missing'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[var(--text-muted)]">Canonical: </span>
                      <span className="font-mono text-[12px]">{selectedPage.canonicalUrl ?? 'None'}</span>
                    </div>
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold">Heading outline</h4>
                  <ul className="mt-2 space-y-1.5">
                    {selectedPage.headingsOutline.map((h, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                          {h.level}
                        </span>
                        <span>{h.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="grid grid-cols-3 gap-3 rounded-[8px] border border-[var(--border)] p-3 text-center">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Internal links</div>
                    <div className="font-mono text-[16px] font-semibold tabular-nums">{selectedPage.internalLinksCount}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">External links</div>
                    <div className="font-mono text-[16px] font-semibold tabular-nums">{selectedPage.externalLinksCount}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Imgs missing alt</div>
                    <div className="font-mono text-[16px] font-semibold tabular-nums">{selectedPage.imagesMissingAlt}</div>
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold">Schema types detected</h4>
                  <p className="mt-1 text-[var(--text-secondary)]">
                    {selectedPage.schemaTypesFound.length > 0
                      ? selectedPage.schemaTypesFound.join(', ')
                      : 'None detected'}
                  </p>
                </div>
              </SheetBody>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Add Keyword Dialog */}
      <Dialog open={kwDialogOpen} onOpenChange={setKwDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add target keyword</DialogTitle>
            <DialogDescription>
              Track a search query against a target URL on your website.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={kwForm.handleSubmit((v) => addKeywordMutation.mutate(v))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="kw-term">Keyword phrase</Label>
              <Input id="kw-term" placeholder="managed kubernetes india" {...kwForm.register('term')} />
              {kwForm.formState.errors.term && (
                <p className="text-[12px] text-[var(--critical)]">{kwForm.formState.errors.term.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="kw-url">Target URL (optional)</Label>
              <Input id="kw-url" placeholder="https://yourdomain.com/page" className="font-mono" {...kwForm.register('targetUrl')} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setKwDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={addKeywordMutation.isPending}>
                Save keyword
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <RunCrawlDialog
        open={crawlOpen}
        onOpenChange={setCrawlOpen}
        onStarted={(job) => {
          setActiveCrawl(job);
          setSearchParams({ tab: 'crawls' });
        }}
      />
    </div>
  );
}
