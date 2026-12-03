import type { Db } from './db';

export interface StaffActor {
  id: string;
  name: string;
  role: 'admin' | 'super_admin';
  ip?: string | null;
}

/** Appends to the admin audit log (append-only table). Use the caller's transaction so the record commits with the action. */
export async function audit(
  db: Db,
  actor: StaffActor | null,
  action: string,
  targetType: string | null,
  targetId: string | null,
  details?: Record<string, unknown>,
): Promise<void> {
  await db.query(
    `INSERT INTO v2_admin_audit (actor_id, actor_name, actor_role, action, target_type, target_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      actor?.id ?? null,
      actor?.name ?? 'system',
      actor?.role ?? 'system',
      action,
      targetType,
      targetId,
      details ? JSON.stringify(details) : null,
      actor?.ip ?? null,
    ],
  );
}
