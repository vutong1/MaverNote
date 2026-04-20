'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { 
  CheckSquare, Zap, Users, Brain, ArrowRight, LayoutDashboard, Calendar, Kanban,
  Bot, Heart, DollarSign, Clock, ShieldCheck, History, Link as LinkIcon, Repeat, 
  Layers, Globe, Share2, Database, Move, Info, Bell, Target, Star, BarChart2,
  ListTodo, FileText, Wallet, TrendingUp, Focus, Fingerprint, Lock, EyeOff, Server
} from 'lucide-react';


export default function LandingPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();

  // Logged-in users with a workspace are auto-redirected to their workspace URL
  useEffect(() => {
    if (authLoading || wsLoading) return;
    if (user && currentWorkspace) {
      router.replace(getWorkspaceUrl(currentWorkspace));
    }
  }, [authLoading, wsLoading, user, currentWorkspace, router]);

  // Show a minimal loader while checking auth state
  if (authLoading || wsLoading) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </div>
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Loading MaverNote...</span>
        </div>
      </div>
    );
  }

  // If logged in but no workspace yet, redirect to workspace picker
  if (user && !currentWorkspace) {
    router.replace('/workspaces');
    return null;
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
      {/* Nav */}
      <header className="sticky top-0 z-50 border-b" style={{ background: 'var(--background)', borderColor: 'var(--border-color)' }}>
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center bg-[var(--primary)]">
              <CheckSquare className="w-4 h-4 text-white" />
            </div>
            <span className="text-[15px] font-semibold tracking-tight">MaverNote</span>
          </div>
          <nav className="flex items-center gap-3">
            <Link
              href="/login"
              className="text-[13px] font-medium px-3 py-1.5 rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="text-[13px] font-medium px-4 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90"
              style={{ background: 'var(--primary)' }}
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="max-w-6xl mx-auto px-6 pt-24 pb-20 text-center">
        <h1 className="text-[48px] sm:text-[64px] font-bold tracking-tight leading-[1.1] mb-6">
          Think clearly.
          <br />
          <span style={{ color: 'var(--primary)' }}>Ship faster.</span>
        </h1>
        <p className="text-[18px] max-w-xl mx-auto mb-10 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          MaverNote is an AI-native workspace for tasks, projects, and docs — designed for individuals and teams who want to stay focused and move fast.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href="/register"
            className="inline-flex items-center gap-2 text-[14px] font-semibold px-6 py-3 rounded-xl text-white transition-opacity hover:opacity-90 shadow-lg"
            style={{ background: 'var(--primary)' }}
          >
            Start for free
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 text-[14px] font-medium px-6 py-3 rounded-xl border transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ color: 'var(--text-primary)', borderColor: 'var(--border-color)' }}
          >
            Sign in to your workspace
          </Link>
        </div>
      </section>

      {/* App preview placeholder */}
      <section className="max-w-5xl mx-auto px-6 pb-24">
        <div
          className="w-full rounded-2xl border overflow-hidden shadow-2xl"
          style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
        >
          <div className="flex items-center gap-1.5 px-4 py-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
            <div className="w-3 h-3 rounded-full bg-[#ff5f57]" />
            <div className="w-3 h-3 rounded-full bg-[#febc2e]" />
            <div className="w-3 h-3 rounded-full bg-[#28c840]" />
            <span className="ml-3 text-[12px] font-medium" style={{ color: 'var(--text-tertiary)' }}>mavernote.com/workspace/you/my-workspace</span>
          </div>
          <div className="flex h-64">
            {/* Sidebar mock */}
            <div className="w-48 border-r p-3 flex flex-col gap-1" style={{ borderColor: 'var(--border-color)' }}>
              {['Master Hub', 'Project Alpha', 'Marketing', 'Research', 'Personal'].map((item, i) => (
                <div
                  key={item}
                  className="px-3 py-1.5 rounded-lg text-[12px] font-medium"
                  style={{
                    color: i === 0 ? 'white' : 'var(--text-secondary)',
                    background: i === 0 ? 'var(--primary)' : 'transparent',
                  }}
                >
                  {item}
                </div>
              ))}
            </div>
            {/* Content mock */}
            <div className="flex-1 p-4 space-y-2">
              {[
                { title: 'Design new onboarding flow', status: 'In process', priority: 'Important' },
                { title: 'Write API documentation', status: 'Todo', priority: 'Normal' },
                { title: 'Set up CI/CD pipeline', status: 'Completed', priority: 'Important' },
                { title: 'Review Q2 metrics', status: 'Todo', priority: 'Normal' },
              ].map((task) => (
                <div
                  key={task.title}
                  className="flex items-center gap-3 px-3 py-2 rounded-lg border"
                  style={{ borderColor: 'var(--border-color)', background: 'var(--background)' }}
                >
                  <div
                    className="w-4 h-4 rounded border flex-shrink-0"
                    style={{
                      borderColor: task.status === 'Completed' ? 'var(--primary)' : 'var(--border-color)',
                      background: task.status === 'Completed' ? 'var(--primary)' : 'transparent',
                    }}
                  />
                  <span className="text-[12px] font-medium flex-1" style={{ color: task.status === 'Completed' ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: task.status === 'Completed' ? 'line-through' : 'none' }}>
                    {task.title}
                  </span>
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                    style={{
                      color: task.priority === 'Important' ? '#ff9500' : 'var(--text-tertiary)',
                      background: task.priority === 'Important' ? 'color-mix(in srgb, #ff9500 12%, transparent)' : 'var(--sidebar-hover)',
                    }}
                  >
                    {task.priority}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="max-w-6xl mx-auto px-6 pb-24">
        <div className="text-center mb-16">
          <h2 className="text-[36px] font-bold tracking-tight mb-4">Everything you need, all in one place</h2>
          <p className="text-[17px] max-w-2xl mx-auto" style={{ color: 'var(--text-secondary)' }}>
            From AI-powered task management and real-time collaboration to finance tracking, life planning, and relationship insights — MaverNote is your complete productivity system.
          </p>
        </div>

        <div className="space-y-20">
          {[
            {
              pillar: 'AI Intelligence',
              features: [
                {
                  icon: <Brain className="w-5 h-5" />,
                  title: 'AI Quick Capture',
                  desc: 'Natural language task entry. AI parses title, priority, deadline, and assignee for you instantly.',
                },
                {
                  icon: <Bot className="w-5 h-5" />,
                  title: 'AI Agents',
                  desc: 'Custom AI assistants for specialized workflows — ask questions, get summaries, and automate reasoning.',
                },
                {
                  icon: <Bell className="w-5 h-5" />,
                  title: 'Smart Reminders',
                  desc: 'AI-powered reminders with flexible scheduling: at time, before deadline, daily, or on a custom cadence.',
                },
                {
                  icon: <Wallet className="w-5 h-5" />,
                  title: 'Money AI Assistant',
                  desc: 'Chat with your financial data — ask about spending patterns, budget status, and cash flow insights.',
                },
                {
                  icon: <Heart className="w-5 h-5" />,
                  title: 'Relationship Insights',
                  desc: 'An AI companion to help you track interactions, reflect on connections, and grow your relationships.',
                },
              ]
            },
            {
              pillar: 'Task Management',
              features: [
                {
                  icon: <Kanban className="w-5 h-5" />,
                  title: '6 Flexible Views',
                  desc: 'Switch between Kanban, Table, Gantt, Calendar, Deadline, and Eisenhower Matrix — all in one place.',
                },
                {
                  icon: <Focus className="w-5 h-5" />,
                  title: 'Today Focus',
                  desc: 'A distraction-free view that surfaces only what matters today, helping you stay on track.',
                },
                {
                  icon: <Layers className="w-5 h-5" />,
                  title: 'Agile Sprints',
                  desc: 'Plan focused work cycles with sprint capacity, progress tracking, and velocity charts.',
                },
                {
                  icon: <LinkIcon className="w-5 h-5" />,
                  title: 'Task Dependencies',
                  desc: 'Map complex project logic with "blocks", "blocked by", and "relates to" connections.',
                },
                {
                  icon: <Repeat className="w-5 h-5" />,
                  title: 'Recurring Engine',
                  desc: 'Automate repeating tasks with powerful daily, weekly, monthly, and custom interval rules.',
                },
                {
                  icon: <ListTodo className="w-5 h-5" />,
                  title: 'Sub-tasks & Nesting',
                  desc: 'Break down any task into sub-tasks with full inheritance of workspace and category context.',
                },
              ]
            },
            {
              pillar: 'Documents & Knowledge',
              features: [
                {
                  icon: <Globe className="w-5 h-5" />,
                  title: 'Real-time Collaborative Docs',
                  desc: 'Google Docs-style live editing powered by Yjs — with presence indicators and instant sync.',
                },
                {
                  icon: <FileText className="w-5 h-5" />,
                  title: 'Rich Text Editor',
                  desc: 'Full-featured editor with headings, lists, code blocks, images, and inline formatting.',
                },
                {
                  icon: <Share2 className="w-5 h-5" />,
                  title: 'Granular Sharing',
                  desc: 'Publish documents or folders with secure public or private links and access level controls.',
                },
              ]
            },
            {
              pillar: 'Finance',
              features: [
                {
                  icon: <DollarSign className="w-5 h-5" />,
                  title: 'Transaction Tracking',
                  desc: 'Log income and expenses with categories, tags, and notes. Filter and search with ease.',
                },
                {
                  icon: <TrendingUp className="w-5 h-5" />,
                  title: 'Money Flow Analytics',
                  desc: 'Visual dashboards for spending trends, budget vs. actual, and month-over-month summaries.',
                },
                {
                  icon: <Target className="w-5 h-5" />,
                  title: 'Financial Goals & Jars',
                  desc: 'Set savings targets, allocate income to jars, and track assets and debts in one place.',
                },
              ]
            },
            {
              pillar: 'Life & Wellbeing',
              features: [
                {
                  icon: <Calendar className="w-5 h-5" />,
                  title: 'Life Calendar',
                  desc: 'Visualize your entire life in weeks — a powerful perspective to stay focused on what truly matters.',
                },
                {
                  icon: <Star className="w-5 h-5" />,
                  title: 'Manifest & Life Goals',
                  desc: 'Define your life goals, affirmations, and bucket list items in a dedicated personal space.',
                },
                {
                  icon: <Heart className="w-5 h-5" />,
                  title: 'Relationship Tracker',
                  desc: 'Track your contacts, log interactions, and nurture the relationships that matter most.',
                },
                {
                  icon: <Clock className="w-5 h-5" />,
                  title: 'Time Visualization',
                  desc: 'Schedule and replay your day visually — understand exactly where your time goes.',
                },
              ]
            },
            {
              pillar: 'Analytics & Insights',
              features: [
                {
                  icon: <BarChart2 className="w-5 h-5" />,
                  title: 'Dashboard Metrics',
                  desc: 'Executive overview with completion rates, overdue counts, velocity trends, and risk alerts.',
                },
                {
                  icon: <LayoutDashboard className="w-5 h-5" />,
                  title: 'Project Health',
                  desc: 'Per-project breakdowns with stall rates, burndown charts, and forecasted completion timelines.',
                },
                {
                  icon: <History className="w-5 h-5" />,
                  title: 'Activity Stream',
                  desc: 'A complete, searchable audit trail of every change made across your workspace.',
                },
              ]
            },
            {
              pillar: 'Team & Collaboration',
              features: [
                {
                  icon: <Users className="w-5 h-5" />,
                  title: 'Workspaces & Teams',
                  desc: 'Multi-tenant organization with role-based access: Owner, Admin, Editor, and Viewer.',
                },
                {
                  icon: <Bell className="w-5 h-5" />,
                  title: 'Real-time Notifications',
                  desc: 'In-app and browser push notifications for task assignments, mentions, and deadline reminders.',
                },
                {
                  icon: <Zap className="w-5 h-5" />,
                  title: 'Keyboard First',
                  desc: 'Comprehensive shortcuts across every view — built for power users who value speed.',
                },
              ]
            },
            {
              pillar: 'Security & Reliability',
              features: [
                {
                  icon: <Fingerprint className="w-5 h-5" />,
                  title: 'TOTP 2FA',
                  desc: 'Industrial-grade two-factor authentication with authenticator app support.',
                },
                {
                  icon: <Database className="w-5 h-5" />,
                  title: 'Automated Backups',
                  desc: 'Daily system-wide database backups with one-click restore to keep your data safe.',
                },
                {
                  icon: <ShieldCheck className="w-5 h-5" />,
                  title: 'Rate Limiting & Hardening',
                  desc: 'Built-in protection against brute force, API abuse, and common OWASP vulnerabilities.',
                },
              ]
            }
          ].map((cat) => (
            <div key={cat.pillar}>
              <div className="flex items-center gap-3 mb-8">
                <div className="h-px bg-[var(--border-color)] flex-1" />
                <h3 className="text-[12px] font-bold uppercase tracking-widest" style={{ color: 'var(--text-tertiary)' }}>
                  {cat.pillar}
                </h3>
                <div className="h-px bg-[var(--border-color)] flex-1" />
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {cat.features.map((f) => (
                  <div
                    key={f.title}
                    className="p-5 rounded-xl border transition-all hover:border-[var(--primary)] hover:shadow-lg group"
                    style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
                  >
                    <div
                      className="w-10 h-10 rounded-lg flex items-center justify-center mb-4 transition-transform group-hover:scale-110"
                      style={{ background: 'color-mix(in srgb, var(--primary) 10%, transparent)', color: 'var(--primary)' }}
                    >
                      {f.icon}
                    </div>
                    <h4 className="text-[15px] font-semibold mb-1.5">{f.title}</h4>
                    <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{f.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>


      {/* GDPR / Privacy */}
      <section className="border-t py-20" style={{ borderColor: 'var(--border-color)' }}>
        <div className="max-w-6xl mx-auto px-6">
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-widest mb-4 px-3 py-1 rounded-full border" style={{ color: '#22c55e', borderColor: '#22c55e', background: 'color-mix(in srgb, #22c55e 8%, transparent)' }}>
              <ShieldCheck className="w-3.5 h-3.5" />
              GDPR Compliant · Privacy First
            </div>
            <h2 className="text-[36px] font-bold tracking-tight mb-4">Your data belongs to you. Full stop.</h2>
            <p className="text-[17px] max-w-2xl mx-auto" style={{ color: 'var(--text-secondary)' }}>
              MaverNote is built on a simple principle: we are a tool, not a data broker. We never collect, sell, or share your personal data — ever.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-12">
            {[
              {
                icon: <EyeOff className="w-5 h-5" />,
                title: 'Zero data collection',
                desc: 'We do not track your behavior, sell your information, or use your data to train AI models. Your workspace is yours alone.',
              },
              {
                icon: <Lock className="w-5 h-5" />,
                title: '100% encrypted at rest',
                desc: 'All data stored in your workspace — tasks, documents, finances, notes — is encrypted at rest using AES-256.',
              },
              {
                icon: <Globe className="w-5 h-5" />,
                title: 'Encrypted in transit',
                desc: 'Every connection to MaverNote is protected by TLS 1.3. Your data is never transmitted in plain text.',
              },
              {
                icon: <Server className="w-5 h-5" />,
                title: 'You control your data',
                desc: 'Export or permanently delete your account and all associated data at any time — no questions asked.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="p-5 rounded-xl border"
                style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
              >
                <div
                  className="w-10 h-10 rounded-lg flex items-center justify-center mb-4"
                  style={{ background: 'color-mix(in srgb, #22c55e 10%, transparent)', color: '#22c55e' }}
                >
                  {item.icon}
                </div>
                <h4 className="text-[15px] font-semibold mb-1.5">{item.title}</h4>
                <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{item.desc}</p>
              </div>
            ))}
          </div>

          {/* GDPR compliance statement */}
          <div
            className="rounded-2xl border p-8 flex flex-col sm:flex-row items-start gap-6"
            style={{ borderColor: '#22c55e', background: 'color-mix(in srgb, #22c55e 5%, transparent)' }}
          >
            <div className="flex-shrink-0">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: 'color-mix(in srgb, #22c55e 15%, transparent)' }}>
                <ShieldCheck className="w-7 h-7" style={{ color: '#22c55e' }} />
              </div>
            </div>
            <div>
              <h3 className="text-[18px] font-bold mb-2">Full GDPR compliance</h3>
              <p className="text-[14px] leading-relaxed mb-3" style={{ color: 'var(--text-secondary)' }}>
                MaverNote complies with the General Data Protection Regulation (GDPR). We collect only the minimum data necessary to provide the service (your email and hashed password). We do not use cookies for tracking, do not share data with third parties, and do not run analytics that identify individual users.
              </p>
              <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                As a user, you have the right to access, correct, and permanently delete all data associated with your account at any time. Passwords are hashed with bcrypt (cost factor 12) and are never stored or recoverable in plain text.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="border-t py-20 text-center" style={{ borderColor: 'var(--border-color)' }}>
        <h2 className="text-[32px] font-bold tracking-tight mb-4">Ready to get organized?</h2>
        <p className="text-[16px] mb-8" style={{ color: 'var(--text-secondary)' }}>
          Create your free account in seconds. No credit card required. No data sold. Ever.
        </p>
        <Link
          href="/register"
          className="inline-flex items-center gap-2 text-[14px] font-semibold px-7 py-3.5 rounded-xl text-white transition-opacity hover:opacity-90 shadow-lg"
          style={{ background: 'var(--primary)' }}
        >
          Get started for free
          <ArrowRight className="w-4 h-4" />
        </Link>
      </section>

      {/* Footer */}
      <footer className="border-t py-8" style={{ borderColor: 'var(--border-color)' }}>
        <div className="max-w-6xl mx-auto px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-5 h-5 rounded flex items-center justify-center bg-[var(--primary)]">
              <CheckSquare className="w-3 h-3 text-white" />
            </div>
            <span className="text-[13px] font-medium">MaverNote</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3 h-3" style={{ color: '#22c55e' }} />
            <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
              GDPR Compliant · No data collected · AES-256 encrypted
            </p>
          </div>
          <p className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
            &copy; {new Date().getFullYear()} MaverNote. All rights reserved.
          </p>
          <nav className="flex gap-4">
            {['Login', 'Register'].map((item) => (
              <Link
                key={item}
                href={`/${item.toLowerCase()}`}
                className="text-[12px] transition-colors hover:text-[var(--primary)]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                {item}
              </Link>
            ))}
            <Link
              href="/privacy"
              className="text-[12px] transition-colors hover:text-[var(--primary)]"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Privacy Policy
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
