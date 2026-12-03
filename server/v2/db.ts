import type pg from 'pg';
import { getPool, isDbConfigured } from '../db';
import { AppError, InsufficientFundsError, PG } from './errors';

export type Db = pg.Pool | pg.PoolClient;
export type Tx = pg.PoolClient;

export const pool = (): pg.Pool => getPool();
export { isDbConfigured };

const RETRYABLE = new Set<string>([PG.serializationFailure, PG.deadlock]);

/**
 * Runs `fn` inside a transaction (READ COMMITTED; coin movements serialize on the
 * ledger lock). Rolls back on any error and retries deadlocks/serialization
 * failures a few times. Ledger balance violations become InsufficientFundsError.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool().connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err: any) {
      await client.query('ROLLBACK').catch(() => {});
      if (RETRYABLE.has(err?.code) && attempt < attempts) continue;
      throw translateDbError(err);
    } finally {
      client.release();
    }
  }
}

export function translateDbError(err: any): unknown {
  if (err instanceof AppError) return err;
  if (err?.code === PG.checkViolation && err?.constraint === 'v2_accounts_non_negative') {
    return new InsufficientFundsError();
  }
  return err;
}

/** Converts a pg BIGINT/NUMERIC (string) to a safe JS number. */
export const num = (value: unknown): number => {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(n)) throw new Error(`Unsafe integer from database: ${value}`);
  return n;
};

export const iso = (value: unknown): string | null =>
  value == null ? null : value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
