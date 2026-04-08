'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Plus, Zap, Sparkles, Loader2, MessageSquarePlus, Send, RotateCcw } from 'lucide-react';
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

type ChatMessage = { role: 'user' | 'assistant'; content: string };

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
    'tạo cho tôi', 'tạo task', 'tạo một task', 'tạo cho mình',
    'create task', 'create a task', 'add task named', 'thêm task',
    'làm task', 'task tên', 'task có tên', 'độ ưu tiên',
    'deadline', 'hạn chót', ' ưu tiên ', 'urgent ', 'high priority',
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
  const [isAiMode, setIsAiMode] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionId, setSessionId] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // AI-mode detection when panel is closed
  useEffect(() => {
    if (chatOpen) return;
    setIsAiMode(value.trim().length > 5 && looksLikeAiPrompt(value));
  }, [value, chatOpen]);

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

  // Quick-add a task (used as a secondary action from chat panel too)
  const commit = useCallback(async () => {
    const t = value.trim();
    if (!t || disabled || busy) return;
    setBusy(true);
    try {
      let taskData: Partial<Task>;
      if (isAiMode) {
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
  }, [value, disabled, busy, onSubmit, isAiMode, categories]);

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

  // Chat send (streaming)
  const sendChat = useCallback(async () => {
    const text = value.trim();
    if (!text || chatLoading || isStreaming || !context) return;
    const historyForApi = [...messages, { role: 'user' as const, content: text }].slice(-MAX_SESSION_MESSAGES);
    setMessages(historyForApi);
    setValue('');
    if (textareaRef.current) textareaRef.current.style.height = '36px';
    setChatLoading(true);
    setMessages((prev) => [...prev, { role: 'assistant' as const, content: '' }]);
    let accumulated = '';
    try {
      await api.ai.chatStream(
        { messages: historyForApi, context: context as unknown as Record<string, unknown> },
        (token) => {
          if (!accumulated) { setChatLoading(false); setIsStreaming(true); }
          accumulated += token;
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated.length - 1;
            if (last >= 0 && updated[last].role === 'assistant') {
              updated[last] = { role: 'assistant', content: accumulated };
            }
            return updated.slice(-MAX_SESSION_MESSAGES);
          });
        },
        (err) => {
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
      );
      if (onAfterAgentAction) await onAfterAgentAction();
    } catch (e) {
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
  }, [value, chatLoading, isStreaming, messages, context, onAfterAgentAction]);

  const newSession = useCallback(() => {
    setMessages([]);
    setSessionId((s) => s + 1);
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '36px';
      textareaRef.current.focus();
    }
  }, []);

  // Left icon is now the unified toggle — clicking it opens/closes the panel
  const toggleChat = useCallback(() => {
    if (!context) return;
    setChatOpen((v) => {
      if (!v) setTimeout(() => textareaRef.current?.focus(), 50);
      return !v;
    });
  }, [context]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (chatOpen) void sendChat();
      else void commit();
    }
    if (e.key === 'Escape') {
      if (chatOpen) setChatOpen(false);
      else (e.target as HTMLTextAreaElement).blur();
    }
  };

  // Icon & colour logic
  const iconColor = justAdded
    ? 'var(--success)'
    : chatOpen
      ? accent
      : isAiMode
        ? 'var(--purple)'
        : 'var(--primary)';
  const iconBg = justAdded
    ? 'color-mix(in srgb, var(--success) 15%, transparent)'
    : chatOpen
      ? `color-mix(in srgb, ${accent} 15%, transparent)`
      : isAiMode
        ? 'color-mix(in srgb, var(--purple) 15%, transparent)'
        : 'var(--primary-light)';

  const barBorderColor = chatOpen
    ? accent
    : justAdded
      ? 'var(--success)'
      : isAiMode
        ? 'color-mix(in srgb, var(--purple) 50%, var(--border-color))'
        : value.trim()
          ? 'var(--primary)'
          : 'var(--border-color)';

  // Action button label / icon
  const actionLabel = chatOpen
    ? (chatLoading ? '…' : <Send size={14} strokeWidth={2.5} />)
    : isParsing ? '…' : busy ? '…' : isAiMode ? 'AI Add' : 'Add';

  const actionDisabled = chatOpen
    ? chatLoading || isStreaming || !value.trim()
    : disabled || busy || !value.trim();

  const actionBg = chatOpen ? accent : isAiMode ? 'var(--purple)' : accent;

  return (
    <div className="pointer-events-none fixed bottom-0 left-0 right-0 z-[140] flex flex-col items-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 gap-1.5">

      {/* AI hint pill (capture mode, panel closed) */}
      {isAiMode && !chatOpen && !justAdded && (
        <div
          className="pointer-events-auto flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold animate-in fade-in-0 slide-in-from-bottom-1 duration-200"
          style={{
            background: 'color-mix(in srgb, var(--purple) 12%, var(--surface-elevated))',
            color: 'var(--purple)',
            border: '1px solid color-mix(in srgb, var(--purple) 25%, transparent)',
          }}
        >
          <Sparkles size={11} />
          AI sẽ tự động điền thông tin từ prompt của bạn
        </div>
      )}

      {/* Chat panel */}
      {chatOpen && (
        <div
          className="pointer-events-auto w-full max-w-lg rounded-[18px] border flex flex-col overflow-hidden animate-in fade-in-0 slide-in-from-bottom-2 duration-200"
          style={{
            height: 'min(300px, calc(100vh - 12rem))',
            background: 'var(--surface-elevated)',
            borderColor: `color-mix(in srgb, ${accent} 40%, var(--border-color))`,
            boxShadow: `0 -4px 24px var(--shadow-color), 0 0 0 1px color-mix(in srgb, ${accent} 15%, transparent)`,
          }}
        >
          {/* Panel header */}
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-3.5 py-2 border-b"
            style={{ borderColor: 'var(--border-color)', background: 'color-mix(in srgb, var(--card-bg) 90%, transparent)' }}
          >
            <div className="flex items-center gap-2">
              <div className="flex h-5 w-5 items-center justify-center rounded-full" style={{ background: accent }}>
                <MessageSquarePlus size={11} strokeWidth={2.5} style={{ color: '#fff' }} />
              </div>
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>Assistant</span>
              <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>· {messages.filter(m => m.role === 'user').length}/{MAX_SESSION_MESSAGES}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {/* Quick-add shortcut inside panel */}
              {value.trim() && !chatLoading && !isStreaming && (
                <button
                  type="button"
                  onClick={() => void commit()}
                  className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium transition-opacity hover:opacity-70"
                  style={{ background: 'var(--primary-light)', color: 'var(--primary)', border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)' }}
                  title="Add as task (bypass AI chat)"
                >
                  <Plus size={9} strokeWidth={2.5} />
                  Add Task
                </button>
              )}
              <button
                type="button"
                onClick={newSession}
                className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium transition-opacity hover:opacity-70"
                style={{ background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}
                title="New session"
              >
                <RotateCcw size={9} strokeWidth={2.5} />
                New
              </button>
            </div>
          </div>

          {/* Messages */}
          <div ref={listRef} className="ai-chat-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
            {messages.length === 0 && (
              <p className="text-[11.5px] leading-relaxed px-0.5" style={{ color: 'var(--text-secondary)' }}>
                Hỏi về tasks, danh mục, tài liệu… hoặc yêu cầu AI <strong style={{ color: 'var(--text-primary)' }}>tạo / cập nhật</strong> dữ liệu. Hỗ trợ <strong style={{ color: 'var(--text-primary)' }}>Markdown</strong>.
              </p>
            )}
            {messages.map((m, i) => (
              <div key={`${sessionId}-${i}-${m.role}`} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className="max-w-[92%] rounded-[12px] px-3 py-2 text-[12.5px] leading-snug"
                  style={{
                    background: m.role === 'user'
                      ? 'color-mix(in srgb, var(--text-primary) 8%, var(--card-bg))'
                      : 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {m.role === 'assistant'
                    ? <AssistantMarkdown content={m.content} />
                    : <span className="whitespace-pre-wrap">{m.content}</span>}
                </div>
              </div>
            ))}
            {chatLoading && !(messages.at(-1)?.role === 'assistant' && messages.at(-1)?.content) && (
              <div className="flex justify-start">
                <div
                  className="rounded-[12px] px-3.5 py-3 flex items-center gap-1"
                  style={{ background: 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)', border: '1px solid var(--border-color)' }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_infinite]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.2s_infinite]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.4s_infinite]" />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Unified bar ── */}
      <div
        className={`pointer-events-auto flex w-full max-w-lg items-end gap-2.5 rounded-2xl border px-3.5 py-2.5 shadow-lg backdrop-blur-xl transition-all ${
          justAdded ? 'quick-capture-success' : ''
        }`}
        style={{
          background: 'var(--surface-elevated)',
          boxShadow: '0 -4px 24px var(--shadow-color)',
          borderColor: barBorderColor,
        }}
      >
        {/* Left icon — clicking toggles the AI panel (when context available) */}
        <button
          type="button"
          onClick={toggleChat}
          disabled={!context}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all hover:opacity-80 disabled:cursor-default disabled:hover:opacity-100"
          style={{ background: iconBg, color: iconColor }}
          title={context ? (chatOpen ? 'Close AI chat' : 'Open AI chat') : undefined}
          aria-label={context ? (chatOpen ? 'Close AI chat' : 'Open AI chat') : undefined}
          aria-pressed={chatOpen}
        >
          {isParsing ? (
            <Loader2 size={18} strokeWidth={2} className="animate-spin" />
          ) : justAdded ? (
            <Zap size={18} strokeWidth={2} aria-hidden />
          ) : chatOpen ? (
            <MessageSquarePlus size={18} strokeWidth={2} aria-hidden style={{ color: accent }} />
          ) : isAiMode ? (
            <Sparkles size={18} strokeWidth={2} aria-hidden />
          ) : (
            <Plus size={18} strokeWidth={2} aria-hidden />
          )}
        </button>

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            resizeTextarea(e.target, chatOpen);
          }}
          onKeyDown={onKeyDown}
          disabled={(disabled || busy) && !chatOpen}
          placeholder={
            chatOpen
              ? 'Nhắn tin, hoặc giao nhiệm vụ cho AI…'
              : "Thêm task nhanh, hoặc nhấn icon AI để chat…"
          }
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none placeholder:font-normal placeholder:opacity-50 resize-none py-1.5 overflow-y-hidden"
          style={{ color: 'var(--text-primary)' }}
          aria-label={chatOpen ? 'Chat with AI assistant' : 'Quick add task'}
        />

        {/* Hint badge (capture mode only) */}
        {!chatOpen && (
          isAiMode ? (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0"
              style={{
                background: 'color-mix(in srgb, var(--purple) 15%, transparent)',
                color: 'var(--purple)',
                border: '1px solid color-mix(in srgb, var(--purple) 25%, transparent)',
              }}
            >
              <Sparkles size={9} />
              AI
            </span>
          ) : (
            <kbd
              className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0"
              style={{ background: 'var(--sidebar-hover)', color: 'var(--text-tertiary)', border: '1px solid var(--border-color)' }}
            >
              Enter
            </kbd>
          )
        )}

        {/* Unified action button */}
        <button
          type="button"
          onClick={() => chatOpen ? void sendChat() : void commit()}
          disabled={actionDisabled}
          className="shrink-0 rounded-xl px-3.5 py-2 text-[12px] font-semibold transition-all disabled:opacity-30 hover:shadow-md active:scale-95"
          style={{ background: actionBg, color: '#fff' }}
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}

