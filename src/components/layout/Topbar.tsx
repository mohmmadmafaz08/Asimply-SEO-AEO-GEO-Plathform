import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useClerk } from '@clerk/react';
import { LogOut, Menu, Moon, ScrollText, Search, Settings, Sparkles, Sun } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/src/components/ui/popover';
import { useAppSession } from '@/src/lib/session';
import { Breadcrumbs } from '@/src/features/workspace/Breadcrumbs';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { useCopilot } from '@/src/features/ai/CopilotContext';
import { OrganizationSwitcher } from './OrganizationSwitcher';
import { ProjectSwitcher } from './ProjectSwitcher';
import { CommandPalette } from './CommandPalette';

const SHORTCUT_HINT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

/** Where you are (organization, website, page) on the left; search, Copilot and account on the right. */
export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { darkMode, setDarkMode } = useAppSession();
  const [cmdOpen, setCmdOpen] = useState(false);
  const copilot = useCopilot();

  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-body px-2 sm:px-4 lg:pl-5 lg:pr-4">
        <div className="flex min-w-0 items-center gap-0.5">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation menu">
            <Menu className="h-4 w-4" />
          </Button>
          <OrganizationSwitcher />
          <span aria-hidden="true" className="hidden text-disabled sm:inline">/</span>
          <ProjectSwitcher />
          <Breadcrumbs pageOnly className="ml-0.5 hidden min-w-0 lg:block" />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" onClick={() => setCmdOpen(true)} aria-label="Jump to a page or website"
            className="w-8 px-0 text-muted pointer-coarse:w-9 xl:w-auto xl:px-2">
            <Search className="h-4 w-4" aria-hidden="true" />
            <kbd className="hidden font-mono text-2xs xl:inline">{SHORTCUT_HINT}</kbd>
          </Button>
          {copilot && (
            <Button variant="ghost" className="w-8 px-0 pointer-coarse:w-9 sm:w-auto sm:px-2.5" onClick={() => copilot.open()} aria-label="Open the SEO Copilot">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Copilot</span>
            </Button>
          )}
          <Button variant="ghost" size="icon" onClick={() => setDarkMode(!darkMode)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}>
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <AccountMenu />
        </div>
      </header>
      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />
    </>
  );
}

function AccountMenu() {
  const { user } = useAppSession();
  const { project, role } = useWorkspace();
  const { signOut } = useClerk();
  const navigate = useNavigate();
  const initial = (user?.fullName ?? user?.email ?? '?').trim().charAt(0).toUpperCase();

  const handleSignOut = async () => {
    try {
      await signOut();
      navigate('/login');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign out');
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Account menu"
          className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-selected text-xs font-semibold text-primary transition-colors hover:bg-track pointer-coarse:h-9 pointer-coarse:w-9">
          {initial}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2 py-1.5">
          <div className="truncate text-sm font-medium text-primary">{user?.fullName}</div>
          <div className="truncate text-xs text-muted">{user?.email} · {role}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate(projectPath(project.id, 'settings', 'organization'))}>
          <Settings className="h-4 w-4 text-muted" aria-hidden="true" />
          Organization settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate(projectPath(project.id, 'settings', 'audit-log'))}>
          <ScrollText className="h-4 w-4 text-muted" aria-hidden="true" />
          Verification audit log
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleSignOut}>
          <LogOut className="h-4 w-4 text-muted" aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
