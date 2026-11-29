import { type FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { formatDate } from '@/src/lib/utils';
import { canManageOrganization, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { SettingsRow } from './SettingsRow';

export function OrganizationTab() {
  const { organization, role } = useWorkspace();
  const { refreshSession } = useAppSession();
  const [name, setName] = useState(organization.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canManage = canManageOrganization(role);
  const trimmed = name.trim();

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
    <Card>
      <CardHeader>
        <CardTitle>Organization</CardTitle>
        <CardDescription>Websites, members and billing belong to the organization.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form onSubmit={(event) => void save(event)} className="max-w-md space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="org-name-setting">Organization name</Label>
            <Input
              id="org-name-setting"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={!canManage || saving}
              aria-describedby={!canManage ? 'org-name-hint' : undefined}
            />
            {!canManage && (
              <p id="org-name-hint" className="text-[12px] text-[var(--text-muted)]">
                Only owners and admins can rename the organization.
              </p>
            )}
            {trimmed.length > 0 && trimmed.length < 2 && (
              <p className="text-[12px] text-[var(--critical)]">Use at least two characters.</p>
            )}
          </div>
          {error && <p role="alert" className="text-[13px] text-[var(--critical)]">{error}</p>}
          {canManage && (
            <Button type="submit" size="sm" disabled={saving || trimmed.length < 2 || trimmed === organization.name}>
              {saving ? 'Saving...' : 'Save changes'}
            </Button>
          )}
        </form>
        <dl className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
          <SettingsRow label="Company type">{organization.companyType}</SettingsRow>
          <SettingsRow label="Your role">{role}</SettingsRow>
          <SettingsRow label="Created">{formatDate(organization.createdAt)}</SettingsRow>
        </dl>
      </CardContent>
    </Card>
  );
}
