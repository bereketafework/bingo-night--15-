// Karta (Konker and Seka): online card tables for 2-5 players, free or played for coins.
//
// A staked table takes the same amount from every player's wallet (the wallet bingo
// and Dama use too) into the table's own escrow account. When the game ends the
// winner gets the pot minus the house fee (a shared win splits it); a table that
// never starts or is called off refunds every stake to the buckets it came from. A
// player who leaves a running game loses their stake to the pot. All coin movements
// go through the ledger in the same transaction as the table update.
//
// The database is the source of truth. Every action locks the table row, runs the
// action through the shared rules (v2/shared/karta/rules.ts) and stores the new
// state, which holds every hand and the order of the stock; players only ever get
// their own view of it. Each turn has a deadline: when it passes, the timer draws and
// discards for the player to move (after three such turns in a row they are dropped).
// Timers are rebuilt from the stored deadlines after a restart.
//
// A player sits at most at one open or running table at a time (checked under a
// per-player advisory lock), independent of bingo hubs and Dama.
import crypto from 'crypto';
import {
  DEFAULT_TURN_SECONDS,
  KARTA_ROUND_PAUSE_MS,
  KARTA_TURN_SECONDS,
  KARTA_WAIT_MINUTES,
  type KartaHistoryItem,
  type KartaPlayer,
  type KartaSnapshot,
  type KartaTableSummary,
  type KartaTableView,
  isKartaReaction,
} from '../../v2/shared/karta/table';
import {
  KartaRuleError,
  SEAT_LIMITS,
  type KartaAction,
  type KartaRules,
  type KartaState,
  applyAction,
  newMatch,
  normalizeRules,
  parsePlay,
  viewFor,
} from '../../v2/shared/karta/rules';
import { feeBps, splitPot, type EconomyConfig } from '../../v2/shared/config';
import { iso, pool, withTransaction, type Db, type Tx } from './db';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { getConfig } from './config';
import { getAccountBalance, SYSTEM_ACTOR, type Actor } from './ledger';
import { kartaTarget, refundStake, settleEscrow, stakeInto, stakeTotal, type StakeBreakdown } from './wallet';
import { hubCode } from './fairness';
import { events } from './events';
import { presence } from './state';
import { rateLimit } from './rateLimit';

interface PlayerRef {
  id: string;
  name: string;
}

interface SeatRow {
  table_id: string;
  entry_id: string;
  player_id: string;
  name: string;
  seat: number | null;
  stake: StakeBreakdown | null;
  payout: number | null;
  left_at: Date | null;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const json = (value: unknown) => JSON.stringify(value);
/** Shuffles use the crypto random source. */
const random = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
const MAX_INVITES = 10;

// --- Reading ---

const TABLE_SQL = `SELECT t.*, o.name AS owner_name FROM v2_karta_tables t JOIN v2_players o ON o.id = t.owner_id`;

async function seatsOf(db: Db, tableIds: string[]): Promise<Map<string, SeatRow[]>> {
  const bySeat = new Map<string, SeatRow[]>(tableIds.map((id) => [id, []]));
  if (tableIds.length === 0) return bySeat;
  const { rows } = await db.query(
    `SELECT s.table_id, s.entry_id, s.player_id, s.seat, s.stake, s.payout, s.left_at, p.name
       FROM v2_karta_seats s JOIN v2_players p ON p.id = s.player_id
      WHERE s.table_id = ANY($1::uuid[])
      ORDER BY s.seat NULLS LAST, s.joined_at`,
    [tableIds],
  );
  for (const row of rows) bySeat.get(row.table_id)?.push(row);
  return bySeat;
}

async function namesOf(db: Db, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { rows } = await db.query('SELECT id, name FROM v2_players WHERE id = ANY($1::uuid[])', [unique]);
  return new Map(rows.map((r) => [r.id as string, r.name as string]));
}

const playerOf = (seat: SeatRow): KartaPlayer => ({
  playerId: seat.player_id,
  name: seat.name,
  online: presence.isOnline(seat.player_id),
  seat: seat.seat,
  left: !!seat.left_at,
  payout: seat.payout ?? null,
});

function mapSummary(row: any, seats: SeatRow[], names: Map<string, string>): KartaTableSummary {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    mode: row.mode,
    rules: row.rules,
    seats: row.seats,
    turnSeconds: row.turn_seconds,
    visibility: row.visibility,
    owner: { id: row.owner_id, name: row.owner_name },
    players: seats.map(playerOf),
    invited: ((row.invited ?? []) as string[]).map((id) => ({ id, name: names.get(id) ?? '' })),
    stake: row.stake ?? 0,
    feeBps: row.fee_bps ?? 0,
    createdAt: iso(row.created_at)!,
    expiresAt: row.status === 'waiting' ? iso(row.expires_at) : null,
  };
}

