// Wallet operations on top of the ledger. Every function that moves coins runs
// inside the caller's DB transaction, so the coin movement and the business
// record (request status, hub entry...) commit or roll back together.
import type { EconomyConfig, WalletBucket } from '../../v2/shared/config';
import { RETURN_REMARK_MAX_LENGTH, RETURN_REMARK_MIN_LENGTH } from '../../v2/shared/config';
import type { CoinRequest, Paged, WalletBalances, WalletMovement } from '../../v2/shared/types';
import { Accounts, type AccountRef, type Actor, getPlayerBalances, lockLedger, type PlayerBalances, postTransaction, SYSTEM_ACTOR } from './ledger';
import { iso, num, pool, withTransaction, type Db, type Tx } from './db';
import { AppError, badRequest, conflict, forbidden, InsufficientFundsError, notFound } from './errors';
import { audit, type StaffActor } from './audit';
import { getConfig } from './config';
import { events } from './events';

/** Spending order for stakes: bonus first, so players keep as much returnable coin as possible. */
const STAKE_ORDER: WalletBucket[] = ['bonus', 'purchased', 'winnings'];
/** Order coins are taken for a return: winnings first. */
const RETURN_ORDER: WalletBucket[] = ['winnings', 'purchased'];

export function toWalletBalances(b: PlayerBalances, config: EconomyConfig): WalletBalances {
  const returnable = config.returnableBuckets.reduce((total, bucket) => total + b[bucket], 0);
  return {
    bonus: b.bonus,
    purchased: b.purchased,
    winnings: b.winnings,
    held: b.held,
    spendable: b.bonus + b.purchased + b.winnings,
    returnable,
  };
}

export async function getWallet(db: Db, playerId: string): Promise<WalletBalances> {
  return toWalletBalances(await getPlayerBalances(db, playerId), await getConfig());
}

const playerActor = (player: { id: string; name: string }): Actor => ({ type: 'player', id: player.id, name: player.name });
const staffLedgerActor = (staff: StaffActor): Actor => ({ type: 'staff', id: staff.id, name: staff.name });

// --- Signup bonus ---

export async function grantSignupBonus(tx: Tx, playerId: string, amount: number): Promise<void> {
  if (amount <= 0) return;
  await postTransaction(tx, {
    type: 'signup_bonus',
    idempotencyKey: `signup_bonus:${playerId}`,
    actor: SYSTEM_ACTOR,
    reference: { type: 'player', id: playerId },
    memo: 'Welcome bonus',
    postings: [
      { account: Accounts.issuance, amount: -amount },
      { account: Accounts.player(playerId, 'bonus'), amount },
    ],
  });
}

// --- Stakes, refunds and payouts (bingo hubs, Dama matches and Karta tables share one wallet) ---

export type StakeBreakdown = Record<WalletBucket, number>;

/** Where staked coins wait until a game is settled: a hub's, a Dama match's or a Karta table's escrow. */
export interface StakeTarget {
  escrow: AccountRef;
  reference: { type: 'hub' | 'dama' | 'karta'; id: string };
}

export const hubTarget = (hubId: string): StakeTarget => ({ escrow: Accounts.escrow(hubId), reference: { type: 'hub', id: hubId } });
export const damaTarget = (matchId: string): StakeTarget => ({
  escrow: Accounts.damaEscrow(matchId),
  reference: { type: 'dama', id: matchId },
});
export const kartaTarget = (tableId: string): StakeTarget => ({
  escrow: Accounts.kartaEscrow(tableId),
  reference: { type: 'karta', id: tableId },
});

export const stakeTotal = (b: StakeBreakdown | null | undefined): number => (b ? b.bonus + b.purchased + b.winnings : 0);

/**
 * Moves `amount` from the player's spendable buckets into `target`'s escrow, bonus
 * coins first. `key` makes the posting idempotent. Returns which buckets paid.
 */
