import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { useAppSession } from '@/src/lib/session';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { isProjectConfigured, onboardingPath } from '@/src/features/workspace/progress';
import { projectPath, SETTINGS_TABS, WORKSPACE_SECTIONS } from '@/src/features/workspace/sections';

type CommandItem = { label: string; group: string; path: string };

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const { projects } = useAppSession();
  const { project, organization } = useWorkspace();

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
    const pages: CommandItem[] = WORKSPACE_SECTIONS
      .filter((section) => section.id !== 'settings')
      .map((section) => ({ label: section.label, group: 'Pages', path: projectPath(project.id, section.id) }));
    const settings: CommandItem[] = SETTINGS_TABS.map((tab) => ({
      label: `Settings: ${tab.label}`,
      group: 'Settings',
      path: projectPath(project.id, 'settings', tab.id),
    }));
    const websites: CommandItem[] = projects
      .filter((candidate) => candidate.organizationId === organization.id && candidate.id !== project.id)
      .map((candidate) => ({
        label: `Switch to ${candidate.name} (${candidate.domain})`,
        group: 'Websites',
        path: isProjectConfigured(candidate)
          ? projectPath(candidate.id)
          : onboardingPath({ projectId: candidate.id }),
      }));
    const all = [...pages, ...settings, ...websites];
    const q = query.trim().toLowerCase();
    return q ? all.filter((item) => item.label.toLowerCase().includes(q)) : all;
  }, [organization.id, project.id, projects, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg p-0 overflow-hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>Jump to a page or website</DialogTitle>
        </DialogHeader>
        <div className="flex items-center border-b border-[var(--border)] px-3.5 py-2.5">
          <Search className="mr-2.5 h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page or switch website..."
            aria-label="Search pages and websites"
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
                key={item.path}
                type="button"
                onClick={() => {
                  navigate(item.path);
                  onOpenChange(false);
                }}
                className="flex w-full items-center justify-between rounded-[6px] px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <div>
                  <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                  <span className="ml-2 text-[11px] text-[var(--text-muted)]">{item.group}</span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
