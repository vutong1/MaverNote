'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Copy,
  Check,
  ExternalLink,
  Globe,
  Lock,
  Link2,
  Eye,
  Pencil,
  X,
  FileText,
  ChevronDown,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';

interface ShareEntry {
  id: string;
  mode: string;
  is_public: number;
}

interface DocShareModalProps {
  open: boolean;
  onClose: () => void;
  docId: string;
  docTitle: string;
}

type AccessLevel = 'view' | 'edit';

export default function DocShareModal({ open, onClose, docId, docTitle }: DocShareModalProps) {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [shares, setShares] = useState<ShareEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('view');
  const [showAccessMenu, setShowAccessMenu] = useState(false);
  const accessBtnRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (showAccessMenu && accessBtnRef.current) {
      const r = accessBtnRef.current.getBoundingClientRect();
      setMenuPos({ top: r.bottom + 4, left: r.left });
    }
  }, [showAccessMenu]);

  const loadShares = useCallback(async () => {
    if (!open || !docId) return;
    setLoading(true);
    try {
      const list = await api.shares.list({ workspace_id: workspaceId, doc_id: docId });
      setShares(list as ShareEntry[]);
    } catch {
      setShares([]);
    } finally {
      setLoading(false);
    }
  }, [open, docId]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const share = await api.shares.create({
        doc_id: docId,
        scope: 'document',
        mode: accessLevel,
        is_public: true,
        workspace_id: workspaceId,
      });
      setShares((prev) => [...prev.filter((s) => !(s.mode === share.mode && s.is_public === share.is_public)), share as ShareEntry]);
    } catch (err) {
      console.error('Failed to create share:', err);
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.shares.delete(id);
      setShares((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      console.error('Failed to delete share:', err);
    }
  };

  const handleCopy = (shareId: string) => {
    const url = `${window.location.origin}/share/${shareId}`;
    navigator.clipboard.writeText(url);
    setCopiedId(shareId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (!open) return null;

  const activeLinks = shares.filter((s) => s.is_public);

  return (
    <div
      className="fixed inset-0 z-[210] overflow-y-auto overscroll-contain"
      style={{ background: 'var(--modal-overlay)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center px-4 py-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-share-title"
          className="w-full max-w-[min(460px,calc(100vw-2rem))] rounded-2xl shadow-2xl modal-dialog-animate glass-surface-strong flex flex-col max-h-[min(92dvh,780px)] min-h-0 border border-[var(--border-color)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 shrink-0 border-b border-[var(--border-color)]">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-[var(--primary)] text-white shadow-sm">
                <FileText size={20} strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <h3 id="doc-share-title" className="text-[17px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  Share document
                </h3>
                <p className="text-[13px] font-medium truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {docTitle || 'Untitled'}
                </p>
                <p className="text-[11px] mt-1 uppercase tracking-wider font-medium" style={{ color: 'var(--text-tertiary)' }}>
                  Collaborative link
                </p>
              </div>
            </div>
            <button type="button" className="p-2 rounded-xl hover:bg-[var(--sidebar-hover)] transition-colors shrink-0" onClick={onClose}>
              <X size={18} style={{ color: 'var(--text-tertiary)' }} />
            </button>
          </div>

          <div className="px-5 sm:px-6 py-4 overflow-y-auto min-h-0 flex-1 space-y-5">
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                Link access
              </p>
              <div className="flex flex-col sm:flex-row sm:items-stretch gap-2">
                <div className="relative flex-1">
                  <button
                    ref={accessBtnRef}
                    type="button"
                    onClick={() => setShowAccessMenu(!showAccessMenu)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-[12px] font-semibold transition-colors hover:bg-[var(--sidebar-hover)]"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                  >
                    <span className="flex items-center gap-2">
                      {accessLevel === 'view' ? (
                        <><Eye size={14} style={{ color: 'var(--primary)' }} /> Viewer</>
                      ) : (
                        <><Pencil size={14} style={{ color: 'var(--orange)' }} /> Editor</>
                      )}
                    </span>
                    <ChevronDown size={12} style={{ color: 'var(--text-tertiary)' }} />
                  </button>
                  {showAccessMenu && menuPos && (
                      <div className="fixed inset-0 z-[215]" onClick={() => setShowAccessMenu(false)} aria-hidden="true">
                      <div
                        className="fixed z-[216] w-56 rounded-xl border py-1 shadow-xl overflow-hidden glass-surface-strong"
                        style={{ top: menuPos.top, left: menuPos.left, borderColor: 'var(--border-color)' }}
                        onClick={e => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-[12px] ${accessLevel === 'view' ? 'bg-[var(--primary-light)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                          onClick={() => { setAccessLevel('view'); setShowAccessMenu(false); }}
                        >
                          <Eye size={14} style={{ color: 'var(--primary)' }} />
                          <div>
                            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>Viewer</div>
                            <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Read only</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left text-[12px] ${accessLevel === 'edit' ? 'bg-[var(--sidebar-active)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                          onClick={() => { setAccessLevel('edit'); setShowAccessMenu(false); }}
                        >
                          <Pencil size={14} style={{ color: 'var(--orange)' }} />
                          <div>
                            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>Editor</div>
                            <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Read and write</div>
                          </div>
                        </button>
                      </div>
                      </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={generating}
                  className="btn-apple-primary px-4 py-2.5 text-[13px] shrink-0 whitespace-nowrap disabled:opacity-50"
                  onClick={handleGenerate}
                >
                  <span className="inline-flex items-center gap-2">
                    <Link2 size={15} />
                    {generating ? 'Creating…' : 'Create link'}
                  </span>
                </button>
              </div>
            </section>

            {loading ? (
              <div className="flex justify-center py-8">
                <div className="w-6 h-6 border-2 border-[var(--primary)] border-t-transparent rounded-full animate-spin" />
              </div>
            ) : activeLinks.length > 0 ? (
              <section>
                <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-tertiary)' }}>
                  Active links ({activeLinks.length})
                </p>
                <div className="space-y-2 max-h-[200px] overflow-y-auto">
                  {activeLinks.map((share) => {
                    const url = `${typeof window !== 'undefined' ? window.location.origin : ''}/share/${share.id}`;
                    const isCopied = copiedId === share.id;
                    return (
                      <div
                        key={share.id}
                        className="rounded-xl border p-3 border-[var(--border-color)] group"
                        style={{ background: 'var(--card-bg-solid)' }}
                      >
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <Globe size={12} className="text-[var(--success)]" />
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>Public</span>
                          <span
                            className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-md"
                            style={
                              share.mode === 'edit'
                                ? { background: 'var(--sidebar-active)', color: 'var(--orange)' }
                                : { background: 'var(--primary-light)', color: 'var(--primary)' }
                            }
                          >
                            {share.mode === 'edit' ? 'Edit' : 'View'}
                          </span>
                          <button
                            type="button"
                            className="text-[11px] font-medium ml-auto opacity-0 group-hover:opacity-100 transition-opacity"
                            style={{ color: 'var(--danger)' }}
                            onClick={() => handleDelete(share.id)}
                          >
                            Remove
                          </button>
                        </div>
                        <div
                          className="flex items-center gap-1 rounded-lg border px-2 py-1.5"
                          style={{ borderColor: 'var(--border-color)', background: 'var(--input-bg)' }}
                        >
                          <input readOnly value={url} className="flex-1 text-[11px] bg-transparent outline-none truncate min-w-0" style={{ color: 'var(--text-primary)' }} />
                          <button
                            type="button"
                            className={`shrink-0 p-1.5 rounded-lg ${isCopied ? 'text-[var(--success)]' : 'hover:bg-[var(--sidebar-hover)]'}`}
                            style={{ color: isCopied ? undefined : 'var(--text-tertiary)' }}
                            onClick={() => handleCopy(share.id)}
                          >
                            {isCopied ? <Check size={14} /> : <Copy size={14} />}
                          </button>
                          <a href={url} target="_blank" rel="noopener noreferrer" className="shrink-0 p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)]" style={{ color: 'var(--text-tertiary)' }}>
                            <ExternalLink size={14} />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : (
              <div className="flex flex-col items-center py-8 px-2 text-center rounded-xl border border-dashed border-[var(--border-color)]" style={{ background: 'var(--input-bg)' }}>
                <Lock size={22} className="mb-2" style={{ color: 'var(--text-tertiary)' }} />
                <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>No link yet</p>
                <p className="text-[12px] mt-1" style={{ color: 'var(--text-tertiary)' }}>Create a link to share this document.</p>
              </div>
            )}
          </div>

          <div className="px-5 sm:px-6 py-4 shrink-0 border-t border-[var(--border-color)] flex justify-end" style={{ background: 'var(--sidebar-hover)' }}>
            <button type="button" className="btn-apple-primary px-6 py-2.5 text-[13px]" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
