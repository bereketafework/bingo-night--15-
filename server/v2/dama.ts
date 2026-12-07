// Ethiopian Dama: two-player online matches, free or played for coins.
//
// A staked match takes the same amount from both players' wallets (the wallet bingo
// uses too) into the match's own escrow account; the winner gets the pot minus the
// house fee, a draw refunds both stakes (or splits the pot after the fee, if the
// admin chose that), and a match that never starts or is called off refunds every
// stake to the buckets it came from. All coin movements go through the ledger in
// the same transaction as the match update.
//
// The database is the source of truth. Every action locks the match row, replays the
// move through the shared rules (v2/shared/dama/rules.ts) and stores the new board,
// so a client can never play an illegal move, move twice or move for its opponent.
// Each side has a clock; a timer flags the side to move when its time runs out
// (timers are rebuilt from the stored clocks after a restart).
//
// A player is in at most one waiting or running match at a time (checked under a
// per-player advisory lock), independent of bingo hubs.
import crypto from 'crypto';
import {
  DAMA_ABANDON_MS,
  DAMA_WAIT_MINUTES,
  normalizeDamaOptions,
  TIME_CONTROLS,
  type DamaColorChoice,
  type DamaHistoryItem,
  type DamaMatchSummary,
  type DamaMatchView,
  type DamaSeat,
  type DamaSnapshot,
  type DamaTimeControl,
} from '../../v2/shared/dama/match';
import {
  DamaRuleError,
  type DamaAction,
  type DamaMoveRecord,
  type DamaResult,
  type DamaState,
  type Side,
  applyAction,
  endGame,
  initialState,
  normalizeRules,
  other,
  recordToAction,
  replay,
} from '../../v2/shared/dama/rules';
import { feeBps, splitPot, type EconomyConfig } from '../../v2/shared/config';
import { iso, num, pool, withTransaction, type Db, type Tx } from './db';
import { AppError, badRequest, conflict, forbidden, InsufficientFundsError, notFound } from './errors';
import { getConfig } from './config';
import { getAccountBalance, getPlayerBalances, SYSTEM_ACTOR, type Actor } from './ledger';
import { damaTarget, refundStake, settleEscrow, stakeInto, stakeTotal, type StakeBreakdown } from './wallet';
import { hubCode } from './fairness';
import { events } from './events';
import { presence } from './state';
import { rateLimit } from './rateLimit';

interface PlayerRef {
  id: string;
  name: string;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const MAX_PATH = 20;

// --- Mapping ---

const MATCH_SQL = `
  SELECT m.*, o.name AS owner_name, l.name AS light_name, d.name AS dark_name, i.name AS invited_name
    FROM v2_dama_matches m
    JOIN v2_players o ON o.id = m.owner_id
    LEFT JOIN v2_players l ON l.id = m.light_id
    LEFT JOIN v2_players d ON d.id = m.dark_id
    LEFT JOIN v2_players i ON i.id = m.invited_id`;

const seat = (id: string | null, name: string | null): DamaSeat | null =>
  id ? { playerId: id, name: name ?? '', online: presence.isOnline(id) } : null;

function mapSummary(row: any): DamaMatchSummary {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    rules: row.rules,
    timeControl: row.time_control,
    visibility: row.visibility,
    owner: { id: row.owner_id, name: row.owner_name },
    light: seat(row.light_id, row.light_name),
    dark: seat(row.dark_id, row.dark_name),
    invited: row.invited_id ? { id: row.invited_id, name: row.invited_name } : null,
    stake: row.stake ?? 0,
    feeBps: row.fee_bps ?? 0,
    options: normalizeDamaOptions(row.options),
    createdAt: iso(row.created_at)!,
    expiresAt: row.status === 'waiting' ? iso(row.expires_at) : null,
  };
}

const sideOfPlayer = (row: any, playerId: string): Side | null =>
  row.light_id === playerId ? 'light' : row.dark_id === playerId ? 'dark' : null;
const playerOfSide = (row: any, side: Side): string | null => (side === 'light' ? row.light_id : row.dark_id);

function mapView(row: any, viewerId: string | null): DamaMatchView {
  const { positions: _positions, ...state } = row.state as DamaState;
  const side = viewerId ? sideOfPlayer(row, viewerId) : null;
  const opponentId = side ? playerOfSide(row, other(side)) : null;
  const away = opponentId && row.status === 'active' ? presence.awaySince(opponentId) : null;
  return {
    ...mapSummary(row),
    state,
    moves: row.moves,
    clocks: {
      light: row.clock_light_ms,
      dark: row.clock_dark_ms,
      runningSince: row.status === 'active' ? iso(row.turn_started_at) : null,
    },
    incrementMs: row.increment_ms,
    drawOfferBy: row.draw_offer_by,
    takeBackBy: row.takeback_by ?? null,
    takeBacks: row.takebacks ?? 0,
    rematch: { light: row.rematch_light, dark: row.rematch_dark, nextMatchId: row.rematch_id },
    result: state.result,
    payouts: { light: row.light_payout ?? null, dark: row.dark_payout ?? null },
    cancelReason: row.cancel_reason,
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    me: side ? { side } : null,
    opponentAwaySince: away === null ? null : new Date(away).toISOString(),
  };
}

// --- Reading ---

