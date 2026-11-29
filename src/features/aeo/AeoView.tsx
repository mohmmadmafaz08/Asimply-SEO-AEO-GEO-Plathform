import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Check, Info, Plus, Sparkles, X } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Textarea } from '@/src/components/ui/textarea';
import { Checkbox } from '@/src/components/ui/checkbox';
import { ScoreCard } from '@/src/components/shared/MetricCards';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { StatusBadge } from '@/src/components/shared/Badges';
import { DiffViewer } from '@/src/components/shared/DiffViewer';
import { EmptyState } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { aeoApi } from '@/src/lib/api/aeoApi';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { useAppSession } from '@/src/lib/session';
import type { AeoQuestion } from '@/src/lib/types';

const factSchema = z.object({
  label: z.string().min(2, 'Enter a short topic label'),
  factText: z.string().min(10, 'Provide a verifiable factual statement'),
  verifiedByUser: z.boolean().refine((v) => v, 'You must confirm this fact is accurate'),
});

export function AeoView() {
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [targetFaqUrl, setTargetFaqUrl] = useState('/');
  const [editingFaqId, setEditingFaqId] = useState<string | null>(null);
  const [editingAnswer, setEditingAnswer] = useState('');

  const breakdownQuery = useQuery({
    queryKey: ['aeo', 'breakdown', projectId],
    queryFn: () => aeoApi.getBreakdown(projectId),
    enabled: Boolean(projectId),
  });

  const questionsQuery = useQuery({
    queryKey: ['aeo', 'questions', projectId],
    queryFn: () => aeoApi.getQuestions(projectId),
    enabled: Boolean(projectId),
  });

  const pagesQuery = useQuery({
    queryKey: ['aeo', 'pages', projectId],
    queryFn: () => aeoApi.getPageAnalyses(projectId),
    enabled: Boolean(projectId),
  });

  const factsQuery = useQuery({
    queryKey: ['aeo', 'facts', projectId],
    queryFn: () => aeoApi.getBusinessFacts(projectId),
    enabled: Boolean(projectId),
  });

  const faqsQuery = useQuery({
    queryKey: ['aeo', 'faqs', projectId],
    queryFn: () => aeoApi.getFaqOpportunities(projectId),
    enabled: Boolean(projectId),
  });

  const schemaQuery = useQuery({
    queryKey: ['aeo', 'schema', projectId],
    queryFn: () => aeoApi.getSchemaValidations(projectId),
    enabled: Boolean(projectId),
  });

  const factForm = useForm<z.infer<typeof factSchema>>({
    resolver: zodResolver(factSchema),
    defaultValues: { label: '', factText: '', verifiedByUser: false },
  });

  const addFactMutation = useMutation({
    mutationFn: (vals: z.infer<typeof factSchema>) => aeoApi.addBusinessFact(projectId, vals),
    onSuccess: () => {
      toast.success('Verified business fact saved');
      factForm.reset({ label: '', factText: '', verifiedByUser: false });
      queryClient.invalidateQueries({ queryKey: ['aeo', 'facts'] });
    },
  });

  const generateFaqMutation = useMutation({
    mutationFn: () => aeoApi.generateFaqFromFacts(projectId, verifiedFacts, targetFaqUrl),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success('FAQ draft generated from verified business facts');
        queryClient.invalidateQueries({ queryKey: ['aeo', 'faqs'] });
      } else {
        toast.error(res.error?.message ?? 'Could not generate FAQ');
      }
    },
  });

  const updateFaqMutation = useMutation({
    mutationFn: (payload: { id: string; status: 'approved' | 'rejected' | 'draft'; draftAnswer?: string }) =>
      aeoApi.updateFaqStatus(payload.id, payload.status, payload.draftAnswer),
    onSuccess: () => {
      setEditingFaqId(null);
      toast.success('FAQ draft updated');
      queryClient.invalidateQueries({ queryKey: ['aeo', 'faqs'] });
    },
  });

  const createContentMutation = useMutation({
    mutationFn: (q: AeoQuestion) =>
      autopilotApi.createContentAsset(projectId, {
        title: q.question,
        targetKeywordOrQuestion: q.question,
        searchIntent: q.intent,
        audience: activeProject?.businessContext?.targetAudience ?? 'Prospective buyers',
      }),
    onSuccess: () => {
      toast.success('Draft created in Content Studio');
      navigate('/app/content');
    },
  });

  const breakdown = breakdownQuery.data?.data;
  const questions = questionsQuery.data?.data ?? [];
  const pageAnalyses = pagesQuery.data?.data ?? [];
  const facts = factsQuery.data?.data ?? [];
  const verifiedFacts = facts.filter((f) => f.verifiedByUser);
  const faqs = faqsQuery.data?.data ?? [];
  const schemaItems = schemaQuery.data?.data ?? [];

  const questionCols: DataTableColumn<AeoQuestion>[] = [
    {
      key: 'question',
      header: 'Researched question',
      sticky: true,
      render: (q) => <span className="font-medium text-[var(--text-primary)]">{q.question}</span>,
    },
    {
      key: 'intent',
      header: 'Intent',
      render: (q) => <span className="capitalize text-[var(--text-secondary)]">{q.intent}</span>,
    },
    {
      key: 'coverage',
      header: 'Coverage',
      render: (q) => <StatusBadge status={q.coverageStatus} />,
    },
    {
      key: 'url',
      header: 'Best matching URL',
      render: (q) => (
        <span className="block max-w-[220px] truncate font-mono text-[12px] text-[var(--text-secondary)]">
          {q.bestMatchingUrl ?? '—'}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (q) => (
        <RoleRestricted requiredRole="editor">
          {(allowed) => (
            <Button
              variant="outline"
              size="sm"
              disabled={!allowed || createContentMutation.isPending}
              onClick={() => createContentMutation.mutate(q)}
            >
              Create content
            </Button>
          )}
        </RoleRestricted>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="AEO Intelligence"
        description="Answer Engine Optimization: question coverage, concise answer structure, verified FAQs, and JSON-LD schema."
      />

      <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
        <span>
          Structured data helps machines understand content. It does not guarantee featured snippets or AI citations.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <ScoreCard
          title="AEO Readiness"
          score={breakdown?.overallScore ?? null}
          measuredLabel={breakdown?.overallScore !== null ? 'Overall' : undefined}
          loading={breakdownQuery.isLoading}
        />
        <ScoreCard
          title="Question coverage"
          score={breakdown?.questionCoverage ?? null}
          loading={breakdownQuery.isLoading}
        />
        <ScoreCard
          title="Content structure"
          score={breakdown?.contentStructure ?? null}
          loading={breakdownQuery.isLoading}
        />
        <ScoreCard
          title="Readability"
          score={breakdown?.readability ?? null}
          loading={breakdownQuery.isLoading}
        />
        <ScoreCard
          title="Structured data"
          score={breakdown?.structuredData ?? null}
          loading={breakdownQuery.isLoading}
        />
      </div>

      <Tabs defaultValue="questions">
        <TabsList>
          <TabsTrigger value="questions">Questions</TabsTrigger>
          <TabsTrigger value="page-analysis">Page analysis</TabsTrigger>
          <TabsTrigger value="faqs">FAQ opportunities</TabsTrigger>
          <TabsTrigger value="schema">Schema</TabsTrigger>
        </TabsList>

        <TabsContent value="questions">
          <DataTable
            rows={questions}
            columns={questionCols}
            getRowKey={(q) => q.id}
            loading={questionsQuery.isLoading}
            emptyTitle="No researched questions yet"
            emptyDescription="Run a crawl and configure your business context to map customer questions against existing pages."
            emptyActionLabel="Run crawl in SEO"
            onEmptyAction={() => navigate('/app/seo')}
          />
        </TabsContent>

        <TabsContent value="page-analysis" className="space-y-4">
          {pageAnalyses.length === 0 ? (
            <EmptyState
              title="No page answer-readiness analysis yet"
              description="Crawl your website first to evaluate heading structure and concise answer readiness."
              actionLabel="Go to SEO Crawler"
              onAction={() => navigate('/app/seo')}
            />
          ) : (
            pageAnalyses.map((item) => (
              <Card key={item.id}>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <div>
                    <CardTitle className="font-mono text-[14px]">{item.url}</CardTitle>
                    <CardDescription>Answer readiness score: {item.answerReadinessScore} / 100</CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-[13px]">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">Concise-answer recommendation</div>
                    <p className="mt-0.5 text-[var(--text-secondary)]">{item.conciseAnswerRecommendation}</p>
                  </div>
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">Suggested question-based headings</div>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
                      {item.suggestedHeadings.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>

        <TabsContent value="faqs" className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Business Facts Panel */}
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>Verified business facts</CardTitle>
                <CardDescription>
                  FAQ drafts are generated strictly from facts you confirm below—never invented.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={factForm.handleSubmit((v) => addFactMutation.mutate(v))} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="fact-label">Topic</Label>
                    <Input id="fact-label" placeholder="e.g. Data Residency or Refund Policy" {...factForm.register('label')} />
                    {factForm.formState.errors.label && (
                      <p className="text-[12px] text-[var(--critical)]">{factForm.formState.errors.label.message}</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="fact-text">Verified factual statement</Label>
                    <Textarea id="fact-text" placeholder="State the exact verified policy, SLA, location, or specification..." {...factForm.register('factText')} />
                    {factForm.formState.errors.factText && (
                      <p className="text-[12px] text-[var(--critical)]">{factForm.formState.errors.factText.message}</p>
                    )}
                  </div>
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="fact-confirm"
                      checked={factForm.watch('verifiedByUser')}
                      onCheckedChange={(v) => factForm.setValue('verifiedByUser', Boolean(v))}
                    />
                    <Label htmlFor="fact-confirm" className="text-[12px] font-normal text-[var(--text-secondary)]">
                      I confirm this business fact is accurate and approved for public FAQ content.
                    </Label>
                  </div>
                  {factForm.formState.errors.verifiedByUser && (
                    <p className="text-[12px] text-[var(--critical)]">{factForm.formState.errors.verifiedByUser.message}</p>
                  )}
                  <RoleRestricted requiredRole="editor">
                    {(allowed) => (
                      <Button type="submit" size="sm" disabled={!allowed || addFactMutation.isPending}>
                        <Plus className="h-3.5 w-3.5" />
                        Add verified fact
                      </Button>
                    )}
                  </RoleRestricted>
                </form>

                <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-3">
                  {facts.length === 0 ? (
                    <p className="py-2 text-[12px] text-[var(--text-muted)]">
                      No business facts added yet.
                    </p>
                  ) : (
                    facts.map((fact) => (
                      <div key={fact.id} className="py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-[var(--text-primary)]">{fact.label}</span>
                          <StatusBadge status={fact.verifiedByUser ? 'verified' : 'pending'} />
                        </div>
                        <p className="mt-1 text-[12px] text-[var(--text-secondary)]">{fact.factText}</p>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>

            {/* FAQ Opportunities Panel */}
            <div className="space-y-4 lg:col-span-7">
              <Card>
                <CardHeader>
                  <CardTitle>Generate FAQ drafts</CardTitle>
                  <CardDescription>
                    {verifiedFacts.length === 0
                      ? 'Generation is disabled until at least one verified business fact exists.'
                      : `${verifiedFacts.length} verified fact(s) available for grounded FAQ generation.`}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="faq-target-url">Target page path</Label>
                    <Input
                      id="faq-target-url"
                      value={targetFaqUrl}
                      onChange={(e) => setTargetFaqUrl(e.target.value)}
                      className="font-mono"
                      placeholder="/pricing"
                    />
                  </div>
                  <RoleRestricted requiredRole="editor">
                    {(allowed) => (
                      <Button
                        disabled={!allowed || verifiedFacts.length === 0 || generateFaqMutation.isPending}
                        onClick={() => generateFaqMutation.mutate()}
                      >
                        <Sparkles className="h-4 w-4" />
                        {generateFaqMutation.isPending ? 'Generating...' : 'Generate FAQ from facts'}
                      </Button>
                    )}
                  </RoleRestricted>
                </CardContent>
              </Card>

              {faqs.length === 0 ? (
                <EmptyState
                  title="No FAQ drafts yet"
                  description="Add and confirm at least one business fact on the left, then generate grounded FAQ drafts for review."
                />
              ) : (
                faqs.map((faq) => (
                  <Card key={faq.id}>
                    <CardHeader className="flex flex-row items-start justify-between gap-2">
                      <div>
                        <CardTitle>{faq.question}</CardTitle>
                        <CardDescription className="font-mono text-[12px]">{faq.targetUrl}</CardDescription>
                      </div>
                      <StatusBadge status={faq.status} />
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {editingFaqId === faq.id ? (
                        <div className="space-y-2">
                          <Textarea
                            value={editingAnswer}
                            onChange={(e) => setEditingAnswer(e.target.value)}
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              onClick={() =>
                                updateFaqMutation.mutate({
                                  id: faq.id,
                                  status: faq.status,
                                  draftAnswer: editingAnswer,
                                })
                              }
                            >
                              Save edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingFaqId(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
                          {faq.draftAnswer}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingFaqId(faq.id);
                            setEditingAnswer(faq.draftAnswer);
                          }}
                        >
                          Edit draft
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => updateFaqMutation.mutate({ id: faq.id, status: 'approved' })}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => updateFaqMutation.mutate({ id: faq.id, status: 'rejected' })}
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="schema" className="space-y-4">
          {schemaItems.length === 0 ? (
            <EmptyState
              title="No schema inspection results yet"
              description="Run a website crawl to extract existing JSON-LD blocks and generate validated schema suggestions."
              actionLabel="Run crawl"
              onAction={() => navigate('/app/seo')}
            />
          ) : (
            schemaItems.map((item) => (
              <Card key={item.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="font-mono text-[14px]">{item.url}</CardTitle>
                    <span className="text-[12px] text-[var(--text-secondary)]">
                      Suggested: {item.suggestedType}
                    </span>
                  </div>
                  {(item.errors.length > 0 || item.warnings.length > 0) && (
                    <CardDescription>
                      {item.errors.join(' · ')} {item.warnings.join(' · ')}
                    </CardDescription>
                  )}
                </CardHeader>
                <CardContent>
                  <DiffViewer
                    before={item.currentJsonLd}
                    after={item.suggestedJsonLd}
                    beforeLabel="Detected JSON-LD"
                    afterLabel={`Suggested ${item.suggestedType} JSON-LD`}
                  />
                </CardContent>
              </Card>
            ))
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
