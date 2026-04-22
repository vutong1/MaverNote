'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Plug,
  Send as SendIcon,
  Trash2,
  RefreshCw,
  Copy,
  CheckCircle2,
  AlertCircle,
  Power,
  PowerOff,
  Loader2,
  Plus,
  ExternalLink,
} from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace } from '@/lib/workspace-context';
import { api, type TelegramConnector } from '@/lib/api';

export default function ConnectorPage() {
  return (
    <AuthGuard>
      <ConnectorInner />
    </AuthGuard>
  );
}

function ConnectorInner() {
  const { workspaces, currentWorkspace } = useWorkspace();
  const [items, setItems] = useState<TelegramConnector[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [label, setLabel] = useState('');
  const [defaultWs, setDefaultWs] = useState<string>('');
  const [showForm, setShowForm] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.connectors.telegram.list();
      setItems(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    // Auto-refresh every 5s while the page is open so pair/link status stays fresh.
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [reload]);

  useEffect(() => {
    if (!defaultWs && currentWorkspace?.id) setDefaultWs(currentWorkspace.id);
  }, [currentWorkspace?.id, defaultWs]);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    setCreating(true);
    try {
      await api.connectors.telegram.create({
        bot_token: token.trim(),
        label: label.trim(),
        default_workspace_id: defaultWs || null,
      });
      setToken('');
      setLabel('');
      setShowForm(false);
      await reload();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Failed to create connector');
    } finally {
      setCreating(false);
    }
  };

  const onDelete = async (id: string) => {
    if (!confirm('Delete this connector? The bot will stop receiving updates.')) return;
    await api.connectors.telegram.delete(id);
    await reload();
  };

  const onToggleActive = async (c: TelegramConnector) => {
    await api.connectors.telegram.update(c.id, { is_active: !c.is_active });
    await reload();
  };

  const onRegenPair = async (id: string) => {
    await api.connectors.telegram.regeneratePair(id);
    await reload();
  };

  const onSendTest = async (id: string) => {
    try {
      await api.connectors.telegram.sendTest(id);
      alert('Test message sent.');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to send');
    }
  };

  const onUpdateWs = async (c: TelegramConnector, wsId: string) => {
    await api.connectors.telegram.update(c.id, { default_workspace_id: wsId || null });
    await reload();
  };

  const copy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((x) => (x === id ? null : x)), 1200);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className="min-h-screen"
      style={{ background: 'var(--app-bg)', color: 'var(--text-primary)' }}
    >
      <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Header */}
        <div className="mb-6 flex items-center gap-3">
          <Link
            href="/"
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </Link>
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl"
            style={{ background: 'color-mix(in srgb, #30b0c7 15%, transparent)', color: '#30b0c7' }}
          >
            <Plug size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold leading-tight">Connectors</h1>
            <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
              Control MaverNote remotely via your own Telegram bot. Each connector is
              private to your account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowForm((x) => !x)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-all active:scale-95"
            style={{
              background: 'var(--primary)',
              color: '#fff',
              boxShadow: '0 4px 12px color-mix(in srgb, var(--primary) 30%, transparent)',
            }}
          >
            <Plus size={14} strokeWidth={2.5} />
            New connector
          </button>
        </div>

        {/* How-to hint */}
        <div
          className="mb-5 rounded-xl border px-4 py-3 text-[12.5px] leading-relaxed"
          style={{
            background: 'var(--card-bg)',
            borderColor: 'var(--border-color)',
            color: 'var(--text-secondary)',
          }}
        >
          <div
            className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            How to add a Telegram bot
          </div>
          <ol className="list-decimal pl-5 space-y-0.5">
            <li>
              Open{' '}
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 font-medium"
                style={{ color: 'var(--primary)' }}
              >
                @BotFather <ExternalLink size={11} />
              </a>{' '}
              and send <code>/newbot</code>. Copy the bot token.
            </li>
            <li>Click “New connector”, paste the token, pick a default workspace.</li>
            <li>
              Open your new bot, send <code>/pair &lt;6-digit code&gt;</code> shown here to
              link your Telegram chat to this account.
            </li>
            <li>
              Once linked, you can send <code>/today</code>, <code>/addtask buy milk</code>,{' '}
              <code>/done 12</code>, etc.
            </li>
          </ol>
        </div>

        {/* Create form */}
        {showForm && (
          <form
            onSubmit={onCreate}
            className="mb-6 rounded-xl border p-4"
            style={{ background: 'var(--card-bg)', borderColor: 'var(--border-color)' }}
          >
            <label className="block text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
              Bot token (from @BotFather)
            </label>
            <input
              type="password"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456789:AAE..."
              className="mt-1 w-full rounded-lg border px-3 py-2 text-[13px] font-mono outline-none focus:border-[var(--primary)]"
              style={{
                background: 'var(--input-bg, var(--surface-elevated))',
                borderColor: 'var(--border-color)',
                color: 'var(--text-primary)',
              }}
            />

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                  Label (optional)
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="My personal bot"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-[var(--primary)]"
                  style={{
                    background: 'var(--input-bg, var(--surface-elevated))',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                  Default workspace
                </label>
                <select
                  value={defaultWs}
                  onChange={(e) => setDefaultWs(e.target.value)}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-[var(--primary)]"
                  style={{
                    background: 'var(--input-bg, var(--surface-elevated))',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="">— none —</option>
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {createErr && (
              <div className="mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px]"
                style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
                <AlertCircle size={14} className="mt-[1px] shrink-0" />
                <span>{createErr}</span>
              </div>
            )}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => { setShowForm(false); setToken(''); setLabel(''); setCreateErr(null); }}
                className="rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--sidebar-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || !token.trim()}
                className="flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold transition-all disabled:opacity-50 active:scale-95"
                style={{ background: 'var(--primary)', color: '#fff' }}
              >
                {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} strokeWidth={2.5} />}
                Save connector
              </button>
            </div>
          </form>
        )}

        {/* List */}
        {loading ? (
          <div className="flex items-center gap-2 py-10 text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
            <Loader2 size={14} className="animate-spin" /> Loading…
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-tertiary)' }}>
            <Plug size={28} strokeWidth={1.5} className="mb-2 opacity-50" />
            <p className="text-[13px]">No connectors yet. Click “New connector” above to add your first Telegram bot.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((c) => (
              <li
                key={c.id}
                className="rounded-xl border p-4"
                style={{
                  background: 'var(--card-bg)',
                  borderColor: c.is_active
                    ? 'var(--border-color)'
                    : 'color-mix(in srgb, var(--text-tertiary) 25%, var(--border-color))',
                  opacity: c.is_active ? 1 : 0.8,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                        style={{
                          background: c.linked_chat_id
                            ? 'color-mix(in srgb, var(--success) 15%, transparent)'
                            : 'color-mix(in srgb, var(--warning, #ff9500) 15%, transparent)',
                          color: c.linked_chat_id ? 'var(--success)' : 'var(--warning, #ff9500)',
                        }}
                      >
                        {c.linked_chat_id ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-semibold">
                            {c.label || c.bot_name || c.bot_username || 'Unnamed bot'}
                          </span>
                          {c.bot_username && (
                            <a
                              href={`https://t.me/${c.bot_username}`}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-mono"
                              style={{
                                background: 'var(--sidebar-hover)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              @{c.bot_username}
                              <ExternalLink size={9} />
                            </a>
                          )}
                          {!c.is_active && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                              style={{
                                background: 'color-mix(in srgb, var(--text-tertiary) 18%, transparent)',
                                color: 'var(--text-tertiary)',
                              }}
                            >
                              Paused
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]"
                          style={{ color: 'var(--text-tertiary)' }}>
                          <span className="font-mono">{c.token_preview}</span>
                          {c.linked_chat_id ? (
                            <span>
                              Linked to <span style={{ color: 'var(--text-secondary)' }}>{c.linked_chat_name || `chat ${c.linked_chat_id}`}</span>
                            </span>
                          ) : (
                            <span style={{ color: 'var(--warning, #ff9500)' }}>Waiting for pairing</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {c.last_error && (
                      <div className="mt-2 rounded px-2 py-1 text-[11px]"
                        style={{ background: 'color-mix(in srgb, var(--danger) 8%, transparent)', color: 'var(--danger)' }}>
                        {c.last_error}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onToggleActive(c)}
                      title={c.is_active ? 'Pause polling' : 'Resume polling'}
                      className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {c.is_active ? <Power size={14} /> : <PowerOff size={14} />}
                    </button>
                    {c.linked_chat_id && (
                      <button
                        type="button"
                        onClick={() => onSendTest(c.id)}
                        title="Send test message"
                        className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <SendIcon size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDelete(c.id)}
                      title="Delete connector"
                      className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Pair code block (shown when not linked yet) */}
                {!c.linked_chat_id && (
                  <div
                    className="mt-3 flex items-center gap-3 rounded-lg border px-3 py-2"
                    style={{
                      background: 'color-mix(in srgb, var(--primary) 6%, transparent)',
                      borderColor: 'color-mix(in srgb, var(--primary) 25%, var(--border-color))',
                    }}
                  >
                    <div className="flex-1">
                      <div className="text-[10.5px] uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                        Send this in your Telegram bot
                      </div>
                      <div className="mt-0.5 font-mono text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                        /pair {c.pair_code || '------'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copy(`/pair ${c.pair_code}`, c.id)}
                      className="flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--sidebar-hover)]"
                      style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
                    >
                      {copiedId === c.id ? <CheckCircle2 size={12} /> : <Copy size={12} />}
                      {copiedId === c.id ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRegenPair(c.id)}
                      title="Regenerate pair code"
                      className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <RefreshCw size={13} />
                    </button>
                  </div>
                )}

                {/* Workspace binding */}
                <div className="mt-3 flex items-center gap-2 text-[11.5px]" style={{ color: 'var(--text-tertiary)' }}>
                  <span>Default workspace:</span>
                  <select
                    value={c.default_workspace_id || ''}
                    onChange={(e) => onUpdateWs(c, e.target.value)}
                    className="rounded-md border px-2 py-1 text-[11.5px] outline-none focus:border-[var(--primary)]"
                    style={{
                      background: 'var(--surface-elevated)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <option value="">— none —</option>
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                  {c.linked_chat_id && (
                    <button
                      type="button"
                      onClick={() => onRegenPair(c.id)}
                      className="ml-auto text-[11px] underline-offset-2 hover:underline"
                    >
                      Re-pair with a different chat
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
