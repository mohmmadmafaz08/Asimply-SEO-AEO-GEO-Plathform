import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '@/src/components/shared/BrandMark';

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-[var(--surface-subtle)] px-4 py-12">
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-6 flex items-center justify-between">
          <Link to="/">
            <BrandMark />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to site
          </Link>
        </div>
        {children}
      </div>
    </div>
  );
}
