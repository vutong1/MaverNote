'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  ArrowLeft, Plus, X, Pencil, Trash2, Calendar, ChevronRight,
  TrendingUp, TrendingDown, AlertTriangle, CheckCircle2, Clock,
  Wallet, Zap, ArrowUpRight, ArrowDownLeft,
  DollarSign, CreditCard, Repeat,
  BarChart3, PiggyBank, Flame, Info, Coins,
  ShieldCheck, Siren,
} from 'lucide-react';
import {
  FinanceMoneyFormatProvider,
  useFinanceMoneyFormat,
  formatFinanceMoney,
  FINANCE_DISPLAY_CURRENCIES,
  normalizeFinanceCurrencyCode,
} from '@/lib/finance-money-format';

// ── Types ────────────────────────────────────────────────────────────────────

interface MoneyFlowEvent {
  id: string;
  type: 'income' | 'expense';
  name: string;
  amount: number;
  expectedDate: string;
  recurrence: 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  source: string;
  category: string;
  jarId: string | null;
  note: string;
  isConfirmed: boolean;
  isCompleted: boolean;
  emoji: string;
  color: string;
  createdAt: string;
}

interface Jar {
  id: string;
  name: string;
  emoji: string;
  color: string;
  balance: number;
  percentage: number;
}

interface FinanceSummary {
  netWorth: number;
  totalAssets: number;
  totalDebt: number;
  monthlyIncome: number;
  jarBalance: number;
}

interface Debt {
  id: string;
  name: string;
  remainingAmount: number;
  minimumPayment: number;
  dueDate: string;
  status: string;
}

type ViewMode = 'day' | 'month' | 'year';
type FlowFilter = 'all' | 'income' | 'expense';

// ── API helpers ───────────────────────────────────────────────────────────────

const BASE = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';

async function apiFetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...opts,
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({})) as { error?: string };
    if (res.status === 401 && typeof window !== 'undefined') window.location.href = '/login';
    throw new Error(j.error || `API ${res.status}`);
  }
  return res.json();
}

// ── Formatting ────────────────────────────────────────────────────────────────

function fmtDate(s: string) {
  return new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function daysUntil(dateStr: string) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(dateStr); d.setHours(0, 0, 0, 0);
  return Math.ceil((d.getTime() - today.getTime()) / 86400000);
}

function isOverdue(dateStr: string) { return daysUntil(dateStr) < 0; }
function isUrgent(dateStr: string) { const d = daysUntil(dateStr); return d >= 0 && d <= 3; }

function recurrenceLabel(r: MoneyFlowEvent['recurrence']) {
  return { once: 'One-time', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' }[r];
}

// ── Styles ────────────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 10,
  border: '1.5px solid var(--input-border)', background: 'var(--input-bg)',
  color: 'var(--text-primary)', fontSize: 14, outline: 'none', boxSizing: 'border-box',
};

const card: React.CSSProperties = {
  background: 'linear-gradient(145deg, color-mix(in srgb, var(--card-bg-solid) 72%, transparent), color-mix(in srgb, var(--surface-elevated) 44%, transparent))',
  border: '1px solid color-mix(in srgb, var(--text-primary) 7%, rgba(255,255,255,0.18))',
  borderRadius: 16,
  padding: 20,
  boxShadow: '0 18px 40px -34px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.14)',
};

