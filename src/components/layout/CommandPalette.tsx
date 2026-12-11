import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/src/components/ui/dialog';
import { cn } from '@/src/lib/utils';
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
  const [active, setActive] = useState(0);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const navigate = useNavigate();
  const { projects } = useAppSession();
  const { project, organization } = useWorkspace();

  useEffect(() => {
    const onShortcut = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [open, onOpenChange]);

  // Every opening starts fresh.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
  }, [open]);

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

  const current = Math.min(active, items.length - 1);

  const go = (item: CommandItem | undefined) => {
    if (!item) return;
    navigate(item.path);
    onOpenChange(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      go(items[current]);
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step || items.length === 0) return;
    event.preventDefault();
    const next = (current + step + items.length) % items.length;
    setActive(next);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[12vh] translate-y-0 overflow-hidden p-0" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Jump to a page or website</DialogTitle>
        <div className="flex h-12 items-center gap-2.5 border-b border-line pl-4 pr-12">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          <input
            autoFocus
            role="combobox"
            aria-label="Search pages and websites"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={items.length ? `${listId}-${current}` : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder="Jump to a page or switch website..."
            className="h-full min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted focus-visible:outline-none pointer-coarse:text-lg"
          />
        </div>
        {items.length === 0 && <p role="status" className="px-4 py-8 text-center text-sm text-secondary">No matching pages or websites.</p>}
        <ul ref={list} id={listId} role="listbox" aria-label="Pages and websites" className="max-h-80 overflow-y-auto p-1.5 empty:hidden">
          {items.map((item, index) => (
            <li key={item.path} id={`${listId}-${index}`} role="option" aria-selected={index === current}
              onMouseMove={() => setActive(index)} onClick={() => go(item)}
              className={cn('flex min-h-8 items-center justify-between gap-4 rounded-md px-2.5 py-1 text-sm text-primary pointer-coarse:min-h-11', index === current && 'bg-hover')}>
              <span className="min-w-0 truncate">{item.label}</span>
              <span className="shrink-0 text-xs text-muted">{item.group}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
