/**
 * WebSocket server module for real-time collaboration.
 *
 * Uses `ws` library for WebSocket connections and Yjs CRDT for
 * conflict-free document collaboration. Attaches to the existing
 * HTTP server created by server.js.
 *
 * Exports:
 *   attachWebSocket(server)   — attach WS server to http.Server
 *   broadcastEntityChange()   — push entity mutations to workspace subscribers
 */

const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const Redis = require('ioredis');
const Y = require('yjs');
const {
  encodeStateAsUpdate,
  applyUpdate,
} = require('yjs');
const { queryOne, queryAll, execute } = require('./database');

const JWT_SECRET = process.env.JWT_SECRET || 'mavernote-jwt-secret-change-me';

const COOKIE_NAME = 'auth_token';

function parseCookieToken(cookieHeader) {
  if (!cookieHeader) return null;
  for (const part of String(cookieHeader).split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx < 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === COOKIE_NAME) return decodeURIComponent(v);
  }
  return null;
}

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------

/** @type {Map<WebSocket, ClientState>} */
const clients = new Map();

/** workspace_id → Set<WebSocket> */
const workspaceSubscribers = new Map();

/** doc_id → DocRoom */
const docRooms = new Map();

/** user_id → Set<WebSocket> — track connections per user for limits */
const userConnections = new Map();

const MAX_CONNECTIONS_PER_USER = 100;
const HEARTBEAT_INTERVAL_MS = 30_000;
const PERSIST_DEBOUNCE_MS = 2_000;
const GC_DELAY_MS = 30_000;
const MAX_MESSAGES_PER_SECOND = 200;
const AUTH_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} ClientState
 * @property {string|null} userId
 * @property {string|null} email
 * @property {string|null} name
 * @property {string|null} role
 * @property {boolean} authenticated
 * @property {Set<string>} workspaces  — subscribed workspace IDs
 * @property {Set<string>} docs        — joined doc IDs
 * @property {boolean} alive           — heartbeat flag
 * @property {number} msgCount         — messages in the current rate window
 * @property {number} msgWindowStart   — ms timestamp of current rate window
 */

/**
 * @typedef {Object} DocRoom
 * @property {Y.Doc} ydoc
 * @property {Set<WebSocket>} clients
 * @property {NodeJS.Timeout|null} persistTimer
 * @property {NodeJS.Timeout|null} gcTimer
 * @property {boolean} dirty
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function send(ws, obj) {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(obj));
    } catch { /* ignore send errors on closing sockets */ }
  }
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

function rateLimitOk(state) {
  const now = Date.now();
  if (now - state.msgWindowStart > 1000) {
    state.msgCount = 0;
    state.msgWindowStart = now;
  }
  state.msgCount++;
  return state.msgCount <= MAX_MESSAGES_PER_SECOND;
}

// ---------------------------------------------------------------------------
// Yjs persistence helpers
// ---------------------------------------------------------------------------

async function loadDocFromDB(docId) {
  const row = await queryOne(
    'SELECT state FROM doc_yjs_state WHERE doc_id = $1',
    [docId],
  );
  const ydoc = new Y.Doc();
  if (row && row.state) {
    try {
      applyUpdate(ydoc, new Uint8Array(row.state));
    } catch (err) {
      console.error(`[ws] Failed to apply stored Yjs state for doc ${docId}:`, err.message);
    }
  }
  return ydoc;
}

async function persistDoc(docId, ydoc) {
  try {
    const update = Buffer.from(encodeStateAsUpdate(ydoc));
    await execute(
      `INSERT INTO doc_yjs_state (doc_id, state, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (doc_id) DO UPDATE SET state = $2, updated_at = NOW()`,
      [docId, update],
    );
  } catch (err) {
    console.error(`[ws] Failed to persist doc ${docId}:`, err.message);
    throw err; // rethrow so callers can re-mark dirty for retry
  }
}

