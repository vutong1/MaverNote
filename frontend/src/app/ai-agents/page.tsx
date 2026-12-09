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
  Landmark,
  ListChecks,
  RefreshCw,
  Save,
  Settings,
  Target,
  MessageSquare,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import AuthGuard from '@/components/AuthGuard';
import ConfirmModal from '@/components/ConfirmModal';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import type { Doc } from '@/types';
import OrgChart, { AgentData } from './OrgChart';
import { Plus } from 'lucide-react';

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
  system_prompt_extra_assets?: string;
  system_prompt_extra_focus?: string;
  tools_disabled: string[];
  tools_disabled_tasks?: string[];
  tools_disabled_money?: string[];
  tools_disabled_relationship?: string[];
  tools_disabled_assets?: string[];
  tools_disabled_focus?: string[];
  model_tasks?: string;
  model_money?: string;
  model_relationship?: string;
  model_assets?: string;
  model_focus?: string;
  temperature_tasks?: number;
  temperature_money?: number;
  temperature_relationship?: number;
  temperature_assets?: number;
  temperature_focus?: number;
  max_rounds_tasks?: number;
  max_rounds_money?: number;
  max_rounds_relationship?: number;
  max_rounds_assets?: number;
  max_rounds_focus?: number;
  max_rounds_stream_tasks?: number;
  max_rounds_stream_money?: number;
  max_rounds_stream_relationship?: number;
  max_rounds_stream_assets?: number;
  max_rounds_stream_focus?: number;
  openai_api_key_set?: boolean;
  openai_api_key_hint?: string;
  openai_api_key_env?: boolean;
  anthropic_api_key_set?: boolean;
  anthropic_api_key_hint?: string;
  anthropic_api_key_env?: boolean;
  base_prompt_preview?: string;
  base_prompt_preview_tasks?: string;
  base_prompt_preview_money?: string;
  base_prompt_preview_relationship?: string;
  base_prompt_preview_assets?: string;
  base_prompt_preview_focus?: string;
  all_tools?: ToolDef[];
  all_tools_finance?: ToolDef[];
  all_tools_relationship?: ToolDef[];
  all_tools_assets?: ToolDef[];
  all_tools_focus?: ToolDef[];
}

type AgentId = 'tasks' | 'money' | 'relationship' | 'assets' | 'focus';
type Tab = 'overview' | 'prompt' | 'tools' | 'settings';

const AI_RESULT_PREFIX = 'AI Result:';

const AI_KEY_FIELDS = {
  openai_api_key: { label: 'OpenAI API key', placeholder: 'sk-proj-...' },
  anthropic_api_key: { label: 'Anthropic API key', placeholder: 'sk-ant-...' },
} as const;
type AiKeyField = keyof typeof AI_KEY_FIELDS;

const POPULAR_MODELS = [
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'gpt-5.4-mini',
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
    description: 'Manage tasks, categories, documents, sprints, and shares across your workspace. Create, edit, delete tasks, execute assignments, and write comprehensive reports.',
    scope: 'Workspace (tasks, categories, docs, shares, sprints)',
    icon: <ListChecks size={22} className="text-white" />,
    gradient: '#007aff',
    color: '#007aff',
    badge: 'Workspace',
    toolPrefix: '',
    examples: [
      'Create 10 tasks for the website redesign project using Agile sprints.',
      'Execute task "Research competitors" and write a detailed report.',
      'Move all Stalled tasks from "Q1 Planning" to "Backlog".',
      'Set a 30-minute reminder before the deadline for all Important tasks.',
      'Show workspace statistics and summarize what needs attention.',
    ],
  },
  money: {
    name: 'Money Assistant',
    description: 'Manage personal finances — 7 jars, transactions, debts, assets, and savings goals. Completely independent, no access to workspace tasks/docs.',
    scope: 'Finance (jars, transactions, debts, assets, goals)',
    icon: <Banknote size={22} className="text-white" />,
    gradient: '#00c7be',
    color: '#00c7be',
    badge: 'Finance',
    toolPrefix: 'finance_',
    examples: [
      'Show my financial overview: net worth, debts, assets.',
      'Distribute 20 million income into my jars.',
      'Create a savings goal "Buy a house" with a 500 million target.',
      'Add 150k expense for "Dining" from the Necessities jar.',
      'Pay 5 million towards my credit card debt.',
    ],
  },
  relationship: {
    name: 'Relationship Assistant',
    description: 'Manage personal relationships — contacts, karma score, interaction history. Analyze trends, advise, and remind to reconnect with important people.',
    scope: 'Relationships (contacts, interactions, karma, analytics)',
    icon: <Heart size={22} className="text-white" />,
    gradient: '#ff6b35',
    color: '#ff6b35',
    badge: 'CRM',
    toolPrefix: 'relationship_',
    examples: [
      'Summarize my most important relationships.',
      'Who has the lowest karma score? What should I do?',
      'List people I haven\'t contacted in over 30 days.',
      'Analyze my karma score trends and give advice.',
      'Remind me of upcoming important milestones for my contacts.',
    ],
  },
  assets: {
    name: 'Assets Assistant',
    description: 'Manage personal and business assets — real estate, vehicles, investments, crypto and more. Track portfolio value, record valuations, and analyze net worth.',
    scope: 'Assets (portfolio, valuations, net worth tracking)',
    icon: <Landmark size={22} className="text-white" />,
    gradient: '#ff9500',
    color: '#ff9500',
    badge: 'Assets',
    toolPrefix: 'assets_',
    examples: [
      'Show my total net worth and asset breakdown.',
      'Add my Toyota Camry 2021 worth $15,000.',
      'Update the current value of my real estate portfolio.',
      'Which assets have depreciated the most this year?',
      'Record a new valuation for my investment portfolio.',
    ],
  },
  focus: {
    name: 'Focus Mode Agent',
    description: 'Controls Focus Mode plans, short-term and long-term goals, daily checklists, rollover, XP, levels, and streaks.',
    scope: 'Focus Mode (plans, goals, daily tasks, XP/streak)',
    icon: <Target size={22} className="text-white" />,
    gradient: '#ff375f',
    color: '#ff375f',
    badge: 'Execution',
    toolPrefix: 'focus_',
    examples: [
      'Create a plan for getting healthier and add 3 long-term goals.',
      'Break my business plan into 6 realistic tasks for today.',
      'Move unfinished tasks from yesterday into today.',
      'Mark my morning workout task complete and show my streak.',
      'Summarize my focus progress and what I should do next.',
    ],
  },
};

