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
const Y = require('yjs');
const {
  encodeStateAsUpdate,
  applyUpdate,
} = require('yjs');
const { queryOne, queryAll, execute } = require('./database');

const JWT_SECRET =
  process.env.JWT_SECRET ||
  process.env.AUTH_TOKEN ||
  'mavernote-jwt-secret-change-me';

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
      await persistDoc(docId, room.ydoc);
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
        await persistDoc(docId, r.ydoc);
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

function handleAuth(ws, state, payload) {
  const token = payload.token;
  if (!token) return send(ws, { type: 'auth-error', message: 'Missing token' });
  const decoded = verifyToken(token);
  if (!decoded) {
    send(ws, { type: 'auth-error', message: 'Invalid or expired token' });
    ws.close(4001, 'auth-error');
    return;
  }
  authenticateClient(ws, state, decoded);
}

function authenticateClient(ws, state, decoded) {
  state.userId = decoded.id || decoded.sub;
  state.email = decoded.email || null;
  state.name = decoded.name || decoded.email || null;
  state.role = decoded.role || null;
  state.authenticated = true;

  // Track per-user connections
  if (!userConnections.has(state.userId)) userConnections.set(state.userId, new Set());
  userConnections.get(state.userId).add(ws);

  send(ws, { type: 'auth-ok', user_id: state.userId, email: state.email });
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

function handleDocUpdate(ws, state, payload) {
  if (!state.authenticated) return;
  const docId = payload.doc_id;
  const updateB64 = payload.update;
  if (!docId || !updateB64) return;

  const room = docRooms.get(docId);
  if (!room || !room.clients.has(ws)) return;

  try {
    const update = Uint8Array.from(Buffer.from(updateB64, 'base64'));
    applyUpdate(room.ydoc, update);

    // Broadcast to all other clients in the room
    const msg = { type: 'doc-update', doc_id: docId, update: updateB64, user_id: state.userId };
    for (const peer of room.clients) {
      if (peer !== ws) send(peer, msg);
    }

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

  const room = docRooms.get(docId);
  if (!room || !room.clients.has(ws)) return;

  const msg = { type: 'awareness-update', doc_id: docId, update: updateB64, user_id: state.userId };
  for (const peer of room.clients) {
    if (peer !== ws) send(peer, msg);
  }
}

function handleCursorUpdate(ws, state, payload) {
  if (!state.authenticated) return;
  const docId = payload.doc_id;
  if (!docId) return;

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
// ---------------------------------------------------------------------------

function broadcastEntityChange(workspaceId, entityType, action, entityId, data) {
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

    // --- Try token from query string, then fall back to cookie ---
    try {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const token = params.get('token');
      // Fallback: extract auth cookie from upgrade request headers
      const cookieToken = !token ? parseCookieToken(req.headers.cookie) : null;
      const authToken = token || cookieToken;
      if (authToken) {
        const decoded = verifyToken(authToken);
        if (decoded) {
          // Check per-user connection limit before authenticating
          const uid = decoded.id || decoded.sub;
          const existing = userConnections.get(uid);
          if (existing && existing.size >= MAX_CONNECTIONS_PER_USER) {
            send(ws, { type: 'auth-error', message: 'Too many connections' });
            ws.close(4002, 'too-many-connections');
            clients.delete(ws);
            return;
          }
          authenticateClient(ws, state, decoded);
        } else {
          send(ws, { type: 'auth-error', message: 'Invalid token' });
        }
      }
    } catch { /* URL parse error — ignore, client can auth via message */ }

    // --- Heartbeat ---
    ws.on('pong', () => { state.alive = true; });

    // --- Message handling ---
    ws.on('message', async (raw) => {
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
            handleAuth(ws, state, msg);
            break;
          case 'workspace-subscribe':
            handleWorkspaceSubscribe(ws, state, msg);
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
    ws.on('close', () => cleanupClient(ws));
    ws.on('error', () => cleanupClient(ws));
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

  // --- Graceful shutdown hooks ---
  let isShuttingDown = false;
  const shutdown = async () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    try { await persistAllDirty(); } catch (err) { console.error('[ws] Error persisting docs on shutdown:', err); }
    if (wss) {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      wss = null;
    }
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = { attachWebSocket, broadcastEntityChange };
