'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter } from 'next/navigation';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import ConfirmModal from '@/components/ConfirmModal';
import {
  Users, Plus, Search, X, ChevronLeft, Home, Edit3, Trash2,
  Phone, Mail, MapPin, Briefcase, Building2, Calendar, Clock,
  Heart, TrendingUp, TrendingDown, AlertCircle,
  Filter, BarChart2, Loader2, ChevronDown, ChevronUp,
  UserCheck, Award, Flame, Handshake, Sparkles, MessageSquare, Cake,
  LayoutGrid, List,
} from 'lucide-react';

// ── Types ───────────────────────────────────────────────────────────────────

type RelationshipType =
  | 'family' | 'spouse' | 'parent' | 'child' | 'sibling' | 'relative'
  | 'colleague' | 'friend' | 'close_friend' | 'partner'
  | 'mentor' | 'mentee' | 'client' | 'acquaintance' | 'other';

type TrustLevel = 'high' | 'medium' | 'neutral' | 'low' | 'blocked';
type ImportanceLevel = 'critical' | 'high' | 'medium' | 'low';
type InteractionType =
  | 'positive' | 'negative' | 'neutral' | 'note' | 'milestone'
  | 'gift' | 'favor_given' | 'favor_received' | 'conflict' | 'resolved';

interface Relationship {
  id: string;
  user_id: string;
  name: string;
  avatar: string;
  relationship_type: RelationshipType;
  age: number | null;
  birthday: string;
  phone: string;
  email: string;
  address: string;
  occupation: string;
  industry: string;
  years_known: number;
  how_we_met: string;
  notes: string;
  how_they_helped: string;
  tags: string[];
  social_links: Record<string, string>;
  karma_score: number;
  trust_level: TrustLevel;
  importance: ImportanceLevel;
  last_contact_at: string | null;
  is_archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  interaction_count?: number;
  birthday_reminder_days: number;
}

interface Interaction {
  id: string;
  relationship_id: string;
  interaction_type: InteractionType;
  title: string;
  description: string;
  karma_delta: number;
  interaction_date: string;
  created_at: string;
}

interface Analytics {
  total: number;
  by_type: { relationship_type: string; count: number }[];
  by_trust: { trust_level: string; count: number }[];
  by_importance: { importance: string; count: number }[];
  karma: { avg: number; min: number; max: number };
  top_karma: Relationship[];
  low_karma: Relationship[];
  recent_interactions: Array<{ name: string; title: string; interaction_type: string; karma_delta: number; interaction_date: string }>;
  needs_attention: Relationship[];
}

type Tab = 'contacts' | 'analytics';
type ViewMode = 'grid' | 'list';

// ── Constants ────────────────────────────────────────────────────────────────

const RELATIONSHIP_TYPES: { value: RelationshipType; label: string; emoji: string; color: string }[] = [
  { value: 'family', label: 'Family', emoji: '👨‍👩‍👧', color: '#ff9500' },
  { value: 'spouse', label: 'Spouse / Partner', emoji: '💑', color: '#ff2d55' },
  { value: 'parent', label: 'Parent', emoji: '👨‍👩‍👦', color: '#af52de' },
  { value: 'child', label: 'Child', emoji: '👶', color: '#ff6b35' },
  { value: 'sibling', label: 'Sibling', emoji: '🤝', color: '#5856d6' },
  { value: 'relative', label: 'Relative', emoji: '🏠', color: '#86868b' },
  { value: 'close_friend', label: 'Close Friend', emoji: '❤️', color: '#ff2d55' },
  { value: 'friend', label: 'Friend', emoji: '😊', color: '#34c759' },
  { value: 'colleague', label: 'Colleague', emoji: '💼', color: '#007aff' },
  { value: 'partner', label: 'Business Partner', emoji: '🤝', color: '#00c7be' },
  { value: 'mentor', label: 'Mentor', emoji: '🎓', color: '#5ac8fa' },
  { value: 'mentee', label: 'Mentee', emoji: '🌱', color: '#30d158' },
  { value: 'client', label: 'Client', emoji: '💰', color: '#ffd60a' },
  { value: 'acquaintance', label: 'Acquaintance', emoji: '👋', color: '#aeaeb2' },
  { value: 'other', label: 'Other', emoji: '👤', color: '#636366' },
];

const TRUST_LEVELS: { value: TrustLevel; label: string; color: string }[] = [
  { value: 'high', label: 'High Trust', color: '#34c759' },
  { value: 'medium', label: 'Medium Trust', color: '#007aff' },
  { value: 'neutral', label: 'Neutral', color: '#86868b' },
  { value: 'low', label: 'Low Trust', color: '#ff9500' },
  { value: 'blocked', label: 'Blocked', color: '#ff3b30' },
];

const IMPORTANCE_LEVELS: { value: ImportanceLevel; label: string; color: string }[] = [
  { value: 'critical', label: 'Critical', color: '#ff3b30' },
  { value: 'high', label: 'High', color: '#ff9500' },
  { value: 'medium', label: 'Medium', color: '#007aff' },
  { value: 'low', label: 'Low', color: '#86868b' },
];

const BIRTHDAY_REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Off' },
  { value: '1', label: '1 day before' },
  { value: '3', label: '3 days before' },
  { value: '7', label: '7 days before' },
  { value: '14', label: '14 days before' },
  { value: '30', label: '30 days before' },
];

