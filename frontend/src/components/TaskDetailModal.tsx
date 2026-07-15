'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Task, TaskComment, TimeEntry, Tag, AssignableUser, Doc, TaskDocLink } from '@/types';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import { X, Calendar, Clock, Building2, Users, FileText, Link2, Trophy, AlertTriangle, MessageSquare, Timer, GitBranch, Send, Trash2, Play, Square, ChevronDown, Check, Plus, Unlink } from 'lucide-react';

interface TaskDetailModalProps {
  task: Task;
  onClose: () => void;
  onUpdateTask: (id: string, data: Partial<Task>) => void;
  onOpenDoc?: (docId: string) => void;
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
      title="Click to edit"
    >
      {value || <span style={{ color: 'var(--text-tertiary)' }}>—</span>}
    </div>
  );
}

function kanbanLocalKey(userId?: string) {
  return userId ? `${userId}:mavernote_kanban_columns` : 'mavernote_kanban_columns';
}

export default function TaskDetailModal({ task, onClose, onUpdateTask, onOpenDoc }: TaskDetailModalProps) {
  const { user } = useAuth();
  const uid = user?.id ?? '';
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const [description, setDescription] = useState(task.description || '');
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(task.title === 'Draft Subtask' || task.title === 'Draft Action Item');
  const [titleDraft, setTitleDraft] = useState(task.title);
  const [kanbanCols, setKanbanCols] = useState<{ key: string; label: string; dotColor: string }[]>([]);
  const [activeTab, setActiveTab] = useState<'details' | 'comments' | 'time' | 'subtasks' | 'dependencies' | 'docs'>('details');

  // Tags state
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [taskTagIds, setTaskTagIds] = useState<string[]>(task.tags?.map(t => t.id) ?? []);
  const [tagsLoaded, setTagsLoaded] = useState(false);
  const [tagsError, setTagsError] = useState(false);

  // Comments state
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentsError, setCommentsError] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSending, setCommentSending] = useState(false);

  // Time tracking state
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [timeTotalMins, setTimeTotalMins] = useState(0);
  const [timeLoaded, setTimeLoaded] = useState(false);
  const [timeError, setTimeError] = useState(false);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerStarted, setTimerStarted] = useState<string | null>(null);
  const [timeNote, setTimeNote] = useState('');

  // Subtasks state
  const [subtasks, setSubtasks] = useState<Task[]>([]);
  const [subtasksLoaded, setSubtasksLoaded] = useState(false);
  const [subtasksError, setSubtasksError] = useState(false);
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [subtaskTitle, setSubtaskTitle] = useState('');

  // Dependencies state
  const [deps, setDeps] = useState<import('@/types').TaskDependencies | null>(null);
  const [depsLoaded, setDepsLoaded] = useState(false);
  const [depsError, setDepsError] = useState(false);
  const [depSearch, setDepSearch] = useState('');
  const [depType, setDepType] = useState<'blocks' | 'relates_to'>('blocks');
  const [depAdding, setDepAdding] = useState(false);

  // Linked documents state
  const [linkedDocs, setLinkedDocs] = useState<TaskDocLink[]>([]);
  const [linkedDocsLoaded, setLinkedDocsLoaded] = useState(false);
  const [linkedDocsError, setLinkedDocsError] = useState(false);
  const [allDocs, setAllDocs] = useState<Doc[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [docLinking, setDocLinking] = useState(false);

  // Reset ALL tab/loaded state when switching to a different task (without unmounting)
  const prevTaskIdRef = useRef(task.id);
  useEffect(() => {
    if (prevTaskIdRef.current === task.id) return;
    prevTaskIdRef.current = task.id;
    setDescription(task.description || '');
    setIsEditingDesc(false);
    setActiveTab('details');
    setTaskTagIds(task.tags?.map(t => t.id) ?? []);
    setTagsLoaded(false);
    setTagsError(false);
    setComments([]);
    setCommentsLoaded(false);
    setCommentsError(false);
    setCommentDraft('');
    setCommentSending(false);
    setTimeEntries([]);
    setTimeTotalMins(0);
    setTimeLoaded(false);
    setTimeError(false);
    setTimerRunning(false);
    setTimerStarted(null);
    setTimeNote('');
    setSubtasks([]);
    setSubtasksLoaded(false);
    setSubtasksError(false);
    setAddingSubtask(false);
    setSubtaskTitle('');
    setDeps(null);
    setDepsLoaded(false);
    setDepsError(false);
    setDepSearch('');
    setDepType('blocks');
    setDepAdding(false);
    setLinkedDocs([]);
    setLinkedDocsLoaded(false);
    setLinkedDocsError(false);
    setSelectedDocIds([]);
    setDocLinking(false);
    
    // Title editing sync
    setTitleDraft(task.title);
    setIsEditingTitle(task.title === 'Draft Subtask' || task.title === 'Draft Action Item');
  }, [task.id, task.description, task.tags, task.title]);

  // Assignee picker state
  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>(task.assigned_user_ids ?? []);
  const [showAssigneePicker, setShowAssigneePicker] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState('');
  const assigneePickerRef = useRef<HTMLDivElement>(null);

  // Fetch assignable users
  useEffect(() => {
    (async () => {
      try {
        if (task.category_id) {
          setAssignableUsers(await api.categories.assignableUsers(task.category_id));
        } else if (workspaceId) {
          setAssignableUsers(await api.workspaces.assignableUsers(workspaceId));
        }
      } catch { setAssignableUsers([]); }
    })();
  }, [task.category_id, workspaceId]);

  // Close assignee picker on outside click
  useEffect(() => {
    if (!showAssigneePicker) return;
    const handler = (e: MouseEvent) => {
      if (assigneePickerRef.current && !assigneePickerRef.current.contains(e.target as Node)) {
        setShowAssigneePicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showAssigneePicker]);

  // Sync selectedAssigneeIds with the task prop
  useEffect(() => {
    setSelectedAssigneeIds(task.assigned_user_ids ?? []);
  }, [task.assigned_user_ids]);

  const handleToggleAssignee = useCallback((userId: string) => {
    setSelectedAssigneeIds(prev => {
      const next = prev.includes(userId) ? prev.filter(x => x !== userId) : [...prev, userId];
      // Build assignees text for backward compat
      const names = next.map(uid => assignableUsers.find(u => u.id === uid)?.name || '').filter(Boolean).join(', ');
      onUpdateTask(task.id, { assigned_user_ids: next, assignees: names });
      return next;
    });
  }, [assignableUsers, onUpdateTask, task.id]);

  useEffect(() => {
    const lsKey = kanbanLocalKey(uid);
    if (!workspaceId) {
      const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
      if (saved) { try { setKanbanCols(JSON.parse(saved)); } catch {} }
      return;
    }
    const base = (process.env.NEXT_PUBLIC_API_URL ? String(process.env.NEXT_PUBLIC_API_URL).replace(/\/$/, '') : '') + '/api';
    fetch(`${base}/workspaces/${workspaceId}/settings/kanban_columns`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.value && Array.isArray(d.value)) setKanbanCols(d.value); })
      .catch(() => {
        const saved = typeof window !== 'undefined' ? localStorage.getItem(lsKey) : null;
        if (saved) { try { setKanbanCols(JSON.parse(saved)); } catch {} }
      });
  }, [workspaceId, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load workspace tags + task's current tags on mount
  useEffect(() => {
    if (!workspaceId || tagsLoaded) return;
    Promise.all([
      api.tags.list(workspaceId),
      api.tags.getTaskTags(task.id),
    ]).then(([all, taskTags]) => {
      setAllTags(all);
      setTaskTagIds(taskTags.map((t: Tag) => t.id));
      setTagsLoaded(true);
    }).catch(() => { setTagsLoaded(true); setTagsError(true); });
  }, [workspaceId, tagsLoaded, task.id]);

  const handleToggleTag = useCallback(async (tagId: string) => {
    const next = taskTagIds.includes(tagId)
      ? taskTagIds.filter(id => id !== tagId)
      : [...taskTagIds, tagId];
    setTaskTagIds(next);
    await api.tags.setTaskTags(task.id, next).catch(() => {});
  }, [taskTagIds, task.id]);

  // Load tab data on demand
  useEffect(() => {
    if (activeTab === 'comments' && !commentsLoaded) {
      api.comments.list(task.id).then(data => { setComments(data); setCommentsLoaded(true); }).catch(() => { setCommentsLoaded(true); setCommentsError(true); });
    }
    if (activeTab === 'time' && !timeLoaded) {
      api.timeEntries.list(task.id).then(data => { setTimeEntries(data.entries); setTimeTotalMins(data.total_minutes); setTimeLoaded(true); }).catch(() => { setTimeLoaded(true); setTimeError(true); });
    }
    if (activeTab === 'subtasks' && !subtasksLoaded) {
      api.subtasks.list(task.id).then(data => { setSubtasks(data); setSubtasksLoaded(true); }).catch(() => { setSubtasksLoaded(true); setSubtasksError(true); });
    }
    if (activeTab === 'dependencies' && !depsLoaded) {
      api.dependencies.list(task.id).then(data => { setDeps(data); setDepsLoaded(true); }).catch(() => { setDepsLoaded(true); setDepsError(true); });
    }
    if (activeTab === 'docs' && !linkedDocsLoaded) {
      api.taskDocs.listForTask(task.id).then(data => { setLinkedDocs(data); setLinkedDocsLoaded(true); }).catch(() => { setLinkedDocsLoaded(true); setLinkedDocsError(true); });
      if (workspaceId) {
        api.docs.list(workspaceId, { limit: '500' }).then(setAllDocs).catch(() => setAllDocs([]));
      }
    }
  }, [activeTab, commentsLoaded, timeLoaded, subtasksLoaded, depsLoaded, linkedDocsLoaded, task.id, workspaceId]);

  const handleSaveDescription = () => {
    setIsEditingDesc(false);
    if (description !== (task.description || '')) {
      onUpdateTask(task.id, { description });
    }
  };

  const handleSendComment = useCallback(async () => {
    if (!commentDraft.trim()) return;
    setCommentSending(true);
    try {
      const c = await api.comments.create(task.id, { content: commentDraft.trim() });
      setComments(prev => [...prev, c]);
      setCommentDraft('');
    } catch { /* ignore */ }
    setCommentSending(false);
  }, [commentDraft, task.id]);

  const handleSaveTitle = useCallback(() => {
    setIsEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== task.title) {
      onUpdateTask(task.id, { title: trimmed });
    } else {
      setTitleDraft(task.title);
    }
  }, [titleDraft, task.id, task.title, onUpdateTask]);

  const handleDeleteComment = useCallback(async (id: string) => {
    await api.comments.delete(id).catch(() => {});
    setComments(prev => prev.filter(c => c.id !== id));
  }, []);

  const handleLinkDoc = useCallback(async () => {
    if (selectedDocIds.length === 0 || docLinking) return;
    setDocLinking(true);
    try {
      await api.taskDocs.linkDoc(task.id, selectedDocIds);
      const updated = await api.taskDocs.listForTask(task.id);
      setLinkedDocs(updated);
      setSelectedDocIds([]);
    } catch { /* ignore */ }
    setDocLinking(false);
  }, [docLinking, selectedDocIds, task.id]);

  const handleAddSubtask = useCallback(async () => {
    if (!subtaskTitle.trim()) return;
    const wsId = workspaceId || (task as unknown as Record<string, unknown>).workspace_id as string;
    if (!wsId) return;
    try {
      const created = await api.tasks.create({
        workspace_id: wsId,
        title: subtaskTitle.trim(),
        parent_task_id: task.id,
        category_id: task.category_id,
        status: 'Todo',
        priority: 'Normal',
      });
      setSubtasks(prev => [...prev, created]);
      setSubtaskTitle('');
      setAddingSubtask(false);
    } catch (err) { console.error('Failed to create subtask:', err); }
  }, [subtaskTitle, workspaceId, task]);

  const handleStartTimer = () => {
    setTimerStarted(new Date().toISOString());
    setTimerRunning(true);
  };

  const handleStopTimer = useCallback(async () => {
    if (!timerStarted) return;
    setTimerRunning(false);
    const endedAt = new Date().toISOString();
    try {
      const entry = await api.timeEntries.create(task.id, { started_at: timerStarted, ended_at: endedAt, note: timeNote });
      setTimeEntries(prev => [entry, ...prev]);
      setTimeTotalMins(prev => prev + (entry.duration_minutes || 0));
      setTimeNote('');
    } catch { /* ignore */ }
    setTimerStarted(null);
  }, [timerStarted, task.id, timeNote]);

  const handleDeleteTimeEntry = useCallback(async (id: string, mins: number) => {
    await api.timeEntries.delete(id).catch(() => {});
    setTimeEntries(prev => prev.filter(e => e.id !== id));
    setTimeTotalMins(prev => Math.max(0, prev - (mins || 0)));
  }, []);

  const activeCol = kanbanCols.find(c => c.label === task.status) || 
                    kanbanCols.find(c => c.key === task.status);
  
  const statusLabels = kanbanCols.length > 0 ? kanbanCols.map(c => c.label) : ['Todo', 'In process', 'Stalled', 'Completed'];

  const statusStyle = activeCol ? { bg: `${activeCol.dotColor}15`, fg: activeCol.dotColor, dot: activeCol.dotColor } : (STATUS_STYLES[task.status] || STATUS_STYLES.Todo);
  const priorityStyle = PRIORITY_STYLES[task.priority] || PRIORITY_STYLES.Normal;

  const infoRows: { icon: React.ReactNode; label: string; field: keyof Task; value: string }[] = [
    { icon: <Calendar size={15} />, label: 'Deadline', field: 'estimate_deadline', value: task.estimate_deadline || '' },
    { icon: <Clock size={15} />, label: 'Start', field: 'start_datetime', value: task.start_datetime || '' },
    { icon: <Clock size={15} />, label: 'End', field: 'end_datetime', value: task.end_datetime || '' },
    { icon: <Clock size={15} />, label: 'Time to do', field: 'time_to_do', value: task.time_to_do || '' },
    { icon: <Building2 size={15} />, label: 'Work for', field: 'work_for', value: task.work_for || '' },
    { icon: <Users size={15} />, label: 'Assignees', field: 'assignees', value: task.assignees || '' },
    { icon: <FileText size={15} />, label: 'Notes', field: 'notes', value: task.notes || '' },
    { icon: <Link2 size={15} />, label: 'External Links', field: 'external_links', value: task.external_links || '' },
    { icon: <FileText size={15} />, label: 'Documents', field: 'documents', value: task.documents || '' },
    { icon: <Trophy size={15} />, label: 'Result', field: 'result', value: task.result || '' },
    { icon: <AlertTriangle size={15} />, label: 'Overdue', field: 'overdue', value: task.overdue || '' },
  ];

  const tabs = [
    { key: 'details' as const, label: 'Details', icon: <FileText size={13} /> },
    { key: 'comments' as const, label: 'Comments', icon: <MessageSquare size={13} /> },
    { key: 'time' as const, label: 'Time', icon: <Timer size={13} /> },
    { key: 'subtasks' as const, label: 'Subtasks', icon: <GitBranch size={13} /> },
    { key: 'dependencies' as const, label: 'Deps', icon: <GitBranch size={13} /> },
    { key: 'docs' as const, label: 'Docs', icon: <Link2 size={13} /> },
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
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] px-5 sm:px-6 py-4 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono" style={{ color: 'var(--text-tertiary)' }}>#{task.task_number}</span>
              <span
                className="inline-flex items-center px-2.5 py-[3px] rounded-md text-[11px] font-semibold"
                style={{ background: statusStyle.bg, color: statusStyle.fg ?? 'var(--text-secondary)' }}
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
            {isEditingTitle ? (
              <textarea
                autoFocus
                value={titleDraft}
                onChange={(e) => {
                  setTitleDraft(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = e.target.scrollHeight + 'px';
                }}
                onBlur={handleSaveTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSaveTitle(); }
                  if (e.key === 'Escape') { setIsEditingTitle(false); setTitleDraft(task.title); }
                }}
                className="w-full text-[17px] sm:text-[19px] font-bold mt-2 leading-tight bg-transparent outline-none border-none p-0 resize-none overflow-hidden"
                style={{ color: 'var(--text-primary)', letterSpacing: '-0.025em', minHeight: '1.5em' }}
                ref={(el) => {
                  if (el) {
                    el.style.height = 'auto';
                    el.style.height = el.scrollHeight + 'px';
                  }
                }}
              />
            ) : (
              <h2
                className="text-[17px] sm:text-[19px] font-bold mt-2 leading-tight cursor-text hover:bg-[var(--sidebar-hover)] rounded -mx-1 px-1 transition-colors"
                style={{ color: 'var(--text-primary)', letterSpacing: '-0.025em' }}
                onClick={() => setIsEditingTitle(true)}
                title="Click to edit title"
              >
                {task.title}
              </h2>
            )}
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

        {/* Tabs */}
        <div className="flex gap-1 px-4 pt-3 pb-0 shrink-0 border-b border-[var(--border-color)]">
          {tabs.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium rounded-t-lg transition-colors"
              style={{
                color: activeTab === t.key ? 'var(--primary)' : 'var(--text-secondary)',
                borderBottom: activeTab === t.key ? '2px solid var(--primary)' : '2px solid transparent',
                background: 'none',
              }}
            >
              {t.icon}{t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
          {/* ── Details Tab ── */}
          {activeTab === 'details' && (
            <>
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
                      <button type="button" onClick={handleSaveDescription} className="btn-apple-primary text-[12px] px-4 py-2">Save</button>
                      <button type="button" onClick={() => { setIsEditingDesc(false); setDescription(task.description || ''); }} className="btn-apple-secondary text-[12px] px-4 py-2">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div
                    className="text-[13px] leading-relaxed min-h-[60px] p-3.5 rounded-xl cursor-pointer transition-all"
                    style={{ color: description ? 'var(--text-secondary)' : 'var(--text-tertiary)', background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}
                    onClick={() => setIsEditingDesc(true)}
                  >
                    {description || <span style={{ color: 'var(--text-tertiary)', fontStyle: 'italic' }}>Click to add description...</span>}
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
                        {row.field === 'assignees' && assignableUsers.length > 0 ? (
                          <div className="relative" ref={assigneePickerRef}>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setShowAssigneePicker(!showAssigneePicker); }}
                              className="flex items-center gap-1.5 px-1.5 py-0.5 -mx-1.5 rounded hover:bg-[var(--primary-light)] transition-colors cursor-pointer min-h-[24px]"
                            >
                              {selectedAssigneeIds.length === 0 ? (
                                <span style={{ color: 'var(--text-tertiary)' }}>— Click to assign</span>
                              ) : (
                                <span className="flex flex-wrap gap-1">
                                  {selectedAssigneeIds.map(uid => {
                                    const u = assignableUsers.find(x => x.id === uid);
                                    return (
                                      <span key={uid} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>
                                        {u?.name || u?.email || uid}
                                      </span>
                                    );
                                  })}
                                </span>
                              )}
                              <ChevronDown size={12} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                            </button>
                            {showAssigneePicker && (
                              <div className="absolute z-50 mt-1 left-0 w-64 rounded-xl shadow-lg border max-h-52 overflow-y-auto" style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)' }} onClick={e => e.stopPropagation()}>
                                <div className="p-2 border-b" style={{ borderColor: 'var(--border-color)' }}>
                                  <input
                                    type="text"
                                    value={assigneeSearch}
                                    onChange={(e) => setAssigneeSearch(e.target.value)}
                                    placeholder="Search..."
                                    className="w-full px-2.5 py-1.5 text-[12px] rounded-lg outline-none"
                                    style={{ background: 'var(--input-bg)', color: 'var(--text-primary)' }}
                                    autoFocus
                                    onClick={e => e.stopPropagation()}
                                  />
                                </div>
                                {assignableUsers
                                  .filter(u => {
                                    if (!assigneeSearch) return true;
                                    const q = assigneeSearch.toLowerCase();
                                    return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                                  })
                                  .map(u => {
                                    const sel = selectedAssigneeIds.includes(u.id);
                                    return (
                                      <button
                                        key={u.id}
                                        type="button"
                                        className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] hover:bg-[var(--sidebar-hover)] transition-colors"
                                        onClick={(e) => { e.stopPropagation(); handleToggleAssignee(u.id); }}
                                      >
                                        <span className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold flex-shrink-0"
                                          style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>
                                          {(u.name || u.email)[0]?.toUpperCase()}
                                        </span>
                                        <div className="flex-1 text-left min-w-0">
                                          <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>{u.name || 'Unnamed'}</div>
                                          <div className="truncate" style={{ color: 'var(--text-tertiary)', fontSize: '10px' }}>{u.email}</div>
                                        </div>
                                        {sel && <Check size={12} style={{ color: 'var(--primary)', flexShrink: 0 }} />}
                                      </button>
                                    );
                                  })}
                              </div>
                            )}
                          </div>
                        ) : (
                          <EditableDetailField
                            value={row.value}
                            onSave={(v) => onUpdateTask(task.id, { [row.field]: v })}
                            isDanger={row.label === 'Overdue' && Boolean(row.value) && row.value !== 'Normal'}
                          />
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--text-tertiary)' }}>Tags</h3>
                <div className="flex flex-wrap gap-1.5">
                  {allTags.map(tag => {
                    const active = taskTagIds.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => handleToggleTag(tag.id)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all"
                        style={{
                          background: active ? tag.color + '22' : 'transparent',
                          borderColor: tag.color,
                          color: tag.color,
                          opacity: active ? 1 : 0.5,
                        }}
                      >
                        {tag.name}
                      </button>
                    );
                  })}
                  {allTags.length === 0 && tagsLoaded && (
                    <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No tags in workspace yet.</span>
                  )}
                </div>
              </section>

              <section className="pb-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>Timeline</h3>
                <div className="text-[11px] space-y-1" style={{ color: 'var(--text-tertiary)' }}>
                  <div>Created: {task.created_at ? new Date(task.created_at).toLocaleString() : '—'}</div>
                  <div>Updated: {task.updated_at ? new Date(task.updated_at).toLocaleString() : '—'}</div>
                </div>
              </section>
            </>
          )}

          {/* ── Comments Tab ── */}
          {activeTab === 'comments' && (
            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider mb-4" style={{ color: 'var(--text-tertiary)' }}>Comments ({comments.length})</h3>
              <div className="space-y-3 mb-4">
                {!commentsLoaded && <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>}
                {commentsError && <div className="text-[13px]" style={{ color: 'var(--danger)' }}>Failed to load comments. Please try again.</div>}
                {commentsLoaded && !commentsError && comments.length === 0 && (
                  <div className="text-[13px] text-center py-8" style={{ color: 'var(--text-tertiary)' }}>No comments yet. Be the first!</div>
                )}
                {comments.map(c => (
                  <div key={c.id} className="rounded-xl p-3.5" style={{ background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>{c.user_name || c.user_email || 'User'}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{new Date(c.created_at).toLocaleString()}</span>
                        <button type="button" onClick={() => handleDeleteComment(c.id)} className="opacity-50 hover:opacity-100 transition-opacity" style={{ color: 'var(--danger)' }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <p className="text-[13px] leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>{c.content}</p>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <textarea
                  value={commentDraft}
                  onChange={e => setCommentDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSendComment(); }}
                  placeholder="Write a comment… (Ctrl+Enter to send)"
                  rows={3}
                  className="flex-1 p-3 text-[13px] rounded-xl resize-none focus:outline-none focus:ring-1"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
                />
                <button
                  type="button"
                  onClick={handleSendComment}
                  disabled={commentSending || !commentDraft.trim()}
                  className="px-3 py-2 rounded-xl btn-apple-primary shrink-0 self-end"
                >
                  <Send size={14} />
                </button>
              </div>
            </section>
          )}

          {/* ── Time Tracking Tab ── */}
          {activeTab === 'time' && (
            <section>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                  Time Tracking — Total: {Math.floor(timeTotalMins / 60)}h {timeTotalMins % 60}m
                </h3>
              </div>

              {/* Timer controls */}
              <div className="rounded-xl p-4 mb-4" style={{ background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)' }}>
                {timerRunning ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--success)' }}>
                      <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
                      Timer running since {timerStarted ? new Date(timerStarted).toLocaleTimeString() : ''}
                    </div>
                    <input
                      value={timeNote}
                      onChange={e => setTimeNote(e.target.value)}
                      placeholder="Note for this session (optional)"
                      className="w-full px-3 py-2 text-[12px] rounded-lg"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
                    />
                    <button type="button" onClick={handleStopTimer} className="flex items-center gap-2 px-4 py-2 rounded-lg text-[12px] font-medium" style={{ background: 'var(--danger)', color: '#fff' }}>
                      <Square size={12} /> Stop Timer
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={handleStartTimer} className="flex items-center gap-2 px-4 py-2 rounded-lg text-[12px] font-medium btn-apple-primary">
                    <Play size={12} /> Start Timer
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {!timeLoaded && <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>}
                {timeLoaded && timeEntries.length === 0 && !timerRunning && (
                  <div className="text-[13px] text-center py-6" style={{ color: 'var(--text-tertiary)' }}>No time entries yet.</div>
                )}
                {timeEntries.map(e => (
                  <div key={e.id} className="flex items-center justify-between px-3 py-2.5 rounded-lg" style={{ background: 'var(--card-bg-solid)', border: '1px solid var(--border-color)' }}>
                    <div>
                      <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        {e.duration_minutes != null ? `${Math.floor(e.duration_minutes / 60)}h ${e.duration_minutes % 60}m` : '—'}
                        {e.note ? ` — ${e.note}` : ''}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                        {new Date(e.started_at).toLocaleString()} · {e.user_name || 'You'}
                      </div>
                    </div>
                    <button type="button" onClick={() => handleDeleteTimeEntry(e.id, e.duration_minutes || 0)} className="opacity-50 hover:opacity-100" style={{ color: 'var(--danger)' }}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ── Subtasks Tab ── */}
          {activeTab === 'subtasks' && (
            <section>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                  Subtasks ({subtasks.length})
                </h3>
                {!addingSubtask && (
                  <button
                    type="button"
                    onClick={() => setAddingSubtask(true)}
                    className="flex items-center gap-1 text-[12px] font-medium px-2.5 py-1.5 rounded-lg transition-colors hover:bg-[var(--primary-light)]"
                    style={{ color: 'var(--primary)' }}
                  >
                    <Plus size={13} /> Add Subtask
                  </button>
                )}
              </div>
              {addingSubtask && (
                <div className="flex gap-2 mb-3">
                  <input
                    autoFocus
                    type="text"
                    value={subtaskTitle}
                    onChange={e => setSubtaskTitle(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleAddSubtask(); if (e.key === 'Escape') { setAddingSubtask(false); setSubtaskTitle(''); } }}
                    placeholder="Subtask title..."
                    className="flex-1 min-w-0 px-3 py-2 text-[13px] rounded-lg border outline-none focus:ring-2 focus:ring-[var(--primary)]"
                    style={{ background: 'var(--input-bg)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  />
                  <button type="button" onClick={handleAddSubtask} className="btn-apple-primary text-[12px] px-3 py-2">Add</button>
                  <button type="button" onClick={() => { setAddingSubtask(false); setSubtaskTitle(''); }} className="btn-apple-secondary text-[12px] px-3 py-2">Cancel</button>
                </div>
              )}
              {!subtasksLoaded && <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>}
              {subtasksLoaded && subtasks.length === 0 && !addingSubtask && (
                <div className="text-[13px] text-center py-8" style={{ color: 'var(--text-tertiary)' }}>
                  No subtasks yet. Click &ldquo;Add Subtask&rdquo; to create one.
                </div>
              )}
              <div className="space-y-2">
                {subtasks.map(st => (
                  <div key={st.id} className="flex items-center gap-3 px-3 py-2.5 rounded-lg" style={{ background: 'var(--card-bg-solid)', border: '1px solid var(--border-color)' }}>
                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.status === 'Completed' ? 'bg-green-500' : st.status === 'In process' ? 'bg-yellow-400' : 'bg-gray-400'}`} />
                    <span className="text-[13px] flex-1" style={{ color: 'var(--text-primary)', textDecoration: st.status === 'Completed' ? 'line-through' : 'none', opacity: st.status === 'Completed' ? 0.5 : 1 }}>
                      {st.title}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>{st.priority}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activeTab === 'docs' && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                  Linked documents ({linkedDocs.length})
                </h3>
              </div>

              <div className="space-y-2">
                <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--background)]">
                  {allDocs.filter(d => !linkedDocs.some(link => link.id === d.id)).length === 0 && (
                    <div className="px-3 py-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>No available documents.</div>
                  )}
                  {allDocs
                    .filter(d => !linkedDocs.some(link => link.id === d.id))
                    .map(d => {
                      const checked = selectedDocIds.includes(d.id);
                      return (
                        <label key={d.id} className="flex items-center gap-2 px-3 py-2 text-[13px] cursor-pointer hover:bg-[var(--sidebar-hover)]" style={{ color: 'var(--text-primary)' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setSelectedDocIds(prev => checked ? prev.filter(id => id !== d.id) : [...prev, d.id])}
                            className="h-4 w-4 accent-[var(--primary)]"
                          />
                          <FileText size={13} className="shrink-0 text-[var(--primary)]" />
                          <span className="min-w-0 flex-1 truncate">{d.title || 'Untitled'}</span>
                        </label>
                      );
                    })}
                </div>
                <button
                  type="button"
                  disabled={selectedDocIds.length === 0 || docLinking}
                  onClick={handleLinkDoc}
                  className="btn-apple-primary text-[12px] px-3 py-2 disabled:opacity-50"
                >
                  {docLinking ? 'Linking...' : `Link ${selectedDocIds.length || ''}`}
                </button>
              </div>

              {!linkedDocsLoaded && <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>}
              {linkedDocsError && <div className="text-[13px]" style={{ color: 'var(--danger)' }}>Failed to load linked documents.</div>}
              {linkedDocsLoaded && linkedDocs.length === 0 && (
                <div className="text-[13px] text-center py-8" style={{ color: 'var(--text-tertiary)' }}>
                  No linked documents yet.
                </div>
              )}
              <div className="space-y-2">
                {linkedDocs.map(doc => (
                  <div key={doc.id} className="flex items-center gap-3 px-3 py-2.5 rounded-lg" style={{ background: 'var(--card-bg-solid)', border: '1px solid var(--border-color)' }}>
                    <button
                      type="button"
                      onClick={() => onOpenDoc?.(doc.id)}
                      className="min-w-0 flex-1 flex items-center gap-3 text-left rounded px-1 py-0.5 hover:bg-[var(--sidebar-hover)] transition-colors"
                    >
                      <FileText size={14} className="shrink-0 text-[var(--primary)]" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>{doc.title || 'Untitled'}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                          Linked {doc.linked_at ? new Date(doc.linked_at).toLocaleDateString() : ''}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.taskDocs.unlinkDoc(task.id, doc.id).catch(() => {});
                        setLinkedDocs(prev => prev.filter(d => d.id !== doc.id));
                      }}
                      className="p-1.5 rounded hover:bg-[var(--sidebar-hover)]"
                      style={{ color: 'var(--danger)' }}
                      title="Unlink document"
                    >
                      <Unlink size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activeTab === 'dependencies' && (
            <section className="space-y-5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                Dependencies
              </h3>
              {!depsLoaded && <div className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>}
              {depsError && <div className="text-[13px]" style={{ color: 'var(--danger)' }}>Failed to load dependencies. Please try again.</div>}

              {depsLoaded && deps && (
                <>
                  {/* Blocked by */}
                  <div>
                    <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>Blocked by ({deps.blocked_by.length})</div>
                    {deps.blocked_by.length === 0 && <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>None</div>}
                    <div className="space-y-1.5">
                      {deps.blocked_by.map(dep => (
                        <div key={dep.id} className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ border: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }}>
                          <span className="text-[12px] font-mono text-mav-tertiary">#{dep.task_number}</span>
                          <span className="text-[13px] flex-1">{dep.title}</span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-400">{dep.type}</span>
                          <button type="button" onClick={async () => {
                            await api.dependencies.delete(task.id, dep.id);
                            setDeps(prev => prev ? { ...prev, blocked_by: prev.blocked_by.filter(d => d.id !== dep.id) } : prev);
                          }} className="text-red-500 hover:text-red-700 px-1" aria-label="Remove dependency"><X size={12} /></button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Blocks */}
                  <div>
                    <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>Blocks ({deps.blocks.length})</div>
                    {deps.blocks.length === 0 && <div className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>None</div>}
                    <div className="space-y-1.5">
                      {deps.blocks.map(dep => (
                        <div key={dep.id} className="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ border: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }}>
                          <span className="text-[12px] font-mono text-mav-tertiary">#{dep.task_number}</span>
                          <span className="text-[13px] flex-1">{dep.title}</span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400">{dep.type}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Add dependency */}
                  <div className="pt-2 border-t border-[var(--border-color)]">
                    <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>Add dependency</div>
                    <div className="flex gap-2 flex-wrap">
                      <input
                        type="text"
                        value={depSearch}
                        onChange={e => setDepSearch(e.target.value)}
                        placeholder="Task ID (UUID)"
                        className="flex-1 min-w-0 px-3 py-2 text-[13px] rounded-lg border border-[var(--border-color)] bg-[var(--background)] outline-none focus:ring-2 focus:ring-[var(--primary)]"
                        style={{ color: 'var(--text-primary)' }}
                      />
                      <select
                        value={depType}
                        onChange={e => setDepType(e.target.value as 'blocks' | 'relates_to')}
                        className="px-3 py-2 text-[13px] rounded-lg border border-[var(--border-color)] bg-[var(--background)] outline-none"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <option value="blocks">blocks</option>
                        <option value="relates_to">relates to</option>
                      </select>
                      <button
                        type="button"
                        disabled={depAdding || !depSearch.trim()}
                        onClick={async () => {
                          setDepAdding(true);
                          try {
                            await api.dependencies.create(task.id, { depends_on_id: depSearch.trim(), type: depType });
                            const updated = await api.dependencies.list(task.id);
                            setDeps(updated);
                            setDepSearch('');
                          } catch { /* ignore */ }
                          setDepAdding(false);
                        }}
                        className="px-4 py-2 text-[12px] font-medium text-white bg-[var(--primary)] hover:opacity-90 rounded-lg disabled:opacity-50 transition-opacity"
                      >
                        {depAdding ? '…' : 'Add'}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