async function loadRow(db: Db, matchId: string, lock = false): Promise<any | null> {
  if (!isUuid(matchId)) return null;
  const { rows } = await db.query(`SELECT * FROM v2_dama_matches WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [matchId]);
  return rows[0] ?? null;
}

async function loadLocked(tx: Tx, matchId: string): Promise<any> {
  const row = await loadRow(tx, matchId, true);
  if (!row) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
  return row;
}

export async function getMatchView(db: Db, matchId: string, viewerId: string | null): Promise<DamaMatchView> {
  if (!isUuid(matchId)) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
  const { rows } = await db.query(`${MATCH_SQL} WHERE m.id = $1`, [matchId]);
  if (!rows[0]) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
  return mapView(rows[0], viewerId);
}

/** Open public matches anyone can join. */
export async function listOpenMatches(): Promise<DamaMatchSummary[]> {
  const { rows } = await pool().query(
    `${MATCH_SQL} WHERE m.status = 'waiting' AND m.visibility = 'public' AND m.expires_at > now()
      ORDER BY m.created_at LIMIT 100`,
  );
  return rows.map(mapSummary);
}

/** Matches other players offered this player directly. */
export async function listChallengesFor(db: Db, playerId: string): Promise<DamaMatchSummary[]> {
  const { rows } = await db.query(
    `${MATCH_SQL} WHERE m.status = 'waiting' AND m.invited_id = $1 AND m.expires_at > now()
      ORDER BY m.created_at DESC LIMIT 20`,
    [playerId],
  );
  return rows.map(mapSummary);
}

/** The waiting or running match a player sits in, if any. */
export async function currentMatchId(db: Db, playerId: string): Promise<string | null> {
  if (!isUuid(playerId)) return null;
  const { rows } = await db.query(
    `SELECT id FROM v2_dama_matches
      WHERE status IN ('waiting', 'active') AND (light_id = $1 OR dark_id = $1)
      ORDER BY created_at DESC LIMIT 1`,
    [playerId],
  );
  return rows[0]?.id ?? null;
}

export async function getSnapshot(db: Db, playerId: string): Promise<DamaSnapshot> {
  const [matchId, open, challenges] = await Promise.all([currentMatchId(db, playerId), listOpenMatches(), listChallengesFor(db, playerId)]);
  return { current: matchId ? await getMatchView(db, matchId, playerId) : null, open, challenges };
}

export async function listDamaHistory(playerId: string): Promise<DamaHistoryItem[]> {
  const { rows } = await pool().query(
    `${MATCH_SQL} WHERE (m.light_id = $1 OR m.dark_id = $1) AND m.status IN ('finished', 'cancelled') AND m.started_at IS NOT NULL
      ORDER BY m.finished_at DESC NULLS LAST LIMIT 30`,
    [playerId],
  );
  return rows.map((row) => {
    const side = sideOfPlayer(row, playerId)!;
    const state = row.state as DamaState;
    return {
      id: row.id,
      rules: row.rules,
      timeControl: row.time_control,
      side,
      opponentName: (side === 'light' ? row.dark_name : row.light_name) ?? '',
      status: row.status,
      result: state.result,
      plies: state.ply,
      stake: row.stake ?? 0,
      payout: (side === 'light' ? row.light_payout : row.dark_payout) ?? null,
      finishedAt: iso(row.finished_at),
    };
  });
}

// --- Helpers ---

/** Serializes everything that may seat a player (create, join, rematch). Locks in id order. */
async function lockPlayers(tx: Tx, ids: (string | null)[]): Promise<void> {
  for (const id of [...new Set(ids.filter((v): v is string => !!v))].sort()) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('dama:' || $1))", [id]);
  }
}

async function assertFree(db: Db, playerId: string, mine = true): Promise<void> {
  const busy = await currentMatchId(db, playerId);
  if (!busy) return;
  if (mine) throw conflict('ALREADY_IN_MATCH', 'You are already in a Dama match. Finish or leave it first.', { matchId: busy });
  throw conflict('OPPONENT_BUSY', 'Your opponent is already in another Dama match.');
}

/** Time left on each clock at `now` (the side to move is running). */
function clocksAt(row: any, now: number): Record<Side, number> {
  const clocks = { light: row.clock_light_ms as number, dark: row.clock_dark_ms as number };
  if (row.status === 'active' && row.turn_started_at) {
    const turn = (row.state as DamaState).turn;
    clocks[turn] = Math.max(0, clocks[turn] - (now - new Date(row.turn_started_at).getTime()));
  }
  return clocks;
}

function parseAction(raw: any): DamaAction {
  if (raw?.kind === 'huff' && Number.isInteger(raw.square) && raw.square >= 0 && raw.square < 64) {
    return { kind: 'huff', square: raw.square };
  }
  const path = raw?.path;
  if (
    raw?.kind === 'move' &&
    Array.isArray(path) &&
    path.length >= 2 &&
    path.length <= MAX_PATH &&
    path.every((n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 64)
  ) {
    return { kind: 'move', path };
  }
  throw badRequest('INVALID_MOVE', 'That move could not be read.');
}

const json = (value: unknown) => JSON.stringify(value);

// --- Coins ---

const SIDES: Side[] = ['light', 'dark'];
const playerActor = (player: PlayerRef): Actor => ({ type: 'player', id: player.id, name: player.name });
const breakdownOf = (row: any, side: Side): StakeBreakdown | null => row[`${side}_stake`] ?? null;

/** Coin matches can be started or joined right now. */
function assertCoinGamesOpen(config: EconomyConfig): void {
  if (!config.damaStakesEnabled) throw forbidden('Coin matches are turned off right now. You can still play for free.', 'DAMA_STAKES_DISABLED');
  if (config.newHubsPaused) throw conflict('HUBS_PAUSED', 'New games are paused for maintenance. Please try again later.');
}

/** Checks that coin matches are allowed right now and that `stake` is one of the allowed amounts. */
function assertStakeAllowed(config: EconomyConfig, stake: number): void {
  assertCoinGamesOpen(config);
  const allowed =
    Number.isSafeInteger(stake) &&
    (config.stakeOptions.includes(stake) || (config.allowCustomStake && stake >= config.minStake && stake <= config.maxStake));
  if (!allowed) throw badRequest('INVALID_STAKE', 'Choose one of the allowed stake amounts.', { options: config.stakeOptions });
}

/** Takes `side`'s stake from the player's wallet into the match escrow. */
async function stakeSeat(tx: Tx, player: PlayerRef, matchId: string, side: Side, amount: number): Promise<void> {
  const breakdown = await stakeInto(
    tx,
    player,
    damaTarget(matchId),
    `dama-stake:${matchId}:${side}`,
    amount,
    (stake, spendable) => `This match's stake is ${stake} coins, but you have ${spendable}.`,
  );
  await tx.query(`UPDATE v2_dama_matches SET ${side}_stake = $2::jsonb WHERE id = $1`, [matchId, json(breakdown)]);
}