export async function stakeInto(
  tx: Tx,
  player: { id: string; name: string },
  target: StakeTarget,
  key: string,
  amount: number,
  shortMessage: (amount: number, spendable: number) => string,
): Promise<StakeBreakdown> {
  await lockLedger(tx);
  const balances = await getPlayerBalances(tx, player.id);
  const spendable = balances.bonus + balances.purchased + balances.winnings;
  if (spendable < amount) throw new InsufficientFundsError(shortMessage(amount, spendable));
  const breakdown: StakeBreakdown = { bonus: 0, purchased: 0, winnings: 0 };
  let remaining = amount;
  for (const bucket of STAKE_ORDER) {
    const take = Math.min(balances[bucket], remaining);
    breakdown[bucket] = take;
    remaining -= take;
  }
  await postTransaction(tx, {
    type: 'stake',
    idempotencyKey: key,
    actor: playerActor(player),
    reference: target.reference,
    postings: [
      ...STAKE_ORDER.filter((b) => breakdown[b] > 0).map((b) => ({ account: Accounts.player(player.id, b), amount: -breakdown[b] })),
      { account: target.escrow, amount },
    ],
  });
  return breakdown;
}

/** Returns a stake from escrow to exactly the buckets it came from. */
export async function refundStake(
  tx: Tx,
  target: StakeTarget,
  key: string,
  playerId: string,
  breakdown: StakeBreakdown,
  actor: Actor,
  memo: string,
): Promise<void> {
  const total = stakeTotal(breakdown);
  if (total <= 0) return;
  await postTransaction(tx, {
    type: 'refund',
    idempotencyKey: key,
    actor,
    reference: target.reference,
    memo,
    postings: [
      { account: target.escrow, amount: -total },
      ...STAKE_ORDER.filter((b) => breakdown[b] > 0).map((b) => ({ account: Accounts.player(playerId, b), amount: breakdown[b] })),
    ],
  });
}

/** Pays winners from escrow (into winnings) and sends the house fee plus rounding remainder to the vault. */
export async function settleEscrow(
  tx: Tx,
  target: StakeTarget,
  key: string,
  pot: number,
  payouts: { playerId: string; amount: number }[],
  toVault: number,
  memo: string,
): Promise<void> {
  const paid = payouts.reduce((total, p) => total + p.amount, 0);
  if (paid + toVault !== pot) {
    throw new Error(`Settlement for ${target.reference.type} ${target.reference.id} does not add up (${paid} + ${toVault} != ${pot})`);
  }
  await postTransaction(tx, {
    type: 'payout',
    idempotencyKey: key,
    actor: SYSTEM_ACTOR,
    reference: target.reference,
    memo,
    postings: [
      { account: target.escrow, amount: -pot },
      ...payouts.filter((p) => p.amount > 0).map((p) => ({ account: Accounts.player(p.playerId, 'winnings'), amount: p.amount })),
      ...(toVault > 0 ? [{ account: Accounts.vault, amount: toVault }] : []),
    ],
  });
}

/** Moves `amount` from the player's buckets into the hub escrow. Returns which buckets paid. */
export const stakeIntoEscrow = (tx: Tx, player: { id: string; name: string }, hubId: string, entryId: string, amount: number) =>
  stakeInto(tx, player, hubTarget(hubId), `stake:${entryId}`, amount, (a, spendable) => `This hub's stake is ${a} coins, but you have ${spendable}.`);

/** Returns a seat's stake from escrow to exactly the buckets it came from. */
export const refundEntry = (
  tx: Tx,
  entry: { id: string; playerId: string; hubId: string; breakdown: StakeBreakdown },
  actor: Actor,
  memo: string,
) => refundStake(tx, hubTarget(entry.hubId), `refund:${entry.id}`, entry.playerId, entry.breakdown, actor, memo);

/** Settles a finished hub. */
export const settlePot = (tx: Tx, hubId: string, pot: number, payouts: { playerId: string; amount: number }[], toVault: number) =>
  settleEscrow(tx, hubTarget(hubId), `payout:${hubId}`, pot, payouts, toVault, 'Game settled');

// --- Coin requests ---

const REQUEST_COLUMNS = `r.id, r.player_id, p.name AS player_name, r.type, r.amount, r.status, r.payment_reference, r.note,
  r.admin_note, r.requires_super_admin, r.breakdown, r.created_at, r.reviewed_at, r.reviewed_by_name, r.ledger_tx_id`;

export const mapRequest = (r: any): CoinRequest => ({
  id: r.id,
  playerId: r.player_id,
  playerName: r.player_name,
  type: r.type,
  amount: num(r.amount),
  status: r.status,
  paymentReference: r.payment_reference,
  note: r.note,
  adminNote: r.admin_note,
  requiresSuperAdmin: r.requires_super_admin,
  breakdown: r.breakdown,
  createdAt: iso(r.created_at)!,
  reviewedAt: iso(r.reviewed_at),
  reviewedByName: r.reviewed_by_name,
  ledgerTxId: r.ledger_tx_id == null ? null : num(r.ledger_tx_id),
});

