'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Plus, Zap, Loader2, MessageSquarePlus, Send, RotateCcw, Minus, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme-context';
import type { Category, ColumnConfig, FilterConfig, SortConfig, Task, ViewMode } from '@/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export type AiChatContext = {
  selectedCategoryId: string | null;
  selectedCategoryName: string;
  selectedCategoryType: Category['type'] | null;
  isAllTasks: boolean;
  view: 'tasks_project' | 'tasks_today' | 'tasks_calendar' | 'tasks_kanban' | 'document' | 'folder_browser';
  viewMode: ViewMode | null;
  filters: FilterConfig[];
  sort: SortConfig | null;
  groupBy: string | null;
  columns: Array<{ key: string; label: string; dataType?: ColumnConfig['dataType']; isCustom?: boolean; visible?: boolean }>;
  columnHints: Array<{ label: string; fieldKey: string }>;
  workspace_id: string;
};

export function buildAiColumnHints(columns: ColumnConfig[]): Array<{ label: string; fieldKey: string }> {
  return columns
    .filter((c) => c.isCustom && c.key.startsWith('custom:'))
    .map((c) => ({ label: c.label, fieldKey: c.key.replace(/^custom:/, '') }));
}

export function buildAiColumnsSummary(columns: ColumnConfig[]) {
  return columns
    .filter((c) => c.visible !== false)
    .map((c) => ({ key: c.key, label: c.label, dataType: c.dataType, isCustom: c.isCustom, visible: c.visible }));
}

const MAX_SESSION_MESSAGES = 10;
const ACCENT_LIGHT = '#007aff';
const ACCENT_DARK = '#0a84ff';

type ChatMessage = { role: 'user' | 'assistant'; content: string; model?: string };

