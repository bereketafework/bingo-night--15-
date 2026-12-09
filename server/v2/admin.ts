// Read models for the admin console.
import type {
  AdminAuditEntry,
  AdminOverview,
  AdminPlayerDetail,
  AdminPlayerRow,
  AppConfigResponse,
  IntegrityReport,
  LedgerTxView,
  Paged,
  SupplyStats,
} from '../../v2/shared/types';
import { iso, num, pool } from './db';
import { badRequest, notFound } from './errors';
import { getConfig } from './config';
import { toWalletBalances, mapRequest } from './wallet';
import { listHistoryForAdmin } from './hubs';
import { presence } from './state';

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function getSupply(): Promise<SupplyStats> {
  const { rows } = await pool().query('SELECT kind, sum(balance) AS total FROM v2_accounts GROUP BY kind');
  const by = Object.fromEntries(rows.map((r) => [r.kind as string, num(r.total)]));
  const issued = -(by.issuance ?? 0);
  const circulating = {
    bonus: by.bonus ?? 0,
    purchased: by.purchased ?? 0,
    winnings: by.winnings ?? 0,
    total: (by.bonus ?? 0) + (by.purchased ?? 0) + (by.winnings ?? 0),
  };
  const held = by.held ?? 0;
  const escrow = by.escrow ?? 0;
  const vault = by.vault ?? 0;
  return { issued, circulating, held, escrow, vault, balanced: issued === circulating.total + held + escrow + vault };
}

export async function getOverview(version: AppConfigResponse): Promise<AdminOverview> {
  const db = pool();
  const [supply, players, hubs, requests, fees, lastCheck] = await Promise.all([
    getSupply(),
    db.query(`SELECT count(*)::int AS total,
                     count(*) FILTER (WHERE status = 'active')::int AS active,
                     count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
                     count(*) FILTER (WHERE email_verified_at IS NOT NULL)::int AS verified,
                     count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS new_today
                FROM v2_players`),
    db.query(`SELECT count(*) FILTER (WHERE status = 'waiting')::int AS waiting,
                     count(*) FILTER (WHERE status = 'running')::int AS running,
                     count(*) FILTER (WHERE status = 'finished' AND finished_at > now() - interval '24 hours')::int AS finished_today,
                     count(*) FILTER (WHERE status = 'cancelled' AND finished_at > now() - interval '24 hours')::int AS cancelled_today
                FROM v2_hubs`),
    db.query(`SELECT count(*) FILTER (WHERE type = 'purchase')::int AS purchases,
                     coalesce(sum(amount) FILTER (WHERE type = 'purchase'), 0) AS purchase_amount,
                     count(*) FILTER (WHERE type = 'return')::int AS returns,
                     coalesce(sum(amount) FILTER (WHERE type = 'return'), 0) AS return_amount
                FROM v2_coin_requests WHERE status = 'pending'`),
    db.query(`SELECT coalesce(sum(fee) FILTER (WHERE finished_at > now() - interval '24 hours'), 0) AS today,
                     coalesce(sum(fee) FILTER (WHERE finished_at > now() - interval '7 days'), 0) AS week,
                     coalesce(sum(fee), 0) AS all_time
                FROM v2_hubs WHERE status = 'finished'`),
    db.query('SELECT report FROM v2_integrity_checks ORDER BY id DESC LIMIT 1'),
  ]);
  const p = players.rows[0];
  const h = hubs.rows[0];
  const r = requests.rows[0];
  const f = fees.rows[0];
  return {
    supply,
    players: { total: p.total, active: p.active, suspended: p.suspended, verified: p.verified, online: presence.count(), newToday: p.new_today },
    hubs: { waiting: h.waiting, running: h.running, finishedToday: h.finished_today, cancelledToday: h.cancelled_today },
    requests: {
      pendingPurchases: r.purchases,
      pendingPurchaseAmount: num(r.purchase_amount),
      pendingReturns: r.returns,
      pendingReturnAmount: num(r.return_amount),
    },
    fees: { today: num(f.today), last7Days: num(f.week), allTime: num(f.all_time) },
    lastIntegrityCheck: (lastCheck.rows[0]?.report as IntegrityReport) ?? null,
    version,
  };
}

// --- Players ---

const PLAYER_SQL = `
  SELECT p.id, p.name, p.email, p.email_verified_at, p.phone, p.status, p.status_reason, p.created_at, p.last_seen_at,
         p.registration_ip,
         coalesce(sum(a.balance) FILTER (WHERE a.kind = 'bonus'), 0) AS bonus,
         coalesce(sum(a.balance) FILTER (WHERE a.kind = 'purchased'), 0) AS purchased,
         coalesce(sum(a.balance) FILTER (WHERE a.kind = 'winnings'), 0) AS winnings,
         coalesce(sum(a.balance) FILTER (WHERE a.kind = 'held'), 0) AS held
    FROM v2_players p
    LEFT JOIN v2_accounts a ON a.owner_type = 'player' AND a.owner_id = p.id::text`;

