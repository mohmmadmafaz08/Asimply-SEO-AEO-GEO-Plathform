import { useEffect, useRef, useState } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Textarea } from '@/src/components/ui/textarea';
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

type FieldProps = {
  id: string;
  label: string;
  placeholder: string;
  error?: string;
  disabled: boolean;
  registration: UseFormRegisterReturn;
  multiline?: boolean;
  required?: boolean;
};

function Field({ id, label, placeholder, error, disabled, registration, multiline, required = true }: FieldProps) {
  const errorId = `${id}-error`;
  const shared = {
    id,
    placeholder,
    disabled,
    'aria-invalid': Boolean(error),
    'aria-describedby': error ? errorId : undefined,
    ...registration,
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {multiline
        ? <Textarea {...shared} className="font-mono text-[12px]" />
        : <Input {...shared} required={required} />}
      {error && <p id={errorId} className="text-[12px] text-[var(--critical)]">{error}</p>}
    </div>
  );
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
  const disabled = loading || form.formState.isSubmitting || !canEdit;
  return (
    <form noValidate onSubmit={form.handleSubmit(submit)} className="space-y-4">
      {loading && (
        <p role="status" className="text-[13px] text-[var(--text-secondary)]">Loading saved business context...</p>
      )}
      {!canEdit && !loading && (
        <p role="status" className="text-[13px] text-[var(--text-secondary)]">
          Only owners, admins and editors can change the business context.
        </p>
      )}
      {saveError && <p role="alert" className="text-[13px] text-[var(--critical)]">{saveError}</p>}
      {saved && !form.formState.isDirty && (
        <div role="status" className="flex items-center gap-2 rounded-[8px] border border-[var(--success)]/30 bg-[var(--success-soft)] p-3 text-[13px] text-[var(--success)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          Business context saved.
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id="ctx-industry" label="Industry" placeholder="B2B SaaS / Dental Clinic / Legal"
          error={errors.industry?.message} disabled={disabled} registration={form.register('industry')} />
        <Field id="ctx-locations" label="Target locations (comma-separated)" placeholder="India, Bengaluru, Singapore"
          error={errors.targetLocations?.message} disabled={disabled} registration={form.register('targetLocations')} />
      </div>
      <Field id="ctx-products" label="Main products or services (comma-separated)" placeholder="Managed Kubernetes, Log Analytics"
        error={errors.productsServices?.message} disabled={disabled} registration={form.register('productsServices')} />
      <Field id="ctx-audience" label="Target audience" placeholder="CTOs, engineering managers, and DevOps leads"
        error={errors.targetAudience?.message} disabled={disabled} registration={form.register('targetAudience')} />
      <Field id="ctx-competitors" label="Competitor URLs (optional, up to 5; one per line or comma-separated)"
        placeholder={'https://competitor1.com\nhttps://competitor2.com'} multiline required={false}
        error={errors.competitorUrls?.message} disabled={disabled} registration={form.register('competitorUrls')} />
      {canEdit && (
        <div className="flex justify-end pt-2">
          <Button type="submit" disabled={disabled}>
            {form.formState.isSubmitting ? 'Saving...' : submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
