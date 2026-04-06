'use client';

import { useCallback, useState, useRef, useEffect, type KeyboardEvent } from 'react';
import { Plus, Zap, Sparkles, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import type { Category, Task } from '@/types';

type QuickCaptureBarProps = {
  onSubmit: (task: Partial<Task>) => void | Promise<void>;
  disabled?: boolean;
  categories?: Category[];
};

/** Heuristic: does this look like an AI "create task" instruction? */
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

export default function QuickCaptureBar({ onSubmit, disabled, categories = [] }: QuickCaptureBarProps) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [isAiMode, setIsAiMode] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Detect if value triggers AI mode
  useEffect(() => {
    setIsAiMode(value.trim().length > 5 && looksLikeAiPrompt(value));
  }, [value]);

  const commit = useCallback(async () => {
    const t = value.trim();
    if (!t || disabled || busy) return;
    setBusy(true);
    try {
      let taskData: Partial<Task>;

      if (isAiMode) {
        // AI parse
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
          // Fall through to plain title on AI failure
          taskData = { title: t };
        } finally {
          setIsParsing(false);
        }
      } else {
        taskData = { title: t };
      }

      await onSubmit(taskData);
      setValue('');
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

  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void commit();
    }
    if (e.key === 'Escape') {
      inputRef.current?.blur();
    }
  };

  const iconColor = justAdded ? 'var(--success)' : isAiMode ? 'var(--purple)' : 'var(--primary)';
  const iconBg = justAdded
    ? 'color-mix(in srgb, var(--success) 15%, transparent)'
    : isAiMode
      ? 'color-mix(in srgb, var(--purple) 15%, transparent)'
      : 'var(--primary-light)';

  return (
    <div className="pointer-events-none fixed bottom-0 left-0 right-0 z-[140] flex flex-col items-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 gap-1.5">
      {/* AI hint label */}
      {isAiMode && !justAdded && (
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

      <div
        className={`pointer-events-auto flex w-full max-w-lg items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 shadow-lg backdrop-blur-xl transition-all ${
          justAdded ? 'quick-capture-success' : ''
        }`}
        style={{
          background: 'var(--surface-elevated)',
          boxShadow: '0 -4px 24px var(--shadow-color)',
          borderColor: justAdded
            ? 'var(--success)'
            : isAiMode
              ? 'color-mix(in srgb, var(--purple) 50%, var(--border-color))'
              : value.trim()
                ? 'var(--primary)'
                : 'var(--border-color)',
        }}
      >
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all"
          style={{ background: iconBg, color: iconColor }}
        >
          {isParsing ? (
            <Loader2 size={18} strokeWidth={2} className="animate-spin" />
          ) : justAdded ? (
            <Zap size={18} strokeWidth={2} aria-hidden />
          ) : isAiMode ? (
            <Sparkles size={18} strokeWidth={2} aria-hidden />
          ) : (
            <Plus size={18} strokeWidth={2} aria-hidden />
          )}
        </div>
        <textarea
          ref={(el) => {
            if (el) {
              el.style.height = '0';
              el.style.height = Math.min(el.scrollHeight, 120) + 'px';
            }
          }}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            e.target.style.height = '0';
            e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void commit();
            }
            if (e.key === 'Escape') {
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          disabled={disabled || busy}
          placeholder="Capture a thought… hoặc 'Tạo task tên X có độ ưu tiên cao'"
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none placeholder:font-normal placeholder:opacity-50 resize-none py-1.5 overflow-y-auto"
          style={{ color: 'var(--text-primary)', maxHeight: '120px' }}
          aria-label="Quick add task"
        />
        {isAiMode && (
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
        )}
        {!isAiMode && (
          <kbd
            className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0"
            style={{
              background: 'var(--sidebar-hover)',
              color: 'var(--text-tertiary)',
              border: '1px solid var(--border-color)',
            }}
          >
            Enter
          </kbd>
        )}
        <button
          type="button"
          onClick={() => void commit()}
          disabled={disabled || busy || !value.trim()}
          className="shrink-0 rounded-xl px-3.5 py-2 text-[12px] font-semibold transition-all disabled:opacity-30 hover:shadow-md active:scale-95"
          style={{
            background: isAiMode ? 'var(--purple)' : 'var(--primary)',
            color: '#fff',
          }}
        >
          {isParsing ? '…' : busy ? '...' : isAiMode ? 'AI Add' : 'Add'}
        </button>
      </div>
    </div>
  );
}