function schedulePersist(docId) {
  const room = docRooms.get(docId);
  if (!room) return;
  room.dirty = true;
  if (room.persistTimer) clearTimeout(room.persistTimer);
  room.persistTimer = setTimeout(async () => {
    room.persistTimer = null;
    if (room.dirty) {
      room.dirty = false;
      try {
        await persistDoc(docId, room.ydoc);
      } catch {
        // Re-mark dirty so the next write or GC will trigger another persist attempt
        const r = docRooms.get(docId);
        if (r) r.dirty = true;
      }
    }
  }, PERSIST_DEBOUNCE_MS);
}

function cancelGC(docId) {
  const room = docRooms.get(docId);
  if (room && room.gcTimer) {
    clearTimeout(room.gcTimer);
    room.gcTimer = null;
  }
}

function scheduleGC(docId) {
  const room = docRooms.get(docId);
  if (!room) return;
  if (room.gcTimer) clearTimeout(room.gcTimer);
  room.gcTimer = setTimeout(async () => {
    const r = docRooms.get(docId);
    if (r && r.clients.size === 0) {
      if (r.persistTimer) {
        clearTimeout(r.persistTimer);
        r.persistTimer = null;
      }
      if (r.dirty) {
        r.dirty = false;
        try {
          await persistDoc(docId, r.ydoc);
        } catch {
          // GC is proceeding regardless — log already emitted inside persistDoc
        }
      }
      r.ydoc.destroy();
      docRooms.delete(docId);
      console.log(`[ws] GC doc ${docId}`);
    }
  }, GC_DELAY_MS);
}

// ---------------------------------------------------------------------------
// Room / presence helpers
// ---------------------------------------------------------------------------

async function getOrCreateRoom(docId) {
  let room = docRooms.get(docId);
  if (room) {
    cancelGC(docId);
    return room;
  }
  const ydoc = await loadDocFromDB(docId);
  room = { ydoc, clients: new Set(), persistTimer: null, gcTimer: null, dirty: false };
  docRooms.set(docId, room);
  return room;
}

function buildPresenceList(room) {
  const users = [];
  const seen = new Set();
  for (const ws of room.clients) {
    const st = clients.get(ws);
    if (st && st.authenticated && !seen.has(st.userId)) {
      seen.add(st.userId);
      users.push({ user_id: st.userId, email: st.email, name: st.name });
    }
  }
  return users;
}

function broadcastPresence(docId) {
  const room = docRooms.get(docId);
  if (!room) return;
  const users = buildPresenceList(room);
  const msg = { type: 'presence', doc_id: docId, users };
  for (const ws of room.clients) send(ws, msg);
}

// ---------------------------------------------------------------------------
// Message handlers
// ---------------------------------------------------------------------------

async function handleAuth(ws, state, payload) {
  const token = payload.token;
  if (!token) return send(ws, { type: 'auth-error', message: 'Missing token' });
  const decoded = verifyToken(token);
  if (!decoded) {
    send(ws, { type: 'auth-error', message: 'Invalid or expired token' });
    ws.close(4001, 'auth-error');
    return;
  }
  const ok = await authenticateClient(ws, state, decoded);
  if (!ok) ws.close(4001, 'auth-error');
}

async function authenticateClient(ws, state, decoded) {
  const newUserId = decoded.id || decoded.sub;

  const user = await queryOne('SELECT id, approved, role, token_version FROM users WHERE id = $1', [newUserId]);

  // Guard: if socket closed while we were awaiting the DB query, bail out
  if (ws.readyState !== 1 /* WebSocket.OPEN */) return false;

  if (!user) {
    send(ws, { type: 'auth-error', message: 'User not found' });
    return false;
  }
  if (!user.approved && user.role !== 'admin') {
    send(ws, { type: 'auth-error', message: 'Account pending approval' });
    return false;
  }
  const jwtTv = decoded.tv !== undefined && decoded.tv !== null ? Number(decoded.tv) : 0;
  const dbTv = Number(user.token_version ?? 0);
  if (jwtTv !== dbTv) {
    send(ws, { type: 'auth-error', message: 'Session expired — please sign in again' });
    return false;
  }

  if (state.authenticated && state.userId && state.userId !== newUserId) {
    const oldConns = userConnections.get(state.userId);
    if (oldConns) {
      oldConns.delete(ws);
      if (oldConns.size === 0) userConnections.delete(state.userId);
    }
    for (const wid of state.workspaces) {
      const subs = workspaceSubscribers.get(wid);
      if (subs) { subs.delete(ws); if (subs.size === 0) workspaceSubscribers.delete(wid); }
    }
    for (const docId of state.docs) {
      const room = docRooms.get(docId);
      if (room) { room.clients.delete(ws); broadcastPresence(docId); if (room.clients.size === 0) scheduleGC(docId); }
    }
    state.workspaces.clear();
    state.docs.clear();
  }

  state.userId = newUserId;
  state.email = decoded.email || null;
  state.name = decoded.name || decoded.email || null;
  state.role = user.role || decoded.role || null;
  state.authenticated = true;

  if (!userConnections.has(state.userId)) userConnections.set(state.userId, new Set());
  userConnections.get(state.userId).add(ws);

  send(ws, { type: 'auth-ok', user_id: state.userId, email: state.email });
  return true;
}

