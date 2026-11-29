import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { SettingsRow } from './SettingsRow';

const PLAN_LABELS = {
  starter: 'Starter',
  growth: 'Growth',
  professional: 'Professional',
  agency: 'Agency',
} as const;

export function BillingTab() {
  const { organization } = useWorkspace();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>Plan for {organization.name}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="divide-y divide-[var(--border)]">
          <SettingsRow label="Plan">{PLAN_LABELS[organization.planId]}</SettingsRow>
        </dl>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Billing is not set up yet. There is no payment method, invoice or usage history to show.
        </p>
      </CardContent>
    </Card>
  );
}
