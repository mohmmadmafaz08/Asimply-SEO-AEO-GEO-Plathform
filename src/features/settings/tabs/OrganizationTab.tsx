import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { FormField } from '@/src/components/shared/FormField';
import { Section } from '@/src/components/shared/Section';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate } from '@/src/lib/utils';
import { canManageOrganization, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { SettingsList, SettingsRow } from './SettingsRow';

function OrganizationNameForm() {
  const { organization, role } = useWorkspace();
  const { refreshSession } = useAppSession();
  const [name, setName] = useState(organization.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = canManageOrganization(role);
  const trimmed = name.trim();
  const tooShort = trimmed.length < 2;

  useEffect(() => setName(organization.name), [organization.id, organization.name]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    const result = await authApi.updateOrganization(organization.id, trimmed);
    setSaving(false);
    if (!result.ok) {
      setError(result.error?.message ?? 'Could not save the organization.');
      return;
    }
    await refreshSession();
    toast.success('Organization saved');
  };

  return (
    <form onSubmit={(event) => void save(event)} className="max-w-md space-y-3">
      <FormField
        id="org-name-setting"
        label="Organization name"
        error={tooShort ? 'Use at least two characters.' : undefined}
        hint={canManage ? undefined : 'Only owners and admins can rename the organization.'}
      >
        {(control) => (
          <Input {...control} value={name} onChange={(event) => setName(event.target.value)} disabled={!canManage || saving} />
        )}
      </FormField>
      {error && <p role="alert" className="text-sm text-critical">{error}</p>}
      {canManage && (
        <Button type="submit" loading={saving} disabled={tooShort || trimmed === organization.name}>Save changes</Button>
      )}
    </form>
  );
}

export function OrganizationTab() {
  const { organization, role } = useWorkspace();
  return (
    <Section
      title="Organization"
      description="Websites, members and billing belong to the organization. A change here applies to all of its websites."
    >
      <div className="space-y-6">
        <OrganizationNameForm />
        <SettingsList>
          <SettingsRow label="Company type">{organization.companyType}</SettingsRow>
          <SettingsRow label="Your role"><span className="capitalize">{role}</span></SettingsRow>
          <SettingsRow label="Created"><span className="tabular-nums">{formatDate(organization.createdAt)}</span></SettingsRow>
        </SettingsList>
      </div>
    </Section>
  );
}