/** Gives every stake in the match back to the buckets it came from and records the refunds as payouts. */
async function refundAll(tx: Tx, row: any, actor: Actor, memo: string): Promise<void> {
  const payouts: Record<Side, number | null> = { light: null, dark: null };
  for (const side of SIDES) {
    const breakdown = breakdownOf(row, side);
    const playerId = playerOfSide(row, side);
    if (!breakdown || !playerId) continue;
    await refundStake(tx, damaTarget(row.id), `dama-refund:${row.id}:${side}`, playerId, breakdown, actor, memo);
    payouts[side] = stakeTotal(breakdown);
  }
  if (payouts.light !== null || payouts.dark !== null) {
    await tx.query('UPDATE v2_dama_matches SET light_payout = $2, dark_payout = $3 WHERE id = $1', [row.id, payouts.light, payouts.dark]);
  }
}

/** Pays out a finished staked match: the winner takes the pot minus the fee; a draw refunds or splits. */
async function settleMatch(tx: Tx, row: any, result: DamaResult): Promise<void> {
  if (!(row.stake > 0)) return;
  const target = damaTarget(row.id);
  const pot = stakeTotal(breakdownOf(row, 'light')) + stakeTotal(breakdownOf(row, 'dark'));
  const held = await getAccountBalance(tx, target.escrow.code);
  if (held !== pot || pot !== row.stake * 2) throw new Error(`Escrow for Dama match ${row.id} holds ${held}, expected ${pot} (${row.stake} x 2)`);

  if (!result.winner && !row.fee_on_draw) {
    await refundAll(tx, row, SYSTEM_ACTOR, 'Dama match drawn - stake refunded');
    return;
  }
  const winners: Side[] = result.winner ? [result.winner] : SIDES;
  const split = splitPot(pot, row.fee_bps, winners.length);
  await settleEscrow(
    tx,
    target,
    `dama-payout:${row.id}`,
    pot,
    winners.map((side) => ({ playerId: playerOfSide(row, side)!, amount: split.prizeEach })),
    split.toVault,
    result.winner ? 'Dama match won' : 'Dama match drawn',
  );
  const paid = (side: Side) => (winners.includes(side) ? split.prizeEach : 0);
  await tx.query('UPDATE v2_dama_matches SET light_payout = $2, dark_payout = $3 WHERE id = $1', [row.id, paid('light'), paid('dark')]);
}

/** Ends a running match with `result` (clocks stop at their true values) and settles the stakes. */
async function finishMatch(tx: Tx, row: any, state: DamaState, result: DamaResult, now: number): Promise<void> {
  const ended = endGame(state, result);
  const clocks = clocksAt(row, now);
  if (result.reason === 'timeout' && result.winner) clocks[other(result.winner)] = 0;
  await tx.query(
    `UPDATE v2_dama_matches
        SET status = 'finished', state = $2::jsonb, moves = $3::jsonb, winner = $4, result_reason = $5,
            clock_light_ms = $6, clock_dark_ms = $7, turn_started_at = NULL, draw_offer_by = NULL, takeback_by = NULL,
            finished_at = now()
      WHERE id = $1`,
    [row.id, json(ended), json(row.moves), result.winner, result.reason, clocks.light, clocks.dark],
  );
  await settleMatch(tx, row, result);
}

/** Closes a match that is open or running without a result; every stake goes back. */
async function cancelWithRefund(tx: Tx, row: any, reason: string, actor: Actor = SYSTEM_ACTOR): Promise<void> {
  await tx.query(
    `UPDATE v2_dama_matches
        SET status = 'cancelled', cancel_reason = $2, turn_started_at = NULL, draw_offer_by = NULL, takeback_by = NULL,
            finished_at = now()
      WHERE id = $1`,
    [row.id, reason],
  );
  await refundAll(tx, row, actor, reason === 'version_switch' ? 'Dama match called off - stake refunded' : 'Dama match closed - stake refunded');
}

/** Pushes after a match closed or changed seats. */
function announce(row: { id: string; visibility?: string; invited_id?: string | null }, opts: { lobby?: boolean } = {}): void {
  events.emit('dama', row.id);
  if (opts.lobby || row.visibility === 'public') events.emit('damaLobby');
  if (row.invited_id) events.emit('damaChallenges', row.invited_id);
}

