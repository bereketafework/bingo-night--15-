// Forgot password: reset links go only to a confirmed email on file, and a new
// password signs out every device.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { captureLogs, closeTestDatabase, linkToken, nextMeta, rejectsWithCode, useTestDatabase } from './helpers';
import * as players from '../../server/v2/players';

before(() => useTestDatabase('bingo_night_test_password_reset'));
after(() => closeTestDatabase());

let counter = 0;
/** A player whose email is confirmed (or not), with password `old-password`. */
async function player(options: { email?: boolean; confirmed?: boolean } = {}) {
  const n = ++counter;
  const name = `Reset Player ${n}`;
  const email = options.email === false ? undefined : `reset${n}@example.com`;
  const { result: auth, logs } = await captureLogs(() => players.register({ name, password: 'old-password', email }, nextMeta()));
  if (email && options.confirmed !== false) await players.consumeEmailToken({ token: linkToken(logs) }, nextMeta());
  return { id: auth.player.id, name, email, session: auth.token };
}

test('a reset link goes to the confirmed email and sets a new password', async () => {
  const p = await player();
  const { result, logs } = await captureLogs(() => players.requestPasswordReset({ identifier: p.name }, nextMeta()));
  assert.equal(result.sentTo, `re***@example.com`);
  const token = linkToken(logs);

  // Opening the link only checks it; it stays usable until a password is chosen.
  const opened = await players.consumeEmailToken({ token }, nextMeta());
  assert.deepEqual(opened, { purpose: 'reset', needsPassword: true, name: p.name });
  await rejectsWithCode(players.consumeEmailToken({ token, password: 'short' }, nextMeta()), 'WEAK_PASSWORD');

  const done = await players.consumeEmailToken({ token, password: 'brand-new-password' }, nextMeta());
  assert.ok('player' in done && done.player.id === p.id && done.purpose === 'reset');
  assert.equal(await players.authenticateSession(p.session), null, 'old sessions are signed out');
  assert.ok(await players.authenticateSession(done.token), 'the new session works');

  await rejectsWithCode(players.login({ identifier: p.name, password: 'old-password' }, nextMeta()), 'UNAUTHORIZED');
  const signedIn = await players.login({ identifier: p.name, password: 'brand-new-password' }, nextMeta());
  assert.equal(signedIn.player.id, p.id);
  await rejectsWithCode(players.consumeEmailToken({ token, password: 'another-password' }, nextMeta()), 'LINK_EXPIRED');
});

test('only the newest reset link works', async () => {
  const p = await player();
  const { logs: first } = await captureLogs(() => players.requestPasswordReset({ identifier: p.name }, nextMeta()));
  const { logs: second } = await captureLogs(() => players.requestPasswordReset({ identifier: p.name }, nextMeta()));
  await rejectsWithCode(players.consumeEmailToken({ token: linkToken(first), password: 'brand-new-password' }, nextMeta()), 'LINK_EXPIRED');
  const done = await players.consumeEmailToken({ token: linkToken(second), password: 'brand-new-password' }, nextMeta());
  assert.ok('player' in done);
});

test('accounts without a confirmed email cannot be reset by email', async () => {
  const unconfirmed = await player({ confirmed: false });
  const noEmail = await player({ email: false });
  for (const p of [unconfirmed, noEmail]) {
    const { logs } = await captureLogs(() =>
      rejectsWithCode(players.requestPasswordReset({ identifier: p.name }, nextMeta()), 'NO_VERIFIED_EMAIL'),
    );
    assert.ok(!logs.join('\n').includes('/auth/email?token='));
  }
  await rejectsWithCode(players.requestPasswordReset({ identifier: 'Nobody Here' }, nextMeta()), 'NO_ACCOUNT');
});

test('by email, the answer never reveals whether the address has an account', async () => {
  const p = await player();
  const known = await captureLogs(() => players.requestPasswordReset({ identifier: p.email }, nextMeta()));
  assert.equal(known.result.sentTo, null);
  assert.ok(linkToken(known.logs));

  const unknown = await captureLogs(() => players.requestPasswordReset({ identifier: 'nobody@example.com' }, nextMeta()));
  assert.equal(unknown.result.sentTo, null);
  assert.ok(!unknown.logs.join('\n').includes('/auth/email?token='));
});

test('a reset link stops working when the email address changes', async () => {
  const p = await player();
  const { logs } = await captureLogs(() => players.requestPasswordReset({ identifier: p.name }, nextMeta()));
  const session = await players.authenticateSession(p.session);
  await captureLogs(() => players.updateContact(session!, { email: `changed${counter}@example.com` }, nextMeta()));
  await rejectsWithCode(players.consumeEmailToken({ token: linkToken(logs), password: 'brand-new-password' }, nextMeta()), 'LINK_EXPIRED');
});

test('masked addresses keep only the start of the name', () => {
  assert.equal(players.maskEmail('abebe@gmail.com'), 'ab***@gmail.com');
  assert.equal(players.maskEmail('abc@gmail.com'), 'a***@gmail.com');
});
