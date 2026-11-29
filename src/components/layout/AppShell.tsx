import { Suspense, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sheet, SheetContent } from '@/src/components/ui/sheet';
import { Breadcrumbs } from '@/src/features/workspace/Breadcrumbs';
import { WorkspaceLoading } from '@/src/features/workspace/WorkspaceGate';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

/** Layout for project workspace routes. Access checks happen in ProjectWorkspace. */
export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg)] text-[var(--text-primary)]">
      <div className="hidden lg:block h-full shrink-0">
        <Sidebar collapsed={collapsed} onToggleCollapse={() => setCollapsed((c) => !c)} />
      </div>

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
        <Topbar onOpenMobileNav={() => setMobileOpen(true)} />
        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1280px]">
            <Breadcrumbs />
            <Suspense fallback={<WorkspaceLoading label="Loading page..." />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
