import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ErrorState } from '@/src/components/shared/States';
import { useAppSession } from '@/src/lib/session';

export function WorkspaceLoading({ label = 'Loading your workspace...' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 px-4 py-24 text-sm text-secondary">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      {label}
    </div>
  );
}

/** Requires a signed-in user with a loaded workspace before rendering child routes. */
export function WorkspaceGate() {
  const { isLoading, isSignedIn, loadError, refreshSession } = useAppSession();
  const location = useLocation();

  if (isLoading) return <WorkspaceLoading />;
  if (!isSignedIn) {
    return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  }
  if (loadError) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <ErrorState
          title="Could not load your workspace"
          message={loadError}
          onRetry={() => void refreshSession()}
        />
      </div>
    );
  }
  return <Outlet />;
}
