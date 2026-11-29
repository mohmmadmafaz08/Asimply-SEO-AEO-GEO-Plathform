import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { authApi } from '@/src/lib/api/authApi';
import { companyTypeSchema } from '@/src/lib/api/workspaceDataSchema';
import { useAppSession } from '@/src/lib/session';
import type { CompanyType } from '@/src/lib/types';
import { onboardingPath } from '@/src/features/workspace/progress';
import { RELOAD_FAILED } from './messages';

const orgSchema = z.object({
  name: z.string().trim().min(2, 'Enter an organization name'),
  companyType: companyTypeSchema,
});

export function OrganizationStep() {
  const navigate = useNavigate();
  const { refreshSession, rememberSelection } = useAppSession();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof orgSchema>>({
    resolver: zodResolver(orgSchema),
    defaultValues: { name: '', companyType: 'Startup/SaaS' },
  });

  const submit = async (values: z.infer<typeof orgSchema>) => {
    setError(null);
    const result = await authApi.createOrganization(values);
    if (!result.ok || !result.data) {
      setError(result.error?.message ?? 'Could not create the organization.');
      return;
    }
    rememberSelection(result.data.id, null);
    if (!(await refreshSession())) {
      setError(RELOAD_FAILED);
      return;
    }
    navigate(onboardingPath({ mode: 'new-project', organizationId: result.data.id }), { replace: true });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create your organization</CardTitle>
        <CardDescription>Websites, team permissions and billing belong to an organization.</CardDescription>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-4">
          {error && <p role="alert" className="text-[13px] text-[var(--critical)]">{error}</p>}
          <div className="space-y-1.5">
            <Label htmlFor="org-name">Organization name</Label>
            <Input id="org-name" placeholder="Acme Cloud Systems" aria-invalid={Boolean(form.formState.errors.name)}
              {...form.register('name')} />
            {form.formState.errors.name && (
              <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.name.message}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="org-type">Company type</Label>
            <Select
              value={form.watch('companyType')}
              onValueChange={(value) => form.setValue('companyType', value as CompanyType)}
            >
              <SelectTrigger id="org-type"><SelectValue placeholder="Select company type" /></SelectTrigger>
              <SelectContent>
                {companyTypeSchema.options.map((type) => (
                  <SelectItem key={type} value={type}>{type}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Creating...' : 'Continue'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
