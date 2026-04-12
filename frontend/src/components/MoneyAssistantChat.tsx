'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Banknote, Loader2, MessageSquare, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { api } from '@/lib/api';

const MAX_SESSION_MESSAGES = 12;
const ACCENT = '#00c7be';
const ACCENT_DIM = 'color-mix(in srgb, #00c7be 85%, #34c759)';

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

export type FinanceTab = 'jars' | 'transactions' | 'debts' | 'assets' | 'goals' | 'overview' | 'money_flow';

type MoneyAssistantChatProps = {
  financeTab: FinanceTab;
  onTabChange?: (tab: FinanceTab) => void;
  onAfterAgentAction?: () => void | Promise<void>;
};

export default function MoneyAssistantChat({ financeTab, onTabChange, onAfterAgentAction }: MoneyAssistantChatProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const financeTabRef = useRef(financeTab);
  useEffect(() => {
    financeTabRef.current = financeTab;
  }, [financeTab]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionId, setSessionId] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, open, chatLoading]);

  const sendChat = useCallback(async () => {
    const text = value.trim();
    if (!text || chatLoading || isStreaming) return;
    const historyForApi = [...messages, { role: 'user' as const, content: text }].slice(-MAX_SESSION_MESSAGES);
    setMessages(historyForApi);
    setValue('');
    if (textareaRef.current) textareaRef.current.style.height = '40px';
    setChatLoading(true);
    setMessages((prev) => [...prev, { role: 'assistant' as const, content: '' }]);
    let accumulated = '';
    let streamedModel = '';
    try {
      await api.ai.chatStream(
        {
          messages: historyForApi,
          context: {
            assistant_mode: 'finance',
            finance_tab: financeTabRef.current,
          },
        },
        (token) => {
          if (!accumulated) {
            setChatLoading(false);
            setIsStreaming(true);
          }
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
        (meta) => {
          if (meta.model) streamedModel = meta.model;
        },
        (tab) => {
          const valid: FinanceTab[] = ['jars', 'transactions', 'debts', 'assets', 'goals', 'overview', 'money_flow'];
          if (valid.includes(tab as FinanceTab)) onTabChange?.(tab as FinanceTab);
        },
      );
      if (streamedModel) {
        setMessages((prev) => {
          const updated = [...prev];
          const last = updated.length - 1;
          if (last >= 0 && updated[last].role === 'assistant') {
            updated[last] = { ...updated[last], model: streamedModel };
          }
          return updated;
        });
      }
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
  }, [value, chatLoading, isStreaming, messages, onTabChange, onAfterAgentAction]);

  const newSession = useCallback(() => {
    setMessages([]);
    setSessionId((s) => s + 1);
    setValue('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '40px';
      textareaRef.current.focus();
    }
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendChat();
    }
    if (e.key === 'Escape') {
      if (open) setOpen(false);
    }
  };

  return (
    <div className="pointer-events-none fixed bottom-0 right-0 z-[135] flex flex-col items-end gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-w-[100vw]">
      {open && (
        <div
          className="pointer-events-auto w-[min(100vw-2rem,400px)] rounded-[20px] border flex flex-col overflow-hidden shadow-2xl animate-in fade-in-0 slide-in-from-bottom-2 duration-200"
          style={{
            height: 'min(380px, calc(100vh - 8rem))',
            background: 'var(--surface-elevated)',
            borderColor: `color-mix(in srgb, ${ACCENT} 45%, var(--border-color))`,
            boxShadow: `0 -8px 40px var(--shadow-color), 0 0 0 1px color-mix(in srgb, ${ACCENT} 12%, transparent)`,
          }}
        >
          <div
            className="flex shrink-0 items-center justify-between gap-2 px-3.5 py-2.5 border-b"
            style={{ borderColor: 'var(--border-color)', background: 'color-mix(in srgb, var(--card-bg) 92%, transparent)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                style={{ background: `linear-gradient(135deg, ${ACCENT}, #34c759)` }}
              >
                <Sparkles size={14} strokeWidth={2.5} className="text-white" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  Money Assistant
                </div>
                <div className="text-[10px] truncate" style={{ color: 'var(--text-tertiary)' }}>
                  {financeTab === 'money_flow' ? 'Money Flow AI · Add, analyze, plan cash' : `Finance AI · Tab: ${financeTab}`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={newSession}
                className="flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium transition-opacity hover:opacity-80"
                style={{ background: 'var(--sidebar-hover)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}
                title="New chat"
              >
                <RotateCcw size={10} strokeWidth={2.5} />
                New
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ color: 'var(--text-tertiary)' }}
                aria-label="Close"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>
          </div>

          <div ref={listRef} className="ai-chat-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
            {messages.length === 0 && (
              <div className="text-[11.5px] leading-relaxed px-0.5" style={{ color: 'var(--text-secondary)' }}>
                {financeTab === 'money_flow' ? (
                  <>
                    <p style={{ marginBottom: 8 }}>
                      I can <strong style={{ color: 'var(--text-primary)' }}>plan, analyze, and manage</strong> your money flow:
                    </p>
                    <ul style={{ paddingLeft: 14, margin: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {[
                        '"Add my salary of $3000 on the 15th every month"',
                        '"What is my projected balance in 30 days?"',
                        '"Add rent $800 expense for next week"',
                        '"Show me all overdue payments"',
                        '"Mark salary received as done"',
                        '"Am I at risk of running out of money?"',
                      ].map((s, i) => (
                        <li key={i} style={{ fontSize: 10.5, color: 'var(--text-tertiary)', fontStyle: 'italic' }}>{s}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>
                    Ask about jars, transactions, debts, assets, and goals — or tell me to <strong style={{ color: 'var(--text-primary)' }}>add, update, or remove</strong> entries. I only control this Finance page.
                  </p>
                )}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={`${sessionId}-${i}-${m.role}`} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className="max-w-[92%] rounded-[14px] px-3 py-2 text-[12.5px] leading-snug"
                  style={{
                    background:
                      m.role === 'user'
                        ? 'color-mix(in srgb, var(--text-primary) 8%, var(--card-bg))'
                        : 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {m.role === 'assistant' ? (
                    <AssistantMarkdown content={m.content} />
                  ) : (
                    <span className="whitespace-pre-wrap">{m.content}</span>
                  )}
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
                  className="rounded-[12px] px-3.5 py-3 flex items-center gap-1"
                  style={{ background: 'color-mix(in srgb, var(--sidebar-bg) 92%, transparent)', border: '1px solid var(--border-color)' }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-pulse" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-pulse" style={{ animationDelay: '0.2s' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)] animate-pulse" style={{ animationDelay: '0.4s' }} />
                </div>
              </div>
            )}
          </div>

          <div
            className="shrink-0 flex items-end gap-2 px-3 py-2.5 border-t"
            style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg)' }}
          >
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                const el = e.target;
                el.style.height = '0';
                el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
              }}
              onKeyDown={onKeyDown}
              disabled={chatLoading || isStreaming}
              placeholder="Ask Money Assistant…"
              rows={1}
              className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none placeholder:font-normal placeholder:opacity-50 resize-none py-2 px-1 rounded-xl max-h-[120px]"
              style={{ color: 'var(--text-primary)' }}
              aria-label="Chat with Money Assistant"
            />
            <button
              type="button"
              onClick={() => void sendChat()}
              disabled={chatLoading || isStreaming || !value.trim()}
              className="shrink-0 rounded-xl px-3.5 py-2.5 text-[12px] font-semibold transition-all disabled:opacity-30 hover:shadow-md active:scale-95 text-white"
              style={{ background: ACCENT_DIM }}
            >
              {chatLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} strokeWidth={2.5} />}
            </button>
          </div>
        </div>
      )}

      {/* Pill — toggles panel */}
      <div className="pointer-events-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen((o) => {
              const next = !o;
              if (next) setTimeout(() => textareaRef.current?.focus(), 120);
              return next;
            });
          }}
          className="group flex items-center gap-2 rounded-full border px-4 py-2.5 shadow-lg backdrop-blur-xl transition-all hover:scale-[1.02] active:scale-[0.98]"
          style={{
            background: open
              ? `linear-gradient(135deg, color-mix(in srgb, ${ACCENT} 18%, var(--surface-elevated)), var(--surface-elevated))`
              : 'var(--surface-elevated)',
            borderColor: open ? ACCENT : 'var(--border-color)',
            boxShadow: '0 4px 24px var(--shadow-color)',
          }}
          title="Money Assistant — Finance only"
        >
          <div
            className="flex h-9 w-9 items-center justify-center rounded-full transition-transform group-hover:rotate-6"
            style={{ background: `linear-gradient(135deg, ${ACCENT}, #34c759)` }}
          >
            <Banknote size={18} className="text-white" strokeWidth={2} />
          </div>
          <span className="text-[13px] font-bold pr-1" style={{ color: open ? ACCENT : 'var(--text-primary)' }}>
            Money Assistant
          </span>
          <MessageSquare size={16} style={{ color: 'var(--text-tertiary)' }} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
