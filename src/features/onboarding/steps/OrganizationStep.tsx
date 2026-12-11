import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { FormField } from '@/src/components/shared/FormField';
import { Notice } from '@/src/components/shared/Notice';
import { authApi } from '@/src/lib/api/authApi';
import { companyTypeSchema } from '@/src/lib/api/workspaceDataSchema';
import { useAppSession } from '@/src/lib/session';
import type { CompanyType } from '@/src/lib/types';
import { onboardingPath } from '@/src/features/workspace/progress';
import { OnboardingStepSection } from '../OnboardingFrame';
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
    <OnboardingStepSection
      title="Create your organization"
      description="Websites, team permissions and billing belong to an organization."
    >
      <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-5">
        <FormField id="org-name" label="Organization name" error={form.formState.errors.name?.message}>
          {(control) => <Input {...control} autoComplete="organization" placeholder="Acme Cloud Systems" {...form.register('name')} />}
        </FormField>
        <FormField id="org-type" label="Company type">
          {(control) => (
            <Select
              value={form.watch('companyType')}
              onValueChange={(value) => form.setValue('companyType', value as CompanyType)}
            >
              <SelectTrigger {...control}><SelectValue placeholder="Select company type" /></SelectTrigger>
              <SelectContent>
                {companyTypeSchema.options.map((type) => (
                  <SelectItem key={type} value={type}>{type}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        {error && <Notice tone="critical" role="alert">{error}</Notice>}
        <Button type="submit" size="lg" loading={form.formState.isSubmitting}>Continue</Button>
      </form>
    </OnboardingStepSection>
  );
}
