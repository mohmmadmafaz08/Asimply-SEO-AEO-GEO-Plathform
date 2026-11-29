import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CreditCard } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { StatusBadge } from '@/src/components/shared/Badges';
import { DataTable, type DataTableColumn } from '@/src/components/shared/DataTable';
import { RoleRestricted } from '@/src/components/shared/RoleRestricted';
import { APP_CONFIG, type PlanDefinition } from '@/src/lib/config';
import { billingApi } from '@/src/lib/api/workspaceApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate, formatNumber } from '@/src/lib/utils';

export function BillingView() {
  const { activeOrg, refreshSession } = useAppSession();
  const orgId = activeOrg?.id ?? '';
  const queryClient = useQueryClient();
  const [upgradeTarget, setUpgradeTarget] = useState<PlanDefinition | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['billing', orgId],
    queryFn: () => billingApi.getSubscription(orgId),
    enabled: Boolean(orgId),
  });

  const upgradeMutation = useMutation({
    mutationFn: (planId: PlanDefinition['id']) => billingApi.upgradePlan(orgId, planId),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`Plan updated to ${res.data?.planId}`);
        setUpgradeTarget(null);
        refreshSession();
        queryClient.invalidateQueries({ queryKey: ['billing'] });
      }
    },
  });

  const sub = data?.data;
  const currentPlan = APP_CONFIG.plans.find((p) => p.id === (sub?.planId ?? 'starter')) ?? APP_CONFIG.plans[0];

  const meters = sub
    ? [
        { label: 'Websites', used: sub.usage.websitesUsed, max: currentPlan.limits.websites },
        { label: 'Pages crawled / crawl', used: sub.usage.pagesCrawledThisMonth, max: currentPlan.limits.pagesPerCrawl },
        { label: 'AI visibility checks / mo', used: sub.usage.aiVisibilityChecksUsed, max: currentPlan.limits.aiVisibilityChecksPerMonth },
        { label: 'Optimization tasks / mo', used: sub.usage.optimizationTasksUsed, max: currentPlan.limits.optimizationTasksPerMonth },
        { label: 'Team members', used: sub.usage.teamMembersUsed, max: currentPlan.limits.teamMembers },
      ]
    : [];

  const invoiceCols: DataTableColumn<{ id: string; date: string; amountInr: number; status: 'paid' | 'open' }>[] = [
    { key: 'id', header: 'Invoice', render: (i) => <span className="font-mono text-[12px]">{i.id}</span> },
    { key: 'date', header: 'Date', render: (i) => <span className="tabular-nums">{i.date}</span> },
    { key: 'amount', header: 'Amount', align: 'right', render: (i) => <span className="tabular-nums">₹{formatNumber(i.amountInr)}</span> },
    { key: 'status', header: 'Status', render: (i) => <StatusBadge status={i.status} /> },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title="Billing & Usage"
        description="Plan quotas, Razorpay payment readiness, and invoice history."
      />

      {/* Current Plan + Payment Placeholder */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle>Current plan: {currentPlan.name}</CardTitle>
              <CardDescription>
                {currentPlan.priceLabel} · Renews {sub ? formatDate(sub.currentPeriodEnd) : '—'}
              </CardDescription>
            </div>
            {sub && <StatusBadge status={sub.status} />}
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <div className="text-[13px] text-[var(--text-muted)]">Loading usage...</div>
            ) : (
              meters.map((m) => {
                const pct = Math.min(100, Math.round((m.used / Math.max(1, m.max)) * 100));
                return (
                  <div key={m.label} className="space-y-1">
                    <div className="flex justify-between text-[13px]">
                      <span className="text-[var(--text-secondary)]">{m.label}</span>
                      <span className="font-mono text-[12px] tabular-nums">
                        {formatNumber(m.used)} / {formatNumber(m.max)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                      <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Payment method</CardTitle>
            <CardDescription>Razorpay subscription checkout ready</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-[13px]">
            <div className="flex items-center gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
              <CreditCard className="h-4 w-4 text-[var(--text-muted)]" />
              <span>{sub?.paymentMethodSummary ?? 'No payment method on file (free / trial workspace)'}</span>
            </div>
            <RoleRestricted requiredRole="owner">
              {(allowed) => (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!allowed}
                  onClick={() => toast.info('Razorpay checkout modal hook ready for backend order_id')}
                >
                  Update payment method (Razorpay)
                </Button>
              )}
            </RoleRestricted>
          </CardContent>
        </Card>
      </div>

      {/* Plan Comparison */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[16px] font-medium">Available plans</h2>
          <span className="text-[12px] text-[var(--text-muted)]">{APP_CONFIG.pricingDisclaimer}</span>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {APP_CONFIG.plans.map((plan) => {
            const isCurrent = plan.id === currentPlan.id;
            return (
              <Card
                key={plan.id}
                className={plan.highlighted ? 'border-[var(--accent)]' : ''}
              >
                <CardHeader>
                  <CardTitle>{plan.name}</CardTitle>
                  <CardDescription>{plan.audience}</CardDescription>
                  <div className="pt-2 font-display text-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
                    {plan.priceLabel}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 text-[12px]">
                  <ul className="space-y-1.5 text-[var(--text-secondary)]">
                    {plan.features.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                  <RoleRestricted requiredRole="owner">
                    {(allowed) => (
                      <Button
                        className="w-full"
                        variant={isCurrent ? 'outline' : 'default'}
                        disabled={!allowed || isCurrent}
                        onClick={() => setUpgradeTarget(plan)}
                      >
                        {isCurrent ? 'Current plan' : `Switch to ${plan.name}`}
                      </Button>
                    )}
                  </RoleRestricted>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Invoices */}
      <section className="space-y-3">
        <h2 className="text-[16px] font-medium">Invoices</h2>
        <DataTable
          rows={sub?.invoices ?? []}
          columns={invoiceCols}
          getRowKey={(i) => i.id}
          emptyTitle="No invoices yet"
          emptyDescription="Billing invoices and GST receipts will appear here after your first paid cycle."
        />
      </section>

      <Dialog open={Boolean(upgradeTarget)} onOpenChange={(o) => !o && setUpgradeTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch to {upgradeTarget?.name}</DialogTitle>
            <DialogDescription>
              Plan rate: {upgradeTarget?.priceLabel}. {APP_CONFIG.pricingDisclaimer}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUpgradeTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={upgradeMutation.isPending}
              onClick={() => upgradeTarget && upgradeMutation.mutate(upgradeTarget.id)}
            >
              Confirm plan change
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
