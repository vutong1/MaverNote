'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { BookOpen, FileText } from 'lucide-react';
import RichTextEditor from '@/components/RichTextEditor';

interface PublicNote {
  id: string;
  title: string;
  content: string;
  icon: string;
  cover_url: string;
  type: string;
  can_edit: boolean;
}

export default function PublicSharePage() {
  const params = useParams();
  const token = typeof params.token === 'string' ? params.token : Array.isArray(params.token) ? params.token[0] : '';

  const [note, setNote] = useState<PublicNote | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setError('Invalid share link'); setLoading(false); return; }
    fetch(`/api/notes/public/${encodeURIComponent(token)}`)
      .then(async r => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error((body as { error?: string }).error || 'Not found');
        }
        return r.json();
      })
      .then((data: PublicNote) => setNote(data))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--background)' }}>
        <div className="w-6 h-6 rounded-full border-2 animate-spin"
          style={{ borderColor: 'var(--border-color)', borderTopColor: 'var(--primary)' }} />
      </div>
    );
  }

  if (error || !note) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 px-4"
        style={{ background: 'var(--background)' }}>
        <BookOpen size={48} strokeWidth={1} style={{ opacity: 0.2, color: 'var(--text-tertiary)' }} />
        <div className="text-center">
          <p className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>Page not found</p>
          <p className="text-sm mt-1" style={{ color: 'var(--text-tertiary)' }}>
            {error ?? 'This share link may have been revoked or does not exist.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--background)' }}>
      {/* Cover */}
      {note.cover_url && (
        <div style={{ height: 200, position: 'relative' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={note.cover_url} alt="" className="w-full h-full object-cover" />
        </div>
      )}

      {/* Content */}
      <div className="flex-1 flex flex-col items-center px-4">
        <div className="w-full" style={{ maxWidth: 720, paddingTop: 40, paddingBottom: 80 }}>

          {/* Icon */}
          {note.icon && (
            <div className="mb-2" style={{ fontSize: 56, lineHeight: 1 }}>{note.icon}</div>
          )}
          {!note.icon && (
            <div className="mb-2 opacity-20">
              <FileText size={48} style={{ color: 'var(--text-tertiary)' }} />
            </div>
          )}

          {/* Title */}
          <h1 className="font-bold leading-tight mb-6 break-words"
            style={{ fontSize: 'clamp(28px, 5vw, 44px)', color: 'var(--text-primary)' }}>
            {note.title || 'Untitled'}
          </h1>

          <div className="border-t border-[var(--border-color)] mb-6" style={{ opacity: 0.2 }} />

          {/* Body */}
          <RichTextEditor
            content={note.content}
            editable={false}
          />

          {/* Footer */}
          <div className="mt-16 pt-6 border-t border-[var(--border-color)] flex items-center justify-between"
            style={{ opacity: 0.5 }}>
            <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-tertiary)' }}>
              <BookOpen size={14} />
              <span>Shared via AIMaver Notes</span>
            </div>
            <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>Read-only view</span>
          </div>
        </div>
      </div>
    </div>
  );
}