async function handleWorkspaceSubscribe(ws, state, payload) {
  if (!state.authenticated) return send(ws, { type: 'error', message: 'Not authenticated' });
  const wid = payload.workspace_id;
  if (!wid) return send(ws, { type: 'error', message: 'Missing workspace_id' });
  // Verify user actually has access to this workspace
  const member = await queryOne(
    'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [wid, state.userId]
  );
  if (!member) return send(ws, { type: 'error', message: 'Workspace access denied' });
  state.workspaces.add(wid);
  if (!workspaceSubscribers.has(wid)) workspaceSubscribers.set(wid, new Set());
  workspaceSubscribers.get(wid).add(ws);
}

function handleWorkspaceUnsubscribe(ws, state, payload) {
  const wid = payload.workspace_id;
  if (!wid) return;
  state.workspaces.delete(wid);
  const subs = workspaceSubscribers.get(wid);
  if (subs) {
    subs.delete(ws);
    if (subs.size === 0) workspaceSubscribers.delete(wid);
  }
}

async function handleDocJoin(ws, state, payload) {
  if (!state.authenticated) return send(ws, { type: 'error', message: 'Not authenticated' });
  const docId = payload.doc_id;
  if (!docId) return send(ws, { type: 'error', message: 'Missing doc_id' });

  try {
    // Verify user has access to this document's workspace or is a doc/category member
    const doc = await queryOne('SELECT id, workspace_id, category_id FROM docs WHERE id = $1', [docId]);
    if (!doc) return send(ws, { type: 'error', message: 'Document not found' });
    const wsMember = await queryOne(
      'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
      [doc.workspace_id, state.userId]
    );
    if (!wsMember) {
      // Check doc_members or category_members as fallback
      const docMember = await queryOne(
        'SELECT 1 FROM doc_members WHERE doc_id = $1 AND user_id = $2', [docId, state.userId]
      );
      const catMember = doc.category_id ? await queryOne(
        'SELECT 1 FROM category_members WHERE category_id = $1 AND user_id = $2', [doc.category_id, state.userId]
      ) : null;
      if (!docMember && !catMember) {
        return send(ws, { type: 'error', message: 'Document access denied' });
      }
    }

    const room = await getOrCreateRoom(docId);
    room.clients.add(ws);
    state.docs.add(docId);

    // Send full state to the joining user
    const stateUpdate = encodeStateAsUpdate(room.ydoc);
    send(ws, {
      type: 'doc-sync',
      doc_id: docId,
      state: Buffer.from(stateUpdate).toString('base64'),
    });

    broadcastPresence(docId);
  } catch (err) {
    console.error(`[ws] doc-join error for ${docId}:`, err.message);
    send(ws, { type: 'error', message: 'Failed to join document' });
  }
}

function handleDocLeave(ws, state, payload) {
  const docId = payload.doc_id;
  if (!docId) return;
  removeFromDoc(ws, state, docId);
}

const MAX_YJS_UPDATE_BYTES = 5 * 1024 * 1024; // 5 MB per update

