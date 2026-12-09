'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AuthGuard from '@/components/AuthGuard';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import Toolbar from '@/components/Toolbar';
import ProjectTaskTable from '@/components/ProjectTaskTable';
import CalendarView from '@/components/CalendarView';
import KanbanView from '@/components/KanbanView';
import AddTaskModal from '@/components/AddTaskModal';
import SmartGroupedProjectView from '@/components/SmartGroupedProjectView';
import TodayFocusView from '@/components/TodayFocusView';
import SmartReminder from '@/components/SmartReminder';
import DocumentView from '@/components/DocumentView';
import FolderView from '@/components/FolderView';
import TaskDetailModal from '@/components/TaskDetailModal';
import ShareModal from '@/components/ShareModal';
import CategoryMembersModal from '@/components/CategoryMembersModal';
import ConfirmModal from '@/components/ConfirmModal';
import PreviewDashboard from '@/components/PreviewDashboard';
import EisenhowerMatrix from '@/components/EisenhowerMatrix';
import DeadlineView from '@/components/DeadlineView';
import GanttView from '@/components/GanttView';
import { CheckCircle2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace-context';
import { useAuth } from '@/lib/auth-context';
import { useEntityChangeListener } from '@/lib/use-entity-change';
import { Task, Category, CategoryDropAction, ColumnConfig, FilterConfig, SortConfig, ViewMode, AssignableUser } from '@/types';
import {
  NATIVE_TASK_FIELDS,
  scopeKey,
  getLayoutForScopeApi,
  setLayoutForScopeApi,
  buildAllTasksColumns as _buildAllTasksColumns,
  normalizeToNativeOrder,
  migrateColumns,
} from '@/lib/column-layouts';
import { formatTodayDMY, formatTomorrowDMY, formatVnNow, formatVnTodayDMY, formatVnTomorrowDMY } from '@/lib/task-buckets';

function isCategoryUnderAncestor(flat: Category[], nodeId: string, ancestorId: string): boolean {
  let cur: Category | undefined = flat.find((c) => c.id === nodeId);
  while (cur) {
    const pid = cur.parent_id;
    if (!pid) break;
    if (pid === ancestorId) return true;
    cur = flat.find((c) => c.id === pid);
  }
  return false;
}

function getTaskCustomFieldValue(task: Task, customKey: string): string {
  const uuid = customKey.replace(/^custom:/, '');
  return task.custom_fields?.[uuid] ?? '';
}

function setTaskCustomFieldValue(task: Task, customKey: string, value: string): Record<string, string> {
  const uuid = customKey.replace(/^custom:/, '');
  return { ...(task.custom_fields || {}), [uuid]: value };
}

function getPersistedViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'today';
  let raw = localStorage.getItem('mavernote_view_mode');
  if (raw === 'table') {
    raw = 'project';
    try { localStorage.setItem('mavernote_view_mode', 'project'); } catch { /* ignore */ }
  }
  const stored = raw as ViewMode | null;
  if (stored && ['project', 'today', 'calendar', 'kanban', 'preview', 'matrix', 'deadline', 'gantt', 'completed'].includes(stored)) return stored;
  return 'today';
}

export default function WorkspacePage() {
  return (
    <AuthGuard>
      <WorkspaceInner />
    </AuthGuard>
  );
}

