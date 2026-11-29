import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { isValidWebsiteUrl, normalizeWebsiteUrl } from '@/src/lib/utils';
import { onboardingPath } from '@/src/features/workspace/progress';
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
    defaultValues: { name: '', url: '' },
  });
  const url = form.watch('url');

  const submit = async (values: z.infer<typeof websiteSchema>) => {
    setError(null);
    const result = await authApi.createProject({ organizationId, name: values.name, url: values.url });
    if (!result.ok || !result.data) {
      setError(result.error?.message ?? 'Could not add the website.');
      return;
    }
    rememberSelection(organizationId, result.data.id);
    if (!(await refreshSession())) {
      setError(RELOAD_FAILED);
      return;
    }
    navigate(onboardingPath({ projectId: result.data.id }), { replace: true });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a website</CardTitle>
        <CardDescription>
          {organization ? `Adds a website to ${organization.name}. ` : ''}
          Analysis runs only on websites whose ownership you verify. Existing websites are not affected.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!canCreate ? (
          <p role="alert" className="text-[13px] text-[var(--text-secondary)]">
            Viewers cannot add websites. Ask an owner, admin or editor of this organization.
          </p>
        ) : (
          <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-4">
            {error && <p role="alert" className="text-[13px] text-[var(--critical)]">{error}</p>}
            <div className="space-y-1.5">
              <Label htmlFor="site-name">Website label</Label>
              <Input id="site-name" placeholder="Primary marketing site" {...form.register('name')} />
              {form.formState.errors.name && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.name.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="site-url">Website URL</Label>
              <Input id="site-url" placeholder="https://yourdomain.com" className="font-mono" {...form.register('url')} />
              {url && isValidWebsiteUrl(url) && (
                <p className="text-[12px] text-[var(--text-muted)]">
                  Normalized: <span className="font-mono">{normalizeWebsiteUrl(url)}</span>
                </p>
              )}
              {form.formState.errors.url && (
                <p className="text-[12px] text-[var(--critical)]">{form.formState.errors.url.message}</p>
              )}
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? 'Adding...' : 'Continue to verification'}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