async function mapPlayerRow(row: any): Promise<AdminPlayerRow> {
  const config = await getConfig();
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    emailVerified: Boolean(row.email_verified_at),
    phone: row.phone,
    status: row.status,
    statusReason: row.status_reason,
    createdAt: iso(row.created_at)!,
    lastSeenAt: iso(row.last_seen_at),
    registrationIp: row.registration_ip,
    online: presence.isOnline(row.id),
    balances: toWalletBalances(
      { bonus: num(row.bonus), purchased: num(row.purchased), winnings: num(row.winnings), held: num(row.held) },
      config,
    ),
  };
}

export async function listPlayers(filter: { search?: unknown; status?: unknown; cursor?: unknown; sort?: unknown }): Promise<Paged<AdminPlayerRow>> {
  const params: unknown[] = [];
  const conditions: string[] = [];
  const search = String(filter.search ?? '').trim().toLowerCase();
  if (search) {
    if (search.length > 100) throw badRequest('INVALID_FILTER', 'Search is too long.');
    params.push(`%${search.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    conditions.push(`(p.name_key LIKE $${params.length} OR p.email LIKE $${params.length} OR p.phone LIKE $${params.length})`);
  }
  if (filter.status === 'active' || filter.status === 'suspended') {
    params.push(filter.status);
    conditions.push(`p.status = $${params.length}`);
  }
  if (filter.status === 'online') {
    params.push(presence.onlineIds());
    conditions.push(`p.id::text = ANY($${params.length})`);
  }
  if (filter.cursor) {
    const date = new Date(String(filter.cursor));
    if (Number.isNaN(date.getTime())) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(date);
    conditions.push(`p.created_at < $${params.length}`);
  }
  const { rows } = await pool().query(
    `${PLAYER_SQL} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      GROUP BY p.id ORDER BY p.created_at DESC LIMIT 51`,
    params,
  );
  const items = await Promise.all(rows.slice(0, 50).map(mapPlayerRow));
  return { items, nextCursor: rows.length > 50 ? items[items.length - 1].createdAt : null };
}

export async function getPlayerDetail(playerId: string): Promise<AdminPlayerDetail> {
  if (!isUuid(playerId)) throw notFound('Player not found.');
  const { rows } = await pool().query(`${PLAYER_SQL} WHERE p.id = $1 GROUP BY p.id`, [playerId]);
  if (!rows[0]) throw notFound('Player not found.');
  const [base, stats, requests, recentHubs] = await Promise.all([
    mapPlayerRow(rows[0]),
    pool().query(
      `SELECT
         (SELECT count(*)::int FROM v2_hub_entries WHERE player_id = $1 AND status = 'completed') AS games,
         (SELECT count(*)::int FROM v2_hub_entries WHERE player_id = $1 AND is_winner) AS wins,
         (SELECT coalesce(sum(stake_bonus + stake_purchased + stake_winnings), 0) FROM v2_hub_entries WHERE player_id = $1 AND status = 'completed') AS staked,
         (SELECT coalesce(sum(payout), 0) FROM v2_hub_entries WHERE player_id = $1) AS won,
         (SELECT coalesce(sum(amount), 0) FROM v2_coin_requests WHERE player_id = $1 AND type = 'purchase' AND status = 'approved') AS purchased,
         (SELECT coalesce(sum(amount), 0) FROM v2_coin_requests WHERE player_id = $1 AND type = 'return' AND status = 'approved') AS returned`,
      [playerId],
    ),
    pool().query(
      `SELECT r.*, p.name AS player_name FROM v2_coin_requests r JOIN v2_players p ON p.id = r.player_id
        WHERE r.player_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
      [playerId],
    ),
    listHistoryForAdmin(playerId),
  ]);
  const s = stats.rows[0];
  return {
    ...base,
    stats: {
      games: s.games,
      wins: s.wins,
      totalStaked: num(s.staked),
      totalWon: num(s.won),
      totalPurchased: num(s.purchased),
      totalReturned: num(s.returned),
    },
    requests: requests.rows.map(mapRequest),
    recentHubs,
  };
}

// --- Ledger explorer ---