async function loadRequest(db: Db, id: string, lock = false): Promise<CoinRequest | null> {
  const { rows } = await db.query(
    `SELECT ${REQUEST_COLUMNS} FROM v2_coin_requests r JOIN v2_players p ON p.id = r.player_id WHERE r.id = $1 ${lock ? 'FOR UPDATE OF r' : ''}`,
    [id],
  );
  return rows[0] ? mapRequest(rows[0]) : null;
}

const cleanText = (value: unknown, max: number): string | null => {
  if (value == null) return null;
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!text) return null;
  if (text.length > max) throw badRequest('TEXT_TOO_LONG', `Text must be at most ${max} characters.`);
  return text;
};

const parseAmount = (value: unknown): number => {
  const amount = typeof value === 'string' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
    throw badRequest('INVALID_AMOUNT', 'Enter a whole number of coins greater than zero.');
  }
  return amount;
};

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

async function findByIdempotencyKey(db: Db, playerId: string, key: string | null) {
  if (!key) return null;
  const { rows } = await db.query(
    `SELECT ${REQUEST_COLUMNS} FROM v2_coin_requests r JOIN v2_players p ON p.id = r.player_id
      WHERE r.player_id = $1 AND r.idempotency_key = $2`,
    [playerId, key],
  );
  return rows[0] ? mapRequest(rows[0]) : null;
}

const idempotencyKeyOf = (value: unknown): string | null => {
  if (value == null || value === '') return null;
  const key = String(value);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw badRequest('INVALID_IDEMPOTENCY_KEY', 'Invalid request key.');
  return key;
};

/** A player asks to buy coins. Nothing moves until an admin approves. */
export async function createPurchaseRequest(
  player: { id: string; name: string },
  input: { amount: unknown; paymentReference?: unknown; note?: unknown; idempotencyKey?: unknown },
): Promise<CoinRequest> {
  const config = await getConfig();
  const amount = parseAmount(input.amount);
  const key = idempotencyKeyOf(input.idempotencyKey);
  const paymentReference = cleanText(input.paymentReference, 120);
  const note = cleanText(input.note, 500);
  if (amount < config.purchaseMin || amount > config.purchaseMax) {
    throw badRequest('AMOUNT_OUT_OF_RANGE', `You can buy between ${config.purchaseMin} and ${config.purchaseMax} coins per request.`, {
      min: config.purchaseMin,
      max: config.purchaseMax,
    });
  }

  const request = await withTransaction(async (tx) => {
    const existing = await findByIdempotencyKey(tx, player.id, key);
    if (existing) return existing;
    // Serialize this player's requests so limits cannot be raced.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`coin-requests:${player.id}`]);
    const { rows } = await tx.query(
      "SELECT count(*)::int AS n FROM v2_coin_requests WHERE player_id = $1 AND type = 'purchase' AND status = 'pending'",
      [player.id],
    );
    if (rows[0].n >= config.purchaseMaxPending) {
      throw conflict('TOO_MANY_PENDING', `You already have ${rows[0].n} pending purchase requests. Wait for them to be reviewed.`);
    }
    const { rows: inserted } = await tx.query(
      `INSERT INTO v2_coin_requests (player_id, type, amount, status, payment_reference, note, requires_super_admin, idempotency_key)
       VALUES ($1, 'purchase', $2, 'pending', $3, $4, $5, $6) RETURNING id`,
      [player.id, amount, paymentReference, note, config.purchaseSuperAdminAbove > 0 && amount > config.purchaseSuperAdminAbove, key],
    );
    return (await loadRequest(tx, inserted[0].id))!;
  });
  events.emit('wallet', player.id);
  return request;
}

/**
 * A player asks to return coins to the admin vault. The coins are moved to a
 * hold account immediately, so they cannot be staked while the request waits.
 * Only returnable buckets (winnings, and purchased if enabled) can be returned:
 * the signup bonus never leaves the game. A remark is required.
 */
