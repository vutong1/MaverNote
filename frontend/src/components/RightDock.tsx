'use client';

import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  CalendarDays,
  Clock,
  Home,
  LayoutDashboard,
  Settings,
  Bell,
  Bot,
  Sparkles,
  Wallet,
  Users,
  BookOpen,
  Zap,
} from 'lucide-react';

type LucideIcon = React.ComponentType<{ size: number; strokeWidth: number }>;

interface DockItem {
  Icon: LucideIcon;
  label: string;
  href: string;
  color?: string;
}

const DOCK_ITEMS: DockItem[] = [
  { Icon: CalendarDays, label: 'Life Calendar',  href: '/life-calendar',  color: '#af52de' },
  { Icon: Clock,         label: 'Time Visual',   href: '/time-visual',    color: '#5856d6' },
  { Icon: LayoutDashboard, label: 'Dashboard',   href: '/dashboard',      color: '#007aff' },
  { Icon: Zap,           label: 'Sprints',       href: '/sprints',        color: '#ffd60a' },
  { Icon: Bot,           label: 'AI Agents',     href: '/ai-agents',      color: '#34c759' },
  { Icon: Sparkles,      label: 'Manifest',      href: '/manifest',       color: '#ff2d55' },
  { Icon: Wallet,        label: 'Finance',       href: '/finance',        color: '#00c7be' },
  { Icon: Users,         label: 'Relationships', href: '/relationships',   color: '#ff6b35' },
  { Icon: BookOpen,      label: 'Notes',         href: '/notes',          color: '#5856d6' },
  { Icon: Bell,          label: 'Notifications', href: '/notifications',   color: '#ff9500' },
  { Icon: Settings,      label: 'Settings',      href: '/settings',       color: '#86868b' },
];

// macOS magnification — Home = logical index 0, DOCK_ITEMS[i] = logical index i+1
const BASE = 44;
const PEAK = 72;

function dockScale(hoveredIdx: number | null, idx: number): number {
  if (hoveredIdx === null) return 1;
  const d = Math.abs(idx - hoveredIdx);
  if (d === 0) return PEAK / BASE;                              // ~1.636
  if (d === 1) return 1 + ((PEAK / BASE) - 1) * 0.55;          // ~1.35
  if (d === 2) return 1 + ((PEAK / BASE) - 1) * 0.18;          // ~1.12
  return 1;
}

