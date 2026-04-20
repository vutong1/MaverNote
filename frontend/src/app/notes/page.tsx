'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FilePlus,
  MoreHorizontal,
  Search,
  Star,
  StarOff,
  Trash2,
  Plus,
  FileText,
  X,
  Menu,
  Image as ImageIcon,
} from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Note } from '@/types';
import RichTextEditor from '@/components/RichTextEditor';

// ── Simple toast ──────────────────────────────────────────────────────────────
function Toast({ msg, onDone }: { msg: string; onDone: () => void }) {
  // Store callback in ref so the timer is started exactly once on mount and
  // never restarts when the parent re-renders (e.g. while the user is typing).
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => onDoneRef.current(), 3000);
    return () => clearTimeout(t);
  }, []); // intentionally empty — fire once
  return (
    <div className="fixed bottom-6 left-1/2 z-[200] px-4 py-2.5 rounded-xl shadow-xl text-sm font-medium text-white pointer-events-none"
      style={{ transform: 'translateX(-50%)', background: 'rgba(20,20,20,0.92)', backdropFilter: 'blur(8px)' }}>
      {msg}
    </div>
  );
}

// ── Emoji picker ──────────────────────────────────────────────────────────────
const EMOJI_LIST = [
  '📝','📖','📚','📄','🗒️','🗓️','📋','🗂️','🗃️','🗄️',
  '💡','🌟','⭐','🎯','🔥','💎','✨','🚀','🏆','🎪',
  '🌈','🌸','🌺','🌻','🌙','☀️','⚡','🎵','🎨','🎭',
  '🏠','🏢','🌍','🗺️','🔑','🔒','🔓','⚙️','🛠️','🔧',
  '📊','📈','📉','💰','💳','🎁','🎀','🎉','🎊','🎈',
  '❤️','💙','💚','💛','💜','🖤','🤍','❄️','🌊','🍀',
];

function EmojiPicker({ onSelect, onClose }: { onSelect: (e: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  return (
    <div ref={ref}
      className="absolute z-50 top-full mt-1 p-2 rounded-xl shadow-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)]"
      style={{ width: 230 }}>
      <div className="grid grid-cols-8 gap-0.5">
        {EMOJI_LIST.map(e => (
          <button key={e} onClick={() => { onSelect(e); onClose(); }}
            className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ width: 26, height: 26, fontSize: 16 }}>
            {e}
          </button>
        ))}
      </div>
      <button onClick={() => { onSelect(''); onClose(); }}
        className="mt-2 w-full text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors py-1 rounded-lg hover:bg-[var(--sidebar-hover)]">
        Remove icon
      </button>
    </div>
  );
}

// ── Tree builder ──────────────────────────────────────────────────────────────
type NoteNode = Note & { children: NoteNode[] };

