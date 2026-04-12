'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Play,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  MessageSquare,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import { useWorkspace } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import type { Doc } from '@/types';

// â”€â”€ Types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface ToolDef {
  name: string;
  description: string;
}

interface AiConfig {
  model: string;
  temperature: number;
  max_rounds: number;
  max_rounds_stream: number;
  system_prompt_extra: string;
  tools_disabled: string[];
  openai_api_key_set?: boolean;
  openai_api_key_hint?: string;
  base_prompt_preview?: string;
  all_tools?: ToolDef[];
}

type Tab = 'overview' | 'prompt' | 'tools' | 'config';

const AI_RESULT_PREFIX = 'AI Result:';
const POPULAR_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4-turbo',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-5.4-mini',
  'gpt-3.5-turbo',
];

// â”€â”€ Root â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export default function AiAgentsPage() {
  return (
    <AuthGuard>
      <AiAgentsInner />
    </AuthGuard>
  );
}

// â”€â”€ Main inner component â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function AiAgentsInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [tab, setTab] = useState<Tab>('overview');
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [execDocs, setExecDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Per-tab controlled state
  const [extraInstructions, setExtraInstructions] = useState('');
  const [showBasePrompt, setShowBasePrompt] = useState(false);
  const [disabledTools, setDisabledTools] = useState<Set<string>>(new Set());
  const [cfgModel, setCfgModel] = useState('gpt-4o-mini');
  const [cfgTemp, setCfgTemp] = useState(0.2);
  const [cfgMaxRounds, setCfgMaxRounds] = useState(14);
  const [cfgMaxRoundsStream, setCfgMaxRoundsStream] = useState(8);
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKeySet, setApiKeySet] = useState(false);
  const [apiKeyHint, setApiKeyHint] = useState('');

  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyConfig = (cfg: AiConfig) => {
    setConfig(cfg);
    setExtraInstructions(cfg.system_prompt_extra || '');
    setDisabledTools(new Set(cfg.tools_disabled || []));
    setCfgModel(cfg.model || 'gpt-4o-mini');
    setCfgTemp(cfg.temperature ?? 0.2);
    setCfgMaxRounds(cfg.max_rounds ?? 14);
    setCfgMaxRoundsStream(cfg.max_rounds_stream ?? 8);
    setApiKeySet(!!cfg.openai_api_key_set);
    setApiKeyHint(cfg.openai_api_key_hint || '');
    setCfgApiKey(''); // never pre-fill with real key
  };

  const loadAll = useCallback(async () => {
    setErr(null);
    if (!workspaceId) {
      setLoading(false);
      setExecDocs([]);
      return;
    }
    try {
      const [cfgData, allDocs] = await Promise.all([
        api.ai.getConfig() as unknown as Promise<AiConfig>,
        api.docs.list(workspaceId),
      ]);
      applyConfig(cfgData);
      const results = allDocs
        .filter(d => d.title.startsWith(AI_RESULT_PREFIX))
        .sort((a, b) => {
          const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
          return tb - ta;
        });
      setExecDocs(results);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadAll(); }, [loadAll]);

  const flashSaved = (msg: string) => {
    setSavedMsg(msg);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedMsg(null), 3000);
  };

  const save = async (patch: Record<string, unknown>, label: string) => {
    setSaving(true);
    try {
      const updated = await api.ai.updateConfig(patch) as unknown as AiConfig;
      applyConfig(updated);
      flashSaved(label);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const allTools = config?.all_tools ?? [];
  const enabledCount = allTools.length - disabledTools.size;

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'overview', label: 'Overview', icon: <Bot size={13} /> },
    { key: 'prompt', label: 'System Prompt', icon: <MessageSquare size={13} /> },
    { key: 'tools', label: `Tools (${enabledCount}/${allTools.length})`, icon: <Wrench size={13} /> },
    { key: 'config', label: 'Config', icon: <Settings size={13} /> },
  ];

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      {/* Sticky header + tabs */}
      <div
        className="sticky top-0 z-10 border-b border-[var(--border-color)]"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)' }}
      >
        <div className="flex items-center gap-3 px-6 py-3">
          <Link
            href="/"
            className="p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors shrink-0"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </Link>
          <Bot size={18} style={{ color: 'var(--primary)' }} className="shrink-0" />
          <h1 className="text-[15px] font-bold shrink-0" style={{ letterSpacing: '-0.02em' }}>
            AI Agents
          </h1>
          {savedMsg && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full animate-in fade-in duration-200"
              style={{ color: 'var(--success)', background: 'color-mix(in srgb, var(--success) 12%, transparent)' }}
            >
              <Check size={11} />
              {savedMsg}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {saving && (
              <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Savingâ€¦</span>
            )}
            <button
              type="button"
              onClick={() => { setLoading(true); void loadAll(); }}
              className="p-1.5 hover:bg-[var(--sidebar-hover)] rounded-lg transition-colors"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label="Refresh"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex items-end px-6 gap-0.5 overflow-x-auto">
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-[12px] font-semibold border-b-2 whitespace-nowrap transition-all ${
                tab === t.key
                  ? 'border-[var(--primary)] text-[var(--primary)]'
                  : 'border-transparent hover:border-[var(--border-color)]'
              }`}
              style={tab !== t.key ? { color: 'var(--text-secondary)' } : undefined}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Error banner */}
      {err && (
        <div
          className="mx-6 mt-4 flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-[13px]"
          style={{ color: 'var(--error)', background: 'color-mix(in srgb, var(--error) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--error) 20%, transparent)' }}
        >
          {err}
          <button type="button" onClick={() => setErr(null)} aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="max-w-4xl mx-auto px-6 py-8">
        {tab === 'overview' && (
          <OverviewTab execDocs={execDocs} loading={loading} />
        )}
        {tab === 'prompt' && (
          <PromptTab
            basePrompt={config?.base_prompt_preview ?? ''}
            extra={extraInstructions}
            onExtraChange={setExtraInstructions}
            onSave={() => save({ system_prompt_extra: extraInstructions }, 'System prompt saved')}
            saving={saving}
            showBase={showBasePrompt}
            onToggleBase={() => setShowBasePrompt(v => !v)}
          />
        )}
        {tab === 'tools' && (
          <ToolsTab
            tools={allTools}
            disabled={disabledTools}
            onToggle={name => {
              setDisabledTools(prev => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name); else next.add(name);
                return next;
              });
            }}
            enabledCount={enabledCount}
            onSave={() => save({ tools_disabled: Array.from(disabledTools) }, 'Tool settings saved')}
            saving={saving}
          />
        )}
        {tab === 'config' && (
          <ConfigTab
            model={cfgModel}
            onModelChange={setCfgModel}
            temperature={cfgTemp}
            onTempChange={setCfgTemp}
            maxRounds={cfgMaxRounds}
            onMaxRoundsChange={setCfgMaxRounds}
            maxRoundsStream={cfgMaxRoundsStream}
            onMaxRoundsStreamChange={setCfgMaxRoundsStream}
            apiKey={cfgApiKey}
            onApiKeyChange={setCfgApiKey}
            showApiKey={showApiKey}
            onToggleShowApiKey={() => setShowApiKey(v => !v)}
            apiKeySet={apiKeySet}
            apiKeyHint={apiKeyHint}
            onSave={() => save({
              model: cfgModel,
              temperature: cfgTemp,
              max_rounds: cfgMaxRounds,
              max_rounds_stream: cfgMaxRoundsStream,
              ...(cfgApiKey.trim() ? { openai_api_key: cfgApiKey.trim() } : {}),
            }, 'Config saved')}
            onClearApiKey={() => save({ openai_api_key: '' }, 'API key cleared')}
            saving={saving}
            isAdmin={user?.role === 'admin'}
          />
        )}
      </div>
    </div>
  );
}

// â”€â”€ Overview tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function OverviewTab({ execDocs, loading }: { execDocs: Doc[]; loading: boolean }) {
  return (
    <div className="space-y-10">
      {/* Hero */}
      <div
        className="rounded-2xl p-6 flex items-start gap-4"
        style={{ background: 'color-mix(in srgb, var(--primary) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)' }}
      >
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
          style={{ background: 'var(--primary)' }}
        >
          <Sparkles size={18} color="white" />
        </div>
        <div className="space-y-1.5">
          <div className="text-[15px] font-bold">Autonomous AI Agent</div>
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            The AI agent has full read/write access to your entire workspace â€” tasks, categories, docs, and
            shares. Open the chat from the main workspace view and use natural language to execute tasks endâ€‘toâ€‘end.
            Use the tabs above to customise the system prompt, enable/disable tools, and tune model settings.
          </p>
        </div>
      </div>

      {/* How to execute */}
      <section className="space-y-4">
        <SectionTitle icon={<Play size={14} />} title="How to execute a task autonomously" />
        <div className="rounded-xl border border-[var(--border-color)] overflow-hidden" style={{ background: 'var(--bg-secondary)' }}>
          {[
            { step: '1', text: 'Open the AI chat (bottom bar â†’ press Enter or click the sparkle icon).' },
            { step: '2', text: 'Say: "Execute task [name or ID]" â€” e.g. "Execute the market research task".' },
            { step: '3', text: 'The agent finds the task, creates a result document, does the intellectual work, writes full Markdown findings, marks the task Completed, and gives you the doc link.' },
            { step: '4', text: 'Open the linked document to see the complete execution report.' },
          ].map(({ step, text }) => (
            <div key={step} className="flex items-start gap-4 px-5 py-4 border-b border-[var(--border-color)] last:border-0">
              <span className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5" style={{ background: 'var(--primary)', color: 'white' }}>{step}</span>
              <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Execution history */}
      <section className="space-y-4">
        <SectionTitle icon={<FileText size={14} />} title={`Execution history${execDocs.length > 0 ? ` (${execDocs.length})` : ''}`} />
        {loading ? (
          <div className="text-[13px] animate-pulse" style={{ color: 'var(--text-tertiary)' }}>Loadingâ€¦</div>
        ) : execDocs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-color)] px-5 py-8 text-center" style={{ color: 'var(--text-tertiary)' }}>
            <FileText size={24} className="mx-auto mb-2 opacity-40" />
            <p className="text-[13px]">No execution results yet. Ask the agent to "execute task [name]" to get started.</p>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--border-color)] overflow-hidden divide-y divide-[var(--border-color)]" style={{ background: 'var(--bg-secondary)' }}>
            {execDocs.map(doc => (
              <Link key={doc.id} href={`/?doc=${doc.id}`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-[var(--sidebar-hover)] transition-colors group">
                <FileText size={15} style={{ color: 'var(--primary)' }} className="shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold truncate">{doc.title}</p>
                  {doc.created_at && (
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>
                      {new Date(doc.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  )}
                </div>
                <ChevronRight size={14} style={{ color: 'var(--text-tertiary)' }} className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Example prompts */}
      <section className="space-y-4">
        <SectionTitle icon={<Sparkles size={14} />} title="Example prompts" />
        <div className="rounded-xl border border-[var(--border-color)] overflow-hidden divide-y divide-[var(--border-color)]" style={{ background: 'var(--bg-secondary)' }}>
          {[
            'Execute the "Research competitors" task and write a detailed report.',
            'Create 10 tasks for a website redesign project in Agile sprints.',
            'Move all Stalled tasks from "Q1 Planning" to "Backlog" project.',
            'Duplicate the "Weekly review template" task and schedule it for next Monday.',
            'Set a reminder 30 minutes before the deadline for all Important tasks.',
            'Show me the workspace stats and summarise what needs attention.',
          ].map(p => (
            <div key={p} className="flex items-start gap-3 px-5 py-3.5">
              <ChevronRight size={13} style={{ color: 'var(--primary)' }} className="shrink-0 mt-0.5" />
              <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>{p}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// â”€â”€ System Prompt tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface PromptTabProps {
  basePrompt: string;
  extra: string;
  onExtraChange: (v: string) => void;
  onSave: () => void;
  saving: boolean;
  showBase: boolean;
  onToggleBase: () => void;
}

function PromptTab({ basePrompt, extra, onExtraChange, onSave, saving, showBase, onToggleBase }: PromptTabProps) {
  return (
    <div className="space-y-6">
      <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        The base system prompt is autoâ€‘generated from the workspace context. Use the <strong>Additional Instructions</strong> field to append custom rules, persona, or behaviour guidelines. Changes take effect on the next chat message.
      </p>

      {/* Base prompt preview (collapsible) */}
      <div className="rounded-xl border border-[var(--border-color)] overflow-hidden" style={{ background: 'var(--bg-secondary)' }}>
        <button
          type="button"
          onClick={onToggleBase}
          className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-[var(--sidebar-hover)] transition-colors"
        >
          <div className="flex items-center gap-2">
            <Brain size={14} style={{ color: 'var(--text-secondary)' }} />
            <span className="text-[13px] font-semibold">Base prompt (auto-generated, read-only)</span>
          </div>
          {showBase ? <ChevronUp size={14} style={{ color: 'var(--text-tertiary)' }} /> : <ChevronDown size={14} style={{ color: 'var(--text-tertiary)' }} />}
        </button>
        {showBase && (
          <div className="border-t border-[var(--border-color)] px-5 py-4">
            <pre
              className="text-[11px] leading-relaxed whitespace-pre-wrap break-words font-mono overflow-auto max-h-[400px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {basePrompt || '(Loadingâ€¦)'}
            </pre>
          </div>
        )}
      </div>

      {/* Additional instructions editor */}
      <div className="space-y-3">
        <label className="text-[13px] font-semibold flex items-center gap-2" htmlFor="extra-instructions">
          <MessageSquare size={14} style={{ color: 'var(--primary)' }} />
          Additional Instructions
          <span className="text-[11px] font-normal ml-1" style={{ color: 'var(--text-tertiary)' }}>
            â€” appended to the base prompt
          </span>
        </label>
        <textarea
          id="extra-instructions"
          value={extra}
          onChange={e => onExtraChange(e.target.value)}
          rows={12}
          placeholder={`Examples:\n- Always reply only in Vietnamese\n- When creating tasks, default status to "In process"\n- You are a senior software engineering assistant\n- Never delete tasks without explicit confirmation`}
          className="w-full rounded-xl px-4 py-3 text-[13px] font-mono leading-relaxed resize-y outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
          style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            {extra.length} characters
          </span>
          <SaveButton onClick={onSave} saving={saving} label="Save prompt" />
        </div>
      </div>
    </div>
  );
}

// â”€â”€ Tools tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface ToolsTabProps {
  tools: ToolDef[];
  disabled: Set<string>;
  onToggle: (name: string) => void;
  enabledCount: number;
  onSave: () => void;
  saving: boolean;
}

function ToolsTab({ tools, disabled, onToggle, enabledCount, onSave, saving }: ToolsTabProps) {
  const enableAll = () => tools.forEach(t => { if (disabled.has(t.name)) onToggle(t.name); });
  const disableAll = () => tools.forEach(t => { if (!disabled.has(t.name)) onToggle(t.name); });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
          <strong>{enabledCount}</strong> of <strong>{tools.length}</strong> tools enabled. Disabled tools are hidden from the AI â€” it cannot call them.
        </p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={enableAll} className="text-[12px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
            Enable all
          </button>
          <button type="button" onClick={disableAll} className="text-[12px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
            Disable all
          </button>
          <SaveButton onClick={onSave} saving={saving} label="Save tools" />
        </div>
      </div>

      {tools.length === 0 ? (
        <div className="text-[13px] animate-pulse" style={{ color: 'var(--text-tertiary)' }}>Loading toolsâ€¦</div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {tools.map(t => {
            const on = !disabled.has(t.name);
            return (
              <button
                key={t.name}
                type="button"
                onClick={() => onToggle(t.name)}
                className="flex items-start gap-3 rounded-xl border px-4 py-3.5 text-left hover:border-[var(--primary)] transition-all"
                style={{
                  background: on ? 'var(--bg-secondary)' : 'color-mix(in srgb, var(--border-color) 30%, transparent)',
                  border: `1px solid ${on ? 'var(--border-color)' : 'color-mix(in srgb, var(--border-color) 50%, transparent)'}`,
                  opacity: on ? 1 : 0.55,
                }}
              >
                <span className="shrink-0 mt-0.5">
                  {on
                    ? <ToggleRight size={18} style={{ color: 'var(--success)' }} />
                    : <ToggleLeft size={18} style={{ color: 'var(--text-tertiary)' }} />
                  }
                </span>
                <div className="min-w-0 space-y-0.5">
                  <code className="text-[11px] font-mono font-bold break-all" style={{ color: on ? 'var(--primary)' : 'var(--text-tertiary)' }}>
                    {t.name}
                  </code>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {t.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// â”€â”€ Config tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface ConfigTabProps {
  model: string;
  onModelChange: (v: string) => void;
  temperature: number;
  onTempChange: (v: number) => void;
  maxRounds: number;
  onMaxRoundsChange: (v: number) => void;
  maxRoundsStream: number;
  onMaxRoundsStreamChange: (v: number) => void;
  apiKey: string;
  onApiKeyChange: (v: string) => void;
  showApiKey: boolean;
  onToggleShowApiKey: () => void;
  apiKeySet: boolean;
  apiKeyHint: string;
  onSave: () => void;
  onClearApiKey: () => void;
  saving: boolean;
  isAdmin: boolean;
}

function ConfigTab({ model, onModelChange, temperature, onTempChange, maxRounds, onMaxRoundsChange, maxRoundsStream, onMaxRoundsStreamChange, apiKey, onApiKeyChange, showApiKey, onToggleShowApiKey, apiKeySet, apiKeyHint, onSave, onClearApiKey, saving, isAdmin }: ConfigTabProps) {
  return (
    <div className="space-y-8">
      <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        These settings override the server defaults. The values are persisted in the database and take effect immediately on the next request.
      </p>

      <div className="space-y-6">
        {/* Model */}
        <div className="space-y-2">
          <label className="text-[13px] font-semibold" htmlFor="cfg-model">Model</label>
          <input
            id="cfg-model"
            type="text"
            value={model}
            onChange={e => onModelChange(e.target.value)}
            className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
            style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            placeholder="gpt-4o-mini"
          />
          <div className="flex flex-wrap gap-1.5 pt-1">
            {POPULAR_MODELS.map(m => (
              <button
                key={m}
                type="button"
                onClick={() => onModelChange(m)}
                className="text-[11px] px-2.5 py-1 rounded-full border transition-colors"
                style={{
                  background: model === m ? 'var(--primary)' : 'transparent',
                  color: model === m ? 'white' : 'var(--text-secondary)',
                  borderColor: model === m ? 'var(--primary)' : 'var(--border-color)',
                }}
              >
                {m}
              </button>
            ))}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            The OPENAI_API_KEY env var must be valid for the selected model.
          </p>
        </div>

        {/* API Key */}
        <div className="space-y-2">
          <label className="text-[13px] font-semibold flex items-center gap-1.5" htmlFor="cfg-apikey">
            <KeyRound size={13} style={{ color: 'var(--primary)' }} />
            OpenAI API Key
          </label>
          {apiKeySet && (
            <div className="flex items-center justify-between rounded-xl px-3.5 py-2.5 border border-[var(--border-color)]" style={{ background: 'color-mix(in srgb, var(--success) 6%, var(--bg-secondary))' }}>
              <span className="text-[12px] font-mono" style={{ color: 'var(--success)' }}>Key stored: {apiKeyHint}</span>
              <button
                type="button"
                onClick={onClearApiKey}
                disabled={saving}
                className="text-[11px] px-2 py-1 rounded-lg border transition-colors hover:bg-[var(--sidebar-hover)] disabled:opacity-50"
                style={{ color: 'var(--error)', borderColor: 'color-mix(in srgb, var(--error) 30%, transparent)' }}
              >
                Remove
              </button>
            </div>
          )}
          <div className="relative">
            <input
              id="cfg-apikey"
              type={showApiKey ? 'text' : 'password'}
              value={apiKey}
              onChange={e => onApiKeyChange(e.target.value)}
              placeholder={apiKeySet ? 'Enter new key to replace current' : 'sk-... (leave blank to use OPENAI_API_KEY env var)'}
              className="w-full rounded-xl px-4 py-2.5 pr-10 text-[13px] font-mono outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
              style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              onClick={onToggleShowApiKey}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded transition-colors hover:bg-[var(--sidebar-hover)]"
              style={{ color: 'var(--text-tertiary)' }}
              aria-label={showApiKey ? 'Hide key' : 'Show key'}
            >
              {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            Stored in the database. Takes precedence over the <code className="font-mono">OPENAI_API_KEY</code> environment variable. Leave blank to keep current setting.
          </p>
        </div>

        {/* Temperature */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[13px] font-semibold" htmlFor="cfg-temp">Temperature</label>
            <span className="text-[13px] font-mono font-bold tabular-nums" style={{ color: 'var(--primary)' }}>
              {temperature.toFixed(2)}
            </span>
          </div>
          <input
            id="cfg-temp"
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={temperature}
            onChange={e => onTempChange(Number(e.target.value))}
            className="w-full accent-[var(--primary)]"
          />
          <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            <span>0 â€” precise / deterministic</span>
            <span>2 â€” creative / random</span>
          </div>
        </div>

        {/* Max rounds */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-[13px] font-semibold" htmlFor="cfg-rounds">Max tool rounds (non-streaming)</label>
            <input
              id="cfg-rounds"
              type="number"
              min={1}
              max={30}
              value={maxRounds}
              onChange={e => onMaxRoundsChange(Math.max(1, Math.min(30, Number(e.target.value))))}
              className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
              style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            />
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Max back-and-forth tool calls in one request (1â€“30)</p>
          </div>
          <div className="space-y-2">
            <label className="text-[13px] font-semibold" htmlFor="cfg-rounds-stream">Max tool rounds (streaming)</label>
            <input
              id="cfg-rounds-stream"
              type="number"
              min={1}
              max={20}
              value={maxRoundsStream}
              onChange={e => onMaxRoundsStreamChange(Math.max(1, Math.min(20, Number(e.target.value))))}
              className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
              style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            />
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Used by the streaming chat endpoint (1â€“20)</p>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="flex justify-end">
          <SaveButton onClick={onSave} saving={saving} label="Save config" />
        </div>
      )}
      {!isAdmin && (
        <div className="text-center text-sm text-mav-tertiary py-4">
          Only admins can modify AI configuration
        </div>
      )}
    </div>
  );
}

// â”€â”€ Shared helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function SectionTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <span style={{ color: 'var(--text-secondary)' }}>{icon}</span>
      <h2 className="text-[13px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
        {title}
      </h2>
    </div>
  );
}

function SaveButton({ onClick, saving, label }: { onClick: () => void; saving: boolean; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={saving}
      className="inline-flex items-center gap-1.5 btn-apple-primary text-[12px] px-4 py-[7px] disabled:opacity-50"
    >
      <Save size={13} />
      {saving ? 'Savingâ€¦' : label}
    </button>
  );
}
