import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Section } from '@/src/components/shared/Section';

/** A titled section of an SEO tab, with an optional "view all" link and a label naming where the data comes from. */
export function Panel({ title, label, moreHref, moreLabel = 'View all', children }: {
  title: string; label?: ReactNode; moreHref?: string; moreLabel?: string; children: ReactNode;
}) {
  return (
    <Section title={title} meta={label}
      actions={moreHref && <Link to={moreHref} className="text-sm font-medium text-accent hover:underline">{moreLabel}</Link>}>
      <div className="space-y-4">{children}</div>
    </Section>
  );
}
