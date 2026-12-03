// Game hubs: creating, joining (directly, by request or by invite), leaving,
// kicking, starting and cancelling. Every seat holds its stake in the hub's
// escrow account from the moment it is taken until the game is settled or the
// seat is refunded.
import type { BingoCard } from '../../types';
import { CALL_SPEEDS, type CallSpeed, feeBps, splitPot } from '../../v2/shared/config';
import type {
  AdminHubRow,
  CardChoice,
  CreateHubInput,
  GameHistoryItem,
  HubDetail,
  HubJoinRequest,
  HubStatus,
  HubSummary,
  Paged,
} from '../../v2/shared/types';
import { iso, num, pool, withTransaction, type Db, type Tx } from './db';
import { AppError, badRequest, conflict, forbidden, notFound, PG } from './errors';
import { getConfig } from './config';
import { cardKey, hubCode, newSeed, randomCard, seedHash } from './fairness';
import { refundEntry, stakeIntoEscrow, type StakeBreakdown } from './wallet';
import { type Actor, SYSTEM_ACTOR } from './ledger';
import { events } from './events';
import { nextCalls, presence, sequenceFor } from './state';
import { audit, type StaffActor } from './audit';
import { rateLimit } from './rateLimit';
import { assertCustomCardsAllowed, parseCardChoice, prepareChoiceForRequest, resolveCardChoice } from './cards';

export const MAX_CARD_SHUFFLES = 5;
const INVITE_TTL_MINUTES = 10;

interface PlayerRef {
  id: string;
  name: string;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// --- Mapping ---

const SUMMARY_SQL = `
  SELECT h.*, o.name AS owner_name,
         (SELECT count(*)::int FROM v2_hub_entries e WHERE e.hub_id = h.id AND e.status IN ('active', 'completed')) AS player_count
    FROM v2_hubs h JOIN v2_players o ON o.id = h.owner_id`;

function mapSummary(row: any): HubSummary {
  const playerCount = row.player_count ?? 0;
  const stake = num(row.stake);
  const pot = row.status === 'finished' ? num(row.pot) : stake * playerCount;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    stake,
    pattern: row.pattern,
    visibility: row.visibility,
    status: row.status,
    speed: row.speed,
    playerCount,
    minPlayers: row.min_players,
    maxPlayers: row.max_players,
    feePercent: row.fee_bps / 100,
    prizePreview: splitPot(pot, row.fee_bps, 1).prizeEach,
    createdAt: iso(row.created_at)!,
    expiresAt: row.status === 'waiting' ? iso(row.expires_at) : null,
  };
}

const mapRequestRow = (row: any): HubJoinRequest => ({
  id: row.id,
  hubId: row.hub_id,
  hubName: row.hub_name,
  hubCode: row.hub_code,
  stake: num(row.stake),
  playerId: row.player_id,
  playerName: row.player_name,
  kind: row.kind,
  status: row.status,
  invitedByName: row.kind === 'invite' ? (row.created_by_name ?? null) : null,
  createdAt: iso(row.created_at)!,
});

const REQUEST_SQL = `
  SELECT i.*, h.name AS hub_name, h.code AS hub_code, h.stake, p.name AS player_name, c.name AS created_by_name
    FROM v2_hub_invites i JOIN v2_hubs h ON h.id = i.hub_id JOIN v2_players p ON p.id = i.player_id
    LEFT JOIN v2_players c ON c.id = i.created_by`;

// --- Reading ---

export async function listLobbyHubs(filter: { stake?: unknown } = {}): Promise<HubSummary[]> {
  const params: unknown[] = [];
  let stakeFilter = '';
  if (filter.stake !== undefined && filter.stake !== '' && filter.stake !== 'all') {
    const stake = Number(filter.stake);
    if (!Number.isSafeInteger(stake) || stake <= 0) throw badRequest('INVALID_FILTER', 'Invalid stake filter.');
    params.push(stake);
    stakeFilter = `AND h.stake = $${params.length}`;
  }
  const { rows } = await pool().query(
    `${SUMMARY_SQL} WHERE h.status IN ('waiting', 'running') ${stakeFilter}
      ORDER BY (h.status = 'waiting') DESC, h.stake ASC, h.created_at ASC LIMIT 300`,
    params,
  );
  return rows.map(mapSummary);
}

