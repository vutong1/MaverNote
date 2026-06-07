'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  Wallet, Plus, X, Pencil, Trash2, ChevronLeft, ChevronRight,
  TrendingUp, TrendingDown,
  Zap, Banknote, ArrowUpRight, ArrowDownLeft,
  CreditCard, Building2, Home, Car, Coins, Diamond,
  Users, FileText, DollarSign, BarChart2, Target,
  PiggyBank, AlertTriangle, CheckCircle2, Calendar,
  LayoutGrid, BookOpen, PartyPopper, Rocket, Heart, LineChart,
  Handshake, BarChart3, Wheat, GraduationCap, Plane, Palmtree, Flag,
  Sparkles, Gem, Sprout, Shield, Globe, Activity,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  FinanceMoneyFormatProvider,
  useFinanceMoneyFormat,
  formatFinanceMoney,
  FINANCE_DISPLAY_CURRENCIES,
  normalizeFinanceCurrencyCode,
} from '@/lib/finance-money-format';

// ── Types ────────────────────────────────────────────────────────────────────

interface Jar {
  id: string;
  name: string;
  emoji: string;
  percentage: number;
  color: string;
  description: string;
  balance: number;
  isDefault: boolean;
}

interface Transaction {
  id: string;
  jarId: string;
  type: 'income' | 'expense';
  amount: number;
  description: string;
  date: string;
  category: string;
}

interface Debt {
  id: string;
  name: string;
  creditor: string;
  totalAmount: number;
  remainingAmount: number;
  interestRate: number;
  minimumPayment: number;
  dueDate: string;
  type: 'credit_card' | 'loan' | 'mortgage' | 'personal' | 'other';
  emoji: string;
  status: 'active' | 'paid_off';
  createdAt: string;
}

interface Asset {
  id: string;
  name: string;
  type: 'cash' | 'investment' | 'real_estate' | 'vehicle' | 'crypto' | 'other';
  currentValue: number;
  purchaseValue?: number;
  purchaseDate?: string;
  emoji: string;
  description?: string;
  createdAt: string;
}

interface FinancialGoal {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string;
  emoji: string;
  color: string;
  description?: string;
  createdAt: string;
  status: 'active' | 'completed' | 'paused';
}

type Tab = 'jars' | 'transactions' | 'debts' | 'assets' | 'goals' | 'overview';

// ── Default jars ───────────────────────────────────────────────────────────────

const DEFAULT_JARS: Jar[] = [
  { id: 'necessities', name: 'Necessities', emoji: 'icon:Home', percentage: 55, color: '#007aff', description: 'Essential living expenses: rent, food, utilities, transport', balance: 0, isDefault: true },
  { id: 'long_term', name: 'Long-term Savings', emoji: 'icon:PiggyBank', percentage: 10, color: '#34c759', description: 'Savings for future financial freedom & big purchases', balance: 0, isDefault: true },
  { id: 'education', name: 'Education', emoji: 'icon:BookOpen', percentage: 10, color: '#5856d6', description: 'Learning, courses, books, personal development', balance: 0, isDefault: true },
  { id: 'play', name: 'Play', emoji: 'icon:PartyPopper', percentage: 10, color: '#ff9500', description: 'Entertainment, hobbies, fun experiences', balance: 0, isDefault: true },
  { id: 'financial_freedom', name: 'Financial Freedom', emoji: 'icon:Rocket', percentage: 10, color: '#ff2d55', description: 'Investments that generate passive income', balance: 0, isDefault: true },
  { id: 'give', name: 'Give', emoji: 'icon:Heart', percentage: 5, color: '#af52de', description: 'Charity, gifts, helping others', balance: 0, isDefault: true },
];

const JAR_COLORS = ['#007aff', '#34c759', '#ff9500', '#ff2d55', '#af52de', '#5856d6', '#00c7be', '#5ac8fa', '#ff6b35'];

const DEBT_TYPES: Record<Debt['type'], { label: string; icon: React.ReactNode }> = {
  credit_card: { label: 'Credit Card', icon: <CreditCard size={14} /> },
  loan: { label: 'Bank Loan', icon: <Building2 size={14} /> },
  mortgage: { label: 'Mortgage', icon: <Home size={14} /> },
  personal: { label: 'Personal Debt', icon: <Users size={14} /> },
  other: { label: 'Other', icon: <FileText size={14} /> },
};

const ASSET_TYPES: Record<Asset['type'], { label: string; icon: React.ReactNode; color: string }> = {
  cash: { label: 'Cash & Savings', icon: <DollarSign size={14} />, color: '#34c759' },
  investment: { label: 'Investments', icon: <TrendingUp size={14} />, color: '#007aff' },
  real_estate: { label: 'Real Estate', icon: <Home size={14} />, color: '#ff9500' },
  vehicle: { label: 'Vehicle', icon: <Car size={14} />, color: '#5856d6' },
  crypto: { label: 'Cryptocurrency', icon: <Coins size={14} />, color: '#ff6b35' },
  other: { label: 'Other', icon: <Diamond size={14} />, color: '#af52de' },
};

/** Stored in `emoji` field: `icon:IconName` or legacy single-character emoji */
const FINANCE_ICONS = {
  LayoutGrid, PiggyBank, Rocket, PartyPopper, BookOpen, Heart, Home, Gem, Sparkles, Target, LineChart,
  CreditCard, Shield, Sprout, Banknote, Building2, Car, Users, FileText, Handshake, BarChart3, Wheat,
  GraduationCap, Plane, Palmtree, Flag, Globe, Diamond, Zap, TrendingUp, Coins,
} as const satisfies Record<string, LucideIcon>;

type FinanceIconKey = keyof typeof FINANCE_ICONS;

const LEGACY_EMOJI_TO_KEY: Record<string, FinanceIconKey> = {
  '🏺': 'LayoutGrid', '🏠': 'Home', '💰': 'PiggyBank', '📚': 'BookOpen', '🎉': 'PartyPopper', '🚀': 'Rocket',
  '❤️': 'Heart', '💎': 'Gem', '✨': 'Sparkles', '🌟': 'Sparkles', '🎯': 'Target', '📈': 'LineChart', '💳': 'CreditCard',
  '🛡️': 'Shield', '🌱': 'Sprout', '🏦': 'Building2', '🚗': 'Car', '👥': 'Users', '📄': 'FileText', '📋': 'FileText',
  '🤝': 'Handshake', '📊': 'BarChart3', '🌾': 'Wheat', '🎓': 'GraduationCap', '✈️': 'Plane', '🏝️': 'Palmtree',
  '🏖️': 'Palmtree', '🏁': 'Flag', '🌍': 'Globe', '🌏': 'Globe', '💵': 'Banknote', '💸': 'Banknote', '🪙': 'Coins',
  '💍': 'Gem', '🎪': 'PartyPopper',
};

function FinanceGlyph({ value, color = 'currentColor', size = 20 }: { value: string; color?: string; size?: number }) {
  const props = { size, color, strokeWidth: 2 as const };
  if (!value) return <LayoutGrid {...props} />;
  if (value.startsWith('icon:')) {
    const key = value.slice(5) as FinanceIconKey;
    const Icon = FINANCE_ICONS[key];
    if (Icon) return <Icon {...props} />;
  }
  const mapped = LEGACY_EMOJI_TO_KEY[value];
  if (mapped) {
    const Icon = FINANCE_ICONS[mapped];
    if (Icon) return <Icon {...props} />;
  }
  return <span style={{ fontSize: size * 0.85, lineHeight: 1 }} aria-hidden>{value}</span>;
}

function storedIconKey(value: string): FinanceIconKey | null {
  if (!value) return null;
  if (value.startsWith('icon:')) {
    const k = value.slice(5) as FinanceIconKey;
    return k in FINANCE_ICONS ? k : null;
  }
  return LEGACY_EMOJI_TO_KEY[value] ?? null;
}

const JAR_ICON_PICK: FinanceIconKey[] = [
  'LayoutGrid', 'PiggyBank', 'Rocket', 'PartyPopper', 'BookOpen', 'Heart', 'Home', 'Gem', 'Sparkles', 'Target',
  'LineChart', 'CreditCard', 'Shield', 'Sprout',
];
const DEBT_ICON_PICK: FinanceIconKey[] = [
  'CreditCard', 'Building2', 'Home', 'Car', 'Users', 'FileText', 'Handshake', 'BarChart3', 'Target', 'Zap',
];
const ASSET_ICON_PICK: FinanceIconKey[] = [
  'Banknote', 'TrendingUp', 'Home', 'Car', 'Coins', 'Diamond', 'Globe', 'Shield', 'Sparkles', 'Sprout',
];
const GOAL_ICON_PICK: FinanceIconKey[] = [
  'Target', 'Home', 'Plane', 'GraduationCap', 'Heart', 'Flag', 'Rocket', 'Gem', 'Palmtree', 'Sparkles',
];

