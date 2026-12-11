import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { ErrorState } from '@/src/components/shared/States';
import { useAppSession } from '@/src/lib/session';
import { WorkspaceLoading } from '@/src/features/workspace/WorkspaceGate';
import {
  isProjectConfigured,
  resolveOnboardingView,
} from '@/src/features/workspace/progress';
import { projectPath } from '@/src/features/workspace/sections';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { startAnalysisRun } from '@/src/lib/api/analysisApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { BusinessContextForm } from './BusinessContextForm';
import { OnboardingFrame, OnboardingStepSection } from './OnboardingFrame';
import { RELOAD_FAILED } from './steps/messages';
import { OrganizationStep } from './steps/OrganizationStep';
import { VerifyStep } from './steps/VerifyStep';
import { WebsiteStep } from './steps/WebsiteStep';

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
      <div className="mx-auto max-w-xl px-4 py-16">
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
    <OnboardingFrame
      step={view.step}
      action={hasWorkspace && <Button variant="ghost" onClick={() => navigate('/app')}>Go to workspace</Button>}
    >
      {view.step === 'organization' && <OrganizationStep />}
      {view.step === 'website' && view.organizationId && <WebsiteStep organizationId={view.organizationId} />}
      {view.step === 'verify' && project && <VerifyStep project={project} />}
      {view.step === 'context' && project && (
        <OnboardingStepSection
          title="Business context"
          description={`Describes your business so analysis of ${project.domain} can focus on your products, locations and audience. You can change it later in Settings.`}
        >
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
        </OnboardingStepSection>
      )}
    </OnboardingFrame>
  );
}
