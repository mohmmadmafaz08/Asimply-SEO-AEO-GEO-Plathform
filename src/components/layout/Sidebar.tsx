import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  BotMessageSquare,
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
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { APP_CONFIG } from '@/src/lib/config';
import { BrandMark } from '@/src/components/shared/BrandMark';
import { cn } from '@/src/lib/utils';
import { useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { UNAVAILABLE_MODULES } from '@/src/features/workspace/modules';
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
  geo: BotMessageSquare,
  'ai-visibility': Eye,
  competitors: Waypoints,
  content: FileText,
  'action-plan': ListChecks,
  reports: BarChart3,
  settings: Settings,
};

/** The section that opens each group. The order itself comes from WORKSPACE_SECTIONS. */
const GROUP_STARTS: Partial<Record<WorkspaceSectionId, string>> = { audit: 'Analyse', 'action-plan': 'Act', settings: 'Manage' };

const ITEM = 'flex h-8 items-center gap-2.5 rounded-md px-2 text-sm font-medium transition-colors pointer-coarse:h-10';

interface SidebarProps {
  collapsed: boolean;
  /** Omitted in the mobile drawer, which has its own close button. */
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse, onNavigate }: SidebarProps) {
  const { project } = useWorkspace();

  return (
    <aside className={cn('flex h-full flex-col bg-sidebar', collapsed ? 'w-14' : 'w-full lg:w-[224px]', onToggleCollapse && 'border-r border-line')}>
      <div className={cn('flex h-12 shrink-0 items-center px-4', collapsed && 'justify-center px-0')}>
        <NavLink to={projectPath(project.id)} onClick={onNavigate} aria-label={`${APP_CONFIG.productName} overview`}>
          <BrandMark size="sm" showName={!collapsed} />
        </NavLink>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2 pb-3 pt-1">
        {WORKSPACE_SECTIONS.map((section) => (
          <div key={section.id}>
            {GROUP_STARTS[section.id] && (collapsed
              ? <div aria-hidden="true" className="mx-1.5 my-2 h-px bg-track" />
              : <div aria-hidden="true" className="px-2 pb-1 pt-4 text-2xs font-medium text-muted">{GROUP_STARTS[section.id]}</div>)}
            <SectionLink id={section.id} label={section.label} to={projectPath(project.id, section.id)} collapsed={collapsed} onNavigate={onNavigate} />
          </div>
        ))}
      </nav>

      <div className={cn('flex shrink-0 items-center gap-1 border-t border-line p-2', collapsed && 'flex-col')}>
        <NavLink to="/how-it-works" onClick={onNavigate} title={collapsed ? `How ${APP_CONFIG.productName} works` : undefined}
          aria-label={`How ${APP_CONFIG.productName} works`} className={cn(ITEM, 'text-muted hover:bg-hover hover:text-primary', !collapsed && 'min-w-0 flex-1')}>
          <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && <span className="truncate">How it works</span>}
        </NavLink>
        {onToggleCollapse && (
          <button type="button" onClick={onToggleCollapse} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
            className={cn(ITEM, 'text-muted hover:bg-hover hover:text-primary')}>
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>
    </aside>
  );
}

function SectionLink({ id, label, to, collapsed, onNavigate }: {
  id: WorkspaceSectionId; label: string; to: string; collapsed: boolean; onNavigate?: () => void;
}) {
  const Icon = SECTION_ICONS[id];
  const unavailable = id in UNAVAILABLE_MODULES;
  return (
    <NavLink to={to} onClick={onNavigate} aria-label={collapsed ? label : undefined}
      title={unavailable ? `${label} (not available yet)` : collapsed ? label : undefined}
      className={({ isActive }) => cn(ITEM, 'mb-px', collapsed && 'justify-center px-0',
        isActive ? 'bg-selected text-primary' : unavailable ? 'text-muted hover:bg-hover hover:text-primary' : 'text-secondary hover:bg-hover hover:text-primary')}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {!collapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );
}
