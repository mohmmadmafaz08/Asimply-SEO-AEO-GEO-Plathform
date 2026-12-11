import type { ReactNode } from 'react';

/** Stored facts, one per row. Wraps SettingsRow. */
export function SettingsList({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-line border-y border-line">{children}</dl>;
}

export function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2.5 text-sm sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <dt className="text-secondary">{label}</dt>
      <dd className="min-w-0 break-words text-primary">{children}</dd>
    </div>
  );
}