function handleDocUpdate(ws, state, payload) {
  if (!state.authenticated) return;
  const docId = payload.doc_id;
  const updateB64 = payload.update;
  if (!docId || !updateB64) return;

  // Guard against oversized Yjs updates (DoS protection)
  if (typeof updateB64 !== 'string' || updateB64.length > MAX_YJS_UPDATE_BYTES * 1.4) {
    send(ws, { type: 'error', message: 'Update payload too large' });
    return;
  }

  const room = docRooms.get(docId);
  if (!room || !room.clients.has(ws)) return;

  try {
    const update = Uint8Array.from(Buffer.from(updateB64, 'base64'));
    if (update.byteLength > MAX_YJS_UPDATE_BYTES) {
      send(ws, { type: 'error', message: 'Update payload too large' });
      return;
    }
    applyUpdate(room.ydoc, update);

    // Broadcast to local clients in this room
    const msg = { type: 'doc-update', doc_id: docId, update: updateB64, user_id: state.userId };
    for (const peer of room.clients) {
      if (peer !== ws) send(peer, msg);
    }

    // Fan-out to other workers via Redis (they apply + relay to their local clients)
    publishDocUpdate(docId, updateB64, state.userId);

    schedulePersist(docId);
  } catch (err) {
    console.error(`[ws] doc-update error for ${docId}:`, err.message);
  }
}

function handleAwarenessUpdate(ws, state, payload) {
  if (!state.authenticated) return;
  const docId = payload.doc_id;
  const updateB64 = payload.update;
  if (!docId || !updateB64) return;
  if (typeof updateB64 === 'string' && updateB64.length > 512 * 1024) return; // 512 KB max

  const room = docRooms.get(docId);
  if (!room || !room.clients.has(ws)) return;

  const msg = { type: 'awareness-update', doc_id: docId, update: updateB64, user_id: state.userId };
  for (const peer of room.clients) {
    if (peer !== ws) send(peer, msg);
  }
  publishAwareness(docId, updateB64, state.userId);
}

function handleCursorUpdate(ws, state, payload) {
  if (!state.authenticated) return;
  const docId = payload.doc_id;
  if (!docId) return;
  if (payload.cursor && JSON.stringify(payload.cursor).length > 4096) return;

  const room = docRooms.get(docId);
  if (!room || !room.clients.has(ws)) return;

  const msg = { type: 'cursor-update', doc_id: docId, cursor: payload.cursor, user_id: state.userId };
  for (const peer of room.clients) {
    if (peer !== ws) send(peer, msg);
  }
}

// ---------------------------------------------------------------------------
// Cleanup helpers
// ---------------------------------------------------------------------------

function removeFromDoc(ws, state, docId) {
  state.docs.delete(docId);
  const room = docRooms.get(docId);
  if (!room) return;
  room.clients.delete(ws);
  broadcastPresence(docId);
  if (room.clients.size === 0) scheduleGC(docId);
}

function cleanupClient(ws) {
  const state = clients.get(ws);
  if (!state) return;

  // Remove from all docs
  for (const docId of state.docs) {
    const room = docRooms.get(docId);
    if (room) {
      room.clients.delete(ws);
      broadcastPresence(docId);
      if (room.clients.size === 0) scheduleGC(docId);
    }
  }

  // Remove from workspace subscriptions
  for (const wid of state.workspaces) {
    const subs = workspaceSubscribers.get(wid);
    if (subs) {
      subs.delete(ws);
      if (subs.size === 0) workspaceSubscribers.delete(wid);
    }
  }

  // Remove from user connections
  if (state.userId) {
    const conns = userConnections.get(state.userId);
    if (conns) {
      conns.delete(ws);
      if (conns.size === 0) userConnections.delete(state.userId);
    }
  }

  clients.delete(ws);
}

// ---------------------------------------------------------------------------
// Entity change broadcasting (called from server.js REST handlers)
// When Redis is available, publish so every Node worker / container delivers to its local subscribers.
// ---------------------------------------------------------------------------

const ENTITY_REDIS_CHANNEL = 'maver:ws:entity';
const DOC_REDIS_CHANNEL    = 'maver:ws:docupdate';
// Unique per-process identifier so we can skip re-broadcasting messages we published ourselves.
const WORKER_ID = `${process.pid}-${Math.random().toString(36).slice(2)}`;

