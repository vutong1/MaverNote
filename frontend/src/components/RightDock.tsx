'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CalendarDays,
  LayoutDashboard,
  Settings,
  Bell,
  ChevronLeft,
  ChevronRight,
  Bot,
} from 'lucide-react';

interface DockItem {
  icon: React.ReactNode;
  label: string;
  href: string;
  color?: string;
}

const DOCK_ITEMS: DockItem[] = [
  {
    icon: <CalendarDays size={20} strokeWidth={1.8} />,
    label: 'Life Calendar',
    href: '/life-calendar',
    color: '#af52de',
  },
  {
    icon: <LayoutDashboard size={20} strokeWidth={1.8} />,
    label: 'Dashboard',
    href: '/dashboard',
    color: '#007aff',
  },
  {
    icon: <Bot size={20} strokeWidth={1.8} />,
    label: 'AI Agents',
    href: '/ai-agents',
    color: '#34c759',
  },
  {
    icon: <Bell size={20} strokeWidth={1.8} />,
    label: 'Notifications',
    href: '/notifications',
    color: '#ff9500',
  },
  {
    icon: <Settings size={20} strokeWidth={1.8} />,
    label: 'Settings',
    href: '/settings',
    color: '#86868b',
  },
];

export default function RightDock() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('right_dock_collapsed') === 'true';
  });
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem('right_dock_collapsed', String(collapsed));
  }, [collapsed, mounted]);

  if (!mounted) return null;

  // Don't show on login/register pages
  if (pathname === '/login' || pathname === '/register' || pathname === '/workspaces') return null;

  return (
    <div
      className="fixed right-0 top-1/2 z-[100] flex items-center"
      style={{ transform: 'translateY(-50%)', pointerEvents: 'none' }}
    >
      {/* Toggle tab */}
      <button
        type="button"
        onClick={() => setCollapsed(c => !c)}
        className="flex items-center justify-center transition-all duration-300 ease-out"
        style={{
          pointerEvents: 'auto',
          width: 16,
          height: 48,
          borderRadius: collapsed ? '8px 0 0 8px' : '8px 0 0 8px',
          background: 'color-mix(in srgb, var(--sidebar-bg) 85%, transparent)',
          backdropFilter: 'var(--vibrancy)',
          WebkitBackdropFilter: 'var(--vibrancy)',
          border: '1px solid var(--border-color)',
          borderRight: 'none',
          boxShadow: '-2px 0 12px var(--shadow-color)',
          color: 'var(--text-tertiary)',
          cursor: 'pointer',
          marginRight: 0,
        }}
        title={collapsed ? 'Show dock' : 'Hide dock'}
        aria-label={collapsed ? 'Show dock' : 'Hide dock'}
      >
        {collapsed
          ? <ChevronLeft size={10} />
          : <ChevronRight size={10} />
        }
      </button>

      {/* Dock panel */}
      <div
        className="flex flex-col items-center gap-1 py-3 px-2 transition-all duration-300 ease-out overflow-hidden"
        style={{
          pointerEvents: 'auto',
          maxWidth: collapsed ? 0 : 60,
          opacity: collapsed ? 0 : 1,
          paddingLeft: collapsed ? 0 : 8,
          paddingRight: collapsed ? 0 : 8,
          width: collapsed ? 0 : 60,
          background: 'color-mix(in srgb, var(--sidebar-bg) 80%, transparent)',
          backdropFilter: 'var(--vibrancy)',
          WebkitBackdropFilter: 'var(--vibrancy)',
          borderRadius: '16px 0 0 16px',
          border: '1px solid var(--border-color)',
          borderRight: 'none',
          boxShadow: '-4px 0 24px var(--shadow-color)',
        }}
        aria-hidden={collapsed}
      >
        {DOCK_ITEMS.map((item, i) => {
          const isActive = pathname === item.href;
          const isHovered = hoveredIndex === i;
          const scale = isHovered ? 1.28 : 1;

          return (
            <div key={item.href} className="relative flex items-center" style={{ width: '100%' }}>
              {/* Tooltip */}
              {isHovered && (
                <div
                  className="absolute right-full mr-2 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-medium shadow-lg pointer-events-none"
                  style={{
                    background: 'var(--card-bg)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-color)',
                    backdropFilter: 'var(--vibrancy)',
                    WebkitBackdropFilter: 'var(--vibrancy)',
                    zIndex: 200,
                  }}
                >
                  {item.label}
                </div>
              )}

              <Link
                href={item.href}
                className="flex items-center justify-center rounded-xl transition-all duration-150"
                style={{
                  width: 42,
                  height: 42,
                  transform: `scale(${scale})`,
                  transformOrigin: 'right center',
                  background: isActive
                    ? `color-mix(in srgb, ${item.color ?? 'var(--primary)'} 18%, transparent)`
                    : isHovered
                    ? 'var(--sidebar-hover)'
                    : 'transparent',
                  color: isActive ? (item.color ?? 'var(--primary)') : 'var(--text-secondary)',
                  boxShadow: isActive
                    ? `0 0 0 1.5px color-mix(in srgb, ${item.color ?? 'var(--primary)'} 35%, transparent)`
                    : 'none',
                }}
                title={item.label}
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                <span
                  style={{
                    color: isActive ? (item.color ?? 'var(--primary)') : isHovered ? 'var(--text-primary)' : 'var(--text-secondary)',
                    transition: 'color 0.15s',
                  }}
                >
                  {item.icon}
                </span>
              </Link>

              {/* Active indicator dot */}
              {isActive && (
                <div
                  className="absolute left-0 rounded-full"
                  style={{
                    width: 3,
                    height: 18,
                    background: item.color ?? 'var(--primary)',
                    borderRadius: '0 2px 2px 0',
                    left: -8,
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