async function loadHub(db: Db, hubId: string, lock = false) {
  if (!isUuid(hubId)) return null;
  const { rows } = await db.query(`SELECT * FROM v2_hubs WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [hubId]);
  return rows[0] ?? null;
}

async function resolveHubId(db: Db, idOrCode: string): Promise<string> {
  if (isUuid(idOrCode)) return idOrCode;
  const code = idOrCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
  const { rows } = await db.query('SELECT id FROM v2_hubs WHERE code = $1', [code]);
  if (!rows[0]) throw notFound('No hub has that code.', 'HUB_NOT_FOUND');
  return rows[0].id;
}

/** Full hub state for one viewer (their card, owner-only requests, revealed seed once over). */
export async function getHubDetail(db: Db, hubId: string, viewerId: string | null): Promise<HubDetail> {
  if (!isUuid(hubId)) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
  const { rows } = await db.query(`${SUMMARY_SQL} WHERE h.id = $1`, [hubId]);
  const hub = rows[0];
  if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
  const summary = mapSummary(hub);

  const { rows: entries } = await db.query(
    `SELECT e.*, p.name FROM v2_hub_entries e JOIN v2_players p ON p.id = e.player_id
      WHERE e.hub_id = $1 ORDER BY e.joined_at`,
    [hubId],
  );
  const seated = entries.filter((e) => e.status === 'active' || e.status === 'completed');
  const shown = hub.status === 'cancelled' ? entries.filter((e) => e.status === 'refunded') : seated;
  const sequence = hub.calls_made > 0 ? await sequenceFor(hub.id, hub.seed) : [];
  const over = hub.status === 'finished' || hub.status === 'cancelled';
  const mine = viewerId ? [...entries].reverse().find((e) => e.player_id === viewerId) : undefined;

  let pendingRequests: HubJoinRequest[] = [];
  if (viewerId && viewerId === hub.owner_id && hub.status === 'waiting') {
    const { rows: requests } = await db.query(`${REQUEST_SQL} WHERE i.hub_id = $1 AND i.status = 'pending' ORDER BY i.created_at`, [hubId]);
    pendingRequests = requests.map(mapRequestRow);
  }

  return {
    ...summary,
    playerCount: hub.status === 'cancelled' ? shown.length : summary.playerCount,
    players: shown.map((e) => ({
      id: e.player_id,
      name: e.name,
      online: presence.isOnline(e.player_id),
      isOwner: e.player_id === hub.owner_id,
      joinedAt: iso(e.joined_at)!,
    })),
    called: sequence.slice(0, hub.calls_made),
    startsAt: iso(hub.starts_at),
    nextCallAt: hub.status === 'running' ? (nextCalls.get(hub.id)?.toISOString() ?? iso(hub.starts_at)) : null,
    callIntervalMs: hub.call_interval_ms,
    seedHash: hub.seed_hash,
    seed: over ? hub.seed : null,
    pot: hub.status === 'finished' ? num(hub.pot) : summary.stake * seated.length,
    fee: num(hub.fee),
    prizeEach: num(hub.prize_each),
    winningNumber: hub.winning_number,
    winners: seated
      .filter((e) => e.is_winner)
      .map((e) => ({ playerId: e.player_id, name: e.name, payout: num(e.payout), card: e.card, winningCells: e.winning_cells ?? [] })),
    cancelReason: hub.cancel_reason,
    startedAt: iso(hub.started_at),
    finishedAt: iso(hub.finished_at),
    me: mine
      ? {
          entryId: mine.id,
          card: mine.card,
          shufflesLeft: Math.max(0, MAX_CARD_SHUFFLES - mine.card_shuffles),
          cardSource: mine.card_source,
          savedCardId: mine.saved_card_id,
          isWinner: mine.is_winner,
          payout: num(mine.payout),
          status: mine.status,
        }
      : null,
    pendingRequests,
  };
}

/** The hub a player is seated in right now (waiting or running), if any. */
export async function currentHubId(db: Db, playerId: string): Promise<string | null> {
  const { rows } = await db.query("SELECT hub_id FROM v2_hub_entries WHERE player_id = $1 AND status = 'active'", [playerId]);
  return rows[0]?.hub_id ?? null;
}

/** Pending invites to this player and requests to hubs they own. */
export async function listInvitesFor(db: Db, playerId: string): Promise<HubJoinRequest[]> {
  const { rows } = await db.query(
    `${REQUEST_SQL}
      WHERE i.status = 'pending' AND h.status = 'waiting'
        AND ((i.kind = 'invite' AND i.player_id = $1) OR (i.kind = 'request' AND h.owner_id = $1) OR (i.kind = 'request' AND i.player_id = $1))
      ORDER BY i.created_at DESC LIMIT 50`,
    [playerId],
  );
  return rows.map(mapRequestRow);
}

export async function listHistory(playerId: string, cursor: unknown): Promise<Paged<GameHistoryItem>> {
  const params: unknown[] = [playerId];
  let cursorSql = '';
  if (cursor) {
    const date = new Date(String(cursor));
    if (Number.isNaN(date.getTime())) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(date);
    cursorSql = `AND e.joined_at < $2`;
  }
  const { rows } = await pool().query(
    `SELECT e.joined_at, e.is_winner, e.payout, e.status AS entry_status, h.id, h.name, h.code, h.stake, h.pattern, h.status,
            h.finished_at, h.created_at,
            (SELECT count(*)::int FROM v2_hub_entries x WHERE x.hub_id = h.id AND x.status IN ('active', 'completed', 'refunded')) AS player_count
       FROM v2_hub_entries e JOIN v2_hubs h ON h.id = e.hub_id
      WHERE e.player_id = $1 ${cursorSql}
      ORDER BY e.joined_at DESC LIMIT 31`,
    params,
  );
  const items = rows.slice(0, 30).map(mapHistory);
  return { items, nextCursor: rows.length > 30 ? iso(rows[29].joined_at) : null };
}

const mapHistory = (row: any): GameHistoryItem => ({
  hubId: row.id,
  hubName: row.name,
  code: row.code,
  stake: num(row.stake),
  pattern: row.pattern,
  status: row.status,
  playerCount: row.player_count,
  isWinner: row.is_winner,
  payout: num(row.payout),
  entryStatus: row.entry_status,
  finishedAt: iso(row.finished_at),
  createdAt: iso(row.created_at)!,
});

export async function listHistoryForAdmin(playerId: string, limit = 20): Promise<GameHistoryItem[]> {
  const { rows } = await pool().query(
    `SELECT e.joined_at, e.is_winner, e.payout, e.status AS entry_status, h.id, h.name, h.code, h.stake, h.pattern, h.status,
            h.finished_at, h.created_at,
            (SELECT count(*)::int FROM v2_hub_entries x WHERE x.hub_id = h.id AND x.status IN ('active', 'completed', 'refunded')) AS player_count
       FROM v2_hub_entries e JOIN v2_hubs h ON h.id = e.hub_id
      WHERE e.player_id = $1 ORDER BY e.joined_at DESC LIMIT $2`,
    [playerId, limit],
  );
  return rows.map(mapHistory);
}

export async function listHubsForAdmin(filter: { status?: unknown; cursor?: unknown }): Promise<Paged<AdminHubRow>> {
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (filter.status && filter.status !== 'all') {
    const status = String(filter.status);
    if (status === 'live') conditions.push("h.status IN ('waiting', 'running')");
    else if (['waiting', 'running', 'finished', 'cancelled'].includes(status)) {
      params.push(status);
      conditions.push(`h.status = $${params.length}`);
    } else throw badRequest('INVALID_FILTER', 'Invalid status.');
  }
  if (filter.cursor) {
    const date = new Date(String(filter.cursor));
    if (Number.isNaN(date.getTime())) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(date);
    conditions.push(`h.created_at < $${params.length}`);
  }
  const { rows } = await pool().query(
    `${SUMMARY_SQL} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY h.created_at DESC LIMIT 51`,
    params,
  );
  const page = rows.slice(0, 50);
  const ids = page.map((r) => r.id);
  const { rows: winnerRows } = ids.length
    ? await pool().query(
        `SELECT e.hub_id, e.player_id, p.name, e.payout FROM v2_hub_entries e JOIN v2_players p ON p.id = e.player_id
          WHERE e.hub_id = ANY($1) AND e.is_winner`,
        [ids],
      )
    : { rows: [] as any[] };
  const items = page.map((row): AdminHubRow => ({
    ...mapSummary(row),
    pot: row.status === 'finished' ? num(row.pot) : num(row.stake) * row.player_count,
    fee: num(row.fee),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    cancelReason: row.cancel_reason,
    winners: winnerRows.filter((w) => w.hub_id === row.id).map((w) => ({ playerId: w.player_id, name: w.name, payout: num(w.payout) })),
  }));
  return { items, nextCursor: rows.length > 50 ? items[items.length - 1].createdAt : null };
}

// --- Seating ---

/** Card keys held by live seats in a hub (optionally ignoring one seat, e.g. the one changing its card). */
async function takenCardKeys(tx: Tx, hubId: string, exceptEntryId: string | null = null): Promise<Set<string>> {
  const { rows } = await tx.query(
    "SELECT card_key FROM v2_hub_entries WHERE hub_id = $1 AND status = 'active' AND ($2::uuid IS NULL OR id <> $2::uuid)",
    [hubId, exceptEntryId],
  );
  return new Set(rows.map((r) => r.card_key as string));
}

/** A fresh system card that nobody in the hub holds. */
function uniqueRandomCard(taken: Set<string>): { card: BingoCard; key: string } {
  for (;;) {
    const card = randomCard();
    const key = cardKey(card);
    if (!taken.has(key)) return { card, key };
  }
}

async function activeCount(tx: Tx, hubId: string): Promise<number> {
  const { rows } = await tx.query("SELECT count(*)::int AS n FROM v2_hub_entries WHERE hub_id = $1 AND status = 'active'", [hubId]);
  return rows[0].n;
}

async function assertNotSeatedElsewhere(tx: Tx, playerId: string): Promise<void> {
  const hubId = await currentHubId(tx, playerId);
  if (hubId) throw conflict('ALREADY_IN_HUB', 'You are already in a game hub. Leave it first.', { hubId });
}

async function assertActivePlayer(tx: Tx, playerId: string): Promise<void> {
  const { rows } = await tx.query('SELECT status FROM v2_players WHERE id = $1', [playerId]);
  if (rows[0]?.status !== 'active') throw forbidden('This account is suspended.', 'ACCOUNT_SUSPENDED');
}

/**
 * Seats a player in a locked, waiting hub with the card they chose (system,
 * saved or one-off custom; unique in the hub) and escrows the stake.
 */
async function seatPlayer(
  tx: Tx,
  hub: any,
  player: PlayerRef,
  choice: CardChoice = { source: 'random' },
  options: { fallbackToRandom?: boolean } = {},
): Promise<{ startNow: boolean }> {
  if (hub.status !== 'waiting') throw conflict('HUB_NOT_OPEN', 'This game has already started or closed.');
  await assertActivePlayer(tx, player.id);
  await assertNotSeatedElsewhere(tx, player.id);
  const count = await activeCount(tx, hub.id);
  if (count >= hub.max_players) throw conflict('HUB_FULL', 'This hub is full.');

  const taken = await takenCardKeys(tx, hub.id);
  const chosen = await resolveCardChoice(tx, player, choice, taken, () => uniqueRandomCard(taken), options);
  let entryId: string;
  try {
    const { rows } = await tx.query(
      `INSERT INTO v2_hub_entries (hub_id, player_id, card, card_key, status, card_source, saved_card_id)
       VALUES ($1, $2, $3::jsonb, $4, 'active', $5, $6) RETURNING id`,
      [hub.id, player.id, JSON.stringify(chosen.card), chosen.key, chosen.source, chosen.savedCardId],
    );
    entryId = rows[0].id;
  } catch (err: any) {
    if (err?.code === PG.uniqueViolation) throw conflict('ALREADY_IN_HUB', 'You are already in a game hub.');
    throw err;
  }
  const breakdown = await stakeIntoEscrow(tx, player, hub.id, entryId, num(hub.stake));
  await tx.query(
    'UPDATE v2_hub_entries SET stake_bonus = $2, stake_purchased = $3, stake_winnings = $4 WHERE id = $1',
    [entryId, breakdown.bonus, breakdown.purchased, breakdown.winnings],
  );
  // Anything pending between this player and this hub is now settled.
  await tx.query(
    "UPDATE v2_hub_invites SET status = 'accepted', responded_at = now() WHERE hub_id = $1 AND player_id = $2 AND status = 'pending'",
    [hub.id, player.id],
  );
  return { startNow: hub.auto_start && count + 1 >= hub.max_players };
}

async function markRunning(tx: Tx, hubId: string): Promise<void> {
  const config = await getConfig();
  await tx.query(
    `UPDATE v2_hubs SET status = 'running', started_at = now(), starts_at = now() + make_interval(secs => $2)
      WHERE id = $1 AND status = 'waiting'`,
    [hubId, config.startCountdownSeconds],
  );
  await tx.query("UPDATE v2_hub_invites SET status = 'expired', responded_at = now() WHERE hub_id = $1 AND status = 'pending'", [hubId]);
}

function announce(hubId: string, playerIds: string[] = [], started = false): void {
  events.emit('hub', hubId);
  events.emit('lobby');
  for (const id of playerIds) {
    events.emit('wallet', id);
    events.emit('invites', id);
  }
  if (started) events.emit('hubStarted', hubId);
}

async function assertHubsOpen(): Promise<void> {
  const config = await getConfig();
  if (config.newHubsPaused) throw conflict('HUBS_PAUSED', 'New games are paused for maintenance. Please try again later.');
}

// --- Creating ---

export async function createHub(player: PlayerRef, input: Partial<CreateHubInput>): Promise<HubDetail> {
  rateLimit(`create-hub:${player.id}`, 10, 60_000);
  const config = await getConfig();
  await assertHubsOpen();

  const stake = Number(input.stake);
  const stakeAllowed =
    Number.isSafeInteger(stake) &&
    (config.stakeOptions.includes(stake) || (config.allowCustomStake && stake >= config.minStake && stake <= config.maxStake));
  if (!stakeAllowed) throw badRequest('INVALID_STAKE', 'Choose one of the allowed stake amounts.', { options: config.stakeOptions });
  const pattern = String(input.pattern ?? '');
  if (!config.enabledPatterns.includes(pattern)) throw badRequest('INVALID_PATTERN', 'Choose an enabled winning pattern.');
  const maxPlayers = Number(input.maxPlayers);
  if (!Number.isInteger(maxPlayers) || maxPlayers < config.minPlayersToStart || maxPlayers > config.maxPlayersPerHub) {
    throw badRequest('INVALID_MAX_PLAYERS', `Players must be between ${config.minPlayersToStart} and ${config.maxPlayersPerHub}.`);
  }
  const speed = (CALL_SPEEDS.includes(input.speed as CallSpeed) ? input.speed : 'normal') as CallSpeed;
  const visibility = input.visibility === 'private' ? 'private' : 'public';
  const autoStart = input.autoStart !== false;
  const cardChoice = parseCardChoice(input.card);
  assertCustomCardsAllowed(cardChoice, config);
  const rawName = String(input.name ?? '').replace(/\s+/g, ' ').trim();
  if (rawName.length > 40) throw badRequest('INVALID_NAME', 'Hub names can be at most 40 characters.');
  const name = rawName || `${player.name}'s hub`;

  const hubId = await withTransaction(async (tx) => {
    // Serialize hub creation per stake so the open-hub limit cannot be raced.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hub-stake:${stake}`]);
    await assertActivePlayer(tx, player.id);
    await assertNotSeatedElsewhere(tx, player.id);
    const { rows: open } = await tx.query("SELECT count(*)::int AS n FROM v2_hubs WHERE status = 'waiting' AND stake = $1", [stake]);
    if (open[0].n >= config.maxOpenHubsPerStake) {
      throw conflict(
        'STAKE_HUB_LIMIT',
        `There are already ${open[0].n} open hubs with a ${stake}-coin stake. Join one of them instead.`,
        { stake, limit: config.maxOpenHubsPerStake },
      );
    }

    let code = hubCode();
    for (let i = 0; i < 5; i++) {
      const { rowCount } = await tx.query('SELECT 1 FROM v2_hubs WHERE code = $1', [code]);
      if (!rowCount) break;
      code = hubCode();
    }
    const seed = newSeed();
    const { rows } = await tx.query(
      `INSERT INTO v2_hubs (code, name, owner_id, stake, pattern, visibility, min_players, max_players, speed, call_interval_ms,
         fee_bps, auto_start, status, seed, seed_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'waiting', $13, $14, now() + make_interval(mins => $15))
       RETURNING *`,
      [
        code,
        name,
        player.id,
        stake,
        pattern,
        visibility,
        config.minPlayersToStart,
        maxPlayers,
        speed,
        config.callIntervalsMs[speed],
        feeBps(config.houseFeePercent),
        autoStart,
        seed,
        seedHash(seed),
        config.hubWaitTimeoutMinutes,
      ],
    );
    await seatPlayer(tx, rows[0], player, cardChoice);
    return rows[0].id as string;
  });
  announce(hubId, [player.id]);
  return getHubDetail(pool(), hubId, player.id);
}

// --- Joining ---

export type JoinResult = { status: 'joined'; hub: HubDetail } | { status: 'requested'; request: HubJoinRequest };

/** Public hubs seat the player at once; private hubs create a request the owner must approve (unless invited). */
export async function joinHub(player: PlayerRef, idOrCode: string, rawChoice?: unknown): Promise<JoinResult> {
  rateLimit(`join:${player.id}`, 30, 60_000);
  await assertHubsOpen();
  const cardChoice = parseCardChoice(rawChoice);
  assertCustomCardsAllowed(cardChoice, await getConfig());
  const hubId = await resolveHubId(pool(), idOrCode);

  const outcome = await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.status !== 'waiting') throw conflict('HUB_NOT_OPEN', 'This game has already started or closed.');
    const { rows: invited } = await tx.query(
      "SELECT id FROM v2_hub_invites WHERE hub_id = $1 AND player_id = $2 AND kind = 'invite' AND status = 'pending'",
      [hubId, player.id],
    );
    if (hub.visibility === 'private' && hub.owner_id !== player.id && !invited[0]) {
      await assertActivePlayer(tx, player.id);
      await assertNotSeatedElsewhere(tx, player.id);
      const storedChoice = await prepareChoiceForRequest(tx, player, cardChoice);
      const { rows } = await tx.query(
        `INSERT INTO v2_hub_invites (hub_id, player_id, kind, status, created_by, card_choice)
         VALUES ($1, $2, 'request', 'pending', $2, $3::jsonb)
         ON CONFLICT (hub_id, player_id) WHERE status = 'pending' DO NOTHING RETURNING id`,
        [hubId, player.id, JSON.stringify(storedChoice)],
      );
      if (rows.length === 0) {
        // Asking again just updates the card they want to play with.
        await tx.query(
          "UPDATE v2_hub_invites SET card_choice = $3::jsonb WHERE hub_id = $1 AND player_id = $2 AND status = 'pending' AND kind = 'request'",
          [hubId, player.id, JSON.stringify(storedChoice)],
        );
      }
      const { rows: request } = await tx.query(`${REQUEST_SQL} WHERE i.hub_id = $1 AND i.player_id = $2 AND i.status = 'pending'`, [
        hubId,
        player.id,
      ]);
      return { kind: 'requested' as const, request: mapRequestRow(request[0]), owner: hub.owner_id as string, isNew: rows.length > 0 };
    }
    const { startNow } = await seatPlayer(tx, hub, player, cardChoice);
    if (startNow) await markRunning(tx, hubId);
    return { kind: 'joined' as const, startNow, owner: hub.owner_id as string };
  });

  if (outcome.kind === 'requested') {
    if (outcome.isNew) {
      events.emit('notify', outcome.owner, 'join_request', { player: player.name, hub: outcome.request.hubName }, { hubId });
      events.emit('invites', outcome.owner);
      events.emit('invites', player.id);
      events.emit('hub', hubId);
    }
    return { status: 'requested', request: outcome.request };
  }
  announce(hubId, [player.id], outcome.startNow);
  return { status: 'joined', hub: await getHubDetail(pool(), hubId, player.id) };
}

