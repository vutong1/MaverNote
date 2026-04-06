'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Task } from '@/types';
import { X, Calendar, Clock, Building2, Users, FileText, Link2, Trophy, AlertTriangle } from 'lucide-react';

interface TaskDetailModalProps {
  task: Task;
  onClose: () => void;
  onUpdateTask: (id: string, data: Partial<Task>) => void;
}

const STATUS_STYLES: Record<string, { bg: string; fg?: string }> = {
  Completed: { bg: 'var(--success)', fg: '#fff' },
  'In process': { bg: 'var(--warning)', fg: '#1d1d1f' },
  'In Process': { bg: 'var(--warning)', fg: '#1d1d1f' },
  Stalled: { bg: 'var(--purple)', fg: '#fff' },
  Todo: { bg: 'rgba(142,142,147,0.18)', fg: 'var(--text-secondary)' },
};

const PRIORITY_STYLES: Record<string, { bg: string; text: string; border: string }> = {
  Important: { bg: 'rgba(255,59,48,0.08)', text: 'var(--danger)', border: 'rgba(255,59,48,0.15)' },
  Normal: { bg: 'rgba(52,199,89,0.08)', text: 'var(--success)', border: 'rgba(52,199,89,0.15)' },
  Low: { bg: 'rgba(142,142,147,0.08)', text: 'var(--text-secondary)', border: 'rgba(142,142,147,0.12)' },
};

function EditableDetailField({
  value,
  onSave,
  isDanger = false,
}: {
  value: string;
  onSave: (v: string) => void;
  isDanger?: boolean | "" | "Normal" | null;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraft(value);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [editing, value]);

  const commit = useCallback(() => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed !== value) {
      onSave(trimmed);
    } else {
      setDraft(value);
    }
  }, [draft, value, onSave]);

  if (editing) {
    return (
      <textarea
        ref={(el) => {
          if (el) {
            el.focus();
            el.style.height = '0';
            el.style.height = el.scrollHeight + 'px';
          }
        }}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          e.target.style.height = '0';
          e.target.style.height = e.target.scrollHeight + 'px';
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); }
          if (e.key === 'Escape') { setEditing(false); setDraft(value); }
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
        className="w-full text-[12px] bg-[var(--background)] border border-[var(--primary)] rounded px-2 py-1 outline-none ring-2 ring-[var(--primary)]/20 text-[var(--text-primary)] resize-none overflow-hidden"
        style={{ lineHeight: '1.4' }}
      />
    );
  }

  return (
    <div
      className="rounded px-1.5 py-0.5 -mx-1.5 cursor-text hover:bg-[var(--primary-light)] transition-colors min-h-[24px] flex items-center"
      style={{
        color: isDanger ? 'var(--danger)' : 'var(--text-primary)',
        fontWeight: isDanger ? 600 : 400,
      }}
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
      title="Click để chỉnh sửa"
    >
      {value || <span style={{ color: 'var(--text-tertiary)' }}>—</span>}
    </div>
  );
}