function WorkspaceInner() {
  const params = useParams<{ username: string; wsSlug: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { workspaces, currentWorkspace, switchWorkspace, refreshWorkspaces } = useWorkspace();

  /** Stale-response guard: ignore getBySlug result if user navigated to another workspace URL */
  const resolveUrlKeyRef = useRef('');
  /** Dedupe in-flight fetch for the same owner/workspace slug pair */
  const inFlightKeyRef = useRef<string | null>(null);

  useEffect(() => {
    inFlightKeyRef.current = null;
  }, [params.username, params.wsSlug]);

  // Resolve workspace from URL (owner slug + workspace slug). AuthGuard allows this route before currentWorkspace exists.
  useEffect(() => {
    if (!params.username || !params.wsSlug) return;

    const ownerSeg = String(params.username);
    const wsSeg = String(params.wsSlug);
    const key = `${ownerSeg}/${wsSeg}`;
    resolveUrlKeyRef.current = key;

    const match = workspaces.find(
      (w) => w.slug === wsSeg && w.owner_slug === ownerSeg
    );
    if (match) {
      inFlightKeyRef.current = null;
      if (!currentWorkspace || currentWorkspace.id !== match.id) {
        switchWorkspace(match);
      }
      return;
    }

    if (
      currentWorkspace &&
      currentWorkspace.slug === wsSeg &&
      currentWorkspace.owner_slug === ownerSeg
    ) {
      return;
    }

    if (inFlightKeyRef.current === key) {
      return;
    }

    inFlightKeyRef.current = key;

    api.workspaces.getBySlug(ownerSeg, wsSeg)
      .then((ws) => {
        if (resolveUrlKeyRef.current !== key) return;
        switchWorkspace(ws);
        refreshWorkspaces();
      })
      .catch(() => {
        if (resolveUrlKeyRef.current !== key) return;
        inFlightKeyRef.current = null;
        router.replace('/workspaces');
      });
  }, [params.username, params.wsSlug, workspaces, currentWorkspace, router, refreshWorkspaces, switchWorkspace]);

  const workspaceId = currentWorkspace?.id ?? '';
  const userId = user?.id ?? '';

  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [viewMode, setViewModeRaw] = useState<ViewMode>(getPersistedViewMode);
  const [columns, setColumnsRaw] = useState<ColumnConfig[]>(NATIVE_TASK_FIELDS);
  const [filters, setFilters] = useState<FilterConfig[]>([]);
  const [sort, setSort] = useState<SortConfig | null>(null);
  const [groupBy, setGroupBy] = useState<string | null>(null);
  const [completedSort, setCompletedSort] = useState<SortConfig | null>(null);
  const [rowHeight, setRowHeight] = useState<'compact' | 'default' | 'comfortable'>('default');
  const [showAddTask, setShowAddTask] = useState(false);
  const [stats, setStats] = useState<{ total: number; completed: number; inProgress: number; stalled: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const [taskDetailId, setTaskDetailId] = useState<string | null>(null);
  const [taskDetailOverride, setTaskDetailOverride] = useState<Task | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [manageMembersCategoryId, setManageMembersCategoryId] = useState<string | null>(null);
  const [undoInFlight, setUndoInFlight] = useState(false);
  const [deleteTaskConfirmId, setDeleteTaskConfirmId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const undoStack = useRef<Array<{ label: string; undo: () => Promise<void> }>>([]);

  const [adhdMode, setAdhdModeRaw] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const v = localStorage.getItem('mavernote_adhd_mode');
    return v === null ? true : v === 'true';
  });
  const [listMode, setListModeRaw] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('mavernote_list_mode') === 'true';
  });
  const [hideCompleted, setHideCompletedRaw] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const v = localStorage.getItem('mavernote_hide_completed');
    return v === null ? true : v === 'true';
  });

  const setAdhdMode = useCallback((v: boolean) => {
    setAdhdModeRaw(v);
    try { localStorage.setItem('mavernote_adhd_mode', String(v)); } catch { /* ignore */ }
  }, []);

  const setListMode = useCallback((v: boolean) => {
    setListModeRaw(v);
    try { localStorage.setItem('mavernote_list_mode', String(v)); } catch { /* ignore */ }
  }, []);

  const setHideCompleted = useCallback((v: boolean) => {
    setHideCompletedRaw(v);
    try { localStorage.setItem('mavernote_hide_completed', String(v)); } catch { /* ignore */ }
  }, []);

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeRaw(mode);
    try { localStorage.setItem('mavernote_view_mode', mode); } catch { /* ignore */ }
  }, []);

  const selectedCat = useMemo(
    () => categories.find((c) => c.id === selectedCategory) ?? null,
    [categories, selectedCategory]
  );

  const currentScope = useMemo(
    () => scopeKey(selectedCategory, selectedCat?.type),
    [selectedCategory, selectedCat?.type]
  );

  // Load columns from API when workspace/scope changes
  useEffect(() => {
    let cancelled = false;
    const loadColumns = async () => {
      if (!workspaceId) {
        setColumnsRaw(NATIVE_TASK_FIELDS);
        return;
      }
      let cols: ColumnConfig[];
      if (currentScope === 'all') {
        // Master Hub: always use NATIVE_TASK_FIELDS canonical order so columns
        // match project views. Saved visibility/width settings are preserved;
        // custom columns from the saved layout are appended at the end.
        const saved = await getLayoutForScopeApi(workspaceId, 'all');
        // normalizeToNativeOrder puts native fields first in canonical order,
        // then appends any custom (non-native) columns from `saved`.
        cols = normalizeToNativeOrder(saved.length > 0 ? saved : [...NATIVE_TASK_FIELDS]);
      } else {
        cols = await getLayoutForScopeApi(workspaceId, currentScope);
      }
      if (!cancelled) setColumnsRaw(cols);
    };
    loadColumns();
    return () => { cancelled = true; };
  }, [currentScope, workspaceId]);

  const setColumns = useCallback(
    (next: ColumnConfig[] | ((prev: ColumnConfig[]) => ColumnConfig[])) => {
      setColumnsRaw((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        // Save to API if workspace is available, otherwise just update state
        if (workspaceId) {
          setLayoutForScopeApi(workspaceId, currentScope, resolved).catch(() => {
            // Silently ignore API errors - columns are still saved to localStorage
          });
        }
        return resolved;
      });
    },
    [currentScope, workspaceId]
  );

  const isAllTasks = selectedCategory === null;
  const isDocumentCategory = selectedCat?.type === 'document';
  const isFolderCategory = selectedCat?.type === 'folder' || selectedCat?.type === 'section';

  const projectNames = useMemo(
    () => categories.filter((c) => c.type === 'project').map((c) => c.name),
    [categories]
  );

  const [assignableUsers, setAssignableUsers] = useState<AssignableUser[]>([]);
  useEffect(() => {
    if (!workspaceId) return;
    api.workspaces.assignableUsers(workspaceId)
      .then(setAssignableUsers)
      .catch(() => setAssignableUsers([]));
  }, [workspaceId]);

  const pushUndo = useCallback((label: string, undoFn: () => Promise<void>) => {
    undoStack.current.push({ label, undo: undoFn });
    if (undoStack.current.length > 50) undoStack.current.shift();
  }, []);

  const loadEpoch = useRef(0);

  const loadData = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false);
      setCategories([]);
      setStats({ total: 0, completed: 0, inProgress: 0, stalled: 0 });
      setTasks([]);
      return;
    }
    const epoch = ++loadEpoch.current;
    try {
      const [catsData, statsData] = await Promise.all([
        api.categories.list(workspaceId),
        api.stats(workspaceId),
      ]);
      if (epoch !== loadEpoch.current) return;
      setCategories(catsData);
      setStats(statsData);

      const extraParams: Record<string, string> = { limit: '500' };
      if (searchQuery) extraParams.search = searchQuery;

      if (isAllTasks) {
        const allTasks = await api.tasks.list(workspaceId, extraParams);
        if (epoch !== loadEpoch.current) return;
        setTasks(allTasks);
      } else if (selectedCategory) {
        const cat = catsData.find((c) => c.id === selectedCategory);
        if (cat && cat.type === 'project') {
          const projectTasks = await api.tasks.list(workspaceId, { work_for: cat.name, ...extraParams });
          if (epoch !== loadEpoch.current) return;
          setTasks(projectTasks);
        } else if (cat && (cat.type === 'folder' || cat.type === 'section')) {
          const folderTasks = await api.tasks.list(workspaceId, { category_id: selectedCategory, ...extraParams });
          if (epoch !== loadEpoch.current) return;
          setTasks(folderTasks);
        } else {
          setTasks([]);
        }
      }
    } catch (err) {
      console.error('Failed to load data:', err);
    } finally {
      if (epoch === loadEpoch.current) setLoading(false);
    }
  }, [selectedCategory, isAllTasks, workspaceId, searchQuery]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEntityChangeListener((msg) => {
    if (msg.entity_type === 'task' || msg.entity_type === 'category') loadData();
  });

  useEffect(() => {
    if (viewMode === 'today' && groupBy) setGroupBy(null);
  }, [viewMode, groupBy]);

  // SmartReminder task-click: focus + open detail panel
  useEffect(() => {
    const handler = (e: Event) => {
      const taskId = (e as CustomEvent<string>).detail;
      setFocusTaskId(taskId);
      setTaskDetailId(taskId);
    };
    window.addEventListener('smart-reminder:focus-task', handler);
    return () => window.removeEventListener('smart-reminder:focus-task', handler);
  }, []);

  const loadDataRef = useRef(loadData);
  useEffect(() => {
    loadDataRef.current = loadData;
  }, [loadData]);

  useEffect(() => {
    const handler = async (e: KeyboardEvent) => {
      if (!((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey)) return;
      const el = document.activeElement as HTMLElement | null;
      if (el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT') return;
      if (el?.isContentEditable) return;
      e.preventDefault();
      if (undoInFlight) return;
      const entry = undoStack.current.pop();
      if (!entry) return;
      setUndoInFlight(true);
      try {
        await entry.undo();
        await loadDataRef.current();
      } catch (err) {
        console.error('Undo failed:', err);
      } finally {
        setUndoInFlight(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undoInFlight]);

  const handleUpdateTask = async (id: string, data: Partial<Task>) => {
    const prev = tasks.find((t) => t.id === id);
    try {
      const updated = await api.tasks.update(id, data);
      setTasks((list) => list.map((t) => (t.id === id ? updated : t)));
      setTaskDetailOverride((cur) => (cur?.id === id ? updated : cur));
      const statsData = await api.stats(workspaceId);
      setStats(statsData);
      if (prev) {
        const inverseData: Partial<Task> = {};
        for (const key of Object.keys(data) as (keyof Task)[]) {
          (inverseData as Record<string, unknown>)[key] = prev[key];
        }
        pushUndo(`Update task "${prev.title}"`, () => api.tasks.update(id, inverseData).then(() => {}));
      }
    } catch (err) {
      console.error('Failed to update task:', err);
      throw err;
    }
  };

  const handleReorderTasks = (orderedIds: string[]) => {
    setTasks((prev) => {
      const idsSet = new Set(orderedIds);
      const slots: number[] = [];
      prev.forEach((t, i) => { if (idsSet.has(t.id)) slots.push(i); });
      const result = [...prev];
      orderedIds.forEach((id, ri) => {
        const task = prev.find((t) => t.id === id);
        if (task && slots[ri] !== undefined) result[slots[ri]] = task;
      });
      return result;
    });
    api.tasks.reorder(orderedIds, workspaceId).catch(console.error);
  };

  const handleUpdateCustomField = async (taskId: string, customKey: string, value: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const newCf = setTaskCustomFieldValue(task, customKey, value);
    await handleUpdateTask(taskId, { custom_fields: newCf } as Partial<Task>);
  };

  const handleDeleteTask = async (id: string) => {
    setDeleteTaskConfirmId(id);
  };

  const handleDeleteTaskConfirmed = async (id: string) => {
    setDeleteTaskConfirmId(null);
    const snapshot = tasks.find((t) => t.id === id);
    try {
      await api.tasks.delete(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
      const statsData = await api.stats(workspaceId);
      setStats(statsData);
      if (snapshot) {
        pushUndo(`Delete task "${snapshot.title}"`, async () => {
          await api.tasks.create({
            title: snapshot.title,
            priority: snapshot.priority,
            status: snapshot.status,
            time_to_do: snapshot.time_to_do,
            work_for: snapshot.work_for,
            assignees: snapshot.assignees ?? '',
            notes: snapshot.notes,
            estimate_deadline: snapshot.estimate_deadline,
            end_date: snapshot.end_date,
            overdue: snapshot.overdue,
            documents: snapshot.documents,
            result: snapshot.result,
            external_links: snapshot.external_links,
            description: snapshot.description,
            category_id: snapshot.category_id,
            custom_fields: snapshot.custom_fields,
            workspace_id: workspaceId,
          });
        });
      }
    } catch (err) {
      console.error('Failed to delete task:', err);
    }
  };

  const handleBulkDeleteTasks = async (ids: string[]) => {
    try {
      await Promise.all(ids.map((id) => api.tasks.delete(id)));
      setTasks((prev) => prev.filter((t) => !ids.includes(t.id)));
      const statsData = await api.stats(workspaceId);
      setStats(statsData);
    } catch (err) {
      console.error('Failed to bulk delete:', err);
    }
  };

  const handleNavigateToTask = useCallback((taskId: string) => {
    setViewMode('project');
    setGroupBy(null);
    setFocusTaskId(taskId);
    setTimeout(() => {
      const row = document.querySelector(`[data-task-id="${taskId}"]`);
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.add('task-row-highlight');
        setTimeout(() => row.classList.remove('task-row-highlight'), 2000);
      }
    }, 200);
  }, []);

  const taskDetailTask = useMemo(
    () => tasks.find((t) => t.id === taskDetailId) ?? (taskDetailOverride?.id === taskDetailId ? taskDetailOverride : null),
    [tasks, taskDetailId, taskDetailOverride]
  );

  const handleOpenTaskFromLink = useCallback(async (taskId: string) => {
    const existing = tasks.find((t) => t.id === taskId);
    if (existing) {
      setTaskDetailOverride(null);
      setTaskDetailId(taskId);
      return;
    }
    try {
      const task = await api.tasks.get(taskId);
      setTaskDetailOverride(task);
      setTaskDetailId(taskId);
    } catch (err) {
      console.error('Failed to open linked task:', err);
    }
  }, [tasks]);

  const handleOpenDocFromLink = useCallback(async (docId: string) => {
    router.push(`/documents?doc=${encodeURIComponent(docId)}`);
  }, [router]);

  const handleAddTask = async (data: Partial<Task>) => {
    try {
      const newTask = await api.tasks.create({ ...data, workspace_id: workspaceId });
      setTasks((prev) => [...prev, newTask]);
      setShowAddTask(false);
      const statsData = await api.stats(workspaceId);
      setStats(statsData);
      pushUndo(`Create task "${newTask.title}"`, () => api.tasks.delete(newTask.id).then(() => {}));
    } catch (err) {
      console.error('Failed to create task:', err);
    }
  };

  const handleCreateCategoryItem = async (params: {
    name: string;
    type: Category['type'];
    parent_id: string | null;
  }) => {
    try {
      const created = await api.categories.create({
        name: params.name,
        type: params.type,
        parent_id: params.parent_id,
        workspace_id: workspaceId,
      });
      const [catsData, statsData] = await Promise.all([api.categories.list(workspaceId), api.stats(workspaceId)]);
      setCategories(catsData);
      setStats(statsData);
      setSelectedCategory(created.id);
    } catch (err) {
      console.error('Failed to create category:', err);
    }
  };

  const handleRenameCategory = async (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const prev = categories.find((c) => c.id === id);
    if (!prev || prev.name === trimmed) return;
    try {
      await api.categories.update(id, { name: trimmed });
      await loadData();
    } catch (err) {
      console.error('Failed to rename category:', err);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      await api.categories.delete(id);
      if (selectedCategory === id) setSelectedCategory(null);
      await loadData();
    } catch (err) {
      console.error('Failed to delete category:', err);
      throw err;
    }
  };

  const handleCategoryTreeDrop = async (dragId: string, action: CategoryDropAction) => {
    try {
      const all = await api.categories.list(workspaceId);
      const drag = all.find((c) => c.id === dragId);
      if (!drag) return;

      if (action.kind === 'root') {
        const roots = all
          .filter((c) => c.parent_id === null && c.id !== dragId)
          .sort((a, b) => a.sort_order - b.sort_order);
        const ids = roots.map((c) => c.id);
        ids.push(dragId);
        await api.categories.update(dragId, { parent_id: null });
        await Promise.all(ids.map((cid, i) => api.categories.update(cid, { sort_order: i })));
        await loadData();
        return;
      }

      if (action.kind === 'into') {
        const parent = all.find((c) => c.id === action.parentId);
        if (!parent || !['section', 'folder'].includes(parent.type)) return;
        if (parent.type === 'folder' && drag.type === 'section') return;
        if (isCategoryUnderAncestor(all, action.parentId, dragId)) return;
        if (drag.parent_id === action.parentId) return;

        const children = all.filter((c) => c.parent_id === action.parentId && c.id !== dragId);
        const maxOrder = children.length ? Math.max(...children.map((c) => c.sort_order)) : -1;
        await api.categories.update(dragId, { parent_id: action.parentId, sort_order: maxOrder + 1 });
        await loadData();
        return;
      }

      const ref = all.find((c) => c.id === action.siblingId);
      if (!ref) return;
      if (isCategoryUnderAncestor(all, ref.id, dragId)) return;

      const newParentId = ref.parent_id;
      const parentMeta = newParentId ? all.find((c) => c.id === newParentId) : null;
      if (parentMeta?.type === 'folder' && drag.type === 'section') return;

      const siblings = all
        .filter((c) => c.parent_id === newParentId && c.id !== dragId)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
      const orderedIds = siblings.map((c) => c.id);
      const refIdx = orderedIds.indexOf(ref.id);
      if (refIdx < 0) return;
      const insertAt = action.kind === 'before' ? refIdx : refIdx + 1;
      orderedIds.splice(insertAt, 0, dragId);

      await api.categories.update(dragId, { parent_id: newParentId });
      await Promise.all(orderedIds.map((cid, i) => api.categories.update(cid, { sort_order: i })));
      await loadData();
    } catch (err) {
      console.error('Failed to move category:', err);
    }
  };

  const handleQuickAddTaskBelow = async (afterTaskId: string) => {
    if (isDocumentCategory || isFolderCategory) return;
    try {
      let listParams: Record<string, string> | undefined;
      const createPayload: Partial<Task> = {
        title: 'Draft Action Item',
        priority: 'Normal',
        status: 'Todo',
        time_to_do: '',
        notes: '',
        estimate_deadline: '',
        end_date: '',
        overdue: 'Normal',
        documents: '',
        result: '',
        external_links: '',
        description: '',
      };

      if (isAllTasks) {
        listParams = undefined;
        createPayload.work_for = '';
        createPayload.category_id = null;
      } else if (selectedCat?.type === 'project') {
        listParams = { work_for: selectedCat.name };
        createPayload.work_for = selectedCat.name;
        createPayload.category_id = null;
      } else if (selectedCat && (selectedCat.type === 'folder' || selectedCat.type === 'section') && selectedCategory) {
        listParams = { category_id: selectedCategory };
        createPayload.category_id = selectedCategory;
        createPayload.work_for = '';
      } else {
        return;
      }

      const scoped = await api.tasks.list(workspaceId, { limit: '500', ...listParams });
      const newTask = await api.tasks.create({ ...createPayload, workspace_id: workspaceId });
      const ids = scoped.map((t) => t.id);
      const idx = ids.indexOf(afterTaskId);
      if (idx >= 0) ids.splice(idx + 1, 0, newTask.id);
      else ids.push(newTask.id);
      await api.tasks.reorder(ids, workspaceId);
      await loadData();
    } catch (err) {
      console.error('Failed to quick-add task:', err);
    }
  };

  const handleQuickAddTask = async () => {
    if (isDocumentCategory || isFolderCategory) return;
    try {
      const newTask = await api.tasks.create({ ...scopedTaskPayload(), workspace_id: workspaceId });
      await loadData();
      setFocusTaskId(newTask.id);
      pushUndo(`Create task "${newTask.title}"`, () => api.tasks.delete(newTask.id).then(() => {}));
    } catch (err) {
      console.error('Failed to add task:', err);
    }
  };

  const handleAddSubtask = async (parentTaskId: string) => {
    try {
      const parent = tasks.find(t => t.id === parentTaskId);
      const newTask = await api.tasks.create({
        workspace_id: workspaceId,
        title: 'Draft Subtask',
        parent_task_id: parentTaskId,
        category_id: parent?.category_id ?? null,
        status: 'Todo',
        priority: 'Normal',
      });
      await loadData();
      setTaskDetailId(newTask.id);
    } catch (err) {
      console.error('Failed to add subtask:', err);
    }
  };

  const selectedProjectName = selectedCat?.type === 'project' ? selectedCat.name : undefined;
  const scopedTaskPayload = useCallback((): Partial<Task> => {
    const payload: Partial<Task> = {
      title: 'Draft Action Item',
      priority: 'Normal',
      status: 'Todo',
    };
    if (isAllTasks) {
      payload.category_id = null;
    } else if (selectedProjectName !== undefined) {
      payload.work_for = selectedProjectName;
    } else if (selectedCategory) {
      payload.category_id = selectedCategory;
    }
    return payload;
  }, [isAllTasks, selectedProjectName, selectedCategory]);

  const handleAddInBucket = async (bucket: 'today' | 'upcoming') => {
    if (isDocumentCategory || isFolderCategory) return;
    const payload: Partial<Task> = { ...scopedTaskPayload() };
    payload.start_datetime = bucket === 'today' ? formatVnNow() : (formatVnTomorrowDMY() + ' 09:00');
    try {
      const newTask = await api.tasks.create({ ...payload, workspace_id: workspaceId });
      await loadData();
      setFocusTaskId(newTask.id);
      pushUndo(`Create task "${newTask.title}"`, () => api.tasks.delete(newTask.id).then(() => {}));
    } catch (err) {
      console.error('Failed to add task in group:', err);
    }
  };

  const handleQuickCapture = async (taskData: Partial<Task>) => {
    if (isDocumentCategory || isFolderCategory) return;
    const scoped = scopedTaskPayload();
    const payload: Partial<Task> = {
      ...scoped,
      ...taskData,
      ...(scoped.work_for ? { work_for: taskData.work_for || scoped.work_for } : {}),
      ...(scoped.category_id ? { category_id: scoped.category_id } : {}),
      title: (taskData.title || 'Draft Action Item').trim(),
      start_datetime: formatVnNow(),
    };
    try {
      const newTask = await api.tasks.create({ ...payload, workspace_id: workspaceId });
      await loadData();
      setFocusTaskId(newTask.id);
      pushUndo(`Create task "${newTask.title}"`, () => api.tasks.delete(newTask.id).then(() => {}));
    } catch (err) {
      console.error('Quick capture failed:', err);
    }
  };

  const handleDuplicateCategory = async (id: string) => {
    try {
      const cat = categories.find((c) => c.id === id);
      if (!cat) return;
      let name = `${cat.name} (copy)`;
      let n = 2;
      while (categories.some((c) => c.name === name)) {
        name = `${cat.name} (copy ${n})`;
        n += 1;
      }
      const created = await api.categories.create({
        name,
        type: cat.type,
        parent_id: cat.parent_id,
        workspace_id: workspaceId,
      });
      setSelectedCategory(created.id);
      await loadData();
    } catch (err) {
      console.error('Failed to duplicate category:', err);
    }
  };

  const getFieldValue = useCallback((t: Task, field: string): string => {
    if (field.startsWith('custom:')) return getTaskCustomFieldValue(t, field);
    return String((t as unknown as Record<string, unknown>)[field] ?? '');
  }, []);

  const filteredTasks = useMemo(() => {
    let result = [...tasks];
    filters.forEach((f) => {
      if (f.value) {
        result = result.filter((t) => {
          const val = getFieldValue(t, f.field);
          if (f.operator === 'equals') return val === f.value;
          if (f.operator === 'contains') return val.includes(f.value);
          if (f.operator === 'not_equals') return val !== f.value;
          return true;
        });
      }
    });
    if (sort) {
      result.sort((a, b) => {
        const aVal = getFieldValue(a, sort.field);
        const bVal = getFieldValue(b, sort.field);
        const cmp = aVal.localeCompare(bVal);
        return sort.direction === 'asc' ? cmp : -cmp;
      });
    }
    return result;
  }, [tasks, filters, sort, getFieldValue]);

  // Project view respects the "Hide Completed" view setting; other views keep the full list.
  const projectViewTasks = useMemo(() => {
    if (!hideCompleted) return filteredTasks;
    return filteredTasks.filter((t) => t.status !== 'Completed');
  }, [filteredTasks, hideCompleted]);

  // The Completed tab is an independent view — it intentionally ignores the
  // Project tab's Filter panel so tasks don't silently disappear when switching tabs.
  const completedTasks = useMemo(() => {
    const result = tasks.filter((t) => t.status === 'Completed');
    if (completedSort) {
      result.sort((a, b) => {
        const aVal = getFieldValue(a, completedSort.field);
        const bVal = getFieldValue(b, completedSort.field);
        const cmp = aVal.localeCompare(bVal);
        return completedSort.direction === 'asc' ? cmp : -cmp;
      });
    }
    return result;
  }, [tasks, completedSort, getFieldValue]);

  const groupedTasks = useMemo(() => {
    if (!groupBy) return null;
    const groups = new Map<string, Task[]>();
    projectViewTasks.forEach((t) => {
      const key = getFieldValue(t, groupBy) || 'Unset';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    });
    return groups;
  }, [projectViewTasks, groupBy, getFieldValue]);

  const selectedCatName = useMemo(() => {
    if (!selectedCategory) return 'Master Hub';
    return categories.find((c) => c.id === selectedCategory)?.name || '';
  }, [selectedCategory, categories]);

  const aiView = useMemo(() => {
    if (isDocumentCategory) return 'document' as const;
    if (isFolderCategory) return 'folder_browser' as const;
    if (viewMode === 'calendar') return 'tasks_calendar' as const;
    if (viewMode === 'kanban') return 'tasks_kanban' as const;
    if (viewMode === 'today') return 'tasks_today' as const;
    if (viewMode === 'preview') return 'tasks_project' as const;
    if (viewMode === 'matrix') return 'tasks_project' as const;
    return 'tasks_project' as const;
  }, [isDocumentCategory, isFolderCategory, viewMode]);

  const currentViewConfig = useMemo<Record<string, unknown>>(() => ({
    viewMode, filters, sort, groupBy, columns,
  }), [viewMode, filters, sort, groupBy, columns]);

  const handleLoadView = useCallback((config: Record<string, unknown>) => {
    if (config.filters && Array.isArray(config.filters)) setFilters(config.filters as FilterConfig[]);
    if (config.sort !== undefined) setSort(config.sort as SortConfig | null);
    if (config.groupBy !== undefined) setGroupBy(config.groupBy as string | null);
    if (config.columns && Array.isArray(config.columns)) setColumns(migrateColumns(config.columns as ColumnConfig[]));
    if (config.viewMode && typeof config.viewMode === 'string') setViewMode(config.viewMode as ViewMode);
  }, [setColumns, setViewMode]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: 'var(--background)' }}>
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-lg bg-[var(--primary)]">
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          </div>
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>Loading MaverNote...</span>
        </div>
      </div>
    );
  }

  const showTaskViews = !isDocumentCategory && !isFolderCategory;

  return (
    <div className="flex h-screen overflow-hidden relative" style={{ background: 'var(--background)' }}>
      {sidebarOpen && (
        <button
          type="button"
          className="fixed inset-0 z-30 lg:hidden fade-in"
          style={{ background: 'var(--modal-overlay)' }}
          onClick={() => setSidebarOpen(false)}
          aria-label="Close sidebar"
        />
      )}

      <div className={`sidebar-responsive ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <Sidebar
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={(id) => {
            setSelectedCategory(id);
            setSidebarOpen(false);
          }}
          onCreateCategoryItem={handleCreateCategoryItem}
          onRenameCategory={handleRenameCategory}
          onDeleteCategory={handleDeleteCategory}
          onDuplicateCategory={handleDuplicateCategory}
          onMoveCategory={handleCategoryTreeDrop}
          onManageMembers={(catId) => setManageMembersCategoryId(catId)}
        />
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <Header
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          categoryName={selectedCatName}
          categoryId={selectedCategory}
          stats={stats}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          showViewModeTabs={showTaskViews}
          onShare={() => setShowShare(true)}
          onManageMembers={selectedCategory ? () => setManageMembersCategoryId(selectedCategory) : undefined}
        />

        {showTaskViews && (
          <>
            {viewMode === 'project' && (
              <Toolbar
                onAddRecord={() => setShowAddTask(true)}
                columns={columns}
                onColumnsChange={setColumns}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                filters={filters}
                onFiltersChange={setFilters}
                sort={sort}
                onSortChange={setSort}
                groupBy={groupBy}
                onGroupByChange={setGroupBy}
                rowHeight={rowHeight}
                onRowHeightChange={setRowHeight}
                isAllTasks={isAllTasks}
                hideGroupBy={false}
                adhdMode={adhdMode}
                onAdhdModeChange={(v) => {
                  if (v) { setAdhdMode(true); setListMode(false); }
                  else { setAdhdMode(false); setListMode(true); }
                }}
                listMode={listMode}
                onListModeChange={(v) => {
                  if (v) { setListMode(true); setAdhdMode(false); }
                  else { setListMode(false); setAdhdMode(true); }
                }}
                hideCompleted={hideCompleted}
                onHideCompletedChange={setHideCompleted}
                workspaceId={workspaceId}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                currentViewConfig={currentViewConfig}
                onLoadView={handleLoadView}
              />
            )}

            {viewMode === 'project' && !groupBy && !listMode && (
              <SmartGroupedProjectView
                tasks={projectViewTasks}
                hideCompleted={hideCompleted}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
                onBulkDeleteTasks={handleBulkDeleteTasks}
                columns={columns}
                onColumnsChange={setColumns}
                rowHeight={rowHeight}
                projectNames={projectNames}
                focusTaskId={focusTaskId}
                onOpenDetail={(id) => setTaskDetailId(id)}
                onAddRecordBelow={handleQuickAddTaskBelow}
                onUpdateCustomField={handleUpdateCustomField}
                onAddRecord={handleQuickAddTask}
                onAddInBucket={handleAddInBucket}
                assignableUsers={assignableUsers}
                onAddSubtask={handleAddSubtask}
                onReorderTasks={handleReorderTasks}
                workspaceId={workspaceId}
                userId={userId}
              />
            )}

            {viewMode === 'project' && !groupBy && listMode && (
              <ProjectTaskTable
                tasks={projectViewTasks}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
                onBulkDeleteTasks={handleBulkDeleteTasks}
                columns={columns}
                onColumnsChange={setColumns}
                rowHeight={rowHeight}
                projectNames={projectNames}
                focusTaskId={focusTaskId}
                onOpenDetail={(id) => setTaskDetailId(id)}
                onAddRecordBelow={handleQuickAddTaskBelow}
                onUpdateCustomField={handleUpdateCustomField}
                onAddRecord={handleQuickAddTask}
                assignableUsers={assignableUsers}
                onAddSubtask={handleAddSubtask}
                onReorderTasks={handleReorderTasks}
                workspaceId={workspaceId}
                userId={userId}
                sort={sort}
                onSortChange={setSort}
              />
            )}

            {viewMode === 'project' && groupBy && groupedTasks && (
              <div className="flex-1 overflow-auto pb-28">
                {Array.from(groupedTasks.entries()).map(([group, groupTasks]) => (
                  <div key={group}>
                    <div className="px-5 py-2.5 border-b border-[var(--border-color)] flex items-center gap-2 sticky top-0 z-5" style={{ background: 'var(--sidebar-hover)' }}>
                      <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>{group}</span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ color: 'var(--text-tertiary)', background: 'var(--border-color)' }}>{groupTasks.length}</span>
                    </div>
                    <ProjectTaskTable
                      tasks={groupTasks}
                      onUpdateTask={handleUpdateTask}
                      onDeleteTask={handleDeleteTask}
                      onBulkDeleteTasks={handleBulkDeleteTasks}
                      columns={columns}
                      onColumnsChange={setColumns}
                      rowHeight={rowHeight}
                      projectNames={projectNames}
                      focusTaskId={focusTaskId}
                      onOpenDetail={(id) => setTaskDetailId(id)}
                      onUpdateCustomField={handleUpdateCustomField}
                      onAddRecord={handleQuickAddTask}
                      onAddRecordBelow={handleQuickAddTaskBelow}
                      assignableUsers={assignableUsers}
                      onAddSubtask={handleAddSubtask}
                      onReorderTasks={handleReorderTasks}
                      workspaceId={workspaceId}
                      userId={userId}
                    />
                  </div>
                ))}
              </div>
            )}

            {viewMode === 'completed' && (
              completedTasks.length > 0 ? (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-5 py-2.5 border-b border-[var(--border-color)] flex items-center gap-2" style={{ background: 'var(--sidebar-hover)' }}>
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--success)', letterSpacing: '-0.01em' }}>Completed Tasks</span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ color: 'var(--text-tertiary)', background: 'var(--border-color)' }}>{completedTasks.length}</span>
                  </div>
                  <ProjectTaskTable
                    tasks={completedTasks}
                    onUpdateTask={handleUpdateTask}
                    onDeleteTask={handleDeleteTask}
                    onBulkDeleteTasks={handleBulkDeleteTasks}
                    columns={columns}
                    onColumnsChange={setColumns}
                    rowHeight={rowHeight}
                    projectNames={projectNames}
                    focusTaskId={focusTaskId}
                    onOpenDetail={(id) => setTaskDetailId(id)}
                    onUpdateCustomField={handleUpdateCustomField}
                    assignableUsers={assignableUsers}
                    onAddSubtask={handleAddSubtask}
                    workspaceId={workspaceId}
                    userId={userId}
                    sort={completedSort}
                    onSortChange={setCompletedSort}
                  />
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center">
                  <div className="flex flex-col items-center gap-2 text-center px-6">
                    <span
                      className="flex items-center justify-center w-12 h-12 rounded-2xl"
                      style={{ background: 'color-mix(in srgb, var(--success) 10%, transparent)' }}
                      aria-hidden
                    >
                      <CheckCircle2 size={26} style={{ color: 'var(--success)' }} />
                    </span>
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>No completed tasks yet</span>
                    <span className="text-[12px]" style={{ color: 'var(--text-tertiary)' }}>Tasks you mark as Completed will show up here.</span>
                  </div>
                </div>
              )
            )}

            {viewMode === 'calendar' && (
              <CalendarView
                tasks={filteredTasks}
                onUpdateTask={handleUpdateTask}
                onNavigateToTask={handleNavigateToTask}
              />
            )}

            {viewMode === 'kanban' && (
              <KanbanView tasks={filteredTasks} onUpdateTask={handleUpdateTask} onDeleteTask={handleDeleteTask} onAddTask={handleQuickCapture} onAddSubtask={handleAddSubtask} onReorderTasks={handleReorderTasks} workspaceId={workspaceId} userId={userId} />
            )}

            {viewMode === 'matrix' && (
              <EisenhowerMatrix
                tasks={filteredTasks}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
                onAddTask={handleQuickCapture}
                onAddSubtask={handleAddSubtask}
              />
            )}

            {viewMode === 'today' && (
              <TodayFocusView
                tasks={filteredTasks}
                onUpdateTask={handleUpdateTask}
                onOpenDetail={(id) => setTaskDetailId(id)}
                onCreateTask={handleQuickCapture}
              />
            )}

            {viewMode === 'preview' && (
              <PreviewDashboard tasks={filteredTasks} categoryName={selectedCatName} />
            )}

            {viewMode === 'deadline' && (
              <DeadlineView tasks={filteredTasks} onUpdateTask={handleUpdateTask} />
            )}

            {viewMode === 'gantt' && (
              <GanttView
                tasks={filteredTasks}
                onUpdateTask={handleUpdateTask}
                columns={columns}
                onUpdateCustomField={handleUpdateCustomField}
              />
            )}
          </>
        )}

        {isDocumentCategory && selectedCategory && (
          <DocumentView
            categoryId={selectedCategory}
            categoryName={selectedCatName}
            onOpenTask={handleOpenTaskFromLink}
          />
        )}

        {isFolderCategory && selectedCategory && selectedCat && (
          <FolderView
            categoryId={selectedCategory}
            categoryName={selectedCatName}
            categoryType={selectedCat.type}
            categories={categories}
            onSelectCategory={(id) => {
              setSelectedCategory(id);
              setSidebarOpen(false);
            }}
            onCreateCategoryItem={handleCreateCategoryItem}
          />
        )}
      </div>

      <AddTaskModal
        open={showAddTask}
        onClose={() => setShowAddTask(false)}
        onSubmit={handleAddTask}
        categories={categories}
        defaultCategoryId={selectedCategory}
        projectNames={projectNames}
        workspaceId={workspaceId}
      />

      {taskDetailTask && (
        <TaskDetailModal
          task={taskDetailTask}
          onClose={() => {
            setTaskDetailId(null);
            setTaskDetailOverride(null);
          }}
          onUpdateTask={handleUpdateTask}
          onOpenDoc={handleOpenDocFromLink}
        />
      )}

      <ShareModal
        open={showShare}
        onClose={() => setShowShare(false)}
        categoryId={selectedCategory}
        categoryName={selectedCatName}
      />

      <CategoryMembersModal
        open={!!manageMembersCategoryId}
        onClose={() => setManageMembersCategoryId(null)}
        categoryId={manageMembersCategoryId || ''}
        categoryName={categories.find(c => c.id === manageMembersCategoryId)?.name || ''}
      />

      <ConfirmModal
        open={!!deleteTaskConfirmId}
        title="Delete task?"
        message="This task will be permanently deleted. You can undo this action right after."
        confirmLabel="Delete"
        onConfirm={() => deleteTaskConfirmId && handleDeleteTaskConfirmed(deleteTaskConfirmId)}
        onCancel={() => setDeleteTaskConfirmId(null)}
      />

      <SmartReminder />
    </div>
  );
}