export async function createReturnRequest(
  player: { id: string; name: string },
  input: { amount: unknown; note?: unknown; idempotencyKey?: unknown },
): Promise<CoinRequest> {
  const config = await getConfig();
  if (!config.returnsEnabled) throw forbidden('Returning coins is turned off right now.', 'RETURNS_DISABLED');
  const amount = parseAmount(input.amount);
  const key = idempotencyKeyOf(input.idempotencyKey);
  const note = cleanText(input.note, RETURN_REMARK_MAX_LENGTH);
  if (!note || note.length < RETURN_REMARK_MIN_LENGTH) {
    throw badRequest(
      'REMARK_REQUIRED',
      `Write a remark of at least ${RETURN_REMARK_MIN_LENGTH} characters (for example, how you want to receive the payment).`,
      { min: RETURN_REMARK_MIN_LENGTH },
    );
  }
  if (amount < config.returnMin || amount > config.returnMax) {
    throw badRequest('AMOUNT_OUT_OF_RANGE', `You can return between ${config.returnMin} and ${config.returnMax} coins per request.`, {
      min: config.returnMin,
      max: config.returnMax,
    });
  }

  const request = await withTransaction(async (tx) => {
    const existing = await findByIdempotencyKey(tx, player.id, key);
    if (existing) return existing;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`coin-requests:${player.id}`]);
    const { rows: pending } = await tx.query(
      "SELECT count(*)::int AS n FROM v2_coin_requests WHERE player_id = $1 AND type = 'return' AND status = 'pending'",
      [player.id],
    );
    if (pending[0].n >= config.returnMaxPending) {
      throw conflict('TOO_MANY_PENDING', 'You already have a pending return request. Wait for it to be reviewed.');
    }
    if (config.returnDailyLimit > 0) {
      const { rows } = await tx.query(
        `SELECT coalesce(sum(amount), 0) AS total FROM v2_coin_requests
          WHERE player_id = $1 AND type = 'return' AND status IN ('pending', 'approved') AND created_at > now() - interval '24 hours'`,
        [player.id],
      );
      const used = num(rows[0].total);
      if (used + amount > config.returnDailyLimit) {
        throw conflict(
          'DAILY_LIMIT',
          `You can return up to ${config.returnDailyLimit} coins per 24 hours (${Math.max(0, config.returnDailyLimit - used)} left).`,
          { remaining: Math.max(0, config.returnDailyLimit - used) },
        );
      }
    }

    await lockLedger(tx);
    const balances = await getPlayerBalances(tx, player.id);
    const order = RETURN_ORDER.filter((b) => config.returnableBuckets.includes(b));
    const returnable = order.reduce((total, b) => total + balances[b], 0);
    if (returnable < amount) {
      throw new InsufficientFundsError(
        `You can return up to ${returnable} coins. ${
          config.returnableBuckets.includes('purchased') ? 'Bonus coins' : 'Bonus and purchased coins'
        } cannot be returned.`,
      );
    }
    const breakdown: Partial<Record<WalletBucket, number>> = {};
    let remaining = amount;
    for (const bucket of order) {
      const take = Math.min(balances[bucket], remaining);
      if (take > 0) breakdown[bucket] = take;
      remaining -= take;
    }

    const { rows: inserted } = await tx.query(
      `INSERT INTO v2_coin_requests (player_id, type, amount, status, note, breakdown, requires_super_admin, idempotency_key)
       VALUES ($1, 'return', $2, 'pending', $3, $4::jsonb, $5, $6) RETURNING id`,
      [player.id, amount, note, JSON.stringify(breakdown), config.returnSuperAdminAbove > 0 && amount > config.returnSuperAdminAbove, key],
    );
    const requestId: string = inserted[0].id;
    const { txId } = await postTransaction(tx, {
      type: 'return_hold',
      idempotencyKey: `return_hold:${requestId}`,
      actor: playerActor(player),
      reference: { type: 'coin_request', id: requestId },
      memo: 'Return requested - coins on hold',
      postings: [
        ...Object.entries(breakdown).map(([bucket, value]) => ({
          account: Accounts.player(player.id, bucket as WalletBucket),
          amount: -value!,
        })),
        { account: Accounts.player(player.id, 'held'), amount },
      ],
    });
    await tx.query('UPDATE v2_coin_requests SET ledger_tx_id = $2 WHERE id = $1', [requestId, txId]);
    return (await loadRequest(tx, requestId))!;
  });
  events.emit('wallet', player.id);
  return request;
}

