// Double-entry coin ledger.
//
// Every coin movement is one ledger transaction made of two or more entries that
// sum to zero. Coins enter circulation only from the `system:issuance` account
// (whose negative balance is the total supply ever issued), so every coin a
// player holds can be traced back to a signup bonus, an approved purchase or a
// Super Admin credit - there is no other source.
//
// Writes are serialized with a transaction-scoped advisory lock. That keeps the
// HMAC chain linear (each transaction signs the previous one's hash) and makes
// balance checks race-free without row-lock ordering.
import crypto from 'crypto';
import type { AccountKind, IntegrityReport, LedgerTxType } from '../../v2/shared/types';
import type { WalletBucket } from '../../v2/shared/config';
import { MAX_COIN_AMOUNT } from '../../v2/shared/config';
import { num, pool, type Db, type Tx } from './db';
import { AppError } from './errors';

// --- Accounts ---

export interface AccountRef {
  code: string;
  ownerType: 'player' | 'system' | 'hub' | 'dama' | 'karta';
  ownerId: string | null;
  kind: AccountKind;
  allowNegative?: boolean;
}

export const Accounts = {
  player: (playerId: string, kind: WalletBucket | 'held'): AccountRef => ({
    code: `player:${playerId}:${kind}`,
    ownerType: 'player',
    ownerId: playerId,
    kind,
  }),
  escrow: (hubId: string): AccountRef => ({ code: `hub:${hubId}:escrow`, ownerType: 'hub', ownerId: hubId, kind: 'escrow' }),
  damaEscrow: (matchId: string): AccountRef => ({ code: `dama:${matchId}:escrow`, ownerType: 'dama', ownerId: matchId, kind: 'escrow' }),
  kartaEscrow: (tableId: string): AccountRef => ({ code: `karta:${tableId}:escrow`, ownerType: 'karta', ownerId: tableId, kind: 'escrow' }),
  issuance: { code: 'system:issuance', ownerType: 'system', ownerId: null, kind: 'issuance', allowNegative: true } as AccountRef,
  vault: { code: 'system:vault', ownerType: 'system', ownerId: null, kind: 'vault' } as AccountRef,
};

export interface Actor {
  type: 'system' | 'player' | 'staff';
  id: string | null;
  name: string | null;
}

export const SYSTEM_ACTOR: Actor = { type: 'system', id: null, name: 'system' };

export interface Posting {
  account: AccountRef;
  amount: number;
}

// --- Signing keys ---

const GENESIS_HASH = '0'.repeat(64);
const LEDGER_LOCK = 0x6c65_6467; // "ledg"
const DEV_SECRET = 'bingo-night-development-ledger-key';

interface SigningKey {
  id: string;
  secret: Buffer;
}

let keys: { current: SigningKey; all: Map<string, SigningKey>; devKeyId: string } | null = null;

/** Test hook: re-read the signing secrets from the environment. */
export const resetSigningKeys = () => {
  keys = null;
};

const makeKey = (secret: string): SigningKey => ({
  id: crypto.createHash('sha256').update(secret).digest('hex').slice(0, 12),
  secret: Buffer.from(secret),
});

/**
 * LEDGER_SECRET signs new transactions. Older secrets listed (comma-separated)
 * in LEDGER_PREVIOUS_SECRETS still verify old ones, which allows key rotation.
 * Set LEDGER_SECRET once and keep it: without it the integrity check cannot
 * tell your transactions from forged ones.
 */
