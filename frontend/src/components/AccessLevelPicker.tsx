'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Eye, Pencil } from 'lucide-react';

export type AccessLevel = 'view' | 'edit';

interface AccessLevelPickerProps {
  value: AccessLevel;
  onChange: (level: AccessLevel) => void;
  /** 'button' shows a border button (ShareModal style), 'full' shows a full-width button (DocShareModal style) */
  variant?: 'button' | 'full';
}

const OPTIONS: { level: AccessLevel; label: string; desc: string; icon: typeof Eye; color: string; activeBg: string; iconBg: string }[] = [
  { level: 'view', label: 'Viewer', desc: 'View only', icon: Eye, color: 'var(--primary)', activeBg: 'var(--primary-light)', iconBg: 'var(--primary-light)' },
  { level: 'edit', label: 'Editor', desc: 'View and edit', icon: Pencil, color: 'var(--orange)', activeBg: 'rgba(255,149,0,0.12)', iconBg: 'rgba(255,149,0,0.15)' },
];

export default function AccessLevelPicker({ value, onChange, variant = 'button' }: AccessLevelPickerProps) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const current = OPTIONS.find((o) => o.level === value) ?? OPTIONS[0];

  const calcPos = useCallback(() => {
    if (!btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    const menuW = 224; // w-56 = 14rem = 224px
    const menuH = 120;
    const left = Math.min(r.right - menuW, window.innerWidth - menuW - 8);
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const top = spaceBelow >= menuH ? r.bottom + 6 : r.top - menuH - 6;
    setPos({ top, left: Math.max(8, left) });
  }, []);

  useEffect(() => {
    if (!open) return;
    calcPos();
    const onScroll = () => calcPos();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, calcPos]);

  useEffect(() => {
    if (!open) return;
    const handle = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', handle);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handle);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const trigger = variant === 'full' ? (
    <button
      ref={btnRef}
      type="button"
      onClick={() => setOpen(!open)}
      className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-[12px] font-semibold transition-colors hover:bg-[var(--sidebar-hover)]"
      style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
    >
      <span className="flex items-center gap-2">
        <current.icon size={14} style={{ color: current.color }} />
        {current.label}
      </span>
      <ChevronDown size={12} style={{ color: 'var(--text-tertiary)' }} />
    </button>
  ) : (
    <button
      ref={btnRef}
      type="button"
      onClick={() => setOpen(!open)}
      className="flex items-center gap-1.5 px-3 py-2 rounded-xl border text-[12px] font-semibold transition-colors hover:bg-[var(--sidebar-hover)]"
      style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
    >
      <current.icon size={14} style={{ color: current.color }} />
      {current.label}
      <ChevronDown size={12} style={{ color: 'var(--text-tertiary)' }} />
    </button>
  );

  const dropdown = open && pos && createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onClick={() => setOpen(false)} aria-hidden="true" />
      <div
        ref={menuRef}
        className="fixed z-[9999] w-56 rounded-xl border py-1 shadow-xl overflow-hidden glass-surface-strong context-menu-appear"
        style={{ borderColor: 'var(--border-color)', top: pos.top, left: pos.left }}
      >
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = value === opt.level;
          return (
            <button
              key={opt.level}
              type="button"
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-[12px] transition-colors ${active ? '' : 'hover:bg-[var(--sidebar-hover)]'}`}
              style={active ? { background: opt.activeBg } : undefined}
              onClick={() => { onChange(opt.level); setOpen(false); }}
            >
              <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0" style={{ background: opt.iconBg }}>
                <Icon size={14} style={{ color: opt.color }} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>{opt.label}</div>
                <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{opt.desc}</div>
              </div>
              {active && <Check size={14} style={{ color: opt.color }} className="shrink-0" />}
            </button>
          );
        })}
      </div>
    </>,
    document.body,
  );

  return (
    <>
      {trigger}
      {dropdown}
    </>
  );
}
