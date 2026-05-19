'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Mail, RefreshCw, Search, Shield, ToggleLeft, ToggleRight } from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { api, EmailEventSetting } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';

type Filter = 'all' | 'enabled' | 'disabled' | 'live' | 'planned';

function groupByCategory(events: EmailEventSetting[]) {
  return events.reduce<Record<string, EmailEventSetting[]>>((acc, event) => {
    if (!acc[event.category]) acc[event.category] = [];
    acc[event.category].push(event);
    return acc;
  }, {});
}

function PageContent() {
  const { user, loading: authLoading } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const [events, setEvents] = useState<EmailEventSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const isAdmin = user?.role === 'admin';

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.admin.emailEvents();
      setEvents(res.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load email automations');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!authLoading && isAdmin) void load();
  }, [authLoading, isAdmin, load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((event) => {
      if (filter === 'enabled' && !event.enabled) return false;
      if (filter === 'disabled' && event.enabled) return false;
      if (filter === 'live' && !event.implemented) return false;
      if (filter === 'planned' && event.implemented) return false;
      if (!q) return true;
      return [event.label, event.description, event.category, event.key].some((value) => value.toLowerCase().includes(q));
    });
  }, [events, filter, query]);

  const grouped = useMemo(() => groupByCategory(filtered), [filtered]);
  const counts = useMemo(() => ({
    total: events.length,
    enabled: events.filter(e => e.enabled).length,
    live: events.filter(e => e.implemented).length,
    planned: events.filter(e => !e.implemented).length,
  }), [events]);

  const saveUpdates = async (updates: Array<{ key: string; enabled: boolean }>, busyKey: string) => {
    setSavingKey(busyKey);
    setError('');
    try {
      setEvents(prev => prev.map(event => {
        const update = updates.find(item => item.key === event.key);
        return update ? { ...event, enabled: update.enabled } : event;
      }));
      const res = await api.admin.updateEmailEvents(updates);
      setEvents(res.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
      void load();
    } finally {
      setSavingKey(null);
    }
  };

  const toggleEvent = (event: EmailEventSetting) => {
    void saveUpdates([{ key: event.key, enabled: !event.enabled }], event.key);
  };

  const setCategory = (category: string, enabled: boolean) => {
    const updates = events
      .filter(event => event.category === category)
      .map(event => ({ key: event.key, enabled }));
    void saveUpdates(updates, `category:${category}`);
  };

  if (!authLoading && !isAdmin) {
    return (
      <div className="min-h-screen bg-[var(--background)] flex items-center justify-center p-6">
        <div className="text-center">
          <Shield size={32} className="mx-auto mb-3 text-mav-tertiary" />
          <p className="text-mav-primary font-semibold">Admin access required</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-mav-primary">
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
          <div className="flex items-center gap-3">
            <Link href={getWorkspaceUrl(currentWorkspace)} className="flex items-center gap-1.5 text-mav-secondary hover:text-[var(--primary)] text-sm font-medium">
              <ArrowLeft size={15} /> Back
            </Link>
            <div className="h-5 w-px bg-[var(--border-color)]" />
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Mail size={20} className="text-[var(--primary)]" />
              Email Automations
            </h1>
          </div>
          <button onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] hover:bg-[var(--sidebar-hover)]">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          {[
            ['Total events', counts.total],
            ['Enabled', counts.enabled],
            ['Live triggers', counts.live],
            ['Planned triggers', counts.planned],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-4">
              <p className="text-[11px] uppercase tracking-wider text-mav-tertiary font-semibold">{label}</p>
              <p className="text-2xl font-bold mt-1">{value}</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] overflow-hidden">
          <div className="p-4 border-b border-[var(--border-color)] flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
            <div className="relative flex-1 max-w-xl">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-mav-tertiary" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search events..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] outline-none focus:ring-2 focus:ring-[var(--primary)]"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(['all', 'enabled', 'disabled', 'live', 'planned'] as Filter[]).map(item => (
                <button
                  key={item}
                  onClick={() => setFilter(item)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${filter === item ? 'bg-[var(--primary)] text-white border-[var(--primary)]' : 'border-[var(--border-color)] hover:bg-[var(--sidebar-hover)]'}`}
                >
                  {item[0].toUpperCase() + item.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {error && <div className="m-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-500 text-sm">{error}</div>}

          {loading ? (
            <div className="flex justify-center py-16">
              <div className="w-7 h-7 rounded-full border-2 border-[var(--border-color)] border-t-[var(--primary)] animate-spin" />
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-color)]">
              {Object.entries(grouped).map(([category, items]) => {
                const allEnabled = items.every(item => item.enabled);
                const categoryBusy = savingKey === `category:${category}`;
                return (
                  <section key={category}>
                    <div className="px-4 py-3 bg-[var(--sidebar-hover)] flex items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold">{category}</h2>
                        <p className="text-xs text-mav-tertiary">{items.filter(i => i.enabled).length}/{items.length} enabled</p>
                      </div>
                      <button
                        disabled={Boolean(savingKey)}
                        onClick={() => setCategory(category, !allEnabled)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-semibold hover:bg-[var(--card-bg-solid)] disabled:opacity-50"
                      >
                        {allEnabled ? <ToggleRight size={15} /> : <ToggleLeft size={15} />}
                        {categoryBusy ? 'Saving...' : allEnabled ? 'Disable group' : 'Enable group'}
                      </button>
                    </div>
                    <div className="divide-y divide-[var(--border-color)]">
                      {items.map(event => (
                        <div key={event.key} className="px-4 py-3 flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold">{event.label}</h3>
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border ${event.implemented ? 'text-green-500 bg-green-500/10 border-green-500/20' : 'text-mav-tertiary bg-[var(--background)] border-[var(--border-color)]'}`}>
                                {event.implemented && <CheckCircle2 size={11} />}
                                {event.implemented ? 'Live' : 'Planned'}
                              </span>
                              <code className="text-[11px] text-mav-tertiary">{event.key}</code>
                            </div>
                            <p className="text-xs text-mav-secondary mt-1 leading-relaxed">{event.description}</p>
                          </div>
                          <button
                            disabled={Boolean(savingKey)}
                            onClick={() => toggleEvent(event)}
                            className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border disabled:opacity-50 ${event.enabled ? 'text-green-500 bg-green-500/10 border-green-500/20' : 'text-mav-tertiary bg-[var(--background)] border-[var(--border-color)]'}`}
                            title={event.enabled ? 'Disable email' : 'Enable email'}
                          >
                            {event.enabled ? <ToggleRight size={15} /> : <ToggleLeft size={15} />}
                            {savingKey === event.key ? 'Saving...' : event.enabled ? 'On' : 'Off'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
              {filtered.length === 0 && (
                <div className="py-16 text-center text-sm text-mav-tertiary">No email events match this filter.</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function EmailAutomationsPage() {
  return (
    <AuthGuard>
      <PageContent />
    </AuthGuard>
  );
}
