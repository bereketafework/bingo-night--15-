// WebSocket push channel for version 2. Clients authenticate with their session
// token as the first message (never in the URL, so it is not logged), then only
// receive: all actions go through the REST API. The server pushes lobby, online
// players, personalised hub state, number calls, wallet changes and notifications.
import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { publicConfig } from '../../v2/shared/config';
import type { OnlinePlayer, ServerMessage } from '../../v2/shared/types';
import { pool } from './db';
import { events } from './events';
import { presence } from './state';
import { authenticateSession, getProfile } from './players';
import { getWallet } from './wallet';
import { currentHubId, getHubDetail, listInvitesFor, listLobbyHubs } from './hubs';
import * as dama from './dama';
import * as karta from './karta';
import { getConfig } from './config';
import { isV2Active } from '../appVersion';

export const V2_WS_PATH = '/api/v2/ws';

interface Client {
  ws: WebSocket;
  playerId: string | null;
  token: string | null;
  alive: boolean;
  messages: number;
}

const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;
const MAX_MESSAGES_PER_HEARTBEAT = 120;
const MAX_ONLINE_LISTED = 500;

const clients = new Set<Client>();
const byPlayer = new Map<string, Set<Client>>();

function send(client: Client, message: ServerMessage): void {
  if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(message));
}

function sendToPlayer(playerId: string, message: ServerMessage): void {
  for (const client of byPlayer.get(playerId) ?? []) send(client, message);
}

function broadcast(message: ServerMessage): void {
  const data = JSON.stringify(message);
  for (const client of clients) {
    if (client.playerId && client.ws.readyState === WebSocket.OPEN) client.ws.send(data);
  }
}

const log = (what: string, err: unknown) => console.error(`[v2] realtime ${what}:`, (err as Error)?.message ?? err);

// --- Debounced snapshots ---

function debounce(fn: () => Promise<void>, ms: number) {
  let timer: NodeJS.Timeout | null = null;
  return () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      fn().catch((err) => log('broadcast failed', err));
    }, ms);
  };
}

let onlineCache: OnlinePlayer[] = [];

async function computeOnline(): Promise<OnlinePlayer[]> {
  const ids = presence.onlineIds().slice(0, MAX_ONLINE_LISTED);
  if (ids.length === 0) return [];
  const { rows } = await pool().query(
    `SELECT p.id, p.name, e.hub_id, h.status AS hub_status, dm.status AS dama_status
       FROM v2_players p
       LEFT JOIN v2_hub_entries e ON e.player_id = p.id AND e.status = 'active'
       LEFT JOIN v2_hubs h ON h.id = e.hub_id
       LEFT JOIN LATERAL (
         SELECT m.status FROM v2_dama_matches m
          WHERE m.status IN ('waiting', 'active') AND (m.light_id = p.id OR m.dark_id = p.id)
          LIMIT 1
       ) dm ON true
      WHERE p.id::text = ANY($1) AND p.status = 'active'
      ORDER BY p.name`,
    [ids],
  );
  const kartaStatus = await karta.statusesFor(rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    hubId: r.hub_id,
    status: r.hub_status === 'running' ? 'playing' : r.hub_status === 'waiting' ? 'waiting' : 'idle',
    dama: r.dama_status === 'active' ? 'playing' : r.dama_status === 'waiting' ? 'waiting' : 'idle',
    karta: kartaStatus.get(r.id) ?? 'idle',
  }));
}

const broadcastOnline = debounce(async () => {
  onlineCache = await computeOnline();
  broadcast({ type: 'online', players: onlineCache });
}, 400);

const broadcastLobby = debounce(async () => {
  broadcast({ type: 'hubs', hubs: await listLobbyHubs() });
}, 250);

const broadcastDamaOpen = debounce(async () => {
  broadcast({ type: 'dama_open', matches: await dama.listOpenMatches() });
}, 250);

