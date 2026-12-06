import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { completeGscConnection } from '@/src/lib/api/seoConnectionApi';
import { projectPath } from '@/src/features/workspace/sections';

const DENIED: Record<string, string> = {
  access_denied: 'Access to Search Console was not granted, so nothing was connected.',
};

/**
 * Google's redirect target. The code and state are read once, removed from the address bar and history, and sent to
 * the server, which checks the state (single use, bound to this user and project) before exchanging the code.
 */
export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const denied = params.get('error');
    window.history.replaceState(null, '', window.location.pathname);
    if (denied) {
      setProblem(DENIED[denied] ?? 'Google did not complete the authorization, so nothing was connected.');
      return;
    }
    if (!code || !state || code.length > 2048 || state.length > 512) {
      setProblem('This page was opened without a valid Google authorization response.');
      return;
    }
    void completeGscConnection(code, state).then((result) => {
      if (result.ok && result.data) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(result.data.projectId) });
        navigate(projectPath(result.data.projectId, 'seo'), { replace: true });
      } else {
        setProblem(result.error?.message ?? 'Could not complete the Google authorization.');
      }
    });
  }, [navigate, queryClient]);

  return (
    <div className="mx-auto max-w-xl p-8">
      {problem ? (
        <div className="space-y-4">
          <ErrorState title="Search Console was not connected" message={problem} />
          <p className="text-center text-[13px]"><Link to="/app" className="font-medium text-[var(--accent)] hover:underline">Back to your workspace</Link></p>
        </div>
      ) : (
        <div className="space-y-3" role="status" aria-label="Completing the Google authorization">
          <p className="text-[14px] text-[var(--text-primary)]">Completing the Search Console connection…</p>
          <Skeleton className="h-24 w-full" />
        </div>
      )}
    </div>
  );
}