/** The hub owner invites an online (or any) player. */
export async function invitePlayer(owner: PlayerRef, hubId: string, targetId: string): Promise<HubJoinRequest> {
  rateLimit(`invite:${owner.id}`, 20, 60_000, 'You are sending invites too quickly.');
  if (!isUuid(targetId)) throw notFound('Player not found.');
  if (targetId === owner.id) throw badRequest('INVALID_TARGET', 'You cannot invite yourself.');
  const result = await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.owner_id !== owner.id) throw forbidden('Only the hub owner can invite players.');
    if (hub.status !== 'waiting') throw conflict('HUB_NOT_OPEN', 'This game has already started or closed.');
    const { rows: target } = await tx.query('SELECT status FROM v2_players WHERE id = $1', [targetId]);
    if (target[0]?.status !== 'active') throw notFound('Player not found.');
    const { rows: seated } = await tx.query(
      "SELECT 1 FROM v2_hub_entries WHERE hub_id = $1 AND player_id = $2 AND status = 'active'",
      [hubId, targetId],
    );
    if (seated[0]) throw conflict('ALREADY_SEATED', 'This player is already in your hub.');
    // An open request from them is simply approved by inviting.
    const { rows: existing } = await tx.query(
      "SELECT id, kind FROM v2_hub_invites WHERE hub_id = $1 AND player_id = $2 AND status = 'pending'",
      [hubId, targetId],
    );
    if (existing[0]?.kind === 'request') throw conflict('REQUEST_PENDING', 'This player already asked to join - approve their request instead.');
    if (!existing[0]) {
      await tx.query(
        `INSERT INTO v2_hub_invites (hub_id, player_id, kind, status, created_by) VALUES ($1, $2, 'invite', 'pending', $3)`,
        [hubId, targetId, owner.id],
      );
    }
    const { rows } = await tx.query(`${REQUEST_SQL} WHERE i.hub_id = $1 AND i.player_id = $2 AND i.status = 'pending'`, [hubId, targetId]);
    return mapRequestRow(rows[0]);
  });
  events.emit('notify', targetId, 'invite', { player: owner.name, hub: result.hubName, stake: result.stake }, { hubId });
  events.emit('invites', targetId);
  events.emit('invites', owner.id);
  events.emit('hub', hubId);
  return result;
}

