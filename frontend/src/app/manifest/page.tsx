'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  Sparkles, Plus, X, Check, Pencil, Trash2, ChevronLeft,
  CheckCircle2, Circle, Clock, Flag, Calendar, Loader2,
  Mountain, Star, Briefcase, Users, Heart, BookOpen, Palette, Leaf,
  GraduationCap, Rocket, DollarSign, Handshake, Plane, Landmark,
  Target, BarChart2,
} from 'lucide-react';
// ── Types ────────────────────────────────────────────────────────────────────

type Priority = 'low' | 'medium' | 'high' | 'critical';
type BucketCategory = 'adventure' | 'personal' | 'career' | 'family' | 'health' | 'learning' | 'creativity' | 'spiritual';
type GoalCategory = 'education' | 'career' | 'financial' | 'health' | 'relationship' | 'personal' | 'travel' | 'legacy';
type GoalStatus = 'not_started' | 'in_progress' | 'completed' | 'paused';

interface BucketItem {
  id: string;
  title: string;
  description: string;
  category: BucketCategory;
  priority: Priority;
  completed: boolean;
  completedAt?: string;
  targetDate?: string;
  emoji: string;
  createdAt: string;
}

interface Goal {
  id: string;
  title: string;
  description: string;
  category: GoalCategory;
  status: GoalStatus;
  priority: Priority;
  targetDate?: string;
  progress: number;
  milestones: Milestone[];
  emoji: string;
  createdAt: string;
  completedAt?: string;
}

interface Milestone {
  id: string;
  title: string;
  completed: boolean;
}

interface Affirmation {
  id: string;
  text: string;
  category: string;
  createdAt: string;
}

type Tab = 'bucket' | 'goals' | 'affirmations';

// ── Constants ─────────────────────────────────────────────────────────────────

const BUCKET_CATEGORIES: { value: BucketCategory; label: string; icon: React.ReactNode; color: string }[] = [
  { value: 'adventure', label: 'Adventure', icon: <Mountain size={14} />, color: '#ff9500' },
  { value: 'personal', label: 'Personal', icon: <Star size={14} />, color: '#af52de' },
  { value: 'career', label: 'Career', icon: <Briefcase size={14} />, color: '#007aff' },
  { value: 'family', label: 'Family', icon: <Users size={14} />, color: '#ff2d55' },
  { value: 'health', label: 'Health', icon: <Heart size={14} />, color: '#34c759' },
  { value: 'learning', label: 'Learning', icon: <BookOpen size={14} />, color: '#5ac8fa' },
  { value: 'creativity', label: 'Creativity', icon: <Palette size={14} />, color: '#ff6b35' },
  { value: 'spiritual', label: 'Spiritual', icon: <Leaf size={14} />, color: '#00c7be' },
];

const GOAL_CATEGORIES: { value: GoalCategory; label: string; icon: React.ReactNode; color: string }[] = [
  { value: 'education', label: 'Education', icon: <GraduationCap size={14} />, color: '#007aff' },
  { value: 'career', label: 'Career', icon: <Rocket size={14} />, color: '#af52de' },
  { value: 'financial', label: 'Financial', icon: <DollarSign size={14} />, color: '#34c759' },
  { value: 'health', label: 'Health', icon: <Heart size={14} />, color: '#ff2d55' },
  { value: 'relationship', label: 'Relationship', icon: <Handshake size={14} />, color: '#ff9500' },
  { value: 'personal', label: 'Personal', icon: <Star size={14} />, color: '#5856d6' },
  { value: 'travel', label: 'Travel', icon: <Plane size={14} />, color: '#5ac8fa' },
  { value: 'legacy', label: 'Legacy', icon: <Landmark size={14} />, color: '#ff6b35' },
];

const PRIORITY_CONFIG: Record<Priority, { label: string; color: string; bg: string }> = {
  low: { label: 'Low', color: '#86868b', bg: 'rgba(134,134,139,0.1)' },
  medium: { label: 'Medium', color: '#ff9500', bg: 'rgba(255,149,0,0.1)' },
  high: { label: 'High', color: '#007aff', bg: 'rgba(0,122,255,0.1)' },
  critical: { label: 'Dream', color: '#ff2d55', bg: 'rgba(255,45,85,0.1)' },
};

