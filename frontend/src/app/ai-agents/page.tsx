'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bot,
  Brain,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Copy,
  FileText,
  Layers,
  ListTodo,
  Play,
  RefreshCw,
  Sparkles,
  Upload,
  Wrench,
  Zap,
} from 'lucide-react';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import type { Doc } from '@/types';

// Execution result docs are created by execute_task and titled "AI Result: ..."
const AI_RESULT_PREFIX = 'AI Result:';

export default function AiAgentsPage() {
  return (
    <AuthGuard>
      <AiAgentsInner />
    </AuthGuard>
  );
}

function AiAgentsInner() {
  const [execDocs, setExecDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [stats, setStats] = useState<{ total: number; completed: number } | null>(null);

  const loadData = useCallback(async () => {
    setErr(null);
    try {
      const [allDocs, taskStats] = await Promise.all([
        api.docs.list(),
        api.tasks.list({ status: 'Completed' }),
      ]);
      const results = allDocs
        .filter((d) => d.title.startsWith(AI_RESULT_PREFIX))
        .sort((a, b) => {
          const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
          return tb - ta;
        });
      setExecDocs(results);
      setStats({ total: allDocs.length, completed: results.length });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const tools = [
    {
      icon: <ListTodo size={16} />,
      name: 'list_tasks / get_task',
      desc: 'Read workspace tasks with filters (project, status, priority, text search).',
      color: 'var(--primary)',
    },
    {
      icon: <CheckCircle2 size={16} />,
      name: 'create_task / update_task / delete_task',
      desc: 'Full CRUD on tasks including custom fields, deadlines, assignees, and reminders.',
      color: 'var(--success)',
    },
    {
      icon: <Copy size={16} />,
      name: 'duplicate_task',
      desc: 'Copy an existing task with all its fields. Optionally provide a new title.',
      color: 'var(--warning)',
    },
    {
      icon: <CircleDot size={16} />,
      name: 'set_task_reminders',
      desc: 'Replace the reminders array on any task (time-based or deadline-relative).',
      color: 'var(--purple)',
    },
    {
      icon: <Layers size={16} />,
      name: 'bulk_move_tasks',
      desc: 'Move many tasks to a new project / category in a single operation.',
      color: 'var(--primary)',
    },
    {
      icon: <Upload size={16} />,
      name: 'bulk_import_tasks',
      desc: 'Create dozens of tasks from a structured list in one call.',
      color: 'var(--success)',
    },
    {
      icon: <FileText size={16} />,
      name: 'create_doc / update_doc / delete_doc',
      desc: 'Manage the document tree: create pages, write Markdown content, nest docs.',
      color: 'var(--warning)',
    },
    {
      icon: <Wrench size={16} />,
      name: 'merge_task_custom_fields',
      desc: 'Patch individual custom columns without replacing the entire custom_fields object.',
      color: 'var(--purple)',
    },
    {
      icon: <Brain size={16} />,
      name: 'execute_task ⭐',
      desc: 'Autonomous end-to-end execution: AI finds the task, performs the work, writes Markdown results to a linked document, marks the task Completed, and returns the doc link.',
      color: 'var(--primary)',
    },
    {
      icon: <Zap size={16} />,
      name: 'list_categories / create_category / update_category / delete_category',
      desc: 'Full control over the workspace structure (projects, folders, sections, documents).',
      color: 'var(--success)',
    },
  ];

  return (
    <div
      className="min-h-screen"
      style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      {/* Header bar */}
      <div
        className="sticky top-0 z-10 border-b border-[var(--border-color)] px-6 py-3 flex items-center gap-3"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)' }}
      >
        <Link
          href="/"
          className="p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          aria-label="Back"
        >
          <ArrowLeft size={16} />
        </Link>
        <Bot size={18} style={{ color: 'var(--primary)' }} />
        <h1 className="text-[15px] font-bold" style={{ letterSpacing: '-0.02em' }}>
          AI Agents
        </h1>
        <button
          type="button"
          onClick={() => { setLoading(true); void loadData(); }}
          className="ml-auto p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
          style={{ color: 'var(--text-tertiary)' }}
          aria-label="Refresh"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="max-w-4xl mx-auto px-6 py-8 space-y-10">

        {/* Hero banner */}
        <div
          className="rounded-2xl p-6 flex items-start gap-4"
          style={{ background: 'color-mix(in srgb, var(--primary) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)' }}
        >
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
            style={{ background: 'var(--primary)' }}
          >
            <Sparkles size={18} color="white" />
          </div>
          <div className="space-y-1">
            <div className="text-[15px] font-bold">Autonomous AI Agent</div>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              The AI agent has full read/write access to your entire workspace — tasks, categories, docs, and
              shares. Open the chat from the main workspace view and use natural language. The agent will
              call the right tools automatically to complete your request end-to-end.
            </p>
            <div className="flex flex-wrap gap-2 pt-2">
              <Chip icon={<Play size={11} />} text="Natural language commands" />
              <Chip icon={<Brain size={11} />} text="End-to-end task execution" />
              <Chip icon={<Zap size={11} />} text="35 tools available" />
            </div>
          </div>
        </div>

        {/* How to execute a task */}
        <section className="space-y-4">
          <SectionTitle icon={<Play size={14} />} title="How to execute a task autonomously" />
          <div
            className="rounded-xl border border-[var(--border-color)] overflow-hidden"
            style={{ background: 'var(--bg-secondary)' }}
          >
            {[
              { step: '1', text: 'Open the AI chat in your workspace (bottom bar → press Enter or click the sparkle icon).' },
              { step: '2', text: 'Say: "Execute task [name or ID]" — e.g. "Execute the market research task".' },
              { step: '3', text: 'The agent finds the task, creates a result document, does the intellectual work, writes full Markdown findings, marks the task Completed, and gives you the doc link.' },
              { step: '4', text: 'Open the linked document to see the complete execution report.' },
            ].map(({ step, text }) => (
              <div key={step} className="flex items-start gap-4 px-5 py-4 border-b border-[var(--border-color)] last:border-0">
                <span
                  className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5"
                  style={{ background: 'var(--primary)', color: 'white' }}
                >
                  {step}
                </span>
                <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Execution history */}
        <section className="space-y-4">
          <SectionTitle icon={<FileText size={14} />} title={`Execution history${execDocs.length > 0 ? ` (${execDocs.length})` : ''}`} />
          {err && (
            <p className="text-[13px] px-4 py-3 rounded-xl" style={{ color: 'var(--error)', background: 'color-mix(in srgb, var(--error) 8%, transparent)' }}>
              {err}
            </p>
          )}
          {loading ? (
            <div className="text-[13px] animate-pulse px-1" style={{ color: 'var(--text-tertiary)' }}>Loading…</div>
          ) : execDocs.length === 0 ? (
            <div
              className="rounded-xl border border-dashed border-[var(--border-color)] px-5 py-8 text-center"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <FileText size={24} className="mx-auto mb-2 opacity-40" />
              <p className="text-[13px]">No execution results yet. Ask the agent to "execute task [name]" to get started.</p>
            </div>
          ) : (
            <div
              className="rounded-xl border border-[var(--border-color)] overflow-hidden divide-y divide-[var(--border-color)]"
              style={{ background: 'var(--bg-secondary)' }}
            >
              {execDocs.map((doc) => (
                <Link
                  key={doc.id}
                  href={`/?doc=${doc.id}`}
                  className="flex items-center gap-3 px-5 py-3.5 hover:bg-[var(--sidebar-hover)] transition-colors group"
                >
                  <FileText size={15} style={{ color: 'var(--primary)' }} className="shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-semibold truncate">{doc.title}</p>
                    {doc.created_at && (
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                        {new Date(doc.created_at).toLocaleString('en-GB', {
                          day: '2-digit', month: 'short', year: 'numeric',
                          hour: '2-digit', minute: '2-digit',
                        })}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Available tools */}
        <section className="space-y-4">
          <SectionTitle icon={<Wrench size={14} />} title="Available tools" />
          <div className="grid gap-3 sm:grid-cols-2">
            {tools.map((t) => (
              <div
                key={t.name}
                className="rounded-xl border border-[var(--border-color)] px-4 py-3.5 space-y-1.5"
                style={{ background: 'var(--bg-secondary)' }}
              >
                <div className="flex items-center gap-2">
                  <span style={{ color: t.color }}>{t.icon}</span>
                  <code
                    className="text-[11px] font-mono font-bold"
                    style={{ color: t.color }}
                  >
                    {t.name}
                  </code>
                </div>
                <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {t.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Example prompts */}
        <section className="space-y-4">
          <SectionTitle icon={<Sparkles size={14} />} title="Example prompts" />
          <div
            className="rounded-xl border border-[var(--border-color)] overflow-hidden divide-y divide-[var(--border-color)]"
            style={{ background: 'var(--bg-secondary)' }}
          >
            {[
              'Execute the "Research competitors" task and write a detailed report.',
              'Create 10 tasks for a website redesign project in Agile sprints.',
              'Move all Stalled tasks from "Q1 Planning" to "Backlog" project.',
              'Duplicate the "Weekly review template" task and schedule it for next Monday.',
              'Set a reminder 30 minutes before the deadline for all Important tasks.',
              'Show me the workspace stats and summarise what needs attention.',
              'Create a project called "Product Launch" with 5 tasks covering research, design, dev, QA, and release.',
            ].map((prompt) => (
              <div key={prompt} className="flex items-start gap-3 px-5 py-3.5">
                <ChevronRight size={13} style={{ color: 'var(--primary)' }} className="shrink-0 mt-0.5" />
                <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>{prompt}</p>
              </div>
            ))}
          </div>
        </section>

      </div>
    </div>
  );
}

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <span style={{ color: 'var(--text-secondary)' }}>{icon}</span>
      <h2 className="text-[13px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
        {title}
      </h2>
    </div>
  );
}

function Chip({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full"
      style={{
        color: 'var(--primary)',
        background: 'color-mix(in srgb, var(--primary) 12%, transparent)',
      }}
    >
      {icon}
      {text}
    </span>
  );
}