/**
 * Answers a join request (hub owner) or an invite (invited player).
 * Accepting seats the joining player and escrows their stake.
 */
export async function respondToRequest(
  actor: PlayerRef,
  requestId: string,
  accept: boolean,
  rawChoice?: unknown,
): Promise<JoinResult | { status: 'declined' }> {
  if (!isUuid(requestId)) throw notFound('Request not found.');
  const actorChoice = parseCardChoice(rawChoice);
  if (accept) {
    await assertHubsOpen();
    assertCustomCardsAllowed(actorChoice, await getConfig());
  }
  const outcome = await withTransaction(async (tx) => {
    const { rows } = await tx.query(`${REQUEST_SQL} WHERE i.id = $1`, [requestId]);
    const request = rows[0] ? mapRequestRow(rows[0]) : null;
    if (!request) throw notFound('Request not found.');
    const hub = await loadHub(tx, request.hubId, true);
    // Re-read under the hub lock.
    const { rows: fresh } = await tx.query('SELECT status, card_choice FROM v2_hub_invites WHERE id = $1 FOR UPDATE', [requestId]);
    if (fresh[0].status !== 'pending') throw conflict('NOT_PENDING', 'This request was already answered.');

    const isOwner = hub.owner_id === actor.id;
    if (request.kind === 'request' && !isOwner) throw forbidden('Only the hub owner can answer join requests.');
    if (request.kind === 'invite' && request.playerId !== actor.id) throw forbidden('This invite is for another player.');

    if (!accept) {
      await tx.query("UPDATE v2_hub_invites SET status = 'declined', responded_at = now() WHERE id = $1", [requestId]);
      return { kind: 'declined' as const, request, owner: hub.owner_id as string };
    }
    if (hub.status !== 'waiting') {
      await tx.query("UPDATE v2_hub_invites SET status = 'expired', responded_at = now() WHERE id = $1", [requestId]);
      throw conflict('HUB_NOT_OPEN', 'This game has already started or closed.');
    }
    const { rows: joiner } = await tx.query('SELECT id, name FROM v2_players WHERE id = $1', [request.playerId]);
    // An invited player chooses now; an approved request uses the card picked when asking
    // (a system card if that card is gone, taken meanwhile, or custom cards were turned off).
    let choice: CardChoice = request.kind === 'invite' ? actorChoice : parseCardChoice(fresh[0].card_choice);
    if (request.kind === 'request' && !(await getConfig()).customCardsEnabled) choice = { source: 'random' };
    const { startNow } = await seatPlayer(tx, hub, joiner[0], choice, { fallbackToRandom: request.kind === 'request' });
    if (startNow) await markRunning(tx, hub.id);
    return { kind: 'accepted' as const, request, owner: hub.owner_id as string, startNow };
  });

  const { request } = outcome;
  events.emit('invites', request.playerId);
  events.emit('invites', outcome.owner);
  if (outcome.kind === 'declined') {
    if (request.kind === 'request') {
      events.emit('notify', request.playerId, 'join_declined', { hub: request.hubName }, { hubId: request.hubId });
    } else {
      events.emit('notify', outcome.owner, 'join_declined', { player: request.playerName, hub: request.hubName }, { hubId: request.hubId });
    }
    events.emit('hub', request.hubId);
    return { status: 'declined' };
  }
  if (request.kind === 'request') {
    events.emit('notify', request.playerId, 'join_approved', { hub: request.hubName }, { hubId: request.hubId });
  }
  announce(request.hubId, [request.playerId], outcome.startNow);
  return { status: 'joined', hub: await getHubDetail(pool(), request.hubId, actor.id) };
}

