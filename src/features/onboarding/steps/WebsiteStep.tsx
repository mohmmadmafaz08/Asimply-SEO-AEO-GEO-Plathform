import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { FormField } from '@/src/components/shared/FormField';
import { Notice } from '@/src/components/shared/Notice';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { isValidWebsiteUrl, normalizeWebsiteUrl } from '@/src/lib/utils';
import { clearSignupWebsite, readSignupWebsite } from '@/src/features/marketing/signupWebsite';
import { onboardingPath } from '@/src/features/workspace/progress';
import { OnboardingStepSection } from '../OnboardingFrame';
import { RELOAD_FAILED } from './messages';

const websiteSchema = z.object({
  name: z.string().trim().min(2, 'Enter a short website label'),
  url: z.string().refine(isValidWebsiteUrl, 'Enter a valid domain or URL (e.g. https://example.com)'),
});

export function WebsiteStep({ organizationId }: { organizationId: string }) {
  const navigate = useNavigate();
  const { organizations, organizationRoles, refreshSession, rememberSelection } = useAppSession();
  const [error, setError] = useState<string | null>(null);
  const organization = organizations.find((candidate) => candidate.id === organizationId);
  const canCreate = organizationRoles[organizationId] !== 'viewer';
  const form = useForm<z.infer<typeof websiteSchema>>({
    resolver: zodResolver(websiteSchema),
    defaultValues: { name: '', url: readSignupWebsite() },
  });
  const url = form.watch('url');

  const submit = async (values: z.infer<typeof websiteSchema>) => {
    setError(null);
    const result = await authApi.createProject({ organizationId, name: values.name, url: values.url });
    if (!result.ok || !result.data) {
      setError(result.error?.message ?? 'Could not add the website.');
      return;
    }
    clearSignupWebsite();
    rememberSelection(organizationId, result.data.id);
    if (!(await refreshSession())) {
      setError(RELOAD_FAILED);
      return;
    }
    navigate(onboardingPath({ projectId: result.data.id }), { replace: true });
  };

  return (
    <OnboardingStepSection
      title="Add a website"
      description={(
        <>
          {organization && `Adds a website to ${organization.name}. `}
          Analysis runs only on websites whose ownership you verify. Existing websites are not affected.
        </>
      )}
    >
      {!canCreate ? (
        <Notice role="alert">Viewers cannot add websites. Ask an owner, admin or editor of this organization.</Notice>
      ) : (
        <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-5">
          <FormField id="site-name" label="Website label" error={form.formState.errors.name?.message}>
            {(control) => <Input {...control} placeholder="Primary marketing site" {...form.register('name')} />}
          </FormField>
          <FormField
            id="site-url"
            label="Website URL"
            error={form.formState.errors.url?.message}
            hint={url && isValidWebsiteUrl(url)
              ? <>Saved as <span className="break-all font-mono">{normalizeWebsiteUrl(url)}</span></>
              : 'The address visitors use, such as https://yourdomain.com.'}
          >
            {(control) => (
              <Input {...control} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://yourdomain.com"
                className="font-mono" {...form.register('url')} />
            )}
          </FormField>
          {error && <Notice tone="critical" role="alert">{error}</Notice>}
          <Button type="submit" size="lg" loading={form.formState.isSubmitting}>Continue to verification</Button>
        </form>
      )}
    </OnboardingStepSection>
  );
}
