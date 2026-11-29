import { Link, useLocation } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useWorkspace } from './ProjectWorkspace';
import { buildBreadcrumbs } from './breadcrumb-trail';

export function Breadcrumbs() {
  const { organization, project } = useWorkspace();
  const { pathname } = useLocation();
  const crumbs = buildBreadcrumbs(pathname, { organizationName: organization.name, project });

  return (
    <nav aria-label="Breadcrumb" className="mb-4">
      <ol className="flex flex-wrap items-center gap-1 text-[12px] text-[var(--text-muted)]">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRight aria-hidden="true" className="h-3 w-3 shrink-0" />}
              {crumb.to && !last ? (
                <Link to={crumb.to} className="truncate hover:text-[var(--text-primary)]">
                  {crumb.label}
                </Link>
              ) : (
                <span
                  aria-current={last ? 'page' : undefined}
                  className={last ? 'truncate font-medium text-[var(--text-secondary)]' : 'truncate'}
                >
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