/** Withdraws a pending join request (by the player who asked) or invite (by the hub owner). */
export async function withdrawRequest(actor: PlayerRef, requestId: string): Promise<void> {
  if (!isUuid(requestId)) throw notFound('Request not found.');
  const request = await withTransaction(async (tx) => {
    const { rows } = await tx.query(`${REQUEST_SQL} WHERE i.id = $1 FOR UPDATE OF i`, [requestId]);
    const row = rows[0];
    if (!row) throw notFound('Request not found.');
    if (row.status !== 'pending') throw conflict('NOT_PENDING', 'This request was already answered.');
    const { rows: hub } = await tx.query('SELECT owner_id FROM v2_hubs WHERE id = $1', [row.hub_id]);
    const allowed = row.kind === 'request' ? row.player_id === actor.id : hub[0]?.owner_id === actor.id;
    if (!allowed) throw forbidden('You cannot withdraw this request.');
    await tx.query("UPDATE v2_hub_invites SET status = 'cancelled', responded_at = now() WHERE id = $1", [requestId]);
    return { ...mapRequestRow(row), ownerId: hub[0]?.owner_id as string };
  });
  events.emit('invites', request.playerId);
  events.emit('invites', request.ownerId);
  events.emit('hub', request.hubId);
}

// --- Leaving & kicking ---

