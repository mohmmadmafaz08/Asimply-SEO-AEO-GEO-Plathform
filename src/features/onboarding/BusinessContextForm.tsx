import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Textarea } from '@/src/components/ui/textarea';
import { FormField } from '@/src/components/shared/FormField';
import { Notice } from '@/src/components/shared/Notice';
import { ErrorState } from '@/src/components/shared/States';
import { authApi } from '@/src/lib/api/authApi';
import type { BusinessContext } from '@/src/lib/types';
import {
  businessContextFormSchema,
  type BusinessContextFormValues,
  toBusinessContext,
} from './businessContext';

const EMPTY_VALUES: BusinessContextFormValues = {
  industry: '',
  targetLocations: '',
  productsServices: '',
  competitorUrls: '',
  targetAudience: '',
};

function toFormValues(context: BusinessContext | null): BusinessContextFormValues {
  if (!context) return EMPTY_VALUES;
  return {
    industry: context.industry,
    targetLocations: context.targetLocations.join(', '),
    productsServices: context.productsServices.join(', '),
    competitorUrls: context.competitorUrls.join('\n'),
    targetAudience: context.targetAudience,
  };
}

export function BusinessContextForm({
  projectId,
  canEdit,
  submitLabel,
  onSaved,
}: {
  projectId: string;
  canEdit: boolean;
  submitLabel: string;
  onSaved?: (context: BusinessContext) => void | Promise<void>;
}) {
  const form = useForm<BusinessContextFormValues>({
    resolver: zodResolver(businessContextFormSchema),
    defaultValues: EMPTY_VALUES,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const saving = useRef(false);
  const { reset } = form;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void authApi.getBusinessContext(projectId).then((result) => {
      if (cancelled) return;
      if (!result.ok) setLoadError(result.error?.message ?? 'Could not load the saved business context.');
      else reset(toFormValues(result.data));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, reset, reloadKey]);

  const submit = async (values: BusinessContextFormValues) => {
    if (saving.current) return;
    saving.current = true;
    setSaveError(null);
    setSaved(false);
    try {
      const result = await authApi.updateBusinessContext(projectId, toBusinessContext(values));
      if (!result.ok || !result.data) {
        setSaveError(result.error?.message ?? 'Could not save business context.');
        return;
      }
      reset(toFormValues(result.data));
      setSaved(true);
      await onSaved?.(result.data);
    } finally {
      saving.current = false;
    }
  };

  if (loadError) {
    return (
      <ErrorState
        title="Could not load business context"
        message={loadError}
        onRetry={() => setReloadKey((key) => key + 1)}
      />
    );
  }

  const errors = form.formState.errors;
  const { isSubmitting, isDirty } = form.formState;
  const disabled = loading || isSubmitting || !canEdit;
  return (
    <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-5">
      {!canEdit && !loading && (
        <Notice role="status">Only owners, admins and editors can change the business context.</Notice>
      )}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FormField id="ctx-industry" label="Industry" error={errors.industry?.message}>
          {(control) => (
            <Input {...control} required disabled={disabled} placeholder="B2B SaaS, dental clinic, legal" {...form.register('industry')} />
          )}
        </FormField>
        <FormField id="ctx-locations" label="Target locations (comma-separated)" error={errors.targetLocations?.message}>
          {(control) => (
            <Input {...control} required disabled={disabled} placeholder="India, Bengaluru, Singapore" {...form.register('targetLocations')} />
          )}
        </FormField>
      </div>
      <FormField id="ctx-products" label="Main products or services (comma-separated)" error={errors.productsServices?.message}>
        {(control) => (
          <Input {...control} required disabled={disabled} placeholder="Managed Kubernetes, Log Analytics" {...form.register('productsServices')} />
        )}
      </FormField>
      <FormField id="ctx-audience" label="Target audience" error={errors.targetAudience?.message}>
        {(control) => (
          <Input {...control} required disabled={disabled} placeholder="CTOs, engineering managers and DevOps leads" {...form.register('targetAudience')} />
        )}
      </FormField>
      <FormField id="ctx-competitors" label="Competitor URLs (optional)" hint="Up to 5, one per line or comma-separated."
        error={errors.competitorUrls?.message}>
        {(control) => (
          <Textarea {...control} disabled={disabled} className="font-mono text-xs"
            placeholder={'https://competitor1.com\nhttps://competitor2.com'} {...form.register('competitorUrls')} />
        )}
      </FormField>
      {saveError && <Notice tone="critical" role="alert" title="Business context was not saved">{saveError}</Notice>}
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        {canEdit && <Button type="submit" loading={isSubmitting} disabled={disabled}>{submitLabel}</Button>}
        {loading && <p role="status" className="text-sm text-secondary">Loading saved business context...</p>}
        {saved && !isDirty && (
          <p role="status" className="flex items-center gap-1.5 text-sm text-success">
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Business context saved.
          </p>
        )}
      </div>
    </form>
  );
}