// --- Creating and joining ---

export async function createMatch(player: PlayerRef, input: unknown): Promise<DamaMatchView> {
  rateLimit(`dama-create:${player.id}`, 12, 60_000, 'You are creating matches too quickly. Please wait a moment.');
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const rules = normalizeRules(raw.rules);
  if (!rules) throw badRequest('INVALID_RULES', 'Choose Egiregna or Tankegna.');
  const timeControl = String(raw.timeControl ?? '') as DamaTimeControl;
  if (!(timeControl in TIME_CONTROLS)) throw badRequest('INVALID_TIME_CONTROL', 'Choose a time control.');
  const color: DamaColorChoice = raw.color === 'light' || raw.color === 'dark' ? raw.color : 'random';
  const opponentId = raw.opponentId ? String(raw.opponentId) : null;
  if (opponentId && (!isUuid(opponentId) || opponentId === player.id)) throw badRequest('INVALID_OPPONENT', 'Choose another player to challenge.');
  const visibility = opponentId || raw.visibility === 'private' ? 'private' : 'public';
  const side: Side = color === 'random' ? (crypto.randomInt(2) === 0 ? 'light' : 'dark') : color;
  const { baseMs, incrementMs } = TIME_CONTROLS[timeControl];
  const options = normalizeDamaOptions(raw.options);
  const stake = raw.stake === undefined || raw.stake === null || raw.stake === '' ? 0 : Number(raw.stake);
  const config = await getConfig();
  if (stake !== 0) assertStakeAllowed(config, stake);

  const created = await withTransaction(async (tx) => {
    await lockPlayers(tx, [player.id]);
    await assertFree(tx, player.id);
    let opponentName: string | null = null;
    if (opponentId) {
      const { rows } = await tx.query('SELECT name, status FROM v2_players WHERE id = $1', [opponentId]);
      if (!rows[0] || rows[0].status !== 'active') throw notFound('That player is not available.', 'PLAYER_NOT_FOUND');
      opponentName = rows[0].name;
      if (!presence.isOnline(opponentId)) throw conflict('OPPONENT_OFFLINE', `${opponentName} is not online right now.`, { name: opponentName });
      if (await currentMatchId(tx, opponentId)) throw conflict('OPPONENT_BUSY', `${opponentName} is already in a Dama match.`, { name: opponentName });
    }
    const state = initialState(rules);
    for (let attempt = 0; attempt < 10; attempt++) {
      const { rows } = await tx.query(
        `INSERT INTO v2_dama_matches
           (code, owner_id, light_id, dark_id, invited_id, visibility, rules, time_control, base_ms, increment_ms,
            status, state, clock_light_ms, clock_dark_ms, expires_at, stake, fee_bps, fee_on_draw, options)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, 'waiting', $11::jsonb, $9, $9, now() + make_interval(mins => $12),
                 $13, $14, $15, $16::jsonb)
         ON CONFLICT (code) DO NOTHING RETURNING id`,
        [
          hubCode(),
          player.id,
          side === 'light' ? player.id : null,
          side === 'dark' ? player.id : null,
          opponentId,
          visibility,
          json(rules),
          timeControl,
          baseMs,
          incrementMs,
          json(state),
          DAMA_WAIT_MINUTES,
          stake,
          stake > 0 ? feeBps(config.houseFeePercent) : 0,
          stake > 0 && config.damaFeeOnDraw,
          json(options),
        ],
      );
      if (rows[0]) {
        if (stake > 0) await stakeSeat(tx, player, rows[0].id, side, stake);
        return { id: rows[0].id as string, opponentName };
      }
    }
    throw new Error('Could not generate a unique match code');
  });

  announce({ id: created.id, visibility, invited_id: opponentId }, { lobby: true });
  if (opponentId) events.emit('notify', opponentId, 'dama_challenge', { player: player.name, mode: rules.mode }, { matchId: created.id });
  return getMatchView(pool(), created.id, player.id);
}

async function resolveMatchId(idOrCode: string): Promise<{ id: string; byCode: boolean }> {
  if (isUuid(idOrCode)) return { id: idOrCode, byCode: false };
  const code = idOrCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
  const { rows } = await pool().query('SELECT id FROM v2_dama_matches WHERE code = $1', [code]);
  if (!rows[0]) throw notFound('No match has that code.', 'MATCH_NOT_FOUND');
  return { id: rows[0].id, byCode: true };
}

/** Takes the open seat (by id for public matches and challenges, by code for any open match). The match starts at once. */
export async function joinMatch(player: PlayerRef, idOrCode: string): Promise<DamaMatchView> {
  rateLimit(`dama-join:${player.id}`, 30, 60_000);
  const { id, byCode } = await resolveMatchId(idOrCode);
  const joined = await withTransaction(async (tx) => {
    const peek = await loadRow(tx, id);
    if (!peek) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
    await lockPlayers(tx, [player.id, peek.owner_id]);
    const row = await loadLocked(tx, id);
    if (row.status !== 'waiting' || new Date(row.expires_at).getTime() <= Date.now()) {
      throw conflict('MATCH_NOT_OPEN', 'This match has already started or closed.');
    }
    if (row.owner_id === player.id) throw conflict('OWN_MATCH', 'This is your own match. Share its code with a friend.');
    if (row.visibility === 'private' && !byCode && row.invited_id !== player.id) {
      throw forbidden('This match is private. Ask its creator for the code.', 'MATCH_PRIVATE');
    }
    await assertFree(tx, player.id);
    if (row.stake > 0) {
      assertCoinGamesOpen(await getConfig());
      await stakeSeat(tx, player, id, row.light_id ? 'dark' : 'light', row.stake);
    }
    await tx.query(
      `UPDATE v2_dama_matches
          SET light_id = COALESCE(light_id, $2), dark_id = COALESCE(dark_id, $2), status = 'active',
              started_at = now(), turn_started_at = now()
        WHERE id = $1`,
      [id, player.id],
    );
    return row;
  });

  scheduleFlag(id, Date.now() + joined.base_ms);
  announce(joined, { lobby: true });
  events.emit('notify', joined.owner_id, 'dama_joined', { player: player.name }, { matchId: id });
  return getMatchView(pool(), id, player.id);
}

