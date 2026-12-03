// End to end over HTTP and WebSocket: registration, live lobby, a hub played to
// the end with pushed number calls, the admin API and the version switch.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import type { AddressInfo } from 'net';
import WebSocket from 'ws';
import { closeTestDatabase, useTestDatabase } from './helpers';
import app from '../../server-app';
import { initDatabase } from '../../server/db';
import { setCliVersion, setRealtimeAvailable } from '../../server/appVersion';
import { createRealtime, V2_WS_PATH } from '../../server/v2/realtime';
import { initV2 } from '../../server/v2/routes';
import { callNowForTests, stopEngine } from '../../server/v2/engine';
import type { ServerMessage } from '../../v2/shared/types';

let server: http.Server;
let realtime: ReturnType<typeof createRealtime>;
let base = '';

before(async () => {
  await useTestDatabase('bingo_night_test_api');
  await initDatabase(); // v1 tables + default staff accounts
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
  realtime.close();
  await new Promise((resolve) => server.close(resolve));
  await closeTestDatabase();
});

async function api<T = any>(path: string, options: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as T };
}

/** A connected, authenticated socket that records every message. */
async function connect(token: string) {
  const messages: ServerMessage[] = [];
  const waiters: { match: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}${V2_WS_PATH}`);
  ws.on('message', (raw) => {
    const message = JSON.parse(raw.toString()) as ServerMessage;
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  ws.send(JSON.stringify({ type: 'auth', token }));
  const waitFor = <K extends ServerMessage['type']>(type: K, match: (m: Extract<ServerMessage, { type: K }>) => boolean = () => true, ms = 5000) =>
    new Promise<Extract<ServerMessage, { type: K }>>((resolve, reject) => {
      const existing = messages.find((m) => m.type === type && match(m as any));
      if (existing) return resolve(existing as any);
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), ms);
      waiters.push({
        match: (m) => m.type === type && match(m as any),
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as any);
        },
      });
    });
  return { ws, messages, waitFor };
}

let staffToken = '';
let alice = { token: '', id: '' };
let bob = { token: '', id: '' };

test('the app reports version 2 and its public config', async () => {
  const config = await api('/api/app-config');
  assert.equal(config.body.version, 'v2');
  assert.equal(config.body.source, 'cli');
  assert.equal(config.body.v2Supported, true);
  const economy = await api('/api/v2/config/public');
  assert.equal(economy.body.signupBonus, 100);
  assert.equal(economy.body.maxRegistrationsPerIpPerDay, undefined, 'internal limits are not public');
});

test('staff sign in with their v1 accounts and tune the economy', async () => {
  const login = await api('/api/auth/login', { method: 'POST', body: { name: 'superadmin', password: 'superadmin123' } });
  assert.equal(login.status, 200);
  staffToken = login.body.token;
  const config = await api('/api/v2/admin/config', { token: staffToken });
  assert.equal(config.status, 200);
  const updated = await api('/api/v2/admin/config', {
    method: 'PUT',
    token: staffToken,
    body: { revision: config.body.revision, changes: { startCountdownSeconds: 0, maxRegistrationsPerIpPerDay: 0 } },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.config.startCountdownSeconds, 0);
});

test('players register and receive a live snapshot over the socket', async () => {
  const a = await api('/api/v2/auth/register', { method: 'POST', body: { name: 'Alice', password: 'alice-password', email: 'alice@example.com' } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.verificationSent, true);
  alice = { token: a.body.token, id: a.body.player.id };
  const b = await api('/api/v2/auth/register', { method: 'POST', body: { name: 'Bob', password: 'bob-password' } });
  bob = { token: b.body.token, id: b.body.player.id };

  const socket = await connect(alice.token);
  const hello = await socket.waitFor('hello');
  assert.equal(hello.player.name, 'Alice');
  assert.equal(hello.wallet.bonus, 100);
  assert.equal(hello.currentHub, null);
  socket.ws.close();
});

test('tokens are not interchangeable between players and staff', async () => {
  assert.equal((await api('/api/v2/admin/overview', { token: alice.token })).status, 401);
  assert.equal((await api('/api/v2/me', { token: staffToken })).status, 401);
  assert.equal((await api('/api/v2/me')).status, 401);
  const bad = await connect('not-a-token');
  const ended = await bad.waitFor('session_ended');
  assert.equal(ended.reason, 'revoked');
});

test('a hub is played to the end with calls pushed live', async () => {
  const aliceSocket = await connect(alice.token);
  const bobSocket = await connect(bob.token);
  await aliceSocket.waitFor('hello');
  await bobSocket.waitFor('hello');

  const created = await api('/api/v2/hubs', {
    method: 'POST',
    token: alice.token,
    body: { stake: 50, pattern: 'Any Line', maxPlayers: 2, visibility: 'public', speed: 'fast', autoStart: true },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const hubId = created.body.id;
  await bobSocket.waitFor('hubs', (m) => m.hubs.some((h) => h.id === hubId));
  await aliceSocket.waitFor('online', (m) => m.players.some((p) => p.id === bob.id));

  const joined = await api(`/api/v2/hubs/${created.body.code}/join`, { method: 'POST', token: bob.token });
  assert.equal(joined.body.status, 'joined');
  assert.equal(joined.body.hub.status, 'running', 'a full hub with auto-start starts by itself');

  for (let i = 0; i < 75; i++) {
    const current = await api(`/api/v2/hubs/${hubId}`, { token: alice.token });
    if (current.body.status === 'finished') break;
    await callNowForTests(hubId);
  }
  const finished = await aliceSocket.waitFor('hub', (m) => m.hub.id === hubId && m.hub.status === 'finished');
  assert.ok(finished.hub.winners.length >= 1);
  assert.ok(finished.hub.seed, 'the seed is revealed');
  const calls = aliceSocket.messages.filter((m) => m.type === 'call' && m.hubId === hubId);
  assert.equal(calls.length, finished.hub.called.length, 'every call was pushed');

  // Coins are conserved: 200 issued = both wallets + the house fee in the vault.
  const walletA = (await api('/api/v2/wallet', { token: alice.token })).body;
  const walletB = (await api('/api/v2/wallet', { token: bob.token })).body;
  const overview = await api('/api/v2/admin/overview', { token: staffToken });
  assert.equal(overview.body.supply.issued, 200);
  assert.equal(overview.body.supply.balanced, true);
  assert.equal(walletA.spendable + walletB.spendable + overview.body.supply.vault, 200);
  assert.equal(overview.body.supply.vault, 10, '10% of a 100-coin pot');

  const movements = (await api(`/api/v2/admin/players/${bob.id}/movements`, { token: staffToken })).body;
  assert.ok(movements.items.some((tx: any) => tx.type === 'stake'));
  aliceSocket.ws.close();
  bobSocket.ws.close();
});

test('buying coins: request, admin approval, wallet push', async () => {
  const socket = await connect(bob.token);
  await socket.waitFor('hello');
  const request = await api('/api/v2/wallet/purchase-requests', {
    method: 'POST',
    token: bob.token,
    body: { amount: 250, paymentReference: 'TELEBIRR-77', idempotencyKey: 'bob-purchase-0001' },
  });
  assert.equal(request.status, 201);
  const queue = await api('/api/v2/admin/requests?status=pending', { token: staffToken });
  assert.equal(queue.body.items.length, 1);
  const approved = await api(`/api/v2/admin/requests/${request.body.id}/approve`, { method: 'POST', token: staffToken, body: {} });
  assert.equal(approved.body.status, 'approved');
  const pushed = await socket.waitFor('wallet', (m) => m.wallet.purchased === 250);
  assert.equal(pushed.wallet.purchased, 250);
  await socket.waitFor('notify', (m) => m.notification.kind === 'request_approved');
  socket.ws.close();
});

test('switching to v1 asks first when hubs are live, then cancels and refunds them', async () => {
  const hub = await api('/api/v2/hubs', {
    method: 'POST',
    token: alice.token,
    body: { stake: 10, pattern: 'Any Line', maxPlayers: 5, visibility: 'public', speed: 'normal', autoStart: false },
  });
  assert.equal(hub.status, 201);
  const socket = await connect(alice.token);
  await socket.waitFor('hello');

  const refused = await api('/api/app-version', { method: 'POST', token: staffToken, body: { version: 'v1' } });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'LIVE_HUBS');

  const forced = await api('/api/app-version', { method: 'POST', token: staffToken, body: { version: 'v1', force: true } });
  assert.equal(forced.status, 200, JSON.stringify(forced.body));
  assert.equal(forced.body.version, 'v1');
  assert.equal(forced.body.cancelledHubs, 1);
  const ended = await socket.waitFor('session_ended');
  assert.equal(ended.reason, 'version_switched');

  assert.equal((await api('/api/app-config')).body.version, 'v1');
  assert.equal((await api('/api/v2/wallet', { token: alice.token })).body.code, 'V2_INACTIVE');
  // The admin console keeps working while v1 is active.
  assert.equal((await api('/api/v2/admin/overview', { token: staffToken })).status, 200);

  const back = await api('/api/app-version', { method: 'POST', token: staffToken, body: { version: 'v2' } });
  assert.equal(back.body.version, 'v2');
  const audit = await api('/api/v2/admin/audit', { token: staffToken });
  assert.ok(audit.body.items.some((e: any) => e.action === 'app.version_switch'));
  const report = await api('/api/v2/admin/ledger/verify', { method: 'POST', token: staffToken });
  assert.equal(report.body.ok, true, JSON.stringify(report.body.problems));
});

test('cards over HTTP: save one, play with it, change to a one-off card', async () => {
  const card = [
    [1, 16, 31, 46, 61],
    [2, 17, 32, 47, 62],
    [3, 18, 'FREE', 48, 63],
    [4, 19, 34, 49, 64],
    [5, 20, 35, 50, 65],
  ];
  const saved = await api('/api/v2/cards', { method: 'POST', token: alice.token, body: { name: 'Ladder', card } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal((await api('/api/v2/cards', { token: alice.token })).body.length, 1);
  assert.equal((await api('/api/v2/cards', { token: bob.token })).body.length, 0, 'cards are private');

  const hub = await api('/api/v2/hubs', {
    method: 'POST',
    token: alice.token,
    body: { stake: 10, pattern: 'Any Line', maxPlayers: 5, visibility: 'public', speed: 'normal', autoStart: false, card: { source: 'saved', savedCardId: saved.body.id } },
  });
  assert.equal(hub.status, 201, JSON.stringify(hub.body));
  assert.equal(hub.body.me.cardSource, 'saved');

  const taken = await api(`/api/v2/hubs/${hub.body.id}/join`, { method: 'POST', token: bob.token, body: { card: { source: 'custom', card } } });
  assert.equal(taken.body.code, 'CARD_TAKEN');
  const bad = await api(`/api/v2/hubs/${hub.body.id}/join`, { method: 'POST', token: bob.token, body: { card: { source: 'custom', card: [[1]] } } });
  assert.equal(bad.body.code, 'INVALID_CARD');
  const joined = await api(`/api/v2/hubs/${hub.body.id}/join`, { method: 'POST', token: bob.token, body: { card: { source: 'random' } } });
  assert.equal(joined.body.status, 'joined');

  const changed = await api(`/api/v2/hubs/${hub.body.id}/card`, { method: 'POST', token: alice.token, body: { card: { source: 'random' } } });
  assert.equal(changed.body.me.cardSource, 'random');
  assert.equal(changed.body.me.shufflesLeft, 4);
  await api(`/api/v2/admin/hubs/${hub.body.id}/cancel`, { method: 'POST', token: staffToken, body: { reason: 'test' } });
  assert.equal((await api(`/api/v2/cards/${saved.body.id}`, { method: 'DELETE', token: alice.token })).status, 200);
});
