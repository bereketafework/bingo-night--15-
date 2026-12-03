// Test helpers: every test file gets its own freshly created PostgreSQL database
// (the coin ledger is append-only, so tests never touch a real database).
//
// Uses TEST_DATABASE_URL, or DATABASE_URL from .env.local / .env, as the server
// to create the throwaway databases on. The user needs CREATEDB rights.
import '../../server/env';
import pg from 'pg';
import { closeDatabase, getPool } from '../../server/db';
import { ensureV2Schema } from '../../server/v2/schema';
import { resetConfigCache } from '../../server/v2/config';
import type { StaffActor } from '../../server/v2/audit';

// Tests register players with made-up addresses and read their links from the
// log, so they must never use the SMTP account configured in .env.local.
for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'APP_BASE_URL']) {
  delete process.env[key];
}

export async function useTestDatabase(name: string): Promise<void> {
  const base = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to a PostgreSQL server to run the tests.');
  const target = new URL(base);
  target.pathname = `/${name}`;
  const maintenance = new URL(base);
  maintenance.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: maintenance.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  process.env.DATABASE_URL = target.toString();
  process.env.LEDGER_SECRET = 'test-ledger-secret';
  await ensureV2Schema();
  resetConfigCache();
}

export async function closeTestDatabase(): Promise<void> {
  await closeDatabase();
}

export const db = () => getPool();

let ipCounter = 1;
/** A distinct client address per call, so per-IP limits do not interfere between tests. */
export const nextMeta = () => ({ ip: `10.0.${Math.floor(ipCounter / 250)}.${ipCounter++ % 250}`, userAgent: 'test', origin: 'http://localhost' });

export const superAdmin: StaffActor = { id: 'staff-super', name: 'super', role: 'super_admin', ip: '127.0.0.1' };
export const plainAdmin: StaffActor = { id: 'staff-admin', name: 'admin', role: 'admin', ip: '127.0.0.1' };

/** Captures console.log output while `fn` runs (the mailer prints links when SMTP is not configured). */
export async function captureLogs<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
  const logs: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    const result = await fn();
    // Emails are sent without awaiting; give them a tick.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { result, logs };
  } finally {
    console.log = original;
  }
}

export const linkToken = (logs: string[]) => {
  const match = logs.join('\n').match(/\/auth\/email\?token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('No email link was logged');
  return decodeURIComponent(match[1]);
};

/** Expects a promise to reject with an AppError-like `code`. */
export async function rejectsWithCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (err: any) {
    if (err?.code === code) return;
    throw new Error(`Expected error code ${code}, got ${err?.code ?? 'none'}: ${err?.message}`);
  }
  throw new Error(`Expected error code ${code}, but the call succeeded`);
}
