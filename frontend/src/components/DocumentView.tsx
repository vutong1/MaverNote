'use client';

import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import { useCollabDoc } from '@/lib/use-collab-doc';
import { useAuth } from '@/lib/auth-context';
import { Doc, DocBreadcrumb, DocComment, Task } from '@/types';

const RichTextEditor = lazy(() => import('@/components/RichTextEditor'));
import {
  ChevronRight,
  Plus,
  FileText,
  Pencil,
  Eye,
  Trash2,
  CornerDownRight,
  Share2,
  MessageSquare,
  Send,
  X,
  Users,
  Link2,
  Unlink,
} from 'lucide-react';
import DocShareModal from '@/components/DocShareModal';
import DocMembersModal from '@/components/DocMembersModal';

interface DocumentViewProps {
  categoryId: string;
  categoryName: string;
  activeDocIdOverride?: string | null;
  onActiveDocHandled?: () => void;
  onOpenTask?: (taskId: string) => void;
}

function DocTreeItem({
  doc,
  allDocs,
  activeDocId,
  onSelect,
  depth,
}: {
  doc: Doc;
  allDocs: Doc[];
  activeDocId: string | null;
  onSelect: (id: string) => void;
  depth: number;
}) {
  const [expanded, setExpanded] = useState(true);
  const children = allDocs.filter((d) => d.parent_id === doc.id);
  const hasChildren = children.length > 0;
  const isActive = activeDocId === doc.id;

  return (
    <div>
      <div
        className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[13px] transition-colors ${
          isActive ? 'bg-[var(--primary-light)] text-[var(--primary)] font-medium' : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]'
        }`}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded shrink-0 text-[var(--text-tertiary)]"
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse' : 'Expand'}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronRight
              size={10}
              className={`transition-transform ${expanded ? 'rotate-90' : ''}`}
            />
          </button>
        ) : (
          <span className="w-[18px] shrink-0" aria-hidden />
        )}
        <button
          type="button"
          className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${
            isActive ? 'text-[var(--primary)] font-medium' : 'text-[var(--text-secondary)]'
          }`}
          onClick={() => onSelect(doc.id)}
        >
          <FileText size={13} className="text-[var(--primary)] shrink-0" />
          <span className="truncate">{doc.title}</span>
          {hasChildren && (
            <span className="ml-auto shrink-0 text-[10px] text-[var(--text-tertiary)] bg-[var(--sidebar-hover)] px-1.5 rounded-full">
              {children.length}
            </span>
          )}
        </button>
      </div>
      {expanded && hasChildren && (
        <div>
          {children
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((child) => (
              <DocTreeItem
                key={child.id}
                doc={child}
                allDocs={allDocs}
                activeDocId={activeDocId}
                onSelect={onSelect}
                depth={depth + 1}
              />
            ))}
        </div>
      )}
    </div>
  );
}

