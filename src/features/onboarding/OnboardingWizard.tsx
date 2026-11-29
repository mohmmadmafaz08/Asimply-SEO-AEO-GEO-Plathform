import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { AlertCircle, Check, CheckCircle2, Copy, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Textarea } from '@/src/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { StatusBadge } from '@/src/components/shared/Badges';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import { APP_CONFIG } from '@/src/lib/config';
import { isValidWebsiteUrl, normalizeWebsiteUrl } from '@/src/lib/utils';
import {
  businessContextFormSchema,
  toBusinessContext,
} from './businessContext';
import { BrandMark } from '@/src/components/shared/BrandMark';
import type {
  CompanyType,
  Project,
  VerificationChallenge,
  VerificationMethod,
} from '@/src/lib/types';
import type { HomepageAnalysis } from '@/src/lib/api/projectApi';

const COMPANY_TYPES: CompanyType[] = [
  'SMB',
  'Startup/SaaS',
  'Agency',
  'E-commerce',
  'Consultant/Professional services',
  'Local business/Clinic',
  'In-house team',
];

const orgSchema = z.object({
  name: z.string().min(2, 'Enter an organization name'),
  companyType: z.enum([
    'SMB',
    'Startup/SaaS',
    'Agency',
    'E-commerce',
    'Consultant/Professional services',
    'Local business/Clinic',
    'In-house team',
  ]),
});

const websiteSchema = z.object({
  name: z.string().min(2, 'Enter a short website label'),
  url: z.string().refine(isValidWebsiteUrl, 'Enter a valid domain or URL (e.g. https://example.com)'),
});

