import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { ErrorState } from '@/src/components/shared/States';
import { useAppSession } from '@/src/lib/session';
import { WorkspaceLoading } from '@/src/features/workspace/WorkspaceGate';
import {
  isProjectConfigured,
  type OnboardingStep,
  resolveOnboardingView,
} from '@/src/features/workspace/progress';
import { projectPath } from '@/src/features/workspace/sections';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { startAnalysisRun } from '@/src/lib/api/analysisApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { BusinessContextForm } from './BusinessContextForm';
import { RELOAD_FAILED } from './steps/messages';
import { OrganizationStep } from './steps/OrganizationStep';
import { VerifyStep } from './steps/VerifyStep';
import { WebsiteStep } from './steps/WebsiteStep';

const STEPS: { id: OnboardingStep; label: string }[] = [
  { id: 'organization', label: 'Organization' },
  { id: 'website', label: 'Website URL' },
  { id: 'verify', label: 'Verify ownership' },
  { id: 'context', label: 'Business context' },
];

function Stepper({ current }: { current: OnboardingStep }) {
  const currentIndex = STEPS.findIndex((step) => step.id === current);
  return (
    <ol className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Setup progress">
      {STEPS.map((step, index) => {
        const active = index === currentIndex;
        const done = index < currentIndex;
        return (
          <li
            key={step.id}
            aria-current={active ? 'step' : undefined}
            className={`rounded-[8px] border px-3 py-2 text-[12px] ${
              active
                ? 'border-[var(--accent)] bg-[var(--bg)] font-semibold text-[var(--text-primary)]'
                : done
                  ? 'border-[var(--border)] bg-[var(--bg)] text-[var(--success)]'
                  : 'border-[var(--border)] bg-transparent text-[var(--text-muted)]'
            }`}
          >
            <span className="tabular-nums">0{index + 1}. </span>
            {step.label}
            {done && <span className="sr-only"> (completed)</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function OnboardingWizard() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const {
    isLoading, isSignedIn, loadError, organizations, organizationRoles, projects, refreshSession,
  } = useAppSession();

  if (isLoading) return <WorkspaceLoading />;
  if (!isSignedIn) {
    return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  }
  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl p-8">
        <ErrorState title="Could not load your workspace" message={loadError} onRetry={() => void refreshSession()} />
      </div>
    );
  }

  const view = resolveOnboardingView(
    { organizations, projects },
    {
      mode: searchParams.get('mode'),
      organizationId: searchParams.get('org'),
      projectId: searchParams.get('project'),
    },
  );
  if (view.kind === 'redirect') return <Navigate to={view.to} replace />;

  const project = projects.find((candidate) => candidate.id === view.projectId) ?? null;
  const hasWorkspace = projects.some(isProjectConfigured);

  return (
    <div className="min-h-screen bg-[var(--surface-subtle)] px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <BrandMark />
          {hasWorkspace && (
            <Button variant="ghost" size="sm" onClick={() => navigate('/app')}>
              Go to workspace
            </Button>
          )}
        </div>
        <Stepper current={view.step} />

        {view.step === 'organization' && <OrganizationStep />}
        {view.step === 'website' && view.organizationId && <WebsiteStep organizationId={view.organizationId} />}
        {view.step === 'verify' && project && <VerifyStep project={project} />}
        {view.step === 'context' && project && (
          <Card>
            <CardHeader>
              <CardTitle>Business context</CardTitle>
              <CardDescription>
                Describes your business so analysis of {project.domain} can focus on your products,
                locations and audience. You can change it later in Settings.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <BusinessContextForm
                projectId={project.id}
                canEdit={(organizationRoles[project.organizationId] ?? 'viewer') !== 'viewer'}
                submitLabel="Save and start analysis"
                onSaved={async () => {
                  if (!(await refreshSession())) {
                    toast.error(RELOAD_FAILED);
                    return;
                  }
                  // Creates the run (or recovers an active one); progress is shown on Overview.
                  const started = await startAnalysisRun(project.id);
                  if (!started.ok) {
                    toast.error(started.error?.message ?? 'Could not start the analysis. You can retry from Overview.');
                  }
                  await queryClient.invalidateQueries({ queryKey: queryKeys.analysisRuns(project.id) });
                  navigate(projectPath(project.id), { replace: true });
                }}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
