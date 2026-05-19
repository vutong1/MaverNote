'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen, ChevronDown, ChevronRight, ChevronLeft, FilePlus, Folder, FolderOpen,
  FolderPlus, MessageCircle, MoreHorizontal, Search, Share2, Star, StarOff,
  Trash2, Plus, FileText, X, Menu, Image as ImageIcon, Link2, Check,
  Pencil, Reply, Globe, Lock, AlignJustify,
} from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace } from '@/lib/workspace-context';
import { api } from '@/lib/api';
import type { Note, NoteComment, NoteShare } from '@/types';
import RichTextEditor from '@/components/RichTextEditor';
import { useEntityChangeListener } from '@/lib/use-entity-change';

// ── Toast ──────────────────────────────────────────────────────────────────────
function Toast({ msg, onDone }: { msg: string; onDone: () => void }) {
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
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
  note, share, onCreateShare, onRevokeShare, onClose,
}: {
  note: Note; share: NoteShare | null;
  onCreateShare: (opts: { is_public: number; can_edit: number }) => Promise<void>;
  onRevokeShare: () => Promise<void>; onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const shareUrl = share
    ? typeof window !== 'undefined' ? `${window.location.origin}/notes/share/${share.token}` : ''
    : null;
  const handleCopy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };
  const handleTogglePublic = async (val: number) => {
    setLoading(true);
    try { await onCreateShare({ is_public: val, can_edit: share?.can_edit ?? 0 }); }
    finally { setLoading(false); }
  };
  const handleRevoke = async () => {
    setLoading(true);
    try { await onRevokeShare(); } finally { setLoading(false); }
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
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)]" style={{ color: 'var(--text-tertiary)' }}>
            <X size={16} />
          </button>
        </div>
        <div className="flex items-center gap-3 p-3 rounded-xl border border-[var(--border-color)] mb-4"
          style={{ background: 'color-mix(in srgb, var(--text-primary) 4%, transparent)' }}>
          {note.icon ? <span style={{ fontSize: 20 }}>{note.icon}</span> : <FileText size={18} style={{ color: 'var(--text-tertiary)' }} />}
          <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>{note.title || 'Untitled'}</span>
        </div>
        <div className="flex items-center justify-between py-3 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2.5">
            <Globe size={16} style={{ color: 'var(--text-secondary)' }} />
            <div>
              <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Share link</div>
              <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>Create a link to share this page</div>
            </div>
          </div>
          <button onClick={() => isEnabled ? handleRevoke() : handleTogglePublic(1)} disabled={loading}
            className={`relative flex-shrink-0 w-10 h-6 rounded-full transition-colors duration-200 ${isEnabled ? 'bg-[var(--primary)]' : 'bg-gray-300'}`}>
            <span className={`absolute top-1 left-0 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${isEnabled ? 'translate-x-5' : 'translate-x-1'}`} />
          </button>
        </div>
        {isEnabled && (
          <>
            <div className="flex items-center justify-between py-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                {isPublic ? <Globe size={16} style={{ color: 'var(--text-secondary)' }} /> : <Lock size={16} style={{ color: 'var(--text-secondary)' }} />}
                <div>
                  <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{isPublic ? 'Public — anyone with link' : 'Workspace — members only'}</div>
                  <div className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{isPublic ? 'Anyone on the internet can view' : 'Only workspace members can view'}</div>
                </div>
              </div>
              <button onClick={() => handleTogglePublic(isPublic ? 0 : 1)} disabled={loading}
                className="text-xs px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors"
                style={{ color: 'var(--text-secondary)' }}>Switch</button>
            </div>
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

// ── Comments ───────────────────────────────────────────────────────────────────
function stringToColor(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 0xffffffff;
  return `hsl(${Math.abs(h) % 360}, 60%, 45%)`;
}
const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function CommentRow({
  c, indent, currentUserId, editing, submitting, onSetEditing, onSaveEdit, onDelete, onReply,
}: {
  c: NoteComment; indent?: boolean; currentUserId: string;
  editing: { id: string; content: string } | null; submitting: boolean;
  onSetEditing: (v: { id: string; content: string } | null) => void;
  onSaveEdit: () => void; onDelete: (id: string) => void; onReply: (c: NoteComment) => void;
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
            <textarea value={editing.content}
              onChange={e => onSetEditing({ ...editing, content: e.target.value })}
              className="w-full text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] p-2 outline-none resize-none"
              style={{ color: 'var(--text-primary)' }} rows={2} autoFocus />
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
                <button onClick={() => onReply(c)} className="flex items-center gap-1 text-[11px] hover:underline"
                  style={{ color: 'var(--text-tertiary)' }}><Reply size={11} /> Reply</button>
              )}
              {isOwn && (
                <>
                  <button onClick={() => onSetEditing({ id: c.id, content: c.content })}
                    className="flex items-center gap-1 text-[11px] hover:underline"
                    style={{ color: 'var(--text-tertiary)' }}><Pencil size={10} /> Edit</button>
                  <button onClick={() => onDelete(c.id)}
                    className="flex items-center gap-1 text-[11px] hover:underline text-red-400">
                    <Trash2 size={10} /> Delete</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CommentsPanel({ noteId, currentUserId, onClose, onCountChange }: {
  noteId: string; currentUserId: string; onClose: () => void; onCountChange: (n: number) => void;
}) {
  const [comments, setComments] = useState<NoteComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<NoteComment | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setLoading(true);
    api.notes.getComments(noteId)
      .then(r => { setComments(r.comments); onCountChange(r.total); })
      .catch(() => {}).finally(() => setLoading(false));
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
      setDraft(''); setReplyTo(null);
    } catch { /* silent */ } finally { setSubmitting(false); }
  };
  const handleSaveEdit = async () => {
    if (!editing || !editing.content.trim() || submitting) return;
    setSubmitting(true);
    try {
      const updated = await api.notes.editComment(editing.id, editing.content.trim());
      setComments(prev => prev.map(c => c.id === editing.id ? { ...c, ...updated } : c));
      setEditing(null);
    } catch { /* silent */ } finally { setSubmitting(false); }
  };
  const handleDelete = async (id: string) => {
    if (!confirm('Delete this comment?')) return;
    try {
      await api.notes.deleteComment(id);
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
          <div className="text-center py-6 text-xs" style={{ color: 'var(--text-tertiary)' }}>No comments yet. Be the first!</div>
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
          <textarea ref={textareaRef} value={draft} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(); } }}
            placeholder="Write a comment… (Enter to send)" rows={1}
            className="flex-1 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--background)] px-3 py-2 outline-none resize-none"
            style={{ color: 'var(--text-primary)' }} />
          <button onClick={handleSubmit} disabled={!draft.trim() || submitting}
            className="flex-shrink-0 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-40"
            style={{ background: 'var(--primary)' }}>Send</button>
        </div>
      </div>
    </div>
  );
}

