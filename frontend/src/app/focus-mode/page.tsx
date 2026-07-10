'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import AuthGuard from '@/components/AuthGuard';
import { api } from '@/lib/api';
import type { FocusDailyTask, FocusGoal, FocusGoalType, FocusPlan, FocusPriority, FocusStats, FocusTaskDraft } from '@/types';
import {
  ArrowRight,
  Brain,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Flame,
  Flag,
  Gem,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Rocket,
  Settings2,
  Sparkles,
  Star,
  Target,
  Trash2,
  Trophy,
  WandSparkles,
  X,
  Zap,
} from 'lucide-react';
import styles from './focus-mode.module.css';

const COLORS = ['#0b57d0', '#188038', '#e37400', '#d93025', '#9334e6', '#007b83', '#c5221f', '#5f6368'];
const PLAN_ICONS = { target: Target, rocket: Rocket, brain: Brain, flame: Flame, star: Star, trophy: Trophy, gem: Gem, zap: Zap };
const PRIORITY_COLOR: Record<FocusPriority, string> = { high: '#d93025', normal: '#0b57d0', low: '#5f6368' };
const PRIORITY_LABEL: Record<FocusPriority, string> = { high: 'High', normal: 'Normal', low: 'Low' };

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
  const next = new Date(`${date}T00:00:00`);
  next.setDate(next.getDate() + delta);
  return dateToLocalIso(next);
}

