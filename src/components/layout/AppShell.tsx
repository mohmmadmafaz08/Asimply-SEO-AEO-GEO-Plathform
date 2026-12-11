import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sheet, SheetContent, SheetTitle } from '@/src/components/ui/sheet';
import { Breadcrumbs } from '@/src/features/workspace/Breadcrumbs';
import { WorkspaceLoading } from '@/src/features/workspace/WorkspaceGate';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

const COLLAPSED_KEY = 'asimply:sidebar-collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false; // storage can be blocked; the sidebar then simply starts expanded
  }
}

/** Layout for project workspace routes. Access checks happen in ProjectWorkspace. */
export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  // The content area scrolls, not the window, so a new page has to be moved to its top.
  useEffect(() => { main.current?.scrollTo(0, 0); }, [pathname]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // Not remembered; nothing else depends on it.
    }
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-body text-primary">
      <a href="#main-content"
        className="sr-only z-50 rounded-md bg-accent px-3 py-2 text-sm font-medium text-on-accent focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <div className="hidden h-full shrink-0 lg:block">
        <Sidebar collapsed={collapsed} onToggleCollapse={toggleCollapsed} />
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[264px] p-0" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Sidebar collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar onOpenMobileNav={() => setMobileOpen(true)} />
        <main ref={main} id="main-content" tabIndex={-1}
          className="flex-1 overflow-y-auto px-4 pb-16 pt-5 outline-none sm:px-6 lg:px-8 lg:pt-7">
          <div className="mx-auto w-full max-w-[1240px]">
            <Breadcrumbs className="mb-3 lg:hidden" />
            <Suspense fallback={<WorkspaceLoading label="Loading page..." />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