export default function RightDock() {
  const pathname = usePathname();
  const { currentWorkspace } = useWorkspace();
  const homeHref = useMemo(
    () => getWorkspaceUrl(currentWorkspace) || '/workspaces',
    [currentWorkspace]
  );
  const isHomeActive = pathname.startsWith('/workspace/');

  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('right_dock_collapsed') === 'true';
  });
  // Logical index: 0 = Home, 1..N = DOCK_ITEMS
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [tooltipInfo, setTooltipInfo] = useState<{ label: string; x: number; y: number } | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem('right_dock_collapsed', String(collapsed));
    window.dispatchEvent(new CustomEvent('right-dock-state', { detail: { collapsed } }));
  }, [collapsed, mounted]);

  if (!mounted) return null;
  if (pathname === '/login' || pathname === '/register' || pathname === '/workspaces' || pathname === '/') return null;

  const homeSize = BASE * dockScale(hoveredIndex, 0);

  function showTooltip(e: React.MouseEvent, label: string) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTooltipInfo({ label, x: rect.left + rect.width / 2, y: rect.top });
  }
  function hideTooltip() {
    setHoveredIndex(null);
    setTooltipInfo(null);
  }

  return (
    <div
      className="fixed bottom-0 left-1/2 z-[100] flex flex-col items-center"
      style={{ transform: 'translateX(-50%)', pointerEvents: 'none' }}
    >
      {/* ── Dock icons panel ── */}
      <div
        className="flex items-end gap-1 px-3 pt-2.5 pb-3"
        style={{
          pointerEvents: 'auto',
          transform: collapsed ? 'translateY(calc(100% + 4px))' : 'translateY(0)',
          opacity: collapsed ? 0 : 1,
          transition: 'transform 0.38s cubic-bezier(0.34,1.38,0.64,1), opacity 0.22s ease',
          background: 'color-mix(in srgb, var(--sidebar-bg) 78%, transparent)',
          backdropFilter: 'blur(28px) saturate(190%)',
          WebkitBackdropFilter: 'blur(28px) saturate(190%)',
          borderRadius: '20px 20px 0 0',
          border: '1px solid var(--border-color)',
          borderBottom: 'none',
          boxShadow: '0 -4px 32px var(--shadow-color), inset 0 1px 0 color-mix(in srgb, white 12%, transparent)',
        }}
        aria-hidden={collapsed}
      >
        {/* Home */}
        <DockItem
          href={homeHref}
          label="Home"
          color="var(--primary)"
          isActive={isHomeActive}
          size={homeSize}
          onEnter={(e) => { setHoveredIndex(0); showTooltip(e, 'Home'); }}
          onLeave={hideTooltip}
        >
          <Home size={Math.round(homeSize * 0.5)} strokeWidth={1.8} />
        </DockItem>

        {/* Separator */}
        <div style={{
          width: 1,
          height: 28,
          background: 'var(--border-color)',
          margin: '0 3px',
          alignSelf: 'center',
          flexShrink: 0,
          opacity: 0.6,
        }} />

        {/* All navigation items */}
        {DOCK_ITEMS.map((item, i) => {
          const idx = i + 1;
          const sz = BASE * dockScale(hoveredIndex, idx);
          const isActive = pathname === item.href;
          return (
            <DockItem
              key={item.href}
              href={item.href}
              label={item.label}
              color={item.color}
              isActive={isActive}
              size={sz}
              onEnter={(e) => { setHoveredIndex(idx); showTooltip(e, item.label); }}
              onLeave={hideTooltip}
            >
              <item.Icon size={Math.round(sz * 0.5)} strokeWidth={1.8} />
            </DockItem>
          );
        })}
      </div>

      {/* ── Toggle handle — always visible at bottom edge ── */}
      <button
        type="button"
        onClick={() => setCollapsed(c => !c)}
        className="flex items-center justify-center transition-opacity duration-150 hover:opacity-80 active:scale-95"
        style={{
          pointerEvents: 'auto',
          width: 56,
          height: 14,
          borderRadius: '6px 6px 0 0',
          background: 'color-mix(in srgb, var(--sidebar-bg) 85%, transparent)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          border: '1px solid var(--border-color)',
          borderBottom: 'none',
          cursor: 'pointer',
          marginTop: collapsed ? 0 : -1,
          zIndex: 1,
        }}
        title={collapsed ? 'Show dock' : 'Hide dock'}
        aria-label={collapsed ? 'Show dock' : 'Hide dock'}
      >
        <div style={{
          width: 28,
          height: 3,
          borderRadius: 2,
          background: 'var(--text-tertiary)',
          opacity: 0.45,
        }} />
      </button>

      {/* ── Portal tooltip — above the hovered icon ── */}
      {mounted && tooltipInfo && !collapsed && createPortal(
        <div
          className="whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-lg pointer-events-none"
          style={{
            position: 'fixed',
            left: tooltipInfo.x,
            top: tooltipInfo.y - 38,
            transform: 'translateX(-50%)',
            background: 'var(--card-bg)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-color)',
            backdropFilter: 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            zIndex: 9999,
          }}
        >
          {tooltipInfo.label}
        </div>,
        document.body
      )}
    </div>
  );
}

// ── DockItem sub-component ──────────────────────────────────────────────────
function DockItem({
  href, label, color, isActive, size, onEnter, onLeave, children,
}: {
  href: string;
  label: string;
  color?: string;
  isActive: boolean;
  size: number;
  onEnter: (e: React.MouseEvent) => void;
  onLeave: () => void;
  children: React.ReactNode;
}) {
  const resolvedColor = color ?? 'var(--primary)';
  return (
    <div className="relative flex flex-col items-center" style={{ alignSelf: 'flex-end' }}>
      <Link
        href={href}
        className="flex items-center justify-center"
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.28),
          transition: 'width 0.2s cubic-bezier(0.34,1.56,0.64,1), height 0.2s cubic-bezier(0.34,1.56,0.64,1), border-radius 0.2s ease, background 0.12s ease, box-shadow 0.12s ease',
          background: isActive
            ? `color-mix(in srgb, ${resolvedColor} 18%, transparent)`
            : 'transparent',
          color: isActive ? resolvedColor : 'var(--text-secondary)',
          boxShadow: isActive
            ? `0 0 0 1.5px color-mix(in srgb, ${resolvedColor} 35%, transparent)`
            : 'none',
          flexShrink: 0,
        }}
        aria-label={label}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <span style={{
          color: isActive ? resolvedColor : 'var(--text-secondary)',
          transition: 'color 0.12s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}>
          {children}
        </span>
      </Link>

      {/* Active indicator dot — below icon, macOS style */}
      <div style={{
        width: 4,
        height: 4,
        borderRadius: '50%',
        background: isActive ? resolvedColor : 'transparent',
        marginTop: 3,
        transition: 'background 0.15s',
        flexShrink: 0,
      }} />
    </div>
  );
}