async function txViews(txRows: any[]): Promise<LedgerTxView[]> {
  if (txRows.length === 0) return [];
  const ids = txRows.map((r) => num(r.id));
  const { rows: entries } = await pool().query(
    `SELECT e.tx_id, e.amount, e.balance_after, a.code, a.kind, a.owner_type, a.owner_id,
            CASE WHEN a.owner_type = 'player' THEN p.name WHEN a.owner_type = 'hub' THEN h.name
                 WHEN a.owner_type = 'dama' THEN 'Dama ' || dm.code
                 WHEN a.owner_type = 'karta' THEN initcap(kt.mode) || ' ' || kt.code END AS owner_name
       FROM v2_ledger_entries e
       JOIN v2_accounts a ON a.id = e.account_id
       LEFT JOIN v2_players p ON a.owner_type = 'player' AND p.id::text = a.owner_id
       LEFT JOIN v2_hubs h ON a.owner_type = 'hub' AND h.id::text = a.owner_id
       LEFT JOIN v2_dama_matches dm ON a.owner_type = 'dama' AND dm.id::text = a.owner_id
       LEFT JOIN v2_karta_tables kt ON a.owner_type = 'karta' AND kt.id::text = a.owner_id
      WHERE e.tx_id = ANY($1) ORDER BY e.id`,
    [ids],
  );
  return txRows.map((row) => ({
    id: num(row.id),
    type: row.tx_type,
    createdAt: iso(row.created_at)!,
    actorType: row.actor_type,
    actorId: row.actor_id,
    actorName: row.actor_name,
    memo: row.memo,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    hash: row.hash,
    entries: entries
      .filter((e) => num(e.tx_id) === num(row.id))
      .map((e) => ({
        accountCode: e.code,
        accountKind: e.kind,
        ownerType: e.owner_type,
        ownerId: e.owner_id,
        ownerName: e.owner_name,
        amount: num(e.amount),
        balanceAfter: num(e.balance_after),
      })),
  }));
}

const TX_TYPES = ['signup_bonus', 'purchase', 'return_hold', 'return_release', 'return_settle', 'stake', 'refund', 'payout', 'adjustment', 'vault_mint'];

/** Global ledger, or every movement touching one player / one hub. Newest first. */
export async function listLedger(filter: {
  type?: unknown;
  playerId?: unknown;
  hubId?: unknown;
  cursor?: unknown;
  from?: unknown;
  to?: unknown;
}): Promise<Paged<LedgerTxView>> {
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (filter.type && filter.type !== 'all') {
    if (!TX_TYPES.includes(String(filter.type))) throw badRequest('INVALID_FILTER', 'Invalid transaction type.');
    params.push(String(filter.type));
    conditions.push(`t.tx_type = $${params.length}`);
  }
  for (const [key, ownerType] of [
    ['playerId', 'player'],
    ['hubId', 'hub'],
  ] as const) {
    const value = filter[key];
    if (!value) continue;
    if (!isUuid(String(value))) throw badRequest('INVALID_FILTER', `Invalid ${ownerType}.`);
    params.push(String(value));
    conditions.push(`EXISTS (SELECT 1 FROM v2_ledger_entries e JOIN v2_accounts a ON a.id = e.account_id
                              WHERE e.tx_id = t.id AND a.owner_type = '${ownerType}' AND a.owner_id = $${params.length})`);
  }
  for (const [key, op] of [
    ['from', '>='],
    ['to', '<'],
  ] as const) {
    const value = filter[key];
    if (!value) continue;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw badRequest('INVALID_FILTER', 'Invalid date.');
    params.push(date);
    conditions.push(`t.created_at ${op} $${params.length}`);
  }
  if (filter.cursor) {
    const before = Number(filter.cursor);
    if (!Number.isSafeInteger(before)) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(before);
    conditions.push(`t.id < $${params.length}`);
  }
  const { rows } = await pool().query(
    `SELECT t.* FROM v2_ledger_tx t ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY t.id DESC LIMIT 51`,
    params,
  );
  const items = await txViews(rows.slice(0, 50));
  return { items, nextCursor: rows.length > 50 ? String(items[items.length - 1].id) : null };
}

// --- Audit log ---

export async function listAudit(filter: { cursor?: unknown; targetId?: unknown }): Promise<Paged<AdminAuditEntry>> {
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (filter.targetId) {
    params.push(String(filter.targetId).slice(0, 100));
    conditions.push(`target_id = $${params.length}`);
  }
  if (filter.cursor) {
    const before = Number(filter.cursor);
    if (!Number.isSafeInteger(before)) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(before);
    conditions.push(`id < $${params.length}`);
  }
  const { rows } = await pool().query(
    `SELECT * FROM v2_admin_audit ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 51`,
    params,
  );
  const items = rows.slice(0, 50).map(
    (r): AdminAuditEntry => ({
      id: num(r.id),
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: r.details,
      ip: r.ip,
      createdAt: iso(r.created_at)!,
    }),
  );
  return { items, nextCursor: rows.length > 50 ? String(items[items.length - 1].id) : null };
}
