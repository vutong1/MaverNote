'use client';

import { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Filter,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Settings2,
  Columns3,
  Eye,
  EyeOff,
  X,
  GroupIcon,
  Pencil,
  Trash2,
  ChevronUp,
  ChevronDown,
  GripVertical,
  Brain,
  TableProperties,
  Search,
  Bookmark,
  BookmarkPlus,
  Share2,
} from 'lucide-react';
import { ColumnConfig, ColumnDataType, DropdownOption, FilterConfig, SortConfig, ViewMode, SavedView } from '@/types';
import { FileText, Clock, Calendar, List, Type, Hash, CheckSquare, Link, Timer } from 'lucide-react';
import { NATIVE_TASK_FIELDS } from '@/lib/column-layouts';

interface ToolbarProps {
  onAddRecord: () => void;
  columns: ColumnConfig[];
  onColumnsChange: (cols: ColumnConfig[]) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  filters: FilterConfig[];
  onFiltersChange: (filters: FilterConfig[]) => void;
  sort: SortConfig | null;
  onSortChange: (sort: SortConfig | null) => void;
  groupBy: string | null;
  onGroupByChange: (field: string | null) => void;
  rowHeight: 'compact' | 'default' | 'comfortable';
  onRowHeightChange: (h: 'compact' | 'default' | 'comfortable') => void;
  isAllTasks?: boolean;
  /** Hide manual “Group by” (e.g. Today view uses its own layout). */
  hideGroupBy?: boolean;
  /** ADHD focus mode active */
  adhdMode?: boolean;
  /** Called when user toggles ADHD mode */
  onAdhdModeChange?: (val: boolean) => void;
  /** List mode (classic project spreadsheet) vs ADHD grouped */
  listMode?: boolean;
  onListModeChange?: (val: boolean) => void;
  /** Hide completed tasks from the project view (they stay in the Completed tab) */
  hideCompleted?: boolean;
  onHideCompletedChange?: (val: boolean) => void;
  /** Workspace ID — needed for saved-views CRUD */
  workspaceId?: string;
  /** Current search query string (with optional operators like status:X) */
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  /** Snapshot of current filter/sort/group/columns to save as a view */
  currentViewConfig?: Record<string, unknown>;
  /** Called when the user picks a saved view to load */
  onLoadView?: (config: Record<string, unknown>) => void;
}

function DropdownPanel({
  open,
  onClose,
  children,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title: string;
}) {
  if (!open) return null;
  return (
    <>
      <div
        className="fixed inset-0 z-[9990] transition-opacity"
        style={{ background: 'color-mix(in srgb, var(--background) 35%, transparent)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
        onClick={onClose}
      />
      <div className="mav-dropdown-panel absolute top-full left-0 mt-2 rounded-2xl z-[9991] min-w-[260px] context-menu-appear glass-surface-strong">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border-color)]">
          <span className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>{title}</span>
          <button onClick={onClose} className="p-1 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors">
            <X size={12} style={{ color: 'var(--text-tertiary)' }} />
          </button>
        </div>
        <div className="p-2.5">{children}</div>
      </div>
    </>
  );
}