function AssistantMarkdown({ content }: { content: string }) {
  return (
    <div className="ai-chat-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const safe = href && (href.startsWith('http://') || href.startsWith('https://')) ? href : undefined;
            if (!safe) return <span>{children}</span>;
            return <a href={safe} target="_blank" rel="noreferrer noopener" className="ai-chat-md-a">{children}</a>;
          },
          code: ({ className, children, ...props }: React.ComponentProps<'code'> & { className?: string }) => {
            if (/language-/.test(className || '')) return <code className={className} {...props}>{children}</code>;
            return <code className="ai-chat-md-code-inline" {...props}>{children}</code>;
          },
          pre: ({ children }) => <pre className="ai-chat-md-pre">{children}</pre>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

type QuickCaptureBarProps = {
  onSubmit: (task: Partial<Task>) => void | Promise<void>;
  disabled?: boolean;
  categories?: Category[];
  context?: AiChatContext;
  onAfterAgentAction?: () => void | Promise<void>;
};

function looksLikeAiPrompt(text: string): boolean {
  const lower = text.toLowerCase();
  const triggers = [
    'táº¡o cho tÃ´i', 'táº¡o task', 'táº¡o má»™t task', 'táº¡o cho mÃ¬nh',
    'create task', 'create a task', 'add task named', 'thÃªm task',
    'lÃ m task', 'task tÃªn', 'task cÃ³ tÃªn', 'Ä‘á»™ Æ°u tiÃªn',
    'deadline', 'háº¡n chÃ³t', ' Æ°u tiÃªn ', 'urgent ', 'high priority',
  ];
  return triggers.some(t => lower.includes(t));
}

export default function QuickCaptureBar({
  onSubmit, disabled, categories = [], context, onAfterAgentAction,
}: QuickCaptureBarProps) {
  const { resolvedTheme } = useTheme();
  const accent = resolvedTheme === 'dark' ? ACCENT_DARK : ACCENT_LIGHT;

  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionId, setSessionId] = useState(0);
  const [barVisible, setBarVisible] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  // Auto-scroll chat
  useEffect(() => {
    if (!chatOpen) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, chatOpen, chatLoading]);

  const resizeTextarea = useCallback((el: HTMLTextAreaElement, isChatOpen: boolean) => {
    el.style.height = '0';
    el.style.height = Math.min(el.scrollHeight, isChatOpen ? 100 : 240) + 'px';
  }, []);

  useEffect(() => {
    if (textareaRef.current) resizeTextarea(textareaRef.current, chatOpen);
  }, [chatOpen, resizeTextarea]);

  // Quick-add a task (secondary action from panel header)
  const commit = useCallback(async () => {
    const t = value.trim();
    if (!t || disabled || busy) return;
    setBusy(true);
    try {
      let taskData: Partial<Task>;
      if (looksLikeAiPrompt(t)) {
        setIsParsing(true);
        try {
          const parsed = await api.ai.parseTask(t, categories);
          taskData = {
            title: parsed.title || t,
            priority: parsed.priority || 'Normal',
            status: parsed.status || 'Todo',
            estimate_deadline: parsed.estimate_deadline || '',
            work_for: parsed.work_for || '',
            assignees: (parsed as Partial<Task>).assignees || '',
            notes: parsed.notes || '',
            description: parsed.description || '',
            time_to_do: parsed.time_to_do || '',
          };
        } catch {
          taskData = { title: t };
        } finally {
          setIsParsing(false);
        }
      } else {
        taskData = { title: t };
      }
      await onSubmit(taskData);
      setValue('');
      if (textareaRef.current) textareaRef.current.style.height = '36px';
      setJustAdded(true);
    } finally {
      setBusy(false);
    }
  }, [value, disabled, busy, onSubmit, categories]);

  useEffect(() => {
    if (!justAdded) return;
    const timer = setTimeout(() => setJustAdded(false), 1500);
    return () => clearTimeout(timer);
  }, [justAdded]);

  // Ctrl+K global shortcut
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Chat send (streaming) â€” also opens panel if closed
  const sendChat = useCallback(async () => {
    const text = value.trim();
    if (!text || chatLoading || isStreaming || !context) return;
    // Open panel if not yet open
    if (!chatOpen) setChatOpen(true);
    const historyForApi = [...messages, { role: 'user' as const, content: text }].slice(-MAX_SESSION_MESSAGES);
    setMessages(historyForApi);
    setValue('');
    if (textareaRef.current) textareaRef.current.style.height = '36px';
    setChatLoading(true);
    setMessages((prev) => [...prev, { role: 'assistant' as const, content: '' }]);
    let accumulated = '';
    let displayed = '';
    let streamedModel = '';
    let streamDone = false;
    let typeInterval: NodeJS.Timeout | null = null;

    try {
      await api.ai.chatStream(
        { messages: historyForApi, context: context as unknown as Record<string, unknown> },
        (token) => {
          if (!typeInterval) {
            setChatLoading(false);
            setIsStreaming(true);
            typeInterval = setInterval(() => {
              if (displayed.length < accumulated.length) {
                const diff = accumulated.length - displayed.length;
                const chunkSize = diff > 40 ? Math.floor(diff / 4) : diff > 10 ? 2 : 1;
                displayed += accumulated.slice(displayed.length, displayed.length + chunkSize);
                setMessages((prev) => {
                  const updated = [...prev];
                  const last = updated.length - 1;
                  if (last >= 0 && updated[last].role === 'assistant') {
                    updated[last] = { role: 'assistant', content: displayed };
                  }
                  return updated.slice(-MAX_SESSION_MESSAGES);
                });
              } else if (streamDone) {
                if (typeInterval) {
                  clearInterval(typeInterval);
                  typeInterval = null;
                }
              }
            }, 20);
          }
          accumulated += token;
        },
        (err) => {
          streamDone = true;
          setChatLoading(false);
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated.length - 1;
            if (last >= 0 && updated[last].role === 'assistant') {
              updated[last] = { role: 'assistant', content: `**Error**\n\n${err}` };
            }
            return updated;
          });
        },
        (meta) => { if (meta.model) streamedModel = meta.model; },
      );
      streamDone = true;
      
      // Attach model label to last assistant message, and ensure it catches up if interval is slow
      setMessages((prev) => {
        const updated = [...prev];
        const last = updated.length - 1;
        if (last >= 0 && updated[last].role === 'assistant') {
          updated[last] = { ...updated[last], content: accumulated, model: streamedModel || updated[last].model };
        }
        return updated;
      });
      
      if (onAfterAgentAction) await onAfterAgentAction();
    } catch (e) {
      streamDone = true;
      const msg = e instanceof Error ? e.message : 'Request failed';
      setMessages((prev) => {
        const updated = [...prev];
        const last = updated.length - 1;
        if (last >= 0 && updated[last].role === 'assistant') {
          updated[last] = { role: 'assistant', content: `**Error**\n\n${msg}` };
        }
        return updated;
      });
    } finally {
      setChatLoading(false);
      setIsStreaming(false);
    }
  }, [value, chatLoading, isStreaming, chatOpen, messages, context, onAfterAgentAction]);

  const newSession = useCallback(() => {
    setMessages([]);
    setSessionId((s) => s + 1);
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '36px';
      textareaRef.current.focus();
    }
  }, []);

  // Enter always sends to AI (opens panel if needed); Escape closes panel
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (context) void sendChat();
      else void commit();
    }
    if (e.key === 'Escape') {
      if (chatOpen) setChatOpen(false);
      else (e.target as HTMLTextAreaElement).blur();
    }
  };

  // Collapsed: floating chat bubble (FAB) in bottom-right corner.
  if (!barVisible) {
    return (
      <div
        className="pointer-events-none fixed z-[140]"
        style={{
          right: 'max(1rem, env(safe-area-inset-right))',
          bottom: 'max(1rem, env(safe-area-inset-bottom))',
        }}
      >
        <button
          type="button"
          onClick={() => { setBarVisible(true); setChatOpen(true); setTimeout(() => textareaRef.current?.focus(), 50); }}
          className="pointer-events-auto group relative flex h-14 w-14 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95"
          style={{
            background: accent,
            color: '#fff',
            boxShadow: `0 10px 30px color-mix(in srgb, ${accent} 45%, transparent), 0 4px 12px var(--shadow-color)`,
          }}
          title="Chat with AI assistant"
          aria-label="Open AI assistant"
        >
          <MessageSquarePlus size={22} strokeWidth={2} />
        </button>
      </div>
    );
  }

  // Expanded: bottom-right chatbot widget card.
  return (
    <div
      className="pointer-events-none fixed z-[140] flex flex-col items-end"
      style={{
        right: 'max(1rem, env(safe-area-inset-right))',
        bottom: 'max(1rem, env(safe-area-inset-bottom))',
      }}
    >
      <div
        className="pointer-events-auto flex flex-col overflow-hidden rounded-[18px] border backdrop-blur-xl animate-in fade-in-0 slide-in-from-bottom-2 duration-200"
        style={{
          width: 'min(380px, calc(100vw - 2rem))',
          height: 'min(560px, calc(100vh - 6rem))',
          background: 'var(--surface-elevated)',
          borderColor: `color-mix(in srgb, ${accent} 30%, var(--border-color))`,
          boxShadow: `0 20px 48px var(--shadow-color), 0 0 0 1px color-mix(in srgb, ${accent} 12%, transparent)`,
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 border-b"
          style={{
            borderColor: 'var(--border-color)',
            background: `linear-gradient(180deg, color-mix(in srgb, ${accent} 10%, var(--card-bg)) 0%, var(--card-bg) 100%)`,
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
              style={{ background: accent, boxShadow: `0 2px 8px color-mix(in srgb, ${accent} 35%, transparent)` }}
            >
              <MessageSquarePlus size={15} strokeWidth={2.5} style={{ color: '#fff' }} />
            </div>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                AI Assistant
              </span>
              <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                {messages.filter(m => m.role === 'user').length}/{MAX_SESSION_MESSAGES} messages · Markdown
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={newSession}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title="New session"
              aria-label="New session"
            >
              <RotateCcw size={13} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => { setBarVisible(false); setChatOpen(false); }}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title="Minimize"
              aria-label="Minimize widget"
            >
              <Minus size={14} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => { setBarVisible(false); setChatOpen(false); setMessages([]); }}
              className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title="Close"
              aria-label="Close widget"
            >
              <X size={14} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div
          ref={listRef}
          className="ai-chat-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3 space-y-2"
          style={{ background: 'var(--card-bg)' }}
        >
          {messages.length === 0 && (
            <div
              className="rounded-[14px] px-3.5 py-3 text-[12px] leading-relaxed"
              style={{
                background: `color-mix(in srgb, ${accent} 8%, var(--sidebar-bg))`,
                border: `1px solid color-mix(in srgb, ${accent} 20%, var(--border-color))`,
                color: 'var(--text-secondary)',
              }}
            >
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Zap size={12} strokeWidth={2.5} style={{ color: accent }} />
                Hi! How can I help?
              </div>
              Ask about tasks, categories, documents, or ask me to <strong style={{ color: 'var(--text-primary)' }}>create / update</strong> data for you.
            </div>
          )}
          {messages.map((m, i) => (
            <div key={`${sessionId}-${i}-${m.role}`} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className="max-w-[88%] rounded-[14px] px-3 py-2 text-[12.5px] leading-snug"
                style={{
                  background: m.role === 'user' ? accent : 'var(--sidebar-bg)',
                  border: m.role === 'user' ? 'none' : '1px solid var(--border-color)',
                  color: m.role === 'user' ? '#fff' : 'var(--text-primary)',
                  borderBottomRightRadius: m.role === 'user' ? 4 : undefined,
                  borderBottomLeftRadius: m.role === 'assistant' ? 4 : undefined,
                }}
              >
                {m.role === 'assistant'
                  ? <AssistantMarkdown content={m.content} />
                  : <span className="whitespace-pre-wrap">{m.content}</span>}
                {m.role === 'assistant' && m.model && (
                  <div className="mt-1.5 flex items-center gap-1">
                    <span
                      className="text-[9.5px] px-1.5 py-[1px] rounded font-mono"
                      style={{ color: 'var(--text-tertiary)', background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}
                    >
                      {m.model}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
          {chatLoading && !(messages.at(-1)?.role === 'assistant' && messages.at(-1)?.content) && (
            <div className="flex justify-start">
              <div
                className="rounded-[14px] rounded-bl-[4px] px-3.5 py-3 flex items-center gap-1"
                style={{ background: 'var(--sidebar-bg)', border: '1px solid var(--border-color)' }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_infinite]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.2s_infinite]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.4s_infinite]" />
              </div>
            </div>
          )}
        </div>

        {/* Footer input */}
        <div
          className={`shrink-0 flex items-end gap-2 px-2.5 py-2.5 border-t ${justAdded ? 'quick-capture-success' : ''}`}
          style={{ borderColor: 'var(--border-color)', background: 'var(--surface-elevated)' }}
        >
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-all"
            style={{
              background: justAdded
                ? 'color-mix(in srgb, var(--success) 15%, transparent)'
                : 'var(--primary-light)',
              color: justAdded ? 'var(--success)' : 'var(--primary)',
            }}
            aria-hidden
          >
            {isParsing ? (
              <Loader2 size={15} strokeWidth={2} className="animate-spin" />
            ) : justAdded ? (
              <Zap size={15} strokeWidth={2} />
            ) : (
              <MessageSquarePlus size={15} strokeWidth={2} />
            )}
          </div>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              resizeTextarea(e.target, true);
            }}
            onKeyDown={onKeyDown}
            disabled={disabled && !context}
            placeholder={context ? 'Message AI or assign a task…' : 'Type a prompt…'}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none placeholder:font-normal placeholder:opacity-50 resize-none py-1.5 overflow-y-auto"
            style={{ color: 'var(--text-primary)', maxHeight: 100 }}
            aria-label="Chat with AI assistant"
            rows={1}
          />
          {value.trim() && !chatLoading && !isStreaming && context && (
            <button
              type="button"
              onClick={() => void commit()}
              className="shrink-0 flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition-opacity hover:opacity-70"
              style={{
                background: 'var(--primary-light)',
                color: 'var(--primary)',
                border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)',
              }}
              title="Add as task (bypass AI)"
            >
              <Plus size={11} strokeWidth={2.5} />
            </button>
          )}
          <button
            type="button"
            onClick={() => context ? void sendChat() : void commit()}
            disabled={chatLoading || isStreaming || disabled || busy || !value.trim()}
            className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg transition-all disabled:opacity-30 active:scale-95"
            style={{
              background: accent,
              color: '#fff',
              boxShadow: value.trim() ? `0 4px 12px color-mix(in srgb, ${accent} 35%, transparent)` : 'none',
            }}
            title="Send"
            aria-label="Send message"
          >
            {chatLoading || isParsing
              ? <Loader2 size={14} strokeWidth={2.5} className="animate-spin" />
              : <Send size={14} strokeWidth={2.5} />}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
