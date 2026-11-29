import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Info, Play, Plus } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Switch } from '@/src/components/ui/switch';
import { Checkbox } from '@/src/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { ScoreCard, StatCard } from '@/src/components/shared/MetricCards';
import { EstimateBadge, StatusBadge } from '@/src/components/shared/Badges';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { EmptyState } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { geoApi } from '@/src/lib/api/geoApi';
import { integrationsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { APP_CONFIG } from '@/src/lib/config';
import { formatDateTime, formatPercent } from '@/src/lib/utils';
import type { AiCitation, AiPrompt } from '@/src/lib/types';

const promptSchema = z.object({
  promptText: z.string().min(8, 'Enter a realistic buyer or user prompt'),
  topicTag: z.string().min(2, 'Enter a topic tag'),
  sampleCount: z.number().min(2).max(5),
});

export function GeoView() {
  const { activeProject, activeOrg } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const queryClient = useQueryClient();

  const [testOpen, setTestOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [selectedProviders, setSelectedProviders] = useState<('OpenAI' | 'Gemini' | 'Perplexity')[]>(['OpenAI', 'Gemini']);
  const [samplesPerPrompt, setSamplesPerPrompt] = useState('3');

  const summaryQuery = useQuery({
    queryKey: ['geo', 'summary', projectId],
    queryFn: () => geoApi.getSummary(projectId),
    enabled: Boolean(projectId),
  });

  const promptsQuery = useQuery({
    queryKey: ['geo', 'prompts', projectId],
    queryFn: () => geoApi.getPrompts(projectId),
    enabled: Boolean(projectId),
  });

  const runsQuery = useQuery({
    queryKey: ['geo', 'runs', projectId],
    queryFn: () => geoApi.getRuns(projectId),
    enabled: Boolean(projectId),
  });

  const integrationsQuery = useQuery({
    queryKey: ['integrations', projectId],
    queryFn: () => integrationsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const promptForm = useForm<z.infer<typeof promptSchema>>({
    resolver: zodResolver(promptSchema),
    defaultValues: { promptText: '', topicTag: '', sampleCount: 3 },
  });

  const addPromptMutation = useMutation({
    mutationFn: (vals: z.infer<typeof promptSchema>) => geoApi.addPrompt(projectId, vals),
    onSuccess: () => {
      toast.success('Prompt added to library');
      promptForm.reset({ promptText: '', topicTag: '', sampleCount: 3 });
      setPromptOpen(false);
      queryClient.invalidateQueries({ queryKey: ['geo', 'prompts'] });
    },
  });

  const togglePromptMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => geoApi.togglePrompt(id, enabled),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['geo', 'prompts'] }),
  });

  const runTestMutation = useMutation({
    mutationFn: () =>
      geoApi.runVisibilityTest({
        projectId,
        providers: selectedProviders,
        promptIds: prompts.filter((p) => p.enabled).map((p) => p.id),
        samplesPerPrompt: Number(samplesPerPrompt),
      }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success('GEO visibility test completed');
        setTestOpen(false);
        queryClient.invalidateQueries({ queryKey: ['geo'] });
      } else {
        toast.error(res.error?.message ?? 'Unable to run visibility test');
      }
    },
  });

  const summary = summaryQuery.data?.data;
  const prompts = promptsQuery.data?.data ?? [];
  const runs = runsQuery.data?.data ?? [];
  const integrations = integrationsQuery.data?.data ?? [];

  const providerStatus = {
    OpenAI: integrations.find((i) => i.provider === 'openai_api')?.status === 'connected',
    Gemini: integrations.find((i) => i.provider === 'gemini_api')?.status === 'connected',
    Perplexity: integrations.find((i) => i.provider === 'perplexity_api')?.status === 'connected',
  };

  const plan = APP_CONFIG.plans.find((p) => p.id === (activeOrg?.planId ?? 'starter')) ?? APP_CONFIG.plans[0];
  const enabledPromptsCount = prompts.filter((p) => p.enabled).length;
  const estimatedCheckUnits = enabledPromptsCount * selectedProviders.length * Number(samplesPerPrompt);

  const citationCols: DataTableColumn<AiCitation>[] = [
    {
      key: 'domain',
      header: 'Source domain',
      render: (c) => <span className="font-medium">{c.domain}</span>,
    },
    {
      key: 'url',
      header: 'Cited URL',
      render: (c) => <span className="block max-w-md truncate font-mono text-[12px] text-[var(--text-secondary)]">{c.url}</span>,
    },
    {
      key: 'freq',
      header: 'Sampled citations',
      align: 'right',
      render: (c) => <span className="tabular-nums">{c.frequency}</span>,
    },
  ];

  const promptCols: DataTableColumn<AiPrompt>[] = [
    {
      key: 'prompt',
      header: 'Tracked prompt',
      sticky: true,
      render: (p) => <span className="font-medium">{p.promptText}</span>,
    },
    {
      key: 'topic',
      header: 'Topic',
      render: (p) => <span className="text-[var(--text-secondary)]">{p.topicTag}</span>,
    },
    {
      key: 'source',
      header: 'Origin',
      render: (p) => <span className="capitalize text-[var(--text-muted)]">{p.source}</span>,
    },
    {
      key: 'samples',
      header: 'Repeat samples',
      align: 'right',
      render: (p) => <span className="tabular-nums">{p.sampleCount}</span>,
    },
    {
      key: 'enabled',
      header: 'Enabled',
      align: 'right',
      render: (p) => (
        <Switch
          checked={p.enabled}
          onCheckedChange={(v) => togglePromptMutation.mutate({ id: p.id, enabled: v })}
          aria-label={`Toggle prompt ${p.promptText}`}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="GEO Intelligence"
        description="Generative Engine Optimization: repeated-sample visibility across ChatGPT, Gemini, and Perplexity."
        actions={
          <RoleRestricted requiredRole="editor">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setTestOpen(true)}>
                <Play className="h-4 w-4" />
                Run visibility test
              </Button>
            )}
          </RoleRestricted>
        }
      />

      {/* Mandatory Persistent Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 px-4 py-3 text-[13px] text-[var(--text-primary)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
        <span>
          AI answers are variable. These are repeated-sample estimates, not rankings.
        </span>
      </div>

      {/* Estimated KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ScoreCard
          title="AI Visibility Score"
          score={summary?.aiVisibilityScore ?? null}
          isEstimate
          metaText={
            summary?.lastTestedAt
              ? `${summary.providersTested.join(', ')} · ${summary.lastSampleCount ?? 0} samples · ${formatDateTime(summary.lastTestedAt)}`
              : undefined
          }
          ctaLabel="Run visibility test"
          onCtaClick={() => setTestOpen(true)}
          loading={summaryQuery.isLoading}
        />
        <StatCard
          label="Brand mention rate"
          value={summary?.brandMentionRate !== null && summary?.brandMentionRate !== undefined ? formatPercent(summary.brandMentionRate) : null}
          isEstimate
          subtext={summary?.lastSampleCount ? `Across ${summary.lastSampleCount} samples` : 'Not sampled yet'}
          loading={summaryQuery.isLoading}
        />
        <StatCard
          label="Citation rate"
          value={summary?.citationRate !== null && summary?.citationRate !== undefined ? formatPercent(summary.citationRate) : null}
          isEstimate
          subtext={summary?.lastTestedAt ? formatDateTime(summary.lastTestedAt) : 'Not sampled yet'}
          loading={summaryQuery.isLoading}
        />
        <StatCard
          label="Tracked prompts"
          value={prompts.length}
          subtext={`${enabledPromptsCount} enabled for sampling`}
          loading={promptsQuery.isLoading}
        />
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Visibility overview</TabsTrigger>
          <TabsTrigger value="prompts">Prompt library</TabsTrigger>
          <TabsTrigger value="runs">Run details & samples</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          {!summary?.lastTestedAt ? (
            <EmptyState
              title="No AI visibility tests recorded yet"
              description="Add buyer prompts and run a repeated-sample visibility test across configured providers."
              actionLabel="Run visibility test"
              onAction={() => setTestOpen(true)}
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <Card className="lg:col-span-7">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle>Mention & citation rate trend</CardTitle>
                      <EstimateBadge />
                    </div>
                    <CardDescription>
                      Sampled estimates over time ({summary.providersTested.join(', ')})
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={summary.trend}>
                          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="date" tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} unit="%" />
                          <RechartsTooltip
                            contentStyle={{
                              backgroundColor: 'var(--surface-elevated)',
                              border: '1px solid var(--border)',
                              borderRadius: '8px',
                              fontSize: '12px',
                            }}
                          />
                          <Line type="monotone" dataKey="mentionRate" name="Mention rate (%)" stroke="var(--accent)" strokeWidth={2} />
                          <Line type="monotone" dataKey="citationRate" name="Citation rate (%)" stroke="var(--text-muted)" strokeWidth={1.5} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>

                <Card className="lg:col-span-5">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle>Competitor share of mentions</CardTitle>
                      <EstimateBadge />
                    </div>
                    <CardDescription>Sampled across {summary.lastSampleCount} responses</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {summary.competitorShare.map((c) => (
                      <div key={c.name} className="space-y-1">
                        <div className="flex justify-between text-[13px]">
                          <span className="font-medium">{c.name}</span>
                          <span className="tabular-nums text-[var(--text-secondary)]">
                            {formatPercent(c.mentionRate)} mentions · {formatPercent(c.citationRate)} cited
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${Math.min(100, c.mentionRate)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Questions where brand appears</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-[var(--text-secondary)]">
                      {summary.brandAppearsQuestions.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Competitors appear, brand absent</CardTitle>
                  </CardHeader>
                  <CardContent className="divide-y divide-[var(--border)]">
                    {summary.competitorOnlyQuestions.map((item, i) => (
                      <div key={i} className="py-2.5 first:pt-0 last:pb-0 text-[13px]">
                        <div className="font-medium text-[var(--text-primary)]">{item.question}</div>
                        <div className="text-[12px] text-[var(--text-muted)]">
                          Competitors mentioned: {item.competitors.join(', ')}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </div>

              <div>
                <h3 className="mb-3 text-[15px] font-medium text-[var(--text-primary)]">
                  Most frequently cited sources
                </h3>
                <DataTable
                  rows={summary.topCitedSources}
                  columns={citationCols}
                  getRowKey={(c) => c.url}
                />
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="prompts" className="space-y-4">
          <div className="flex justify-end">
            <RoleRestricted requiredRole="editor">
              {(allowed) => (
                <Button variant="outline" size="sm" disabled={!allowed} onClick={() => setPromptOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  Add prompt
                </Button>
              )}
            </RoleRestricted>
          </div>
          <DataTable
            rows={prompts}
            columns={promptCols}
            getRowKey={(p) => p.id}
            loading={promptsQuery.isLoading}
            emptyTitle="No tracked prompts yet"
            emptyDescription="Add prompts that reflect how buyers ask AI assistants about your category."
            emptyActionLabel="Add prompt"
            onEmptyAction={() => setPromptOpen(true)}
          />
        </TabsContent>

        <TabsContent value="runs" className="space-y-4">
          {runs.length === 0 ? (
            <EmptyState
              title="No sample run logs yet"
              description="Individual provider responses, sample variability, and cited URLs will appear here."
              actionLabel="Run visibility test"
              onAction={() => setTestOpen(true)}
            />
          ) : (
            runs.map((run) => (
              <Card key={run.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Run {run.id}</CardTitle>
                      <CardDescription>
                        {formatDateTime(run.createdAt)} · Providers: {run.providers.join(', ')} ·{' '}
                        {run.promptsCount} prompts × {run.samplesPerPrompt} samples
                      </CardDescription>
                    </div>
                    <EstimateBadge />
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {run.responses.map((resp) => (
                    <div
                      key={resp.id}
                      className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-medium text-[var(--text-primary)]">
                          {resp.provider} ({resp.model}) · Sample {resp.sampleNumber} of {resp.totalSamples}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                            {formatDateTime(resp.testedAt)}
                          </span>
                          <StatusBadge status={resp.brandMentioned ? 'verified' : 'ignored'} />
                        </div>
                      </div>
                      <div className="mt-2 font-mono text-[12px] text-[var(--text-secondary)]">
                        Prompt: “{resp.promptText}”
                      </div>
                      <p className="mt-2.5 leading-5 text-[var(--text-primary)]">{resp.answerText}</p>
                      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                        <span>Brand mentioned: {resp.brandMentioned ? 'Yes' : 'No'}</span>
                        <span>Competitors: {resp.competitorsMentioned.length > 0 ? resp.competitorsMentioned.join(', ') : 'None'}</span>
                        <span>Context: {resp.prominenceContext}</span>
                      </div>
                      {resp.citedSources.length > 0 && (
                        <div className="mt-2 text-[12px]">
                          <span className="text-[var(--text-muted)]">Cited sources: </span>
                          <span className="font-mono text-[var(--text-secondary)]">
                            {resp.citedSources.join(', ')}
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>
      </Tabs>

      {/* Run Visibility Test Dialog */}
      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run GEO visibility test</DialogTitle>
            <DialogDescription>
              Run repeated samples across configured AI providers to estimate brand mention and citation rates.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-[13px]">
            <div>
              <Label className="mb-2 block">Providers</Label>
              <div className="space-y-2">
                {(['OpenAI', 'Gemini', 'Perplexity'] as const).map((prov) => {
                  const configured = providerStatus[prov];
                  const checked = selectedProviders.includes(prov);
                  return (
                    <div
                      key={prov}
                      className="flex items-center justify-between rounded-[7px] border border-[var(--border)] px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) =>
                            setSelectedProviders((prev) =>
                              v ? [...prev, prov] : prev.filter((p) => p !== prov)
                            )
                          }
                        />
                        <span className="font-medium">{prov}</span>
                      </div>
                      <StatusBadge status={configured ? 'connected' : 'not_connected'} />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Samples per prompt (2–5)</Label>
              <Select value={samplesPerPrompt} onValueChange={setSamplesPerPrompt}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2 samples per prompt</SelectItem>
                  <SelectItem value="3">3 samples per prompt</SelectItem>
                  <SelectItem value="4">4 samples per prompt</SelectItem>
                  <SelectItem value="5">5 samples per prompt</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="rounded-[7px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] text-[var(--text-secondary)]">
              Estimated usage: <strong className="tabular-nums">{estimatedCheckUnits}</strong> check units
              (Plan limit: <span className="tabular-nums">{plan.limits.aiVisibilityChecksPerMonth}</span> / mo).
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestOpen(false)}>
              Cancel
            </Button>
            <Button disabled={runTestMutation.isPending} onClick={() => runTestMutation.mutate()}>
              {runTestMutation.isPending ? 'Sampling...' : 'Start test run'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Prompt Dialog */}
      <Dialog open={promptOpen} onOpenChange={setPromptOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add GEO prompt</DialogTitle>
            <DialogDescription>Track how AI assistants answer a specific category or comparison prompt.</DialogDescription>
          </DialogHeader>
          <form onSubmit={promptForm.handleSubmit((v) => addPromptMutation.mutate(v))} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="geo-prompt">Prompt text</Label>
              <Input id="geo-prompt" placeholder="Compare B2B cloud monitoring tools in India" {...promptForm.register('promptText')} />
              {promptForm.formState.errors.promptText && (
                <p className="text-[12px] text-[var(--critical)]">{promptForm.formState.errors.promptText.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="geo-topic">Topic tag</Label>
              <Input id="geo-topic" placeholder="Observability" {...promptForm.register('topicTag')} />
              {promptForm.formState.errors.topicTag && (
                <p className="text-[12px] text-[var(--critical)]">{promptForm.formState.errors.topicTag.message}</p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPromptOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={addPromptMutation.isPending}>
                Save prompt
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
