'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  MessageCircle,
  MoreHorizontal,
  Search,
  Share2,
  Star,
  StarOff,
  Trash2,
  Plus,
  FileText,
  X,
  Menu,
  Image as ImageIcon,
  Link2,
  Check,
  Pencil,
  Reply,
  Globe,
  Lock,
} from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Note, NoteComment, NoteShare } from '@/types';
import RichTextEditor from '@/components/RichTextEditor';

// ── Toast ──────────────────────────────────────────────────────────────────────
function Toast({ msg, onDone }: { msg: string; onDone: () => void }) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => onDoneRef.current(), 3000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="fixed bottom-6 left-1/2 z-[200] px-4 py-2.5 rounded-xl shadow-xl text-sm font-medium text-white pointer-events-none"
      style={{ transform: 'translateX(-50%)', background: 'rgba(20,20,20,0.92)', backdropFilter: 'blur(8px)' }}>
      {msg}
    </div>
  );
}

// ── Emoji picker ───────────────────────────────────────────────────────────────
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
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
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
            style={{ width: 26, height: 26, fontSize: 16 }}>{e}</button>
        ))}
      </div>
      <button onClick={() => { onSelect(''); onClose(); }}
        className="mt-2 w-full text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] py-1 rounded-lg hover:bg-[var(--sidebar-hover)]">
        Remove icon
      </button>
    </div>
  );
}

