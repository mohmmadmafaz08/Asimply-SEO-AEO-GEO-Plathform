import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Shield } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { StatusBadge } from '@/src/components/shared/Badges';
import { EmptyState } from '@/src/components/shared/States';
import { adminApi } from '@/src/lib/api/workspaceApi';
import { APP_CONFIG } from '@/src/lib/config';
import { useAppSession } from '@/src/lib/session';
import { formatDateTime } from '@/src/lib/utils';

export function AdminView() {
  const { user, demoMode } = useAppSession();
  const [plansDraft, setPlansDraft] = useState(APP_CONFIG.plans.map((p) => ({ ...p })));

  const { data, isLoading } = useQuery({
    queryKey: ['admin', 'summary'],
    queryFn: () => adminApi.getSummary(),
    enabled: user?.role === 'platform_admin',
  });

  if (user?.role !== 'platform_admin') {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <EmptyState
          title="Platform admin access required"
          description="This console is restricted to platform_admin accounts."
          actionLabel="Return to workspace"
          onAction={() => window.history.back()}
        />
      </div>
    );
  }

  const summary = data?.data;

  const userCols: DataTableColumn<{ id: string; name: string; email: string; role: string; orgName: string; createdAt: string }>[] = [
    { key: 'name', header: 'User', render: (u) => <span className="font-medium">{u.name}</span> },
    { key: 'email', header: 'Email', render: (u) => <span className="font-mono text-[12px]">{u.email}</span> },
    { key: 'org', header: 'Organization', render: (u) => <span>{u.orgName}</span> },
    { key: 'role', header: 'Role', render: (u) => <span className="capitalize">{u.role}</span> },
    { key: 'created', header: 'Created', render: (u) => <span className="tabular-nums text-[12px]">{u.createdAt}</span> },
  ];

  const orgCols: DataTableColumn<{ id: string; name: string; companyType: string; planId: string; projectsCount: number }>[] = [
    { key: 'name', header: 'Organization', render: (o) => <span className="font-medium">{o.name}</span> },
    { key: 'type', header: 'Type', render: (o) => <span>{o.companyType}</span> },
    { key: 'plan', header: 'Plan', render: (o) => <span className="capitalize">{o.planId}</span> },
    { key: 'projects', header: 'Projects', align: 'right', render: (o) => <span className="tabular-nums">{o.projectsCount}</span> },
  ];

  const jobCols: DataTableColumn<{ id: string; type: string; orgName: string; status: string; startedAt: string }>[] = [
    { key: 'id', header: 'Job ID', render: (j) => <span className="font-mono text-[12px]">{j.id}</span> },
    { key: 'type', header: 'Worker type', render: (j) => <span className="font-mono text-[12px]">{j.type}</span> },
    { key: 'org', header: 'Organization', render: (j) => <span>{j.orgName}</span> },
    { key: 'status', header: 'Status', render: (j) => <StatusBadge status={j.status} /> },
    { key: 'started', header: 'Started', render: (j) => <span className="tabular-nums text-[12px]">{formatDateTime(j.startedAt)}</span> },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text-primary)]">
      {demoMode && (
        <div className="border-b border-[var(--medium)]/40 bg-[var(--medium-soft)] px-6 py-1.5 text-[12px] font-medium">
          Demo data. Not real metrics
        </div>
      )}
      <header className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-6 py-3.5">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between">
          <div className="flex items-center gap-3">
            <Shield className="h-4 w-4 text-[var(--accent)]" />
            <span className="font-display text-[15px] font-semibold">Platform admin</span>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/app/overview">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to workspace
            </Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-6 py-8">
        <Tabs defaultValue="users">
          <TabsList>
            <TabsTrigger value="users">Users</TabsTrigger>
            <TabsTrigger value="orgs">Organizations</TabsTrigger>
            <TabsTrigger value="plans">Plans &amp; pricing</TabsTrigger>
            <TabsTrigger value="jobs">Background jobs</TabsTrigger>
            <TabsTrigger value="errors">System errors</TabsTrigger>
            <TabsTrigger value="models">AI models &amp; limits</TabsTrigger>
            <TabsTrigger value="activity">Platform activity</TabsTrigger>
          </TabsList>

          <TabsContent value="users">
            <DataTable
              rows={summary?.users ?? []}
              columns={userCols}
              getRowKey={(u) => u.id}
              loading={isLoading}
              emptyTitle="No platform users loaded"
              emptyDescription="Connect the platform admin backend endpoint to inspect tenant users."
            />
          </TabsContent>

          <TabsContent value="orgs">
            <DataTable
              rows={summary?.organizations ?? []}
              columns={orgCols}
              getRowKey={(o) => o.id}
              loading={isLoading}
              emptyTitle="No tenant organizations loaded"
              emptyDescription="Organizations appear here once connected to the admin API."
            />
          </TabsContent>

          <TabsContent value="plans">
            <Card>
              <CardHeader>
                <CardTitle>Plans &amp; pricing editor</CardTitle>
                <CardDescription>Source defaults read from src/lib/config.ts</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {plansDraft.map((p, idx) => (
                  <div key={p.id} className="grid grid-cols-1 gap-3 rounded-[8px] border border-[var(--border)] p-3 sm:grid-cols-4">
                    <div className="font-medium">{p.name}</div>
                    <Input
                      type="number"
                      value={p.priceMonthlyInr}
                      onChange={(e) => {
                        const next = [...plansDraft];
                        next[idx] = { ...p, priceMonthlyInr: Number(e.target.value) };
                        setPlansDraft(next);
                      }}
                    />
                    <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                      {p.limits.pagesPerCrawl} pages / crawl
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                      {p.limits.aiVisibilityChecksPerMonth} AI checks / mo
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="jobs">
            <DataTable
              rows={summary?.backgroundJobs ?? []}
              columns={jobCols}
              getRowKey={(j) => j.id}
              loading={isLoading}
              emptyTitle="No background worker jobs"
              emptyDescription="Inngest/FastAPI queue jobs appear here."
            />
          </TabsContent>

          <TabsContent value="errors">
            <EmptyState
              title="No system errors logged"
              description="Crawler, webhook, and provider exceptions are aggregated here."
            />
          </TabsContent>

          <TabsContent value="models">
            <Card>
              <CardHeader>
                <CardTitle>AI models &amp; sampling limits</CardTitle>
              </CardHeader>
              <CardContent className="divide-y divide-[var(--border)] text-[13px]">
                {APP_CONFIG.aiModels.defaultProviders.map((m) => (
                  <div key={m.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                    <span className="font-medium">{m.name}</span>
                    <span className="font-mono text-[12px] text-[var(--text-secondary)]">{m.defaultModel}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="activity">
            <Card>
              <CardContent className="divide-y divide-[var(--border)] p-5 text-[13px]">
                {(summary?.platformActivity ?? []).length === 0 ? (
                  <p className="text-[var(--text-muted)]">No platform activity recorded.</p>
                ) : (
                  summary?.platformActivity.map((a) => (
                    <div key={a.id} className="flex justify-between py-2.5 first:pt-0 last:pb-0">
                      <span>
                        <strong>{a.actor}</strong> — {a.event}
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                        {formatDateTime(a.timestamp)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