export function OnboardingWizard() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    user,
    organizations,
    activeOrg,
    projects,
    activeProject,
    demoMode,
    isLoading,
    refreshSession,
  } = useAppSession();

  const requestedStep = Number(searchParams.get('step'));
  const initialStep =
    requestedStep >= 1 && requestedStep <= 4
      ? requestedStep
      : organizations.length === 0
      ? 1
      : projects.length === 0
      ? 2
      : activeProject?.verificationStatus !== 'verified'
      ? 3
      : 4;

  const [step, setStep] = useState<number>(initialStep);
  const [createdProject, setCreatedProject] = useState<Project | null>(activeProject);
  const [method, setMethod] = useState<VerificationMethod>(
    activeProject?.verificationMethod ?? 'dns_txt'
  );
  const [verifying, setVerifying] = useState(false);
  const [creatingChallenge, setCreatingChallenge] = useState(false);
  const [challenge, setChallenge] = useState<VerificationChallenge | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextLoadError, setContextLoadError] = useState<string | null>(null);
  const [contextSaveError, setContextSaveError] = useState<string | null>(null);
  const [contextSaved, setContextSaved] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<HomepageAnalysis | null>(null);
  const [analysisStage, setAnalysisStage] = useState<'saving' | 'scraping' | null>(null);
  const contextSaveInProgress = useRef(false);
  const verifyInProgress = useRef(false);
  const challengeCreationAttempted = useRef(new Set<string>());

  useEffect(() => {
    if (!isLoading && !user && !demoMode) {
      navigate('/login');
    }
  }, [demoMode, isLoading, user, navigate]);

  useEffect(() => {
    if (activeProject && !createdProject) {
      setCreatedProject(activeProject);
    }
  }, [activeProject, createdProject]);

  useEffect(() => {
    const project = createdProject ?? activeProject;
    if (!project || demoMode || project.verificationStatus === 'verified') {
      setChallenge(null);
      return;
    }
    if (challengeCreationAttempted.current.has(project.id) || challenge) {
      return;
    }
    challengeCreationAttempted.current.add(project.id);
    setCreatingChallenge(true);
    void authApi.createVerificationChallenge(project.id, method).then((result) => {
      setCreatingChallenge(false);
      if (result.ok && result.data) {
        setChallenge(result.data);
      } else if (!result.ok) {
        setVerifyError(result.error?.message ?? 'Could not create a verification challenge');
      }
    });
  }, [activeProject, createdProject, demoMode, challenge, method]);

  const orgForm = useForm<z.infer<typeof orgSchema>>({
    resolver: zodResolver(orgSchema),
    defaultValues: { name: activeOrg?.name ?? '', companyType: activeOrg?.companyType ?? 'Startup/SaaS' },
  });

  const siteForm = useForm<z.infer<typeof websiteSchema>>({
    resolver: zodResolver(websiteSchema),
    defaultValues: { name: '', url: '' },
  });

  const contextForm = useForm<z.infer<typeof businessContextFormSchema>>({
    resolver: zodResolver(businessContextFormSchema),
    defaultValues: {
      industry: '',
      targetLocations: '',
      productsServices: '',
      competitorUrls: '',
      targetAudience: '',
    },
  });
  const targetProject = createdProject ?? activeProject;

  useEffect(() => {
    if (step !== 4 || !targetProject) return;
    let cancelled = false;
    setContextLoading(true);
    setContextLoadError(null);
    setContextSaved(false);

    void authApi.getBusinessContext(targetProject.id).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setContextLoadError(result.error?.message ?? 'Could not load saved business context.');
        return;
      }
      const context = result.data;
      contextForm.reset({
        industry: context?.industry ?? '',
        targetLocations: context?.targetLocations.join(', ') ?? '',
        productsServices: context?.productsServices.join(', ') ?? '',
        competitorUrls: context?.competitorUrls.join('\n') ?? '',
        targetAudience: context?.targetAudience ?? '',
      });
    }).finally(() => {
      if (!cancelled) setContextLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [contextForm.reset, step, targetProject?.id]);

  useEffect(() => {
    if (contextForm.formState.isDirty) setContextSaved(false);
  }, [contextForm.formState.isDirty]);

  const handleOrgSubmit = async (values: z.infer<typeof orgSchema>) => {
    const res = await authApi.createOrganization(values);
    if (!res.ok) {
      toast.error(res.error?.message ?? 'Failed to create organization');
      return;
    }
    refreshSession();
    toast.success('Organization created');
    setStep(2);
  };

  const handleWebsiteSubmit = async (values: z.infer<typeof websiteSchema>) => {
    const orgId = activeOrg?.id ?? organizations[0]?.id;
    if (!orgId) {
      setStep(1);
      return;
    }
    const res = await authApi.createProject({
      organizationId: orgId,
      name: values.name,
      url: values.url,
      verificationMethod: method,
    });
    if (!res.ok || !res.data) {
      toast.error(res.error?.message ?? 'Failed to add website');
      return;
    }
    setCreatedProject(res.data);
    setChallenge(null);
    refreshSession();
    challengeCreationAttempted.current.add(res.data.id);
    const challengeResult = await authApi.createVerificationChallenge(res.data.id, method);
    if (challengeResult.ok && challengeResult.data) {
      setChallenge(challengeResult.data);
    } else if (!challengeResult.ok) {
      toast.error(challengeResult.error?.message ?? 'Could not create a verification challenge');
    }
    toast.success('Website added. Verify ownership next.');
    setStep(3);
  };

  const token = challenge?.token ?? '';

  const handleMethodChange = async (nextMethod: VerificationMethod) => {
    setMethod(nextMethod);
    if (!targetProject || demoMode) return;
    setCreatingChallenge(true);
    setVerifyError(null);
    const result = await authApi.createVerificationChallenge(targetProject.id, nextMethod);
    setCreatingChallenge(false);
    if (!result.ok || !result.data) {
      setVerifyError(result.error?.message ?? 'Could not create a verification challenge');
      return;
    }
    setChallenge(result.data);
  };

  const copyValue = async (key: string, val: string) => {
    await navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleVerify = async () => {
    if (!targetProject || verifyInProgress.current) return;
    verifyInProgress.current = true;
    setVerifying(true);
    setVerifyError(null);
    const res = await authApi.verifyProjectOwnership(targetProject.id, method);
    verifyInProgress.current = false;
    setVerifying(false);
    if (!res.ok || !res.data) {
      setVerifyError(res.error?.message ?? 'Verification failed');
      return;
    }
    setCreatedProject(res.data);
    refreshSession();
    toast.success('Website ownership verified');
  };

  const handleContextSubmit = async (
    values: z.infer<typeof businessContextFormSchema>
  ) => {
    if (!targetProject || contextSaveInProgress.current) return;
    contextSaveInProgress.current = true;
    let contextPersisted = false;
    setContextSaveError(null);
    setAnalysisError(null);
    setAnalysisResult(null);
    setContextSaved(false);
    setAnalysisStage('saving');

    try {
      const result = await authApi.updateBusinessContext(
        targetProject.id,
        toBusinessContext(values),
      );
      if (!result.ok || !result.data) {
        setContextSaveError(result.error?.message ?? 'Could not save business context.');
        return;
      }
      contextForm.reset({
        industry: result.data.industry,
        targetLocations: result.data.targetLocations.join(', '),
        productsServices: result.data.productsServices.join(', '),
        competitorUrls: result.data.competitorUrls.join('\n'),
        targetAudience: result.data.targetAudience,
      });
      contextPersisted = true;
      setContextSaved(true);
      setAnalysisStage('scraping');
      const analysis = await authApi.startAnalysis(targetProject.id);
      if (!analysis.ok || !analysis.data) {
        setAnalysisError(
          analysis.error?.message ?? 'Could not retrieve homepage data. You can retry.'
        );
        return;
      }
      setAnalysisResult(analysis.data);
      toast.success('Verified website homepage retrieved');
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Could not complete the request.';
      if (contextPersisted) {
        setAnalysisError(message);
      } else {
        setContextSaveError(message);
      }
    } finally {
      setAnalysisStage(null);
      contextSaveInProgress.current = false;
    }
  };

  const steps = [
    { num: 1, label: 'Organization' },
    { num: 2, label: 'Website URL' },
    { num: 3, label: 'Verify ownership' },
    { num: 4, label: 'Business context' },
  ];

  return (
    <div className="min-h-screen bg-[var(--surface-subtle)] px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <BrandMark />
          {projects.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => navigate('/app/overview')}>
              Go to workspace
            </Button>
          )}
        </div>

        <ol className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {steps.map((s) => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <li
                key={s.num}
                className={`rounded-[8px] border px-3 py-2 text-[12px] ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--bg)] font-semibold text-[var(--text-primary)]'
                    : done
                    ? 'border-[var(--border)] bg-[var(--bg)] text-[var(--success)]'
                    : 'border-[var(--border)] bg-transparent text-[var(--text-muted)]'
                }`}
              >
                <span className="tabular-nums">0{s.num}. </span>
                {s.label}
              </li>
            );
          })}
        </ol>

        {step === 1 && (
          <Card>
            <CardHeader>
              <CardTitle>Create your organization</CardTitle>
              <CardDescription>
                Websites, team permissions, and billing belong to an organization.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={orgForm.handleSubmit(handleOrgSubmit)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="org-name">Organization name</Label>
                  <Input id="org-name" placeholder="Acme Cloud Systems" {...orgForm.register('name')} />
                  {orgForm.formState.errors.name && (
                    <p className="text-[12px] text-[var(--critical)]">{orgForm.formState.errors.name.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Company type</Label>
                  <Select
                    value={orgForm.watch('companyType')}
                    onValueChange={(v) => orgForm.setValue('companyType', v as CompanyType)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select company type" />
                    </SelectTrigger>
                    <SelectContent>
                      {COMPANY_TYPES.map((ct) => (
                        <SelectItem key={ct} value={ct}>
                          {ct}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex justify-end">
                  <Button type="submit" disabled={orgForm.formState.isSubmitting}>
                    {orgForm.formState.isSubmitting ? 'Saving...' : 'Continue'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {step === 2 && (
          <Card>
            <CardHeader>
              <CardTitle>Add a website</CardTitle>
              <CardDescription>
                Crawling and optimization checks are strictly limited to websites with verified ownership.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={siteForm.handleSubmit(handleWebsiteSubmit)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="site-name">Website label</Label>
                  <Input id="site-name" placeholder="Primary marketing site" {...siteForm.register('name')} />
                  {siteForm.formState.errors.name && (
                    <p className="text-[12px] text-[var(--critical)]">{siteForm.formState.errors.name.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="site-url">Website URL</Label>
                  <Input
                    id="site-url"
                    placeholder="https://yourdomain.com"
                    className="font-mono"
                    {...siteForm.register('url')}
                  />
                  {siteForm.watch('url') && isValidWebsiteUrl(siteForm.watch('url')) && (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Normalized: <span className="font-mono">{normalizeWebsiteUrl(siteForm.watch('url'))}</span>
                    </p>
                  )}
                  {siteForm.formState.errors.url && (
                    <p className="text-[12px] text-[var(--critical)]">{siteForm.formState.errors.url.message}</p>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                    Back
                  </Button>
                  <Button type="submit" disabled={siteForm.formState.isSubmitting}>
                    {siteForm.formState.isSubmitting ? 'Adding...' : 'Continue to verification'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {step === 3 && targetProject && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Verify website ownership</CardTitle>
                <StatusBadge status={targetProject.verificationStatus} />
              </div>
              <CardDescription>
                Add a verification token to <span className="font-mono text-[var(--text-primary)]">{targetProject.domain}</span>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  { id: 'dns_txt' as const, label: 'DNS TXT record' },
                  { id: 'html_meta' as const, label: 'HTML meta tag' },
                  { id: 'file_upload' as const, label: 'Verification file' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleMethodChange(opt.id)}
                    disabled={creatingChallenge || targetProject.verificationStatus === 'verified'}
                    className={`rounded-[7px] border px-3 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
                      method === opt.id
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {method === 'dns_txt' && (
                <div className="space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Add this TXT record at <span className="font-mono">_asimply-verify.{targetProject.domain}</span>:
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px]">
                    <span className="truncate">{token}</span>
                    <Button variant="ghost" size="sm" onClick={() => copyValue('dns', token)}>
                      {copiedKey === 'dns' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      Copy
                    </Button>
                  </div>
                </div>
              )}

              {method === 'html_meta' && (
                <div className="space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Paste this tag inside the <span className="font-mono">&lt;head&gt;</span> of your homepage:
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px]">
                    <span className="truncate">{`<meta name="asimply-site-verification" content="${token}" />`}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        copyValue('meta', `<meta name="asimply-site-verification" content="${token}" />`)
                      }
                    >
                      {copiedKey === 'meta' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      Copy
                    </Button>
                  </div>
                </div>
              )}

              {method === 'file_upload' && (
                <div className="space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Upload <span className="font-mono">asimply-verify.txt</span> to your root directory (<span className="font-mono">{targetProject.normalizedUrl.replace(/\/$/, '')}/asimply-verify.txt</span>) containing:
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px]">
                    <span className="truncate">{token}</span>
                    <Button variant="ghost" size="sm" onClick={() => copyValue('file', token)}>
                      {copiedKey === 'file' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      Copy
                    </Button>
                  </div>
                </div>
              )}

              {verifyError && (
                <div className="flex items-start gap-2.5 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3 text-[12px] text-[var(--critical)]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="font-medium">{verifyError}</p>
                </div>
              )}

              {targetProject.verificationStatus === 'verified' && (
                <div className="flex items-center gap-2 rounded-[8px] border border-[var(--success)]/30 bg-[var(--success-soft)] p-3 text-[13px] text-[var(--success)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Ownership verified.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  <Button
                    onClick={() => void handleVerify()}
                    disabled={verifying || creatingChallenge || !challenge || targetProject.verificationStatus === 'verified'}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {verifying ? 'Checking...' : 'Verify ownership'}
                  </Button>
                </div>
                <Button variant="outline" onClick={() => setStep(4)}>
                  {targetProject.verificationStatus === 'verified' ? 'Continue' : 'Skip for now'}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {step === 4 && (
          <Card>
            <CardHeader>
              <CardTitle>Business context</CardTitle>
              <CardDescription>
                Helps tailor question discovery, competitor benchmarks, and AI prompt coverage.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                noValidate
                onSubmit={contextForm.handleSubmit(handleContextSubmit)}
                className="space-y-4"
              >
                {contextLoading && (
                  <p role="status" className="text-[13px] text-[var(--text-secondary)]">
                    Loading saved business context...
                  </p>
                )}
                {contextLoadError && (
                  <p role="alert" className="text-[13px] text-[var(--critical)]">
                    {contextLoadError}
                  </p>
                )}
                {contextSaveError && (
                  <p role="alert" className="text-[13px] text-[var(--critical)]">
                    {contextSaveError}
                  </p>
                )}
                {contextSaved && (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-[8px] border border-[var(--success)]/30 bg-[var(--success-soft)] p-3 text-[13px] text-[var(--success)]"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    Business context saved.
                  </div>
                )}
                {analysisStage === 'scraping' && (
                  <p role="status" className="text-[13px] text-[var(--text-secondary)]">
                    Scraping the verified website homepage...
                  </p>
                )}
                {analysisError && (
                  <p role="alert" className="text-[13px] text-[var(--critical)]">
                    {analysisError} Your business context is saved; retry after addressing the issue.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="ctx-industry">Industry</Label>
                    <Input
                      id="ctx-industry"
                      required
                      aria-invalid={Boolean(contextForm.formState.errors.industry)}
                      aria-describedby={contextForm.formState.errors.industry ? 'ctx-industry-error' : undefined}
                      placeholder="B2B SaaS / Dental Clinic / Legal"
                      disabled={contextLoading || contextForm.formState.isSubmitting || analysisStage !== null}
                      {...contextForm.register('industry')}
                    />
                    {contextForm.formState.errors.industry && (
                      <p id="ctx-industry-error" className="text-[12px] text-[var(--critical)]">
                        {contextForm.formState.errors.industry.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ctx-locations">Target locations (comma-separated)</Label>
                    <Input
                      id="ctx-locations"
                      required
                      aria-invalid={Boolean(contextForm.formState.errors.targetLocations)}
                      aria-describedby={contextForm.formState.errors.targetLocations ? 'ctx-locations-error' : undefined}
                      placeholder="India, Bengaluru, Singapore"
                      disabled={contextLoading || contextForm.formState.isSubmitting || analysisStage !== null}
                      {...contextForm.register('targetLocations')}
                    />
                    {contextForm.formState.errors.targetLocations && (
                      <p id="ctx-locations-error" className="text-[12px] text-[var(--critical)]">
                        {contextForm.formState.errors.targetLocations.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ctx-products">Main products or services (comma-separated)</Label>
                  <Input
                    id="ctx-products"
                    required
                    aria-invalid={Boolean(contextForm.formState.errors.productsServices)}
                    aria-describedby={contextForm.formState.errors.productsServices ? 'ctx-products-error' : undefined}
                    placeholder="Managed Kubernetes, Log Analytics"
                    disabled={contextLoading || contextForm.formState.isSubmitting || analysisStage !== null}
                    {...contextForm.register('productsServices')}
                  />
                  {contextForm.formState.errors.productsServices && (
                    <p id="ctx-products-error" className="text-[12px] text-[var(--critical)]">
                      {contextForm.formState.errors.productsServices.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ctx-audience">Target audience</Label>
                  <Input
                    id="ctx-audience"
                    required
                    aria-invalid={Boolean(contextForm.formState.errors.targetAudience)}
                    aria-describedby={contextForm.formState.errors.targetAudience ? 'ctx-audience-error' : undefined}
                    placeholder="CTOs, engineering managers, and DevOps leads"
                    disabled={contextLoading || contextForm.formState.isSubmitting || analysisStage !== null}
                    {...contextForm.register('targetAudience')}
                  />
                  {contextForm.formState.errors.targetAudience && (
                    <p id="ctx-audience-error" className="text-[12px] text-[var(--critical)]">
                      {contextForm.formState.errors.targetAudience.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ctx-competitors">
                    Competitor URLs (optional, up to 5; one per line or comma-separated)
                  </Label>
                  <Textarea
                    id="ctx-competitors"
                    placeholder="https://competitor1.com&#10;https://competitor2.com"
                    className="font-mono text-[12px]"
                    aria-invalid={Boolean(contextForm.formState.errors.competitorUrls)}
                    aria-describedby={contextForm.formState.errors.competitorUrls ? 'ctx-competitors-error' : undefined}
                    disabled={contextLoading || contextForm.formState.isSubmitting || analysisStage !== null}
                    {...contextForm.register('competitorUrls')}
                  />
                  {contextForm.formState.errors.competitorUrls && (
                    <p id="ctx-competitors-error" className="text-[12px] text-[var(--critical)]">
                      {contextForm.formState.errors.competitorUrls.message}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setStep(3)}
                    disabled={contextForm.formState.isSubmitting || analysisStage !== null}
                  >
                    Back
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      contextLoading ||
                      contextForm.formState.isSubmitting ||
                      analysisStage !== null ||
                      !targetProject
                    }
                  >
                    {analysisStage === 'saving'
                      ? 'Saving business context...'
                      : analysisStage === 'scraping'
                        ? 'Scraping homepage...'
                        : 'Start analysis'}
                  </Button>
                </div>
              </form>
              {analysisResult && (
                <section
                  aria-labelledby="homepage-analysis-title"
                  className="mt-6 space-y-4 rounded-[10px] border border-[var(--border)] p-4"
                >
                  <div
                    role="status"
                    className="rounded-[8px] border border-[var(--success)]/30 bg-[var(--success-soft)] p-3 text-[13px] text-[var(--success)]"
                  >
                    Homepage data retrieved. Competitor discovery and full analysis are not included yet.
                  </div>
                  <h3 id="homepage-analysis-title" className="text-base font-semibold">
                    Website homepage
                  </h3>
                  <a
                    href={analysisResult.websiteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-[13px] text-[var(--accent)] underline"
                  >
                    {analysisResult.websiteUrl}
                  </a>
                  <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
                    <div>
                      <dt className="font-medium">Page title</dt>
                      <dd className="text-[var(--text-secondary)]">
                        {analysisResult.title ?? 'Not available'}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Meta description</dt>
                      <dd className="text-[var(--text-secondary)]">
                        {analysisResult.metaDescription ?? 'Not available'}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">HTTP status</dt>
                      <dd className="text-[var(--text-secondary)]">
                        {analysisResult.httpStatus ?? 'Not reported'}
                      </dd>
                    </div>
                  </dl>
                  <div className="space-y-2">
                    <h4 className="text-sm font-medium">Headings</h4>
                    {analysisResult.headings.length > 0 ? (
                      <ul className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                        {analysisResult.headings.map((heading, index) => (
                          <li key={`${heading.level}-${index}`}>
                            <span className="mr-2 font-mono">{heading.level}</span>
                            {heading.text}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[13px] text-[var(--text-secondary)]">
                        No headings were found in the returned page content.
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-sm font-medium">
                      Available links ({analysisResult.links.length})
                    </h4>
                    {analysisResult.links.length > 0 ? (
                      <ul className="max-h-40 space-y-1 overflow-auto text-[13px]">
                        {analysisResult.links.map((link) => (
                          <li key={link}>
                            <a
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              className="break-all text-[var(--accent)] underline"
                            >
                              {link}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[13px] text-[var(--text-secondary)]">
                        No links were returned.
                      </p>
                    )}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      Page content
                    </summary>
                    <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--surface-subtle)] p-3 text-[12px] text-[var(--text-secondary)]">
                      {analysisResult.pageContent || 'No page content was returned.'}
                    </pre>
                  </details>
                </section>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