const CORE_AGENTS: AgentData[] = [
  {
    id: 'ceo',
    name: 'Orchestrator Agent',
    role: 'CEO / Router',
    description: 'Understands your requests in /notes and delegates work to specialized agents.',
    gradient: '#8b5cf6',
    isCore: true,
    parentId: null,
    toolsCount: 1,
  },
  {
    id: 'tasks',
    name: 'Tasks Agent',
    role: 'Project Manager',
    description: 'Manages tasks, categories, documents, sprints, and shares.',
    gradient: '#007aff',
    isCore: true,
    parentId: 'ceo',
    toolsCount: 0,
  },
  {
    id: 'money',
    name: 'Finance Agent',
    role: 'CFO',
    description: 'Manages personal finances, jars, transactions, and assets.',
    gradient: '#00c7be',
    isCore: true,
    parentId: 'ceo',
    toolsCount: 0,
  },
  {
    id: 'relationship',
    name: 'Relationship Agent',
    role: 'CRM Director',
    description: 'Manages personal relationships, contacts, and karma scores.',
    gradient: '#ff6b35',
    isCore: true,
    parentId: 'ceo',
    toolsCount: 0,
  },
  {
    id: 'assets',
    name: 'Assets Agent',
    role: 'Portfolio Manager',
    description: 'Manages personal and business assets, valuations, and net worth.',
    gradient: '#ff9500',
    isCore: true,
    parentId: 'ceo',
    toolsCount: 0,
  },
  {
    id: 'focus',
    name: 'Focus Mode Agent',
    role: 'Execution Coach',
    description: 'Manages Focus Mode plans, goals, daily checklists, rollover, XP, and streaks.',
    gradient: '#ff375f',
    isCore: true,
    parentId: 'ceo',
    toolsCount: 0,
  },
];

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
  const [tab, setTab] = useState<Tab>('overview');
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [agentCfgTab, setAgentCfgTab] = useState<AgentId>('tasks');
  const [execDocs, setExecDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [agents, setAgents] = useState<AgentData[]>(CORE_AGENTS);

  const [extraInstructionsTasks, setExtraInstructionsTasks] = useState('');
  const [extraInstructionsMoney, setExtraInstructionsMoney] = useState('');
  const [extraInstructionsRelationship, setExtraInstructionsRelationship] = useState('');
  const [extraInstructionsAssets, setExtraInstructionsAssets] = useState('');
  const [extraInstructionsFocus, setExtraInstructionsFocus] = useState('');
  const [showBasePrompt, setShowBasePrompt] = useState(false);
  const [disabledToolsTasks, setDisabledToolsTasks] = useState<Set<string>>(new Set());
  const [disabledToolsMoney, setDisabledToolsMoney] = useState<Set<string>>(new Set());
  const [disabledToolsRelationship, setDisabledToolsRelationship] = useState<Set<string>>(new Set());
  const [disabledToolsAssets, setDisabledToolsAssets] = useState<Set<string>>(new Set());
  const [disabledToolsFocus, setDisabledToolsFocus] = useState<Set<string>>(new Set());
  const [cfgModel, setCfgModel] = useState('gpt-5.4-mini');
  const [cfgModelTasks, setCfgModelTasks] = useState('');
  const [cfgModelMoney, setCfgModelMoney] = useState('');
  const [cfgModelRelationship, setCfgModelRelationship] = useState('');
  const [cfgModelAssets, setCfgModelAssets] = useState('');
  const [cfgModelFocus, setCfgModelFocus] = useState('');
  const [cfgTempTasks, setCfgTempTasks] = useState(0.2);
  const [cfgTempMoney, setCfgTempMoney] = useState(0.2);
  const [cfgTempRelationship, setCfgTempRelationship] = useState(0.2);
  const [cfgTempAssets, setCfgTempAssets] = useState(0.2);
  const [cfgTempFocus, setCfgTempFocus] = useState(0.2);
  const [cfgMaxRoundsTasks, setCfgMaxRoundsTasks] = useState(14);
  const [cfgMaxRoundsMoney, setCfgMaxRoundsMoney] = useState(14);
  const [cfgMaxRoundsRelationship, setCfgMaxRoundsRelationship] = useState(14);
  const [cfgMaxRoundsAssets, setCfgMaxRoundsAssets] = useState(14);
  const [cfgMaxRoundsFocus, setCfgMaxRoundsFocus] = useState(14);
  const [cfgMaxRoundsStreamTasks, setCfgMaxRoundsStreamTasks] = useState(8);
  const [cfgMaxRoundsStreamMoney, setCfgMaxRoundsStreamMoney] = useState(8);
  const [cfgMaxRoundsStreamRelationship, setCfgMaxRoundsStreamRelationship] = useState(8);
  const [cfgMaxRoundsStreamAssets, setCfgMaxRoundsStreamAssets] = useState(8);
  const [cfgMaxRoundsStreamFocus, setCfgMaxRoundsStreamFocus] = useState(8);
  const [apiKeys, setApiKeys] = useState<Partial<Record<AiKeyField, string>>>({});

  // Agent edit modal state
  const [agentEditModal, setAgentEditModal] = useState<{
    id: string; name: string; role: string; description: string; system_prompt: string;
  } | null>(null);
  const [agentEditSaving, setAgentEditSaving] = useState(false);
  const [confirmDeleteAgentId, setConfirmDeleteAgentId] = useState<string | null>(null);

  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyConfig = (cfg: AiConfig) => {
    setConfig(cfg);
    const legacy = cfg.system_prompt_extra || '';
    setExtraInstructionsTasks(cfg.system_prompt_extra_tasks ?? legacy);
    setExtraInstructionsMoney(cfg.system_prompt_extra_money ?? legacy);
    setExtraInstructionsRelationship(cfg.system_prompt_extra_relationship ?? '');
    setExtraInstructionsAssets(cfg.system_prompt_extra_assets ?? '');
    setExtraInstructionsFocus(cfg.system_prompt_extra_focus ?? '');
    const legacyTd = cfg.tools_disabled || [];
    setDisabledToolsTasks(
      new Set(cfg.tools_disabled_tasks ?? legacyTd.filter((n) => !n.startsWith('finance_') && !n.startsWith('relationship_') && !n.startsWith('focus_')))
    );
    setDisabledToolsMoney(new Set(cfg.tools_disabled_money ?? legacyTd.filter((n) => n.startsWith('finance_'))));
    setDisabledToolsRelationship(new Set(cfg.tools_disabled_relationship ?? []));
    setDisabledToolsAssets(new Set(cfg.tools_disabled_assets ?? []));
    setDisabledToolsFocus(new Set(cfg.tools_disabled_focus ?? legacyTd.filter((n) => n.startsWith('focus_'))));
    setCfgModel(cfg.model || 'gpt-5.4-mini');
    setCfgModelTasks(cfg.model_tasks ?? '');
    setCfgModelMoney(cfg.model_money ?? '');
    setCfgModelRelationship(cfg.model_relationship ?? '');
    setCfgModelAssets(cfg.model_assets ?? '');
    setCfgModelFocus(cfg.model_focus ?? '');
    const t = cfg.temperature ?? 0.2;
    setCfgTempTasks(cfg.temperature_tasks ?? t);
    setCfgTempMoney(cfg.temperature_money ?? t);
    setCfgTempRelationship(cfg.temperature_relationship ?? t);
    setCfgTempAssets(cfg.temperature_assets ?? t);
    setCfgTempFocus(cfg.temperature_focus ?? t);
    const mr = cfg.max_rounds ?? 14;
    setCfgMaxRoundsTasks(cfg.max_rounds_tasks ?? mr);
    setCfgMaxRoundsMoney(cfg.max_rounds_money ?? mr);
    setCfgMaxRoundsRelationship(cfg.max_rounds_relationship ?? mr);
    setCfgMaxRoundsAssets(cfg.max_rounds_assets ?? mr);
    setCfgMaxRoundsFocus(cfg.max_rounds_focus ?? mr);
    const mrs = cfg.max_rounds_stream ?? 8;
    setCfgMaxRoundsStreamTasks(cfg.max_rounds_stream_tasks ?? mrs);
    setCfgMaxRoundsStreamMoney(cfg.max_rounds_stream_money ?? mrs);
    setCfgMaxRoundsStreamRelationship(cfg.max_rounds_stream_relationship ?? mrs);
    setCfgMaxRoundsStreamAssets(cfg.max_rounds_stream_assets ?? mrs);
    setCfgMaxRoundsStreamFocus(cfg.max_rounds_stream_focus ?? mrs);
    setApiKeys({});
  };

  const loadAll = useCallback(async () => {
    setErr(null);
    try {
      const [cfgData, rawDocs, customAgentsRes] = await Promise.all([
        api.ai.getConfig() as unknown as Promise<AiConfig>,
        workspaceId ? api.docs.list(workspaceId).catch(() => [] as Doc[]) : Promise.resolve([] as Doc[]),
        workspaceId ? api.ai.listAgents(workspaceId).catch(() => ({ agents: [] })) : Promise.resolve({ agents: [] }),
      ]);
      applyConfig(cfgData);
      const allDocs: Doc[] = rawDocs;
      const results = allDocs
        .filter(d => d.title.startsWith(AI_RESULT_PREFIX))
        .sort((a, b) => {
          const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
          return tb - ta;
        });
      setExecDocs(results);

      const customAgents: AgentData[] = (customAgentsRes.agents || []).map((raw) => {
        const a = raw as Record<string, unknown>;
        const tools = Array.isArray(a.tools_allowed) ? (a.tools_allowed as string[]) : [];
        return {
          id: String(a.id),
          name: String(a.name || 'Agent'),
          role: String(a.role || 'Specialist'),
          description: String(a.description || ''),
          gradient: String(a.gradient || '#8b5cf6'),
          isCore: false,
          parentId: String(a.parent_id || 'ceo'),
          toolsCount: tools.length,
        };
      });

      const coreWithCounts = CORE_AGENTS.map(a => {
        if (a.id === 'tasks') return { ...a, toolsCount: cfgData.all_tools?.length || 0 };
        if (a.id === 'money') return { ...a, toolsCount: cfgData.all_tools_finance?.length || 0 };
        if (a.id === 'relationship') return { ...a, toolsCount: cfgData.all_tools_relationship?.length || 0 };
        if (a.id === 'assets') return { ...a, toolsCount: cfgData.all_tools_assets?.length || 0 };
        if (a.id === 'focus') return { ...a, toolsCount: cfgData.all_tools_focus?.length || 0 };
        return a;
      });
      setAgents([...coreWithCounts, ...customAgents]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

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
  const assetsTools = config?.all_tools_assets ?? [];
  const focusTools = config?.all_tools_focus ?? [];

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'overview', label: 'Overview', icon: <Bot size={15} /> },
    { key: 'prompt', label: 'System Prompts', icon: <MessageSquare size={15} /> },
    { key: 'tools', label: 'Tools', icon: <Wrench size={15} /> },
    { key: 'settings', label: 'Settings', icon: <Settings size={15} /> },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col">
      {/* Sleek Header */}
      <header className="sticky top-0 z-20 bg-[var(--background)]/80 backdrop-blur-md border-b border-[var(--border-color)]">
        <div className="relative flex items-center gap-4 px-4 sm:px-6 lg:px-8 py-4 w-full">
          <Link
            href={getWorkspaceUrl(currentWorkspace)}
            className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-all text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            aria-label="Back to Workspace"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-[var(--primary)] flex items-center justify-center shadow-sm">
              <Bot size={16} className="text-white" />
            </div>
            <div>
              <h1 className="text-[16px] font-bold tracking-tight leading-none">AI Intelligence</h1>
              <p className="text-[12px] text-[var(--text-tertiary)] mt-1">Multi-agent configuration</p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-3">
            {savedMsg && (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1.5 rounded-full bg-green-500/10 text-green-600 animate-in fade-in zoom-in duration-200">
                <Check size={14} />
                {savedMsg}
              </span>
            )}
            <button
              type="button"
              onClick={() => { setLoading(true); void loadAll(); }}
              className="p-2 hover:bg-[var(--sidebar-hover)] rounded-xl transition-all text-[var(--text-secondary)]"
              aria-label="Refresh"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>
      </header>

      {err && (
        <div className="w-full px-4 sm:px-6 lg:px-8 mt-5">
          <div className="flex items-center justify-between gap-3 rounded-2xl px-5 py-4 text-[14px] bg-red-500/10 border border-red-500/20 text-red-600 shadow-sm">
            {err}
            <button type="button" onClick={() => setErr(null)} className="p-1 hover:bg-red-500/10 rounded-lg transition-colors">
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      <div className="sticky top-[65px] z-10 border-b border-[var(--border-color)] bg-[var(--background)]/85 backdrop-blur-md">
        <nav className="w-full px-4 sm:px-6 lg:px-8 py-3 flex gap-2 overflow-x-auto scrollbar-hide">
          {TABS.map(t => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl text-[13px] font-semibold transition-all whitespace-nowrap ${
                tab === t.key
                  ? 'bg-[var(--primary)] text-white shadow-md shadow-[var(--primary)]/20'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className={tab === t.key ? 'text-white' : 'text-[var(--text-tertiary)]'}>
                {t.icon}
              </span>
              {t.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-6">
        <main className="min-w-0 pb-16">
          <div className="bg-[var(--background)] rounded-2xl border border-[var(--border-color)] shadow-sm overflow-hidden min-h-[calc(100vh-190px)]">
            {tab === 'overview' && (
              <CompanyStructureTab
                execDocs={execDocs}
                loading={loading}
                agents={agents}
                onEdit={async (id) => {
                  if (['tasks', 'money', 'relationship', 'assets'].includes(id)) {
                    setAgentCfgTab(id as AgentId);
                    setTab('prompt');
                    return;
                  }
                  if (id === 'ceo') return;
                  const current = agents.find(a => a.id === id);
                  if (!current) return;
                  setAgentEditModal({
                    id: current.id,
                    name: current.name,
                    role: current.role || '',
                    description: current.description || '',
                    system_prompt: '',
                  });
                }}
                onAddSubordinate={async (parentId) => {
                  if (!workspaceId) {
                    setErr('Open a workspace first');
                    return;
                  }
                  setAgentEditModal({
                    id: `__new__${parentId}`,
                    name: '',
                    role: 'Specialist',
                    description: '',
                    system_prompt: '',
                  });
                }}
              />
            )}
            {tab === 'prompt' && (
              <PromptTab
                agentTab={agentCfgTab}
                onAgentTabChange={setAgentCfgTab}
                basePromptTasks={config?.base_prompt_preview_tasks ?? config?.base_prompt_preview ?? ''}
                basePromptMoney={config?.base_prompt_preview_money ?? ''}
                basePromptRelationship={config?.base_prompt_preview_relationship ?? ''}
                basePromptAssets={config?.base_prompt_preview_assets ?? ''}
                basePromptFocus={config?.base_prompt_preview_focus ?? ''}
                extraTasks={extraInstructionsTasks}
                extraMoney={extraInstructionsMoney}
                extraRelationship={extraInstructionsRelationship}
                extraAssets={extraInstructionsAssets}
                extraFocus={extraInstructionsFocus}
                onExtraTasksChange={setExtraInstructionsTasks}
                onExtraMoneyChange={setExtraInstructionsMoney}
                onExtraRelationshipChange={setExtraInstructionsRelationship}
                onExtraAssetsChange={setExtraInstructionsAssets}
                onExtraFocusChange={setExtraInstructionsFocus}
                onSave={() =>
                  save(
                    {
                      system_prompt_extra_tasks: extraInstructionsTasks,
                      system_prompt_extra_money: extraInstructionsMoney,
                      system_prompt_extra_relationship: extraInstructionsRelationship,
                      system_prompt_extra_assets: extraInstructionsAssets,
                      system_prompt_extra_focus: extraInstructionsFocus,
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
                assetsTools={assetsTools}
                focusTools={focusTools}
                disabledTasks={disabledToolsTasks}
                disabledMoney={disabledToolsMoney}
                disabledRelationship={disabledToolsRelationship}
                disabledAssets={disabledToolsAssets}
                disabledFocus={disabledToolsFocus}
                onToggleTask={(name: string) => {
                  setDisabledToolsTasks((prev) => {
                    const next = new Set(prev);
                    if (next.has(name)) next.delete(name);
                    else next.add(name);
                    return next;
                  });
                }}
                onToggleMoney={(name: string) => {
                  setDisabledToolsMoney((prev) => {
                    const next = new Set(prev);
                    if (next.has(name)) next.delete(name);
                    else next.add(name);
                    return next;
                  });
                }}
                onToggleRelationship={(name: string) => {
                  setDisabledToolsRelationship((prev) => {
                    const next = new Set(prev);
                    if (next.has(name)) next.delete(name);
                    else next.add(name);
                    return next;
                  });
                }}
                onToggleAssets={(name: string) => {
                  setDisabledToolsAssets((prev) => {
                    const next = new Set(prev);
                    if (next.has(name)) next.delete(name);
                    else next.add(name);
                    return next;
                  });
                }}
                onToggleFocus={(name: string) => {
                  setDisabledToolsFocus((prev) => {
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
                      tools_disabled_assets: Array.from(disabledToolsAssets),
                      tools_disabled_focus: Array.from(disabledToolsFocus),
                    },
                    'Tools saved'
                  )
                }
                saving={saving}
              />
            )}
            {tab === 'settings' && (
              <ConfigTab
                agentTab={agentCfgTab}
                onAgentTabChange={setAgentCfgTab}
                defaultModel={cfgModel}
                onDefaultModelChange={setCfgModel}
                modelTasks={cfgModelTasks}
                modelMoney={cfgModelMoney}
                modelRelationship={cfgModelRelationship}
                modelAssets={cfgModelAssets}
                modelFocus={cfgModelFocus}
                onModelTasksChange={setCfgModelTasks}
                onModelMoneyChange={setCfgModelMoney}
                onModelRelationshipChange={setCfgModelRelationship}
                onModelAssetsChange={setCfgModelAssets}
                onModelFocusChange={setCfgModelFocus}
                temperatureTasks={cfgTempTasks}
                temperatureMoney={cfgTempMoney}
                temperatureRelationship={cfgTempRelationship}
                temperatureAssets={cfgTempAssets}
                temperatureFocus={cfgTempFocus}
                onTempTasksChange={setCfgTempTasks}
                onTempMoneyChange={setCfgTempMoney}
                onTempRelationshipChange={setCfgTempRelationship}
                onTempAssetsChange={setCfgTempAssets}
                onTempFocusChange={setCfgTempFocus}
                maxRoundsTasks={cfgMaxRoundsTasks}
                maxRoundsMoney={cfgMaxRoundsMoney}
                maxRoundsRelationship={cfgMaxRoundsRelationship}
                maxRoundsAssets={cfgMaxRoundsAssets}
                maxRoundsFocus={cfgMaxRoundsFocus}
                onMaxRoundsTasksChange={setCfgMaxRoundsTasks}
                onMaxRoundsMoneyChange={setCfgMaxRoundsMoney}
                onMaxRoundsRelationshipChange={setCfgMaxRoundsRelationship}
                onMaxRoundsAssetsChange={setCfgMaxRoundsAssets}
                onMaxRoundsFocusChange={setCfgMaxRoundsFocus}
                maxRoundsStreamTasks={cfgMaxRoundsStreamTasks}
                maxRoundsStreamMoney={cfgMaxRoundsStreamMoney}
                maxRoundsStreamRelationship={cfgMaxRoundsStreamRelationship}
                maxRoundsStreamAssets={cfgMaxRoundsStreamAssets}
                maxRoundsStreamFocus={cfgMaxRoundsStreamFocus}
                onMaxRoundsStreamTasksChange={setCfgMaxRoundsStreamTasks}
                onMaxRoundsStreamMoneyChange={setCfgMaxRoundsStreamMoney}
                onMaxRoundsStreamRelationshipChange={setCfgMaxRoundsStreamRelationship}
                onMaxRoundsStreamAssetsChange={setCfgMaxRoundsStreamAssets}
                onMaxRoundsStreamFocusChange={setCfgMaxRoundsStreamFocus}
                apiKeys={apiKeys}
                onApiKeyChange={(field, value) => setApiKeys(keys => ({ ...keys, [field]: value }))}
                config={config}
                onSave={() =>
                  save({
                    model: cfgModel,
                    model_tasks: cfgModelTasks,
                    model_money: cfgModelMoney,
                    model_relationship: cfgModelRelationship,
                    model_assets: cfgModelAssets,
                    model_focus: cfgModelFocus,
                    temperature_tasks: cfgTempTasks,
                    temperature_money: cfgTempMoney,
                    temperature_relationship: cfgTempRelationship,
                    temperature_assets: cfgTempAssets,
                    temperature_focus: cfgTempFocus,
                    max_rounds_tasks: cfgMaxRoundsTasks,
                    max_rounds_money: cfgMaxRoundsMoney,
                    max_rounds_relationship: cfgMaxRoundsRelationship,
                    max_rounds_assets: cfgMaxRoundsAssets,
                    max_rounds_focus: cfgMaxRoundsFocus,
                    max_rounds_stream_tasks: cfgMaxRoundsStreamTasks,
                    max_rounds_stream_money: cfgMaxRoundsStreamMoney,
                    max_rounds_stream_relationship: cfgMaxRoundsStreamRelationship,
                    max_rounds_stream_assets: cfgMaxRoundsStreamAssets,
                    max_rounds_stream_focus: cfgMaxRoundsStreamFocus,
                    ...(apiKeys.openai_api_key?.trim() ? { openai_api_key: apiKeys.openai_api_key.trim() } : {}),
                    ...(apiKeys.anthropic_api_key?.trim() ? { anthropic_api_key: apiKeys.anthropic_api_key.trim() } : {}),
                  }, 'Settings saved')
                }
                onClearApiKey={(field) => save({ [field]: '' }, 'API key removed')}
                saving={saving}
                isAdmin={user?.role === 'admin'}
              />
            )}
          </div>
        </main>
      </div>

      {/* Agent Edit / Create Modal */}
      {agentEditModal && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center px-4 mav-soft-overlay"
          onClick={() => setAgentEditModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl shadow-2xl border border-[var(--border-color)] overflow-hidden glass-surface-strong modal-dialog-animate"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-[var(--border-color)]">
              <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
                {agentEditModal.id.startsWith('__new__') ? 'New Agent' : `Edit Agent: ${agentEditModal.name}`}
              </h3>
              <button type="button" onClick={() => setAgentEditModal(null)} className="p-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] text-[var(--text-tertiary)]">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-[12px] font-semibold text-[var(--text-secondary)] block mb-1.5 uppercase tracking-wide">Name *</label>
                <input
                  type="text"
                  value={agentEditModal.name}
                  onChange={e => setAgentEditModal(m => m ? { ...m, name: e.target.value } : m)}
                  placeholder="e.g. Marketing Strategist"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--primary)]"
                />
              </div>
              <div>
                <label className="text-[12px] font-semibold text-[var(--text-secondary)] block mb-1.5 uppercase tracking-wide">Role / Title</label>
                <input
                  type="text"
                  value={agentEditModal.role}
                  onChange={e => setAgentEditModal(m => m ? { ...m, role: e.target.value } : m)}
                  placeholder="e.g. Specialist"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--primary)]"
                />
              </div>
              <div>
                <label className="text-[12px] font-semibold text-[var(--text-secondary)] block mb-1.5 uppercase tracking-wide">Description</label>
                <textarea
                  value={agentEditModal.description}
                  onChange={e => setAgentEditModal(m => m ? { ...m, description: e.target.value } : m)}
                  placeholder="What does this agent specialize in?"
                  rows={2}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--primary)] resize-none"
                />
              </div>
              <div>
                <label className="text-[12px] font-semibold text-[var(--text-secondary)] block mb-1.5 uppercase tracking-wide">System Prompt Override</label>
                <textarea
                  value={agentEditModal.system_prompt}
                  onChange={e => setAgentEditModal(m => m ? { ...m, system_prompt: e.target.value } : m)}
                  placeholder="Optional directives for this agent..."
                  rows={3}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-color)] bg-[var(--background)] text-[var(--text-primary)] outline-none focus:ring-2 focus:ring-[var(--primary)] resize-none"
                />
              </div>
            </div>
            <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-color)] bg-[var(--sidebar-hover)]">
              {!agentEditModal.id.startsWith('__new__') ? (
                <button
                  type="button"
                  onClick={() => { setConfirmDeleteAgentId(agentEditModal.id); setAgentEditModal(null); }}
                  className="text-[12px] font-medium text-red-600 hover:underline flex items-center gap-1.5"
                >
                  Delete agent
                </button>
              ) : <span />}
              <div className="flex gap-2">
                <button type="button" onClick={() => setAgentEditModal(null)} className="px-4 py-2 text-xs text-[var(--text-secondary)] bg-[var(--background)] border border-[var(--border-color)] rounded-lg hover:opacity-90">Cancel</button>
                <button
                  type="button"
                  disabled={agentEditSaving || !agentEditModal.name.trim()}
                  onClick={async () => {
                    if (!agentEditModal.name.trim()) return;
                    setAgentEditSaving(true);
                    try {
                      if (agentEditModal.id.startsWith('__new__')) {
                        const parentId = agentEditModal.id.replace('__new__', '');
                        await api.ai.createAgent({
                          workspace_id: workspaceId,
                          parent_id: parentId,
                          name: agentEditModal.name,
                          role: agentEditModal.role,
                          description: agentEditModal.description,
                        });
                      } else {
                        await api.ai.updateAgent(agentEditModal.id, {
                          name: agentEditModal.name,
                          role: agentEditModal.role,
                          description: agentEditModal.description,
                          ...(agentEditModal.system_prompt ? { system_prompt: agentEditModal.system_prompt } : {}),
                        });
                      }
                      await loadAll();
                      setAgentEditModal(null);
                    } catch (e) {
                      setErr(e instanceof Error ? e.message : 'Failed to save agent');
                    } finally {
                      setAgentEditSaving(false);
                    }
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[var(--primary)] rounded-lg disabled:opacity-50 hover:opacity-90 flex items-center gap-1.5"
                >
                  {agentEditSaving ? <RefreshCw size={12} className="animate-spin" /> : null}
                  {agentEditModal.id.startsWith('__new__') ? 'Create agent' : 'Save changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteAgentId !== null}
        title="Delete agent?"
        message="This agent will be permanently deleted. Its sub-agents will be re-parented to its manager."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDeleteAgentId) return;
          try {
            await api.ai.deleteAgent(confirmDeleteAgentId);
            await loadAll();
          } catch (e) {
            setErr(e instanceof Error ? e.message : 'Failed to delete agent');
          }
          setConfirmDeleteAgentId(null);
        }}
        onCancel={() => setConfirmDeleteAgentId(null)}
      />
    </div>
  );
}

// -- Overview Tab --

function CompanyStructureTab({ execDocs, loading, agents, onEdit, onAddSubordinate }: { execDocs: Doc[]; loading: boolean; agents: AgentData[]; onEdit: (id: string) => void; onAddSubordinate: (id: string) => void; }) {
  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-5">
      <div className="bg-[var(--primary)]/5 border border-[var(--primary)]/10 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="w-8 h-8 rounded-xl bg-[var(--primary)] flex items-center justify-center shadow-md shrink-0">
          <Brain size={16} className="text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-[13px] font-bold text-[var(--text-primary)] tracking-tight leading-none">AI Company Workspace</h2>
          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 leading-snug">Design your AI-First company structure with specialized agents and departments.</p>
        </div>
        <div className="shrink-0">
          <button onClick={() => onAddSubordinate('ceo')} className="bg-[var(--primary)] text-white px-3 py-1.5 rounded-lg font-semibold text-[12px] shadow-md shadow-[var(--primary)]/20 hover:opacity-90 flex items-center gap-1.5">
            <Plus size={13} /> New Agent
          </button>
        </div>
      </div>

      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <OrgChart agents={agents} onEdit={onEdit} onAddSubordinate={onAddSubordinate} />

        <aside className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/40 p-4 min-h-[320px] 2xl:h-[calc(100vh-330px)] 2xl:min-h-[520px] overflow-hidden flex flex-col">
          <h2 className="text-[15px] font-bold tracking-tight mb-4 flex items-center gap-2">
            <FileText size={17} className="text-[var(--text-tertiary)]" />
            Autonomous Execution Logs
          </h2>
          
          {loading ? (
            <div className="flex-1 flex items-center justify-center text-[13px] text-[var(--text-tertiary)] animate-pulse">
              Loading logs...
            </div>
          ) : execDocs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-[var(--border-color)] rounded-2xl bg-[var(--background)]/60 px-5 text-center">
              <FileText size={30} className="text-[var(--text-tertiary)] mb-3 opacity-50" />
              <p className="text-[14px] text-[var(--text-secondary)]">No executions recorded.</p>
              <p className="text-[12px] text-[var(--text-tertiary)] mt-1">Ask the Tasks Assistant to execute a task to begin.</p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto pr-1">
              {execDocs.map(doc => (
                <Link key={doc.id} href={`/?doc=${doc.id}`} className="group flex items-center gap-3 p-3 rounded-xl border border-[var(--border-color)] bg-[var(--background)] hover:border-[var(--primary)] hover:shadow-md transition-all">
                  <div className="w-9 h-9 rounded-xl bg-[var(--primary)]/10 flex items-center justify-center shrink-0 group-hover:bg-[var(--primary)] transition-colors">
                    <FileText size={15} className="text-[var(--primary)] group-hover:text-white transition-colors" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-bold text-[var(--text-primary)] truncate">{doc.title}</p>
                    {doc.created_at && (
                      <p className="text-[11px] text-[var(--text-tertiary)] mt-0.5 font-medium">
                        {new Date(doc.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                  <ChevronRight size={15} className="text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100 transition-all -translate-x-2 group-hover:translate-x-0" />
                </Link>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// -- Agent Selector Component --

function AgentSelector({ value, onChange }: { value: AgentId; onChange: (id: AgentId) => void }) {
  return (
    <div className="flex p-1 bg-[var(--sidebar-bg)] rounded-2xl mb-6 border border-[var(--border-color)] overflow-x-auto scrollbar-hide">
      {(Object.entries(AGENTS_META) as [AgentId, typeof AGENTS_META.tasks][]).map(([id, meta]) => {
        const isActive = value === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            className={`flex-1 min-w-[170px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-[12px] font-bold transition-all duration-300 ${
              isActive ? 'bg-[var(--background)] shadow-sm' : 'hover:bg-[var(--sidebar-hover)]'
            }`}
            style={{ color: isActive ? meta.color : 'var(--text-tertiary)' }}
          >
            {meta.icon && <span className={isActive ? '' : 'grayscale opacity-60'}>{meta.icon}</span>}
            {meta.name}
          </button>
        );
      })}
    </div>
  );
}

// -- System Prompt Tab --

function PromptTab({
  agentTab,
  onAgentTabChange,
  basePromptTasks,
  basePromptMoney,
  basePromptRelationship,
  basePromptAssets,
  basePromptFocus,
  extraTasks,
  extraMoney,
  extraRelationship,
  extraAssets,
  extraFocus,
  onExtraTasksChange,
  onExtraMoneyChange,
  onExtraRelationshipChange,
  onExtraAssetsChange,
  onExtraFocusChange,
  onSave,
  saving,
  showBase,
  onToggleBase,
}: {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  basePromptTasks: string;
  basePromptMoney: string;
  basePromptRelationship: string;
  basePromptAssets: string;
  basePromptFocus: string;
  extraTasks: string;
  extraMoney: string;
  extraRelationship: string;
  extraAssets: string;
  extraFocus: string;
  onExtraTasksChange: (v: string) => void;
  onExtraMoneyChange: (v: string) => void;
  onExtraRelationshipChange: (v: string) => void;
  onExtraAssetsChange: (v: string) => void;
  onExtraFocusChange: (v: string) => void;
  onSave: () => void;
  saving: boolean;
  showBase: boolean;
  onToggleBase: () => void;
}) {
  const meta = AGENTS_META[agentTab as AgentId];
  const basePrompt = agentTab === 'tasks' ? basePromptTasks : agentTab === 'money' ? basePromptMoney : agentTab === 'relationship' ? basePromptRelationship : agentTab === 'assets' ? basePromptAssets : basePromptFocus;
  const extra = agentTab === 'tasks' ? extraTasks : agentTab === 'money' ? extraMoney : agentTab === 'relationship' ? extraRelationship : agentTab === 'assets' ? extraAssets : extraFocus;
  const onExtraChange = agentTab === 'tasks' ? onExtraTasksChange : agentTab === 'money' ? onExtraMoneyChange : agentTab === 'relationship' ? onExtraRelationshipChange : agentTab === 'assets' ? onExtraAssetsChange : onExtraFocusChange;

  return (
    <div className="p-4 sm:p-5 lg:p-6">
      <div className="mb-6">
        <h2 className="text-[24px] font-bold tracking-tight">System Prompts</h2>
        <p className="text-[14px] text-[var(--text-secondary)] mt-2">
          Define foundational behavior and add custom instructions for specific agents.
        </p>
      </div>

      <AgentSelector value={agentTab} onChange={onAgentTabChange} />

      <div className="grid gap-5 xl:grid-cols-[minmax(360px,440px)_minmax(0,1fr)]">
        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={onToggleBase}
            className="w-full flex items-center justify-between p-5 hover:bg-[var(--sidebar-hover)] transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-[var(--sidebar-bg)] flex items-center justify-center">
                <Brain size={14} className="text-[var(--text-secondary)]" />
              </div>
              <div className="text-left">
                <div className="text-[14px] font-bold">Base Intelligence</div>
                <div className="text-[12px] text-[var(--text-tertiary)]">Auto-generated context limits (Read-only)</div>
              </div>
            </div>
            <div className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--background)] shadow-sm border border-[var(--border-color)]">
              {showBase ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </div>
          </button>
          {showBase && (
            <div className="p-5 border-t border-[var(--border-color)] bg-[var(--background)]">
              <pre className="text-[12px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap font-mono overflow-auto max-h-[520px] p-4 rounded-xl bg-[var(--sidebar-bg)] border border-[var(--border-color)]">
                {basePrompt || 'Loading architecture instructions...'}
              </pre>
            </div>
          )}
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 rounded-full bg-[var(--sidebar-bg)] flex items-center justify-center">
              <MessageSquare size={14} style={{ color: meta.color }} />
            </div>
            <div>
              <div className="text-[14px] font-bold">Custom Directives</div>
              <div className="text-[12px] text-[var(--text-tertiary)]">Override or expand {meta.name}'s behavior</div>
            </div>
          </div>
          <textarea
            value={extra}
            onChange={(e) => onExtraChange(e.target.value)}
            rows={16}
            placeholder="Example: Always respond in English. Be concise and professional."
            className="w-full rounded-xl p-4 text-[13px] font-mono leading-relaxed resize-y border border-[var(--border-color)] focus:border-[var(--primary)] focus:ring-4 focus:ring-[var(--primary)]/10 transition-all bg-[var(--background)] outline-none"
          />
          <div className="flex items-center justify-between mt-4">
            <span className="text-[12px] text-[var(--text-tertiary)] font-mono">
              {extra.length} chars
            </span>
            <button
              onClick={onSave}
              disabled={saving}
              className="flex items-center gap-2 bg-[var(--primary)] text-white px-5 py-2.5 rounded-xl text-[13px] font-bold shadow-md shadow-[var(--primary)]/20 hover:opacity-90 transition-all disabled:opacity-50"
            >
              {saving ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />}
              {saving ? 'Saving...' : 'Save Directives'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// -- Tools Tab --

function ToolsTab({
  agentTab,
  onAgentTabChange,
  taskTools,
  financeTools,
  relationshipTools,
  assetsTools,
  focusTools,
  disabledTasks,
  disabledMoney,
  disabledRelationship,
  disabledAssets,
  disabledFocus,
  onToggleTask,
  onToggleMoney,
  onToggleRelationship,
  onToggleAssets,
  onToggleFocus,
  onSave,
  saving,
}: {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  taskTools: ToolDef[];
  financeTools: ToolDef[];
  relationshipTools: ToolDef[];
  assetsTools: ToolDef[];
  focusTools: ToolDef[];
  disabledTasks: Set<string>;
  disabledMoney: Set<string>;
  disabledRelationship: Set<string>;
  disabledAssets: Set<string>;
  disabledFocus: Set<string>;
  onToggleTask: (name: string) => void;
  onToggleMoney: (name: string) => void;
  onToggleRelationship: (name: string) => void;
  onToggleAssets: (name: string) => void;
  onToggleFocus: (name: string) => void;
  onSave: () => void;
  saving: boolean;
}) {
  const tools = agentTab === 'tasks' ? taskTools : agentTab === 'money' ? financeTools : agentTab === 'relationship' ? relationshipTools : agentTab === 'assets' ? assetsTools : focusTools;
  const disabled = agentTab === 'tasks' ? disabledTasks : agentTab === 'money' ? disabledMoney : agentTab === 'relationship' ? disabledRelationship : agentTab === 'assets' ? disabledAssets : disabledFocus;
  const onToggle = agentTab === 'tasks' ? onToggleTask : agentTab === 'money' ? onToggleMoney : agentTab === 'relationship' ? onToggleRelationship : agentTab === 'assets' ? onToggleAssets : onToggleFocus;
  const meta = AGENTS_META[agentTab as AgentId];
  const enabledCount = tools.filter((t: any) => !disabled.has(t.name)).length;

  return (
    <div className="p-4 sm:p-5 lg:p-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h2 className="text-[24px] font-bold tracking-tight">Agent Tools</h2>
          <p className="text-[14px] text-[var(--text-secondary)] mt-2">
            Configure action capabilities for each isolated agent environment.
          </p>
        </div>
        <button
          onClick={onSave}
          disabled={saving}
          className="flex items-center justify-center gap-2 bg-[var(--primary)] text-white px-6 py-2.5 rounded-xl text-[13px] font-bold shadow-md shadow-[var(--primary)]/20 hover:opacity-90 transition-all disabled:opacity-50 shrink-0"
        >
          {saving ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />}
          {saving ? 'Saving...' : 'Save Tool Access'}
        </button>
      </div>

      <AgentSelector value={agentTab} onChange={onAgentTabChange} />

      <div className="flex items-center justify-between mb-6 px-2">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full" style={{ background: meta.color }} />
          <span className="text-[14px] font-bold">{enabledCount} of {tools.length}</span>
          <span className="text-[14px] text-[var(--text-tertiary)]">tools active</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => tools.forEach((t: any) => { if (disabled.has(t.name)) onToggle(t.name); })} className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--primary)] px-3 py-1.5 rounded-lg hover:bg-[var(--sidebar-hover)] transition-colors">
            Enable All
          </button>
          <button onClick={() => tools.forEach((t: any) => { if (!disabled.has(t.name)) onToggle(t.name); })} className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-red-500 px-3 py-1.5 rounded-lg hover:bg-red-500/10 transition-colors">
            Disable All
          </button>
        </div>
      </div>

      {tools.length === 0 ? (
        <div className="py-20 flex justify-center">
          <RefreshCw size={24} className="text-[var(--text-tertiary)] animate-spin" />
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {tools.map((t: any) => {
            const isActive = !disabled.has(t.name);
            return (
              <div
                key={t.name}
                onClick={() => onToggle(t.name)}
                className={`group cursor-pointer rounded-2xl p-5 border transition-all duration-200 flex items-start gap-4
                  ${isActive 
                    ? 'bg-[var(--background)] border-[var(--primary)]/30 shadow-sm hover:border-[var(--primary)]/60' 
                    : 'bg-[var(--sidebar-bg)]/50 border-[var(--border-color)] opacity-70 hover:opacity-100 hover:border-[var(--text-tertiary)]'
                  }`}
              >
                <div className={`mt-1 shrink-0 w-10 h-6 rounded-full p-1 transition-colors duration-300 relative ${isActive ? 'bg-[var(--success)]' : 'bg-gray-300 dark:bg-gray-700'}`}>
                  <div className={`w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-300 ${isActive ? 'translate-x-4' : 'translate-x-0'}`} />
                </div>
                <div className="min-w-0">
                  <h4 className={`text-[14px] font-bold font-mono tracking-tight mb-1 truncate ${isActive ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>
                    {t.name}
                  </h4>
                  <p className="text-[12px] text-[var(--text-tertiary)] leading-relaxed">
                    {t.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// -- Settings Tab --

function AiKeyInput({
  field, value, saved, hint, fromEnv, editable, saving, onChange, onClear,
}: {
  field: AiKeyField;
  value: string;
  saved: boolean;
  hint: string;
  fromEnv: boolean;
  editable: boolean;
  saving: boolean;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const { label, placeholder } = AI_KEY_FIELDS[field];

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <label htmlFor={field} className="text-[14px] font-bold">{label}</label>
        <div className="flex items-center gap-2 text-[12px]">
          {saved && <span className="font-mono text-green-500">{hint}</span>}
          {!saved && fromEnv && <span className="text-green-500">From environment</span>}
          {saved && editable && (
            <button type="button" onClick={onClear} disabled={saving} className="font-semibold text-red-500 hover:text-red-600">
              Remove
            </button>
          )}
        </div>
      </div>
      <div className="relative">
        <input
          id={field}
          type={visible ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={!editable || saving}
          placeholder={saved ? 'Enter a new key to replace it' : placeholder}
          className="w-full rounded-xl px-4 py-3 pr-12 text-[14px] font-mono border border-[var(--border-color)] bg-[var(--background)] focus:outline-none focus:border-[var(--primary)] disabled:opacity-50"
        />
        {editable && (
          <button
            type="button"
            aria-label={visible ? 'Hide ' + label : 'Show ' + label}
            onClick={() => setVisible(v => !v)}
            className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] p-1"
          >
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        )}
      </div>
    </div>
  );
}

function ConfigTab({
  agentTab,
  onAgentTabChange,
  defaultModel,
  onDefaultModelChange,
  modelTasks,
  modelMoney,
  modelRelationship,
  modelAssets,
  modelFocus,
  onModelTasksChange,
  onModelMoneyChange,
  onModelRelationshipChange,
  onModelAssetsChange,
  onModelFocusChange,
  temperatureTasks,
  temperatureMoney,
  temperatureRelationship,
  temperatureAssets,
  temperatureFocus,
  onTempTasksChange,
  onTempMoneyChange,
  onTempRelationshipChange,
  onTempAssetsChange,
  onTempFocusChange,
  maxRoundsTasks,
  maxRoundsMoney,
  maxRoundsRelationship,
  maxRoundsAssets,
  maxRoundsFocus,
  onMaxRoundsTasksChange,
  onMaxRoundsMoneyChange,
  onMaxRoundsRelationshipChange,
  onMaxRoundsAssetsChange,
  onMaxRoundsFocusChange,
  maxRoundsStreamTasks,
  maxRoundsStreamMoney,
  maxRoundsStreamRelationship,
  maxRoundsStreamAssets,
  maxRoundsStreamFocus,
  onMaxRoundsStreamTasksChange,
  onMaxRoundsStreamMoneyChange,
  onMaxRoundsStreamRelationshipChange,
  onMaxRoundsStreamAssetsChange,
  onMaxRoundsStreamFocusChange,
  apiKeys,
  onApiKeyChange,
  config,
  onSave,
  onClearApiKey,
  saving,
  isAdmin,
}: {
  agentTab: AgentId;
  onAgentTabChange: (id: AgentId) => void;
  defaultModel: string;
  onDefaultModelChange: (v: string) => void;
  modelTasks: string;
  modelMoney: string;
  modelRelationship: string;
  modelAssets: string;
  modelFocus: string;
  onModelTasksChange: (v: string) => void;
  onModelMoneyChange: (v: string) => void;
  onModelRelationshipChange: (v: string) => void;
  onModelAssetsChange: (v: string) => void;
  onModelFocusChange: (v: string) => void;
  temperatureTasks: number;
  temperatureMoney: number;
  temperatureRelationship: number;
  temperatureAssets: number;
  temperatureFocus: number;
  onTempTasksChange: (v: number) => void;
  onTempMoneyChange: (v: number) => void;
  onTempRelationshipChange: (v: number) => void;
  onTempAssetsChange: (v: number) => void;
  onTempFocusChange: (v: number) => void;
  maxRoundsTasks: number;
  maxRoundsMoney: number;
  maxRoundsRelationship: number;
  maxRoundsAssets: number;
  maxRoundsFocus: number;
  onMaxRoundsTasksChange: (v: number) => void;
  onMaxRoundsMoneyChange: (v: number) => void;
  onMaxRoundsRelationshipChange: (v: number) => void;
  onMaxRoundsAssetsChange: (v: number) => void;
  onMaxRoundsFocusChange: (v: number) => void;
  maxRoundsStreamTasks: number;
  maxRoundsStreamMoney: number;
  maxRoundsStreamRelationship: number;
  maxRoundsStreamAssets: number;
  maxRoundsStreamFocus: number;
  onMaxRoundsStreamTasksChange: (v: number) => void;
  onMaxRoundsStreamMoneyChange: (v: number) => void;
  onMaxRoundsStreamRelationshipChange: (v: number) => void;
  onMaxRoundsStreamAssetsChange: (v: number) => void;
  onMaxRoundsStreamFocusChange: (v: number) => void;
  apiKeys: Partial<Record<AiKeyField, string>>;
  onApiKeyChange: (field: AiKeyField, value: string) => void;
  config: AiConfig | null;
  onSave: () => void;
  onClearApiKey: (field: AiKeyField) => void;
  saving: boolean;
  isAdmin: boolean;
}) {
  const model = agentTab === 'tasks' ? modelTasks : agentTab === 'money' ? modelMoney : agentTab === 'relationship' ? modelRelationship : agentTab === 'assets' ? modelAssets : modelFocus;
  const usesClaude = /^claude-/i.test(model.trim() || defaultModel.trim());
  const onModelChange = agentTab === 'tasks' ? onModelTasksChange : agentTab === 'money' ? onModelMoneyChange : agentTab === 'relationship' ? onModelRelationshipChange : agentTab === 'assets' ? onModelAssetsChange : onModelFocusChange;
  const temperature = agentTab === 'tasks' ? temperatureTasks : agentTab === 'money' ? temperatureMoney : agentTab === 'relationship' ? temperatureRelationship : agentTab === 'assets' ? temperatureAssets : temperatureFocus;
  const onTempChange = agentTab === 'tasks' ? onTempTasksChange : agentTab === 'money' ? onTempMoneyChange : agentTab === 'relationship' ? onTempRelationshipChange : agentTab === 'assets' ? onTempAssetsChange : onTempFocusChange;
  const maxRounds = agentTab === 'tasks' ? maxRoundsTasks : agentTab === 'money' ? maxRoundsMoney : agentTab === 'relationship' ? maxRoundsRelationship : agentTab === 'assets' ? maxRoundsAssets : maxRoundsFocus;
  const onMaxRoundsChange = agentTab === 'tasks' ? onMaxRoundsTasksChange : agentTab === 'money' ? onMaxRoundsMoneyChange : agentTab === 'relationship' ? onMaxRoundsRelationshipChange : agentTab === 'assets' ? onMaxRoundsAssetsChange : onMaxRoundsFocusChange;
  const maxRoundsStream = agentTab === 'tasks' ? maxRoundsStreamTasks : agentTab === 'money' ? maxRoundsStreamMoney : agentTab === 'relationship' ? maxRoundsStreamRelationship : agentTab === 'assets' ? maxRoundsStreamAssets : maxRoundsStreamFocus;
  const onMaxRoundsStreamChange = agentTab === 'tasks' ? onMaxRoundsStreamTasksChange : agentTab === 'money' ? onMaxRoundsStreamMoneyChange : agentTab === 'relationship' ? onMaxRoundsStreamRelationshipChange : agentTab === 'assets' ? onMaxRoundsStreamAssetsChange : onMaxRoundsStreamFocusChange;
  const meta = AGENTS_META[agentTab as AgentId];

  return (
    <div className="p-4 sm:p-5 lg:p-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <h2 className="text-[24px] font-bold tracking-tight">Configuration</h2>
          <p className="text-[14px] text-[var(--text-secondary)] mt-2">
            Global API settings and per-agent model tuning parameters.
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={onSave}
            disabled={saving}
            className="flex items-center justify-center gap-2 bg-[var(--primary)] text-white px-6 py-2.5 rounded-xl text-[13px] font-bold shadow-md shadow-[var(--primary)]/20 hover:opacity-90 transition-all disabled:opacity-50 shrink-0"
          >
            {saving ? <RefreshCw size={16} className="animate-spin" /> : <Save size={16} />}
            {saving ? 'Saving...' : 'Apply Configuration'}
          </button>
        )}
      </div>

      {!isAdmin && (
        <div className="mb-8 p-4 bg-red-500/10 border border-red-500/20 text-red-500 rounded-xl text-[14px] font-medium flex items-center gap-3">
          <KeyRound size={18} />
          Only workspace administrators can modify AI configurations.
        </div>
      )}

      <div className="mb-8">
        <h3 className="text-[13px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-4">AI Providers</h3>
        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6 space-y-5">
          <div className="grid md:grid-cols-2 gap-5">
            {(Object.keys(AI_KEY_FIELDS) as AiKeyField[]).map(field => (
              <AiKeyInput
                key={field}
                field={field}
                value={apiKeys[field] || ''}
                saved={Boolean(config?.[`${field}_set`])}
                hint={config?.[`${field}_hint`] || ''}
                fromEnv={Boolean(config?.[`${field}_env`])}
                editable={isAdmin}
                saving={saving}
                onChange={(value) => onApiKeyChange(field, value)}
                onClear={() => onClearApiKey(field)}
              />
            ))}
          </div>
          <div>
            <label htmlFor="ai-default-model" className="text-[14px] font-bold mb-2 block">Default model</label>
            <input
              id="ai-default-model"
              type="text"
              list="ai-model-ids"
              value={defaultModel}
              onChange={(e) => onDefaultModelChange(e.target.value)}
              disabled={!isAdmin}
              className="w-full sm:w-80 rounded-xl px-4 py-2.5 text-[14px] font-mono border border-[var(--border-color)] bg-[var(--background)] focus:outline-none focus:border-[var(--primary)] disabled:opacity-50"
            />
            <datalist id="ai-model-ids">
              {POPULAR_MODELS.map(m => <option key={m} value={m} />)}
            </datalist>
          </div>
        </div>
      </div>

      <div className="h-px bg-[var(--border-color)] w-full mb-8" />

      {/* Agent Specific */}
      <h3 className="text-[13px] font-bold uppercase tracking-wider text-[var(--text-tertiary)] mb-4">Agent Parameters</h3>
      <AgentSelector value={agentTab} onChange={onAgentTabChange} />

      <div className="grid lg:grid-cols-2 2xl:grid-cols-4 gap-5">
        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <label htmlFor="ai-agent-model" className="text-[14px] font-bold mb-2 block text-[var(--text-primary)]">Agent model</label>
            <p className="text-[12px] text-[var(--text-tertiary)] mb-4">
              Select the LLM powering {meta.name}.
            </p>
            <input
              type="text"
              id="ai-agent-model"
              value={model}
              placeholder={defaultModel}
              onChange={(e) => onModelChange(e.target.value)}
              disabled={!isAdmin}
              className="w-full rounded-xl px-4 py-2.5 text-[14px] font-mono border border-[var(--border-color)] bg-[var(--background)] focus:outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--primary)]/20 transition-all disabled:opacity-50 mb-3"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {['', ...POPULAR_MODELS].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onModelChange(m)}
                disabled={!isAdmin}
                className={`text-[12px] px-3 py-1.5 rounded-lg border font-mono transition-all ${
                  model === m 
                    ? 'bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm' 
                    : 'bg-[var(--background)] text-[var(--text-secondary)] border-[var(--border-color)] hover:border-[var(--text-tertiary)] disabled:opacity-50'
                }`}
              >
                {m || 'Use default'}
              </button>
            ))}
          </div>
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6">
          <div className="flex items-center justify-between mb-2">
            <label className="text-[14px] font-bold text-[var(--text-primary)]">Temperature</label>
            <span className="text-[14px] font-mono font-bold bg-[var(--background)] border border-[var(--border-color)] px-2.5 py-1 rounded-lg">
              {usesClaude ? 'Model default' : temperature.toFixed(2)}
            </span>
          </div>
          <p className="text-[12px] text-[var(--text-tertiary)] mb-6">
            {usesClaude ? 'Claude uses its own sampling settings.' : 'Controls randomness. 0 for strict logic, higher for creativity.'}
          </p>
          <input
            type="range"
            min={0} max={2} step={0.05}
            value={temperature}
            onChange={(e) => onTempChange(Number(e.target.value))}
            disabled={!isAdmin || usesClaude}
            className="w-full h-2 rounded-lg appearance-none cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--border-color)', accentColor: 'var(--primary)' }}
          />
          <div className="flex justify-between text-[11px] font-medium text-[var(--text-tertiary)] mt-3 uppercase tracking-wider">
            <span>Precise (0.0)</span>
            <span>Creative (2.0)</span>
          </div>
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6">
          <label className="text-[14px] font-bold mb-2 block text-[var(--text-primary)]">Task Depth Limit (Background)</label>
          <p className="text-[12px] text-[var(--text-tertiary)] mb-4">
            Maximum tool invocation rounds for automated tasks like execute_task.
          </p>
          <input
            type="number" min={1} max={30}
            value={maxRounds}
            onChange={(e) => onMaxRoundsChange(Math.max(1, Math.min(30, Number(e.target.value))))}
            disabled={!isAdmin}
            className="w-full rounded-xl px-4 py-2.5 text-[14px] border border-[var(--border-color)] bg-[var(--background)] focus:outline-none focus:border-[var(--primary)] transition-all disabled:opacity-50"
          />
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border-color)] rounded-2xl p-6">
          <label className="text-[14px] font-bold mb-2 block text-[var(--text-primary)]">Chat Depth Limit (Streaming)</label>
          <p className="text-[12px] text-[var(--text-tertiary)] mb-4">
            Maximum hidden tool loops during an active chat session.
          </p>
          <input
            type="number" min={1} max={20}
            value={maxRoundsStream}
            onChange={(e) => onMaxRoundsStreamChange(Math.max(1, Math.min(20, Number(e.target.value))))}
            disabled={!isAdmin}
            className="w-full rounded-xl px-4 py-2.5 text-[14px] border border-[var(--border-color)] bg-[var(--background)] focus:outline-none focus:border-[var(--primary)] transition-all disabled:opacity-50"
          />
        </div>
      </div>
    </div>
  );
}
