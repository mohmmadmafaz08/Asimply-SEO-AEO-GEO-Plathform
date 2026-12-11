import { BrandMark } from '@/src/components/shared/BrandMark';
import { APP_CONFIG, MARKETING_CONFIG } from '@/src/lib/config';
import { cn } from '@/src/lib/utils';
import { SITE_WIDTH } from './MarketingSection';
import { SiteLink } from './SiteLink';

export function SiteFooter() {
  const { footer } = MARKETING_CONFIG;
  return (
    <footer className="border-t border-line bg-subtle">
      <div className={cn(SITE_WIDTH, 'flex flex-col gap-10 py-12 sm:flex-row sm:justify-between')}>
        <div>
          <BrandMark size="sm" />
          <p className="mt-3 text-sm text-secondary">{footer.description}</p>
          <p className="mt-6 text-xs text-muted">© {new Date().getFullYear()} {APP_CONFIG.productName}</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-10 sm:gap-16">
          {footer.columns.map((column) => (
            <div key={column.title}>
              <h2 className="text-sm font-medium text-primary">{column.title}</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <SiteLink href={link.href} className="text-secondary transition-colors hover:text-primary">{link.label}</SiteLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
