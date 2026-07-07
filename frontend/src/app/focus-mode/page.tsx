'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import AuthGuard from '@/components/AuthGuard';
import { api } from '@/lib/api';
import type { FocusDailyTask, FocusGoal, FocusGoalType, FocusPlan, FocusPriority, FocusStats, FocusTaskDraft } from '@/types';
import {
  ArrowRight,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Flag,
  Gem,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Rocket,
  Sparkles,
  Star,
  Target,
  Trash2,
  Trophy,
  Send,
  Zap,
} from 'lucide-react';

const COLORS = ['#007aff', '#30d158', '#ff9500', '#ff2d55', '#af52de', '#5ac8fa', '#ffd60a', '#00c7be'];
const PLAN_ICONS = { target: Target, rocket: Rocket, brain: Brain, flame: Flame, star: Star, trophy: Trophy, gem: Gem, zap: Zap };
const PRIORITY_COLOR: Record<FocusPriority, string> = { high: '#ff3b30', normal: '#007aff', low: '#8e8e93' };

function todayIso() {
  return dateToLocalIso(new Date());
}

function dateToLocalIso(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function shiftDate(date: string, delta: number) {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return dateToLocalIso(d);
}

function formatDateLabel(date: string) {
  const d = new Date(`${date}T00:00:00`);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function IconForPlan({ icon, size = 16 }: { icon: string; size?: number }) {
  const Icon = PLAN_ICONS[(icon as keyof typeof PLAN_ICONS) || 'target'] ?? Target;
  return <Icon size={size} />;
}

export default function FocusModePage() {
  return (
    <AuthGuard>
      <FocusModeContent />
    </AuthGuard>
  );
}

function FocusModeContent() {
  const [plans, setPlans] = useState<FocusPlan[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [goals, setGoals] = useState<FocusGoal[]>([]);
  const [tasks, setTasks] = useState<FocusDailyTask[]>([]);
  const [stats, setStats] = useState<FocusStats | null>(null);
  const [date, setDate] = useState(todayIso());
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [newPlanName, setNewPlanName] = useState('');
  const [newGoal, setNewGoal] = useState<Record<FocusGoalType, string>>({ short: '', long: '' });
  const [newTask, setNewTask] = useState('');
  const [drafts, setDrafts] = useState<Array<FocusTaskDraft & { selected: boolean }>>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [focusChatMessages, setFocusChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [focusChatInput, setFocusChatInput] = useState('');
  const [focusChatLoading, setFocusChatLoading] = useState(false);
  const [error, setError] = useState('');
  const [confettiKey, setConfettiKey] = useState(0);
  const detailRequestRef = useRef(0);

  const selectedPlan = useMemo(() => plans.find(p => p.id === selectedId) ?? null, [plans, selectedId]);
  const selectedPlanId = selectedPlan?.id ?? null;
  const shortGoals = useMemo(() => goals.filter(g => g.goal_type === 'short' && g.status !== 'archived'), [goals]);
  const longGoals = useMemo(() => goals.filter(g => g.goal_type === 'long' && g.status !== 'archived'), [goals]);
  const completedTasks = tasks.filter(t => t.is_completed).length;
  const progress = tasks.length ? Math.round((completedTasks / tasks.length) * 100) : 0;
  const selectedDraftCount = drafts.filter(d => d.selected).length;

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { plans: list } = await api.focusMode.listPlans();
      setPlans(list);
      setSelectedId(prev => prev && list.some(p => p.id === prev) ? prev : list[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.focusMode.stats());
    } catch {
      /* non-critical */
    }
  }, []);

  const loadDetail = useCallback(async (planId: string, day: string) => {
    const requestId = ++detailRequestRef.current;
    setDetailLoading(true);
    setError('');
    try {
      await api.focusMode.rollover(planId, day);
      const [goalRes, taskRes] = await Promise.all([
        api.focusMode.listGoals(planId),
        api.focusMode.listTasks(planId, day),
      ]);
      if (requestId !== detailRequestRef.current) return;
      setGoals(goalRes.goals);
      setTasks(taskRes.tasks);
    } catch (err) {
      if (requestId !== detailRequestRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load focus data');
    } finally {
      if (requestId === detailRequestRef.current) setDetailLoading(false);
    }
  }, []);

  useEffect(() => { loadPlans(); loadStats(); }, [loadPlans, loadStats]);

  useEffect(() => {
    if (!selectedPlanId) {
      detailRequestRef.current += 1;
      setGoals([]);
      setTasks([]);
      setDetailLoading(false);
      return;
    }
    loadDetail(selectedPlanId, date);
  }, [selectedPlanId, date, loadDetail]);

  async function createPlan(nameOverride?: string) {
    const planName = (nameOverride ?? newPlanName).trim();
    if (!planName) return;
    setSavingPlan(true);
    try {
      const created = await api.focusMode.createPlan({ name: planName, color: COLORS[plans.length % COLORS.length], icon: 'target' });
      setPlans(prev => [...prev, created]);
      setSelectedId(created.id);
      setNewPlanName('');
    } finally {
      setSavingPlan(false);
    }
  }

  async function updatePlan(patch: Partial<Pick<FocusPlan, 'name' | 'color' | 'icon'>>) {
    if (!selectedPlan) return;
    const updated = await api.focusMode.updatePlan(selectedPlan.id, patch);
    setPlans(prev => prev.map(p => p.id === updated.id ? updated : p));
  }

  async function deleteSelectedPlan() {
    if (!selectedPlan) return;
    if (!confirm(`Delete plan "${selectedPlan.name}"?`)) return;
    await api.focusMode.deletePlan(selectedPlan.id);
    setPlans(prev => {
      const next = prev.filter(p => p.id !== selectedPlan.id);
      setSelectedId(next[0]?.id ?? null);
      return next;
    });
  }

  async function createGoal(type: FocusGoalType) {
    if (!selectedPlan || !newGoal[type].trim()) return;
    const created = await api.focusMode.createGoal(selectedPlan.id, { title: newGoal[type].trim(), goal_type: type });
    setGoals(prev => [...prev, created]);
    setNewGoal(prev => ({ ...prev, [type]: '' }));
  }

  async function updateGoal(goal: FocusGoal, patch: Partial<FocusGoal>) {
    const updated = await api.focusMode.updateGoal(goal.id, patch);
    setGoals(prev => prev.map(g => g.id === updated.id ? updated : g));
  }

  async function deleteGoal(goalId: string) {
    await api.focusMode.deleteGoal(goalId);
    setGoals(prev => prev.filter(g => g.id !== goalId));
  }

  async function createTask() {
    if (!selectedPlan || !newTask.trim()) return;
    const created = await api.focusMode.createTask(selectedPlan.id, { task_date: date, title: newTask.trim(), priority: 'normal' });
    setTasks(prev => [...prev, created]);
    setNewTask('');
  }

  async function toggleTask(task: FocusDailyTask) {
    const next = task.is_completed ? 0 : 1;
    const updated = await api.focusMode.updateTask(task.id, { is_completed: next });
    setTasks(prev => prev.map(t => t.id === updated.id ? updated : t));
    if (next) {
      setConfettiKey(k => k + 1);
      loadStats();
    }
  }

  async function updateTask(task: FocusDailyTask, patch: Partial<FocusDailyTask>) {
    const updated = await api.focusMode.updateTask(task.id, patch);
    setTasks(prev => prev.map(t => t.id === updated.id ? updated : t));
  }

  async function deleteTask(taskId: string) {
    await api.focusMode.deleteTask(taskId);
    setTasks(prev => prev.filter(t => t.id !== taskId));
  }

  async function generateDrafts() {
    if (!selectedPlan) return;
    setAiLoading(true);
    setError('');
    try {
      const res = await api.focusMode.generateDailyTasks(selectedPlan.id, date);
      setDrafts(res.drafts.map(d => ({ ...d, selected: true })));
      if (res.drafts.length === 0) setError('AI did not return new task drafts for this day.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate task drafts');
    } finally {
      setAiLoading(false);
    }
  }

  async function acceptDrafts() {
    if (!selectedPlan) return;
    const selected = drafts.filter(d => d.selected).map(d => ({ title: d.title, notes: d.notes, priority: d.priority }));
    if (selected.length === 0) return;
    const res = await api.focusMode.createTasksBulk(selectedPlan.id, date, selected);
    setTasks(prev => [...prev, ...res.tasks]);
    setDrafts([]);
  }

  async function sendFocusChat() {
    const text = focusChatInput.trim();
    if (!text || focusChatLoading) return;
    const nextMessages = [...focusChatMessages, { role: 'user' as const, content: text }];
    setFocusChatMessages([...nextMessages, { role: 'assistant', content: '' }]);
    setFocusChatInput('');
    setFocusChatLoading(true);
    setError('');
    try {
      const res = await api.ai.chat({
        messages: nextMessages.slice(-8),
        context: {
          assistant_mode: 'focus',
          focus_selected_plan_id: selectedPlanId,
          focus_selected_date: date,
        },
      });
      const reply = res.reply || 'Done.';
      setFocusChatMessages(prev => {
        const copy = [...prev];
        const idx = copy.findIndex((m, i) => m.role === 'assistant' && !m.content && i === copy.length - 1);
        if (idx >= 0) copy[idx] = { role: 'assistant', content: reply };
        return copy;
      });
      const [{ plans: latestPlans }, latestStats] = await Promise.all([
        api.focusMode.listPlans(),
        api.focusMode.stats(),
      ]);
      setPlans(latestPlans);
      setStats(latestStats);
      const nextPlanId = selectedPlanId && latestPlans.some(p => p.id === selectedPlanId)
        ? selectedPlanId
        : latestPlans[0]?.id ?? null;
      setSelectedId(nextPlanId);
      if (nextPlanId) await loadDetail(nextPlanId, date);
      else {
        setGoals([]);
        setTasks([]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Focus Agent failed';
      setError(msg);
      setFocusChatMessages(prev => {
        const copy = [...prev];
        const idx = copy.findIndex((m, i) => m.role === 'assistant' && !m.content && i === copy.length - 1);
        if (idx >= 0) copy[idx] = { role: 'assistant', content: msg };
        return copy;
      });
    } finally {
      setFocusChatLoading(false);
    }
  }

  return (
    <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text-primary)' }}>
      {confettiKey > 0 && <ConfettiBurst key={confettiKey} />}

      <div className="flex flex-col lg:flex-row h-screen overflow-hidden">
        <aside className="lg:w-[280px] shrink-0 border-r border-[var(--border-color)] flex flex-col" style={{ background: 'var(--sidebar-bg)' }}>
          <div className="px-4 py-4 border-b border-[var(--border-color)] flex items-center gap-2">
            <Target size={18} style={{ color: 'var(--primary)' }} />
            <h1 className="text-[15px] font-bold flex-1">Focus Mode</h1>
          </div>

          <div className="p-3 border-b border-[var(--border-color)]">
            <div className="flex gap-2">
              <input
                value={newPlanName}
                onChange={e => setNewPlanName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') createPlan(); }}
                placeholder="New plan..."
                className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-transparent text-[13px] outline-none"
              />
              <button onClick={() => createPlan()} disabled={savingPlan || !newPlanName.trim()} className="w-10 rounded-xl flex items-center justify-center disabled:opacity-50" style={{ background: 'var(--primary)', color: '#fff' }}>
                {savingPlan ? <Loader2 size={15} className="animate-spin" /> : <Plus size={16} />}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {loading ? (
              <div className="py-10 flex justify-center"><Loader2 className="animate-spin" size={22} /></div>
            ) : plans.length === 0 ? (
              <div className="text-center px-4 py-10">
                <Target size={34} className="mx-auto mb-3 opacity-30" />
                <p className="text-[13px]" style={{ color: 'var(--text-tertiary)' }}>Create first plan</p>
              </div>
            ) : plans.map(plan => (
              <button
                key={plan.id}
                onClick={() => setSelectedId(plan.id)}
                className="w-full text-left px-3 py-3 rounded-xl transition-colors"
                style={{ background: selectedId === plan.id ? 'var(--primary-light)' : 'transparent' }}
              >
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: `${plan.color}22`, color: plan.color }}>
                    <IconForPlan icon={plan.icon} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold truncate" style={{ color: selectedId === plan.id ? 'var(--primary)' : 'var(--text-primary)' }}>{plan.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
                      {goals.length && selectedId === plan.id ? `${goals.length} goals` : 'Personal plan'}
                    </div>
                  </div>
                  {selectedId === plan.id && <ChevronRight size={14} style={{ color: 'var(--primary)' }} />}
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="flex-1 min-w-0 flex flex-col lg:flex-row overflow-hidden">
          <section className="flex-1 min-w-0 overflow-y-auto p-4 lg:p-6">
            {!selectedPlan ? (
              <EmptyState onCreate={() => createPlan('Plan 1')} />
            ) : (
              <div className="max-w-4xl mx-auto space-y-5">
                <div className="flex flex-col xl:flex-row xl:items-center gap-4 justify-between">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ background: `${selectedPlan.color}22`, color: selectedPlan.color }}>
                      <IconForPlan icon={selectedPlan.icon} size={22} />
                    </div>
                    <div className="min-w-0">
                      <input
                        value={selectedPlan.name}
                        onChange={e => setPlans(prev => prev.map(p => p.id === selectedPlan.id ? { ...p, name: e.target.value } : p))}
                        onBlur={e => updatePlan({ name: e.target.value || 'Untitled plan' })}
                        className="text-[24px] font-bold bg-transparent outline-none w-full"
                      />
                      <div className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                        {goals.filter(g => g.status === 'completed').length}/{goals.length} goals completed
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {COLORS.map(color => (
                      <button key={color} onClick={() => updatePlan({ color })} className="w-7 h-7 rounded-full border" style={{ background: color, borderColor: selectedPlan.color === color ? 'var(--text-primary)' : 'transparent' }} title="Plan color" />
                    ))}
                    <div className="w-px h-7 bg-[var(--border-color)]" />
                    {Object.keys(PLAN_ICONS).map(icon => (
                      <button key={icon} onClick={() => updatePlan({ icon })} className="w-8 h-8 rounded-lg flex items-center justify-center border" style={{ borderColor: selectedPlan.icon === icon ? selectedPlan.color : 'var(--border-color)', color: selectedPlan.icon === icon ? selectedPlan.color : 'var(--text-tertiary)' }} title={icon}>
                        <IconForPlan icon={icon} />
                      </button>
                    ))}
                    <button onClick={deleteSelectedPlan} className="w-8 h-8 rounded-lg flex items-center justify-center border border-red-500/20 text-red-500" title="Delete plan">
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--sidebar-hover)' }}>
                  <div className="h-full transition-all" style={{ width: `${Math.round((goals.filter(g => g.status === 'completed').length / Math.max(goals.length, 1)) * 100)}%`, background: selectedPlan.color }} />
                </div>

                <div className="grid xl:grid-cols-2 gap-4">
                  <GoalSection title="Short-term goals" type="short" color={selectedPlan.color} goals={shortGoals} value={newGoal.short} setValue={v => setNewGoal(p => ({ ...p, short: v }))} onCreate={() => createGoal('short')} onUpdate={updateGoal} onDelete={deleteGoal} />
                  <GoalSection title="Long-term goals" type="long" color={selectedPlan.color} goals={longGoals} value={newGoal.long} setValue={v => setNewGoal(p => ({ ...p, long: v }))} onCreate={() => createGoal('long')} onUpdate={updateGoal} onDelete={deleteGoal} />
                </div>
              </div>
            )}
          </section>

          <aside className="lg:w-[420px] shrink-0 border-l border-[var(--border-color)] overflow-y-auto" style={{ background: 'var(--sidebar-bg)' }}>
            <div className="sticky top-0 z-10 border-b border-[var(--border-color)] px-4 py-4" style={{ background: 'var(--sidebar-bg)' }}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <div className="text-[12px] font-semibold" style={{ color: 'var(--text-tertiary)' }}>Today plan</div>
                  <div className="text-[18px] font-bold">{formatDateLabel(date)}</div>
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => setDate(shiftDate(date, -1))} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--sidebar-hover)]"><ChevronLeft size={16} /></button>
                  <input type="date" value={date} onChange={e => setDate(e.target.value)} className="px-2 py-1.5 rounded-lg border border-[var(--border-color)] bg-transparent text-[12px]" />
                  <button onClick={() => setDate(shiftDate(date, 1))} className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--sidebar-hover)]"><ChevronRight size={16} /></button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <StatBox icon={<Zap size={15} />} label="XP" value={stats?.total_xp ?? 0} color="#ffd60a" />
                <StatBox icon={<Trophy size={15} />} label="Level" value={stats?.level ?? 1} color="#af52de" />
                <StatBox icon={<Flame size={15} />} label="Streak" value={stats?.streak_count ?? 0} color="#ff9500" />
              </div>
            </div>

            <div className="p-4 space-y-4">
              {error && (
                <div className="px-3 py-2 rounded-xl text-[12px] border border-red-500/20 text-red-500 bg-red-500/10">{error}</div>
              )}

              <section className="rounded-2xl border border-[var(--border-color)] p-3 space-y-3" style={{ background: 'var(--card-bg)' }}>
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-[14px] font-bold flex items-center gap-2"><Sparkles size={15} /> AI Gen</h2>
                    <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>Draft tasks from the selected plan goals.</p>
                  </div>
                  <button onClick={generateDrafts} disabled={!selectedPlan || aiLoading} className="px-3 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 disabled:opacity-50" style={{ background: 'var(--primary)', color: '#fff' }}>
                    {aiLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Generate
                  </button>
                </div>
                {drafts.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      <span>{selectedDraftCount}/{drafts.length} selected</span>
                      <button onClick={() => setDrafts(prev => prev.map(d => ({ ...d, selected: selectedDraftCount !== drafts.length })))} className="font-semibold" style={{ color: 'var(--primary)' }}>
                        {selectedDraftCount === drafts.length ? 'Clear all' : 'Select all'}
                      </button>
                    </div>
                    <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                      {drafts.map((draft, i) => (
                        <label key={`${draft.title}-${i}`} className="flex gap-2 rounded-xl border border-[var(--border-color)] p-3 text-[13px]" style={{ background: 'var(--sidebar-bg)' }}>
                          <input type="checkbox" checked={draft.selected} onChange={e => setDrafts(prev => prev.map((d, idx) => idx === i ? { ...d, selected: e.target.checked } : d))} />
                          <span className="flex-1 min-w-0">
                            <span className="font-semibold">{draft.title}</span>
                            {draft.notes && <span className="block text-[12px] mt-1" style={{ color: 'var(--text-tertiary)' }}>{draft.notes}</span>}
                          </span>
                        </label>
                      ))}
                    </div>
                    <button onClick={acceptDrafts} disabled={selectedDraftCount === 0} className="w-full px-3 py-2 rounded-xl text-[13px] font-semibold disabled:opacity-50" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
                      Accept {selectedDraftCount || ''} selected
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-[var(--border-color)] px-3 py-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                    Generate a small set of tasks, then accept only the ones you want on today&apos;s checklist.
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-[var(--border-color)] p-3 space-y-3" style={{ background: 'var(--card-bg)' }}>
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-[14px] font-bold flex items-center gap-2"><MessageSquare size={15} /> Focus Agent</h2>
                    <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-tertiary)' }}>Chat to create plans, goals, tasks, rollover, or update progress.</p>
                  </div>
                  {focusChatLoading && <Loader2 size={15} className="animate-spin" style={{ color: 'var(--primary)' }} />}
                </div>
                <div className="max-h-[230px] overflow-y-auto space-y-2 pr-1">
                  {focusChatMessages.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--border-color)] px-3 py-3 text-[12px]" style={{ color: 'var(--text-tertiary)' }}>
                      Try: Create a 90-day health plan and add 5 tasks for today.
                    </div>
                  ) : focusChatMessages.map((message, idx) => (
                    <div
                      key={`${message.role}-${idx}`}
                      className={`rounded-xl px-3 py-2 text-[12px] leading-relaxed ${message.role === 'user' ? 'ml-8' : 'mr-8'}`}
                      style={{
                        background: message.role === 'user' ? 'var(--primary-light)' : 'var(--sidebar-bg)',
                        color: message.role === 'user' ? 'var(--primary)' : 'var(--text-secondary)',
                        border: '1px solid var(--border-color)',
                      }}
                    >
                      {message.content || 'Working...'}
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={focusChatInput}
                    onChange={e => setFocusChatInput(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') sendFocusChat(); }}
                    disabled={focusChatLoading}
                    placeholder="Ask Focus Agent..."
                    className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-transparent text-[13px] outline-none disabled:opacity-50"
                  />
                  <button onClick={sendFocusChat} disabled={focusChatLoading || !focusChatInput.trim()} className="w-10 rounded-xl flex items-center justify-center disabled:opacity-50" style={{ background: 'var(--primary)', color: '#fff' }}>
                    {focusChatLoading ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  </button>
                </div>
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-bold flex items-center gap-2"><Check size={15} /> Daily checklist</h2>
                  <span className="text-[12px] font-semibold" style={{ color: progress === 100 && tasks.length ? '#30d158' : 'var(--text-secondary)' }}>{completedTasks}/{tasks.length} done</span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--sidebar-hover)' }}>
                  <div className="h-full transition-all" style={{ width: `${progress}%`, background: progress === 100 ? '#30d158' : 'var(--primary)' }} />
                </div>

                <div className="flex gap-2">
                  <input value={newTask} onChange={e => setNewTask(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') createTask(); }} disabled={!selectedPlan} placeholder="Add daily task..." className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-transparent text-[13px] outline-none disabled:opacity-50" />
                  <button onClick={createTask} disabled={!selectedPlan || !newTask.trim()} className="w-10 rounded-xl flex items-center justify-center disabled:opacity-50" style={{ background: 'var(--primary)', color: '#fff' }}><Plus size={16} /></button>
                </div>

                {detailLoading ? (
                  <div className="py-8 flex justify-center"><Loader2 className="animate-spin" size={22} /></div>
                ) : tasks.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-color)] p-6 text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
                    Add tasks manually or generate suggestions above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {tasks.map(task => (
                      <TaskRow key={`${task.id}-${task.updated_at}`} task={task} onToggle={() => toggleTask(task)} onUpdate={patch => updateTask(task, patch)} onDelete={() => deleteTask(task.id)} />
                    ))}
                  </div>
                )}
              </section>
            </div>
          </aside>
        </main>
      </div>
    </div>
  );
}

function GoalSection({ title, type, color, goals, value, setValue, onCreate, onUpdate, onDelete }: {
  title: string;
  type: FocusGoalType;
  color: string;
  goals: FocusGoal[];
  value: string;
  setValue: (v: string) => void;
  onCreate: () => void;
  onUpdate: (goal: FocusGoal, patch: Partial<FocusGoal>) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
}) {
  return (
    <section className="rounded-2xl border border-[var(--border-color)] overflow-hidden" style={{ background: 'var(--card-bg)' }}>
      <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between">
        <h2 className="text-[14px] font-bold flex items-center gap-2">
          <span className="w-2 h-2 rounded-full" style={{ background: color }} /> {title}
        </h2>
        <span className="text-[11px] font-semibold" style={{ color: 'var(--text-tertiary)' }}>{goals.length}</span>
      </div>
      <div className="p-3 space-y-2">
        <div className="flex gap-2">
          <input value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') onCreate(); }} placeholder={`Add ${type}-term goal...`} className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-transparent text-[13px] outline-none" />
          <button onClick={onCreate} disabled={!value.trim()} className="w-10 rounded-xl flex items-center justify-center disabled:opacity-50" style={{ background: color, color: '#fff' }}><Plus size={16} /></button>
        </div>
        {goals.length === 0 ? (
          <div className="py-8 text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>No goals yet</div>
        ) : goals.map(goal => (
          <GoalRow
            key={`${goal.id}-${goal.updated_at}`}
            goal={goal}
            onUpdate={onUpdate}
            onDelete={onDelete}
          />
        ))}
      </div>
    </section>
  );
}

function GoalRow({ goal, onUpdate, onDelete }: {
  goal: FocusGoal;
  onUpdate: (goal: FocusGoal, patch: Partial<FocusGoal>) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
}) {
  const [titleDraft, setTitleDraft] = useState(goal.title);
  const [descriptionDraft, setDescriptionDraft] = useState(goal.description || '');

  async function saveText() {
    const nextTitle = titleDraft.trim() || goal.title;
    const nextDescription = descriptionDraft;
    if (nextTitle !== goal.title || nextDescription !== (goal.description || '')) {
      await onUpdate(goal, { title: nextTitle, description: nextDescription });
    }
    if (!titleDraft.trim()) setTitleDraft(goal.title);
    else setTitleDraft(nextTitle);
  }

  return (
    <div className="rounded-xl border border-[var(--border-color)] p-3 group" style={{ background: 'var(--sidebar-hover)' }}>
      <div className="flex items-start gap-2">
        <button onClick={() => onUpdate(goal, { status: goal.status === 'completed' ? 'active' : 'completed' })} className="mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0" style={{ borderColor: goal.status === 'completed' ? '#30d158' : 'var(--border-color)', background: goal.status === 'completed' ? '#30d158' : 'transparent' }}>
          {goal.status === 'completed' && <Check size={12} color="#fff" strokeWidth={3} />}
        </button>
        <div className="flex-1 min-w-0">
          <input
            value={titleDraft}
            onChange={e => setTitleDraft(e.target.value)}
            onBlur={saveText}
            onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }}
            className="w-full bg-transparent outline-none text-[14px] font-semibold"
            style={{ color: goal.status === 'completed' ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: goal.status === 'completed' ? 'line-through' : 'none' }}
          />
          <textarea
            value={descriptionDraft}
            onChange={e => setDescriptionDraft(e.target.value)}
            onBlur={saveText}
            rows={1}
            placeholder="Notes..."
            className="mt-1 w-full resize-none bg-transparent outline-none text-[12px]"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
        <button onClick={() => onDelete(goal.id)} className="opacity-0 group-hover:opacity-100 transition-opacity text-red-500"><Trash2 size={14} /></button>
      </div>
    </div>
  );
}