/** Sends both players of a Dama match their own view of it. */
async function pushDama(matchId: string): Promise<void> {
  const { rows } = await pool().query('SELECT light_id, dark_id FROM v2_dama_matches WHERE id = $1', [matchId]);
  if (!rows[0]) return;
  for (const playerId of new Set([rows[0].light_id, rows[0].dark_id].filter(Boolean) as string[])) {
    if (!byPlayer.has(playerId)) continue;
    sendToPlayer(playerId, { type: 'dama', match: await dama.getMatchView(pool(), matchId, playerId) });
  }
}

const pendingDama: string[] = [];
const flushDama = debounce(async () => {
  // In order, so a finished match is pushed before the rematch that follows it.
  const ids = [...new Set(pendingDama.splice(0))];
  for (const matchId of ids) await pushDama(matchId);
}, 30);

/** Tells a player's Dama opponent that they connected or dropped. */
function announceDamaPresence(playerId: string): void {
  dama
    .currentMatchId(pool(), playerId)
    .then((matchId) => {
      if (!matchId) return;
      pendingDama.push(matchId);
      flushDama();
    })
    .catch(() => {});
}

const broadcastKartaOpen = debounce(async () => {
  broadcast({ type: 'karta_open', tables: await karta.listOpenTables() });
}, 250);

/** Sends every player at a Karta table their own view of it (their hand, nobody else's). */
async function pushKarta(tableId: string): Promise<void> {
  const { rows } = await pool().query('SELECT player_id FROM v2_karta_seats WHERE table_id = $1', [tableId]);
  for (const { player_id: playerId } of rows) {
    if (!byPlayer.has(playerId)) continue;
    sendToPlayer(playerId, { type: 'karta', table: await karta.getTableView(pool(), tableId, playerId) });
  }
}

const pendingKarta: string[] = [];
const flushKarta = debounce(async () => {
  // In order, so a finished table is pushed before the rematch that follows it.
  const ids = [...new Set(pendingKarta.splice(0))];
  for (const tableId of ids) await pushKarta(tableId);
}, 30);

/** Tells the others at a player's Karta table that they connected or dropped. */
function announceKartaPresence(playerId: string): void {
  karta
    .currentTableId(pool(), playerId)
    .then((tableId) => {
      if (!tableId) return;
      pendingKarta.push(tableId);
      flushKarta();
    })
    .catch(() => {});
}

const pendingHubs = new Set<string>();
const flushHubs = debounce(async () => {
  const ids = [...pendingHubs];
  pendingHubs.clear();
  for (const hubId of ids) await pushHub(hubId);
}, 100);

/** Sends each connected member their own view of the hub (their card, owner-only data). */
async function pushHub(hubId: string): Promise<void> {
  const { rows } = await pool().query(
    `SELECT DISTINCT player_id FROM v2_hub_entries WHERE hub_id = $1 AND status IN ('active', 'completed', 'refunded')
     UNION SELECT owner_id FROM v2_hubs WHERE id = $1`,
    [hubId],
  );
  for (const { player_id: playerId } of rows) {
    if (!byPlayer.has(playerId)) continue;
    const hub = await getHubDetail(pool(), hubId, playerId);
    // Someone who left (or was removed) stops getting updates for that hub.
    if (hub.me && (hub.me.status === 'left' || hub.me.status === 'kicked')) continue;
    sendToPlayer(playerId, { type: 'hub', hub });
  }
}

// --- Event wiring ---