const INTERACTION_TYPES: { value: InteractionType; label: string; emoji: string; defaultDelta: number; color: string }[] = [
  { value: 'positive', label: 'Positive Event', emoji: '✅', defaultDelta: 10, color: '#34c759' },
  { value: 'favor_given', label: 'Helped Them', emoji: '🤲', defaultDelta: 5, color: '#30d158' },
  { value: 'favor_received', label: 'They Helped Me', emoji: '🙏', defaultDelta: 15, color: '#34c759' },
  { value: 'gift', label: 'Gift / Gesture', emoji: '🎁', defaultDelta: 8, color: '#af52de' },
  { value: 'milestone', label: 'Milestone', emoji: '🏆', defaultDelta: 20, color: '#ffd60a' },
  { value: 'neutral', label: 'Neutral Note', emoji: '📝', defaultDelta: 0, color: '#86868b' },
  { value: 'note', label: 'Personal Note', emoji: '💬', defaultDelta: 0, color: '#5ac8fa' },
  { value: 'conflict', label: 'Conflict', emoji: '⚡', defaultDelta: -15, color: '#ff9500' },
  { value: 'negative', label: 'Negative Event', emoji: '❌', defaultDelta: -20, color: '#ff3b30' },
  { value: 'resolved', label: 'Conflict Resolved', emoji: '🕊️', defaultDelta: 10, color: '#007aff' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

function getKarmaColor(score: number) {
  if (score >= 400) return '#34c759';
  if (score >= 200) return '#30d158';
  if (score >= 100) return '#007aff';
  if (score >= 50) return '#ff9500';
  return '#ff3b30';
}

function getKarmaLabel(score: number) {
  if (score >= 701) return 'Exceptional';
  if (score >= 401) return 'Excellent';
  if (score >= 201) return 'Good';
  if (score >= 101) return 'Neutral';
  if (score >= 71) return 'Fair';
  if (score >= 31) return 'Low';
  return 'Critical';
}

function getTypeConfig(type: RelationshipType) {
  return RELATIONSHIP_TYPES.find(t => t.value === type) || RELATIONSHIP_TYPES[RELATIONSHIP_TYPES.length - 1];
}

function getTrustConfig(level: TrustLevel) {
  return TRUST_LEVELS.find(t => t.value === level) || TRUST_LEVELS[2];
}

function getImportanceConfig(level: ImportanceLevel) {
  return IMPORTANCE_LEVELS.find(i => i.value === level) || IMPORTANCE_LEVELS[2];
}

function getInteractionConfig(type: InteractionType) {
  return INTERACTION_TYPES.find(i => i.value === type) || INTERACTION_TYPES[5];
}

function getInitials(name: string) {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
}

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const days = Math.floor(diff / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function parseBirthdayDayMonth(s: string): { d: number; m: number } | null {
  const t = s.trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (!m) return null;
  const d = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { d, m: mo };
}

function daysUntilNextBirthday(dm: { d: number; m: number }, now = new Date()): number {
  const y = now.getFullYear();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(y, dm.m - 1, dm.d);
  if (next.getTime() < today.getTime()) next = new Date(y + 1, dm.m - 1, dm.d);
  return Math.round((next.getTime() - today.getTime()) / 86400000);
}

function formatBirthdayCountdown(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days} days`;
}

function useBirthdayNotifications(contacts: Relationship[]) {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    const eligible = contacts.filter(
      c => !c.is_archived && (Number(c.birthday_reminder_days) || 0) > 0 && parseBirthdayDayMonth(c.birthday)
    );
    if (eligible.length === 0) return;
    const todayKey = new Date().toISOString().slice(0, 10);
    const run = () => {
      for (const c of eligible) {
        const remind = Number(c.birthday_reminder_days) || 0;
        const dm = parseBirthdayDayMonth(c.birthday);
        if (!dm) continue;
        const days = daysUntilNextBirthday(dm);
        if (days < 0 || days > remind) continue;
        const storageKey = `birthday-notify-${c.id}-${todayKey}`;
        if (localStorage.getItem(storageKey)) continue;
        try {
          new Notification(`Birthday: ${c.name}`, {
            body: days === 0 ? 'Birthday is today!' : `Birthday ${formatBirthdayCountdown(days)} (${c.birthday})`,
          });
          localStorage.setItem(storageKey, '1');
        } catch {
          /* ignore */
        }
      }
    };
    if (Notification.permission === 'granted') run();
    else if (Notification.permission === 'default') {
      void Notification.requestPermission().then(p => { if (p === 'granted') run(); });
    }
  }, [contacts]);
}

// ── Sub-components ────────────────────────────────────────────────────────────

function KarmaBar({ score }: { score: number }) {
  const pct = Math.min(100, (score / 1000) * 100);
  const color = getKarmaColor(score);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{ flex: 1, height: 4, borderRadius: 2, background: 'var(--border-color)', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 2, transition: 'width 0.4s' }} />
      </div>
      <span style={{ fontSize: 11, fontWeight: 600, color, minWidth: 28, textAlign: 'right' }}>{score}</span>
    </div>
  );
}

function Avatar({ name, avatar, size = 44, color }: { name: string; avatar?: string; size?: number; color?: string }) {
  const bg = color || '#007aff';
  if (avatar) {
    return <img src={avatar} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover' }} />;
  }
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      background: `color-mix(in srgb, ${bg} 20%, transparent)`,
      border: `2px solid color-mix(in srgb, ${bg} 40%, transparent)`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontWeight: 700, fontSize: size * 0.33, color: bg, flexShrink: 0,
    }}>
      {getInitials(name)}
    </div>
  );
}

// ── Contact Form ──────────────────────────────────────────────────────────────

interface ContactFormData {
  name: string;
  relationship_type: RelationshipType;
  age: string;
  birthday: string;
  phone: string;
  email: string;
  address: string;
  avatar: string;
  occupation: string;
  industry: string;
  years_known: string;
  how_we_met: string;
  notes: string;
  how_they_helped: string;
  importance: ImportanceLevel;
  trust_level: TrustLevel;
  tags: string;
  birthday_reminder_days: string;
}

const EMPTY_FORM: ContactFormData = {
  name: '', relationship_type: 'friend', age: '', birthday: '', phone: '',
  email: '', address: '', avatar: '', occupation: '', industry: '',
  years_known: '0', how_we_met: '', notes: '', how_they_helped: '',
  importance: 'medium', trust_level: 'neutral', tags: '', birthday_reminder_days: '0',
};

function ContactForm({ initial, onSave, onCancel, saving }: {
  initial?: Partial<ContactFormData>;
  onSave: (data: ContactFormData) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<ContactFormData>({ ...EMPTY_FORM, ...initial });
  const [section, setSection] = useState(0);

  const set = (k: keyof ContactFormData, v: string) => setForm(f => ({ ...f, [k]: v }));

  const sections = [
    { label: 'Basic Info', icon: <UserCheck size={14} /> },
    { label: 'Contact', icon: <Phone size={14} /> },
    { label: 'Background', icon: <Briefcase size={14} /> },
    { label: 'Insights', icon: <Sparkles size={14} /> },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, height: '100%' }}>
      {/* Section tabs */}
      <div style={{ display: 'flex', gap: 4, padding: '0 0 16px' }}>
        {sections.map((s, i) => (
          <button key={i} onClick={() => setSection(i)}
            style={{ flex: 1, padding: '6px 8px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, transition: 'all 0.15s',
              background: section === i ? 'color-mix(in srgb, var(--primary) 12%, transparent)' : 'var(--sidebar-hover)',
              color: section === i ? 'var(--primary)' : 'var(--text-tertiary)',
              boxShadow: section === i ? '0 0 0 1px color-mix(in srgb, var(--primary) 25%, transparent)' : 'none',
            }}>
            {s.icon} <span className="hidden sm:inline">{s.label}</span>
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {section === 0 && (
          <>
            <Field label="Name *">
              <input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Full name" autoFocus />
            </Field>
            <Field label="Relationship Type">
              <select value={form.relationship_type} onChange={e => set('relationship_type', e.target.value as RelationshipType)}>
                {RELATIONSHIP_TYPES.map(t => <option key={t.value} value={t.value}>{t.emoji} {t.label}</option>)}
              </select>
            </Field>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Importance">
                <select value={form.importance} onChange={e => set('importance', e.target.value as ImportanceLevel)}>
                  {IMPORTANCE_LEVELS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </Field>
              <Field label="Trust Level">
                <select value={form.trust_level} onChange={e => set('trust_level', e.target.value as TrustLevel)}>
                  {TRUST_LEVELS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </Field>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Age">
                <input type="number" value={form.age} onChange={e => set('age', e.target.value)} placeholder="Age" min={0} max={130} />
              </Field>
              <Field label="Birthday (DD/MM/YYYY)">
                <input value={form.birthday} onChange={e => set('birthday', e.target.value)} placeholder="DD/MM/YYYY" />
              </Field>
            </div>
            <Field label="Birthday reminder (browser)">
              <select value={form.birthday_reminder_days} onChange={e => set('birthday_reminder_days', e.target.value)}>
                {BIRTHDAY_REMINDER_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </Field>
            <p style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '-4px 0 0', lineHeight: 1.4 }}>
              While this tab is open, you may get one notification per contact per day when their birthday falls within the window (requires permission).
            </p>
            <Field label="Tags (comma-separated)">
              <input value={form.tags} onChange={e => set('tags', e.target.value)} placeholder="investor, mentor, tech..." />
            </Field>
            <Field label="Avatar URL (optional)">
              <input value={form.avatar} onChange={e => set('avatar', e.target.value)} placeholder="https://..." />
            </Field>
          </>
        )}
        {section === 1 && (
          <>
            <Field label="Phone"><input value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="+84..." /></Field>
            <Field label="Email"><input type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="email@..." /></Field>
            <Field label="Address"><input value={form.address} onChange={e => set('address', e.target.value)} placeholder="City, Country" /></Field>
          </>
        )}
        {section === 2 && (
          <>
            <Field label="Occupation"><input value={form.occupation} onChange={e => set('occupation', e.target.value)} placeholder="Job title, role..." /></Field>
            <Field label="Industry / Field"><input value={form.industry} onChange={e => set('industry', e.target.value)} placeholder="Technology, Finance..." /></Field>
            <Field label="Years Known"><input type="number" value={form.years_known} onChange={e => set('years_known', e.target.value)} placeholder="0" min={0} /></Field>
            <Field label="How We Met"><textarea value={form.how_we_met} onChange={e => set('how_we_met', e.target.value)} placeholder="Conference, mutual friend..." rows={2} /></Field>
          </>
        )}
        {section === 3 && (
          <>
            <Field label="Personal Notes"><textarea value={form.notes} onChange={e => set('notes', e.target.value)} placeholder="Personality, preferences, things to remember..." rows={4} /></Field>
            <Field label="How They Helped Me"><textarea value={form.how_they_helped} onChange={e => set('how_they_helped', e.target.value)} placeholder="Key contributions, introductions, support..." rows={3} /></Field>
          </>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, paddingTop: 16, borderTop: '1px solid var(--border-color)', marginTop: 8 }}>
        <button onClick={onCancel} style={{ flex: 1, padding: '9px 16px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          Cancel
        </button>
        <button onClick={() => onSave(form)} disabled={!form.name.trim() || saving}
          style={{ flex: 2, padding: '9px 16px', borderRadius: 10, border: 'none', background: !form.name.trim() || saving ? 'var(--border-color)' : 'var(--primary)', color: '#fff', cursor: !form.name.trim() || saving ? 'default' : 'pointer', fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : null}
          Save Contact
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</label>
      <div style={{ fontSize: 13 }} className="form-field-wrap">{children}</div>
    </div>
  );
}

// ── Interaction Log Form ───────────────────────────────────────────────────────

function LogInteractionForm({ onSave, onCancel, saving }: {
  onSave: (data: { interaction_type: InteractionType; title: string; description: string; karma_delta: number; interaction_date: string }) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [itype, setItype] = useState<InteractionType>('positive');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [karmaDelta, setKarmaDelta] = useState(10);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));

  const cfg = getInteractionConfig(itype);

  const selectType = (t: InteractionType) => {
    setItype(t);
    setKarmaDelta(getInteractionConfig(t).defaultDelta);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', marginBottom: 8 }}>Interaction Type</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
          {INTERACTION_TYPES.map(t => (
            <button key={t.value} onClick={() => selectType(t.value)}
              style={{ padding: '7px 10px', borderRadius: 8, border: `1px solid ${itype === t.value ? t.color : 'var(--border-color)'}`, background: itype === t.value ? `color-mix(in srgb, ${t.color} 12%, transparent)` : 'var(--sidebar-hover)', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: itype === t.value ? t.color : 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5, transition: 'all 0.12s' }}>
              <span>{t.emoji}</span> <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      <Field label="Title *">
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Brief summary of what happened..." autoFocus />
      </Field>
      <Field label="Description">
        <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="More details..." rows={3} />
      </Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Field label="Karma Change">
          <input type="number" value={karmaDelta} onChange={e => setKarmaDelta(Number(e.target.value))} min={-100} max={100} />
        </Field>
        <Field label="Date">
          <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </Field>
      </div>
      <div style={{ padding: '10px 12px', borderRadius: 10, background: `color-mix(in srgb, ${cfg.color} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${cfg.color} 20%, transparent)`, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 16 }}>{cfg.emoji}</span>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Karma will change by <strong style={{ color: karmaDelta >= 0 ? '#34c759' : '#ff3b30' }}>{karmaDelta >= 0 ? '+' : ''}{karmaDelta}</strong> points
        </span>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={onCancel} style={{ flex: 1, padding: '9px 16px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Cancel</button>
        <button onClick={() => onSave({ interaction_type: itype, title, description, karma_delta: karmaDelta, interaction_date: date })}
          disabled={!title.trim() || saving}
          style={{ flex: 2, padding: '9px 16px', borderRadius: 10, border: 'none', background: !title.trim() || saving ? 'var(--border-color)' : cfg.color, color: '#fff', cursor: !title.trim() || saving ? 'default' : 'pointer', fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {saving ? <Loader2 size={14} className="animate-spin" /> : null}
          Log Interaction
        </button>
      </div>
    </div>
  );
}

function UpcomingBirthdaysPanel({ contacts, onSelect }: { contacts: Relationship[]; onSelect: (c: Relationship) => void }) {
  const rows = contacts
    .filter(c => !c.is_archived && c.birthday?.trim())
    .map(c => {
      const dm = parseBirthdayDayMonth(c.birthday);
      if (!dm) return null;
      return { contact: c, days: daysUntilNextBirthday(dm) };
    })
    .filter((x): x is { contact: Relationship; days: number } => x !== null)
    .sort((a, b) => a.days - b.days)
    .slice(0, 14);

  if (rows.length === 0) return null;

  return (
    <div style={{ marginBottom: 16, padding: '14px 16px', borderRadius: 12, border: '1px solid var(--border-color)', background: 'color-mix(in srgb, #ff6b35 6%, var(--sidebar-hover))' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <Cake size={16} style={{ color: '#ff6b35' }} />
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Upcoming birthdays</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {rows.map(({ contact, days }) => (
          <button key={contact.id} type="button" onClick={() => onSelect(contact)}
            style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8,
              border: '1px solid var(--border-color)', background: 'var(--card-bg)', cursor: 'pointer', textAlign: 'left',
            }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{contact.name}</span>
            <span style={{ fontSize: 12, color: 'var(--text-tertiary)', flexShrink: 0 }}>
              {formatBirthdayCountdown(days)} · {contact.birthday}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Contact Card ──────────────────────────────────────────────────────────────

function ContactCard({ contact, onClick, onEdit, onDelete, viewMode }: {
  contact: Relationship;
  onClick: () => void;
  onEdit: () => void;
  onDelete: () => void;
  viewMode: ViewMode;
}) {
  const typeConfig = getTypeConfig(contact.relationship_type);
  const trustConfig = getTrustConfig(contact.trust_level);
  const impConfig = getImportanceConfig(contact.importance);
  const karmaColor = getKarmaColor(contact.karma_score);

  if (viewMode === 'list') {
    return (
      <div onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 12, background: 'var(--card-bg)', border: '1px solid var(--border-color)', cursor: 'pointer', transition: 'all 0.15s' }}
        className="contact-card-hover">
        <Avatar name={contact.name} avatar={contact.avatar} size={42} color={typeConfig.color} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>{contact.name}</span>
            <span style={{ fontSize: 11, padding: '1px 7px', borderRadius: 20, background: `color-mix(in srgb, ${typeConfig.color} 12%, transparent)`, color: typeConfig.color, fontWeight: 600 }}>
              {typeConfig.emoji} {typeConfig.label}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
            {contact.occupation}{contact.occupation && contact.industry ? ' · ' : ''}{contact.industry}
            {contact.years_known > 0 ? ` · ${contact.years_known}y known` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 6, background: `color-mix(in srgb, ${karmaColor} 10%, transparent)` }}>
            <Flame size={12} style={{ color: karmaColor }} />
            <span style={{ fontSize: 12, fontWeight: 700, color: karmaColor }}>{contact.karma_score}</span>
          </div>
          <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 20, background: `color-mix(in srgb, ${impConfig.color} 10%, transparent)`, color: impConfig.color, fontWeight: 600 }}>{impConfig.label}</span>
          <button onClick={e => { e.stopPropagation(); onEdit(); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 4, borderRadius: 6 }}><Edit3 size={14} /></button>
          <button onClick={e => { e.stopPropagation(); onDelete(); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 4, borderRadius: 6 }}><Trash2 size={14} /></button>
        </div>
      </div>
    );
  }

  return (
    <div onClick={onClick} style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', cursor: 'pointer', overflow: 'hidden', transition: 'all 0.15s' }} className="contact-card-hover">
      {/* Color bar top */}
      <div style={{ height: 3, background: typeConfig.color }} />
      <div style={{ padding: 16 }}>
        {/* Top row */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
          <Avatar name={contact.name} avatar={contact.avatar} size={48} color={typeConfig.color} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{contact.name}</div>
            <div style={{ fontSize: 11, padding: '2px 8px', borderRadius: 20, background: `color-mix(in srgb, ${typeConfig.color} 12%, transparent)`, color: typeConfig.color, fontWeight: 600, display: 'inline-block' }}>
              {typeConfig.emoji} {typeConfig.label}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button onClick={e => { e.stopPropagation(); onEdit(); }} style={{ background: 'var(--sidebar-hover)', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 5, borderRadius: 6 }}><Edit3 size={13} /></button>
            <button onClick={e => { e.stopPropagation(); onDelete(); }} style={{ background: 'var(--sidebar-hover)', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 5, borderRadius: 6 }}><Trash2 size={13} /></button>
          </div>
        </div>

        {/* Info */}
        {(contact.occupation || contact.industry) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
            <Briefcase size={11} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <span style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {contact.occupation}{contact.occupation && contact.industry ? ' · ' : ''}{contact.industry}
            </span>
          </div>
        )}
        {contact.phone && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6 }}>
            <Phone size={11} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{contact.phone}</span>
          </div>
        )}

        {/* Karma */}
        <div style={{ marginTop: 10, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 600 }}>KARMA</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: karmaColor }}>{getKarmaLabel(contact.karma_score)}</span>
          </div>
          <KarmaBar score={contact.karma_score} />
        </div>

        {/* Footer badges */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 20, background: `color-mix(in srgb, ${trustConfig.color} 10%, transparent)`, color: trustConfig.color, fontWeight: 600 }}>{trustConfig.label}</span>
          <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 20, background: `color-mix(in srgb, ${impConfig.color} 10%, transparent)`, color: impConfig.color, fontWeight: 600 }}>{impConfig.label}</span>
          {contact.years_known > 0 && (
            <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{contact.years_known}y known</span>
          )}
          {contact.last_contact_at && (
            <span style={{ fontSize: 11, color: 'var(--text-tertiary)', marginLeft: 'auto' }}>{timeAgo(contact.last_contact_at)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Detail Panel ──────────────────────────────────────────────────────────────

function ContactDetail({ contact, interactions, onBack, onEdit, onLogInteraction, onDeleteInteraction, onDelete }: {
  contact: Relationship;
  interactions: Interaction[];
  onBack: () => void;
  onEdit: () => void;
  onLogInteraction: () => void;
  onDeleteInteraction: (id: string) => void;
  onDelete: () => void;
}) {
  const typeConfig = getTypeConfig(contact.relationship_type);
  const trustConfig = getTrustConfig(contact.trust_level);
  const impConfig = getImportanceConfig(contact.importance);
  const karmaColor = getKarmaColor(contact.karma_score);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ padding: '16px 20px 0', borderBottom: '1px solid var(--border-color)', paddingBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <button onClick={onBack} style={{ background: 'var(--sidebar-hover)', border: 'none', cursor: 'pointer', padding: '5px 8px', borderRadius: 8, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
            <ChevronLeft size={14} /> Back
          </button>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button onClick={onEdit} style={{ background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)', cursor: 'pointer', padding: '5px 10px', borderRadius: 8, color: 'var(--text-secondary)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
              <Edit3 size={13} /> Edit
            </button>
            <button onClick={onLogInteraction} style={{ background: 'var(--primary)', border: 'none', cursor: 'pointer', padding: '5px 10px', borderRadius: 8, color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
              <Plus size={13} /> Log Event
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
          <Avatar name={contact.name} avatar={contact.avatar} size={64} color={typeConfig.color} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 20, color: 'var(--text-primary)', marginBottom: 4 }}>{contact.name}</div>
            <div style={{ fontSize: 12, padding: '2px 10px', borderRadius: 20, background: `color-mix(in srgb, ${typeConfig.color} 12%, transparent)`, color: typeConfig.color, fontWeight: 600, display: 'inline-block', marginBottom: 8 }}>
              {typeConfig.emoji} {typeConfig.label}
            </div>
            <KarmaBar score={contact.karma_score} />
            <div style={{ fontSize: 11, color: karmaColor, fontWeight: 600, marginTop: 2 }}>{getKarmaLabel(contact.karma_score)} ({contact.karma_score} pts)</div>
          </div>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
        {/* Info grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 20 }}>
          {contact.occupation && <InfoItem icon={<Briefcase size={13} />} label="Occupation" value={contact.occupation} />}
          {contact.industry && <InfoItem icon={<Building2 size={13} />} label="Industry" value={contact.industry} />}
          {contact.phone && <InfoItem icon={<Phone size={13} />} label="Phone" value={contact.phone} />}
          {contact.email && <InfoItem icon={<Mail size={13} />} label="Email" value={contact.email} />}
          {contact.address && <InfoItem icon={<MapPin size={13} />} label="Address" value={contact.address} />}
          {contact.age != null && <InfoItem icon={<Calendar size={13} />} label="Age" value={`${contact.age} years`} />}
          {contact.birthday && <InfoItem icon={<Calendar size={13} />} label="Birthday" value={contact.birthday} />}
          {(() => {
            const dm = contact.birthday ? parseBirthdayDayMonth(contact.birthday) : null;
            if (!dm || !(Number(contact.birthday_reminder_days) || 0)) return null;
            return (
              <InfoItem
                icon={<Cake size={13} />}
                label="Birthday reminder"
                value={`${contact.birthday_reminder_days} day(s) before — next: ${formatBirthdayCountdown(daysUntilNextBirthday(dm))}`}
              />
            );
          })()}
          {contact.years_known > 0 && <InfoItem icon={<Clock size={13} />} label="Known for" value={`${contact.years_known} year${contact.years_known !== 1 ? 's' : ''}`} />}
        </div>

        {/* Trust & Importance */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 20, background: `color-mix(in srgb, ${trustConfig.color} 10%, transparent)`, color: trustConfig.color, fontWeight: 600 }}>🔒 {trustConfig.label}</span>
          <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 20, background: `color-mix(in srgb, ${impConfig.color} 10%, transparent)`, color: impConfig.color, fontWeight: 600 }}>⭐ {impConfig.label} Importance</span>
          {contact.last_contact_at && <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 20, background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', fontWeight: 600 }}>Last contact: {timeAgo(contact.last_contact_at)}</span>}
        </div>

        {/* How we met */}
        {contact.how_we_met && (
          <Section title="How We Met" icon={<Handshake size={14} />}>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>{contact.how_we_met}</p>
          </Section>
        )}

        {/* How they helped */}
        {contact.how_they_helped && (
          <Section title="How They Helped Me" icon={<Heart size={14} />} color="#ff2d55">
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>{contact.how_they_helped}</p>
          </Section>
        )}

        {/* Notes */}
        {contact.notes && (
          <Section title="Personal Notes" icon={<MessageSquare size={14} />}>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0, whiteSpace: 'pre-wrap' }}>{contact.notes}</p>
          </Section>
        )}

        {/* Tags */}
        {contact.tags && Array.isArray(contact.tags) && contact.tags.length > 0 && (
          <div style={{ marginBottom: 20, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {contact.tags.map((t: string) => (
              <span key={t} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 20, background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>#{t}</span>
            ))}
          </div>
        )}

        {/* Interaction history */}
        <Section title={`Interaction History (${interactions.length})`} icon={<BarChart2 size={14} />}>
          {interactions.length === 0
            ? <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: 0 }}>No interactions logged yet. Click &quot;Log Event&quot; to start tracking.</p>
            : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {interactions.map(it => {
                  const cfg = getInteractionConfig(it.interaction_type);
                  return (
                    <div key={it.id} style={{ display: 'flex', gap: 10, padding: '10px 12px', borderRadius: 10, background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}>
                      <span style={{ fontSize: 18, flexShrink: 0 }}>{cfg.emoji}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{it.title}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            {it.karma_delta !== 0 && (
                              <span style={{ fontSize: 11, fontWeight: 700, color: it.karma_delta > 0 ? '#34c759' : '#ff3b30', display: 'flex', alignItems: 'center', gap: 2 }}>
                                {it.karma_delta > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                                {it.karma_delta > 0 ? '+' : ''}{it.karma_delta}
                              </span>
                            )}
                            <button onClick={() => onDeleteInteraction(it.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 2 }}><X size={12} /></button>
                          </div>
                        </div>
                        {it.description && <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '3px 0 0', lineHeight: 1.4 }}>{it.description}</p>}
                        <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{formatDate(it.interaction_date)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          }
        </Section>

        {/* Danger zone */}
        <div style={{ marginTop: 24, padding: '14px 16px', borderRadius: 12, border: '1px solid color-mix(in srgb, #ff3b30 25%, transparent)', background: 'color-mix(in srgb, #ff3b30 4%, transparent)' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#ff3b30', marginBottom: 8 }}>Danger Zone</div>
          <button onClick={onDelete} style={{ background: 'color-mix(in srgb, #ff3b30 12%, transparent)', border: '1px solid color-mix(in srgb, #ff3b30 30%, transparent)', cursor: 'pointer', padding: '6px 12px', borderRadius: 8, color: '#ff3b30', fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Trash2 size={13} /> Delete Contact
          </button>
        </div>
      </div>
    </div>
  );
}

function InfoItem({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3, color: 'var(--text-tertiary)' }}>{icon}<span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</span></div>
      <div style={{ fontSize: 13, color: 'var(--text-primary)', fontWeight: 500, wordBreak: 'break-word' }}>{value}</div>
    </div>
  );
}

function Section({ title, icon, color, children }: { title: string; icon: React.ReactNode; color?: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, color: color || 'var(--primary)' }}>
        {icon}<span style={{ fontSize: 13, fontWeight: 700 }}>{title}</span>
      </div>
      {children}
    </div>
  );
}

// ── Analytics Panel ───────────────────────────────────────────────────────────

function AnalyticsPanel({ analytics }: { analytics: Analytics | null }) {
  if (!analytics) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}><Loader2 size={24} className="animate-spin" style={{ color: 'var(--primary)' }} /></div>;

  const karmaColor = getKarmaColor(analytics.karma.avg);

  return (
    <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 20, height: '100%', overflowY: 'auto' }}>
      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
        <StatCard label="Total Contacts" value={String(analytics.total)} icon={<Users size={18} />} color="#007aff" />
        <StatCard label="Avg Karma" value={String(analytics.karma.avg)} icon={<Flame size={18} />} color={karmaColor} />
        <StatCard label="Need Attention" value={String(analytics.needs_attention.length)} icon={<AlertCircle size={18} />} color="#ff9500" />
      </div>

      {/* Needs attention */}
      {analytics.needs_attention.length > 0 && (
        <div style={{ borderRadius: 14, background: 'color-mix(in srgb, #ff9500 5%, transparent)', border: '1px solid color-mix(in srgb, #ff9500 20%, transparent)', padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, color: '#ff9500' }}>
            <AlertCircle size={16} /><span style={{ fontWeight: 700, fontSize: 14 }}>Reconnect Needed</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {analytics.needs_attention.map(c => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10, background: 'var(--card-bg)', border: '1px solid var(--border-color)' }}>
                <Avatar name={c.name} size={32} color={getTypeConfig(c.relationship_type).color} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{c.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    {c.last_contact_at ? `Last contact: ${timeAgo(c.last_contact_at)}` : 'Never contacted'}
                  </div>
                </div>
                <span style={{ fontSize: 11, padding: '2px 7px', borderRadius: 20, background: `color-mix(in srgb, ${getImportanceConfig(c.importance).color} 10%, transparent)`, color: getImportanceConfig(c.importance).color, fontWeight: 600 }}>
                  {getImportanceConfig(c.importance).label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top & Low Karma */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, color: '#34c759' }}>
            <Award size={15} /><span style={{ fontWeight: 700, fontSize: 13 }}>Top Karma</span>
          </div>
          {analytics.top_karma.map((c, i) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 14, width: 20, textAlign: 'center' }}>{['🥇','🥈','🥉','4️⃣','5️⃣'][i]}</span>
              <span style={{ flex: 1, fontSize: 13, color: 'var(--text-primary)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: getKarmaColor(c.karma_score) }}>{c.karma_score}</span>
            </div>
          ))}
        </div>
        <div style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, color: '#ff3b30' }}>
            <TrendingDown size={15} /><span style={{ fontWeight: 700, fontSize: 13 }}>Low Karma</span>
          </div>
          {analytics.low_karma.map((c, i) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 13, color: 'var(--text-tertiary)', width: 20, textAlign: 'center' }}>{i+1}.</span>
              <span style={{ flex: 1, fontSize: 13, color: 'var(--text-primary)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: getKarmaColor(c.karma_score) }}>{c.karma_score}</span>
            </div>
          ))}
        </div>
      </div>

      {/* By Type */}
      <div style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', padding: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', marginBottom: 14 }}>By Relationship Type</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {analytics.by_type.map(item => {
            const cfg = RELATIONSHIP_TYPES.find(t => t.value === item.relationship_type);
            const pct = analytics.total > 0 ? Math.round((Number(item.count) / analytics.total) * 100) : 0;
            return (
              <div key={item.relationship_type}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{cfg?.emoji} {cfg?.label || item.relationship_type}</span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>{item.count} ({pct}%)</span>
                </div>
                <div style={{ height: 4, borderRadius: 2, background: 'var(--border-color)', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: cfg?.color || '#007aff', borderRadius: 2, transition: 'width 0.4s' }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Recent interactions */}
      {analytics.recent_interactions.length > 0 && (
        <div style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', padding: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', marginBottom: 14 }}>Recent Activity</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {analytics.recent_interactions.map((it, i) => {
              const cfg = getInteractionConfig(it.interaction_type as InteractionType);
              return (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 16 }}>{cfg.emoji}</span>
                  <div style={{ flex: 1 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{it.name}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}> · {it.title}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {it.karma_delta !== 0 && <span style={{ fontSize: 11, fontWeight: 700, color: it.karma_delta > 0 ? '#34c759' : '#ff3b30' }}>{it.karma_delta > 0 ? '+' : ''}{it.karma_delta}</span>}
                    <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{timeAgo(it.interaction_date)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon, color }: { label: string; value: string; icon: React.ReactNode; color: string }) {
  return (
    <div style={{ borderRadius: 14, background: 'var(--card-bg)', border: '1px solid var(--border-color)', padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, color }}>
        {icon}<span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</span>
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1 }}>{value}</div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

type PanelMode = 'list' | 'detail' | 'add' | 'edit' | 'log_interaction';

export default function RelationshipsPage() {
  return (
    <AuthGuard>
      <RelationshipsInner />
    </AuthGuard>
  );
}

function RelationshipsInner() {
  const router = useRouter();
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();

  const [tab, setTab] = useState<Tab>('contacts');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [contacts, setContacts] = useState<Relationship[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<string>('');
  const [filterImportance, setFilterImportance] = useState<string>('');
  const [showArchived, setShowArchived] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const [panelMode, setPanelMode] = useState<PanelMode>('list');
  const [selectedContact, setSelectedContact] = useState<Relationship | null>(null);
  const [selectedInteractions, setSelectedInteractions] = useState<Interaction[]>([]);
  const [editingContact, setEditingContact] = useState<Relationship | null>(null);
  const [confirmDeleteContactId, setConfirmDeleteContactId] = useState<string | null>(null);

  const loadContacts = useCallback(async () => {
    try {
      const data = await api.relationships.list({
        search: search || undefined,
        type: filterType || undefined,
        importance: filterImportance || undefined,
        archived: showArchived,
      }) as { relationships: Relationship[] };
      setContacts(data.relationships || []);
    } catch (e) { console.error(e); } finally { setLoading(false); }
  }, [search, filterType, filterImportance, showArchived]);

  const loadAnalytics = useCallback(async () => {
    try {
      const data = await api.relationships.analytics() as Analytics;
      setAnalytics(data);
    } catch (e) { console.error(e); }
  }, []);

  useEffect(() => { if (user) { loadContacts(); } }, [user, loadContacts]);
  useEffect(() => { if (user && tab === 'analytics') { loadAnalytics(); } }, [user, tab, loadAnalytics]);

  const openDetail = async (contact: Relationship) => {
    setSelectedContact(contact);
    let cancelled = false;
    try {
      const data = await api.relationships.get(contact.id) as { contact: Relationship; interactions: Interaction[] };
      if (!cancelled) {
        setSelectedContact(data.contact);
        setSelectedInteractions(data.interactions);
        setPanelMode('detail');
      }
    } catch (e) {
      if (!cancelled) {
        console.error(e);
        setPanelMode('detail');
      }
    }
    return () => { cancelled = true; };
  };

  const saveContact = async (form: ContactFormData) => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        ...form,
        age: form.age !== '' && form.age != null ? Number(form.age) : null,
        years_known: Number(form.years_known),
        tags: form.tags ? form.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
        birthday_reminder_days: Math.max(0, Math.min(90, Number(form.birthday_reminder_days) || 0)),
      };
      if (editingContact) {
        await api.relationships.update(editingContact.id, body);
      } else {
        await api.relationships.create(body);
      }
      await loadContacts();
      setPanelMode('list');
      setEditingContact(null);
    } catch (e) { console.error(e); } finally { setSaving(false); }
  };

  const deleteContact = (id: string) => {
    setConfirmDeleteContactId(id);
  };

  const confirmDeleteContact = async () => {
    if (!confirmDeleteContactId) return;
    try {
      await api.relationships.delete(confirmDeleteContactId);
      await loadContacts();
      setPanelMode('list');
      setSelectedContact(null);
    } catch (e) { console.error(e); }
    setConfirmDeleteContactId(null);
  };

  const logInteraction = async (data: { interaction_type: InteractionType; title: string; description: string; karma_delta: number; interaction_date: string }) => {
    if (!selectedContact) return;
    setSaving(true);
    try {
      await api.relationships.createInteraction(selectedContact.id, data as Record<string, unknown>);
      await openDetail(selectedContact);
      await loadContacts();
      setPanelMode('detail');
    } catch (e) { console.error(e); } finally { setSaving(false); }
  };

  const deleteInteraction = async (iid: string) => {
    if (!selectedContact) return;
    try {
      await api.relationships.deleteInteraction(selectedContact.id, iid);
      await openDetail(selectedContact);
    } catch (e) { console.error(e); }
  };

  // API already filters by search/type/importance — use contacts directly
  const filteredContacts = contacts;
  useBirthdayNotifications(filteredContacts);

  return (
    <>
      <style>{`
        .contact-card-hover:hover { transform: translateY(-1px); box-shadow: 0 4px 20px var(--shadow-color); border-color: var(--primary) !important; }
        .form-field-wrap input, .form-field-wrap select, .form-field-wrap textarea {
          width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border-color);
          background: var(--sidebar-hover); color: var(--text-primary); font-size: 13px; outline: none;
          transition: border-color 0.15s;
        }
        .form-field-wrap input:focus, .form-field-wrap select:focus, .form-field-wrap textarea:focus {
          border-color: var(--primary);
        }
        .form-field-wrap textarea { resize: vertical; }
        .ai-chat-md p { margin: 0 0 6px; }
        .ai-chat-md ul, .ai-chat-md ol { margin: 4px 0 4px 18px; padding: 0; }
        .ai-chat-md li { margin-bottom: 2px; }
        .ai-chat-md strong { font-weight: 700; }
        .ai-chat-md code { background: var(--sidebar-hover); border-radius: 4px; padding: 1px 4px; font-size: 12px; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes pulse { 0%, 100% { opacity: 0.4; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1.2); } }
      `}</style>

      <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: 'var(--bg-primary)', paddingRight: 60 }}>
        {/* Left: Main area */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
          {/* Top bar */}
          <div style={{ padding: '16px 24px 0', borderBottom: '1px solid var(--border-color)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
              <button
                type="button"
                onClick={() => router.push(getWorkspaceUrl(currentWorkspace) || '/workspaces')}
                title="Home (workspace)"
                style={{
                  display: 'flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 10,
                  border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)', cursor: 'pointer',
                  color: 'var(--text-secondary)', fontSize: 12, fontWeight: 600,
                }}
              >
                <Home size={14} /> Home
              </button>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: 'color-mix(in srgb, #ff6b35 15%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1.5px solid color-mix(in srgb, #ff6b35 30%, transparent)' }}>
                <Users size={18} style={{ color: '#ff6b35' }} />
              </div>
              <div>
                <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.2 }}>Relationships</h1>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-tertiary)' }}>{contacts.length} contacts</p>
              </div>
              <button
                onClick={() => { setEditingContact(null); setPanelMode('add'); }}
                style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, border: 'none', background: '#ff6b35', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                <Plus size={15} /> Add Contact
              </button>
            </div>

            {/* Tabs */}
            <div style={{ display: 'flex', gap: 2, marginBottom: 0 }}>
              {(['contacts', 'analytics'] as Tab[]).map(t => (
                <button key={t} onClick={() => setTab(t)}
                  style={{ padding: '8px 16px', border: 'none', background: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: tab === t ? 'var(--primary)' : 'var(--text-tertiary)', borderBottom: `2px solid ${tab === t ? 'var(--primary)' : 'transparent'}`, transition: 'all 0.15s', display: 'flex', alignItems: 'center', gap: 6 }}>
                  {t === 'contacts' && <><Users size={14} /> Contacts</>}
                  {t === 'analytics' && <><BarChart2 size={14} /> Analytics</>}
                </button>
              ))}
            </div>
          </div>

          {/* Content */}
          <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            {tab === 'analytics' && (
              <AnalyticsPanel analytics={analytics} />
            )}
            {tab === 'contacts' && (
              <>
                {/* Search + filter bar */}
                <div style={{ padding: '12px 24px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
                  <div style={{ flex: 1, minWidth: 200, display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderRadius: 10, background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}>
                    <Search size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search contacts..." style={{ background: 'none', border: 'none', outline: 'none', fontSize: 13, color: 'var(--text-primary)', flex: 1 }} />
                    {search && <button onClick={() => setSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 0 }}><X size={13} /></button>}
                  </div>
                  <button onClick={() => setShowFilters(f => !f)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, border: `1px solid ${showFilters ? 'var(--primary)' : 'var(--border-color)'}`, background: showFilters ? 'color-mix(in srgb, var(--primary) 8%, transparent)' : 'var(--sidebar-hover)', color: showFilters ? 'var(--primary)' : 'var(--text-secondary)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                    <Filter size={13} /> Filters {showFilters ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(['grid', 'list'] as ViewMode[]).map(v => (
                      <button key={v} onClick={() => setViewMode(v)} style={{ padding: '7px 10px', borderRadius: 8, border: `1px solid ${viewMode === v ? 'var(--primary)' : 'var(--border-color)'}`, background: viewMode === v ? 'color-mix(in srgb, var(--primary) 10%, transparent)' : 'var(--sidebar-hover)', cursor: 'pointer', color: viewMode === v ? 'var(--primary)' : 'var(--text-tertiary)', fontSize: 12 }}>
                        {v === 'grid' ? <LayoutGrid size={13} /> : <List size={13} />}
                      </button>
                    ))}
                  </div>
                </div>

                {showFilters && (
                  <div style={{ padding: '10px 24px', borderBottom: '1px solid var(--border-color)', display: 'flex', gap: 10, flexWrap: 'wrap', background: 'var(--sidebar-hover)', flexShrink: 0 }}>
                    <select value={filterType} onChange={e => setFilterType(e.target.value)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: 12, cursor: 'pointer' }}>
                      <option value="">All Types</option>
                      {RELATIONSHIP_TYPES.map(t => <option key={t.value} value={t.value}>{t.emoji} {t.label}</option>)}
                    </select>
                    <select value={filterImportance} onChange={e => setFilterImportance(e.target.value)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: 12, cursor: 'pointer' }}>
                      <option value="">All Importance</option>
                      {IMPORTANCE_LEVELS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
                    </select>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} />
                      Show archived
                    </label>
                    {(filterType || filterImportance) && (
                      <button onClick={() => { setFilterType(''); setFilterImportance(''); }} style={{ padding: '6px 10px', borderRadius: 8, border: 'none', background: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: 12 }}>Clear filters</button>
                    )}
                  </div>
                )}

                <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
                  {loading
                    ? <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 200 }}><Loader2 size={28} className="animate-spin" style={{ color: 'var(--primary)' }} /></div>
                    : filteredContacts.length === 0
                      ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                          <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center' }}>
                            <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                              <circle cx="9" cy="7" r="4" />
                              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                            </svg>
                          </div>
                          <div style={{ fontWeight: 700, fontSize: 18, color: 'var(--text-primary)', marginBottom: 6 }}>
                            {search || filterType || filterImportance ? 'No contacts found' : 'No contacts yet'}
                          </div>
                          <p style={{ fontSize: 13, color: 'var(--text-tertiary)', marginBottom: 20 }}>
                            {search || filterType || filterImportance ? 'Try adjusting your filters.' : 'Start building your smart contact book.'}
                          </p>
                          {!search && !filterType && !filterImportance && (
                            <button onClick={() => { setEditingContact(null); setPanelMode('add'); }}
                              style={{ padding: '10px 20px', borderRadius: 10, border: 'none', background: '#ff6b35', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <Plus size={15} /> Add First Contact
                            </button>
                          )}
                        </div>
                      )
                      : viewMode === 'grid'
                        ? (
                          <>
                            <UpcomingBirthdaysPanel contacts={filteredContacts} onSelect={c => { void openDetail(c); }} />
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
                              {filteredContacts.map(c => (
                                <ContactCard key={c.id} contact={c} viewMode={viewMode}
                                  onClick={() => openDetail(c)}
                                  onEdit={() => { setEditingContact(c); setPanelMode('edit'); }}
                                  onDelete={() => deleteContact(c.id)}
                                />
                              ))}
                            </div>
                          </>
                        )
                        : (
                          <>
                            <UpcomingBirthdaysPanel contacts={filteredContacts} onSelect={c => { void openDetail(c); }} />
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              {filteredContacts.map(c => (
                                <ContactCard key={c.id} contact={c} viewMode={viewMode}
                                  onClick={() => openDetail(c)}
                                  onEdit={() => { setEditingContact(c); setPanelMode('edit'); }}
                                  onDelete={() => deleteContact(c.id)}
                                />
                              ))}
                            </div>
                          </>
                        )
                  }
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right side panel */}
        {(panelMode === 'detail' || panelMode === 'add' || panelMode === 'edit' || panelMode === 'log_interaction') && (
          <div style={{ width: 400, maxWidth: '40vw', borderLeft: '1px solid var(--border-color)', background: 'var(--card-bg)', display: 'flex', flexDirection: 'column', overflow: 'hidden', flexShrink: 0 }}>
            {/* Panel header */}
            <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>
                {panelMode === 'add' && 'Add Contact'}
                {panelMode === 'edit' && 'Edit Contact'}
                {panelMode === 'log_interaction' && 'Log Interaction'}
                {panelMode === 'detail' && selectedContact?.name}
              </span>
              <button onClick={() => { setPanelMode('list'); setSelectedContact(null); setEditingContact(null); }}
                style={{ marginLeft: 'auto', background: 'var(--sidebar-hover)', border: 'none', cursor: 'pointer', padding: 5, borderRadius: 6, color: 'var(--text-tertiary)' }}>
                <X size={14} />
              </button>
            </div>

            <div style={{ flex: 1, overflow: 'hidden', padding: panelMode === 'detail' ? 0 : '16px 20px' }}>
              {panelMode === 'detail' && selectedContact && (
                <ContactDetail
                  contact={selectedContact}
                  interactions={selectedInteractions}
                  onBack={() => setPanelMode('list')}
                  onEdit={() => { setEditingContact(selectedContact); setPanelMode('edit'); }}
                  onLogInteraction={() => setPanelMode('log_interaction')}
                  onDeleteInteraction={deleteInteraction}
                  onDelete={() => deleteContact(selectedContact.id)}
                />
              )}
              {(panelMode === 'add' || panelMode === 'edit') && (
                <ContactForm
                  key={editingContact?.id ?? 'new'}
                  initial={editingContact ? {
                    name: editingContact.name, relationship_type: editingContact.relationship_type,
                    age: editingContact.age != null ? String(editingContact.age) : '', birthday: editingContact.birthday,
                    phone: editingContact.phone, email: editingContact.email, address: editingContact.address,
                    avatar: editingContact.avatar, occupation: editingContact.occupation, industry: editingContact.industry,
                    years_known: String(editingContact.years_known), how_we_met: editingContact.how_we_met,
                    notes: editingContact.notes, how_they_helped: editingContact.how_they_helped,
                    importance: editingContact.importance, trust_level: editingContact.trust_level,
                    tags: Array.isArray(editingContact.tags) ? editingContact.tags.join(', ') : '',
                    birthday_reminder_days: String(Number(editingContact.birthday_reminder_days) || 0),
                  } : undefined}
                  onSave={saveContact}
                  onCancel={() => { setPanelMode(editingContact ? 'detail' : 'list'); setEditingContact(null); }}
                  saving={saving}
                />
              )}
              {panelMode === 'log_interaction' && selectedContact && (
                <LogInteractionForm
                  onSave={logInteraction}
                  onCancel={() => setPanelMode('detail')}
                  saving={saving}
                />
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmDeleteContactId !== null}
        title="Delete contact?"
        message="This contact and all their interaction history will be permanently deleted. This cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => { void confirmDeleteContact(); }}
        onCancel={() => setConfirmDeleteContactId(null)}
      />
    </>
  );
}