function TaskRow({ task, onToggle, onUpdate, onDelete }: {
  task: FocusDailyTask;
  onToggle: () => void;
  onUpdate: (patch: Partial<FocusDailyTask>) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);

  async function saveTitle() {
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      setTitleDraft(task.title);
      return;
    }
    if (nextTitle !== task.title) await onUpdate({ title: nextTitle });
    setTitleDraft(nextTitle);
  }

  return (
    <div className="rounded-xl border border-[var(--border-color)] p-3" style={{ background: 'var(--card-bg)' }}>
      <div className="flex items-start gap-2">
        <button onClick={onToggle} className="mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0" style={{ borderColor: task.is_completed ? '#30d158' : PRIORITY_COLOR[task.priority], background: task.is_completed ? '#30d158' : 'transparent' }}>
          {task.is_completed ? <Check size={12} color="#fff" strokeWidth={3} /> : null}
        </button>
        <div className="flex-1 min-w-0">
          <input
            value={titleDraft}
            onChange={e => setTitleDraft(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }}
            className="w-full bg-transparent outline-none text-[13px] font-semibold"
            style={{ color: task.is_completed ? 'var(--text-tertiary)' : 'var(--text-primary)', textDecoration: task.is_completed ? 'line-through' : 'none' }}
          />
          {task.notes && <p className="text-[12px] mt-1" style={{ color: 'var(--text-tertiary)' }}>{task.notes}</p>}
          <div className="flex items-center gap-2 mt-2 text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
            <span className="flex items-center gap-1"><Flag size={10} style={{ color: PRIORITY_COLOR[task.priority] }} />{task.priority}</span>
            {task.source === 'ai' && <span className="flex items-center gap-1"><Sparkles size={10} />AI</span>}
            {task.rolled_from_task_id && <span className="flex items-center gap-1"><ArrowRight size={10} />Rolled</span>}
          </div>
        </div>
        <button onClick={() => setOpen(o => !o)} className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--sidebar-hover)]"><MoreHorizontal size={14} /></button>
      </div>
      {open && (
        <div className="mt-3 pt-3 border-t border-[var(--border-color)] flex items-center gap-2">
          {(['high', 'normal', 'low'] as FocusPriority[]).map(p => (
            <button key={p} onClick={() => onUpdate({ priority: p })} className="px-2 py-1 rounded-lg text-[11px] font-semibold border" style={{ color: task.priority === p ? PRIORITY_COLOR[p] : 'var(--text-tertiary)', borderColor: task.priority === p ? PRIORITY_COLOR[p] : 'var(--border-color)' }}>{p}</button>
          ))}
          <button onClick={onDelete} className="ml-auto px-2 py-1 rounded-lg text-[11px] font-semibold text-red-500 border border-red-500/20"><Trash2 size={12} className="inline mr-1" />Delete</button>
        </div>
      )}
    </div>
  );
}