/** @type {Redis | null} */
let redisPub = null;
/** @type {Redis | null} */
let redisSub = null;

function deliverEntityChangeLocal(workspaceId, entityType, action, entityId, data) {
  const subs = workspaceSubscribers.get(workspaceId);
  if (!subs || subs.size === 0) return;
  const msg = {
    type: 'entity-change',
    workspace_id: workspaceId,
    entity_type: entityType,
    action,
    entity_id: entityId,
    data: data || {},
  };
  for (const ws of subs) send(ws, msg);
}

/**
 * Deliver a doc-update that arrived from Redis to local clients on this worker.
 * Applies the Yjs update to the local room (if open) so the in-memory CRDT stays
 * consistent even when originating from another worker.
 */
function deliverDocUpdateLocal(docId, updateB64, userId, originWorkerId) {
  if (originWorkerId === WORKER_ID) return; // skip own publish
  const room = docRooms.get(docId);
  if (!room) return; // no local clients for this doc — nothing to do
  try {
    const update = Uint8Array.from(Buffer.from(updateB64, 'base64'));
    applyUpdate(room.ydoc, update);
    schedulePersist(docId);
  } catch (e) {
    console.error(`[ws-redis] doc-update apply error for ${docId}:`, e.message);
    return;
  }
  const msg = { type: 'doc-update', doc_id: docId, update: updateB64, user_id: userId };
  for (const ws of room.clients) send(ws, msg);
}

function deliverAwarenessLocal(docId, updateB64, userId, originWorkerId) {
  if (originWorkerId === WORKER_ID) return;
  const room = docRooms.get(docId);
  if (!room) return;
  const msg = { type: 'awareness-update', doc_id: docId, update: updateB64, user_id: userId };
  for (const ws of room.clients) send(ws, msg);
}

function initRedisBridge() {
  if (redisPub) return;
  if (!process.env.REDIS_URL && process.env.REDIS_ENABLED !== 'true') return;
  const url = process.env.REDIS_URL || 'redis://redis:6379';
  try {
    redisPub = new Redis(url, { maxRetriesPerRequest: 3, enableOfflineQueue: true });
    redisSub = redisPub.duplicate();

    redisSub.on('message', (channel, message) => {
      try {
        const o = JSON.parse(message);
        if (channel === ENTITY_REDIS_CHANNEL) {
          deliverEntityChangeLocal(o.workspaceId, o.entityType, o.action, o.entityId, o.data);
        } else if (channel === DOC_REDIS_CHANNEL) {
          if (o.kind === 'update') deliverDocUpdateLocal(o.docId, o.update, o.userId, o.workerId);
          else if (o.kind === 'awareness') deliverAwarenessLocal(o.docId, o.update, o.userId, o.workerId);
        }
      } catch (e) {
        console.error('[ws-redis] message parse error:', e.message);
      }
    });

    redisSub
      .subscribe(ENTITY_REDIS_CHANNEL, DOC_REDIS_CHANNEL)
      .then(() => console.log('[ws-redis] entity+doc fan-out via Redis (multi-worker / multi-node)'))
      .catch((err) => console.error('[ws-redis] subscribe failed:', err));

    redisPub.on('error', (e) => console.error('[ws-redis] pub:', e.message));
    redisSub.on('error', (e) => console.error('[ws-redis] sub:', e.message));
  } catch (e) {
    console.error('[ws-redis] bridge init failed:', e.message);
    redisPub = null;
    redisSub = null;
  }
}

// Keep alias for backward compat — server.js calls initEntityChangeRedisBridge
const initEntityChangeRedisBridge = initRedisBridge;

function broadcastEntityChange(workspaceId, entityType, action, entityId, data) {
  const payload = JSON.stringify({ workspaceId, entityType, action, entityId, data: data || {} });
  if (redisPub) {
    redisPub.publish(ENTITY_REDIS_CHANNEL, payload).catch(() => {
      deliverEntityChangeLocal(workspaceId, entityType, action, entityId, data);
    });
    return;
  }
  deliverEntityChangeLocal(workspaceId, entityType, action, entityId, data);
}

