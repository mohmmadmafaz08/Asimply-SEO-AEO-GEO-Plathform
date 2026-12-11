import { Suspense, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { SiteFooter } from '@/src/features/marketing/SiteFooter';
import { SiteHeader } from '@/src/features/marketing/SiteHeader';

/** Header, page and footer for every signed-out page except sign-in. */
export default function PublicLayout() {
  const { pathname, hash } = useLocation();
  useEffect(() => { if (!hash) window.scrollTo(0, 0); }, [pathname, hash]);

  return (
    <div className="flex min-h-dvh flex-col bg-body text-primary">
      <SiteHeader />
      <main className="flex-1">
        <Suspense fallback={<div role="status" aria-label="Loading page" className="min-h-dvh" />}>
          <Outlet />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}
