'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import { Bot, Check, ChevronDown, Copy, Loader2, Maximize2, MessageSquarePlus, Minimize2, Pencil, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import ChatMarkdown from './ChatMarkdown';
import MentionHints from './MentionHints';

type Msg = { role: 'user' | 'assistant'; content: string; ts: number };

const HIDDEN_PATH_PREFIXES = [
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/share/',
  '/invite',
  '/connector',
  '/privacy',
  '/you-are-the-ceo',
];

const STORAGE_KEY_PREFIX = 'ceo-chat:';
const MAX_HISTORY = 40;
const iconButtonClass = 'p-1.5 rounded-xl transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed';
const glassIconButtonStyle: CSSProperties = {
  background: 'color-mix(in srgb, var(--card-bg-solid) 48%, transparent)',
  border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.24))',
  color: 'var(--text-secondary)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.20)',
};
const chatShellBg = [
  'linear-gradient(180deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.07) 48%, rgba(255,255,255,0.03) 100%)',
  'linear-gradient(135deg, color-mix(in srgb, var(--card-bg-solid) 78%, transparent) 0%, color-mix(in srgb, var(--surface-elevated) 58%, transparent) 100%)',
].join(', ');
const chatSurfaceShadow = [
  '0 26px 70px -30px rgba(0,0,0,0.55)',
  '0 14px 34px -24px rgba(0,0,0,0.38)',
  'inset 0 1px 0 rgba(255,255,255,0.34)',
  'inset 0 -1px 0 rgba(0,0,0,0.08)',
].join(', ');

function loadHistory(workspaceId: string): Msg[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFIX + workspaceId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m: Msg) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string');
  } catch {
    return [];
  }
}

function saveHistory(workspaceId: string, msgs: Msg[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_PREFIX + workspaceId, JSON.stringify(msgs.slice(-MAX_HISTORY)));
  } catch { /* localStorage quota */ }
}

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

// AT_TRIGGER matches the last `@` that is NOT already a complete @Project: or @Task: tag
const AT_TRIGGER = /@(?!Project:|Task:)([^\s]*)$/i;

function replaceTriggerWithTag(input: string, tag: string): string {
  const m = AT_TRIGGER.exec(input);
  if (!m || m.index == null) return input.trimEnd() + ' ' + tag.trim() + ' ';
  const before = input.slice(0, m.index).trimEnd();
  return (before ? before + ' ' : '') + tag.trim() + ' ';
}

