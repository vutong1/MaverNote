'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Edit2,
  Flag,
  FolderOpen,
  ListChecks,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api, type Checklist, type ChecklistItem, type ChecklistProject } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';

// ── Types ────────────────────────────────────────────────────────────────────

type Priority = 'high' | 'normal' | 'low';
type AiMessage = { role: 'user' | 'assistant'; content: string };
type FilterTab = 'all' | 'active' | 'completed';

// ── Helpers ──────────────────────────────────────────────────────────────────

const PRIORITY_COLOR: Record<Priority, string> = {
  high: '#ff3b30',
  normal: '#007aff',
  low: '#8e8e93',
};

const PRIORITY_LABEL: Record<Priority, string> = {
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

const PROJECT_COLORS = [
  '#007aff', '#30d158', '#ff9500', '#ff2d55', '#af52de',
  '#5ac8fa', '#ff6b35', '#ffd60a', '#5856d6', '#00c7be',
];

function formatDateTime(date: string, time: string): string {
  if (!date) return '';
  try {
    const d = new Date(`${date}T${time || '00:00'}`);
    const now = new Date();
    const diffDays = Math.floor((d.getTime() - now.getTime()) / 86400000);
    const timeStr = time ? ` ${time}` : '';
    if (diffDays === 0) return `Today${timeStr}`;
    if (diffDays === 1) return `Tomorrow${timeStr}`;
    if (diffDays === -1) return `Yesterday${timeStr}`;
    return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}${timeStr}`;
  } catch {
    return date;
  }
}

function isOverdue(date: string, time: string): boolean {
  if (!date) return false;
  try {
    const d = new Date(`${date}T${time || '23:59'}`);
    return d < new Date();
  } catch {
    return false;
  }
}

function progressColor(pct: number): string {
  if (pct === 100) return '#30d158';
  if (pct >= 60) return '#007aff';
  if (pct >= 30) return '#ff9500';
  return '#8e8e93';
}

// ── Sub-components ────────────────────────────────────────────────────────────

function PriorityDot({ priority }: { priority: Priority }) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: 7,
        height: 7,
        borderRadius: '50%',
        background: PRIORITY_COLOR[priority] ?? '#8e8e93',
        flexShrink: 0,
      }}
    />
  );
}

interface ModalProps {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel?: string;
  submitDanger?: boolean;
  loading?: boolean;
  children: React.ReactNode;
}

function Modal({ title, onClose, onSubmit, submitLabel = 'Save', submitDanger, loading, children }: ModalProps) {
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 500,
        background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: 'var(--card-bg)', borderRadius: 18,
          border: '1px solid var(--border-color)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
          width: '100%', maxWidth: 480, padding: '24px',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
          <span style={{ fontSize: 17, fontWeight: 600, color: 'var(--text-primary)' }}>{title}</span>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: 4, borderRadius: 8 }}>
            <X size={18} />
          </button>
        </div>
        {children}
        <div style={{ display: 'flex', gap: 10, marginTop: 20, justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            style={{ padding: '9px 20px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 14, fontWeight: 500 }}
          >
            Cancel
          </button>
          <button
            onClick={onSubmit}
            disabled={loading}
            style={{ padding: '9px 20px', borderRadius: 10, border: 'none', background: submitDanger ? '#ff3b30' : 'var(--primary)', color: '#fff', cursor: loading ? 'not-allowed' : 'pointer', fontSize: 14, fontWeight: 600, opacity: loading ? 0.7 : 1, display: 'flex', alignItems: 'center', gap: 6 }}
          >
            {loading && <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />}
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</label>
      {children}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border-color)',
  background: 'var(--sidebar-hover)', color: 'var(--text-primary)', fontSize: 14,
  outline: 'none', boxSizing: 'border-box',
};

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function ChecklistsPage() {
  return (
    <AuthGuard>
      <ChecklistsContent />
    </AuthGuard>
  );
}

function ChecklistsContent() {
  // ── State ──────────────────────────────────────────────────────────────────
  const [projects, setProjects] = useState<ChecklistProject[]>([]);
  const [selectedProject, setSelectedProject] = useState<ChecklistProject | null>(null);
  const [checklists, setChecklists] = useState<Checklist[]>([]);
  const [expandedChecklists, setExpandedChecklists] = useState<Set<string>>(new Set());
  const [itemsByChecklist, setItemsByChecklist] = useState<Record<string, ChecklistItem[]>>({});
  const [loading, setLoading] = useState(true);
  const [loadingChecklist, setLoadingChecklist] = useState<string | null>(null);

  // Modals
  const [showNewProject, setShowNewProject] = useState(false);
  const [showNewChecklist, setShowNewChecklist] = useState(false);
  const [showNewItem, setShowNewItem] = useState<string | null>(null); // checklist_id
  const [editProject, setEditProject] = useState<ChecklistProject | null>(null);
  const [editChecklist, setEditChecklist] = useState<Checklist | null>(null);
  const [editItem, setEditItem] = useState<ChecklistItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ type: 'project' | 'checklist' | 'item'; id: string; name?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // New project form
  const [npName, setNpName] = useState('');
  const [npDesc, setNpDesc] = useState('');
  const [npColor, setNpColor] = useState('#007aff');
  const [npIcon, setNpIcon] = useState('');

  // New checklist form
  const [ncName, setNcName] = useState('');
  const [ncDesc, setNcDesc] = useState('');
  const [ncDueDate, setNcDueDate] = useState('');
  const [ncDueTime, setNcDueTime] = useState('');
  const [ncPriority, setNcPriority] = useState<Priority>('normal');

  // New item form
  const [niTitle, setNiTitle] = useState('');
  const [niNotes, setNiNotes] = useState('');
  const [niDueDate, setNiDueDate] = useState('');
  const [niDueTime, setNiDueTime] = useState('');
  const [niPriority, setNiPriority] = useState<Priority>('normal');

  // Inline add item
  const [inlineAdd, setInlineAdd] = useState<{ checklistId: string; value: string } | null>(null);

  // Filter & search
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQ, setSearchQ] = useState('');

  // AI chat
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiInput, setAiInput] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const aiScrollRef = useRef<HTMLDivElement>(null);

  // Sidebar project context menu
  const [sidebarMenu, setSidebarMenu] = useState<string | null>(null);
  const sidebarMenuRef = useRef<HTMLDivElement>(null);

  // ── Data loading ───────────────────────────────────────────────────────────

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const { projects: p } = await api.checklistProjects.list();
      setProjects(p);
      if (p.length > 0 && !selectedProject) {
        setSelectedProject(p[0]);
      } else if (selectedProject) {
        const updated = p.find(x => x.id === selectedProject.id);
        if (updated) setSelectedProject(updated);
      }
    } catch { /* silent */ }
    setLoading(false);
  }, [selectedProject]);

  const loadChecklists = useCallback(async (projectId: string) => {
    try {
      const { checklists: cl } = await api.checklists.list(projectId);
      setChecklists(cl);
    } catch { /* silent */ }
  }, []);

  const loadItems = useCallback(async (checklistId: string) => {
    setLoadingChecklist(checklistId);
    try {
      const { items } = await api.checklists.listItems(checklistId);
      setItemsByChecklist(prev => ({ ...prev, [checklistId]: items }));
    } catch { /* silent */ }
    setLoadingChecklist(null);
  }, []);

  useEffect(() => { loadProjects(); }, []);

  useEffect(() => {
    if (selectedProject) {
      setChecklists([]);
      setExpandedChecklists(new Set());
      setItemsByChecklist({});
      setSearchQ('');
      loadChecklists(selectedProject.id);
    }
  }, [selectedProject?.id]);

  // Keyboard shortcuts: N = new checklist, P = new project
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'n' && selectedProject) { e.preventDefault(); setShowNewChecklist(true); }
      if (e.key === 'p') { e.preventDefault(); setShowNewProject(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedProject]);

  // Close sidebar project menu on outside click
  useEffect(() => {
    if (!sidebarMenu) return;
    const onDown = (e: MouseEvent) => {
      if (sidebarMenuRef.current && !sidebarMenuRef.current.contains(e.target as Node)) {
        setSidebarMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [sidebarMenu]);

  // Scroll AI panel to bottom on new message
  useEffect(() => {
    if (aiScrollRef.current) {
      aiScrollRef.current.scrollTop = aiScrollRef.current.scrollHeight;
    }
  }, [aiMessages, aiStreaming]);

  const toggleExpand = useCallback(async (cl: Checklist) => {
    setExpandedChecklists(prev => {
      const next = new Set(prev);
      if (next.has(cl.id)) { next.delete(cl.id); return next; }
      next.add(cl.id);
      return next;
    });
    if (!itemsByChecklist[cl.id]) {
      await loadItems(cl.id);
    }
  }, [itemsByChecklist, loadItems]);

  // Ensure a checklist is expanded (used when "Add Item" is clicked from context menu)
  const ensureExpanded = useCallback(async (clId: string) => {
    if (!expandedChecklists.has(clId)) {
      setExpandedChecklists(prev => new Set([...prev, clId]));
    }
    if (!itemsByChecklist[clId]) {
      await loadItems(clId);
    }
  }, [expandedChecklists, itemsByChecklist, loadItems]);

  // ── AI Chat ──────────────────────────────────────────────────────────────────

  async function sendAiChat() {
    if (!aiInput.trim() || aiStreaming) return;
    const text = aiInput.trim();
    setAiInput('');
    const newMsgs: AiMessage[] = [...aiMessages, { role: 'user', content: text }];
    setAiMessages(newMsgs);
    setAiStreaming(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ messages: newMsgs, context: { assistant_mode: 'checklists' } }),
      });
      if (!res.ok) throw new Error('AI request failed');
      const data = await res.json() as { reply: string };
      setAiMessages([...newMsgs, { role: 'assistant', content: data.reply }]);
    } catch (e: unknown) {
      setAiMessages([...newMsgs, { role: 'assistant', content: `Sorry, I could not process that. ${e instanceof Error ? e.message : ''}` }]);
    } finally {
      setAiStreaming(false);
    }
  }

  // ── Project CRUD ───────────────────────────────────────────────────────────

  async function handleCreateProject() {
    if (!npName.trim()) return;
    setSaving(true);
    try {
      const proj = await api.checklistProjects.create({ name: npName.trim(), description: npDesc, color: npColor, icon: npIcon });
      setProjects(prev => [...prev, proj]);
      setSelectedProject(proj);
      setShowNewProject(false);
      setNpName(''); setNpDesc(''); setNpColor('#007aff'); setNpIcon('');
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleUpdateProject() {
    if (!editProject) return;
    setSaving(true);
    try {
      const updated = await api.checklistProjects.update(editProject.id, {
        name: editProject.name, description: editProject.description,
        color: editProject.color, icon: editProject.icon,
      });
      setProjects(prev => prev.map(p => p.id === updated.id ? updated : p));
      if (selectedProject?.id === updated.id) setSelectedProject(updated);
      setEditProject(null);
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleDeleteProject(id: string) {
    try {
      await api.checklistProjects.delete(id);
      const remaining = projects.filter(p => p.id !== id);
      setProjects(remaining);
      if (selectedProject?.id === id) {
        setSelectedProject(remaining[0] ?? null);
        setChecklists([]);
      }
    } catch { /* silent */ }
    setConfirmDelete(null);
  }

  // ── Checklist CRUD ─────────────────────────────────────────────────────────

  async function handleCreateChecklist() {
    if (!ncName.trim() || !selectedProject) return;
    setSaving(true);
    try {
      const cl = await api.checklists.create({
        project_id: selectedProject.id,
        name: ncName.trim(), description: ncDesc,
        due_date: ncDueDate, due_time: ncDueTime, priority: ncPriority,
      });
      setChecklists(prev => [...prev, cl]);
      setShowNewChecklist(false);
      setNcName(''); setNcDesc(''); setNcDueDate(''); setNcDueTime(''); setNcPriority('normal');
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleUpdateChecklist() {
    if (!editChecklist) return;
    setSaving(true);
    try {
      const updated = await api.checklists.update(editChecklist.id, {
        name: editChecklist.name, description: editChecklist.description,
        due_date: editChecklist.due_date, due_time: editChecklist.due_time,
        priority: editChecklist.priority,
      });
      setChecklists(prev => prev.map(c => c.id === updated.id ? updated : c));
      setEditChecklist(null);
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleToggleChecklistComplete(cl: Checklist) {
    try {
      const updated = await api.checklists.update(cl.id, { is_completed: cl.is_completed ? 0 : 1 } as unknown as Partial<Checklist>);
      setChecklists(prev => prev.map(c => c.id === updated.id ? updated : c));
    } catch { /* silent */ }
  }

  async function handleDeleteChecklist(id: string) {
    try {
      await api.checklists.delete(id);
      setChecklists(prev => prev.filter(c => c.id !== id));
      setItemsByChecklist(prev => { const n = { ...prev }; delete n[id]; return n; });
      setExpandedChecklists(prev => { const n = new Set(prev); n.delete(id); return n; });
    } catch { /* silent */ }
    setConfirmDelete(null);
  }

  // ── Item CRUD ──────────────────────────────────────────────────────────────

  async function handleAddItem(checklistId: string) {
    if (!niTitle.trim()) return;
    setSaving(true);
    try {
      const item = await api.checklists.addItem(checklistId, {
        title: niTitle.trim(), notes: niNotes,
        due_date: niDueDate, due_time: niDueTime, priority: niPriority,
      });
      setItemsByChecklist(prev => ({ ...prev, [checklistId]: [...(prev[checklistId] ?? []), item] }));
      setShowNewItem(null);
      setNiTitle(''); setNiNotes(''); setNiDueDate(''); setNiDueTime(''); setNiPriority('normal');
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleInlineAddItem(checklistId: string, title: string) {
    if (!title.trim()) return;
    try {
      const item = await api.checklists.addItem(checklistId, { title: title.trim() });
      setItemsByChecklist(prev => ({ ...prev, [checklistId]: [...(prev[checklistId] ?? []), item] }));
    } catch { /* silent */ }
  }

  async function handleToggleItem(item: ChecklistItem) {
    const newChecked = !item.is_checked;
    setItemsByChecklist(prev => ({
      ...prev,
      [item.checklist_id]: (prev[item.checklist_id] ?? []).map(i =>
        i.id === item.id ? { ...i, is_checked: newChecked ? 1 : 0 } : i
      ),
    }));
    try {
      await api.checklists.updateItem(item.checklist_id, item.id, { is_checked: newChecked } as unknown as Partial<ChecklistItem>);
    } catch {
      setItemsByChecklist(prev => ({
        ...prev,
        [item.checklist_id]: (prev[item.checklist_id] ?? []).map(i =>
          i.id === item.id ? { ...i, is_checked: item.is_checked } : i
        ),
      }));
    }
    // Auto-complete checklist if all items done
    const allItems = itemsByChecklist[item.checklist_id] ?? [];
    const allChecked = allItems.every(i => (i.id === item.id ? newChecked : i.is_checked === 1));
    if (allChecked && allItems.length > 0) {
      const cl = checklists.find(c => c.id === item.checklist_id);
      if (cl && !cl.is_completed) {
        const updated = await api.checklists.update(cl.id, { is_completed: 1 } as unknown as Partial<Checklist>);
        setChecklists(prev => prev.map(c => c.id === updated.id ? updated : c));
      }
    }
  }

  async function handleUpdateItem() {
    if (!editItem) return;
    setSaving(true);
    try {
      const updated = await api.checklists.updateItem(editItem.checklist_id, editItem.id, {
        title: editItem.title, notes: editItem.notes,
        due_date: editItem.due_date, due_time: editItem.due_time,
        priority: editItem.priority,
      });
      setItemsByChecklist(prev => ({
        ...prev,
        [editItem.checklist_id]: (prev[editItem.checklist_id] ?? []).map(i => i.id === updated.id ? updated : i),
      }));
      setEditItem(null);
    } catch { /* silent */ }
    setSaving(false);
  }

  async function handleDeleteItem(item: ChecklistItem) {
    try {
      await api.checklists.deleteItem(item.checklist_id, item.id);
      setItemsByChecklist(prev => ({
        ...prev,
        [item.checklist_id]: (prev[item.checklist_id] ?? []).filter(i => i.id !== item.id),
      }));
    } catch { /* silent */ }
    setConfirmDelete(null);
  }

  // ── Progress calculation ───────────────────────────────────────────────────

  function getProgress(cl: Checklist): { total: number; checked: number; pct: number } {
    const items = itemsByChecklist[cl.id] ?? [];
    const total = items.length;
    const checked = items.filter(i => i.is_checked).length;
    return { total, checked, pct: total === 0 ? 0 : Math.round((checked / total) * 100) };
  }

  // Filtered checklists based on tab + search
  const filteredChecklists = checklists.filter(cl => {
    if (filterTab === 'active' && cl.is_completed) return false;
    if (filterTab === 'completed' && !cl.is_completed) return false;
    if (searchQ) {
      const q = searchQ.toLowerCase();
      if (!cl.name.toLowerCase().includes(q) && !(cl.description || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const activeCount    = checklists.filter(c => !c.is_completed).length;
  const completedCount = checklists.filter(c =>  c.is_completed).length;

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div style={{ display: 'flex', height: '100vh', background: 'var(--bg-primary)', color: 'var(--text-primary)', fontFamily: 'inherit' }}>

      {/* ── Sidebar: Projects ── */}
      <aside style={{
        width: 240, flexShrink: 0,
        borderRight: '1px solid var(--border-color)',
        display: 'flex', flexDirection: 'column',
        background: 'var(--sidebar-bg)',
        overflowY: 'auto',
      }}>
        {/* Header */}
        <div style={{ padding: '20px 16px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 32, height: 32, borderRadius: 10, background: 'color-mix(in srgb, #30d158 20%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ListChecks size={18} style={{ color: '#30d158' }} />
          </div>
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>Checklists</span>
        </div>

        {/* New project button */}
        <div style={{ padding: '0 12px 10px' }}>
          <button
            onClick={() => setShowNewProject(true)}
            style={{
              width: '100%', padding: '8px 12px', borderRadius: 10,
              border: '1px dashed var(--border-color)', background: 'transparent',
              color: 'var(--text-secondary)', cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: 7, fontSize: 13,
            }}
          >
            <Plus size={15} /> New Project
          </button>
        </div>

        {/* Project list */}
        {loading ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Loader2 size={20} style={{ animation: 'spin 1s linear infinite', color: 'var(--text-tertiary)' }} />
          </div>
        ) : projects.length === 0 ? (
          <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13 }}>
            No projects yet.<br />Create one to start.
          </div>
        ) : (
          <nav style={{ flex: 1, padding: '0 8px' }}>
            {projects.map(p => {
              const isActive = selectedProject?.id === p.id;
              const completed = isActive ? checklists.filter(c => c.is_completed).length : 0;
              const total     = isActive ? checklists.length : 0;
              return (
                <div key={p.id} style={{ position: 'relative', marginBottom: 2 }}>
                  <div
                    onClick={() => setSelectedProject(p)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 9, padding: '8px 10px',
                      borderRadius: 10, cursor: 'pointer',
                      background: isActive ? `color-mix(in srgb, ${p.color} 14%, transparent)` : 'transparent',
                      transition: 'background 0.15s',
                    }}
                    className="proj-item"
                  >
                    <span style={{
                      width: 10, height: 10, borderRadius: '50%',
                      background: p.color, flexShrink: 0,
                      boxShadow: isActive ? `0 0 0 2px color-mix(in srgb, ${p.color} 30%, transparent)` : 'none',
                    }} />
                    <span style={{
                      flex: 1, fontSize: 13, fontWeight: isActive ? 600 : 400,
                      color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>{p.icon ? `${p.icon} ` : ''}{p.name}</span>

                    {/* Checklist count badge */}
                    {isActive && total > 0 && (
                      <span style={{
                        fontSize: 11, fontWeight: 600, flexShrink: 0,
                        color: completed === total ? '#30d158' : 'var(--text-tertiary)',
                        background: 'var(--sidebar-hover)',
                        padding: '1px 6px', borderRadius: 100,
                      }}>
                        {completed}/{total}
                      </span>
                    )}

                    {/* Three-dot project menu */}
                    <button
                      onClick={e => { e.stopPropagation(); setSidebarMenu(sidebarMenu === p.id ? null : p.id); }}
                      style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        color: 'var(--text-tertiary)', padding: '2px 3px', borderRadius: 6,
                        display: 'flex', alignItems: 'center',
                        opacity: isActive ? 1 : 0, transition: 'opacity 0.12s',
                      }}
                      className="proj-menu-btn"
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </div>

                  {/* Project context menu */}
                  {sidebarMenu === p.id && (
                    <div ref={sidebarMenuRef} style={{
                      position: 'absolute', left: '100%', top: 0, zIndex: 200,
                      background: 'var(--card-bg)', border: '1px solid var(--border-color)',
                      borderRadius: 12, boxShadow: '0 8px 32px var(--shadow-color)',
                      padding: '4px', minWidth: 150,
                    }}>
                      <button onClick={() => { setEditProject(p); setSidebarMenu(null); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, borderRadius: 8, color: 'var(--text-primary)', textAlign: 'left' }}>
                        <Edit2 size={13} /> Edit Project
                      </button>
                      <button onClick={() => { setConfirmDelete({ type: 'project', id: p.id, name: p.name }); setSidebarMenu(null); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, borderRadius: 8, color: '#ff3b30', textAlign: 'left' }}>
                        <Trash2 size={13} /> Delete Project
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        )}

        {/* Keyboard hint */}
        <div style={{ padding: '12px 16px', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}><kbd style={{ background: 'var(--sidebar-hover)', borderRadius: 4, padding: '1px 5px', fontSize: 11 }}>P</kbd> New project</span>
          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}><kbd style={{ background: 'var(--sidebar-hover)', borderRadius: 4, padding: '1px 5px', fontSize: 11 }}>N</kbd> New checklist</span>
        </div>
      </aside>

      {/* ── Main content ── */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>

        {/* Toolbar */}
        <div style={{
          height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '0 20px', borderBottom: '1px solid var(--border-color)',
          background: 'var(--card-bg)', flexShrink: 0, gap: 12,
        }}>
          {/* Left: project title + filter tabs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
            {selectedProject && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: selectedProject.color, display: 'inline-block' }} />
                  <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>
                    {selectedProject.icon ? `${selectedProject.icon} ` : ''}{selectedProject.name}
                  </span>
                </div>

                {/* Filter tabs */}
                <div style={{ display: 'flex', gap: 2, background: 'var(--sidebar-hover)', borderRadius: 10, padding: 3 }}>
                  {([
                    { key: 'all',       label: `All (${checklists.length})` },
                    { key: 'active',    label: `Active (${activeCount})` },
                    { key: 'completed', label: `Done (${completedCount})` },
                  ] as { key: FilterTab; label: string }[]).map(tab => (
                    <button
                      key={tab.key}
                      onClick={() => setFilterTab(tab.key)}
                      style={{
                        padding: '4px 10px', borderRadius: 8, border: 'none', cursor: 'pointer',
                        fontSize: 12, fontWeight: filterTab === tab.key ? 600 : 400,
                        background: filterTab === tab.key ? 'var(--card-bg)' : 'transparent',
                        color: filterTab === tab.key ? 'var(--text-primary)' : 'var(--text-secondary)',
                        boxShadow: filterTab === tab.key ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
                        transition: 'all 0.15s', whiteSpace: 'nowrap',
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Right: search + AI toggle + new checklist */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {selectedProject && (
              <>
                {/* Search */}
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, color: 'var(--text-tertiary)', pointerEvents: 'none' }} />
                  <input
                    value={searchQ}
                    onChange={e => setSearchQ(e.target.value)}
                    placeholder="Search checklists…"
                    style={{
                      paddingLeft: 30, paddingRight: searchQ ? 28 : 10, height: 34, borderRadius: 10,
                      border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)',
                      color: 'var(--text-primary)', fontSize: 13, outline: 'none', width: 170,
                    }}
                  />
                  {searchQ && (
                    <button onClick={() => setSearchQ('')} style={{ position: 'absolute', right: 8, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 0, display: 'flex' }}>
                      <X size={13} />
                    </button>
                  )}
                </div>

                {/* AI toggle */}
                <button
                  onClick={() => setShowAiPanel(v => !v)}
                  title="Checklist AI"
                  style={{
                    padding: '7px 10px', borderRadius: 10,
                    border: `1px solid ${showAiPanel ? '#30d158' : 'var(--border-color)'}`,
                    background: showAiPanel ? 'color-mix(in srgb, #30d158 15%, transparent)' : 'transparent',
                    cursor: 'pointer', color: showAiPanel ? '#30d158' : 'var(--text-secondary)',
                    display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, fontWeight: 500,
                  }}
                >
                  <CheckCircle2 size={15} /> AI
                </button>

                {/* New checklist */}
                <button
                  onClick={() => setShowNewChecklist(true)}
                  title="New Checklist (N)"
                  style={{
                    padding: '7px 14px', borderRadius: 10, border: 'none',
                    background: selectedProject.color, color: '#fff',
                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
                    fontSize: 13, fontWeight: 600,
                  }}
                >
                  <Plus size={15} /> New Checklist
                </button>
              </>
            )}
          </div>
        </div>

        {/* Checklists panel */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          {!selectedProject ? (
            <EmptyState onCreateProject={() => setShowNewProject(true)} />
          ) : filteredChecklists.length === 0 ? (
            <EmptyChecklists
              filterTab={filterTab}
              searchQ={searchQ}
              projectColor={selectedProject.color}
              onCreateChecklist={() => setShowNewChecklist(true)}
              onClearFilter={() => { setFilterTab('all'); setSearchQ(''); }}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 760 }}>
              {filteredChecklists.map(cl => {
                const expanded = expandedChecklists.has(cl.id);
                const items = itemsByChecklist[cl.id] ?? [];
                const { total, checked, pct } = getProgress(cl);
                const overdue = isOverdue(cl.due_date, cl.due_time);

                return (
                  <ChecklistCard
                    key={cl.id}
                    cl={cl}
                    items={items}
                    expanded={expanded}
                    loading={loadingChecklist === cl.id}
                    total={total}
                    checked={checked}
                    pct={pct}
                    overdue={overdue}
                    inlineAdd={inlineAdd}
                    projectColor={selectedProject.color}
                    onToggleExpand={() => toggleExpand(cl)}
                    onToggleComplete={() => handleToggleChecklistComplete(cl)}
                    onEdit={() => setEditChecklist({ ...cl })}
                    onDelete={() => setConfirmDelete({ type: 'checklist', id: cl.id, name: cl.name })}
                    onAddItem={async () => {
                      await ensureExpanded(cl.id);
                      setShowNewItem(cl.id);
                      setNiTitle(''); setNiNotes(''); setNiDueDate(''); setNiDueTime(''); setNiPriority('normal');
                    }}
                    onToggleItem={handleToggleItem}
                    onEditItem={item => setEditItem({ ...item })}
                    onDeleteItem={item => setConfirmDelete({ type: 'item', id: item.id, name: item.title })}
                    onInlineAdd={(id, v) => setInlineAdd({ checklistId: id, value: v })}
                    onInlineSubmit={async (checklistId, title) => { await handleInlineAddItem(checklistId, title); setInlineAdd(null); }}
                    onInlineCancel={() => setInlineAdd(null)}
                  />
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* ── AI Chat Panel ── */}
      {showAiPanel && (
        <AiChatPanel
          messages={aiMessages}
          input={aiInput}
          streaming={aiStreaming}
          scrollRef={aiScrollRef}
          onInput={setAiInput}
          onSend={sendAiChat}
          onClose={() => setShowAiPanel(false)}
        />
      )}

      {/* ── Modals ── */}

      {/* New Project */}
      {showNewProject && (
        <Modal title="New Project" onClose={() => setShowNewProject(false)} onSubmit={handleCreateProject} submitLabel="Create" loading={saving}>
          <Field label="Name">
            <input style={inputStyle} value={npName} onChange={e => setNpName(e.target.value)} placeholder="e.g. Daily Routines" autoFocus onKeyDown={e => e.key === 'Enter' && handleCreateProject()} />
          </Field>
          <Field label="Description">
            <input style={inputStyle} value={npDesc} onChange={e => setNpDesc(e.target.value)} placeholder="Optional description" />
          </Field>
          <Field label="Icon (emoji)">
            <input style={inputStyle} value={npIcon} onChange={e => setNpIcon(e.target.value)} placeholder="📋" />
          </Field>
          <Field label="Color">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {PROJECT_COLORS.map(c => (
                <button key={c} onClick={() => setNpColor(c)} style={{
                  width: 28, height: 28, borderRadius: '50%', background: c, border: 'none', cursor: 'pointer',
                  outline: npColor === c ? `2px solid ${c}` : 'none', outlineOffset: 2,
                }} />
              ))}
            </div>
          </Field>
        </Modal>
      )}

      {/* Edit Project */}
      {editProject && (
        <Modal title="Edit Project" onClose={() => setEditProject(null)} onSubmit={handleUpdateProject} submitLabel="Save" loading={saving}>
          <Field label="Name">
            <input style={inputStyle} value={editProject.name} onChange={e => setEditProject(p => p ? { ...p, name: e.target.value } : p)} autoFocus />
          </Field>
          <Field label="Description">
            <input style={inputStyle} value={editProject.description} onChange={e => setEditProject(p => p ? { ...p, description: e.target.value } : p)} />
          </Field>
          <Field label="Icon (emoji)">
            <input style={inputStyle} value={editProject.icon} onChange={e => setEditProject(p => p ? { ...p, icon: e.target.value } : p)} />
          </Field>
          <Field label="Color">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {PROJECT_COLORS.map(c => (
                <button key={c} onClick={() => setEditProject(p => p ? { ...p, color: c } : p)} style={{
                  width: 28, height: 28, borderRadius: '50%', background: c, border: 'none', cursor: 'pointer',
                  outline: editProject.color === c ? `2px solid ${c}` : 'none', outlineOffset: 2,
                }} />
              ))}
            </div>
          </Field>
        </Modal>
      )}

      {/* New Checklist */}
      {showNewChecklist && selectedProject && (
        <Modal title="New Checklist" onClose={() => setShowNewChecklist(false)} onSubmit={handleCreateChecklist} submitLabel="Create" loading={saving}>
          <Field label="Name">
            <input style={inputStyle} value={ncName} onChange={e => setNcName(e.target.value)} placeholder="e.g. Morning Routine" autoFocus onKeyDown={e => e.key === 'Enter' && handleCreateChecklist()} />
          </Field>
          <Field label="Description">
            <input style={inputStyle} value={ncDesc} onChange={e => setNcDesc(e.target.value)} placeholder="Optional" />
          </Field>
          <div style={{ display: 'flex', gap: 10 }}>
            <Field label="Due Date">
              <input type="date" style={inputStyle} value={ncDueDate} onChange={e => setNcDueDate(e.target.value)} />
            </Field>
            <Field label="Due Time">
              <input type="time" style={inputStyle} value={ncDueTime} onChange={e => setNcDueTime(e.target.value)} />
            </Field>
          </div>
          <Field label="Priority">
            <PrioritySelect value={ncPriority} onChange={setNcPriority} />
          </Field>
        </Modal>
      )}

      {/* Edit Checklist */}
      {editChecklist && (
        <Modal title="Edit Checklist" onClose={() => setEditChecklist(null)} onSubmit={handleUpdateChecklist} submitLabel="Save" loading={saving}>
          <Field label="Name">
            <input style={inputStyle} value={editChecklist.name} onChange={e => setEditChecklist(c => c ? { ...c, name: e.target.value } : c)} autoFocus />
          </Field>
          <Field label="Description">
            <input style={inputStyle} value={editChecklist.description} onChange={e => setEditChecklist(c => c ? { ...c, description: e.target.value } : c)} />
          </Field>
          <div style={{ display: 'flex', gap: 10 }}>
            <Field label="Due Date">
              <input type="date" style={inputStyle} value={editChecklist.due_date} onChange={e => setEditChecklist(c => c ? { ...c, due_date: e.target.value } : c)} />
            </Field>
            <Field label="Due Time">
              <input type="time" style={inputStyle} value={editChecklist.due_time} onChange={e => setEditChecklist(c => c ? { ...c, due_time: e.target.value } : c)} />
            </Field>
          </div>
          <Field label="Priority">
            <PrioritySelect value={editChecklist.priority} onChange={v => setEditChecklist(c => c ? { ...c, priority: v } : c)} />
          </Field>
        </Modal>
      )}

      {/* New Item (detailed) */}
      {showNewItem && (
        <Modal title="New Item" onClose={() => setShowNewItem(null)} onSubmit={() => handleAddItem(showNewItem)} submitLabel="Add" loading={saving}>
          <Field label="Title">
            <input style={inputStyle} value={niTitle} onChange={e => setNiTitle(e.target.value)} placeholder="What needs to be done?" autoFocus onKeyDown={e => e.key === 'Enter' && handleAddItem(showNewItem)} />
          </Field>
          <Field label="Notes">
            <textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 64 }} value={niNotes} onChange={e => setNiNotes(e.target.value)} placeholder="Additional notes..." />
          </Field>
          <div style={{ display: 'flex', gap: 10 }}>
            <Field label="Due Date">
              <input type="date" style={inputStyle} value={niDueDate} onChange={e => setNiDueDate(e.target.value)} />
            </Field>
            <Field label="Due Time">
              <input type="time" style={inputStyle} value={niDueTime} onChange={e => setNiDueTime(e.target.value)} />
            </Field>
          </div>
          <Field label="Priority">
            <PrioritySelect value={niPriority} onChange={setNiPriority} />
          </Field>
        </Modal>
      )}

      {/* Edit Item */}
      {editItem && (
        <Modal title="Edit Item" onClose={() => setEditItem(null)} onSubmit={handleUpdateItem} submitLabel="Save" loading={saving}>
          <Field label="Title">
            <input style={inputStyle} value={editItem.title} onChange={e => setEditItem(i => i ? { ...i, title: e.target.value } : i)} autoFocus />
          </Field>
          <Field label="Notes">
            <textarea style={{ ...inputStyle, resize: 'vertical', minHeight: 64 }} value={editItem.notes} onChange={e => setEditItem(i => i ? { ...i, notes: e.target.value } : i)} />
          </Field>
          <div style={{ display: 'flex', gap: 10 }}>
            <Field label="Due Date">
              <input type="date" style={inputStyle} value={editItem.due_date} onChange={e => setEditItem(i => i ? { ...i, due_date: e.target.value } : i)} />
            </Field>
            <Field label="Due Time">
              <input type="time" style={inputStyle} value={editItem.due_time} onChange={e => setEditItem(i => i ? { ...i, due_time: e.target.value } : i)} />
            </Field>
          </div>
          <Field label="Priority">
            <PrioritySelect value={editItem.priority} onChange={v => setEditItem(i => i ? { ...i, priority: v } : i)} />
          </Field>
        </Modal>
      )}

      {/* Confirm Delete */}
      {confirmDelete && (
        <Modal
          title={`Delete ${confirmDelete.type === 'project' ? 'Project' : confirmDelete.type === 'checklist' ? 'Checklist' : 'Item'}?`}
          onClose={() => setConfirmDelete(null)}
          onSubmit={async () => {
            if (confirmDelete.type === 'project') await handleDeleteProject(confirmDelete.id);
            else if (confirmDelete.type === 'checklist') await handleDeleteChecklist(confirmDelete.id);
            else if (confirmDelete.type === 'item') {
              const item = Object.values(itemsByChecklist).flat().find(i => i.id === confirmDelete.id);
              if (item) await handleDeleteItem(item);
            }
          }}
          submitLabel="Delete"
          submitDanger
          loading={saving}
        >
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, margin: 0 }}>
            {confirmDelete.name && <><strong>&ldquo;{confirmDelete.name}&rdquo;</strong> will be permanently deleted. </>}
            {confirmDelete.type === 'project' && 'All checklists and items in this project will also be deleted.'}
            {confirmDelete.type === 'checklist' && 'All items in this checklist will also be deleted.'}
            {confirmDelete.type === 'item' && !confirmDelete.name && 'This action cannot be undone.'}
          </p>
        </Modal>
      )}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }
        aside::-webkit-scrollbar { width: 4px; }
        aside::-webkit-scrollbar-thumb { background: var(--border-color); border-radius: 4px; }
        .proj-item:hover .proj-menu-btn { opacity: 1 !important; }
      `}</style>
    </div>
  );
}

