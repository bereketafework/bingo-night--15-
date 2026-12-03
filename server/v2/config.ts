import {
  DEFAULT_ECONOMY_CONFIG,
  type EconomyConfig,
  validateEconomyConfig,
} from '../../v2/shared/config';
import type { ConfigResponse } from '../../v2/shared/types';
import { iso, pool, withTransaction } from './db';
import { conflict, badRequest } from './errors';
import { audit, type StaffActor } from './audit';
import { events } from './events';

let cache: { value: ConfigResponse; loadedAt: number } | null = null;
const CACHE_MS = 5_000;

/** Current economy configuration (cached briefly; changes apply within seconds on every instance). */
export async function getConfig(): Promise<EconomyConfig> {
  return (await getConfigWithMeta()).config;
}

export async function getConfigWithMeta(): Promise<ConfigResponse> {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.value;
  const { rows } = await pool().query('SELECT data, revision, updated_at, updated_by FROM v2_config WHERE id = 1');
  let value: ConfigResponse;
  if (!rows[0]) {
    value = { config: DEFAULT_ECONOMY_CONFIG, revision: 0, updatedAt: null, updatedBy: null };
  } else {
    // Stored configs are re-validated against today's defaults so new settings get default values.
    const checked = validateEconomyConfig(stripUnknown(rows[0].data));
    value = {
      config: checked.ok ? checked.config : DEFAULT_ECONOMY_CONFIG,
      revision: rows[0].revision,
      updatedAt: iso(rows[0].updated_at),
      updatedBy: rows[0].updated_by,
    };
    if (!checked.ok) console.error('[v2] Stored configuration is invalid, using defaults:', checked.errors);
  }
  cache = { value, loadedAt: Date.now() };
  return value;
}

const stripUnknown = (data: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => key in DEFAULT_ECONOMY_CONFIG));

/**
 * Applies a (partial) change. `expectedRevision` protects against two admins
 * overwriting each other: a stale revision is rejected.
 */
export async function updateConfig(
  changes: unknown,
  expectedRevision: number,
  actor: StaffActor,
): Promise<ConfigResponse> {
  const result = await withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT data, revision FROM v2_config WHERE id = 1 FOR UPDATE');
    const currentRevision = rows[0]?.revision ?? 0;
    if (expectedRevision !== currentRevision) {
      throw conflict('CONFIG_CHANGED', 'Someone else changed the settings. Reload and try again.');
    }
    const base = rows[0] ? validateEconomyConfig(stripUnknown(rows[0].data)) : null;
    const before = base?.ok ? base.config : DEFAULT_ECONOMY_CONFIG;
    const checked = validateEconomyConfig(changes, before);
    if (!checked.ok) throw badRequest('INVALID_CONFIG', checked.errors.join(' '), checked.errors);

    const changed = Object.keys(checked.config).filter(
      (key) => JSON.stringify((checked.config as any)[key]) !== JSON.stringify((before as any)[key]),
    );
    if (changed.length === 0) {
      return { revision: currentRevision, changed };
    }
    const { rows: saved } = await tx.query(
      `INSERT INTO v2_config (id, data, revision, updated_at, updated_by) VALUES (1, $1::jsonb, 1, now(), $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, revision = v2_config.revision + 1,
         updated_at = now(), updated_by = EXCLUDED.updated_by
       RETURNING revision`,
      [JSON.stringify(checked.config), actor.name],
    );
    await audit(tx, actor, 'config.update', 'config', 'economy', {
      changed: Object.fromEntries(
        changed.map((key) => [key, { from: (before as any)[key], to: (checked.config as any)[key] }]),
      ),
      revision: saved[0].revision,
    });
    return { revision: saved[0].revision as number, changed };
  });
  cache = null;
  const meta = await getConfigWithMeta();
  if (result.changed.length) events.emit('config');
  return meta;
}

/** Test hook. */
export const resetConfigCache = () => {
  cache = null;
};
