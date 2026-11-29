import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Copy, FileCode, Plus, Send } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Textarea } from '@/src/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { StatusBadge } from '@/src/components/shared/Badges';
import { EmptyState } from '@/src/components/shared/States';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { integrationsApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime } from '@/src/lib/utils';
import type { ContentAsset } from '@/src/lib/types';

const createSchema = z.object({
  title: z.string().min(4, 'Enter a working article or page title'),
  targetKeywordOrQuestion: z.string().min(3, 'Enter target keyword or question'),
  searchIntent: z.string().min(2, 'Specify search intent'),
  audience: z.string().min(2, 'Specify target audience'),
});

export function ContentStudioView() {
  const { activeProject } = useAppSession();
  const projectId = activeProject?.id ?? '';
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const assetsQuery = useQuery({
    queryKey: ['content', projectId],
    queryFn: () => autopilotApi.getContentAssets(projectId),
    enabled: Boolean(projectId),
  });

  const integrationsQuery = useQuery({
    queryKey: ['integrations', projectId],
    queryFn: () => integrationsApi.list(projectId),
    enabled: Boolean(projectId),
  });

  const assets = assetsQuery.data?.data ?? [];
  const activeAsset = assets.find((a) => a.id === selectedId) ?? assets[0] ?? null;

  useEffect(() => {
    if (activeAsset) {
      setTitleDraft(activeAsset.title);
      setBodyDraft(activeAsset.bodyMarkdown);
    }
  }, [activeAsset?.id]);

  const wpConnected =
    integrationsQuery.data?.data?.find((i) => i.provider === 'wordpress')?.status === 'connected';

  const form = useForm<z.infer<typeof createSchema>>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      title: '',
      targetKeywordOrQuestion: '',
      searchIntent: 'Informational',
      audience: '',
    },
  });

  const createMutation = useMutation({
    mutationFn: (vals: z.infer<typeof createSchema>) => autopilotApi.createContentAsset(projectId, vals),
    onSuccess: (res) => {
      if (res.ok && res.data) {
        toast.success('Content draft created');
        setSelectedId(res.data.id);
        setCreateOpen(false);
        form.reset();
        queryClient.invalidateQueries({ queryKey: ['content'] });
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<ContentAsset> }) =>
      autopilotApi.updateContentAsset(id, patch),
    onSuccess: () => {
      toast.success('Draft saved');
      queryClient.invalidateQueries({ queryKey: ['content'] });
    },
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => autopilotApi.publishToWordPress(id),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`Published to WordPress: ${res.data?.publishedUrl}`);
        if (activeAsset) {
          updateMutation.mutate({ id: activeAsset.id, patch: { status: 'published' } });
        }
      } else {
        toast.error(res.error?.message ?? 'Publishing failed');
      }
    },
  });

  const canPublishToWp =
    wpConnected &&
    activeAsset !== null &&
    (activeAsset.status === 'approved' || activeAsset.status === 'ready_to_publish');

  const handleCopyMarkdown = async () => {
    await navigator.clipboard?.writeText(`# ${titleDraft}\n\n${bodyDraft}`);
    toast.success('Copied Markdown to clipboard');
  };

  const handleCopyHtml = async () => {
    const html = `<h1>${titleDraft}</h1>\n<article>\n${bodyDraft
      .split('\n\n')
      .map((p) => (p.startsWith('## ') ? `<h2>${p.slice(3)}</h2>` : `<p>${p}</p>`))
      .join('\n')}\n</article>`;
    await navigator.clipboard?.writeText(html);
    toast.success('Copied HTML to clipboard');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Content Studio"
        description="Structured briefs, editor, and approval workflow for search and answer-ready pages."
        actions={
          <RoleRestricted requiredRole="editor">
            {(allowed) => (
              <Button disabled={!allowed} onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                New draft
              </Button>
            )}
          </RoleRestricted>
        }
      />

      {assets.length === 0 && !assetsQuery.isLoading ? (
        <EmptyState
          title="No content drafts yet"
          description="Create a keyword or question-based brief, or generate one directly from AEO Intelligence."
          actionLabel="Create first draft"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left list */}
          <div className="space-y-2 lg:col-span-3">
            {assets.map((asset) => {
              const selected = activeAsset?.id === asset.id;
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => setSelectedId(asset.id)}
                  className={`w-full rounded-[8px] border p-3 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : 'border-[var(--border)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <StatusBadge status={asset.status} />
                    <span className="text-[11px] text-[var(--text-muted)]">{asset.agentSource}</span>
                  </div>
                  <div className="line-clamp-2 text-[13px] font-medium text-[var(--text-primary)]">
                    {asset.title}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatDateTime(asset.updatedAt)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Center editor */}
          {activeAsset && (
            <Card className="lg:col-span-5">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Editor</CardTitle>
                  <Select
                    value={activeAsset.status}
                    onValueChange={(v) =>
                      updateMutation.mutate({
                        id: activeAsset.id,
                        patch: { status: v as ContentAsset['status'] },
                      })
                    }
                  >
                    <SelectTrigger className="h-8 w-[160px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="draft">Draft</SelectItem>
                      <SelectItem value="in_review">In review</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="ready_to_publish">Ready to publish</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Page / article title</Label>
                  <Input value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} />
                </div>

                <div>
                  <Label className="mb-1.5 block">Outline</Label>
                  <ul className="list-decimal space-y-1 rounded-[7px] border border-[var(--border)] bg-[var(--surface-subtle)] py-2.5 pl-7 pr-3 text-[12px] text-[var(--text-secondary)]">
                    {activeAsset.outline.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5">
                  <Label>Draft body</Label>
                  <Textarea
                    value={bodyDraft}
                    onChange={(e) => setBodyDraft(e.target.value)}
                    className="min-h-[260px] font-mono text-[12px] leading-6"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <RoleRestricted requiredRole="editor">
                    {(allowed) => (
                      <Button
                        size="sm"
                        disabled={!allowed || updateMutation.isPending}
                        onClick={() =>
                          updateMutation.mutate({
                            id: activeAsset.id,
                            patch: { title: titleDraft, bodyMarkdown: bodyDraft },
                          })
                        }
                      >
                        Save draft
                      </Button>
                    )}
                  </RoleRestricted>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={handleCopyMarkdown}>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Markdown
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleCopyHtml}>
                      <FileCode className="h-3.5 w-3.5" />
                      Copy HTML
                    </Button>
                    <Button
                      size="sm"
                      disabled={!canPublishToWp || publishMutation.isPending}
                      onClick={() => publishMutation.mutate(activeAsset.id)}
                      title={
                        !wpConnected
                          ? 'Connect WordPress in Integrations to publish directly'
                          : activeAsset.status !== 'approved' && activeAsset.status !== 'ready_to_publish'
                          ? 'Approve this draft before publishing'
                          : undefined
                      }
                    >
                      <Send className="h-3.5 w-3.5" />
                      Publish to WordPress
                    </Button>
                  </div>
                </div>
                {!wpConnected && (
                  <p className="text-[12px] text-[var(--text-muted)]">
                    WordPress is not connected. Use Copy-ready HTML / Markdown export or connect WordPress in Integrations.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {/* Right Brief & Recommendations Panel */}
          {activeAsset && (
            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle>Content brief & guidance</CardTitle>
                <CardDescription>Source: {activeAsset.agentSource}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-[13px]">
                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">Target keyword / question</div>
                  <div className="mt-0.5 font-medium text-[var(--text-primary)]">
                    {activeAsset.targetKeywordOrQuestion}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">Search intent</div>
                    <div className="mt-0.5 text-[var(--text-secondary)]">{activeAsset.searchIntent}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">Audience</div>
                    <div className="mt-0.5 text-[var(--text-secondary)]">{activeAsset.audience}</div>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">Internal link suggestions</div>
                  {activeAsset.internalLinkSuggestions.length === 0 ? (
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">None suggested yet</p>
                  ) : (
                    <ul className="mt-1 space-y-1 font-mono text-[12px] text-[var(--accent)]">
                      {activeAsset.internalLinkSuggestions.map((u, i) => (
                        <li key={i} className="truncate">{u}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">Sources & references</div>
                  {activeAsset.sources.length === 0 ? (
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">Add verified references before approval</p>
                  ) : (
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] text-[var(--text-secondary)]">
                      {activeAsset.sources.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">SEO / AEO / GEO recommendations</div>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] text-[var(--text-secondary)]">
                    {activeAsset.recommendations.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create content draft</DialogTitle>
            <DialogDescription>Start a structured brief tied to a target keyword or customer question.</DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit((v) => createMutation.mutate(v))} className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="cnt-title">Working title</Label>
              <Input id="cnt-title" placeholder="How to evaluate Kubernetes cost tools" {...form.register('title')} />
              {form.formState.errors.title && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.title.message}</p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="cnt-kw">Target keyword or question</Label>
              <Input id="cnt-kw" placeholder="kubernetes cost optimization tools" {...form.register('targetKeywordOrQuestion')} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cnt-intent">Search intent</Label>
                <Input id="cnt-intent" {...form.register('searchIntent')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cnt-audience">Audience</Label>
                <Input id="cnt-audience" placeholder="Engineering leaders" {...form.register('audience')} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                Create draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
