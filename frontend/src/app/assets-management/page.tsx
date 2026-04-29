'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';
import type { AssetRecord, AssetValuation, AssetCategory, AssetStatus, AssetSummary } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import {
  Plus, X, Pencil, Trash2, ChevronLeft,
  TrendingUp, TrendingDown, Minus,
  Building2, Car, BarChart2, Banknote, Bitcoin, Briefcase,
  Gem, Cpu, FileText, Package,
  Search, Filter, SlidersHorizontal,
  Loader2, AlertCircle, CheckCircle2,
  MessageSquare, Send, Bot,
  Calendar, MapPin, Tag, Shield, Hash, Percent,
  DollarSign, Landmark, ChevronDown, ChevronUp,
  RotateCcw, Clock,
} from 'lucide-react';

// ── Types ────────────────────────────────────────────────────────────────────

type Tab = 'overview' | 'list';

// ── Category config ──────────────────────────────────────────────────────────

const CATEGORY_CONFIG: Record<AssetCategory, { label: string; Icon: React.ComponentType<{ size: number; strokeWidth?: number }> }> = {
  real_estate:           { label: 'Real Estate',          Icon: Building2  },
  vehicle:               { label: 'Vehicle',               Icon: Car        },
  investment:            { label: 'Investment',            Icon: BarChart2  },
  cash:                  { label: 'Cash & Savings',        Icon: Banknote   },
  crypto:                { label: 'Cryptocurrency',        Icon: Bitcoin    },
  business:              { label: 'Business',              Icon: Briefcase  },
  collectible:           { label: 'Collectible',           Icon: Gem        },
  equipment:             { label: 'Equipment',             Icon: Cpu        },
  intellectual_property: { label: 'Intellectual Property', Icon: FileText   },
  other:                 { label: 'Other',                 Icon: Package    },
};

const STATUS_CONFIG: Record<AssetStatus, { label: string; color: string }> = {
  active:      { label: 'Active',      color: 'var(--success, #34c759)' },
  sold:        { label: 'Sold',        color: '#007aff' },
  disposed:    { label: 'Disposed',    color: '#ff9500' },
  transferred: { label: 'Transferred', color: '#af52de' },
};

const CATEGORIES = Object.entries(CATEGORY_CONFIG).map(([k, v]) => ({ value: k as AssetCategory, label: v.label }));
const STATUSES   = Object.entries(STATUS_CONFIG).map(([k, v]) => ({ value: k as AssetStatus, label: v.label }));

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmt(val: number, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(val);
}

function fmtShort(val: number) {
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000)     return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000)         return `${(val / 1_000).toFixed(1)}K`;
  return String(Math.round(val));
}

function gainLoss(current: number, purchase: number | null) {
  if (!purchase || purchase === 0) return null;
  const diff = current - purchase;
  const pct  = (diff / purchase) * 100;
  return { diff, pct };
}

// ── Empty form ────────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  name: '',
  category: 'other' as AssetCategory,
  current_value: '',
  purchase_value: '',
  purchase_date: '',
  sold_value: '',
  sold_date: '',
  currency: 'USD',
  location: '',
  serial_number: '',
  insurance_info: '',
  depreciation_rate: '',
  tags: '',
  notes: '',
  status: 'active' as AssetStatus,
};

// ── Valuation modal state ─────────────────────────────────────────────────────

interface ValuationDraft { value: string; note: string; valuation_date: string }

// ── Chat message ─────────────────────────────────────────────────────────────

interface ChatMessage { role: 'user' | 'assistant'; content: string }

// ── Main component ────────────────────────────────────────────────────────────

