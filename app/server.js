'use strict';

const express = require('express');
const helmet = require('helmet');
const { Pool } = require('pg');

const log = (level, msg, extra = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...extra });
  if (level === 'info') console.log(line);
  else console.error(line);
};

// Fail at startup rather than at first query. A missing secret must never fall
// back to a default, or a known-weak value ships silently to production.
function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    log('fatal', `missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

const PORT = Number(process.env.PORT || 3000);
const SHUTDOWN_TIMEOUT_MS = 10_000;

const pool = new Pool({
  host: requireEnv('DATABASE_HOST'),
  port: Number(requireEnv('DATABASE_PORT')),
  user: requireEnv('DATABASE_USER'),
  password: requireEnv('DATABASE_PASSWORD'),
  database: requireEnv('DATABASE_NAME'),
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

requireEnv('JWT_SECRET');

// A pool replaces dead connections transparently; a bare Client would stay
// broken forever after the first network blip.
pool.on('error', (err) => log('error', 'idle postgres client error', { err: err.message }));

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '100kb' }));

// Liveness answers "is this process wedged?" and must never touch the database.
// If it did, a database outage would restart every replica and turn a degraded
// system into a total outage.
app.get('/live', (_req, res) => res.status(200).json({ status: 'alive' }));

// Readiness answers "can this instance serve traffic right now?". Returning 503
// pulls the pod out of the load balancer without killing it, so it rejoins
// automatically once the database recovers.
async function readiness(_req, res) {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ready' });
  } catch (err) {
    log('warn', 'readiness check failed', { err: err.message });
    res.status(503).json({ status: 'not-ready' });
  }
}
app.get('/ready', readiness);
app.get('/health', readiness);

app.get('/', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT now() AS server_time');
    res.status(200).json({ message: 'Hello', dbTime: rows[0].server_time });
  } catch (err) {
    next(err);
  }
});

app.use((_req, res) => res.status(404).json({ error: 'not found' }));

app.use((err, _req, res, _next) => {
  log('error', 'unhandled request error', { err: err.message });
  res.status(500).json({ error: 'internal server error' });
});

async function connectWithRetry(attempts = 15, delayMs = 2000) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const client = await pool.connect();
      client.release();
      log('info', 'database connection established');
      return;
    } catch (err) {
      log('warn', `database connect attempt ${attempt}/${attempts} failed`, { err: err.message });
      if (attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

const server = app.listen(PORT, '0.0.0.0', () => log('info', `listening on ${PORT}`));

connectWithRetry().catch((err) => {
  log('fatal', 'database unreachable at startup', { err: err.message });
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('info', `received ${signal}, draining connections`);

  const force = setTimeout(() => {
    log('error', 'drain timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  force.unref();

  server.close(async () => {
    try {
      await pool.end();
    } catch (err) {
      log('error', 'error closing pool', { err: err.message });
    }
    clearTimeout(force);
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) =>
  log('error', 'unhandledRejection', { err: String(reason) })
);
process.on('uncaughtException', (err) => {
  log('fatal', 'uncaughtException', { err: err.message });
  shutdown('uncaughtException');
});
