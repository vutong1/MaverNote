'use client';

import { useState, useEffect, useMemo, useRef, forwardRef } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  CalendarDays,
  Clock,
  Crown,
  Home,
  LayoutDashboard,
  Settings,
  Bell,
  Bot,
  Sparkles,
  Wallet,
  Users,
  BookOpen,
  FileText,
  Zap,
  Plug,
  PanelBottom,
  PanelTop,
  PanelLeft,
  PanelRight,
  Landmark,
  ListChecks,
  GraduationCap,
  Target,
} from 'lucide-react';

type LucideIcon = React.ComponentType<{ size: number; strokeWidth: number }>;
export type DockEdge = 'bottom' | 'top' | 'left' | 'right';

interface DockItem {
  Icon: LucideIcon;
  label: string;
  href: string;
  color?: string;
}

export const DOCK_ITEMS: DockItem[] = [
  { Icon: CalendarDays,    label: 'Life Calendar',  href: '/life-calendar',  color: '#af52de' },
  { Icon: Clock,           label: 'Time Visual',    href: '/time-visual',    color: '#5856d6' },
  { Icon: LayoutDashboard, label: 'Dashboard',      href: '/dashboard',      color: '#007aff' },
  { Icon: Zap,             label: 'Sprints',        href: '/sprints',        color: '#ffd60a' },
  { Icon: Target,          label: 'Focus Mode',     href: '/focus-mode',     color: '#ff375f' },
  { Icon: Crown,           label: 'CEO',            href: '/you-are-the-ceo', color: '#d946ef' },
  { Icon: Bot,             label: 'AI Agents',      href: '/ai-agents',      color: '#34c759' },
  { Icon: Sparkles,        label: 'Manifest',       href: '/manifest',       color: '#ff2d55' },
  { Icon: Wallet,          label: 'Finance',        href: '/finance',        color: '#00c7be' },
  { Icon: Users,           label: 'Relationships',  href: '/relationships',  color: '#ff6b35' },
  { Icon: Landmark,        label: 'Assets',         href: '/assets-management', color: '#5ac8fa' },
  { Icon: ListChecks,      label: 'Checklists',     href: '/checklists',     color: '#30d158' },
  { Icon: GraduationCap,  label: 'Study',          href: '/study',          color: '#5856d6' },
  { Icon: BookOpen,        label: 'Notes',          href: '/notes',          color: '#5856d6' },
  { Icon: FileText,        label: 'Documents',      href: '/documents',      color: '#007aff' },
  { Icon: Plug,            label: 'Connectors',     href: '/connector',      color: '#30b0c7' },
  { Icon: Bell,            label: 'Notifications',  href: '/notifications',  color: '#ff9500' },
  { Icon: Settings,        label: 'Settings',       href: '/settings',       color: '#86868b' },
];

const BASE = 30;
const PEAK = 50;
// Bandwidth: icons within this pixel distance from cursor get magnified.
// ~2.8 icon widths gives the classic macOS dock spread.
const MAG_BANDWIDTH = BASE * 2.8;
// Gap between rest icons along the dock axis.
const ICON_GAP = 5;
// Float distance from screen edge (macOS dock hovers above the edge).
const EDGE_FLOAT = 8;

const DOCK_HIDDEN_PATHS = new Set(['/login', '/register', '/workspaces', '/']);
const VALID_DOCK_EDGES = new Set<DockEdge>(['bottom', 'top', 'left', 'right']);

/** Fired (window CustomEvent) whenever dock settings change — RightDock and the Settings page both listen. */
export const DOCK_SETTINGS_EVENT = 'dock-settings-changed';
export const DOCK_EDGE_KEY = 'dock_edge';
export const DOCK_HIDDEN_ITEMS_KEY = 'dock_hidden_items';

export function readDockEdge(): DockEdge {
  if (typeof window === 'undefined') return 'bottom';
  const saved = localStorage.getItem(DOCK_EDGE_KEY);
  return VALID_DOCK_EDGES.has(saved as DockEdge) ? (saved as DockEdge) : 'bottom';
}

/** Set of item hrefs the user chose to hide from the dock. */
export function readDockHiddenItems(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(DOCK_HIDDEN_ITEMS_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : []);
  } catch {
    return new Set();
  }
}

// Continuous cosine falloff — matches macOS dock magnification curve.
// dist: pixel distance from cursor to icon's rest center (along dock axis).
// Returns scale in [1, peak/base].
function dockScaleByDistance(
  dist: number | null,
  peak = PEAK,
  base = BASE,
  bandwidth = MAG_BANDWIDTH,
): number {
  if (dist === null) return 1;
  const abs = Math.abs(dist);
  if (abs >= bandwidth) return 1;
  const t = abs / bandwidth; // 0..1
  const factor = (Math.cos(t * Math.PI) + 1) / 2; // 1..0 smooth
  return 1 + (peak / base - 1) * factor;
}