const breakdownOf = (entry: any): StakeBreakdown => ({
  bonus: num(entry.stake_bonus),
  purchased: num(entry.stake_purchased),
  winnings: num(entry.stake_winnings),
});

/** Refunds and removes one seat; hands the hub to the next player or cancels it when the owner leaves. */
async function removeSeat(tx: Tx, hub: any, playerId: string, status: 'left' | 'kicked', actor: Actor): Promise<{ cancelled: boolean; others: string[] }> {
  const { rows } = await tx.query(
    "SELECT * FROM v2_hub_entries WHERE hub_id = $1 AND player_id = $2 AND status = 'active' FOR UPDATE",
    [hub.id, playerId],
  );
  const entry = rows[0];
  if (!entry) throw notFound('That player is not in this hub.');
  await refundEntry(
    tx,
    { id: entry.id, playerId, hubId: hub.id, breakdown: breakdownOf(entry) },
    actor,
    status === 'kicked' ? 'Removed from hub - stake refunded' : 'Left hub - stake refunded',
  );
  await tx.query('UPDATE v2_hub_entries SET status = $2, left_at = now() WHERE id = $1', [entry.id, status]);

  const { rows: remaining } = await tx.query(
    "SELECT player_id FROM v2_hub_entries WHERE hub_id = $1 AND status = 'active' ORDER BY joined_at",
    [hub.id],
  );
  const others = remaining.map((r) => r.player_id as string);
  if (hub.owner_id === playerId) {
    if (others.length === 0) {
      await tx.query("UPDATE v2_hubs SET status = 'cancelled', cancel_reason = 'owner_left', finished_at = now() WHERE id = $1", [hub.id]);
      await tx.query("UPDATE v2_hub_invites SET status = 'cancelled', responded_at = now() WHERE hub_id = $1 AND status = 'pending'", [hub.id]);
      return { cancelled: true, others };
    }
    await tx.query('UPDATE v2_hubs SET owner_id = $2 WHERE id = $1', [hub.id, others[0]]);
    // Requests were addressed to the old owner; invites they sent no longer apply.
    await tx.query("UPDATE v2_hub_invites SET status = 'cancelled', responded_at = now() WHERE hub_id = $1 AND status = 'pending'", [hub.id]);
  }
  return { cancelled: false, others };
}

