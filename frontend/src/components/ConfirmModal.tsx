'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title?: string;
  message: string;
  confirmLabel?: string;
  /** 'danger' shows red confirm button (default), 'warning' shows orange */
  variant?: 'danger' | 'warning';
}

export default function ConfirmModal({
  open,
  onConfirm,
  onCancel,
  title = 'Are you sure?',
  message,
  confirmLabel = 'Delete',
  variant = 'danger',
}: ConfirmModalProps) {
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) confirmBtnRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter') onConfirm();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onCancel, onConfirm]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center px-4"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-desc"
        className="w-full max-w-[min(380px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong border border-[var(--border-color)] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: variant === 'danger'
                  ? 'color-mix(in srgb, var(--danger) 12%, transparent)'
                  : 'color-mix(in srgb, var(--warning) 12%, transparent)',
              }}
            >
              {variant === 'danger'
                ? <Trash2 size={18} style={{ color: 'var(--danger)' }} />
                : <AlertTriangle size={18} style={{ color: 'var(--warning)' }} />}
            </div>
            <div className="flex-1 min-w-0 pt-0.5">
              <h3
                id="confirm-title"
                className="text-[15px] font-semibold leading-snug"
                style={{ color: 'var(--text-primary)' }}
              >
                {title}
              </h3>
              <p
                id="confirm-desc"
                className="text-[13px] mt-1 leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {message}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors shrink-0"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div
          className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-color)]"
          style={{ background: 'var(--sidebar-hover)' }}
        >
          <button
            type="button"
            onClick={onCancel}
            className="btn-apple-secondary text-[13px] px-4 py-2"
          >
            Cancel
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={onConfirm}
            className="text-[13px] font-semibold px-4 py-2 rounded-xl text-white transition-opacity hover:opacity-90"
            style={{
              background: variant === 'danger' ? 'var(--danger)' : 'var(--warning)',
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