function StatBox({ icon, label, value, color }: { icon: ReactNode; label: string; value: number; color: string }) {
  return (
    <div className="rounded-xl border border-[var(--border-color)] px-3 py-2" style={{ background: 'var(--card-bg)' }}>
      <div className="flex items-center gap-1.5 text-[11px]" style={{ color }}>{icon}{label}</div>
      <div className="text-[18px] font-bold mt-0.5">{value}</div>
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="h-full flex items-center justify-center">
      <div className="text-center">
        <Target size={46} className="mx-auto mb-4 opacity-30" />
        <h2 className="text-[20px] font-bold mb-2">Focus Mode</h2>
        <p className="text-[14px] mb-5" style={{ color: 'var(--text-secondary)' }}>Create a plan to start tracking goals and daily execution.</p>
        <button onClick={onCreate} className="px-4 py-2 rounded-xl font-semibold" style={{ background: 'var(--primary)', color: '#fff' }}>Create first plan</button>
      </div>
    </div>
  );
}

function ConfettiBurst() {
  const particles = Array.from({ length: 28 }).map((_, i) => {
    const wave = Math.sin(i * 12.9898) * 43758.5453;
    const frac = wave - Math.floor(wave);
    const wave2 = Math.sin(i * 78.233) * 24634.6345;
    const frac2 = wave2 - Math.floor(wave2);
    return {
      left: `${45 + frac * 10}%`,
      top: `${35 + frac2 * 10}%`,
      x: `${(frac - 0.5) * 520}px`,
      y: `${160 + frac2 * 260}px`,
      delay: `${(frac2 * 0.12).toFixed(3)}s`,
    };
  });
  return (
    <div className="fixed inset-0 pointer-events-none z-[9999] overflow-hidden">
      {particles.map((particle, i) => (
        <span
          key={i}
          className="absolute w-2 h-3 rounded-sm animate-focus-confetti"
          style={{
            left: particle.left,
            top: particle.top,
            background: COLORS[i % COLORS.length],
            transform: `rotate(${i * 17}deg)`,
            '--x': particle.x,
            '--y': particle.y,
            animationDelay: particle.delay,
          } as CSSProperties}
        />
      ))}
      <style jsx>{`
        @keyframes focus-confetti {
          0% { opacity: 1; transform: translate(0, 0) rotate(0deg) scale(1); }
          100% { opacity: 0; transform: translate(var(--x), var(--y)) rotate(720deg) scale(0.6); }
        }
        .animate-focus-confetti {
          animation: focus-confetti 900ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>
    </div>
  );
}
