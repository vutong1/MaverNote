'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUp,
  Banknote,
  Bot,
  Briefcase,
  Heart,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import ChatMarkdown from '@/components/ChatMarkdown';
import ConfirmModal from '@/components/ConfirmModal';
import MentionHints from '@/components/MentionHints';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';

type Role = 'user' | 'assistant';

interface Msg {
  role: Role;
  content: string;
  ts: number;
}

interface Conversation {
  id: string;
  title: string;
  workspaceId: string;
  messages: Msg[];
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'ceo-conversations:v1';
const MAX_CONVERSATIONS = 50;
const MAX_MESSAGES_PER_CONVO = 120;

function loadConversations(): Conversation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

function saveConversations(list: Conversation[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_CONVERSATIONS)));
  } catch { /* quota exceeded */ }
}

function newConversation(workspaceId: string): Conversation {
  const id = `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = Date.now();
  return {
    id,
    title: 'New conversation',
    workspaceId,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function deriveTitle(firstUserMessage: string): string {
  const t = firstUserMessage.trim().replace(/\s+/g, ' ').slice(0, 60);
  return t || 'New conversation';
}

const SUGGESTIONS: Array<{
  icon: React.ReactNode;
  tint: string;
  title: string;
  prompt: string;
}> = [
  {
    icon: <Briefcase size={18} />,
    tint: 'bg-blue-500/20 text-blue-500',
    title: 'Plan my week',
    prompt: 'Break my biggest priorities this week into concrete tasks across the right categories, then schedule the most important ones.',
  },
  {
    icon: <Banknote size={18} />,
    tint: 'bg-emerald-500/20 text-emerald-500',
    title: 'Audit my finances',
    prompt: 'Summarize my net worth, cash flow by jar, and any debt I should prioritize paying down this month.',
  },
  {
    icon: <Heart size={18} />,
    tint: 'bg-orange-500/20 text-orange-500',
    title: 'Rebuild my relationships',
    prompt: 'List the people I have not reached out to in over 30 days, and suggest a thoughtful one-line message for the top 5.',
  },
  {
    icon: <Sparkles size={18} />,
    tint: 'bg-violet-500/20 text-violet-500',
    title: 'Run a weekly review',
    prompt: 'Do a full weekly executive review across tasks, money, and relationships. End with the 3 highest-leverage actions for next week.',
  },
];

// ── Tag highlight helpers ────────────────────────────────────────────────────
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildHighlightedHtml(text: string): string {
  if (!text) return '';
  const TAG_RE = /@Project:"[^"]*"|@Task:#\d+ "[^"]*"/g;
  const parts: string[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(text)) !== null) {
    if (m.index > last) parts.push(escapeHtml(text.slice(last, m.index)));
    const isProject = m[0].startsWith('@Project:');
    const color = isProject ? 'var(--primary)' : 'var(--success)';
    const bg = isProject
      ? 'color-mix(in srgb, var(--primary) 13%, transparent)'
      : 'color-mix(in srgb, var(--success) 13%, transparent)';
    parts.push(
      `<span style="font-weight:700;color:${color};background:${bg};border-radius:3px;box-shadow:0 0 0 2px ${bg}">${escapeHtml(m[0])}</span>`
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(escapeHtml(text.slice(last)));
  return parts.join('');
}

function replaceTriggerWithTag(input: string, tag: string, kind: 'project' | 'task'): string {
  const patterns = kind === 'project'
    ? [/\bprojects?\b/gi, /dự\s*án/gi]
    : [/\btasks?\b/gi, /công\s*việc/gi, /nhiệm\s*vụ/gi];
  let lastMatch: { index: number; length: number } | null = null;
  for (const re of patterns) {
    const r = new RegExp(re.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = r.exec(input)) !== null) {
      if (!lastMatch || m.index >= lastMatch.index) {
        lastMatch = { index: m.index, length: m[0].length };
      }
    }
  }
  if (!lastMatch) return input.trimEnd() + ' ' + tag.trim() + ' ';
  const before = input.slice(0, lastMatch.index).trimEnd();
  const after = input.slice(lastMatch.index + lastMatch.length).trimStart();
  return (before ? before + ' ' : '') + tag.trim() + ' ' + after;
}

export default function CeoPage() {
  return (
    <AuthGuard>
      <CeoInner />
    </AuthGuard>
  );
}

function CeoInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [hintsOpen, setHintsOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const HINT_TRIGGER = /\bproject\b|\bprojects\b|\btask\b|\btasks\b|dự\s*án|công\s*việc|nhiệm\s*vụ/i;

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Hydrate from localStorage
  useEffect(() => {
    const list = loadConversations();
    setConversations(list);
    if (list.length > 0) setActiveId(list[0].id);
  }, []);

  // Persist on change
  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  const active = useMemo(
    () => conversations.find(c => c.id === activeId) || null,
    [conversations, activeId]
  );

  const filteredConvos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(c =>
      c.title.toLowerCase().includes(q) ||
      c.messages.some(m => m.content.toLowerCase().includes(q))
    );
  }, [conversations, searchQuery]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [active?.messages.length, sending, activeId]);

  useEffect(() => {
    inputRef.current?.focus();
  }, [activeId]);

  // Auto-grow textarea
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
  }, [input]);

  const startNew = useCallback(() => {
    if (!workspaceId) { setError('Select a workspace first'); return; }
    const convo = newConversation(workspaceId);
    setConversations(prev => [convo, ...prev]);
    setActiveId(convo.id);
    setInput('');
    setError(null);
  }, [workspaceId]);

  const deleteConvo = useCallback((id: string) => {
    setConfirmDeleteId(id);
  }, []);

  const confirmDeleteConvo = useCallback(() => {
    if (!confirmDeleteId) return;
    setConversations(prev => {
      const next = prev.filter(c => c.id !== confirmDeleteId);
      if (confirmDeleteId === activeId) setActiveId(next[0]?.id ?? null);
      return next;
    });
    setConfirmDeleteId(null);
  }, [confirmDeleteId, activeId]);

  const updateActive = useCallback((patch: (c: Conversation) => Conversation) => {
    setConversations(prev => prev.map(c => c.id === activeId ? patch(c) : c));
  }, [activeId]);

  const send = useCallback(async (rawText: string) => {
    const text = rawText.trim();
    if (!text) return;
    if (!workspaceId) { setError('Select a workspace to chat with the CEO'); return; }
    if (sending) return;

    setError(null);

    let convoId = activeId;
    let convo = active;
    if (!convo) {
      convo = newConversation(workspaceId);
      convoId = convo.id;
      setConversations(prev => [convo!, ...prev]);
      setActiveId(convoId);
    }

    const userMsg: Msg = { role: 'user', content: text, ts: Date.now() };
    const assistantPlaceholder: Msg = { role: 'assistant', content: '', ts: Date.now() };
    const isFirst = convo.messages.length === 0;

    setConversations(prev => prev.map(c => {
      if (c.id !== convoId) return c;
      return {
        ...c,
        title: isFirst ? deriveTitle(text) : c.title,
        messages: [...c.messages, userMsg, assistantPlaceholder].slice(-MAX_MESSAGES_PER_CONVO),
        updatedAt: Date.now(),
      };
    }));
    setInput('');
    setSending(true);

    // Use non-stream to keep things simple+robust; reply is usually fast
    // and includes the tool-delegation summary from the CEO.
    try {
      const res = await api.ai.chat({
        messages: [...convo.messages, userMsg].map(m => ({ role: m.role, content: m.content })),
        context: { workspace_id: workspaceId, assistant_mode: 'orchestrator' },
      });
      const reply = (res as { reply?: string }).reply || 'Done.';
      setConversations(prev => prev.map(c => {
        if (c.id !== convoId) return c;
        const msgs = [...c.messages];
        // Replace last (assistant placeholder) with reply
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role === 'assistant' && msgs[i].content === '') {
            msgs[i] = { role: 'assistant', content: reply, ts: Date.now() };
            break;
          }
        }
        return { ...c, messages: msgs, updatedAt: Date.now() };
      }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to reach CEO Agent';
      setError(msg);
      setConversations(prev => prev.map(c => {
        if (c.id !== convoId) return c;
        const msgs = [...c.messages];
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role === 'assistant' && msgs[i].content === '') {
            msgs[i] = { role: 'assistant', content: `⚠️ ${msg}`, ts: Date.now() };
            break;
          }
        }
        return { ...c, messages: msgs };
      }));
    } finally {
      setSending(false);
    }
  }, [workspaceId, sending, activeId, active]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };

  return (
    <div className="h-screen w-screen flex bg-[var(--bg-primary)] text-[var(--text-primary)] overflow-hidden">
      {/* Sidebar */}
      <aside
        className={`shrink-0 border-r border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col transition-all duration-300 ${
          sidebarOpen ? 'w-[280px]' : 'w-0'
        } overflow-hidden`}
      >
        <div className="p-3 border-b border-[var(--border-color)] flex items-center gap-2">
          <Link
            href="/"
            className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-secondary)]"
            aria-label="Back"
            title="Back to app"
          >
            <ArrowLeft size={16} />
          </Link>
          <button
            type="button"
            onClick={startNew}
            className="flex-1 flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13px] font-semibold text-white shadow-sm transition-all hover:opacity-90 active:scale-[0.98]"
            style={{ background: 'var(--primary)' }}
          >
            <span className="flex items-center gap-2">
              <MessageSquarePlus size={15} />
              New conversation
            </span>
            <Plus size={14} className="opacity-80" />
          </button>
        </div>

        <div className="p-3 border-b border-[var(--border-color)]">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search conversations"
              className="w-full pl-8 pr-3 py-2 text-[12px] rounded-lg bg-[var(--background)] border border-[var(--border-color)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/15 transition-all"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
          {filteredConvos.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-[var(--text-tertiary)]">
              {searchQuery ? 'No matches' : 'No conversations yet'}
            </div>
          ) : (
            filteredConvos.map(c => {
              const isActive = c.id === activeId;
              return (
                <div
                  key={c.id}
                  onClick={() => setActiveId(c.id)}
                  className={`group cursor-pointer flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] transition-colors ${
                    isActive
                      ? 'bg-[var(--background)] text-[var(--text-primary)] font-medium shadow-sm'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]'
                  }`}
                >
                  <Bot size={13} className={isActive ? 'text-[var(--primary)]' : 'text-[var(--text-tertiary)]'} />
                  <span className="flex-1 truncate">{c.title}</span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); deleteConvo(c.id); }}
                    className="opacity-0 group-hover:opacity-100 text-[var(--text-tertiary)] hover:text-red-500 transition-all p-1"
                    aria-label="Delete"
                    title="Delete"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="p-3 border-t border-[var(--border-color)] flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-full flex items-center justify-center text-white text-[12px] font-bold shrink-0"
            style={{ background: 'var(--primary)' }}
          >
            {(user?.name || user?.email || 'U').slice(0, 1).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold truncate">{user?.name || 'CEO'}</div>
            <div className="text-[11px] text-[var(--text-tertiary)] truncate">{user?.email}</div>
          </div>
          <Link
            href="/ai-agents"
            className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            aria-label="Org chart"
            title="AI Org Chart"
          >
            <Settings size={14} />
          </Link>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Top bar */}
        <header className="shrink-0 h-14 px-5 border-b border-[var(--border-color)] bg-[var(--background)]/80 backdrop-blur-md flex items-center gap-3 sticky top-0 z-10">
          <button
            type="button"
            onClick={() => setSidebarOpen(v => !v)}
            className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors text-[var(--text-secondary)]"
            aria-label="Toggle sidebar"
          >
            <MoreHorizontal size={16} />
          </button>
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center text-white shadow-sm"
              style={{ background: 'var(--primary)' }}
            >
              <Sparkles size={15} />
            </div>
            <div>
              <div className="text-[14px] font-bold tracking-tight leading-none">CEO</div>
              <div className="text-[11px] text-[var(--text-tertiary)] mt-1 font-medium">
                {currentWorkspace?.name ? `Working in · ${currentWorkspace.name}` : 'Select a workspace'}
              </div>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href="/ai-agents"
              className="hidden sm:flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--primary)] transition-colors"
            >
              <Bot size={13} />
              Org chart
            </Link>
          </div>
        </header>

        {/* Messages / Empty */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          {!active || active.messages.length === 0 ? (
            <EmptyState
              userName={user?.name || 'CEO'}
              onPick={(p) => { setInput(p); inputRef.current?.focus(); }}
            />
          ) : (
            <div className="max-w-3xl mx-auto w-full px-5 py-8 space-y-6">
              {active.messages.map((m, i) => (
                <MessageRow key={i} msg={m} userName={user?.name || 'You'} thinking={sending && i === active.messages.length - 1 && m.role === 'assistant' && m.content === ''} />
              ))}
            </div>
          )}
        </div>

        {/* Input */}
        <div className="shrink-0 border-t border-[var(--border-color)] bg-[var(--background)]">
          {error && (
            <div className="max-w-3xl mx-auto w-full px-5 pt-3">
              <div className="text-[12px] text-red-500 bg-red-500/10 border border-red-500/20 px-3 py-2 rounded-lg">
                {error}
              </div>
            </div>
          )}
          <div className="max-w-3xl mx-auto w-full px-5 py-4">
            <div className="relative flex items-end gap-2 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)] shadow-sm focus-within:border-[var(--primary)] focus-within:ring-4 focus-within:ring-[var(--primary)]/10 transition-all">
              <MentionHints
                value={input}
                workspaceId={workspaceId}
                open={hintsOpen}
                onPick={(text, kind) => setInput(prev => replaceTriggerWithTag(prev, text, kind))}
                onDismiss={() => setHintsOpen(false)}
              />
              {/* Textarea wrapper with highlight mirror */}
              <div className="flex-1" style={{ display: 'grid', maxHeight: '220px', overflowY: 'auto' }}>
                <div
                  aria-hidden="true"
                  className="px-4 py-3.5 text-[14px] leading-relaxed pointer-events-none select-none"
                  style={{
                    gridArea: '1 / 1',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    overflowWrap: 'break-word',
                    minHeight: '52px',
                    color: 'var(--text-primary)',
                  }}
                  dangerouslySetInnerHTML={{ __html: buildHighlightedHtml(input) }}
                />
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={e => {
                    const v = e.target.value;
                    setInput(v);
                    if (HINT_TRIGGER.test(v)) setHintsOpen(true);
                  }}
                  onKeyDown={onKeyDown}
                  placeholder={workspaceId ? 'Tell your CEO what to do...' : 'Select a workspace to start chatting'}
                  disabled={!workspaceId || sending}
                  rows={1}
                  className="bg-transparent resize-none px-4 py-3.5 text-[14px] leading-relaxed focus:outline-none placeholder:text-[var(--text-tertiary)] disabled:opacity-60"
                  style={{
                    gridArea: '1 / 1',
                    minHeight: '52px',
                    color: input ? 'transparent' : undefined,
                    caretColor: 'var(--text-primary)',
                    overflow: 'hidden',
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => void send(input)}
                disabled={!input.trim() || !workspaceId || sending}
                className="m-2 shrink-0 w-9 h-9 rounded-xl text-white flex items-center justify-center transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-md"
                style={{ background: 'var(--primary)' }}
                aria-label="Send"
                title="Send (Enter)"
              >
                {sending ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={15} />}
              </button>
            </div>
            <div className="text-[11px] text-[var(--text-tertiary)] text-center mt-2">
              CEO can delegate to Tasks, Money, Relationship, and your custom agents. Enter to send · Shift+Enter for newline.
            </div>
          </div>
        </div>
      </main>

      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete conversation?"
        message="This conversation will be permanently deleted. This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={confirmDeleteConvo}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
}

function EmptyState({ userName, onPick }: { userName: string; onPick: (p: string) => void }) {
  return (
    <div className="h-full flex items-center justify-center px-5 py-12">
      <div className="w-full max-w-3xl">
        <div className="text-center mb-10">
          <div
            className="inline-flex w-14 h-14 rounded-2xl items-center justify-center mb-5 shadow-lg"
            style={{ background: 'var(--primary)' }}
          >
            <Sparkles size={26} className="text-white" />
          </div>
          <h1 className="text-[28px] sm:text-[34px] font-bold tracking-tight leading-tight">
            Good to see you, {userName.split(' ')[0]}.
          </h1>
          <p
            className="text-[15px] sm:text-[17px] mt-3 font-medium text-[var(--primary)]"
          >
            You are the CEO of your life — let&apos;s make great things happen.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {SUGGESTIONS.map(s => (
            <button
              key={s.title}
              type="button"
              onClick={() => onPick(s.prompt)}
              className="group text-left p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--background)] hover:border-[var(--primary)]/40 hover:shadow-md transition-all"
            >
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-xl ${s.tint} flex items-center justify-center shrink-0`}>
                  {s.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-bold tracking-tight">{s.title}</div>
                  <div className="text-[12px] text-[var(--text-tertiary)] mt-1 line-clamp-2 leading-relaxed">
                    {s.prompt}
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function MessageRow({ msg, userName, thinking }: { msg: Msg; userName: string; thinking: boolean }) {
  const isUser = msg.role === 'user';
  return (
    <div className={`flex gap-4 ${isUser ? 'flex-row-reverse' : ''}`}>
      <div className="shrink-0 pt-0.5">
        {isUser ? (
          <div className="w-8 h-8 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-color)] flex items-center justify-center">
            <UserIcon size={14} className="text-[var(--text-secondary)]" />
          </div>
        ) : (
          <div
            className="w-8 h-8 rounded-full flex items-center justify-center text-white shadow-sm"
            style={{ background: 'var(--primary)' }}
          >
            <Sparkles size={14} />
          </div>
        )}
      </div>
      <div className={`flex-1 min-w-0 ${isUser ? 'flex justify-end' : ''}`}>
        <div className={`text-[11px] font-bold uppercase tracking-wider mb-1.5 ${isUser ? 'text-right' : ''} text-[var(--text-tertiary)]`}>
          {isUser ? userName : 'CEO'}
        </div>
        {thinking ? (
          <div className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-color)] text-[13px] text-[var(--text-tertiary)]">
            <Loader2 size={13} className="animate-spin" />
            Thinking and delegating...
          </div>
        ) : (
          <div
            className={`inline-block max-w-full rounded-2xl px-4 py-3 text-[14px] leading-relaxed break-words ${
              isUser
                ? 'bg-[var(--primary)] text-white whitespace-pre-wrap'
                : 'bg-[var(--bg-secondary)] border border-[var(--border-color)] text-[var(--text-primary)]'
            }`}
          >
            {isUser ? (msg.content || '...') : <ChatMarkdown>{msg.content || '...'}</ChatMarkdown>}
          </div>
        )}
      </div>
    </div>
  );
}
