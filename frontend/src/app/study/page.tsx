'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';
import {
  BookOpen, GraduationCap, Plus, X, Trash2, Pencil, Check, ChevronRight,
  ChevronDown, Clock, Brain, Zap, BarChart2, Target, MessageSquare,
  RefreshCw, Send, Loader2, Star, Award, Flame, CheckCircle2,
  Circle, AlertCircle, SkipForward, BookMarked, FileText,
  Upload, ChevronLeft, ThumbsUp, ThumbsDown, Minus, RotateCcw,
  FlipHorizontal, Sparkles, Timer,
} from 'lucide-react';
import type {
  StudySubject, StudyRoadmapNode, StudySession, QuizSet, QuizQuestion,
  FlashcardDeck, Flashcard, StudyResearchSession, StudyResearchMessage, StudyStats,
} from '@/types';
import ChatMarkdown from '@/components/ChatMarkdown';
import NavWordmark from '@/components/NavWordmark';

type Tab = 'subjects' | 'quiz' | 'flashcards' | 'research' | 'stats';

function formatMinutes(m: number) {
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return min ? `${h}h ${min}m` : `${h}h`;
}

// ── Subject Status Badge ─────────────────────────────────────────────────────
const STATUS_COLORS: Record<string, string> = {
  active: 'bg-blue-500/20 text-blue-300',
  completed: 'bg-green-500/20 text-green-300',
  paused: 'bg-yellow-500/20 text-yellow-300',
  archived: 'bg-gray-500/20 text-gray-400',
};

