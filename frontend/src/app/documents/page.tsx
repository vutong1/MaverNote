'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import AuthGuard from '@/components/AuthGuard';
import { api } from '@/lib/api';

import { useEntityChangeListener } from '@/lib/use-entity-change';
import type { Category, Doc } from '@/types';
import Link from 'next/link';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { ArrowLeft, ChevronRight, Copy, Edit3, Eye, FileText, PenLine, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';

interface CtxMenu { docId: string; x: number; y: number; }

// â”€â”€ Context menu item â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function CtxItem({
  icon, label, danger, onClick,
}: { icon: React.ReactNode; label: string; danger?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-ctx-menu=""
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 9,
        width: '100%', padding: '7px 10px', borderRadius: 8,
        border: 'none', background: 'transparent', cursor: 'pointer',
        fontSize: 13, color: danger ? 'var(--danger)' : 'var(--text-primary)',
        textAlign: 'left', transition: 'background 0.1s',
      }}
      onMouseEnter={e => {
        (e.currentTarget as HTMLElement).style.background =
          danger ? 'rgba(255,59,48,0.10)' : 'var(--sidebar-hover)';
      }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent'; }}
    >
      <span style={{ opacity: 0.7, display: 'flex' }}>{icon}</span>
      {label}
    </button>
  );
}

const RichTextEditor = lazy(() => import('@/components/RichTextEditor'));