export default function FloatingCeoChat() {
  const pathname = usePathname() || '';
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [hintsOpen, setHintsOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [panelMode, setPanelMode] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Ref to always-current send function — prevents stale closure in event handler
  const sendRef = useRef<(text: string) => Promise<void>>(() => Promise.resolve());

  const copyMsg = useCallback((content: string, idx: number) => {
    navigator.clipboard.writeText(content).then(() => {
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(c => (c === idx ? null : c)), 1500);
    }).catch(() => {});
  }, []);

  const editMsg = useCallback((content: string) => {
    setInput(content);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, []);


  useEffect(() => {
    if (!workspaceId) { setMessages([]); return; }
    setMessages(loadHistory(workspaceId));
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    saveHistory(workspaceId, messages);
  }, [messages, workspaceId]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, messages.length, sending]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // ── Panel mode: push page content left ──────────────────────────────────
  useEffect(() => {
    const PANEL_W = 'clamp(320px, 33.333vw, 480px)';
    if (panelMode) {
      document.documentElement.style.setProperty('--ceo-panel-width', PANEL_W);
      document.body.classList.add('ceo-panel-open');
    } else {
      document.documentElement.style.removeProperty('--ceo-panel-width');
      document.body.classList.remove('ceo-panel-open');
    }
    return () => {
      document.documentElement.style.removeProperty('--ceo-panel-width');
      document.body.classList.remove('ceo-panel-open');
    };
  }, [panelMode]);

  const send = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (!workspaceId) return;

    const userMsg: Msg = { role: 'user', content: trimmed, ts: Date.now() };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput('');
    setSending(true);

    try {
      const res = await api.ai.chat({
        messages: next.map(m => ({ role: m.role, content: m.content })),
        context: { workspace_id: workspaceId, assistant_mode: 'orchestrator' },
      });
      const reply = (res as { reply?: string }).reply || 'Done.';
      setMessages(prev => [...prev, { role: 'assistant', content: reply, ts: Date.now() }]);
    } catch (e) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: '⚠️ ' + (e instanceof Error ? e.message : 'Failed to reach CEO Agent'),
        ts: Date.now(),
      }]);
    } finally {
      setSending(false);
    }
  }, [messages, sending, workspaceId]);

  // Keep sendRef pointing at the latest send callback so the event listener never captures a stale closure
  useEffect(() => { sendRef.current = send; }, [send]);

  // Listen to slash-command events — uses sendRef so workspace switches are always reflected
  useEffect(() => {
    const handle = (e: Event) => {
      const detail = (e as CustomEvent).detail as { prompt?: string; mode?: string } | undefined;
      if (!detail?.prompt) return;
      const prefix = detail.mode === 'tasks' ? '@Tasks: '
        : detail.mode === 'money' ? '@Money: '
        : detail.mode === 'relationship' ? '@Relationship: '
        : '';
      setOpen(true);
      void sendRef.current(prefix + detail.prompt);
    };
    window.addEventListener('ceo-chat-request', handle);
    return () => window.removeEventListener('ceo-chat-request', handle);
  }, []); // registered once — sendRef handles freshness

  const newSession = () => {
    if (sending) return;
    if (messages.length === 0) return; // already fresh — no-op
    setMessages([]);
    if (workspaceId) localStorage.removeItem(STORAGE_KEY_PREFIX + workspaceId);
    setInput('');
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const hidden = HIDDEN_PATH_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/') || pathname === p.replace(/\/$/, ''));
  if (hidden) return null;
  if (!user) return null;

  return (
    <>
      {/* Floating trigger button — hidden when open or in panel mode */}
      {!open && !panelMode && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open CEO Chat"
          className="fixed z-[9999] w-14 h-14 rounded-full flex items-center justify-center hover:scale-105 active:scale-95"
          style={{
            background: [
              'linear-gradient(145deg, color-mix(in srgb, var(--primary) 20%, rgba(255,255,255,0.28)), rgba(255,255,255,0.10))',
              'linear-gradient(180deg, color-mix(in srgb, var(--card-bg-solid) 74%, transparent), color-mix(in srgb, var(--surface-elevated) 56%, transparent))',
            ].join(', '),
            color: 'var(--primary)',
            border: '1px solid color-mix(in srgb, var(--primary) 30%, rgba(255,255,255,0.38))',
            boxShadow: '0 18px 44px -22px color-mix(in srgb, var(--primary) 72%, transparent), inset 0 1px 0 rgba(255,255,255,0.35)',
            backdropFilter: 'blur(28px) saturate(190%)',
            WebkitBackdropFilter: 'blur(28px) saturate(190%)',
            bottom: 'calc(var(--dock-clearance-b, 0px) + 24px)',
            right: 'calc(var(--dock-clearance-r, 0px) + 24px)',
            transition: 'bottom 0.42s cubic-bezier(0.34,1.38,0.64,1), right 0.42s cubic-bezier(0.34,1.38,0.64,1), transform 0.15s',
          }}
        >
          <Sparkles size={22} />
          <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full animate-pulse" style={{ background: 'var(--success)', boxShadow: '0 0 0 2px color-mix(in srgb, var(--card-bg-solid) 82%, transparent), 0 0 12px var(--success)' }} />
        </button>
      )}

      {(open || panelMode) && (
        <div
          className="fixed z-[9999] flex flex-col overflow-hidden"
          style={panelMode ? {
            /* Panel mode: full-height sidebar on the right */
            right: 0,
            top: 0,
            width: 'clamp(320px, 33.333vw, 480px)',
            height: '100dvh',
            borderRadius: 0,
            background: chatShellBg,
            backdropFilter: 'blur(34px) saturate(190%)',
            WebkitBackdropFilter: 'blur(34px) saturate(190%)',
            borderLeft: '1px solid color-mix(in srgb, var(--text-primary) 10%, rgba(255,255,255,0.34))',
            boxShadow: '-18px 0 55px -36px rgba(0,0,0,0.55), inset 1px 0 0 rgba(255,255,255,0.18)',
          } : {
            /* Floating mode */
            bottom: 'calc(var(--dock-clearance-b, 0px) + 24px)',
            right: 'calc(var(--dock-clearance-r, 0px) + 24px)',
            width: '380px',
            maxWidth: 'calc(100vw - 2rem)',
            height: '560px',
            maxHeight: 'calc(100vh - var(--dock-clearance-b, 0px) - var(--dock-clearance-t, 0px) - 48px)',
            borderRadius: '26px',
            background: chatShellBg,
            backdropFilter: 'blur(34px) saturate(190%)',
            WebkitBackdropFilter: 'blur(34px) saturate(190%)',
            border: '1px solid color-mix(in srgb, var(--text-primary) 10%, rgba(255,255,255,0.38))',
            boxShadow: chatSurfaceShadow,
            transition: 'bottom 0.42s cubic-bezier(0.34,1.38,0.64,1), right 0.42s cubic-bezier(0.34,1.38,0.64,1)',
          }}
        >
          <header
            className="px-4 py-3 flex items-center gap-3 shrink-0"
            style={{
              background: 'linear-gradient(180deg, color-mix(in srgb, var(--card-bg-solid) 54%, transparent), color-mix(in srgb, var(--card-bg-solid) 20%, transparent))',
              borderBottom: '1px solid color-mix(in srgb, var(--text-primary) 8%, transparent)',
              color: 'var(--text-primary)',
            }}
          >
            <div
              className="w-9 h-9 rounded-2xl flex items-center justify-center"
              style={{
                color: 'var(--primary)',
                background: 'linear-gradient(145deg, color-mix(in srgb, var(--primary) 18%, rgba(255,255,255,0.20)), rgba(255,255,255,0.06))',
                border: '1px solid color-mix(in srgb, var(--primary) 28%, rgba(255,255,255,0.28))',
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25), 0 10px 24px -18px color-mix(in srgb, var(--primary) 70%, transparent)',
              }}
            >
              <Bot size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-bold tracking-tight">CEO Agent</div>
              <div className="text-[11px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                {workspaceId ? `Orchestrating · ${currentWorkspace?.name ?? 'Workspace'}` : 'Select a workspace to chat'}
              </div>
            </div>

            {/* Expand ↔ Minimize panel toggle */}
            {!panelMode ? (
              <button
                type="button"
                onClick={() => { setPanelMode(true); setOpen(true); }}
                className={iconButtonClass}
                style={glassIconButtonStyle}
                aria-label="Expand to side panel"
                title="Open as side panel"
              >
                <Maximize2 size={15} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPanelMode(false)}
                className={iconButtonClass}
                style={glassIconButtonStyle}
                aria-label="Back to floating"
                title="Minimize to floating"
              >
                <Minimize2 size={15} />
              </button>
            )}

            <button
              type="button"
              onClick={newSession}
              disabled={sending || messages.length === 0}
              className={iconButtonClass}
              style={glassIconButtonStyle}
              aria-label="New chat"
              title="New chat"
            >
              <MessageSquarePlus size={15} />
            </button>
            <button
              type="button"
              onClick={() => { setOpen(false); setPanelMode(false); }}
              className={iconButtonClass}
              style={glassIconButtonStyle}
              aria-label="Close"
            >
              {panelMode ? <X size={16} /> : <ChevronDown size={16} />}
            </button>
          </header>

          <div
            ref={scrollRef}
            className="ai-chat-scroll flex-1 overflow-y-auto px-4 py-4 space-y-3"
            style={{
              background: [
                'radial-gradient(circle at 16% 0%, color-mix(in srgb, var(--primary) 9%, transparent), transparent 34%)',
                'linear-gradient(180deg, color-mix(in srgb, var(--bg-secondary) 34%, transparent), color-mix(in srgb, var(--background) 18%, transparent))',
              ].join(', '),
            }}
          >
            {messages.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 gap-3 text-[var(--text-tertiary)]">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{
                    color: 'var(--primary)',
                    background: 'linear-gradient(145deg, color-mix(in srgb, var(--primary) 18%, rgba(255,255,255,0.18)), color-mix(in srgb, var(--card-bg-solid) 64%, transparent))',
                    border: '1px solid color-mix(in srgb, var(--primary) 28%, rgba(255,255,255,0.28))',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25), 0 14px 30px -22px color-mix(in srgb, var(--primary) 70%, transparent)',
                  }}
                >
                  <Sparkles size={22} />
                </div>
                <div className="text-[14px] font-bold text-[var(--text-primary)]">Ask the CEO anything</div>
                <div className="text-[12px] leading-relaxed max-w-[260px]">
                  I'll analyze and delegate to Tasks / Money / Relationship agents or any custom agents you create.
                </div>
                <div className="flex flex-col gap-1.5 mt-2 w-full">
                  {[
                    'Create 5 tasks for the landing page project this week',
                    'Summarize my financial status this month',
                    'Who have I not contacted in a long time?',
                  ].map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => { setInput(s); inputRef.current?.focus(); }}
                      className="text-left text-[12px] px-3 py-2 rounded-xl transition-all active:scale-[0.99]"
                      style={{
                        background: 'color-mix(in srgb, var(--card-bg-solid) 62%, transparent)',
                        border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))',
                        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18)',
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={`flex flex-col group ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed break-words ${
                    m.role === 'user' ? 'text-white rounded-br-md whitespace-pre-wrap' : 'text-[var(--text-primary)] rounded-bl-md'
                  }`}
                  style={m.role === 'user' ? {
                    background: 'linear-gradient(145deg, color-mix(in srgb, var(--primary) 96%, #fff 4%), color-mix(in srgb, var(--primary) 76%, #000 8%))',
                    boxShadow: '0 12px 24px -18px color-mix(in srgb, var(--primary) 70%, transparent), inset 0 1px 0 rgba(255,255,255,0.22)',
                    border: '1px solid color-mix(in srgb, var(--primary) 72%, rgba(255,255,255,0.24))',
                  } : {
                    background: 'color-mix(in srgb, var(--card-bg-solid) 70%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))',
                    boxShadow: '0 10px 24px -20px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.20)',
                    backdropFilter: 'blur(18px) saturate(170%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(170%)',
                  }}
                >
                  {m.role === 'assistant' ? <ChatMarkdown>{m.content}</ChatMarkdown> : m.content}
                </div>
                {/* Action buttons — visible on hover */}
                <div className="flex items-center gap-0.5 mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={() => copyMsg(m.content, i)}
                    className="p-1 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                    style={{ background: 'color-mix(in srgb, var(--card-bg-solid) 38%, transparent)' }}
                    title="Copy"
                  >
                    {copiedIdx === i ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  {m.role === 'user' && (
                    <>
                      <button
                        type="button"
                        onClick={() => editMsg(m.content)}
                        className="p-1 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                        style={{ background: 'color-mix(in srgb, var(--card-bg-solid) 38%, transparent)' }}
                        title="Edit"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void send(m.content)}
                        disabled={sending}
                        className="p-1 rounded-lg text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        style={{ background: 'color-mix(in srgb, var(--card-bg-solid) 38%, transparent)' }}
                        title="Resend"
                      >
                        <RotateCcw size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}

            {sending && (
              <div className="flex justify-start">
                <div
                  className="rounded-2xl rounded-bl-md px-3.5 py-2.5 text-[13px] text-[var(--text-tertiary)] flex items-center gap-2"
                  style={{
                    background: 'color-mix(in srgb, var(--card-bg-solid) 70%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.20)',
                  }}
                >
                  <Loader2 size={13} className="animate-spin" />
                  CEO is delegating to agents...
                </div>
              </div>
            )}
          </div>

          <div
            className="shrink-0 p-3"
            style={{
              background: 'linear-gradient(180deg, color-mix(in srgb, var(--card-bg-solid) 28%, transparent), color-mix(in srgb, var(--card-bg-solid) 58%, transparent))',
              borderTop: '1px solid color-mix(in srgb, var(--text-primary) 8%, transparent)',
            }}
          >
            {!workspaceId ? (
              <div className="text-[12px] text-[var(--text-tertiary)] text-center py-2">
                Select a workspace from the sidebar to chat with CEO.
              </div>
            ) : (
              <div className="relative flex items-end gap-2">
                <MentionHints
                  query={AT_TRIGGER.exec(input)?.[1] ?? ''}
                  workspaceId={workspaceId}
                  open={hintsOpen}
                  onPick={(text) => setInput(prev => replaceTriggerWithTag(prev, text))}
                  onDismiss={() => setHintsOpen(false)}
                />
                {/* Textarea wrapper with syntax-highlight mirror */}
                <div
                  className="flex-1 rounded-2xl transition-all"
                  style={{
                    display: 'grid',
                    maxHeight: '160px',
                    overflowY: 'auto',
                    background: 'color-mix(in srgb, var(--card-bg-solid) 58%, transparent)',
                    border: inputFocused
                      ? '1px solid color-mix(in srgb, var(--primary) 46%, rgba(255,255,255,0.28))'
                      : '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.22))',
                    boxShadow: inputFocused
                      ? '0 0 0 3px color-mix(in srgb, var(--primary) 14%, transparent), inset 0 1px 0 rgba(255,255,255,0.20)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.16)',
                    backdropFilter: 'blur(16px) saturate(170%)',
                    WebkitBackdropFilter: 'blur(16px) saturate(170%)',
                  }}
                >
                  {/* Mirror layer — renders @-tag highlights behind the textarea */}
                  <div
                    aria-hidden="true"
                    className="px-3.5 py-2.5 text-[13px] leading-relaxed pointer-events-none select-none"
                    style={{
                      gridArea: '1 / 1',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      overflowWrap: 'break-word',
                      minHeight: '42px',
                      color: 'var(--text-primary)',
                    }}
                    dangerouslySetInnerHTML={{ __html: buildHighlightedHtml(input) }}
                  />
                  {/* Actual textarea: transparent text so the mirror shows through */}
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => {
                      const v = e.target.value;
                      setInput(v);
                      setHintsOpen(AT_TRIGGER.test(v));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void send(input);
                      }
                    }}
                    onFocus={() => setInputFocused(true)}
                    onBlur={() => setInputFocused(false)}
                    placeholder="Delegate to CEO..."
                    rows={1}
                    className="ceo-chat-mirrored-input resize-none px-3.5 py-2.5 text-[13px] leading-relaxed focus:outline-none bg-transparent"
                    style={{
                      gridArea: '1 / 1',
                      minHeight: '42px',
                      color: input ? 'transparent' : undefined,
                      caretColor: 'var(--text-primary)',
                      overflow: 'hidden',
                    }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void send(input)}
                  disabled={!input.trim() || sending}
                  className="shrink-0 w-[42px] h-[42px] rounded-2xl text-white flex items-center justify-center transition-transform active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    background: 'linear-gradient(145deg, color-mix(in srgb, var(--primary) 92%, #fff 8%), color-mix(in srgb, var(--primary) 78%, #000 6%))',
                    boxShadow: '0 14px 28px -18px color-mix(in srgb, var(--primary) 76%, transparent), inset 0 1px 0 rgba(255,255,255,0.26)',
                    border: '1px solid color-mix(in srgb, var(--primary) 62%, rgba(255,255,255,0.22))',
                  }}
                  aria-label="Send"
                >
                  {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