// ── Checklist Card ────────────────────────────────────────────────────────────

interface ChecklistCardProps {
  cl: Checklist;
  items: ChecklistItem[];
  expanded: boolean;
  loading: boolean;
  total: number;
  checked: number;
  pct: number;
  overdue: boolean;
  inlineAdd: { checklistId: string; value: string } | null;
  projectColor: string;
  onToggleExpand: () => void;
  onToggleComplete: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddItem: () => void;
  onToggleItem: (item: ChecklistItem) => void;
  onEditItem: (item: ChecklistItem) => void;
  onDeleteItem: (item: ChecklistItem) => void;
  onInlineAdd: (checklistId: string, value: string) => void;
  onInlineSubmit: (checklistId: string, title: string) => Promise<void>;
  onInlineCancel: () => void;
}

function ChecklistCard({
  cl, items, expanded, loading, total, checked, pct, overdue,
  inlineAdd, projectColor,
  onToggleExpand, onToggleComplete, onEdit, onDelete, onAddItem,
  onToggleItem, onEditItem, onDeleteItem,
  onInlineAdd, onInlineSubmit, onInlineCancel,
}: ChecklistCardProps) {
  const isInline = inlineAdd?.checklistId === cl.id;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const inlineRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (isInline) inlineRef.current?.focus(); }, [isInline]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  return (
    <div style={{
      background: 'var(--card-bg)', borderRadius: 16,
      border: `1px solid ${cl.is_completed ? 'color-mix(in srgb, #30d158 40%, transparent)' : overdue ? 'color-mix(in srgb, #ff3b30 30%, transparent)' : 'var(--border-color)'}`,
      overflow: 'visible',
      transition: 'box-shadow 0.2s',
    }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', cursor: 'pointer' }} onClick={onToggleExpand}>
        {/* Complete toggle */}
        <button
          onClick={e => { e.stopPropagation(); onToggleComplete(); }}
          style={{
            width: 22, height: 22, borderRadius: '50%', flexShrink: 0,
            border: `2px solid ${cl.is_completed ? '#30d158' : 'var(--border-color)'}`,
            background: cl.is_completed ? '#30d158' : 'transparent',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', transition: 'all 0.2s',
          }}
        >
          {cl.is_completed && <Check size={13} color="#fff" strokeWidth={3} />}
        </button>

        {/* Expand arrow */}
        <span style={{ color: 'var(--text-tertiary)', transition: 'transform 0.2s', transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)', display: 'flex' }}>
          <ChevronRight size={15} />
        </span>

        {/* Title & meta */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{
              fontSize: 15, fontWeight: 600,
              color: cl.is_completed ? 'var(--text-tertiary)' : 'var(--text-primary)',
              textDecoration: cl.is_completed ? 'line-through' : 'none',
            }}>
              {cl.name}
            </span>
            <PriorityDot priority={cl.priority} />
          </div>
          {cl.description && (
            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {cl.description}
            </p>
          )}
        </div>

        {/* Due date */}
        {cl.due_date && (
          <span style={{
            fontSize: 12, padding: '3px 8px', borderRadius: 100,
            background: overdue ? 'color-mix(in srgb, #ff3b30 15%, transparent)' : 'var(--sidebar-hover)',
            color: overdue ? '#ff3b30' : 'var(--text-secondary)',
            display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0,
          }}>
            <Clock size={11} />
            {formatDateTime(cl.due_date, cl.due_time)}
            {overdue && !cl.is_completed && <AlertCircle size={11} />}
          </span>
        )}

        {/* Progress */}
        {total > 0 && (
          <span style={{ fontSize: 12, color: pct === 100 ? '#30d158' : 'var(--text-secondary)', fontWeight: 600, flexShrink: 0 }}>
            {checked}/{total}
          </span>
        )}

        {/* Menu */}
        <div ref={menuRef} style={{ position: 'relative' }}>
          <button
            onClick={e => { e.stopPropagation(); setMenuOpen(o => !o); }}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: '2px 4px', borderRadius: 6 }}
          >
            <MoreHorizontal size={16} />
          </button>
          {menuOpen && (
            <div style={{
              position: 'absolute', right: 0, top: 28, zIndex: 100,
              background: 'var(--card-bg)', border: '1px solid var(--border-color)',
              borderRadius: 12, boxShadow: '0 8px 32px var(--shadow-color)',
              padding: '4px', minWidth: 140,
            }}>
              {[
                { icon: <Edit2 size={13} />, label: 'Edit', action: () => { onEdit(); setMenuOpen(false); } },
                { icon: <Plus size={13} />, label: 'Add Item', action: () => { onAddItem(); setMenuOpen(false); } },
                { icon: <CheckCircle2 size={13} />, label: cl.is_completed ? 'Mark Active' : 'Mark Done', action: () => { onToggleComplete(); setMenuOpen(false); } },
                { icon: <Trash2 size={13} />, label: 'Delete', action: () => { onDelete(); setMenuOpen(false); }, danger: true },
              ].map(item => (
                <button
                  key={item.label}
                  onClick={item.action}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 12px', border: 'none', background: 'transparent',
                    cursor: 'pointer', fontSize: 13, borderRadius: 8,
                    color: (item as { danger?: boolean }).danger ? '#ff3b30' : 'var(--text-primary)',
                    textAlign: 'left',
                  }}
                >
                  {item.icon} {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div style={{ height: 3, background: 'var(--sidebar-hover)', margin: '0 16px' }}>
          <div style={{
            height: '100%', width: `${pct}%`,
            background: progressColor(pct),
            borderRadius: 2, transition: 'width 0.4s ease',
          }} />
        </div>
      )}

      {/* Expanded items */}
      {expanded && (
        <div style={{ padding: '8px 12px 12px' }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-tertiary)' }}>
              <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
            </div>
          ) : (
            <>
              {items.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onToggle={() => onToggleItem(item)}
                  onEdit={() => onEditItem(item)}
                  onDelete={() => onDeleteItem(item)}
                />
              ))}

              {/* Inline add row */}
              {isInline ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 10, background: 'var(--sidebar-hover)' }}>
                  <Circle size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                  <input
                    ref={inlineRef}
                    style={{ flex: 1, background: 'none', border: 'none', outline: 'none', fontSize: 14, color: 'var(--text-primary)' }}
                    placeholder="New item..."
                    value={inlineAdd?.value ?? ''}
                    onChange={e => onInlineAdd(cl.id, e.target.value)}
                    onKeyDown={async e => {
                      if (e.key === 'Enter' && inlineAdd?.value?.trim()) {
                        await onInlineSubmit(cl.id, inlineAdd.value);
                      }
                      if (e.key === 'Escape') onInlineCancel();
                    }}
                  />
                  <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>↵ add · Esc cancel</span>
                </div>
              ) : (
                <button
                  onClick={() => onInlineAdd(cl.id, '')}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', width: '100%',
                    border: 'none', background: 'transparent', cursor: 'pointer',
                    color: 'var(--text-tertiary)', fontSize: 13, borderRadius: 10,
                    transition: 'background 0.12s',
                  }}
                >
                  <Plus size={14} /> Add item
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── Item Row ──────────────────────────────────────────────────────────────────