// ── Document Outline Panel ────────────────────────────────────────────────────
function DocumentOutlinePanel({
  headings,
  onNavigate,
  onClose,
}: {
  headings: { level: 1 | 2 | 3; text: string; idx: number }[];
  onNavigate: (idx: number) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="flex-shrink-0 flex flex-col border-l border-[var(--border-color)] overflow-hidden"
      style={{ width: 220, background: 'var(--sidebar)' }}
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-color)] flex-shrink-0">
        <div className="flex items-center gap-2">
          <AlignJustify size={13} style={{ color: 'var(--text-tertiary)' }} />
          <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Outline</span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ color: 'var(--text-tertiary)' }}
        >
          <X size={12} />
        </button>
      </div>
      {headings.length === 0 ? (
        <div className="flex-1 flex items-center justify-center px-4 py-6">
          <p className="text-xs text-center leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
            No headings found.<br />Add headings to navigate.
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto py-2 px-1">
          {headings.map((h) => (
            <button
              key={h.idx}
              onClick={() => onNavigate(h.idx)}
              className="w-full text-left py-1 px-2 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors flex items-center gap-1.5 min-w-0"
              style={{
                paddingLeft: 8 + (h.level - 1) * 12,
                color: 'var(--text-secondary)',
                fontWeight: h.level === 1 ? 600 : h.level === 2 ? 500 : 400,
              }}
              title={h.text}
            >
              <span className="opacity-40 font-mono flex-shrink-0" style={{ fontSize: 9 }}>H{h.level}</span>
              <span className="truncate" style={{ fontSize: h.level === 1 ? '12px' : '11px' }}>{h.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function extractPreview(html: string): string {
  if (!html) return '';
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function fmtRelTime(s: string): string {
  const diff = Date.now() - new Date(s).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ── Pane 1 Sidebar Item ────────────────────────────────────────────────────────
interface SidebarItemProps {
  note: Note;
  notes: Note[];
  depth: number;
  paneTwoRootId: string | null;
  selectedId: string | null;
  onSelectNote: (id: string) => void;
  onCreateChild: (parentId: string, type: 'page' | 'section') => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, current: number) => void;
  onRename: (id: string, title: string) => void;
  draggingId: string | null;
  dropTargetId: string | null;
  dropPosition: 'before' | 'after' | 'into' | null;
  onDragStart: (id: string, type: 'page' | 'section') => void;
  onDragOver: (e: React.DragEvent, targetId: string, noteType: 'page' | 'section') => void;
  onDrop: (e: React.DragEvent, targetId: string) => void;
  onDragEnd: () => void;
}

function SidebarItem({
  note, notes, depth, paneTwoRootId, selectedId,
  onSelectNote, onCreateChild, onDelete, onToggleFavorite, onRename,
  draggingId, dropTargetId, dropPosition,
  onDragStart, onDragOver, onDrop, onDragEnd,
}: SidebarItemProps) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [showMenu, setShowMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const editInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isSection = note.type === 'section';
  const children = notes
    .filter(n => n.parent_id === note.id)
    .sort((a, b) => a.sort_order - b.sort_order);
  const isActivePane2 = paneTwoRootId === note.id;
  const isSelectedEdit = selectedId === note.id && !isSection;
  const isDragging = draggingId === note.id;
  const isDropTarget = dropTargetId === note.id;

  useEffect(() => {
    if (!showMenu) return;
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showMenu]);

  useEffect(() => {
    if (editing) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editing]);

  const startEditing = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditValue(note.title || '');
    setEditing(true);
    setShowMenu(false);
  };

  const commitEdit = () => {
    const trimmed = editValue.trim();
    setEditing(false);
    if (trimmed && trimmed !== note.title) onRename(note.id, trimmed);
  };

  return (
    <div>
      {isDropTarget && dropPosition === 'before' && (
        <div className="h-0.5 mx-2 my-px rounded-full" style={{ background: 'var(--primary)' }} />
      )}
      <div
        draggable={!editing}
        onDragStart={e => { e.stopPropagation(); onDragStart(note.id, note.type as 'page' | 'section'); }}
        onDragOver={e => { e.preventDefault(); e.stopPropagation(); onDragOver(e, note.id, note.type as 'page' | 'section'); }}
        onDrop={e => { e.preventDefault(); e.stopPropagation(); onDrop(e, note.id); }}
        onDragEnd={onDragEnd}
        onClick={() => { if (editing) return; onSelectNote(note.id); if (isSection) setExpanded(true); }}
        className={[
          'group flex items-center gap-0.5 rounded-md cursor-pointer select-none transition-colors pr-1',
          isDragging ? 'opacity-40' : '',
          isActivePane2 && isSection
            ? 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]'
            : isSelectedEdit
              ? 'bg-[var(--sidebar-hover)]'
              : 'hover:bg-[var(--sidebar-hover)]',
          isDropTarget && dropPosition === 'into' ? 'ring-1 ring-inset ring-[var(--primary)]' : '',
        ].join(' ')}
        style={{ paddingLeft: 4 + depth * 12 }}>

        {/* Expand toggle — only active for sections */}
        <button
          onClick={e => { e.stopPropagation(); if (isSection) setExpanded(v => !v); }}
          className="flex items-center justify-center flex-shrink-0 rounded transition-colors"
          style={{ width: 16, height: 24, opacity: isSection && children.length > 0 ? 1 : 0.15, color: 'var(--text-tertiary)', pointerEvents: isSection && children.length > 0 ? 'auto' : 'none' }}>
          {expanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
        </button>

        {/* Icon */}
        <span className="flex-shrink-0 flex items-center justify-center" style={{ width: 14 }}>
          {isSection
            ? (expanded
                ? <FolderOpen size={12} style={{ color: 'var(--primary)' }} />
                : <Folder size={12} style={{ color: 'var(--primary)' }} />)
            : note.icon
              ? <span style={{ fontSize: 11, lineHeight: 1 }}>{note.icon}</span>
              : <FileText size={11} style={{ color: 'var(--text-tertiary)' }} />}
        </span>

        {/* Title */}
        {editing ? (
          <input
            ref={editInputRef}
            value={editValue}
            onChange={e => setEditValue(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
              if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); }
            }}
            onClick={e => e.stopPropagation()}
            className="flex-1 min-w-0 bg-transparent outline-none border-b text-[13px] py-0.5 pl-1"
            style={{
              borderColor: 'var(--primary)',
              color: 'var(--text-primary)',
              fontWeight: isSection ? 500 : 400,
            }}
          />
        ) : (
          <span
            className={`text-[13px] truncate flex-1 py-0.5 pl-1 ${isSection ? 'font-medium' : ''}`}
            onDoubleClick={startEditing}
            style={{
              color: isActivePane2 && isSection
                ? 'var(--primary)'
                : isSelectedEdit
                  ? 'var(--text-primary)'
                  : 'var(--text-secondary)',
            }}>
            {note.title || (isSection ? 'New Section' : 'Untitled')}
          </span>
        )}

        {note.is_favorite === 1 && <Star size={9} className="text-yellow-400 flex-shrink-0 mr-0.5" />}

        {/* Actions */}
        <div className="hidden group-hover:flex items-center flex-shrink-0 relative">
          <button
            onClick={e => { e.stopPropagation(); onCreateChild(note.id, 'page'); }}
            className="flex items-center justify-center rounded transition-colors"
            style={{ width: 18, height: 18, color: 'var(--text-tertiary)' }} title="Add page">
            <Plus size={10} />
          </button>
          <button
            onClick={e => { e.stopPropagation(); setShowMenu(v => !v); }}
            className="flex items-center justify-center rounded transition-colors"
            style={{ width: 18, height: 18, color: 'var(--text-tertiary)' }}>
            <MoreHorizontal size={10} />
          </button>
          {showMenu && (
            <div ref={menuRef}
              className="absolute right-0 top-full mt-1 z-50 rounded-xl shadow-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] py-1"
              style={{ minWidth: 180 }}>
              <button
                onClick={startEditing}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]">
                <Pencil size={13} /> Rename
              </button>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onToggleFavorite(note.id, note.is_favorite); }}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]">
                {note.is_favorite === 1 ? <StarOff size={13} /> : <Star size={13} />}
                {note.is_favorite === 1 ? 'Unfavorite' : 'Favorite'}
              </button>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onCreateChild(note.id, 'page'); }}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]">
                <FilePlus size={13} /> New sub-page
              </button>
              {isSection && (
                <button
                  onClick={e => { e.stopPropagation(); setShowMenu(false); onCreateChild(note.id, 'section'); }}
                  className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]">
                  <FolderPlus size={13} /> New sub-section
                </button>
              )}
              <div className="my-0.5 border-t border-[var(--border-color)]" />
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onDelete(note.id); }}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-red-500 hover:bg-[color-mix(in_srgb,#ef4444_8%,transparent)]">
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </div>
      </div>
      {isDropTarget && dropPosition === 'after' && (
        <div className="h-0.5 mx-2 my-px rounded-full" style={{ background: 'var(--primary)' }} />
      )}
      {/* Only sections expand to show children in sidebar; pages show sub-pages in Pane 2 */}
      {isSection && expanded && children.length > 0 && (
        <div>
          {children.map(child => (
            <SidebarItem
              key={child.id} note={child} notes={notes} depth={depth + 1}
              paneTwoRootId={paneTwoRootId} selectedId={selectedId}
              onSelectNote={onSelectNote} onCreateChild={onCreateChild}
              onDelete={onDelete} onToggleFavorite={onToggleFavorite} onRename={onRename}
              draggingId={draggingId} dropTargetId={dropTargetId} dropPosition={dropPosition}
              onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop} onDragEnd={onDragEnd}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Pane 2 List Item ───────────────────────────────────────────────────────────
function PageListItem({
  note, notes, isSelected, selectedId, onSelect, onSelectChild, onDrillInto, onDelete, onToggleFavorite, depth,
}: {
  note: Note; notes: Note[]; isSelected: boolean; selectedId: string | null; depth?: number;
  onSelect: (id: string) => void;
  onSelectChild?: (id: string) => void;
  onDrillInto: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, current: number) => void;
}) {
  const itemDepth = depth ?? 0;
  const [showMenu, setShowMenu] = useState(false);
  const [subExpanded, setSubExpanded] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const children = notes.filter(n => n.parent_id === note.id).sort((a, b) => a.sort_order - b.sort_order);
  const childCount = children.length;
  const isSection = note.type === 'section';
  const hasSubPages = !isSection && childCount > 0;
  const preview = !isSection ? extractPreview(note.content) : null;

  // Auto-expand when this item becomes selected and has sub-pages
  useEffect(() => {
    if (!isSelected || !hasSubPages) return;
    queueMicrotask(() => setSubExpanded(true));
  }, [isSelected, hasSubPages]);

  useEffect(() => {
    if (!showMenu) return;
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [showMenu]);

  const paddingLeft = 16 + itemDepth * 16;

  return (
    <div>
      <div
        className={[
          'group relative flex flex-col py-3 cursor-pointer border-b border-[var(--border-color)] transition-colors',
          isSelected
            ? 'bg-[color-mix(in_srgb,var(--primary)_6%,var(--background))]'
            : 'hover:bg-[var(--sidebar-hover)]',
        ].join(' ')}
        style={{ paddingLeft, paddingRight: 16 }}
        onClick={() => isSection ? onDrillInto(note.id) : onSelect(note.id)}>

        {/* Selected left border */}
        {isSelected && (
          <div className="absolute left-0 top-0 bottom-0 w-[3px] rounded-r-sm"
            style={{ background: 'var(--primary)' }} />
        )}

        {/* Title row */}
        <div className="flex items-center gap-1.5 min-w-0 pr-12">
          {/* Sub-page expand toggle */}
          {hasSubPages && (
            <button
              onClick={e => { e.stopPropagation(); setSubExpanded(v => !v); }}
              className="flex-shrink-0 flex items-center justify-center rounded transition-colors hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]"
              style={{ width: 16, height: 16, color: 'var(--text-tertiary)' }}>
              {subExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            </button>
          )}
          {note.icon
            ? <span className="flex-shrink-0 leading-none" style={{ fontSize: 13 }}>{note.icon}</span>
            : isSection
              ? <Folder size={12} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />
              : null}
          <span className="flex-1 text-sm font-medium truncate"
            style={{ color: 'var(--text-primary)' }}>
            {note.title || (isSection ? 'New Section' : 'Untitled')}
          </span>
          {note.is_favorite === 1 && (
            <Star size={10} className="flex-shrink-0 text-yellow-400" />
          )}
        </div>

        {/* Preview / sub-count + date row */}
        <div className="flex items-center justify-between gap-2 mt-0.5 min-w-0 pr-12">
          <span className="text-xs truncate flex-1"
            style={{ color: 'var(--text-tertiary)' }}>
            {isSection
              ? `${childCount} page${childCount !== 1 ? 's' : ''}`
              : hasSubPages
                ? `${childCount} sub-page${childCount !== 1 ? 's' : ''}`
                : (preview || <span style={{ fontStyle: 'italic' }}>No content</span>)}
          </span>
          <span className="text-xs flex-shrink-0"
            style={{ color: 'var(--text-tertiary)' }}>
            {fmtRelTime(note.updated_at)}
          </span>
        </div>

        {/* Hover actions */}
        <div className="absolute right-2 top-2 hidden group-hover:flex items-center gap-0.5">
          {isSection && (
            <button
              onClick={e => { e.stopPropagation(); onDrillInto(note.id); }}
              className="p-1 rounded-lg hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
              title="Open section"
              style={{ color: 'var(--text-tertiary)' }}>
              <ChevronRight size={12} />
            </button>
          )}
          <button
            onClick={e => { e.stopPropagation(); setShowMenu(v => !v); }}
            className="p-1 rounded-lg transition-colors hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]"
            style={{ color: 'var(--text-tertiary)' }}>
            <MoreHorizontal size={13} />
          </button>
          {showMenu && (
            <div ref={menuRef}
              className="absolute right-0 top-full mt-1 z-50 rounded-xl shadow-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] py-1"
              style={{ minWidth: 180 }}>
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onToggleFavorite(note.id, note.is_favorite); }}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)]">
                {note.is_favorite === 1 ? <StarOff size={13} /> : <Star size={13} />}
                {note.is_favorite === 1 ? 'Unfavorite' : 'Favorite'}
              </button>
              <div className="my-0.5 border-t border-[var(--border-color)]" />
              <button
                onClick={e => { e.stopPropagation(); setShowMenu(false); onDelete(note.id); }}
                className="flex items-center gap-2 px-3 py-1.5 w-full text-sm text-red-500 hover:bg-[color-mix(in_srgb,#ef4444_8%,transparent)]">
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Accordion: sub-pages — use onSelectChild so pane 2 list stays unchanged */}
      {hasSubPages && subExpanded && (
        <div className="border-l-2 border-[var(--border-color)] ml-4">
          {children.map(child => (
            <PageListItem
              key={child.id} note={child} notes={notes}
              isSelected={selectedId === child.id}
              selectedId={selectedId}
              onSelect={onSelectChild ?? onSelect}
              onSelectChild={onSelectChild ?? onSelect}
              onDrillInto={onDrillInto}
              onDelete={onDelete} onToggleFavorite={onToggleFavorite}
              depth={(itemDepth) + 1}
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
  const [editingCrumbId, setEditingCrumbId] = useState<string | null>(null);
  const [editingCrumbValue, setEditingCrumbValue] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [pane2Open, setPane2Open] = useState(true);

  // 3-pane: what is shown in pane 2
  const [paneTwoRootId, setPaneTwoRootId] = useState<string | null>(null);
  const [paneTwoStack, setPaneTwoStack] = useState<(string | null)[]>([null]);

  // Comments
  const [showComments, setShowComments] = useState(false);
  const [commentCount, setCommentCount] = useState(0);

  // Share
  const [showShareModal, setShowShareModal] = useState(false);
  const [noteShare, setNoteShare] = useState<NoteShare | null | undefined>(undefined);

  // DnD
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingType, setDraggingType] = useState<'page' | 'section' | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after' | 'into' | null>(null);

  // Document outline
  const [showOutline, setShowOutline] = useState(false);
  const [docHeadings, setDocHeadings] = useState<{ level: 1 | 2 | 3; text: string; idx: number }[]>([]);
  const editorScrollRef = useRef<HTMLDivElement>(null);

  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const titleAreaRef = useRef<HTMLInputElement>(null);
  const showToast = useCallback((msg: string) => setToast(msg), []);

  const extractDocHeadings = useCallback((html: string) => {
    if (!html) { setDocHeadings([]); return; }
    // Use regex to avoid setting innerHTML on a detached node (safer, no onerror side-effects)
    const items: { level: 1 | 2 | 3; text: string; idx: number }[] = [];
    let i = 0;
    const re = /<h([123])[^>]*>([\s\S]*?)<\/h\1>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const level = parseInt(m[1], 10) as 1 | 2 | 3;
      // Strip any inner HTML tags (e.g. <strong>, <em>) to get plain text
      const text = m[2].replace(/<[^>]+>/g, '').trim();
      if (text) items.push({ level, text, idx: i++ });
    }
    setDocHeadings(items);
  }, []);

  const scrollToHeading = useCallback((idx: number) => {
    if (!editorScrollRef.current) return;
    const headings = editorScrollRef.current.querySelectorAll('h1, h2, h3');
    const el = headings[idx];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then((u: { id?: string } | null) => { if (u?.id) setCurrentUserId(u.id); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const update = () => { setIsMobile(mq.matches); if (mq.matches) setSidebarOpen(false); };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setNotes([]); setLoading(false); setSelectedId(null); setCurrentNote(null); return;
    }
    setLoading(true); setNotes([]); setSelectedId(null); setCurrentNote(null); setTitleValue('');
    setPaneTwoRootId(null); setPaneTwoStack([null]);
    api.notes.list(workspaceId)
      .then(data => setNotes(data))
      .catch(() => showToast('Failed to load pages'))
      .finally(() => setLoading(false));
  }, [workspaceId, showToast]);

  // Real-time sync: refresh notes list when AI or another session creates/updates/deletes a doc
  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'doc' && workspaceId) {
      api.notes.list(workspaceId).then(data => setNotes(data)).catch(() => {});
    }
  });

  useEffect(() => {
    if (!selectedId) {
      setCurrentNote(null); setTitleValue('');
      setNoteShare(undefined); setCommentCount(0); setShowComments(false);
      return;
    }
    setCurrentNote(null); setTitleValue(''); setShowComments(false); setNoteShare(undefined);
    api.notes.get(selectedId)
      .then(n => { setCurrentNote(n); setTitleValue(n.title); })
      .catch(() => { setCurrentNote(null); setTitleValue(''); showToast('Failed to load page'); });
    api.notes.getComments(selectedId, 1, 1)
      .then(r => setCommentCount(r.total)).catch(() => {});
    api.notes.getShare(selectedId)
      .then(s => setNoteShare(s)).catch(() => setNoteShare(null));
  }, [selectedId, showToast]);

  // Extract headings when a note is loaded
  useEffect(() => {
    extractDocHeadings(currentNote?.content || '');
  }, [currentNote?.id, extractDocHeadings]); // eslint-disable-line react-hooks/exhaustive-deps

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
    extractDocHeadings(html);
  }, [currentNote, scheduleSave, extractDocHeadings]);

  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.replace(/\n/g, '');
    setTitleValue(val);
    if (!currentNote) return;
    const title = val.trim() || 'Untitled';
    setNotes(prev => prev.map(n => n.id === currentNote.id ? { ...n, title } : n));
    scheduleSave(currentNote.id, { title });
  }, [currentNote, scheduleSave]);

  const handleSelectNote = useCallback((id: string) => {
    const note = notes.find(n => n.id === id);
    if (!note) return;
    setSelectedId(id);
    if (isMobile) setSidebarOpen(false);
    if (note.type === 'section') {
      // Show section children in pane 2
      setPaneTwoRootId(id);
      setPaneTwoStack(prev => [...prev, id]);
    } else {
      // Show siblings (parent's children) in pane 2
      const parentId = note.parent_id ?? null;
      setPaneTwoRootId(parentId);
      setPaneTwoStack([null, ...(parentId ? [parentId] : [])]);
    }
  }, [notes, isMobile]);

  // Select a sub-page without changing what's displayed in Pane 2
  const handleSelectSubNote = useCallback((id: string) => {
    setSelectedId(id);
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  const handleDrillInto = useCallback((id: string) => {
    setPaneTwoRootId(id);
    setPaneTwoStack(prev => [...prev, id]);
  }, []);

  const handlePaneTwoBack = useCallback(() => {
    setPaneTwoStack(prev => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      setPaneTwoRootId(next[next.length - 1]);
      return next;
    });
  }, []);

  const handleCreateNote = useCallback(async (parentId?: string | null, type: 'page' | 'section' = 'page') => {
    if (!workspaceId) return;
    const effectiveParentId = parentId ?? null;
    const siblingsCount = notes.filter(n => (n.parent_id ?? null) === effectiveParentId).length;
    try {
      const note = await api.notes.create({
        workspace_id: workspaceId,
        parent_id: effectiveParentId,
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
      if (paneTwoRootId && toRemove.has(paneTwoRootId)) {
        setPaneTwoRootId(null); setPaneTwoStack([null]);
      }
    } catch { showToast('Failed to delete'); }
  }, [notes, selectedId, paneTwoRootId, showToast]);

  const handleRenameNote = useCallback(async (id: string, title: string) => {
    setNotes(prev => prev.map(n => n.id === id ? { ...n, title } : n));
    if (currentNote?.id === id) {
      setCurrentNote(prev => prev ? { ...prev, title } : null);
      setTitleValue(title);
    }
    try { await api.notes.update(id, { title }); }
    catch { showToast('Failed to rename'); }
  }, [currentNote, showToast]);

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

  const handleCreateShare = useCallback(async (opts: { is_public: number; can_edit: number }) => {
    if (!currentNote) return;
    try {
      const s = await api.notes.createShare(currentNote.id, opts);
      setNoteShare(s);
    } catch { showToast('Failed to create share link'); }
  }, [currentNote, showToast]);

  const handleRevokeShare = useCallback(async () => {
    if (!currentNote) return;
    try { await api.notes.deleteShare(currentNote.id); setNoteShare(null); }
    catch { showToast('Failed to revoke share link'); }
  }, [currentNote, showToast]);

  // ── Drag and drop ────────────────────────────────────────────────────────────
  const handleDragStart = useCallback((id: string, type: 'page' | 'section') => {
    setDraggingId(id);
    setDraggingType(type);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, targetId: string, targetType: 'page' | 'section') => {
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / rect.height;
    let pos: 'before' | 'after' | 'into';
    if (targetType === 'section' && ratio > 0.25 && ratio < 0.75) pos = 'into';
    else if (ratio < 0.5) pos = 'before';
    else pos = 'after';
    setDropTargetId(targetId);
    setDropPosition(pos);
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    if (!draggingId || draggingId === targetId || !dropPosition) return;

    const draggingNote = notes.find(n => n.id === draggingId);
    const targetNote = notes.find(n => n.id === targetId);
    if (!draggingNote || !targetNote) return;

    // Rule: sections cannot go into pages
    if (draggingNote.type === 'section' && targetNote.type === 'page' && dropPosition === 'into') {
      setDraggingId(null); setDraggingType(null); setDropTargetId(null); setDropPosition(null);
      return;
    }

    let newParentId: string | null;
    let newSortOrder: number;

    if (dropPosition === 'into') {
      newParentId = targetId;
      newSortOrder = notes.filter(n => n.parent_id === targetId).length;
    } else {
      newParentId = targetNote.parent_id ?? null;
      const siblings = notes
        .filter(n => (n.parent_id ?? null) === newParentId && n.id !== draggingId)
        .sort((a, b) => a.sort_order - b.sort_order);
      const idx = siblings.findIndex(n => n.id === targetId);
      newSortOrder = dropPosition === 'before'
        ? (idx >= 0 ? idx : 0)
        : (idx >= 0 ? idx + 1 : siblings.length);
    }

    setNotes(prev => prev.map(n =>
      n.id === draggingId ? { ...n, parent_id: newParentId, sort_order: newSortOrder } : n
    ));
    setDraggingId(null); setDraggingType(null); setDropTargetId(null); setDropPosition(null);

    try {
      await api.notes.update(draggingId, { parent_id: newParentId, sort_order: newSortOrder });
    } catch {
      showToast('Failed to move');
      api.notes.list(workspaceId).then(data => setNotes(data)).catch(() => {});
    }
  }, [draggingId, draggingType, dropPosition, notes, workspaceId, showToast]);

  const handleDragEnd = useCallback(() => {
    setDraggingId(null); setDraggingType(null); setDropTargetId(null); setDropPosition(null);
  }, []);

  // ── Derived ──────────────────────────────────────────────────────────────────
  const filteredNotes = search.trim()
    ? notes.filter(n => n.title.toLowerCase().includes(search.toLowerCase()))
    : null;

  const rootNotes = (filteredNotes ?? notes)
    .filter(n => !n.parent_id)
    .sort((a, b) => a.sort_order - b.sort_order);

  const paneTwoNotes = paneTwoRootId === null
    ? rootNotes
    : notes.filter(n => n.parent_id === paneTwoRootId).sort((a, b) => a.sort_order - b.sort_order);

  const paneTwoRootNote = paneTwoRootId ? notes.find(n => n.id === paneTwoRootId) : null;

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

  const P1 = 220;
  const P2 = 270;

  return (
    <div className="flex overflow-hidden" style={{ height: '100dvh', background: 'var(--background)' }}>
      {toast && <Toast msg={toast} onDone={() => setToast(null)} />}

      {showShareModal && currentNote && (
        <ShareModal
          note={currentNote} share={noteShare === undefined ? null : noteShare}
          onCreateShare={handleCreateShare} onRevokeShare={handleRevokeShare}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {isMobile && sidebarOpen && (
        <div className="fixed inset-0 z-30 bg-black/30" style={{ backdropFilter: 'blur(2px)' }}
          onClick={() => setSidebarOpen(false)} />
      )}

      {/* ── Pane 1: Sidebar ─────────────────────────────────────────────── */}
      <aside
        className={`flex-shrink-0 flex flex-col border-r border-[var(--border-color)] overflow-hidden
          ${isMobile ? 'fixed left-0 top-0 bottom-0 z-40 shadow-2xl' : 'relative'}`}
        style={{
          width: isMobile ? 240 : (sidebarOpen ? P1 : 0),
          background: 'var(--sidebar)',
          transform: isMobile ? (sidebarOpen ? 'translateX(0)' : 'translateX(-100%)') : 'none',
          transition: isMobile ? 'transform 0.2s ease-out' : 'width 0.2s ease-out',
        }}>

        <div className="flex items-center gap-1.5 px-3 pt-4 pb-2 flex-shrink-0">
          <BookOpen size={14} style={{ color: 'var(--text-tertiary)' }} />
          <span className="text-sm font-semibold flex-1" style={{ color: 'var(--text-primary)' }}>Notes</span>
          <button onClick={() => handleCreateNote(null, 'section')} title="New section"
            className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ width: 24, height: 24, color: 'var(--text-tertiary)' }}>
            <FolderPlus size={13} />
          </button>
          <button onClick={() => handleCreateNote()} title="New page"
            className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
            style={{ width: 24, height: 24, color: 'var(--text-tertiary)' }}>
            <FilePlus size={13} />
          </button>
          {isMobile && (
            <button onClick={() => setSidebarOpen(false)}
              className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)]"
              style={{ width: 24, height: 24, color: 'var(--text-tertiary)' }}>
              <X size={13} />
            </button>
          )}
        </div>

        <div className="px-3 pb-2 flex-shrink-0">
          <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--border-color)]"
            style={{ background: 'color-mix(in srgb, var(--text-primary) 5%, transparent)' }}>
            <Search size={11} className="flex-shrink-0" style={{ color: 'var(--text-tertiary)' }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search…"
              className="flex-1 bg-transparent text-xs outline-none min-w-0" style={{ color: 'var(--text-primary)' }} />
            {search && <button onClick={() => setSearch('')}><X size={10} style={{ color: 'var(--text-tertiary)' }} /></button>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <div className="w-4 h-4 rounded-full border-2 animate-spin"
                style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
            </div>
          ) : (
            <>
              {/* Favorites */}
              {favorites.length > 0 && !search && (
                <div className="mb-2">
                  <div className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--text-tertiary)' }}>
                    <Star size={9} /> Favorites
                  </div>
                  {favorites.map(n => (
                    <button key={n.id} onClick={() => handleSelectNote(n.id)}
                      className={`flex items-center gap-1.5 w-full rounded-lg px-2 py-1.5 text-xs transition-colors text-left
                        ${selectedId === n.id ? 'bg-[var(--sidebar-hover)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                      style={{ color: selectedId === n.id ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                      {n.icon ? <span style={{ fontSize: 12, flexShrink: 0 }}>{n.icon}</span>
                        : <FileText size={11} style={{ flexShrink: 0, color: 'var(--text-tertiary)' }} />}
                      <span className="truncate flex-1">{n.title || 'Untitled'}</span>
                    </button>
                  ))}
                  <div className="mt-1.5 mb-1 border-t border-[var(--border-color)]" />
                </div>
              )}

              {/* All pages shortcut */}
              <button
                onClick={() => { setPaneTwoRootId(null); setPaneTwoStack([null]); }}
                className={`flex items-center gap-1.5 w-full px-2 py-1.5 rounded-lg text-[10px] font-semibold uppercase tracking-wider transition-colors mb-1
                  ${paneTwoRootId === null ? 'text-[var(--primary)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                style={{ color: paneTwoRootId === null ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                <BookOpen size={10} /> All Pages
              </button>

              {/* Tree */}
              {rootNotes.length === 0 ? (
                <div className="text-center py-6 px-3">
                  <FileText size={20} className="mx-auto mb-2 opacity-20" style={{ color: 'var(--text-tertiary)' }} />
                  <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                    {search ? 'No pages found' : 'No pages yet'}
                  </p>
                </div>
              ) : (
                rootNotes.map(note => (
                  <SidebarItem
                    key={note.id} note={note} notes={notes} depth={0}
                    paneTwoRootId={paneTwoRootId} selectedId={selectedId}
                    onSelectNote={handleSelectNote}
                    onCreateChild={(parentId, type) => handleCreateNote(parentId, type)}
                    onDelete={handleDeleteNote} onToggleFavorite={handleToggleFavorite}
                    onRename={handleRenameNote}
                    draggingId={draggingId} dropTargetId={dropTargetId} dropPosition={dropPosition}
                    onDragStart={handleDragStart} onDragOver={handleDragOver}
                    onDrop={handleDrop} onDragEnd={handleDragEnd}
                  />
                ))
              )}
            </>
          )}
        </div>
      </aside>

      {/* ── Pane 2: Page list ───────────────────────────────────────────── */}
      {!isMobile && (
        <div className="flex-shrink-0 flex flex-col border-r border-[var(--border-color)] overflow-hidden"
          style={{
            width: pane2Open ? P2 : 0,
            background: 'color-mix(in srgb, var(--sidebar) 50%, var(--background))',
            transition: 'width 0.2s ease-out',
          }}>

          {/* Header */}
          <div className="flex items-center gap-1.5 px-3 py-3 flex-shrink-0 border-b border-[var(--border-color)]">
            {paneTwoStack.length > 1 && (
              <button onClick={handlePaneTwoBack}
                className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors flex-shrink-0"
                style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }}>
                <ChevronLeft size={14} />
              </button>
            )}
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {paneTwoRootNote
                  ? `${paneTwoRootNote.icon ? paneTwoRootNote.icon + ' ' : ''}${paneTwoRootNote.title || 'Untitled'}`
                  : 'All Pages'}
              </span>
              {paneTwoNotes.length > 0 && (
                <span className="text-xs flex-shrink-0" style={{ color: 'var(--text-tertiary)' }}>
                  {paneTwoNotes.length}
                </span>
              )}
            </div>
            <button
              onClick={() => handleCreateNote(paneTwoRootId)}
              className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors flex-shrink-0"
              style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }} title="New page here">
              <Plus size={14} />
            </button>
            <button
              onClick={() => setPane2Open(false)}
              className="flex items-center justify-center rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors flex-shrink-0"
              style={{ width: 26, height: 26, color: 'var(--text-tertiary)' }} title="Collapse panel">
              <ChevronLeft size={14} />
            </button>
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <div className="w-4 h-4 rounded-full border-2 animate-spin"
                  style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
              </div>
            ) : paneTwoNotes.length === 0 ? (
              <div className="text-center py-12 px-4">
                <FileText size={28} className="mx-auto mb-2 opacity-20" style={{ color: 'var(--text-tertiary)' }} />
                <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
                  {paneTwoRootNote ? 'No pages inside' : 'No pages yet'}
                </p>
                <button onClick={() => handleCreateNote(paneTwoRootId)}
                  className="mt-2 text-xs hover:underline" style={{ color: 'var(--primary)' }}>
                  Create page
                </button>
              </div>
            ) : (
              paneTwoNotes.map(note => (
                <PageListItem
                  key={note.id} note={note} notes={notes}
                  isSelected={selectedId === note.id}
                  selectedId={selectedId}
                  onSelect={handleSelectNote}
                  onSelectChild={handleSelectSubNote}
                  onDrillInto={handleDrillInto}
                  onDelete={handleDeleteNote}
                  onToggleFavorite={handleToggleFavorite}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* ── Pane 2 expand handle ────────────────────────────────────────── */}
      {!isMobile && !pane2Open && (
        <button
          onClick={() => setPane2Open(true)}
          className="flex-shrink-0 flex items-center justify-center border-r border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors"
          style={{ width: 16, background: 'color-mix(in srgb, var(--sidebar) 50%, var(--background))' }}
          title="Expand panel">
          <ChevronRight size={10} style={{ color: 'var(--text-tertiary)' }} />
        </button>
      )}

      {/* ── Pane 3: Editor ──────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">

        {/* Topbar */}
        <div className="flex items-center justify-between px-3 sm:px-4 py-2 flex-shrink-0 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button onClick={() => setSidebarOpen(v => !v)}
              className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)] flex-shrink-0"
              style={{ width: 30, height: 30, color: 'var(--text-tertiary)' }}>
              <Menu size={16} />
            </button>

            {currentNote && (
              <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
                {breadcrumbs.slice(0, -1).map(crumb => (
                  <span key={crumb.id} className="flex items-center gap-1 flex-shrink-0">
                    {editingCrumbId === crumb.id ? (
                      <input
                        autoFocus
                        value={editingCrumbValue}
                        onChange={e => setEditingCrumbValue(e.target.value.replace(/\n/g, ''))}
                        onBlur={() => {
                          const title = editingCrumbValue.trim() || 'Untitled';
                          if (title !== (crumb.title || 'Untitled')) handleRenameNote(crumb.id, title);
                          setEditingCrumbId(null);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
                          else if (e.key === 'Escape') { e.preventDefault(); setEditingCrumbId(null); }
                        }}
                        className="text-xs bg-transparent outline-none border-b border-[var(--border-color)] truncate"
                        style={{ maxWidth: 120, color: 'var(--text-primary)' }}
                      />
                    ) : (
                      <button
                        onClick={() => handleSelectNote(crumb.id)}
                        onDoubleClick={() => {
                          setEditingCrumbId(crumb.id);
                          setEditingCrumbValue(crumb.title || '');
                        }}
                        title="Click to open • Double-click to rename"
                        className="text-xs hover:underline truncate"
                        style={{ maxWidth: 80, color: 'var(--text-tertiary)' }}>
                        {crumb.icon && <span className="mr-0.5">{crumb.icon}</span>}
                        {crumb.title || 'Untitled'}
                      </button>
                    )}
                    <span className="text-xs opacity-40" style={{ color: 'var(--text-tertiary)' }}>/</span>
                  </span>
                ))}
                <div className="relative flex-shrink-0">
                  <button onClick={() => setShowEmojiPicker(v => !v)}
                    className="rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors p-0.5 leading-none"
                    style={{ fontSize: 16 }} title="Change icon">
                    {currentNote.icon || <span style={{ fontSize: 14, opacity: 0.3 }}>📄</span>}
                  </button>
                  {showEmojiPicker && (
                    <EmojiPicker onSelect={handleEmojiSelect} onClose={() => setShowEmojiPicker(false)} />
                  )}
                </div>
                <input
                  ref={titleAreaRef}
                  value={titleValue}
                  onChange={handleTitleChange}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                  placeholder={currentNote.type === 'section' ? 'Section title' : 'Untitled'}
                  className="flex-1 min-w-0 bg-transparent outline-none font-semibold text-sm"
                  style={{ color: 'var(--text-primary)' }}
                />
                {currentNote.type === 'section' && (
                  <div className="flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                    style={{ background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }}>
                    <Folder size={10} /> Section
                  </div>
                )}
              </div>
            )}
          </div>

          {currentNote && (
            <div className="flex items-center gap-0.5 flex-shrink-0 ml-2">
              {saving && <span className="text-xs mr-1 hidden sm:block" style={{ color: 'var(--text-tertiary)' }}>Saving…</span>}
              <button onClick={() => setShowShareModal(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ color: noteShare ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                <Share2 size={13} />
                <span className="hidden sm:inline">{noteShare ? 'Shared' : 'Share'}</span>
              </button>
              <button
                onClick={() => setShowComments(v => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--sidebar-hover)]
                  ${showComments ? 'bg-[var(--sidebar-hover)]' : ''}`}
                style={{ color: showComments ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                <MessageCircle size={13} />
                <span className="hidden sm:inline">{commentCount > 0 ? commentCount : 'Comment'}</span>
              </button>
              <button
                onClick={() => setShowOutline(v => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--sidebar-hover)]
                  ${showOutline ? 'bg-[var(--sidebar-hover)]' : ''}`}
                style={{ color: showOutline ? 'var(--primary)' : 'var(--text-tertiary)' }}
                title="Document outline">
                <AlignJustify size={13} />
                <span className="hidden sm:inline">Outline</span>
              </button>
              {!currentNote.cover_url && (
                <button onClick={handleAddCover}
                  className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                  style={{ width: 30, height: 30, color: 'var(--text-tertiary)' }} title="Add cover">
                  <ImageIcon size={14} />
                </button>
              )}
              <button onClick={() => handleToggleFavorite(currentNote.id, currentNote.is_favorite)}
                className="flex items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ width: 30, height: 30 }}>
                {currentNote.is_favorite === 1
                  ? <Star size={14} className="text-yellow-400" />
                  : <Star size={14} style={{ color: 'var(--text-tertiary)' }} />}
              </button>
              <button onClick={() => handleDeleteNote(currentNote.id)}
                className="flex items-center justify-center rounded-lg transition-colors"
                style={{ width: 30, height: 30, color: 'var(--text-tertiary)' }}
                onMouseEnter={e => (e.currentTarget.style.color = '#ef4444')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-tertiary)')}>
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        {!currentNote ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 px-4">
            <BookOpen size={48} strokeWidth={1} style={{ opacity: 0.12, color: 'var(--text-tertiary)' }} />
            <div className="text-center">
              <p className="text-base font-medium" style={{ color: 'var(--text-secondary)' }}>
                Select a page to start writing
              </p>
              <p className="text-sm mt-1" style={{ color: 'var(--text-tertiary)', opacity: 0.7 }}>
                {loading ? 'Loading…' : 'Pick from the list or create a new one'}
              </p>
            </div>
            {!loading && (
              <div className="flex gap-2">
                <button onClick={() => handleCreateNote(paneTwoRootId)}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white hover:opacity-80 transition-opacity"
                  style={{ background: 'var(--primary)' }}>
                  <Plus size={15} /> New page
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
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
            <div className="flex-1 flex overflow-hidden">
              <div className="flex-1 overflow-y-auto" ref={editorScrollRef}>
                <div className="min-h-full flex flex-col" style={{ padding: '24px 48px 80px', paddingRight: 'max(80px, env(safe-area-inset-right))' }}>
                  <RichTextEditor
                    key={currentNote.id}
                    content={currentNote.content}
                    onUpdate={handleContentUpdate}
                    grow
                  />
                </div>
              </div>
              {showOutline && (
                <DocumentOutlinePanel
                  headings={docHeadings}
                  onNavigate={scrollToHeading}
                  onClose={() => setShowOutline(false)}
                />
              )}
            </div>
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
