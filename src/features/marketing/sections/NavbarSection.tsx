import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { useAppSession } from '@/src/lib/session';

export function NavbarSection() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAppSession();
  const { navbar } = MARKETING_CONFIG;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-40 transition-colors duration-200 ${
        scrolled
          ? 'border-b border-[#E7E8EC] bg-[#FFFFFF]'
          : 'border-b border-transparent bg-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-6 px-5 sm:px-8">
        <Link
          to="/"
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#5B5BD6]"
          aria-label={`${APP_CONFIG.productName} home`}
        >
          <BrandMark textClassName="text-[#16181D]" />
        </Link>

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-[14px] font-medium text-[#5B606B]"
        >
          {navbar.links.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#16181D]"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <Link
            to={user ? '/app/overview' : navbar.loginHref}
            className="hidden sm:inline-flex items-center px-3 py-1.5 text-[14px] font-medium text-[#5B606B] whitespace-nowrap shrink-0 transition-colors hover:text-[#16181D]"
          >
            {user ? 'Workspace' : navbar.loginLabel}
          </Link>
          <Link
            to={user ? '/app/overview' : navbar.ctaHref}
            className="hidden sm:inline-flex h-9 items-center justify-center rounded-[7px] bg-[#5B5BD6] px-4 text-[14px] font-medium text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#4F4FC4]"
          >
            {user ? 'Open App' : navbar.ctaLabel}
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[7px] border border-[#E7E8EC] bg-[#FFFFFF] text-[#16181D] md:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
        </div>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="right" className="max-w-xs bg-[#FFFFFF] text-[#16181D] border-[#E7E8EC]">
          <SheetHeader className="border-[#E7E8EC]">
            <SheetTitle className="text-[#16181D]">{APP_CONFIG.productName}</SheetTitle>
          </SheetHeader>
          <SheetBody className="flex flex-col gap-2">
            {navbar.links.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-[7px] px-3 py-2 text-[15px] font-medium text-[#16181D] hover:bg-[#FAFAFB]"
              >
                {item.label}
              </a>
            ))}
            <div className="mt-4 flex flex-col gap-2 border-t border-[#E7E8EC] pt-4">
              <Link
                to={user ? '/app/overview' : navbar.loginHref}
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-10 items-center justify-center rounded-[7px] border border-[#E7E8EC] bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#16181D] hover:bg-[#FAFAFB]"
              >
                {user ? 'Workspace' : navbar.loginLabel}
              </Link>
              <Link
                to={user ? '/app/overview' : navbar.ctaHref}
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-10 items-center justify-center rounded-[7px] bg-[#5B5BD6] px-4 text-[14px] font-medium text-white hover:bg-[#4F4FC4]"
              >
                {user ? 'Open App' : navbar.ctaLabel}
              </Link>
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </header>
  );
}