function mapView(row: any, seats: SeatRow[], names: Map<string, string>, viewerId: string | null): KartaTableView {
  const mine = viewerId ? seats.find((s) => s.player_id === viewerId && s.seat !== null) : undefined;
  const mySeat = mine ? mine.seat : null;
  const state = row.state as KartaState | null;
  return {
    ...mapSummary(row, seats, names),
    game: state ? viewFor(state, mySeat) : null,
    mySeat,
    deadline: row.status === 'active' ? iso(row.deadline) : null,
    result: state?.result ?? null,
    rematchId: row.rematch_id ?? null,
    cancelReason: row.cancel_reason ?? null,
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

async function summaries(db: Db, rows: any[]): Promise<KartaTableSummary[]> {
  const [seats, names] = await Promise.all([seatsOf(db, rows.map((r) => r.id)), namesOf(db, rows.flatMap((r) => r.invited ?? []))]);
  return rows.map((row) => mapSummary(row, seats.get(row.id) ?? [], names));
}

async function loadRow(db: Db, tableId: string, lock = false): Promise<any | null> {
  if (!isUuid(tableId)) return null;
  const { rows } = await db.query(`SELECT * FROM v2_karta_tables WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [tableId]);
  return rows[0] ?? null;
}

async function loadLocked(tx: Tx, tableId: string): Promise<any> {
  const row = await loadRow(tx, tableId, true);
  if (!row) throw notFound('Table not found.', 'TABLE_NOT_FOUND');
  return row;
}

export async function getTableView(db: Db, tableId: string, viewerId: string | null): Promise<KartaTableView> {
  if (!isUuid(tableId)) throw notFound('Table not found.', 'TABLE_NOT_FOUND');
  const { rows } = await db.query(`${TABLE_SQL} WHERE t.id = $1`, [tableId]);
  if (!rows[0]) throw notFound('Table not found.', 'TABLE_NOT_FOUND');
  const [seats, names] = await Promise.all([seatsOf(db, [tableId]), namesOf(db, rows[0].invited ?? [])]);
  return mapView(rows[0], seats.get(tableId) ?? [], names, viewerId);
}

/** Open public tables anyone can join. */
export async function listOpenTables(): Promise<KartaTableSummary[]> {
  const db = pool();
  const { rows } = await db.query(
    `${TABLE_SQL} WHERE t.status = 'waiting' AND t.visibility = 'public' AND t.expires_at > now() ORDER BY t.created_at LIMIT 100`,
  );
  return summaries(db, rows);
}

/** Open tables this player was invited to. */
export async function listInvitesFor(db: Db, playerId: string): Promise<KartaTableSummary[]> {
  if (!isUuid(playerId)) return [];
  const { rows } = await db.query(
    `${TABLE_SQL} WHERE t.status = 'waiting' AND $1::uuid = ANY(t.invited) AND t.expires_at > now() ORDER BY t.created_at DESC LIMIT 20`,
    [playerId],
  );
  return summaries(db, rows);
}

/** The open or running table a player sits at (and has not left), if any. */
export async function currentTableId(db: Db, playerId: string): Promise<string | null> {
  if (!isUuid(playerId)) return null;
  const { rows } = await db.query(
    `SELECT t.id FROM v2_karta_seats s JOIN v2_karta_tables t ON t.id = s.table_id
      WHERE s.player_id = $1 AND s.left_at IS NULL AND t.status IN ('waiting', 'active')
      ORDER BY s.joined_at DESC LIMIT 1`,
    [playerId],
  );
  return rows[0]?.id ?? null;
}

export async function getSnapshot(db: Db, playerId: string): Promise<KartaSnapshot> {
  const [tableId, open, invites] = await Promise.all([currentTableId(db, playerId), listOpenTables(), listInvitesFor(db, playerId)]);
  return { current: tableId ? await getTableView(db, tableId, playerId) : null, open, invites };
}

/** Each player's Karta status, for the online list (waiting at an open table or playing). */
export async function statusesFor(playerIds: string[]): Promise<Map<string, 'waiting' | 'playing'>> {
  if (playerIds.length === 0) return new Map();
  const { rows } = await pool().query(
    `SELECT s.player_id, t.status FROM v2_karta_seats s JOIN v2_karta_tables t ON t.id = s.table_id
      WHERE s.player_id = ANY($1::uuid[]) AND s.left_at IS NULL AND t.status IN ('waiting', 'active')`,
    [playerIds],
  );
  return new Map(rows.map((r) => [r.player_id as string, r.status === 'active' ? 'playing' : 'waiting']));
}

export async function listKartaHistory(playerId: string): Promise<KartaHistoryItem[]> {
  const { rows } = await pool().query(
    `SELECT t.id, t.mode, t.rules, t.status, t.state, t.stake, t.finished_at, s.seat, s.payout,
            (SELECT array_agg(p.name ORDER BY s2.seat NULLS LAST, s2.joined_at)
               FROM v2_karta_seats s2 JOIN v2_players p ON p.id = s2.player_id
              WHERE s2.table_id = t.id) AS names
       FROM v2_karta_seats s JOIN v2_karta_tables t ON t.id = s.table_id
      WHERE s.player_id = $1 AND t.status IN ('finished', 'cancelled') AND t.started_at IS NOT NULL
      ORDER BY t.finished_at DESC NULLS LAST LIMIT 30`,
    [playerId],
  );
  return rows.map((row) => {
    const state = row.state as KartaState | null;
    const winners = state?.result?.winners ?? [];
    return {
      id: row.id,
      mode: row.mode,
      rules: row.rules,
      status: row.status,
      players: row.names ?? [],
      won: row.seat !== null && winners.includes(row.seat),
      shared: winners.length > 1,
      rounds: state?.rounds.length ?? 0,
      stake: row.stake ?? 0,
      payout: row.payout ?? null,
      finishedAt: iso(row.finished_at),
    };
  });
}

// --- Helpers ---

/** Serializes everything that may seat a player (open, join, rematch). Locks in id order. */
async function lockPlayers(tx: Tx, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('karta:' || $1))", [id]);
  }
}

async function assertFree(db: Db, playerId: string): Promise<void> {
  const busy = await currentTableId(db, playerId);
  if (busy) throw conflict('ALREADY_AT_TABLE', 'You are already at a Karta table. Finish or leave it first.', { tableId: busy });
}

/** Coin tables can be opened or joined right now. */
function assertCoinGamesOpen(config: EconomyConfig): void {
  if (!config.kartaStakesEnabled) {
    throw forbidden('Coin tables are turned off right now. You can still play for free.', 'KARTA_STAKES_DISABLED');
  }
  if (config.newHubsPaused) throw conflict('HUBS_PAUSED', 'New games are paused for maintenance. Please try again later.');
}

function assertStakeAllowed(config: EconomyConfig, stake: number): void {
  assertCoinGamesOpen(config);
  const allowed =
    Number.isSafeInteger(stake) &&
    (config.stakeOptions.includes(stake) || (config.allowCustomStake && stake >= config.minStake && stake <= config.maxStake));
  if (!allowed) throw badRequest('INVALID_STAKE', 'Choose one of the allowed stake amounts.', { options: config.stakeOptions });
}

const playerActor = (player: PlayerRef): Actor => ({ type: 'player', id: player.id, name: player.name });

/** Seats a player (taking their stake into the escrow when the table is staked). */
async function addSeat(tx: Tx, player: PlayerRef, tableId: string, stake: number): Promise<void> {
  const { rows } = await tx.query('INSERT INTO v2_karta_seats (table_id, player_id) VALUES ($1, $2) RETURNING entry_id', [tableId, player.id]);
  if (stake <= 0) return;
  const breakdown = await stakeInto(
    tx,
    player,
    kartaTarget(tableId),
    `karta-stake:${rows[0].entry_id}`,
    stake,
    (amount, spendable) => `This table's stake is ${amount} coins, but you have ${spendable}.`,
  );
  await tx.query('UPDATE v2_karta_seats SET stake = $3::jsonb WHERE table_id = $1 AND player_id = $2', [tableId, player.id, json(breakdown)]);
}

async function refundSeat(tx: Tx, tableId: string, seat: SeatRow, actor: Actor, memo: string): Promise<number> {
  if (!seat.stake) return 0;
  await refundStake(tx, kartaTarget(tableId), `karta-refund:${seat.entry_id}`, seat.player_id, seat.stake, actor, memo);
  return stakeTotal(seat.stake);
}

/** Closes an open or running table without a result; every stake goes back. */
async function cancelWithRefund(tx: Tx, row: any, reason: string, actor: Actor = SYSTEM_ACTOR): Promise<void> {
  await tx.query(
    `UPDATE v2_karta_tables SET status = 'cancelled', cancel_reason = $2, deadline = NULL, finished_at = now() WHERE id = $1`,
    [row.id, reason],
  );
  const seats = (await seatsOf(tx, [row.id])).get(row.id) ?? [];
  const memo = reason === 'version_switch' ? 'Karta table called off - stake refunded' : 'Karta table closed - stake refunded';
  for (const seat of seats) {
    const refunded = await refundSeat(tx, row.id, seat, actor, memo);
    if (seat.stake) {
      await tx.query('UPDATE v2_karta_seats SET payout = $3 WHERE table_id = $1 AND player_id = $2', [row.id, seat.player_id, refunded]);
    }
  }
}

/** Ends a running table and pays the pot (minus the house fee) to the winners. */
async function finishTable(tx: Tx, row: any, state: KartaState): Promise<void> {
  await tx.query(
    `UPDATE v2_karta_tables SET status = 'finished', state = $2::jsonb, deadline = NULL, finished_at = now() WHERE id = $1`,
    [row.id, json(state)],
  );
  if (!(row.stake > 0)) return;
  const seats = (await seatsOf(tx, [row.id])).get(row.id) ?? [];
  const target = kartaTarget(row.id);
  const pot = seats.reduce((sum, seat) => sum + stakeTotal(seat.stake), 0);
  const held = await getAccountBalance(tx, target.escrow.code);
  if (held !== pot || pot !== row.stake * seats.length) {
    throw new Error(`Escrow for Karta table ${row.id} holds ${held}, expected ${pot} (${row.stake} x ${seats.length})`);
  }
  const winnerIds = (state.result?.winners ?? [])
    .map((seatNo) => seats.find((s) => s.seat === seatNo)?.player_id)
    .filter((id): id is string => !!id);
  if (winnerIds.length === 0) {
    for (const seat of seats) {
      const refunded = await refundSeat(tx, row.id, seat, SYSTEM_ACTOR, 'Karta game ended without a winner - stake refunded');
      await tx.query('UPDATE v2_karta_seats SET payout = $3 WHERE table_id = $1 AND player_id = $2', [row.id, seat.player_id, refunded]);
    }
    return;
  }
  const split = splitPot(pot, row.fee_bps, winnerIds.length);
  const game = row.mode === 'seka' ? 'Seka' : 'Konker';
  await settleEscrow(
    tx,
    target,
    `karta-payout:${row.id}`,
    pot,
    winnerIds.map((playerId) => ({ playerId, amount: split.prizeEach })),
    split.toVault,
    winnerIds.length > 1 ? `${game} game shared` : `${game} game won`,
  );
  await tx.query(
    `UPDATE v2_karta_seats SET payout = CASE WHEN player_id = ANY($2::uuid[]) THEN $3 ELSE 0 END WHERE table_id = $1`,
    [row.id, winnerIds, split.prizeEach],
  );
}

/** Deals the first round: seats in the order players joined, a random first dealer. */
async function startGame(tx: Tx, row: any): Promise<number> {
  const { rows } = await tx.query('SELECT player_id FROM v2_karta_seats WHERE table_id = $1 ORDER BY joined_at', [row.id]);
  for (let i = 0; i < rows.length; i++) {
    await tx.query('UPDATE v2_karta_seats SET seat = $3 WHERE table_id = $1 AND player_id = $2', [row.id, rows[i].player_id, i]);
  }
  const state = newMatch(row.rules, rows.length, random, crypto.randomInt(rows.length));
  const deadline = Date.now() + row.turn_seconds * 1000;
  await tx.query(
    `UPDATE v2_karta_tables
        SET status = 'active', state = $2::jsonb, seats = $3, started_at = now(), deadline = to_timestamp($4 / 1000.0), invited = '{}'
      WHERE id = $1`,
    [row.id, json(state), rows.length, deadline],
  );
  return deadline;
}

/** When the player to move runs out of time (or the next round is dealt) after `before` became `after`. */
function nextDeadline(before: KartaState, after: KartaState, turnSeconds: number, current: Date | null): number | null {
  if (after.phase === 'over') return null;
  const now = Date.now();
  if (after.phase === 'roundOver') return before.phase === 'roundOver' && current ? current.getTime() : now + KARTA_ROUND_PAUSE_MS;
  const newTurn = before.phase === 'roundOver' || after.turn !== before.turn || after.round !== before.round;
  return newTurn || !current ? now + turnSeconds * 1000 : current.getTime();
}

interface Outcome {
  tableId: string;
  /** Timer to arm (null: clear it). Undefined: leave it alone. */
  deadline?: number | null;
  lobby?: boolean;
  invited?: string[];
  finished?: boolean;
}

/** Stores a running table's new state (and its deadline); finishes it when the game is over. */
async function saveState(tx: Tx, row: any, before: KartaState, after: KartaState): Promise<Outcome> {
  // Players the rules dropped (left, or too many turns played by the timer).
  const gone = after.seats.map((s, i) => (s.left && !before.seats[i].left ? i : -1)).filter((i) => i >= 0);
  if (gone.length) {
    await tx.query('UPDATE v2_karta_seats SET left_at = now() WHERE table_id = $1 AND seat = ANY($2::int[]) AND left_at IS NULL', [row.id, gone]);
  }
  if (after.phase === 'over') {
    await finishTable(tx, row, after);
    return { tableId: row.id, deadline: null, finished: true };
  }
  const deadline = nextDeadline(before, after, row.turn_seconds, row.deadline ? new Date(row.deadline) : null);
  await tx.query('UPDATE v2_karta_tables SET state = $2::jsonb, deadline = to_timestamp($3 / 1000.0) WHERE id = $1', [
    row.id,
    json(after),
    deadline,
  ]);
  return { tableId: row.id, deadline, finished: gone.length > 0 };
}

/** After a commit: re-arm or clear the timer and tell everyone who needs to know. */
function announce(outcome: Outcome): void {
  if (outcome.deadline === null) clearTimer(outcome.tableId);
  else if (outcome.deadline !== undefined) scheduleTimer(outcome.tableId, outcome.deadline);
  events.emit('karta', outcome.tableId);
  if (outcome.lobby) events.emit('kartaLobby');
  for (const playerId of outcome.invited ?? []) events.emit('kartaInvites', playerId);
  if (outcome.finished || outcome.lobby) events.emit('lobby'); // online statuses change
}

function parseRules(raw: any) {
  const rules = normalizeRules(raw);
  if (!rules) throw badRequest('INVALID_RULES', 'Choose Konker or Seka.');
  return rules;
}

function parseSeats(mode: 'konker' | 'seka', raw: unknown): number {
  const seats = Number(raw);
  const { min, max } = SEAT_LIMITS[mode];
  if (!Number.isInteger(seats) || seats < min || seats > max) {
    throw badRequest('INVALID_SEATS', `${mode === 'konker' ? 'Konker' : 'Seka'} is played by ${min} to ${max} players.`);
  }
  return seats;
}

// --- Opening, joining and leaving tables ---

interface TableSettings {
  rules: KartaRules;
  seats: number;
  turnSeconds: number;
  visibility: 'public' | 'private';
  stake: number;
  invite: string[];
}

/** Checks the invited players are real, active and online. Returns their ids. */
async function checkInvites(tx: Tx, inviterId: string, ids: string[]): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.query("SELECT id, name, status FROM v2_players WHERE id = ANY($1::uuid[])", [ids]);
  return ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    if (!row || row.status !== 'active' || id === inviterId) throw notFound('That player is not available.', 'PLAYER_NOT_FOUND');
    if (!presence.isOnline(id)) throw conflict('PLAYER_OFFLINE', `${row.name} is not online right now.`, { name: row.name });
    return { id, name: row.name };
  });
}