export async function leaveHub(player: PlayerRef, hubId: string): Promise<void> {
  const result = await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.status === 'running') throw conflict('GAME_RUNNING', 'The game has started - your stake is in play until it ends.');
    if (hub.status !== 'waiting') throw conflict('HUB_NOT_OPEN', 'This hub is already closed.');
    return removeSeat(tx, hub, player.id, 'left', { type: 'player', id: player.id, name: player.name });
  });
  events.emit('hubLeft', player.id, hubId);
  if (result.cancelled) events.emit('hubClosed', hubId);
  announce(hubId, [player.id, ...result.others]);
}

export async function kickPlayer(owner: PlayerRef, hubId: string, targetId: string): Promise<void> {
  if (targetId === owner.id) throw badRequest('INVALID_TARGET', 'Use "Leave" to leave your own hub.');
  await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.owner_id !== owner.id) throw forbidden('Only the hub owner can remove players.');
    if (hub.status !== 'waiting') throw conflict('GAME_RUNNING', 'Players cannot be removed after the game starts.');
    await removeSeat(tx, hub, targetId, 'kicked', { type: 'player', id: owner.id, name: owner.name });
  });
  events.emit('hubLeft', targetId, hubId);
  events.emit('notify', targetId, 'kicked', { player: owner.name }, { hubId });
  announce(hubId, [targetId]);
}

/** Players who were suspended lose their seats in hubs that have not started (with a refund). */
export async function removeFromWaitingHubs(playerId: string): Promise<void> {
  const hubId = await currentHubId(pool(), playerId);
  if (!hubId) return;
  const result = await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub || hub.status !== 'waiting') return null;
    return removeSeat(tx, hub, playerId, 'kicked', SYSTEM_ACTOR);
  });
  if (!result) return;
  events.emit('hubLeft', playerId, hubId);
  if (result.cancelled) events.emit('hubClosed', hubId);
  announce(hubId, [playerId, ...result.others]);
}

// --- Cards & starting ---

/** Swaps my card before the game starts: a new system card, a saved card or a one-off custom card. */
export async function changeCard(player: PlayerRef, hubId: string, rawChoice?: unknown): Promise<HubDetail> {
  rateLimit(`shuffle:${player.id}`, 20, 60_000);
  const choice = parseCardChoice(rawChoice);
  assertCustomCardsAllowed(choice, await getConfig());
  await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.status !== 'waiting') throw conflict('GAME_RUNNING', 'Cards are locked once the game starts.');
    const { rows } = await tx.query(
      "SELECT id, card_shuffles FROM v2_hub_entries WHERE hub_id = $1 AND player_id = $2 AND status = 'active' FOR UPDATE",
      [hubId, player.id],
    );
    if (!rows[0]) throw notFound('You are not in this hub.');
    if (rows[0].card_shuffles >= MAX_CARD_SHUFFLES) throw conflict('NO_SHUFFLES_LEFT', 'You have used all your card changes.');
    const taken = await takenCardKeys(tx, hubId, rows[0].id);
    const chosen = await resolveCardChoice(tx, player, choice, taken, () => uniqueRandomCard(taken));
    await tx.query(
      `UPDATE v2_hub_entries SET card = $2::jsonb, card_key = $3, card_source = $4, saved_card_id = $5, card_shuffles = card_shuffles + 1
        WHERE id = $1`,
      [rows[0].id, JSON.stringify(chosen.card), chosen.key, chosen.source, chosen.savedCardId],
    );
  });
  events.emit('hub', hubId);
  return getHubDetail(pool(), hubId, player.id);
}