// ── Position styles for each edge ───────────────────────────────────────────
function getSidebarOffset(screenW: number): string {
  return screenW >= 1024 ? 'var(--sidebar-width, 0px)' : '0px';
}

function getWrapperStyle(edge: DockEdge, screenW: number): React.CSSProperties {
  const sidebarOffset = getSidebarOffset(screenW);
  const base: React.CSSProperties = { position: 'fixed', display: 'flex', alignItems: 'center', zIndex: 100, pointerEvents: 'none' };
  const hTransition = 'left 0.38s cubic-bezier(0.34, 1.2, 0.64, 1), max-width 0.3s ease';
  const rTransition = 'right 0.38s cubic-bezier(0.34, 1.2, 0.64, 1)';
  // For horizontal docks (bottom/top): center within the content area
  // (between sidebar right edge and CEO panel left edge).
  // fixed left:50% is always relative to full viewport, so we offset manually.
  const hCenter = `calc(${sidebarOffset} + (100vw - ${sidebarOffset} - var(--ceo-panel-width, 0px)) / 2)`;
  const hMaxW = `calc(100vw - ${sidebarOffset} - var(--ceo-panel-width, 0px) - 24px)`;
  switch (edge) {
    case 'bottom': return { ...base, bottom: `calc(${EDGE_FLOAT}px + env(safe-area-inset-bottom, 0px))`, left: hCenter, transform: 'translateX(-50%)', flexDirection: 'column', transition: hTransition, maxWidth: hMaxW };
    case 'top':    return { ...base, top: `calc(${EDGE_FLOAT}px + env(safe-area-inset-top, 0px))`,    left: hCenter, transform: 'translateX(-50%)', flexDirection: 'column-reverse', transition: hTransition, maxWidth: hMaxW };
    case 'left':   return { ...base, left: `calc(${sidebarOffset} + ${EDGE_FLOAT}px)`, top: '50%', transform: 'translateY(-50%)', flexDirection: 'row-reverse', transition: hTransition };
    case 'right':  return { ...base, right: `calc(${EDGE_FLOAT}px + var(--ceo-panel-width, 0px))`, top: '50%', transform: 'translateY(-50%)', flexDirection: 'row', transition: rTransition };
  }
}

interface PanelOpts {
  gap?: number;
  // Desktop: fix the glass-bar dimension so icons can overflow outside it
  fixedH?: number;
  fixedW?: number;
  // Mobile: constrain + scroll
  maxW?: string;
  maxH?: string;
  sidebarOffset?: string;
}