function ItemRow({ item, onToggle, onEdit, onDelete }: {
  item: ChecklistItem;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [hover, setHover] = useState(false);
  const overdue = !item.is_checked && isOverdue(item.due_date, item.due_time);

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 10, padding: '7px 8px', borderRadius: 10,
        background: hover ? 'var(--sidebar-hover)' : 'transparent', transition: 'background 0.12s',
      }}
    >
      {/* Checkbox */}
      <button
        onClick={onToggle}
        style={{
          width: 18, height: 18, borderRadius: 5, flexShrink: 0, marginTop: 2,
          border: `2px solid ${item.is_checked ? '#30d158' : PRIORITY_COLOR[item.priority]}`,
          background: item.is_checked ? '#30d158' : 'transparent',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', transition: 'all 0.15s',
        }}
      >
        {item.is_checked && <Check size={11} color="#fff" strokeWidth={3} />}
      </button>

      {/* Content */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{
            fontSize: 14,
            color: item.is_checked ? 'var(--text-tertiary)' : 'var(--text-primary)',
            textDecoration: item.is_checked ? 'line-through' : 'none',
          }}>
            {item.title}
          </span>
          {item.priority !== 'normal' && <PriorityDot priority={item.priority} />}
        </div>
        {item.notes && (
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>{item.notes}</p>
        )}
        {item.due_date && (
          <span style={{ fontSize: 11, color: overdue ? '#ff3b30' : 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: 3, marginTop: 3 }}>
            <Clock size={10} />{formatDateTime(item.due_date, item.due_time)}
            {overdue && <AlertCircle size={10} />}
          </span>
        )}
        {item.is_checked && item.completed_at && (
          <span style={{ fontSize: 11, color: '#30d158', display: 'flex', alignItems: 'center', gap: 3, marginTop: 2 }}>
            <Check size={10} /> Done {new Date(item.completed_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {/* Actions */}
      {hover && (
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button onClick={onEdit} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 3, borderRadius: 6 }}>
            <Edit2 size={13} />
          </button>
          <button onClick={onDelete} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ff3b30', padding: 3, borderRadius: 6 }}>
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

// ── Priority Select ───────────────────────────────────────────────────────────

function PrioritySelect({ value, onChange }: { value: Priority; onChange: (v: Priority) => void }) {
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {(['high', 'normal', 'low'] as Priority[]).map(p => (
        <button
          key={p}
          onClick={() => onChange(p)}
          style={{
            flex: 1, padding: '7px', borderRadius: 9, border: `1.5px solid ${value === p ? PRIORITY_COLOR[p] : 'var(--border-color)'}`,
            background: value === p ? `color-mix(in srgb, ${PRIORITY_COLOR[p]} 15%, transparent)` : 'transparent',
            color: value === p ? PRIORITY_COLOR[p] : 'var(--text-secondary)',
            cursor: 'pointer', fontSize: 13, fontWeight: value === p ? 600 : 400,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
            transition: 'all 0.15s',
          }}
        >
          <Flag size={12} />
          {PRIORITY_LABEL[p]}
        </button>
      ))}
    </div>
  );
}

// ── AI Chat Panel ─────────────────────────────────────────────────────────────

function AiChatPanel({ messages, input, streaming, scrollRef, onInput, onSend, onClose }: {
  messages: AiMessage[];
  input: string;
  streaming: boolean;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onInput: (v: string) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  return (
    <div style={{
      width: 340, flexShrink: 0, borderLeft: '1px solid var(--border-color)',
      display: 'flex', flexDirection: 'column', background: 'var(--card-bg)',
    }}>
      {/* AI header */}
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ width: 28, height: 28, borderRadius: 9, background: 'color-mix(in srgb, #30d158 20%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Bot size={16} style={{ color: '#30d158' }} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Checklist AI</div>
          <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>Your productivity assistant</div>
        </div>
        <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 4, borderRadius: 8 }}>
          <X size={16} />
        </button>
      </div>

      {/* Messages */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {messages.length === 0 && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-tertiary)', fontSize: 13 }}>
            <Bot size={32} style={{ margin: '0 auto 10px', opacity: 0.3 }} />
            <p style={{ margin: 0, fontWeight: 500 }}>Checklist Assistant</p>
            <p style={{ margin: '4px 0 0', fontSize: 12 }}>Ask me to create projects,<br/>checklists, or manage items.</p>
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                'Create a "Work" project with morning routine checklist',
                'Add 5 items to my daily workout checklist',
                'Mark all items in my shopping list as done',
              ].map(ex => (
                <button key={ex} onClick={() => onInput(ex)} style={{
                  background: 'var(--sidebar-hover)', border: '1px solid var(--border-color)',
                  borderRadius: 10, padding: '7px 10px', cursor: 'pointer',
                  fontSize: 12, color: 'var(--text-secondary)', textAlign: 'left',
                }}>
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} style={{
            display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start',
          }}>
            <div style={{
              maxWidth: '85%', padding: '9px 12px', borderRadius: 14,
              background: m.role === 'user' ? 'var(--primary)' : 'var(--sidebar-hover)',
              color: m.role === 'user' ? '#fff' : 'var(--text-primary)',
              fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}>
              {m.content}
              {i === messages.length - 1 && streaming && m.role === 'assistant' && (
                <span style={{ display: 'inline-block', width: 6, height: 14, background: 'var(--primary)', borderRadius: 2, marginLeft: 4, animation: 'blink 1s step-end infinite', verticalAlign: 'middle' }} />
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Input */}
      <div style={{ padding: '10px 14px', borderTop: '1px solid var(--border-color)', display: 'flex', gap: 8 }}>
        <input
          style={{ flex: 1, padding: '9px 12px', borderRadius: 12, border: '1px solid var(--border-color)', background: 'var(--sidebar-hover)', color: 'var(--text-primary)', fontSize: 13, outline: 'none' }}
          placeholder="Ask AI..."
          value={input}
          onChange={e => onInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); } }}
          disabled={streaming}
        />
        <button
          onClick={onSend}
          disabled={streaming || !input.trim()}
          style={{ width: 38, height: 38, borderRadius: 12, border: 'none', background: 'var(--primary)', color: '#fff', cursor: streaming || !input.trim() ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: streaming || !input.trim() ? 0.5 : 1 }}
        >
          {streaming ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={16} />}
        </button>
      </div>
    </div>
  );
}

// ── Empty Checklists ──────────────────────────────────────────────────────────

function EmptyChecklists({ filterTab, searchQ, projectColor, onCreateChecklist, onClearFilter }: {
  filterTab: FilterTab;
  searchQ: string;
  projectColor: string;
  onCreateChecklist: () => void;
  onClearFilter: () => void;
}) {
  if (searchQ) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--text-tertiary)' }}>
        <Search size={40} style={{ margin: '0 auto 16px', opacity: 0.25 }} />
        <p style={{ fontSize: 15, fontWeight: 500, margin: '0 0 8px', color: 'var(--text-secondary)' }}>No results for &ldquo;{searchQ}&rdquo;</p>
        <button onClick={onClearFilter} style={{ padding: '8px 18px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 13 }}>
          Clear search
        </button>
      </div>
    );
  }
  if (filterTab === 'completed') {
    return (
      <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--text-tertiary)' }}>
        <CheckCircle2 size={40} style={{ margin: '0 auto 16px', opacity: 0.25 }} />
        <p style={{ fontSize: 15, fontWeight: 500, margin: '0 0 8px', color: 'var(--text-secondary)' }}>No completed checklists yet</p>
        <p style={{ fontSize: 13, margin: 0 }}>Complete a checklist to see it here.</p>
      </div>
    );
  }
  if (filterTab === 'active') {
    return (
      <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--text-tertiary)' }}>
        <ListChecks size={40} style={{ margin: '0 auto 16px', opacity: 0.25 }} />
        <p style={{ fontSize: 15, fontWeight: 500, margin: '0 0 8px', color: 'var(--text-secondary)' }}>All checklists are completed! 🎉</p>
        <button onClick={onCreateChecklist} style={{ padding: '8px 18px', borderRadius: 10, border: 'none', background: projectColor, color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
          + New Checklist
        </button>
      </div>
    );
  }
  return (
    <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--text-tertiary)' }}>
      <FolderOpen size={48} style={{ margin: '0 auto 16px', opacity: 0.25 }} />
      <p style={{ fontSize: 16, fontWeight: 500, margin: '0 0 8px', color: 'var(--text-secondary)' }}>No checklists yet</p>
      <p style={{ fontSize: 14, margin: '0 0 20px' }}>Create your first checklist in this project</p>
      <button onClick={onCreateChecklist} style={{ padding: '10px 20px', borderRadius: 12, border: 'none', background: projectColor, color: '#fff', cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
        + New Checklist
      </button>
    </div>
  );
}

// ── Empty State ───────────────────────────────────────────────────────────────

function EmptyState({ onCreateProject }: { onCreateProject: () => void }) {
  return (
    <div style={{ textAlign: 'center', padding: '80px 24px', maxWidth: 400, margin: '0 auto' }}>
      <div style={{
        width: 80, height: 80, borderRadius: 24, margin: '0 auto 24px',
        background: 'color-mix(in srgb, #30d158 15%, transparent)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <ListChecks size={40} style={{ color: '#30d158' }} />
      </div>
      <h2 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 10px', color: 'var(--text-primary)' }}>Welcome to Checklists</h2>
      <p style={{ fontSize: 15, color: 'var(--text-secondary)', margin: '0 0 28px', lineHeight: 1.6 }}>
        Organize your tasks into projects and checklists. Quick, simple, and effective.
      </p>
      <button
        onClick={onCreateProject}
        style={{
          padding: '12px 28px', borderRadius: 14, border: 'none',
          background: '#30d158', color: '#fff', cursor: 'pointer',
          fontSize: 15, fontWeight: 600,
        }}
      >
        + Create First Project
      </button>
    </div>
  );
}