async function insertTable(tx: Tx, player: PlayerRef, settings: TableSettings, feeBpsValue: number): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const { rows } = await tx.query(
      `INSERT INTO v2_karta_tables
         (code, owner_id, mode, rules, seats, turn_seconds, visibility, status, stake, fee_bps, invited, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 'waiting', $8, $9, $10::uuid[], now() + make_interval(mins => $11))
       ON CONFLICT (code) DO NOTHING RETURNING id`,
      [
        hubCode(),
        player.id,
        settings.rules.mode,
        json(settings.rules),
        settings.seats,
        settings.turnSeconds,
        settings.visibility,
        settings.stake,
        feeBpsValue,
        settings.invite,
        KARTA_WAIT_MINUTES,
      ],
    );
    if (rows[0]) {
      await addSeat(tx, player, rows[0].id, settings.stake);
      return rows[0].id as string;
    }
  }
  throw new Error('Could not generate a unique table code');
}

function notifyInvites(player: PlayerRef, tableId: string, mode: string, invited: string[]): void {
  for (const id of invited) events.emit('notify', id, 'karta_invite', { player: player.name, mode }, { tableId });
}

export async function createTable(player: PlayerRef, input: unknown): Promise<KartaTableView> {
  rateLimit(`karta-create:${player.id}`, 12, 60_000, 'You are opening tables too quickly. Please wait a moment.');
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const rules = parseRules(raw.rules);
  const seats = parseSeats(rules.mode, raw.seats);
  const turnSeconds = KARTA_TURN_SECONDS.includes(Number(raw.turnSeconds)) ? Number(raw.turnSeconds) : DEFAULT_TURN_SECONDS;
  const visibility = raw.visibility === 'private' ? 'private' : 'public';
  const stake = raw.stake === undefined || raw.stake === null || raw.stake === '' ? 0 : Number(raw.stake);
  const invite = Array.isArray(raw.invite) ? [...new Set(raw.invite.map(String))] : [];
  if (invite.length > Math.min(MAX_INVITES, seats - 1) || invite.some((id) => !isUuid(id as string))) {
    throw badRequest('INVALID_INVITE', 'Invite up to one player for each free seat.');
  }
  const config = await getConfig();
  if (stake !== 0) assertStakeAllowed(config, stake);

  const settings: TableSettings = { rules, seats, turnSeconds, visibility, stake, invite: invite as string[] };
  const tableId = await withTransaction(async (tx) => {
    await lockPlayers(tx, [player.id]);
    await assertFree(tx, player.id);
    await checkInvites(tx, player.id, settings.invite);
    return insertTable(tx, player, settings, stake > 0 ? feeBps(config.houseFeePercent) : 0);
  });
  announce({ tableId, lobby: true, invited: settings.invite });
  notifyInvites(player, tableId, rules.mode, settings.invite);
  return getTableView(pool(), tableId, player.id);
}

