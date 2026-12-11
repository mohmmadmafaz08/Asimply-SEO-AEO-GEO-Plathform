import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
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
    <main className="mx-auto max-w-xl px-4 py-16">
      {problem ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight text-primary">Search Console was not connected</h1>
          <p role="alert" className="mt-2 text-sm text-secondary">{problem}</p>
          <Button asChild variant="outline" className="mt-5"><Link to="/app">Back to your workspace</Link></Button>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold tracking-tight text-primary">Connecting Search Console</h1>
          <p role="status" className="mt-2 flex items-center gap-2 text-sm text-secondary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Completing the Google authorization…
          </p>
        </>
      )}
    </main>
  );
}