function getPanelStyle(edge: DockEdge, collapsed: boolean, opts?: PanelOpts): React.CSSProperties {
  const glass: React.CSSProperties = {
    pointerEvents: collapsed ? 'none' : 'auto',
    position: 'relative',
    isolation: 'isolate',
    background: [
      'linear-gradient(180deg, rgba(255, 255, 255, 0.26) 0%, rgba(255, 255, 255, 0.08) 48%, rgba(255, 255, 255, 0.04) 100%)',
      'linear-gradient(135deg, color-mix(in srgb, var(--card-bg-solid) 72%, transparent) 0%, color-mix(in srgb, var(--surface-elevated) 54%, transparent) 100%)',
    ].join(', '),
    backdropFilter: 'blur(34px) saturate(190%)',
    WebkitBackdropFilter: 'blur(34px) saturate(190%)',
    border: '1px solid color-mix(in srgb, var(--text-primary) 10%, rgba(255, 255, 255, 0.38))',
    backgroundClip: 'padding-box',
  };

  // Collapse slides the panel entirely off-edge (edge + float distance).
  const collapseTranslate = {
    bottom: `translateY(${collapsed ? `calc(100% + ${EDGE_FLOAT + 4}px)` : '0'})`,
    top:    `translateY(${collapsed ? `calc(-100% - ${EDGE_FLOAT + 4}px)` : '0'})`,
    left:   `translateX(${collapsed ? `calc(-100% - ${opts?.sidebarOffset ?? '0px'} - ${EDGE_FLOAT + 4}px)` : '0'})`,
    right:  `translateX(${collapsed ? `calc(100% + ${EDGE_FLOAT + 4}px)` : '0'})`,
  }[edge];

  const radius = '24px';

  const shadow = [
    '0 22px 55px -22px color-mix(in srgb, #000 42%, transparent)',
    '0 10px 24px -16px color-mix(in srgb, #000 34%, transparent)',
    'inset 0 1px 0 rgba(255, 255, 255, 0.34)',
    'inset 0 -1px 0 rgba(0, 0, 0, 0.10)',
  ].join(', ');

  const gap = opts?.gap ?? ICON_GAP;
  const isHoriz = edge === 'bottom' || edge === 'top';

  // Desktop magnification mode: fix the glass bar size so icons overflow outside it.
  // fixedH/fixedW = base-icon + padding(10+10) = base + 20
  const fixedSize: React.CSSProperties = isHoriz && opts?.fixedH
    ? { height: opts.fixedH, overflow: 'visible' }
    : !isHoriz && opts?.fixedW
    ? { width: opts.fixedW, overflow: 'visible' }
    : {};

  // Mobile scroll mode
  const scroll: React.CSSProperties = isHoriz && opts?.maxW
    ? { maxWidth: opts.maxW, overflowX: 'auto', overflowY: 'visible', WebkitOverflowScrolling: 'touch' }
    : !isHoriz && opts?.maxH
    ? { maxHeight: opts.maxH, overflowY: 'auto', overflowX: 'visible', WebkitOverflowScrolling: 'touch' }
    : {};

  const align = {
    bottom: 'flex-end',
    top: 'flex-start',
    left: 'flex-start',
    right: 'flex-end',
  }[edge];

  const layout: React.CSSProperties = isHoriz
    ? { display: 'flex', flexDirection: 'row', alignItems: align as any, gap, padding: '10px 12px', ...fixedSize, ...scroll }
    : { display: 'flex', flexDirection: 'column', alignItems: align as any, gap, padding: '12px 10px', ...fixedSize, ...scroll };

  return {
    ...glass,
    ...layout,
    borderRadius: radius,
    boxShadow: shadow,
    transform: collapseTranslate,
    opacity: collapsed ? 0 : 1,
    transition: 'transform 0.42s cubic-bezier(0.34,1.38,0.64,1), opacity 0.22s ease',
    willChange: 'transform',
  };
}

function getHandleStyle(edge: DockEdge, collapsed: boolean): React.CSSProperties {
  const base: React.CSSProperties = {
    pointerEvents: 'auto',
    background: collapsed
      ? 'color-mix(in srgb, var(--primary) 24%, transparent)'
      : 'color-mix(in srgb, var(--card-bg-solid) 50%, transparent)',
    backdropFilter: 'blur(24px) saturate(180%)',
    WebkitBackdropFilter: 'blur(24px) saturate(180%)',
    border: collapsed
      ? '1px solid color-mix(in srgb, var(--primary) 55%, rgba(255, 255, 255, 0.28))'
      : '1px solid color-mix(in srgb, var(--text-primary) 10%, rgba(255, 255, 255, 0.30))',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 2,
    boxShadow: collapsed
      ? '0 10px 24px -12px color-mix(in srgb, var(--primary) 58%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.30)'
      : '0 8px 22px -14px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
    transition: 'all 0.3s ease',
    outline: 'none',
  };
  // Pill-shaped handle floating next to the dock.
  switch (edge) {
    case 'bottom': return { ...base, width: 36, height: 8, borderRadius: 4, marginTop: 6 };
    case 'top':    return { ...base, width: 36, height: 8, borderRadius: 4, marginBottom: 6 };
    case 'left':   return { ...base, width: 8, height: 36, borderRadius: 4, marginRight: 6 };
    case 'right':  return { ...base, width: 8, height: 36, borderRadius: 4, marginLeft: 6 };
  }
}

// Transparent wrapper extending into the icon-overflow zone so the cursor
// staying over a magnified icon (above/beside the glass bar) doesn't trigger
// onMouseLeave on the panel → prevents flickering.
function getHitZoneStyle(edge: DockEdge, hitPad: number, collapsed: boolean): React.CSSProperties {
  const base: React.CSSProperties = { pointerEvents: collapsed ? 'none' : 'auto', flexShrink: 0 };
  switch (edge) {
    case 'bottom': return { ...base, paddingTop: hitPad };
    case 'top':    return { ...base, paddingBottom: hitPad };
    case 'left':   return { ...base, paddingRight: hitPad };
    case 'right':  return { ...base, paddingLeft: hitPad };
  }
}

// ── Edge picker popup ────────────────────────────────────────────────────────
const EDGE_OPTIONS: { edge: DockEdge; Icon: LucideIcon; label: string }[] = [
  { edge: 'top',    Icon: PanelTop,    label: 'Top' },
  { edge: 'left',   Icon: PanelLeft,   label: 'Left' },
  { edge: 'right',  Icon: PanelRight,  label: 'Right' },
  { edge: 'bottom', Icon: PanelBottom, label: 'Bottom' },
];

