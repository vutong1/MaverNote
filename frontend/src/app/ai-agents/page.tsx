'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Banknote,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  FileText,
  Heart,
  KeyRound,
  ListChecks,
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
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import type { Doc } from '@/types';

interface ToolDef {
  name: string;
  description: string;
}

interface AiConfig {
  model: string;
  temperature: number;
  max_rounds: number;
  max_rounds_stream: number;
  system_prompt_extra?: string;
  system_prompt_extra_tasks?: string;
  system_prompt_extra_money?: string;
  system_prompt_extra_relationship?: string;
  tools_disabled: string[];
  tools_disabled_tasks?: string[];
  tools_disabled_money?: string[];
  tools_disabled_relationship?: string[];
  model_tasks?: string;
  model_money?: string;
  model_relationship?: string;
  temperature_tasks?: number;
  temperature_money?: number;
  temperature_relationship?: number;
  max_rounds_tasks?: number;
  max_rounds_money?: number;
  max_rounds_relationship?: number;
  max_rounds_stream_tasks?: number;
  max_rounds_stream_money?: number;
  max_rounds_stream_relationship?: number;
  openai_api_key_set?: boolean;
  openai_api_key_hint?: string;
  base_prompt_preview?: string;
  base_prompt_preview_tasks?: string;
  base_prompt_preview_money?: string;
  base_prompt_preview_relationship?: string;
  all_tools?: ToolDef[];
  all_tools_finance?: ToolDef[];
  all_tools_relationship?: ToolDef[];
}

type AgentId = 'tasks' | 'money' | 'relationship';
type Tab = 'agents' | 'prompt' | 'tools' | 'config';

const AI_RESULT_PREFIX = 'AI Result:';

const POPULAR_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4-turbo',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-3.5-turbo',
];

const AGENTS_META: Record<AgentId, {
  name: string;
  description: string;
  scope: string;
  icon: React.ReactNode;
  gradient: string;
  color: string;
  badge: string;
  toolPrefix: string;
  examples: string[];
}> = {
  tasks: {
    name: 'Tasks Assistant',
    description: 'Quản lý task, category, document, sprint, share — toàn bộ workspace. Có thể tạo/sửa/xoá task, chạy "execute task" và viết báo cáo vào doc.',
    scope: 'Workspace (tasks, categories, docs, shares, sprints)',
    icon: <ListChecks size={22} className="text-white" />,
    gradient: 'linear-gradient(135deg, #007aff, #5856d6)',
    color: '#007aff',
    badge: 'Workspace',
    toolPrefix: '',
    examples: [
      'Tạo 10 task cho dự án redesign website theo sprint Agile.',
      'Execute task "Research competitors" và viết báo cáo chi tiết.',
      'Chuyển tất cả task Stalled từ "Q1 Planning" sang "Backlog".',
      'Tạo reminder 30 phút trước deadline cho tất cả task Important.',
      'Hiển thị thống kê workspace và tóm tắt những gì cần chú ý.',
    ],
  },
  money: {
    name: 'Money Assistant',
    description: 'Quản lý tài chính cá nhân — 7 lọ (jars), giao dịch, nợ, tài sản, mục tiêu tiết kiệm. Hoàn toàn độc lập, không truy cập workspace task/doc.',
    scope: 'Finance (jars, transactions, debts, assets, goals)',
    icon: <Banknote size={22} className="text-white" />,
    gradient: 'linear-gradient(135deg, #00c7be, #34c759)',
    color: '#00c7be',
    badge: 'Personal Finance',
    toolPrefix: 'finance_',
    examples: [
      'Tổng quan tài chính của tôi: net worth, nợ, tài sản.',
      'Phân phối 20 triệu thu nhập vào các lọ.',
      'Tạo mục tiêu tiết kiệm "Mua nhà" target 500 triệu.',
      'Thêm chi tiêu 150k cho "Ăn uống" từ lọ Necessities.',
      'Thanh toán 5 triệu cho khoản nợ credit card.',
    ],
  },
  relationship: {
    name: 'Relationship Assistant',
    description: 'Quản lý mối quan hệ cá nhân — contacts, karma score, lịch sử tương tác. Phân tích, tư vấn và nhắc nhở reconnect với người quan trọng.',
    scope: 'Relationships (contacts, interactions, karma, analytics)',
    icon: <Heart size={22} className="text-white" />,
    gradient: 'linear-gradient(135deg, #ff6b35, #ff9500)',
    color: '#ff6b35',
    badge: 'Personal CRM',
    toolPrefix: 'relationship_',
    examples: [
      'Tóm tắt các mối quan hệ quan trọng nhất của tôi.',
      'Ai có karma score thấp nhất? Tôi nên làm gì?',
      'Liệt kê những người tôi chưa liên lạc hơn 30 ngày.',
      'Phân tích xu hướng karma score và đưa ra lời khuyên.',
      'Nhắc tôi những milestone quan trọng sắp tới của contacts.',
    ],
  },
};

