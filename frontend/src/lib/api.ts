function resolveApiOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL;
  if (raw == null || String(raw).trim() === '') return '';
  return String(raw).replace(/\/$/, '');
}

/** Empty string = same-origin `/api` (see next.config rewrites). Trims empty env so Docker `NEXT_PUBLIC_API_URL=` works. */
export const API_ORIGIN = resolveApiOrigin();

const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api` : '/api';

/** Result of POST /workspaces/:id/members — 200 adds member immediately; 202 creates a pending email invite. */
export type WorkspaceInviteMemberResult =
  | { success: true; user_id: string; role: string; email_sent?: boolean; workspace_url?: string }
  | {
      pending_invite: true;
      invite_id: string;
      expires_at: string;
      accept_url: string;
      email_sent?: boolean;
      resent?: boolean;
      ttl_days: number;
      message: string;
    };

export type WorkspaceInvitePreview = {
  workspace_id: string;
  workspace_name: string;
  email_hint: string;
  expires_at: string;
};

export type EmailEventSetting = {
  key: string;
  category: string;
  label: string;
  description: string;
  defaultEnabled: boolean;
  implemented: boolean;
  enabled: boolean;
};

export type BillingPlan = {
  id: string;
  name: string;
  description: string;
  amount_cents: number;
  currency: string;
  interval: 'month' | 'year';
  features: string[] | string;
  active: number;
};

export type BillingSubscription = {
  id: string;
  workspace_id: string;
  plan_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: number;
  plan_name?: string;
  amount_cents?: number;
  currency?: string;
  interval?: string;
};

export type BillingPayment = {
  id: string;
  workspace_id: string;
  plan_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  merchant_reference: string;
  windcave_session_id?: string;
  created_at: string;
};

const CSRF_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
const CSRF_ERROR_CODE = 'CSRF_VALIDATION_FAILED';

let csrfTokenCache: string | null = null;
let csrfBootstrapPromise: Promise<string> | null = null;

/** Read the CSRF token set by the server (Double Submit Cookie pattern). */
function getCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null; // SSR guard
  const m = document.cookie.match(/(?:^|;\s*)_csrf=([^;]+)/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

/**
 * Ensure a CSRF cookie exists before an unsafe request is sent.
 * Concurrent callers share one bootstrap request.
 */
async function ensureCsrfToken(signal: AbortSignal, forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cookieToken = getCsrfCookie();
    if (cookieToken) {
      csrfTokenCache = cookieToken;
      return cookieToken;
    }
    // Supports sibling-origin APIs whose cookies cannot be read via document.cookie.
    if (csrfTokenCache) return csrfTokenCache;
  }

  if (csrfBootstrapPromise) return csrfBootstrapPromise;

  const bootstrap = (async () => {
    const res = await fetch(`${API_BASE}/csrf-token`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal,
    });
    if (!res.ok) throw new Error(`Unable to initialize request security: ${res.status}`);

    const body = (await res.json()) as { token?: unknown };
    if (typeof body.token !== 'string' || !body.token) {
      throw new Error('Unable to initialize request security: invalid CSRF response');
    }
    csrfTokenCache = body.token;
    return body.token;
  })();

  csrfBootstrapPromise = bootstrap;
  try {
    return await bootstrap;
  } finally {
    if (csrfBootstrapPromise === bootstrap) csrfBootstrapPromise = null;
  }
}

type ApiErrorBody = { error?: string; code?: string };

async function readApiError(res: Response): Promise<ApiErrorBody> {
  try {
    return (await res.json()) as ApiErrorBody;
  } catch {
    return {};
  }
}

function isCsrfError(body: ApiErrorBody | null): boolean {
  return body?.code === CSRF_ERROR_CODE || body?.error?.startsWith('CSRF validation failed') === true;
}

async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const { headers: customHeaders, ...restOptions } = options || {};
    const method = ((restOptions as RequestInit & { method?: string }).method || 'GET').toUpperCase();
    const requiresCsrf = CSRF_METHODS.has(method);

    const send = async (csrfToken: string | null) => {
      const headers = new Headers(customHeaders);
      if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      if (csrfToken) headers.set('X-CSRF-Token', csrfToken);

      return fetch(`${API_BASE}${url}`, {
        ...restOptions,
        headers,
        credentials: 'include', // send httpOnly auth cookie automatically
        signal: controller.signal,
      });
    };

    let csrfToken = requiresCsrf ? await ensureCsrfToken(controller.signal) : null;
    let res = await send(csrfToken);
    let errorBody: ApiErrorBody | null = res.ok ? null : await readApiError(res);

    // Recover once after an expired token, a secret rotation, or cookie replacement.
    if (requiresCsrf && res.status === 403 && isCsrfError(errorBody)) {
      csrfTokenCache = null;
      csrfToken = await ensureCsrfToken(controller.signal, true);
      res = await send(csrfToken);
      errorBody = res.ok ? null : await readApiError(res);
    }

    if (!res.ok) {
      const detail = errorBody?.error || '';
      // Auto-redirect on 401 (expired/invalid cookie) — except for auth calls
      if (res.status === 401 && typeof window !== 'undefined' && !url.startsWith('/auth/')) {
        window.location.href = '/login';
      }
      const err = new Error(detail || `API error: ${res.status}`);
      (err as Error & { httpStatus: number }).httpStatus = res.status;
      throw err;
    }
    // Guard against empty bodies (e.g. 204 No Content) to avoid JSON parse errors
    const contentType = res.headers.get('content-type') || '';
    const contentLength = res.headers.get('content-length');
    if (contentLength === '0' || (!contentType.includes('application/json') && contentLength !== null && contentLength === '0')) {
      return undefined as unknown as T;
    }
    return res.json();
  } finally {
    clearTimeout(timeout);
  }
}

export const api = {
  workspaces: {
    list: () => fetchJSON<import('@/types').Workspace[]>('/workspaces'),
    create: (data: { name: string; description?: string; color?: string; icon?: string }) =>
      fetchJSON<import('@/types').Workspace>('/workspaces', { method: 'POST', body: JSON.stringify(data) }),
    get: (id: string) => fetchJSON<import('@/types').Workspace>(`/workspaces/${id}`),
    getBySlug: (username: string, wsSlug: string) =>
      fetchJSON<import('@/types').Workspace>(`/workspaces/by-slug/${encodeURIComponent(username)}/${encodeURIComponent(wsSlug)}`),
    update: (id: string, data: Partial<import('@/types').Workspace>) =>
      fetchJSON<import('@/types').Workspace>(`/workspaces/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => fetchJSON<{ success: boolean }>(`/workspaces/${id}`, { method: 'DELETE' }),
    listMembers: (id: string) =>
      fetchJSON<import('@/types').WorkspaceMember[]>(`/workspaces/${id}/members`),
    invitePreview: (token: string) =>
      fetchJSON<WorkspaceInvitePreview>(
        `/workspaces/invites/preview?token=${encodeURIComponent(token)}`
      ),
    acceptInvite: (token: string) =>
      fetchJSON<{ success: boolean; workspace_id: string }>(`/workspaces/invites/accept`, {
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
    inviteMember: (id: string, email: string, role: string = 'member') =>
      fetchJSON<WorkspaceInviteMemberResult>(`/workspaces/${id}/members`, {
        method: 'POST', body: JSON.stringify({ email, role }),
      }),
    updateMember: (id: string, userId: string, role: string) =>
      fetchJSON<{ success: boolean }>(`/workspaces/${id}/members/${userId}`, {
        method: 'PUT', body: JSON.stringify({ role }),
      }),
    removeMember: (id: string, userId: string) =>
      fetchJSON<{ success: boolean }>(`/workspaces/${id}/members/${userId}`, { method: 'DELETE' }),
    assignableUsers: (id: string) =>
      fetchJSON<import('@/types').AssignableUser[]>(`/workspaces/${id}/assignable-users`),
    getSetting: (id: string, key: string) =>
      fetchJSON<unknown>(`/workspaces/${id}/settings/${encodeURIComponent(key)}`).then(r => (r as { value: unknown } | null)?.value ?? null),
    setSetting: (id: string, key: string, value: unknown) =>
      fetchJSON<{ ok: boolean }>(`/workspaces/${id}/settings/${encodeURIComponent(key)}`, {
        method: 'PUT', body: JSON.stringify({ value }),
      }),
  },

  projectSyncs: {
    list: (categoryId: string) =>
      fetchJSON<Array<{
        id: string;
        created_at: string;
        partner_category_id: string;
        partner_category_name: string;
        partner_workspace_id: string;
        partner_workspace_name: string;
        partner_workspace_color: string;
      }>>(`/project-syncs?category_id=${encodeURIComponent(categoryId)}`),
    create: (leftCategoryId: string, rightCategoryId: string) =>
      fetchJSON<{ id: string }>('/project-syncs', {
        method: 'POST',
        body: JSON.stringify({ left_category_id: leftCategoryId, right_category_id: rightCategoryId }),
      }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/project-syncs/${id}`, { method: 'DELETE' }),
  },

  categories: {
    list: (workspaceId: string) => fetchJSON<import('@/types').Category[]>(`/categories?workspace_id=${encodeURIComponent(workspaceId)}`),
    create: (data: Partial<import('@/types').Category> & { workspace_id: string }) =>
      fetchJSON<import('@/types').Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Category>) =>
      fetchJSON<import('@/types').Category>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/categories/${id}`, { method: 'DELETE' }),
    listMembers: (id: string) =>
      fetchJSON<import('@/types').CategoryMember[]>(`/categories/${id}/members`),
    inviteMember: (id: string, email: string, role: string = 'member') =>
      fetchJSON<{ success: boolean; user_id: string; role: string }>(`/categories/${id}/members`, {
        method: 'POST', body: JSON.stringify({ email, role }),
      }),
    updateMember: (id: string, userId: string, role: string) =>
      fetchJSON<{ success: boolean }>(`/categories/${id}/members/${userId}`, {
        method: 'PUT', body: JSON.stringify({ role }),
      }),
    removeMember: (id: string, userId: string) =>
      fetchJSON<{ success: boolean }>(`/categories/${id}/members/${userId}`, { method: 'DELETE' }),
    assignableUsers: (id: string) =>
      fetchJSON<import('@/types').AssignableUser[]>(`/categories/${id}/assignable-users`),
  },

  tasks: {
    list: (workspaceId: string, params?: Record<string, string>): Promise<import('@/types').Task[]> => {
      const qp = new URLSearchParams({ workspace_id: workspaceId, ...params });
      return fetchJSON<import('@/types').Task[] | { tasks: import('@/types').Task[] }>(`/tasks?${qp.toString()}`)
        .then(r => Array.isArray(r) ? r : r.tasks);
    },
    get: (id: string) => fetchJSON<import('@/types').Task>(`/tasks/${id}`),
    create: (data: Partial<import('@/types').Task> & { workspace_id: string }) =>
      fetchJSON<import('@/types').Task>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Task>) =>
      fetchJSON<import('@/types').Task>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/tasks/${id}`, { method: 'DELETE' }),
    reorder: (taskIds: string[], workspaceId?: string) =>
      fetchJSON<{ success: boolean }>('/tasks/reorder', { method: 'POST', body: JSON.stringify({ taskIds, workspace_id: workspaceId }) }),
  },

  /** Per-user day schedule for Time Visual (8-8-8); tasks must belong to workspace. */
  timeVisualSchedule: {
    get: (workspaceId: string, date: string) => {
      const qp = new URLSearchParams({ workspace_id: workspaceId, date });
      return fetchJSON<{ items: unknown[]; updated_at: string | null }>(`/time-visual-schedule?${qp.toString()}`);
    },
    put: (workspaceId: string, date: string, items: unknown[]) =>
      fetchJSON<{ items: unknown[]; updated_at: string }>('/time-visual-schedule', {
        method: 'PUT',
        body: JSON.stringify({ workspace_id: workspaceId, date, items }),
      }),
  },

  docs: {
    list: (workspaceId: string, params?: Record<string, string>) => {
      const qp = new URLSearchParams({ workspace_id: workspaceId, ...params });
      return fetchJSON<import('@/types').Doc[] | { docs: import('@/types').Doc[] }>(`/docs?${qp.toString()}`)
        .then(r => Array.isArray(r) ? r : r.docs);
    },
    tree: (workspaceId: string, categoryId?: string) => {
      const qp = new URLSearchParams({ workspace_id: workspaceId });
      if (categoryId) qp.set('category_id', categoryId);
      return fetchJSON<import('@/types').Doc[]>(`/docs/tree?${qp.toString()}`);
    },
    get: (id: string) => fetchJSON<import('@/types').Doc>(`/docs/${id}`),
    children: (id: string) => fetchJSON<import('@/types').Doc[]>(`/docs/${id}/children`),
    breadcrumbs: (id: string) => fetchJSON<import('@/types').DocBreadcrumb[]>(`/docs/${id}/breadcrumbs`),
    create: (data: Partial<import('@/types').Doc> & { workspace_id: string }) =>
      fetchJSON<import('@/types').Doc>('/docs', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Doc>) =>
      fetchJSON<import('@/types').Doc>(`/docs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/docs/${id}`, { method: 'DELETE' }),
    listMembers: (id: string) =>
      fetchJSON<import('@/types').DocMember[]>(`/docs/${id}/members`),
    inviteMember: (id: string, email: string, role: 'editor' | 'viewer') =>
      fetchJSON<import('@/types').DocMember>(`/docs/${id}/members`, { method: 'POST', body: JSON.stringify({ email, role }) }),
    updateMember: (id: string, userId: string, role: 'editor' | 'viewer') =>
      fetchJSON<import('@/types').DocMember>(`/docs/${id}/members/${userId}`, { method: 'PUT', body: JSON.stringify({ role }) }),
    removeMember: (id: string, userId: string) =>
      fetchJSON<{ success: boolean }>(`/docs/${id}/members/${userId}`, { method: 'DELETE' }),
    assignableUsers: (id: string) =>
      fetchJSON<import('@/types').AssignableUser[]>(`/docs/${id}/assignable-users`),
  },

  taskDocs: {
    listForTask: (taskId: string) =>
      fetchJSON<import('@/types').TaskDocLink[]>(`/tasks/${taskId}/docs`),
    linkDoc: (taskId: string, docIds: string | string[]) =>
      fetchJSON<{ success: boolean; docs: import('@/types').Doc[] }>(`/tasks/${taskId}/docs`, {
        method: 'POST',
        body: JSON.stringify(Array.isArray(docIds) ? { doc_ids: docIds } : { doc_id: docIds }),
      }),
    unlinkDoc: (taskId: string, docId: string) =>
      fetchJSON<{ success: boolean }>(`/tasks/${taskId}/docs/${docId}`, { method: 'DELETE' }),
    listForDoc: (docId: string) =>
      fetchJSON<import('@/types').Task[]>(`/docs/${docId}/tasks`),
    linkTask: (docId: string, taskIds: string | string[]) =>
      fetchJSON<{ success: boolean; tasks: import('@/types').Task[] }>(`/docs/${docId}/tasks`, {
        method: 'POST',
        body: JSON.stringify(Array.isArray(taskIds) ? { task_ids: taskIds } : { task_id: taskIds }),
      }),
    unlinkTask: (docId: string, taskId: string) =>
      fetchJSON<{ success: boolean }>(`/docs/${docId}/tasks/${taskId}`, { method: 'DELETE' }),
  },

  notes: {
    list: (workspaceId: string) =>
      fetchJSON<import('@/types').Note[]>(`/notes?workspace_id=${encodeURIComponent(workspaceId)}`),
    favorites: (workspaceId: string) =>
      fetchJSON<import('@/types').Note[]>(`/notes/favorites?workspace_id=${encodeURIComponent(workspaceId)}`),
    get: (id: string) => fetchJSON<import('@/types').Note>(`/notes/${id}`),
    create: (data: { title?: string; content?: string; icon?: string; cover_url?: string; parent_id?: string | null; workspace_id: string; sort_order?: number; type?: 'page' | 'section' }) =>
      fetchJSON<import('@/types').Note>('/notes', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<Pick<import('@/types').Note, 'title' | 'content' | 'icon' | 'cover_url' | 'parent_id' | 'sort_order' | 'is_favorite' | 'is_archived' | 'type'>>) =>
      fetchJSON<import('@/types').Note>(`/notes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/notes/${id}`, { method: 'DELETE' }),
    // Comments
    getComments: (noteId: string, page = 1, limit = 100) =>
      fetchJSON<{ comments: import('@/types').NoteComment[]; total: number; page: number; limit: number }>(`/notes/${noteId}/comments?page=${page}&limit=${limit}`),
    addComment: (noteId: string, content: string, parentCommentId?: string) =>
      fetchJSON<import('@/types').NoteComment>(`/notes/${noteId}/comments`, { method: 'POST', body: JSON.stringify({ content, parent_comment_id: parentCommentId || null }) }),
    editComment: (commentId: string, content: string) =>
      fetchJSON<import('@/types').NoteComment>(`/notes/comments/${commentId}`, { method: 'PUT', body: JSON.stringify({ content }) }),
    deleteComment: (commentId: string) =>
      fetchJSON<{ success: boolean }>(`/notes/comments/${commentId}`, { method: 'DELETE' }),
    // Shares
    getShare: (noteId: string) =>
      fetchJSON<import('@/types').NoteShare | null>(`/notes/${noteId}/share`),
    createShare: (noteId: string, opts?: { is_public?: number; can_edit?: number }) =>
      fetchJSON<import('@/types').NoteShare>(`/notes/${noteId}/share`, { method: 'POST', body: JSON.stringify(opts ?? { is_public: 1, can_edit: 0 }) }),
    deleteShare: (noteId: string) =>
      fetchJSON<{ success: boolean }>(`/notes/${noteId}/share`, { method: 'DELETE' }),
    getPublic: (token: string) =>
      fetchJSON<{ id: string; title: string; content: string; icon: string; cover_url: string; type: string; can_edit: boolean }>(`/notes/public/${token}`),
  },

  shares: {
    create: (data: { category_id?: string | null; doc_id?: string | null; scope?: string; mode?: string; is_public?: boolean; workspace_id: string }) =>
      fetchJSON<{ id: string; category_id: string | null; doc_id: string | null; scope: string; mode: string; is_public: number; created_at: string }>('/shares', { method: 'POST', body: JSON.stringify(data) }),
    list: (params: { workspace_id: string; category_id?: string | null; doc_id?: string; all_tasks?: boolean }) => {
      const qp = new URLSearchParams({ workspace_id: params.workspace_id });
      if (params.doc_id) qp.set('doc_id', params.doc_id);
      else if (params.category_id) qp.set('category_id', params.category_id);
      else if (params.all_tasks) qp.set('all_tasks', '1');
      return fetchJSON<Array<{ id: string; category_id: string | null; doc_id: string | null; scope: string; mode: string; is_public: number; created_at: string }>>(`/shares?${qp.toString()}`);
    },
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/shares/${id}`, { method: 'DELETE' }),
    getPublic: (shareId: string) =>
      fetchJSON<unknown>(`/public/share/${shareId}`),
  },

  stats: (workspaceId: string) => fetchJSON<{ total: number; completed: number; inProgress: number; stalled: number }>(`/stats?workspace_id=${encodeURIComponent(workspaceId)}`),

  dashboardMetrics: (workspaceId: string) => fetchJSON<import('@/types').ServerDashboardMetrics>(`/dashboard-metrics?workspace_id=${encodeURIComponent(workspaceId)}`),

  settings: {
    notifications: {
      get: () =>
        fetchJSON<{
          webhookUrl: string;
          webhookSecretSet: boolean;
          maxNagLoops: number;
          emailEnabled: boolean;
          emailProvider: 'mailtrap' | 'smtp';
          emailFromName: string;
          emailFromAddress: string;
          mailtrapTokenSet: boolean;
          mailtrapUseSandbox: boolean;
          mailtrapInboxId: string;
          smtpHost: string;
          smtpPort: string;
          smtpUser: string;
          smtpPassSet: boolean;
        }>(
          '/settings/notifications'
        ),
      put: (body: {
        webhookUrl?: string;
        webhookSecret?: string;
        maxNagLoops?: number;
        email_enabled?: boolean;
        email_provider?: 'mailtrap' | 'smtp';
        email_from_name?: string;
        email_from_address?: string;
        mailtrap_token?: string;
        mailtrap_use_sandbox?: boolean;
        mailtrap_inbox_id?: string;
        smtp_host?: string;
        smtp_port?: string;
        smtp_user?: string;
        smtp_pass?: string;
      }) =>
        fetchJSON<{
          webhookUrl: string;
          webhookSecretSet: boolean;
          maxNagLoops: number;
          emailEnabled: boolean;
          emailProvider: 'mailtrap' | 'smtp';
          emailFromName: string;
          emailFromAddress: string;
          mailtrapTokenSet: boolean;
          mailtrapUseSandbox: boolean;
          mailtrapInboxId: string;
          smtpHost: string;
          smtpPort: string;
          smtpUser: string;
          smtpPassSet: boolean;
        }>(
          '/settings/notifications',
          { method: 'PUT', body: JSON.stringify(body) }
        ),
    },
  },

  notifications: {
    overview: () =>
      fetchJSON<{
        timezone: string;
        cronRule: string;
        cronDescription: string;
        schedulerRunning: boolean;
        nextCronInvocation: string | null;
        lastTickFinishedAt: string | null;
        lastTickError: string | null;
        sseConnectedClients: number;
        webhookConfigured: boolean;
        webhookUrlHost: string | null;
        webhookSecretSet: boolean;
        maxNagLoops: number;
        deliveryLogRowCount: number;
        tasksWithReminderRows: number;
        activeRemindersTotal: number;
        remindersByType: Record<string, number>;
        vnWallMinute: string;
        serverTime: string;
        emailEnabled: boolean;
        emailProvider: string;
        emailProviderReady: boolean;
      }>('/notifications/overview'),
    deliveryLog: (params?: { limit?: number; offset?: number }) => {
      const q = new URLSearchParams();
      if (params?.limit != null) q.set('limit', String(params.limit));
      if (params?.offset != null) q.set('offset', String(params.offset));
      const qs = q.toString();
      return fetchJSON<{
        rows: Array<{
          id: string;
          task_id: string;
          reminder_id: string;
          dedupe_key: string;
          fired_at_ms: number;
          task_title: string | null;
          task_status: string | null;
        }>;
        limit: number;
        offset: number;
      }>(`/notifications/delivery-log${qs ? `?${qs}` : ''}`);
    },
    reminderTasks: (params?: { limit?: number }) => {
      const q = new URLSearchParams();
      if (params?.limit != null) q.set('limit', String(params.limit));
      const qs = q.toString();
      return fetchJSON<{
        tasks: Array<{
          id: string;
          title: string;
          status: string;
          work_for: string;
          updated_at: string;
          reminderCount: number;
          reminders: Array<{ index: number; id: string | null; type: string; dismissed: boolean }>;
        }>;
        limit: number;
      }>(`/notifications/reminder-tasks${qs ? `?${qs}` : ''}`);
    },
    testWebhook: () =>
      fetchJSON<{ ok: boolean }>('/notifications/test-webhook', { method: 'POST', body: '{}' }),
    clearQueue: () =>
      fetchJSON<{ ok: boolean }>('/notifications/clear-queue', { method: 'POST', body: '{}' }),
  },

  /** Tasks with location reminders (compact payload for client geofence). */
  reminders: {
    locationFeed: (workspaceId: string) =>
      fetchJSON<Array<{ id: string; title: string; reminders: import('@/types').Reminder[] }>>(
        `/reminders/location-feed?workspace_id=${encodeURIComponent(workspaceId)}`
      ),
  },

  ai: {
    getConfig: () => fetchJSON<Record<string, unknown>>('/ai/config'),
    updateConfig: (data: Record<string, unknown>) =>
      fetchJSON<Record<string, unknown>>('/ai/config', { method: 'PUT', body: JSON.stringify(data) }),
    listAgents: (workspaceId: string) =>
      fetchJSON<{ agents: Array<Record<string, unknown>> }>(
        `/ai/agents?workspace_id=${encodeURIComponent(workspaceId)}`
      ),
    createAgent: (data: Record<string, unknown>) =>
      fetchJSON<{ agent: Record<string, unknown> }>('/ai/agents', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateAgent: (id: string, data: Record<string, unknown>) =>
      fetchJSON<{ agent: Record<string, unknown> }>(`/ai/agents/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    deleteAgent: (id: string) =>
      fetchJSON<{ ok: boolean }>(`/ai/agents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    /** AI suggests time_to_do, start/end times, estimate_deadline, reminders for task ids (same logic as Tasks Assistant tool). */
    suggestTaskSchedules: (workspaceId: string, task_ids: string[], hint?: string) =>
      fetchJSON<{
        ok: boolean;
        updated: number;
        tasks: import('@/types').Task[];
        error?: string;
        errors?: Array<{ task_id: string; error: string }>;
      }>('/ai/suggest-task-schedules', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          task_ids,
          hint: hint ?? '',
        }),
      }),
    chat: (body: {
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      context: Record<string, unknown>;
    }) =>
      fetchJSON<{ reply: string }>('/ai/chat', { method: 'POST', body: JSON.stringify(body) }),
    chatStream: async (
      body: { messages: Array<{ role: 'user' | 'assistant'; content: string }>; context: Record<string, unknown> },
      onToken: (token: string) => void,
      onError: (err: string) => void,
      onDone?: (meta: { model?: string }) => void,
      onFinanceTab?: (tab: string) => void,
    ): Promise<void> => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);
      try {
        const res = await fetch(`${API_BASE}/ai/chat/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok) {
          if (res.status === 401) {
            if (typeof window !== 'undefined') window.location.href = '/login';
            return;
          }
          onError(`API error: ${res.status}`);
          return;
        }
        if (!res.body) { onError('No response body'); return; }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        outer: while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (raw === '[DONE]') break outer;
            try {
              const parsed = JSON.parse(raw) as { token?: string; error?: string; model?: string; finance_tab?: string };
              if (parsed.error) { onError(parsed.error); return; }
              if (parsed.model) { onDone?.({ model: parsed.model }); }
              if (parsed.finance_tab && onFinanceTab) onFinanceTab(parsed.finance_tab);
              if (parsed.token) onToken(parsed.token);
            } catch { /* ignore malformed chunk */ }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    },
    parseTask: (prompt: string, categories: Array<{ name: string; type: string }>) =>
      fetchJSON<Partial<import('@/types').Task>>('/ai/parse-task', {
        method: 'POST',
        body: JSON.stringify({ prompt, categories }),
      }),
  },

  auth: {
    login: (email: string, password: string) =>
      fetchJSON<
        | { user: import('@/types').User; tokenExpiresAt: number; requiresTOTP?: never }
        | { requiresTOTP: true; temp_token: string; user?: never }
      >('/auth/login', {
        method: 'POST', body: JSON.stringify({ email, password }),
      }),
    register: (email: string, password: string, name?: string) =>
      fetchJSON<{ user: import('@/types').User; message: string }>('/auth/register', {
        method: 'POST', body: JSON.stringify({ email, password, name }),
      }),
    me: () => fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number | null }>('/auth/me'),
    refresh: () => fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number }>('/auth/refresh', { method: 'POST', body: '{}' }),
    logout: () => fetchJSON<{ success: boolean }>('/auth/logout', { method: 'POST', body: '{}' }),
    wsTicket: () => fetchJSON<{ ticket: string }>('/auth/ws-ticket'),
    updateProfile: (data: { name?: string; password?: string; current_password?: string }) =>
      fetchJSON<{ user: import('@/types').User }>('/auth/profile', {
        method: 'PUT', body: JSON.stringify(data),
      }),
    forgotPassword: (email: string) =>
      fetchJSON<{ success: boolean; message: string }>('/auth/forgot-password', {
        method: 'POST', body: JSON.stringify({ email }),
      }),
    resetPassword: (token: string, password: string) =>
      fetchJSON<{ success: boolean; message: string }>('/auth/reset-password', {
        method: 'POST', body: JSON.stringify({ token, password }),
      }),
    verifyEmail: (token: string) =>
      fetchJSON<{ success: boolean; message: string }>('/auth/verify-email', {
        method: 'POST', body: JSON.stringify({ token }),
      }),
    resendVerification: () =>
      fetchJSON<{ success: boolean; message: string }>('/auth/resend-verification', {
        method: 'POST', body: '{}',
      }),
    totp: {
      setup: () => fetchJSON<import('@/types').TotpSetupResponse>('/auth/2fa/setup', { method: 'POST', body: '{}' }),
      verifySetup: (code: string) =>
        fetchJSON<{ success: boolean }>('/auth/2fa/verify-setup', { method: 'POST', body: JSON.stringify({ code }) }),
      disable: (password: string, code?: string) =>
        fetchJSON<{ success: boolean }>('/auth/2fa/disable', { method: 'POST', body: JSON.stringify({ password, code }) }),
      verify: (temp_token: string, code: string) =>
        fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number }>('/auth/2fa/verify', {
          method: 'POST', body: JSON.stringify({ temp_token, code }),
        }),
    },
    exportData: () => {
      window.open(`${API_BASE}/auth/me/export`, '_blank');
    },
    deleteAccount: (password: string) =>
      fetchJSON<{ success: boolean; message: string }>('/auth/me', {
        method: 'DELETE', body: JSON.stringify({ password }),
      }),
  },

  admin: {
    users: () => fetchJSON<import('@/types').User[]>('/admin/users'),
    getUser: (id: string) => fetchJSON<import('@/types').User>(`/admin/users/${id}`),
    updateUser: (id: string, data: Partial<import('@/types').User> & { password?: string }) =>
      fetchJSON<import('@/types').User>(`/admin/users/${id}`, {
        method: 'PUT', body: JSON.stringify(data),
      }),
    deleteUser: (id: string) =>
      fetchJSON<{ success: boolean }>(`/admin/users/${id}`, { method: 'DELETE' }),
    approveUser: (id: string) =>
      fetchJSON<import('@/types').User>(`/admin/users/${id}/approve`, { method: 'POST', body: '{}' }),
    revokeUser: (id: string) =>
      fetchJSON<import('@/types').User>(`/admin/users/${id}/revoke`, { method: 'POST', body: '{}' }),
    userActivity: (id: string) =>
      fetchJSON<import('@/types').AdminUserActivity>(`/admin/users/${id}/activity`),
    stats: () => fetchJSON<import('@/types').AdminStats>('/admin/stats'),
    emailEvents: () => fetchJSON<{ events: EmailEventSetting[] }>('/admin/email-events'),
    updateEmailEvents: (events: Array<{ key: string; enabled: boolean }>) =>
      fetchJSON<{ events: EmailEventSetting[] }>('/admin/email-events', {
        method: 'PUT', body: JSON.stringify({ events }),
      }),
  },

  system: {
    listBackups: () => fetchJSON<{ backups: Array<{ name: string; size: number; created_at: string }> }>('/system/backups'),
    createBackup: () => fetchJSON<{ success: boolean; backup: { name: string; size: number; created_at: string } }>('/system/backup', { method: 'POST', body: '{}' }),
    deleteBackup: (filename: string) => fetchJSON<{ success: boolean }>(`/system/backup/file/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
    backupDownloadUrl: (filename: string) => `${API_BASE}/system/backup/file/${encodeURIComponent(filename)}`,
  },

  billing: {
    plans: () => fetchJSON<{ plans: BillingPlan[] }>('/billing/plans'),
    subscription: (workspaceId: string) =>
      fetchJSON<{ subscription: BillingSubscription | null; payments: BillingPayment[]; windcaveConfigured: boolean }>(
        `/billing/subscription?workspace_id=${encodeURIComponent(workspaceId)}`
      ),
    checkout: (workspaceId: string, planId: string) =>
      fetchJSON<{ checkout_url: string; session_id?: string; free?: boolean }>('/billing/checkout', {
        method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, plan_id: planId }),
      }),
    finalize: (sessionId: string) =>
      fetchJSON<{ payment: BillingPayment }>('/billing/finalize', {
        method: 'POST', body: JSON.stringify({ session_id: sessionId }),
      }),
    cancel: (workspaceId: string) =>
      fetchJSON<{ success: boolean }>('/billing/cancel', {
        method: 'POST', body: JSON.stringify({ workspace_id: workspaceId }),
      }),
  },

  comments: {
    list: (taskId: string) =>
      fetchJSON<import('@/types').TaskComment[]>(`/tasks/${taskId}/comments`),
    create: (taskId: string, data: { content: string; content_html?: string; parent_comment_id?: string }) =>
      fetchJSON<import('@/types').TaskComment>(`/tasks/${taskId}/comments`, {
        method: 'POST', body: JSON.stringify(data),
      }),
    update: (commentId: string, data: { content: string; content_html?: string }) =>
      fetchJSON<import('@/types').TaskComment>(`/comments/${commentId}`, {
        method: 'PUT', body: JSON.stringify(data),
      }),
    delete: (commentId: string) =>
      fetchJSON<{ success: boolean }>(`/comments/${commentId}`, { method: 'DELETE' }),
  },

  docComments: {
    list: (docId: string) =>
      fetchJSON<import('@/types').DocComment[]>(`/docs/${docId}/comments`),
    create: (docId: string, data: { content: string; content_html?: string; parent_comment_id?: string }) =>
      fetchJSON<import('@/types').DocComment>(`/docs/${docId}/comments`, {
        method: 'POST', body: JSON.stringify(data),
      }),
    update: (commentId: string, data: { content: string; content_html?: string }) =>
      fetchJSON<import('@/types').DocComment>(`/doc-comments/${commentId}`, {
        method: 'PUT', body: JSON.stringify(data),
      }),
    delete: (commentId: string) =>
      fetchJSON<{ success: boolean }>(`/doc-comments/${commentId}`, { method: 'DELETE' }),
  },

  tags: {
    list: (workspaceId: string) =>
      fetchJSON<import('@/types').Tag[]>(`/tags?workspace_id=${encodeURIComponent(workspaceId)}`),
    create: (data: { name: string; color?: string; workspace_id: string }) =>
      fetchJSON<import('@/types').Tag>('/tags', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: { name?: string; color?: string }) =>
      fetchJSON<import('@/types').Tag>(`/tags/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/tags/${id}`, { method: 'DELETE' }),
    getTaskTags: (taskId: string) =>
      fetchJSON<import('@/types').Tag[]>(`/tasks/${taskId}/tags`),
    setTaskTags: (taskId: string, tagIds: string[]) =>
      fetchJSON<import('@/types').Tag[]>(`/tasks/${taskId}/tags`, {
        method: 'PUT', body: JSON.stringify({ tagIds }),
      }),
  },

  timeEntries: {
    list: (taskId: string) =>
      fetchJSON<{ entries: import('@/types').TimeEntry[]; total_minutes: number }>(`/tasks/${taskId}/time-entries`),
    create: (taskId: string, data: { started_at: string; ended_at?: string; duration_minutes?: number; note?: string }) =>
      fetchJSON<import('@/types').TimeEntry>(`/tasks/${taskId}/time-entries`, {
        method: 'POST', body: JSON.stringify(data),
      }),
    delete: (entryId: string) =>
      fetchJSON<{ success: boolean }>(`/time-entries/${entryId}`, { method: 'DELETE' }),
  },

  subtasks: {
    list: (taskId: string) =>
      fetchJSON<import('@/types').Task[]>(`/tasks/${taskId}/subtasks`),
  },

  activity: {
    list: (workspaceId: string, params?: { entity_id?: string; limit?: number; offset?: number }) => {
      const qp = new URLSearchParams({ workspace_id: workspaceId });
      if (params?.entity_id) qp.set('entity_id', params.entity_id);
      if (params?.limit) qp.set('limit', String(params.limit));
      if (params?.offset) qp.set('offset', String(params.offset));
      return fetchJSON<{ rows: import('@/types').ActivityEntry[]; limit: number; offset: number }>(
        `/activity?${qp.toString()}`
      );
    },
  },

  dependencies: {
    list: (taskId: string) =>
      fetchJSON<import('@/types').TaskDependencies>(`/tasks/${taskId}/dependencies`),
    create: (taskId: string, data: { depends_on_id: string; type?: 'blocks' | 'relates_to' }) =>
      fetchJSON<import('@/types').TaskDependency>(`/tasks/${taskId}/dependencies`, {
        method: 'POST', body: JSON.stringify(data),
      }),
    delete: (taskId: string, depId: string) =>
      fetchJSON<{ success: boolean }>(`/tasks/${taskId}/dependencies/${depId}`, { method: 'DELETE' }),
  },

  views: {
    list: (workspaceId: string) =>
      fetchJSON<import('@/types').SavedView[]>(`/views?workspace_id=${encodeURIComponent(workspaceId)}`),
    create: (data: { workspace_id: string; name: string; description?: string; config?: Record<string, unknown>; is_shared?: boolean }) =>
      fetchJSON<import('@/types').SavedView>('/views', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: { name?: string; description?: string; config?: Record<string, unknown>; is_shared?: boolean }) =>
      fetchJSON<import('@/types').SavedView>(`/views/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/views/${id}`, { method: 'DELETE' }),
  },

  sprints: {
    list: (workspaceId: string) =>
      fetchJSON<import('@/types').Sprint[]>(`/sprints?workspace_id=${encodeURIComponent(workspaceId)}`),
    create: (data: { workspace_id: string; name: string; goal?: string; start_date?: string; end_date?: string; status?: string }) =>
      fetchJSON<import('@/types').Sprint>('/sprints', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: { name?: string; goal?: string; start_date?: string | null; end_date?: string | null; status?: string }) =>
      fetchJSON<import('@/types').Sprint>(`/sprints/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/sprints/${id}`, { method: 'DELETE' }),
  },

  focusMode: {
    listPlans: () =>
      fetchJSON<{ plans: import('@/types').FocusPlan[] }>('/focus-mode/plans'),
    createPlan: (data: { name: string; color?: string; icon?: string }) =>
      fetchJSON<import('@/types').FocusPlan>('/focus-mode/plans', { method: 'POST', body: JSON.stringify(data) }),
    updatePlan: (id: string, data: Partial<Pick<import('@/types').FocusPlan, 'name' | 'color' | 'icon' | 'planning_answers' | 'sort_order' | 'is_archived'>>) =>
      fetchJSON<import('@/types').FocusPlan>(`/focus-mode/plans/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    updatePlanningAnswers: (id: string, planning_answers: Record<string, string>) =>
      fetchJSON<import('@/types').FocusPlan>(`/focus-mode/plans/${id}/planning-answers`, { method: 'PUT', body: JSON.stringify({ planning_answers }) }),
    deletePlan: (id: string) =>
      fetchJSON<{ success: boolean }>(`/focus-mode/plans/${id}`, { method: 'DELETE' }),

    listGoals: (planId: string) =>
      fetchJSON<{ goals: import('@/types').FocusGoal[] }>(`/focus-mode/plans/${planId}/goals`),
    createGoal: (planId: string, data: { title: string; description?: string; goal_type: import('@/types').FocusGoalType }) =>
      fetchJSON<import('@/types').FocusGoal>(`/focus-mode/plans/${planId}/goals`, { method: 'POST', body: JSON.stringify(data) }),
    updateGoal: (goalId: string, data: Partial<Pick<import('@/types').FocusGoal, 'title' | 'description' | 'goal_type' | 'status' | 'sort_order'>>) =>
      fetchJSON<import('@/types').FocusGoal>(`/focus-mode/goals/${goalId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteGoal: (goalId: string) =>
      fetchJSON<{ success: boolean }>(`/focus-mode/goals/${goalId}`, { method: 'DELETE' }),

    listTasks: (planId: string, date: string) =>
      fetchJSON<{ tasks: import('@/types').FocusDailyTask[] }>(`/focus-mode/plans/${planId}/tasks?date=${encodeURIComponent(date)}`),
    createTask: (planId: string, data: { task_date: string; title: string; notes?: string; priority?: import('@/types').FocusPriority; goal_id?: string | null }) =>
      fetchJSON<import('@/types').FocusDailyTask>(`/focus-mode/plans/${planId}/tasks`, { method: 'POST', body: JSON.stringify(data) }),
    createTasksBulk: (planId: string, task_date: string, tasks: import('@/types').FocusTaskDraft[]) =>
      fetchJSON<{ tasks: import('@/types').FocusDailyTask[] }>(`/focus-mode/plans/${planId}/tasks/bulk`, { method: 'POST', body: JSON.stringify({ task_date, tasks }) }),
    updateTask: (taskId: string, data: Partial<Pick<import('@/types').FocusDailyTask, 'title' | 'notes' | 'priority' | 'is_completed' | 'sort_order' | 'goal_id'>>) =>
      fetchJSON<import('@/types').FocusDailyTask>(`/focus-mode/tasks/${taskId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteTask: (taskId: string) =>
      fetchJSON<{ success: boolean }>(`/focus-mode/tasks/${taskId}`, { method: 'DELETE' }),
    rollover: (planId: string, date: string) =>
      fetchJSON<{ moved: import('@/types').FocusDailyTask[] }>(`/focus-mode/plans/${planId}/rollover`, { method: 'POST', body: JSON.stringify({ date }) }),
    stats: () =>
      fetchJSON<import('@/types').FocusStats>('/focus-mode/stats'),
    generateDailyTasks: (planId: string, date: string) =>
      fetchJSON<{ drafts: import('@/types').FocusTaskDraft[]; model?: string }>(`/focus-mode/plans/${planId}/ai/daily-tasks`, { method: 'POST', body: JSON.stringify({ date }) }),
  },

  relationships: {
    list: (params?: { search?: string; type?: string; importance?: string; archived?: boolean }) => {
      const qp = new URLSearchParams();
      if (params?.search) qp.set('search', params.search);
      if (params?.type) qp.set('type', params.type);
      if (params?.importance) qp.set('importance', params.importance);
      if (params?.archived) qp.set('archived', 'true');
      return fetchJSON<{ relationships: unknown[] }>(`/relationships?${qp.toString()}`);
    },
    analytics: () => fetchJSON<unknown>('/relationships/analytics'),
    get: (id: string) => fetchJSON<unknown>(`/relationships/${id}`),
    create: (data: Record<string, unknown>) =>
      fetchJSON<unknown>('/relationships', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Record<string, unknown>) =>
      fetchJSON<unknown>(`/relationships/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/relationships/${id}`, { method: 'DELETE' }),
    getInteractions: (id: string) => fetchJSON<unknown>(`/relationships/${id}/interactions`),
    createInteraction: (id: string, data: Record<string, unknown>) =>
      fetchJSON<unknown>(`/relationships/${id}/interactions`, { method: 'POST', body: JSON.stringify(data) }),
    deleteInteraction: (id: string, iid: string) =>
      fetchJSON<{ success: boolean }>(`/relationships/${id}/interactions/${iid}`, { method: 'DELETE' }),
  },

  exportTasks: (workspaceId: string, format: 'json' | 'csv' = 'json') => {    const url = `${API_BASE}/export/tasks?workspace_id=${encodeURIComponent(workspaceId)}&format=${format}`;
    window.open(url, '_blank');
  },

  importTasks: (workspaceId: string, tasks: Array<Partial<import('@/types').Task>>) =>
    fetchJSON<{ success: boolean; imported: number; ids: string[] }>('/import/tasks', {
      method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, tasks }),
    }),

  profileSettings: {
    get: () =>
      fetchJSON<import('@/types').UserProfileSettings>('/auth/profile/settings'),
    update: (data: Partial<import('@/types').UserProfileSettings>) =>
      fetchJSON<import('@/types').UserProfileSettings>('/auth/profile/settings', {
        method: 'PUT', body: JSON.stringify(data),
      }),
    testEmail: () =>
      fetchJSON<{ ok: boolean; to: string }>('/notifications/test-email', { method: 'POST', body: '{}' }),
  },

  userSettings: {
    get: () =>
      fetchJSON<Record<string, unknown>>('/user/settings'),
    update: (data: Record<string, unknown>) =>
      fetchJSON<Record<string, unknown>>('/user/settings', {
        method: 'PUT', body: JSON.stringify(data),
      }),
  },

  assets: {
    list: (params?: { category?: string; status?: string }) => {
      const qp = new URLSearchParams();
      if (params?.category) qp.set('category', params.category);
      if (params?.status) qp.set('status', params.status);
      const qs = qp.toString();
      return fetchJSON<{ assets: AssetRecord[] }>(`/assets${qs ? `?${qs}` : ''}`);
    },
    get: (id: string) => fetchJSON<{ asset: AssetRecord; valuations: AssetValuation[] }>(`/assets/${id}`),
    summary: () => fetchJSON<AssetSummary>('/assets/summary'),
    create: (data: Partial<AssetRecord> & { name: string; category: string; current_value: number }) =>
      fetchJSON<AssetRecord>('/assets', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<AssetRecord>) =>
      fetchJSON<AssetRecord>(`/assets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/assets/${id}`, { method: 'DELETE' }),
    getValuations: (id: string) =>
      fetchJSON<{ valuations: AssetValuation[] }>(`/assets/${id}/valuations`),
    addValuation: (id: string, data: { value: number; note?: string; valuation_date?: string }) =>
      fetchJSON<AssetValuation>(`/assets/${id}/valuations`, { method: 'POST', body: JSON.stringify(data) }),
  },

  checklistProjects: {
    list: (params?: { archived?: boolean }) => {
      const qp = new URLSearchParams();
      if (params?.archived) qp.set('archived', 'true');
      const qs = qp.toString();
      return fetchJSON<{ projects: ChecklistProject[] }>(`/checklist-projects${qs ? `?${qs}` : ''}`);
    },
    create: (data: { name: string; description?: string; color?: string; icon?: string }) =>
      fetchJSON<ChecklistProject>('/checklist-projects', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<ChecklistProject>) =>
      fetchJSON<ChecklistProject>(`/checklist-projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/checklist-projects/${id}`, { method: 'DELETE' }),
  },

  checklists: {
    list: (projectId: string, params?: { archived?: boolean }) => {
      const qp = new URLSearchParams({ project_id: projectId });
      if (params?.archived) qp.set('archived', 'true');
      return fetchJSON<{ checklists: Checklist[] }>(`/checklists?${qp.toString()}`);
    },
    create: (data: { project_id: string; name: string; description?: string; due_date?: string; due_time?: string; priority?: string }) =>
      fetchJSON<Checklist>('/checklists', { method: 'POST', body: JSON.stringify(data) }),
    get: (id: string) =>
      fetchJSON<{ checklist: Checklist; items: ChecklistItem[] }>(`/checklists/${id}`),
    update: (id: string, data: Partial<Checklist>) =>
      fetchJSON<Checklist>(`/checklists/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/checklists/${id}`, { method: 'DELETE' }),
    listItems: (id: string) =>
      fetchJSON<{ items: ChecklistItem[] }>(`/checklists/${id}/items`),
    addItem: (id: string, data: { title: string; notes?: string; due_date?: string; due_time?: string; priority?: string }) =>
      fetchJSON<ChecklistItem>(`/checklists/${id}/items`, { method: 'POST', body: JSON.stringify(data) }),
    updateItem: (checklistId: string, itemId: string, data: Partial<ChecklistItem>) =>
      fetchJSON<ChecklistItem>(`/checklists/${checklistId}/items/${itemId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteItem: (checklistId: string, itemId: string) =>
      fetchJSON<{ success: boolean }>(`/checklists/${checklistId}/items/${itemId}`, { method: 'DELETE' }),
  },

  connectors: {
    telegram: {
      list: () =>
        fetchJSON<TelegramConnector[]>('/connectors/telegram'),
      create: (data: { bot_token: string; label?: string; default_workspace_id?: string | null }) =>
        fetchJSON<TelegramConnector>('/connectors/telegram', {
          method: 'POST', body: JSON.stringify(data),
        }),
      update: (id: string, data: { label?: string; is_active?: boolean; default_workspace_id?: string | null }) =>
        fetchJSON<TelegramConnector>(`/connectors/telegram/${id}`, {
          method: 'PATCH', body: JSON.stringify(data),
        }),
      regeneratePair: (id: string) =>
        fetchJSON<TelegramConnector>(`/connectors/telegram/${id}/regenerate-pair`, {
          method: 'POST', body: '{}',
        }),
      sendTest: (id: string) =>
        fetchJSON<{ success: boolean }>(`/connectors/telegram/${id}/test`, {
          method: 'POST', body: '{}',
        }),
      delete: (id: string) =>
        fetchJSON<{ success: boolean }>(`/connectors/telegram/${id}`, { method: 'DELETE' }),
    },
  },

  study: {
    // Subjects
    listSubjects: () =>
      fetchJSON<{ subjects: import('@/types').StudySubject[] }>('/study/subjects'),
    createSubject: (data: { name: string; description?: string; icon?: string; color?: string; target_date?: string; notes?: string }) =>
      fetchJSON<import('@/types').StudySubject>('/study/subjects', { method: 'POST', body: JSON.stringify(data) }),
    getSubject: (id: string) =>
      fetchJSON<import('@/types').StudySubject & { nodes: import('@/types').StudyRoadmapNode[] }>(`/study/subjects/${id}`),
    updateSubject: (id: string, data: Partial<import('@/types').StudySubject> & Record<string, unknown>) =>
      fetchJSON<import('@/types').StudySubject>(`/study/subjects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteSubject: (id: string) =>
      fetchJSON<{ success: boolean }>(`/study/subjects/${id}`, { method: 'DELETE' }),

    // Roadmap nodes
    listNodes: (subjectId: string) =>
      fetchJSON<{ nodes: import('@/types').StudyRoadmapNode[] }>(`/study/subjects/${subjectId}/nodes`),
    createNode: (subjectId: string, data: { title: string; description?: string; estimated_hours?: number; resources?: import('@/types').StudyResource[] }) =>
      fetchJSON<import('@/types').StudyRoadmapNode>(`/study/subjects/${subjectId}/nodes`, { method: 'POST', body: JSON.stringify(data) }),
    updateNode: (nodeId: string, data: Partial<import('@/types').StudyRoadmapNode> & Record<string, unknown>) =>
      fetchJSON<import('@/types').StudyRoadmapNode>(`/study/nodes/${nodeId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteNode: (nodeId: string) =>
      fetchJSON<{ success: boolean }>(`/study/nodes/${nodeId}`, { method: 'DELETE' }),

    // Study sessions
    listSessions: (params?: { subject_id?: string; limit?: number; offset?: number }) => {
      const qp = new URLSearchParams();
      if (params?.subject_id) qp.set('subject_id', params.subject_id);
      if (params?.limit) qp.set('limit', String(params.limit));
      if (params?.offset) qp.set('offset', String(params.offset));
      return fetchJSON<{ sessions: import('@/types').StudySession[] }>(`/study/sessions${qp.toString() ? `?${qp.toString()}` : ''}`);
    },
    createSession: (data: { subject_id: string; duration_minutes: number; notes?: string; session_date?: string; started_at?: string; ended_at?: string }) =>
      fetchJSON<import('@/types').StudySession>('/study/sessions', { method: 'POST', body: JSON.stringify(data) }),
    deleteSession: (id: string) =>
      fetchJSON<{ success: boolean }>(`/study/sessions/${id}`, { method: 'DELETE' }),

    // Quizzes
    listQuizzes: (params?: { subject_id?: string }) => {
      const qp = new URLSearchParams();
      if (params?.subject_id) qp.set('subject_id', params.subject_id);
      return fetchJSON<{ quizzes: import('@/types').QuizSet[] }>(`/study/quizzes${qp.toString() ? `?${qp.toString()}` : ''}`);
    },
    createQuiz: (data: { title: string; description?: string; subject_id?: string }) =>
      fetchJSON<import('@/types').QuizSet>('/study/quizzes', { method: 'POST', body: JSON.stringify(data) }),
    generateQuiz: (data: { title: string; source_text: string; subject_id?: string; num_questions?: number; difficulty?: string }) =>
      fetchJSON<import('@/types').QuizSet & { questions: import('@/types').QuizQuestion[] }>('/study/quizzes/generate', { method: 'POST', body: JSON.stringify(data) }),
    getQuiz: (id: string) =>
      fetchJSON<import('@/types').QuizSet & { questions: import('@/types').QuizQuestion[]; attempts: import('@/types').QuizAttempt[] }>(`/study/quizzes/${id}`),
    deleteQuiz: (id: string) =>
      fetchJSON<{ success: boolean }>(`/study/quizzes/${id}`, { method: 'DELETE' }),
    addQuestion: (quizId: string, data: { question: string; options: import('@/types').QuizOption[]; explanation?: string; difficulty?: string }) =>
      fetchJSON<import('@/types').QuizQuestion>(`/study/quizzes/${quizId}/questions`, { method: 'POST', body: JSON.stringify(data) }),
    updateQuestion: (qid: string, data: Partial<import('@/types').QuizQuestion>) =>
      fetchJSON<import('@/types').QuizQuestion>(`/study/questions/${qid}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteQuestion: (qid: string) =>
      fetchJSON<{ success: boolean }>(`/study/questions/${qid}`, { method: 'DELETE' }),
    submitAttempt: (quizId: string, data: { score: number; total: number; time_seconds?: number; answers?: unknown[] }) =>
      fetchJSON<{ id: string; score: number; total: number; scorePct: number }>(`/study/quizzes/${quizId}/attempts`, { method: 'POST', body: JSON.stringify(data) }),

    // Flashcard decks
    listDecks: (params?: { subject_id?: string }) => {
      const qp = new URLSearchParams();
      if (params?.subject_id) qp.set('subject_id', params.subject_id);
      return fetchJSON<{ decks: import('@/types').FlashcardDeck[] }>(`/study/flashcards${qp.toString() ? `?${qp.toString()}` : ''}`);
    },
    createDeck: (data: { title: string; description?: string; subject_id?: string }) =>
      fetchJSON<import('@/types').FlashcardDeck>('/study/flashcards/decks', { method: 'POST', body: JSON.stringify(data) }),
    generateFlashcards: (data: { title: string; source_text: string; subject_id?: string; num_cards?: number }) =>
      fetchJSON<import('@/types').FlashcardDeck & { cards: import('@/types').Flashcard[] }>('/study/flashcards/generate', { method: 'POST', body: JSON.stringify(data) }),
    getDeck: (id: string) =>
      fetchJSON<import('@/types').FlashcardDeck & { cards: import('@/types').Flashcard[] }>(`/study/flashcards/decks/${id}`),
    updateDeck: (id: string, data: { title?: string; description?: string; subject_id?: string }) =>
      fetchJSON<import('@/types').FlashcardDeck>(`/study/flashcards/decks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteDeck: (id: string) =>
      fetchJSON<{ success: boolean }>(`/study/flashcards/decks/${id}`, { method: 'DELETE' }),
    addCard: (deckId: string, data: { front: string; back: string; hint?: string; difficulty?: string; tags?: string[] }) =>
      fetchJSON<import('@/types').Flashcard>(`/study/flashcards/decks/${deckId}/cards`, { method: 'POST', body: JSON.stringify(data) }),
    updateCard: (cid: string, data: Partial<import('@/types').Flashcard>) =>
      fetchJSON<import('@/types').Flashcard>(`/study/flashcards/cards/${cid}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteCard: (cid: string) =>
      fetchJSON<{ success: boolean }>(`/study/flashcards/cards/${cid}`, { method: 'DELETE' }),
    reviewCard: (cid: string, rating: 0 | 1 | 2 | 3) =>
      fetchJSON<import('@/types').Flashcard>(`/study/flashcards/cards/${cid}/review`, { method: 'POST', body: JSON.stringify({ rating }) }),
    dueCards: (params?: { deck_id?: string; limit?: number }) => {
      const qp = new URLSearchParams();
      if (params?.deck_id) qp.set('deck_id', params.deck_id);
      if (params?.limit) qp.set('limit', String(params.limit));
      return fetchJSON<{ cards: import('@/types').Flashcard[]; count: number }>(`/study/flashcards/due${qp.toString() ? `?${qp.toString()}` : ''}`);
    },

    // Research sessions
    listResearch: () =>
      fetchJSON<{ sessions: import('@/types').StudyResearchSession[] }>('/study/research'),
    createResearch: (data: { title?: string; subject_id?: string }) =>
      fetchJSON<import('@/types').StudyResearchSession>('/study/research', { method: 'POST', body: JSON.stringify(data) }),
    getResearch: (id: string) =>
      fetchJSON<import('@/types').StudyResearchSession>(`/study/research/${id}`),
    deleteResearch: (id: string) =>
      fetchJSON<{ success: boolean }>(`/study/research/${id}`, { method: 'DELETE' }),
    chatResearch: (id: string, message: string) =>
      fetchJSON<{ message: import('@/types').StudyResearchMessage; model?: string }>(`/study/research/${id}/chat`, { method: 'POST', body: JSON.stringify({ message }) }),

    // Stats
    stats: () =>
      fetchJSON<import('@/types').StudyStats>('/study/stats'),
  },
};

export type TelegramConnector = {
  id: string;
  label: string;
  bot_id: number | null;
  bot_username: string;
  bot_name: string;
  token_preview: string;
  linked_chat_id: number | null;
  linked_chat_name: string;
  pair_code: string;
  default_workspace_id: string | null;
  is_active: boolean;
  last_error: string;
  created_at: string;
  updated_at: string;
};

export type AssetCategory =
  | 'real_estate' | 'vehicle' | 'investment' | 'cash' | 'crypto'
  | 'business' | 'collectible' | 'equipment' | 'intellectual_property' | 'other';

export type AssetStatus = 'active' | 'sold' | 'disposed' | 'transferred';

export type AssetRecord = {
  id: string;
  user_id: string;
  name: string;
  category: AssetCategory;
  status: AssetStatus;
  current_value: number;
  purchase_value: number | null;
  purchase_date: string | null;
  sold_value: number | null;
  sold_date: string | null;
  currency: string;
  location: string | null;
  serial_number: string | null;
  insurance_info: string | null;
  depreciation_rate: number | null;
  tags: string[];
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type AssetValuation = {
  id: string;
  asset_id: string;
  user_id: string;
  value: number;
  note: string | null;
  valuation_date: string;
  created_at: string;
};

export type AssetSummary = {
  total_active_value: number;
  total_all_value: number;
  total_count: number;
  active_count: number;
  by_category: Record<string, { count: number; total_value: number }>;
};

export type ChecklistProject = {
  id: string;
  user_id: string;
  name: string;
  description: string;
  color: string;
  icon: string;
  sort_order: number;
  is_archived: number;
  created_at: string;
  updated_at: string;
};

export type Checklist = {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  description: string;
  due_date: string;
  due_time: string;
  priority: 'high' | 'normal' | 'low';
  is_completed: number;
  is_archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type ChecklistItem = {
  id: string;
  checklist_id: string;
  user_id: string;
  title: string;
  notes: string;
  is_checked: number;
  due_date: string;
  due_time: string;
  priority: 'high' | 'normal' | 'low';
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};
