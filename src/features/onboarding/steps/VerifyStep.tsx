import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertCircle, Check, Copy, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { StatusBadge } from '@/src/components/shared/Badges';
import { authApi } from '@/src/lib/api/authApi';
import { useAppSession } from '@/src/lib/session';
import type { Project, VerificationChallenge, VerificationMethod } from '@/src/lib/types';
import { onboardingPath } from '@/src/features/workspace/progress';
import { VERIFICATION_METHODS } from '@/src/lib/verificationMethods';
import { RELOAD_FAILED } from './messages';

function instructions(method: VerificationMethod, project: Project, token: string) {
  if (method === 'dns_txt') {
    return { text: <>Add this TXT record at <span className="font-mono">_asimply-verify.{project.domain}</span>:</>, value: token };
  }
  if (method === 'html_meta') {
    return {
      text: <>Paste this tag inside the <span className="font-mono">&lt;head&gt;</span> of your homepage:</>,
      value: `<meta name="asimply-site-verification" content="${token}" />`,
    };
  }
  return {
    text: <>Upload <span className="font-mono">asimply-verify.txt</span> to <span className="font-mono">{project.normalizedUrl.replace(/\/$/, '')}/asimply-verify.txt</span> containing:</>,
    value: token,
  };
}

export function VerifyStep({ project }: { project: Project }) {
  const navigate = useNavigate();
  const { organizationRoles, refreshSession } = useAppSession();
  const canVerify = ['owner', 'admin'].includes(organizationRoles[project.organizationId] ?? '');
  const [method, setMethod] = useState<VerificationMethod>(project.verificationMethod);
  const [challenge, setChallenge] = useState<VerificationChallenge | null>(null);
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const verifyInProgress = useRef(false);

  useEffect(() => {
    if (!canVerify) return;
    let cancelled = false;
    setLoadingChallenge(true);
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

  const copy = async (value: string) => {
    await navigator.clipboard?.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const detail = challenge ? instructions(method, project, challenge.token) : null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Verify website ownership</CardTitle>
          <StatusBadge status={project.verificationStatus} />
        </div>
        <CardDescription>
          Add a verification token to <span className="font-mono text-[var(--text-primary)]">{project.domain}</span>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!canVerify ? (
          <p role="alert" className="text-[13px] text-[var(--text-secondary)]">
            Only organization owners and admins can verify website ownership.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Verification method">
              {VERIFICATION_METHODS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={method === option.id}
                  onClick={() => setMethod(option.id)}
                  disabled={loadingChallenge || verifying}
                  className={`rounded-[7px] border px-3 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
                    method === option.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {loadingChallenge && <p role="status" className="text-[13px] text-[var(--text-secondary)]">Preparing your verification token...</p>}
            {detail && !loadingChallenge && (
              <div className="space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
                <p className="text-[13px] text-[var(--text-secondary)]">{detail.text}</p>
                <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px]">
                  <span className="truncate">{detail.value}</span>
                  <Button variant="ghost" size="sm" onClick={() => void copy(detail.value)}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    Copy
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <div role="alert" className="flex items-start gap-2.5 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3 text-[12px] text-[var(--critical)]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="font-medium">{error}</p>
              </div>
            )}
            <div className="flex justify-end pt-2">
              <Button onClick={() => void verify()} disabled={verifying || loadingChallenge || !challenge}>
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {verifying ? 'Checking...' : 'Verify ownership'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
