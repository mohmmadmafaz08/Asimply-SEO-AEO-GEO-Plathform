import type { ReactNode } from 'react';

export function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 text-[13px] sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <dt className="font-medium text-[var(--text-primary)]">{label}</dt>
      <dd className="min-w-0 break-words text-[var(--text-secondary)]">{children}</dd>
    </div>
  );
}
