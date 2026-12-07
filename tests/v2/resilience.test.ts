// What players see when something goes wrong on the server side: the health check,
// a database outage (503 "try again", never a sign-out) and malformed requests.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import type { AddressInfo } from 'net';
import WebSocket from 'ws';
import { closeTestDatabase, useTestDatabase } from './helpers';
import app from '../../server-app';
import { closeDatabase, initDatabase, isDbConnectionError } from '../../server/db';
import { setCliVersion, setRealtimeAvailable } from '../../server/appVersion';
import { createRealtime, V2_WS_PATH } from '../../server/v2/realtime';
import { initV2 } from '../../server/v2/routes';
import { stopEngine } from '../../server/v2/engine';
import { stopDama } from '../../server/v2/dama';

let server: http.Server;
let realtime: ReturnType<typeof createRealtime>;
let base = '';

before(async () => {
  await useTestDatabase('bingo_night_test_resilience');
  await initDatabase();
  await initV2();
  setCliVersion('v2');
  realtime = createRealtime();
  setRealtimeAvailable(true);
  server = http.createServer(app);
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname === V2_WS_PATH) realtime.handleUpgrade(req, socket, head);
    else socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  stopEngine();
  stopDama();
  realtime.close();
  await new Promise((resolve) => server.close(resolve));
  await closeTestDatabase();
});

async function api<T = any>(path: string, options: { method?: string; body?: unknown; raw?: string; token?: string } = {}) {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  return { status: response.status, headers: response.headers, body: (await response.json().catch(() => ({}))) as T };
}

/** Opens a socket, signs in with `token` and resolves with the first message or the close code. */
function socketOutcome(token: string): Promise<{ hello: boolean; closeCode: number | null }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}${V2_WS_PATH}`);
    const timer = setTimeout(() => reject(new Error('no answer on the socket')), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'hello') {
        clearTimeout(timer);
        ws.close();
        resolve({ hello: true, closeCode: null });
      }
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve({ hello: false, closeCode: code });
    });
    ws.on('error', () => {});
  });
}

/** Points the server at a database port nobody listens on, runs `fn`, then restores it. */
async function withDatabaseDown(fn: () => Promise<void>) {
  const real = process.env.DATABASE_URL!;
  const down = new URL(real);
  down.hostname = '127.0.0.1';
  down.port = '1';
  await closeDatabase();
  process.env.DATABASE_URL = down.toString();
  try {
    await fn();
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = real;
  }
}

test('the health check reports the server and its database, and is never cached', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ok: true, db: 'up' });
  assert.equal(health.headers.get('cache-control'), 'no-store');
});

test('a database outage answers 503 "try again" and never signs a player out', async () => {
  const registered = await api('/api/v2/auth/register', { method: 'POST', body: { name: 'Selam', password: 'selam-password' } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const token = registered.body.token as string;
  assert.equal((await socketOutcome(token)).hello, true, 'the socket works while the database is up');

  await withDatabaseDown(async () => {
    const health = await api('/api/health');
    assert.equal(health.status, 503);
    assert.deepEqual(health.body, { ok: false, db: 'down' });

    const me = await api('/api/v2/me', { token });
    assert.equal(me.status, 503, 'a database outage is "unavailable", not a server bug');
    assert.equal(me.body.code, 'SERVICE_UNAVAILABLE');

    // The socket asks the app to come back later (1013) instead of ending the session (4001).
    const outcome = await socketOutcome(token);
    assert.equal(outcome.hello, false);
    assert.equal(outcome.closeCode, 1013);
  });

  // Database back: the same session works again, nobody had to sign in.
  assert.equal((await api('/api/health')).status, 200);
  assert.equal((await api('/api/v2/me', { token })).status, 200);
  assert.equal((await socketOutcome(token)).hello, true);
});

test('malformed request bodies are a 400, not a server error', async () => {
  const v1 = await api('/api/auth/login', { method: 'POST', raw: '{"name": "broken' });
  assert.equal(v1.status, 400);
  assert.equal(v1.body.error, 'Invalid JSON body.');
  assert.equal(v1.body.details, undefined, 'no internal details leak to the browser');
});

test('database connection failures are told apart from query errors', () => {
  assert.equal(isDbConnectionError({ code: 'ECONNREFUSED' }), true);
  assert.equal(isDbConnectionError({ code: '57P01' }), true);
  assert.equal(isDbConnectionError({ code: '08006' }), true);
  assert.equal(isDbConnectionError(new Error('Connection terminated unexpectedly')), true);
  assert.equal(isDbConnectionError({ code: '23505', message: 'duplicate key value' }), false);
  assert.equal(isDbConnectionError(new Error('Something else')), false);
  assert.equal(isDbConnectionError(null), false);
});
