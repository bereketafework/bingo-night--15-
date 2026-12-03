// Registration bonus, buying coins, returning coins, holds, limits and Super Admin adjustments.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureLogs,
  closeTestDatabase,
  db,
  linkToken,
  nextMeta,
  plainAdmin,
  rejectsWithCode,
  superAdmin,
  useTestDatabase,
} from './helpers';
import * as players from '../../server/v2/players';
import * as wallet from '../../server/v2/wallet';
import { getConfigWithMeta, updateConfig } from '../../server/v2/config';
import { getSupply } from '../../server/v2/admin';
import { verifyLedger } from '../../server/v2/ledger';

before(() => useTestDatabase('bingo_night_test_wallet'));
after(() => closeTestDatabase());

let counter = 0;
async function register(extra: { email?: string } = {}) {
  const name = `Player ${++counter}`;
  const auth = await players.register({ name, password: 'correct-horse', ...extra }, nextMeta());
  return { id: auth.player.id, name, auth };
}

const balances = (id: string) => wallet.getWallet(db(), id);
const REMARK = 'Send it to my CBE account 1000123456';

async function setConfig(changes: Record<string, unknown>) {
  const { revision } = await getConfigWithMeta();
  await updateConfig(changes, revision, superAdmin);
}

async function buy(player: { id: string; name: string }, amount: number) {
  const request = await wallet.createPurchaseRequest(player, { amount, paymentReference: 'TX-1' });
  return wallet.reviewRequest(superAdmin, request.id, 'approve', 'paid');
}

test('registering grants the signup bonus from the issuance account', async () => {
  const p = await register();
  const w = await balances(p.id);
  assert.equal(w.bonus, 100);
  assert.equal(w.spendable, 100);
  assert.equal(w.returnable, 0, 'the signup bonus is never returnable');
  const supply = await getSupply();
  assert.equal(supply.issued, 100);
  assert.equal(supply.balanced, true);
});

test('names are unique regardless of case and spacing', async () => {
  await players.register({ name: 'Abebe  Kebede', password: 'password-1' }, nextMeta());
  await rejectsWithCode(players.register({ name: 'abebe kebede', password: 'password-2' }, nextMeta()), 'NAME_TAKEN');
  await rejectsWithCode(players.register({ name: 'ab', password: 'password-2' }, nextMeta()), 'INVALID_NAME');
  await rejectsWithCode(players.register({ name: 'Short Pass', password: 'short' }, nextMeta()), 'WEAK_PASSWORD');
});

test('players sign in with their name and password only', async () => {
  const p = await register();
  const ok = await players.login({ identifier: p.name.toUpperCase(), password: 'correct-horse' }, nextMeta());
  assert.equal(ok.player.id, p.id);
  await rejectsWithCode(players.login({ identifier: p.name, password: 'wrong-password' }, nextMeta()), 'UNAUTHORIZED');
  const session = await players.authenticateSession(ok.token);
  assert.equal(session?.id, p.id);
  await players.logout(session!.sessionId, p.id);
  assert.equal(await players.authenticateSession(ok.token), null, 'logged-out sessions stop working');
});

test('a return request needs a written remark', async () => {
  const p = await register();
  await buy(p, 200);
  await rejectsWithCode(wallet.createReturnRequest(p, { amount: 100 }), 'REMARK_REQUIRED');
  await rejectsWithCode(wallet.createReturnRequest(p, { amount: 100, note: '   ' }), 'REMARK_REQUIRED');
  await rejectsWithCode(wallet.createReturnRequest(p, { amount: 100, note: 'ok' }), 'REMARK_REQUIRED');
  assert.equal((await balances(p.id)).held, 0, 'nothing is held when the request is refused');
  const request = await wallet.createReturnRequest(p, { amount: 100, note: '  Telebirr 0911223344  ' });
  assert.equal(request.note, 'Telebirr 0911223344');
  const [listed] = await wallet.listRequestsForAdmin({ status: 'pending', type: 'return', playerId: p.id }).then((page) => page.items);
  assert.equal(listed.note, 'Telebirr 0911223344', 'admins see the remark');
});

test('signup bonus coins can never be returned', async () => {
  const p = await register();
  await rejectsWithCode(wallet.createReturnRequest(p, { amount: 50, note: REMARK }), 'INSUFFICIENT_FUNDS');
});

test('a purchase issues new coins only after an admin approves it', async () => {
  const p = await register();
  const request = await wallet.createPurchaseRequest(p, { amount: 500, paymentReference: 'BANK-42', note: 'Telebirr' });
  assert.equal(request.status, 'pending');
  assert.equal((await balances(p.id)).purchased, 0);

  const approved = await wallet.reviewRequest(plainAdmin, request.id, 'approve', undefined);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.reviewedByName, 'admin');
  assert.ok(approved.ledgerTxId);
  assert.equal((await balances(p.id)).purchased, 500);
  await rejectsWithCode(wallet.reviewRequest(plainAdmin, request.id, 'approve', undefined), 'NOT_PENDING');
});