export default function AssetsManagementPage() {
  const { user } = useAuth();
  const router = useRouter();

  const [assets,     setAssets]     = useState<AssetRecord[]>([]);
  const [overviewAssets, setOverviewAssets] = useState<AssetRecord[]>([]);
  const [summary,    setSummary]    = useState<AssetSummary | null>(null);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState('');

  // filters
  const [filterCategory, setFilterCategory] = useState<AssetCategory | ''>('');
  const [filterStatus,   setFilterStatus]   = useState<AssetStatus | 'active' | ''>('active');
  const [searchQ,        setSearchQ]        = useState('');

  // tabs
  const [activeTab, setActiveTab] = useState<Tab>('overview');

  // asset CRUD modal
  const [showModal,    setShowModal]    = useState(false);
  const [editAsset,    setEditAsset]    = useState<AssetRecord | null>(null);
  const [form,         setForm]         = useState({ ...EMPTY_FORM });
  const [saving,       setSaving]       = useState(false);
  const [formError,    setFormError]    = useState('');

  // detail panel
  const [selectedAsset,  setSelectedAsset]  = useState<AssetRecord | null>(null);
  const [valuations,     setValuations]     = useState<AssetValuation[]>([]);
  const [loadingDetail,  setLoadingDetail]  = useState(false);
  const [showValModal,   setShowValModal]   = useState(false);
  const [valDraft,       setValDraft]       = useState<ValuationDraft>({ value: '', note: '', valuation_date: '' });
  const [savingVal,      setSavingVal]      = useState(false);

  // delete confirm
  const [confirmDelete, setConfirmDelete] = useState<AssetRecord | null>(null);
  const [deleting,      setDeleting]      = useState(false);

  // AI chat
  const [chatOpen,    setChatOpen]    = useState(false);
  const [chatMsgs,    setChatMsgs]    = useState<ChatMessage[]>([]);
  const [chatInput,   setChatInput]   = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // ── Load ──────────────────────────────────────────────────────────────────

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params: { category?: string; status?: string } = {};
      if (filterCategory) params.category = filterCategory;
      if (filterStatus)   params.status   = filterStatus;
      // Overview always needs active assets regardless of list filter
      const needActiveFetch = Boolean(filterStatus) && filterStatus !== 'active';
      const activeParams: { category?: string; status: string } = { status: 'active' };
      if (filterCategory) activeParams.category = filterCategory;
      const [assetsRes, summaryRes, activeRes] = await Promise.all([
        api.assets.list(params),
        api.assets.summary(),
        needActiveFetch ? api.assets.list(activeParams) : Promise.resolve(null as { assets: AssetRecord[] } | null),
      ]);
      setAssets(assetsRes.assets);
      setSummary(summaryRes);
      setOverviewAssets(activeRes ? activeRes.assets : assetsRes.assets);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load assets');
    } finally {
      setLoading(false);
    }
  }, [filterCategory, filterStatus]);

  useEffect(() => { loadAssets(); }, [loadAssets]);

  useEffect(() => {
    if (chatEndRef.current) chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
  }, [chatMsgs]);

  // ── Load detail ───────────────────────────────────────────────────────────

  const loadDetail = useCallback(async (asset: AssetRecord) => {
    setSelectedAsset(asset);
    setLoadingDetail(true);
    try {
      const { asset: fresh, valuations: vals } = await api.assets.get(asset.id);
      setSelectedAsset(fresh);
      setValuations(vals);
    } catch { setValuations([]); }
    finally { setLoadingDetail(false); }
  }, []);

  // ── CRUD ──────────────────────────────────────────────────────────────────

  function openCreate() {
    setEditAsset(null);
    setForm({ ...EMPTY_FORM });
    setFormError('');
    setShowModal(true);
  }

  function openEdit(a: AssetRecord) {
    setEditAsset(a);
    setForm({
      name: a.name,
      category: a.category,
      current_value: String(a.current_value),
      purchase_value: a.purchase_value != null ? String(a.purchase_value) : '',
      purchase_date: a.purchase_date || '',
      sold_value: a.sold_value != null ? String(a.sold_value) : '',
      sold_date: a.sold_date || '',
      currency: a.currency,
      location: a.location || '',
      serial_number: a.serial_number || '',
      insurance_info: a.insurance_info || '',
      depreciation_rate: a.depreciation_rate != null ? String(a.depreciation_rate) : '',
      tags: (a.tags || []).join(', '),
      notes: a.notes || '',
      status: a.status,
    });
    setFormError('');
    setShowModal(true);
  }

  async function handleSave() {
    if (!form.name.trim()) { setFormError('Name is required'); return; }
    if (!form.current_value || isNaN(Number(form.current_value))) { setFormError('Current value must be a number'); return; }
    setSaving(true);
    setFormError('');
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        category: form.category,
        current_value: Number(form.current_value),
        currency: form.currency || 'USD',
        status: form.status,
        purchase_value: form.purchase_value ? Number(form.purchase_value) : null,
        purchase_date: form.purchase_date || null,
        sold_value: form.sold_value ? Number(form.sold_value) : null,
        sold_date: form.sold_date || null,
        location: form.location || null,
        serial_number: form.serial_number || null,
        insurance_info: form.insurance_info || null,
        depreciation_rate: form.depreciation_rate ? Number(form.depreciation_rate) : null,
        tags: form.tags ? form.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
        notes: form.notes || null,
      };
      if (editAsset) {
        const updated = await api.assets.update(editAsset.id, payload);
        if (selectedAsset?.id === editAsset.id) setSelectedAsset(updated);
      } else {
        await api.assets.create({ name: payload.name as string, category: payload.category as AssetCategory, current_value: payload.current_value as number, ...payload });
      }
      setShowModal(false);
      await loadAssets();
    } catch (e: unknown) {
      setFormError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await api.assets.delete(confirmDelete.id);
      if (selectedAsset?.id === confirmDelete.id) setSelectedAsset(null);
      setConfirmDelete(null);
      await loadAssets();
    } catch { /* ignore */ }
    finally { setDeleting(false); }
  }

  // ── Valuations ────────────────────────────────────────────────────────────

  function openAddValuation() {
    setValDraft({ value: selectedAsset ? String(selectedAsset.current_value) : '', note: '', valuation_date: new Date().toISOString().slice(0, 10) });
    setShowValModal(true);
  }

  async function handleSaveValuation() {
    if (!selectedAsset || !valDraft.value || isNaN(Number(valDraft.value))) return;
    setSavingVal(true);
    try {
      await api.assets.addValuation(selectedAsset.id, {
        value: Number(valDraft.value),
        note: valDraft.note || undefined,
        valuation_date: valDraft.valuation_date || undefined,
      });
      setShowValModal(false);
      await loadDetail(selectedAsset);
      await loadAssets();
    } catch { /* ignore */ }
    finally { setSavingVal(false); }
  }

  // ── AI chat ───────────────────────────────────────────────────────────────

  async function sendChat() {
    if (!chatInput.trim() || chatLoading) return;
    const text = chatInput.trim();
    setChatInput('');
    const newMsgs: ChatMessage[] = [...chatMsgs, { role: 'user', content: text }];
    setChatMsgs(newMsgs);
    setChatLoading(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          messages: newMsgs,
          context: { assistant_mode: 'assets' },
        }),
      });
      if (!res.ok) throw new Error('AI request failed');
      const data = await res.json() as { reply: string };
      setChatMsgs([...newMsgs, { role: 'assistant', content: data.reply }]);
    } catch (e: unknown) {
      setChatMsgs([...newMsgs, { role: 'assistant', content: `Error: ${e instanceof Error ? e.message : 'Unknown error'}` }]);
    } finally {
      setChatLoading(false);
    }
  }

  // ── Filtered assets ───────────────────────────────────────────────────────

  const filteredAssets = assets.filter(a => {
    if (searchQ) {
      const q = searchQ.toLowerCase();
      if (!a.name.toLowerCase().includes(q) &&
          !a.category.toLowerCase().includes(q) &&
          !(a.notes || '').toLowerCase().includes(q) &&
          !(a.location || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <AuthGuard>
      <div className="min-h-screen flex flex-col" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>

        {/* Header */}
        <header className="flex items-center gap-3 px-6 py-4 border-b" style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}>
          <button onClick={() => router.back()} className="p-1.5 rounded-lg transition-colors" style={{ color: 'var(--text-secondary)' }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--sidebar-hover)')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
            <ChevronLeft size={18} strokeWidth={2} />
          </button>
          <Landmark size={20} strokeWidth={1.5} style={{ color: 'var(--text-secondary)' }} />
          <h1 className="text-base font-semibold">Assets Management</h1>
          <div className="flex-1" />
          <button onClick={openCreate} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors"
            style={{ background: 'var(--primary)', color: '#fff' }}>
            <Plus size={15} strokeWidth={2} />
            Add Asset
          </button>
          <button onClick={() => setChatOpen(c => !c)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)', background: chatOpen ? 'var(--sidebar-hover)' : 'transparent' }}>
            <Bot size={15} strokeWidth={1.5} />
            AI Assistant
          </button>
        </header>

        <div className="flex flex-1 overflow-hidden">

          {/* Main content */}
          <div className="flex-1 flex flex-col overflow-hidden">

            {/* Tab bar + filters */}
            <div className="flex items-center gap-4 px-6 pt-4 pb-0 flex-wrap border-b" style={{ borderColor: 'var(--border-color)' }}>
              <div className="flex gap-0">
                {(['overview', 'list'] as Tab[]).map(tab => (
                  <button key={tab} onClick={() => setActiveTab(tab)}
                    className="px-4 py-2 text-sm font-medium capitalize border-b-2 transition-colors"
                    style={{
                      borderBottomColor: activeTab === tab ? 'var(--primary)' : 'transparent',
                      color: activeTab === tab ? 'var(--primary)' : 'var(--text-secondary)',
                    }}>
                    {tab === 'overview' ? 'Overview' : 'All Assets'}
                  </button>
                ))}
              </div>
              <div className="flex-1" />
              {/* Search */}
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }} />
                <input value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Search assets…"
                  className="pl-8 pr-3 py-1.5 rounded-lg border text-sm"
                  style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)', color: 'var(--text-primary)', width: 180 }} />
              </div>
              {/* Category filter */}
              <select value={filterCategory} onChange={e => setFilterCategory(e.target.value as AssetCategory | '')}
                className="px-3 py-1.5 rounded-lg border text-sm"
                style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                <option value="">All Categories</option>
                {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              {/* Status filter */}
              <select value={filterStatus} onChange={e => setFilterStatus(e.target.value as AssetStatus | '')}
                className="px-3 py-1.5 rounded-lg border text-sm"
                style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                <option value="">All Status</option>
                {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6">
              {loading ? (
                <div className="flex items-center justify-center h-32 gap-2" style={{ color: 'var(--text-secondary)' }}>
                  <Loader2 size={18} className="animate-spin" /> Loading…
                </div>
              ) : error ? (
                <div className="flex items-center gap-2 p-4 rounded-lg" style={{ background: 'rgba(255,59,48,0.1)', color: '#ff3b30' }}>
                  <AlertCircle size={16} /> {error}
                </div>
              ) : activeTab === 'overview' ? (
                <OverviewTab assets={overviewAssets} summary={summary} />
              ) : (
                <ListTab
                  assets={filteredAssets}
                  selectedAsset={selectedAsset}
                  valuations={valuations}
                  loadingDetail={loadingDetail}
                  onSelect={loadDetail}
                  onEdit={openEdit}
                  onDelete={setConfirmDelete}
                  onAddValuation={openAddValuation}
                />
              )}
            </div>
          </div>

          {/* AI Chat panel */}
          {chatOpen && (
            <div className="w-80 flex flex-col border-l" style={{ borderColor: 'var(--border-color)', background: 'var(--sidebar)' }}>
              <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <Bot size={16} strokeWidth={1.5} style={{ color: 'var(--text-secondary)' }} />
                <span className="text-sm font-medium">Assets AI</span>
                <div className="flex-1" />
                <button onClick={() => setChatOpen(false)} style={{ color: 'var(--text-tertiary)' }}>
                  <X size={15} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
                {chatMsgs.length === 0 && (
                  <div className="text-xs p-3 rounded-lg" style={{ background: 'var(--card-bg-solid)', color: 'var(--text-secondary)' }}>
                    Ask me anything about your assets — portfolio value, analysis, adding or updating assets.
                  </div>
                )}
                {chatMsgs.map((m, i) => (
                  <div key={i} className={`text-xs px-3 py-2 rounded-lg max-w-full break-words ${m.role === 'user' ? 'self-end' : 'self-start'}`}
                    style={{
                      background: m.role === 'user' ? 'var(--primary)' : 'var(--card-bg-solid)',
                      color: m.role === 'user' ? '#fff' : 'var(--text-primary)',
                      maxWidth: '90%',
                    }}>
                    {m.content}
                  </div>
                ))}
                {chatLoading && (
                  <div className="self-start flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg" style={{ background: 'var(--card-bg-solid)', color: 'var(--text-secondary)' }}>
                    <Loader2 size={12} className="animate-spin" /> Thinking…
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
              <div className="p-3 border-t" style={{ borderColor: 'var(--border-color)' }}>
                <div className="flex gap-2">
                  <input value={chatInput} onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendChat()}
                    placeholder="Ask about your assets…" disabled={chatLoading}
                    className="flex-1 px-3 py-2 rounded-lg border text-xs"
                    style={{ background: 'var(--card-bg-solid)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} />
                  <button onClick={sendChat} disabled={chatLoading || !chatInput.trim()}
                    className="p-2 rounded-lg transition-colors disabled:opacity-40"
                    style={{ background: 'var(--primary)', color: '#fff' }}>
                    <Send size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Create / Edit Modal */}
        {showModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
            <div className="w-full max-w-lg rounded-xl border overflow-hidden flex flex-col max-h-[90vh]"
              style={{ background: 'var(--sidebar)', borderColor: 'var(--border-color)' }}>
              <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <h2 className="text-sm font-semibold">{editAsset ? 'Edit Asset' : 'New Asset'}</h2>
                <button onClick={() => setShowModal(false)} style={{ color: 'var(--text-tertiary)' }}><X size={16} /></button>
              </div>
              <div className="overflow-y-auto px-5 py-4 flex flex-col gap-4">
                {formError && <p className="text-xs px-3 py-2 rounded-lg" style={{ background: 'rgba(255,59,48,0.1)', color: '#ff3b30' }}>{formError}</p>}

                <FieldRow label="Name *">
                  <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm"
                    style={inputStyle} placeholder="e.g. Toyota Camry 2021" />
                </FieldRow>

                <div className="grid grid-cols-2 gap-3">
                  <FieldRow label="Category">
                    <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value as AssetCategory }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle}>
                      {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </FieldRow>
                  <FieldRow label="Status">
                    <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value as AssetStatus }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle}>
                      {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  </FieldRow>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <FieldRow label="Current Value *">
                    <input value={form.current_value} onChange={e => setForm(f => ({ ...f, current_value: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="number" min="0" placeholder="0" />
                  </FieldRow>
                  <FieldRow label="Currency">
                    <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle}>
                      {['USD','VND','EUR','GBP','JPY','SGD','AUD','CAD'].map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </FieldRow>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <FieldRow label="Purchase Value">
                    <input value={form.purchase_value} onChange={e => setForm(f => ({ ...f, purchase_value: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="number" min="0" placeholder="0" />
                  </FieldRow>
                  <FieldRow label="Purchase Date">
                    <input value={form.purchase_date} onChange={e => setForm(f => ({ ...f, purchase_date: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="date" />
                  </FieldRow>
                </div>

                {(form.status === 'sold') && (
                  <div className="grid grid-cols-2 gap-3">
                    <FieldRow label="Sold Value">
                      <input value={form.sold_value} onChange={e => setForm(f => ({ ...f, sold_value: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="number" min="0" placeholder="0" />
                    </FieldRow>
                    <FieldRow label="Sold Date">
                      <input value={form.sold_date} onChange={e => setForm(f => ({ ...f, sold_date: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="date" />
                    </FieldRow>
                  </div>
                )}

                <FieldRow label="Location">
                  <input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} placeholder="Address or location" />
                </FieldRow>

                <div className="grid grid-cols-2 gap-3">
                  <FieldRow label="Serial / Reg. No.">
                    <input value={form.serial_number} onChange={e => setForm(f => ({ ...f, serial_number: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} placeholder="Optional" />
                  </FieldRow>
                  <FieldRow label="Depreciation Rate (%)">
                    <input value={form.depreciation_rate} onChange={e => setForm(f => ({ ...f, depreciation_rate: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="number" min="0" max="100" step="0.1" placeholder="e.g. 10" />
                  </FieldRow>
                </div>

                <FieldRow label="Insurance Info">
                  <input value={form.insurance_info} onChange={e => setForm(f => ({ ...f, insurance_info: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} placeholder="Provider, policy no." />
                </FieldRow>

                <FieldRow label="Tags">
                  <input value={form.tags} onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} placeholder="Comma-separated tags" />
                </FieldRow>

                <FieldRow label="Notes">
                  <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm resize-none" rows={3} style={inputStyle} placeholder="Additional notes…" />
                </FieldRow>
              </div>
              <div className="px-5 py-4 border-t flex gap-2 justify-end" style={{ borderColor: 'var(--border-color)' }}>
                <button onClick={() => setShowModal(false)} className="px-4 py-2 rounded-lg text-sm border"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>Cancel</button>
                <button onClick={handleSave} disabled={saving} className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-1.5"
                  style={{ background: 'var(--primary)', color: '#fff' }}>
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  {editAsset ? 'Save Changes' : 'Create Asset'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Valuation Modal */}
        {showValModal && selectedAsset && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
            <div className="w-full max-w-sm rounded-xl border overflow-hidden" style={{ background: 'var(--sidebar)', borderColor: 'var(--border-color)' }}>
              <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--border-color)' }}>
                <h2 className="text-sm font-semibold">Record Valuation — {selectedAsset.name}</h2>
                <button onClick={() => setShowValModal(false)} style={{ color: 'var(--text-tertiary)' }}><X size={16} /></button>
              </div>
              <div className="px-5 py-4 flex flex-col gap-4">
                <FieldRow label="Value *">
                  <input value={valDraft.value} onChange={e => setValDraft(v => ({ ...v, value: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="number" min="0" />
                </FieldRow>
                <FieldRow label="Date">
                  <input value={valDraft.valuation_date} onChange={e => setValDraft(v => ({ ...v, valuation_date: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} type="date" />
                </FieldRow>
                <FieldRow label="Note">
                  <input value={valDraft.note} onChange={e => setValDraft(v => ({ ...v, note: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border text-sm" style={inputStyle} placeholder="Optional note" />
                </FieldRow>
              </div>
              <div className="px-5 py-4 border-t flex gap-2 justify-end" style={{ borderColor: 'var(--border-color)' }}>
                <button onClick={() => setShowValModal(false)} className="px-4 py-2 rounded-lg text-sm border"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>Cancel</button>
                <button onClick={handleSaveValuation} disabled={savingVal} className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-1.5"
                  style={{ background: 'var(--primary)', color: '#fff' }}>
                  {savingVal && <Loader2 size={13} className="animate-spin" />}
                  Record
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete confirm */}
        {confirmDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
            <div className="w-full max-w-sm rounded-xl border p-5 flex flex-col gap-4" style={{ background: 'var(--sidebar)', borderColor: 'var(--border-color)' }}>
              <h2 className="text-sm font-semibold">Delete Asset</h2>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Are you sure you want to delete <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{confirmDelete.name}</span>? This action cannot be undone.
              </p>
              <div className="flex gap-2 justify-end">
                <button onClick={() => setConfirmDelete(null)} className="px-4 py-2 rounded-lg text-sm border"
                  style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}>Cancel</button>
                <button onClick={handleDelete} disabled={deleting} className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50 flex items-center gap-1.5"
                  style={{ background: '#ff3b30', color: '#fff' }}>
                  {deleting && <Loader2 size={13} className="animate-spin" />}
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </AuthGuard>
  );
}

// ── Input style ───────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  background: 'var(--card-bg-solid)',
  borderColor: 'var(--border-color)',
  color: 'var(--text-primary)',
};

// ── FieldRow ─────────────────────────────────────────────────────────────────

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{label}</label>
      {children}
    </div>
  );
}

// ── Overview Tab ──────────────────────────────────────────────────────────────

function OverviewTab({ assets, summary }: {
  assets: AssetRecord[];
  summary: AssetSummary | null;
}) {
  if (!summary || summary.total_count === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3" style={{ color: 'var(--text-tertiary)' }}>
        <Landmark size={40} strokeWidth={1} />
        <p className="text-sm">No assets yet. Add your first asset to get started.</p>
      </div>
    );
  }

  const activeAssets = assets.filter(a => a.status === 'active');
  const totalPurchase = activeAssets.reduce((s, a) => s + (a.purchase_value ?? 0), 0);
  const totalCurrent  = activeAssets.reduce((s, a) => s + a.current_value, 0);
  const totalGL = totalCurrent - totalPurchase;
  const totalGLPct = totalPurchase > 0 ? (totalGL / totalPurchase * 100) : null;

  // group by category (active)
  const byCategory: Record<string, { count: number; value: number }> = {};
  for (const a of activeAssets) {
    if (!byCategory[a.category]) byCategory[a.category] = { count: 0, value: 0 };
    byCategory[a.category].count++;
    byCategory[a.category].value += a.current_value;
  }
  const catEntries = Object.entries(byCategory).sort((a, b) => b[1].value - a[1].value);

  return (
    <div className="flex flex-col gap-6">
      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Net Worth (Active)" value={`$${fmtShort(totalCurrent)}`} sub={`${activeAssets.length} assets`} />
        <StatCard label="Total Invested" value={`$${fmtShort(totalPurchase)}`} sub="purchase value" />
        <StatCard
          label="Total Gain / Loss"
          value={totalPurchase > 0 ? `${totalGL >= 0 ? '+' : ''}$${fmtShort(Math.abs(totalGL))}` : '—'}
          sub={totalGLPct != null ? `${totalGL >= 0 ? '+' : ''}${totalGLPct.toFixed(1)}%` : ''}
          valueColor={totalGL >= 0 ? '#34c759' : '#ff3b30'}
        />
        <StatCard label="Total Assets" value={String(summary.total_count)} sub={`${summary.total_count - (summary.active_count ?? 0)} inactive`} />
      </div>

      {/* By category */}
      {catEntries.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide mb-3" style={{ color: 'var(--text-tertiary)' }}>Portfolio Breakdown</h3>
          <div className="flex flex-col gap-2">
            {catEntries.map(([cat, data]) => {
              const cfg = CATEGORY_CONFIG[cat as AssetCategory];
              const pct = totalCurrent > 0 ? (data.value / totalCurrent * 100) : 0;
              const Icon = cfg?.Icon ?? Package;
              return (
                <div key={cat} className="flex items-center gap-3 p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}>
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--sidebar-hover)' }}>
                    <Icon size={16} strokeWidth={1.5} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">{cfg?.label ?? cat}</span>
                      <span className="text-sm font-semibold">{fmt(data.value)}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full" style={{ background: 'var(--border-color)' }}>
                        <div className="h-1.5 rounded-full" style={{ width: `${pct}%`, background: 'var(--primary)' }} />
                      </div>
                      <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{pct.toFixed(1)}%</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Top assets */}
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide mb-3" style={{ color: 'var(--text-tertiary)' }}>Top Assets by Value</h3>
        <div className="flex flex-col gap-2">
          {[...activeAssets].sort((a, b) => b.current_value - a.current_value).slice(0, 5).map(a => {
            const gl = gainLoss(a.current_value, a.purchase_value);
            const Icon = CATEGORY_CONFIG[a.category]?.Icon ?? Package;
            return (
              <div key={a.id} className="flex items-center gap-3 p-3 rounded-lg border" style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--sidebar-hover)' }}>
                  <Icon size={15} strokeWidth={1.5} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{a.name}</p>
                  <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{CATEGORY_CONFIG[a.category]?.label}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold">{fmt(a.current_value, a.currency)}</p>
                  {gl && (
                    <p className="text-xs" style={{ color: gl.diff >= 0 ? '#34c759' : '#ff3b30' }}>
                      {gl.diff >= 0 ? '+' : ''}{gl.pct.toFixed(1)}%
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── StatCard ──────────────────────────────────────────────────────────────────

function StatCard({ label, value, sub, valueColor }: { label: string; value: string; sub?: string; valueColor?: string }) {
  return (
    <div className="p-4 rounded-xl border" style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}>
      <p className="text-xs mb-1" style={{ color: 'var(--text-tertiary)' }}>{label}</p>
      <p className="text-xl font-bold" style={{ color: valueColor || 'var(--text-primary)' }}>{value}</p>
      {sub && <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>{sub}</p>}
    </div>
  );
}

// ── List Tab ──────────────────────────────────────────────────────────────────

function ListTab({ assets, selectedAsset, valuations, loadingDetail, onSelect, onEdit, onDelete, onAddValuation }: {
  assets: AssetRecord[];
  selectedAsset: AssetRecord | null;
  valuations: AssetValuation[];
  loadingDetail: boolean;
  onSelect: (a: AssetRecord) => void;
  onEdit: (a: AssetRecord) => void;
  onDelete: (a: AssetRecord) => void;
  onAddValuation: () => void;
}) {
  if (assets.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3" style={{ color: 'var(--text-tertiary)' }}>
        <Package size={40} strokeWidth={1} />
        <p className="text-sm">No assets found for the current filters.</p>
      </div>
    );
  }

  return (
    <div className="flex gap-4 h-full">
      {/* Asset list */}
      <div className="flex-1 flex flex-col gap-2 overflow-y-auto">
        {assets.map(a => {
          const gl = gainLoss(a.current_value, a.purchase_value);
          const Icon = CATEGORY_CONFIG[a.category]?.Icon ?? Package;
          const statusCfg = STATUS_CONFIG[a.status];
          const isSelected = selectedAsset?.id === a.id;
          return (
            <div key={a.id}
              onClick={() => onSelect(a)}
              className="flex items-center gap-3 p-4 rounded-xl border cursor-pointer transition-colors"
              style={{
                borderColor: isSelected ? 'var(--primary)' : 'var(--border-color)',
                background: isSelected ? 'var(--sidebar-hover)' : 'var(--card-bg-solid)',
              }}>
              <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'var(--sidebar)' }}>
                <Icon size={18} strokeWidth={1.5} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium truncate">{a.name}</span>
                  <span className="text-xs px-1.5 py-0.5 rounded-md flex-shrink-0"
                    style={{ background: `${statusCfg.color}22`, color: statusCfg.color }}>
                    {statusCfg.label}
                  </span>
                </div>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                  {CATEGORY_CONFIG[a.category]?.label}
                  {a.location ? ` · ${a.location}` : ''}
                </p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="text-sm font-semibold">{fmt(a.current_value, a.currency)}</p>
                {gl && (
                  <p className="text-xs flex items-center justify-end gap-0.5" style={{ color: gl.diff >= 0 ? '#34c759' : '#ff3b30' }}>
                    {gl.diff >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                    {gl.diff >= 0 ? '+' : ''}{gl.pct.toFixed(1)}%
                  </p>
                )}
              </div>
              <div className="flex gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
                <button onClick={() => onEdit(a)} className="p-1.5 rounded-lg transition-colors"
                  style={{ color: 'var(--text-tertiary)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--sidebar-hover)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                  <Pencil size={13} strokeWidth={2} />
                </button>
                <button onClick={() => onDelete(a)} className="p-1.5 rounded-lg transition-colors"
                  style={{ color: 'var(--text-tertiary)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,59,48,0.1)', e.currentTarget.style.color = '#ff3b30')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent', e.currentTarget.style.color = 'var(--text-tertiary)')}>
                  <Trash2 size={13} strokeWidth={2} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detail panel */}
      {selectedAsset && (
        <div className="w-72 flex-shrink-0 rounded-xl border overflow-hidden flex flex-col" style={{ borderColor: 'var(--border-color)', background: 'var(--card-bg-solid)' }}>
          <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-color)' }}>
            <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>Detail</span>
            <button onClick={onAddValuation} className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg"
              style={{ background: 'var(--sidebar-hover)', color: 'var(--text-secondary)' }}>
              <Plus size={12} /> Valuation
            </button>
          </div>
          <div className="overflow-y-auto flex-1 p-4 flex flex-col gap-3">
            {loadingDetail ? (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <Loader2 size={12} className="animate-spin" /> Loading…
              </div>
            ) : (
              <>
                <div>
                  <p className="text-base font-semibold">{selectedAsset.name}</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-tertiary)' }}>{CATEGORY_CONFIG[selectedAsset.category]?.label}</p>
                </div>
                <div className="flex flex-col gap-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  <DetailRow Icon={DollarSign} label="Current Value" value={fmt(selectedAsset.current_value, selectedAsset.currency)} />
                  {selectedAsset.purchase_value != null && (
                    <DetailRow Icon={Tag} label="Purchase Value" value={fmt(selectedAsset.purchase_value, selectedAsset.currency)} />
                  )}
                  {selectedAsset.purchase_date && (
                    <DetailRow Icon={Calendar} label="Purchased" value={selectedAsset.purchase_date} />
                  )}
                  {selectedAsset.location && (
                    <DetailRow Icon={MapPin} label="Location" value={selectedAsset.location} />
                  )}
                  {selectedAsset.serial_number && (
                    <DetailRow Icon={Hash} label="Serial No." value={selectedAsset.serial_number} />
                  )}
                  {selectedAsset.depreciation_rate != null && (
                    <DetailRow Icon={Percent} label="Depreciation" value={`${selectedAsset.depreciation_rate}% /yr`} />
                  )}
                  {selectedAsset.insurance_info && (
                    <DetailRow Icon={Shield} label="Insurance" value={selectedAsset.insurance_info} />
                  )}
                </div>
                {selectedAsset.tags && selectedAsset.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selectedAsset.tags.map(t => (
                      <span key={t} className="text-xs px-2 py-0.5 rounded-md" style={{ background: 'var(--sidebar-hover)', color: 'var(--text-secondary)' }}>{t}</span>
                    ))}
                  </div>
                )}
                {selectedAsset.notes && (
                  <p className="text-xs p-2 rounded-lg" style={{ background: 'var(--sidebar)', color: 'var(--text-secondary)' }}>{selectedAsset.notes}</p>
                )}

                {/* Valuation history */}
                {valuations.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-tertiary)' }}>VALUATION HISTORY</p>
                    <div className="flex flex-col gap-1.5">
                      {valuations.slice(0, 8).map(v => (
                        <div key={v.id} className="flex items-center justify-between">
                          <div>
                            <p className="text-xs font-medium">{fmt(v.value, selectedAsset.currency)}</p>
                            {v.note && <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{v.note}</p>}
                          </div>
                          <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>{v.valuation_date}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── DetailRow ─────────────────────────────────────────────────────────────────

function DetailRow({ Icon, label, value }: { Icon: React.ComponentType<{ size: number; strokeWidth?: number; className?: string }>; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2">
      <Icon size={13} strokeWidth={1.5} className="mt-0.5 flex-shrink-0" />
      <span style={{ color: 'var(--text-tertiary)' }}>{label}:</span>
      <span className="flex-1 text-right font-medium" style={{ color: 'var(--text-primary)' }}>{value}</span>
    </div>
  );
}