/** The creator withdraws an open match. */
export async function cancelMatch(player: PlayerRef, matchId: string): Promise<void> {
  const row = await withTransaction(async (tx) => {
    const row = await loadLocked(tx, matchId);
    if (row.owner_id !== player.id) throw forbidden('Only the player who opened this match can cancel it.', 'NOT_MATCH_OWNER');
    if (row.status !== 'waiting') throw conflict('MATCH_NOT_OPEN', 'This match has already started or closed.');
    await cancelWithRefund(tx, row, 'cancelled_by_owner', playerActor(player));
    return row;
  });
  announce(row, { lobby: true });
}

/** The challenged player says no; the challenge is withdrawn. */
export async function declineChallenge(player: PlayerRef, matchId: string): Promise<void> {
  const row = await withTransaction(async (tx) => {
    const row = await loadLocked(tx, matchId);
    if (row.invited_id !== player.id) throw forbidden('This challenge was not sent to you.', 'NOT_INVITED');
    if (row.status !== 'waiting') throw conflict('MATCH_NOT_OPEN', 'This match has already started or closed.');
    await cancelWithRefund(tx, row, 'declined');
    return row;
  });
  announce(row, { lobby: true });
  events.emit('notify', row.owner_id, 'dama_declined', { player: player.name }, { matchId });
}

// --- Playing ---

interface PlayResult {
  finished: boolean;
  timedOut?: boolean;
  nextFlagAt?: number;
}

/** Plays a move or a huff. `ply` (the move number the client saw) guards against stale double submits. */
export async function playAction(player: PlayerRef, matchId: string, body: unknown): Promise<DamaMatchView> {
  rateLimit(`dama-move:${player.id}`, 180, 60_000);
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, any>;
  const action = parseAction(raw.action);
  const expectedPly = raw.ply === undefined ? null : Number(raw.ply);

  const outcome = await withTransaction<PlayResult>(async (tx) => {
    const row = await loadLocked(tx, matchId);
    const side = sideOfPlayer(row, player.id);
    if (!side) throw forbidden('You are not playing in this match.', 'NOT_IN_MATCH');
    if (row.status !== 'active') throw conflict('MATCH_NOT_ACTIVE', 'This match is not in progress.');
    const state = row.state as DamaState;
    if (state.turn !== side) throw conflict('NOT_YOUR_TURN', "It is your opponent's turn.");
    if (expectedPly !== null && expectedPly !== state.ply) throw conflict('STALE_MOVE', 'The board changed before your move arrived. Try again.');

    const now = Date.now();
    const left = clocksAt(row, now)[side];
    if (left <= 0) {
      await finishMatch(tx, row, state, { winner: other(side), reason: 'timeout' }, now);
      return { finished: true, timedOut: true };
    }

    let applied: ReturnType<typeof applyAction>;
    try {
      applied = applyAction(state, action);
    } catch (err) {
      if (err instanceof DamaRuleError) throw conflict(err.code, err.message);
      throw err;
    }
    row.moves = [...row.moves, applied.record];

    if (applied.state.result) {
      await finishMatch(tx, row, applied.state, applied.state.result, now);
      return { finished: true };
    }
    if (action.kind === 'huff') {
      // Same player keeps the turn; their clock keeps running.
      await tx.query(`UPDATE v2_dama_matches SET state = $2::jsonb, moves = $3::jsonb, takeback_by = NULL WHERE id = $1`, [
        matchId,
        json(applied.state),
        json(row.moves),
      ]);
      return { finished: false };
    }
    const nextSide = other(side);
    const clockColumn = side === 'light' ? 'clock_light_ms' : 'clock_dark_ms';
    // An offer made by the opponent lapses when this player moves instead of answering.
    const clearOffer = row.draw_offer_by && row.draw_offer_by !== side;
    await tx.query(
      `UPDATE v2_dama_matches
          SET state = $2::jsonb, moves = $3::jsonb, ${clockColumn} = $4, turn_started_at = to_timestamp($5 / 1000.0),
              takeback_by = NULL ${clearOffer ? ', draw_offer_by = NULL' : ''}
        WHERE id = $1`,
      [matchId, json(applied.state), json(row.moves), left + row.increment_ms, now],
    );
    const nextClock = nextSide === 'light' ? row.clock_light_ms : row.clock_dark_ms;
    return { finished: false, nextFlagAt: now + nextClock };
  });

  afterPlay(matchId, outcome);
  if (outcome.timedOut) throw conflict('TIME_UP', 'Your time ran out.');
  return getMatchView(pool(), matchId, player.id);
}

function afterPlay(matchId: string, outcome: PlayResult): void {
  if (outcome.finished) {
    clearFlag(matchId);
    events.emit('lobby'); // online statuses change
  } else if (outcome.nextFlagAt) {
    scheduleFlag(matchId, outcome.nextFlagAt);
  }
  events.emit('dama', matchId);
}

