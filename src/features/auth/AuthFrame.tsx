import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { APP_CONFIG } from '@/src/lib/config';

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-body text-primary">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4 sm:px-6">
        <Link to="/" aria-label={`${APP_CONFIG.productName} home`} className="inline-flex"><BrandMark size="sm" /></Link>
        <Link to="/" className="text-sm text-secondary transition-colors hover:text-primary">Back to site</Link>
      </header>
      <main className="flex flex-1 justify-center px-4 py-12 sm:items-center sm:pb-24">{children}</main>
    </div>
  );
}