function formatDateLabel(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

function IconForPlan({ icon, size = 18 }: { icon: string; size?: number }) {
  const Icon = PLAN_ICONS[(icon as keyof typeof PLAN_ICONS) || 'target'] ?? Target;
  return <Icon size={size} aria-hidden="true" />;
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
  const [showPlanComposer, setShowPlanComposer] = useState(false);
  const [newPlanName, setNewPlanName] = useState('');
  const [newGoal, setNewGoal] = useState<Record<FocusGoalType, string>>({ short: '', long: '' });
  const [newTask, setNewTask] = useState('');
  const [drafts, setDrafts] = useState<Array<FocusTaskDraft & { selected: boolean }>>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [showAi, setShowAi] = useState(false);
  const [error, setError] = useState('');
  const [confettiKey, setConfettiKey] = useState(0);
  const detailRequestRef = useRef(0);
  const planInputRef = useRef<HTMLInputElement>(null);
  const mobilePlanInputRef = useRef<HTMLInputElement>(null);
  const taskInputRef = useRef<HTMLInputElement>(null);

  const selectedPlan = useMemo(() => plans.find(plan => plan.id === selectedId) ?? null, [plans, selectedId]);
  const selectedPlanId = selectedPlan?.id ?? null;
  const visibleGoals = useMemo(() => goals.filter(goal => goal.status !== 'archived'), [goals]);
  const shortGoals = useMemo(() => visibleGoals.filter(goal => goal.goal_type === 'short'), [visibleGoals]);
  const longGoals = useMemo(() => visibleGoals.filter(goal => goal.goal_type === 'long'), [visibleGoals]);
  const sortedTasks = useMemo(() => [...tasks].sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || a.sort_order - b.sort_order), [tasks]);
  const completedTasks = tasks.filter(task => task.is_completed).length;
  const progress = tasks.length ? Math.round((completedTasks / tasks.length) * 100) : 0;
  const completedGoals = visibleGoals.filter(goal => goal.status === 'completed').length;
  const goalProgress = visibleGoals.length ? Math.round((completedGoals / visibleGoals.length) * 100) : 0;
  const nextTask = sortedTasks.find(task => !task.is_completed);
  const selectedDraftCount = drafts.filter(draft => draft.selected).length;
  const isToday = date === todayIso();

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { plans: list } = await api.focusMode.listPlans();
      setPlans(list);
      setSelectedId(previous => previous && list.some(plan => plan.id === previous) ? previous : list[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your plans.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.focusMode.stats());
    } catch {
      // Stats are supplementary; the focus workflow remains available.
    }
  }, []);

  const loadDetail = useCallback(async (planId: string, day: string) => {
    const requestId = ++detailRequestRef.current;
    setDetailLoading(true);
    setError('');
    try {
      await api.focusMode.rollover(planId, day);
      const [goalResult, taskResult] = await Promise.all([
        api.focusMode.listGoals(planId),
        api.focusMode.listTasks(planId, day),
      ]);
      if (requestId !== detailRequestRef.current) return;
      setGoals(goalResult.goals);
      setTasks(taskResult.tasks);
    } catch (err) {
      if (requestId !== detailRequestRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load focus data.');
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
    setDrafts([]);
    setShowAi(false);
    loadDetail(selectedPlanId, date);
  }, [selectedPlanId, date, loadDetail]);

  useEffect(() => {
    if (!showPlanComposer) return;
    if (window.matchMedia('(max-width: 760px)').matches) mobilePlanInputRef.current?.focus();
    else planInputRef.current?.focus();
  }, [showPlanComposer]);

  async function createPlan(nameOverride?: string) {
    const planName = (nameOverride ?? newPlanName).trim();
    if (!planName) return;
    setSavingPlan(true);
    setError('');
    try {
      const created = await api.focusMode.createPlan({
        name: planName,
        color: COLORS[plans.length % COLORS.length],
        icon: 'target',
      });
      setPlans(previous => [...previous, created]);
      setSelectedId(created.id);
      setNewPlanName('');
      setShowPlanComposer(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the plan.');
    } finally {
      setSavingPlan(false);
    }
  }

  async function updatePlan(patch: Partial<Pick<FocusPlan, 'name' | 'color' | 'icon'>>) {
    if (!selectedPlan) return;
    try {
      const updated = await api.focusMode.updatePlan(selectedPlan.id, patch);
      setPlans(previous => previous.map(plan => plan.id === updated.id ? updated : plan));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the plan.');
      loadPlans();
    }
  }

  async function deleteSelectedPlan() {
    if (!selectedPlan || !confirm(`Delete “${selectedPlan.name}”? This cannot be undone.`)) return;
    try {
      await api.focusMode.deletePlan(selectedPlan.id);
      setPlans(previous => {
        const next = previous.filter(plan => plan.id !== selectedPlan.id);
        setSelectedId(next[0]?.id ?? null);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete the plan.');
    }
  }

  async function createGoal(type: FocusGoalType) {
    if (!selectedPlan || !newGoal[type].trim()) return;
    try {
      const created = await api.focusMode.createGoal(selectedPlan.id, { title: newGoal[type].trim(), goal_type: type });
      setGoals(previous => [...previous, created]);
      setNewGoal(previous => ({ ...previous, [type]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the goal.');
    }
  }

  async function updateGoal(goal: FocusGoal, patch: Partial<FocusGoal>) {
    try {
      const updated = await api.focusMode.updateGoal(goal.id, patch);
      setGoals(previous => previous.map(item => item.id === updated.id ? updated : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the goal.');
    }
  }

  async function deleteGoal(goalId: string) {
    try {
      await api.focusMode.deleteGoal(goalId);
      setGoals(previous => previous.filter(goal => goal.id !== goalId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete the goal.');
    }
  }

  async function createTask() {
    if (!selectedPlan || !newTask.trim()) return;
    try {
      const created = await api.focusMode.createTask(selectedPlan.id, {
        task_date: date,
        title: newTask.trim(),
        priority: 'normal',
      });
      setTasks(previous => [...previous, created]);
      setNewTask('');
      taskInputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add the task.');
    }
  }

  async function toggleTask(task: FocusDailyTask) {
    const next = task.is_completed ? 0 : 1;
    try {
      const updated = await api.focusMode.updateTask(task.id, { is_completed: next });
      setTasks(previous => previous.map(item => item.id === updated.id ? updated : item));
      if (next) {
        setConfettiKey(key => key + 1);
        loadStats();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the task.');
    }
  }

  async function updateTask(task: FocusDailyTask, patch: Partial<FocusDailyTask>) {
    try {
      const updated = await api.focusMode.updateTask(task.id, patch);
      setTasks(previous => previous.map(item => item.id === updated.id ? updated : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the task.');
    }
  }

  async function deleteTask(taskId: string) {
    try {
      await api.focusMode.deleteTask(taskId);
      setTasks(previous => previous.filter(task => task.id !== taskId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete the task.');
    }
  }

  async function generateDrafts() {
    if (!selectedPlan) return;
    setAiLoading(true);
    setError('');
    try {
      const result = await api.focusMode.generateDailyTasks(selectedPlan.id, date);
      setDrafts(result.drafts.map(draft => ({ ...draft, selected: true })));
      if (result.drafts.length === 0) setError('No new suggestions were found for this day.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate suggestions.');
    } finally {
      setAiLoading(false);
    }
  }

  async function acceptDrafts() {
    if (!selectedPlan) return;
    const selected = drafts
      .filter(draft => draft.selected)
      .map(({ title, notes, priority }) => ({ title, notes, priority }));
    if (!selected.length) return;
    try {
      const result = await api.focusMode.createTasksBulk(selectedPlan.id, date, selected);
      setTasks(previous => [...previous, ...result.tasks]);
      setDrafts([]);
      setShowAi(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add the selected tasks.');
    }
  }

  return (
    <div className={styles.page}>
      {confettiKey > 0 && <ConfettiBurst key={confettiKey} />}

      <aside className={styles.planRail} aria-label="Focus plans">
        <div className={styles.brandBlock}>
          <span className={styles.brandIcon}><Target size={20} aria-hidden="true" /></span>
          <div>
            <h1>Focus</h1>
            <p>Make progress, one thing at a time</p>
          </div>
        </div>

        <div className={styles.planRailHeader}>
          <span>Your plans</span>
          <button className={styles.iconButton} onClick={() => setShowPlanComposer(true)} aria-label="Create a plan" title="Create a plan">
            <Plus size={18} />
          </button>
        </div>

        {showPlanComposer && (
          <div className={styles.planComposer}>
            <input
              ref={planInputRef}
              value={newPlanName}
              onChange={event => setNewPlanName(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') createPlan();
                if (event.key === 'Escape') setShowPlanComposer(false);
              }}
              placeholder="Plan name"
              aria-label="Plan name"
            />
            <button onClick={() => createPlan()} disabled={savingPlan || !newPlanName.trim()} aria-label="Save plan">
              {savingPlan ? <Loader2 size={16} className={styles.spin} /> : <ArrowRight size={16} />}
            </button>
          </div>
        )}

        <nav className={styles.planList}>
          {loading ? (
            <div className={styles.centerLoader}><Loader2 size={22} className={styles.spin} /></div>
          ) : plans.length === 0 ? (
            <button className={styles.emptyPlanPrompt} onClick={() => setShowPlanComposer(true)}>
              <Plus size={18} /> Create your first plan
            </button>
          ) : plans.map(plan => {
            const selected = plan.id === selectedId;
            return (
              <button
                key={plan.id}
                className={`${styles.planItem} ${selected ? styles.planItemSelected : ''}`}
                onClick={() => setSelectedId(plan.id)}
                style={{ '--plan-color': plan.color } as CSSProperties}
                aria-current={selected ? 'page' : undefined}
              >
                <span className={styles.planItemIcon}><IconForPlan icon={plan.icon} /></span>
                <span className={styles.planItemText}>
                  <strong>{plan.name}</strong>
                  <small>{selected ? `${visibleGoals.length} goals · ${tasks.length} tasks` : 'Focus plan'}</small>
                </span>
                {selected && <ChevronRight size={16} className={styles.planChevron} />}
              </button>
            );
          })}
        </nav>

        <div className={styles.railStats} aria-label="Your focus stats">
          <MiniStat icon={<Flame size={15} />} value={stats?.streak_count ?? 0} label="day streak" color="#e37400" />
          <MiniStat icon={<Zap size={15} />} value={stats?.total_xp ?? 0} label="total XP" color="#0b57d0" />
        </div>
      </aside>

      <main className={styles.main}>
        <header className={styles.topBar}>
          <div className={styles.mobileBrand}><Target size={19} /><strong>Focus</strong></div>
          <div className={styles.dateNavigator}>
            <button className={styles.iconButton} onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day"><ChevronLeft size={18} /></button>
            <label className={styles.dateButton}>
              <CalendarDays size={16} />
              <span>{isToday ? 'Today' : formatDateLabel(date)}</span>
              <input type="date" value={date} onChange={event => setDate(event.target.value)} aria-label="Choose date" />
            </label>
            <button className={styles.iconButton} onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"><ChevronRight size={18} /></button>
            {!isToday && <button className={styles.todayButton} onClick={() => setDate(todayIso())}>Go to today</button>}
          </div>
          <div className={styles.levelPill} title="Your current focus level"><Trophy size={15} /><span>Level {stats?.level ?? 1}</span></div>
        </header>

        <div className={styles.mobilePlanStrip} aria-label="Choose a focus plan">
          {plans.map(plan => (
            <button
              key={plan.id}
              onClick={() => setSelectedId(plan.id)}
              className={plan.id === selectedId ? styles.mobilePlanSelected : ''}
              style={{ '--plan-color': plan.color } as CSSProperties}
            >
              <IconForPlan icon={plan.icon} size={15} /> {plan.name}
            </button>
          ))}
          <button onClick={() => setShowPlanComposer(true)}><Plus size={15} /> New</button>
        </div>

        <div className={styles.scrollArea}>
          {error && (
            <div className={styles.errorBanner} role="alert">
              <CircleAlert size={18} />
              <span>{error}</span>
              <button onClick={() => setError('')} aria-label="Dismiss error"><X size={16} /></button>
            </div>
          )}

          {!selectedPlan ? (
            <EmptyState onCreate={() => { setShowPlanComposer(true); }} />
          ) : (
            <div className={styles.content}>
              <section className={styles.planOverview} style={{ '--plan-color': selectedPlan.color } as CSSProperties}>
                <div className={styles.overviewIdentity}>
                  <span className={styles.overviewIcon}><IconForPlan icon={selectedPlan.icon} size={24} /></span>
                  <div className={styles.overviewText}>
                    <span className={styles.eyebrow}>Current plan</span>
                    <input
                      value={selectedPlan.name}
                      onChange={event => setPlans(previous => previous.map(plan => plan.id === selectedPlan.id ? { ...plan, name: event.target.value } : plan))}
                      onBlur={event => updatePlan({ name: event.target.value.trim() || 'Untitled plan' })}
                      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                      aria-label="Plan name"
                    />
                    <p>{completedGoals} of {visibleGoals.length} goals complete · {completedTasks} of {tasks.length} tasks done</p>
                  </div>
                </div>

                <div className={styles.overviewActions}>
                  {nextTask && (
                    <button className={styles.primaryButton} onClick={() => taskInputRef.current?.focus()}>
                      <Zap size={16} /> Keep going
                    </button>
                  )}
                  <details className={styles.settingsMenu}>
                    <summary className={styles.iconButton} aria-label="Plan settings" title="Plan settings"><Settings2 size={18} /></summary>
                    <div className={styles.settingsPopover}>
                      <div className={styles.settingsTitle}><Pencil size={15} /> Personalize</div>
                      <span className={styles.settingsLabel}>Color</span>
                      <div className={styles.colorGrid}>
                        {COLORS.map(color => (
                          <button
                            key={color}
                            onClick={() => updatePlan({ color })}
                            className={selectedPlan.color === color ? styles.optionSelected : ''}
                            style={{ background: color }}
                            aria-label={`Use ${color} as plan color`}
                          />
                        ))}
                      </div>
                      <span className={styles.settingsLabel}>Icon</span>
                      <div className={styles.iconGrid}>
                        {Object.keys(PLAN_ICONS).map(icon => (
                          <button
                            key={icon}
                            onClick={() => updatePlan({ icon })}
                            className={selectedPlan.icon === icon ? styles.iconOptionSelected : ''}
                            aria-label={`Use ${icon} icon`}
                          >
                            <IconForPlan icon={icon} />
                          </button>
                        ))}
                      </div>
                      <button className={styles.deletePlanButton} onClick={deleteSelectedPlan}><Trash2 size={15} /> Delete plan</button>
                    </div>
                  </details>
                </div>

                <div className={styles.planProgressTrack} aria-label={`${goalProgress}% of goals complete`}>
                  <span style={{ width: `${goalProgress}%` }} />
                </div>
              </section>

              <div className={styles.workspaceGrid}>
                <section className={styles.todayCard} aria-labelledby="today-heading">
                  <div className={styles.sectionHeader}>
                    <div>
                      <span className={styles.eyebrow}>{isToday ? 'Today' : 'Daily plan'}</span>
                      <h2 id="today-heading">{formatDateLabel(date)}</h2>
                      <p>{nextTask ? `Next up: ${nextTask.title}` : tasks.length ? 'Everything is complete. Nice work.' : 'Choose a small, concrete next step.'}</p>
                    </div>
                    <ProgressRing value={progress} completed={completedTasks} total={tasks.length} />
                  </div>

                  <div className={styles.quickAdd}>
                    <span className={styles.quickAddIcon}><Plus size={18} /></span>
                    <input
                      ref={taskInputRef}
                      value={newTask}
                      onChange={event => setNewTask(event.target.value)}
                      onKeyDown={event => { if (event.key === 'Enter') createTask(); }}
                      disabled={detailLoading}
                      placeholder="Add a task and press Enter"
                      aria-label="Add a task"
                    />
                    <button onClick={createTask} disabled={!newTask.trim() || detailLoading}>Add</button>
                  </div>

                  <div className={styles.smartActions}>
                    <button onClick={() => setShowAi(value => !value)} className={showAi ? styles.smartActionActive : ''}>
                      <WandSparkles size={16} /> Suggest tasks with AI
                    </button>
                    <span>Use goals from this plan</span>
                  </div>

                  {showAi && (
                    <AiSuggestions
                      loading={aiLoading}
                      drafts={drafts}
                      selectedCount={selectedDraftCount}
                      onGenerate={generateDrafts}
                      onToggle={(index, selected) => setDrafts(previous => previous.map((draft, draftIndex) => draftIndex === index ? { ...draft, selected } : draft))}
                      onToggleAll={() => setDrafts(previous => previous.map(draft => ({ ...draft, selected: selectedDraftCount !== drafts.length })))}
                      onAccept={acceptDrafts}
                    />
                  )}

                  {detailLoading ? (
                    <div className={styles.taskLoading}><Loader2 size={24} className={styles.spin} /><span>Loading your focus list…</span></div>
                  ) : sortedTasks.length === 0 ? (
                    <div className={styles.emptyTasks}>
                      <span><Check size={22} /></span>
                      <h3>Clear day, clear mind</h3>
                      <p>Add one meaningful task above, or let AI suggest a short list from your goals.</p>
                    </div>
                  ) : (
                    <div className={styles.taskList}>
                      {sortedTasks.map(task => (
                        <TaskRow
                          key={`${task.id}-${task.updated_at}`}
                          task={task}
                          onToggle={() => toggleTask(task)}
                          onUpdate={patch => updateTask(task, patch)}
                          onDelete={() => deleteTask(task.id)}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <aside className={styles.goalsColumn} aria-label="Plan goals">
                  <div className={styles.goalsIntro}>
                    <div>
                      <span className={styles.eyebrow}>Direction</span>
                      <h2>Goals</h2>
                    </div>
                    <span>{completedGoals}/{visibleGoals.length} complete</span>
                  </div>
                  <GoalSection
                    title="Now"
                    description="Outcomes you can move this week"
                    type="short"
                    color={selectedPlan.color}
                    goals={shortGoals}
                    value={newGoal.short}
                    setValue={value => setNewGoal(previous => ({ ...previous, short: value }))}
                    onCreate={() => createGoal('short')}
                    onUpdate={updateGoal}
                    onDelete={deleteGoal}
                  />
                  <GoalSection
                    title="Later"
                    description="The bigger direction you are building toward"
                    type="long"
                    color={selectedPlan.color}
                    goals={longGoals}
                    value={newGoal.long}
                    setValue={value => setNewGoal(previous => ({ ...previous, long: value }))}
                    onCreate={() => createGoal('long')}
                    onUpdate={updateGoal}
                    onDelete={deleteGoal}
                  />
                </aside>
              </div>
            </div>
          )}
        </div>
      </main>

      {showPlanComposer && (
        <div className={styles.mobileComposerOverlay} onMouseDown={event => { if (event.target === event.currentTarget) setShowPlanComposer(false); }}>
          <div className={styles.mobileComposer} role="dialog" aria-modal="true" aria-labelledby="new-plan-title">
            <div>
              <span><Target size={19} /></span>
              <div><strong id="new-plan-title">Create a focus plan</strong><small>Give this area of focus a clear name.</small></div>
              <button onClick={() => setShowPlanComposer(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <input
              ref={mobilePlanInputRef}
              value={newPlanName}
              onChange={event => setNewPlanName(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') createPlan();
                if (event.key === 'Escape') setShowPlanComposer(false);
              }}
              placeholder="e.g. Launch my portfolio"
              aria-label="Plan name"
            />
            <button onClick={() => createPlan()} disabled={savingPlan || !newPlanName.trim()}>
              {savingPlan ? <Loader2 size={16} className={styles.spin} /> : <Plus size={16} />}
              Create plan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AiSuggestions({ loading, drafts, selectedCount, onGenerate, onToggle, onToggleAll, onAccept }: {
  loading: boolean;
  drafts: Array<FocusTaskDraft & { selected: boolean }>;
  selectedCount: number;
  onGenerate: () => void;
  onToggle: (index: number, selected: boolean) => void;
  onToggleAll: () => void;
  onAccept: () => void;
}) {
  return (
    <div className={styles.aiPanel}>
      <div className={styles.aiHeader}>
        <div><Sparkles size={18} /><span><strong>Smart suggestions</strong><small>Built from your active goals</small></span></div>
        <button onClick={onGenerate} disabled={loading}>
          {loading ? <Loader2 size={15} className={styles.spin} /> : <Sparkles size={15} />}
          {drafts.length ? 'Refresh' : 'Generate'}
        </button>
      </div>
      {drafts.length === 0 ? (
        <p className={styles.aiEmpty}>Generate a focused list, review it, then add only what feels useful.</p>
      ) : (
        <>
          <div className={styles.aiSelectBar}>
            <span>{selectedCount} of {drafts.length} selected</span>
            <button onClick={onToggleAll}>{selectedCount === drafts.length ? 'Clear all' : 'Select all'}</button>
          </div>
          <div className={styles.draftList}>
            {drafts.map((draft, index) => (
              <label key={`${draft.title}-${index}`} className={draft.selected ? styles.draftSelected : ''}>
                <input type="checkbox" checked={draft.selected} onChange={event => onToggle(index, event.target.checked)} />
                <span><strong>{draft.title}</strong>{draft.notes && <small>{draft.notes}</small>}</span>
                <i style={{ color: PRIORITY_COLOR[draft.priority] }}>{PRIORITY_LABEL[draft.priority]}</i>
              </label>
            ))}
          </div>
          <button className={styles.acceptButton} onClick={onAccept} disabled={!selectedCount}>
            <Check size={16} /> Add {selectedCount} to this day
          </button>
        </>
      )}
    </div>
  );
}

function GoalSection({ title, description, type, color, goals, value, setValue, onCreate, onUpdate, onDelete }: {
  title: string;
  description: string;
  type: FocusGoalType;
  color: string;
  goals: FocusGoal[];
  value: string;
  setValue: (value: string) => void;
  onCreate: () => void;
  onUpdate: (goal: FocusGoal, patch: Partial<FocusGoal>) => Promise<void>;
  onDelete: (goalId: string) => Promise<void>;
}) {
  return (
    <section className={styles.goalSection} style={{ '--plan-color': color } as CSSProperties}>
      <div className={styles.goalSectionHeader}>
        <span className={styles.goalMarker}>{type === 'short' ? <Zap size={16} /> : <Target size={16} />}</span>
        <div><h3>{title}</h3><p>{description}</p></div>
        <span className={styles.goalCount}>{goals.length}</span>
      </div>
      <div className={styles.goalList}>
        {goals.map(goal => <GoalRow key={`${goal.id}-${goal.updated_at}`} goal={goal} onUpdate={onUpdate} onDelete={onDelete} />)}
      </div>
      <div className={styles.goalAdd}>
        <Plus size={16} />
        <input
          value={value}
          onChange={event => setValue(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') onCreate(); }}
          placeholder={type === 'short' ? 'Add a near-term goal' : 'Add a long-term goal'}
          aria-label={`Add ${type}-term goal`}
        />
        {value.trim() && <button onClick={onCreate}>Add</button>}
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
  const [open, setOpen] = useState(false);

  async function saveText() {
    const nextTitle = titleDraft.trim() || goal.title;
    if (nextTitle !== goal.title || descriptionDraft !== (goal.description || '')) {
      await onUpdate(goal, { title: nextTitle, description: descriptionDraft });
    }
    setTitleDraft(nextTitle);
  }

  return (
    <div className={`${styles.goalRow} ${goal.status === 'completed' ? styles.goalComplete : ''}`}>
      <button
        className={styles.goalCheck}
        onClick={() => onUpdate(goal, { status: goal.status === 'completed' ? 'active' : 'completed' })}
        aria-label={goal.status === 'completed' ? `Mark ${goal.title} active` : `Complete ${goal.title}`}
      >
        {goal.status === 'completed' && <Check size={12} />}
      </button>
      <div className={styles.goalContent}>
        <input
          value={titleDraft}
          onChange={event => setTitleDraft(event.target.value)}
          onBlur={saveText}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          aria-label="Goal title"
        />
        {(descriptionDraft || open) && (
          <textarea
            value={descriptionDraft}
            onChange={event => setDescriptionDraft(event.target.value)}
            onBlur={saveText}
            rows={2}
            placeholder="Add context"
            aria-label="Goal notes"
          />
        )}
      </div>
      <button className={styles.rowMenuButton} onClick={() => setOpen(value => !value)} aria-label={`More options for ${goal.title}`}><MoreHorizontal size={16} /></button>
      {open && (
        <div className={styles.goalRowActions}>
          {!descriptionDraft && <button onClick={() => setOpen(true)}><Pencil size={14} /> Add note</button>}
          <button className={styles.dangerAction} onClick={() => onDelete(goal.id)}><Trash2 size={14} /> Delete</button>
        </div>
      )}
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
  const [notesDraft, setNotesDraft] = useState(task.notes || '');

  async function saveTask() {
    const title = titleDraft.trim();
    if (!title) {
      setTitleDraft(task.title);
      return;
    }
    const patch: Partial<FocusDailyTask> = {};
    if (title !== task.title) patch.title = title;
    if (notesDraft !== (task.notes || '')) patch.notes = notesDraft;
    if (Object.keys(patch).length) await onUpdate(patch);
    setTitleDraft(title);
  }

  return (
    <article className={`${styles.taskRow} ${task.is_completed ? styles.taskComplete : ''}`} style={{ '--priority-color': PRIORITY_COLOR[task.priority] } as CSSProperties}>
      <button className={styles.taskCheck} onClick={onToggle} aria-label={task.is_completed ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}>
        {task.is_completed ? <Check size={15} /> : <span />}
      </button>
      <div className={styles.taskContent}>
        <input
          value={titleDraft}
          onChange={event => setTitleDraft(event.target.value)}
          onBlur={saveTask}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          aria-label="Task title"
        />
        {(task.notes || open) && (
          <textarea
            value={notesDraft}
            onChange={event => setNotesDraft(event.target.value)}
            onBlur={saveTask}
            rows={2}
            placeholder="Add notes"
            aria-label="Task notes"
          />
        )}
        <div className={styles.taskMeta}>
          <span style={{ color: PRIORITY_COLOR[task.priority] }}><Flag size={11} />{PRIORITY_LABEL[task.priority]}</span>
          {task.source === 'ai' && <span><Sparkles size={11} />Suggested</span>}
          {task.rolled_from_task_id && <span><ArrowRight size={11} />Moved from earlier</span>}
        </div>
      </div>
      <button className={styles.rowMenuButton} onClick={() => setOpen(value => !value)} aria-expanded={open} aria-label={`More options for ${task.title}`}><MoreHorizontal size={18} /></button>
      {open && (
        <div className={styles.taskActions}>
          <span>Priority</span>
          {(['high', 'normal', 'low'] as FocusPriority[]).map(priority => (
            <button
              key={priority}
              className={task.priority === priority ? styles.prioritySelected : ''}
              onClick={() => onUpdate({ priority })}
              style={{ '--priority-option': PRIORITY_COLOR[priority] } as CSSProperties}
            >
              {PRIORITY_LABEL[priority]}
            </button>
          ))}
          {!notesDraft && <button onClick={() => setOpen(true)}><Pencil size={14} /> Note</button>}
          <button className={styles.dangerAction} onClick={onDelete}><Trash2 size={14} /> Delete</button>
        </div>
      )}
    </article>
  );
}

function ProgressRing({ value, completed, total }: { value: number; completed: number; total: number }) {
  return (
    <div className={styles.progressRing} style={{ '--progress': `${value * 3.6}deg` } as CSSProperties} aria-label={`${completed} of ${total} tasks complete`}>
      <div><strong>{value}%</strong><span>{completed}/{total}</span></div>
    </div>
  );
}

function MiniStat({ icon, value, label, color }: { icon: ReactNode; value: number; label: string; color: string }) {
  return (
    <div className={styles.miniStat}>
      <span style={{ color }}>{icon}</span>
      <strong>{value}</strong>
      <small>{label}</small>
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className={styles.emptyState}>
      <span><Target size={30} /></span>
      <h2>Create a space for what matters</h2>
      <p>Start with one plan. Add a direction, then turn it into a short list for today.</p>
      <button onClick={onCreate}><Plus size={17} /> Create a plan</button>
    </div>
  );
}

function ConfettiBurst() {
  const particles = Array.from({ length: 22 }).map((_, index) => {
    const wave = Math.sin(index * 12.9898) * 43758.5453;
    const fraction = wave - Math.floor(wave);
    const wave2 = Math.sin(index * 78.233) * 24634.6345;
    const fraction2 = wave2 - Math.floor(wave2);
    return {
      left: `${45 + fraction * 10}%`,
      top: `${35 + fraction2 * 10}%`,
      x: `${(fraction - 0.5) * 520}px`,
      y: `${160 + fraction2 * 260}px`,
      delay: `${(fraction2 * 0.12).toFixed(3)}s`,
    };
  });

  return (
    <div className={styles.confetti} aria-hidden="true">
      {particles.map((particle, index) => (
        <span
          key={index}
          style={{
            left: particle.left,
            top: particle.top,
            background: COLORS[index % COLORS.length],
            '--x': particle.x,
            '--y': particle.y,
            animationDelay: particle.delay,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}