function buildTree(notes: Note[]): NoteNode[] {
  const map = new Map<string, NoteNode>();
  for (const n of notes) map.set(n.id, { ...n, children: [] });
  const roots: NoteNode[] = [];
  for (const n of notes) {
    const node = map.get(n.id)!;
    if (n.parent_id && map.has(n.parent_id)) {
      map.get(n.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

// ── Tree item ─────────────────────────────────────────────────────────────────
interface TreeItemProps {
  node: NoteNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreateChild: (parentId: string) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, current: number) => void;
  isMobile: boolean;
}

function NoteTreeItem({
  node, depth, selectedId, onSelect, onCreateChild, onDelete, onToggleFavorite, isMobile,
}: TreeItemProps) {
  const [expanded, setExpanded] = useState(true);
  const [showMenu, setShowMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isSelected = selectedId === node.id;

  useEffect(() => {
    if (!showMenu) return;
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showMenu]);

  return (
    <div>
      <div
        className={`group flex items-center gap-0.5 rounded-lg cursor-pointer select-none transition-colors pr-1
          ${isSelected ? 'bg-[var(--sidebar-hover)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
        style={{ paddingLeft: 4 + depth * 16 }}
        onClick={() => onSelect(node.id)}
      >
        {/* Expand chevron */}
        <button
          onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
          className="flex items-center justify-center flex-shrink-0 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
          style={{ width: 18, height: 28, opacity: node.children.length > 0 ? 1 : 0, pointerEvents: node.children.length > 0 ? 'auto' : 'none' }}>
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>

        {/* Icon + title */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0 py-1">
          {node.icon
            ? <span style={{ fontSize: 14, lineHeight: 1, flexShrink: 0 }}>{node.icon}</span>
            : <FileText size={14} className="text-[var(--text-tertiary)] flex-shrink-0" />}
          <span className={`text-sm truncate flex-1 ${isSelected ? 'font-medium' : ''}`}
            style={{ color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
            {node.title || 'Untitled'}
          </span>
          {node.is_favorite === 1 && (
            <Star size={11} className="text-yellow-400 flex-shrink-0 mr-0.5" />
          )}
        </div>

        {/* Actions — always on mobile, hover on desktop */}
        <div className={`items-center gap-0 flex-shrink-0 relative ${isMobile ? 'flex' : 'hidden group-hover:flex'}`}>
          <button
            onClick={e => { e.stopPropagation(); onCreateChild(node.id); }}
            className="flex items-center justify-center rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
            style={{ width: 22, height: 22 }} title="New sub-page">
            <Plus size={12} />
          </button>
          <button
            onClick={e => { e.stopPropagation(); setShowMenu(v => !v); }}
            className="flex items-center justify-center rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
            style={{ width: 22, height: 22 }} title="More options">
            <MoreHorizontal size={12} />
          </button>

          {showMenu && (
            <div ref={menuRef}
              className="absolute right-0 top-full mt-1 z-50 rounded-xl shadow-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] py-1"
              style={{ minWidth: 172 }}>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onToggleFavorite(node.id, node.is_favorite); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] transition-colors">
                {node.is_favorite === 1 ? <StarOff size={14} /> : <Star size={14} />}
                {node.is_favorite === 1 ? 'Remove from favorites' : 'Add to favorites'}
              </button>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onCreateChild(node.id); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] transition-colors">
                <FilePlus size={14} />
                New sub-page
              </button>
              <div className="my-1 border-t border-[var(--border-color)]" />
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onDelete(node.id); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-red-500 hover:bg-[color-mix(in_srgb,#ff3b30_8%,transparent)] transition-colors">
                <Trash2 size={14} />
                Delete page
              </button>
            </div>
          )}
        </div>
      </div>

      {expanded && node.children.length > 0 && (
        <div>
          {node.children.map(child => (
            <NoteTreeItem key={child.id} node={child} depth={depth + 1}
              selectedId={selectedId} onSelect={onSelect}
              onCreateChild={onCreateChild} onDelete={onDelete}
              onToggleFavorite={onToggleFavorite} isMobile={isMobile} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
function NotesPage() {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';

  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentNote, setCurrentNote] = useState<Note | null>(null);
  // Controlled textarea instead of contentEditable — eliminates flash on note switch
  const [titleValue, setTitleValue] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Per-note save timers — prevents data loss when switching notes quickly
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const titleAreaRef = useRef<HTMLTextAreaElement>(null);

  const showToast = useCallback((msg: string) => setToast(msg), []);

  // Responsive: detect mobile, init sidebar state
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const update = () => {
      const mobile = mq.matches;
      setIsMobile(mobile);
      if (mobile) setSidebarOpen(false);
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Auto-resize title textarea
  useEffect(() => {
    const el = titleAreaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [titleValue]);

  // Reload notes on workspace change; reset all local state
  useEffect(() => {
    if (!workspaceId) {
      setNotes([]);
      setLoading(false);
      setSelectedId(null);
      setCurrentNote(null);
      return;
    }
    setLoading(true);
    setNotes([]);
    setSelectedId(null);
    setCurrentNote(null);
    setTitleValue('');
    api.notes.list(workspaceId)
      .then(data => setNotes(data))
      .catch(() => showToast('Failed to load notes'))
      .finally(() => setLoading(false));
  }, [workspaceId, showToast]);

  // Load note content when selection changes
  useEffect(() => {
    if (!selectedId) {
      setCurrentNote(null);
      setTitleValue('');
      return;
    }
    api.notes.get(selectedId)
      .then(n => {
        setCurrentNote(n);
        setTitleValue(n.title);
      })
      .catch(() => {
        setCurrentNote(null);
        setTitleValue('');
        showToast('Failed to load page');
      });
  }, [selectedId, showToast]);

  // Per-note debounced save — each note id gets its own timer slot
  const scheduleSave = useCallback((id: string, updates: Partial<Note>) => {
    const existing = saveTimers.current.get(id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
      saveTimers.current.delete(id);
      setSaving(true);
      try {
        const updated = await api.notes.update(id, updates);
        setNotes(prev => prev.map(n => n.id === id ? { ...n, ...updated } : n));
      } catch {
        showToast('Failed to save — check connection');
      } finally {
        setSaving(false);
      }
    }, 800);
    saveTimers.current.set(id, timer);
  }, [showToast]);

  const handleContentUpdate = useCallback((html: string) => {
    if (!currentNote) return;
    scheduleSave(currentNote.id, { content: html });
  }, [currentNote, scheduleSave]);

  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    // Prevent newlines — title is single-line
    const val = e.target.value.replace(/\n/g, '');
    setTitleValue(val);
    if (!currentNote) return;
    const title = val.trim() || 'Untitled';
    setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, title } : n));
    scheduleSave(currentNote.id, { title });
  }, [currentNote, scheduleSave]);

  const handleSelectNote = useCallback((id: string) => {
    setSelectedId(id);
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  const handleCreateNote = useCallback(async (parentId?: string) => {
    if (!workspaceId) return;
    const siblingsCount = notes.filter(n => (n.parent_id ?? null) === (parentId ?? null)).length;
    try {
      const note = await api.notes.create({
        workspace_id: workspaceId,
        parent_id: parentId || null,
        sort_order: siblingsCount,
      });
      setNotes(prev => [...prev, note]);
      setSelectedId(note.id);
      if (isMobile) setSidebarOpen(false);
    } catch {
      showToast('Failed to create page');
    }
  }, [workspaceId, notes, isMobile, showToast]);

  const handleDeleteNote = useCallback(async (id: string) => {
    if (!confirm('Delete this page and all sub-pages? This cannot be undone.')) return;
    try {
      await api.notes.delete(id);
      // Collect all frontend-visible descendants (DB cascade handles actual deletion)
      const toRemove = new Set<string>();
      const collect = (nid: string) => {
        toRemove.add(nid);
        notes.filter(n => n.parent_id === nid).forEach(n => collect(n.id));
      };
      collect(id);
      setNotes(prev => prev.filter(n => !toRemove.has(n.id)));
      if (selectedId && toRemove.has(selectedId)) {
        setSelectedId(null);
        setCurrentNote(null);
        setTitleValue('');
      }
    } catch {
      showToast('Failed to delete page');
    }
  }, [notes, selectedId, showToast]);

  const handleToggleFavorite = useCallback(async (id: string, current: number) => {
    const newVal = current === 1 ? 0 : 1;
    try {
      const updated = await api.notes.update(id, { is_favorite: newVal });
      setNotes(prev => prev.map(n => n.id === id ? { ...n, ...updated } : n));
      if (currentNote?.id === id) setCurrentNote(prev => prev ? { ...prev, is_favorite: newVal } : null);
    } catch {
      showToast('Failed to update favorites');
    }
  }, [currentNote, showToast]);

  const handleEmojiSelect = useCallback(async (emoji: string) => {
    if (!currentNote) return;
    setCurrentNote(prev => prev ? { ...prev, icon: emoji } : null);
    setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, icon: emoji } : n));
    try {
      await api.notes.update(currentNote.id, { icon: emoji });
    } catch {
      showToast('Failed to update icon');
    }
  }, [currentNote, showToast]);

  const handleAddCover = useCallback(async () => {
    if (!currentNote) return;
    const url = prompt('Paste a cover image URL (https://…):');
    if (!url) return;
    const trimmed = url.trim();
    if (!trimmed.match(/^https:\/\//i)) {
      showToast('Only https:// URLs are allowed');
      return;
    }
    try {
      const updated = await api.notes.update(currentNote.id, { cover_url: trimmed });
      setCurrentNote(prev => prev ? { ...prev, ...updated } : null);
      setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, cover_url: trimmed } : n));
    } catch {
      showToast('Failed to set cover image');
    }
  }, [currentNote, showToast]);

  const handleRemoveCover = useCallback(async () => {
    if (!currentNote) return;
    try {
      const updated = await api.notes.update(currentNote.id, { cover_url: '' });
      setCurrentNote(prev => prev ? { ...prev, ...updated } : null);
      setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, cover_url: '' } : n));
    } catch {
      showToast('Failed to remove cover');
    }
  }, [currentNote, showToast]);

  // Derived
  const filteredNotes = search.trim()
    ? notes.filter(n => n.title.toLowerCase().includes(search.toLowerCase()))
    : null;
  const tree = buildTree(filteredNotes ?? notes);
  const favorites = notes.filter(n => n.is_favorite === 1);

  const buildBreadcrumbs = (noteId: string): Note[] => {
    const crumbs: Note[] = [];
    let cur: Note | undefined = notes.find(n => n.id === noteId);
    while (cur) {
      crumbs.unshift(cur);
      cur = cur.parent_id ? notes.find(n => n.id === cur!.parent_id) : undefined;
    }
    return crumbs;
  };
  const breadcrumbs = currentNote ? buildBreadcrumbs(currentNote.id) : [];

  // Guard: no workspace selected
  if (!workspaceId) {
    return (
      <div className="flex items-center justify-center" style={{ height: '100dvh', background: 'var(--background)' }}>
        <div className="text-center">
          <BookOpen size={40} className="mx-auto mb-3 opacity-20" style={{ color: 'var(--text-tertiary)' }} />
          <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>Select a workspace first</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex overflow-hidden" style={{ height: '100dvh', background: 'var(--background)' }}>
      {toast && <Toast msg={toast} onDone={() => setToast(null)} />}

      {/* Mobile overlay backdrop */}
      {isMobile && sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30"
          style={{ backdropFilter: 'blur(2px)' }}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* ── Sidebar ───────────────────────────────────────────────────────── */}
      <aside
        className={`flex-shrink-0 flex flex-col border-r border-[var(--border-color)] overflow-hidden
          ${isMobile ? 'fixed left-0 top-0 bottom-0 z-40 shadow-2xl' : 'relative'}`}
        style={{
          // Mobile: slide in/out with transform (width stays 264 to avoid layout jumps)
          // Desktop: collapse width to 0 so the flex layout reflows correctly
          width: isMobile ? 264 : (sidebarOpen ? 264 : 0),
          background: 'var(--sidebar)',
          transform: isMobile ? (sidebarOpen ? 'translateX(0)' : 'translateX(-100%)') : 'none',
          transition: isMobile ? 'transform 0.2s ease-out' : 'width 0.2s ease-out',
        }}
      >
        {/* Header */}
        <div className="flex items-center gap-2 px-3 pt-4 pb-2 flex-shrink-0">
          <BookOpen size={16} style={{ color: 'var(--text-tertiary)' }} />
          <span className="text-sm font-semibold flex-1" style={{ color: 'var(--text-primary)' }}>Notes</span>
          <button
            onClick={() => handleCreateNote()}
            className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ width: 28, height: 28, color: 'var(--text-tertiary)' }}
            title="New page">
            <FilePlus size={15} />
          </button>
          {isMobile && (
            <button
              onClick={() => setSidebarOpen(false)}
              className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ width: 28, height: 28, color: 'var(--text-tertiary)' }}>
              <X size={15} />
            </button>
          )}
        </div>

        {/* Search */}
        <div className="px-3 pb-2 flex-shrink-0">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)]"
            style={{ background: 'color-mix(in srgb, var(--text-primary) 5%, transparent)' }}>
            <Search size={13} className="flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search pages..."
              className="flex-1 bg-transparent text-sm outline-none min-w-0"
              style={{ color: 'var(--text-primary)' }}
            />
            {search && (
              <button onClick={() => setSearch('')}>
                <X size={12} style={{ color: 'var(--text-tertiary)' }} />
              </button>
            )}
          </div>
        </div>

        {/* Tree list */}
        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <div className="w-5 h-5 rounded-full border-2 animate-spin"
                style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
            </div>
          ) : (
            <>
              {/* Favorites section */}
              {favorites.length > 0 && !search && (
                <div className="mb-3">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--text-tertiary)' }}>
                    <Star size={11} />
                    Favorites
                  </div>
                  {favorites.map(n => (
                    <button key={n.id} onClick={() => handleSelectNote(n.id)}
                      className={`flex items-center gap-1.5 w-full rounded-lg px-2 py-1.5 text-sm transition-colors text-left
                        ${selectedId === n.id ? 'bg-[var(--sidebar-hover)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                      style={{ color: selectedId === n.id ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                      {n.icon
                        ? <span style={{ fontSize: 14, flexShrink: 0 }}>{n.icon}</span>
                        : <FileText size={14} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />}
                      <span className="truncate flex-1">{n.title || 'Untitled'}</span>
                    </button>
                  ))}
                  <div className="mt-2 mb-1 border-t border-[var(--border-color)]" />
                </div>
              )}

              {/* Pages */}
              <div className="px-2 py-1 mb-0.5">
                <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>
                  Pages
                </span>
              </div>

              {tree.length === 0 ? (
                <div className="text-center py-8 px-3">
                  <FileText size={22} className="mx-auto mb-2 opacity-25"
                    style={{ color: 'var(--text-tertiary)' }} />
                  <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    {search ? 'No pages found' : 'No pages yet'}
                  </p>
                  {!search && (
                    <button onClick={() => handleCreateNote()}
                      className="mt-2 text-xs hover:underline"
                      style={{ color: 'var(--primary)' }}>
                      Create first page
                    </button>
                  )}
                </div>
              ) : (
                tree.map(node => (
                  <NoteTreeItem
                    key={node.id} node={node} depth={0}
                    selectedId={selectedId}
                    onSelect={handleSelectNote}
                    onCreateChild={handleCreateNote}
                    onDelete={handleDeleteNote}
                    onToggleFavorite={handleToggleFavorite}
                    isMobile={isMobile}
                  />
                ))
              )}
            </>
          )}
        </div>
      </aside>

      {/* ── Editor area ───────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">

        {/* Top bar */}
        <div className="flex items-center justify-between px-3 sm:px-4 pt-3 pb-2 flex-shrink-0 border-b border-[var(--border-color)]"
          style={{ minHeight: 52 }}>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {/* Sidebar toggle — always visible */}
            <button
              onClick={() => setSidebarOpen(v => !v)}
              className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)] flex-shrink-0"
              style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
              title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}>
              <Menu size={17} />
            </button>

            {/* Breadcrumbs */}
            {breadcrumbs.length > 0 && (
              <div className="flex items-center gap-1 text-sm min-w-0 overflow-x-auto"
                style={{ color: 'var(--text-tertiary)', scrollbarWidth: 'none' }}>
                {breadcrumbs.map((crumb, i) => (
                  <span key={crumb.id} className="flex items-center gap-1 flex-shrink-0">
                    {i > 0 && <span className="opacity-40">/</span>}
                    <button
                      onClick={() => handleSelectNote(crumb.id)}
                      className="hover:underline transition-colors truncate"
                      style={{
                        maxWidth: 140,
                        color: i === breadcrumbs.length - 1 ? 'var(--text-primary)' : 'var(--text-secondary)',
                        fontWeight: i === breadcrumbs.length - 1 ? 600 : 400,
                      }}>
                      {crumb.icon && <span className="mr-0.5">{crumb.icon}</span>}
                      {crumb.title || 'Untitled'}
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Right actions */}
          {currentNote && (
            <div className="flex items-center gap-0.5 flex-shrink-0 ml-2">
              {saving && (
                <span className="text-xs mr-1 hidden sm:block" style={{ color: 'var(--text-tertiary)' }}>
                  Saving…
                </span>
              )}
              {!currentNote.cover_url && (
                <button
                  onClick={handleAddCover}
                  className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
                  title="Add cover image">
                  <ImageIcon size={16} />
                </button>
              )}
              <button
                onClick={() => handleToggleFavorite(currentNote.id, currentNote.is_favorite)}
                className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
                title={currentNote.is_favorite === 1 ? 'Remove from favorites' : 'Add to favorites'}>
                {currentNote.is_favorite === 1
                  ? <Star size={16} className="text-yellow-400" />
                  : <Star size={16} />}
              </button>
              <button
                onClick={() => handleDeleteNote(currentNote.id)}
                className="flex items-center justify-center rounded-lg transition-colors"
                style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
                onMouseEnter={e => (e.currentTarget.style.color = '#ef4444')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-tertiary)')}
                title="Delete page">
                <Trash2 size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        {!currentNote ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 px-4">
            <BookOpen size={48} strokeWidth={1} style={{ opacity: 0.15, color: 'var(--text-tertiary)' }} />
            <div className="text-center">
              <p className="text-base font-medium" style={{ color: 'var(--text-secondary)' }}>
                Select a page to start writing
              </p>
              <p className="text-sm mt-1" style={{ color: 'var(--text-tertiary)', opacity: 0.7 }}>
                {loading ? 'Loading pages…' : 'Or create a new one below'}
              </p>
            </div>
            {!loading && (
              <button
                onClick={() => handleCreateNote()}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-opacity hover:opacity-80"
                style={{ background: 'var(--primary)', color: '#fff' }}>
                <Plus size={16} />
                New page
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Cover image */}
            {currentNote.cover_url && (
              <div className="flex-shrink-0 relative group/cover" style={{ height: 180 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={currentNote.cover_url} alt="" className="w-full h-full object-cover" />
                <button
                  onClick={handleRemoveCover}
                  className="absolute top-2 right-2 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-black/40 text-white hover:bg-black/60 transition-colors backdrop-blur-sm opacity-0 group-hover/cover:opacity-100 focus:opacity-100">
                  <X size={11} /> Remove cover
                </button>
              </div>
            )}

            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto">
              {/* RightDock is 60px wide on desktop — pad right so content isn't hidden behind it */}
              <div className="mx-auto py-8" style={{ maxWidth: 720, padding: '32px 24px 100px', paddingRight: 'max(24px, env(safe-area-inset-right))' }}>

                {/* Emoji icon */}
                <div className="relative inline-block mb-2">
                  <button
                    onClick={() => setShowEmojiPicker(v => !v)}
                    className="rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors p-1 leading-none"
                    style={{ fontSize: 44 }}
                    title="Change page icon">
                    {currentNote.icon || <span style={{ fontSize: 36, opacity: 0.2 }}>📄</span>}
                  </button>
                  {showEmojiPicker && (
                    <EmojiPicker
                      onSelect={handleEmojiSelect}
                      onClose={() => setShowEmojiPicker(false)}
                    />
                  )}
                </div>

                {/* Add cover shortcut */}
                {!currentNote.cover_url && (
                  <div className="mb-1">
                    <button
                      onClick={handleAddCover}
                      className="flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                      style={{ color: 'var(--text-tertiary)' }}>
                      <ImageIcon size={12} />
                      Add cover
                    </button>
                  </div>
                )}

                {/* Title — controlled textarea, no flash */}
                <textarea
                  ref={titleAreaRef}
                  value={titleValue}
                  onChange={handleTitleChange}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                  placeholder="Untitled"
                  rows={1}
                  className="w-full bg-transparent outline-none font-bold leading-tight break-words resize-none overflow-hidden"
                  style={{
                    fontSize: 'clamp(26px, 5vw, 40px)',
                    color: 'var(--text-primary)',
                    marginBottom: 8,
                    // placeholder color via CSS variable via inline approach
                  }}
                />

                {/* Separator */}
                <div className="border-t border-[var(--border-color)] mb-6" style={{ opacity: 0.2 }} />

                {/* Rich text editor */}
                <RichTextEditor
                  key={currentNote.id}
                  content={currentNote.content}
                  onUpdate={handleContentUpdate}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function NotesPageWithGuard() {
  return (
    <AuthGuard>
      <NotesPage />
    </AuthGuard>
  );
}