async function resolveTableId(idOrCode: string): Promise<{ id: string; byCode: boolean }> {
  if (isUuid(idOrCode)) return { id: idOrCode, byCode: false };
  const code = idOrCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw notFound('Table not found.', 'TABLE_NOT_FOUND');
  const { rows } = await pool().query('SELECT id FROM v2_karta_tables WHERE code = $1', [code]);
  if (!rows[0]) throw notFound('No table has that code.', 'TABLE_NOT_FOUND');
  return { id: rows[0].id, byCode: true };
}

/** Takes a seat (by id for public tables and invitations, by code for any open table). The game starts when the table is full. */
export async function joinTable(player: PlayerRef, idOrCode: string): Promise<KartaTableView> {
  rateLimit(`karta-join:${player.id}`, 30, 60_000);
  const { id, byCode } = await resolveTableId(idOrCode);
  const outcome = await withTransaction<Outcome | null>(async (tx) => {
    await lockPlayers(tx, [player.id]);
    const row = await loadLocked(tx, id);
    const seats = (await seatsOf(tx, [id])).get(id) ?? [];
    if (seats.some((s) => s.player_id === player.id && !s.left_at) && row.status !== 'cancelled' && row.status !== 'finished') return null;
    if (row.status !== 'waiting' || new Date(row.expires_at).getTime() <= Date.now()) {
      throw conflict('TABLE_NOT_OPEN', 'This table has already started or closed.');
    }
    const invited = (row.invited ?? []) as string[];
    if (row.visibility === 'private' && !byCode && !invited.includes(player.id)) {
      throw forbidden('This table is private. Ask its owner for the code.', 'TABLE_PRIVATE');
    }
    if (seats.length >= row.seats) throw conflict('TABLE_FULL', 'This table is full.');
    await assertFree(tx, player.id);
    if (row.stake > 0) assertCoinGamesOpen(await getConfig());
    await addSeat(tx, player, id, row.stake);
    if (invited.includes(player.id)) {
      await tx.query('UPDATE v2_karta_tables SET invited = array_remove(invited, $2::uuid) WHERE id = $1', [id, player.id]);
    }
    const full = seats.length + 1 >= row.seats;
    const deadline = full ? await startGame(tx, row) : undefined;
    return { tableId: id, deadline, lobby: true, invited: invited.includes(player.id) || full ? invited : [], finished: full };
  });
  if (outcome) announce(outcome);
  return getTableView(pool(), id, player.id);
}