test('repeating a purchase request with the same key creates it once', async () => {
  const p = await register();
  const key = 'retry-key-0001';
  const a = await wallet.createPurchaseRequest(p, { amount: 100, idempotencyKey: key });
  const b = await wallet.createPurchaseRequest(p, { amount: 100, idempotencyKey: key });
  assert.equal(a.id, b.id);
  assert.equal((await wallet.listOwnRequests(p.id)).length, 1);
});

test('returned coins are held, then released on rejection or moved to the vault on approval', async () => {
  const p = await register();
  await buy(p, 500);
  const vaultBefore = (await getSupply()).vault;

  const first = await wallet.createReturnRequest(p, { amount: 200, note: REMARK });
  let w = await balances(p.id);
  assert.equal(w.held, 200);
  assert.equal(w.purchased, 300);
  assert.equal(w.bonus, 100, 'bonus untouched');
  await rejectsWithCode(wallet.reviewRequest(plainAdmin, first.id, 'reject', ''), 'NOTE_REQUIRED');
  await wallet.reviewRequest(plainAdmin, first.id, 'reject', 'Wrong account details');
  w = await balances(p.id);
  assert.equal(w.held, 0);
  assert.equal(w.purchased, 500);

  const second = await wallet.createReturnRequest(p, { amount: 200, note: REMARK });
  await wallet.reviewRequest(plainAdmin, second.id, 'approve', 'Paid out');
  w = await balances(p.id);
  assert.equal(w.held, 0);
  assert.equal(w.purchased, 300);
  assert.equal((await getSupply()).vault, vaultBefore + 200);
});

test('held coins cannot be staked or returned twice', async () => {
  const p = await register();
  await buy(p, 100);
  await wallet.createReturnRequest(p, { amount: 100, note: REMARK });
  await rejectsWithCode(wallet.createReturnRequest(p, { amount: 50, note: REMARK }), 'TOO_MANY_PENDING');
  const w = await balances(p.id);
  assert.equal(w.returnable, 0);
  assert.equal(w.spendable, 100, 'only the bonus is spendable while the purchase is on hold');
});

test('a player can cancel a pending return and get the coins back', async () => {
  const p = await register();
  await buy(p, 150);
  const request = await wallet.createReturnRequest(p, { amount: 150, note: REMARK });
  const cancelled = await wallet.cancelOwnRequest(p, request.id);
  assert.equal(cancelled.status, 'cancelled');
  const w = await balances(p.id);
  assert.equal(w.held, 0);
  assert.equal(w.purchased, 150);
  const other = await register();
  await rejectsWithCode(wallet.cancelOwnRequest(other, request.id), 'NOT_FOUND');
});

test('purchased coins become non-returnable when the Super Admin says so', async () => {
  const p = await register();
  await buy(p, 300);
  await setConfig({ returnableBuckets: ['winnings'] });
  try {
    assert.equal((await balances(p.id)).returnable, 0);
    await rejectsWithCode(wallet.createReturnRequest(p, { amount: 100, note: REMARK }), 'INSUFFICIENT_FUNDS');
  } finally {
    await setConfig({ returnableBuckets: ['purchased', 'winnings'] });
  }
});

test('the bonus can never be configured as returnable', async () => {
  const { revision } = await getConfigWithMeta();
  await rejectsWithCode(updateConfig({ returnableBuckets: ['bonus', 'winnings'] }, revision, superAdmin), 'INVALID_CONFIG');
  await rejectsWithCode(updateConfig({ houseFeePercent: 99 }, revision, superAdmin), 'INVALID_CONFIG');
  await rejectsWithCode(updateConfig({ signupBonus: 50 }, revision - 1, superAdmin), 'CONFIG_CHANGED');
});

test('large requests need a Super Admin', async () => {
  const p = await register();
  const request = await wallet.createPurchaseRequest(p, { amount: 20_000 });
  assert.equal(request.requiresSuperAdmin, true);
  await rejectsWithCode(wallet.reviewRequest(plainAdmin, request.id, 'approve', undefined), 'SUPER_ADMIN_REQUIRED');
  await wallet.reviewRequest(superAdmin, request.id, 'approve', undefined);
  assert.equal((await balances(p.id)).purchased, 20_000);
});

