import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  /** Facts about what is on screen (domain, data dates, status). Use MetaList. */
  meta?: ReactNode;
  actions?: ReactNode;
}

/** The one h1 of a workspace page. Space separates it from the content; section tabs bring their own line. */
export function PageHeader({ title, description, meta, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <h1 className="break-words text-xl font-semibold tracking-tight text-primary">{title}</h1>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-secondary">{description}</p>}
        {meta && <div className="mt-3">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