/** A new system card (kept for older clients; same as changeCard with a system card). */
export const shuffleCard = (player: PlayerRef, hubId: string) => changeCard(player, hubId, { source: 'random' });

export async function startHub(owner: PlayerRef, hubId: string): Promise<HubDetail> {
  await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.owner_id !== owner.id) throw forbidden('Only the hub owner can start the game.');
    if (hub.status !== 'waiting') throw conflict('HUB_NOT_OPEN', 'This game has already started or closed.');
    const count = await activeCount(tx, hubId);
    if (count < hub.min_players) {
      throw conflict('NOT_ENOUGH_PLAYERS', `At least ${hub.min_players} players are needed to start.`, { needed: hub.min_players });
    }
    await markRunning(tx, hubId);
  });
  announce(hubId, [], true);
  return getHubDetail(pool(), hubId, owner.id);
}

// --- Cancelling ---

/**
 * Cancels a waiting or running hub and refunds every seat to the exact buckets
 * it was paid from. Used by admins, the idle-hub sweeper and version switches.
 */
export async function cancelHub(hubId: string, reason: string, staff: StaffActor | null): Promise<boolean> {
  const affected = await withTransaction(async (tx) => {
    const hub = await loadHub(tx, hubId, true);
    if (!hub) throw notFound('Hub not found.', 'HUB_NOT_FOUND');
    if (hub.status !== 'waiting' && hub.status !== 'running') return null;
    const actor: Actor = staff ? { type: 'staff', id: staff.id, name: staff.name } : SYSTEM_ACTOR;
    const { rows: entries } = await tx.query("SELECT * FROM v2_hub_entries WHERE hub_id = $1 AND status = 'active' FOR UPDATE", [hubId]);
    for (const entry of entries) {
      await refundEntry(tx, { id: entry.id, playerId: entry.player_id, hubId, breakdown: breakdownOf(entry) }, actor, `Hub cancelled (${reason}) - stake refunded`);
    }
    await tx.query("UPDATE v2_hub_entries SET status = 'refunded', left_at = now() WHERE hub_id = $1 AND status = 'active'", [hubId]);
    await tx.query("UPDATE v2_hubs SET status = 'cancelled', cancel_reason = $2, finished_at = now() WHERE id = $1", [hubId, reason]);
    await tx.query("UPDATE v2_hub_invites SET status = 'cancelled', responded_at = now() WHERE hub_id = $1 AND status = 'pending'", [hubId]);
    if (staff) {
      await audit(tx, staff, 'hub.cancel', 'hub', hubId, { reason, name: hub.name, stake: num(hub.stake), refundedSeats: entries.length });
    }
    return { players: entries.map((e) => e.player_id as string), name: hub.name as string };
  });
  if (!affected) return false;
  events.emit('hubClosed', hubId);
  for (const playerId of affected.players) {
    events.emit('notify', playerId, 'hub_cancelled', { hub: affected.name, reason }, { hubId });
  }
  announce(hubId, affected.players);
  return true;
}

/** Cancels every live hub (used when switching away from version 2). */
export async function cancelAllLiveHubs(reason: string, staff: StaffActor | null): Promise<number> {
  const { rows } = await pool().query("SELECT id FROM v2_hubs WHERE status IN ('waiting', 'running')");
  let cancelled = 0;
  for (const row of rows) if (await cancelHub(row.id, reason, staff)) cancelled++;
  return cancelled;
}

export async function countLiveHubs(): Promise<number> {
  const { rows } = await pool().query("SELECT count(*)::int AS n FROM v2_hubs WHERE status IN ('waiting', 'running')");
  return rows[0].n;
}

/** Housekeeping: cancels expired open hubs and expires stale invites. */
export async function sweep(): Promise<void> {
  const { rows } = await pool().query("SELECT id FROM v2_hubs WHERE status = 'waiting' AND expires_at < now() LIMIT 50");
  for (const row of rows) {
    await cancelHub(row.id, 'timeout', null).catch((err) => console.error(`[v2] Could not cancel expired hub ${row.id}:`, err.message));
  }
  const { rows: expired } = await pool().query(
    `UPDATE v2_hub_invites SET status = 'expired', responded_at = now()
      WHERE status = 'pending' AND created_at < now() - make_interval(mins => $1)
      RETURNING player_id, hub_id`,
    [INVITE_TTL_MINUTES],
  );
  if (expired.length) {
    const hubIds = [...new Set(expired.map((r) => r.hub_id as string))];
    const { rows: owners } = await pool().query('SELECT id, owner_id FROM v2_hubs WHERE id = ANY($1)', [hubIds]);
    const affected = new Set<string>([...expired.map((r) => r.player_id as string), ...owners.map((o) => o.owner_id as string)]);
    for (const id of affected) events.emit('invites', id);
    for (const hubId of hubIds) events.emit('hub', hubId);
  }
  await pool().query("DELETE FROM v2_sessions WHERE expires_at < now() - interval '7 days'");
  await pool().query("DELETE FROM v2_email_tokens WHERE expires_at < now() - interval '7 days'");
}

export { AppError };
export type { HubStatus };
