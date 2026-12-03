// The coin ledger's guarantees, tested against a real PostgreSQL database.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, useTestDatabase } from './helpers';
import { Accounts, getPlayerBalances, postTransaction, resetSigningKeys, SYSTEM_ACTOR, verifyLedger } from '../../server/v2/ledger';
import { withTransaction } from '../../server/v2/db';
import { InsufficientFundsError } from '../../server/v2/errors';

before(() => useTestDatabase('bingo_night_test_ledger'));
after(() => closeTestDatabase());

let playerCount = 0;
async function newPlayer(): Promise<string> {
  const name = `ledger-player-${++playerCount}`;
  const { rows } = await db().query(
    "INSERT INTO v2_players (name, name_key, password_hash) VALUES ($1, $1, 'x') RETURNING id",
    [name],
  );
  return rows[0].id;
}

const issue = (playerId: string, amount: number, key?: string) =>
  withTransaction((tx) =>
    postTransaction(tx, {
      type: 'signup_bonus',
      actor: SYSTEM_ACTOR,
      idempotencyKey: key,
      postings: [
        { account: Accounts.issuance, amount: -amount },
        { account: Accounts.player(playerId, 'bonus'), amount },
      ],
    }),
  );

test('a balanced transaction moves coins and records running balances', async () => {
  const id = await newPlayer();
  await issue(id, 100);
  await issue(id, 50);
  assert.equal((await getPlayerBalances(db(), id)).bonus, 150);
  const { rows } = await db().query(
    `SELECT e.balance_after FROM v2_ledger_entries e JOIN v2_accounts a ON a.id = e.account_id
      WHERE a.code = $1 ORDER BY e.id`,
    [Accounts.player(id, 'bonus').code],
  );
  assert.deepEqual(rows.map((r) => Number(r.balance_after)), [100, 150]);
});

test('unbalanced or single-sided postings are refused', async () => {
  const id = await newPlayer();
  await assert.rejects(
    withTransaction((tx) =>
      postTransaction(tx, {
        type: 'adjustment',
        actor: SYSTEM_ACTOR,
        postings: [
          { account: Accounts.issuance, amount: -100 },
          { account: Accounts.player(id, 'bonus'), amount: 99 },
        ],
      }),
    ),
    /unbalanced/,
  );
  await assert.rejects(
    withTransaction((tx) =>
      postTransaction(tx, {
        type: 'adjustment',
        actor: SYSTEM_ACTOR,
        postings: [{ account: Accounts.player(id, 'bonus'), amount: 0 }, { account: Accounts.vault, amount: 0 }],
      }),
    ),
    /at least two/,
  );
});

test('spending more than the balance is rejected by the database', async () => {
  const id = await newPlayer();
  await issue(id, 30);
  await assert.rejects(
    withTransaction((tx) =>
      postTransaction(tx, {
        type: 'stake',
        actor: SYSTEM_ACTOR,
        postings: [
          { account: Accounts.player(id, 'bonus'), amount: -31 },
          { account: Accounts.vault, amount: 31 },
        ],
      }),
    ),
    (err) => err instanceof InsufficientFundsError,
  );
  assert.equal((await getPlayerBalances(db(), id)).bonus, 30);
});

test('an idempotency key makes a repeated operation a no-op', async () => {
  const id = await newPlayer();
  const first = await issue(id, 100, `bonus-${id}`);
  const second = await issue(id, 100, `bonus-${id}`);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.txId, first.txId);
  assert.equal((await getPlayerBalances(db(), id)).bonus, 100);
});

test('balances cannot be edited directly', async () => {
  const id = await newPlayer();
  await issue(id, 10);
  await assert.rejects(
    db().query('UPDATE v2_accounts SET balance = 1000000 WHERE code = $1', [Accounts.player(id, 'bonus').code]),
    /only change through ledger entries/,
  );
  await assert.rejects(
    db().query("INSERT INTO v2_accounts (code, owner_type, kind, balance) VALUES ('player:x:bonus', 'player', 'bonus', 500)"),
    /must start at zero/,
  );
  await assert.rejects(db().query('DELETE FROM v2_accounts WHERE code = $1', [Accounts.player(id, 'bonus').code]), /append-only/);
});

test('ledger history is append-only', async () => {
  const id = await newPlayer();
  await issue(id, 10);
  await assert.rejects(db().query('UPDATE v2_ledger_entries SET amount = amount * 2'), /append-only/);
  await assert.rejects(db().query("UPDATE v2_ledger_tx SET memo = 'edited'"), /append-only/);
  await assert.rejects(db().query('DELETE FROM v2_ledger_tx'), /append-only/);
  await assert.rejects(db().query('TRUNCATE v2_ledger_entries CASCADE'), /append-only/);
});