// ── API helpers ───────────────────────────────────────────────────────────────

const FIN_BASE = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';

async function ffetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${FIN_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...opts,
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({})) as { error?: string };
    if (res.status === 401 && typeof window !== 'undefined') { window.location.href = '/login'; }
    throw new Error(j.error || `API error ${res.status}`);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) return undefined as unknown as T;
  return res.json();
}

function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

// ── Styles ────────────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 10, border: '1.5px solid var(--input-border)',
  background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14,
  outline: 'none', boxSizing: 'border-box',
};

// ── Modal ─────────────────────────────────────────────────────────────────────

function Modal({ title, onClose, children, size = 'md' }: { title: string; onClose: () => void; children: React.ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  const maxW = size === 'lg' ? 640 : size === 'sm' ? 380 : 480;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--modal-overlay)', backdropFilter: 'blur(10px) saturate(140%)', WebkitBackdropFilter: 'blur(10px) saturate(140%)', padding: 16 }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: 'linear-gradient(145deg, color-mix(in srgb, var(--card-bg-solid) 82%, transparent), color-mix(in srgb, var(--surface-elevated) 58%, transparent))', borderRadius: 20, width: '92%', maxWidth: maxW, maxHeight: '88vh', overflow: 'auto', padding: 24, border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.18))', boxShadow: '0 30px 80px -44px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.18)', backdropFilter: 'saturate(200%) blur(30px)', WebkitBackdropFilter: 'saturate(200%) blur(30px)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{title}</h3>
          <button onClick={onClose} style={{ background: 'var(--sidebar-hover)', border: 'none', borderRadius: 8, width: 28, height: 28, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function FF({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</label>
      {children}
    </div>
  );
}

// ── Jar Donut Chart ───────────────────────────────────────────────────────────

function JarDonut({ jars, size = 160 }: { jars: Jar[]; size?: number }) {
  const total = jars.reduce((s, j) => s + j.percentage, 0);
  const cx = size / 2, cy = size / 2, r = size / 2 - 14, strokeW = 22;
  let cum = 0;
  const slices = jars.map(j => {
    const frac = j.percentage / Math.max(total, 1);
    const start = cum;
    cum += frac;
    return { jar: j, start, frac };
  });

  function polarToXY(frac: number) {
    const angle = frac * 2 * Math.PI - Math.PI / 2;
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  }

  function arcPath(startFrac: number, endFrac: number) {
    const s = polarToXY(startFrac), e = polarToXY(endFrac);
    const large = (endFrac - startFrac) > 0.5 ? 1 : 0;
    return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y}`;
  }

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--border-color)" strokeWidth={strokeW} />
      {slices.map(({ jar, start, frac }) => frac > 0 && (
        <path key={jar.id} d={arcPath(start, start + frac)} fill="none" stroke={jar.color} strokeWidth={strokeW} strokeLinecap="round"
          style={{ transition: 'all 0.4s ease' }} />
      ))}
      <text x={cx} y={cy - 6} textAnchor="middle" fontSize={11} fill="var(--text-secondary)" fontWeight="500">Total</text>
      <text x={cx} y={cy + 10} textAnchor="middle" fontSize={13} fill="var(--text-primary)" fontWeight="700">{total}%</text>
    </svg>
  );
}

// ── Jar Card ──────────────────────────────────────────────────────────────────

function JarCard({ jar, monthlyIncome, onEdit, onDelete, onAddFunds }: {
  jar: Jar; monthlyIncome: number;
  onEdit: () => void; onDelete: () => void; onAddFunds: (amount: number) => void;
}) {
  const fmt = useFinanceMoneyFormat();
  const allocated = (jar.percentage / 100) * monthlyIncome;
  const pct = jar.balance > 0 && allocated > 0 ? Math.min(100, (jar.balance / allocated) * 100) : 0;
  return (
    <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 18, padding: '18px 18px 16px', position: 'relative', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: jar.color, borderRadius: '18px 18px 0 0' }} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ width: 42, height: 42, borderRadius: 13, background: `${jar.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FinanceGlyph value={jar.emoji} color={jar.color} size={22} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', marginBottom: 2 }}>{jar.name}</div>
            <div style={{ fontSize: 12, color: jar.color, fontWeight: 600 }}>{jar.percentage}% · {fmt(allocated)}/mo</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
          {!jar.isDefault && <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>}
        </div>
      </div>

      <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 14px', lineHeight: 1.5 }}>{jar.description}</p>

      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Balance</span>
          <span style={{ fontSize: 14, fontWeight: 800, color: jar.color }}>{fmt(jar.balance)}</span>
        </div>
        <div style={{ height: 6, background: 'var(--border-color)', borderRadius: 999, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${pct}%`, background: jar.color, borderRadius: 999, transition: 'width 0.4s ease' }} />
        </div>
        {allocated > 0 && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>{Math.round(pct)}% of monthly allocation</div>}
      </div>
    </div>
  );
}

// ── Debt Card ─────────────────────────────────────────────────────────────────

function DebtCard({ debt, onEdit, onDelete, onPayment }: { debt: Debt; onEdit: () => void; onDelete: () => void; onPayment: (amount: number) => void }) {
  const fmt = useFinanceMoneyFormat();
  const pct = debt.totalAmount > 0 ? Math.round(((debt.totalAmount - debt.remainingAmount) / debt.totalAmount) * 100) : 0;
  const type = DEBT_TYPES[debt.type];
  const [showPay, setShowPay] = useState(false);
  const [payAmt, setPayAmt] = useState('');

  return (
    <div style={{ background: 'var(--card-bg)', border: `1px solid ${debt.status === 'paid_off' ? '#34c75940' : 'var(--border-color)'}`, borderRadius: 16, padding: 16, opacity: debt.status === 'paid_off' ? 0.7 : 1 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 12 }}>
        <div style={{ width: 40, height: 40, borderRadius: 12, background: debt.status === 'paid_off' ? '#34c75920' : '#ff3b3020', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <FinanceGlyph value={debt.emoji} color={debt.status === 'paid_off' ? '#34c759' : '#ff3b30'} size={20} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 }}>
            <span style={{ fontWeight: 700, fontSize: 14 }}>{debt.name}</span>
            {debt.status === 'paid_off' && <span style={{ fontSize: 11, color: '#34c759', background: '#34c75918', borderRadius: 20, padding: '1px 8px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3 }}><CheckCircle2 size={10} /> Paid Off</span>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{type.icon} {type.label} · {debt.creditor}</div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: debt.status === 'paid_off' ? '#34c759' : '#ff3b30' }}>{fmt(debt.remainingAmount)}</div>
          <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>of {fmt(debt.totalAmount)}</div>
        </div>
      </div>

      <div style={{ marginBottom: 10 }}>
        <div style={{ height: 6, background: 'var(--border-color)', borderRadius: 999, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${pct}%`, background: debt.status === 'paid_off' ? '#34c759' : '#ff3b30', borderRadius: 999, transition: 'width 0.4s' }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{pct}% paid off</span>
          {debt.interestRate > 0 && <span style={{ fontSize: 11, color: '#ff9500' }}>{debt.interestRate}% APR</span>}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {debt.minimumPayment > 0 && <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Min: {fmt(debt.minimumPayment)}/mo</span>}
        {debt.dueDate && <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Due: {new Date(debt.dueDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {debt.status !== 'paid_off' && (
            <button onClick={() => setShowPay(!showPay)} style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: 'none', background: '#34c75920', color: '#34c759', cursor: 'pointer' }}>Make Payment</button>
          )}
          <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
          <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
        </div>
      </div>

      {showPay && (
        <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
          <input type="number" style={{ ...inputStyle, flex: 1 }} value={payAmt} onChange={e => setPayAmt(e.target.value)} placeholder="Payment amount" min="0" />
          <button onClick={() => { const a = parseFloat(payAmt); if (a > 0) { onPayment(a); setPayAmt(''); setShowPay(false); } }}
            style={{ padding: '9px 14px', borderRadius: 10, border: 'none', background: '#34c759', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Pay</button>
          <button onClick={() => setShowPay(false)} style={{ padding: '9px 14px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        </div>
      )}
    </div>
  );
}

// ── Asset Card ────────────────────────────────────────────────────────────────

function AssetCard({ asset, onEdit, onDelete }: { asset: Asset; onEdit: () => void; onDelete: () => void }) {
  const fmt = useFinanceMoneyFormat();
  const type = ASSET_TYPES[asset.type];
  const gain = asset.purchaseValue ? asset.currentValue - asset.purchaseValue : null;
  const gainPct = gain !== null && asset.purchaseValue ? (gain / asset.purchaseValue) * 100 : null;
  return (
    <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div style={{ width: 42, height: 42, borderRadius: 13, background: `${type.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <FinanceGlyph value={asset.emoji} color={type.color} size={22} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>{asset.name}</div>
          <div style={{ fontSize: 12, color: type.color }}>{type.icon} {type.label}</div>
          {asset.description && <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{asset.description}</div>}
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: type.color }}>{fmt(asset.currentValue)}</div>
          {gain !== null && gainPct !== null && (
            <div style={{ fontSize: 12, color: gain >= 0 ? '#34c759' : '#ff3b30', display: 'flex', alignItems: 'center', gap: 3, justifyContent: 'flex-end' }}>
              {gain >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
              {gain >= 0 ? '+' : ''}{fmt(gain)} ({gainPct.toFixed(1)}%)
            </div>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, marginTop: 10 }}>
        <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
        <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
      </div>
    </div>
  );
}

// ── Goal Progress Card ────────────────────────────────────────────────────────

function GoalCard({ goal, onEdit, onDelete, onAddFunds }: { goal: FinancialGoal; onEdit: () => void; onDelete: () => void; onAddFunds: (a: number) => void }) {
  const fmt = useFinanceMoneyFormat();
  const pct = goal.targetAmount > 0 ? Math.min(100, (goal.currentAmount / goal.targetAmount) * 100) : 0;
  const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
  const [showAdd, setShowAdd] = useState(false);
  const [addAmt, setAddAmt] = useState('');
  return (
    <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: 18 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 14 }}>
        <div style={{ width: 44, height: 44, borderRadius: 14, background: `${goal.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <FinanceGlyph value={goal.emoji} color={goal.color} size={24} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>{goal.name}</div>
          {goal.description && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{goal.description}</div>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: goal.color }}>{fmt(goal.currentAmount)}</div>
          <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>of {fmt(goal.targetAmount)}</div>
        </div>
      </div>

      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{fmt(remaining)} remaining</span>
          <span style={{ fontSize: 13, fontWeight: 800, color: goal.color }}>{pct.toFixed(0)}%</span>
        </div>
        <div style={{ height: 8, background: 'var(--border-color)', borderRadius: 999, overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${pct}%`, background: goal.color, borderRadius: 999, transition: 'width 0.5s ease' }} />
        </div>
        {goal.targetDate && <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 3 }}><Calendar size={11} /> Target: {new Date(goal.targetDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</div>}
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={() => setShowAdd(!showAdd)} style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 8, border: 'none', background: `${goal.color}20`, color: goal.color, cursor: 'pointer' }}>+ Add Funds</button>
        <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginLeft: 'auto' }}><Pencil size={13} /></button>
        <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
      </div>

      {showAdd && (
        <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
          <input type="number" style={{ ...inputStyle, flex: 1 }} value={addAmt} onChange={e => setAddAmt(e.target.value)} placeholder="Amount to add" min="0" />
          <button onClick={() => { const a = parseFloat(addAmt); if (a > 0) { onAddFunds(a); setAddAmt(''); setShowAdd(false); } }}
            style={{ padding: '9px 14px', borderRadius: 10, border: 'none', background: goal.color, color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Add</button>
          <button onClick={() => setShowAdd(false)} style={{ padding: '9px 10px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function FinancePage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace } = useWorkspace();

  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [jars, setJars] = useState<Jar[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [goals, setGoals] = useState<FinancialGoal[]>([]);
  const [monthlyIncome, setMonthlyIncome] = useState(0);
  const [displayCurrency, setDisplayCurrency] = useState('USD');
  const [loading, setLoading] = useState(true);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickAddType, setQuickAddType] = useState<'income' | 'expense'>('expense');

  // Modal states
  const [modal, setModal] = useState<string | null>(null);
  const [editingJar, setEditingJar] = useState<Jar | null>(null);
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [editingGoal, setEditingGoal] = useState<FinancialGoal | null>(null);

  // Income modal
  const [incomeInput, setIncomeInput] = useState('');
  const [incomeDistributionDate, setIncomeDistributionDate] = useState('');
  const [showIncomeModal, setShowIncomeModal] = useState(false);

  useEffect(() => {
    if (showIncomeModal) setIncomeDistributionDate(new Date().toISOString().slice(0, 10));
  }, [showIncomeModal]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [j, tx, d, a, g, s] = await Promise.all([
        ffetch<Jar[]>('/finance/jars'),
        ffetch<Transaction[]>('/finance/transactions'),
        ffetch<Debt[]>('/finance/debts'),
        ffetch<Asset[]>('/finance/assets'),
        ffetch<FinancialGoal[]>('/finance/goals'),
        ffetch<{ monthlyIncome: number; displayCurrency?: string }>('/finance/settings'),
      ]);
      setJars(j);
      setTransactions(tx);
      setDebts(d);
      setAssets(a);
      setGoals(g);
      setMonthlyIncome(s.monthlyIncome);
      setDisplayCurrency(normalizeFinanceCurrencyCode(s.displayCurrency));
    } catch (e) { /* handled */ }
    finally { setLoading(false); }
  };

  useEffect(() => {
    if (!user) return;
    loadAll();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  const formatMoney = useCallback((n: number) => formatFinanceMoney(n, displayCurrency), [displayCurrency]);

  if (authLoading) return null;
  if (!user) { router.push('/login'); return null; }

  if (loading) return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, background: 'var(--background)', color: 'var(--text-secondary)' }}>
      <div style={{ width: 52, height: 52, borderRadius: 16, background: '#00c7be18', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Wallet size={24} style={{ color: '#00c7be', animation: 'pulse 1.5s ease-in-out infinite' }} />
      </div>
      <div style={{ fontSize: 14, fontWeight: 500 }}>Loading finance data…</div>
    </div>
  );

  const saveDisplayCurrency = async (code: string) => {
    const next = normalizeFinanceCurrencyCode(code);
    setDisplayCurrency(next);
    try {
      const s = await ffetch<{ monthlyIncome: number; displayCurrency: string }>('/finance/settings', {
        method: 'PUT',
        body: JSON.stringify({ displayCurrency: next }),
      });
      setMonthlyIncome(s.monthlyIncome);
      setDisplayCurrency(normalizeFinanceCurrencyCode(s.displayCurrency));
    } catch {
      loadAll();
    }
  };

  // ── Computed values
  const totalJarBalance = jars.reduce((s, j) => s + j.balance, 0);
  const totalDebt = debts.filter(d => d.status === 'active').reduce((s, d) => s + d.remainingAmount, 0);
  const totalAssets = assets.reduce((s, a) => s + a.currentValue, 0);
  const netWorth = totalAssets - totalDebt;
  const totalGoalTarget = goals.reduce((s, g) => s + g.targetAmount, 0);
  const totalGoalSaved = goals.reduce((s, g) => s + g.currentAmount, 0);
  const jarPctTotal = jars.reduce((s, j) => s + j.percentage, 0);

  // ── Distribute income across jars via API
  const distributeIncome = async (amount: number, distributionDate?: string) => {
    try {
      const body: { amount: number; date?: string } = { amount };
      if (distributionDate && /^\d{4}-\d{2}-\d{2}$/.test(distributionDate)) body.date = distributionDate;
      const updatedJars = await ffetch<Jar[]>('/finance/jars/distribute', { method: 'POST', body: JSON.stringify(body) });
      setJars(updatedJars);
      const fresh = await ffetch<Transaction[]>('/finance/transactions');
      setTransactions(fresh);
    } catch {}
  };

  const TABS = [
    { id: 'overview' as Tab, label: 'Overview', icon: <BarChart2 size={14} /> },
    { id: 'jars' as Tab, label: '7 Jars', icon: <PiggyBank size={14} /> },
    { id: 'transactions' as Tab, label: 'Transactions', icon: <FileText size={14} /> },
    { id: 'debts' as Tab, label: 'Debts', icon: <CreditCard size={14} /> },
    { id: 'assets' as Tab, label: 'Assets', icon: <TrendingUp size={14} /> },
    { id: 'goals' as Tab, label: 'Goals', icon: <Target size={14} /> },
  ];

  return (
    <FinanceMoneyFormatProvider currencyCode={displayCurrency}>
    <div style={{ minHeight: '100vh', background: 'var(--background)', color: 'var(--text-primary)' }}>
      {/* Header */}
      <div style={{ position: 'sticky', top: 0, zIndex: 50, background: 'color-mix(in srgb, var(--header-bg) 95%, transparent)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)', borderBottom: '1px solid var(--border-color)', padding: '0 20px' }}>
        <div style={{ maxWidth: 1600, margin: '0 auto', height: 56, display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            onClick={() => router.push(getWorkspaceUrl(currentWorkspace) || '/workspaces')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 10, fontSize: 13, flexShrink: 0 }}
          >
            <ChevronLeft size={16} /> Home
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: '#00c7be', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Wallet size={16} color="#fff" />
            </div>
            <h1 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Finance</h1>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', flexShrink: 0 }}>
              <Coins size={14} aria-hidden />
              <span className="hidden sm:inline">Currency</span>
              <select
                value={displayCurrency}
                onChange={e => { void saveDisplayCurrency(e.target.value); }}
                style={{
                  padding: '6px 10px',
                  borderRadius: 10,
                  border: '1.5px solid var(--border-color)',
                  background: 'var(--card-bg)',
                  color: 'var(--text-primary)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  maxWidth: 120,
                }}
                title="Display currency (saved per account)"
              >
                {FINANCE_DISPLAY_CURRENCIES.map(c => (
                  <option key={c.code} value={c.code}>{c.short}</option>
                ))}
              </select>
            </label>
            <button onClick={() => router.push('/finance/money-flow')}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, border: '1.5px solid rgba(0,122,255,0.35)', background: 'rgba(0,122,255,0.08)', color: '#007aff', fontWeight: 600, fontSize: 12, cursor: 'pointer', flexShrink: 0 }}>
              <Activity size={14} /> <span className="hidden sm:inline">Money Flow</span>
            </button>
            <button onClick={() => setShowIncomeModal(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, border: 'none', background: '#34c759', color: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer', flexShrink: 0 }}>
              <Banknote size={14} /> <span className="hidden sm:inline">{monthlyIncome > 0 ? `${formatMoney(monthlyIncome)}/mo` : 'Set Income'}</span>
            </button>
          </div>
        </div>
      </div>

      <div onClick={() => showQuickAdd && setShowQuickAdd(false)} style={{ maxWidth: 1600, margin: '0 auto', padding: '20px 20px 100px' }}>
        {/* Top KPI Bar */}
        <div className="fin-kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 20 }}>
          <style>{`@media(min-width:1024px){.fin-kpi-grid{grid-template-columns:repeat(6,1fr) !important}}`}</style>
          {([
            { label: 'Net Worth', value: formatMoney(netWorth), sub: 'Assets − Debts', color: netWorth >= 0 ? '#34c759' : '#ff3b30', icon: <Building2 size={20} /> },
            { label: 'Monthly Income', value: formatMoney(monthlyIncome), sub: 'per month', color: '#00c7be', icon: <DollarSign size={20} /> },
            { label: 'Total Assets', value: formatMoney(totalAssets), sub: `${assets.length} items`, color: '#007aff', icon: <TrendingUp size={20} /> },
            { label: 'Total Debt', value: formatMoney(totalDebt), sub: `${debts.filter(d => d.status === 'active').length} active`, color: totalDebt > 0 ? '#ff3b30' : '#34c759', icon: <CreditCard size={20} /> },
            { label: 'Jar Balance', value: formatMoney(totalJarBalance), sub: `across ${jars.length} jars`, color: '#af52de', icon: <PiggyBank size={20} /> },
            { label: 'Goal Progress', value: totalGoalTarget > 0 ? `${Math.round((totalGoalSaved / totalGoalTarget) * 100)}%` : '—', sub: `${formatMoney(totalGoalSaved)} saved`, color: '#ff9500', icon: <Target size={20} /> },
          ] as const).map(k => (
            <div key={k.label} style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 14, padding: '14px 16px' }}>
              <div style={{ marginBottom: 6, color: k.color }}>{k.icon}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: k.color, letterSpacing: '-0.02em' }}>{k.value}</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', marginTop: 2 }}>{k.label}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 1 }}>{k.sub}</div>
            </div>
          ))}
        </div>

        {/* Tabs — always visible */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 20, overflowX: 'auto', paddingBottom: 4 }}>
          {TABS.map(t => (
            <button key={t.id} onClick={() => setActiveTab(t.id)}
              style={{ padding: '8px 14px', borderRadius: 10, cursor: 'pointer', fontWeight: 600, fontSize: 12, whiteSpace: 'nowrap',
                background: activeTab === t.id ? 'var(--primary)' : 'var(--card-bg)',
                color: activeTab === t.id ? '#fff' : 'var(--text-secondary)',
                border: activeTab === t.id ? 'none' : '1px solid var(--border-color)',
                transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: 6,
              }}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>

        {/* ── OVERVIEW TAB ───────────────────────────────────────────────────── */}
        {activeTab === 'overview' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 20 }}>
            {/* Jar allocation donut */}
            <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 18, padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><PiggyBank size={16} /> Jar Allocation</h3>
              <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
                <JarDonut jars={jars} size={140} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {jars.map(j => (
                    <div key={j.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <div style={{ width: 10, height: 10, borderRadius: 3, background: j.color, flexShrink: 0 }} />
                      <span style={{ fontSize: 12, flex: 1, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                        <FinanceGlyph value={j.emoji} color={j.color} size={14} /> {j.name}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: j.color }}>{j.percentage}%</span>
                    </div>
                  ))}
                  {jarPctTotal !== 100 && <div style={{ fontSize: 11, color: '#ff9500', marginTop: 6, display: 'flex', alignItems: 'center', gap: 4 }}><AlertTriangle size={11} /> Total: {jarPctTotal}% (should be 100%)</div>}
                </div>
              </div>
            </div>

            {/* Net worth breakdown */}
            <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 18, padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><DollarSign size={16} /> Net Worth Breakdown</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ padding: '12px 14px', borderRadius: 12, background: '#007aff18', border: '1.5px solid #007aff30' }}>
                  <div style={{ fontSize: 11, color: '#007aff', fontWeight: 600, marginBottom: 2 }}>TOTAL ASSETS</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#007aff' }}>{formatMoney(totalAssets)}</div>
                </div>
                <div style={{ padding: '12px 14px', borderRadius: 12, background: '#ff3b3018', border: '1.5px solid #ff3b3030' }}>
                  <div style={{ fontSize: 11, color: '#ff3b30', fontWeight: 600, marginBottom: 2 }}>TOTAL DEBT</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#ff3b30' }}>−{formatMoney(totalDebt)}</div>
                </div>
                <div style={{ padding: '14px', borderRadius: 12, background: netWorth >= 0 ? '#34c75918' : '#ff3b3018', border: `1.5px solid ${netWorth >= 0 ? '#34c75930' : '#ff3b3030'}` }}>
                  <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 2, color: netWorth >= 0 ? '#34c759' : '#ff3b30' }}>NET WORTH</div>
                  <div style={{ fontSize: 24, fontWeight: 900, color: netWorth >= 0 ? '#34c759' : '#ff3b30', letterSpacing: '-0.02em' }}>{formatMoney(netWorth)}</div>
                </div>
              </div>
            </div>

            {/* Goals overview */}
            <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 18, padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><Target size={16} /> Financial Goals</h3>
              {goals.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-secondary)', fontSize: 13 }}>
                  No goals set yet.<br />
                  <button type="button" onClick={() => { setActiveTab('goals'); setModal('add_goal'); }} style={{ marginTop: 8, fontSize: 13, color: 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Set your first goal <ChevronRight size={14} />
                  </button>
                </div>
              ) : (
                goals.slice(0, 4).map(g => {
                  const p = g.targetAmount > 0 ? Math.min(100, (g.currentAmount / g.targetAmount) * 100) : 0;
                  return (
                    <div key={g.id} style={{ marginBottom: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, alignItems: 'center' }}>
                        <span style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <FinanceGlyph value={g.emoji} color={g.color} size={16} /> {g.name}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 700, color: g.color }}>{p.toFixed(0)}%</span>
                      </div>
                      <div style={{ height: 5, background: 'var(--border-color)', borderRadius: 999, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${p}%`, background: g.color, borderRadius: 999, transition: 'width 0.4s' }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Recent transactions */}
            <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 18, padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}><FileText size={16} /> Recent Transactions</h3>
              {transactions.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-secondary)', fontSize: 13 }}>No transactions yet.</div>
              ) : (
                transactions.slice(0, 6).map(tx => {
                  const jar = jars.find(j => j.id === tx.jarId);
                  return (
                    <div key={tx.id} style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--border-color)', marginBottom: 10 }}>
                      <div style={{ width: 32, height: 32, borderRadius: 10, background: tx.type === 'income' ? '#34c75918' : '#ff3b3018', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {tx.type === 'income' ? <ArrowDownLeft size={14} style={{ color: '#34c759' }} /> : <ArrowUpRight size={14} style={{ color: '#ff3b30' }} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tx.description}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          {jar ? <><FinanceGlyph value={jar.emoji} color="var(--text-tertiary)" size={12} /><span>{jar.name}</span></> : 'All Jars'}
                          <span>· {new Date(tx.date).toLocaleDateString()}</span>
                        </div>
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: tx.type === 'income' ? '#34c759' : '#ff3b30', flexShrink: 0 }}>
                        {tx.type === 'income' ? '+' : '-'}{formatMoney(tx.amount)}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Debt snowball tip */}
            {totalDebt > 0 && (
              <div style={{ background: 'rgba(255,59,48,0.06)', border: '1px solid rgba(255,149,0,0.3)', borderRadius: 18, padding: 20, gridColumn: '1 / -1' }}>
                <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700, color: '#ff9500', display: 'flex', alignItems: 'center', gap: 6 }}><Zap size={16} /> Debt Snowball Strategy</h3>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  You have <strong style={{ color: '#ff3b30' }}>{formatMoney(totalDebt)}</strong> in total debt. Focus on the smallest debt first (snowball method) to build momentum, then roll payments to the next debt.
                </p>
                {(() => {
                  const sorted = debts.filter(d => d.status === 'active').sort((a, b) => a.remainingAmount - b.remainingAmount);
                  if (sorted[0]) return (
                    <div style={{ padding: '10px 14px', borderRadius: 12, background: '#ff9500 18', border: '1.5px solid #ff9500 40', display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
                      <Zap size={14} style={{ color: '#ff9500' }} />
                      Focus first: <span style={{ color: '#ff9500' }}>{sorted[0].name}</span> ({formatMoney(sorted[0].remainingAmount)} remaining)
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* ── JARS TAB ──────────────────────────────────────────────────────── */}
        {activeTab === 'jars' && (
          <div>
            <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
              {jarPctTotal !== 100 && (
                <div style={{ padding: '8px 14px', borderRadius: 10, background: '#ff9500 18', border: '1.5px solid #ff9500 40', fontSize: 13, color: '#ff9500', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertTriangle size={14} /> Jar allocations total {jarPctTotal}% — should be 100%
                </div>
              )}
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                {monthlyIncome > 0 && (
                  <button onClick={() => distributeIncome(monthlyIncome)}
                    style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: '#34c759', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                    <Banknote size={14} /> Distribute {formatMoney(monthlyIncome)}
                  </button>
                )}
                <button onClick={() => { setEditingJar(null); setModal('add_jar'); }}
                  style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: 'var(--primary)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Plus size={14} /> Add Jar
                </button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
              {jars.map(jar => (
                <JarCard key={jar.id} jar={jar} monthlyIncome={monthlyIncome}
                  onEdit={() => { setEditingJar(jar); setModal('edit_jar'); }}
                  onDelete={async () => {
                    setJars(prev => prev.filter(j => j.id !== jar.id));
                    try { await ffetch(`/finance/jars/${jar.id}`, { method: 'DELETE' }); }
                    catch { loadAll(); }
                  }}
                  onAddFunds={async amt => {
                    try {
                      const updated = await ffetch<Jar>(`/finance/jars/${jar.id}`, { method: 'PUT', body: JSON.stringify({ balance: jar.balance + amt }) });
                      setJars(prev => prev.map(j => j.id === jar.id ? updated : j));
                    } catch { loadAll(); }
                  }} />
              ))}
            </div>
          </div>
        )}

        {/* ── TRANSACTIONS TAB ──────────────────────────────────────────────── */}
        {activeTab === 'transactions' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
              <button onClick={() => setModal('add_transaction')}
                style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: 'var(--primary)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                <Plus size={14} /> Add Transaction
              </button>
            </div>
            {transactions.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center', color: 'var(--text-tertiary)' }}><FileText size={52} /></div>
                <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>No transactions yet</div>
                <div style={{ fontSize: 14 }}>Record your income and expenses</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {transactions.map(tx => {
                  const jar = jars.find(j => j.id === tx.jarId);
                  return (
                    <div key={tx.id} style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 14, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 38, height: 38, borderRadius: 12, background: tx.type === 'income' ? '#34c75918' : '#ff3b3018', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {tx.type === 'income' ? <ArrowDownLeft size={16} style={{ color: '#34c759' }} /> : <ArrowUpRight size={16} style={{ color: '#ff3b30' }} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600 }}>{tx.description}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                            {jar ? <><FinanceGlyph value={jar.emoji} color="var(--text-secondary)" size={12} /><span>{jar.name}</span></> : 'All Jars'}
                            <span>· {tx.category} · {new Date(tx.date).toLocaleDateString('en-GB')}</span>
                          </span>
                        </div>
                      </div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: tx.type === 'income' ? '#34c759' : '#ff3b30', flexShrink: 0 }}>
                        {tx.type === 'income' ? '+' : '-'}{formatMoney(tx.amount)}
                      </div>
                      <button onClick={async () => {
                        setTransactions(prev => prev.filter(t => t.id !== tx.id));
                        try { await ffetch(`/finance/transactions/${tx.id}`, { method: 'DELETE' }); }
                        catch { loadAll(); }
                      }}
                        style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── DEBTS TAB ─────────────────────────────────────────────────────── */}
        {activeTab === 'debts' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
              <button onClick={() => { setEditingDebt(null); setModal('add_debt'); }}
                style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: '#ff3b30', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                <Plus size={14} /> Add Debt
              </button>
            </div>
            {debts.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#34c759' }}><CheckCircle2 size={52} /></div>
                <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>Debt free!</div>
                <div style={{ fontSize: 14 }}>Add debts to track and pay them off</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {debts.map(debt => (
                  <DebtCard key={debt.id} debt={debt}
                    onEdit={() => { setEditingDebt(debt); setModal('edit_debt'); }}
                    onDelete={async () => {
                      setDebts(prev => prev.filter(d => d.id !== debt.id));
                      try { await ffetch(`/finance/debts/${debt.id}`, { method: 'DELETE' }); }
                      catch { loadAll(); }
                    }}
                    onPayment={async amt => {
                      try {
                        const updated = await ffetch<Debt>(`/finance/debts/${debt.id}/payment`, { method: 'POST', body: JSON.stringify({ amount: amt }) });
                        setDebts(prev => prev.map(d => d.id === debt.id ? updated : d));
                      } catch { loadAll(); }
                    }} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── ASSETS TAB ────────────────────────────────────────────────────── */}
        {activeTab === 'assets' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
              <button onClick={() => { setEditingAsset(null); setModal('add_asset'); }}
                style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: '#007aff', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                <Plus size={14} /> Add Asset
              </button>
            </div>
            {assets.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#007aff' }}><TrendingUp size={52} /></div>
                <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>No assets tracked</div>
                <div style={{ fontSize: 14 }}>Add your savings, investments, real estate, vehicles and more</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                {assets.map(asset => (
                  <AssetCard key={asset.id} asset={asset}
                    onEdit={() => { setEditingAsset(asset); setModal('edit_asset'); }}
                    onDelete={async () => {
                      setAssets(prev => prev.filter(a => a.id !== asset.id));
                      try { await ffetch(`/finance/assets/${asset.id}`, { method: 'DELETE' }); }
                      catch { loadAll(); }
                    }} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── GOALS TAB ─────────────────────────────────────────────────────── */}
        {activeTab === 'goals' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
              <button onClick={() => { setEditingGoal(null); setModal('add_goal'); }}
                style={{ padding: '9px 16px', borderRadius: 12, border: 'none', background: '#ff9500', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'center' }}>
                <Plus size={14} /> Add Goal
              </button>
            </div>
            {goals.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#ff9500' }}><Target size={52} /></div>
                <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>No financial goals</div>
                <div style={{ fontSize: 14 }}>Set goals like Emergency Fund, House Down Payment, Retirement</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {goals.map(goal => (
                  <GoalCard key={goal.id} goal={goal}
                    onEdit={() => { setEditingGoal(goal); setModal('edit_goal'); }}
                    onDelete={async () => {
                      setGoals(prev => prev.filter(g => g.id !== goal.id));
                      try { await ffetch(`/finance/goals/${goal.id}`, { method: 'DELETE' }); }
                      catch { loadAll(); }
                    }}
                    onAddFunds={async amt => {
                      try {
                        const updated = await ffetch<FinancialGoal>(`/finance/goals/${goal.id}/add-funds`, { method: 'POST', body: JSON.stringify({ amount: amt }) });
                        setGoals(prev => prev.map(g => g.id === goal.id ? updated : g));
                      } catch { loadAll(); }
                    }} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Fixed bottom-center FAB ── */}
      {showQuickAdd && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 98 }}
          onClick={() => setShowQuickAdd(false)}
        />
      )}
      <div style={{ position: 'fixed', bottom: 28, left: '50%', transform: 'translateX(-50%)', zIndex: 99, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        {/* Popup menu — pops upward */}
        {showQuickAdd && (
          <div style={{ background: 'var(--card-bg-solid, var(--card-bg))', border: '1px solid var(--border-color)', borderRadius: 18, boxShadow: '0 20px 60px rgba(0,0,0,0.22)', overflow: 'hidden', minWidth: 220, animation: 'fabMenuIn 0.18s cubic-bezier(0.34,1.56,0.64,1)' }}>
            <style>{`@keyframes fabMenuIn { from { opacity:0; transform:translateY(12px) scale(0.96) } to { opacity:1; transform:translateY(0) scale(1) } }`}</style>
            <div style={{ padding: '6px' }}>
              <button
                onClick={() => { setQuickAddType('income'); setModal('add_transaction'); setShowQuickAdd(false); }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', borderRadius: 12, border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontSize: 14, fontWeight: 600, color: '#34c759', transition: 'background 0.12s' }}
                onMouseEnter={e => (e.currentTarget.style.background = '#34c75912')}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              >
                <div style={{ width: 36, height: 36, borderRadius: 10, background: '#34c75918', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <ArrowDownLeft size={18} style={{ color: '#34c759' }} />
                </div>
                <div>
                  <div>Add Income</div>
                  <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-tertiary)', marginTop: 1 }}>Record money received</div>
                </div>
              </button>
              <button
                onClick={() => { setQuickAddType('expense'); setModal('add_transaction'); setShowQuickAdd(false); }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', borderRadius: 12, border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontSize: 14, fontWeight: 600, color: '#ff3b30', transition: 'background 0.12s' }}
                onMouseEnter={e => (e.currentTarget.style.background = '#ff3b3012')}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              >
                <div style={{ width: 36, height: 36, borderRadius: 10, background: '#ff3b3018', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <ArrowUpRight size={18} style={{ color: '#ff3b30' }} />
                </div>
                <div>
                  <div>Add Expense</div>
                  <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-tertiary)', marginTop: 1 }}>Record money spent</div>
                </div>
              </button>
              <div style={{ height: 1, background: 'var(--border-color)', margin: '4px 8px' }} />
              <button
                onClick={() => { setShowIncomeModal(true); setShowQuickAdd(false); }}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', borderRadius: 12, border: 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left', fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', transition: 'background 0.12s' }}
                onMouseEnter={e => (e.currentTarget.style.background = 'var(--sidebar-hover)')}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              >
                <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--sidebar-hover)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Banknote size={18} style={{ color: '#34c759' }} />
                </div>
                <div>
                  <div>Set Monthly Income</div>
                  <div style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-tertiary)', marginTop: 1 }}>Configure & auto-distribute</div>
                </div>
              </button>
            </div>
          </div>
        )}
        {/* FAB button */}
        <button
          onClick={(e) => { e.stopPropagation(); setShowQuickAdd(!showQuickAdd); }}
          style={{
            width: 56, height: 56, borderRadius: '50%', border: 'none',
            background: showQuickAdd ? 'var(--text-primary)' : 'var(--primary)',
            color: '#fff', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 6px 24px rgba(0,0,0,0.22)',
            transition: 'background 0.2s, transform 0.2s, box-shadow 0.2s',
            transform: showQuickAdd ? 'rotate(45deg)' : 'none',
          }}
          title="Quick add transaction"
        >
          <Plus size={24} />
        </button>
      </div>

      {/* ── MODALS ────────────────────────────────────────────────────────────── */}

      {/* Income Modal */}
      {showIncomeModal && (
        <Modal title="Set Monthly Income" onClose={() => setShowIncomeModal(false)} size="sm">
          <FF label="Monthly Income">
            <input type="number" style={inputStyle} value={incomeInput} onChange={e => setIncomeInput(e.target.value)} placeholder="e.g. 5000" min="0" autoFocus />
          </FF>
          <FF label={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calendar size={12} /> Distribution date</span>}>
            <input
              type="date"
              style={inputStyle}
              value={incomeDistributionDate}
              onChange={e => setIncomeDistributionDate(e.target.value)}
            />
          </FF>
          <p style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: '0 0 14px', lineHeight: 1.5 }}>
            This date is recorded on the <strong style={{ color: 'var(--text-primary)' }}>Monthly income distribution</strong> transaction when you use <strong>Save &amp; Distribute</strong> (payday / statement date).
          </p>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px', lineHeight: 1.6 }}>
            Setting your income allows automatic distribution across your 7 jars based on your configured percentages.
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
            <button onClick={async () => {
              const amt = parseFloat(incomeInput);
              if (amt > 0) {
                await ffetch('/finance/settings', { method: 'PUT', body: JSON.stringify({ monthlyIncome: amt }) });
                setMonthlyIncome(amt);
                await distributeIncome(amt, incomeDistributionDate || undefined);
              }
              setShowIncomeModal(false); setIncomeInput('');
            }} style={{ flex: 1, padding: '10px', borderRadius: 10, border: 'none', background: '#34c759', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
              Save & Distribute
            </button>
            <button onClick={async () => {
              const amt = parseFloat(incomeInput);
              if (amt > 0) {
                await ffetch('/finance/settings', { method: 'PUT', body: JSON.stringify({ monthlyIncome: amt }) });
                setMonthlyIncome(amt);
              }
              setShowIncomeModal(false); setIncomeInput('');
            }}
              style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 500 }}>
              Save Only
            </button>
          </div>
        </Modal>
      )}

      {/* Add/Edit Jar Modal */}
      {(modal === 'add_jar' || modal === 'edit_jar') && (
        <JarModal
          initial={editingJar ?? undefined}
          onSave={async jar => {
            try {
              if (editingJar) {
                const updated = await ffetch<Jar>(`/finance/jars/${jar.id}`, { method: 'PUT', body: JSON.stringify({ name: jar.name, emoji: jar.emoji, percentage: jar.percentage, color: jar.color, description: jar.description }) });
                setJars(prev => prev.map(j => j.id === updated.id ? updated : j));
              } else {
                const created = await ffetch<Jar>('/finance/jars', { method: 'POST', body: JSON.stringify({ name: jar.name, emoji: jar.emoji, percentage: jar.percentage, color: jar.color, description: jar.description }) });
                setJars(prev => [...prev, created]);
              }
            } catch { loadAll(); }
            setModal(null);
          }}
          onClose={() => setModal(null)}
        />
      )}

      {/* Add Transaction Modal */}
      {modal === 'add_transaction' && (
        <TransactionModal jars={jars} defaultType={quickAddType}
          onSave={async tx => {
            try {
              const created = await ffetch<Transaction>('/finance/transactions', { method: 'POST', body: JSON.stringify({ jarId: tx.jarId, type: tx.type, amount: tx.amount, description: tx.description, date: tx.date, category: tx.category }) });
              setTransactions(prev => [created, ...prev]);
              const freshJars = await ffetch<Jar[]>('/finance/jars');
              setJars(freshJars);
            } catch { loadAll(); }
            setModal(null);
          }}
          onClose={() => setModal(null)} />
      )}

      {/* Add/Edit Debt Modal */}
      {(modal === 'add_debt' || modal === 'edit_debt') && (
        <DebtModal initial={editingDebt ?? undefined}
          onSave={async debt => {
            try {
              if (editingDebt) {
                const updated = await ffetch<Debt>(`/finance/debts/${debt.id}`, { method: 'PUT', body: JSON.stringify({ name: debt.name, creditor: debt.creditor, totalAmount: debt.totalAmount, remainingAmount: debt.remainingAmount, interestRate: debt.interestRate, minimumPayment: debt.minimumPayment, dueDate: debt.dueDate, type: debt.type, emoji: debt.emoji }) });
                setDebts(prev => prev.map(d => d.id === updated.id ? updated : d));
              } else {
                const created = await ffetch<Debt>('/finance/debts', { method: 'POST', body: JSON.stringify({ name: debt.name, creditor: debt.creditor, totalAmount: debt.totalAmount, remainingAmount: debt.remainingAmount, interestRate: debt.interestRate, minimumPayment: debt.minimumPayment, dueDate: debt.dueDate, type: debt.type, emoji: debt.emoji }) });
                setDebts(prev => [created, ...prev]);
              }
            } catch { loadAll(); }
            setModal(null);
          }}
          onClose={() => setModal(null)} />
      )}

      {/* Add/Edit Asset Modal */}
      {(modal === 'add_asset' || modal === 'edit_asset') && (
        <AssetModal initial={editingAsset ?? undefined}
          onSave={async asset => {
            try {
              if (editingAsset) {
                const updated = await ffetch<Asset>(`/finance/assets/${asset.id}`, { method: 'PUT', body: JSON.stringify({ name: asset.name, type: asset.type, currentValue: asset.currentValue, purchaseValue: asset.purchaseValue, purchaseDate: asset.purchaseDate, emoji: asset.emoji, description: asset.description }) });
                setAssets(prev => prev.map(a => a.id === updated.id ? updated : a));
              } else {
                const created = await ffetch<Asset>('/finance/assets', { method: 'POST', body: JSON.stringify({ name: asset.name, type: asset.type, currentValue: asset.currentValue, purchaseValue: asset.purchaseValue, emoji: asset.emoji, description: asset.description }) });
                setAssets(prev => [created, ...prev]);
              }
            } catch { loadAll(); }
            setModal(null);
          }}
          onClose={() => setModal(null)} />
      )}

      {/* Add/Edit Financial Goal Modal */}
      {(modal === 'add_goal' || modal === 'edit_goal') && (
        <FinancialGoalModal initial={editingGoal ?? undefined}
          onSave={async g => {
            try {
              if (editingGoal) {
                const updated = await ffetch<FinancialGoal>(`/finance/goals/${g.id}`, { method: 'PUT', body: JSON.stringify({ name: g.name, targetAmount: g.targetAmount, currentAmount: g.currentAmount, targetDate: g.targetDate, emoji: g.emoji, color: g.color, description: g.description }) });
                setGoals(prev => prev.map(gl => gl.id === updated.id ? updated : gl));
              } else {
                const created = await ffetch<FinancialGoal>('/finance/goals', { method: 'POST', body: JSON.stringify({ name: g.name, targetAmount: g.targetAmount, currentAmount: g.currentAmount, targetDate: g.targetDate, emoji: g.emoji, color: g.color, description: g.description }) });
                setGoals(prev => [created, ...prev]);
              }
            } catch { loadAll(); }
            setModal(null);
          }}
          onClose={() => setModal(null)} />
      )}

    </div>
    </FinanceMoneyFormatProvider>
  );
}

// ── Jar Modal ─────────────────────────────────────────────────────────────────

function JarModal({ initial, onSave, onClose }: { initial?: Jar; onSave: (j: Jar) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<Jar>>({
    name: '', emoji: 'icon:LayoutGrid', percentage: 10, color: '#007aff', description: '', balance: 0, isDefault: false,
    ...initial,
  });
  const set = (k: keyof Jar, v: unknown) => setForm(f => ({ ...f, [k]: v }));
  const jarSel = storedIconKey(form.emoji || '');

  return (
    <Modal title={initial ? 'Edit Jar' : 'Add Custom Jar'} onClose={onClose}>
      <FF label="Icon">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {JAR_ICON_PICK.map(key => {
            const token = `icon:${key}`;
            const sel = jarSel === key;
            return (
              <button key={key} type="button" onClick={() => set('emoji', token)}
                style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${sel ? 'var(--primary)' : 'var(--border-color)'}`, background: sel ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FinanceGlyph value={token} size={18} color={sel ? 'var(--primary)' : 'var(--text-secondary)'} />
              </button>
            );
          })}
        </div>
      </FF>
      <FF label="Jar Name *"><input style={inputStyle} value={form.name || ''} onChange={e => set('name', e.target.value)} placeholder="e.g. Emergency Fund" /></FF>
      <FF label="Description"><textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 60 }} value={form.description || ''} onChange={e => set('description', e.target.value)} placeholder="What is this jar for?" /></FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label={`Allocation: ${form.percentage}%`}>
          <input type="range" min={1} max={90} value={form.percentage ?? 10} onChange={e => set('percentage', Number(e.target.value))} style={{ width: '100%', accentColor: form.color || 'var(--primary)' }} />
        </FF>
        <FF label="Color">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {JAR_COLORS.map(c => <button key={c} onClick={() => set('color', c)} style={{ width: 28, height: 28, borderRadius: 8, background: c, border: form.color === c ? '2.5px solid var(--text-primary)' : '2px solid transparent', cursor: 'pointer' }} />)}
          </div>
        </FF>
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        <button onClick={() => { if (!form.name?.trim()) return; onSave({ id: initial?.id || uid(), name: form.name!, emoji: form.emoji || 'icon:LayoutGrid', percentage: form.percentage ?? 10, color: form.color || '#007aff', description: form.description || '', balance: form.balance ?? 0, isDefault: form.isDefault ?? false }); }}
          style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: 'var(--primary)', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial ? 'Save Changes' : 'Add Jar'}
        </button>
      </div>
    </Modal>
  );
}

// ── Transaction Modal ──────────────────────────────────────────────────────────

function TransactionModal({ jars, defaultType = 'expense', onSave, onClose }: { jars: Jar[]; defaultType?: 'income' | 'expense'; onSave: (tx: Transaction) => void; onClose: () => void }) {
  const [form, setForm] = useState({ type: defaultType as 'income' | 'expense', jarId: jars[0]?.id || '', amount: '', description: '', category: '', date: new Date().toISOString().slice(0, 10) });
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));
  const CATS = { income: ['Salary', 'Freelance', 'Dividend', 'Gift', 'Other'], expense: ['Food', 'Transport', 'Shopping', 'Entertainment', 'Healthcare', 'Utilities', 'Education', 'Other'] };

  return (
    <Modal title="Add Transaction" onClose={onClose}>
      <FF label="Type">
        <div style={{ display: 'flex', gap: 8 }}>
          {(['income', 'expense'] as const).map(t => (
            <button key={t} onClick={() => set('type', t)} style={{ flex: 1, padding: '9px', borderRadius: 10, border: `1.5px solid ${form.type === t ? (t === 'income' ? '#34c759' : '#ff3b30') : 'var(--border-color)'}`, background: form.type === t ? (t === 'income' ? '#34c75918' : '#ff3b3018') : 'transparent', cursor: 'pointer', fontWeight: 600, color: form.type === t ? (t === 'income' ? '#34c759' : '#ff3b30') : 'var(--text-secondary)', textTransform: 'capitalize' }}>
              {t === 'income' ? '+ Income' : '− Expense'}
            </button>
          ))}
        </div>
      </FF>
      <FF label="Jar">
        <select style={inputStyle} value={form.jarId} onChange={e => set('jarId', e.target.value)}>
          {jars.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
        </select>
      </FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Amount ($)"><input type="number" style={inputStyle} value={form.amount} onChange={e => set('amount', e.target.value)} placeholder="0" min="0" /></FF>
        <FF label="Date"><input type="date" style={inputStyle} value={form.date} onChange={e => set('date', e.target.value)} /></FF>
      </div>
      <FF label="Description"><input style={inputStyle} value={form.description} onChange={e => set('description', e.target.value)} placeholder="What was this for?" /></FF>
      <FF label="Category">
        <select style={inputStyle} value={form.category} onChange={e => set('category', e.target.value)}>
          <option value="">Select category</option>
          {CATS[form.type].map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </FF>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        <button onClick={() => {
          const amt = parseFloat(form.amount);
          if (!amt || !form.description || !form.jarId) return;
          onSave({ id: uid(), jarId: form.jarId, type: form.type, amount: amt, description: form.description, date: new Date(form.date).toISOString(), category: form.category || 'Other' });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: form.type === 'income' ? '#34c759' : '#ff3b30', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          Add Transaction
        </button>
      </div>
    </Modal>
  );
}

// ── Debt Modal ────────────────────────────────────────────────────────────────

function DebtModal({ initial, onSave, onClose }: { initial?: Debt; onSave: (d: Debt) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<Debt>>({
    name: '', creditor: '', totalAmount: 0, remainingAmount: 0, interestRate: 0, minimumPayment: 0, dueDate: '', type: 'loan', emoji: 'icon:CreditCard', status: 'active',
    ...initial,
  });
  const set = (k: keyof Debt, v: unknown) => setForm(f => ({ ...f, [k]: v }));
  const debtSel = storedIconKey(form.emoji || '');

  return (
    <Modal title={initial ? 'Edit Debt' : 'Add Debt'} onClose={onClose} size="lg">
      <FF label="Icon">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {DEBT_ICON_PICK.map(key => {
            const token = `icon:${key}`;
            const sel = debtSel === key;
            return (
              <button key={key} type="button" onClick={() => set('emoji', token)}
                style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${sel ? 'var(--primary)' : 'var(--border-color)'}`, background: sel ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FinanceGlyph value={token} size={18} color={sel ? 'var(--primary)' : 'var(--text-secondary)'} />
              </button>
            );
          })}
        </div>
      </FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Debt Name *"><input style={inputStyle} value={form.name || ''} onChange={e => set('name', e.target.value)} placeholder="e.g. Credit Card A" /></FF>
        <FF label="Creditor"><input style={inputStyle} value={form.creditor || ''} onChange={e => set('creditor', e.target.value)} placeholder="e.g. Vietcombank" /></FF>
        <FF label="Total Amount ($)"><input type="number" style={inputStyle} value={form.totalAmount || ''} onChange={e => set('totalAmount', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Remaining Amount ($)"><input type="number" style={inputStyle} value={form.remainingAmount || ''} onChange={e => set('remainingAmount', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Interest Rate (% APR)"><input type="number" style={inputStyle} value={form.interestRate || ''} onChange={e => set('interestRate', parseFloat(e.target.value) || 0)} min="0" step="0.1" /></FF>
        <FF label="Minimum Payment ($)"><input type="number" style={inputStyle} value={form.minimumPayment || ''} onChange={e => set('minimumPayment', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Debt Type">
          <select style={inputStyle} value={form.type || 'loan'} onChange={e => set('type', e.target.value as Debt['type'])}>
            {Object.entries(DEBT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
          </select>
        </FF>
        <FF label="Due Date">
          <input type="month" style={inputStyle} value={form.dueDate || ''} onChange={e => set('dueDate', e.target.value)} />
        </FF>
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        <button onClick={() => {
          if (!form.name?.trim()) return;
          onSave({ id: initial?.id || uid(), name: form.name!, creditor: form.creditor || '', totalAmount: form.totalAmount ?? 0, remainingAmount: form.remainingAmount ?? 0, interestRate: form.interestRate ?? 0, minimumPayment: form.minimumPayment ?? 0, dueDate: form.dueDate || '', type: form.type || 'loan', emoji: form.emoji || 'icon:CreditCard', status: form.status || 'active', createdAt: initial?.createdAt || new Date().toISOString() });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: '#ff3b30', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial ? 'Save Changes' : 'Add Debt'}
        </button>
      </div>
    </Modal>
  );
}

// ── Asset Modal ───────────────────────────────────────────────────────────────

function AssetModal({ initial, onSave, onClose }: { initial?: Asset; onSave: (a: Asset) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<Asset>>({
    name: '', type: 'cash', currentValue: 0, purchaseValue: undefined, purchaseDate: '', emoji: 'icon:Banknote', description: '',
    ...initial,
  });
  const set = (k: keyof Asset, v: unknown) => setForm(f => ({ ...f, [k]: v }));
  const assetSel = storedIconKey(form.emoji || '');

  return (
    <Modal title={initial ? 'Edit Asset' : 'Add Asset'} onClose={onClose} size="lg">
      <FF label="Icon">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {ASSET_ICON_PICK.map(key => {
            const token = `icon:${key}`;
            const sel = assetSel === key;
            return (
              <button key={key} type="button" onClick={() => set('emoji', token)}
                style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${sel ? 'var(--primary)' : 'var(--border-color)'}`, background: sel ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FinanceGlyph value={token} size={18} color={sel ? 'var(--primary)' : 'var(--text-secondary)'} />
              </button>
            );
          })}
        </div>
      </FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Asset Name *"><input style={inputStyle} value={form.name || ''} onChange={e => set('name', e.target.value)} placeholder="e.g. VNPT Shares" /></FF>
        <FF label="Type">
          <select style={inputStyle} value={form.type || 'cash'} onChange={e => set('type', e.target.value as Asset['type'])}>
            {Object.entries(ASSET_TYPES).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
          </select>
        </FF>
        <FF label="Current Value ($)"><input type="number" style={inputStyle} value={form.currentValue || ''} onChange={e => set('currentValue', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Purchase Value ($) (optional)"><input type="number" style={inputStyle} value={form.purchaseValue ?? ''} onChange={e => set('purchaseValue', parseFloat(e.target.value) || undefined)} min="0" placeholder="For gain/loss tracking" /></FF>
      </div>
      <FF label="Description (optional)"><textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 56 }} value={form.description || ''} onChange={e => set('description', e.target.value)} placeholder="Additional details..." /></FF>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        <button onClick={() => {
          if (!form.name?.trim()) return;
          onSave({ id: initial?.id || uid(), name: form.name!, type: form.type || 'cash', currentValue: form.currentValue ?? 0, purchaseValue: form.purchaseValue, purchaseDate: form.purchaseDate, emoji: form.emoji || 'icon:Banknote', description: form.description, createdAt: initial?.createdAt || new Date().toISOString() });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: '#007aff', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial ? 'Save Changes' : 'Add Asset'}
        </button>
      </div>
    </Modal>
  );
}

// ── Financial Goal Modal ──────────────────────────────────────────────────────

function FinancialGoalModal({ initial, onSave, onClose }: { initial?: FinancialGoal; onSave: (g: FinancialGoal) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<FinancialGoal>>({
    name: '', targetAmount: 0, currentAmount: 0, targetDate: '', emoji: 'icon:Target', color: '#ff9500', description: '', status: 'active',
    ...initial,
  });
  const set = (k: keyof FinancialGoal, v: unknown) => setForm(f => ({ ...f, [k]: v }));
  const goalSel = storedIconKey(form.emoji || '');
  const COLORS = ['#ff9500', '#007aff', '#34c759', '#ff2d55', '#af52de', '#00c7be', '#5856d6', '#ff6b35'];

  return (
    <Modal title={initial ? 'Edit Goal' : 'New Financial Goal'} onClose={onClose} size="lg">
      <FF label="Icon">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {GOAL_ICON_PICK.map(key => {
            const token = `icon:${key}`;
            const sel = goalSel === key;
            return (
              <button key={key} type="button" onClick={() => set('emoji', token)}
                style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${sel ? 'var(--primary)' : 'var(--border-color)'}`, background: sel ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FinanceGlyph value={token} size={18} color={sel ? 'var(--primary)' : 'var(--text-secondary)'} />
              </button>
            );
          })}
        </div>
      </FF>
      <FF label="Goal Name *"><input style={inputStyle} value={form.name || ''} onChange={e => set('name', e.target.value)} placeholder="e.g. Emergency Fund, Buy a House" /></FF>
      <FF label="Description (optional)"><textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 56 }} value={form.description || ''} onChange={e => set('description', e.target.value)} placeholder="Why is this goal important?" /></FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Target Amount ($)"><input type="number" style={inputStyle} value={form.targetAmount || ''} onChange={e => set('targetAmount', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Current Amount ($)"><input type="number" style={inputStyle} value={form.currentAmount || ''} onChange={e => set('currentAmount', parseFloat(e.target.value) || 0)} min="0" /></FF>
        <FF label="Target Date (optional)"><input type="month" style={inputStyle} value={form.targetDate || ''} onChange={e => set('targetDate', e.target.value)} /></FF>
        <FF label="Color">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {COLORS.map(c => <button key={c} onClick={() => set('color', c)} style={{ width: 28, height: 28, borderRadius: 8, background: c, border: form.color === c ? '2.5px solid var(--text-primary)' : '2px solid transparent', cursor: 'pointer' }} />)}
          </div>
        </FF>
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)' }}>Cancel</button>
        <button onClick={() => {
          if (!form.name?.trim()) return;
          onSave({ id: initial?.id || uid(), name: form.name!, targetAmount: form.targetAmount ?? 0, currentAmount: form.currentAmount ?? 0, targetDate: form.targetDate, emoji: form.emoji || 'icon:Target', color: form.color || '#ff9500', description: form.description, status: form.status || 'active', createdAt: initial?.createdAt || new Date().toISOString() });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: form.color || '#ff9500', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial ? 'Save Changes' : 'Create Goal'}
        </button>
      </div>
    </Modal>
  );
}