export default function Toolbar({
  onAddRecord,
  columns,
  onColumnsChange,
  viewMode,
  onViewModeChange,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  groupBy,
  onGroupByChange,
  rowHeight,
  onRowHeightChange,
  isAllTasks,
  hideGroupBy = false,
  adhdMode = false,
  onAdhdModeChange,
  listMode = false,
  onListModeChange,
  hideCompleted = false,
  onHideCompletedChange,
  workspaceId,
  searchQuery = '',
  onSearchChange,
  currentViewConfig,
  onLoadView,
}: ToolbarProps) {
  const [showCustomize, setShowCustomize] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [showSort, setShowSort] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [showViewSettings, setShowViewSettings] = useState(false);
  const [showViews, setShowViews] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [viewsLoading, setViewsLoading] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [newViewShared, setNewViewShared] = useState(false);
  const [saveViewMsg, setSaveViewMsg] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (showViews && workspaceId) {
      setViewsLoading(true);
      import('@/lib/api').then(({ api }) =>
        api.views.list(workspaceId)
          .then(setSavedViews)
          .catch(() => setSavedViews([]))
          .finally(() => setViewsLoading(false))
      );
    }
  }, [showViews, workspaceId]);

  const handleSaveView = async () => {
    if (!newViewName.trim() || !workspaceId || !currentViewConfig) return;
    setSavingView(true);
    setSaveViewMsg('');
    try {
      const { api } = await import('@/lib/api');
      const created = await api.views.create({
        workspace_id: workspaceId,
        name: newViewName.trim(),
        config: currentViewConfig,
        is_shared: newViewShared,
      });
      setSavedViews(prev => [created, ...prev]);
      setNewViewName('');
      setNewViewShared(false);
      setSaveViewMsg('Saved!');
      setTimeout(() => setSaveViewMsg(''), 2000);
    } catch {
      setSaveViewMsg('Failed to save');
    } finally {
      setSavingView(false);
    }
  };

  const handleDeleteView = async (id: string) => {
    try {
      const { api } = await import('@/lib/api');
      await api.views.delete(id);
      setSavedViews(prev => prev.filter(v => v.id !== id));
    } catch { /* ignore */ }
  };

  const SEARCH_OPERATORS = [
    { op: 'status:', hint: 'Todo / In process / Completed / Stalled' },
    { op: 'priority:', hint: 'Important / Normal / Low' },
    { op: 'assignee:', hint: 'name of assignee' },
    { op: 'tag:', hint: 'tag name' },
    { op: 'due:', hint: 'YYYY-MM-DD' },
  ];

  const [showAddCol, setShowAddCol] = useState(false);
  const [newColLabel, setNewColLabel] = useState('');
  const [addColStep, setAddColStep] = useState<'type' | 'name' | 'dropdown-setup'>('type');
  const [addColType, setAddColType] = useState<ColumnDataType>('text');
  const [dropdownItems, setDropdownItems] = useState<DropdownOption[]>([{ value: 'Option 1', label: 'Option 1', color: '#3b82f6' }]);
  const [newDropdownLabel, setNewDropdownLabel] = useState('');
  const [newDropdownColor, setNewDropdownColor] = useState('#3b82f6');
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameLabel, setRenameLabel] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  const DROPDOWN_COLORS = ['#3b82f6','#22c55e','#ef4444','#f59e0b','#a855f7','#06b6d4','#ec4899','#64748b','#f97316','#14b8a6'];

  const sortableFields = columns.filter((c) => c.key !== 'task_number');

  const existingKeys = new Set(columns.map((c) => c.key));
  const nativePool = NATIVE_TASK_FIELDS.filter((c) => !existingKeys.has(c.key));

  const moveCol = (key: string, dir: -1 | 1) => {
    const idx = columns.findIndex((c) => c.key === key);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[idx], next[target]] = [next[target], next[idx]];
    onColumnsChange(next);
  };

  const removeCol = (key: string) => {
    onColumnsChange(columns.filter((c) => c.key !== key));
  };

  const addNativeCol = (key: string) => {
    const tpl = NATIVE_TASK_FIELDS.find((c) => c.key === key);
    if (!tpl) return;
    onColumnsChange([...columns, { ...tpl, visible: true }]);
    setShowAddCol(false);
  };

  const resetAddCol = () => {
    setShowAddCol(false);
    setAddColStep('type');
    setAddColType('text');
    setNewColLabel('');
    setDropdownItems([{ value: 'Option 1', label: 'Option 1', color: '#3b82f6' }]);
    setNewDropdownLabel('');
  };

  const commitAddCustomCol = () => {
    const label = newColLabel.trim();
    if (!label) return;
    const uuid = crypto.randomUUID();
    const key = `custom:${uuid}`;
    const col: ColumnConfig = { key, label, width: 140, visible: true, resizable: true, isCustom: true, dataType: addColType };
    if (addColType === 'dropdown') {
      col.dropdownOptions = dropdownItems.filter((d) => d.label.trim());
    }
    if (addColType === 'multi_select') {
      col.multiSelectOptions = dropdownItems.filter((d) => d.label.trim());
      col.width = 160;
    }
    if (addColType === 'currency') {
      col.numberFormat = 'currency_vnd';
      col.width = 130;
    }
    if (addColType === 'rating') {
      col.ratingMax = 5;
      col.width = 100;
    }
    if (addColType === 'progress') {
      col.width = 120;
    }
    onColumnsChange([...columns, col]);
    resetAddCol();
  };

  const addDropdownItem = () => {
    const lbl = newDropdownLabel.trim();
    if (!lbl) return;
    setDropdownItems([...dropdownItems, { value: lbl, label: lbl, color: newDropdownColor }]);
    setNewDropdownLabel('');
  };

  const startRename = (key: string, currentLabel: string) => {
    setRenamingKey(key);
    setRenameLabel(currentLabel);
    setTimeout(() => renameInputRef.current?.focus(), 0);
  };

  const commitRename = () => {
    if (!renamingKey) return;
    const trimmed = renameLabel.trim();
    if (trimmed) {
      onColumnsChange(columns.map((c) => (c.key === renamingKey ? { ...c, label: trimmed } : c)));
    }
    setRenamingKey(null);
    setRenameLabel('');
  };

  return (
    <div className="mav-toolbar flex flex-wrap items-center gap-1.5 px-4 py-2.5 relative z-30">
      <button
        onClick={onAddRecord}
        className="mav-toolbar-add flex items-center gap-1.5 px-3.5 py-[6px] text-[12px] font-semibold rounded-xl transition-all"
      >
        <Plus size={14} />
        Add Record
      </button>

      <div className="mav-toolbar-separator w-px h-5 mx-1" />

      {/* ── Search ─────────────────────────────────────────────── */}
      <div className="relative">
        <button
          onClick={() => { setShowSearch(!showSearch); setTimeout(() => searchInputRef.current?.focus(), 50); }}
          className={`flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium rounded-lg transition-colors ${
            searchQuery ? '' : 'hover:bg-[var(--sidebar-hover)]'
          }`}
          style={searchQuery ? { color: 'var(--primary)', background: 'var(--primary-light)' } : { color: 'var(--text-secondary)' }}
        >
          <Search size={13} />
          {searchQuery ? <span className="max-w-[120px] truncate">{searchQuery}</span> : 'Search'}
          {searchQuery && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSearchChange?.(''); }}
              className="ml-0.5 p-0.5 hover:bg-[var(--sidebar-hover)] rounded"
            ><X size={10} /></button>
          )}
        </button>
        <DropdownPanel open={showSearch} onClose={() => setShowSearch(false)} title="Search Tasks">
          <div className="w-[280px]">
            <div className="flex items-center gap-1.5 border border-[var(--border-color)] rounded-lg px-2 py-1.5 mb-2" style={{ background: 'var(--card-bg)' }}>
              <Search size={12} style={{ color: 'var(--text-tertiary)' }} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange?.(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') { setShowSearch(false); } }}
                placeholder='Search… or use status:X priority:Y'
                className="flex-1 text-xs bg-transparent border-none outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              {searchQuery && (
                <button type="button" onClick={() => onSearchChange?.('')} className="p-0.5 rounded hover:bg-[var(--sidebar-hover)]">
                  <X size={10} style={{ color: 'var(--text-tertiary)' }} />
                </button>
              )}
            </div>
            <p className="text-[10px] font-semibold uppercase mb-1.5" style={{ color: 'var(--text-tertiary)' }}>Operator hints</p>
            <div className="space-y-0.5">
              {SEARCH_OPERATORS.map(({ op, hint }) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => {
                    const base = searchQuery.replace(new RegExp(`${op.replace(':', '\\:')}\\S*\\s?`, 'g'), '').trim();
                    onSearchChange?.(`${base ? base + ' ' : ''}${op}`);
                    setTimeout(() => searchInputRef.current?.focus(), 50);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left hover:bg-[var(--sidebar-hover)] transition-colors"
                >
                  <code className="text-[11px] font-mono font-bold" style={{ color: 'var(--primary)' }}>{op}</code>
                  <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>{hint}</span>
                </button>
              ))}
            </div>
          </div>
        </DropdownPanel>
      </div>

      {/* ── Saved Views ─────────────────────────────────────────── */}
      {workspaceId && (
        <div className="relative">
          <button
            onClick={() => setShowViews(!showViews)}
            className="flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Bookmark size={13} />
            Views
          </button>
          <DropdownPanel open={showViews} onClose={() => setShowViews(false)} title="Saved Views">
            <div className="w-[260px] space-y-2">
              {/* Existing views */}
              {viewsLoading ? (
                <p className="text-xs text-center py-2" style={{ color: 'var(--text-tertiary)' }}>Loading…</p>
              ) : savedViews.length === 0 ? (
                <p className="text-xs text-center py-2" style={{ color: 'var(--text-tertiary)' }}>No saved views yet</p>
              ) : (
                <div className="max-h-[200px] overflow-y-auto space-y-0.5">
                  {savedViews.map(v => (
                    <div key={v.id} className="flex items-center gap-1 group">
                      <button
                        type="button"
                        onClick={() => { onLoadView?.(v.config); setShowViews(false); }}
                        className="flex-1 text-left px-2 py-1.5 rounded-md text-xs hover:bg-[var(--sidebar-hover)] transition-colors"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="font-medium truncate block">{v.name}</span>
                        {v.is_shared === 1 && (
                          <span className="text-[10px]" style={{ color: 'var(--text-tertiary)' }}>
                            <Share2 size={9} className="inline mr-0.5" />Shared
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteView(v.id)}
                        className="p-1 rounded hover:bg-red-50 text-red-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      ><Trash2 size={11} /></button>
                    </div>
                  ))}
                </div>
              )}
              {/* Save current view */}
              {currentViewConfig && (
                <div className="pt-2 border-t" style={{ borderColor: 'var(--border-color)' }}>
                  <p className="text-[10px] font-semibold uppercase mb-1.5" style={{ color: 'var(--text-tertiary)' }}>Save current view</p>
                  <div className="flex items-center gap-1 mb-1.5">
                    <input
                      type="text"
                      value={newViewName}
                      onChange={(e) => setNewViewName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSaveView(); }}
                      placeholder="View name…"
                      className="flex-1 text-xs border border-[var(--border-color)] rounded px-2 py-1 bg-transparent focus:outline-none focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)]"
                      style={{ color: 'var(--text-primary)' }}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={newViewShared}
                        onChange={(e) => setNewViewShared(e.target.checked)}
                        className="rounded"
                      />
                      Share with team
                    </label>
                    <button
                      type="button"
                      disabled={!newViewName.trim() || savingView}
                      onClick={handleSaveView}
                      className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg font-semibold disabled:opacity-40"
                      style={{ background: 'var(--primary)', color: '#fff' }}
                    >
                      <BookmarkPlus size={11} />
                      {savingView ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                  {saveViewMsg && (
                    <p className="text-[11px] mt-1" style={{ color: saveViewMsg === 'Saved!' ? 'var(--success)' : 'var(--danger)' }}>{saveViewMsg}</p>
                  )}
                </div>
              )}
            </div>
          </DropdownPanel>
        </div>
      )}

      <div className="relative">
        <button
          onClick={() => setShowCustomize(!showCustomize)}
          className="flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Columns3 size={13} />
          Customize Field
        </button>
        <DropdownPanel open={showCustomize} onClose={() => { setShowCustomize(false); setRenamingKey(null); setShowAddCol(false); }} title="Manage Columns">
          <div className="max-h-[320px] overflow-y-auto space-y-0.5">
            {columns.map((col, idx) => (
              <div key={col.key} className="flex items-center gap-1 px-1 py-1 hover:bg-[var(--sidebar-hover)] rounded group">
                <GripVertical size={10} className="text-[var(--text-tertiary)] shrink-0" />
                <input
                  type="checkbox"
                  checked={col.visible}
                  onChange={(e) => onColumnsChange(columns.map((c) => (c.key === col.key ? { ...c, visible: e.target.checked } : c)))}
                  className="rounded text-[var(--primary)] shrink-0"
                />
                {renamingKey === col.key ? (
                  <input
                    ref={renameInputRef}
                    value={renameLabel}
                    onChange={(e) => setRenameLabel(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') { setRenamingKey(null); setRenameLabel(''); }
                    }}
                    className="text-xs flex-1 min-w-0 border border-[var(--primary)] rounded px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-[var(--primary-light)] bg-[var(--background)] text-[var(--text-primary)]"
                  />
                ) : (
                  <span className="text-xs flex-1 min-w-0 truncate text-[var(--text-primary)]">{col.label}</span>
                )}
                <div className="flex items-center gap-0 opacity-0 group-hover:opacity-100 shrink-0">
                  <button type="button" className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded text-[var(--text-secondary)]" title="Move up" onClick={() => moveCol(col.key, -1)} disabled={idx === 0}>
                    <ChevronUp size={11} />
                  </button>
                  <button type="button" className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded text-[var(--text-secondary)]" title="Move down" onClick={() => moveCol(col.key, 1)} disabled={idx === columns.length - 1}>
                    <ChevronDown size={11} />
                  </button>
                  <button type="button" className="p-0.5 hover:bg-[var(--sidebar-hover)] rounded text-[var(--text-secondary)]" title="Rename" onClick={() => startRename(col.key, col.label)}>
                    <Pencil size={10} />
                  </button>
                  {!isAllTasks && col.key !== 'task_number' && col.key !== 'title' && (
                    <button type="button" className="p-0.5 hover:bg-[var(--danger-light)] text-[var(--danger)] rounded" title="Remove column" onClick={() => removeCol(col.key)}>
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {!isAllTasks && (
            <div className="mt-2 pt-2 border-t border-[var(--border-color)]">
              {!showAddCol ? (
                <button type="button" className="text-xs text-[var(--primary)] hover:underline flex items-center gap-1" onClick={() => { setShowAddCol(true); setAddColStep('type'); }}>
                  <Plus size={12} /> Add Column
                </button>
              ) : (
                <div className="space-y-2">
                  {nativePool.length > 0 && addColStep === 'type' && (
                    <div>
                      <p className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase mb-1">Built-in fields</p>
                      <div className="flex flex-wrap gap-1 mb-2">
                        {nativePool.map((c) => (
                          <button key={c.key} type="button" className="text-[11px] px-2 py-1 bg-[var(--sidebar-bg)] text-[var(--text-secondary)] hover:bg-[var(--primary-light)] hover:text-[var(--primary)] rounded-full transition-colors" onClick={() => addNativeCol(c.key)}>
                            {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {addColStep === 'type' && (
                    <div>
                      <p className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase mb-1.5">New column type</p>
                      <div className="space-y-0.5 max-h-[320px] overflow-y-auto">
                        {([
                          { type: 'text' as ColumnDataType, icon: <Type size={13} className="text-[var(--text-secondary)]" />, label: 'Text', desc: 'Free text field' },
                          { type: 'number' as ColumnDataType, icon: <Hash size={13} className="text-cyan-500" />, label: 'Number', desc: 'Integer or decimal value' },
                          { type: 'currency' as ColumnDataType, icon: <span className="text-[13px] font-bold text-emerald-600 leading-none">₫</span>, label: 'Currency', desc: 'VND / USD with formatting' },
                          { type: 'checkbox' as ColumnDataType, icon: <CheckSquare size={13} className="text-teal-500" />, label: 'Checkbox', desc: 'Yes / No toggle' },
                          { type: 'url' as ColumnDataType, icon: <Link size={13} className="text-sky-500" />, label: 'URL', desc: 'Clickable link' },
                          { type: 'email' as ColumnDataType, icon: <span className="text-[12px] font-bold text-blue-500 leading-none">@</span>, label: 'Email', desc: 'Email address (mailto link)' },
                          { type: 'phone' as ColumnDataType, icon: <span className="text-[12px] font-bold text-green-600 leading-none">#</span>, label: 'Phone', desc: 'Phone number (tel link)' },
                          { type: 'date' as ColumnDataType, icon: <Calendar size={13} className="text-green-500" />, label: 'Date', desc: 'Date picker' },
                          { type: 'time' as ColumnDataType, icon: <Timer size={13} className="text-indigo-500" />, label: 'Time', desc: 'HH:mm clock time' },
                          { type: 'time_estimate' as ColumnDataType, icon: <Clock size={13} className="text-orange-500" />, label: 'Time Estimate', desc: 'Hours / Days picker' },
                          { type: 'dropdown' as ColumnDataType, icon: <List size={13} className="text-purple-500" />, label: 'Dropdown', desc: 'Single-select with colors' },
                          { type: 'multi_select' as ColumnDataType, icon: <List size={13} className="text-pink-500" />, label: 'Multi-Select', desc: 'Multiple tags at once' },
                          { type: 'rating' as ColumnDataType, icon: <span className="text-amber-400 leading-none text-[13px]">★</span>, label: 'Rating', desc: 'Star rating (1–5)' },
                          { type: 'progress' as ColumnDataType, icon: <span className="text-[10px] font-bold text-blue-500 leading-none">%</span>, label: 'Progress', desc: '0–100% progress bar' },
                          { type: 'color_label' as ColumnDataType, icon: <span className="w-3 h-3 rounded-sm bg-purple-500 inline-block" />, label: 'Color Label', desc: 'Color swatch picker' },
                          { type: 'task' as ColumnDataType, icon: <FileText size={13} className="text-blue-500" />, label: 'Task Reference', desc: 'Linked task reference' },
                        ]).map((t) => (
                          <button
                            key={t.type}
                            type="button"
                            className="w-full flex items-center gap-2.5 px-2 py-2 text-left hover:bg-[var(--sidebar-hover)] rounded-md transition-colors"
                            onClick={() => {
                              setAddColType(t.type);
                              setAddColStep(t.type === 'dropdown' || t.type === 'multi_select' ? 'dropdown-setup' : 'name');
                            }}
                          >
                            <span className="w-[13px] flex items-center justify-center shrink-0">{t.icon}</span>
                            <div>
                              <div className="text-xs font-medium text-[var(--text-primary)]">{t.label}</div>
                              <div className="text-[10px] text-[var(--text-tertiary)]">{t.desc}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {addColStep === 'name' && (
                    <div>
                      <p className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase mb-1">Column name</p>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={newColLabel}
                          onChange={(e) => setNewColLabel(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') commitAddCustomCol(); }}
                          placeholder="Column name"
                          className="text-xs flex-1 border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[var(--primary)] focus:border-transparent"
                          autoFocus
                        />
                        <button type="button" disabled={!newColLabel.trim()} className="text-xs px-2 py-1 bg-[var(--primary)] text-white rounded hover:opacity-90 disabled:opacity-40 font-semibold" onClick={commitAddCustomCol}>
                          Add
                        </button>
                      </div>
                    </div>
                  )}

                  {addColStep === 'dropdown-setup' && (
                    <div>
                      <p className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase mb-1">Column name</p>
                      <input
                        type="text"
                        value={newColLabel}
                        onChange={(e) => setNewColLabel(e.target.value)}
                        placeholder="Column name"
                        className="text-xs w-full border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] rounded px-2 py-1 mb-2 focus:outline-none focus:ring-1 focus:ring-[var(--primary)] focus:border-transparent"
                        autoFocus
                      />
                      <p className="text-[10px] font-semibold text-[var(--text-tertiary)] uppercase mb-1">
                        {addColType === 'multi_select' ? 'Tags' : 'Options'}
                      </p>
                      <div className="space-y-1 mb-2 max-h-[140px] overflow-y-auto pr-1">
                        {dropdownItems.map((item, i) => (
                          <div key={i} className="flex items-center gap-1.5 group/opt">
                            <div className="flex flex-col gap-0 opacity-0 group-hover/opt:opacity-100 shrink-0">
                              <button type="button" className="p-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] leading-none disabled:opacity-20" disabled={i === 0}
                                onClick={() => { const next = [...dropdownItems]; [next[i-1], next[i]] = [next[i], next[i-1]]; setDropdownItems(next); }}>
                                <ChevronUp size={9} />
                              </button>
                              <button type="button" className="p-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] leading-none disabled:opacity-20" disabled={i === dropdownItems.length - 1}
                                onClick={() => { const next = [...dropdownItems]; [next[i], next[i+1]] = [next[i+1], next[i]]; setDropdownItems(next); }}>
                                <ChevronDown size={9} />
                              </button>
                            </div>
                            <span className="w-3 h-3 rounded-full shrink-0 cursor-pointer hover:opacity-80" style={{ backgroundColor: item.color }}
                              title="Click to change color"
                              onClick={() => setNewDropdownColor(item.color)} />
                            <span className="text-xs flex-1 truncate text-[var(--text-primary)]">{item.label}</span>
                            <button type="button" className="text-[var(--text-tertiary)] hover:text-[var(--danger)] p-0.5 opacity-0 group-hover/opt:opacity-100"
                              onClick={() => setDropdownItems(dropdownItems.filter((_, j) => j !== i))}>
                              <X size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <div className="flex gap-0.5 shrink-0 flex-wrap">
                          {DROPDOWN_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              className={`w-4 h-4 rounded-full border-2 transition-transform ${newDropdownColor === c ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'}`}
                              style={{ backgroundColor: c }}
                              onClick={() => setNewDropdownColor(c)}
                            />
                          ))}
                          <input
                            type="color"
                            value={newDropdownColor}
                            onChange={(e) => setNewDropdownColor(e.target.value)}
                            className="w-4 h-4 rounded-full cursor-pointer border border-[var(--border-color)] bg-transparent p-0"
                            title="Custom color"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-1 mt-1">
                        <input
                          type="text"
                          value={newDropdownLabel}
                          onChange={(e) => setNewDropdownLabel(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') addDropdownItem(); }}
                          placeholder="Option label"
                          className="text-xs flex-1 border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[var(--primary)] focus:border-transparent"
                        />
                        <button type="button" disabled={!newDropdownLabel.trim()} className="text-xs px-2 py-1 bg-[var(--sidebar-bg)] text-[var(--text-primary)] rounded hover:bg-[var(--sidebar-hover)] disabled:opacity-40 font-bold" onClick={addDropdownItem}>
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={!newColLabel.trim() || dropdownItems.length === 0}
                        className="mt-2 w-full text-xs px-2 py-1.5 bg-[var(--primary)] text-white rounded hover:opacity-90 disabled:opacity-40 font-semibold transition-opacity"
                        onClick={commitAddCustomCol}
                      >
                        Create Column
                      </button>
                    </div>
                  )}

                  <button type="button" className="text-[11px] text-[var(--text-secondary)] hover:underline" onClick={resetAddCol}>Cancel</button>
                </div>
              )}
            </div>
          )}
        </DropdownPanel>
      </div>

      {/* View Settings */}
      <div className="relative">
        <button
          onClick={() => setShowViewSettings(!showViewSettings)}
          className={`flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium rounded-lg transition-colors ${
            adhdMode || listMode || hideCompleted ? '' : 'hover:bg-[var(--sidebar-hover)]'
          }`}
          style={(adhdMode || listMode || hideCompleted) ? { color: 'var(--primary)', background: 'var(--primary-light)' } : { color: 'var(--text-secondary)' }}
        >
          <Settings2 size={13} />
          View Settings
          {(adhdMode || listMode || hideCompleted) && (
            <span
              className="text-white text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
              style={{ background: 'var(--primary)' }}
            >
              {(adhdMode ? 1 : 0) + (listMode ? 1 : 0) + (hideCompleted ? 1 : 0)}
            </span>
          )}
        </button>
        <DropdownPanel open={showViewSettings} onClose={() => setShowViewSettings(false)} title="View Settings">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide px-2 pb-1" style={{ color: 'var(--text-tertiary)' }}>
              View Layout
            </p>
            <div className="space-y-1">
              {/* ADHD Mode toggle */}
              <button
                type="button"
                onClick={() => { onAdhdModeChange?.(!adhdMode); }}
                className="w-full flex items-center justify-between gap-3 px-2 py-2.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex items-center justify-center w-[30px] h-[30px] rounded-lg shrink-0" style={{ background: 'var(--primary-light)' }}>
                    <Brain size={16} style={{ color: 'var(--primary)' }} />
                  </div>
                  <div className="text-left">
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>ADHD Mode</div>
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>Smart grouping: Overdue, Today, Upcoming</div>
                  </div>
                </div>
                {/* Toggle switch */}
                <div
                  className="relative w-9 h-5 rounded-full shrink-0 transition-colors duration-200"
                  style={{ background: adhdMode ? 'var(--primary)' : 'var(--border-color)' }}
                >
                  <div
                    className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200"
                    style={{ transform: adhdMode ? 'translateX(17px)' : 'translateX(2px)' }}
                  />
                </div>
              </button>

              {/* List Mode toggle */}
              <button
                type="button"
                onClick={() => { onListModeChange?.(!listMode); }}
                className="w-full flex items-center justify-between gap-3 px-2 py-2.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex items-center justify-center w-[30px] h-[30px] rounded-lg shrink-0" style={{ background: 'var(--primary-light)' }}>
                    <TableProperties size={16} style={{ color: 'var(--primary)' }} />
                  </div>
                  <div className="text-left">
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>List Mode</div>
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>Classic spreadsheet-style project list</div>
                  </div>
                </div>
                <div
                  className="relative w-9 h-5 rounded-full shrink-0 transition-colors duration-200"
                  style={{ background: listMode ? 'var(--primary)' : 'var(--border-color)' }}
                >
                  <div
                    className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200"
                    style={{ transform: listMode ? 'translateX(17px)' : 'translateX(2px)' }}
                  />
                </div>
              </button>
            </div>

            <div className="mt-2.5 pt-2.5 border-t" style={{ borderColor: 'var(--border-color)' }}>
              <p className="text-[10px] font-semibold uppercase tracking-wide px-2 pb-1" style={{ color: 'var(--text-tertiary)' }}>
                Filtering
              </p>
              {/* Hide completed toggle */}
              <button
                type="button"
                onClick={() => { onHideCompletedChange?.(!hideCompleted); }}
                className="w-full flex items-center justify-between gap-3 px-2 py-2.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors"
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex items-center justify-center w-[30px] h-[30px] rounded-lg shrink-0" style={{ background: 'var(--primary-light)' }}>
                    <EyeOff size={16} style={{ color: 'var(--primary)' }} />
                  </div>
                  <div className="text-left">
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>Hide Completed</div>
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>Completed tasks move to the Completed tab</div>
                  </div>
                </div>
                <div
                  className="relative w-9 h-5 rounded-full shrink-0 transition-colors duration-200"
                  style={{ background: hideCompleted ? 'var(--primary)' : 'var(--border-color)' }}
                >
                  <div
                    className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200"
                    style={{ transform: hideCompleted ? 'translateX(17px)' : 'translateX(2px)' }}
                  />
                </div>
              </button>
            </div>

            <div className="mt-2.5 pt-2.5 border-t" style={{ borderColor: 'var(--border-color)' }}>
              <p className="text-[10px] px-2 pb-1" style={{ color: 'var(--text-tertiary)' }}>
                This setting is saved automatically
              </p>
            </div>
          </div>
        </DropdownPanel>
      </div>

      <div className="relative">
        <button
          onClick={() => setShowFilter(!showFilter)}
          className={`flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium rounded-lg transition-colors ${
            filters.length > 0 ? '' : 'hover:bg-[var(--sidebar-hover)]'
          }`}
          style={filters.length > 0 ? { color: 'var(--primary)', background: 'var(--primary-light)' } : { color: 'var(--text-secondary)' }}
        >
          <Filter size={13} />
          Filter
          {filters.length > 0 && (
            <span className="text-white text-[10px] px-1.5 py-0.5 rounded-full font-semibold" style={{ background: 'var(--primary)' }}>{filters.length}</span>
          )}
        </button>
        <DropdownPanel open={showFilter} onClose={() => setShowFilter(false)} title="Filters">
          {filters.map((f, i) => (
            <div key={i} className="flex items-center gap-1.5 mb-2">
              <select
                value={f.field}
                onChange={(e) => {
                  const updated = [...filters];
                  updated[i] = { ...f, field: e.target.value };
                  onFiltersChange(updated);
                }}
                className="text-xs border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] rounded px-1.5 py-1 flex-1 focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
              >
                {columns.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
              <select
                value={f.value}
                onChange={(e) => {
                  const updated = [...filters];
                  updated[i] = { ...f, value: e.target.value };
                  onFiltersChange(updated);
                }}
                className="text-xs border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] rounded px-1.5 py-1 flex-1 focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
              >
                <option value="">All</option>
                {f.field === 'priority' && ['Important', 'Normal', 'Low'].map((v) => <option key={v} value={v}>{v}</option>)}
                {f.field === 'status' && ['Completed', 'In process', 'Stalled', 'Todo'].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              <button
                onClick={() => onFiltersChange(filters.filter((_, idx) => idx !== i))}
                className="p-1 hover:bg-[var(--danger-light)] rounded text-[var(--danger)]"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <button
            onClick={() => onFiltersChange([...filters, { field: 'status', operator: 'equals', value: '' }])}
            className="text-xs text-[var(--primary)] hover:underline mt-1 font-semibold"
          >
            + Add Filter
          </button>
        </DropdownPanel>
      </div>

      {!hideGroupBy && (
        <div className="relative">
          <button
            onClick={() => setShowGroup(!showGroup)}
            className={`flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium rounded-lg transition-colors ${
              groupBy ? '' : 'hover:bg-[var(--sidebar-hover)]'
            }`}
            style={groupBy ? { color: 'var(--primary)', background: 'var(--primary-light)' } : { color: 'var(--text-secondary)' }}
          >
            <GroupIcon size={13} />
            Group By
          </button>
          <DropdownPanel open={showGroup} onClose={() => setShowGroup(false)} title="Group By">
            <button
              onClick={() => { onGroupByChange(null); setShowGroup(false); }}
              className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--sidebar-hover)] ${!groupBy ? 'font-semibold text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}
            >
              None
            </button>
            {['priority', 'status', 'work_for', 'assignees'].map((field) => (
              <button
                key={field}
                onClick={() => { onGroupByChange(field); setShowGroup(false); }}
                className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--sidebar-hover)] ${groupBy === field ? 'font-semibold text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}
              >
                {columns.find((c) => c.key === field)?.label || field}
              </button>
            ))}
          </DropdownPanel>
        </div>
      )}

      <div className="relative">
        <button
          onClick={() => setShowSort(!showSort)}
          className={`flex items-center gap-1.5 px-2.5 py-[6px] text-[12px] font-medium rounded-lg transition-colors ${
            sort ? '' : 'hover:bg-[var(--sidebar-hover)]'
          }`}
          style={sort ? { color: 'var(--primary)', background: 'var(--primary-light)' } : { color: 'var(--text-secondary)' }}
        >
          <ArrowUpDown size={13} />
          Sort
        </button>
        <DropdownPanel open={showSort} onClose={() => setShowSort(false)} title="Sort">
          <button
            onClick={() => { onSortChange(null); setShowSort(false); }}
            className={`w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--sidebar-hover)] ${!sort ? 'font-semibold text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}
          >
            Default
          </button>
          {sortableFields.map((col) => (
            <div key={col.key} className="flex items-center gap-1">
              <button
                onClick={() => { onSortChange({ field: col.key, direction: 'asc' }); setShowSort(false); }}
                className={`flex-1 text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--sidebar-hover)] inline-flex items-center gap-1 ${sort?.field === col.key && sort.direction === 'asc' ? 'font-semibold text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}
              >
                {col.label}
                <ArrowUp size={12} className="shrink-0 opacity-70" aria-hidden />
              </button>
              <button
                onClick={() => { onSortChange({ field: col.key, direction: 'desc' }); setShowSort(false); }}
                className={`flex-1 text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--sidebar-hover)] inline-flex items-center gap-1 ${sort?.field === col.key && sort.direction === 'desc' ? 'font-semibold text-[var(--primary)]' : 'text-[var(--text-primary)]'}`}
              >
                {col.label}
                <ArrowDown size={12} className="shrink-0 opacity-70" aria-hidden />
              </button>
            </div>
          ))}
        </DropdownPanel>
      </div>

      <div className="flex-1" />
    </div>
  );
}