function signingKeys() {
  if (!keys) {
    const configured = process.env.LEDGER_SECRET || process.env.SESSION_SECRET;
    if (!configured) {
      console.warn(
        '[v2] LEDGER_SECRET is not set - signing the coin ledger with a development key. Set LEDGER_SECRET before real use.',
      );
    }
    const current = makeKey(configured || DEV_SECRET);
    const all = new Map<string, SigningKey>([[current.id, current]]);
    for (const secret of (process.env.LEDGER_PREVIOUS_SECRETS ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const key = makeKey(secret);
      all.set(key.id, key);
    }
    // Transactions written before a secret was configured stay verifiable, but
    // only as the start of the chain (see verifyLedger): the development key is
    // public, so it must not be able to sign anything after a real key was used.
    const dev = makeKey(DEV_SECRET);
    if (!all.has(dev.id)) all.set(dev.id, dev);
    keys = { current, all, devKeyId: dev.id };
  }
  return keys;
}

interface CanonicalTx {
  id: number;
  type: string;
  idempotencyKey: string | null;
  referenceType: string | null;
  referenceId: string | null;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  memo: string | null;
  createdAt: string;
  prevHash: string;
  entries: [string, number][]; // [account code, amount], sorted by code
}

const canonical = (tx: CanonicalTx) =>
  JSON.stringify([
    tx.id,
    tx.type,
    tx.idempotencyKey,
    tx.referenceType,
    tx.referenceId,
    tx.actorType,
    tx.actorId,
    tx.actorName,
    tx.memo,
    tx.createdAt,
    tx.prevHash,
    tx.entries,
  ]);

const signTx = (key: SigningKey, tx: CanonicalTx) =>
  crypto.createHmac('sha256', key.secret).update(canonical(tx)).digest('hex');

// --- Writing ---

/** Takes the ledger write lock for the rest of the transaction. Call before reading balances you will act on. */
export async function lockLedger(tx: Tx): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock($1)', [LEDGER_LOCK]);
}

export interface PostInput {
  type: LedgerTxType;
  postings: Posting[];
  actor: Actor;
  idempotencyKey?: string;
  reference?: { type: string; id: string };
  memo?: string;
}

/**
 * Records one balanced ledger transaction inside the caller's DB transaction.
 * With an idempotency key, repeating the same operation returns the original
 * transaction instead of moving coins twice.
 */
