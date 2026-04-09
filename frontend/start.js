/**
 * Custom server wrapper for Next.js standalone output.
 *
 * Intercepts WebSocket upgrade requests on the /ws path and proxies them
 * to the backend service.  This allows the browser to connect via the same
 * origin (wss://host/ws) instead of needing a separate port with its own
 * TLS certificate.
 *
 * All normal HTTP traffic is handled by the Next.js standalone server.
 */

const http = require('http');
const net = require('net');
const { parse } = require('url');

// ── Backend target for WS proxy ────────────────────────────────────────────
const BACKEND_URL = process.env.BACKEND_URL || 'http://backend:4000';
const backendParsed = new URL(BACKEND_URL);
const BACKEND_HOST = backendParsed.hostname;
const BACKEND_PORT = parseInt(backendParsed.port, 10) || 4000;

// ── Monkey-patch http.createServer to capture the server instance ──────────
const _createServer = http.createServer.bind(http);
let patched = false;

http.createServer = function (...args) {
  const server = _createServer(...args);

  if (!patched) {
    patched = true;

    server.on('upgrade', (req, socket, head) => {
      const { pathname } = parse(req.url || '');
      if (pathname !== '/ws') return; // only proxy /ws; leave HMR etc alone

      const proxySocket = net.connect(BACKEND_PORT, BACKEND_HOST, () => {
        // Reconstruct the raw HTTP upgrade request to send to the backend
        const reqLine = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
        const headers = Object.entries(req.headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\r\n');
        proxySocket.write(reqLine + headers + '\r\n\r\n');
        if (head && head.length) proxySocket.write(head);

        // Bi-directional pipe
        proxySocket.pipe(socket);
        socket.pipe(proxySocket);
      });

      proxySocket.on('error', (err) => {
        console.error('[ws-proxy] Backend connection error:', err.message);
        socket.destroy();
      });

      socket.on('error', () => proxySocket.destroy());
    });

    console.log(`[ws-proxy] WebSocket /ws → ${BACKEND_HOST}:${BACKEND_PORT}`);
  }

  return server;
};

// ── Now load the actual Next.js standalone server ──────────────────────────
require('./server.js');
