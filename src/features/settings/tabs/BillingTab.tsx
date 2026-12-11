import { Section } from '@/src/components/shared/Section';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { SettingsList, SettingsRow } from './SettingsRow';

const PLAN_LABELS = {
  starter: 'Starter',
  growth: 'Growth',
  professional: 'Professional',
  agency: 'Agency',
} as const;

export function BillingTab() {
  const { organization } = useWorkspace();
  return (
    <Section title="Billing" description={`Plan for ${organization.name}.`}>
      <SettingsList>
        <SettingsRow label="Plan">{PLAN_LABELS[organization.planId]}</SettingsRow>
      </SettingsList>
      <p className="mt-3 text-sm text-secondary">
        Billing is not set up yet. There is no payment method, invoice or usage history to show.
      </p>
    </Section>
  );
}