test('purchase and return amounts and daily limits are enforced', async () => {
  const p = await register();
  await rejectsWithCode(wallet.createPurchaseRequest(p, { amount: 1 }), 'AMOUNT_OUT_OF_RANGE');
  await rejectsWithCode(wallet.createPurchaseRequest(p, { amount: -5 }), 'INVALID_AMOUNT');
  await rejectsWithCode(wallet.createPurchaseRequest(p, { amount: 10.5 }), 'INVALID_AMOUNT');
  await buy(p, 1000);
  await setConfig({ returnDailyLimit: 300, returnMaxPending: 5 });
  try {
    const a = await wallet.createReturnRequest(p, { amount: 200, note: REMARK });
    await wallet.reviewRequest(superAdmin, a.id, 'approve', undefined);
    await rejectsWithCode(wallet.createReturnRequest(p, { amount: 150, note: REMARK }), 'DAILY_LIMIT');
    await wallet.createReturnRequest(p, { amount: 100, note: REMARK });
  } finally {
    await setConfig({ returnDailyLimit: 50_000, returnMaxPending: 1 });
  }
});

test('only a Super Admin can adjust balances, always with a reason', async () => {
  const p = await register();
  await assert.rejects(wallet.adjustBalance(plainAdmin, p.id, { bucket: 'winnings', amount: 50, reason: 'Prize correction' }));
  await rejectsWithCode(wallet.adjustBalance(superAdmin, p.id, { bucket: 'winnings', amount: 50, reason: 'x' }), 'REASON_REQUIRED');
  let w = await wallet.adjustBalance(superAdmin, p.id, { bucket: 'winnings', amount: 50, reason: 'Prize correction' });
  assert.equal(w.winnings, 50);
  w = await wallet.adjustBalance(superAdmin, p.id, { bucket: 'winnings', amount: -20, reason: 'Duplicate credit' });
  assert.equal(w.winnings, 30);
  await rejectsWithCode(
    wallet.adjustBalance(superAdmin, p.id, { bucket: 'winnings', amount: -100, reason: 'Too much' }),
    'INSUFFICIENT_FUNDS',
  );
  const { rows } = await db().query("SELECT count(*)::int AS n FROM v2_admin_audit WHERE action = 'balance.adjust' AND target_id = $1", [p.id]);
  assert.equal(rows[0].n, 2);
});

test('with verification required, the bonus waits for the confirmed email', async () => {
  await setConfig({ signupBonusRequiresVerifiedEmail: true });
  try {
    const { result: p, logs } = await captureLogs(() => register({ email: `player${counter + 1}@example.com` }));
    assert.equal(p.auth.player.bonusPending, true);
    assert.equal((await balances(p.id)).bonus, 0);
    const confirmed = await players.consumeEmailToken({ token: linkToken(logs) }, nextMeta());
    assert.equal(confirmed.purpose, 'verify');
    assert.equal(confirmed.player.emailVerified, true);
    assert.equal(confirmed.player.bonusPending, false);
    assert.equal((await balances(p.id)).bonus, 100);
    await rejectsWithCode(players.consumeEmailToken({ token: linkToken(logs) }, nextMeta()), 'LINK_EXPIRED');

    // A confirmed email can be used to sign in, with a password or a magic link.
    const viaEmail = await players.login({ identifier: `player${counter}@example.com`, password: 'correct-horse' }, nextMeta());
    assert.equal(viaEmail.player.id, p.id);
    const { logs: magicLogs } = await captureLogs(() => players.requestMagicLink({ email: `player${counter}@example.com` }, nextMeta()));
    const magic = await players.consumeEmailToken({ token: linkToken(magicLogs) }, nextMeta());
    assert.equal(magic.purpose, 'login');
    assert.equal(magic.player.id, p.id);
  } finally {
    await setConfig({ signupBonusRequiresVerifiedEmail: false });
  }
});

test('suspended players cannot sign in and lose their sessions', async () => {
  const p = await register();
  await players.setPlayerStatus(plainAdmin, p.id, { status: 'suspended', reason: 'Multiple accounts' });
  assert.equal(await players.authenticateSession(p.auth.token), null);
  await rejectsWithCode(players.login({ identifier: p.name, password: 'correct-horse' }, nextMeta()), 'ACCOUNT_SUSPENDED');
  await players.setPlayerStatus(plainAdmin, p.id, { status: 'active' });
  const again = await players.login({ identifier: p.name, password: 'correct-horse' }, nextMeta());
  assert.equal(again.player.status, 'active');
});

test('every coin is accounted for and the ledger verifies', async () => {
  const supply = await getSupply();
  assert.equal(supply.balanced, true);
  const report = await verifyLedger();
  assert.equal(report.ok, true, report.problems.join('\n'));
});

test('a production server without SMTP never prints login links to its log', async () => {
  const previous = process.env.NODE_ENV;
  const error = console.error;
  process.env.NODE_ENV = 'production';
  console.error = () => {};
  try {
    const { result, logs } = await captureLogs(() =>
      players.register({ name: `Prod Player ${++counter}`, password: 'correct-horse', email: `prod${counter}@example.com` }, nextMeta()),
    );
    assert.equal(result.verificationSent, false);
    assert.ok(!logs.join('\n').includes('/auth/email?token='), 'no link may appear in the log');
  } finally {
    process.env.NODE_ENV = previous;
    console.error = error;
  }
});