function publishDocUpdate(docId, updateB64, userId) {
  if (!redisPub) return;
  const payload = JSON.stringify({ kind: 'update', docId, update: updateB64, userId, workerId: WORKER_ID });
  redisPub.publish(DOC_REDIS_CHANNEL, payload).catch(() => {});
}

function publishAwareness(docId, updateB64, userId) {
  if (!redisPub) return;
  const payload = JSON.stringify({ kind: 'awareness', docId, update: updateB64, userId, workerId: WORKER_ID });
  redisPub.publish(DOC_REDIS_CHANNEL, payload).catch(() => {});
}

async function closeRedisBridge() {
  if (redisSub) {
    try {
      await redisSub.unsubscribe(ENTITY_REDIS_CHANNEL, DOC_REDIS_CHANNEL);
      await redisSub.quit();
    } catch { /* ignore */ }
    redisSub = null;
  }
  if (redisPub) {
    try { await redisPub.quit(); } catch { /* ignore */ }
    redisPub = null;
  }
}
// Keep alias used in shutdown code
const closeEntityRedisBridge = closeRedisBridge;

// ---------------------------------------------------------------------------
// Graceful shutdown — persist all dirty docs
// ---------------------------------------------------------------------------

async function persistAllDirty() {
  const promises = [];
  for (const [docId, room] of docRooms) {
    if (room.persistTimer) {
      clearTimeout(room.persistTimer);
      room.persistTimer = null;
    }
    if (room.dirty) {
      room.dirty = false;
      promises.push(persistDoc(docId, room.ydoc));
    }
  }
  if (promises.length > 0) {
    console.log(`[ws] Persisting ${promises.length} dirty doc(s) on shutdown…`);
    await Promise.allSettled(promises);
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

let wss = null;
let heartbeatTimer = null;

function attachWebSocket(server) {
  initEntityChangeRedisBridge();
  wss = new WebSocket.Server({ server, path: '/ws' });

  console.log('[ws] WebSocket server attached on /ws');

  wss.on('connection', (ws, req) => {
    // --- Initialise client state ---
    const state = {
      userId: null,
      email: null,
      name: null,
      role: null,
      authenticated: false,
      workspaces: new Set(),
      docs: new Set(),
      alive: true,
      msgCount: 0,
      msgWindowStart: Date.now(),
    };
    clients.set(ws, state);

    // Disconnect unauthenticated clients after a grace period
    // Declared before the IIFE so the async path can clear it on success
    let authTimer = setTimeout(() => {
      if (!state.authenticated) {
        send(ws, { type: 'auth-error', message: 'Authentication timeout' });
        ws.close(4003, 'auth-timeout');
      }
    }, AUTH_TIMEOUT_MS);

    // --- Try token from query string, then fall back to cookie ---
    (async () => {
      try {
        const params = new URL(req.url, 'http://localhost').searchParams;
        const token = params.get('token');
        const cookieToken = !token ? parseCookieToken(req.headers.cookie) : null;
        const authToken = token || cookieToken;
        if (authToken) {
          const decoded = verifyToken(authToken);
          if (decoded) {
            const uid = decoded.id || decoded.sub;
            const existing = userConnections.get(uid);
            if (existing && existing.size >= MAX_CONNECTIONS_PER_USER) {
              send(ws, { type: 'auth-error', message: 'Too many connections' });
              ws.close(4002, 'too-many-connections');
              clients.delete(ws);
              return;
            }
            // Check socket still open before DB round-trip (timer may have closed it)
            if (ws.readyState !== WebSocket.OPEN) return;
            const ok = await authenticateClient(ws, state, decoded);
            // Cancel timeout if auth succeeded before it fired
            if (ok) { clearTimeout(authTimer); authTimer = null; }
          } else {
            send(ws, { type: 'auth-error', message: 'Invalid token' });
            ws.close(4001, 'auth-error');
          }
        }
      } catch { /* URL parse error — ignore, client can auth via message */ }
    })();

    // --- Heartbeat ---
    ws.on('pong', () => { state.alive = true; });

    // --- Message handling ---
    ws.on('message', async (raw) => {
      const MAX_WS_MESSAGE_BYTES = 2 * 1024 * 1024; // 2 MB
      if (raw.length > MAX_WS_MESSAGE_BYTES) {
        send(ws, { type: 'error', message: 'Message too large' });
        return;
      }

      // Rate limit
      if (!rateLimitOk(state)) {
        send(ws, { type: 'error', message: 'Rate limit exceeded' });
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        send(ws, { type: 'error', message: 'Invalid JSON' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') {
        send(ws, { type: 'error', message: 'Missing message type' });
        return;
      }

      try {
        switch (msg.type) {
          case 'auth':
            // Check connection limit before auth
            if (!state.authenticated) {
              const tDec = verifyToken(msg.token);
              if (tDec) {
                const uid = tDec.id || tDec.sub;
                const existing = userConnections.get(uid);
                if (existing && existing.size >= MAX_CONNECTIONS_PER_USER) {
                  send(ws, { type: 'auth-error', message: 'Too many connections' });
                  ws.close(4002, 'too-many-connections');
                  return;
                }
              }
            }
            await handleAuth(ws, state, msg);
            break;
          case 'workspace-subscribe':
            await handleWorkspaceSubscribe(ws, state, msg);
            break;
          case 'workspace-unsubscribe':
            handleWorkspaceUnsubscribe(ws, state, msg);
            break;
          case 'doc-join':
            await handleDocJoin(ws, state, msg);
            break;
          case 'doc-leave':
            handleDocLeave(ws, state, msg);
            break;
          case 'doc-update':
            handleDocUpdate(ws, state, msg);
            break;
          case 'awareness-update':
            handleAwarenessUpdate(ws, state, msg);
            break;
          case 'cursor-update':
            handleCursorUpdate(ws, state, msg);
            break;
          default:
            send(ws, { type: 'error', message: `Unknown type: ${msg.type}` });
        }
      } catch (err) {
        console.error(`[ws] Error handling message type "${msg.type}":`, err.message);
        send(ws, { type: 'error', message: 'Internal error' });
      }
    });

    // --- Disconnect ---
    ws.on('close', () => { clearTimeout(authTimer); cleanupClient(ws); });
    ws.on('error', () => { clearTimeout(authTimer); cleanupClient(ws); });
  });

  // --- Heartbeat interval ---
  heartbeatTimer = setInterval(() => {
    if (!wss) return;
    for (const ws of wss.clients) {
      const state = clients.get(ws);
      if (!state || !state.alive) {
        ws.terminate();
        continue;
      }
      state.alive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  // --- Periodic docRooms GC sweep (every 5 min) ---
  // Prevents unbounded Map growth when GC timers are missed (e.g. abrupt disconnects).
  const docGcSweepTimer = setInterval(async () => {
    for (const [docId, room] of docRooms) {
      if (room.clients.size > 0) continue;        // still has active clients
      if (room.persistTimer || room.gcTimer) continue; // already scheduled
      // Room is empty and no timers — persist if dirty and evict
      if (room.dirty) {
        room.dirty = false;
        try { await persistDoc(docId, room.ydoc); } catch { /* logged inside persistDoc */ }
      }
      room.ydoc.destroy();
      docRooms.delete(docId);
    }
  }, 5 * 60 * 1000);
  if (docGcSweepTimer.unref) docGcSweepTimer.unref();

  // --- Graceful shutdown hooks (registered once at module level) ---
}

// ---------------------------------------------------------------------------
// Graceful shutdown — registered once at module level to avoid duplicate handlers
// ---------------------------------------------------------------------------
let _wsShuttingDown = false;
async function _wsShutdown() {
  if (_wsShuttingDown) return;
  _wsShuttingDown = true;
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  try { await persistAllDirty(); } catch (err) { console.error('[ws] Error persisting docs on shutdown:', err); }
  try { await closeEntityRedisBridge(); } catch (e) { console.error('[ws-redis] shutdown:', e.message); }
  if (wss) {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    wss = null;
  }
}
process.on('SIGTERM', _wsShutdown);
process.on('SIGINT', _wsShutdown);

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = { attachWebSocket, broadcastEntityChange };
