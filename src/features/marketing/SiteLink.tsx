import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';

/** A link from MARKETING_CONFIG. "#pricing" is a part of the landing page and works from every public page. */
export function SiteLink({ href, ...props }: { href: string } & Omit<ComponentProps<typeof Link>, 'to'>) {
  return <Link to={href.startsWith('#') ? { pathname: '/', hash: href } : href} {...props} />;
}
