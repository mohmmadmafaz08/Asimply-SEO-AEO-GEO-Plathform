import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { Button } from '@/src/components/ui/button';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { useAppSession } from '@/src/lib/session';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from './MarketingSection';
import { SiteLink } from './SiteLink';

/** The header of every public page. A signed-in visitor gets one way back to the workspace. */
export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const { user } = useAppSession();
  const { navbar } = MARKETING_CONFIG;
  const close = () => setOpen(false);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-body">
      <div className={cn(SITE_WIDTH, 'flex h-14 items-center justify-between gap-6')}>
        <Link to="/" aria-label={`${APP_CONFIG.productName} home`} className="inline-flex shrink-0"><BrandMark size="sm" /></Link>
        <nav aria-label="Primary" className="hidden items-center gap-6 text-sm text-secondary md:flex">
          {navbar.links.map((item) => (
            <SiteLink key={item.href} href={item.href} className="transition-colors hover:text-primary">{item.label}</SiteLink>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          {!user && <Button asChild variant="ghost" className="max-sm:hidden"><Link to={navbar.loginHref}>{navbar.loginLabel}</Link></Button>}
          <Button asChild><Link to={user ? '/app' : navbar.ctaHref}>{user ? 'Open workspace' : navbar.ctaLabel}</Link></Button>
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="max-w-xs" aria-describedby={undefined}>
          <SheetHeader><SheetTitle>{APP_CONFIG.productName}</SheetTitle></SheetHeader>
          <SheetBody className="px-2 py-2 sm:px-2">
            <nav aria-label="Menu" className="flex flex-col">
              {[...navbar.links, ...(user ? [] : [{ label: navbar.loginLabel, href: navbar.loginHref }])].map((item) => (
                <SiteLink key={item.href} href={item.href} onClick={close}
                  className="flex min-h-11 items-center rounded-md px-3 text-lg text-primary transition-colors hover:bg-hover">
                  {item.label}
                </SiteLink>
              ))}
            </nav>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </header>
  );
}