export default function AiAgentsPage() {
  return (
    <AuthGuard>
      <AiAgentsInner />
    </AuthGuard>
  );
}

function AiAgentsInner() {
  const { user } = useAuth();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const [tab, setTab] = useState<Tab>('agents');
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [agentCfgTab, setAgentCfgTab] = useState<AgentId>('tasks');
  const [execDocs, setExecDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [extraInstructionsTasks, setExtraInstructionsTasks] = useState('');
  const [extraInstructionsMoney, setExtraInstructionsMoney] = useState('');
  const [extraInstructionsRelationship, setExtraInstructionsRelationship] = useState('');
  const [showBasePrompt, setShowBasePrompt] = useState(false);
  const [disabledToolsTasks, setDisabledToolsTasks] = useState<Set<string>>(new Set());
  const [disabledToolsMoney, setDisabledToolsMoney] = useState<Set<string>>(new Set());
  const [disabledToolsRelationship, setDisabledToolsRelationship] = useState<Set<string>>(new Set());
  const [cfgModelTasks, setCfgModelTasks] = useState('gpt-4o-mini');
  const [cfgModelMoney, setCfgModelMoney] = useState('gpt-4o-mini');
  const [cfgModelRelationship, setCfgModelRelationship] = useState('gpt-4o-mini');
  const [cfgTempTasks, setCfgTempTasks] = useState(0.2);
  const [cfgTempMoney, setCfgTempMoney] = useState(0.2);
  const [cfgTempRelationship, setCfgTempRelationship] = useState(0.2);
  const [cfgMaxRoundsTasks, setCfgMaxRoundsTasks] = useState(14);
  const [cfgMaxRoundsMoney, setCfgMaxRoundsMoney] = useState(14);
  const [cfgMaxRoundsRelationship, setCfgMaxRoundsRelationship] = useState(14);
  const [cfgMaxRoundsStreamTasks, setCfgMaxRoundsStreamTasks] = useState(8);
  const [cfgMaxRoundsStreamMoney, setCfgMaxRoundsStreamMoney] = useState(8);
  const [cfgMaxRoundsStreamRelationship, setCfgMaxRoundsStreamRelationship] = useState(8);
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [apiKeySet, setApiKeySet] = useState(false);
  const [apiKeyHint, setApiKeyHint] = useState('');

  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyConfig = (cfg: AiConfig) => {
    setConfig(cfg);
    const legacy = cfg.system_prompt_extra || '';
    setExtraInstructionsTasks(cfg.system_prompt_extra_tasks ?? legacy);
    setExtraInstructionsMoney(cfg.system_prompt_extra_money ?? legacy);
    setExtraInstructionsRelationship(cfg.system_prompt_extra_relationship ?? '');
    const legacyTd = cfg.tools_disabled || [];
    setDisabledToolsTasks(
      new Set(cfg.tools_disabled_tasks ?? legacyTd.filter((n) => !n.startsWith('finance_') && !n.startsWith('relationship_')))
    );
    setDisabledToolsMoney(new Set(cfg.tools_disabled_money ?? legacyTd.filter((n) => n.startsWith('finance_'))));
    setDisabledToolsRelationship(new Set(cfg.tools_disabled_relationship ?? []));
    const m = cfg.model || 'gpt-4o-mini';
    setCfgModelTasks(cfg.model_tasks ?? m);
    setCfgModelMoney(cfg.model_money ?? m);
    setCfgModelRelationship(cfg.model_relationship ?? m);
    const t = cfg.temperature ?? 0.2;
    setCfgTempTasks(cfg.temperature_tasks ?? t);
    setCfgTempMoney(cfg.temperature_money ?? t);
    setCfgTempRelationship(cfg.temperature_relationship ?? t);
    const mr = cfg.max_rounds ?? 14;
    setCfgMaxRoundsTasks(cfg.max_rounds_tasks ?? mr);
    setCfgMaxRoundsMoney(cfg.max_rounds_money ?? mr);
    setCfgMaxRoundsRelationship(cfg.max_rounds_relationship ?? mr);
    const mrs = cfg.max_rounds_stream ?? 8;
    setCfgMaxRoundsStreamTasks(cfg.max_rounds_stream_tasks ?? mrs);
    setCfgMaxRoundsStreamMoney(cfg.max_rounds_stream_money ?? mrs);
    setCfgMaxRoundsStreamRelationship(cfg.max_rounds_stream_relationship ?? mrs);
    setApiKeySet(!!cfg.openai_api_key_set);
    setApiKeyHint(cfg.openai_api_key_hint || '');
    setCfgApiKey('');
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

  const taskTools = config?.all_tools ?? [];
  const financeTools = config?.all_tools_finance ?? [];
  const relationshipTools = config?.all_tools_relationship ?? [];
  const taskEnabled = taskTools.length - disabledToolsTasks.size;
  const finEnabled = financeTools.length - disabledToolsMoney.size;
  const relEnabled = relationshipTools.length - disabledToolsRelationship.size;

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'agents', label: 'Agents', icon: <Bot size={13} /> },
    { key: 'prompt', label: 'System Prompt', icon: <MessageSquare size={13} /> },
    {
      key: 'tools',
      label: `Tools (${taskEnabled}/${taskTools.length} · ${finEnabled}/${financeTools.length} · ${relEnabled}/${relationshipTools.length})`,
      icon: <Wrench size={13} />,
    },
    { key: 'config', label: 'Config', icon: <Settings size={13} /> },
  ];

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
      <div
        className="sticky top-0 z-10 border-b border-[var(--border-color)]"
        style={{ background: 'var(--header-bg)', backdropFilter: 'var(--vibrancy)', WebkitBackdropFilter: 'var(--vibrancy)' }}
      >
        <div className="flex items-center gap-3 px-6 py-3">
          <Link
            href={getWorkspaceUrl(currentWorkspace)}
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
          <span
            className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
            style={{ background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }}
          >
            3 agents
          </span>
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
              <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>Saving...</span>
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
        {/* OpenAI data processing disclosure */}
        <div
          className="flex items-start gap-3 rounded-xl px-4 py-3 mb-6 text-[12px] leading-relaxed"
          style={{ background: 'color-mix(in srgb, var(--primary) 6%, transparent)', border: '1px solid color-mix(in srgb, var(--primary) 20%, transparent)', color: 'var(--text-secondary)' }}
        >
          <span className="text-[var(--primary)] font-bold flex-shrink-0 mt-0.5">ℹ</span>
          <span>
            AI features send the relevant content of your requests to the <strong style={{ color: 'var(--text-primary)' }}>OpenAI API</strong> to generate responses. Your email and account credentials are never shared. OpenAI does not use API data to train models by default. These features are entirely opt-in.{' '}
            <a href="/privacy#third-party" className="underline text-[var(--primary)] hover:opacity-80">Privacy Policy</a>
          </span>
        </div>

        {tab === 'agents' && <AgentsTab execDocs={execDocs} loading={loading} />}
        {tab === 'prompt' && (
          <PromptTab
            agentTab={agentCfgTab}
            onAgentTabChange={setAgentCfgTab}
            basePromptTasks={config?.base_prompt_preview_tasks ?? config?.base_prompt_preview ?? ''}
            basePromptMoney={config?.base_prompt_preview_money ?? ''}
            basePromptRelationship={config?.base_prompt_preview_relationship ?? ''}
            extraTasks={extraInstructionsTasks}
            extraMoney={extraInstructionsMoney}
            extraRelationship={extraInstructionsRelationship}
            onExtraTasksChange={setExtraInstructionsTasks}
            onExtraMoneyChange={setExtraInstructionsMoney}
            onExtraRelationshipChange={setExtraInstructionsRelationship}
            onSave={() =>
              save(
                {
                  system_prompt_extra_tasks: extraInstructionsTasks,
                  system_prompt_extra_money: extraInstructionsMoney,
                  system_prompt_extra_relationship: extraInstructionsRelationship,
                },
                'System prompt saved'
              )
            }
            saving={saving}
            showBase={showBasePrompt}
            onToggleBase={() => setShowBasePrompt(v => !v)}
          />
        )}
        {tab === 'tools' && (
          <ToolsTab
            agentTab={agentCfgTab}
            onAgentTabChange={setAgentCfgTab}
            taskTools={taskTools}
            financeTools={financeTools}
            relationshipTools={relationshipTools}
            disabledTasks={disabledToolsTasks}
            disabledMoney={disabledToolsMoney}
            disabledRelationship={disabledToolsRelationship}
            onToggleTask={(name) => {
              setDisabledToolsTasks((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              });
            }}
            onToggleMoney={(name) => {
              setDisabledToolsMoney((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              });
            }}
            onToggleRelationship={(name) => {
              setDisabledToolsRelationship((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              });
            }}
            onSave={() =>
              save(
                {
                  tools_disabled_tasks: Array.from(disabledToolsTasks),
                  tools_disabled_money: Array.from(disabledToolsMoney),
                  tools_disabled_relationship: Array.from(disabledToolsRelationship),
                },
                'Tool settings saved'
              )
            }
            saving={saving}
          />
        )}
        {tab === 'config' && (
          <ConfigTab
            agentTab={agentCfgTab}
            onAgentTabChange={setAgentCfgTab}
            modelTasks={cfgModelTasks}
            modelMoney={cfgModelMoney}
            modelRelationship={cfgModelRelationship}
            onModelTasksChange={setCfgModelTasks}
            onModelMoneyChange={setCfgModelMoney}
            onModelRelationshipChange={setCfgModelRelationship}
            temperatureTasks={cfgTempTasks}
            temperatureMoney={cfgTempMoney}
            temperatureRelationship={cfgTempRelationship}
            onTempTasksChange={setCfgTempTasks}
            onTempMoneyChange={setCfgTempMoney}
            onTempRelationshipChange={setCfgTempRelationship}
            maxRoundsTasks={cfgMaxRoundsTasks}
            maxRoundsMoney={cfgMaxRoundsMoney}
            maxRoundsRelationship={cfgMaxRoundsRelationship}
            onMaxRoundsTasksChange={setCfgMaxRoundsTasks}
            onMaxRoundsMoneyChange={setCfgMaxRoundsMoney}
            onMaxRoundsRelationshipChange={setCfgMaxRoundsRelationship}
            maxRoundsStreamTasks={cfgMaxRoundsStreamTasks}
            maxRoundsStreamMoney={cfgMaxRoundsStreamMoney}
            maxRoundsStreamRelationship={cfgMaxRoundsStreamRelationship}
            onMaxRoundsStreamTasksChange={setCfgMaxRoundsStreamTasks}
            onMaxRoundsStreamMoneyChange={setCfgMaxRoundsStreamMoney}
            onMaxRoundsStreamRelationshipChange={setCfgMaxRoundsStreamRelationship}
            apiKey={cfgApiKey}
            onApiKeyChange={setCfgApiKey}
            showApiKey={showApiKey}
            onToggleShowApiKey={() => setShowApiKey(v => !v)}
            apiKeySet={apiKeySet}
            apiKeyHint={apiKeyHint}
            onSave={() =>
              save({
                model_tasks: cfgModelTasks,
                model_money: cfgModelMoney,
                model_relationship: cfgModelRelationship,
                temperature_tasks: cfgTempTasks,
                temperature_money: cfgTempMoney,
                temperature_relationship: cfgTempRelationship,
                max_rounds_tasks: cfgMaxRoundsTasks,
                max_rounds_money: cfgMaxRoundsMoney,
                max_rounds_relationship: cfgMaxRoundsRelationship,
                max_rounds_stream_tasks: cfgMaxRoundsStreamTasks,
                max_rounds_stream_money: cfgMaxRoundsStreamMoney,
                max_rounds_stream_relationship: cfgMaxRoundsStreamRelationship,
                ...(cfgApiKey.trim() ? { openai_api_key: cfgApiKey.trim() } : {}),
              }, 'Config saved')
            }
            onClearApiKey={() => save({ openai_api_key: '' }, 'API key cleared')}
            saving={saving}
            isAdmin={user?.role === 'admin'}
          />
        )}
      </div>
    </div>
  );
}

