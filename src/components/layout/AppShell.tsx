import { useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { Sheet, SheetContent } from '@/src/components/ui/sheet';
import { useAppSession } from '@/src/lib/session';
import { ErrorState } from '@/src/components/shared/States';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppShell() {
  const {
    user,
    organizations,
    projects,
    demoMode,
    isLoading,
    loadError,
    refreshSession,
  } = useAppSession();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  if (isLoading) {
    return (
      <div role="status" className="p-8 text-center text-[13px] text-[var(--text-secondary)]">
        Loading your workspace...
      </div>
    );
  }
  if (loadError && !demoMode) {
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

  if (!user && !demoMode) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  if (organizations.length === 0 && !demoMode) {
    return <Navigate to="/onboarding" replace />;
  }
  // Allow /app/settings even when no project exists yet so user can inspect developer toggle if desired
  if (projects.length === 0 && !demoMode && !location.pathname.startsWith('/app/settings')) {
    return <Navigate to="/onboarding?step=2" replace />;
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg)] text-[var(--text-primary)]">
      {/* Desktop sidebar */}
      <div className="hidden lg:block h-full shrink-0">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((c) => !c)}
        />
      </div>

      {/* Mobile drawer sidebar */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="p-0 w-[260px]">
          <Sidebar
            collapsed={false}
            onToggleCollapse={() => setMobileOpen(false)}
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {demoMode && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--medium)]/40 bg-[var(--medium-soft)] px-4 py-1.5 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-[var(--medium)]" />
              Demo data. Not real metrics
            </span>
            <button
              type="button"
              onClick={() => navigate('/app/settings?tab=developer')}
              className="text-[12px] text-[var(--accent)] hover:underline cursor-pointer"
            >
              Manage in Settings &gt; Developer
            </button>
          </div>
        )}

        <Topbar onOpenMobileNav={() => setMobileOpen(true)} />

        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1280px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
