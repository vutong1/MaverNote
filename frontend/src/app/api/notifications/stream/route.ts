/**
 * Proxies GET /api/notifications/stream → Express (notification-scheduler SSE).
 *
 * Why: Some deployments send all /api traffic to Next first. Rewrites can fail or
 * mis-handle long-lived SSE streams → browser sees 404. This route runs on the
 * Node server and forwards cookies + streaming body to BACKEND_URL.
 *
 * When Nginx sends /api/* straight to the backend container, this handler is never hit.
 */

import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function backendBase(): string {
  return (process.env.BACKEND_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
}

export async function GET(request: NextRequest) {
  const target = `${backendBase()}/api/notifications/stream${request.nextUrl.search}`;
  let res: Response;
  try {
    res = await fetch(target, {
      method: 'GET',
      headers: {
        cookie: request.headers.get('cookie') || '',
      },
      cache: 'no-store',
    });
  } catch (e) {
    console.error('[notifications/stream proxy] fetch failed:', e);
    return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const headers = new Headers();
  const ct = res.headers.get('content-type');
  if (ct) headers.set('Content-Type', ct);
  headers.set('Cache-Control', 'no-cache, no-store, no-transform');
  headers.set('X-Accel-Buffering', 'no');

  return new Response(res.body, {
    status: res.status,
    headers,
  });
}