// ── Modal ─────────────────────────────────────────────────────────────────────

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--modal-overlay)', backdropFilter: 'blur(10px) saturate(140%)', WebkitBackdropFilter: 'blur(10px) saturate(140%)', padding: 16 }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: 'linear-gradient(145deg, color-mix(in srgb, var(--card-bg-solid) 82%, transparent), color-mix(in srgb, var(--surface-elevated) 58%, transparent))', borderRadius: 20, width: '92%', maxWidth: 520, maxHeight: '90vh', overflow: 'auto', padding: 24, border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.18))', boxShadow: '0 30px 80px -44px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.18)', backdropFilter: 'saturate(200%) blur(30px)', WebkitBackdropFilter: 'saturate(200%) blur(30px)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{title}</h3>
          <button onClick={onClose} style={{ background: 'var(--sidebar-hover)', border: 'none', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function FF({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</label>
      {children}
    </div>
  );
}

// ── Alert Banner ──────────────────────────────────────────────────────────────

function AlertBanner({ level, icon, title, body }: { level: 'critical' | 'warning' | 'info'; icon: React.ReactNode; title: string; body: string }) {
  const colors = {
    critical: { bg: 'rgba(255,59,48,0.12)', border: 'rgba(255,59,48,0.35)', text: '#ff3b30' },
    warning:  { bg: 'rgba(255,149,0,0.12)', border: 'rgba(255,149,0,0.35)', text: '#ff9500' },
    info:     { bg: 'rgba(0,122,255,0.10)', border: 'rgba(0,122,255,0.3)',  text: '#007aff' },
  }[level];
  return (
    <div style={{ background: colors.bg, border: `1px solid ${colors.border}`, borderRadius: 14, padding: '14px 16px', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
      <div style={{ color: colors.text, flexShrink: 0, marginTop: 1 }}>{icon}</div>
      <div>
        <div style={{ fontWeight: 700, fontSize: 13, color: colors.text, marginBottom: 2 }}>{title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{body}</div>
      </div>
    </div>
  );
}

// ── Flow Card ─────────────────────────────────────────────────────────────────

function FlowCard({ ev, jars, onEdit, onDelete, onToggleComplete }: {
  ev: MoneyFlowEvent & { isVirtual?: boolean }; jars: Jar[];
  onEdit: () => void; onDelete: () => void; onToggleComplete: () => void;
}) {
  const fmt = useFinanceMoneyFormat();
  const jar = jars.find(j => j.id === ev.jarId);
  const days = daysUntil(ev.expectedDate);
  const overdue = isOverdue(ev.expectedDate);
  const urgent = isUrgent(ev.expectedDate);
  const isIncome = ev.type === 'income';

  let urgencyColor = 'var(--text-tertiary)';
  let urgencyLabel = '';
  if (ev.isCompleted) { urgencyColor = '#34c759'; urgencyLabel = 'Done'; }
  else if (overdue) { urgencyColor = '#ff3b30'; urgencyLabel = `${Math.abs(days)}d overdue`; }
  else if (urgent) { urgencyColor = '#ff9500'; urgencyLabel = days === 0 ? 'Today!' : `${days}d left`; }
  else if (days <= 30) { urgencyLabel = `In ${days}d`; }

  return (
    <div style={{
      ...card, padding: '14px 16px',
      borderLeft: `3px solid ${isIncome ? '#34c759' : (overdue ? '#ff3b30' : urgent ? '#ff9500' : ev.color)}`,
      opacity: ev.isCompleted ? 0.6 : 1,
      transition: 'all 0.2s',
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        {/* Icon */}
        <div style={{ width: 38, height: 38, borderRadius: 10, background: isIncome ? 'rgba(52,199,89,0.15)' : `${ev.color}20`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {ev.emoji
            ? <span style={{ fontSize: 18 }}>{ev.emoji}</span>
            : isIncome ? <ArrowUpRight size={18} color="#34c759" /> : <ArrowDownLeft size={18} color={ev.color} />
          }
        </div>

        {/* Content */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>{ev.name}</span>
            {ev.recurrence !== 'once' && (
              <span style={{ fontSize: 10, fontWeight: 600, background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', borderRadius: 6, padding: '2px 7px', display: 'flex', alignItems: 'center', gap: 3 }}>
                <Repeat size={9} /> {recurrenceLabel(ev.recurrence)}
              </span>
            )}
            {(ev as MoneyFlowEvent & { isVirtual?: boolean }).isVirtual && (
              <span style={{ fontSize: 10, fontWeight: 600, background: 'rgba(88,86,214,0.12)', color: '#5856d6', borderRadius: 6, padding: '2px 7px', display: 'flex', alignItems: 'center', gap: 3 }}>
                <Repeat size={9} /> Recurring
              </span>
            )}
            {!ev.isConfirmed && (
              <span style={{ fontSize: 10, fontWeight: 600, background: 'rgba(255,149,0,0.15)', color: '#ff9500', borderRadius: 6, padding: '2px 7px' }}>Unconfirmed</span>
            )}
            {ev.isCompleted && (
              <span style={{ fontSize: 10, fontWeight: 600, background: 'rgba(52,199,89,0.15)', color: '#34c759', borderRadius: 6, padding: '2px 7px', display: 'flex', alignItems: 'center', gap: 3 }}>
                <CheckCircle2 size={9} /> Done
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 5, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 3 }}>
              <Calendar size={11} /> {fmtDate(ev.expectedDate)}
            </span>
            {urgencyLabel && <span style={{ fontSize: 11, fontWeight: 700, color: urgencyColor }}>{urgencyLabel}</span>}
            {ev.source && <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>· {ev.source}</span>}
            {jar && <span style={{ fontSize: 11, color: jar.color }}>→ {jar.name}</span>}
          </div>
          {ev.note && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4, fontStyle: 'italic' }}>{ev.note}</div>}
        </div>

        {/* Amount */}
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: isIncome ? '#34c759' : '#ff3b30', letterSpacing: '-0.02em' }}>
            {isIncome ? '+' : '-'}{fmt(ev.amount)}
          </div>
        </div>
      </div>

      {/* Actions */}
      {!(ev as MoneyFlowEvent & { isVirtual?: boolean }).isVirtual && (
        <div style={{ display: 'flex', gap: 6, marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border-color)' }}>
          <button onClick={onToggleComplete}
            style={{ flex: 1, padding: '6px 0', borderRadius: 8, border: 'none', background: ev.isCompleted ? 'rgba(52,199,89,0.12)' : 'var(--sidebar-hover)', color: ev.isCompleted ? '#34c759' : 'var(--text-secondary)', cursor: 'pointer', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
            <CheckCircle2 size={12} /> {ev.isCompleted ? 'Mark Pending' : 'Mark Done'}
          </button>
          <button onClick={onEdit} style={{ width: 30, height: 30, border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)', cursor: 'pointer', borderRadius: 8, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
          <button onClick={onDelete} style={{ width: 30, height: 30, border: '1px solid rgba(255,59,48,0.3)', background: 'rgba(255,59,48,0.08)', cursor: 'pointer', borderRadius: 8, color: '#ff3b30', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
        </div>
      )}
      {(ev as MoneyFlowEvent & { isVirtual?: boolean }).isVirtual && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border-color)', fontSize: 11, color: 'var(--text-tertiary)', fontStyle: 'italic', textAlign: 'center' }}>
          Future recurring instance — edit the original event to change
        </div>
      )}
    </div>
  );
}

// ── Running Balance SVG Chart ─────────────────────────────────────────────────

function RunningBalanceChart({ events, jarBalance }: { events: MoneyFlowEvent[]; jarBalance: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);

  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Build daily running balance for next 60 days
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const points = useMemo(() => {
    const days: { date: Date; balance: number; hasEvent: boolean; isNegative: boolean }[] = [];
    let running = jarBalance;
    for (let i = 0; i <= 60; i++) {
      const d = new Date(today); d.setDate(today.getDate() + i);
      const dateStr = d.toISOString().slice(0, 10);
      const dayEvents = events.filter(e => !e.isCompleted && e.expectedDate.slice(0, 10) === dateStr);
      dayEvents.forEach(e => { running += e.type === 'income' ? e.amount : -e.amount; });
      days.push({ date: d, balance: running, hasEvent: dayEvents.length > 0, isNegative: running < 0 });
    }
    return days;
  }, [events, jarBalance]); // eslint-disable-line react-hooks/exhaustive-deps

  const h = 120;
  const pad = { l: 48, r: 10, t: 10, b: 24 };
  const W = width - pad.l - pad.r;
  const H = h - pad.t - pad.b;
  const minVal = Math.min(...points.map(p => p.balance), 0);
  const maxVal = Math.max(...points.map(p => p.balance), 1);
  const range = maxVal - minVal || 1;

  const toX = (i: number) => (i / (points.length - 1)) * W;
  const toY = (v: number) => H - ((v - minVal) / range) * H;
  const zeroY = toY(0);

  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.balance).toFixed(1)}`).join(' ');
  const areaD = `${pathD} L ${toX(points.length - 1).toFixed(1)} ${H} L 0 ${H} Z`;

  // Color based on final balance
  const finalBalance = points[points.length - 1]?.balance ?? 0;
  const lineColor = finalBalance >= 0 ? '#34c759' : '#ff3b30';

  // Zero line
  const showZero = minVal < 0 && maxVal > 0;

  // Tick every 2 weeks
  const ticks = [0, 14, 30, 45, 60].filter(i => i < points.length);

  return (
    <div ref={containerRef} style={{ width: '100%' }}>
      <svg width={width} height={h} style={{ overflow: 'visible', display: 'block' }}>
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity="0.2" />
            <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
          </linearGradient>
          <clipPath id="chartClip">
            <rect x={0} y={0} width={W} height={H + pad.t} />
          </clipPath>
        </defs>
        <g transform={`translate(${pad.l},${pad.t})`}>
          {/* Zero line */}
          {showZero && (
            <line x1={0} y1={zeroY} x2={W} y2={zeroY} stroke="#ff3b30" strokeWidth={1} strokeDasharray="4 3" opacity={0.5} />
          )}
          {/* Area */}
          <path d={areaD} fill="url(#areaGrad)" clipPath="url(#chartClip)" />
          {/* Line */}
          <path d={pathD} fill="none" stroke={lineColor} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" clipPath="url(#chartClip)" />
          {/* Event dots */}
          {points.map((p, i) => p.hasEvent ? (
            <circle key={i} cx={toX(i)} cy={toY(p.balance)} r={4} fill={p.isNegative ? '#ff3b30' : '#34c759'} stroke="var(--card-bg)" strokeWidth={1.5} />
          ) : null)}
          {/* X ticks */}
          {ticks.map(i => (
            <g key={i}>
              <line x1={toX(i)} y1={H} x2={toX(i)} y2={H + 4} stroke="var(--border-color)" />
              <text x={toX(i)} y={H + 16} textAnchor="middle" fontSize={9} fill="var(--text-tertiary)">
                {i === 0 ? 'Now' : `+${i}d`}
              </text>
            </g>
          ))}
          {/* Y axis labels */}
          {[minVal, (minVal + maxVal) / 2, maxVal].map((v, i) => (
            <text key={i} x={-4} y={toY(v) + 4} textAnchor="end" fontSize={9} fill="var(--text-tertiary)">
              {v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v < -1000 ? `-${(Math.abs(v) / 1000).toFixed(0)}k` : Math.round(v)}
            </text>
          ))}
        </g>
      </svg>
    </div>
  );
}

// ── Cash Flow Projection Card ─────────────────────────────────────────────────

function CashFlowBar({ events, jarBalance }: { events: MoneyFlowEvent[]; jarBalance: number }) {
  const fmt = useFinanceMoneyFormat();
  const pending = events.filter(e => !e.isCompleted);
  const totalIn = pending.filter(e => e.type === 'income').reduce((s, e) => s + e.amount, 0);
  const totalOut = pending.filter(e => e.type === 'expense').reduce((s, e) => s + e.amount, 0);
  const projected = jarBalance + totalIn - totalOut;
  const maxVal = Math.max(totalIn, totalOut, 1);
  const inW = Math.min((totalIn / maxVal) * 100, 100);
  const outW = Math.min((totalOut / maxVal) * 100, 100);

  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <BarChart3 size={16} color="#007aff" />
        <span style={{ fontWeight: 700, fontSize: 14 }}>60-Day Balance Forecast</span>
      </div>

      {/* Running balance chart */}
      <div style={{ marginBottom: 16 }}>
        <RunningBalanceChart events={events} jarBalance={jarBalance} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
        {[
          { label: 'Now', value: fmt(jarBalance), color: '#007aff', icon: <PiggyBank size={13} /> },
          { label: 'In', value: `+${fmt(totalIn)}`, color: '#34c759', icon: <ArrowUpRight size={13} /> },
          { label: 'Out', value: `-${fmt(totalOut)}`, color: '#ff3b30', icon: <ArrowDownLeft size={13} /> },
        ].map(k => (
          <div key={k.label} style={{ background: 'var(--sidebar-hover)', borderRadius: 10, padding: '10px 10px', textAlign: 'center' }}>
            <div style={{ color: k.color, display: 'flex', justifyContent: 'center', marginBottom: 4 }}>{k.icon}</div>
            <div style={{ fontSize: 13, fontWeight: 800, color: k.color }}>{k.value}</div>
            <div style={{ fontSize: 9, color: 'var(--text-secondary)', marginTop: 1 }}>{k.label}</div>
          </div>
        ))}
      </div>

      {/* Income bar */}
      <div style={{ marginBottom: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-secondary)', marginBottom: 3 }}>
          <span>Income</span><span>{fmt(totalIn)}</span>
        </div>
        <div style={{ height: 8, background: 'var(--sidebar-hover)', borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${inW}%`, background: '#34c759', borderRadius: 4, transition: 'width 0.8s ease' }} />
        </div>
      </div>
      {/* Expense bar */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-secondary)', marginBottom: 3 }}>
          <span>Expenses</span><span>{fmt(totalOut)}</span>
        </div>
        <div style={{ height: 8, background: 'var(--sidebar-hover)', borderRadius: 4, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${outW}%`, background: '#ff3b30', borderRadius: 4, transition: 'width 0.8s ease' }} />
        </div>
      </div>

      {/* Projected result */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: projected >= 0 ? 'rgba(52,199,89,0.1)' : 'rgba(255,59,48,0.1)', borderRadius: 10, padding: '10px 14px', border: `1px solid ${projected >= 0 ? 'rgba(52,199,89,0.3)' : 'rgba(255,59,48,0.3)'}` }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Projected Balance</span>
        <span style={{ fontSize: 18, fontWeight: 800, color: projected >= 0 ? '#34c759' : '#ff3b30' }}>{fmt(projected)}</span>
      </div>
    </div>
  );
}

// ── Monthly Calendar Heatmap ──────────────────────────────────────────────────

function MonthCalendar({ events, onDayClick }: {
  events: MoneyFlowEvent[];
  onDayClick: (date: string) => void;
}) {
  const fmt = useFinanceMoneyFormat();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay(); // 0=Sun

  // Build per-day summary
  const dayMap = useMemo(() => {
    const m: Record<string, { income: number; expense: number; count: number }> = {};
    events.forEach(e => {
      const key = e.expectedDate.slice(0, 10);
      const [y, mo] = key.split('-').map(Number);
      if (y !== year || mo !== month + 1) return;
      if (!m[key]) m[key] = { income: 0, expense: 0, count: 0 };
      if (e.type === 'income') m[key].income += e.amount;
      else m[key].expense += e.amount;
      m[key].count++;
    });
    return m;
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps

  const maxFlow = Math.max(...Object.values(dayMap).map(d => d.income + d.expense), 1);
  const todayStr = now.toISOString().slice(0, 10);
  const weeks: (number | null)[][] = [];
  let week: (number | null)[] = Array(firstDay).fill(null);
  for (let d = 1; d <= daysInMonth; d++) {
    week.push(d);
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  if (week.length > 0) { while (week.length < 7) week.push(null); weeks.push(week); }

  const dayLabels = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2, marginBottom: 4 }}>
        {dayLabels.map(l => (
          <div key={l} style={{ textAlign: 'center', fontSize: 9, fontWeight: 700, color: 'var(--text-tertiary)', padding: '2px 0' }}>{l}</div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {weeks.map((wk, wi) => (
          <div key={wi} style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2 }}>
            {wk.map((day, di) => {
              if (!day) return <div key={di} />;
              const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const info = dayMap[dateStr];
              const intensity = info ? Math.min((info.income + info.expense) / maxFlow, 1) : 0;
              const isToday = dateStr === todayStr;
              const hasIncome = info && info.income > 0;
              const hasExpense = info && info.expense > 0;
              const net = info ? info.income - info.expense : 0;
              let bg = 'var(--sidebar-hover)';
              if (info && intensity > 0) {
                if (net > 0) bg = `rgba(52,199,89,${0.15 + intensity * 0.55})`;
                else if (net < 0) bg = `rgba(255,59,48,${0.15 + intensity * 0.55})`;
                else bg = `rgba(0,122,255,${0.2 + intensity * 0.4})`;
              }
              return (
                <button key={di} onClick={() => onDayClick(dateStr)}
                  title={info ? `+${fmt(info.income)} / -${fmt(info.expense)}` : dateStr}
                  style={{ aspectRatio: '1', borderRadius: 5, background: bg, border: isToday ? '2px solid #007aff' : '1px solid transparent', cursor: info ? 'pointer' : 'default', fontSize: 9, fontWeight: 700, color: isToday ? '#007aff' : info ? 'var(--text-primary)' : 'var(--text-tertiary)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative', padding: 0 }}>
                  {day}
                  {info && (
                    <div style={{ display: 'flex', gap: 1, marginTop: 1 }}>
                      {hasIncome && <div style={{ width: 3, height: 3, borderRadius: '50%', background: '#34c759' }} />}
                      {hasExpense && <div style={{ width: 3, height: 3, borderRadius: '50%', background: '#ff3b30' }} />}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {/* Legend */}
      <div style={{ display: 'flex', gap: 10, marginTop: 8, justifyContent: 'center' }}>
        {[{ color: 'rgba(52,199,89,0.6)', label: 'Net +' }, { color: 'rgba(255,59,48,0.6)', label: 'Net −' }, { color: 'rgba(0,122,255,0.4)', label: 'Break-even' }].map(l => (
          <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: l.color }} />
            <span style={{ fontSize: 9, color: 'var(--text-tertiary)' }}>{l.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Financial Health Score ────────────────────────────────────────────────────

function HealthScore({ events, summary, jars, debts }: {
  events: MoneyFlowEvent[];
  summary: FinanceSummary | null;
  jars: Jar[];
  debts: Debt[];
}) {
  const score = useMemo(() => {
    let s = 100;
    const monthly = summary?.monthlyIncome ?? 0;
    const jarBalance = summary?.jarBalance ?? 0;
    const totalDebt = summary?.totalDebt ?? 0;
    const netWorth = summary?.netWorth ?? 0;

    // Overdue events: -15 each, max -40
    const overdue = events.filter(e => e.type === 'expense' && !e.isCompleted && isOverdue(e.expectedDate)).length;
    s -= Math.min(overdue * 15, 40);

    // Projected balance negative in 30d: -25
    const next30exp = events.filter(e => e.type === 'expense' && !e.isCompleted && daysUntil(e.expectedDate) >= 0 && daysUntil(e.expectedDate) <= 30).reduce((a, e) => a + e.amount, 0);
    const next30inc = events.filter(e => e.type === 'income' && !e.isCompleted && daysUntil(e.expectedDate) >= 0 && daysUntil(e.expectedDate) <= 30).reduce((a, e) => a + e.amount, 0);
    if (jarBalance + next30inc - next30exp < 0) s -= 25;

    // Empty jars: -5 each, max -20
    const emptyJars = jars.filter(j => j.balance <= 0).length;
    s -= Math.min(emptyJars * 5, 20);

    // High debt ratio: -10
    if (monthly > 0 && totalDebt > monthly * 12) s -= 10;

    // Negative net worth: -10
    if (netWorth < 0) s -= 10;

    // Has income tracked: +5
    if (events.some(e => e.type === 'income')) s += 5;

    // Good jar coverage (>50% balance): +5
    const wellFunded = jars.filter(j => {
      const expected = monthly * j.percentage / 100;
      return expected > 0 && j.balance >= expected * 0.5;
    }).length;
    if (jars.length > 0 && wellFunded / jars.length >= 0.6) s += 5;

    return Math.max(0, Math.min(100, Math.round(s)));
  }, [events, summary, jars, debts]); // eslint-disable-line react-hooks/exhaustive-deps

  const color = score >= 75 ? '#34c759' : score >= 50 ? '#ff9500' : '#ff3b30';
  const label = score >= 75 ? 'Healthy' : score >= 50 ? 'Fair' : score >= 25 ? 'At Risk' : 'Critical';
  const ScoreIcon = score >= 75 ? ShieldCheck : score >= 50 ? AlertTriangle : score >= 25 ? Siren : Flame;

  // Arc SVG: 180° semicircle
  const r = 44, cx = 60, cy = 56, sw = 10;
  const pct = score / 100;
  const arcLen = Math.PI * r;
  const dash = pct * arcLen;
  const bgArc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;

  return (
    <div style={card}>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
        <ScoreIcon size={15} style={{ color, flexShrink: 0 }} aria-hidden /> Financial Health Score
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <svg width={120} height={70} style={{ flexShrink: 0 }}>
          {/* BG arc */}
          <path d={bgArc} fill="none" stroke="var(--sidebar-hover)" strokeWidth={sw} strokeLinecap="round" />
          {/* Score arc */}
          <path d={bgArc} fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round"
            strokeDasharray={`${dash} ${arcLen}`} style={{ transition: 'stroke-dasharray 1s ease' }} />
          <text x={cx} y={cy - 2} textAnchor="middle" fontSize={22} fontWeight={800} fill={color}>{score}</text>
          <text x={cx} y={cy + 14} textAnchor="middle" fontSize={10} fill="var(--text-secondary)">/100</text>
        </svg>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 18, fontWeight: 800, color }}>{label}</div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, lineHeight: 1.5 }}>
            {score >= 75 ? 'Great job! Keep tracking your cash flow.' :
             score >= 50 ? 'Some areas need attention — check alerts above.' :
             score >= 25 ? 'Multiple risk factors detected. Take action now.' :
             'Critical financial state. Immediate action required!'}
          </div>
          {/* Mini breakdown */}
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            {score < 100 && [
              events.filter(e => e.type === 'expense' && !e.isCompleted && isOverdue(e.expectedDate)).length > 0 && { label: 'Overdue', c: '#ff3b30' },
              (summary?.netWorth ?? 0) < 0 && { label: 'Neg. Worth', c: '#ff3b30' },
              jars.some(j => j.balance <= 0) && { label: 'Empty Jar', c: '#ff9500' },
              (summary?.totalDebt ?? 0) > (summary?.monthlyIncome ?? 1) * 12 && { label: 'High Debt', c: '#ff9500' },
            ].filter(Boolean).map((f, i) => f && (
              <span key={i} style={{ fontSize: 9, fontWeight: 700, background: `${f.c}20`, color: f.c, borderRadius: 6, padding: '2px 6px' }}>{f.label}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Jar Health Panel ──────────────────────────────────────────────────────────

function JarHealthPanel({ jars, monthlyIncome }: { jars: Jar[]; monthlyIncome: number }) {
  const fmt = useFinanceMoneyFormat();
  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <PiggyBank size={16} color="#af52de" />
        <span style={{ fontWeight: 700, fontSize: 15 }}>Jar Health</span>
        <a href="/finance" style={{ marginLeft: 'auto', fontSize: 11, color: '#007aff', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 3 }}>
          View Finance <ChevronRight size={11} />
        </a>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {jars.map(j => {
          const expected = monthlyIncome * j.percentage / 100;
          const pct = expected > 0 ? Math.min((j.balance / expected) * 100, 100) : 0;
          const isLow = pct < 30;
          const isEmpty = j.balance <= 0;
          return (
            <div key={j.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ color: j.color }}>●</span> {j.name}
                </span>
                <span style={{ fontSize: 12, color: isEmpty ? '#ff3b30' : isLow ? '#ff9500' : '#34c759', fontWeight: 700 }}>
                  {fmt(j.balance)}
                </span>
              </div>
              <div style={{ height: 6, background: 'var(--sidebar-hover)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${pct}%`, background: isEmpty ? '#ff3b30' : isLow ? '#ff9500' : j.color, borderRadius: 3, transition: 'width 0.7s ease' }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Event Form ────────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  type: 'expense' as 'income' | 'expense',
  name: '', amount: '', expectedDate: '', recurrence: 'once' as MoneyFlowEvent['recurrence'],
  source: '', category: '', jarId: '', note: '', isConfirmed: true, emoji: '', color: '#ff3b30',
};

function EventForm({ init, jars, onSave, onClose, saving }: {
  init: typeof EMPTY_FORM; jars: Jar[];
  onSave: (data: typeof EMPTY_FORM) => void; onClose: () => void; saving: boolean;
}) {
  const fmt = useFinanceMoneyFormat();
  const [form, setForm] = useState(init);
  const set = (k: keyof typeof EMPTY_FORM, v: unknown) => setForm(f => ({ ...f, [k]: v }));

  const SOURCE_SUGGESTIONS_INCOME = ['Salary', 'Bonus', 'Freelance', 'Investment Return', 'Rental Income', 'Side Business', 'Gift', 'Grant', 'Refund'];
  const SOURCE_SUGGESTIONS_EXPENSE = ['Rent', 'Utilities', 'Groceries', 'Loan Payment', 'Credit Card', 'Insurance', 'Subscription', 'Medical', 'Education'];

  return (
    <div>
      <FF label="Type">
        <div style={{ display: 'flex', gap: 8 }}>
          {(['income', 'expense'] as const).map(t => (
            <button key={t} onClick={() => { set('type', t); set('color', t === 'income' ? '#34c759' : '#ff3b30'); }}
              style={{ flex: 1, padding: '9px 0', borderRadius: 10, border: `2px solid ${form.type === t ? (t === 'income' ? '#34c759' : '#ff3b30') : 'var(--border-color)'}`, background: form.type === t ? (t === 'income' ? 'rgba(52,199,89,0.15)' : 'rgba(255,59,48,0.12)') : 'transparent', color: form.type === t ? (t === 'income' ? '#34c759' : '#ff3b30') : 'var(--text-secondary)', cursor: 'pointer', fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              {t === 'income' ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
              {t === 'income' ? 'Income' : 'Expense'}
            </button>
          ))}
        </div>
      </FF>
      <FF label="Name">
        <input style={inputStyle} value={form.name} onChange={e => set('name', e.target.value)} placeholder={form.type === 'income' ? 'e.g. Monthly Salary' : 'e.g. Rent Payment'} />
      </FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Amount">
          <input style={inputStyle} type="number" min="0" value={form.amount} onChange={e => set('amount', e.target.value)} placeholder="0" />
        </FF>
        <FF label="Expected Date">
          <input style={inputStyle} type="date" value={form.expectedDate} onChange={e => set('expectedDate', e.target.value)} />
        </FF>
      </div>
      <FF label="Recurrence">
        <select style={inputStyle} value={form.recurrence} onChange={e => set('recurrence', e.target.value as MoneyFlowEvent['recurrence'])}>
          {(['once', 'daily', 'weekly', 'monthly', 'yearly'] as const).map(r => (
            <option key={r} value={r}>{recurrenceLabel(r)}</option>
          ))}
        </select>
      </FF>
      <FF label={form.type === 'income' ? 'Source (where money comes from)' : 'Source / Payee'}>
        <input style={inputStyle} value={form.source} onChange={e => set('source', e.target.value)} placeholder={form.type === 'income' ? 'e.g. Company ABC - Salary' : 'e.g. Landlord / Bank'} list="source-suggestions" />
        <datalist id="source-suggestions">
          {(form.type === 'income' ? SOURCE_SUGGESTIONS_INCOME : SOURCE_SUGGESTIONS_EXPENSE).map(s => <option key={s} value={s} />)}
        </datalist>
      </FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Category">
          <input style={inputStyle} value={form.category} onChange={e => set('category', e.target.value)} placeholder="e.g. Housing, Food..." />
        </FF>
        <FF label="Emoji (optional)">
          <input style={inputStyle} value={form.emoji} onChange={e => set('emoji', e.target.value)} placeholder="💰 🏠 💳..." maxLength={4} />
        </FF>
      </div>
      {form.type === 'expense' && (
        <FF label="Linked Jar (optional)">
          <select style={inputStyle} value={form.jarId} onChange={e => set('jarId', e.target.value)}>
            <option value="">No jar linked</option>
            {jars.map(j => <option key={j.id} value={j.id}>{j.name} ({fmt(j.balance)})</option>)}
          </select>
        </FF>
      )}
      <FF label="Note (optional)">
        <textarea style={{ ...inputStyle, minHeight: 60, resize: 'vertical' }} value={form.note} onChange={e => set('note', e.target.value)} placeholder="Any additional notes..." />
      </FF>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
        <input type="checkbox" id="confirmed" checked={form.isConfirmed} onChange={e => set('isConfirmed', e.target.checked)} style={{ width: 16, height: 16 }} />
        <label htmlFor="confirmed" style={{ fontSize: 13, color: 'var(--text-secondary)', cursor: 'pointer' }}>Confirmed (certain this will happen)</label>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={() => onSave(form)} disabled={!form.name || !form.amount || !form.expectedDate || saving}
          style={{ flex: 1, padding: '11px 0', borderRadius: 12, border: 'none', background: form.type === 'income' ? '#34c759' : '#ff3b30', color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>
          {saving ? 'Saving...' : 'Save Event'}
        </button>
        <button onClick={onClose} style={{ padding: '11px 18px', borderRadius: 12, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 600 }}>Cancel</button>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function MoneyFlowPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace } = useWorkspace();

  const [events, setEvents] = useState<MoneyFlowEvent[]>([]);
  const [jars, setJars] = useState<Jar[]>([]);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [displayCurrency, setDisplayCurrency] = useState('USD');
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [filter, setFilter] = useState<FlowFilter>('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [calDayFilter, setCalDayFilter] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState<MoneyFlowEvent | null>(null);
  const [saving, setSaving] = useState(false);
  const [formInit, setFormInit] = useState(EMPTY_FORM);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ev, j, s, d, settings] = await Promise.all([
        apiFetch<MoneyFlowEvent[]>('/finance/money-flow'),
        apiFetch<Jar[]>('/finance/jars'),
        apiFetch<FinanceSummary>('/finance/overview'),
        apiFetch<Debt[]>('/finance/debts'),
        apiFetch<{ monthlyIncome: number; displayCurrency?: string }>('/finance/settings'),
      ]);
      setEvents(ev);
      setJars(j);
      setSummary(s);
      setDebts(d);
      setDisplayCurrency(normalizeFinanceCurrencyCode(settings.displayCurrency));
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  useEffect(() => { if (user) loadAll(); }, [user]);

  useEffect(() => {
    if (!authLoading && !user) router.push('/login');
  }, [authLoading, user, router]);

  const formatMoney = useCallback((n: number) => formatFinanceMoney(n, displayCurrency), [displayCurrency]);

  // ── Virtual recurring expansion (next 12 months) ─────────────────────────────
  // Generates virtual "ghost" instances of recurring events so the calendar
  // and forecast can show them without duplicating DB rows.
  // (All hooks must run before any early return — Rules of Hooks.)

  const allVirtual = useMemo(() => {
    const out: (MoneyFlowEvent & { isVirtual?: boolean })[] = [...events];
    const horizon = new Date(); horizon.setMonth(horizon.getMonth() + 12);

    events.forEach(e => {
      if (e.recurrence === 'once' || e.isCompleted) return;
      const base = new Date(e.expectedDate);
      const next = new Date(base);
      let safety = 0;
      while (safety++ < 366) {
        if (e.recurrence === 'daily') next.setDate(next.getDate() + 1);
        else if (e.recurrence === 'weekly') next.setDate(next.getDate() + 7);
        else if (e.recurrence === 'monthly') next.setMonth(next.getMonth() + 1);
        else if (e.recurrence === 'yearly') next.setFullYear(next.getFullYear() + 1);
        else break;
        if (next > horizon) break;
        out.push({
          ...e,
          id: `${e.id}_v${next.toISOString().slice(0, 10)}`,
          expectedDate: next.toISOString().slice(0, 10),
          isVirtual: true,
          isCompleted: false,
        });
      }
    });
    return out;
  }, [events]);

  // ── CSV Export ────────────────────────────────────────────────────────────────

  const exportCSV = () => {
    const rows = [
      ['Date', 'Type', 'Name', 'Amount', 'Source', 'Category', 'Recurrence', 'Note', 'Confirmed', 'Completed'],
      ...events.map(e => [
        e.expectedDate.slice(0, 10),
        e.type,
        `"${e.name.replace(/"/g, '""')}"`,
        e.amount,
        `"${e.source}"`,
        `"${e.category}"`,
        e.recurrence,
        `"${e.note.replace(/"/g, '""')}"`,
        e.isConfirmed ? 'Yes' : 'No',
        e.isCompleted ? 'Yes' : 'No',
      ]),
    ];
    const csv = rows.map(r => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `money-flow-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };

  // ── Filtered events ──────────────────────────────────────────────────────────

  const filteredByTime = useMemo(() => {
    const now = new Date();
    return allVirtual.filter(e => {
      if (calDayFilter) return e.expectedDate.slice(0, 10) === calDayFilter;
      const d = new Date(e.expectedDate);
      if (viewMode === 'day') {
        return d.toDateString() === now.toDateString();
      } else if (viewMode === 'month') {
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      } else {
        return d.getFullYear() === now.getFullYear();
      }
    });
  }, [allVirtual, viewMode, calDayFilter]);

  const filtered = useMemo(() => {
    return filteredByTime
      .filter(e => filter === 'all' || e.type === filter)
      .filter(e => showCompleted || !e.isCompleted);
  }, [filteredByTime, filter, showCompleted]);

  // ── Alerts ───────────────────────────────────────────────────────────────────

  const alerts = useMemo(() => {
    const fm = (n: number) => formatFinanceMoney(n, displayCurrency);
    const list: { level: 'critical' | 'warning' | 'info'; icon: React.ReactNode; title: string; body: string }[] = [];
    const jarBalance = summary?.jarBalance ?? 0;
    const monthlyIncome = summary?.monthlyIncome ?? 0;

    // Overdue expenses
    const overdueExpenses = events.filter(e => e.type === 'expense' && !e.isCompleted && isOverdue(e.expectedDate));
    if (overdueExpenses.length > 0) {
      const total = overdueExpenses.reduce((s, e) => s + e.amount, 0);
      list.push({ level: 'critical', icon: <Flame size={16} />, title: `${overdueExpenses.length} Overdue Payment${overdueExpenses.length > 1 ? 's' : ''}!`, body: `You have ${fm(total)} in overdue payments. Act now to avoid penalties and credit damage.` });
    }

    // Upcoming expenses exceed balance
    const next30 = events.filter(e => e.type === 'expense' && !e.isCompleted && daysUntil(e.expectedDate) >= 0 && daysUntil(e.expectedDate) <= 30);
    const total30 = next30.reduce((s, e) => s + e.amount, 0);
    const incomeNext30 = events.filter(e => e.type === 'income' && !e.isCompleted && daysUntil(e.expectedDate) >= 0 && daysUntil(e.expectedDate) <= 30).reduce((s, e) => s + e.amount, 0);
    const projectedBalance = jarBalance + incomeNext30 - total30;
    if (projectedBalance < 0) {
      list.push({ level: 'critical', icon: <AlertTriangle size={16} />, title: 'Bankruptcy Risk in 30 Days!', body: `After all planned expenses and income, your balance will be ${fm(projectedBalance)}. You need ${fm(Math.abs(projectedBalance))} more to cover upcoming payments.` });
    } else if (projectedBalance < monthlyIncome * 0.1) {
      list.push({ level: 'warning', icon: <AlertTriangle size={16} />, title: 'Low Balance Warning', body: `Projected balance in 30 days is only ${fm(projectedBalance)}. Consider reducing expenses or boosting income.` });
    }

    // Jars almost empty
    jars.forEach(j => {
      const expected = monthlyIncome * j.percentage / 100;
      if (j.balance <= 0 && expected > 0) {
        list.push({ level: 'critical', icon: <PiggyBank size={16} />, title: `${j.name} Jar is Empty!`, body: `This jar has ${fm(0)} balance but you may have expenses linked to it. Top it up now.` });
      } else if (j.balance < expected * 0.2 && expected > 0) {
        list.push({ level: 'warning', icon: <PiggyBank size={16} />, title: `${j.name} Jar Running Low`, body: `Only ${fm(j.balance)} left (expected ${fm(expected)} this month). Consider distributing income soon.` });
      }
    });

    // High debt-to-income
    const totalDebt = summary?.totalDebt ?? 0;
    if (monthlyIncome > 0 && totalDebt > monthlyIncome * 12) {
      list.push({ level: 'warning', icon: <CreditCard size={16} />, title: 'High Debt-to-Income Ratio', body: `Your debt of ${fm(totalDebt)} exceeds your annual income. Focus on debt repayment to improve financial health.` });
    }

    // Upcoming debt payments
    const urgentDebts = debts.filter(d => d.status === 'active' && d.dueDate && isUrgent(d.dueDate));
    if (urgentDebts.length > 0) {
      list.push({ level: 'warning', icon: <Clock size={16} />, title: `${urgentDebts.length} Debt Payment${urgentDebts.length > 1 ? 's' : ''} Due Soon`, body: `${urgentDebts.map(d => d.name).join(', ')} — minimum payments are due within 3 days.` });
    }

    // Positive: upcoming income
    const incomeEvents = events.filter(e => e.type === 'income' && !e.isCompleted && daysUntil(e.expectedDate) >= 0 && daysUntil(e.expectedDate) <= 7);
    if (incomeEvents.length > 0) {
      const total = incomeEvents.reduce((s, e) => s + e.amount, 0);
      list.push({ level: 'info', icon: <TrendingUp size={16} />, title: 'Money Coming In This Week', body: `${fm(total)} expected from ${incomeEvents.map(e => e.name).join(', ')}.` });
    }

    return list;
  }, [events, jars, summary, debts, displayCurrency]);

  // ── Group by date ────────────────────────────────────────────────────────────

  const grouped = useMemo(() => {
    const map = new Map<string, MoneyFlowEvent[]>();
    filtered.forEach(e => {
      const key = e.expectedDate.slice(0, 10);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(e);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered]);

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  const openAdd = () => {
    setFormInit({ ...EMPTY_FORM, expectedDate: new Date().toISOString().slice(0, 10) });
    setEditingEvent(null);
    setShowModal(true);
  };

  const openEdit = (ev: MoneyFlowEvent) => {
    setFormInit({
      type: ev.type, name: ev.name, amount: String(ev.amount),
      expectedDate: ev.expectedDate.slice(0, 10), recurrence: ev.recurrence,
      source: ev.source, category: ev.category, jarId: ev.jarId || '',
      note: ev.note, isConfirmed: ev.isConfirmed, emoji: ev.emoji, color: ev.color,
    });
    setEditingEvent(ev);
    setShowModal(true);
  };

  const handleSave = async (form: typeof EMPTY_FORM) => {
    setSaving(true);
    try {
      const body = {
        type: form.type, name: form.name, amount: parseFloat(form.amount),
        expectedDate: form.expectedDate, recurrence: form.recurrence,
        source: form.source, category: form.category, jarId: form.jarId || null,
        note: form.note, isConfirmed: form.isConfirmed, emoji: form.emoji, color: form.color,
      };
      if (editingEvent) {
        const updated = await apiFetch<MoneyFlowEvent>(`/finance/money-flow/${editingEvent.id}`, { method: 'PUT', body: JSON.stringify(body) });
        setEvents(ev => ev.map(e => e.id === updated.id ? updated : e));
      } else {
        const created = await apiFetch<MoneyFlowEvent>('/finance/money-flow', { method: 'POST', body: JSON.stringify(body) });
        setEvents(ev => [...ev, created]);
      }
      setShowModal(false);
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this event?')) return;
    try {
      await apiFetch(`/finance/money-flow/${id}`, { method: 'DELETE' });
      setEvents(ev => ev.filter(e => e.id !== id));
    } catch { /* ignore */ }
  };

  const handleToggleComplete = async (ev: MoneyFlowEvent) => {
    try {
      const updated = await apiFetch<MoneyFlowEvent>(`/finance/money-flow/${ev.id}`, {
        method: 'PUT', body: JSON.stringify({ isCompleted: !ev.isCompleted }),
      });
      setEvents(evs => evs.map(e => e.id === updated.id ? updated : e));
    } catch { /* ignore */ }
  };

  const totalIn = filteredByTime.filter(e => e.type === 'income' && !e.isCompleted).reduce((s, e) => s + e.amount, 0);
  const totalOut = filteredByTime.filter(e => e.type === 'expense' && !e.isCompleted).reduce((s, e) => s + e.amount, 0);
  const net = totalIn - totalOut;

  const viewLabels: Record<ViewMode, string> = { day: 'Today', month: 'This Month', year: 'This Year' };

  if (authLoading) return null;
  if (!user) return null;

  const saveDisplayCurrency = async (code: string) => {
    const next = normalizeFinanceCurrencyCode(code);
    setDisplayCurrency(next);
    try {
      const s = await apiFetch<{ monthlyIncome: number; displayCurrency: string }>('/finance/settings', {
        method: 'PUT',
        body: JSON.stringify({ displayCurrency: next }),
      });
      setDisplayCurrency(normalizeFinanceCurrencyCode(s.displayCurrency));
    } catch {
      loadAll();
    }
  };

  return (
    <FinanceMoneyFormatProvider currencyCode={displayCurrency}>
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
      {/* Header */}
      <div className="sticky top-0 z-50 border-b border-[var(--border-color)] px-6" style={{ background: 'color-mix(in srgb, var(--header-bg) 95%, transparent)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)' }}>
        <div className="relative max-w-[1700px] mx-auto h-[60px] flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4 flex-1">
            <button
              onClick={() => router.push(getWorkspaceUrl(currentWorkspace) || '/workspaces')}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl hover:bg-[var(--sidebar-hover)] text-[13px] font-semibold text-[var(--text-secondary)] transition-all"
            >
              <ArrowLeft size={16} /> Home
            </button>
            <div className="h-5 w-[1px] bg-[var(--border-color)]" />
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-[#007aff] flex items-center justify-center shadow-sm">
                <TrendingUp size={16} color="#fff" />
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <h1 className="text-[16px] font-bold tracking-tight">Money Flow</h1>
                  {alerts.filter(a => a.level === 'critical').length > 0 && (
                    <span className="text-[10px] font-bold bg-[#ff3b30] text-white px-2 py-0.5 rounded-full">
                      {alerts.filter(a => a.level === 'critical').length} Alerts
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-medium text-[var(--text-tertiary)]">Incoming · Outgoing · Forecast</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 flex-wrap justify-end">
            <label className="flex items-center gap-2 text-[12px] font-bold text-[var(--text-secondary)]">
              <Coins size={14} aria-hidden />
              <span className="hidden sm:inline">Currency</span>
              <select
                value={displayCurrency}
                onChange={e => { void saveDisplayCurrency(e.target.value); }}
                className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg)] text-[var(--text-primary)] text-[12px] font-bold px-3 py-2 cursor-pointer max-w-[120px]"
                title="Display currency (saved per account)"
              >
                {FINANCE_DISPLAY_CURRENCIES.map(c => (
                  <option key={c.code} value={c.code}>{c.short}</option>
                ))}
              </select>
            </label>
            <button onClick={exportCSV} className="flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--card-bg)] hover:bg-[var(--sidebar-hover)] text-[12px] font-bold text-[var(--text-secondary)] transition-all">
              <TrendingDown size={14} /> Export CSV
            </button>
            <button onClick={openAdd} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#007aff] hover:bg-[#0062cc] text-white text-[13px] font-bold shadow-sm transition-all">
              <Plus size={16} /> Add Event
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-[1700px] mx-auto p-6 pb-24">
        {/* Alerts Strip (Full width top) */}
        {alerts.length > 0 && (
          <div className="mb-6 flex flex-col gap-2">
            {(showAllAlerts ? alerts : alerts.slice(0, 2)).map((a, i) => <AlertBanner key={i} {...a} />)}
            {alerts.length > 2 && (
              <button onClick={() => setShowAllAlerts(s => !s)} className="text-[12px] font-bold text-[#007aff] text-left mt-1 hover:underline">
                {showAllAlerts ? '▲ Show less' : `▼ Show ${alerts.length - 2} more alert${alerts.length - 2 > 1 ? 's' : ''}`}
              </button>
            )}
          </div>
        )}

        {/* 3-Column Layout for Desktop, 1-col for Mobile */}
        <div className="grid grid-cols-1 xl:grid-cols-[300px_minmax(0,1fr)_380px] gap-6 items-start">
          
          {/* LEFT COLUMN: Health & Insights */}
          <div className="flex flex-col gap-6 order-2 xl:order-1">
            {/* KPI Strip (Moved here to make center clean, or can be at center. Let's stack them gracefully) */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl p-4 shadow-sm hover:shadow-md transition-shadow">
                <div className="text-[var(--text-tertiary)] mb-2"><DollarSign size={16} color="var(--text-secondary)" /></div>
                <div className={`text-[18px] font-bold tracking-tight ${(summary?.netWorth ?? 0) >= 0 ? 'text-[#34c759]' : 'text-[#ff3b30]'}`}>{formatMoney(summary?.netWorth ?? 0)}</div>
                <div className="text-[11px] font-semibold text-[var(--text-secondary)] mt-1 tracking-wide uppercase">Net Worth</div>
              </div>
              <div className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl p-4 shadow-sm hover:shadow-md transition-shadow">
                <div className="text-[#007aff] mb-2"><PiggyBank size={16} /></div>
                <div className="text-[18px] font-bold tracking-tight text-[#007aff]">{formatMoney(summary?.jarBalance ?? 0)}</div>
                <div className="text-[11px] font-semibold text-[var(--text-secondary)] mt-1 tracking-wide uppercase">Jar Balance</div>
              </div>
            </div>

            <HealthScore events={events} summary={summary} jars={jars} debts={debts} />

            {viewMode === 'month' && (
              <div style={card} className="shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <Calendar size={16} color="#007aff" />
                  <span className="text-[14px] font-bold">{new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span>
                  {calDayFilter && (
                    <button onClick={() => setCalDayFilter(null)} className="ml-auto text-[11px] font-bold text-[#007aff] bg-blue-500/10 px-2 py-1 rounded-md">Clear ×</button>
                  )}
                </div>
                <MonthCalendar events={allVirtual} onDayClick={date => setCalDayFilter(prev => prev === date ? null : date)} />
              </div>
            )}

            <div style={{ ...card, background: 'rgba(88,86,214,0.04)', borderColor: 'rgba(88,86,214,0.15)' }}>
              <div className="text-[#5856d6] font-bold text-[13px] mb-3 flex items-center gap-2">
                <Info size={14} /> Smart Tips
              </div>
              <ul className="flex flex-col gap-2.5 m-0 pl-1">
                {[
                  'Track expected salary dates to know when you can spend.',
                  'Add recurring expenses monthly so you never miss a payment.',
                  'Mark events as "done" when money actually moves.',
                  'Link expenses to jars for precise tracking.',
                ].map((tip, i) => (
                  <li key={i} className="text-[12px] font-medium text-[var(--text-secondary)] flex items-start gap-2">
                    <span className="text-[#5856d6] text-[16px] leading-tight">•</span> <span className="leading-snug">{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* MIDDLE COLUMN: Cash Flow Events */}
          <div className="flex flex-col order-1 xl:order-2 bg-[var(--card-bg)] border border-[var(--border-color)] rounded-3xl p-5 shadow-sm min-h-[500px]">
             
            {/* KPI Flow inside center */}
            <div className="flex items-center gap-4 mb-6 pb-6 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-3 flex-1 bg-green-500/10 rounded-2xl px-4 py-3">
                <div className="w-8 h-8 rounded-full bg-green-500/20 text-[#34c759] flex items-center justify-center"><ArrowUpRight size={18} /></div>
                <div>
                  <div className="text-[11px] font-bold text-[var(--text-tertiary)] uppercase tracking-wider">Inflows</div>
                  <div className="text-[18px] font-bold text-[#34c759]">+{formatMoney(totalIn)}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 flex-1 bg-red-500/10 rounded-2xl px-4 py-3">
                <div className="w-8 h-8 rounded-full bg-red-500/20 text-[#ff3b30] flex items-center justify-center"><ArrowDownLeft size={18} /></div>
                <div>
                  <div className="text-[11px] font-bold text-[var(--text-tertiary)] uppercase tracking-wider">Outflows</div>
                  <div className="text-[18px] font-bold text-[#ff3b30]">{formatMoney(totalOut)}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 flex-1 bg-[var(--sidebar-hover)] rounded-2xl px-4 py-3">
                <div className="w-8 h-8 rounded-full bg-[var(--border-color)] text-[var(--text-primary)] flex items-center justify-center">
                   {net >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                </div>
                <div>
                  <div className="text-[11px] font-bold text-[var(--text-tertiary)] uppercase tracking-wider">Net Flow</div>
                  <div className={`text-[18px] font-bold ${net >= 0 ? 'text-[#34c759]' : 'text-[#ff3b30]'}`}>{net >= 0 ? '+' : ''}{formatMoney(net)}</div>
                </div>
              </div>
            </div>

            {/* Filter Controls */}
            <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
              <div className="flex p-1 bg-[var(--sidebar-hover)] border border-[var(--border-color)] rounded-[14px]">
                {(['day', 'month', 'year'] as ViewMode[]).map(v => (
                  <button key={v} onClick={() => setViewMode(v)} className={`px-5 py-2 rounded-xl text-[12px] font-bold transition-all ${viewMode === v ? 'bg-white text-black shadow-sm dark:bg-[#333] dark:text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}>
                    {viewLabels[v]}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3">
                <div className="flex p-1 bg-[var(--sidebar-hover)] border border-[var(--border-color)] rounded-[12px]">
                  {(['all', 'income', 'expense'] as FlowFilter[]).map(f => (
                    <button key={f} onClick={() => setFilter(f)} className={`px-4 py-1.5 rounded-[10px] text-[11px] font-bold transition-all capitalize ${filter === f ? (f === 'income' ? 'bg-[#34c759] text-white shadow-sm' : f === 'expense' ? 'bg-[#ff3b30] text-white shadow-sm' : 'bg-[#007aff] text-white shadow-sm') : 'text-[var(--text-secondary)]'}`}>
                      {f === 'all' ? 'All' : f}
                    </button>
                  ))}
                </div>
                <div className="w-[1px] h-6 bg-[var(--border-color)] mx-1" />
                <button onClick={() => setShowCompleted(s => !s)} className={`px-3 py-1.5 rounded-[10px] border flex items-center gap-2 text-[12px] font-bold transition-all ${showCompleted ? 'border-[#34c759] bg-[#34c759]/10 text-[#34c759]' : 'border-[var(--border-color)] bg-[var(--sidebar-hover)] text-[var(--text-secondary)]'}`}>
                  <CheckCircle2 size={14} /> {showCompleted ? 'Hide' : 'Show'} Done
                </button>
              </div>
            </div>

            {calDayFilter && (
              <div className="mb-4">
                <button onClick={() => setCalDayFilter(null)} className="px-3 py-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-[#007aff] hover:bg-blue-500/20 text-[12px] font-bold flex items-center gap-2 transition-colors w-max">
                  <Calendar size={12} /> {calDayFilter} <X size={12} />
                </button>
              </div>
            )}

            {/* Event List */}
            {loading ? (
              <div className="flex flex-col gap-4 mt-2">
                {[1,2,3,4].map(i => (
                  <div key={i} className="flex gap-4 items-center p-4 rounded-2xl border border-[var(--border-color)] animate-pulse">
                    <div className="w-10 h-10 rounded-xl bg-[var(--sidebar-hover)] shrink-0" />
                    <div className="flex-1 flex flex-col gap-2">
                      <div className="h-4 bg-[var(--sidebar-hover)] rounded-md w-[40%]" />
                      <div className="h-3 bg-[var(--sidebar-hover)] rounded-md w-[25%]" />
                    </div>
                    <div className="w-20 h-6 bg-[var(--sidebar-hover)] rounded-lg" />
                  </div>
                ))}
              </div>
            ) : grouped.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-[var(--text-secondary)] text-center h-full">
                <div className="w-20 h-20 bg-[var(--sidebar-hover)] rounded-full flex items-center justify-center mb-6">
                  <TrendingUp size={36} className="opacity-40" />
                </div>
                <div className="text-[18px] font-bold text-[var(--text-primary)] mb-2">It's quiet here.</div>
                <div className="text-[14px] max-w-[280px] mb-8">Add your first income or expense block to visualize your cash flow {viewLabels[viewMode].toLowerCase()}.</div>
                <button onClick={openAdd} className="px-6 py-3 rounded-xl bg-[#007aff] hover:bg-[#0062cc] text-white font-bold text-[14px] shadow-md hover:shadow-lg transition-all flex items-center gap-2">
                  <Plus size={18} /> New Transaction
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-10">
                {grouped.map(([date, evs]) => {
                  const d = new Date(date);
                  const dayLabel = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
                  const dayIn = evs.filter(e => e.type === 'income').reduce((s, e) => s + e.amount, 0);
                  const dayOut = evs.filter(e => e.type === 'expense').reduce((s, e) => s + e.amount, 0);
                  const dayNet = dayIn - dayOut;
                  const urgent = evs.some(e => isUrgent(e.expectedDate) && !e.isCompleted);
                  const overdue = evs.some(e => isOverdue(e.expectedDate) && !e.isCompleted);

                  return (
                    <div key={date}>
                      <div className="flex items-center justify-between mb-4 pb-2 border-b-2 border-[var(--sidebar-hover)]">
                        <div className="flex items-center gap-3">
                          <div className={`w-2.5 h-2.5 rounded-full ${overdue ? 'bg-[#ff3b30]' : urgent ? 'bg-[#ff9500]' : 'bg-[var(--border-color)]'}`} />
                          <span className={`font-bold text-[14px] ${overdue ? 'text-[#ff3b30]' : 'text-[var(--text-primary)]'}`}>{dayLabel}</span>
                          {overdue && <span className="text-[10px] font-bold text-[#ff3b30] bg-red-500/10 px-2.5 py-0.5 rounded-full">OVERDUE</span>}
                          {urgent && !overdue && <span className="text-[10px] font-bold text-[#ff9500] bg-orange-500/10 px-2.5 py-0.5 rounded-full">URGENT</span>}
                        </div>
                        <div className="flex items-center gap-4 bg-[var(--sidebar-hover)] px-3 py-1.5 rounded-xl text-[12px] shadow-inner font-bold">
                          {dayIn > 0 && <span className="text-[#34c759]">+{formatMoney(dayIn)}</span>}
                          {dayOut > 0 && <span className="text-[#ff3b30]">-{formatMoney(dayOut)}</span>}
                          <span className="text-[var(--text-tertiary)] mx-1">|</span>
                          <span className={dayNet >= 0 ? 'text-[#34c759]' : 'text-[#ff3b30]'}>{dayNet >= 0 ? '+' : ''}{formatMoney(dayNet)}</span>
                        </div>
                      </div>
                      <div className="flex flex-col gap-3">
                        {evs.map(ev => (
                          <FlowCard key={ev.id} ev={ev} jars={jars}
                            onEdit={() => openEdit(ev)}
                            onDelete={() => handleDelete(ev.id)}
                            onToggleComplete={() => handleToggleComplete(ev)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Forecast, Jars, Actions */}
          <div className="flex flex-col gap-6 order-3 xl:order-3">
            {/* Quick Actions Panel */}
             <div className="bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl p-5 shadow-sm">
                <div className="font-bold text-[15px] mb-4 flex items-center gap-2">
                  <div className="w-7 h-7 bg-orange-500/10 text-[#ff9500] flex items-center justify-center rounded-lg"><Zap size={14} /></div>
                  Quick Actions
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: 'Income', type: 'income' as const, icon: <ArrowUpRight size={14} />, color: '#34c759', bg: 'bg-green-500/10' },
                    { label: 'Expense', type: 'expense' as const, icon: <ArrowDownLeft size={14} />, color: '#ff3b30', bg: 'bg-red-500/10' },
                  ].map(q => (
                    <button key={q.label} onClick={() => {
                      setFormInit({ ...EMPTY_FORM, type: q.type, color: q.color, expectedDate: new Date().toISOString().slice(0, 10) });
                      setEditingEvent(null);
                      setShowModal(true);
                    }} className="flex flex-col items-center gap-2 p-3 rounded-xl border border-[var(--border-color)] hover:border-transparent hover:shadow-md hover:-translate-y-0.5 transition-all bg-[var(--sidebar-hover)]">
                       <div className={`w-8 h-8 rounded-full ${q.bg} flex items-center justify-center`} style={{ color: q.color }}>{q.icon}</div>
                       <span className="text-[12px] font-bold text-[var(--text-primary)]">{q.label}</span>
                    </button>
                  ))}
                </div>
            </div>

            {/* Forecast Panel & Running Balance */}
            <div className="shadow-sm">
              <CashFlowBar events={allVirtual} jarBalance={summary?.jarBalance ?? 0} />
            </div>

            {/* Jar Distribution */}
            <div className="shadow-sm">
              <JarHealthPanel jars={jars} monthlyIncome={summary?.monthlyIncome ?? 0} />
            </div>

            {/* Ad for dashboard */}
            <a href="/finance" className="block outline-none hover:opacity-90 transition-opacity mt-4 mb-16">
              <div className="bg-[#00c7be]/10 border border-[#34c759]/30 rounded-2xl p-5 shadow-sm">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-[#00c7be] flex items-center justify-center shadow-md">
                    <Wallet size={20} color="#fff" />
                  </div>
                  <div className="flex-1">
                    <div className="font-bold text-[14px]">Full Finance Overview</div>
                    <div className="text-[12px] text-[var(--text-secondary)] font-medium mt-0.5">7 Jars · Debts · Complete Assets</div>
                  </div>
                  <div className="w-8 h-8 rounded-full bg-white/50 dark:bg-black/20 flex items-center justify-center">
                    <ChevronRight size={16} />
                  </div>
                </div>
              </div>
            </a>
          </div>

        </div>
      </div>

      {/* Modals & Agents */}
      {showModal && (
        <Modal title={editingEvent ? 'Edit Transaction' : 'Record Transaction'} onClose={() => setShowModal(false)}>
          <EventForm init={formInit} jars={jars} onSave={handleSave} onClose={() => setShowModal(false)} saving={saving} />
        </Modal>
      )}

    </div>
    </FinanceMoneyFormatProvider>
  );
}