/** The owner starts the game with the players seated so far (at least two). */
export async function startNow(player: PlayerRef, tableId: string): Promise<KartaTableView> {
  const outcome = await withTransaction<Outcome>(async (tx) => {
    const row = await loadLocked(tx, tableId);
    if (row.owner_id !== player.id) throw forbidden('Only the player who opened this table can start it.', 'NOT_TABLE_OWNER');
    if (row.status !== 'waiting') throw conflict('TABLE_NOT_OPEN', 'This table has already started or closed.');
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    if (seats.length < SEAT_LIMITS[row.mode as 'konker' | 'seka'].min) throw conflict('NOT_ENOUGH_PLAYERS', 'At least two players are needed.');
    const deadline = await startGame(tx, row);
    return { tableId, deadline, lobby: true, invited: row.invited ?? [], finished: true };
  });
  announce(outcome);
  return getTableView(pool(), tableId, player.id);
}

/**
 * Leaves a table. At an open table the stake comes back (the owner leaving closes
 * the table for everyone); in a running game the player forfeits and the stake
 * stays in the pot.
 */
export async function leaveTable(player: PlayerRef, tableId: string): Promise<KartaTableView> {
  const outcome = await withTransaction<Outcome | null>(async (tx) => {
    const row = await loadLocked(tx, tableId);
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    const mine = seats.find((s) => s.player_id === player.id && !s.left_at);
    if (!mine) throw forbidden('You are not at this table.', 'NOT_AT_TABLE');
    if (row.status === 'waiting') {
      if (row.owner_id === player.id) {
        await cancelWithRefund(tx, row, 'cancelled_by_owner', playerActor(player));
        return { tableId, deadline: null, lobby: true, invited: row.invited ?? [], finished: true };
      }
      await refundSeat(tx, tableId, mine, playerActor(player), 'Left a Karta table - stake refunded');
      await tx.query('DELETE FROM v2_karta_seats WHERE table_id = $1 AND player_id = $2', [tableId, player.id]);
      return { tableId, lobby: true, finished: true };
    }
    if (row.status !== 'active' || mine.seat === null) return null;
    const before = row.state as KartaState;
    const after = applyAction(before, mine.seat, { type: 'leave' }, random);
    await tx.query('UPDATE v2_karta_seats SET left_at = now() WHERE table_id = $1 AND player_id = $2', [tableId, player.id]);
    return { ...(await saveState(tx, row, before, after)), finished: true };
  });
  if (outcome) announce(outcome);
  return getTableView(pool(), tableId, player.id);
}

