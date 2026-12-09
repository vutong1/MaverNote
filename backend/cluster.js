/**
 * Cluster entry point for MaverNote backend.
 *
 * Forks multiple worker processes to utilise all available CPU cores.
 * Each worker runs the full server.js (HTTP + WebSocket).
 *
 * WebSocket sticky sessions are handled by Nginx (ip_hash), so each
 * client's WS connection always hits the same worker.
 *
 * Usage:
 *   node cluster.js              — auto-detect CPU cores
 *   CLUSTER_WORKERS=4 node cluster.js  — fixed worker count
 *   node server.js               — single process (still works)
 *
 * In Docker, set CMD to "node cluster.js" to enable clustering.
 */

const cluster = require('cluster');
const os = require('os');
require('dotenv').config({ quiet: true });
const { useLocalDatabase } = require('./database-config');

const WORKER_COUNT = parseInt(process.env.CLUSTER_WORKERS || '0', 10) || os.cpus().length;

if (cluster.isPrimary && useLocalDatabase) {
  // PGlite opens the local data directory from a single backend process.
  require('./server');
} else if (cluster.isPrimary) {
  console.log(`[cluster] Primary ${process.pid} starting ${WORKER_COUNT} workers...`);

  for (let i = 0; i < WORKER_COUNT; i++) {
    cluster.fork();
  }

  let isShuttingDown = false;

  cluster.on('exit', (worker, code, signal) => {
    console.error(`[cluster] Worker ${worker.process.pid} exited (code=${code}, signal=${signal}).`);
    if (isShuttingDown) return;
    console.log('[cluster] Restarting worker...');
    setTimeout(() => cluster.fork(), 1000);
  });

  // Graceful shutdown
  const shutdown = () => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log('[cluster] Shutting down all workers...');
    for (const id in cluster.workers) {
      cluster.workers[id].process.kill('SIGTERM');
    }
    setTimeout(() => process.exit(0), 5000);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} else {
  // Each worker runs the full server
  try {
    require('./server');
    console.log(`[cluster] Worker ${process.pid} started`);
  } catch (err) {
    console.error(`[cluster] Worker ${process.pid} failed to start:`, err);
    process.exit(1);
  }
}