export async function postTransaction(tx: Tx, input: PostInput): Promise<{ txId: number; duplicate: boolean }> {
  // Merge postings per account and validate.
  const merged = new Map<string, Posting>();
  for (const posting of input.postings) {
    if (!Number.isSafeInteger(posting.amount) || Math.abs(posting.amount) > MAX_COIN_AMOUNT * 100) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Invalid coin amount.');
    }
    const existing = merged.get(posting.account.code);
    merged.set(posting.account.code, { account: posting.account, amount: (existing?.amount ?? 0) + posting.amount });
  }
  const postings = [...merged.values()].filter((p) => p.amount !== 0).sort((a, b) => (a.account.code < b.account.code ? -1 : 1));
  if (postings.length < 2) throw new Error(`Ledger transaction "${input.type}" needs at least two non-zero postings`);
  const sum = postings.reduce((total, p) => total + p.amount, 0);
  if (sum !== 0) throw new Error(`Ledger transaction "${input.type}" is unbalanced (sum ${sum})`);

  await lockLedger(tx);

  if (input.idempotencyKey) {
    const { rows } = await tx.query('SELECT id FROM v2_ledger_tx WHERE idempotency_key = $1', [input.idempotencyKey]);
    if (rows[0]) return { txId: num(rows[0].id), duplicate: true };
  }

  // Make sure every account exists (accounts are created lazily, always at zero).
  const values: string[] = [];
  const params: unknown[] = [];
  postings.forEach((p, i) => {
    values.push(`($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}, $${i * 5 + 5})`);
    params.push(p.account.code, p.account.ownerType, p.account.ownerId, p.account.kind, p.account.allowNegative ?? false);
  });
  await tx.query(
    `INSERT INTO v2_accounts (code, owner_type, owner_id, kind, allow_negative) VALUES ${values.join(', ')}
     ON CONFLICT (code) DO NOTHING`,
    params,
  );
  const { rows: accountRows } = await tx.query('SELECT id, code FROM v2_accounts WHERE code = ANY($1)', [
    postings.map((p) => p.account.code),
  ]);
  const accountIds = new Map<string, number>(accountRows.map((r) => [r.code as string, num(r.id)]));

  const { rows: last } = await tx.query('SELECT hash FROM v2_ledger_tx ORDER BY id DESC LIMIT 1');
  const prevHash: string = last[0]?.hash ?? GENESIS_HASH;
  const { rows: seq } = await tx.query("SELECT nextval('v2_ledger_tx_id_seq') AS id");
  const id = num(seq[0].id);
  const createdAt = new Date().toISOString();
  const key = signingKeys().current;

  const record: CanonicalTx = {
    id,
    type: input.type,
    idempotencyKey: input.idempotencyKey ?? null,
    referenceType: input.reference?.type ?? null,
    referenceId: input.reference?.id ?? null,
    actorType: input.actor.type,
    actorId: input.actor.id,
    actorName: input.actor.name,
    memo: input.memo ?? null,
    createdAt,
    prevHash,
    entries: postings.map((p) => [p.account.code, p.amount]),
  };
  const hash = signTx(key, record);

  await tx.query(
    `INSERT INTO v2_ledger_tx (id, tx_type, idempotency_key, reference_type, reference_id, actor_type, actor_id,
       actor_name, memo, created_at, key_id, prev_hash, hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id,
      record.type,
      record.idempotencyKey,
      record.referenceType,
      record.referenceId,
      record.actorType,
      record.actorId,
      record.actorName,
      record.memo,
      createdAt,
      key.id,
      prevHash,
      hash,
    ],
  );

  const entryValues: string[] = [];
  const entryParams: unknown[] = [];
  postings.forEach((p, i) => {
    // balance_after is overwritten by the trigger; 0 is a placeholder.
    entryValues.push(`($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3}, 0)`);
    entryParams.push(id, accountIds.get(p.account.code), p.amount);
  });
  await tx.query(
    `INSERT INTO v2_ledger_entries (tx_id, account_id, amount, balance_after) VALUES ${entryValues.join(', ')}`,
    entryParams,
  );

  return { txId: id, duplicate: false };
}

// --- Reading ---

export interface PlayerBalances {
  bonus: number;
  purchased: number;
  winnings: number;
  held: number;
}

export async function getPlayerBalances(db: Db, playerId: string): Promise<PlayerBalances> {
  const { rows } = await db.query(
    "SELECT kind, balance FROM v2_accounts WHERE owner_type = 'player' AND owner_id = $1",
    [playerId],
  );
  const balances: PlayerBalances = { bonus: 0, purchased: 0, winnings: 0, held: 0 };
  for (const row of rows) {
    if (row.kind in balances) balances[row.kind as keyof PlayerBalances] = num(row.balance);
  }
  return balances;
}

export async function getAccountBalance(db: Db, code: string): Promise<number> {
  const { rows } = await db.query('SELECT balance FROM v2_accounts WHERE code = $1', [code]);
  return num(rows[0]?.balance ?? 0);
}

// --- Integrity verification ---

const BATCH = 2000;

/**
 * Re-verifies the whole ledger: the HMAC chain, that every transaction balances,
 * that every stored running balance and account balance matches its entries,
 * that the books sum to zero, and that held/escrow balances match the pending
 * requests and live hubs they belong to.
 */
export async function verifyLedger(): Promise<IntegrityReport> {
  const started = Date.now();
  const problems: string[] = [];
  const report = (msg: string) => {
    if (problems.length < 200) problems.push(msg);
  };
  const { all, devKeyId } = signingKeys();
  let realKeySeen = false;
  const db = pool();

  const { rows: accountRows } = await db.query('SELECT id, code, kind, balance, allow_negative FROM v2_accounts');
  const accountById = new Map<number, { code: string; balance: number; allowNegative: boolean; running: number }>();
  let booksTotal = 0;
  for (const row of accountRows) {
    const balance = num(row.balance);
    booksTotal += balance;
    accountById.set(num(row.id), { code: row.code, balance, allowNegative: row.allow_negative, running: 0 });
    if (!row.allow_negative && balance < 0) report(`Account ${row.code} is negative (${balance}).`);
  }
  if (booksTotal !== 0) report(`The books do not balance: all accounts sum to ${booksTotal} instead of 0.`);

  let prevHash = GENESIS_HASH;
  let lastTxId = 0;
  let transactions = 0;
  let entries = 0;
  for (;;) {
    const { rows: txRows } = await db.query(
      `SELECT * FROM v2_ledger_tx WHERE id > $1 ORDER BY id LIMIT ${BATCH}`,
      [lastTxId],
    );
    if (txRows.length === 0) break;
    const ids = txRows.map((r) => num(r.id));
    const { rows: entryRows } = await db.query(
      `SELECT e.id, e.tx_id, e.account_id, e.amount, e.balance_after, a.code
         FROM v2_ledger_entries e JOIN v2_accounts a ON a.id = e.account_id
        WHERE e.tx_id = ANY($1) ORDER BY e.id`,
      [ids],
    );
    const byTx = new Map<number, typeof entryRows>();
    for (const entry of entryRows) {
      const list = byTx.get(num(entry.tx_id)) ?? [];
      list.push(entry);
      byTx.set(num(entry.tx_id), list);
    }

    for (const row of txRows) {
      const id = num(row.id);
      transactions++;
      const txEntries = byTx.get(id) ?? [];
      entries += txEntries.length;

      if (row.prev_hash !== prevHash) report(`Transaction ${id} does not link to the previous transaction (chain broken).`);
      if (row.key_id === devKeyId) {
        if (realKeySeen) report(`Transaction ${id} is signed with the public development key after LEDGER_SECRET was set (forged).`);
      } else {
        realKeySeen = true;
      }
      const key = all.get(row.key_id);
      if (!key) {
        report(`Transaction ${id} was signed with an unknown key (${row.key_id}).`);
      } else {
        const expected = signTx(key, {
          id,
          type: row.tx_type,
          idempotencyKey: row.idempotency_key,
          referenceType: row.reference_type,
          referenceId: row.reference_id,
          actorType: row.actor_type,
          actorId: row.actor_id,
          actorName: row.actor_name,
          memo: row.memo,
          createdAt: new Date(row.created_at).toISOString(),
          prevHash: row.prev_hash,
          entries: txEntries
            .map((e) => [e.code as string, num(e.amount)] as [string, number])
            .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
        });
        if (expected !== row.hash) report(`Transaction ${id} (${row.tx_type}) was altered: its signature does not match.`);
      }
      prevHash = row.hash;

      if (txEntries.length < 2) report(`Transaction ${id} has fewer than two entries.`);
      const sum = txEntries.reduce((total, e) => total + num(e.amount), 0);
      if (sum !== 0) report(`Transaction ${id} is unbalanced (sum ${sum}).`);

      for (const entry of txEntries) {
        const account = accountById.get(num(entry.account_id));
        if (!account) {
          report(`Entry ${entry.id} points to a missing account.`);
          continue;
        }
        account.running += num(entry.amount);
        if (account.running !== num(entry.balance_after)) {
          report(`Entry ${entry.id} on ${account.code}: stored running balance ${entry.balance_after}, expected ${account.running}.`);
          account.running = num(entry.balance_after);
        }
      }
    }
    lastTxId = ids[ids.length - 1];
  }

  for (const account of accountById.values()) {
    if (account.running !== account.balance) {
      report(`Account ${account.code}: balance ${account.balance} does not match its entries (${account.running}).`);
    }
  }

  // Held coins must equal pending return requests, per player.
  const { rows: heldMismatch } = await db.query(`
    SELECT a.owner_id, a.balance, coalesce(r.pending, 0) AS pending
      FROM v2_accounts a
      LEFT JOIN (SELECT player_id::text AS player_id, sum(amount) AS pending FROM v2_coin_requests
                  WHERE type = 'return' AND status = 'pending' GROUP BY player_id) r ON r.player_id = a.owner_id
     WHERE a.kind = 'held' AND a.balance <> coalesce(r.pending, 0)`);
  for (const row of heldMismatch) {
    report(`Player ${row.owner_id}: held ${row.balance} coins but pending returns total ${row.pending}.`);
  }

  // Escrow must equal the stakes of live seats; finished/cancelled hubs must be empty.
  const { rows: escrowMismatch } = await db.query(`
    SELECT h.id, h.status, a.balance, coalesce(e.staked, 0) AS staked
      FROM v2_accounts a
      JOIN v2_hubs h ON a.owner_type = 'hub' AND h.id::text = a.owner_id
      LEFT JOIN (SELECT hub_id, sum(stake_bonus + stake_purchased + stake_winnings) AS staked
                   FROM v2_hub_entries WHERE status = 'active' GROUP BY hub_id) e ON e.hub_id = h.id
     WHERE a.kind = 'escrow' AND a.balance <> CASE WHEN h.status IN ('waiting', 'running') THEN coalesce(e.staked, 0) ELSE 0 END`);
  for (const row of escrowMismatch) {
    report(`Hub ${row.id} (${row.status}): escrow holds ${row.balance} coins, expected ${row.status === 'waiting' || row.status === 'running' ? row.staked : 0}.`);
  }

  // A Dama escrow holds the stakes of the seats taken while the match is open or running.
  const { rows: damaMismatch } = await db.query(`
    SELECT m.id, m.status, a.balance, x.expected
      FROM v2_accounts a
      JOIN v2_dama_matches m ON a.owner_type = 'dama' AND m.id::text = a.owner_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN m.status IN ('waiting', 'active') THEN
                 coalesce((SELECT sum(value::bigint) FROM jsonb_each_text(coalesce(m.light_stake, '{}'::jsonb))), 0) +
                 coalesce((SELECT sum(value::bigint) FROM jsonb_each_text(coalesce(m.dark_stake, '{}'::jsonb))), 0)
               ELSE 0 END AS expected) x
     WHERE a.kind = 'escrow' AND a.balance <> x.expected`);
  for (const row of damaMismatch) {
    report(`Dama match ${row.id} (${row.status}): escrow holds ${row.balance} coins, expected ${row.expected}.`);
  }

  // A Karta escrow holds the stakes of everyone who took a seat (including players who
  // left a running game) while the table is open or running.
  const { rows: kartaMismatch } = await db.query(`
    SELECT t.id, t.status, a.balance, x.expected
      FROM v2_accounts a
      JOIN v2_karta_tables t ON a.owner_type = 'karta' AND t.id::text = a.owner_id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN t.status IN ('waiting', 'active') THEN
                 coalesce((SELECT sum(coalesce((s.stake->>'bonus')::bigint, 0) + coalesce((s.stake->>'purchased')::bigint, 0)
                                    + coalesce((s.stake->>'winnings')::bigint, 0))
                             FROM v2_karta_seats s WHERE s.table_id = t.id), 0)
               ELSE 0 END AS expected) x
     WHERE a.kind = 'escrow' AND a.balance <> x.expected`);
  for (const row of kartaMismatch) {
    report(`Karta table ${row.id} (${row.status}): escrow holds ${row.balance} coins, expected ${row.expected}.`);
  }

  const result: IntegrityReport = {
    ok: problems.length === 0,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    transactions,
    entries,
    accounts: accountById.size,
    problems,
  };
  await db
    .query('INSERT INTO v2_integrity_checks (ok, report) VALUES ($1, $2::jsonb)', [result.ok, JSON.stringify(result)])
    .catch((err) => console.error('[v2] Could not store integrity report:', err.message));
  return result;
}