/** The owner invites an online player to an open table. */
export async function invitePlayer(player: PlayerRef, tableId: string, playerId: unknown): Promise<KartaTableView> {
  rateLimit(`karta-invite:${player.id}`, 30, 60_000);
  const target = String(playerId ?? '');
  if (!isUuid(target)) throw badRequest('INVALID_INVITE', 'Choose a player to invite.');
  const mode = await withTransaction(async (tx) => {
    const row = await loadLocked(tx, tableId);
    if (row.owner_id !== player.id) throw forbidden('Only the player who opened this table can invite.', 'NOT_TABLE_OWNER');
    if (row.status !== 'waiting') throw conflict('TABLE_NOT_OPEN', 'This table has already started or closed.');
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    if (seats.some((s) => s.player_id === target)) throw conflict('ALREADY_SEATED', 'That player is already at this table.');
    const invited = (row.invited ?? []) as string[];
    if (invited.includes(target)) return null;
    if (invited.length >= MAX_INVITES) throw conflict('TOO_MANY_INVITES', 'You have invited enough players for now.');
    await checkInvites(tx, player.id, [target]);
    await tx.query('UPDATE v2_karta_tables SET invited = array_append(invited, $2::uuid) WHERE id = $1', [tableId, target]);
    return row.mode as string;
  });
  if (mode) {
    announce({ tableId, invited: [target] });
    notifyInvites(player, tableId, mode, [target]);
  }
  return getTableView(pool(), tableId, player.id);
}

/** An invited player says no. */
export async function declineInvite(player: PlayerRef, tableId: string): Promise<void> {
  const row = await withTransaction(async (tx) => {
    const row = await loadLocked(tx, tableId);
    if (!((row.invited ?? []) as string[]).includes(player.id)) throw forbidden('This invitation was not sent to you.', 'NOT_INVITED');
    await tx.query('UPDATE v2_karta_tables SET invited = array_remove(invited, $2::uuid) WHERE id = $1', [tableId, player.id]);
    return row;
  });
  announce({ tableId, invited: [player.id] });
  if (row.status === 'waiting') events.emit('notify', row.owner_id, 'karta_declined', { player: player.name }, { tableId });
}

// --- Playing ---

function parseAction(raw: any): KartaAction {
  switch (raw?.type) {
    case 'draw':
      if (raw.source === 'stock' || raw.source === 'discard') return { type: 'draw', source: raw.source };
      break;
    case 'return':
      return { type: 'return' };
    case 'play':
      try {
        return parsePlay(raw);
      } catch (err) {
        if (err instanceof KartaRuleError) throw badRequest('INVALID_ACTION', err.message);
        throw err;
      }
    case 'callout':
      return Number.isInteger(raw.play) ? { type: 'callout', play: raw.play } : { type: 'callout' };
  }
  throw badRequest('INVALID_ACTION', 'That action could not be read.');
}

