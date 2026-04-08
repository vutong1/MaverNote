export const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const API_BASE = `${API_ORIGIN}/api`;

async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${API_BASE}${url}`, {
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // send httpOnly auth cookie automatically
      signal: controller.signal,
      ...options,
    });
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { error?: string };
        detail = j.error || '';
      } catch {
        /* ignore */
      }
      // Auto-redirect on 401 (expired/invalid cookie) — except for auth calls
      if (res.status === 401 && typeof window !== 'undefined' && !url.startsWith('/auth/')) {
        window.location.href = '/login';
      }
      const err = new Error(detail || `API error: ${res.status}`);
      (err as Error & { httpStatus: number }).httpStatus = res.status;
      throw err;
    }
    return res.json();
  } finally {
    clearTimeout(timeout);
  }
}

export const api = {
  categories: {
    list: () => fetchJSON<import('@/types').Category[]>('/categories'),
    create: (data: Partial<import('@/types').Category>) =>
      fetchJSON<import('@/types').Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Category>) =>
      fetchJSON<import('@/types').Category>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/categories/${id}`, { method: 'DELETE' }),
  },

  tasks: {
    list: (params?: Record<string, string>) => {
      const query = params ? '?' + new URLSearchParams(params).toString() : '';
      return fetchJSON<import('@/types').Task[]>(`/tasks${query}`);
    },
    get: (id: string) => fetchJSON<import('@/types').Task>(`/tasks/${id}`),
    create: (data: Partial<import('@/types').Task>) =>
      fetchJSON<import('@/types').Task>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Task>) =>
      fetchJSON<import('@/types').Task>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/tasks/${id}`, { method: 'DELETE' }),
    reorder: (taskIds: string[]) =>
      fetchJSON<{ success: boolean }>('/tasks/reorder', { method: 'POST', body: JSON.stringify({ taskIds }) }),
  },

  docs: {
    list: (params?: Record<string, string>) => {
      const query = params ? '?' + new URLSearchParams(params).toString() : '';
      return fetchJSON<import('@/types').Doc[]>(`/docs${query}`);
    },
    tree: (categoryId?: string) => {
      const query = categoryId ? `?category_id=${categoryId}` : '';
      return fetchJSON<import('@/types').Doc[]>(`/docs/tree${query}`);
    },
    get: (id: string) => fetchJSON<import('@/types').Doc>(`/docs/${id}`),
    children: (id: string) => fetchJSON<import('@/types').Doc[]>(`/docs/${id}/children`),
    breadcrumbs: (id: string) => fetchJSON<import('@/types').DocBreadcrumb[]>(`/docs/${id}/breadcrumbs`),
    create: (data: Partial<import('@/types').Doc>) =>
      fetchJSON<import('@/types').Doc>('/docs', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<import('@/types').Doc>) =>
      fetchJSON<import('@/types').Doc>(`/docs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) =>
      fetchJSON<{ success: boolean }>(`/docs/${id}`, { method: 'DELETE' }),
  },

  shares: {
    create: (data: { category_id?: string | null; doc_id?: string | null; scope?: string; mode?: string; is_public?: boolean }) =>
      fetchJSON<{ id: string; category_id: string | null; doc_id: string | null; scope: string; mode: string; is_public: number; created_at: string }>('/shares', { method: 'POST', body: JSON.stringify(data) }),
    list: (params: { category_id?: string | null; doc_id?: string; all_tasks?: boolean }) => {
      const qp = new URLSearchParams();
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

  stats: () => fetchJSON<{ total: number; completed: number; inProgress: number; stalled: number }>('/stats'),

  settings: {
    notifications: {
      get: () =>
        fetchJSON<{ webhookUrl: string; webhookSecretSet: boolean; maxNagLoops: number }>(
          '/settings/notifications'
        ),
      put: (body: { webhookUrl?: string; webhookSecret?: string; maxNagLoops?: number }) =>
        fetchJSON<{ webhookUrl: string; webhookSecretSet: boolean; maxNagLoops: number }>(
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
    locationFeed: () =>
      fetchJSON<Array<{ id: string; title: string; reminders: import('@/types').Reminder[] }>>(
        '/reminders/location-feed'
      ),
  },

  ai: {
    getConfig: () => fetchJSON<Record<string, unknown>>('/ai/config'),
    updateConfig: (data: Record<string, unknown>) =>
      fetchJSON<Record<string, unknown>>('/ai/config', { method: 'PUT', body: JSON.stringify(data) }),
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
        if (!res.ok || !res.body) { onError(`API error: ${res.status}`); return; }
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
              const parsed = JSON.parse(raw) as { token?: string; error?: string; model?: string };
              if (parsed.error) { onError(parsed.error); return; }
              if (parsed.model) { onDone?.({ model: parsed.model }); }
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
      fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number }>('/auth/login', {
        method: 'POST', body: JSON.stringify({ email, password }),
      }),
    register: (email: string, password: string, name?: string) =>
      fetchJSON<{ user: import('@/types').User; message: string }>('/auth/register', {
        method: 'POST', body: JSON.stringify({ email, password, name }),
      }),
    me: () => fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number | null }>('/auth/me'),
    refresh: () => fetchJSON<{ user: import('@/types').User; tokenExpiresAt: number }>('/auth/refresh', { method: 'POST', body: '{}' }),
    logout: () => fetchJSON<{ success: boolean }>('/auth/logout', { method: 'POST', body: '{}' }),
    updateProfile: (data: { name?: string; password?: string }) =>
      fetchJSON<{ user: import('@/types').User }>('/auth/profile', {
        method: 'PUT', body: JSON.stringify(data),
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
    stats: () => fetchJSON<import('@/types').AdminStats>('/admin/stats'),
  },
};
