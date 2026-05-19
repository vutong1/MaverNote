'use client';

import { useState, useEffect } from 'react';
import { ViewMode } from '@/types';
import {
  Bell,
  Bot,
  CalendarDays,
  Check,
  Eye,
  FileText,
  Grid2x2,
  Kanban,
  LayoutDashboard,
  List,
  Target,
  Menu,
  Pause,
  Plus,
  RefreshCw,
  Share2,
  Settings,
  CalendarClock,
  GanttChartSquare,
  Users,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import SyncWorkspaceMenu from '@/components/SyncWorkspaceMenu';

interface HeaderProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  categoryName: string;
  /** Current project (category) id; required for the cross-workspace Sync menu. */
  categoryId?: string | null;
  stats: { total: number; completed: number; inProgress: number; stalled: number } | null;
  onToggleSidebar?: () => void;
  showViewModeTabs?: boolean;
  onShare?: () => void | Promise<void>;
  onManageMembers?: () => void;
}

export default function Header({
  viewMode,
  onViewModeChange,
  categoryName,
  categoryId,
  stats,
  onToggleSidebar,
  showViewModeTabs = false,
  onShare,
  onManageMembers,
}: HeaderProps) {
  const [dockVisible, setDockVisible] = useState(false);

  useEffect(() => {
    // Read initial state on client (avoids server/client hydration mismatch)
    setDockVisible(localStorage.getItem('right_dock_collapsed') !== 'true');
    const handler = (e: Event) => {
      setDockVisible(!(e as CustomEvent<{ collapsed: boolean }>).detail.collapsed);
    };
    window.addEventListener('right-dock-state', handler);
    return () => window.removeEventListener('right-dock-state', handler);
  }, []);

  const tabs: { key: ViewMode; label: string; icon: React.ReactNode }[] = [
    { key: 'project', label: 'Project', icon: <List size={14} /> },
    { key: 'today', label: 'To-do List', icon: <Target size={14} /> },
    { key: 'calendar', label: 'Calendar', icon: <CalendarDays size={14} /> },
    { key: 'kanban', label: 'Board', icon: <Kanban size={14} /> },
    { key: 'matrix', label: 'Matrix', icon: <Grid2x2 size={14} /> },
    { key: 'preview', label: 'Overview', icon: <LayoutDashboard size={14} /> },
    { key: 'deadline', label: 'Deadline', icon: <CalendarClock size={14} /> },
    { key: 'gantt', label: 'Gantt', icon: <GanttChartSquare size={14} /> },
  ];

  const completionPct = stats && stats.total > 0
    ? Math.round((stats.completed / stats.total) * 100)
    : 0;

  return (
    <div
      className="border-b border-[var(--border-color)]"
      style={{
        background: 'var(--header-bg)',
        backdropFilter: 'var(--vibrancy)',
        WebkitBackdropFilter: 'var(--vibrancy)',
      }}
    >
      <div className="relative flex items-center justify-between px-5 py-3">
        {/* Absolutely-centered wordmark — never shifts left/right content */}
        <div className="pointer-events-none absolute inset-x-0 hidden sm:flex justify-center">
          <span
            className="text-[11px] font-black tracking-[0.2em] uppercase select-none"
            style={{ color: 'var(--text-tertiary)' }}
          >
            MAVERNOTE
          </span>
        </div>
        <div className="flex items-center gap-3">
          {onToggleSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              className="lg:hidden p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Toggle sidebar"
            >
              <Menu size={18} />
            </button>
          )}
          <div>
            <h1
              className="text-[16px] font-bold flex items-center gap-2"
              style={{ color: 'var(--text-primary)', letterSpacing: '-0.02em' }}
            >
              {categoryName || 'MaverNote'}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Simplified stats: completion progress bar for ADHD-friendly glanceable info */}
          {stats && stats.total > 0 && (
            <div className="hidden sm:flex items-center gap-2 mr-2">
              <div className="flex items-center gap-1.5">
                <div
                  className="w-[80px] h-[6px] rounded-full overflow-hidden"
                  style={{ background: 'var(--sidebar-hover)' }}
                  title={`${completionPct}% completed (${stats.completed}/${stats.total})`}
                >
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${completionPct}%`,
                      background: completionPct === 100 ? 'var(--success)' : 'var(--primary)',
                    }}
                  />
                </div>
                <span
                  className="text-[11px] font-bold tabular-nums"
                  style={{ color: completionPct === 100 ? 'var(--success)' : 'var(--text-secondary)' }}
                >
                  {completionPct}%
                </span>
              </div>

              {/* Compact stat pills — only show non-zero counts */}
              <div className="flex items-center gap-1">
                {stats.inProgress > 0 && (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-0.5"
                    style={{ color: 'var(--warning)', background: 'color-mix(in srgb, var(--warning) 10%, transparent)' }}
                    title={`${stats.inProgress} in progress`}
                  >
                    <RefreshCw size={9} className="shrink-0" aria-hidden />
                    {stats.inProgress}
                  </span>
                )}
                {stats.stalled > 0 && (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-0.5"
                    style={{ color: 'var(--purple)', background: 'color-mix(in srgb, var(--purple) 10%, transparent)' }}
                    title={`${stats.stalled} stalled`}
                  >
                    <Pause size={9} className="shrink-0" aria-hidden />
                    {stats.stalled}
                  </span>
                )}
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold inline-flex items-center gap-0.5"
                  style={{ color: 'var(--success)', background: 'color-mix(in srgb, var(--success) 10%, transparent)' }}
                  title={`${stats.completed} completed`}
                >
                  <Check size={9} strokeWidth={2.5} className="shrink-0" aria-hidden />
                  {stats.completed}
                </span>
              </div>
            </div>
          )}

          <SyncWorkspaceMenu categoryId={categoryId ?? null} />
          {onManageMembers && (
            <button
              type="button"
              className="hidden sm:flex items-center gap-1.5 btn-apple-secondary text-[12px] px-4 py-[7px]"
              onClick={() => onManageMembers()}
            >
              <Users size={13} />
              Members
            </button>
          )}
          <button
            type="button"
            className="hidden sm:flex items-center gap-1.5 btn-apple-primary text-[12px] px-4 py-[7px]"
            onClick={() => onShare?.()}
          >
            <Share2 size={13} />
            Share
          </button>
          <Link
            href="/documents"
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors inline-flex items-center"
            style={{ color: 'var(--text-tertiary)', display: dockVisible ? 'none' : undefined }}
            aria-label="Documents"
          >
            <FileText size={17} />
          </Link>
          <Link
            href="/sprints"
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors inline-flex items-center"
            style={{ color: 'var(--text-tertiary)', display: dockVisible ? 'none' : undefined }}
            aria-label="Sprints"
          >
            <Zap size={17} />
          </Link>
          <Link
            href="/settings"
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors inline-flex items-center"
            style={{ color: 'var(--text-tertiary)', display: dockVisible ? 'none' : undefined }}
            aria-label="Settings"
          >
            <Settings size={17} />
          </Link>
          <Link
            href="/notifications"
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors inline-flex items-center"
            style={{ color: 'var(--text-tertiary)', display: dockVisible ? 'none' : undefined }}
            aria-label="Notifications"
          >
            <Bell size={17} />
          </Link>
          <Link
            href="/ai-agents"
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-colors inline-flex items-center"
            style={{ color: 'var(--text-tertiary)', display: dockVisible ? 'none' : undefined }}
            aria-label="AI Agents"
          >
            <Bot size={17} />
          </Link>
        </div>
      </div>

      {showViewModeTabs && (
        <div className="flex items-center gap-0.5 px-5 pb-0">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => onViewModeChange(tab.key)}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-semibold border-b-2 transition-all ${
                viewMode === tab.key
                  ? 'border-[var(--primary)] text-[var(--primary)]'
                  : 'border-transparent hover:border-[var(--border-color)]'
              }`}
              style={viewMode !== tab.key ? { color: 'var(--text-secondary)' } : undefined}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
          <button
            type="button"
            className="flex items-center gap-1 px-2 py-2 text-[12px] border-b-2 border-transparent transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
            aria-label="Add view"
          >
            <Plus size={14} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