const STATUS_CONFIG: Record<GoalStatus, { label: string; color: string; icon: React.ReactNode }> = {
  not_started: { label: 'Not Started', color: '#86868b', icon: <Circle size={14} /> },
  in_progress: { label: 'In Progress', color: '#007aff', icon: <Clock size={14} /> },
  completed: { label: 'Completed', color: '#34c759', icon: <CheckCircle2 size={14} /> },
  paused: { label: 'Paused', color: '#ff9500', icon: <Flag size={14} /> },
};

const SUGGESTED_EMOJIS = ['🌏', '🏔️', '🎯', '💡', '🚀', '🎓', '🏠', '🚗', '💍', '🌊', '🎸', '📚', '💪', '✈️', '🌟', '🏆', '❤️', '🌿', '🎨', '🙏'];

function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

// ── API helpers ───────────────────────────────────────────────────────────────

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';

async function mfetch<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...opts,
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({})) as { error?: string };
    if (res.status === 401 && typeof window !== 'undefined') { window.location.href = '/login'; }
    throw new Error(j.error || `API error ${res.status}`);
  }
  return res.json();
}

// ── Sub-components ────────────────────────────────────────────────────────────

function BucketCard({ item, onToggle, onEdit, onDelete }: { item: BucketItem; onToggle: () => void; onEdit: () => void; onDelete: () => void }) {
  const cat = BUCKET_CATEGORIES.find(c => c.value === item.category);
  const pri = PRIORITY_CONFIG[item.priority];
  return (
    <div style={{
      background: item.completed ? 'color-mix(in srgb, var(--card-bg) 60%, transparent)' : 'var(--card-bg)',
      border: '1px solid var(--border-color)', borderRadius: 16, padding: '16px',
      display: 'flex', gap: 12, alignItems: 'flex-start',
      opacity: item.completed ? 0.65 : 1, transition: 'all 0.2s ease',
      position: 'relative', overflow: 'hidden',
    }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: cat?.color ?? 'var(--primary)', borderRadius: '16px 0 0 16px' }} />
      <button onClick={onToggle} style={{
        width: 40, height: 40, borderRadius: 12, flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: item.completed ? `color-mix(in srgb, ${cat?.color ?? 'var(--primary)'} 20%, transparent)` : `color-mix(in srgb, ${cat?.color ?? 'var(--primary)'} 10%, transparent)`,
        border: `1.5px solid ${item.completed ? cat?.color ?? 'var(--primary)' : 'var(--border-color)'}`,
        cursor: 'pointer', fontSize: 18, transition: 'all 0.2s ease',
      }}>
        {item.completed ? <Check size={18} style={{ color: cat?.color ?? 'var(--primary)' }} /> : <span>{item.emoji}</span>}
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', textDecoration: item.completed ? 'line-through' : 'none' }}>{item.title}</span>
          <span style={{ fontSize: 11, fontWeight: 500, padding: '2px 7px', borderRadius: 20, background: pri.bg, color: pri.color }}>{pri.label}</span>
        </div>
        {item.description && <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 8px', lineHeight: 1.5 }}>{item.description}</p>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, color: cat?.color, display: 'flex', alignItems: 'center', gap: 4 }}><span>{cat?.icon}</span> {cat?.label}</span>
          {item.targetDate && <span style={{ fontSize: 11, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: 3 }}><Clock size={10} /> {item.targetDate}</span>}
          {item.completed && item.completedAt && <span style={{ fontSize: 11, color: '#34c759', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Check size={10} /> Done {new Date(item.completedAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</span>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
        <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
        <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
      </div>
    </div>
  );
}

function GoalCard({ goal, onEdit, onDelete, onProgressChange }: { goal: Goal; onEdit: () => void; onDelete: () => void; onProgressChange: (v: number) => void }) {
  const cat = GOAL_CATEGORIES.find(c => c.value === goal.category);
  const status = STATUS_CONFIG[goal.status];
  const completedMilestones = goal.milestones.filter(m => m.completed).length;
  return (
    <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: '16px', display: 'flex', flexDirection: 'column', gap: 12, position: 'relative', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: cat?.color ?? 'var(--primary)', borderRadius: '16px 0 0 16px' }} />
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `color-mix(in srgb, ${cat?.color ?? 'var(--primary)'} 12%, transparent)`, fontSize: 22 }}>{goal.emoji}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>{goal.title}</span>
            <span style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 4, color: status.color, background: `${status.color}18`, borderRadius: 20, padding: '2px 8px' }}>{status.icon} {status.label}</span>
          </div>
          {goal.description && <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5 }}>{goal.description}</p>}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button onClick={onEdit} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={13} /></button>
          <button onClick={onDelete} style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 8, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={13} /></button>
        </div>
      </div>
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Progress</span>
          <span style={{ fontSize: 13, fontWeight: 700, color: cat?.color ?? 'var(--primary)' }}>{goal.progress}%</span>
        </div>
        <div style={{ height: 6, background: 'var(--border-color)', borderRadius: 999, overflow: 'hidden', cursor: 'pointer' }}
          onClick={e => {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const pct = Math.round(((e.clientX - rect.left) / rect.width) * 100);
            onProgressChange(Math.max(0, Math.min(100, pct)));
          }}>
          <div style={{ height: '100%', width: `${goal.progress}%`, background: cat?.color ?? 'var(--primary)', borderRadius: 999, transition: 'width 0.3s ease' }} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        {goal.milestones.length > 0 && <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Target size={11} /> {completedMilestones}/{goal.milestones.length} milestones</span>}
        <span style={{ fontSize: 12, color: cat?.color, display: 'flex', alignItems: 'center', gap: 4 }}><span>{cat?.icon}</span> {cat?.label}</span>
        {goal.targetDate && <span style={{ fontSize: 12, color: 'var(--text-tertiary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Calendar size={11} /> {goal.targetDate}</span>}
      </div>
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--modal-overlay)', backdropFilter: 'blur(4px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: 'var(--card-bg-solid)', borderRadius: 20, width: '90%', maxWidth: 520, maxHeight: '85vh', overflow: 'auto', padding: 24, border: '1px solid var(--border-color)', boxShadow: '0 24px 60px rgba(0,0,0,0.18)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--text-primary)' }}>{title}</h3>
          <button onClick={onClose} style={{ background: 'var(--sidebar-hover)', border: 'none', borderRadius: 8, width: 28, height: 28, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function FF({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</label>
      {children}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 10, border: '1.5px solid var(--input-border)',
  background: 'var(--input-bg)', color: 'var(--text-primary)', fontSize: 14,
  outline: 'none', boxSizing: 'border-box',
};

// ── Bucket Form ───────────────────────────────────────────────────────────────

function BucketForm({ initial, onSave, onClose }: { initial?: Partial<BucketItem>; onSave: (item: BucketItem) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<BucketItem>>({
    title: '', description: '', category: 'adventure', priority: 'medium', emoji: '🌟', targetDate: '', completed: false,
    ...initial,
  });
  const set = (k: keyof BucketItem, v: unknown) => setForm(f => ({ ...f, [k]: v }));

  return (
    <>
      <FF label="Emoji">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
          {SUGGESTED_EMOJIS.map(e => (
            <button key={e} onClick={() => set('emoji', e)} style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${form.emoji === e ? 'var(--primary)' : 'var(--border-color)'}`, background: form.emoji === e ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', fontSize: 18 }}>{e}</button>
          ))}
        </div>
      </FF>
      <FF label="Title *"><input style={inputStyle} value={form.title || ''} onChange={e => set('title', e.target.value)} placeholder="e.g. Climb Mount Everest" /></FF>
      <FF label="Description"><textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 60 }} value={form.description || ''} onChange={e => set('description', e.target.value)} placeholder="Why is this important to you?" /></FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Category">
          <select style={inputStyle} value={form.category || 'adventure'} onChange={e => set('category', e.target.value as BucketCategory)}>
            {BUCKET_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
          </select>
        </FF>
        <FF label="Priority">
          <select style={inputStyle} value={form.priority || 'medium'} onChange={e => set('priority', e.target.value as Priority)}>
            {Object.entries(PRIORITY_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </FF>
      </div>
      <FF label="Target Date (optional)"><input type="month" style={inputStyle} value={form.targetDate || ''} onChange={e => set('targetDate', e.target.value)} /></FF>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 500 }}>Cancel</button>
        <button onClick={() => {
          if (!form.title?.trim()) return;
          onSave({ id: initial?.id || uid(), title: form.title!, description: form.description || '', category: form.category as BucketCategory || 'adventure', priority: form.priority as Priority || 'medium', emoji: form.emoji || '🌟', completed: form.completed || false, completedAt: form.completedAt, targetDate: form.targetDate, createdAt: initial?.createdAt || new Date().toISOString() });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: 'var(--primary)', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial?.id ? 'Save Changes' : 'Add to Bucket List'}
        </button>
      </div>
    </>
  );
}

// ── Goal Form ─────────────────────────────────────────────────────────────────

function GoalForm({ initial, onSave, onClose }: { initial?: Partial<Goal>; onSave: (g: Goal) => void; onClose: () => void }) {
  const [form, setForm] = useState<Partial<Goal>>({
    title: '', description: '', category: 'personal', status: 'not_started', priority: 'medium', progress: 0, emoji: '🎯', milestones: [], targetDate: '',
    ...initial,
  });
  const [newMilestone, setNewMilestone] = useState('');
  const set = (k: keyof Goal, v: unknown) => setForm(f => ({ ...f, [k]: v }));

  const addMilestone = () => {
    if (!newMilestone.trim()) return;
    set('milestones', [...(form.milestones || []), { id: uid(), title: newMilestone.trim(), completed: false }]);
    setNewMilestone('');
  };

  return (
    <>
      <FF label="Emoji">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
          {SUGGESTED_EMOJIS.map(e => (
            <button key={e} onClick={() => set('emoji', e)} style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${form.emoji === e ? 'var(--primary)' : 'var(--border-color)'}`, background: form.emoji === e ? 'var(--primary-light)' : 'transparent', cursor: 'pointer', fontSize: 18 }}>{e}</button>
          ))}
        </div>
      </FF>
      <FF label="Goal Title *"><input style={inputStyle} value={form.title || ''} onChange={e => set('title', e.target.value)} placeholder="e.g. Graduate from University" /></FF>
      <FF label="Description"><textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 60 }} value={form.description || ''} onChange={e => set('description', e.target.value)} placeholder="What does achieving this mean to you?" /></FF>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <FF label="Category">
          <select style={inputStyle} value={form.category || 'personal'} onChange={e => set('category', e.target.value as GoalCategory)}>
            {GOAL_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
          </select>
        </FF>
        <FF label="Status">
          <select style={inputStyle} value={form.status || 'not_started'} onChange={e => set('status', e.target.value as GoalStatus)}>
            {Object.entries(STATUS_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </FF>
      </div>
      <FF label="Target Date (optional)"><input type="month" style={inputStyle} value={form.targetDate || ''} onChange={e => set('targetDate', e.target.value)} /></FF>
      <FF label={`Progress: ${form.progress ?? 0}%`}>
        <input type="range" min={0} max={100} value={form.progress ?? 0} onChange={e => set('progress', Number(e.target.value))} style={{ width: '100%', accentColor: 'var(--primary)' }} />
      </FF>
      <FF label="Milestones">
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input style={{ ...inputStyle, flex: 1 }} value={newMilestone} onChange={e => setNewMilestone(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addMilestone()}
            placeholder="Add a milestone and press Enter" />
          <button onClick={addMilestone} style={{ padding: '9px 14px', borderRadius: 10, border: 'none', background: 'var(--primary)', color: '#fff', cursor: 'pointer', fontWeight: 600 }}>+</button>
        </div>
        {(form.milestones || []).map(m => (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border-color)' }}>
            <button onClick={() => set('milestones', (form.milestones || []).map(ml => ml.id === m.id ? { ...ml, completed: !ml.completed } : ml))}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: m.completed ? '#34c759' : 'var(--text-tertiary)', padding: 0 }}>
              {m.completed ? <CheckCircle2 size={16} /> : <Circle size={16} />}
            </button>
            <span style={{ flex: 1, fontSize: 13, textDecoration: m.completed ? 'line-through' : 'none', opacity: m.completed ? 0.6 : 1 }}>{m.title}</span>
            <button onClick={() => set('milestones', (form.milestones || []).filter(ml => ml.id !== m.id))}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 0 }}><X size={13} /></button>
          </div>
        ))}
      </FF>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
        <button onClick={onClose} style={{ padding: '9px 20px', borderRadius: 10, border: '1.5px solid var(--border-color)', background: 'transparent', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 500 }}>Cancel</button>
        <button onClick={() => {
          if (!form.title?.trim()) return;
          onSave({ id: initial?.id || uid(), title: form.title!, description: form.description || '', category: form.category as GoalCategory || 'personal', status: form.status as GoalStatus || 'not_started', priority: form.priority as Priority || 'medium', progress: form.progress ?? 0, emoji: form.emoji || '🎯', milestones: form.milestones || [], targetDate: form.targetDate, createdAt: initial?.createdAt || new Date().toISOString(), completedAt: form.completedAt });
        }} style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: '#ff2d55', cursor: 'pointer', color: '#fff', fontWeight: 600 }}>
          {initial?.id ? 'Save Changes' : 'Add Goal'}
        </button>
      </div>
    </>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function ManifestPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace } = useWorkspace();

  const [activeTab, setActiveTab] = useState<Tab>('bucket');
  const [buckets, setBuckets] = useState<BucketItem[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [affirmations, setAffirmations] = useState<Affirmation[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showModal, setShowModal] = useState<'add_bucket' | 'edit_bucket' | 'add_goal' | 'edit_goal' | null>(null);
  const [editingBucket, setEditingBucket] = useState<BucketItem | null>(null);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [newAffirmation, setNewAffirmation] = useState('');

  useEffect(() => {
    if (!user) return;
    const fetchAll = async () => {
      setLoading(true);
      try {
        const [b, g, a] = await Promise.all([
          mfetch<BucketItem[]>('/manifest/bucket'),
          mfetch<Goal[]>('/manifest/goals'),
          mfetch<Affirmation[]>('/manifest/affirmations'),
        ]);
        setBuckets(b);
        setGoals(g);
        setAffirmations(a);
      } catch (e) { /* handled by api layer */ }
      finally { setLoading(false); }
    };
    fetchAll();
  }, [user]);

  if (authLoading) return null;
  if (!user) { router.push('/login'); return null; }

  const bucketDone = buckets.filter(b => b.completed).length;
  const goalsDone = goals.filter(g => g.status === 'completed').length;
  const goalsInProgress = goals.filter(g => g.status === 'in_progress').length;
  const avgGoalProgress = goals.length ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0;

  const filteredBuckets = buckets.filter(b => {
    if (filterCategory !== 'all' && b.category !== filterCategory) return false;
    if (filterStatus === 'done' && !b.completed) return false;
    if (filterStatus === 'pending' && b.completed) return false;
    return true;
  });

  const filteredGoals = goals.filter(g => {
    if (filterCategory !== 'all' && g.category !== filterCategory) return false;
    if (filterStatus !== 'all' && g.status !== filterStatus) return false;
    return true;
  });

  // ── Handlers ──────────────────────────────────────────────────────────────

  const createBucket = async (item: BucketItem) => {
    setSaving(true);
    try {
      const created = await mfetch<BucketItem>('/manifest/bucket', {
        method: 'POST',
        body: JSON.stringify({ title: item.title, description: item.description, category: item.category, priority: item.priority, emoji: item.emoji, targetDate: item.targetDate }),
      });
      setBuckets(prev => [created, ...prev]);
    } finally { setSaving(false); }
  };

  const updateBucket = async (item: BucketItem) => {
    setSaving(true);
    try {
      const updated = await mfetch<BucketItem>(`/manifest/bucket/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: item.title, description: item.description, category: item.category, priority: item.priority, emoji: item.emoji, targetDate: item.targetDate }),
      });
      setBuckets(prev => prev.map(b => b.id === updated.id ? updated : b));
    } finally { setSaving(false); }
  };

  const toggleBucket = async (item: BucketItem) => {
    const optimistic = { ...item, completed: !item.completed, completedAt: !item.completed ? new Date().toISOString() : undefined };
    setBuckets(prev => prev.map(b => b.id === item.id ? optimistic : b));
    try {
      const updated = await mfetch<BucketItem>(`/manifest/bucket/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ completed: !item.completed }),
      });
      setBuckets(prev => prev.map(b => b.id === item.id ? updated : b));
    } catch {
      setBuckets(prev => prev.map(b => b.id === item.id ? item : b));
    }
  };

  const deleteBucket = async (id: string) => {
    setBuckets(prev => prev.filter(b => b.id !== id));
    try { await mfetch(`/manifest/bucket/${id}`, { method: 'DELETE' }); }
    catch { const fresh = await mfetch<BucketItem[]>('/manifest/bucket'); setBuckets(fresh); }
  };

  const createGoal = async (g: Goal) => {
    setSaving(true);
    try {
      const created = await mfetch<Goal>('/manifest/goals', {
        method: 'POST',
        body: JSON.stringify({ title: g.title, description: g.description, category: g.category, status: g.status, priority: g.priority, progress: g.progress, milestones: g.milestones, emoji: g.emoji, targetDate: g.targetDate }),
      });
      setGoals(prev => [created, ...prev]);
    } finally { setSaving(false); }
  };

  const updateGoal = async (g: Goal) => {
    setSaving(true);
    try {
      const updated = await mfetch<Goal>(`/manifest/goals/${g.id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: g.title, description: g.description, category: g.category, status: g.status, priority: g.priority, progress: g.progress, milestones: g.milestones, emoji: g.emoji, targetDate: g.targetDate }),
      });
      setGoals(prev => prev.map(gl => gl.id === updated.id ? updated : gl));
    } finally { setSaving(false); }
  };

  const updateGoalProgress = async (id: string, progress: number) => {
    const goal = goals.find(g => g.id === id);
    if (!goal) return;
    const newStatus = progress === 100 ? 'completed' : goal.status === 'completed' ? 'in_progress' : goal.status;
    setGoals(prev => prev.map(g => g.id === id ? { ...g, progress, status: newStatus as GoalStatus } : g));
    try {
      await mfetch(`/manifest/goals/${id}`, { method: 'PUT', body: JSON.stringify({ progress, status: newStatus }) });
    } catch { const fresh = await mfetch<Goal[]>('/manifest/goals'); setGoals(fresh); }
  };

  const deleteGoal = async (id: string) => {
    setGoals(prev => prev.filter(g => g.id !== id));
    try { await mfetch(`/manifest/goals/${id}`, { method: 'DELETE' }); }
    catch { const fresh = await mfetch<Goal[]>('/manifest/goals'); setGoals(fresh); }
  };

  const createAffirmation = async (text: string) => {
    try {
      const created = await mfetch<Affirmation>('/manifest/affirmations', { method: 'POST', body: JSON.stringify({ text }) });
      setAffirmations(prev => [created, ...prev]);
    } catch {}
  };

  const deleteAffirmation = async (id: string) => {
    setAffirmations(prev => prev.filter(a => a.id !== id));
    try { await mfetch(`/manifest/affirmations/${id}`, { method: 'DELETE' }); }
    catch { const fresh = await mfetch<Affirmation[]>('/manifest/affirmations'); setAffirmations(fresh); }
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--background)', color: 'var(--text-primary)', fontFamily: 'var(--font-inter), -apple-system, sans-serif' }}>
      {/* Header */}
      <div style={{ position: 'sticky', top: 0, zIndex: 50, background: 'color-mix(in srgb, var(--header-bg) 95%, transparent)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)', borderBottom: '1px solid var(--border-color)', padding: '0 24px' }}>
        <div style={{ maxWidth: 960, margin: '0 auto', height: 56, display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            onClick={() => router.push(getWorkspaceUrl(currentWorkspace) || '/workspaces')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 10 }}
          >
            <ChevronLeft size={16} /> Home
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: 'linear-gradient(135deg, #ff2d55, #af52de)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Sparkles size={16} color="#fff" />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>Manifest</h1>
              <p style={{ margin: 0, fontSize: 11, color: 'var(--text-secondary)' }}>Your life goals & bucket list</p>
            </div>
          </div>
          <button onClick={() => { if (activeTab === 'bucket') setShowModal('add_bucket'); else if (activeTab === 'goals') setShowModal('add_goal'); else if (newAffirmation.trim()) { createAffirmation(newAffirmation); setNewAffirmation(''); } }}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 12, border: 'none', background: activeTab === 'goals' ? '#ff2d55' : 'var(--primary)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', opacity: saving ? 0.7 : 1 }}>
            <Plus size={15} /> Add {activeTab === 'bucket' ? 'Item' : activeTab === 'goals' ? 'Goal' : 'Affirmation'}
          </button>
        </div>
      </div>

      <div style={{ maxWidth: 960, margin: '0 auto', padding: '24px 24px 80px' }}>
        {/* Stats bar */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 24 }}>
          {([
            { label: 'Bucket Items', value: buckets.length, sub: `${bucketDone} completed`, color: '#ff9500', icon: <CheckCircle2 size={20} /> },
            { label: 'Life Goals', value: goals.length, sub: `${goalsDone} achieved`, color: '#ff2d55', icon: <Target size={20} /> },
            { label: 'In Progress', value: goalsInProgress, sub: 'goals active', color: '#007aff', icon: <Rocket size={20} /> },
            { label: 'Avg Progress', value: `${avgGoalProgress}%`, sub: 'across all goals', color: '#34c759', icon: <BarChart2 size={20} /> },
            { label: 'Affirmations', value: affirmations.length, sub: 'positive statements', color: '#af52de', icon: <Sparkles size={20} /> },
          ] as const).map(s => (
            <div key={s.label} style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 14, padding: '14px 16px' }}>
              <div style={{ marginBottom: 4, color: s.color }}>{s.icon}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: s.color, lineHeight: 1 }}>{loading ? '—' : s.value}</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', marginTop: 2 }}>{s.label}</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 1 }}>{s.sub}</div>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 20, background: 'var(--card-bg)', padding: 4, borderRadius: 14, border: '1px solid var(--border-color)', width: 'fit-content' }}>
          {([
            { id: 'bucket', label: 'Bucket List', icon: <CheckCircle2 size={14} />, count: buckets.length },
            { id: 'goals', label: 'Life Goals', icon: <Target size={14} />, count: goals.length },
            { id: 'affirmations', label: 'Affirmations', icon: <Sparkles size={14} />, count: affirmations.length },
          ] as const).map(t => (
            <button key={t.id} onClick={() => { setActiveTab(t.id); setFilterCategory('all'); setFilterStatus('all'); }}
              style={{ padding: '8px 16px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13, background: activeTab === t.id ? 'var(--card-bg-solid)' : 'transparent', color: activeTab === t.id ? 'var(--text-primary)' : 'var(--text-secondary)', boxShadow: activeTab === t.id ? '0 1px 6px var(--shadow-color)' : 'none', transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: 6 }}>
              {t.icon} {t.label}
              <span style={{ fontSize: 11, fontWeight: 700, background: activeTab === t.id ? 'var(--primary-light)' : 'var(--sidebar-hover)', color: activeTab === t.id ? 'var(--primary)' : 'var(--text-tertiary)', borderRadius: 20, padding: '1px 7px' }}>{t.count}</span>
            </button>
          ))}
        </div>

        {/* Filters */}
        {activeTab !== 'affirmations' && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
            {activeTab === 'bucket' && (
              <>
                <select value={filterCategory} onChange={e => setFilterCategory(e.target.value)} style={{ ...inputStyle, width: 'auto', fontSize: 13, padding: '6px 12px' }}>
                  <option value="all">All Categories</option>
                  {BUCKET_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                </select>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} style={{ ...inputStyle, width: 'auto', fontSize: 13, padding: '6px 12px' }}>
                  <option value="all">All</option>
                  <option value="pending">Pending</option>
                  <option value="done">Completed</option>
                </select>
              </>
            )}
            {activeTab === 'goals' && (
              <>
                <select value={filterCategory} onChange={e => setFilterCategory(e.target.value)} style={{ ...inputStyle, width: 'auto', fontSize: 13, padding: '6px 12px' }}>
                  <option value="all">All Categories</option>
                  {GOAL_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.icon} {c.label}</option>)}
                </select>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} style={{ ...inputStyle, width: 'auto', fontSize: 13, padding: '6px 12px' }}>
                  <option value="all">All Status</option>
                  {Object.entries(STATUS_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </>
            )}
          </div>
        )}

        {loading ? (
          <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
            <div style={{ marginBottom: 12, opacity: 0.5, display: 'flex', justifyContent: 'center' }}><Loader2 size={32} /></div>
            <div style={{ fontSize: 14 }}>Loading your manifest...</div>
          </div>
        ) : (
          <>
            {/* Bucket List Tab */}
            {activeTab === 'bucket' && (
              <div>
                {filteredBuckets.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                    <div style={{ fontSize: 52, marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#ff9500' }}><CheckCircle2 size={52} /></div>
                    <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>Your bucket list is empty</div>
                    <div style={{ fontSize: 14 }}>Add things you want to do before you die</div>
                    <button onClick={() => setShowModal('add_bucket')} style={{ marginTop: 20, padding: '10px 24px', borderRadius: 12, border: 'none', background: 'var(--primary)', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Add First Item</button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {filterCategory === 'all' ? (
                      BUCKET_CATEGORIES.filter(cat => filteredBuckets.some(b => b.category === cat.value)).map(cat => {
                        const items = filteredBuckets.filter(b => b.category === cat.value);
                        return (
                          <div key={cat.value}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, marginTop: 8 }}>
                              <span style={{ fontSize: 18 }}>{cat.icon}</span>
                              <span style={{ fontSize: 13, fontWeight: 700, color: cat.color }}>{cat.label}</span>
                              <span style={{ fontSize: 12, color: 'var(--text-tertiary)', background: 'var(--sidebar-hover)', borderRadius: 20, padding: '1px 8px' }}>{items.filter(i => !i.completed).length} pending · {items.filter(i => i.completed).length} done</span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              {items.map(item => (
                                <BucketCard key={item.id} item={item}
                                  onToggle={() => toggleBucket(item)}
                                  onEdit={() => { setEditingBucket(item); setShowModal('edit_bucket'); }}
                                  onDelete={() => deleteBucket(item.id)} />
                              ))}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      filteredBuckets.map(item => (
                        <BucketCard key={item.id} item={item}
                          onToggle={() => toggleBucket(item)}
                          onEdit={() => { setEditingBucket(item); setShowModal('edit_bucket'); }}
                          onDelete={() => deleteBucket(item.id)} />
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Goals Tab */}
            {activeTab === 'goals' && (
              <div>
                {filteredGoals.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                    <div style={{ fontSize: 52, marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#ff2d55' }}><Target size={52} /></div>
                    <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>No life goals yet</div>
                    <div style={{ fontSize: 14 }}>Set big goals — graduate, buy a home, start a business</div>
                    <button onClick={() => setShowModal('add_goal')} style={{ marginTop: 20, padding: '10px 24px', borderRadius: 12, border: 'none', background: '#ff2d55', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Set First Goal</button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {filteredGoals.map(goal => (
                      <GoalCard key={goal.id} goal={goal}
                        onEdit={() => { setEditingGoal(goal); setShowModal('edit_goal'); }}
                        onDelete={() => deleteGoal(goal.id)}
                        onProgressChange={v => updateGoalProgress(goal.id, v)} />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Affirmations Tab */}
            {activeTab === 'affirmations' && (
              <div>
                <div style={{ marginBottom: 20 }}>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <input style={{ ...inputStyle, flex: 1 }} value={newAffirmation} onChange={e => setNewAffirmation(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && newAffirmation.trim()) { createAffirmation(newAffirmation); setNewAffirmation(''); } }}
                      placeholder="I am capable of achieving everything I set my mind to..." />
                    <button onClick={() => { if (newAffirmation.trim()) { createAffirmation(newAffirmation); setNewAffirmation(''); } }}
                      style={{ padding: '9px 18px', borderRadius: 10, border: 'none', background: '#af52de', color: '#fff', fontWeight: 600, cursor: 'pointer' }}><Plus size={16} /></button>
                  </div>
                </div>
                {affirmations.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                    <div style={{ fontSize: 52, marginBottom: 12, display: 'flex', justifyContent: 'center', color: '#af52de' }}><Sparkles size={52} /></div>
                    <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 6 }}>No affirmations yet</div>
                    <div style={{ fontSize: 14 }}>Write positive statements to reinforce your beliefs</div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                    {affirmations.map((aff, idx) => {
                      const grads = ['linear-gradient(135deg, #ff2d55, #af52de)', 'linear-gradient(135deg, #007aff, #5ac8fa)', 'linear-gradient(135deg, #ff9500, #ff6b35)', 'linear-gradient(135deg, #34c759, #00c7be)', 'linear-gradient(135deg, #5856d6, #af52de)'];
                      return (
                        <div key={aff.id} style={{ background: grads[idx % grads.length], borderRadius: 16, padding: '20px', position: 'relative', minHeight: 100, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                          <p style={{ margin: 0, fontSize: 15, fontWeight: 600, color: '#fff', lineHeight: 1.6 }}>"{aff.text}"</p>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
                            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>{new Date(aff.createdAt).toLocaleDateString()}</span>
                            <button onClick={() => deleteAffirmation(aff.id)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', borderRadius: 6, width: 24, height: 24, cursor: 'pointer', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={12} /></button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Modals */}
      {showModal === 'add_bucket' && (
        <Modal title="Add to Bucket List" onClose={() => setShowModal(null)}>
          <BucketForm onSave={item => { createBucket(item); setShowModal(null); }} onClose={() => setShowModal(null)} />
        </Modal>
      )}
      {showModal === 'edit_bucket' && editingBucket && (
        <Modal title="Edit Bucket Item" onClose={() => { setShowModal(null); setEditingBucket(null); }}>
          <BucketForm initial={editingBucket} onSave={item => { updateBucket(item); setShowModal(null); setEditingBucket(null); }} onClose={() => { setShowModal(null); setEditingBucket(null); }} />
        </Modal>
      )}
      {showModal === 'add_goal' && (
        <Modal title="Set a Life Goal" onClose={() => setShowModal(null)}>
          <GoalForm onSave={g => { createGoal(g); setShowModal(null); }} onClose={() => setShowModal(null)} />
        </Modal>
      )}
      {showModal === 'edit_goal' && editingGoal && (
        <Modal title="Edit Goal" onClose={() => { setShowModal(null); setEditingGoal(null); }}>
          <GoalForm initial={editingGoal} onSave={g => { updateGoal(g); setShowModal(null); setEditingGoal(null); }} onClose={() => { setShowModal(null); setEditingGoal(null); }} />
        </Modal>
      )}
    </div>
  );
}