// ── Main Page ────────────────────────────────────────────────────────────────
export default function StudyPage() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<Tab>('subjects');

  // Force dark theme while on this page so the dock & CSS variables match
  // the page's dark design, regardless of the user's global theme preference.
  useEffect(() => {
    const prev = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'dark');
    return () => {
      if (prev) document.documentElement.setAttribute('data-theme', prev);
      else document.documentElement.removeAttribute('data-theme');
    };
  }, []);

  if (authLoading) return (
    <div className="flex items-center justify-center h-screen bg-[#0f0f0f]">
      <Loader2 className="w-8 h-8 animate-spin text-purple-400" />
    </div>
  );
  if (!user) {
    if (typeof window !== 'undefined') window.location.href = '/login';
    return null;
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'subjects', label: 'Subjects', icon: <BookMarked className="w-4 h-4" /> },
    { id: 'quiz', label: 'Quiz', icon: <Brain className="w-4 h-4" /> },
    { id: 'flashcards', label: 'Flashcards', icon: <FlipHorizontal className="w-4 h-4" /> },
    { id: 'research', label: 'Research', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'stats', label: 'Stats', icon: <BarChart2 className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-white">
      {/* Header */}
      <div className="sticky top-0 z-20 bg-[#0f0f0f]/95 backdrop-blur border-b border-white/5">
        <div className="relative max-w-5xl mx-auto px-4 py-4 flex items-center gap-3">
          <NavWordmark />
          <div className="w-9 h-9 rounded-xl bg-purple-600/20 flex items-center justify-center">
            <GraduationCap className="w-5 h-5 text-purple-400" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Study</h1>
            <p className="text-xs text-white/40">Learning tracker, quiz, flashcards & research</p>
          </div>
        </div>
        {/* Tabs */}
        <div className="max-w-5xl mx-auto px-4 flex gap-1 pb-3">
          {tabs.map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                tab === t.id
                  ? 'bg-purple-600/20 text-purple-300'
                  : 'text-white/50 hover:text-white/80 hover:bg-white/5'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div className="max-w-5xl mx-auto px-4 py-6">
        {tab === 'subjects' && <SubjectsTab />}
        {tab === 'quiz' && <QuizTab />}
        {tab === 'flashcards' && <FlashcardsTab />}
        {tab === 'research' && <ResearchTab />}
        {tab === 'stats' && <StatsTab />}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// SUBJECTS TAB
// ═══════════════════════════════════════════════════════════════════════════
function SubjectsTab() {
  const [subjects, setSubjects] = useState<StudySubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editSubject, setEditSubject] = useState<StudySubject | null>(null);
  const [selectedSubject, setSelectedSubject] = useState<StudySubject | null>(null);
  const [nodes, setNodes] = useState<StudyRoadmapNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [showSessionForm, setShowSessionForm] = useState(false);
  const [sessionMinutes, setSessionMinutes] = useState('30');

  const loadSubjects = useCallback(async () => {
    try {
      const r = await api.study.listSubjects();
      setSubjects(r.subjects);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadSubjects(); }, [loadSubjects]);

  const loadNodes = useCallback(async (subjectId: string) => {
    setNodesLoading(true);
    try {
      const r = await api.study.listNodes(subjectId);
      setNodes(r.nodes);
    } catch { /* ignore */ } finally {
      setNodesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSubject) loadNodes(selectedSubject.id);
  }, [selectedSubject, loadNodes]);

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this subject and all its data?')) return;
    await api.study.deleteSubject(id);
    setSubjects(s => s.filter(x => x.id !== id));
    if (selectedSubject?.id === id) setSelectedSubject(null);
  };

  const handleNodeStatusChange = async (node: StudyRoadmapNode, newStatus: StudyRoadmapNode['status']) => {
    const updated = await api.study.updateNode(node.id, { status: newStatus });
    setNodes(ns => ns.map(n => n.id === updated.id ? updated : n));
    // Refresh subject progress
    const r = await api.study.listSubjects();
    setSubjects(r.subjects);
    if (selectedSubject) {
      const found = r.subjects.find(s => s.id === selectedSubject.id);
      if (found) setSelectedSubject(prev => prev ? { ...prev, progressPercent: found.progressPercent } : prev);
    }
  };

  const handleAddSession = async () => {
    if (!selectedSubject) return;
    const dur = parseInt(sessionMinutes, 10);
    if (!dur || dur < 1) return;
    await api.study.createSession({ subject_id: selectedSubject.id, duration_minutes: dur });
    const r = await api.study.listSubjects();
    setSubjects(r.subjects);
    const found = r.subjects.find(s => s.id === selectedSubject.id);
    if (found) setSelectedSubject(found);
    setShowSessionForm(false);
    setSessionMinutes('30');
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-purple-400" /></div>;

  if (selectedSubject) {
    return (
      <div>
        <button onClick={() => setSelectedSubject(null)} className="flex items-center gap-1 text-white/50 hover:text-white/80 text-sm mb-4">
          <ChevronLeft className="w-4 h-4" /> Back to subjects
        </button>
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-3">
            <span className="text-3xl">{selectedSubject.icon}</span>
            <div>
              <h2 className="text-xl font-bold">{selectedSubject.name}</h2>
              {selectedSubject.description && <p className="text-sm text-white/50 mt-0.5">{selectedSubject.description}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowSessionForm(v => !v)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm bg-green-600/20 text-green-300 hover:bg-green-600/30 transition-all">
              <Clock className="w-3.5 h-3.5" /> Log Study
            </button>
            <button onClick={() => { setEditSubject(selectedSubject); setShowForm(true); }} className="p-1.5 rounded-lg hover:bg-white/5 text-white/50 hover:text-white/80">
              <Pencil className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="bg-white/5 rounded-xl p-4 mb-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm text-white/60">Progress</span>
            <span className="text-sm font-semibold text-purple-300">{selectedSubject.progressPercent}%</span>
          </div>
          <div className="h-2 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full bg-purple-500 rounded-full transition-all" style={{ width: `${selectedSubject.progressPercent}%` }} />
          </div>
          <div className="flex gap-4 mt-3">
            <div className="flex items-center gap-1.5 text-xs text-white/50">
              <Clock className="w-3.5 h-3.5" />
              {formatMinutes(selectedSubject.totalStudyMinutes)} studied
            </div>
            {selectedSubject.targetDate && (
              <div className="flex items-center gap-1.5 text-xs text-white/50">
                <Target className="w-3.5 h-3.5" />
                Target: {new Date(selectedSubject.targetDate).toLocaleDateString()}
              </div>
            )}
          </div>
        </div>

        {/* Log session form */}
        {showSessionForm && (
          <div className="bg-white/5 rounded-xl p-4 mb-4 flex items-center gap-3">
            <span className="text-sm text-white/70">Minutes studied:</span>
            <input
              type="number"
              value={sessionMinutes}
              onChange={e => setSessionMinutes(e.target.value)}
              className="w-20 bg-white/10 rounded-lg px-2 py-1 text-sm text-white border border-white/10 outline-none"
              min="1"
            />
            <button onClick={handleAddSession} className="px-3 py-1 rounded-lg bg-green-600/20 text-green-300 text-sm hover:bg-green-600/30">
              Save
            </button>
            <button onClick={() => setShowSessionForm(false)} className="p-1 text-white/40 hover:text-white/70"><X className="w-4 h-4" /></button>
          </div>
        )}

        {/* Roadmap nodes */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-base font-semibold">Learning Roadmap</h3>
            <AddNodeInline subjectId={selectedSubject.id} onAdded={node => setNodes(ns => [...ns, node])} />
          </div>
          {nodesLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-white/40" /></div>
          ) : nodes.length === 0 ? (
            <div className="text-center py-8 text-white/30 text-sm">No roadmap nodes yet. Add your first topic!</div>
          ) : (
            <div className="space-y-2">
              {nodes.map((node, i) => (
                <NodeItem
                  key={node.id}
                  node={node}
                  index={i}
                  onStatusChange={handleNodeStatusChange}
                  onDelete={async () => {
                    await api.study.deleteNode(node.id);
                    setNodes(ns => ns.filter(n => n.id !== node.id));
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-white/80">My Subjects</h2>
        <button
          onClick={() => { setEditSubject(null); setShowForm(true); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 text-sm font-medium transition-all"
        >
          <Plus className="w-4 h-4" /> New Subject
        </button>
      </div>

      {showForm && (
        <SubjectForm
          initial={editSubject}
          onSave={async (data) => {
            if (editSubject) {
              const updated = await api.study.updateSubject(editSubject.id, data as Partial<import('@/types').StudySubject> & Record<string, unknown>);
              setSubjects(s => s.map(x => x.id === updated.id ? updated : x));
            } else {
              const created = await api.study.createSubject(data);
              setSubjects(s => [...s, created]);
            }
            setShowForm(false);
            setEditSubject(null);
          }}
          onCancel={() => { setShowForm(false); setEditSubject(null); }}
        />
      )}

      {subjects.length === 0 ? (
        <div className="text-center py-16 text-white/30">
          <GraduationCap className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p>No subjects yet. Start tracking your learning journey!</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {subjects.map(s => (
            <div
              key={s.id}
              className="bg-white/5 rounded-xl p-4 cursor-pointer hover:bg-white/8 transition-all border border-white/5"
              onClick={() => setSelectedSubject(s)}
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="text-2xl">{s.icon}</span>
                  <div>
                    <div className="font-semibold text-sm">{s.name}</div>
                    {s.description && <div className="text-xs text-white/40 mt-0.5 line-clamp-1">{s.description}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                  <button onClick={() => { setEditSubject(s); setShowForm(true); }} className="p-1 rounded hover:bg-white/10 text-white/30 hover:text-white/70">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => handleDelete(s.id)} className="p-1 rounded hover:bg-red-500/10 text-white/30 hover:text-red-400">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-3">
                <div className="flex items-center justify-between text-xs text-white/50 mb-1">
                  <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[s.status] || ''}`}>{s.status}</span>
                  <span>{s.progressPercent}%</span>
                </div>
                <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                  <div className="h-full bg-purple-500 rounded-full" style={{ width: `${s.progressPercent}%` }} />
                </div>
                <div className="flex items-center gap-1.5 mt-2 text-xs text-white/40">
                  <Clock className="w-3 h-3" />
                  {formatMinutes(s.totalStudyMinutes)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SubjectForm({ initial, onSave, onCancel }: {
  initial: StudySubject | null;
  onSave: (data: { name: string; description?: string; icon?: string; color?: string; target_date?: string; notes?: string; status?: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [icon, setIcon] = useState(initial?.icon || '📚');
  const [status, setStatus] = useState<'active' | 'completed' | 'paused' | 'archived'>(initial?.status || 'active');
  const [targetDate, setTargetDate] = useState(initial?.targetDate || '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), description: description || undefined, icon, status, target_date: targetDate || undefined, notes: notes || undefined });
    } finally { setSaving(false); }
  };

  return (
    <div className="bg-white/5 rounded-xl p-4 mb-4 border border-purple-500/20">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div>
          <label className="text-xs text-white/50 mb-1 block">Icon</label>
          <input value={icon} onChange={e => setIcon(e.target.value)} className="w-full bg-white/10 rounded-lg px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50" placeholder="📚" />
        </div>
        <div>
          <label className="text-xs text-white/50 mb-1 block">Status</label>
          <select value={status} onChange={e => setStatus(e.target.value as 'active' | 'completed' | 'paused' | 'archived')} className="w-full bg-[#1a1a1a] rounded-lg px-3 py-2 text-sm outline-none border border-white/10 text-white">
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="completed">Completed</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>
      <div className="mb-3">
        <label className="text-xs text-white/50 mb-1 block">Subject Name *</label>
        <input value={name} onChange={e => setName(e.target.value)} className="w-full bg-white/10 rounded-lg px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50" placeholder="e.g. Machine Learning, Vietnamese History..." />
      </div>
      <div className="mb-3">
        <label className="text-xs text-white/50 mb-1 block">Description</label>
        <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} className="w-full bg-white/10 rounded-lg px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50 resize-none" placeholder="What are you learning?" />
      </div>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div>
          <label className="text-xs text-white/50 mb-1 block">Target Date</label>
          <input type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} className="w-full bg-white/10 rounded-lg px-3 py-2 text-sm outline-none border border-white/10 text-white" />
        </div>
      </div>
      <div className="flex gap-2 justify-end">
        <button onClick={onCancel} className="px-3 py-1.5 rounded-lg text-sm text-white/50 hover:text-white/80 hover:bg-white/5">Cancel</button>
        <button onClick={handleSave} disabled={saving || !name.trim()} className="px-4 py-1.5 rounded-lg text-sm bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 disabled:opacity-50 font-medium flex items-center gap-1.5">
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {initial ? 'Save' : 'Create'}
        </button>
      </div>
    </div>
  );
}

function AddNodeInline({ subjectId, onAdded }: { subjectId: string; onAdded: (node: StudyRoadmapNode) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return (
    <button onClick={() => setOpen(true)} className="flex items-center gap-1 text-xs text-purple-400 hover:text-purple-300">
      <Plus className="w-3.5 h-3.5" /> Add Topic
    </button>
  );

  return (
    <div className="flex items-center gap-2">
      <input
        autoFocus
        value={title}
        onChange={e => setTitle(e.target.value)}
        onKeyDown={async e => {
          if (e.key === 'Enter' && title.trim()) {
            setSaving(true);
            try {
              const node = await api.study.createNode(subjectId, { title: title.trim() });
              onAdded(node);
              setTitle('');
              setOpen(false);
            } finally { setSaving(false); }
          }
          if (e.key === 'Escape') { setOpen(false); setTitle(''); }
        }}
        className="bg-white/10 rounded-lg px-2 py-1 text-xs outline-none border border-purple-500/30 w-40"
        placeholder="Topic title…"
      />
      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-400" /> : <button onClick={() => { setOpen(false); setTitle(''); }} className="p-0.5 text-white/30 hover:text-white/60"><X className="w-3.5 h-3.5" /></button>}
    </div>
  );
}

function NodeItem({ node, index, onStatusChange, onDelete }: {
  node: StudyRoadmapNode;
  index: number;
  onStatusChange: (node: StudyRoadmapNode, status: StudyRoadmapNode['status']) => void;
  onDelete: () => void;
}) {
  const STATUS_ICONS: Record<string, React.ReactNode> = {
    not_started: <Circle className="w-4 h-4 text-white/30" />,
    in_progress: <AlertCircle className="w-4 h-4 text-blue-400" />,
    completed: <CheckCircle2 className="w-4 h-4 text-green-400" />,
    skipped: <SkipForward className="w-4 h-4 text-gray-400" />,
  };
  const nextStatus: Record<string, StudyRoadmapNode['status']> = {
    not_started: 'in_progress',
    in_progress: 'completed',
    completed: 'not_started',
    skipped: 'not_started',
  };

  return (
    <div className={`group flex items-center gap-3 p-3 rounded-xl border transition-all ${
      node.status === 'completed' ? 'bg-green-500/5 border-green-500/10' :
      node.status === 'in_progress' ? 'bg-blue-500/5 border-blue-500/10' :
      'bg-white/3 border-white/5'
    }`}>
      <span className="text-xs text-white/20 w-4 text-center">{index + 1}</span>
      <button onClick={() => onStatusChange(node, nextStatus[node.status])} className="flex-shrink-0">
        {STATUS_ICONS[node.status]}
      </button>
      <span className={`flex-1 text-sm ${node.status === 'completed' ? 'line-through text-white/40' : ''}`}>{node.title}</span>
      {node.estimatedHours && (
        <span className="text-xs text-white/30 flex items-center gap-0.5"><Clock className="w-3 h-3" />{node.estimatedHours}h</span>
      )}
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100">
        <select
          value={node.status}
          onChange={e => onStatusChange(node, e.target.value as StudyRoadmapNode['status'])}
          className="text-xs bg-transparent text-white/40 border-none outline-none cursor-pointer"
          onClick={e => e.stopPropagation()}
        >
          <option value="not_started">Not Started</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
          <option value="skipped">Skipped</option>
        </select>
        <button onClick={onDelete} className="p-0.5 text-white/20 hover:text-red-400"><Trash2 className="w-3.5 h-3.5" /></button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// QUIZ TAB
// ═══════════════════════════════════════════════════════════════════════════
function QuizTab() {
  const [quizzes, setQuizzes] = useState<QuizSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'list' | 'take' | 'create' | 'generate'>('list');
  const [activeQuiz, setActiveQuiz] = useState<(QuizSet & { questions: (QuizQuestion & { options: import('@/types').QuizOption[] })[] }) | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genTitle, setGenTitle] = useState('');
  const [genText, setGenText] = useState('');
  const [genCount, setGenCount] = useState('10');
  const [genDifficulty, setGenDifficulty] = useState('mixed');
  const [genError, setGenError] = useState('');

  // Taking quiz state
  const [quizIndex, setQuizIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [answered, setAnswered] = useState<boolean[]>([]);
  const [scores, setScores] = useState<boolean[]>([]);
  const [showResult, setShowResult] = useState(false);
  const [timeSeconds, setTimeSeconds] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadQuizzes = useCallback(async () => {
    try {
      const r = await api.study.listQuizzes();
      setQuizzes(r.quizzes);
    } catch { /* ignore */ } finally { setLoading(false); }
  }, []);

  useEffect(() => { loadQuizzes(); }, [loadQuizzes]);

  useEffect(() => {
    if (view === 'take') {
      timerRef.current = setInterval(() => setTimeSeconds(t => t + 1), 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [view]);

  const startQuiz = async (quiz: QuizSet) => {
    const full = await api.study.getQuiz(quiz.id);
    setActiveQuiz(full as typeof activeQuiz);
    setQuizIndex(0);
    setSelected(null);
    setAnswered([]);
    setScores([]);
    setShowResult(false);
    setTimeSeconds(0);
    setView('take');
  };

  const handleAnswer = (optIdx: number) => {
    if (!activeQuiz) return;
    if (answered[quizIndex]) return;
    setSelected(optIdx);
    const q = activeQuiz.questions[quizIndex];
    const correct = q.options.findIndex(o => o.isCorrect) === optIdx;
    const newAnswered = [...answered];
    newAnswered[quizIndex] = true;
    setAnswered(newAnswered);
    const newScores = [...scores];
    newScores[quizIndex] = correct;
    setScores(newScores);
  };

  const handleNext = () => {
    if (!activeQuiz) return;
    if (quizIndex < activeQuiz.questions.length - 1) {
      setQuizIndex(i => i + 1);
      setSelected(null);
    } else {
      // Done
      const score = scores.filter(Boolean).length;
      api.study.submitAttempt(activeQuiz.id, { score, total: activeQuiz.questions.length, time_seconds: timeSeconds });
      setShowResult(true);
    }
  };

  const handleGenerate = async () => {
    if (!genTitle.trim() || !genText.trim()) { setGenError('Title and source text are required'); return; }
    setGenerating(true);
    setGenError('');
    try {
      const result = await api.study.generateQuiz({ title: genTitle, source_text: genText, num_questions: parseInt(genCount, 10), difficulty: genDifficulty });
      await loadQuizzes();
      if (result && result.id) {
        const full = await api.study.getQuiz(result.id);
        setActiveQuiz(full as typeof activeQuiz);
        setQuizIndex(0); setSelected(null); setAnswered([]); setScores([]); setShowResult(false); setTimeSeconds(0);
        setView('take');
      } else {
        setView('list');
      }
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : 'Generation failed');
    } finally {
      setGenerating(false);
    }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-purple-400" /></div>;

  // TAKE QUIZ VIEW
  if (view === 'take' && activeQuiz) {
    if (showResult) {
      const score = scores.filter(Boolean).length;
      const pct = Math.round((score / activeQuiz.questions.length) * 100);
      return (
        <div className="max-w-xl mx-auto text-center py-8">
          <div className="text-6xl mb-4">{pct >= 80 ? '🎉' : pct >= 60 ? '😊' : '💪'}</div>
          <h2 className="text-2xl font-bold mb-2">{pct >= 80 ? 'Excellent!' : pct >= 60 ? 'Good job!' : 'Keep practicing!'}</h2>
          <p className="text-white/50 mb-6">Score: <span className="text-white font-semibold">{score}/{activeQuiz.questions.length}</span> ({pct}%)</p>
          <div className="flex gap-3 justify-center">
            <button onClick={() => setView('list')} className="px-4 py-2 rounded-xl bg-white/10 text-sm hover:bg-white/15 text-white/70">Back to List</button>
            <button onClick={() => startQuiz(activeQuiz)} className="px-4 py-2 rounded-xl bg-purple-600/20 text-purple-300 text-sm hover:bg-purple-600/30 font-medium">
              <RotateCcw className="w-4 h-4 inline mr-1" />Retry
            </button>
          </div>
        </div>
      );
    }

    const q = activeQuiz.questions[quizIndex];
    const correctIdx = q.options.findIndex(o => o.isCorrect);
    const isAnswered = !!answered[quizIndex];

    return (
      <div className="max-w-xl mx-auto">
        <div className="flex items-center justify-between mb-4">
          <button onClick={() => setView('list')} className="text-white/40 hover:text-white/70 text-sm flex items-center gap-1"><ChevronLeft className="w-4 h-4" />Exit</button>
          <div className="text-sm text-white/50">
            {quizIndex + 1}/{activeQuiz.questions.length} · <Timer className="w-3.5 h-3.5 inline" /> {Math.floor(timeSeconds / 60)}:{String(timeSeconds % 60).padStart(2, '0')}
          </div>
        </div>
        {/* Progress */}
        <div className="h-1.5 bg-white/10 rounded-full mb-5 overflow-hidden">
          <div className="h-full bg-purple-500 rounded-full transition-all" style={{ width: `${((quizIndex + (isAnswered ? 1 : 0)) / activeQuiz.questions.length) * 100}%` }} />
        </div>
        <div className="bg-white/5 rounded-2xl p-5 mb-4">
          <p className="text-sm text-purple-400 mb-2">Q{quizIndex + 1}</p>
          <p className="text-base font-medium leading-relaxed">{q.question}</p>
        </div>
        <div className="space-y-2">
          {q.options.map((opt, i) => {
            let cls = 'bg-white/5 hover:bg-white/10 border-white/5';
            if (isAnswered) {
              if (i === correctIdx) cls = 'bg-green-500/20 border-green-500/40 text-green-200';
              else if (i === selected && i !== correctIdx) cls = 'bg-red-500/20 border-red-500/40 text-red-200';
              else cls = 'bg-white/5 border-white/5 opacity-50';
            }
            return (
              <button
                key={i}
                onClick={() => handleAnswer(i)}
                disabled={isAnswered}
                className={`w-full text-left px-4 py-3 rounded-xl border text-sm transition-all ${cls}`}
              >
                <span className="text-white/40 mr-2 text-xs">{String.fromCharCode(65 + i)}.</span>
                {opt.text}
              </button>
            );
          })}
        </div>
        {isAnswered && (
          <div className="mt-4">
            {q.explanation && (
              <div className="bg-blue-500/10 rounded-xl p-3 mb-3 text-sm text-blue-200 border border-blue-500/20">
                💡 {q.explanation}
              </div>
            )}
            <button onClick={handleNext} className="w-full py-2.5 rounded-xl bg-purple-600/20 text-purple-300 font-medium hover:bg-purple-600/30 transition-all">
              {quizIndex < activeQuiz.questions.length - 1 ? 'Next Question' : 'Finish Quiz'}
            </button>
          </div>
        )}
      </div>
    );
  }

  // GENERATE VIEW
  if (view === 'generate') {
    return (
      <div className="max-w-xl mx-auto">
        <button onClick={() => setView('list')} className="text-white/40 hover:text-white/70 text-sm flex items-center gap-1 mb-4"><ChevronLeft className="w-4 h-4" />Back</button>
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2"><Sparkles className="w-5 h-5 text-purple-400" /> Generate Quiz with AI</h2>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-white/50 mb-1 block">Quiz Title *</label>
            <input value={genTitle} onChange={e => setGenTitle(e.target.value)} className="w-full bg-white/10 rounded-xl px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50" placeholder="e.g. Chapter 3: Neural Networks" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Source Text * (paste your book/article content)</label>
            <textarea value={genText} onChange={e => setGenText(e.target.value)} rows={8} className="w-full bg-white/10 rounded-xl px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50 resize-none font-mono text-xs" placeholder="Paste text content here... (the more context, the better questions)" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-white/50 mb-1 block">Number of Questions</label>
              <select value={genCount} onChange={e => setGenCount(e.target.value)} className="w-full bg-[#1a1a1a] rounded-xl px-3 py-2 text-sm outline-none border border-white/10 text-white">
                {[5,8,10,12,15,20].map(n => <option key={n} value={n}>{n} questions</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-white/50 mb-1 block">Difficulty</label>
              <select value={genDifficulty} onChange={e => setGenDifficulty(e.target.value)} className="w-full bg-[#1a1a1a] rounded-xl px-3 py-2 text-sm outline-none border border-white/10 text-white">
                <option value="mixed">Mixed</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>
          {genError && <p className="text-red-400 text-xs bg-red-500/10 rounded-lg px-3 py-2">{genError}</p>}
          <button onClick={handleGenerate} disabled={generating || !genTitle.trim() || !genText.trim()} className="w-full py-2.5 rounded-xl bg-purple-600/20 text-purple-300 font-medium hover:bg-purple-600/30 disabled:opacity-50 transition-all flex items-center justify-center gap-2">
            {generating ? <><Loader2 className="w-4 h-4 animate-spin" />Generating…</> : <><Sparkles className="w-4 h-4" />Generate Quiz</>}
          </button>
        </div>
      </div>
    );
  }

  // LIST VIEW
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-white/80">Quiz Sets</h2>
        <button onClick={() => setView('generate')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 text-sm font-medium">
          <Sparkles className="w-4 h-4" /> Generate with AI
        </button>
      </div>
      {quizzes.length === 0 ? (
        <div className="text-center py-16 text-white/30">
          <Brain className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p>No quizzes yet. Generate one from your study material!</p>
        </div>
      ) : (
        <div className="space-y-2">
          {quizzes.map(q => (
            <div key={q.id} className="bg-white/5 rounded-xl p-4 flex items-center gap-3 border border-white/5">
              <div className="flex-1">
                <div className="font-medium text-sm">{q.title}</div>
                <div className="text-xs text-white/40 mt-0.5 flex items-center gap-3">
                  <span>{q.questionCount} questions</span>
                  {q.bestScorePct !== null && <span className="text-green-400">Best: {q.bestScorePct.toFixed(0)}%</span>}
                  {q.lastAttemptAt && <span>Last: {new Date(q.lastAttemptAt).toLocaleDateString()}</span>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => startQuiz(q)} className="px-3 py-1.5 rounded-lg bg-purple-600/20 text-purple-300 text-sm hover:bg-purple-600/30 font-medium">
                  <Zap className="w-3.5 h-3.5 inline mr-1" />Start
                </button>
                <button onClick={async () => { if (confirm('Delete this quiz?')) { await api.study.deleteQuiz(q.id); setQuizzes(qs => qs.filter(x => x.id !== q.id)); } }} className="p-1.5 rounded-lg hover:bg-red-500/10 text-white/30 hover:text-red-400">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// FLASHCARDS TAB
// ═══════════════════════════════════════════════════════════════════════════
function FlashcardsTab() {
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'list' | 'study' | 'generate'>('list');
  const [activeDeck, setActiveDeck] = useState<(FlashcardDeck & { cards: Flashcard[] }) | null>(null);
  const [studyCards, setStudyCards] = useState<Flashcard[]>([]);
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genTitle, setGenTitle] = useState('');
  const [genText, setGenText] = useState('');
  const [genCount, setGenCount] = useState('15');
  const [genError, setGenError] = useState('');

  const loadDecks = useCallback(async () => {
    try {
      const r = await api.study.listDecks();
      setDecks(r.decks);
    } catch { /* ignore */ } finally { setLoading(false); }
  }, []);

  useEffect(() => { loadDecks(); }, [loadDecks]);

  const startStudy = async (deck: FlashcardDeck) => {
    const dueR = await api.study.dueCards({ deck_id: deck.id, limit: 50 });
    if (dueR.cards.length === 0) {
      // No due cards — study all
      const full = await api.study.getDeck(deck.id);
      setActiveDeck(full as typeof activeDeck);
      setStudyCards(full.cards || []);
    } else {
      setStudyCards(dueR.cards);
    }
    setCardIndex(0);
    setFlipped(false);
    setView('study');
  };

  const handleRating = async (rating: 0 | 1 | 2 | 3) => {
    if (!studyCards[cardIndex]) return;
    await api.study.reviewCard(studyCards[cardIndex].id, rating);
    if (cardIndex < studyCards.length - 1) {
      setCardIndex(i => i + 1);
      setFlipped(false);
    } else {
      // Done
      await loadDecks();
      setView('list');
    }
  };

  const handleGenerate = async () => {
    if (!genTitle.trim() || !genText.trim()) { setGenError('Title and source text are required'); return; }
    setGenerating(true); setGenError('');
    try {
      await api.study.generateFlashcards({ title: genTitle, source_text: genText, num_cards: parseInt(genCount, 10) });
      await loadDecks();
      setView('list');
      setGenTitle(''); setGenText('');
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : 'Generation failed');
    } finally { setGenerating(false); }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-purple-400" /></div>;

  // STUDY VIEW
  if (view === 'study') {
    const card = studyCards[cardIndex];
    if (!card) return (
      <div className="text-center py-16">
        <CheckCircle2 className="w-10 h-10 text-green-400 mx-auto mb-3" />
        <p className="text-white/60">All cards reviewed!</p>
        <button onClick={() => setView('list')} className="mt-4 px-4 py-2 rounded-xl bg-white/10 text-sm text-white/70 hover:bg-white/15">Back to Decks</button>
      </div>
    );

    return (
      <div className="max-w-lg mx-auto">
        <div className="flex items-center justify-between mb-4">
          <button onClick={() => setView('list')} className="text-white/40 hover:text-white/70 text-sm flex items-center gap-1"><ChevronLeft className="w-4 h-4" />Exit</button>
          <span className="text-sm text-white/40">{cardIndex + 1}/{studyCards.length}</span>
        </div>
        {/* Progress */}
        <div className="h-1 bg-white/10 rounded-full mb-5 overflow-hidden">
          <div className="h-full bg-purple-500 rounded-full" style={{ width: `${(cardIndex / studyCards.length) * 100}%` }} />
        </div>
        {/* Card */}
        <div
          className="bg-white/5 rounded-2xl p-8 min-h-[200px] flex flex-col items-center justify-center cursor-pointer hover:bg-white/7 transition-all border border-white/5 mb-4"
          onClick={() => setFlipped(f => !f)}
        >
          {!flipped ? (
            <div className="text-center">
              <p className="text-xs text-purple-400 mb-3 uppercase tracking-wider">Front</p>
              <p className="text-lg font-medium leading-relaxed">{card.front}</p>
              {card.hint && <p className="text-xs text-white/30 mt-3">Hint: {card.hint}</p>}
              <p className="text-xs text-white/20 mt-4">Tap to reveal answer</p>
            </div>
          ) : (
            <div className="text-center">
              <p className="text-xs text-green-400 mb-3 uppercase tracking-wider">Back</p>
              <p className="text-base leading-relaxed text-white/90">{card.back}</p>
            </div>
          )}
        </div>
        {flipped && (
          <div className="grid grid-cols-4 gap-2">
            {[
              { rating: 0 as const, label: 'Again', color: 'bg-red-500/20 text-red-300 hover:bg-red-500/30', sub: '<1d' },
              { rating: 1 as const, label: 'Hard', color: 'bg-orange-500/20 text-orange-300 hover:bg-orange-500/30', sub: 'Hard' },
              { rating: 2 as const, label: 'Good', color: 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30', sub: 'Good' },
              { rating: 3 as const, label: 'Easy', color: 'bg-green-500/20 text-green-300 hover:bg-green-500/30', sub: 'Easy' },
            ].map(r => (
              <button key={r.rating} onClick={() => handleRating(r.rating)} className={`py-2.5 rounded-xl text-sm font-medium ${r.color} transition-all`}>
                {r.label}
                <div className="text-xs opacity-60">{r.sub}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // GENERATE VIEW
  if (view === 'generate') {
    return (
      <div className="max-w-xl mx-auto">
        <button onClick={() => setView('list')} className="text-white/40 hover:text-white/70 text-sm flex items-center gap-1 mb-4"><ChevronLeft className="w-4 h-4" />Back</button>
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2"><Sparkles className="w-5 h-5 text-purple-400" /> Generate Flashcards with AI</h2>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-white/50 mb-1 block">Deck Title *</label>
            <input value={genTitle} onChange={e => setGenTitle(e.target.value)} className="w-full bg-white/10 rounded-xl px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50" placeholder="e.g. JavaScript Concepts" />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Source Text * (paste your study material)</label>
            <textarea value={genText} onChange={e => setGenText(e.target.value)} rows={8} className="w-full bg-white/10 rounded-xl px-3 py-2 text-sm outline-none border border-white/10 focus:border-purple-500/50 resize-none font-mono text-xs" placeholder="Paste text content here..." />
          </div>
          <div>
            <label className="text-xs text-white/50 mb-1 block">Number of Cards</label>
            <select value={genCount} onChange={e => setGenCount(e.target.value)} className="w-full bg-[#1a1a1a] rounded-xl px-3 py-2 text-sm outline-none border border-white/10 text-white">
              {[10,15,20,25,30].map(n => <option key={n} value={n}>{n} flashcards</option>)}
            </select>
          </div>
          {genError && <p className="text-red-400 text-xs bg-red-500/10 rounded-lg px-3 py-2">{genError}</p>}
          <button onClick={handleGenerate} disabled={generating || !genTitle.trim() || !genText.trim()} className="w-full py-2.5 rounded-xl bg-purple-600/20 text-purple-300 font-medium hover:bg-purple-600/30 disabled:opacity-50 transition-all flex items-center justify-center gap-2">
            {generating ? <><Loader2 className="w-4 h-4 animate-spin" />Generating…</> : <><Sparkles className="w-4 h-4" />Generate Flashcards</>}
          </button>
        </div>
      </div>
    );
  }

  // LIST VIEW
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-white/80">Flashcard Decks</h2>
        <button onClick={() => setView('generate')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 text-sm font-medium">
          <Sparkles className="w-4 h-4" /> Generate with AI
        </button>
      </div>
      {decks.length === 0 ? (
        <div className="text-center py-16 text-white/30">
          <FlipHorizontal className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p>No flashcard decks yet. Generate one from your notes!</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {decks.map(d => (
            <div key={d.id} className="bg-white/5 rounded-xl p-4 border border-white/5">
              <div className="flex items-start justify-between mb-2">
                <div className="font-medium text-sm flex-1">{d.title}</div>
                <button onClick={async () => { if (confirm('Delete this deck?')) { await api.study.deleteDeck(d.id); setDecks(ds => ds.filter(x => x.id !== d.id)); } }} className="p-1 text-white/20 hover:text-red-400 ml-2">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-3 text-xs text-white/40 mb-3">
                <span>{d.cardCount} cards</span>
                {(d.dueCount || 0) > 0 && <span className="text-orange-400 font-medium">{d.dueCount} due</span>}
              </div>
              <button onClick={() => startStudy(d)} className="w-full py-1.5 rounded-lg bg-purple-600/20 text-purple-300 text-sm hover:bg-purple-600/30 font-medium flex items-center justify-center gap-1.5">
                {(d.dueCount || 0) > 0 ? <><Zap className="w-3.5 h-3.5" />Review {d.dueCount} Due</> : <><BookOpen className="w-3.5 h-3.5" />Study All</>}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// RESEARCH TAB
// ═══════════════════════════════════════════════════════════════════════════
function ResearchTab() {
  const [sessions, setSessions] = useState<StudyResearchSession[]>([]);
  const [activeSession, setActiveSession] = useState<StudyResearchSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [chatLoading, setChatLoading] = useState(false);
  const [input, setInput] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [showNew, setShowNew] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const loadSessions = useCallback(async () => {
    try {
      const r = await api.study.listResearch();
      setSessions(r.sessions);
    } catch { /* ignore */ } finally { setLoading(false); }
  }, []);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  useEffect(() => {
    if (activeSession) {
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
    }
  }, [activeSession?.messages.length, activeSession]);

  const selectSession = async (s: StudyResearchSession) => {
    const full = await api.study.getResearch(s.id);
    setActiveSession(full);
  };

  const createSession = async () => {
    const title = newTitle.trim() || 'Research Session';
    const session = await api.study.createResearch({ title });
    setSessions(prev => [session, ...prev]);
    setActiveSession({ ...session, messages: [] });
    setShowNew(false);
    setNewTitle('');
  };

  const sendMessage = async () => {
    if (!input.trim() || !activeSession || chatLoading) return;
    const msg = input.trim();
    setInput('');
    const userMsg: StudyResearchMessage = { role: 'user', content: msg, created_at: new Date().toISOString() };
    setActiveSession(s => s ? { ...s, messages: [...s.messages, userMsg] } : s);
    setChatLoading(true);
    try {
      const r = await api.study.chatResearch(activeSession.id, msg);
      setActiveSession(s => s ? { ...s, messages: [...s.messages, r.message] } : s);
      // Update session list title if it's the first message
      setSessions(prev => prev.map(x => x.id === activeSession.id ? { ...x, updatedAt: new Date().toISOString() } : x));
    } catch { /* ignore */ } finally { setChatLoading(false); }
  };

  return (
    <div className="flex gap-4 h-[calc(100vh-220px)] min-h-[400px]">
      {/* Sidebar */}
      <div className="w-56 flex-shrink-0 flex flex-col">
        <button onClick={() => setShowNew(v => !v)} className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 text-sm font-medium mb-3 w-full">
          <Plus className="w-4 h-4" /> New Research
        </button>
        {showNew && (
          <div className="mb-3">
            <input
              autoFocus
              value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') createSession(); if (e.key === 'Escape') setShowNew(false); }}
              className="w-full bg-white/10 rounded-lg px-2 py-1.5 text-xs outline-none border border-purple-500/30"
              placeholder="Research title…"
            />
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="w-4 h-4 animate-spin text-white/30" /></div>
        ) : sessions.length === 0 ? (
          <p className="text-xs text-white/30 text-center py-4">No research sessions yet</p>
        ) : (
          <div className="space-y-1 overflow-y-auto flex-1">
            {sessions.map(s => (
              <button
                key={s.id}
                onClick={() => selectSession(s)}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-all group flex items-start justify-between gap-1 ${
                  activeSession?.id === s.id ? 'bg-purple-600/20 text-purple-300' : 'text-white/50 hover:bg-white/5 hover:text-white/80'
                }`}
              >
                <span className="line-clamp-2 flex-1">{s.title}</span>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!confirm('Delete this research session?')) return;
                    await api.study.deleteResearch(s.id);
                    setSessions(prev => prev.filter(x => x.id !== s.id));
                    if (activeSession?.id === s.id) setActiveSession(null);
                  }}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-white/30 hover:text-red-400 flex-shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Chat area */}
      <div className="flex-1 flex flex-col bg-white/3 rounded-2xl border border-white/5 overflow-hidden">
        {!activeSession ? (
          <div className="flex-1 flex flex-col items-center justify-center text-white/30">
            <MessageSquare className="w-10 h-10 mb-3 opacity-30" />
            <p className="text-sm">Select or create a research session</p>
          </div>
        ) : (
          <>
            <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
              <div className="text-sm font-medium">{activeSession.title}</div>
              <span className="text-xs text-white/30 flex items-center gap-1"><Brain className="w-3.5 h-3.5" />Research Agent</span>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {activeSession.messages.length === 0 && (
                <div className="text-center text-white/30 text-sm py-8">
                  <Sparkles className="w-6 h-6 mx-auto mb-2 opacity-40" />
                  Ask anything — research topics, explain concepts, summarize material...
                </div>
              )}
              {activeSession.messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                    m.role === 'user' ? 'bg-purple-600/20 text-white' : 'bg-white/5 text-white/90'
                  }`}>
                    {m.role === 'assistant' ? <ChatMarkdown>{m.content}</ChatMarkdown> : <p>{m.content}</p>}
                  </div>
                </div>
              ))}
              {chatLoading && (
                <div className="flex justify-start">
                  <div className="bg-white/5 rounded-2xl px-4 py-3">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
            <div className="p-3 border-t border-white/5">
              <div className="flex gap-2">
                <input
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
                  placeholder="Ask about a topic, request an explanation, summarize content..."
                  className="flex-1 bg-white/10 rounded-xl px-4 py-2.5 text-sm outline-none border border-white/10 focus:border-purple-500/30 placeholder-white/30"
                  disabled={chatLoading}
                />
                <button onClick={sendMessage} disabled={chatLoading || !input.trim()} className="p-2.5 rounded-xl bg-purple-600/20 text-purple-300 hover:bg-purple-600/30 disabled:opacity-40 transition-all">
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// STATS TAB
// ═══════════════════════════════════════════════════════════════════════════
function StatsTab() {
  const [stats, setStats] = useState<StudyStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.study.stats().then(r => { setStats(r); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-purple-400" /></div>;
  if (!stats) return <div className="text-center text-white/30 py-12">Failed to load stats</div>;

  const maxMinutes = Math.max(...stats.recentActivity.map(a => a.minutes), 1);

  return (
    <div className="space-y-5">
      {/* Top stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { icon: <BookMarked className="w-5 h-5 text-purple-400" />, label: 'Subjects', value: stats.subjects },
          { icon: <Clock className="w-5 h-5 text-blue-400" />, label: 'Study Time', value: formatMinutes(stats.totalMinutes) },
          { icon: <Brain className="w-5 h-5 text-orange-400" />, label: 'Quiz Sets', value: stats.quizSets },
          { icon: <FlipHorizontal className="w-5 h-5 text-green-400" />, label: 'Flashcards', value: stats.flashcards },
        ].map((s, i) => (
          <div key={i} className="bg-white/5 rounded-xl p-4 border border-white/5">
            <div className="mb-2">{s.icon}</div>
            <div className="text-xl font-bold">{s.value}</div>
            <div className="text-xs text-white/40">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Streak & due cards */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white/5 rounded-xl p-4 border border-white/5 flex items-center gap-3">
          <Flame className="w-8 h-8 text-orange-400" />
          <div>
            <div className="text-2xl font-bold">{stats.currentStreak}</div>
            <div className="text-xs text-white/40">Day streak</div>
          </div>
        </div>
        <div className="bg-white/5 rounded-xl p-4 border border-white/5 flex items-center gap-3">
          <Zap className="w-8 h-8 text-yellow-400" />
          <div>
            <div className="text-2xl font-bold">{stats.dueFlashcards}</div>
            <div className="text-xs text-white/40">Cards due for review</div>
          </div>
        </div>
      </div>

      {/* Activity chart */}
      {stats.recentActivity.length > 0 && (
        <div className="bg-white/5 rounded-xl p-4 border border-white/5">
          <h3 className="text-sm font-semibold mb-4 text-white/70">Study Activity (Last 30 Days)</h3>
          <div className="flex items-end gap-1 h-24">
            {stats.recentActivity.map((a, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-1" title={`${a.session_date}: ${a.minutes}m`}>
                <div
                  className="w-full rounded-sm bg-purple-500 opacity-70 hover:opacity-100 transition-opacity"
                  style={{ height: `${Math.max(4, (a.minutes / maxMinutes) * 88)}px` }}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-between text-xs text-white/20 mt-1">
            <span>{stats.recentActivity[0]?.session_date}</span>
            <span>{stats.recentActivity[stats.recentActivity.length - 1]?.session_date}</span>
          </div>
        </div>
      )}

      {/* Summary text */}
      <div className="bg-white/5 rounded-xl p-4 border border-white/5 text-sm text-white/60">
        <p>Total study sessions: <span className="text-white">{stats.totalSessions}</span></p>
        <p className="mt-1">Total time studied: <span className="text-white">{formatMinutes(stats.totalMinutes)}</span></p>
      </div>
    </div>
  );
}