test('the database refuses an unbalanced transaction written by hand', async () => {
  const id = await newPlayer();
  await issue(id, 10);
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query("SELECT nextval('v2_ledger_tx_id_seq') AS id");
    await client.query(
      `INSERT INTO v2_ledger_tx (id, tx_type, actor_type, created_at, key_id, prev_hash, hash)
       VALUES ($1, 'adjustment', 'system', now(), 'k', 'p', $2)`,
      [rows[0].id, `forged-${rows[0].id}`],
    );
    const { rows: account } = await client.query('SELECT id FROM v2_accounts WHERE code = $1', [Accounts.player(id, 'bonus').code]);
    await client.query('INSERT INTO v2_ledger_entries (tx_id, account_id, amount, balance_after) VALUES ($1, $2, 1000, 0)', [
      rows[0].id,
      account[0].id,
    ]);
    await assert.rejects(client.query('COMMIT'), /needs at least two entries|unbalanced/);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
  assert.equal((await getPlayerBalances(db(), id)).bonus, 10);
});

test('concurrent spending never overdraws an account', async () => {
  const id = await newPlayer();
  await issue(id, 100);
  const attempts = Array.from({ length: 25 }, () =>
    withTransaction((tx) =>
      postTransaction(tx, {
        type: 'stake',
        actor: SYSTEM_ACTOR,
        postings: [
          { account: Accounts.player(id, 'bonus'), amount: -10 },
          { account: Accounts.vault, amount: 10 },
        ],
      }),
    ).then(
      () => 'ok',
      (err) => (err instanceof InsufficientFundsError ? 'insufficient' : Promise.reject(err)),
    ),
  );
  const results = await Promise.all(attempts);
  assert.equal(results.filter((r) => r === 'ok').length, 10);
  assert.equal(results.filter((r) => r === 'insufficient').length, 15);
  assert.equal((await getPlayerBalances(db(), id)).bonus, 0);
});

test('the integrity check passes on a clean ledger and catches tampering', async () => {
  const clean = await verifyLedger();
  assert.equal(clean.ok, true, clean.problems.join('\n'));
  assert.ok(clean.transactions > 0);

  // Simulate someone with direct database access editing history.
  const client = await db().connect();
  try {
    await client.query('ALTER TABLE v2_ledger_tx DISABLE TRIGGER v2_ledger_tx_append_only');
    await client.query("UPDATE v2_ledger_tx SET memo = 'tampered' WHERE id = (SELECT min(id) FROM v2_ledger_tx)");
    await client.query('ALTER TABLE v2_ledger_tx ENABLE TRIGGER v2_ledger_tx_append_only');
    await client.query('ALTER TABLE v2_accounts DISABLE TRIGGER v2_accounts_guard_update');
    await client.query(
      "UPDATE v2_accounts SET balance = balance + 7 WHERE id = (SELECT min(id) FROM v2_accounts WHERE kind = 'bonus')",
    );
    await client.query('ALTER TABLE v2_accounts ENABLE TRIGGER v2_accounts_guard_update');
  } finally {
    client.release();
  }
  const report = await verifyLedger();
  assert.equal(report.ok, false);
  assert.ok(report.problems.some((p) => /altered/.test(p)), report.problems.join('\n'));
  assert.ok(report.problems.some((p) => /does not match its entries/.test(p)), report.problems.join('\n'));
  assert.ok(report.problems.some((p) => /do not balance/.test(p)), report.problems.join('\n'));
});

test('the public development key cannot sign anything after a real secret was used', async () => {
  const id = await newPlayer();
  const saved = { ledger: process.env.LEDGER_SECRET, session: process.env.SESSION_SECRET };
  const warn = console.warn;
  try {
    // An attacker appends a transaction signed with the well-known development key.
    delete process.env.LEDGER_SECRET;
    delete process.env.SESSION_SECRET;
    console.warn = () => {};
    resetSigningKeys();
    await issue(id, 1_000_000);
  } finally {
    console.warn = warn;
    process.env.LEDGER_SECRET = saved.ledger;
    if (saved.session) process.env.SESSION_SECRET = saved.session;
    resetSigningKeys();
  }
  const report = await verifyLedger();
  assert.ok(report.problems.some((p) => /public development key/.test(p)), report.problems.join('\n'));
});