function subscribe(): void {
  events.on('lobby', () => {
    broadcastLobby();
    broadcastOnline();
  });
  events.on('hub', (hubId) => {
    pendingHubs.add(hubId);
    flushHubs();
  });
  events.on('call', (hubId, number, index, nextCallAt) => {
    pool()
      .query("SELECT player_id FROM v2_hub_entries WHERE hub_id = $1 AND status IN ('active', 'completed')", [hubId])
      .then(({ rows }) => {
        for (const row of rows) sendToPlayer(row.player_id, { type: 'call', hubId, number, index, nextCallAt });
      })
      .catch((err) => log('call push failed', err));
  });
  events.on('wallet', (playerId) => {
    if (!byPlayer.has(playerId)) return;
    getWallet(pool(), playerId)
      .then((wallet) => sendToPlayer(playerId, { type: 'wallet', wallet }))
      .catch((err) => log('wallet push failed', err));
  });
  events.on('invites', (playerId) => {
    if (!byPlayer.has(playerId)) return;
    listInvitesFor(pool(), playerId)
      .then((invites) => sendToPlayer(playerId, { type: 'invites', invites }))
      .catch((err) => log('invites push failed', err));
  });
  events.on('notify', (playerId, kind, params, extra) => {
    sendToPlayer(playerId, {
      type: 'notify',
      notification: { id: crypto.randomUUID(), kind, params, createdAt: new Date().toISOString(), ...extra },
    });
  });
  events.on('hubLeft', (playerId, hubId) => sendToPlayer(playerId, { type: 'hub_left', hubId }));
  events.on('profile', (playerId) => {
    if (!byPlayer.has(playerId)) return;
    getProfile(pool(), playerId)
      .then((player) => sendToPlayer(playerId, { type: 'profile', player }))
      .catch((err) => log('profile push failed', err));
  });
  events.on('endSessions', (playerId, reason) => {
    for (const client of [...(byPlayer.get(playerId) ?? [])]) {
      send(client, { type: 'session_ended', reason });
      client.ws.close(4001, reason);
    }
  });
  events.on('dama', (matchId) => {
    pendingDama.push(matchId);
    flushDama();
  });
  events.on('damaLobby', () => {
    broadcastDamaOpen();
    broadcastOnline();
  });
  events.on('damaChallenges', (playerId) => {
    if (!byPlayer.has(playerId)) return;
    dama
      .listChallengesFor(pool(), playerId)
      .then((challenges) => sendToPlayer(playerId, { type: 'dama_challenges', challenges }))
      .catch((err) => log('challenge push failed', err));
  });
  events.on('karta', (tableId) => {
    pendingKarta.push(tableId);
    flushKarta();
  });
  events.on('kartaReact', (tableId, seat, reaction) => {
    pool()
      .query('SELECT player_id FROM v2_karta_seats WHERE table_id = $1 AND left_at IS NULL', [tableId])
      .then(({ rows }) => {
        for (const { player_id: playerId } of rows) if (byPlayer.has(playerId)) sendToPlayer(playerId, { type: 'karta_react', tableId, seat, reaction });
      })
      .catch((err) => log('karta reaction push failed', err));
  });
  events.on('kartaLobby', () => {
    broadcastKartaOpen();
    broadcastOnline();
  });
  events.on('kartaInvites', (playerId) => {
    if (!byPlayer.has(playerId)) return;
    karta
      .listInvitesFor(pool(), playerId)
      .then((invites) => sendToPlayer(playerId, { type: 'karta_invites', invites }))
      .catch((err) => log('karta invite push failed', err));
  });
  events.on('config', () => {
    getConfig()
      .then((config) => broadcast({ type: 'config', config: publicConfig(config) }))
      .catch((err) => log('config push failed', err));
    broadcastLobby();
  });
}

/** Closes every player connection, e.g. after switching the app back to v1. */
export function disconnectAll(reason: 'version_switched'): void {
  for (const client of [...clients]) {
    send(client, { type: 'session_ended', reason });
    client.ws.close(4002, reason);
  }
}

// --- Connections ---

function register(client: Client, playerId: string): void {
  client.playerId = playerId;
  const set = byPlayer.get(playerId) ?? new Set<Client>();
  set.add(client);
  byPlayer.set(playerId, set);
  if (presence.add(playerId)) {
    broadcastOnline();
    pool()
      .query('SELECT hub_id FROM v2_hub_entries WHERE player_id = $1 AND status = $2', [playerId, 'active'])
      .then(({ rows }) => rows[0] && events.emit('hub', rows[0].hub_id))
      .catch(() => {});
    announceDamaPresence(playerId);
    announceKartaPresence(playerId);
  }
}