/** Draw, put back, play (melds, lay-offs, swaps and the discard) or call out the last play. */
export async function playAction(player: PlayerRef, tableId: string, body: unknown): Promise<KartaTableView> {
  rateLimit(`karta-move:${player.id}`, 240, 60_000);
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, any>;
  const action = parseAction(raw.action);
  const outcome = await withTransaction<Outcome>(async (tx) => {
    const row = await loadLocked(tx, tableId);
    if (row.status !== 'active') throw conflict('TABLE_NOT_ACTIVE', 'This game is not in progress.');
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    const mine = seats.find((s) => s.player_id === player.id);
    if (!mine || mine.seat === null || mine.left_at) throw forbidden('You are not playing at this table.', 'NOT_IN_GAME');
    const before = row.state as KartaState;
    let after: KartaState;
    try {
      after = applyAction(before, mine.seat, action, random);
    } catch (err) {
      if (err instanceof KartaRuleError) throw conflict(err.code, err.message);
      throw err;
    }
    return saveState(tx, row, before, after);
  });
  announce(outcome);
  return getTableView(pool(), tableId, player.id);
}

/**
 * A quick reaction (an emoji or a short phrase from a fixed list) to everyone seated
 * at the table, while the game runs or its result is on screen. Nothing is stored.
 */
export async function sendReaction(player: PlayerRef, tableId: string, body: unknown): Promise<{ ok: true }> {
  rateLimit(`karta-react:${player.id}`, 6, 10_000, 'Easy there: wait a moment before reacting again.');
  const reaction = (body && typeof body === 'object' ? (body as Record<string, unknown>).reaction : undefined) ?? null;
  if (!isKartaReaction(reaction)) throw badRequest('INVALID_REACTION', 'That reaction is not available.');
  const row = await loadRow(pool(), tableId);
  if (!row) throw notFound('Table not found.', 'TABLE_NOT_FOUND');
  if (row.status !== 'active' && row.status !== 'finished') throw conflict('TABLE_NOT_ACTIVE', 'This game is not in progress.');
  const seats = (await seatsOf(pool(), [tableId])).get(tableId) ?? [];
  const mine = seats.find((s) => s.player_id === player.id);
  if (!mine || mine.seat === null || mine.left_at) throw forbidden('You are not playing at this table.', 'NOT_IN_GAME');
  events.emit('kartaReact', tableId, mine.seat, reaction);
  return { ok: true };
}

/**
 * Play again with the same settings: the first player to ask opens a new private
 * table and invites the others; everyone after that joins it.
 */
export async function requestRematch(player: PlayerRef, tableId: string): Promise<KartaTableView> {
  rateLimit(`karta-rematch:${player.id}`, 20, 60_000);
  const result = await withTransaction(async (tx) => {
    await lockPlayers(tx, [player.id]);
    const row = await loadLocked(tx, tableId);
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    if (!seats.some((s) => s.player_id === player.id)) throw forbidden('You did not play at this table.', 'NOT_AT_TABLE');
    if (row.status !== 'finished') throw conflict('TABLE_NOT_FINISHED', 'You can play again once the game is over.');
    if (row.rematch_id) return { join: row.rematch_id as string };
    await assertFree(tx, player.id);
    const config = row.stake > 0 ? await getConfig() : null;
    if (config) assertStakeAllowed(config, row.stake);
    const others = seats.map((s) => s.player_id).filter((id) => id !== player.id && presence.isOnline(id));
    const settings: TableSettings = {
      rules: row.rules,
      seats: Math.max(row.seats, SEAT_LIMITS[row.mode as 'konker' | 'seka'].min),
      turnSeconds: row.turn_seconds,
      visibility: 'private',
      stake: row.stake,
      invite: others,
    };
    const nextId = await insertTable(tx, player, settings, config ? feeBps(config.houseFeePercent) : 0);
    await tx.query('UPDATE v2_karta_tables SET rematch_id = $2 WHERE id = $1', [tableId, nextId]);
    return { created: nextId, invited: others, mode: row.mode as string };
  });
  if ('join' in result) return joinTable(player, result.join!);
  announce({ tableId: result.created!, invited: result.invited });
  events.emit('karta', tableId);
  notifyInvites(player, result.created!, result.mode!, result.invited!);
  return getTableView(pool(), result.created!, player.id);
}

// --- Turn timers ---

const timers = new Map<string, NodeJS.Timeout>();
let sweeper: NodeJS.Timeout | null = null;
let started = false;

function scheduleTimer(tableId: string, at: number): void {
  if (!started) return; // no timers in tests that never start the engine; deadlineNowForTests covers them
  clearTimer(tableId);
  const delay = Math.min(Math.max(0, at - Date.now()) + 50, 2 ** 31 - 1);
  timers.set(
    tableId,
    setTimeout(() => {
      timers.delete(tableId);
      checkDeadline(tableId).catch((err) => console.error(`[v2] Karta timer failed for ${tableId}:`, err.message));
    }, delay),
  );
}

function clearTimer(tableId: string): void {
  clearTimeout(timers.get(tableId));
  timers.delete(tableId);
}