// â”€â”€ Delete confirmation modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function DeleteModal({
  title, heading = 'Delete document?', onConfirm, onCancel,
}: { title: string; heading?: string; onConfirm: () => void; onCancel: () => void }) {
  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 10000,
        background: 'var(--modal-overlay)', display: 'flex',
        alignItems: 'center', justifyContent: 'center',
        backdropFilter: 'blur(10px) saturate(140%)', WebkitBackdropFilter: 'blur(10px) saturate(140%)',
        padding: 16,
      }}
      onClick={onCancel}
    >
      <div
        style={{
          background: 'linear-gradient(145deg, color-mix(in srgb, var(--card-bg-solid) 82%, transparent), color-mix(in srgb, var(--surface-elevated) 58%, transparent))',
          border: '1px solid color-mix(in srgb, var(--text-primary) 8%, rgba(255,255,255,0.18))',
          borderRadius: 20, padding: '24px 28px', minWidth: 300, maxWidth: 380,
          boxShadow: '0 30px 80px -44px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.18)',
          backdropFilter: 'saturate(200%) blur(30px)',
          WebkitBackdropFilter: 'saturate(200%) blur(30px)',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <Trash2 size={18} style={{ color: 'var(--danger)', flexShrink: 0 }} />
          <span style={{ fontSize: 15, fontWeight: 600 }}>{heading}</span>
        </div>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 20, lineHeight: 1.5 }}>
          <strong>&ldquo;{title || 'Untitled'}&rdquo;</strong> will be permanently deleted. This cannot be undone.
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            type="button" onClick={onCancel}
            style={{ padding: '7px 16px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--text-primary)' }}
          >Cancel</button>
          <button
            type="button" onClick={onConfirm}
            style={{ padding: '7px 16px', borderRadius: 8, border: 'none', background: 'var(--danger)', color: 'white', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}
          >Delete</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function DocumentsInner() {
  const { currentWorkspace } = useWorkspace();
  const homeHref = getWorkspaceUrl(currentWorkspace) || '/workspaces';
  const searchParams = useSearchParams();
  const workspaceId = currentWorkspace?.id ?? '';
  const queryDocId = searchParams.get('doc');

  const [docs, setDocs] = useState<Doc[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<Doc | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [renamingCatId, setRenamingCatId] = useState<string | null>(null);
  const [renamingCatValue, setRenamingCatValue] = useState('');
  const [catCtxMenu, setCatCtxMenu] = useState<{ key: string; catId: string; label: string; x: number; y: number } | null>(null);
  const [deleteCatConfirmId, setDeleteCatConfirmId] = useState<string | null>(null);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renameRef = useRef<HTMLInputElement>(null);
  const renamingCatRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setMounted(true); }, []);

  // â”€â”€ Data loading â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const loadDocs = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [docRows, catRows] = await Promise.all([
        api.docs.list(workspaceId, { limit: '500' }),
        api.categories.list(workspaceId),
      ]);
      setDocs(docRows);
      setCategories(catRows);
      const preferred = queryDocId && docRows.some(d => d.id === queryDocId) ? queryDocId : docRows[0]?.id ?? null;
      setActiveDocId(prev => preferred ?? prev);
    } finally {
      setLoading(false);
    }
  }, [queryDocId, workspaceId]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (queryDocId) setActiveDocId(queryDocId); }, [queryDocId]);

  // Real-time sync via WebSocket
  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'doc' && workspaceId) {
      api.docs.list(workspaceId, { limit: '500' }).then(setDocs).catch(() => {});
    }
  });

  // Load active doc content
  useEffect(() => {
    if (!activeDocId) { setActiveDoc(null); setEditTitle(''); setEditContent(''); return; }
    let cancelled = false;
    api.docs.get(activeDocId)
      .then(doc => { if (cancelled) return; setActiveDoc(doc); setEditTitle(doc.title); setEditContent(doc.content); })
      .catch(() => { if (!cancelled) setActiveDoc(null); });
    return () => {
      cancelled = true;
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    };
  }, [activeDocId]);

  // Focus rename input when it opens
  useEffect(() => {
    if (renamingId) setTimeout(() => renameRef.current?.select(), 30);
  }, [renamingId]);
  useEffect(() => {
    if (renamingCatId) setTimeout(() => renamingCatRef.current?.select(), 30);
  }, [renamingCatId]);

  // Close context menu on outside click / Escape
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element).closest('[data-ctx-menu]')) setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [ctxMenu]);
  useEffect(() => {
    if (!catCtxMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element).closest('[data-cat-ctx-menu]')) setCatCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCatCtxMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [catCtxMenu]);

  // â”€â”€ Derived â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.name);
    return map;
  }, [categories]);

  const docById = useMemo(() => {
    const map = new Map<string, Doc>();
    for (const d of docs) map.set(d.id, d);
    return map;
  }, [docs]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(d =>
      d.title.toLowerCase().includes(q) ||
      (categoryNameById.get(d.category_id || '') || '').toLowerCase().includes(q)
    );
  }, [categoryNameById, docs, search]);

  const groupedDocs = useMemo(() => {
    const groups = new Map<string, { key: string; label: string; docs: Doc[] }>();
    for (const doc of filteredDocs) {
      const key = doc.category_id || '__uncategorized__';
      const label = categoryNameById.get(doc.category_id || '') || 'Uncategorized';
      if (!groups.has(key)) groups.set(key, { key, label, docs: [] });
      groups.get(key)!.docs.push(doc);
    }
    return [...groups.values()];
  }, [filteredDocs, categoryNameById]);

  // â”€â”€ Auto-save â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const autoSave = useCallback((title: string, content: string) => {
    if (!activeDocId) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setSaving(true);
      try {
        const updated = await api.docs.update(activeDocId, { title, content });
        setActiveDoc(updated);
        setDocs(prev => prev.map(d => d.id === updated.id ? { ...d, title: updated.title, updated_at: updated.updated_at } : d));
      } finally { setSaving(false); }
    }, 700);
  }, [activeDocId]);

  const handleTitleChange = (v: string) => { setEditTitle(v); autoSave(v, editContent); };
  const handleContentChange = (v: string) => { setEditContent(v); autoSave(editTitle, v); };

  // â”€â”€ CRUD â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async function handleCreate() {
    if (!workspaceId || creating) return;
    setCreating(true);
    try {
      const doc = await api.docs.create({ workspace_id: workspaceId, title: 'Untitled', content: '' });
      setDocs(prev => [doc, ...prev]);
      setActiveDocId(doc.id);
      setEditing(true);
    } finally { setCreating(false); }
  }

  async function handleDelete(id: string) {
    setDeleteConfirmId(null);
    await api.docs.delete(id);
    const remaining = docs.filter(d => d.id !== id);
    setDocs(remaining);
    if (activeDocId === id) setActiveDocId(remaining[0]?.id ?? null);
  }

  async function handleDuplicate(id: string) {
    setCtxMenu(null);
    if (!workspaceId) return;
    const src = docs.find(d => d.id === id);
    if (!src) return;
    const doc = await api.docs.create({
      workspace_id: workspaceId,
      title: `${src.title} (copy)`,
      content: src.content,
      category_id: src.category_id ?? undefined,
    });
    setDocs(prev => [doc, ...prev]);
    setActiveDocId(doc.id);
  }

  function startRename(doc: Doc) {
    setCtxMenu(null);
    setRenamingId(doc.id);
    setRenameValue(doc.title);
  }

  async function commitRename() {
    if (!renamingId) return;
    const id = renamingId;
    setRenamingId(null);
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    const updated = await api.docs.update(id, { title: trimmed });
    setDocs(prev => prev.map(d => d.id === id ? { ...d, title: updated.title } : d));
    if (activeDocId === id) {
      setEditTitle(updated.title);
      setActiveDoc(prev => prev ? { ...prev, title: updated.title } : prev);
    }
  }

  function openCtxMenu(e: React.MouseEvent, docId: string) {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 200);
    const y = Math.min(e.clientY, window.innerHeight - 185);
    setCtxMenu({ docId, x, y });
  }

  function toggleSection(key: string) {
    setCollapsedSections(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  // â”€â”€ Render â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  function openCatCtxMenu(e: React.MouseEvent, key: string, label: string) {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 200);
    const y = Math.min(e.clientY, window.innerHeight - 160);
    setCatCtxMenu({ key, catId: key, label, x, y });
  }

  function startRenameCat(catId: string, label: string) {
    setCatCtxMenu(null);
    setRenamingCatId(catId);
    setRenamingCatValue(label);
  }

  async function commitRenameCat() {
    if (!renamingCatId) return;
    const id = renamingCatId;
    setRenamingCatId(null);
    const trimmed = renamingCatValue.trim();
    if (!trimmed) return;
    if (id === '__uncategorized__') {
      const newCat = await api.categories.create({ workspace_id: workspaceId, name: trimmed });
      setCategories(prev => [...prev, newCat]);
      const ids = docs.filter(d => !d.category_id).map(d => d.id);
      await Promise.all(ids.map(docId => api.docs.update(docId, { category_id: newCat.id })));
      setDocs(prev => prev.map(d => !d.category_id ? { ...d, category_id: newCat.id } : d));
    } else {
      const updated = await api.categories.update(id, { name: trimmed });
      setCategories(prev => prev.map(c => c.id === id ? { ...c, name: updated.name } : c));
    }
  }

  async function handleCreateDocInCategory(categoryId: string) {
    setCatCtxMenu(null);
    if (!workspaceId || creating) return;
    const realCatId = categoryId === '__uncategorized__' ? undefined : categoryId;
    setCreating(true);
    try {
      const doc = await api.docs.create({
        workspace_id: workspaceId,
        title: 'Untitled',
        content: '',
        ...(realCatId ? { category_id: realCatId } : {}),
      });
      setDocs(prev => [doc, ...prev]);
      setActiveDocId(doc.id);
      setEditing(true);
    } finally { setCreating(false); }
  }

  async function handleDeleteCategory(catId: string) {
    setDeleteCatConfirmId(null);
    if (catId === '__uncategorized__') {
      const toDelete = docs.filter(d => !d.category_id);
      await Promise.all(toDelete.map(d => api.docs.delete(d.id)));
      const deletedIds = new Set(toDelete.map(d => d.id));
      setDocs(prev => prev.filter(d => !deletedIds.has(d.id)));
      if (activeDocId && deletedIds.has(activeDocId)) setActiveDocId(null);
    } else {
      await api.categories.delete(catId);
      setCategories(prev => prev.filter(c => c.id !== catId));
      setDocs(prev => prev.map(d => d.category_id === catId ? { ...d, category_id: null } : d));
    }
  }

  const ctxDoc = ctxMenu ? docs.find(d => d.id === ctxMenu.docId) : null;
  const deleteTarget = deleteConfirmId ? docs.find(d => d.id === deleteConfirmId) : null;

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)] flex">

      {/* â”€â”€ Sidebar â”€â”€ */}
      <aside className="w-[300px] min-w-[300px] border-r border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col">
        <div className="px-4 py-4 border-b border-[var(--border-color)]">
          {/* Back to workspace */}
          <Link
            href={homeHref}
            className="mb-3 flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors w-fit"
          >
            <ArrowLeft size={13} />
            Back to home
          </Link>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-[17px] font-bold">Documents</h1>
              <div className="text-[12px] text-[var(--text-tertiary)]">
                {docs.length} doc{docs.length !== 1 ? 's' : ''}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleCreate}
                disabled={creating}
                className="p-2 rounded-lg hover:bg-[var(--primary-light)] text-[var(--primary)] disabled:opacity-40"
                title="New document"
              >
                <Plus size={15} className={creating ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={loadDocs}
                className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]"
                title="Refresh"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--background)]">
            <Search size={14} className="text-[var(--text-tertiary)]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search documents..."
              className="min-w-0 flex-1 bg-transparent outline-none text-[13px]"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)] text-base leading-none">Ã—</button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 pb-24">
          {groupedDocs.map(({ key, label, docs: sectionDocs }) => {
            const collapsed = collapsedSections.has(key);
            return (
              <div key={key} className="mb-1">
                <div
                  className="group/cat flex items-center gap-1 px-2 py-1.5 rounded-lg cursor-pointer select-none hover:bg-[var(--sidebar-hover)] transition-colors"
                  onClick={() => toggleSection(key)}
                  onContextMenu={e => openCatCtxMenu(e, key, label)}
                >
                  <ChevronRight
                    size={13}
                    className={`shrink-0 text-[var(--text-tertiary)] transition-transform duration-150 ${!collapsed ? 'rotate-90' : ''}`}
                  />
                  {renamingCatId === key ? (
                    <input
                      ref={renamingCatRef}
                      value={renamingCatValue}
                      onChange={e => setRenamingCatValue(e.target.value)}
                      onBlur={() => void commitRenameCat()}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); void commitRenameCat(); }
                        if (e.key === 'Escape') setRenamingCatId(null);
                      }}
                      className="min-w-0 flex-1 bg-transparent outline-none border-b border-[var(--primary)] text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]"
                      onClick={e => e.stopPropagation()}
                    />
                  ) : (
                    <span
                      className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]"
                      onDoubleClick={e => {
                        e.stopPropagation();
                        startRenameCat(key, label);
                      }}
                    >
                      {label}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={e => { e.stopPropagation(); void handleCreateDocInCategory(key); }}
                    className="p-0.5 rounded hover:bg-[var(--border-color)] text-[var(--text-tertiary)] opacity-0 group-hover/cat:opacity-100 transition-opacity shrink-0"
                    title={`Add document to ${label}`}
                  >
                    <Plus size={11} />
                  </button>
                  <span className="text-[10px] text-[var(--text-tertiary)] shrink-0">{sectionDocs.length}</span>
                </div>
                {!collapsed && sectionDocs.map(doc => {
                  const active = doc.id === activeDocId;
                  const isRenaming = renamingId === doc.id;
                  const parent = doc.parent_id ? docById.get(doc.parent_id) : null;
                  const subtitle = [parent && (parent.title || 'Untitled'), doc.updated_at && new Date(doc.updated_at).toLocaleDateString('vi-VN')].filter(Boolean).join(' · ');
                  return (
                    <div
                      key={doc.id}
                      className={`group relative flex items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors cursor-pointer select-none ${
                        active ? 'bg-[var(--primary-light)]' : 'hover:bg-[var(--sidebar-hover)]'
                      }`}
                      onClick={() => { if (!isRenaming) setActiveDocId(doc.id); }}
                      onContextMenu={e => openCtxMenu(e, doc.id)}
                    >
                      <FileText size={15} className="mt-0.5 shrink-0 text-[var(--primary)]" />
                      <span className="min-w-0 flex-1 overflow-hidden">
                        {isRenaming ? (
                          <input
                            ref={renameRef}
                            value={renameValue}
                            onChange={e => setRenameValue(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className="w-full bg-transparent outline-none border-b border-[var(--primary)] text-[13px] font-medium"
                            onClick={e => e.stopPropagation()}
                          />
                        ) : (
                          <>
                            <span className="block truncate text-[13px] font-medium leading-snug">{doc.title || 'Untitled'}</span>
                            {subtitle && (
                              <span className="block truncate text-[11px] text-[var(--text-tertiary)] mt-0.5">{subtitle}</span>
                            )}
                          </>
                        )}
                      </span>
                      {!isRenaming && (
                        <div className="flex items-center gap-0.5 shrink-0 mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={e => { e.stopPropagation(); startRename(doc); }}
                            className="p-1 rounded-md hover:bg-[var(--border-color)] text-[var(--text-tertiary)]"
                            title="Rename"
                          ><PenLine size={11} /></button>
                          <button
                            type="button"
                            onClick={e => { e.stopPropagation(); setDeleteConfirmId(doc.id); }}
                            className="p-1 rounded-md hover:bg-red-500/10 hover:text-red-500 text-[var(--text-tertiary)]"
                            title="Delete"
                          ><Trash2 size={11} /></button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {!loading && filteredDocs.length === 0 && (
            <div className="px-3 py-12 text-center">
              <FileText size={32} className="mx-auto mb-2 text-[var(--border-color)]" />
              <div className="text-[13px] text-[var(--text-tertiary)] mb-4">
                {search ? 'No results found' : 'No documents yet'}
              </div>
              {!search && (
                <button
                  type="button" onClick={handleCreate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-white"
                  style={{ background: 'var(--primary)' }}
                >
                  <Plus size={13} /> New Document
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* â”€â”€ Editor area â”€â”€ */}
      <main className="flex-1 min-w-0 flex flex-col">
        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center text-[var(--text-tertiary)]">
            <div className="text-center">
              <FileText size={46} className="mx-auto mb-3 text-[var(--border-color)]" />
              <div className="text-[15px] font-medium text-[var(--text-secondary)] mb-1">No document open</div>
              <div className="text-sm mb-5">Select one from the list or create a new one</div>
              <button
                type="button" onClick={handleCreate}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-medium text-white"
                style={{ background: 'var(--primary)' }}
              ><Plus size={14} /> New Document</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 px-6 py-3 border-b border-[var(--border-color)] bg-[var(--header-bg)]">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-[var(--text-tertiary)] truncate mb-0.5">
                  {categoryNameById.get(activeDoc.category_id || '') || 'Uncategorized'}
                </div>
                {editing ? (
                  <input
                    value={editTitle}
                    onChange={e => handleTitleChange(e.target.value)}
                    className="w-full bg-transparent outline-none text-[18px] font-bold"
                    placeholder="Document titleâ€¦"
                  />
                ) : (
                  <h2 className="text-[18px] font-bold truncate">{activeDoc.title || 'Untitled'}</h2>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {saving && <span className="text-[11px] text-[var(--text-tertiary)]">Savingâ€¦</span>}
                <button
                  type="button"
                  onClick={() => setEditing(v => !v)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium hover:bg-[var(--sidebar-hover)]"
                  style={{ color: editing ? 'var(--primary)' : 'var(--text-secondary)' }}
                >
                  {editing ? <Eye size={14} /> : <Edit3 size={14} />}
                  {editing ? 'Preview' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => startRename(activeDoc)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium hover:bg-[var(--sidebar-hover)] text-[var(--text-secondary)]"
                ><PenLine size={14} /> Rename</button>
                <button
                  type="button"
                  onClick={() => handleDuplicate(activeDoc.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium hover:bg-[var(--sidebar-hover)] text-[var(--text-secondary)]"
                ><Copy size={14} /> Duplicate</button>
                <button
                  type="button"
                  onClick={() => setDeleteConfirmId(activeDoc.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium hover:bg-red-500/10 hover:text-red-500 text-[var(--text-secondary)]"
                ><Trash2 size={14} /> Delete</button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-8 py-6 pb-28">
              <Suspense fallback={<div className="text-sm text-[var(--text-tertiary)]">Loading editorâ€¦</div>}>
                <RichTextEditor
                  content={editContent}
                  onUpdate={handleContentChange}
                  editable={editing}
                  userName="Documents"
                />
              </Suspense>
            </div>
          </>
        )}
      </main>

      {/* â”€â”€ Context menu â”€â”€ */}
      {mounted && ctxMenu && ctxDoc && createPortal(
        <div
          data-ctx-menu=""
          style={{
            position: 'fixed',
            top: ctxMenu.y,
            left: ctxMenu.x,
            zIndex: 9999,
            minWidth: 186,
            background: 'var(--card-bg)',
            border: '1px solid var(--border-color)',
            borderRadius: 12,
            boxShadow: '0 8px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.10)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            padding: '5px',
            animation: 'ctx-pop 0.12s cubic-bezier(0.34,1.56,0.64,1)',
          }}
        >
          <CtxItem icon={<FileText size={13} />} label="Open" onClick={() => { setActiveDocId(ctxMenu.docId); setCtxMenu(null); }} />
          <CtxItem icon={<PenLine size={13} />} label="Rename" onClick={() => startRename(ctxDoc)} />
          <CtxItem icon={<Copy size={13} />} label="Duplicate" onClick={() => handleDuplicate(ctxMenu.docId)} />
          <div style={{ height: 1, background: 'var(--border-color)', margin: '4px 0' }} />
          <CtxItem icon={<Trash2 size={13} />} label="Delete" danger onClick={() => { setCtxMenu(null); setDeleteConfirmId(ctxMenu.docId); }} />
        </div>,
        document.body
      )}

      {/* ── Category context menu ── */}
      {mounted && catCtxMenu && createPortal(
        <div
          data-cat-ctx-menu=""
          style={{
            position: 'fixed',
            top: catCtxMenu.y,
            left: catCtxMenu.x,
            zIndex: 9999,
            minWidth: 186,
            background: 'var(--card-bg)',
            border: '1px solid var(--border-color)',
            borderRadius: 12,
            boxShadow: '0 8px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.10)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            padding: '5px',
            animation: 'ctx-pop 0.12s cubic-bezier(0.34,1.56,0.64,1)',
          }}
        >
          <CtxItem icon={<PenLine size={13} />} label="Rename" onClick={() => startRenameCat(catCtxMenu.catId, catCtxMenu.label)} />
          <CtxItem icon={<Plus size={13} />} label="Add Document" onClick={() => void handleCreateDocInCategory(catCtxMenu.catId)} />
          <div style={{ height: 1, background: 'var(--border-color)', margin: '4px 0' }} />
          <CtxItem icon={<Trash2 size={13} />} label="Delete Category" danger onClick={() => { setCatCtxMenu(null); setDeleteCatConfirmId(catCtxMenu.catId); }} />
        </div>,
        document.body
      )}

      {/* ── Delete confirm modal ── */}
      {mounted && deleteConfirmId && deleteTarget && (
        <DeleteModal
          title={deleteTarget.title}
          onConfirm={() => handleDelete(deleteConfirmId)}
          onCancel={() => setDeleteConfirmId(null)}
        />
      )}
      {mounted && deleteCatConfirmId && (() => {
        if (deleteCatConfirmId === '__uncategorized__') {
          const count = docs.filter(d => !d.category_id).length;
          return (
            <DeleteModal
              heading="Delete Uncategorized?"
              title={`All ${count} document${count !== 1 ? 's' : ''} inside will be permanently deleted`}
              onConfirm={() => void handleDeleteCategory(deleteCatConfirmId)}
              onCancel={() => setDeleteCatConfirmId(null)}
            />
          );
        }
        const cat = categories.find(c => c.id === deleteCatConfirmId);
        return cat ? (
          <DeleteModal
            heading="Delete category?"
            title={cat.name}
            onConfirm={() => void handleDeleteCategory(deleteCatConfirmId)}
            onCancel={() => setDeleteCatConfirmId(null)}
          />
        ) : null;
      })()}
    </div>
  );
}

export default function DocumentsPage() {
  return (
    <AuthGuard>
      <Suspense fallback={<div className="min-h-screen bg-[var(--background)]" />}>
        <DocumentsInner />
      </Suspense>
    </AuthGuard>
  );
}