export default function DocumentView({ categoryId, categoryName, activeDocIdOverride, onActiveDocHandled, onOpenTask }: DocumentViewProps) {
  const { currentWorkspace } = useWorkspace();
  const { user } = useAuth();
  const workspaceId = currentWorkspace?.id ?? '';
  const [allDocs, setAllDocs] = useState<Doc[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<Doc | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<DocBreadcrumb[]>([]);
  const [children, setChildren] = useState<Doc[]>([]);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [showDocShare, setShowDocShare] = useState(false);
  const [showDocMembers, setShowDocMembers] = useState(false);
  // Comment panel state
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<DocComment[]>([]);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSending, setCommentSending] = useState(false);
  const [linkedTasks, setLinkedTasks] = useState<Task[]>([]);
  const [linkedTasksLoaded, setLinkedTasksLoaded] = useState(false);
  const [linkedTasksError, setLinkedTasksError] = useState(false);
  const [workspaceTasks, setWorkspaceTasks] = useState<Task[]>([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [taskLinking, setTaskLinking] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeDocIdRef = useRef<string | null>(null);
  activeDocIdRef.current = activeDocId;

  const { ydoc, connected: collabConnected, presence } = useCollabDoc(editing ? activeDocId : null);

  const loadTree = useCallback(async () => {
    const docs = await api.docs.tree(workspaceId, categoryId);
    setAllDocs(docs);
  }, [categoryId, workspaceId]);

  useEffect(() => {
    loadTree();
    setActiveDocId(null);
    setActiveDoc(null);
  }, [loadTree]);

  useEffect(() => {
    if (!activeDocIdOverride) return;
    setActiveDocId(activeDocIdOverride);
    setActiveDoc(null);
    onActiveDocHandled?.();
  }, [activeDocIdOverride, onActiveDocHandled]);

  useEffect(() => {
    if (!activeDocId) {
      setActiveDoc(null);
      setBreadcrumbs([]);
      setChildren([]);
      setEditing(false);
      setShowComments(false);
      setShowDocShare(false);
      setShowDocMembers(false);
      setComments([]);
      setCommentsLoaded(false);
      setLinkedTasks([]);
      setLinkedTasksLoaded(false);
      setLinkedTasksError(false);
      setWorkspaceTasks([]);
      setSelectedTaskIds([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLinkedTasksLoaded(false);
      setLinkedTasksError(false);
      setSelectedTaskIds([]);
      const [doc, crumbs, kids] = await Promise.all([
        api.docs.get(activeDocId),
        api.docs.breadcrumbs(activeDocId),
        api.docs.children(activeDocId),
      ]);
      if (cancelled) return;
      setActiveDoc(doc);
      setBreadcrumbs(crumbs);
      setChildren(kids);
      setEditContent(doc.content);
      setEditTitle(doc.title);
      const [taskLinks, tasks] = await Promise.all([
        api.taskDocs.listForDoc(activeDocId),
        workspaceId ? api.tasks.list(workspaceId, { limit: '500' }) : Promise.resolve([]),
      ]);
      if (cancelled) return;
      setLinkedTasks(taskLinks);
      setWorkspaceTasks(tasks);
      setLinkedTasksLoaded(true);
    })().catch(() => {
      if (!cancelled) {
        setLinkedTasksLoaded(true);
        setLinkedTasksError(true);
      }
    });
    return () => {
      cancelled = true;
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    };
  }, [activeDocId, workspaceId]);

  const handleLinkTask = async () => {
    if (!activeDocId || selectedTaskIds.length === 0 || taskLinking) return;
    setTaskLinking(true);
    try {
      await api.taskDocs.linkTask(activeDocId, selectedTaskIds);
      setLinkedTasks(await api.taskDocs.listForDoc(activeDocId));
      setSelectedTaskIds([]);
    } catch (_) {
      setLinkedTasksError(true);
    } finally {
      setTaskLinking(false);
    }
  };

  useEffect(() => {
    if (!activeDocId || !showComments) return;
    if (commentsLoaded) return;
    api.docComments.list(activeDocId)
      .then(data => { setComments(data); setCommentsLoaded(true); })
      .catch(() => setCommentsLoaded(true));
  }, [activeDocId, showComments, commentsLoaded]);

  const handleSendComment = async () => {
    if (!activeDocId || !commentDraft.trim() || commentSending) return;
    setCommentSending(true);
    try {
      const c = await api.docComments.create(activeDocId, { content: commentDraft.trim() });
      setComments(prev => [...prev, c]);
      setCommentDraft('');
    } catch (_) {
      /* toast or silent — fetchJSON already handles 401 redirect */
    } finally {
      setCommentSending(false);
    }
  };

  const handleDeleteComment = async (id: string) => {
    await api.docComments.delete(id).catch(() => {});
    setComments(prev => prev.filter(c => c.id !== id));
  };

  const toggleComments = () => {
    setShowComments(prev => {
      if (!prev) setCommentsLoaded(false);
      return !prev;
    });
  };

  const autoSave = useCallback(
    (content: string, title: string, titleChanged = false) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const docIdAtCallTime = activeDocIdRef.current;
      saveTimer.current = setTimeout(async () => {
        if (!docIdAtCallTime) return;
        if (docIdAtCallTime !== activeDocIdRef.current) return;
        setSaving(true);
        try {
          await api.docs.update(docIdAtCallTime, { content, title });
          // Only reload tree when the title changed (to keep sidebar display in sync)
          if (titleChanged) loadTree();
        } catch (_) {
          /* auto-save failure is non-fatal; next keystroke retries */
        } finally {
          setSaving(false);
        }
      }, 800);
    },
    [loadTree]
  );

  const handleContentChange = (value: string) => {
    setEditContent(value);
    autoSave(value, editTitle, false);
  };

  const handleTitleChange = (value: string) => {
    setEditTitle(value);
    autoSave(editContent, value, true);
  };

  const createDoc = async (parentId: string | null) => {
    const doc = await api.docs.create({
      title: 'Untitled',
      content: '',
      parent_id: parentId,
      category_id: categoryId,
      workspace_id: workspaceId,
    });
    await loadTree();
    setActiveDocId(doc.id);
    setEditing(true);
  };

  const deleteDoc = async (id: string) => {
    if (!confirm('Delete this document and all its children?')) return;
    await api.docs.delete(id);
    await loadTree();
    if (activeDocId === id) setActiveDocId(null);
  };

  const rootDocs = allDocs.filter((d) => d.parent_id === null);

  return (
    <div className="flex flex-1 min-h-0">
      {activeDocId && (
        <DocShareModal
          open={showDocShare}
          onClose={() => setShowDocShare(false)}
          docId={activeDocId}
          docTitle={activeDoc?.title ?? 'Untitled'}
        />
      )}
      {activeDocId && (
        <DocMembersModal
          open={showDocMembers}
          onClose={() => setShowDocMembers(false)}
          docId={activeDocId}
          docTitle={activeDoc?.title ?? 'Untitled'}
        />
      )}

      {/* Doc sidebar tree */}
      <div className="w-[220px] min-w-[220px] border-r border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col">
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-color)]">
          <span className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider truncate">
            {categoryName} docs
          </span>
          <button
            onClick={() => createDoc(null)}
            className="p-1 hover:bg-[var(--sidebar-hover)] rounded text-[var(--text-tertiary)]"
            title="New document"
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 pb-28">
          {rootDocs.length === 0 && (
            <div className="text-center text-xs text-[var(--text-tertiary)] py-8">
              No documents yet.
              <br />
              Click + to create one.
            </div>
          )}
          {rootDocs
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((doc) => (
              <DocTreeItem
                key={doc.id}
                doc={doc}
                allDocs={allDocs}
                activeDocId={activeDocId}
                onSelect={setActiveDocId}
                depth={0}
              />
            ))}
        </div>
      </div>

      {/* Doc content + optional comment panel */}
      <div className="flex-1 flex flex-col min-w-0 bg-[var(--background)]">
        {!activeDoc ? (
          <div className="flex-1 flex items-center justify-center text-[var(--text-tertiary)] text-sm">
            <div className="text-center space-y-2">
              <FileText size={40} className="mx-auto text-[var(--border-color)]" />
              <div>Select a document or create a new one</div>
              <button onClick={() => createDoc(null)} className="text-blue-600 hover:underline text-xs">
                + New Document
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 min-h-0">
            {/* Main doc column */}
            <div className="flex flex-col flex-1 min-w-0">
              {/* Breadcrumbs + controls */}
              <div className="flex items-center justify-between px-4 py-2 border-b border-[var(--border-color)] bg-[var(--background)]">
                <div className="flex items-center gap-1 text-xs text-[var(--text-secondary)] min-w-0">
                  {breadcrumbs.map((b, i) => (
                    <span key={b.id} className="flex items-center gap-1 min-w-0">
                      {i > 0 && <ChevronRight size={10} className="shrink-0 text-[var(--border-color)]" />}
                      <button
                        onClick={() => setActiveDocId(b.id)}
                        className={`truncate hover:text-[var(--primary)] ${b.id === activeDocId ? 'font-semibold text-[var(--text-primary)]' : ''}`}
                      >
                        {b.title}
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {saving && <span className="text-[10px] text-[var(--text-tertiary)]">Saving&hellip;</span>}
                  <button
                    onClick={() => setEditing(!editing)}
                    className={`p-1.5 rounded hover:bg-[var(--sidebar-hover)] ${editing ? 'text-[var(--primary)] bg-[var(--primary-light)]' : 'text-[var(--text-tertiary)]'}`}
                    title={editing ? 'Preview' : 'Edit'}
                  >
                    {editing ? <Eye size={14} /> : <Pencil size={14} />}
                  </button>
                  <button
                    onClick={toggleComments}
                    className={`p-1.5 rounded hover:bg-[var(--sidebar-hover)] relative ${showComments ? 'text-[var(--primary)] bg-[var(--primary-light)]' : 'text-[var(--text-tertiary)]'}`}
                    title="Comments"
                  >
                    <MessageSquare size={14} />
                    {comments.length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[var(--primary)] text-white text-[8px] flex items-center justify-center font-bold">
                        {comments.length > 9 ? '9+' : comments.length}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => setShowDocShare(true)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--primary-light)] text-[var(--text-tertiary)] hover:text-[var(--primary)] text-[11px] font-medium transition-colors"
                    title="Share document"
                  >
                    <Share2 size={13} />
                    <span className="hidden sm:inline">Share</span>
                  </button>
                  <button
                    onClick={() => setShowDocMembers(true)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--primary-light)] text-[var(--text-tertiary)] hover:text-[var(--primary)] text-[11px] font-medium transition-colors"
                    title="Manage document members"
                  >
                    <Users size={13} />
                    <span className="hidden sm:inline">Members</span>
                  </button>
                  <button
                    onClick={() => createDoc(activeDocId)}
                    className="p-1.5 rounded hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]"
                    title="Create sub-document"
                  >
                    <CornerDownRight size={14} />
                  </button>
                  <button
                    onClick={() => activeDocId && deleteDoc(activeDocId)}
                    className="p-1.5 rounded hover:bg-[var(--primary-light)] text-[var(--text-tertiary)] hover:text-[var(--danger)]"
                    title="Delete"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* Title */}
              <div className="px-6 pt-5 bg-[var(--background)]">
                {editing ? (
                  <input
                    value={editTitle}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    className="w-full text-2xl font-bold text-[var(--text-primary)] border-none outline-none bg-transparent placeholder-[var(--text-tertiary)]"
                    placeholder="Untitled"
                  />
                ) : (
                  <h1 className="text-2xl font-bold text-[var(--text-primary)]">{activeDoc.title || 'Untitled'}</h1>
                )}
                <div className="text-[10px] text-[var(--text-tertiary)] mt-1">
                  Last updated: {new Date(activeDoc.updated_at).toLocaleString()}
                </div>
              </div>

              {/* Presence indicator */}
              {editing && presence.length > 0 && (
                <div className="flex items-center gap-1 px-6 py-1 bg-[var(--primary-light)] text-xs text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                  {presence.length} user{presence.length !== 1 ? 's' : ''} editing:
                  {presence.slice(0, 5).map((u) => (
                    <span key={u.user_id} className="ml-1 font-medium">{u.name || u.email}</span>
                  ))}
                  {presence.length > 5 && <span className="ml-1">+{presence.length - 5} more</span>}
                </div>
              )}

              {/* Content */}
              <div className="flex-1 overflow-y-auto px-6 py-4 pb-28 bg-[var(--background)]">
                <Suspense fallback={<div className="text-sm text-[var(--text-tertiary)]">Loading editor...</div>}>
                  <RichTextEditor
                    content={editContent}
                    onUpdate={handleContentChange}
                    editable={editing}
                    ydoc={editing ? ydoc : undefined}
                    userName={user?.name || user?.email || 'Anonymous'}
                  />
                </Suspense>

                <div className="mt-6 border-t border-[var(--border-color)] pt-4">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <h3 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider">
                      Linked tasks ({linkedTasks.length})
                    </h3>
                  </div>
                  <div className="space-y-2 mb-3">
                    <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--border-color)] bg-[var(--background)]">
                      {workspaceTasks.filter(t => !linkedTasks.some(link => link.id === t.id)).length === 0 && (
                        <div className="px-3 py-3 text-[12px] text-[var(--text-tertiary)]">No available tasks.</div>
                      )}
                      {workspaceTasks
                        .filter(t => !linkedTasks.some(link => link.id === t.id))
                        .map(t => {
                          const checked = selectedTaskIds.includes(t.id);
                          return (
                            <label key={t.id} className="flex items-center gap-2 px-3 py-2 text-[13px] cursor-pointer hover:bg-[var(--sidebar-hover)] text-[var(--text-primary)]">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => setSelectedTaskIds(prev => checked ? prev.filter(id => id !== t.id) : [...prev, t.id])}
                                className="h-4 w-4 accent-[var(--primary)]"
                              />
                              <span className="text-[11px] font-mono text-[var(--text-tertiary)]">#{t.task_number}</span>
                              <span className="min-w-0 flex-1 truncate">{t.title}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]">{t.status}</span>
                            </label>
                          );
                        })}
                    </div>
                    <button
                      type="button"
                      onClick={handleLinkTask}
                      disabled={selectedTaskIds.length === 0 || taskLinking}
                      className="btn-apple-primary text-[12px] px-3 py-2 disabled:opacity-50"
                    >
                      <Link2 size={13} />
                      <span className="ml-1">{taskLinking ? 'Linking...' : `Link ${selectedTaskIds.length || ''}`}</span>
                    </button>
                  </div>
                  {!linkedTasksLoaded && (
                    <div className="text-[12px] py-3 text-[var(--text-tertiary)]">Loading...</div>
                  )}
                  {linkedTasksError && (
                    <div className="text-[12px] py-3 text-[var(--danger)]">Failed to load linked tasks.</div>
                  )}
                  {linkedTasksLoaded && linkedTasks.length === 0 && !linkedTasksError && (
                    <div className="text-[12px] py-3 text-[var(--text-tertiary)]">No linked tasks yet.</div>
                  )}
                  <div className="space-y-1.5">
                    {linkedTasks.map(task => (
                      <div
                        key={task.id}
                        className="flex items-center gap-2 w-full px-3 py-2 text-sm text-[var(--text-primary)] rounded-lg"
                        style={{ border: '1px solid var(--border-color)', background: 'var(--card-bg-solid)' }}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenTask?.(task.id)}
                          className="min-w-0 flex-1 flex items-center gap-2 text-left rounded px-1 py-0.5 hover:bg-[var(--sidebar-hover)] transition-colors"
                        >
                          <span className="text-[11px] font-mono text-[var(--text-tertiary)] shrink-0">#{task.task_number}</span>
                          <span className="truncate">{task.title}</span>
                        </button>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]">{task.status}</span>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!activeDocId) return;
                            await api.taskDocs.unlinkTask(activeDocId, task.id).catch(() => {});
                            setLinkedTasks(prev => prev.filter(t => t.id !== task.id));
                          }}
                          className="p-1 rounded hover:bg-[var(--sidebar-hover)] text-[var(--danger)]"
                          title="Unlink task"
                        >
                          <Unlink size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {children.length > 0 && (
                  <div className="mt-6 border-t border-[var(--border-color)] pt-4">
                    <h3 className="text-xs font-semibold text-[var(--text-tertiary)] uppercase tracking-wider mb-2">
                      Sub-documents ({children.length})
                    </h3>
                    <div className="space-y-1">
                      {children.map((child) => (
                        <button
                          key={child.id}
                          onClick={() => setActiveDocId(child.id)}
                          className="flex items-center gap-2 w-full px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--primary-light)] rounded-lg transition-colors"
                        >
                          <FileText size={14} className="text-[var(--primary)] shrink-0" />
                          <span className="truncate">{child.title}</span>
                          <span className="ml-auto text-[10px] text-[var(--text-tertiary)]">
                            {new Date(child.updated_at).toLocaleDateString()}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Comment panel */}
            {showComments && (
              <div className="w-[300px] min-w-[300px] border-l border-[var(--border-color)] bg-[var(--sidebar-bg)] flex flex-col">
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-color)]">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Comments {commentsLoaded && `(${comments.length})`}
                  </span>
                  <button
                    onClick={() => setShowComments(false)}
                    className="p-1 rounded hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-3">
                  {!commentsLoaded && (
                    <div className="text-[12px] text-center py-6 text-[var(--text-tertiary)]">Loading&hellip;</div>
                  )}
                  {commentsLoaded && comments.length === 0 && (
                    <div className="text-[12px] text-center py-8 text-[var(--text-tertiary)]">No comments yet. Be the first!</div>
                  )}
                  {comments.map(c => (
                    <div
                      key={c.id}
                      className="group rounded-xl p-3"
                      style={{ background: 'var(--background)', border: '1px solid var(--border-color)' }}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {c.user_name || c.user_email || 'User'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                            {new Date(c.created_at).toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteComment(c.id)}
                            className="opacity-0 group-hover:opacity-100 transition-opacity"
                            style={{ color: 'var(--danger)' }}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                      <p className="text-[12px] leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                        {c.content}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="p-3 border-t border-[var(--border-color)] space-y-2">
                  <textarea
                    value={commentDraft}
                    onChange={e => setCommentDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSendComment(); }}
                    placeholder="Write a comment… (Ctrl+Enter)"
                    rows={3}
                    className="w-full p-2.5 text-[12px] rounded-xl resize-none focus:outline-none focus:ring-1"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}
                  />
                  <button
                    type="button"
                    onClick={handleSendComment}
                    disabled={commentSending || !commentDraft.trim()}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl btn-apple-primary text-[12px] disabled:opacity-50"
                  >
                    <Send size={12} />
                    {commentSending ? 'Sending\u2026' : 'Send'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