function unregister(client: Client): void {
  clients.delete(client);
  const playerId = client.playerId;
  if (!playerId) return;
  const set = byPlayer.get(playerId);
  set?.delete(client);
  if (set && set.size === 0) byPlayer.delete(playerId);
  if (presence.remove(playerId)) {
    broadcastOnline();
    currentHubId(pool(), playerId)
      .then((hubId) => hubId && events.emit('hub', hubId))
      .catch(() => {});
    announceDamaPresence(playerId);
    announceKartaPresence(playerId);
  }
}

async function sendHello(client: Client, playerId: string): Promise<void> {
  const db = pool();
  const [player, wallet, hubs, hubId, invites, config, damaSnapshot, kartaSnapshot] = await Promise.all([
    getProfile(db, playerId),
    getWallet(db, playerId),
    listLobbyHubs(),
    currentHubId(db, playerId),
    listInvitesFor(db, playerId),
    getConfig(),
    dama.getSnapshot(db, playerId),
    karta.getSnapshot(db, playerId),
  ]);
  if (onlineCache.length === 0 || !onlineCache.some((p) => p.id === playerId)) onlineCache = await computeOnline();
  send(client, {
    type: 'hello',
    player,
    wallet,
    online: onlineCache,
    hubs,
    currentHub: hubId ? await getHubDetail(db, hubId, playerId) : null,
    invites,
    config: publicConfig(config),
    dama: damaSnapshot,
    karta: kartaSnapshot,
  });
}

/** WebSocket close code 1013 "Try Again Later": a temporary server problem. */
const TRY_AGAIN_LATER = 1013;

async function onMessage(client: Client, raw: WebSocket.RawData): Promise<void> {
  client.messages++;
  if (client.messages > MAX_MESSAGES_PER_HEARTBEAT) {
    client.ws.close(1008, 'Too many messages');
    return;
  }
  let message: any;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (message?.type === 'ping') {
    send(client, { type: 'pong' });
    return;
  }
  if (message?.type !== 'auth' || client.playerId || typeof message.token !== 'string') return;

  if (!(await isV2Active())) {
    send(client, { type: 'session_ended', reason: 'version_switched' });
    client.ws.close(4002, 'version_switched');
    return;
  }
  let session: Awaited<ReturnType<typeof authenticateSession>>;
  try {
    session = await authenticateSession(message.token);
  } catch (err) {
    // The database could not be asked (down or restarting): not the player's fault.
    // "Try again later" makes the app reconnect, where letting the auth timer close
    // the socket (4001) would sign the player out.
    log('session check failed, asking the client to retry', err);
    client.ws.close(TRY_AGAIN_LATER, 'try again later');
    return;
  }
  if (!session) {
    send(client, { type: 'session_ended', reason: 'revoked' });
    client.ws.close(4001, 'unauthorized');
    return;
  }
  if (client.ws.readyState !== WebSocket.OPEN) return;
  client.token = message.token;
  register(client, session.id);
  try {
    await sendHello(client, session.id);
  } catch (err) {
    // Without the snapshot the app would wait forever: close so it reconnects and asks again.
    log('snapshot failed, asking the client to retry', err);
    client.ws.close(TRY_AGAIN_LATER, 'try again later');
  }
}

export function createRealtime() {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });
  subscribe();

  wss.on('connection', (ws) => {
    const client: Client = { ws, playerId: null, token: null, alive: true, messages: 0 };
    clients.add(client);
    const authTimer = setTimeout(() => {
      if (!client.playerId) ws.close(4001, 'auth timeout');
    }, AUTH_TIMEOUT_MS);
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (raw) => {
      onMessage(client, raw).catch((err) => log('message handling failed', err));
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      unregister(client);
    });
    ws.on('error', () => ws.terminate());
  });

  // Heartbeat: drop dead connections and re-check sessions (revoked, expired, suspended).
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      client.messages = 0;
      client.ws.ping();
      if (client.token) {
        authenticateSession(client.token)
          .then((session) => {
            if (!session) {
              send(client, { type: 'session_ended', reason: 'revoked' });
              client.ws.close(4001, 'session ended');
            }
          })
          .catch(() => {});
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    },
    close() {
      clearInterval(heartbeat);
      for (const client of clients) client.ws.terminate();
      wss.close();
    },
  };
}
