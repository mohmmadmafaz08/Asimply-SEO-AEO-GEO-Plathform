import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/src/components/ui/button';
import { StatusBadge } from '@/src/components/shared/Badges';
import { Notice } from '@/src/components/shared/Notice';
import { Skeleton } from '@/src/components/ui/skeleton';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import type { Project, VerificationChallenge, VerificationMethod } from '@/src/lib/types';
import { onboardingPath } from '@/src/features/workspace/progress';
import { OnboardingStepSection } from '../OnboardingFrame';
import { RELOAD_FAILED } from './messages';
import { MethodPicker, TokenInstructions } from './VerifyMethod';

export function VerifyStep({ project }: { project: Project }) {
  const navigate = useNavigate();
  const { organizationRoles, refreshSession } = useAppSession();
  const canVerify = ['owner', 'admin'].includes(organizationRoles[project.organizationId] ?? '');
  const [method, setMethod] = useState<VerificationMethod>(project.verificationMethod);
  const [challenge, setChallenge] = useState<VerificationChallenge | null>(null);
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verifyInProgress = useRef(false);

  useEffect(() => {
    if (!canVerify) return;
    let cancelled = false;
    setLoadingChallenge(true);
    setChallenge(null); // never show one method's token under another method's instructions
    setError(null);
    // The server returns the current pending token for this method, or issues a new one.
    void authApi.createVerificationChallenge(project.id, method).then((result) => {
      if (cancelled) return;
      setLoadingChallenge(false);
      if (result.ok && result.data) setChallenge(result.data);
      else setError(result.error?.message ?? 'Could not create a verification token.');
    });
    return () => {
      cancelled = true;
    };
  }, [canVerify, method, project.id]);

  const verify = async () => {
    if (verifyInProgress.current) return;
    verifyInProgress.current = true;
    setVerifying(true);
    setError(null);
    const result = await authApi.verifyProjectOwnership(project.id, method);
    verifyInProgress.current = false;
    setVerifying(false);
    if (!result.ok) {
      setError(result.error?.message ?? 'Verification failed.');
      return;
    }
    toast.success('Website ownership verified');
    if (!(await refreshSession())) {
      setError(RELOAD_FAILED);
      return;
    }
    navigate(onboardingPath({ projectId: project.id }), { replace: true });
  };

  return (
    <OnboardingStepSection
      title="Verify website ownership"
      meta={<StatusBadge status={project.verificationStatus} />}
      description={<>Add a verification token to <span className="font-mono text-primary">{project.domain}</span>, then check it here.</>}
    >
      {!canVerify ? (
        <Notice role="alert">Only organization owners and admins can verify website ownership.</Notice>
      ) : (
        <div className="space-y-6">
          <MethodPicker value={method} onChange={setMethod} disabled={loadingChallenge || verifying} />
          {loadingChallenge && (
            <div role="status" className="space-y-2">
              <p className="text-sm text-secondary">Preparing your verification token...</p>
              <Skeleton className="h-16 w-full" />
            </div>
          )}
          {challenge && !loadingChallenge && <TokenInstructions method={method} project={project} token={challenge.token} />}
          {error && <Notice tone="critical" role="alert" title="Ownership is not verified">{error}</Notice>}
          <Button size="lg" loading={verifying} disabled={loadingChallenge || !challenge} onClick={() => void verify()}>
            Verify ownership
          </Button>
        </div>
      )}
    </OnboardingStepSection>
  );
}
