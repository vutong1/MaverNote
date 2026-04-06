'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme-context';
import type { Category, ColumnConfig, FilterConfig, SortConfig, ViewMode } from '@/types';
import { MessageSquarePlus, Plus, Send, Loader2, X } from 'lucide-react';

const MAX_SESSION_MESSAGES = 10;

/** Solid Apple-style accent (no gradient). */
const ACCENT_LIGHT = '#007aff';
const ACCENT_DARK = '#0a84ff';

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
  columns: Array<{
    key: string;
    label: string;
    dataType?: ColumnConfig['dataType'];
    isCustom?: boolean;
    visible?: boolean;
  }>;
  columnHints: Array<{ label: string; fieldKey: string }>;
};

type ChatMessage = { role: 'user' | 'assistant'; content: string };

type Props = {
  context: AiChatContext;
  onAfterAgentAction?: () => void | Promise<void>;
};

function AssistantMarkdown({ content }: { content: string }) {
  return (
    <div className="ai-chat-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const safeHref = href && (href.startsWith('http://') || href.startsWith('https://')) ? href : undefined;
            if (!safeHref) return <span>{children}</span>;
            return (
              <a href={safeHref} target="_blank" rel="noreferrer noopener" className="ai-chat-md-a">
                {children}
              </a>
            );
          },
          code: ({ className, children, ...props }: React.ComponentProps<'code'> & { className?: string }) => {
            const isBlock = /language-/.test(className || '');
            if (isBlock) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className="ai-chat-md-code-inline" {...props}>
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="ai-chat-md-pre">{children}</pre>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default function AiChatWidget({ context, onAfterAgentAction }: Props) {
  const { resolvedTheme } = useTheme();
  const accent = resolvedTheme === 'dark' ? ACCENT_DARK : ACCENT_LIGHT;

  const [open, setOpen] = useState(false);
  const [sessionId, setSessionId] = useState(0);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const subtitle = useMemo(() => {
    const parts = [context.selectedCategoryName];
    if (context.viewMode) parts.push(context.viewMode);
    return parts.filter(Boolean).join(' · ');
  }, [context.selectedCategoryName, context.viewMode]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, loading]);

  const newSession = useCallback(() => {
    setMessages([]);
    setSessionId((s) => s + 1);
    setInput('');
  }, []);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || loading) return;

    const historyForApi = [...messages, { role: 'user' as const, content: text }].slice(-MAX_SESSION_MESSAGES);
    setMessages(historyForApi);
    setInput('');
    setLoading(true);

    try {
      const { reply } = await api.ai.chat({
        messages: historyForApi,
        context: context as unknown as Record<string, unknown>,
      });
      setMessages((prev) => [...prev, { role: 'assistant' as const, content: reply }].slice(-MAX_SESSION_MESSAGES));
      if (onAfterAgentAction) {
        await onAfterAgentAction();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Request failed';
      setMessages((prev) =>
        [
          ...prev,
          {
            role: 'assistant' as const,
            content:
              `**Could not complete request**\n\n${msg}\n\nMake sure the backend is running and \`OPENAI_API_KEY\` is set.`,
          },
        ].slice(-MAX_SESSION_MESSAGES)
      );
    } finally {
      setLoading(false);
    }
  }, [context, input, loading, messages, onAfterAgentAction]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="fixed bottom-4 right-4 md:bottom-6 md:right-6 z-[100] flex h-[52px] w-[52px] items-center justify-center rounded-full shadow-md transition-[transform,box-shadow] hover:shadow-lg active:scale-[0.97]"
        style={{
          backgroundColor: accent,
          color: '#ffffff',
          boxShadow: '0 4px 14px rgba(0, 0, 0, 0.18)',
        }}
        title="Assistant"
        aria-expanded={open}
        aria-label={open ? 'Close assistant' : 'Open assistant'}
      >
        {open ? <X className="h-[22px] w-[22px] stroke-[2.25]" /> : <MessageSquarePlus className="h-[22px] w-[22px] stroke-[2]" />}
      </button>

      {open && (
        <div
          className="fixed bottom-[5rem] md:bottom-[5.5rem] right-4 md:right-6 z-[100] flex w-[min(100vw-2rem,380px)] flex-col overflow-hidden rounded-[20px] border ai-chat-glass"
          style={{
            height: 'min(540px, calc(100vh - 7rem))',
            borderColor: 'var(--border-color)',
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.06)',
          }}
        >
          <header
            className="flex shrink-0 items-start gap-3 border-b px-4 py-3.5"
            style={{
              borderColor: 'var(--border-color)',
              background: 'color-mix(in srgb, var(--card-bg) 88%, transparent)',
            }}
          >
            <div className="min-w-0 flex-1 pt-0.5">
              <div
                className="text-[13px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-geist-sans), system-ui, sans-serif' }}
              >
                Assistant
              </div>
              <div className="mt-0.5 truncate text-[11px] leading-tight" style={{ color: 'var(--text-tertiary)' }}>
                {subtitle}
              </div>
              <div className="mt-1 text-[10px] font-medium uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                Last {MAX_SESSION_MESSAGES} messages · full data access
              </div>
            </div>
            <div className="flex shrink-0 flex-col gap-1.5">
              <button
                type="button"
                onClick={newSession}
                className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:opacity-90"
                style={{
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-secondary)',
                  background: 'var(--input-bg)',
                }}
                title="Start a new conversation"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                New session
              </button>
            </div>
          </header>

          <div
            ref={listRef}
            className="ai-chat-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-3"
          >
            {messages.length === 0 && (
              <p className="px-1 text-[12px] leading-[1.5]" style={{ color: 'var(--text-secondary)' }}>
                Ask to manage tasks, categories, documents, or shares. Replies support{' '}
                <strong className="font-medium" style={{ color: 'var(--text-primary)' }}>
                  Markdown
                </strong>
                . Each session keeps the latest {MAX_SESSION_MESSAGES} messages as context.
              </p>
            )}
            {messages.map((m, i) => (
              <div
                key={`${sessionId}-${i}-${m.role}`}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className="max-w-[92%] rounded-[14px] px-3 py-2.5 text-[13px] leading-snug"
                  style={{
                    background:
                      m.role === 'user'
                        ? 'color-mix(in srgb, var(--text-primary) 8%, var(--card-bg))'
                        : 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)',
                    border:
                      m.role === 'user'
                        ? '1px solid color-mix(in srgb, var(--border-color) 70%, transparent)'
                        : '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {m.role === 'assistant' ? (
                    <AssistantMarkdown content={m.content} />
                  ) : (
                    <span className="whitespace-pre-wrap">{m.content}</span>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div
                  className="max-w-[70%] rounded-[14px] px-3.5 py-3.5 text-[13px] leading-snug flex items-center gap-1.5"
                  style={{
                    background: 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_infinite]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.2s_infinite]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-[pulse_1.5s_ease-in-out_0.4s_infinite]" />
                </div>
              </div>
            )}
          </div>

          <footer
            className="shrink-0 border-t px-3 py-3"
            style={{
              borderColor: 'var(--border-color)',
              background: 'color-mix(in srgb, var(--header-bg) 85%, transparent)',
            }}
          >
            <div className="flex gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Message…"
                rows={2}
                className="min-h-[44px] flex-1 resize-none rounded-[12px] border px-3 py-2.5 text-[13px] outline-none transition-shadow focus:ring-1"
                style={{
                  background: 'var(--input-bg)',
                  borderColor: 'var(--input-border)',
                  color: 'var(--text-primary)',
                  caretColor: accent,
                  fontFamily: 'var(--font-geist-sans), system-ui, sans-serif',
                }}
              />
              <button
                type="button"
                onClick={() => void send()}
                disabled={loading || !input.trim()}
                className="flex h-11 w-11 shrink-0 items-center justify-center self-end rounded-[12px] transition-opacity disabled:opacity-35"
                style={{ backgroundColor: accent, color: '#fff' }}
                aria-label="Send"
              >
                <Send className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </footer>
        </div>
      )}
    </>
  );
}

export function buildAiColumnHints(columns: ColumnConfig[]): Array<{ label: string; fieldKey: string }> {
  return columns
    .filter((c) => c.isCustom && c.key.startsWith('custom:'))
    .map((c) => ({ label: c.label, fieldKey: c.key.replace(/^custom:/, '') }));
}

export function buildAiColumnsSummary(columns: ColumnConfig[]) {
  return columns
    .filter((c) => c.visible !== false)
    .map((c) => ({
      key: c.key,
      label: c.label,
      dataType: c.dataType,
      isCustom: c.isCustom,
      visible: c.visible,
    }));
}
