import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ErrorState } from '@/src/components/shared/States';
import { useAppSession } from '@/src/lib/session';

export function WorkspaceLoading({ label = 'Loading your workspace...' }: { label?: string }) {
  return (
    <div role="status" className="p-8 text-center text-[13px] text-[var(--text-secondary)]">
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
      <div className="mx-auto max-w-2xl p-8">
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
