'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import AuthGuard from '@/components/AuthGuard';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import type { Category, Doc } from '@/types';
import { Edit3, Eye, FileText, RefreshCw, Search } from 'lucide-react';

const RichTextEditor = lazy(() => import('@/components/RichTextEditor'));

function DocumentsInner() {
  const { currentWorkspace } = useWorkspace();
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
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      setActiveDocId(prev => preferred || prev);
    } finally {
      setLoading(false);
    }
  }, [queryDocId, workspaceId]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  useEffect(() => {
    if (queryDocId) setActiveDocId(queryDocId);
  }, [queryDocId]);

  useEffect(() => {
    if (!activeDocId) {
      setActiveDoc(null);
      setEditTitle('');
      setEditContent('');
      return;
    }
    let cancelled = false;
    api.docs.get(activeDocId)
      .then(doc => {
        if (cancelled) return;
        setActiveDoc(doc);
        setEditTitle(doc.title);
        setEditContent(doc.content);
      })
      .catch(() => {
        if (!cancelled) setActiveDoc(null);
      });
    return () => {
      cancelled = true;
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    };
  }, [activeDocId]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.name);
    return map;
  }, [categories]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(doc =>
      doc.title.toLowerCase().includes(q) ||
      (categoryNameById.get(doc.category_id || '') || '').toLowerCase().includes(q)
    );
  }, [categoryNameById, docs, search]);

  const autoSave = useCallback((title: string, content: string) => {
    if (!activeDocId) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setSaving(true);
      try {
        const updated = await api.docs.update(activeDocId, { title, content });
        setActiveDoc(updated);
        setDocs(prev => prev.map(doc => doc.id === updated.id ? { ...doc, title: updated.title, updated_at: updated.updated_at } : doc));
      } finally {
        setSaving(false);
      }
    }, 700);
  }, [activeDocId]);

  const handleTitleChange = (value: string) => {
    setEditTitle(value);
    autoSave(value, editContent);
  };

  const handleContentChange = (value: string) => {
    setEditContent(value);
    autoSave(editTitle, value);
  };

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)] flex">
      <aside className="w-[320px] min-w-[320px] border-r border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col">
        <div className="px-4 py-4 border-b border-[var(--border-color)]">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="text-[17px] font-bold">Documents</h1>
              <div className="text-[12px] text-[var(--text-tertiary)]">{docs.length} docs in workspace</div>
            </div>
            <button
              type="button"
              onClick={loadDocs}
              className="p-2 rounded-lg hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]"
              title="Refresh"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--background)]">
            <Search size={14} className="text-[var(--text-tertiary)]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search documents..."
              className="min-w-0 flex-1 bg-transparent outline-none text-[13px]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 pb-24">
          {filteredDocs.map(doc => {
            const active = doc.id === activeDocId;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => setActiveDocId(doc.id)}
                className={`w-full flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors ${active ? 'bg-[var(--primary-light)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
              >
                <FileText size={15} className="mt-0.5 shrink-0 text-[var(--primary)]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{doc.title || 'Untitled'}</span>
                  <span className="block truncate text-[11px] text-[var(--text-tertiary)]">
                    {categoryNameById.get(doc.category_id || '') || 'Uncategorized'} - {doc.updated_at ? new Date(doc.updated_at).toLocaleDateString() : ''}
                  </span>
                </span>
              </button>
            );
          })}
          {!loading && filteredDocs.length === 0 && (
            <div className="px-3 py-10 text-center text-[13px] text-[var(--text-tertiary)]">No documents found.</div>
          )}
        </div>
      </aside>

      <main className="flex-1 min-w-0 flex flex-col">
        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center text-[var(--text-tertiary)]">
            <div className="text-center">
              <FileText size={42} className="mx-auto mb-3 text-[var(--border-color)]" />
              <div className="text-sm">Select a document to open</div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 px-6 py-3 border-b border-[var(--border-color)] bg-[var(--header-bg)]">
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--text-tertiary)] truncate">
                  {categoryNameById.get(activeDoc.category_id || '') || 'Uncategorized'}
                </div>
                {editing ? (
                  <input
                    value={editTitle}
                    onChange={e => handleTitleChange(e.target.value)}
                    className="w-full bg-transparent outline-none text-[18px] font-bold"
                  />
                ) : (
                  <h2 className="text-[18px] font-bold truncate">{activeDoc.title || 'Untitled'}</h2>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {saving && <span className="text-[11px] text-[var(--text-tertiary)]">Saving...</span>}
                <button
                  type="button"
                  onClick={() => setEditing(v => !v)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium hover:bg-[var(--sidebar-hover)]"
                  style={{ color: editing ? 'var(--primary)' : 'var(--text-secondary)' }}
                >
                  {editing ? <Eye size={14} /> : <Edit3 size={14} />}
                  {editing ? 'Preview' : 'Edit'}
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-8 py-6 pb-28">
              <Suspense fallback={<div className="text-sm text-[var(--text-tertiary)]">Loading editor...</div>}>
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