export default function TaskDetailModal({ task, onClose, onUpdateTask }: TaskDetailModalProps) {
  const [description, setDescription] = useState(task.description || '');
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [kanbanCols, setKanbanCols] = useState<{ key: string; label: string; dotColor: string }[]>([]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('mavernote_kanban_columns');
      if (saved) setKanbanCols(JSON.parse(saved));
    }
  }, []);

  const handleSaveDescription = () => {
    setIsEditingDesc(false);
    if (description !== (task.description || '')) {
      onUpdateTask(task.id, { description });
    }
  };

  const activeCol = kanbanCols.find(c => c.label === task.status) || 
                    kanbanCols.find(c => c.key === task.status);
  
  const statusLabels = kanbanCols.length > 0 ? kanbanCols.map(c => c.label) : ['Todo', 'In process', 'Stalled', 'Completed'];

  const statusStyle = activeCol ? { bg: `${activeCol.dotColor}15`, fg: activeCol.dotColor, dot: activeCol.dotColor } : (STATUS_STYLES[task.status] || STATUS_STYLES.Todo);
  const priorityStyle = PRIORITY_STYLES[task.priority] || PRIORITY_STYLES.Normal;

  const infoRows: { icon: React.ReactNode; label: string; field: keyof Task; value: string }[] = [
    { icon: <Calendar size={15} />, label: 'Deadline', field: 'estimate_deadline', value: task.estimate_deadline || '' },
    { icon: <Calendar size={15} />, label: 'End Date', field: 'end_date', value: task.end_date || '' },
    { icon: <Clock size={15} />, label: 'Time to do', field: 'time_to_do', value: task.time_to_do || '' },
    { icon: <Building2 size={15} />, label: 'Work for', field: 'work_for', value: task.work_for || '' },
    { icon: <Users size={15} />, label: 'Assignees', field: 'assignees', value: task.assignees || '' },
    { icon: <FileText size={15} />, label: 'Notes', field: 'notes', value: task.notes || '' },
    { icon: <Link2 size={15} />, label: 'External Links', field: 'external_links', value: task.external_links || '' },
    { icon: <FileText size={15} />, label: 'Documents', field: 'documents', value: task.documents || '' },
    { icon: <Trophy size={15} />, label: 'Result', field: 'result', value: task.result || '' },
    { icon: <AlertTriangle size={15} />, label: 'Overdue', field: 'overdue', value: task.overdue || '' },
  ];

  return (
    <>
      <button
        type="button"
        className="fixed inset-0 z-50 cursor-default fade-in"
        style={{ background: 'var(--modal-overlay)' }}
        aria-label="Close"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className="fixed right-0 top-0 z-[60] w-full sm:w-[min(540px,100vw)] flex flex-col task-detail-slide-in max-h-[100dvh] sm:h-screen"
        style={{
          background: 'var(--card-bg-solid)',
          borderLeft: '1px solid var(--border-color)',
          boxShadow: '-8px 0 30px rgba(0,0,0,0.08)',
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] px-5 sm:px-6 py-4 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>#{task.task_number}</span>
              <span
                className="inline-flex items-center px-2.5 py-[3px] rounded-md text-[11px] font-semibold"
                style={{
                  background: statusStyle.bg,
                  color: statusStyle.fg ?? 'var(--text-secondary)',
                }}
              >
                {activeCol?.label || task.status}
              </span>
              <span
                className="inline-flex items-center px-2.5 py-[3px] rounded-md text-[11px] font-medium"
                style={{ background: priorityStyle.bg, color: priorityStyle.text, border: `1px solid ${priorityStyle.border}` }}
              >
                {task.priority}
              </span>
            </div>
            <h2
              className="text-[17px] sm:text-[19px] font-bold mt-2 leading-tight"
              style={{ color: 'var(--text-primary)', letterSpacing: '-0.025em' }}
            >
              {task.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] shrink-0 transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
          <section>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>Description</h3>
              {!isEditingDesc && (
                <button
                  type="button"
                  onClick={() => setIsEditingDesc(true)}
                  className="text-[12px] font-medium transition-colors"
                  style={{ color: 'var(--primary)' }}
                >
                  Edit
                </button>
              )}
            </div>
            {isEditingDesc ? (
              <div>
                <textarea
                  autoFocus
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full min-h-[120px] p-3.5 text-[13px] rounded-xl focus:outline-none focus:ring-2 resize-y transition-all"
                  style={{
                    background: 'var(--input-bg)',
                    border: '1px solid var(--primary)',
                    color: 'var(--text-primary)',
                    boxShadow: '0 0 0 3px var(--ring-color)',
                  }}
                  placeholder="Add a description for this task..."
                />
                <div className="flex gap-2 mt-2.5">
                  <button
                    type="button"
                    onClick={handleSaveDescription}
                    className="btn-apple-primary text-[12px] px-4 py-2"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingDesc(false);
                      setDescription(task.description || '');
                    }}
                    className="btn-apple-secondary text-[12px] px-4 py-2"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="text-[13px] leading-relaxed min-h-[60px] p-3.5 rounded-xl cursor-pointer transition-all"
                style={{
                  color: description ? 'var(--text-secondary)' : 'var(--text-tertiary)',
                  background: 'var(--sidebar-hover)',
                  border: '1px solid var(--border-color)',
                }}
                onClick={() => setIsEditingDesc(true)}
              >
                {description || (
                  <span style={{ color: 'var(--text-tertiary)', fontStyle: 'italic' }}>Click to add description...</span>
                )}
              </div>
            )}
          </section>

          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--text-tertiary)' }}>Details</h3>
            <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--border-color)' }}>
              {infoRows.map((row, idx) => (
                <div
                  key={row.label}
                  className="flex items-start gap-3 px-4 py-3 text-[13px]"
                  style={{
                    borderBottom: idx !== infoRows.length - 1 ? '1px solid var(--border-color)' : 'none',
                    background: idx % 2 === 0 ? 'var(--card-bg-solid)' : 'var(--sidebar-hover)',
                  }}
                >
                  <span className="mt-0.5 shrink-0" style={{ color: 'var(--text-tertiary)' }}>{row.icon}</span>
                  <span className="font-medium w-28 shrink-0 text-[12px]" style={{ color: 'var(--text-secondary)' }}>{row.label}</span>
                  <span className="flex-1 min-w-0 break-words text-[12px]">
                    <EditableDetailField
                      value={row.value}
                      onSave={(v) => onUpdateTask(task.id, { [row.field]: v })}
                      isDanger={row.label === 'Overdue' && Boolean(row.value) && row.value !== 'Normal'}
                    />
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="pb-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>Timeline</h3>
            <div className="text-[11px] space-y-1" style={{ color: 'var(--text-tertiary)' }}>
              <div>Created: {task.created_at ? new Date(task.created_at).toLocaleString() : '—'}</div>
              <div>Updated: {task.updated_at ? new Date(task.updated_at).toLocaleString() : '—'}</div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