/** Runs `fn` on a running match the player sits in; `fn` returns a result to end it, or null. */
async function onRunningMatch(
  player: PlayerRef,
  matchId: string,
  fn: (tx: Tx, row: any, side: Side) => Promise<DamaResult | { nextFlagAt: number } | null>,
): Promise<DamaMatchView> {
  const outcome = await withTransaction<PlayResult>(async (tx) => {
    const row = await loadLocked(tx, matchId);
    const side = sideOfPlayer(row, player.id);
    if (!side) throw forbidden('You are not playing in this match.', 'NOT_IN_MATCH');
    if (row.status !== 'active') throw conflict('MATCH_NOT_ACTIVE', 'This match is not in progress.');
    const result = await fn(tx, row, side);
    if (!result) return { finished: false };
    if ('nextFlagAt' in result) return { finished: false, nextFlagAt: result.nextFlagAt };
    await finishMatch(tx, row, row.state, result, Date.now());
    return { finished: true };
  });
  afterPlay(matchId, outcome);
  return getMatchView(pool(), matchId, player.id);
}

export const resign = (player: PlayerRef, matchId: string) =>
  onRunningMatch(player, matchId, async (_tx, _row, side) => ({ winner: other(side), reason: 'resign' }));

/** Offer, accept or decline a draw. Offering when the opponent already offered accepts it. */
export const answerDraw = (player: PlayerRef, matchId: string, choice: unknown) =>
  onRunningMatch(player, matchId, async (tx, row, side) => {
    const ply = (row.state as DamaState).ply;
    const offerFromOpponent = row.draw_offer_by === other(side);
    if (choice === 'offer') {
      if (offerFromOpponent) return { winner: null, reason: 'agreement' };
      if (row.draw_offer_by === side) throw conflict('DRAW_PENDING', 'Your draw offer is waiting for an answer.');
      const lastOffer = side === 'light' ? row.light_offer_ply : row.dark_offer_ply;
      if (lastOffer === ply) throw conflict('DRAW_LIMIT', 'You already offered a draw this move.');
      await tx.query(`UPDATE v2_dama_matches SET draw_offer_by = $2, ${side}_offer_ply = $3 WHERE id = $1`, [matchId, side, ply]);
      return null;
    }
    if (choice !== 'accept' && choice !== 'decline') throw badRequest('INVALID_CHOICE', 'Offer, accept or decline.');
    if (!offerFromOpponent) throw conflict('NO_DRAW_OFFER', 'There is no draw offer to answer.');
    if (choice === 'accept') return { winner: null, reason: 'agreement' };
    await tx.query('UPDATE v2_dama_matches SET draw_offer_by = NULL WHERE id = $1', [matchId]);
    return null;
  });

/** Claim the win when the opponent has been disconnected for DAMA_ABANDON_MS. */
export const claimAbandoned = (player: PlayerRef, matchId: string) =>
  onRunningMatch(player, matchId, async (_tx, row, side) => {
    const opponentId = playerOfSide(row, other(side))!;
    const away = presence.awaySince(opponentId);
    if (away === null || Date.now() - away < DAMA_ABANDON_MS) {
      throw conflict('OPPONENT_CONNECTED', 'Your opponent is connected, or only just left. Wait a moment.');
    }
    return { winner: side, reason: 'abandoned' };
  });

/**
 * Take-backs (only when the match allows them). A player may ask to take back their
 * last move until the opponent replies; if the opponent accepts, that move (and a
 * huff made in the same turn) is undone, the opponent's clock is charged for the
 * time they spent, and the requester's clock loses the increment the move earned.
 * The opponent moving instead of answering declines the request.
 */
export const answerTakeBack = (player: PlayerRef, matchId: string, choice: unknown) => {
  rateLimit(`dama-takeback:${player.id}`, 40, 60_000);
  return onRunningMatch(player, matchId, async (tx, row, side) => {
    if (!normalizeDamaOptions(row.options).takeBack) throw forbidden('Take-backs are turned off in this match.', 'TAKEBACK_OFF');
    const state = row.state as DamaState;
    const moves = row.moves as DamaMoveRecord[];
    if (choice === 'ask') {
      if (row.takeback_by === side) throw conflict('TAKEBACK_PENDING', 'Your take-back request is waiting for an answer.');
      const last = moves[moves.length - 1];
      if (!last || last.side !== side || state.turn === side) {
        throw conflict('NOTHING_TO_TAKE_BACK', 'You can take back your last move until your opponent replies.');
      }
      if (row.takeback_ply === state.ply) throw conflict('TAKEBACK_LIMIT', 'Your opponent already said no to taking back this move.');
      await tx.query('UPDATE v2_dama_matches SET takeback_by = $2, takeback_ply = $3 WHERE id = $1', [matchId, side, state.ply]);
      return null;
    }
    if (choice === 'cancel') {
      if (row.takeback_by !== side) throw conflict('NO_TAKEBACK', 'There is no take-back request to answer.');
      await tx.query('UPDATE v2_dama_matches SET takeback_by = NULL WHERE id = $1', [matchId]);
      return null;
    }
    if (choice !== 'accept' && choice !== 'decline') throw badRequest('INVALID_CHOICE', 'Ask, accept, decline or cancel.');
    if (row.takeback_by !== other(side)) throw conflict('NO_TAKEBACK', 'There is no take-back request to answer.');
    if (choice === 'decline') {
      await tx.query('UPDATE v2_dama_matches SET takeback_by = NULL WHERE id = $1', [matchId]);
      return null;
    }

    const requester = other(side);
    let cut = moves.length;
    while (cut > 0 && moves[cut - 1].side === requester) cut--;
    const kept = moves.slice(0, cut);
    const undoneMoves = moves.slice(cut).filter((m) => m.kind === 'move').length;
    const rebuilt = replay(row.rules, kept.map(recordToAction));
    if (rebuilt.turn !== requester || rebuilt.result) throw new Error(`Take-back in Dama match ${matchId} did not return the turn`);

    const now = Date.now();
    const clocks = clocksAt(row, now);
    clocks[requester] = Math.max(1_000, clocks[requester] - row.increment_ms * undoneMoves);
    await tx.query(
      `UPDATE v2_dama_matches
          SET state = $2::jsonb, moves = $3::jsonb, clock_light_ms = $4, clock_dark_ms = $5,
              turn_started_at = to_timestamp($6 / 1000.0), takeback_by = NULL, takeback_ply = -1, draw_offer_by = NULL,
              takebacks = takebacks + 1
        WHERE id = $1`,
      [matchId, json(rebuilt), json(kept), clocks.light, clocks.dark, now],
    );
    return { nextFlagAt: now + clocks[requester] };
  });
};