// ── Share modal ────────────────────────────────────────────────────────────────
function ShareModal({
  note,
  share,
  onCreateShare,
  onRevokeShare,
  onClose,
}: {
  note: Note;
  share: NoteShare | null;
  onCreateShare: (opts: { is_public: number; can_edit: number }) => Promise<void>;
  onRevokeShare: () => Promise<void>;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const shareUrl = share
    ? typeof window !== 'undefined' ? `${window.location.origin}/notes/share/${share.token}` : ''
    : null;

  const handleCopy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleTogglePublic = async (val: number) => {
    setLoading(true);
    try { await onCreateShare({ is_public: val, can_edit: share?.can_edit ?? 0 }); }
    finally { setLoading(false); }
  };

  const handleRevoke = async () => {
    setLoading(true);
    try { await onRevokeShare(); }
    finally { setLoading(false); }
  };

  const isEnabled = !!share;
  const isPublic = share?.is_public === 1;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" style={{ backdropFilter: 'blur(4px)' }} />
      <div className="relative w-full max-w-md rounded-2xl shadow-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Share2 size={18} style={{ color: 'var(--primary)' }} />
            <span className="font-semibold text-base" style={{ color: 'var(--text-primary)' }}>Share page</span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-tertiary)' }}>
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center gap-3 p-3 rounded-xl border border-[var(--border-color)] mb-4"
          style={{ background: 'color-mix(in srgb, var(--text-primary) 4%, transparent)' }}>
          {note.icon
            ? <span style={{ fontSize: 20 }}>{note.icon}</span>
            : <FileText size={18} style={{ color: 'var(--text-tertiary)' }} />}
          <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>{note.title || 'Untitled'}</span>
        </div>

        {/* Enable sharing */}
        <div className="flex items-center justify-between py-3 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2.5">
            <Globe size={16} style={{ color: 'var(--text-secondary)' }} />
            <div>
              <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Share link</div>
              <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>Create a link to share this page</div>
            </div>
          </div>
          <button
            onClick={() => isEnabled ? handleRevoke() : handleTogglePublic(1)}
            disabled={loading}
            className={`relative flex-shrink-0 w-10 h-6 rounded-full transition-colors duration-200 ${isEnabled ? 'bg-[var(--primary)]' : 'bg-gray-300'}`}>
            <span className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${isEnabled ? 'translate-x-5' : 'translate-x-1'}`} />
          </button>
        </div>

        {isEnabled && (
          <>
            {/* Public vs workspace-only */}
            <div className="flex items-center justify-between py-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                {isPublic ? <Globe size={16} style={{ color: 'var(--text-secondary)' }} /> : <Lock size={16} style={{ color: 'var(--text-secondary)' }} />}
                <div>
                  <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{isPublic ? 'Public — anyone with link' : 'Workspace — members only'}</div>
                  <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    {isPublic ? 'Anyone on the internet can view' : 'Only workspace members can view'}
                  </div>
                </div>
              </div>
              <button
                onClick={() => handleTogglePublic(isPublic ? 0 : 1)}
                disabled={loading}
                className="text-xs px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors"
                style={{ color: 'var(--text-secondary)' }}>
                Switch
              </button>
            </div>

            {/* Copy link */}
            <div className="mt-4 flex gap-2">
              <div className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-color)] text-sm truncate"
                style={{ background: 'color-mix(in srgb, var(--text-primary) 4%, transparent)', color: 'var(--text-secondary)' }}>
                {shareUrl}
              </div>
              <button onClick={handleCopy}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-colors flex-shrink-0 text-white"
                style={{ background: copied ? '#22c55e' : 'var(--primary)' }}>
                {copied ? <Check size={14} /> : <Link2 size={14} />}
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Comments panel ─────────────────────────────────────────────────────────────
function stringToColor(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 0xffffffff;
  return `hsl(${Math.abs(h) % 360}, 60%, 45%)`;
}

const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function CommentRow({
  c,
  indent,
  currentUserId,
  editing,
  submitting,
  onSetEditing,
  onSaveEdit,
  onDelete,
  onReply,
}: {
  c: NoteComment;
  indent?: boolean;
  currentUserId: string;
  editing: { id: string; content: string } | null;
  submitting: boolean;
  onSetEditing: (v: { id: string; content: string } | null) => void;
  onSaveEdit: () => void;
  onDelete: (id: string) => void;
  onReply: (c: NoteComment) => void;
}) {
  const isOwn = c.user_id === currentUserId;
  return (
    <div className={`flex gap-2.5 ${indent ? 'pl-8 mt-1' : 'mt-3'}`}>
      <div className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold text-white"
        style={{ background: stringToColor(c.user_name), marginTop: 2 }}>
        {c.user_name.charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2 mb-0.5">
          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{c.user_name}</span>
          <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>{fmtDate(c.created_at)}</span>
          {c.is_edited === 1 && <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>(edited)</span>}
        </div>
        {editing?.id === c.id ? (
          <div className="flex flex-col gap-1.5">
            <textarea
              value={editing.content}
              onChange={e => onSetEditing({ ...editing, content: e.target.value })}
              className="w-full text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] p-2 outline-none resize-none"
              style={{ color: 'var(--text-primary)' }}
              rows={2}
              autoFocus
            />
            <div className="flex gap-1.5">
              <button onClick={onSaveEdit} disabled={submitting}
                className="text-xs px-2.5 py-1 rounded-lg text-white disabled:opacity-50"
                style={{ background: 'var(--primary)' }}>Save</button>
              <button onClick={() => onSetEditing(null)}
                className="text-xs px-2.5 py-1 rounded-lg hover:bg-[var(--sidebar-hover)]"
                style={{ color: 'var(--text-secondary)' }}>Cancel</button>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words"
              style={{ color: 'var(--text-secondary)' }}>{c.content}</p>
            <div className="flex items-center gap-3 mt-1">
              {!indent && (
                <button onClick={() => onReply(c)}
                  className="flex items-center gap-1 text-[11px] hover:underline"
                  style={{ color: 'var(--text-tertiary)' }}>
                  <Reply size={11} /> Reply
                </button>
              )}
              {isOwn && (
                <>
                  <button onClick={() => onSetEditing({ id: c.id, content: c.content })}
                    className="flex items-center gap-1 text-[11px] hover:underline"
                    style={{ color: 'var(--text-tertiary)' }}>
                    <Pencil size={10} /> Edit
                  </button>
                  <button onClick={() => onDelete(c.id)}
                    className="flex items-center gap-1 text-[11px] hover:underline text-red-400">
                    <Trash2 size={10} /> Delete
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CommentsPanel({
  noteId,
  currentUserId,
  onClose,
  onCountChange,
}: {
  noteId: string;
  currentUserId: string;
  onClose: () => void;
  onCountChange: (n: number) => void;
}) {
  const [comments, setComments] = useState<NoteComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<NoteComment | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Stable ref so CommentRow callbacks don't go stale
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    setLoading(true);
    api.notes.getComments(noteId)
      .then(r => { setComments(r.comments); onCountChange(r.total); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [noteId, onCountChange]);

  useEffect(() => {
    if (!loading) bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [comments.length, loading]);

  const handleSubmit = async () => {
    const text = draft.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    try {
      const c = await api.notes.addComment(noteId, text, replyTo?.id);
      setComments(prev => { const next = [...prev, c]; onCountChange(next.length); return next; });
      setDraft('');
      setReplyTo(null);
    } catch { /* silent */ }
    finally { setSubmitting(false); }
  };

  const handleSaveEdit = async () => {
    if (!editing || !editing.content.trim() || submitting) return;
    setSubmitting(true);
    try {
      const updated = await api.notes.editComment(editing.id, editing.content.trim());
      setComments(prev => prev.map(c => c.id === editing.id ? { ...c, ...updated } : c));
      setEditing(null);
    } catch { /* silent */ }
    finally { setSubmitting(false); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this comment?')) return;
    try {
      await api.notes.deleteComment(id);
      // Also remove replies so count stays accurate (backend cascades them)
      setComments(prev => { const next = prev.filter(c => c.id !== id && c.parent_comment_id !== id); onCountChange(next.length); return next; });
    } catch { /* silent */ }
  };

  const topLevel = comments.filter(c => !c.parent_comment_id);
  const repliesOf = (id: string) => comments.filter(c => c.parent_comment_id === id);

  return (
    <div className="flex flex-col border-t border-[var(--border-color)] flex-shrink-0"
      style={{ maxHeight: '45vh', background: 'var(--background)' }}>
      <div className="flex items-center justify-between px-6 py-2.5 border-b border-[var(--border-color)] flex-shrink-0">
        <div className="flex items-center gap-2">
          <MessageCircle size={14} style={{ color: 'var(--text-secondary)' }} />
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Comments{comments.length > 0 ? ` (${comments.length})` : ''}
          </span>
        </div>
        <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--sidebar-hover)]" style={{ color: 'var(--text-tertiary)' }}>
          <X size={14} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 pb-2">
        {loading ? (
          <div className="flex items-center justify-center py-6">
            <div className="w-4 h-4 rounded-full border-2 animate-spin"
              style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
          </div>
        ) : topLevel.length === 0 ? (
          <div className="text-center py-6 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            No comments yet. Be the first!
          </div>
        ) : (
          topLevel.map(c => (
            <div key={c.id}>
              <CommentRow c={c} currentUserId={currentUserId} editing={editing} submitting={submitting}
                onSetEditing={setEditing} onSaveEdit={handleSaveEdit} onDelete={handleDelete}
                onReply={r => { setReplyTo(r); textareaRef.current?.focus(); }} />
              {repliesOf(c.id).map(r => (
                <CommentRow key={r.id} c={r} indent currentUserId={currentUserId} editing={editing} submitting={submitting}
                  onSetEditing={setEditing} onSaveEdit={handleSaveEdit} onDelete={handleDelete}
                  onReply={r2 => { setReplyTo(r2); textareaRef.current?.focus(); }} />
              ))}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <div className="flex-shrink-0 px-6 py-3 border-t border-[var(--border-color)]"
        style={{ background: 'color-mix(in srgb, var(--text-primary) 3%, transparent)' }}>
        {replyTo && (
          <div className="flex items-center gap-1.5 mb-1.5 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            <Reply size={11} />
            Replying to <strong style={{ color: 'var(--text-secondary)' }}>{replyTo.user_name}</strong>
            <button onClick={() => setReplyTo(null)} className="ml-1 hover:text-red-400"><X size={10} /></button>
          </div>
        )}
        <div className="flex gap-2 items-end">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(); } }}
            placeholder="Write a comment… (Enter to send)"
            rows={1}
            className="flex-1 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 outline-none resize-none"
            style={{ color: 'var(--text-primary)' }}
          />
          <button onClick={handleSubmit} disabled={!draft.trim() || submitting}
            className="flex-shrink-0 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-40"
            style={{ background: 'var(--primary)' }}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Tree ───────────────────────────────────────────────────────────────────────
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

// ── Tree item ──────────────────────────────────────────────────────────────────
interface TreeItemProps {
  node: NoteNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreateChild: (parentId: string, type?: 'page' | 'section') => void;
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
  const isSection = node.type === 'section';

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
          ${isSelected ? 'bg-[var(--sidebar-hover)]' : 'hover:bg-[var(--sidebar-hover)]'}
          ${isSection ? 'mt-1' : ''}`}
        style={{ paddingLeft: 4 + depth * 16 }}
        onClick={() => {
          if (!isSection) onSelect(node.id);
          else setExpanded(v => !v);
        }}
      >
        {/* Expand toggle */}
        <button
          onClick={e => { e.stopPropagation(); setExpanded(v => !v); }}
          className="flex items-center justify-center flex-shrink-0 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
          style={{ width: 18, height: 28, opacity: node.children.length > 0 ? 1 : 0.2, pointerEvents: node.children.length > 0 ? 'auto' : 'none' }}>
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>

        {/* Icon + title */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0 py-1">
          {isSection
            ? (expanded
                ? <FolderOpen size={14} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />
                : <Folder size={14} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />)
            : node.icon
              ? <span style={{ fontSize: 13, lineHeight: 1, flexShrink: 0 }}>{node.icon}</span>
              : <FileText size={13} className="flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} />}
          <span
            className={`text-sm truncate flex-1 ${isSelected ? 'font-medium' : ''} ${isSection ? 'font-semibold' : ''}`}
            style={{ color: isSelected ? 'var(--text-primary)' : isSection ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
            {node.title || (isSection ? 'New Section' : 'Untitled')}
          </span>
          {node.is_favorite === 1 && <Star size={10} className="text-yellow-400 flex-shrink-0" />}
        </div>

        {/* Actions */}
        <div className={`items-center flex-shrink-0 relative ${isMobile ? 'flex' : 'hidden group-hover:flex'}`}>
          <button
            onClick={e => { e.stopPropagation(); onCreateChild(node.id, 'page'); }}
            className="flex items-center justify-center rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
            style={{ width: 22, height: 22 }} title="New sub-page">
            <Plus size={12} />
          </button>
          <button
            onClick={e => { e.stopPropagation(); setShowMenu(v => !v); }}
            className="flex items-center justify-center rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
            style={{ width: 22, height: 22 }}>
            <MoreHorizontal size={12} />
          </button>

          {showMenu && (
            <div ref={menuRef}
              className="absolute right-0 top-full mt-1 z-50 rounded-xl shadow-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] py-1"
              style={{ minWidth: 192 }}>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onToggleFavorite(node.id, node.is_favorite); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] transition-colors">
                {node.is_favorite === 1 ? <StarOff size={13} /> : <Star size={13} />}
                {node.is_favorite === 1 ? 'Remove from favorites' : 'Add to favorites'}
              </button>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onCreateChild(node.id, 'page'); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] transition-colors">
                <FilePlus size={13} /> New sub-page
              </button>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onCreateChild(node.id, 'section'); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-hover)] transition-colors">
                <FolderPlus size={13} /> New sub-section
              </button>
              <div className="my-1 border-t border-[var(--border-color)]" />
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onDelete(node.id); }}
                className="flex items-center gap-2.5 px-3 py-2 w-full text-sm text-red-500 hover:bg-[color-mix(in_srgb,#ff3b30_8%,transparent)] transition-colors">
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Children */}
      {expanded && node.children.length > 0 && (
        <div>
          {node.children.map(child => (
            <NoteTreeItem
              key={child.id} node={child} depth={depth + 1}
              selectedId={selectedId} onSelect={onSelect}
              onCreateChild={onCreateChild} onDelete={onDelete}
              onToggleFavorite={onToggleFavorite} isMobile={isMobile}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────
function NotesPage() {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [currentUserId, setCurrentUserId] = useState('');

  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [currentNote, setCurrentNote] = useState<Note | null>(null);
  const [titleValue, setTitleValue] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Comments
  const [showComments, setShowComments] = useState(false);
  const [commentCount, setCommentCount] = useState(0);

  // Share
  const [showShareModal, setShowShareModal] = useState(false);
  const [noteShare, setNoteShare] = useState<NoteShare | null | undefined>(undefined);

  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const titleAreaRef = useRef<HTMLTextAreaElement>(null);
  const showToast = useCallback((msg: string) => setToast(msg), []);

  // Current user
  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then((u: { id?: string } | null) => { if (u?.id) setCurrentUserId(u.id); })
      .catch(() => {});
  }, []);

  // Responsive
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const update = () => { setIsMobile(mq.matches); if (mq.matches) setSidebarOpen(false); };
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

  // Load notes on workspace change
  useEffect(() => {
    if (!workspaceId) {
      setNotes([]); setLoading(false); setSelectedId(null); setCurrentNote(null); return;
    }
    setLoading(true); setNotes([]); setSelectedId(null); setCurrentNote(null); setTitleValue('');
    api.notes.list(workspaceId)
      .then(data => setNotes(data))
      .catch(() => showToast('Failed to load pages'))
      .finally(() => setLoading(false));
  }, [workspaceId, showToast]);

  // Load note on selection change
  useEffect(() => {
    if (!selectedId) {
      setCurrentNote(null); setTitleValue('');
      setNoteShare(undefined); setCommentCount(0); setShowComments(false);
      return;
    }
    setCurrentNote(null);
    setTitleValue('');
    setShowComments(false);
    setNoteShare(undefined);
    api.notes.get(selectedId)
      .then(n => { setCurrentNote(n); setTitleValue(n.title); })
      .catch(() => { setCurrentNote(null); setTitleValue(''); showToast('Failed to load page'); });
    api.notes.getComments(selectedId, 1, 1)
      .then(r => setCommentCount(r.total))
      .catch(() => {});
    api.notes.getShare(selectedId)
      .then(s => setNoteShare(s))
      .catch(() => setNoteShare(null));
  }, [selectedId, showToast]);

  // Debounced save
  const scheduleSave = useCallback((id: string, updates: Partial<Note>) => {
    const ex = saveTimers.current.get(id);
    if (ex) clearTimeout(ex);
    const t = setTimeout(async () => {
      saveTimers.current.delete(id);
      setSaving(true);
      try {
        const updated = await api.notes.update(id, updates);
        setNotes(prev => prev.map(n => n.id === id ? { ...n, ...updated } : n));
      } catch { showToast('Failed to save'); }
      finally { setSaving(false); }
    }, 800);
    saveTimers.current.set(id, t);
  }, [showToast]);

  const handleContentUpdate = useCallback((html: string) => {
    if (!currentNote) return;
    scheduleSave(currentNote.id, { content: html });
  }, [currentNote, scheduleSave]);

  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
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

  const handleCreateNote = useCallback(async (parentId?: string, type: 'page' | 'section' = 'page') => {
    if (!workspaceId) return;
    const siblingsCount = notes.filter(n => (n.parent_id ?? null) === (parentId ?? null)).length;
    try {
      const note = await api.notes.create({
        workspace_id: workspaceId,
        parent_id: parentId || null,
        sort_order: siblingsCount,
        type,
      });
      setNotes(prev => [...prev, note]);
      if (type === 'page') {
        setSelectedId(note.id);
        if (isMobile) setSidebarOpen(false);
      }
    } catch { showToast('Failed to create'); }
  }, [workspaceId, notes, isMobile, showToast]);

  const handleDeleteNote = useCallback(async (id: string) => {
    if (!confirm('Delete this page and all sub-pages? This cannot be undone.')) return;
    try {
      await api.notes.delete(id);
      const toRemove = new Set<string>();
      const collect = (nid: string) => {
        toRemove.add(nid);
        notes.filter(n => n.parent_id === nid).forEach(n => collect(n.id));
      };
      collect(id);
      setNotes(prev => prev.filter(n => !toRemove.has(n.id)));
      if (selectedId && toRemove.has(selectedId)) {
        setSelectedId(null); setCurrentNote(null); setTitleValue('');
      }
    } catch { showToast('Failed to delete'); }
  }, [notes, selectedId, showToast]);

  const handleToggleFavorite = useCallback(async (id: string, current: number) => {
    const newVal = current === 1 ? 0 : 1;
    try {
      const updated = await api.notes.update(id, { is_favorite: newVal });
      setNotes(prev => prev.map(n => n.id === id ? { ...n, ...updated } : n));
      if (currentNote?.id === id) setCurrentNote(prev => prev ? { ...prev, is_favorite: newVal } : null);
    } catch { showToast('Failed to update favorites'); }
  }, [currentNote, showToast]);

  const handleEmojiSelect = useCallback(async (emoji: string) => {
    if (!currentNote) return;
    setCurrentNote(prev => prev ? { ...prev, icon: emoji } : null);
    setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, icon: emoji } : n));
    try { await api.notes.update(currentNote.id, { icon: emoji }); }
    catch { showToast('Failed to update icon'); }
  }, [currentNote, showToast]);

  const handleAddCover = useCallback(async () => {
    if (!currentNote) return;
    const url = prompt('Paste a cover image URL (https://…):');
    if (!url) return;
    const trimmed = url.trim();
    if (!/^https:\/\//i.test(trimmed)) { showToast('Only https:// URLs are allowed'); return; }
    try {
      const updated = await api.notes.update(currentNote.id, { cover_url: trimmed });
      setCurrentNote(prev => prev ? { ...prev, ...updated } : null);
      setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, cover_url: trimmed } : n));
    } catch { showToast('Failed to set cover'); }
  }, [currentNote, showToast]);

  const handleRemoveCover = useCallback(async () => {
    if (!currentNote) return;
    try {
      const updated = await api.notes.update(currentNote.id, { cover_url: '' });
      setCurrentNote(prev => prev ? { ...prev, ...updated } : null);
      setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, cover_url: '' } : n));
    } catch { showToast('Failed to remove cover'); }
  }, [currentNote, showToast]);

  // Share
  const handleCreateShare = useCallback(async (opts: { is_public: number; can_edit: number }) => {
    if (!currentNote) return;
    try {
      const s = await api.notes.createShare(currentNote.id, opts);
      setNoteShare(s);
    } catch { showToast('Failed to create share link'); }
  }, [currentNote, showToast]);

  const handleRevokeShare = useCallback(async () => {
    if (!currentNote) return;
    try {
      await api.notes.deleteShare(currentNote.id);
      setNoteShare(null);
    } catch { showToast('Failed to revoke share link'); }
  }, [currentNote, showToast]);

  // Derived
  const filteredNotes = search.trim()
    ? notes.filter(n => n.title.toLowerCase().includes(search.toLowerCase()))
    : null;
  const tree = buildTree(filteredNotes ?? notes);
  const favorites = notes.filter(n => n.is_favorite === 1);

  const buildBreadcrumbs = (noteId: string): Note[] => {
    const crumbs: Note[] = [];
    const visited = new Set<string>();
    let cur: Note | undefined = notes.find(n => n.id === noteId);
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      crumbs.unshift(cur);
      cur = cur.parent_id ? notes.find(n => n.id === cur!.parent_id) : undefined;
    }
    return crumbs;
  };
  const breadcrumbs = currentNote ? buildBreadcrumbs(currentNote.id) : [];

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

      {showShareModal && currentNote && (
        <ShareModal
          note={currentNote}
          share={noteShare === undefined ? null : noteShare}
          onCreateShare={handleCreateShare}
          onRevokeShare={handleRevokeShare}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {isMobile && sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/30" style={{ backdropFilter: 'blur(2px)' }}
          onClick={() => setSidebarOpen(false)} />
      )}

      {/* ── Sidebar ─────────────────────────────────────────────────────── */}
      <aside
        className={`flex-shrink-0 flex flex-col border-r border-[var(--border-color)] overflow-hidden
          ${isMobile ? 'fixed left-0 top-0 bottom-0 z-40 shadow-2xl' : 'relative'}`}
        style={{
          width: isMobile ? 264 : (sidebarOpen ? 264 : 0),
          background: 'var(--sidebar)',
          transform: isMobile ? (sidebarOpen ? 'translateX(0)' : 'translateX(-100%)') : 'none',
          transition: isMobile ? 'transform 0.2s ease-out' : 'width 0.2s ease-out',
        }}>

        <div className="flex items-center gap-2 px-3 pt-4 pb-2 flex-shrink-0">
          <BookOpen size={15} style={{ color: 'var(--text-tertiary)' }} />
          <span className="text-sm font-semibold flex-1" style={{ color: 'var(--text-primary)' }}>Notes</span>
          <button onClick={() => handleCreateNote(undefined, 'section')}
            className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }} title="New section">
            <FolderPlus size={14} />
          </button>
          <button onClick={() => handleCreateNote()}
            className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }} title="New page">
            <FilePlus size={14} />
          </button>
          {isMobile && (
            <button onClick={() => setSidebarOpen(false)}
              className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)]"
              style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }}>
              <X size={14} />
            </button>
          )}
        </div>

        <div className="px-3 pb-2 flex-shrink-0">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)]"
            style={{ background: 'color-mix(in srgb, var(--text-primary) 5%, transparent)' }}>
            <Search size={12} className="flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search pages…"
              className="flex-1 bg-transparent text-sm outline-none min-w-0" style={{ color: 'var(--text-primary)' }} />
            {search && <button onClick={() => setSearch('')}><X size={11} style={{ color: 'var(--text-tertiary)' }} /></button>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <div className="w-5 h-5 rounded-full border-2 animate-spin"
                style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
            </div>
          ) : (
            <>
              {favorites.length > 0 && !search && (
                <div className="mb-3">
                  <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--text-tertiary)' }}>
                    <Star size={10} /> Favorites
                  </div>
                  {favorites.map(n => (
                    <button key={n.id} onClick={() => handleSelectNote(n.id)}
                      className={`flex items-center gap-1.5 w-full rounded-lg px-2 py-1.5 text-sm transition-colors text-left
                        ${selectedId === n.id ? 'bg-[var(--sidebar-hover)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                      style={{ color: selectedId === n.id ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                      {n.icon
                        ? <span style={{ fontSize: 13, flexShrink: 0 }}>{n.icon}</span>
                        : <FileText size={13} style={{ flexShrink: 0, color: 'var(--text-tertiary)' }} />}
                      <span className="truncate flex-1">{n.title || 'Untitled'}</span>
                    </button>
                  ))}
                  <div className="mt-2 mb-1 border-t border-[var(--border-color)]" />
                </div>
              )}

              <div className="px-2 py-1 mb-0.5">
                <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-tertiary)' }}>Pages</span>
              </div>

              {tree.length === 0 ? (
                <div className="text-center py-8 px-3">
                  <FileText size={22} className="mx-auto mb-2 opacity-25" style={{ color: 'var(--text-tertiary)' }} />
                  <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    {search ? 'No pages found' : 'No pages yet'}
                  </p>
                  {!search && (
                    <button onClick={() => handleCreateNote()}
                      className="mt-2 text-xs hover:underline" style={{ color: 'var(--primary)' }}>
                      Create first page
                    </button>
                  )}
                </div>
              ) : (
                tree.map(node => (
                  <NoteTreeItem
                    key={node.id} node={node} depth={0}
                    selectedId={selectedId} onSelect={handleSelectNote}
                    onCreateChild={handleCreateNote} onDelete={handleDeleteNote}
                    onToggleFavorite={handleToggleFavorite} isMobile={isMobile}
                  />
                ))
              )}
            </>
          )}
        </div>
      </aside>

      {/* ── Editor ──────────────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">

        {/* Topbar */}
        <div className="flex items-center justify-between px-3 sm:px-4 py-2 flex-shrink-0 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button onClick={() => setSidebarOpen(v => !v)}
              className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)] flex-shrink-0"
              style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}>
              <Menu size={17} />
            </button>

            {breadcrumbs.length > 0 && (
              <div className="flex items-center gap-1 text-sm min-w-0 overflow-x-auto"
                style={{ color: 'var(--text-tertiary)', scrollbarWidth: 'none' }}>
                {breadcrumbs.map((crumb, i) => (
                  <span key={crumb.id} className="flex items-center gap-1 flex-shrink-0">
                    {i > 0 && <span className="opacity-40">/</span>}
                    <button
                      onClick={() => handleSelectNote(crumb.id)}
                      className="hover:underline truncate"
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

          {currentNote && (
            <div className="flex items-center gap-0.5 flex-shrink-0 ml-2">
              {saving && <span className="text-xs mr-1 hidden sm:block" style={{ color: 'var(--text-tertiary)' }}>Saving…</span>}

              <button
                onClick={() => setShowShareModal(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ color: noteShare ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                <Share2 size={14} />
                <span className="hidden sm:inline">{noteShare ? 'Shared' : 'Share'}</span>
              </button>

              <button
                onClick={() => setShowComments(v => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--sidebar-hover)]
                  ${showComments ? 'bg-[var(--sidebar-hover)]' : ''}`}
                style={{ color: showComments ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                <MessageCircle size={14} />
                <span className="hidden sm:inline">{commentCount > 0 ? commentCount : 'Comment'}</span>
              </button>

              {!currentNote.cover_url && (
                <button onClick={handleAddCover}
                  className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }} title="Add cover">
                  <ImageIcon size={15} />
                </button>
              )}
              <button
                onClick={() => handleToggleFavorite(currentNote.id, currentNote.is_favorite)}
                className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ width: 32, height: 32 }}>
                {currentNote.is_favorite === 1
                  ? <Star size={15} className="text-yellow-400" />
                  : <Star size={15} style={{ color: 'var(--text-tertiary)' }} />}
              </button>
              <button
                onClick={() => handleDeleteNote(currentNote.id)}
                className="flex items-center justify-center rounded-lg transition-colors"
                style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
                onMouseEnter={e => (e.currentTarget.style.color = '#ef4444')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-tertiary)')}>
                <Trash2 size={15} />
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
                {loading ? 'Loading pages…' : 'Or create a new one'}
              </p>
            </div>
            {!loading && (
              <div className="flex gap-2">
                <button onClick={() => handleCreateNote()}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white hover:opacity-80 transition-opacity"
                  style={{ background: 'var(--primary)' }}>
                  <Plus size={15} /> New page
                </button>
                <button onClick={() => handleCreateNote(undefined, 'section')}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-colors hover:bg-[var(--sidebar-hover)] border border-[var(--border-color)]"
                  style={{ color: 'var(--text-secondary)' }}>
                  <FolderPlus size={15} /> New section
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Cover */}
            {currentNote.cover_url && (
              <div className="flex-shrink-0 relative group/cover" style={{ height: 180 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={currentNote.cover_url} alt="" className="w-full h-full object-cover" />
                <button onClick={handleRemoveCover}
                  className="absolute top-2 right-2 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-black/40 text-white hover:bg-black/60 transition-colors backdrop-blur-sm opacity-0 group-hover/cover:opacity-100 focus:opacity-100">
                  <X size={11} /> Remove cover
                </button>
              </div>
            )}

            {/* Scrollable */}
            <div className="flex-1 overflow-y-auto flex flex-col">
              <div className="min-h-full flex flex-col"
                style={{ padding: '12px 48px 40px', paddingRight: 'max(80px, env(safe-area-inset-right))' }}>

                {/* Emoji + title row */}
                <div className="flex items-center gap-3 mb-2">
                  <div className="relative inline-block flex-shrink-0">
                    <button
                      onClick={() => setShowEmojiPicker(v => !v)}
                      className="rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors p-1 leading-none"
                      style={{ fontSize: 30 }} title="Change icon">
                      {currentNote.icon || <span style={{ fontSize: 26, opacity: 0.2 }}>📄</span>}
                    </button>
                    {showEmojiPicker && (
                      <EmojiPicker
                        onSelect={handleEmojiSelect}
                        onClose={() => setShowEmojiPicker(false)}
                      />
                    )}
                  </div>

                  {/* Section badge */}
                  {currentNote.type === 'section' && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium"
                      style={{ background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }}>
                      <Folder size={11} /> Section
                    </div>
                  )}
                </div>

                {/* Title */}
                <textarea
                  ref={titleAreaRef}
                  value={titleValue}
                  onChange={handleTitleChange}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                  placeholder={currentNote.type === 'section' ? 'Section title' : 'Untitled'}
                  rows={1}
                  className="w-full bg-transparent outline-none font-bold leading-tight break-words resize-none overflow-hidden"
                  style={{ fontSize: 'clamp(26px, 5vw, 40px)', color: 'var(--text-primary)', marginBottom: 10 }}
                />

                <RichTextEditor
                  key={currentNote.id}
                  content={currentNote.content}
                  onUpdate={handleContentUpdate}
                  grow
                />
              </div>
            </div>

            {/* Comments */}
            {showComments && (
              <CommentsPanel
                noteId={currentNote.id}
                currentUserId={currentUserId}
                onClose={() => setShowComments(false)}
                onCountChange={setCommentCount}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function NotesPageWithGuard() {
  return <AuthGuard><NotesPage /></AuthGuard>;
}