/** Releases held coins back to the buckets they came from. */
async function releaseHold(tx: Tx, request: CoinRequest, actor: Actor, memo: string): Promise<number> {
  const breakdown = request.breakdown ?? {};
  const { txId } = await postTransaction(tx, {
    type: 'return_release',
    idempotencyKey: `return_release:${request.id}`,
    actor,
    reference: { type: 'coin_request', id: request.id },
    memo,
    postings: [
      { account: Accounts.player(request.playerId, 'held'), amount: -request.amount },
      ...Object.entries(breakdown).map(([bucket, value]) => ({
        account: Accounts.player(request.playerId, bucket as WalletBucket),
        amount: value!,
      })),
    ],
  });
  return txId;
}

/** The player withdraws their own pending request. */
export async function cancelOwnRequest(player: { id: string; name: string }, requestId: string): Promise<CoinRequest> {
  if (!isUuid(requestId)) throw notFound('Request not found.');
  const result = await withTransaction(async (tx) => {
    const request = await loadRequest(tx, requestId, true);
    if (!request || request.playerId !== player.id) throw notFound('Request not found.');
    if (request.status !== 'pending') throw conflict('NOT_PENDING', 'This request was already reviewed.');
    let txId: number | null = null;
    if (request.type === 'return') txId = await releaseHold(tx, request, playerActor(player), 'Return cancelled by player');
    await tx.query("UPDATE v2_coin_requests SET status = 'cancelled', reviewed_at = now() WHERE id = $1", [requestId]);
    if (txId) await tx.query('UPDATE v2_coin_requests SET ledger_tx_id = $2 WHERE id = $1', [requestId, txId]);
    return (await loadRequest(tx, requestId))!;
  });
  events.emit('wallet', player.id);
  return result;
}

/**
 * An admin approves or rejects a request.
 *   purchase approved: new coins are issued into the player's purchased bucket.
 *   return approved:   held coins move to the admin vault.
 *   return rejected:   held coins go back to the buckets they came from.
 */
export async function reviewRequest(
  staff: StaffActor,
  requestId: string,
  decision: 'approve' | 'reject',
  adminNote: unknown,
): Promise<CoinRequest> {
  if (!isUuid(requestId)) throw notFound('Request not found.');
  const note = cleanText(adminNote, 500);
  if (decision === 'reject' && !note) throw badRequest('NOTE_REQUIRED', 'Give the player a reason for the rejection.');

  const result = await withTransaction(async (tx) => {
    const request = await loadRequest(tx, requestId, true);
    if (!request) throw notFound('Request not found.');
    if (request.status !== 'pending') throw conflict('NOT_PENDING', `This request is already ${request.status}.`);
    if (request.requiresSuperAdmin && staff.role !== 'super_admin') {
      throw forbidden('Requests of this size must be reviewed by a Super Admin.', 'SUPER_ADMIN_REQUIRED');
    }
    const { rows: playerRows } = await tx.query('SELECT status FROM v2_players WHERE id = $1', [request.playerId]);
    if (decision === 'approve' && request.type === 'purchase' && playerRows[0]?.status !== 'active') {
      throw conflict('PLAYER_SUSPENDED', 'This player is suspended. Reactivate the account or reject the request.');
    }

    const actor = staffLedgerActor(staff);
    let txId: number | null = null;
    if (decision === 'approve' && request.type === 'purchase') {
      ({ txId } = await postTransaction(tx, {
        type: 'purchase',
        idempotencyKey: `purchase:${request.id}`,
        actor,
        reference: { type: 'coin_request', id: request.id },
        memo: request.paymentReference ? `Purchase approved (payment ref ${request.paymentReference})` : 'Purchase approved',
        postings: [
          { account: Accounts.issuance, amount: -request.amount },
          { account: Accounts.player(request.playerId, 'purchased'), amount: request.amount },
        ],
      }));
    } else if (decision === 'approve' && request.type === 'return') {
      ({ txId } = await postTransaction(tx, {
        type: 'return_settle',
        idempotencyKey: `return_settle:${request.id}`,
        actor,
        reference: { type: 'coin_request', id: request.id },
        memo: 'Return approved - coins moved to the admin vault',
        postings: [
          { account: Accounts.player(request.playerId, 'held'), amount: -request.amount },
          { account: Accounts.vault, amount: request.amount },
        ],
      }));
    } else if (decision === 'reject' && request.type === 'return') {
      txId = await releaseHold(tx, request, actor, 'Return rejected - coins released');
    }

    await tx.query(
      `UPDATE v2_coin_requests SET status = $2, admin_note = $3, reviewed_at = now(), reviewed_by_id = $4,
         reviewed_by_name = $5, ledger_tx_id = coalesce($6, ledger_tx_id) WHERE id = $1`,
      [request.id, decision === 'approve' ? 'approved' : 'rejected', note, staff.id, staff.name, txId],
    );
    await audit(tx, staff, `request.${decision}`, 'coin_request', request.id, {
      type: request.type,
      amount: request.amount,
      playerId: request.playerId,
      playerName: request.playerName,
      note,
    });
    return (await loadRequest(tx, request.id))!;
  });

  events.emit('wallet', result.playerId);
  events.emit('notify', result.playerId, decision === 'approve' ? 'request_approved' : 'request_rejected', {
    type: result.type,
    amount: result.amount,
    note: result.adminNote ?? '',
  }, { requestId: result.id });
  return result;
}

