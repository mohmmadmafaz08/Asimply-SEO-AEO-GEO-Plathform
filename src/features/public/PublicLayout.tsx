import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { APP_CONFIG } from '@/src/lib/config';
import { useAppSession } from '@/src/lib/session';
import { BrandMark } from '@/src/components/shared/BrandMark';

export function PublicLayout() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAppSession();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const navLinks = [
    { label: 'Features', to: '/features' },
    { label: 'How it works', to: '/how-it-works' },
    { label: 'Pricing', to: '/pricing' },
    { label: user ? 'Workspace' : 'Sign in', to: user ? '/app/overview' : '/login' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text-primary)]">
      <header
        className={`sticky top-0 z-40 transition-colors duration-150 ${
          scrolled
            ? 'border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur-sm'
            : 'border-b border-transparent bg-transparent'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Brand mark */}
          <Link
            to="/"
            className="whitespace-nowrap shrink-0"
          >
            <BrandMark />
          </Link>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-[14px] font-medium text-[var(--text-secondary)]">
            {navLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors hover:text-[var(--text-primary)] hover:underline underline-offset-4 ${
                    isActive ? 'text-[var(--text-primary)]' : ''
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-2 shrink-0">
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link to={user ? '/app/overview' : '/signup'}>
                {user ? 'Open App' : 'Start Free'}
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-9 w-9"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </header>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="right" className="max-w-xs">
          <SheetHeader>
            <SheetTitle>{APP_CONFIG.productName}</SheetTitle>
          </SheetHeader>
          <SheetBody className="flex flex-col gap-3">
            {navLinks.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="rounded-[7px] px-3 py-2 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
              >
                {item.label}
              </Link>
            ))}
            <Button asChild className="mt-2">
              <Link to={user ? '/app/overview' : '/signup'} onClick={() => setMobileOpen(false)}>
                {user ? 'Open App' : 'Start Free'}
              </Link>
            </Button>
          </SheetBody>
        </SheetContent>
      </Sheet>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-[var(--border)] bg-[var(--surface-subtle)] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6">
          <div>
            <BrandMark size="sm" />
            <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">{APP_CONFIG.tagline}</p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-[13px] text-[var(--text-secondary)]">
            <Link to="/features" className="hover:text-[var(--text-primary)]">Features</Link>
            <Link to="/how-it-works" className="hover:text-[var(--text-primary)]">How it works</Link>
            <Link to="/pricing" className="hover:text-[var(--text-primary)]">Pricing</Link>
            <Link to="/login" className="hover:text-[var(--text-primary)]">Sign in</Link>
          </div>
          <div className="text-[12px] text-[var(--text-muted)]">
            © {new Date().getFullYear()} {APP_CONFIG.productName}
          </div>
        </div>
      </footer>
    </div>
  );
}
