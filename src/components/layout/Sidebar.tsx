import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Eye,
  FileText,
  HelpCircle,
  LayoutDashboard,
  ListChecks,
  MessageSquareQuote,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  Search,
  Settings,
  Sparkles,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { APP_CONFIG } from '@/src/lib/config';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { cn } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import {
  projectPath,
  WORKSPACE_SECTIONS,
  type WorkspaceSectionId,
} from '@/src/features/workspace/sections';

const SECTION_ICONS: Record<WorkspaceSectionId, LucideIcon> = {
  overview: LayoutDashboard,
  audit: ScanSearch,
  seo: Search,
  aeo: MessageSquareQuote,
  geo: Sparkles,
  'ai-visibility': Eye,
  competitors: Waypoints,
  content: FileText,
  'action-plan': ListChecks,
  reports: BarChart3,
  settings: Settings,
};

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigate?: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse, onNavigate }: SidebarProps) {
  const { project } = useWorkspace();

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-[var(--border)] bg-[var(--surface-subtle)] transition-[width] duration-150',
        collapsed ? 'w-[64px]' : 'w-[244px]'
      )}
    >
      <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-3.5">
        <NavLink
          to={projectPath(project.id)}
          onClick={onNavigate}
          aria-label={`${APP_CONFIG.productName} overview`}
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
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {WORKSPACE_SECTIONS.map((section) => {
          const Icon = SECTION_ICONS[section.id];
          return (
            <NavLink
              key={section.id}
              to={projectPath(project.id, section.id)}
              onClick={onNavigate}
              title={collapsed ? section.label : undefined}
              aria-label={collapsed ? section.label : undefined}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg)] hover:text-[var(--text-primary)]'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate whitespace-nowrap">{section.label}</span>}
            </NavLink>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="border-t border-[var(--border)] p-3">
          <NavLink
            to="/how-it-works"
            onClick={onNavigate}
            className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>How {APP_CONFIG.productName} works</span>
          </NavLink>
        </div>
      )}
    </aside>
  );
}