/**
 * Super Admin correction. Credits come from the issuance account (new coins) or
 * the vault; debits go to the vault. Always recorded with a reason.
 */
export async function adjustBalance(
  staff: StaffActor,
  playerId: string,
  input: { bucket: unknown; amount: unknown; reason: unknown; source?: unknown },
): Promise<WalletBalances> {
  if (staff.role !== 'super_admin') throw forbidden('Only a Super Admin can adjust balances.');
  if (!isUuid(playerId)) throw notFound('Player not found.');
  const bucket = input.bucket as WalletBucket;
  if (!['bonus', 'purchased', 'winnings'].includes(bucket)) throw badRequest('INVALID_BUCKET', 'Choose bonus, purchased or winnings.');
  const amount = typeof input.amount === 'string' ? Number(input.amount) : input.amount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 1_000_000_000) {
    throw badRequest('INVALID_AMOUNT', 'Enter a non-zero whole number of coins.');
  }
  const reason = cleanText(input.reason, 500);
  if (!reason || reason.length < 5) throw badRequest('REASON_REQUIRED', 'Explain the adjustment (at least 5 characters).');
  const source = input.source === 'vault' ? 'vault' : 'issuance';

  await withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT name FROM v2_players WHERE id = $1', [playerId]);
    if (!rows[0]) throw notFound('Player not found.');
    const counterpart = amount > 0 && source === 'issuance' ? Accounts.issuance : Accounts.vault;
    const { txId } = await postTransaction(tx, {
      type: 'adjustment',
      actor: staffLedgerActor(staff),
      reference: { type: 'player', id: playerId },
      memo: reason,
      postings: [
        { account: counterpart, amount: -amount },
        { account: Accounts.player(playerId, bucket), amount },
      ],
    });
    await audit(tx, staff, 'balance.adjust', 'player', playerId, {
      playerName: rows[0].name,
      bucket,
      amount,
      source: amount > 0 ? source : 'vault',
      reason,
      ledgerTxId: txId,
    });
  });
  events.emit('wallet', playerId);
  events.emit('notify', playerId, 'balance_adjusted', { amount, reason });
  return getWallet(pool(), playerId);
}

/** Super Admin adds newly issued coins to the vault (e.g. to fund promotions). */
export async function mintToVault(staff: StaffActor, input: { amount: unknown; reason: unknown }): Promise<number> {
  if (staff.role !== 'super_admin') throw forbidden('Only a Super Admin can issue coins.');
  const amount = parseAmount(input.amount);
  if (amount > 1_000_000_000) throw badRequest('INVALID_AMOUNT', 'Amount is too large.');
  const reason = cleanText(input.reason, 500);
  if (!reason || reason.length < 5) throw badRequest('REASON_REQUIRED', 'Explain why coins are issued (at least 5 characters).');
  return withTransaction(async (tx) => {
    const { txId } = await postTransaction(tx, {
      type: 'vault_mint',
      actor: staffLedgerActor(staff),
      memo: reason,
      postings: [
        { account: Accounts.issuance, amount: -amount },
        { account: Accounts.vault, amount },
      ],
    });
    await audit(tx, staff, 'vault.mint', 'vault', 'system:vault', { amount, reason, ledgerTxId: txId });
    return txId;
  });
}

