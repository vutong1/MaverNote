'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { getWorkspaceUrl } from '@/lib/workspace-context';
import { CheckSquare, Zap, Users, Brain, ArrowRight, LayoutDashboard, Calendar, Kanban } from 'lucide-react';

export default function LandingPage() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace, loading: wsLoading } = useWorkspace();
  const router = useRouter();

  // Logged-in users with a workspace are auto-redirected to their workspace URL
  useEffect(() => {
    if (authLoading || wsLoading) return;
    if (user && currentWorkspace) {
      router.replace(getWorkspaceUrl(currentWorkspace, user));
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
        <div
          className="inline-flex items-center gap-2 text-[12px] font-medium px-3 py-1 rounded-full mb-6 border"
          style={{ color: 'var(--primary)', borderColor: 'var(--primary)', background: 'color-mix(in srgb, var(--primary) 8%, transparent)' }}
        >
          <Zap className="w-3 h-3" />
          AI-powered productivity
        </div>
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
        <h2 className="text-[30px] font-bold tracking-tight text-center mb-3">Everything you need, nothing you don&apos;t</h2>
        <p className="text-center mb-12" style={{ color: 'var(--text-secondary)' }}>Built for clarity. Designed to get out of your way.</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[
            {
              icon: <Brain className="w-5 h-5" />,
              title: 'AI Quick Capture',
              desc: 'Describe a task in plain language and let AI parse, assign, and schedule it for you.',
            },
            {
              icon: <LayoutDashboard className="w-5 h-5" />,
              title: 'Flexible Views',
              desc: 'Switch between Table, Kanban, Calendar, Gantt, and Eisenhower Matrix with one click.',
            },
            {
              icon: <Users className="w-5 h-5" />,
              title: 'Workspaces & Teams',
              desc: 'Collaborate with teammates in shared workspaces with role-based access control.',
            },
            {
              icon: <Calendar className="w-5 h-5" />,
              title: 'Today Focus',
              desc: 'A distraction-free daily view that surfaces only what matters right now.',
            },
            {
              icon: <Kanban className="w-5 h-5" />,
              title: 'Smart Reminders',
              desc: 'Deadline-aware notifications that nudge you before things slip through the cracks.',
            },
            {
              icon: <Zap className="w-5 h-5" />,
              title: 'Keyboard First',
              desc: 'Full keyboard navigation, quick-add shortcuts, and undo/redo everywhere.',
            },
          ].map((f) => (
            <div
              key={f.title}
              className="p-5 rounded-xl border transition-colors hover:border-[var(--primary)]"
              style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}
            >
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center mb-3"
                style={{ background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }}
              >
                {f.icon}
              </div>
              <h3 className="text-[14px] font-semibold mb-1">{f.title}</h3>
              <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="border-t py-20 text-center" style={{ borderColor: 'var(--border-color)' }}>
        <h2 className="text-[32px] font-bold tracking-tight mb-4">Ready to get organized?</h2>
        <p className="text-[16px] mb-8" style={{ color: 'var(--text-secondary)' }}>
          Create your free account in seconds. No credit card required.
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
          </nav>
        </div>
      </footer>
    </div>
  );
}
