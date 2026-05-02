'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import {
  CheckSquare, Zap, Users, Brain, ArrowRight, LayoutDashboard, Calendar, Kanban,
  Bot, Heart, DollarSign, Clock, ShieldCheck, History, Link as LinkIcon, Repeat,
  Layers, Globe, Share2, Database, Bell, Target, Star, BarChart2,
  ListTodo, FileText, Wallet, TrendingUp, Focus, Fingerprint, Lock, EyeOff, Server,
  Sparkles, ChevronRight, Play, Check, MousePointerClick,
  Monitor, Smartphone, Laptop, Apple,
} from 'lucide-react';

/* ─── Scroll-reveal hook ──────────────────────────────────────────────── */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { el.classList.add('landed'); io.unobserve(el); } },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}
function Reveal({ children, className = '', delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useReveal();
  return (
    <div
      ref={ref}
      className={`reveal-up ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

/* ─── Animated counter ────────────────────────────────────────────────── */
function Counter({ value, suffix = '' }: { value: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start = 0;
    const duration = 1200;
    const step = (ts: number) => {
      if (!start) start = ts;
      const p = Math.min((ts - start) / duration, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(value * ease) + suffix;
      if (p < 1) requestAnimationFrame(step);
    };
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { requestAnimationFrame(step); io.unobserve(el); }
    }, { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [value, suffix]);
  return <span ref={ref}>0{suffix}</span>;
}

/* ─── Feature bento card ──────────────────────────────────────────────── */
function BentoCard({ icon, title, desc, accent, span = 1 }: {
  icon: React.ReactNode; title: string; desc: string; accent: string; span?: number;
}) {
  return (
    <div
      className={`group relative rounded-2xl border p-6 transition-all duration-300 hover:shadow-xl hover:-translate-y-0.5 overflow-hidden ${span === 2 ? 'sm:col-span-2' : ''}`}
      style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}
    >
      <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"
        style={{ background: `color-mix(in srgb, ${accent} 6%, transparent)` }}
      />
      <div className="relative z-[1]">
        <div
          className="w-11 h-11 rounded-xl flex items-center justify-center mb-4 transition-transform duration-300 group-hover:scale-110"
          style={{ background: `color-mix(in srgb, ${accent} 12%, transparent)`, color: accent }}
        >
          {icon}
        </div>
        <h4 className="text-[15px] font-semibold mb-1.5 tracking-tight">{title}</h4>
        <p className="text-[13px] leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>{desc}</p>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();

  useEffect(() => {
    if (authLoading || wsLoading) return;
    if (user && currentWorkspace) {
      router.replace(getWorkspaceUrl(currentWorkspace));
    }
  }, [authLoading, wsLoading, user, currentWorkspace, router]);

  /* Radial hover glow for bento cards */
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const card = (e.target as HTMLElement).closest('.group');
      if (!card) return;
      const r = card.getBoundingClientRect();
      (card as HTMLElement).style.setProperty('--mouse-x', `${e.clientX - r.left}px`);
      (card as HTMLElement).style.setProperty('--mouse-y', `${e.clientY - r.top}px`);
    };
    document.addEventListener('mousemove', handler);
    return () => document.removeEventListener('mousemove', handler);
  }, []);

  if (authLoading || wsLoading) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </div>
        </div>
      </div>
    );
  }

  if (user && !currentWorkspace) {
    router.replace('/workspaces');
    return null;
  }

  return (
    <div className="min-h-screen overflow-x-hidden" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
      {/* ── inline styles for animations ── */}
      <style>{`
        .reveal-up{opacity:0;transform:translateY(28px);transition:opacity .7s cubic-bezier(.16,1,.3,1),transform .7s cubic-bezier(.16,1,.3,1)}
        .reveal-up.landed{opacity:1;transform:translateY(0)}
      `}</style>

      {/* ═══════════ NAV ═══════════ */}
      <header
        className="fixed-header-full fixed top-0 inset-x-0 z-50 border-b"
        style={{
          background: 'color-mix(in srgb, var(--background) 80%, transparent)',
          backdropFilter: 'blur(16px) saturate(180%)',
          WebkitBackdropFilter: 'blur(16px) saturate(180%)',
          borderColor: 'color-mix(in srgb, var(--border-color) 60%, transparent)',
        }}
      >
        <div className="max-w-[1200px] mx-auto px-6 h-[56px] flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-8 h-8 rounded-[10px] flex items-center justify-center bg-[var(--primary)] shadow-lg shadow-[var(--primary)]/20 transition-transform group-hover:scale-105">
              <CheckSquare className="w-4 h-4 text-white" />
            </div>
            <span className="text-[16px] font-bold tracking-tight">MaverNote</span>
          </Link>
          <nav className="flex items-center gap-2">
            <Link
              href="/login"
              className="text-[13px] font-medium px-4 py-2 rounded-xl transition-all hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="text-[13px] font-semibold px-5 py-2 rounded-xl text-white transition-all hover:brightness-110 shadow-lg shadow-[var(--primary)]/25"
              style={{ background: 'var(--primary)' }}
            >
              Get started free
            </Link>
          </nav>
        </div>
      </header>

      {/* ═══════════ HERO ═══════════ */}
      <section className="relative pt-32 pb-4 sm:pt-44 sm:pb-8">
        <div className="max-w-[1200px] mx-auto px-6 text-center">
          <Reveal>
            <div className="shimmer-text text-[40px] font-extrabold tracking-[0.15em] uppercase mb-8">
              MaverNote
            </div>
          </Reveal>

          <Reveal delay={80}>
            <h1 className="text-[clamp(38px,7vw,72px)] font-extrabold tracking-[-0.035em] leading-[1.08] mb-6">
              Manage everything.
              <br />
              <span style={{ color: 'var(--primary)' }}>
                Think clearly.
              </span>
            </h1>
          </Reveal>

          <Reveal delay={160}>
            <p className="text-[17px] sm:text-[19px] max-w-[580px] mx-auto mb-11 leading-[1.75]" style={{ color: 'var(--text-secondary)' }}>
              Tasks, docs, finance, life goals, and relationships — all in one AI-powered workspace. Built for people who ship.
            </p>
          </Reveal>

          <Reveal delay={240}>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-5">
              <Link
                href="/register"
                className="inline-flex items-center gap-2.5 text-[15px] font-semibold px-8 py-3.5 rounded-2xl text-white transition-all hover:opacity-90 shadow-lg"
                style={{ background: 'var(--primary)' }}
              >
                Start for free
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 text-[14px] font-medium px-7 py-3.5 rounded-2xl border transition-all hover:bg-[var(--sidebar-hover)]"
                style={{ color: 'var(--text-primary)', borderColor: 'var(--border-color)' }}
              >
                <Play className="w-3.5 h-3.5" style={{ color: 'var(--primary)' }} />
                Sign in to workspace
              </Link>
            </div>
            <p className="text-[12px] flex items-center justify-center gap-4" style={{ color: 'var(--text-tertiary)' }}>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> Freemium</span>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> Open Source</span>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> GDPR compliant</span>
            </p>
          </Reveal>
        </div>
      </section>

      {/* ═══════════ APP PREVIEW ═══════════ */}
      <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-28">
        <Reveal delay={300}>
          <div className="grid lg:grid-cols-5 gap-4" style={{ minHeight: 380, background: 'var(--card-bg-solid)', borderRadius: 24, padding: 20, boxShadow: '0 8px 40px rgba(0,0,0,0.10), 0 2px 12px rgba(0,0,0,0.06)', border: '1px solid var(--border-color)' }}>
            {/* ── Main: Table View ── */}
            <div
              className="lg:col-span-3 rounded-2xl border overflow-hidden flex flex-col"
              style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
            >
              {/* Titlebar */}
              <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex gap-1.5">
                  <div className="w-[10px] h-[10px] rounded-full bg-[#ff5f57]" />
                  <div className="w-[10px] h-[10px] rounded-full bg-[#febc2e]" />
                  <div className="w-[10px] h-[10px] rounded-full bg-[#28c840]" />
                </div>
                <div className="flex-1 flex justify-center">
                  <span className="text-[10px] font-medium px-3 py-0.5 rounded-md" style={{ background: 'var(--background)', color: 'var(--text-tertiary)' }}>mavernote.com</span>
                </div>
              </div>
              {/* Toolbar */}
              <div className="flex items-center justify-between px-4 py-2.5 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-bold">Master Hub</span>
                  <span className="text-[9px] px-2 py-0.5 rounded-full font-semibold" style={{ background: 'color-mix(in srgb, var(--primary) 10%, transparent)', color: 'var(--primary)' }}>5 tasks</span>
                </div>
                <div className="flex items-center gap-1">
                  {['Table', 'Kanban', 'Calendar', 'Gantt'].map((v, i) => (
                    <span
                      key={v}
                      className="text-[9px] px-2 py-0.5 rounded-md font-semibold"
                      style={{
                        background: i === 0 ? 'var(--primary)' : 'transparent',
                        color: i === 0 ? 'white' : 'var(--text-tertiary)',
                      }}
                    >
                      {v}
                    </span>
                  ))}
                </div>
              </div>
              {/* Task rows */}
              <div className="flex-1 p-3 flex flex-col gap-1.5 overflow-hidden">
                {[
                  { title: 'Design new onboarding flow', status: 'In process', priority: 'High', pColor: '#ff9500', assignee: 'VT' },
                  { title: 'Write API documentation', status: 'Todo', priority: 'Medium', pColor: '#007aff', assignee: 'AN' },
                  { title: 'Set up CI/CD pipeline', status: 'Done', priority: 'High', pColor: '#ff9500', assignee: 'VT' },
                  { title: 'Review Q2 metrics report', status: 'Todo', priority: 'Low', pColor: '#8e8e93', assignee: 'KL' },
                  { title: 'Prepare sprint retrospective', status: 'In process', priority: 'Medium', pColor: '#007aff', assignee: 'AN' },
                ].map((task) => (
                  <div
                    key={task.title}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-lg border"
                    style={{ borderColor: 'var(--border-color)', background: 'var(--background)' }}
                  >
                    <div
                      className="w-4 h-4 rounded-[5px] border-[1.5px] flex-shrink-0 flex items-center justify-center"
                      style={{
                        borderColor: task.status === 'Done' ? 'var(--primary)' : 'var(--border-color)',
                        background: task.status === 'Done' ? 'var(--primary)' : 'transparent',
                      }}
                    >
                      {task.status === 'Done' && <Check className="w-2.5 h-2.5 text-white" strokeWidth={3} />}
                    </div>
                    <span className="text-[11px] font-medium flex-1 truncate" style={{
                      color: task.status === 'Done' ? 'var(--text-tertiary)' : 'var(--text-primary)',
                      textDecoration: task.status === 'Done' ? 'line-through' : 'none',
                    }}>
                      {task.title}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold"
                      style={{ color: task.pColor, background: `color-mix(in srgb, ${task.pColor} 10%, transparent)` }}>
                      {task.priority}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded font-medium"
                      style={{
                        color: task.status === 'Done' ? '#34c759' : task.status === 'In process' ? '#ff9500' : 'var(--text-tertiary)',
                        background: task.status === 'Done' ? 'color-mix(in srgb, #34c759 10%, transparent)' : task.status === 'In process' ? 'color-mix(in srgb, #ff9500 10%, transparent)' : 'var(--sidebar-hover)',
                      }}>
                      {task.status}
                    </span>
                    <div className="w-5 h-5 rounded-full flex items-center justify-center text-[8px] font-bold text-white flex-shrink-0" style={{ background: 'var(--primary)' }}>{task.assignee}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* ── Right column: 2 stacked panels ── */}
            <div className="lg:col-span-2 flex flex-col gap-4">
              {/* Kanban mini */}
              <div
                className="flex-1 rounded-2xl border p-4 flex flex-col"
                style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Kanban className="w-3.5 h-3.5" style={{ color: 'var(--primary)' }} />
                    <span className="text-[11px] font-bold">Kanban View</span>
                  </div>
                  <span className="text-[9px] font-medium px-2 py-0.5 rounded-md" style={{ background: 'var(--background)', color: 'var(--text-tertiary)' }}>3 columns</span>
                </div>
                <div className="flex gap-2 flex-1 min-h-0">
                  {[
                    { col: 'Todo', color: 'var(--text-tertiary)', items: ['Research competitors', 'Write blog post'] },
                    { col: 'In progress', color: '#ff9500', items: ['Design system v2', 'User interviews'] },
                    { col: 'Done', color: '#34c759', items: ['Setup repo', 'Define OKRs', 'Wireframes'] },
                  ].map((c) => (
                    <div key={c.col} className="flex-1 flex flex-col gap-1.5 min-w-0">
                      <div className="flex items-center gap-1.5 mb-1">
                        <div className="w-1.5 h-1.5 rounded-full" style={{ background: c.color }} />
                        <span className="text-[9px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>{c.col}</span>
                        <span className="text-[8px] font-semibold ml-auto" style={{ color: 'var(--text-tertiary)' }}>{c.items.length}</span>
                      </div>
                      {c.items.map((item) => (
                        <div
                          key={item}
                          className="px-2 py-1.5 rounded-lg border text-[9px] font-medium truncate"
                          style={{ borderColor: 'var(--border-color)', background: 'var(--background)', color: 'var(--text-primary)' }}
                        >
                          {item}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>

              {/* AI Quick Capture */}
              <div
                className="rounded-2xl border p-4"
                style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
              >
                <div className="flex items-center gap-2 mb-3">
                  <Brain className="w-3.5 h-3.5" style={{ color: 'var(--primary)' }} />
                  <span className="text-[11px] font-bold">AI Quick Capture</span>
                </div>
                <div
                  className="rounded-xl border px-3 py-2.5 mb-2.5 text-[11px]"
                  style={{ borderColor: 'var(--border-color)', background: 'var(--background)', color: 'var(--text-secondary)' }}
                >
                  &quot;Review Q3 budget with Ana by Friday, high priority&quot;
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Review Q3 budget', icon: '✓', color: 'var(--primary)' },
                    { label: 'Ana', icon: '👤', color: '#5856d6' },
                    { label: 'Friday', icon: '📅', color: '#ff9500' },
                    { label: 'High', icon: '⚡', color: '#ff3b30' },
                  ].map((tag) => (
                    <span
                      key={tag.label}
                      className="inline-flex items-center gap-1 text-[9px] font-semibold px-2 py-0.5 rounded-md"
                      style={{ color: tag.color, background: `color-mix(in srgb, ${tag.color} 10%, transparent)` }}
                    >
                      {tag.icon} {tag.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ SOCIAL PROOF NUMBERS ═══════════ */}
      <section className="max-w-[1200px] mx-auto px-6 pb-24">
        <Reveal>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
            {[
              { value: 8, suffix: '+', label: 'View modes' },
              { value: 5, suffix: '', label: 'AI assistants' },
              { value: 6, suffix: '', label: 'Platforms', display: 'Web+5' },
              { value: 0, suffix: '', label: 'Data sold', display: 'Zero' },
            ].map((s) => (
              <div key={s.label} className="text-center py-6 px-4 rounded-2xl border" style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}>
                <div className="text-[36px] font-extrabold tracking-tight mb-1" style={{ color: 'var(--primary)' }}>
                  {s.display || <Counter value={s.value} suffix={s.suffix} />}
                </div>
                <div className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>{s.label}</div>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ═══════════ FEATURES — BENTO GRID ═══════════ */}
      <section className="max-w-[1200px] mx-auto px-6 pb-28">
        {/* AI section */}
        <Reveal>
          <div className="text-center mb-14">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest mb-4 px-3.5 py-1.5 rounded-full border"
              style={{ color: '#af52de', borderColor: 'color-mix(in srgb, #af52de 25%, transparent)', background: 'color-mix(in srgb, #af52de 6%, transparent)' }}>
              <Brain className="w-3.5 h-3.5" />
              AI-Powered
            </div>
            <h2 className="text-[36px] sm:text-[44px] font-extrabold tracking-[-0.02em] mb-4">Intelligence built in, not bolted on</h2>
            <p className="text-[17px] max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Every part of MaverNote is enhanced by AI — from capturing tasks to managing money to nurturing relationships.
            </p>
          </div>
        </Reveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-20">
          {[
            { icon: <Brain className="w-5 h-5" />, title: 'AI Quick Capture', desc: 'Type naturally. AI extracts title, priority, deadline, and assignee in real time.', accent: '#af52de', span: 2 },
            { icon: <Bot className="w-5 h-5" />, title: 'AI Agents', desc: 'Custom AI assistants for any workflow — summaries, analysis, and automated reasoning.', accent: '#007aff' },
            { icon: <Bell className="w-5 h-5" />, title: 'Smart Reminders', desc: 'Context-aware reminders that adapt to your schedule and priorities.', accent: '#ff9500' },
            { icon: <Wallet className="w-5 h-5" />, title: 'Money AI', desc: 'Chat with your financial data — ask about patterns, budgets, and forecasts.', accent: '#34c759' },
            { icon: <Heart className="w-5 h-5" />, title: 'Relationship AI', desc: 'Track interactions and get AI-powered insights on your connections.', accent: '#ff2d55' },
          ].map((f, i) => (
            <Reveal key={f.title} delay={i * 60}>
              <BentoCard {...f} />
            </Reveal>
          ))}
        </div>

        {/* Task Management section */}
        <Reveal>
          <div className="text-center mb-14">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest mb-4 px-3.5 py-1.5 rounded-full border"
              style={{ color: 'var(--primary)', borderColor: 'color-mix(in srgb, var(--primary) 25%, transparent)', background: 'color-mix(in srgb, var(--primary) 6%, transparent)' }}>
              <Kanban className="w-3.5 h-3.5" />
              Task Management
            </div>
            <h2 className="text-[36px] sm:text-[44px] font-extrabold tracking-[-0.02em] mb-4">Every view you need. Zero clutter.</h2>
            <p className="text-[17px] max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Kanban, Table, Gantt, Calendar, Eisenhower Matrix, Today Focus — switch instantly, never lose context.
            </p>
          </div>
        </Reveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-20">
          {[
            { icon: <Kanban className="w-5 h-5" />, title: '8 Flexible Views', desc: 'Kanban, Table, Gantt, Calendar, Deadline, Eisenhower, Today Focus, and Smart Groups.', accent: '#007aff', span: 2 },
            { icon: <Focus className="w-5 h-5" />, title: 'Today Focus', desc: 'Zero-distraction view showing only today\'s tasks. Perfect for deep work.', accent: '#ff9500' },
            { icon: <Layers className="w-5 h-5" />, title: 'Agile Sprints', desc: 'Sprint planning, capacity tracking, velocity charts, and retrospective tools.', accent: '#5856d6' },
            { icon: <LinkIcon className="w-5 h-5" />, title: 'Dependencies', desc: 'Blocks, blocked-by, and relates-to connections with visual graphs.', accent: '#af52de' },
            { icon: <Repeat className="w-5 h-5" />, title: 'Recurring Engine', desc: 'Daily, weekly, monthly, or custom intervals — tasks that create themselves.', accent: '#34c759' },
            { icon: <ListTodo className="w-5 h-5" />, title: 'Subtask Nesting', desc: 'Infinite nesting with full inheritance. Break any project down cleanly.', accent: '#ff6b35' },
          ].map((f, i) => (
            <Reveal key={f.title} delay={i * 60}>
              <BentoCard {...f} />
            </Reveal>
          ))}
        </div>

        {/* Docs & Collaboration section */}
        <Reveal>
          <div className="text-center mb-14">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest mb-4 px-3.5 py-1.5 rounded-full border"
              style={{ color: '#ff6b35', borderColor: 'color-mix(in srgb, #ff6b35 25%, transparent)', background: 'color-mix(in srgb, #ff6b35 6%, transparent)' }}>
              <FileText className="w-3.5 h-3.5" />
              Docs & Collaboration
            </div>
            <h2 className="text-[36px] sm:text-[44px] font-extrabold tracking-[-0.02em] mb-4">Write together, ship together</h2>
            <p className="text-[17px] max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Real-time collaborative documents, rich text editing, and granular sharing — all inside your workspace.
            </p>
          </div>
        </Reveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-20">
          {[
            { icon: <Globe className="w-5 h-5" />, title: 'Live Collaboration', desc: 'Google Docs-style editing with Yjs. See cursors, edits, and presence in real time.', accent: '#007aff', span: 2 },
            { icon: <FileText className="w-5 h-5" />, title: 'Rich Text Editor', desc: 'Headings, lists, code blocks, images, tables, and inline formatting.', accent: '#ff6b35' },
            { icon: <Share2 className="w-5 h-5" />, title: 'Granular Sharing', desc: 'Publish with secure links — viewer, editor, or custom access per document.', accent: '#5856d6' },
            { icon: <Users className="w-5 h-5" />, title: 'Workspaces & Teams', desc: 'Multi-tenant with role-based access: Owner, Admin, Editor, and Viewer.', accent: '#34c759' },
            { icon: <Zap className="w-5 h-5" />, title: 'Keyboard First', desc: 'Comprehensive shortcuts across every view — built for speed.', accent: '#ff9500' },
          ].map((f, i) => (
            <Reveal key={f.title} delay={i * 60}>
              <BentoCard {...f} />
            </Reveal>
          ))}
        </div>

        {/* Life & Finance section */}
        <Reveal>
          <div className="text-center mb-14">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest mb-4 px-3.5 py-1.5 rounded-full border"
              style={{ color: '#34c759', borderColor: 'color-mix(in srgb, #34c759 25%, transparent)', background: 'color-mix(in srgb, #34c759 6%, transparent)' }}>
              <Heart className="w-3.5 h-3.5" />
              Life & Finance
            </div>
            <h2 className="text-[36px] sm:text-[44px] font-extrabold tracking-[-0.02em] mb-4">Beyond tasks — your whole life, organized</h2>
            <p className="text-[17px] max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Track finances, visualize your life in weeks, nurture relationships, and define your life goals.
            </p>
          </div>
        </Reveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-20">
          {[
            { icon: <DollarSign className="w-5 h-5" />, title: 'Finance Tracker', desc: 'Income, expenses, categories, budgets, and AI-powered spending insights.', accent: '#34c759' },
            { icon: <TrendingUp className="w-5 h-5" />, title: 'Money Analytics', desc: 'Visual dashboards, trends, budget vs. actual, and savings goals.', accent: '#007aff' },
            { icon: <Target className="w-5 h-5" />, title: 'Financial Jars', desc: 'Set savings targets, allocate income, and track assets and debts.', accent: '#ff9500' },
            { icon: <Calendar className="w-5 h-5" />, title: 'Life Calendar', desc: 'Visualize your life in weeks — a powerful perspective on what matters.', accent: '#af52de' },
            { icon: <Star className="w-5 h-5" />, title: 'Manifest & Goals', desc: 'Life goals, affirmations, and bucket list in a dedicated personal space.', accent: '#ff2d55' },
            { icon: <Heart className="w-5 h-5" />, title: 'Relationships', desc: 'Track contacts, log interactions, and nurture connections that matter.', accent: '#ff6b35' },
            { icon: <Clock className="w-5 h-5" />, title: 'Time Visual', desc: 'Schedule and replay your day visually — see exactly where time goes.', accent: '#5856d6' },
            { icon: <BarChart2 className="w-5 h-5" />, title: 'Dashboard', desc: 'Completion rates, overdue counts, velocity, and risk alerts.', accent: '#007aff', span: 2 },
          ].map((f, i) => (
            <Reveal key={f.title} delay={i * 50}>
              <BentoCard {...f} />
            </Reveal>
          ))}
        </div>
      </section>

      {/* ═══════════ PRIVACY / GDPR ═══════════ */}
      <section className="py-24" style={{ background: 'color-mix(in srgb, #22c55e 3%, var(--background))' }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <Reveal>
            <div className="text-center mb-14">
              <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest mb-4 px-3.5 py-1.5 rounded-full border"
                style={{ color: '#22c55e', borderColor: '#22c55e', background: 'color-mix(in srgb, #22c55e 8%, transparent)' }}>
                <ShieldCheck className="w-3.5 h-3.5" />
                Privacy First · GDPR Compliant
              </div>
              <h2 className="text-[36px] sm:text-[44px] font-extrabold tracking-[-0.02em] mb-4">Your data belongs to you. Full stop.</h2>
              <p className="text-[17px] max-w-2xl mx-auto leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                We are a tool, not a data broker. We never collect, sell, or share your personal data — ever.
              </p>
            </div>
          </Reveal>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-10">
            {[
              { icon: <EyeOff className="w-5 h-5" />, title: 'Zero tracking', desc: 'No behavior tracking. No data mining. No AI training on your data.' },
              { icon: <Lock className="w-5 h-5" />, title: 'AES-256 at rest', desc: 'All workspace data encrypted at rest with military-grade encryption.' },
              { icon: <Globe className="w-5 h-5" />, title: 'TLS 1.3 in transit', desc: 'Every connection protected. Data never transmitted in plain text.' },
              { icon: <Server className="w-5 h-5" />, title: 'Full data control', desc: 'Export or permanently delete everything at any time. No questions asked.' },
            ].map((item, i) => (
              <Reveal key={item.title} delay={i * 60}>
                <div className="p-6 rounded-2xl border h-full" style={{ borderColor: 'color-mix(in srgb, #22c55e 20%, var(--border-color))', background: 'var(--card-bg-solid)' }}>
                  <div className="w-11 h-11 rounded-xl flex items-center justify-center mb-4"
                    style={{ background: 'color-mix(in srgb, #22c55e 12%, transparent)', color: '#22c55e' }}>
                    {item.icon}
                  </div>
                  <h4 className="text-[15px] font-semibold mb-1.5">{item.title}</h4>
                  <p className="text-[13px] leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>{item.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>

          <Reveal delay={100}>
            <div className="grid sm:grid-cols-3 gap-4 mb-10">
              {[
                { icon: <Fingerprint className="w-5 h-5" />, title: 'TOTP 2FA', desc: 'Two-factor with authenticator app support.' },
                { icon: <Database className="w-5 h-5" />, title: 'Auto Backups', desc: 'Daily backups with one-click restore.' },
                { icon: <ShieldCheck className="w-5 h-5" />, title: 'Rate Limiting', desc: 'OWASP protection against brute force and abuse.' },
              ].map((item) => (
                <div key={item.title} className="p-5 rounded-2xl border flex items-start gap-4" style={{ borderColor: 'color-mix(in srgb, #22c55e 15%, var(--border-color))', background: 'var(--card-bg-solid)' }}>
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
                    style={{ background: 'color-mix(in srgb, #22c55e 12%, transparent)', color: '#22c55e' }}>
                    {item.icon}
                  </div>
                  <div>
                    <h4 className="text-[14px] font-semibold mb-0.5">{item.title}</h4>
                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </Reveal>

          <Reveal delay={150}>
            <div className="rounded-2xl border p-8 flex flex-col sm:flex-row items-start gap-6"
              style={{ borderColor: 'color-mix(in srgb, #22c55e 30%, var(--border-color))', background: 'color-mix(in srgb, #22c55e 4%, var(--card-bg-solid))' }}>
              <div className="flex-shrink-0">
                <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: 'color-mix(in srgb, #22c55e 15%, transparent)' }}>
                  <ShieldCheck className="w-7 h-7" style={{ color: '#22c55e' }} />
                </div>
              </div>
              <div>
                <h3 className="text-[18px] font-bold mb-2">Full GDPR compliance</h3>
                <p className="text-[14px] leading-relaxed mb-3" style={{ color: 'var(--text-secondary)' }}>
                  We collect only the minimum data to provide the service (email and hashed password). No tracking cookies, no third-party sharing, no analytics that identify users.
                </p>
                <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  You have full rights to access, correct, and permanently delete all your data at any time. Passwords are hashed with bcrypt (cost factor 12) and are never recoverable.
                </p>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ═══════════ FINAL CTA ═══════════ */}
      <section className="relative py-28 text-center">
        <Reveal>
          <div className="relative z-[1]">
            <h2 className="text-[36px] sm:text-[48px] font-extrabold tracking-[-0.02em] mb-5">
              Ready to think clearly?
            </h2>
            <p className="text-[17px] mb-10 max-w-lg mx-auto" style={{ color: 'var(--text-secondary)' }}>
              Join MaverNote and take control of your tasks, docs, finances, and life — all in one place.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-4">
              <Link
                href="/register"
                className="inline-flex items-center gap-2.5 text-[15px] font-semibold px-8 py-4 rounded-2xl text-white transition-all hover:opacity-90 shadow-lg"
                style={{ background: 'var(--primary)' }}
              >
                Get started for free
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <p className="text-[12px] flex items-center justify-center gap-4" style={{ color: 'var(--text-tertiary)' }}>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> Freemium</span>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> Open Source</span>
              <span className="flex items-center gap-1"><Check className="w-3 h-3" style={{ color: '#22c55e' }} /> GDPR compliant</span>
            </p>
          </div>
        </Reveal>
      </section>

      {/* ═══════════ PLATFORMS ═══════════ */}
      <section className="max-w-[1200px] mx-auto px-6 pb-24">
        <Reveal>
          <div className="text-center mb-10">
            <h2 className="text-[28px] sm:text-[32px] font-extrabold tracking-[-0.02em] mb-3">Available everywhere</h2>
            <p className="text-[15px]" style={{ color: 'var(--text-secondary)' }}>Web is live now. Native apps are on the way.</p>
          </div>
        </Reveal>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { icon: <Monitor className="w-5 h-5" />, name: 'Web', status: 'live', statusLabel: 'Available now' },
            { icon: <Smartphone className="w-5 h-5" />, name: 'iOS', status: 'soon', statusLabel: 'Coming soon' },
            { icon: <Smartphone className="w-5 h-5" />, name: 'Android', status: 'soon', statusLabel: 'Coming soon' },
            { icon: <Laptop className="w-5 h-5" />, name: 'macOS', status: 'soon', statusLabel: 'Coming soon' },
            { icon: <Laptop className="w-5 h-5" />, name: 'Windows', status: 'soon', statusLabel: 'Coming soon' },
            { icon: <Laptop className="w-5 h-5" />, name: 'Linux', status: 'soon', statusLabel: 'Coming soon' },
          ].map((p, i) => (
            <Reveal key={p.name} delay={i * 50}>
              <div
                className="flex flex-col items-center gap-2.5 py-5 px-3 rounded-2xl border text-center transition-all hover:-translate-y-0.5 hover:shadow-md"
                style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}
              >
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center"
                  style={{
                    background: p.status === 'live' ? 'color-mix(in srgb, var(--primary) 10%, transparent)' : 'var(--sidebar-hover)',
                    color: p.status === 'live' ? 'var(--primary)' : 'var(--text-tertiary)',
                  }}
                >
                  {p.icon}
                </div>
                <span className="text-[13px] font-semibold">{p.name}</span>
                <span
                  className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full"
                  style={{
                    color: p.status === 'live' ? '#22c55e' : 'var(--text-tertiary)',
                    background: p.status === 'live' ? 'color-mix(in srgb, #22c55e 10%, transparent)' : 'var(--sidebar-hover)',
                  }}
                >
                  {p.statusLabel}
                </span>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ═══════════ FOOTER ═══════════ */}
      <footer className="border-t py-10" style={{ borderColor: 'var(--border-color)' }}>
        <div className="max-w-[1200px] mx-auto px-6">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            {/* Brand */}
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <div className="w-6 h-6 rounded-lg flex items-center justify-center bg-[var(--primary)]">
                <CheckSquare className="w-3 h-3 text-white" />
              </div>
              <span className="text-[13px] font-semibold">MaverNote</span>
            </Link>

            {/* Privacy badge */}
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3 h-3 shrink-0" style={{ color: '#22c55e' }} />
              <p className="text-[12px] text-center" style={{ color: 'var(--text-tertiary)' }}>
                GDPR Compliant · Zero data collected · AES-256 encrypted
              </p>
            </div>

            {/* Right: nav + copyright */}
            <div className="flex flex-col items-center md:items-end gap-2">
              <nav className="flex gap-5">
                {[
                  { label: 'Sign in', href: '/login' },
                  { label: 'Register', href: '/register' },
                  { label: 'Privacy', href: '/privacy' },
                ].map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="text-[12px] transition-colors hover:text-[var(--primary)]"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
              <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                &copy; {new Date().getFullYear()} MaverNote. All rights reserved.
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
