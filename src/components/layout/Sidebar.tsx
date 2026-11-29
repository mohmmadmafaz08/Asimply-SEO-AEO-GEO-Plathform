import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Bot,
  CreditCard,
  FileEdit,
  Globe,
  HelpCircle,
  LayoutDashboard,
  MessageSquareQuote,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Search,
  Settings,
  Shield,
  Sparkles,
  Users,
  Waypoints,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { APP_CONFIG } from '@/src/lib/config';
import { useAppSession } from '@/src/lib/session';
import { autopilotApi } from '@/src/lib/api/autopilotApi';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { cn } from '@/src/lib/utils';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigate?: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse, onNavigate }: SidebarProps) {
  const { user, activeProject } = useAppSession();

  const { data: tasksRes } = useQuery({
    queryKey: ['autopilot', 'tasks', activeProject?.id ?? 'none'],
    queryFn: () => autopilotApi.getTasks(activeProject?.id ?? ''),
    enabled: Boolean(activeProject?.id),
  });

  const pendingCount = (tasksRes?.data ?? []).filter(
    (t) => t.status === 'awaiting_approval'
  ).length;

  const navItems = [
    { label: 'Overview', to: '/app/overview', icon: LayoutDashboard },
    { label: 'Website Projects', to: '/app/projects', icon: Globe },
    { label: 'SEO Intelligence', to: '/app/seo', icon: Search },
    { label: 'AEO Intelligence', to: '/app/aeo', icon: MessageSquareQuote },
    { label: 'GEO Intelligence', to: '/app/geo', icon: Sparkles },
    { label: 'Content Studio', to: '/app/content', icon: FileEdit },
    { label: 'AI Autopilot', to: '/app/autopilot', icon: Bot, badge: pendingCount },
    { label: 'Competitors', to: '/app/competitors', icon: Waypoints },
    { label: 'Analytics & Reports', to: '/app/analytics', icon: BarChart3 },
    { label: 'Integrations', to: '/app/integrations', icon: Plug },
    { label: 'Team', to: '/app/team', icon: Users },
    { label: 'Billing', to: '/app/billing', icon: CreditCard },
    { label: 'Settings', to: '/app/settings', icon: Settings },
  ];

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-[var(--border)] bg-[var(--surface-subtle)] transition-[width] duration-150',
        collapsed ? 'w-[64px]' : 'w-[244px]'
      )}
    >
      <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-3.5">
        <NavLink
          to="/app/overview"
          onClick={onNavigate}
          aria-label={APP_CONFIG.productName}
          className="whitespace-nowrap"
        >
          <BrandMark size="sm" showName={!collapsed} />
        </NavLink>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="rounded-[6px] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'flex items-center justify-between rounded-[7px] px-2.5 py-2 text-[13px] font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg)] hover:text-[var(--text-primary)]'
                )
              }
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
              </span>
              {!collapsed && item.badge !== undefined && item.badge > 0 && (
                <span className="ml-2 rounded-[4px] bg-[var(--accent)] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}

        {user?.role === 'platform_admin' && (
          <div className="mt-3 border-t border-[var(--border)] pt-3">
            <NavLink
              to="/admin"
              onClick={onNavigate}
              title={collapsed ? 'Platform Admin' : undefined}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] font-medium transition-colors',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg)] hover:text-[var(--text-primary)]'
                )
              }
            >
              <Shield className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate whitespace-nowrap">Platform Admin</span>}
            </NavLink>
          </div>
        )}
      </nav>

      {!collapsed && (
        <div className="border-t border-[var(--border)] p-3">
          <NavLink
            to="/how-it-works"
            className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span>Documentation & guides</span>
          </NavLink>
        </div>
      )}
    </aside>
  );
}
