'use client';

import { useState, useEffect } from 'react';
import { Task, Category } from '@/types';
import { X } from 'lucide-react';

interface AddTaskModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: Partial<Task>) => void;
  categories: Category[];
  defaultCategoryId?: string | null;
  projectNames: string[];
}

const EMPTY_FORM = {
  title: '',
  priority: 'Normal' as Task['priority'],
  status: 'Todo' as Task['status'],
  time_to_do: '',
  work_for: '',
  assignees: '',
  notes: '',
  estimate_deadline: '',
  end_date: '',
  overdue: 'Normal',
  documents: '',
  result: '',
  external_links: '',
  description: '',
  category_id: '',
};

const inputStyle: React.CSSProperties = {
  background: 'var(--input-bg)',
  border: '1px solid var(--input-border)',
  color: 'var(--text-primary)',
};

function AppleInput({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full px-3.5 py-2.5 text-[13px] rounded-xl focus:outline-none focus:ring-2 transition-all ${className}`}
      style={inputStyle}
      onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--ring-color)'; props.onFocus?.(e); }}
      onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--input-border)'; e.currentTarget.style.boxShadow = 'none'; props.onBlur?.(e); }}
    />
  );
}

function AppleSelect({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full px-3.5 py-2.5 text-[13px] rounded-xl focus:outline-none focus:ring-2 transition-all appearance-none ${className}`}
      style={inputStyle}
      onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--ring-color)'; }}
      onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--input-border)'; e.currentTarget.style.boxShadow = 'none'; }}
    >
      {children}
    </select>
  );
}

function AppleTextarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full px-3.5 py-2.5 text-[13px] rounded-xl focus:outline-none focus:ring-2 transition-all resize-none ${className}`}
      style={inputStyle}
      onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.boxShadow = '0 0 0 3px var(--ring-color)'; }}
      onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--input-border)'; e.currentTarget.style.boxShadow = 'none'; }}
    />
  );
}

export default function AddTaskModal({ open, onClose, onSubmit, categories, defaultCategoryId, projectNames }: AddTaskModalProps) {
  const [formData, setFormData] = useState(EMPTY_FORM);

  useEffect(() => {
    if (!open) return;
    setFormData({
      ...EMPTY_FORM,
      category_id: defaultCategoryId || '',
    });
  }, [open, defaultCategoryId]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;
    onSubmit({
      ...formData,
      category_id: formData.category_id || null,
    });
    setFormData({
      ...EMPTY_FORM,
      category_id: defaultCategoryId || '',
    });
  };

  const projects = categories.filter((c) => c.type === 'project' || c.type === 'folder' || c.type === 'document');

  return (
    <div
      className="fixed inset-0 z-[210] overflow-y-auto overscroll-contain fade-in"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full items-start justify-center px-3 py-8 sm:px-4 sm:py-12">
        <div
          className="w-full sm:w-[560px] max-w-[min(560px,calc(100vw-1.5rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong max-h-[min(92dvh,880px)] flex flex-col min-h-0"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-color)] shrink-0">
            <h3 className="text-[15px] font-bold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.015em' }}>New Task</h3>
            <button type="button" onClick={onClose} className="p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors">
              <X size={16} style={{ color: 'var(--text-tertiary)' }} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto min-h-0 flex-1">
          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Task Title *</label>
            <AppleInput
              type="text"
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder="Enter task title..."
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Priority</label>
              <AppleSelect
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value as Task['priority'] })}
              >
                <option value="Important">Important</option>
                <option value="Normal">Normal</option>
                <option value="Low">Low</option>
              </AppleSelect>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Status</label>
              <AppleSelect
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value as Task['status'] })}
              >
                <option value="Todo">Todo</option>
                <option value="In process">In process</option>
                <option value="Stalled">Stalled</option>
                <option value="Completed">Completed</option>
              </AppleSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Time to do</label>
              <AppleInput
                type="text"
                value={formData.time_to_do}
                onChange={(e) => setFormData({ ...formData, time_to_do: e.target.value })}
                placeholder="e.g. 1 day"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Work for (Project)</label>
              <AppleSelect
                value={formData.work_for}
                onChange={(e) => setFormData({ ...formData, work_for: e.target.value })}
              >
                <option value="">— Select project —</option>
                {projectNames.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </AppleSelect>
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Assignees</label>
            <AppleInput
              type="text"
              value={formData.assignees}
              onChange={(e) => setFormData({ ...formData, assignees: e.target.value })}
              placeholder="e.g. An, Bình (comma-separated)"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Estimate Deadline</label>
              <AppleInput
                type="text"
                value={formData.estimate_deadline}
                onChange={(e) => setFormData({ ...formData, estimate_deadline: e.target.value })}
                placeholder="DD/MM/YYYY"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>End Date</label>
              <AppleInput
                type="text"
                value={formData.end_date}
                onChange={(e) => setFormData({ ...formData, end_date: e.target.value })}
                placeholder="DD/MM/YYYY"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Overdue</label>
              <AppleSelect
                value={formData.overdue}
                onChange={(e) => setFormData({ ...formData, overdue: e.target.value })}
              >
                <option value="Normal">Normal</option>
                <option value="Overdue">Overdue</option>
              </AppleSelect>
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Category</label>
              <AppleSelect
                value={formData.category_id}
                onChange={(e) => setFormData({ ...formData, category_id: e.target.value })}
              >
                <option value="">None</option>
                {projects.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </AppleSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Documents</label>
              <AppleInput
                type="text"
                value={formData.documents}
                onChange={(e) => setFormData({ ...formData, documents: e.target.value })}
                placeholder="Links or notes for documents"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Result</label>
              <AppleInput
                type="text"
                value={formData.result}
                onChange={(e) => setFormData({ ...formData, result: e.target.value })}
                placeholder="Outcome / result"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>External Links</label>
            <AppleInput
              type="text"
              value={formData.external_links}
              onChange={(e) => setFormData({ ...formData, external_links: e.target.value })}
              placeholder="URLs, comma-separated"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Notes</label>
            <AppleTextarea
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              rows={3}
              placeholder="Additional notes..."
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Description</label>
            <AppleTextarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              placeholder="Longer description..."
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="btn-apple-secondary px-5 py-2.5 text-[13px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-apple-primary px-5 py-2.5 text-[13px]"
            >
              Create Task
            </button>
          </div>
        </form>
        </div>
      </div>
    </div>
  );
}
