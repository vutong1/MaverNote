/**
 * Proxies GET /api/notifications/stream → Express (notification-scheduler SSE).
 *
 * Why: Some deployments send all /api traffic to Next first. Rewrites can fail or
 * mis-handle long-lived SSE streams → browser sees 404. This route runs on the
 * Node server and forwards cookies + streaming body to BACKEND_URL.
 *
 * When Nginx sends /api/* straight to the backend container, this handler is never hit.
 *
 * Fix (2026-04): Added proper SSE headers and error handling for ERR_HTTP2_PROTOCOL_ERROR.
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
        accept: 'text/event-stream',
        'cache-control': 'no-cache',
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

  if (res.status !== 200) {
    const body = await res.text().catch(() => '');
    return new Response(body || JSON.stringify({ error: 'Upstream error' }), {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('content-type') || 'application/json' },
    });
  }

  const responseHeaders = new Headers();
  responseHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-cache, no-store, no-transform');
  responseHeaders.set('X-Accel-Buffering', 'no');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  // Do NOT set Transfer-Encoding or Connection — hop-by-hop headers are managed by the Node runtime.

  return new Response(res.body, {
    status: 200,
    headers: responseHeaders,
  });
}
