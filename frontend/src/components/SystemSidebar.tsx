'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  FileText,
  GraduationCap,
  Home,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Menu,
  Plug,
  Settings,
  Sparkles,
  Target,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';

type LucideIcon = React.ComponentType<{ size: number; strokeWidth: number }>;

export interface SystemSidebarItem {
  Icon: LucideIcon;
  label: string;
  href: string;
  color?: string;
}

export const SYSTEM_SIDEBAR_ITEMS: SystemSidebarItem[] = [
  { Icon: CalendarDays,    label: 'Life Calendar', href: '/life-calendar', color: '#af52de' },
  { Icon: Clock,           label: 'Time Visual', href: '/time-visual', color: '#5856d6' },
  { Icon: LayoutDashboard, label: 'Dashboard', href: '/dashboard', color: '#007aff' },
  { Icon: Zap,             label: 'Sprints', href: '/sprints', color: '#ffd60a' },
  { Icon: Target,          label: 'Focus Mode', href: '/focus-mode', color: '#ff375f' },
  { Icon: Crown,           label: 'CEO', href: '/you-are-the-ceo', color: '#d946ef' },
  { Icon: Bot,             label: 'AI Agents', href: '/ai-agents', color: '#34c759' },
  { Icon: Sparkles,        label: 'Manifest', href: '/manifest', color: '#ff2d55' },
  { Icon: Wallet,          label: 'Finance', href: '/finance', color: '#00c7be' },
  { Icon: Users,           label: 'Relationships', href: '/relationships', color: '#ff6b35' },
  { Icon: Landmark,        label: 'Assets', href: '/assets-management', color: '#5ac8fa' },
  { Icon: ListChecks,      label: 'Checklists', href: '/checklists', color: '#30d158' },
  { Icon: GraduationCap,  label: 'Study', href: '/study', color: '#5856d6' },
  { Icon: BookOpen,        label: 'Notes', href: '/notes', color: '#5856d6' },
  { Icon: FileText,        label: 'Documents', href: '/documents', color: '#007aff' },
  { Icon: Plug,            label: 'Connectors', href: '/connector', color: '#30b0c7' },
  { Icon: Bell,            label: 'Notifications', href: '/notifications', color: '#ff9500' },
  { Icon: Settings,        label: 'Settings', href: '/settings', color: '#86868b' },
];

export const SYSTEM_SIDEBAR_SETTINGS_EVENT = 'system-sidebar-settings-changed';
export const SYSTEM_SIDEBAR_STATE_EVENT = 'system-sidebar-state';
export const SYSTEM_SIDEBAR_HIDDEN_ITEMS_KEY = 'system_sidebar_hidden_items';
export const SYSTEM_SIDEBAR_COLLAPSED_KEY = 'system_sidebar_collapsed';

const LEGACY_HIDDEN_ITEMS_KEY = 'dock_hidden_items';
const LEGACY_COLLAPSED_KEY = 'right_dock_collapsed';
const DESKTOP_BREAKPOINT = 1024;
const EXPANDED_WIDTH = 248;
const COLLAPSED_WIDTH = 64;
const PANEL_GUTTER = 12;
const subscribeToHydration = () => () => {};

const HIDDEN_PATHS = new Set([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/privacy',
  '/invite/workspace',
  '/workspace',
  '/workspaces',
]);

function shouldHideSidebar(pathname: string): boolean {
  if (HIDDEN_PATHS.has(pathname)) return true;
  return pathname.startsWith('/share/') || pathname.startsWith('/notes/share/');
}