// --- Statements ---

const bucketOfCode = (code: string): WalletBucket | 'held' => code.split(':')[2] as WalletBucket | 'held';

/** A player's own coin movements, newest first, grouped per ledger transaction. */
export async function listMovements(playerId: string, cursor: unknown, limit = 30): Promise<Paged<WalletMovement>> {
  const before = cursor ? Number(cursor) : null;
  if (before !== null && !Number.isSafeInteger(before)) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
  const { rows } = await pool().query(
    `SELECT t.id, t.tx_type, t.created_at, t.memo, t.reference_type, t.reference_id,
            json_agg(json_build_object('code', a.code, 'amount', e.amount)) AS entries
       FROM v2_ledger_tx t
       JOIN v2_ledger_entries e ON e.tx_id = t.id
       JOIN v2_accounts a ON a.id = e.account_id
      WHERE a.owner_type = 'player' AND a.owner_id = $1 ${before ? 'AND t.id < $3' : ''}
      GROUP BY t.id
      ORDER BY t.id DESC
      LIMIT $2`,
    before ? [playerId, limit + 1, before] : [playerId, limit + 1],
  );
  const items = rows.slice(0, limit).map((row): WalletMovement => {
    const buckets: WalletMovement['buckets'] = {};
    let amount = 0;
    for (const entry of row.entries as { code: string; amount: string | number }[]) {
      const bucket = bucketOfCode(entry.code);
      const value = num(entry.amount);
      buckets[bucket] = (buckets[bucket] ?? 0) + value;
      amount += value;
    }
    return {
      txId: num(row.id),
      type: row.tx_type,
      createdAt: iso(row.created_at)!,
      amount,
      buckets,
      memo: row.memo,
      referenceType: row.reference_type,
      referenceId: row.reference_id,
    };
  });
  return { items, nextCursor: rows.length > limit ? String(items[items.length - 1].txId) : null };
}

export async function listOwnRequests(playerId: string): Promise<CoinRequest[]> {
  const { rows } = await pool().query(
    `SELECT ${REQUEST_COLUMNS} FROM v2_coin_requests r JOIN v2_players p ON p.id = r.player_id
      WHERE r.player_id = $1 ORDER BY r.created_at DESC LIMIT 50`,
    [playerId],
  );
  return rows.map(mapRequest);
}

export async function listRequestsForAdmin(filter: { status?: unknown; type?: unknown; playerId?: unknown; cursor?: unknown }): Promise<Paged<CoinRequest>> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const status = filter.status && filter.status !== 'all' ? String(filter.status) : null;
  if (status) {
    if (!['pending', 'approved', 'rejected', 'cancelled'].includes(status)) throw badRequest('INVALID_FILTER', 'Invalid status.');
    params.push(status);
    conditions.push(`r.status = $${params.length}`);
  }
  if (filter.type && filter.type !== 'all') {
    if (!['purchase', 'return'].includes(String(filter.type))) throw badRequest('INVALID_FILTER', 'Invalid type.');
    params.push(String(filter.type));
    conditions.push(`r.type = $${params.length}`);
  }
  if (filter.playerId) {
    if (!isUuid(String(filter.playerId))) throw badRequest('INVALID_FILTER', 'Invalid player.');
    params.push(String(filter.playerId));
    conditions.push(`r.player_id = $${params.length}`);
  }
  if (filter.cursor) {
    const date = new Date(String(filter.cursor));
    if (Number.isNaN(date.getTime())) throw badRequest('INVALID_CURSOR', 'Invalid cursor.');
    params.push(date);
    conditions.push(status === 'pending' ? `r.created_at > $${params.length}` : `r.created_at < $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  // Pending requests are a queue (oldest first); everything else is history (newest first).
  const order = status === 'pending' ? 'ASC' : 'DESC';
  const { rows } = await pool().query(
    `SELECT ${REQUEST_COLUMNS} FROM v2_coin_requests r JOIN v2_players p ON p.id = r.player_id
      ${where} ORDER BY r.created_at ${order} LIMIT 51`,
    params,
  );
  const items = rows.slice(0, 50).map(mapRequest);
  return { items, nextCursor: rows.length > 50 ? items[items.length - 1].createdAt : null };
}

export { AppError };