// -- Agents tab (multi-agent overview) --

function AgentsTab({ execDocs, loading }: { execDocs: Doc[]; loading: boolean }) {
  const [expandedAgent, setExpandedAgent] = useState<AgentId | null>(null);

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div
        className="rounded-2xl p-6 flex items-start gap-4"
        style={{ background: 'color-mix(in srgb, var(--primary) 6%, transparent)', border: '1px solid color-mix(in srgb, var(--primary) 18%, transparent)' }}
      >
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
          style={{ background: 'var(--primary)' }}
        >
          <Sparkles size={18} color="white" />
        </div>
        <div className="space-y-1.5">
          <div className="text-[15px] font-bold">Multi-Agent System</div>
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            MaverNote chạy 3 AI agent độc lập. Mỗi agent có công cụ riêng và không truy cập dữ liệu của agent kia.
            Ở các tab <strong>System Prompt</strong>, <strong>Tools</strong> và <strong>Config</strong>, chọn tab con tương ứng để chỉnh riêng từng agent. API key OpenAI là thiết lập chung (một key cho cả ba).
          </p>
        </div>
      </div>

      {/* Agent cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(Object.entries(AGENTS_META) as [AgentId, typeof AGENTS_META.tasks][]).map(([id, agent]) => (
          <div
            key={id}
            className="rounded-2xl border overflow-hidden transition-all"
            style={{
              borderColor: expandedAgent === id ? agent.color : 'var(--border-color)',
              background: 'var(--bg-secondary)',
            }}
          >
            {/* Card header */}
            <div className="p-5">
              <div className="flex items-start gap-3 mb-3">
                <div
                  className="w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0"
                  style={{ background: agent.gradient }}
                >
                  {agent.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[14px] font-bold">{agent.name}</span>
                    <span
                      className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                      style={{ background: `color-mix(in srgb, ${agent.color} 12%, transparent)`, color: agent.color }}
                    >
                      {agent.badge}
                    </span>
                  </div>
                  <p className="text-[12px] mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {agent.description}
                  </p>
                </div>
              </div>

              {/* Status pills */}
              <div className="flex items-center gap-2 flex-wrap mb-3">
                <span
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full"
                  style={{ background: 'color-mix(in srgb, var(--success) 10%, transparent)', color: 'var(--success)' }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  Active
                </span>
                <span
                  className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border-color)]"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {agent.scope}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setExpandedAgent(expandedAgent === id ? null : id)}
                className="text-[12px] font-semibold flex items-center gap-1 transition-colors hover:opacity-80"
                style={{ color: agent.color }}
              >
                {expandedAgent === id ? 'Thu gon' : 'Xem vi du'}
                {expandedAgent === id ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>

            {/* Expanded examples */}
            {expandedAgent === id && (
              <div className="border-t border-[var(--border-color)] px-5 py-4 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-tertiary)' }}>
                  Vi du prompt
                </div>
                {agent.examples.map((ex, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <ChevronRight size={12} style={{ color: agent.color }} className="shrink-0 mt-0.5" />
                    <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{ex}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* How it works */}
      <section className="space-y-4">
        <SectionTitle icon={<Play size={14} />} title="Cach su dung" />
        <div className="rounded-xl border border-[var(--border-color)] overflow-hidden" style={{ background: 'var(--bg-secondary)' }}>
          {[
            { step: '1', text: 'Tasks Assistant: Mở thanh chat (thanh dưới cùng trang chính), nhập lệnh và nhấn Enter.', color: '#007aff' },
            { step: '2', text: 'Money Assistant: Vào trang /finance, bấm nút "Money Assistant" ở góc phải dưới.', color: '#00c7be' },
            { step: '3', text: 'Relationship Assistant: Vào trang /relationships, bấm nút "Relationship AI" ở góc phải dưới.', color: '#ff6b35' },
            { step: '4', text: 'Mỗi agent chỉ truy cập dữ liệu trong phạm vi của nó. Model, nhiệt độ, vòng tool: chỉnh riêng trong Config (tab con). API key dùng chung.', color: 'var(--text-secondary)' },
          ].map(({ step, text, color }) => (
            <div key={step} className="flex items-start gap-4 px-5 py-4 border-b border-[var(--border-color)] last:border-0">
              <span className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 text-white" style={{ background: color }}>{step}</span>
              <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Execution history */}
      <section className="space-y-4">
        <SectionTitle icon={<FileText size={14} />} title={`Lich su thuc thi${execDocs.length > 0 ? ` (${execDocs.length})` : ''}`} />
        {loading ? (
          <div className="text-[13px] animate-pulse" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>
        ) : execDocs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-color)] px-5 py-8 text-center" style={{ color: 'var(--text-tertiary)' }}>
            <FileText size={24} className="mx-auto mb-2 opacity-40" />
            <p className="text-[13px]">Chua co ket qua nao. Yeu cau agent "execute task [ten]" de bat dau.</p>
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
    </div>
  );
}

// -- System Prompt tab --

function AgentConfigSubTabs({
  value,
  onChange,
}: {
  value: AgentId;
  onChange: (id: AgentId) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Agent">
      {(Object.entries(AGENTS_META) as [AgentId, typeof AGENTS_META.tasks][]).map(([id, meta]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[12px] font-semibold border-2 transition-all"
          style={{
            borderColor: value === id ? meta.color : 'var(--border-color)',
            background:
              value === id
                ? `color-mix(in srgb, ${meta.color} 12%, transparent)`
                : 'var(--bg-secondary)',
            color: value === id ? meta.color : 'var(--text-secondary)',
          }}
        >
          <span className="shrink-0">{meta.icon}</span>
          {meta.name}
        </button>
      ))}
    </div>
  );
}

interface PromptTabProps {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  basePromptTasks: string;
  basePromptMoney: string;
  basePromptRelationship: string;
  extraTasks: string;
  extraMoney: string;
  extraRelationship: string;
  onExtraTasksChange: (v: string) => void;
  onExtraMoneyChange: (v: string) => void;
  onExtraRelationshipChange: (v: string) => void;
  onSave: () => void;
  saving: boolean;
  showBase: boolean;
  onToggleBase: () => void;
}

function PromptTab({
  agentTab,
  onAgentTabChange,
  basePromptTasks,
  basePromptMoney,
  basePromptRelationship,
  extraTasks,
  extraMoney,
  extraRelationship,
  onExtraTasksChange,
  onExtraMoneyChange,
  onExtraRelationshipChange,
  onSave,
  saving,
  showBase,
  onToggleBase,
}: PromptTabProps) {
  const meta = AGENTS_META[agentTab];
  const basePrompt = agentTab === 'tasks' ? basePromptTasks : agentTab === 'money' ? basePromptMoney : basePromptRelationship;
  const extra = agentTab === 'tasks' ? extraTasks : agentTab === 'money' ? extraMoney : extraRelationship;
  const onExtraChange = agentTab === 'tasks' ? onExtraTasksChange : agentTab === 'money' ? onExtraMoneyChange : onExtraRelationshipChange;

  return (
    <div className="space-y-6">
      <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        Base system prompt được tạo tự động theo ngữ cảnh (workspace hoặc Finance). Dùng{' '}
        <strong>Additional Instructions</strong> để thêm quy tắc riêng — chỉ áp dụng cho agent đang chọn tab bên dưới.
      </p>

      <AgentConfigSubTabs value={agentTab} onChange={onAgentTabChange} />

      <div
        className="rounded-xl p-4 border text-[12px] leading-relaxed"
        style={{
          background: `color-mix(in srgb, ${meta.color} 8%, transparent)`,
          borderColor: `color-mix(in srgb, ${meta.color} 25%, transparent)`,
          color: 'var(--text-secondary)',
        }}
      >
        Đang chỉnh: <strong style={{ color: meta.color }}>{meta.name}</strong> — {meta.scope}
      </div>

      <div className="rounded-xl border border-[var(--border-color)] overflow-hidden" style={{ background: 'var(--bg-secondary)' }}>
        <button
          type="button"
          onClick={onToggleBase}
          className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-[var(--sidebar-hover)] transition-colors"
        >
          <div className="flex items-center gap-2">
            <Brain size={14} style={{ color: 'var(--text-secondary)' }} />
            <span className="text-[13px] font-semibold">
              Base prompt ({meta.name}, read-only)
            </span>
          </div>
          {showBase ? <ChevronUp size={14} style={{ color: 'var(--text-tertiary)' }} /> : <ChevronDown size={14} style={{ color: 'var(--text-tertiary)' }} />}
        </button>
        {showBase && (
          <div className="border-t border-[var(--border-color)] px-5 py-4">
            <pre
              className="text-[11px] leading-relaxed whitespace-pre-wrap break-words font-mono overflow-auto max-h-[400px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {basePrompt || '(Loading...)'}
            </pre>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <label className="text-[13px] font-semibold flex items-center gap-2" htmlFor="extra-instructions">
          <MessageSquare size={14} style={{ color: meta.color }} />
          Additional Instructions
          <span className="text-[11px] font-normal ml-1" style={{ color: 'var(--text-tertiary)' }}>
            (chỉ {meta.name})
          </span>
        </label>
        <textarea
          id="extra-instructions"
          value={extra}
          onChange={(e) => onExtraChange(e.target.value)}
          rows={12}
          placeholder={
            'Ví dụ:\n- Luôn trả lời bằng tiếng Việt\n- Khi tạo task, mặc định status là "In process"\n- …'
          }
          className="w-full rounded-xl px-4 py-3 text-[13px] font-mono leading-relaxed resize-y outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
          style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            {extra.length} characters
          </span>
          <SaveButton onClick={onSave} saving={saving} label="Save prompts (all agents)" />
        </div>
      </div>
    </div>
  );
}

// -- Tools tab --

interface ToolsTabProps {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  taskTools: ToolDef[];
  financeTools: ToolDef[];
  relationshipTools: ToolDef[];
  disabledTasks: Set<string>;
  disabledMoney: Set<string>;
  disabledRelationship: Set<string>;
  onToggleTask: (name: string) => void;
  onToggleMoney: (name: string) => void;
  onToggleRelationship: (name: string) => void;
  onSave: () => void;
  saving: boolean;
}

function ToolsTab({
  agentTab,
  onAgentTabChange,
  taskTools,
  financeTools,
  relationshipTools,
  disabledTasks,
  disabledMoney,
  disabledRelationship,
  onToggleTask,
  onToggleMoney,
  onToggleRelationship,
  onSave,
  saving,
}: ToolsTabProps) {
  const tools = agentTab === 'tasks' ? taskTools : agentTab === 'money' ? financeTools : relationshipTools;
  const disabled = agentTab === 'tasks' ? disabledTasks : agentTab === 'money' ? disabledMoney : disabledRelationship;
  const onToggle = agentTab === 'tasks' ? onToggleTask : agentTab === 'money' ? onToggleMoney : onToggleRelationship;
  const meta = AGENTS_META[agentTab];
  const color = meta.color;
  const enabledCount = tools.filter((t) => !disabled.has(t.name)).length;

  const enableAll = () => tools.forEach((t) => { if (disabled.has(t.name)) onToggle(t.name); });
  const disableAll = () => tools.forEach((t) => { if (!disabled.has(t.name)) onToggle(t.name); });

  return (
    <div className="space-y-6">
      <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
        Bật/tắt tool theo từng agent. Chọn tab <strong>Tasks Assistant</strong> hoặc <strong>Money Assistant</strong> — danh sách chỉ hiển thị tool của agent đó.
      </p>

      <AgentConfigSubTabs value={agentTab} onChange={onAgentTabChange} />

      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
          <strong style={{ color }}>{meta.name}</strong>: <strong>{enabledCount}</strong> / <strong>{tools.length}</strong> tools đang bật.
        </p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={enableAll} className="text-[12px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
            Bật tất cả
          </button>
          <button type="button" onClick={disableAll} className="text-[12px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--sidebar-hover)] transition-colors" style={{ color: 'var(--text-secondary)' }}>
            Tắt tất cả
          </button>
          <SaveButton onClick={onSave} saving={saving} label="Lưu tools (cả hai agent)" />
        </div>
      </div>

      {tools.length === 0 ? (
        <div className="text-[13px] animate-pulse" style={{ color: 'var(--text-tertiary)' }}>Loading...</div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {tools.map((t) => {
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
                  <code className="text-[11px] font-mono font-bold break-all" style={{ color: on ? color : 'var(--text-tertiary)' }}>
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

// -- Config tab --

interface ConfigTabProps {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  modelTasks: string;
  modelMoney: string;
  modelRelationship: string;
  onModelTasksChange: (v: string) => void;
  onModelMoneyChange: (v: string) => void;
  onModelRelationshipChange: (v: string) => void;
  temperatureTasks: number;
  temperatureMoney: number;
  temperatureRelationship: number;
  onTempTasksChange: (v: number) => void;
  onTempMoneyChange: (v: number) => void;
  onTempRelationshipChange: (v: number) => void;
  maxRoundsTasks: number;
  maxRoundsMoney: number;
  maxRoundsRelationship: number;
  onMaxRoundsTasksChange: (v: number) => void;
  onMaxRoundsMoneyChange: (v: number) => void;
  onMaxRoundsRelationshipChange: (v: number) => void;
  maxRoundsStreamTasks: number;
  maxRoundsStreamMoney: number;
  maxRoundsStreamRelationship: number;
  onMaxRoundsStreamTasksChange: (v: number) => void;
  onMaxRoundsStreamMoneyChange: (v: number) => void;
  onMaxRoundsStreamRelationshipChange: (v: number) => void;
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

function ConfigTab({
  agentTab,
  onAgentTabChange,
  modelTasks,
  modelMoney,
  modelRelationship,
  onModelTasksChange,
  onModelMoneyChange,
  onModelRelationshipChange,
  temperatureTasks,
  temperatureMoney,
  temperatureRelationship,
  onTempTasksChange,
  onTempMoneyChange,
  onTempRelationshipChange,
  maxRoundsTasks,
  maxRoundsMoney,
  maxRoundsRelationship,
  onMaxRoundsTasksChange,
  onMaxRoundsMoneyChange,
  onMaxRoundsRelationshipChange,
  maxRoundsStreamTasks,
  maxRoundsStreamMoney,
  maxRoundsStreamRelationship,
  onMaxRoundsStreamTasksChange,
  onMaxRoundsStreamMoneyChange,
  onMaxRoundsStreamRelationshipChange,
  apiKey,
  onApiKeyChange,
  showApiKey,
  onToggleShowApiKey,
  apiKeySet,
  apiKeyHint,
  onSave,
  onClearApiKey,
  saving,
  isAdmin,
}: ConfigTabProps) {
  const meta = AGENTS_META[agentTab];
  const model = agentTab === 'tasks' ? modelTasks : agentTab === 'money' ? modelMoney : modelRelationship;
  const onModelChange = agentTab === 'tasks' ? onModelTasksChange : agentTab === 'money' ? onModelMoneyChange : onModelRelationshipChange;
  const temperature = agentTab === 'tasks' ? temperatureTasks : agentTab === 'money' ? temperatureMoney : temperatureRelationship;
  const onTempChange = agentTab === 'tasks' ? onTempTasksChange : agentTab === 'money' ? onTempMoneyChange : onTempRelationshipChange;
  const maxRounds = agentTab === 'tasks' ? maxRoundsTasks : agentTab === 'money' ? maxRoundsMoney : maxRoundsRelationship;
  const onMaxRoundsChange = agentTab === 'tasks' ? onMaxRoundsTasksChange : agentTab === 'money' ? onMaxRoundsMoneyChange : onMaxRoundsRelationshipChange;
  const maxRoundsStream = agentTab === 'tasks' ? maxRoundsStreamTasks : agentTab === 'money' ? maxRoundsStreamMoney : maxRoundsStreamRelationship;
  const onMaxRoundsStreamChange = agentTab === 'tasks' ? onMaxRoundsStreamTasksChange : agentTab === 'money' ? onMaxRoundsStreamMoneyChange : onMaxRoundsStreamRelationshipChange;
  const accent = meta.color;

  return (
    <div className="space-y-8">
      <div
        className="rounded-xl p-4 border text-[12px] leading-relaxed"
        style={{ background: 'color-mix(in srgb, var(--primary) 6%, transparent)', borderColor: 'color-mix(in srgb, var(--primary) 18%, transparent)', color: 'var(--text-secondary)' }}
      >
        <strong>OpenAI API key</strong> dùng chung cho cả ba agent. <strong>Model</strong>, <strong>temperature</strong> và <strong>max tool rounds</strong> chỉnh riêng theo tab agent bên dưới.
      </div>

      <div className="space-y-6">
        <div className="space-y-2">
          <label className="text-[13px] font-semibold flex items-center gap-1.5" htmlFor="cfg-apikey">
            <KeyRound size={13} style={{ color: 'var(--primary)' }} />
            OpenAI API Key (shared)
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
              onChange={(e) => onApiKeyChange(e.target.value)}
              placeholder={apiKeySet ? 'Enter new key to replace' : 'sk-... (leave empty to use OPENAI_API_KEY env)'}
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
            Stored in DB; overrides <code className="font-mono">OPENAI_API_KEY</code> when set.
          </p>
        </div>
      </div>

      <AgentConfigSubTabs value={agentTab} onChange={onAgentTabChange} />

      <div
        className="rounded-xl p-3 border text-[12px] leading-relaxed"
        style={{
          background: `color-mix(in srgb, ${accent} 8%, transparent)`,
          borderColor: `color-mix(in srgb, ${accent} 22%, transparent)`,
          color: 'var(--text-secondary)',
        }}
      >
        Per-agent settings: <strong style={{ color: accent }}>{meta.name}</strong>
      </div>

      <div className="space-y-6">
        <div className="space-y-2">
          <label className="text-[13px] font-semibold" htmlFor={`cfg-model-${agentTab}`} style={{ color: accent }}>
            Model
          </label>
          <input
            id={`cfg-model-${agentTab}`}
            type="text"
            value={model}
            onChange={(e) => onModelChange(e.target.value)}
            className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
            style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            placeholder="gpt-4o-mini"
          />
          <div className="flex flex-wrap gap-1.5 pt-1">
            {POPULAR_MODELS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onModelChange(m)}
                className="text-[11px] px-2.5 py-1 rounded-full border transition-colors"
                style={{
                  background: model === m ? accent : 'transparent',
                  color: model === m ? 'white' : 'var(--text-secondary)',
                  borderColor: model === m ? accent : 'var(--border-color)',
                }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[13px] font-semibold" htmlFor={`cfg-temp-${agentTab}`} style={{ color: accent }}>
              Temperature
            </label>
            <span className="text-[13px] font-mono font-bold tabular-nums" style={{ color: accent }}>
              {temperature.toFixed(2)}
            </span>
          </div>
          <input
            id={`cfg-temp-${agentTab}`}
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={temperature}
            onChange={(e) => onTempChange(Number(e.target.value))}
            className="w-full"
            style={{ accentColor: accent }}
          />
          <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            <span>0 — precise</span>
            <span>2 — creative</span>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-[13px] font-semibold" htmlFor={`cfg-rounds-${agentTab}`} style={{ color: accent }}>
              Max tool rounds (non-streaming)
            </label>
            <input
              id={`cfg-rounds-${agentTab}`}
              type="number"
              min={1}
              max={30}
              value={maxRounds}
              onChange={(e) => onMaxRoundsChange(Math.max(1, Math.min(30, Number(e.target.value))))}
              className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
              style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            />
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>1–30 per request</p>
          </div>
          <div className="space-y-2">
            <label className="text-[13px] font-semibold" htmlFor={`cfg-rounds-stream-${agentTab}`} style={{ color: accent }}>
              Max tool rounds (streaming)
            </label>
            <input
              id={`cfg-rounds-stream-${agentTab}`}
              type="number"
              min={1}
              max={20}
              value={maxRoundsStream}
              onChange={(e) => onMaxRoundsStreamChange(Math.max(1, Math.min(20, Number(e.target.value))))}
              className="w-full rounded-xl px-4 py-2.5 text-[13px] outline-none border border-[var(--border-color)] focus:border-[var(--primary)] transition-colors"
              style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}
            />
            <p className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>1–20 streaming chat</p>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="flex justify-end">
          <SaveButton onClick={onSave} saving={saving} label="Save config (both agents + API key)" />
        </div>
      )}
      {!isAdmin && (
        <div className="text-center text-sm py-4" style={{ color: 'var(--text-tertiary)' }}>
          Only admins can change AI configuration
        </div>
      )}
    </div>
  );
}

// -- Shared helpers --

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
      {saving ? 'Saving...' : label}
    </button>
  );
}