export function readSystemSidebarHiddenItems(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const stored = localStorage.getItem(SYSTEM_SIDEBAR_HIDDEN_ITEMS_KEY)
      ?? localStorage.getItem(LEGACY_HIDDEN_ITEMS_KEY)
      ?? '[]';
    const raw: unknown = JSON.parse(stored);
    return new Set(Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

function readCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const current = localStorage.getItem(SYSTEM_SIDEBAR_COLLAPSED_KEY);
    if (current !== null) return current === 'true';
    return localStorage.getItem(LEGACY_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export default function SystemSidebar() {
  const pathname = usePathname();
  const { currentWorkspace } = useWorkspace();
  const hiddenOnRoute = shouldHideSidebar(pathname);
  const homeHref = useMemo(
    () => getWorkspaceUrl(currentWorkspace) || '/workspaces',
    [currentWorkspace],
  );

  const mounted = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(`(max-width: ${DESKTOP_BREAKPOINT - 1}px)`).matches,
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readCollapsed());
  const [hiddenItems, setHiddenItems] = useState<Set<string>>(() => readSystemSidebarHiddenItems());

  useEffect(() => {
    const media = window.matchMedia(`(max-width: ${DESKTOP_BREAKPOINT - 1}px)`);
    const sync = () => setIsMobile(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const sync = () => setHiddenItems(readSystemSidebarHiddenItems());
    window.addEventListener(SYSTEM_SIDEBAR_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(SYSTEM_SIDEBAR_SETTINGS_EVENT, sync);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setMobileOpen(false), 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!mounted) return;
    try {
      localStorage.setItem(SYSTEM_SIDEBAR_COLLAPSED_KEY, String(collapsed));
    } catch {
      // The sidebar remains usable when browser storage is unavailable.
    }
  }, [collapsed, mounted]);

  useEffect(() => {
    if (!mounted) return;
    const root = document.documentElement;
    const desktopSpace = hiddenOnRoute || isMobile
      ? 0
      : (collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH) + PANEL_GUTTER * 2;
    const mobileClearance = !hiddenOnRoute && isMobile ? 64 : 0;
    root.style.setProperty('--system-sidebar-space', `${desktopSpace}px`);
    root.style.setProperty('--dock-clearance-r', `${desktopSpace || mobileClearance}px`);
    root.style.setProperty('--dock-clearance-t', '0px');
    root.style.setProperty('--dock-clearance-b', '0px');
    root.style.setProperty('--dock-clearance-l', '0px');

    const visible = !hiddenOnRoute && (!isMobile || mobileOpen);
    window.dispatchEvent(new CustomEvent(SYSTEM_SIDEBAR_STATE_EVENT, { detail: { visible } }));

    return () => {
      root.style.removeProperty('--system-sidebar-space');
      root.style.removeProperty('--dock-clearance-r');
      root.style.removeProperty('--dock-clearance-t');
      root.style.removeProperty('--dock-clearance-b');
      root.style.removeProperty('--dock-clearance-l');
    };
  }, [collapsed, hiddenOnRoute, isMobile, mobileOpen, mounted]);

  const visibleItems = useMemo(
    () => SYSTEM_SIDEBAR_ITEMS.filter((item) => !hiddenItems.has(item.href)),
    [hiddenItems],
  );

  if (!mounted || hiddenOnRoute) return null;

  const navigation = (
    <SidebarNavigation
      collapsed={!isMobile && collapsed}
      homeHref={homeHref}
      pathname={pathname}
      items={visibleItems}
      onNavigate={() => setMobileOpen(false)}
    />
  );

  if (isMobile) {
    return (
      <>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open system navigation"
          aria-expanded={mobileOpen}
          className="fixed bottom-4 right-4 z-[420] flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-[0_16px_34px_-14px_rgba(0,122,255,0.75)] transition-transform active:scale-95"
          style={{
            background: 'linear-gradient(145deg, color-mix(in srgb, var(--primary) 86%, #fff), var(--primary))',
            display: mobileOpen ? 'none' : undefined,
          }}
        >
          <Menu size={21} strokeWidth={2} />
        </button>

        <div
          className={`fixed inset-0 z-[450] transition-opacity duration-200 ${mobileOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          aria-hidden={!mobileOpen}
          inert={!mobileOpen}
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/35 backdrop-blur-[2px]"
            aria-label="Close system navigation"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            className={`absolute inset-y-0 right-0 flex w-[min(88vw,328px)] flex-col border-l border-[var(--border-color)] shadow-[-24px_0_60px_-32px_rgba(0,0,0,0.65)] transition-transform duration-300 ${mobileOpen ? 'translate-x-0' : 'translate-x-full'}`}
            style={{
              background: 'color-mix(in srgb, var(--card-bg-solid) 92%, transparent)',
              backdropFilter: 'blur(28px) saturate(165%)',
              WebkitBackdropFilter: 'blur(28px) saturate(165%)',
              paddingTop: 'env(safe-area-inset-top, 0px)',
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
            aria-label="System navigation"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
              aria-label="Close system navigation"
            >
              <X size={17} />
            </button>
            {navigation}
          </aside>
        </div>
      </>
    );
  }

  const width = collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;
  return (
    <aside
      className="fixed bottom-3 top-3 z-[45] flex flex-col overflow-hidden rounded-[22px] border border-[var(--border-color)] shadow-[-18px_16px_50px_-32px_rgba(0,0,0,0.55)] transition-[width,right] duration-300"
      style={{
        right: 'calc(var(--ceo-panel-width, 0px) + 12px)',
        width,
        background: 'color-mix(in srgb, var(--sidebar-bg) 94%, transparent)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
      }}
      aria-label="System navigation"
    >
      {navigation}
      <button
        type="button"
        onClick={() => setCollapsed((value) => !value)}
        className="mx-2 mb-2 flex h-10 items-center justify-center gap-2 rounded-xl border border-[var(--border-color)] text-[12px] font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-primary)]"
        aria-label={collapsed ? 'Expand system sidebar' : 'Collapse system sidebar'}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        {collapsed ? <ChevronLeft size={17} /> : <><ChevronRight size={16} /><span>Collapse</span></>}
      </button>
    </aside>
  );
}

function SidebarNavigation({
  collapsed,
  homeHref,
  pathname,
  items,
  onNavigate,
}: {
  collapsed: boolean;
  homeHref: string;
  pathname: string;
  items: SystemSidebarItem[];
  onNavigate: () => void;
}) {
  const isHomeActive = pathname.startsWith('/workspace/');

  return (
    <>
      <div className={`flex h-[68px] shrink-0 items-center border-b border-[var(--border-color)] ${collapsed ? 'justify-center px-2' : 'gap-3 px-4'}`}>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)] text-[14px] font-bold text-white shadow-[0_10px_24px_-12px_var(--primary)]">
          M
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-[14px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">MaverNote</div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-tertiary)]">System menu</div>
          </div>
        )}
      </div>

      <nav className={`system-sidebar-scroll min-h-0 flex-1 overflow-y-auto py-2 ${collapsed ? 'px-2' : 'px-2.5'}`}>
        <SystemSidebarLink
          href={homeHref}
          label="Home"
          color="var(--primary)"
          Icon={Home}
          active={isHomeActive}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />

        <div className={collapsed ? 'mx-2 my-2 h-px bg-[var(--border-color)]' : 'mb-1 mt-3 px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--text-tertiary)]'}>
          {!collapsed && 'Apps & tools'}
        </div>

        <div className="space-y-0.5">
          {items.map((item) => (
            <SystemSidebarLink
              key={item.href}
              {...item}
              active={pathname === item.href || pathname.startsWith(`${item.href}/`)}
              collapsed={collapsed}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </nav>
    </>
  );
}

function SystemSidebarLink({
  href,
  label,
  color = 'var(--primary)',
  Icon,
  active,
  collapsed,
  onNavigate,
}: SystemSidebarItem & { active: boolean; collapsed: boolean; onNavigate: () => void }) {
  return (
    <Link
      href={href}
      onNavigate={onNavigate}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? label : undefined}
      className={`group relative flex h-10 items-center rounded-xl border transition-colors ${
        collapsed ? 'justify-center px-1' : 'gap-3 px-2.5'
      } ${
        active
          ? 'border-[color-mix(in_srgb,var(--primary)_24%,transparent)] bg-[var(--sidebar-active)] text-[var(--text-primary)]'
          : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-primary)]'
      }`}
    >
      {active && <span className="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-[var(--primary)]" />}
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors"
        style={{
          color: active ? color : `color-mix(in srgb, ${color} 58%, var(--text-secondary))`,
          background: active ? `color-mix(in srgb, ${color} 13%, transparent)` : 'transparent',
        }}
      >
        <Icon size={16} strokeWidth={active ? 2.1 : 1.8} />
      </span>
      {!collapsed && <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{label}</span>}
    </Link>
  );
}
