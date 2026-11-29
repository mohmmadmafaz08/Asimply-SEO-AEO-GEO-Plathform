import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useClerk } from '@clerk/react';
import {
  Building2,
  Check,
  HelpCircle,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  User,
} from 'lucide-react';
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
import { ProjectSwitcher } from './ProjectSwitcher';
import { NotificationCenter } from './NotificationCenter';
import { CommandPalette } from './CommandPalette';

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { user, organizations, activeOrg, setActiveOrgId, darkMode, setDarkMode } = useAppSession();
  const { signOut } = useClerk();
  const [cmdOpen, setCmdOpen] = useState(false);
  const navigate = useNavigate();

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
        <div className="flex items-center gap-2.5 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 lg:hidden"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </Button>

          <ProjectSwitcher />

          <Button
            variant="outline"
            size="sm"
            onClick={() => setCmdOpen(true)}
            className="hidden h-8 w-56 justify-between px-2.5 text-[12px] text-[var(--text-muted)] md:inline-flex"
          >
            <span className="flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              <span>Search workspace...</span>
            </span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px]">
              ⌘K
            </kbd>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCmdOpen(true)}
            className="h-8 w-8 md:hidden"
            aria-label="Search workspace"
          >
            <Search className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <NotificationCenter />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Help menu">
                <HelpCircle className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => navigate('/how-it-works')}>
                How {APP_CONFIG.productName} works
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/app/audit-log')}>
                Execution audit log
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/app/settings')}>
                Developer & workspace settings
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
              <Button variant="outline" size="sm" className="h-8 gap-2 px-2.5">
                <User className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span className="hidden max-w-[120px] truncate sm:inline">
                  {user?.fullName ?? 'Account'}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <div className="px-2.5 py-2">
                <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                  {user?.fullName}
                </div>
                <div className="truncate text-[12px] text-[var(--text-muted)]">
                  {user?.email} · {user?.role}
                </div>
              </div>
              <DropdownMenuSeparator />
              <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                Organizations
              </div>
              {organizations.map((org) => (
                <DropdownMenuItem
                  key={org.id}
                  onClick={() => setActiveOrgId(org.id)}
                  className="justify-between"
                >
                  <span className="flex items-center gap-2 truncate">
                    <Building2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span className="truncate">{org.name}</span>
                  </span>
                  {activeOrg?.id === org.id && (
                    <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                  )}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate('/app/settings')}>
                Profile & settings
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
