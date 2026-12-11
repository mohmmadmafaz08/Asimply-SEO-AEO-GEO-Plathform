import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/src/lib/utils';
import { useWorkspace } from './ProjectWorkspace';
import { buildBreadcrumbs } from './breadcrumb-trail';

/** With pageOnly the organization and website are left out, because the switchers beside it already name them. */
export function Breadcrumbs({ pageOnly = false, className }: { pageOnly?: boolean; className?: string }) {
  const { organization, project } = useWorkspace();
  const { pathname } = useLocation();
  const trail = buildBreadcrumbs(pathname, { organizationName: organization.name, project });
  const crumbs = pageOnly ? trail.slice(2) : trail;

  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className={cn('flex min-w-0 items-center gap-1.5', pageOnly ? 'text-sm' : 'flex-wrap text-xs')}>
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
              {(index > 0 || pageOnly) && <span aria-hidden="true" className="text-disabled">/</span>}
              {crumb.to && !last ? (
                <Link to={crumb.to} className="truncate text-muted transition-colors hover:text-primary">{crumb.label}</Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={cn('truncate', last ? 'font-medium text-primary' : 'text-muted')}>
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
