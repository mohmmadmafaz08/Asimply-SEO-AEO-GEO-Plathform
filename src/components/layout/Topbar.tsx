import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useClerk } from '@clerk/react';
import { HelpCircle, LogOut, Menu, Moon, Search, Settings, Sparkles, Sun, User } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/src/components/ui/popover';
import { useAppSession } from '@/src/lib/session';
import { APP_CONFIG } from '@/src/lib/config';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { projectPath } from '@/src/features/workspace/sections';
import { useCopilot } from '@/src/features/ai/CopilotContext';
import { OrganizationSwitcher } from './OrganizationSwitcher';
import { ProjectSwitcher } from './ProjectSwitcher';
import { NotificationCenter } from './NotificationCenter';
import { CommandPalette } from './CommandPalette';

const SHORTCUT_HINT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { user, darkMode, setDarkMode } = useAppSession();
  const { project, role } = useWorkspace();
  const { signOut } = useClerk();
  const [cmdOpen, setCmdOpen] = useState(false);
  const navigate = useNavigate();
  const copilot = useCopilot();

  const handleSignOut = async () => {
    try {
      await signOut();
      navigate('/login');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign out');
    }
  };

  return (
    <>
      <header className="flex h-14 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 lg:hidden"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </Button>

          <OrganizationSwitcher />
          <span aria-hidden="true" className="text-[var(--text-muted)]">/</span>
          <ProjectSwitcher />

          <Button
            variant="outline"
            size="sm"
            onClick={() => setCmdOpen(true)}
            className="ml-1.5 hidden h-8 w-48 justify-between px-2.5 text-[12px] text-[var(--text-muted)] xl:inline-flex"
          >
            <span className="flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              <span>Jump to...</span>
            </span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px]">
              {SHORTCUT_HINT}
            </kbd>
          </Button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCmdOpen(true)}
            className="h-8 w-8 xl:hidden"
            aria-label="Jump to a page or website"
          >
            <Search className="h-4 w-4" />
          </Button>

          {copilot && (
            <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5" onClick={() => copilot.open()} aria-label="Open the SEO Copilot">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Copilot</span>
            </Button>
          )}

          <NotificationCenter />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="hidden h-8 w-8 sm:inline-flex" aria-label="Help menu">
                <HelpCircle className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => navigate('/how-it-works')}>
                How {APP_CONFIG.productName} works
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate(projectPath(project.id, 'settings', 'audit-log'))}>
                Verification audit log
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => setDarkMode(!darkMode)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 gap-2 px-2.5" aria-label="Account menu">
                <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span className="hidden max-w-[120px] truncate md:inline">{user?.fullName ?? 'Account'}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <div className="px-2.5 py-2">
                <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">{user?.fullName}</div>
                <div className="truncate text-[12px] text-[var(--text-muted)]">
                  {user?.email} · {role}
                </div>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate(projectPath(project.id, 'settings', 'organization'))}>
                <Settings className="h-3.5 w-3.5" />
                Organization settings
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleSignOut} className="text-[var(--critical)]">
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />
    </>
  );
}