/** Asks for a rematch; when both players asked, a new match starts with the colours swapped. */
export async function requestRematch(player: PlayerRef, matchId: string): Promise<DamaMatchView> {
  rateLimit(`dama-rematch:${player.id}`, 20, 60_000);
  const peek = await loadRow(pool(), matchId);
  if (!peek) throw notFound('Match not found.', 'MATCH_NOT_FOUND');
  const created = await withTransaction(async (tx) => {
    await lockPlayers(tx, [peek.light_id, peek.dark_id]);
    const row = await loadLocked(tx, matchId);
    const side = sideOfPlayer(row, player.id);
    if (!side) throw forbidden('You are not playing in this match.', 'NOT_IN_MATCH');
    if (row.status !== 'finished') throw conflict('MATCH_NOT_FINISHED', 'A rematch is possible once the game is over.');
    if (row.rematch_id) return { id: row.rematch_id as string, fresh: false };
    const stake = num(row.stake);
    const config = stake > 0 ? await getConfig() : null;
    if (config) {
      assertStakeAllowed(config, stake);
      const balances = await getPlayerBalances(tx, player.id);
      const spendable = balances.bonus + balances.purchased + balances.winnings;
      if (spendable < stake) throw new InsufficientFundsError(`A rematch needs ${stake} coins, but you have ${spendable}.`);
    }
    const wants = { light: row.rematch_light, dark: row.rematch_dark, [side]: true };
    if (!(wants.light && wants.dark)) {
      await tx.query(`UPDATE v2_dama_matches SET rematch_${side} = true WHERE id = $1`, [matchId]);
      return null;
    }
    const opponentId = playerOfSide(row, other(side))!;
    await assertFree(tx, player.id);
    await assertFree(tx, opponentId, false);
    const state = initialState(row.rules);
    for (let attempt = 0; attempt < 10; attempt++) {
      const { rows } = await tx.query(
        `INSERT INTO v2_dama_matches
           (code, owner_id, light_id, dark_id, visibility, rules, time_control, base_ms, increment_ms,
            status, state, clock_light_ms, clock_dark_ms, expires_at, started_at, turn_started_at,
            stake, fee_bps, fee_on_draw, options)
         VALUES ($1, $2, $3, $4, 'private', $5::jsonb, $6, $7, $8, 'active', $9::jsonb, $7, $7, now(), now(), now(),
                 $10, $11, $12, $13::jsonb)
         ON CONFLICT (code) DO NOTHING RETURNING id`,
        [
          hubCode(),
          player.id,
          row.dark_id,
          row.light_id,
          json(row.rules),
          row.time_control,
          row.base_ms,
          row.increment_ms,
          json(state),
          stake,
          config ? feeBps(config.houseFeePercent) : 0,
          !!config?.damaFeeOnDraw,
          json(normalizeDamaOptions(row.options)),
        ],
      );
      if (rows[0]) {
        const nextId = rows[0].id as string;
        if (config) {
          // Colours swap: the old dark player is light now.
          const { rows: names } = await tx.query('SELECT id, name FROM v2_players WHERE id = ANY($1::uuid[])', [[row.light_id, row.dark_id]]);
          const nameOf = (id: string) => names.find((n) => n.id === id)?.name ?? '';
          const seats: [Side, string][] = [
            ['light', row.dark_id],
            ['dark', row.light_id],
          ];
          for (const [seatSide, seatPlayer] of seats) {
            try {
              await stakeSeat(tx, { id: seatPlayer, name: nameOf(seatPlayer) }, nextId, seatSide, stake);
            } catch (err) {
              if (err instanceof InsufficientFundsError && seatPlayer !== player.id) {
                throw new AppError(409, 'OPPONENT_INSUFFICIENT_FUNDS', 'Your opponent does not have enough coins for a rematch.');
              }
              throw err;
            }
          }
        }
        await tx.query(`UPDATE v2_dama_matches SET rematch_${side} = true, rematch_id = $2 WHERE id = $1`, [matchId, nextId]);
        return { id: nextId, fresh: true, baseMs: row.base_ms as number };
      }
    }
    throw new Error('Could not generate a unique match code');
  });

  events.emit('dama', matchId);
  if (!created) return getMatchView(pool(), matchId, player.id);
  if (created.fresh) {
    scheduleFlag(created.id, Date.now() + (created.baseMs ?? 0));
    events.emit('dama', created.id);
    events.emit('lobby');
  }
  return getMatchView(pool(), created.id, player.id);
}

