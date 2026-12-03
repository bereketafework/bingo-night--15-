// SUPERADMIN_PASSWORD: a server's first start creates only `superadmin`, with
// that password, instead of the demo accounts with well-known passwords.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, useTestDatabase } from './v2/helpers';
import { initDatabase } from '../server/db';
import { verifyPassword } from '../server/auth';

before(() => useTestDatabase('bingo_night_test_staff_seed'));
after(async () => {
  delete process.env.SUPERADMIN_PASSWORD;
  await closeTestDatabase();
});

test('a short SUPERADMIN_PASSWORD is refused and creates no accounts', async () => {
  process.env.SUPERADMIN_PASSWORD = 'short';
  await assert.rejects(initDatabase(), /at least 10 characters/);
  const { rows } = await db().query('SELECT COUNT(*)::int AS count FROM users');
  assert.equal(rows[0].count, 0);
});

test('SUPERADMIN_PASSWORD seeds only the super admin, with that password', async () => {
  process.env.SUPERADMIN_PASSWORD = 'a-long-server-password';
  await initDatabase();
  const { rows } = await db().query('SELECT name, role, password FROM users');
  assert.deepEqual(rows.map((r) => [r.name, r.role]), [['superadmin', 'super_admin']]);
  assert.equal((await verifyPassword('a-long-server-password', rows[0].password)).ok, true);
  assert.equal((await verifyPassword('superadmin123', rows[0].password)).ok, false);
});

test('it is used only when the database is created', async () => {
  process.env.SUPERADMIN_PASSWORD = 'another-long-password';
  await initDatabase();
  const { rows } = await db().query('SELECT password FROM users');
  assert.equal(rows.length, 1);
  assert.equal((await verifyPassword('a-long-server-password', rows[0].password)).ok, true);
});
