import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { useAppSession } from '@/src/lib/session';

const ROUTE_COMMANDS = [
  { label: 'Overview Dashboard', path: '/app/overview', group: 'Workspace' },
  { label: 'Website Projects', path: '/app/projects', group: 'Workspace' },
  { label: 'SEO Intelligence', path: '/app/seo', group: 'Optimization' },
  { label: 'AEO Intelligence', path: '/app/aeo', group: 'Optimization' },
  { label: 'GEO Intelligence', path: '/app/geo', group: 'Optimization' },
  { label: 'Content Studio', path: '/app/content', group: 'Execution' },
  { label: 'AI Autopilot', path: '/app/autopilot', group: 'Execution' },
  { label: 'Execution Audit Log', path: '/app/audit-log', group: 'Execution' },
  { label: 'Competitors', path: '/app/competitors', group: 'Intelligence' },
  { label: 'Analytics & Reports', path: '/app/analytics', group: 'Intelligence' },
  { label: 'Integrations Center', path: '/app/integrations', group: 'Configuration' },
  { label: 'Team & Roles', path: '/app/team', group: 'Configuration' },
  { label: 'Billing & Usage', path: '/app/billing', group: 'Configuration' },
  { label: 'Settings & Developer', path: '/app/settings', group: 'Configuration' },
];

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { projects, setActiveProjectId, user } = useAppSession();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const items = useMemo(() => {
    type CommandItem = { label: string; path: string; group: string; projectId?: string };
    const routes: CommandItem[] =
      user?.role === 'platform_admin'
        ? [...ROUTE_COMMANDS, { label: 'Platform Admin', path: '/admin', group: 'Platform' }]
        : ROUTE_COMMANDS;

    const projectCommands: CommandItem[] = projects.map((p) => ({
      label: `Switch to ${p.name} (${p.domain})`,
      path: '/app/overview',
      group: 'Websites',
      projectId: p.id,
    }));

    const all: CommandItem[] = [...routes, ...projectCommands];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (i) => i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q)
    );
  }, [projects, query, user?.role]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-0 overflow-hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>Global Search</DialogTitle>
        </DialogHeader>
        <div className="flex items-center border-b border-[var(--border)] px-3.5 py-2.5">
          <Search className="mr-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page or switch website..."
            className="border-0 bg-transparent px-0 focus-visible:ring-0 focus-visible:border-0"
          />
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              No matching pages or websites.
            </div>
          ) : (
            items.map((item) => (
              <button
                key={`${item.group}-${item.label}`}
                type="button"
                onClick={() => {
                  if ('projectId' in item && item.projectId) {
                    setActiveProjectId(item.projectId);
                  }
                  navigate(item.path);
                  onOpenChange(false);
                }}
                className="flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <div>
                  <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                  <span className="ml-2 text-[11px] text-[var(--text-muted)]">{item.group}</span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