export default function RightDock() {
  const pathname = usePathname();
  const { currentWorkspace } = useWorkspace();
  const dockHidden = DOCK_HIDDEN_PATHS.has(pathname);
  const homeHref = useMemo(
    () => getWorkspaceUrl(currentWorkspace) || '/workspaces',
    [currentWorkspace]
  );
  const isHomeActive = pathname.startsWith('/workspace/');

  const [edge, setEdge] = useState<DockEdge>(() => {
    return readDockEdge();
  });
  const [hiddenItems, setHiddenItems] = useState<Set<string>>(() => readDockHiddenItems());
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('right_dock_collapsed') === 'true';
  });
  const [screenW, setScreenW] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200
  );
  const [tooltipInfo, setTooltipInfo] = useState<{ label: string; x: number; y: number; width: number; height: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  // On mobile (<640 px), force the dock to the bottom — left/right edges
  // block content on narrow screens and the position picker isn't accessible
  // via right-click anyway.
  const activeEdge: DockEdge = screenW < 640 ? 'bottom' : edge;
  const isHoriz = activeEdge === 'bottom' || activeEdge === 'top';

  // ── macOS-style continuous magnification ─────────────────────────────────
  // Cursor position along the dock axis, in viewport pixels. null = outside.
  const [cursorAxis, setCursorAxis] = useState<number | null>(null);
  // Rest centers (axis coord) of each dock item, captured when cursor enters
  // the panel (so positions are not contaminated by live scaling).
  const panelRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const restCentersRef = useRef<number[]>([]);

  function snapshotRestCenters() {
    const centers: number[] = [];
    itemRefs.current.forEach((el) => {
      if (!el) { centers.push(0); return; }
      const r = el.getBoundingClientRect();
      centers.push(isHoriz ? r.left + r.width / 2 : r.top + r.height / 2);
    });
    restCentersRef.current = centers;
  }

  function handlePanelMove(e: React.MouseEvent) {
    if (restCentersRef.current.length === 0) snapshotRestCenters();
    setCursorAxis(isHoriz ? e.clientX : e.clientY);
  }
  function handlePanelLeave() {
    setCursorAxis(null);
    setTooltipInfo(null);
    // Clear so the next enter re-snapshots centers at rest size (accurate tracking)
    restCentersRef.current = [];
  }

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    function onResize() { setScreenW(window.innerWidth); }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // React to dock settings changed elsewhere (Settings page → Dock section).
  useEffect(() => {
    function onSettingsChanged() {
      setEdge(readDockEdge());
      setHiddenItems(readDockHiddenItems());
    }
    window.addEventListener(DOCK_SETTINGS_EVENT, onSettingsChanged);
    return () => window.removeEventListener(DOCK_SETTINGS_EVENT, onSettingsChanged);
  }, []);

  const visibleItems = useMemo(
    () => DOCK_ITEMS.filter((item) => !hiddenItems.has(item.href)),
    [hiddenItems]
  );

  const isMobile = screenW < 640;
  const isSmall = screenW < 1024;
  // Smaller icons on mobile/tablet; no magnification on touch screens
  const effectiveBase = isMobile ? 24 : isSmall ? 26 : BASE;
  const effectivePeak = isMobile ? effectiveBase : isSmall ? 40 : PEAK;
  const effectiveGap = isMobile ? 3 : ICON_GAP;
  const effectiveBandwidth = effectiveBase * 2.8;
  // Extra padding around glass bar so cursor over overflow icons doesn't
  // trigger onMouseLeave → eliminates flicker on magnification
  const hitPad = effectivePeak - effectiveBase + 8;

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem('right_dock_collapsed', String(collapsed));
    window.dispatchEvent(new CustomEvent('right-dock-state', { detail: { collapsed: collapsed || dockHidden } }));
  }, [collapsed, dockHidden, mounted]);

  // Auto-collapse on routes where the dock covers interactive elements
  // (CEO chat input, Finance action cards). User can still click the handle to reopen.
  const AUTO_COLLAPSE_PREFIXES = ['/you-are-the-ceo', '/finance'];
  const prevPathRef = useRef<string | null>(null);
  useEffect(() => {
    const matches = (p: string) => AUTO_COLLAPSE_PREFIXES.some(pref => p === pref || p.startsWith(pref + '/'));
    const isProtected = matches(pathname);
    const wasProtected = prevPathRef.current ? matches(prevPathRef.current) : false;
    // Only force-collapse when ENTERING a protected route (so the user can reopen it
    // manually while still on that page without us fighting them).
    if (isProtected && !wasProtected && !collapsed) {
      setCollapsed(true);
    }
    prevPathRef.current = pathname;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!mounted) return;
    localStorage.setItem(DOCK_EDGE_KEY, edge);
    restCentersRef.current = [];
    setCursorAxis(null);
    // Keep other listeners (Settings page Dock section) in sync.
    window.dispatchEvent(new CustomEvent(DOCK_SETTINGS_EVENT));
  }, [edge, mounted]);

  // Rest-center snapshot is stale after items are shown/hidden.
  useEffect(() => {
    restCentersRef.current = [];
    setCursorAxis(null);
  }, [hiddenItems]);

  // Publish dock clearance as CSS custom properties so other fixed elements
  // (e.g. FloatingCeoChat) can position themselves to avoid the dock.
  // Clearance = EDGE_FLOAT + handle(18px) + hitZone+glassBar(effectivePeak+32)
  useEffect(() => {
    if (!mounted) return;
    const ae = screenW < 640 ? 'bottom' : edge;
    const clearance = collapsed || dockHidden ? 0 : EDGE_FLOAT + 18 + effectivePeak + 32;
    document.documentElement.style.setProperty('--dock-clearance-b', ae === 'bottom' ? `${clearance}px` : '0px');
    document.documentElement.style.setProperty('--dock-clearance-t', ae === 'top'    ? `${clearance}px` : '0px');
    document.documentElement.style.setProperty('--dock-clearance-l', ae === 'left'   ? `${clearance}px` : '0px');
    document.documentElement.style.setProperty('--dock-clearance-r', ae === 'right'  ? `${clearance}px` : '0px');
    return () => {
      ['--dock-clearance-b','--dock-clearance-t','--dock-clearance-l','--dock-clearance-r']
        .forEach(v => document.documentElement.style.removeProperty(v));
    };
  }, [mounted, edge, screenW, collapsed, dockHidden, effectivePeak]);

  // Close picker on outside click
  useEffect(() => {
    if (!pickerOpen) return;
    function onDown(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  if (!mounted) return null;
  if (dockHidden) return null;

  // Compute per-item scales from cursor position along dock axis.
  // Total items = 1 (Home) + visibleItems.length.
  const totalItems = 1 + visibleItems.length;
  const scales: number[] = [];
  for (let i = 0; i < totalItems; i++) {
    const center = restCentersRef.current[i];
    const dist = cursorAxis === null || center === undefined ? null : cursorAxis - center;
    scales.push(dockScaleByDistance(dist, effectivePeak, effectiveBase, effectiveBandwidth));
  }
  const homeSize = effectiveBase * scales[0];

  function showTooltip(e: React.MouseEvent, label: string) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTooltipInfo({ label, x: rect.left + rect.width / 2, y: rect.top, width: rect.width, height: rect.height });
  }
  function hideTooltip() {
    setTooltipInfo(null);
  }

  // Tooltip position relative to edge
  function tooltipStyle(): React.CSSProperties {
    if (!tooltipInfo) return {};
    switch (activeEdge) {
      case 'bottom': return { left: tooltipInfo.x, top: Math.max(8, tooltipInfo.y - 10), transform: 'translate(-50%, -100%)' };
      case 'top':    return { left: tooltipInfo.x, top: Math.min(window.innerHeight - 8, tooltipInfo.y + tooltipInfo.height + 10), transform: 'translateX(-50%)' };
      case 'left':   return { left: tooltipInfo.x + tooltipInfo.width / 2 + 10, top: tooltipInfo.y + tooltipInfo.height / 2, transform: 'translateY(-50%)' };
      case 'right':  return { left: tooltipInfo.x - tooltipInfo.width / 2 - 10, top: tooltipInfo.y + tooltipInfo.height / 2, transform: 'translate(-100%, -50%)' };
    }
  }

  // Separator orientation
  const sepSize = Math.round(effectiveBase * 0.6);
  const sep = isHoriz
    ? <div style={{ width: 1, height: sepSize, background: 'linear-gradient(180deg, transparent, color-mix(in srgb, var(--text-primary) 18%, transparent), transparent)', margin: '0 4px', alignSelf: 'center', flexShrink: 0 }} />
    : <div style={{ height: 1, width: sepSize, background: 'linear-gradient(90deg, transparent, color-mix(in srgb, var(--text-primary) 18%, transparent), transparent)', margin: '4px 0', alignSelf: 'center', flexShrink: 0 }} />;

  // Handle pill (drag handle to toggle + right-click for position picker)
  const handleBar = isHoriz
    ? <div style={{ width: 20, height: 2, borderRadius: 1, background: collapsed ? 'var(--primary)' : 'color-mix(in srgb, var(--text-primary) 30%, rgba(255, 255, 255, 0.45))', opacity: 0.9 }} />
    : <div style={{ height: 20, width: 2, borderRadius: 1, background: collapsed ? 'var(--primary)' : 'color-mix(in srgb, var(--text-primary) 30%, rgba(255, 255, 255, 0.45))', opacity: 0.9 }} />;

  return (
    <div style={getWrapperStyle(activeEdge, screenW)}>
      {/* Hit zone: transparent padding that covers the icon-overflow area.
          Mouse handlers live here so the cursor hovering over a magnified
          icon (above the glass bar) never triggers onMouseLeave on the panel → no flicker. */}
      <div
        style={getHitZoneStyle(activeEdge, hitPad, collapsed)}
        onMouseMove={handlePanelMove}
        onMouseLeave={handlePanelLeave}
      >
      {/* Panel (glass bar — visual only, no mouse handlers) */}
      <div
        ref={panelRef}
        className="dock-scroll"
        style={getPanelStyle(activeEdge, collapsed, {
          gap: effectiveGap,
          fixedH: !isMobile && isHoriz ? effectiveBase + 20 : undefined,
          fixedW: !isMobile && !isHoriz ? effectiveBase + 20 : undefined,
          maxW: isMobile && isHoriz ? 'calc(100vw - var(--ceo-panel-width, 0px) - 24px)' : undefined,
          maxH: isMobile && !isHoriz ? 'calc(100vh - 80px)' : undefined,
          sidebarOffset: getSidebarOffset(screenW),
        })}
        aria-hidden={collapsed}
      >
        {/* Home */}
        <DockItem
          ref={(el) => { itemRefs.current[0] = el; }}
          href={homeHref}
          label="Home"
          color="var(--primary)"
          isActive={isHomeActive}
          size={homeSize}
          edge={activeEdge}
          magnifying={cursorAxis !== null}
          interactive={!collapsed}
          onEnter={(e) => showTooltip(e, 'Home')}
          onLeave={hideTooltip}
        >
          <Home size={Math.round(homeSize * 0.5)} strokeWidth={1.8} />
        </DockItem>

        {sep}

        {visibleItems.map((item, i) => {
          const idx = i + 1;
          const sz = effectiveBase * scales[idx];
          const isActive = pathname === item.href;
          return (
            <DockItem
              key={item.href}
              ref={(el) => { itemRefs.current[idx] = el; }}
              href={item.href}
              label={item.label}
              color={item.color}
              isActive={isActive}
              size={sz}
              edge={activeEdge}
              magnifying={cursorAxis !== null}
              interactive={!collapsed}
              onEnter={(e) => showTooltip(e, item.label)}
              onLeave={hideTooltip}
            >
              <item.Icon size={Math.round(sz * 0.5)} strokeWidth={1.8} />
            </DockItem>
          );
        })}
      </div>
      </div>{/* end hit zone */}

      {/* Toggle + position handle */}
      <div ref={pickerRef} style={{ position: 'relative', pointerEvents: 'auto', flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => setCollapsed(c => !c)}
          onContextMenu={isMobile ? undefined : (e) => { e.preventDefault(); setPickerOpen(p => !p); }}
          style={getHandleStyle(activeEdge, collapsed)}
          className={collapsed ? 'dock-bounce' : undefined}
          title={isMobile ? `${collapsed ? 'Show' : 'Hide'} dock` : `${collapsed ? 'Show' : 'Hide'} dock - Right-click to change position`}
          aria-label={`${collapsed ? 'Show' : 'Hide'} dock`}
        >
          {handleBar}
        </button>

        {/* Position picker popup — desktop only (mobile is forced to bottom) */}
        {pickerOpen && !isMobile && createPortal(
          <PositionPicker
            current={edge}
            edge={activeEdge}
            anchorRef={pickerRef}
            onSelect={(e) => { setEdge(e); setPickerOpen(false); }}
            onClose={() => setPickerOpen(false)}
          />,
          document.body
        )}
      </div>

      {/* Tooltip */}
      {mounted && tooltipInfo && !collapsed && createPortal(
        <div
          className="whitespace-nowrap rounded-xl px-2.5 py-1 text-[11px] font-medium shadow-lg pointer-events-none"
          style={{
            position: 'fixed',
            ...tooltipStyle(),
            background: 'color-mix(in srgb, #1d1d1f 84%, transparent)',
            color: '#fff',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: 999,
            lineHeight: 1,
            backdropFilter: 'blur(18px) saturate(180%)',
            WebkitBackdropFilter: 'blur(18px) saturate(180%)',
            boxShadow: '0 10px 30px -16px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.18)',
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

// ── Position picker ──────────────────────────────────────────────────────────
function PositionPicker({
  current, edge: placementEdge, anchorRef, onSelect, onClose,
}: {
  current: DockEdge;
  edge: DockEdge;
  anchorRef: React.RefObject<HTMLDivElement | null>;
  onSelect: (e: DockEdge) => void;
  onClose: () => void;
}) {
  const [pos, setPos] = useState<{ top: number; left: number; transform: string } | null>(null);

  useEffect(() => {
    if (!anchorRef.current) return;
    const r = anchorRef.current.getBoundingClientRect();
    switch (placementEdge) {
      case 'bottom':
        setPos({ top: r.top - 10, left: r.left + r.width / 2, transform: 'translate(-50%, -100%)' });
        break;
      case 'top':
        setPos({ top: r.bottom + 10, left: r.left + r.width / 2, transform: 'translateX(-50%)' });
        break;
      case 'left':
        setPos({ top: r.top + r.height / 2, left: r.right + 10, transform: 'translateY(-50%)' });
        break;
      case 'right':
        setPos({ top: r.top + r.height / 2, left: r.left - 10, transform: 'translate(-100%, -50%)' });
        break;
    }
  }, [anchorRef, placementEdge]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!pos) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        transform: pos.transform,
        zIndex: 10000,
        background: [
          'linear-gradient(180deg, rgba(255, 255, 255, 0.22), rgba(255, 255, 255, 0.08))',
          'linear-gradient(135deg, color-mix(in srgb, var(--card-bg-solid) 76%, transparent), color-mix(in srgb, var(--surface-elevated) 58%, transparent))',
        ].join(', '),
        backdropFilter: 'blur(30px) saturate(190%)',
        WebkitBackdropFilter: 'blur(30px) saturate(190%)',
        border: '1px solid color-mix(in srgb, var(--text-primary) 10%, rgba(255, 255, 255, 0.34))',
        borderRadius: 18,
        boxShadow: '0 18px 45px -24px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.28)',
        padding: 8,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Mini dock diagram — 4 position buttons arranged like compass */}
      <div style={{ display: 'grid', gridTemplateAreas: `". T ." "L . R" ". B ."`, gridTemplateColumns: '36px 36px 36px', gridTemplateRows: '36px 36px 36px', gap: 3 }}>
        {EDGE_OPTIONS.map(({ edge, Icon, label }) => {
          const area = edge[0].toUpperCase();
          const isActive = current === edge;
          return (
            <button
              key={edge}
              type="button"
              onClick={() => onSelect(edge)}
              title={label}
              aria-label={label}
              style={{
                gridArea: area,
                width: 36,
                height: 36,
                borderRadius: 9,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: isActive
                  ? 'linear-gradient(135deg, color-mix(in srgb, var(--primary) 20%, rgba(255, 255, 255, 0.16)) 0%, rgba(255, 255, 255, 0.06) 100%)'
                  : 'rgba(255, 255, 255, 0.06)',
                color: isActive ? 'var(--primary)' : 'var(--text-secondary)',
                border: isActive
                  ? '1px solid color-mix(in srgb, var(--primary) 50%, rgba(255, 255, 255, 0.2))'
                  : '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255, 255, 255, 0.18))',
                boxShadow: isActive ? '0 10px 22px -14px color-mix(in srgb, var(--primary) 72%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.22)' : 'inset 0 1px 0 rgba(255, 255, 255, 0.16)',
                transition: 'all 0.2s ease',
              }}
            >
              <Icon size={18} strokeWidth={1.8} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Dot absolute positioning logic based on edge ─────────────────────────────
function getDotStyle(edge: DockEdge, isActive: boolean, resolvedColor: string): React.CSSProperties {
  const base: React.CSSProperties = {
    position: 'absolute',
    borderRadius: 99,
    background: isActive ? resolvedColor : 'transparent',
    boxShadow: isActive ? `0 0 10px color-mix(in srgb, ${resolvedColor} 58%, transparent)` : 'none',
    transition: 'all 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)',
    opacity: isActive ? 1 : 0,
    zIndex: 2,
  };

  const dotSize = 3;
  const dotLength = isActive ? 10 : 0;

  switch (edge) {
    case 'bottom':
      return {
        ...base,
        bottom: -7,
        left: '50%',
        transform: 'translateX(-50%)',
        width: dotLength,
        height: dotSize,
      };
    case 'top':
      return {
        ...base,
        top: -7,
        left: '50%',
        transform: 'translateX(-50%)',
        width: dotLength,
        height: dotSize,
      };
    case 'left':
      return {
        ...base,
        left: -7,
        top: '50%',
        transform: 'translateY(-50%)',
        width: dotSize,
        height: dotLength,
      };
    case 'right':
      return {
        ...base,
        right: -7,
        top: '50%',
        transform: 'translateY(-50%)',
        width: dotSize,
        height: dotLength,
      };
  }
}

// ── DockItem sub-component ──────────────────────────────────────────────────
interface DockItemProps {
  href: string;
  label: string;
  color?: string;
  isActive: boolean;
  size: number;
  edge: DockEdge;
  magnifying: boolean;
  interactive: boolean;
  onEnter: (e: React.MouseEvent) => void;
  onLeave: () => void;
  children: React.ReactNode;
}

const DockItem = forwardRef<HTMLDivElement, DockItemProps>(function DockItem(
  { href, label, color, isActive, size, edge, magnifying, interactive, onEnter, onLeave, children },
  ref,
) {
  const [hovered, setHovered] = useState(false);
  const resolvedColor = color ?? 'var(--primary)';
  const isHoriz = edge === 'bottom' || edge === 'top';

  // While the cursor is in the dock, size follows the cursor in real-time
  // (no transition on width/height). On enter/leave, spring back smoothly.
  const sizeTransition = magnifying
    ? 'border-radius 0.12s ease, background 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease'
    : 'width 0.28s cubic-bezier(0.34,1.56,0.64,1), height 0.28s cubic-bezier(0.34,1.56,0.64,1), border-radius 0.2s ease, background 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease';

  const tileBg = (isActive || hovered)
    ? [
        `linear-gradient(145deg, color-mix(in srgb, ${resolvedColor} 18%, rgba(255, 255, 255, 0.20)) 0%, rgba(255, 255, 255, 0.08) 52%, color-mix(in srgb, ${resolvedColor} 10%, transparent) 100%)`,
        'linear-gradient(180deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0.04))',
      ].join(', ')
    : [
        'linear-gradient(145deg, color-mix(in srgb, var(--card-bg-solid) 68%, rgba(255, 255, 255, 0.12)) 0%, color-mix(in srgb, var(--surface-elevated) 34%, transparent) 100%)',
        'linear-gradient(180deg, rgba(255, 255, 255, 0.13), rgba(255, 255, 255, 0.03))',
      ].join(', ');

  const tileShadow = [
    'inset 0 1px 0 rgba(255, 255, 255, 0.30)',
    'inset 0 -1px 1px rgba(0, 0, 0, 0.10)',
    (isActive || hovered) ? `0 14px 28px -16px color-mix(in srgb, ${resolvedColor} 62%, transparent)` : '0 8px 18px -16px rgba(0, 0, 0, 0.32)',
    (isActive || hovered) ? `0 0 0 1px color-mix(in srgb, ${resolvedColor} 36%, transparent)` : '',
  ].filter(Boolean).join(', ');

  const tileBorder = (isActive || hovered)
    ? `1px solid color-mix(in srgb, ${resolvedColor} 34%, rgba(255, 255, 255, 0.30))`
    : `1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255, 255, 255, 0.22))`;

  // Muted gray-tinted icons at rest, transitioning to rich saturated branding tones on active/hover
  const iconColor = (isActive || hovered)
    ? resolvedColor
    : `color-mix(in srgb, ${resolvedColor} 40%, var(--text-secondary, #a1a1aa))`;

  return (
    <div
      ref={ref}
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: isHoriz ? 'column' : 'row',
        alignItems: 'center',
        alignSelf: isHoriz
          ? (edge === 'bottom' ? 'flex-end' : 'flex-start')
          : (edge === 'left' ? 'flex-start' : 'flex-end'),
        flexShrink: 0,
      }}
    >
      <Link
        href={href}
        className="flex items-center justify-center"
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(9, Math.round(size * 0.28)),
          transition: sizeTransition,
          background: tileBg,
          boxShadow: tileShadow,
          border: tileBorder,
          flexShrink: 0,
          backgroundClip: 'padding-box',
          willChange: 'width, height, border-radius',
        }}
        aria-label={label}
        tabIndex={interactive ? undefined : -1}
        onMouseEnter={(e) => {
          setHovered(true);
          onEnter(e);
        }}
        onMouseMove={(e) => onEnter(e)}
        onMouseLeave={() => {
          setHovered(false);
          onLeave();
        }}
      >
        <span style={{
          color: iconColor,
          filter: (isActive || hovered) ? 'none' : 'saturate(0.6) brightness(0.9)',
          transition: 'all 0.2s ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
          textShadow: (isActive || hovered) ? `0 2px 8px color-mix(in srgb, ${resolvedColor} 50%, transparent)` : 'none',
        }}>
          {children}
        </span>
      </Link>

      <div style={getDotStyle(edge, isActive, resolvedColor)} />
    </div>
  );
});