// --- Clocks ---

const flags = new Map<string, NodeJS.Timeout>();
let sweeper: NodeJS.Timeout | null = null;
let started = false;

function scheduleFlag(matchId: string, at: number): void {
  if (!started) return; // no timers in tests that never start the engine; flagNowForTests covers them
  clearFlag(matchId);
  const delay = Math.min(Math.max(0, at - Date.now()) + 50, 2 ** 31 - 1);
  flags.set(
    matchId,
    setTimeout(() => {
      flags.delete(matchId);
      checkFlag(matchId).catch((err) => console.error(`[v2] Dama clock check failed for ${matchId}:`, err.message));
    }, delay),
  );
}

function clearFlag(matchId: string): void {
  clearTimeout(flags.get(matchId));
  flags.delete(matchId);
}

/** Ends the match on time if the side to move has run out; otherwise re-arms the timer. */
async function checkFlag(matchId: string): Promise<void> {
  const result = await withTransaction(async (tx) => {
    const row = await loadRow(tx, matchId, true);
    if (!row || row.status !== 'active') return { done: false as const };
    const now = Date.now();
    const turn = (row.state as DamaState).turn;
    const left = clocksAt(row, now)[turn];
    if (left > 0) return { done: false as const, retryAt: now + left };
    await finishMatch(tx, row, row.state, { winner: other(turn), reason: 'timeout' }, now);
    return { done: true as const };
  });
  if (result.done) afterPlay(matchId, { finished: true });
  else if ('retryAt' in result && result.retryAt) scheduleFlag(matchId, result.retryAt);
}

/** Test hook: check the clock now instead of waiting for the timer. */
export const flagNowForTests = (matchId: string) => checkFlag(matchId);

/** Cancels open matches nobody joined in time. */
export async function sweepDama(): Promise<void> {
  const { rows } = await pool().query("SELECT id FROM v2_dama_matches WHERE status = 'waiting' AND expires_at < now() LIMIT 50");
  for (const { id } of rows) {
    const row = await withTransaction(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row || row.status !== 'waiting') return null;
      await cancelWithRefund(tx, row, 'timeout');
      return row;
    }).catch((err) => {
      console.error(`[v2] Could not close expired Dama match ${id}:`, err.message);
      return null;
    });
    if (row) announce(row, { lobby: true });
  }
}

/** Re-arms the clocks of running matches (also after a restart) and starts the sweeper. */
export async function startDama(): Promise<void> {
  if (started) return;
  started = true;
  const { rows } = await pool().query("SELECT * FROM v2_dama_matches WHERE status = 'active'");
  const now = Date.now();
  for (const row of rows) {
    const turn = (row.state as DamaState).turn;
    scheduleFlag(row.id, now + clocksAt(row, now)[turn]);
  }
  sweeper = setInterval(() => {
    sweepDama().catch((err) => console.error('[v2] Dama sweep failed:', err.message));
  }, 15_000);
  sweeper.unref();
}

export function stopDama(): void {
  for (const id of [...flags.keys()]) clearFlag(id);
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
  started = false;
}

// --- Admin side effects ---

export async function countLiveMatches(): Promise<number> {
  const { rows } = await pool().query("SELECT count(*)::int AS n FROM v2_dama_matches WHERE status IN ('waiting', 'active')");
  return rows[0].n;
}

/** Calls off every open or running match and refunds all stakes (e.g. when the app switches back to v1). */
export async function closeAllLiveMatches(reason: string): Promise<number> {
  const { rows } = await pool().query("SELECT id FROM v2_dama_matches WHERE status IN ('waiting', 'active')");
  let closed = 0;
  for (const { id } of rows) {
    const row = await withTransaction(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row || (row.status !== 'waiting' && row.status !== 'active')) return null;
      await cancelWithRefund(tx, row, reason);
      return row;
    }).catch((err) => {
      console.error(`[v2] Could not close Dama match ${id}:`, err.message);
      return null;
    });
    if (!row) continue;
    closed++;
    clearFlag(id);
    announce(row);
  }
  if (closed) events.emit('damaLobby');
  return closed;
}

/** A suspended player leaves Dama: open matches close, a running one is lost. */
export async function removeSuspendedPlayer(playerId: string): Promise<void> {
  const matchId = await currentMatchId(pool(), playerId);
  const challenged = await pool().query("SELECT id FROM v2_dama_matches WHERE status = 'waiting' AND invited_id = $1", [playerId]);
  const ids = [...(matchId ? [matchId] : []), ...challenged.rows.map((r) => r.id as string)];
  for (const id of ids) {
    const changed = await withTransaction(async (tx) => {
      const row = await loadRow(tx, id, true);
      if (!row) return null;
      if (row.status === 'waiting') {
        await cancelWithRefund(tx, row, row.invited_id === playerId ? 'declined' : 'owner_suspended');
      } else if (row.status === 'active') {
        const side = sideOfPlayer(row, playerId);
        if (!side) return null;
        await finishMatch(tx, row, row.state, { winner: other(side), reason: 'abandoned' }, Date.now());
      } else {
        return null;
      }
      return row;
    });
    if (changed) {
      clearFlag(id);
      announce(changed, { lobby: true });
    }
  }
  if (ids.length) events.emit('lobby');
}