/** Plays for the player whose time ran out, or deals the next round; otherwise re-arms the timer. */
async function checkDeadline(tableId: string, force = false): Promise<void> {
  const outcome = await withTransaction<Outcome | { retryAt: number } | null>(async (tx) => {
    const row = await loadRow(tx, tableId, true);
    if (!row || row.status !== 'active' || !row.deadline) return null;
    const due = new Date(row.deadline).getTime();
    if (!force && due > Date.now()) return { retryAt: due };
    const before = row.state as KartaState;
    const action: KartaAction = before.phase === 'roundOver' ? { type: 'next' } : { type: 'timeout' };
    const seat = before.phase === 'roundOver' ? 0 : before.turn;
    return saveState(tx, row, before, applyAction(before, seat, action, random));
  });
  if (!outcome) return;
  if ('retryAt' in outcome) scheduleTimer(tableId, outcome.retryAt);
  else announce(outcome);
}

/** Test hook: act on the deadline now instead of waiting for the timer. */
export const deadlineNowForTests = (tableId: string) => checkDeadline(tableId, true);

/** Closes open tables that did not fill up in time. */
export async function sweepKarta(): Promise<void> {
  const { rows } = await pool().query("SELECT id FROM v2_karta_tables WHERE status = 'waiting' AND expires_at < now() LIMIT 50");
  for (const { id } of rows) {
    const row = await withTransaction(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row || row.status !== 'waiting') return null;
      await cancelWithRefund(tx, row, 'timeout');
      return row;
    }).catch((err) => {
      console.error(`[v2] Could not close expired Karta table ${id}:`, err.message);
      return null;
    });
    if (row) announce({ tableId: id, lobby: true, invited: row.invited ?? [], finished: true });
  }
}

/** Re-arms the timers of running tables (also after a restart) and starts the sweeper. */
export async function startKarta(): Promise<void> {
  if (started) return;
  started = true;
  const { rows } = await pool().query("SELECT id, deadline FROM v2_karta_tables WHERE status = 'active' AND deadline IS NOT NULL");
  for (const row of rows) scheduleTimer(row.id, new Date(row.deadline).getTime());
  sweeper = setInterval(() => {
    sweepKarta().catch((err) => console.error('[v2] Karta sweep failed:', err.message));
  }, 15_000);
  sweeper.unref();
}

export function stopKarta(): void {
  for (const id of [...timers.keys()]) clearTimer(id);
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
  started = false;
}

// --- Admin side effects ---

export async function countLiveTables(): Promise<number> {
  const { rows } = await pool().query("SELECT count(*)::int AS n FROM v2_karta_tables WHERE status IN ('waiting', 'active')");
  return rows[0].n;
}

/** Calls off every open or running table and refunds all stakes (e.g. when the app switches back to v1). */
export async function closeAllLiveTables(reason: string): Promise<number> {
  const { rows } = await pool().query("SELECT id FROM v2_karta_tables WHERE status IN ('waiting', 'active')");
  let closed = 0;
  for (const { id } of rows) {
    const row = await withTransaction(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row || (row.status !== 'waiting' && row.status !== 'active')) return null;
      await cancelWithRefund(tx, row, reason);
      return row;
    }).catch((err) => {
      console.error(`[v2] Could not close Karta table ${id}:`, err.message);
      return null;
    });
    if (!row) continue;
    closed++;
    announce({ tableId: id, deadline: null, invited: row.invited ?? [] });
  }
  if (closed) {
    events.emit('kartaLobby');
    events.emit('lobby');
  }
  return closed;
}

/** A suspended player leaves Karta: their open table closes (or they give up their seat), a running game is lost. */
export async function removeSuspendedPlayer(playerId: string): Promise<void> {
  const tableId = await currentTableId(pool(), playerId);
  const invitedTo = await pool().query("SELECT id FROM v2_karta_tables WHERE status = 'waiting' AND $1::uuid = ANY(invited)", [playerId]);
  for (const { id } of invitedTo.rows) {
    await pool().query('UPDATE v2_karta_tables SET invited = array_remove(invited, $2::uuid) WHERE id = $1', [id, playerId]);
    announce({ tableId: id, invited: [playerId] });
  }
  if (!tableId) return;
  const outcome = await withTransaction<Outcome | null>(async (tx) => {
    const row = await loadRow(tx, tableId, true);
    if (!row) return null;
    const seats = (await seatsOf(tx, [tableId])).get(tableId) ?? [];
    const mine = seats.find((s) => s.player_id === playerId && !s.left_at);
    if (!mine) return null;
    if (row.status === 'waiting') {
      if (row.owner_id === playerId) {
        await cancelWithRefund(tx, row, 'owner_suspended');
        return { tableId, deadline: null, lobby: true, invited: row.invited ?? [], finished: true };
      }
      await refundSeat(tx, tableId, mine, SYSTEM_ACTOR, 'Karta seat released - stake refunded');
      await tx.query('DELETE FROM v2_karta_seats WHERE table_id = $1 AND player_id = $2', [tableId, playerId]);
      return { tableId, lobby: true, finished: true };
    }
    if (row.status !== 'active' || mine.seat === null) return null;
    const before = row.state as KartaState;
    const after = applyAction(before, mine.seat, { type: 'leave' }, random);
    await tx.query('UPDATE v2_karta_seats SET left_at = now() WHERE table_id = $1 AND player_id = $2', [tableId, playerId]);
    return { ...(await saveState(tx, row, before, after)), finished: true };
  });
  if (outcome) announce(outcome);
}
