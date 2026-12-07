import pg from "pg";
import { hashPassword } from "./auth";

// Tables mirror prisma/schema.prisma so the same database layout works locally
// and on a hosted PostgreSQL (e.g. Supabase's connection string).
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id       TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name     TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_logs (
  id                      SERIAL PRIMARY KEY,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  game_id                 TEXT NOT NULL,
  start_time              TEXT NOT NULL,
  manager_id              TEXT NOT NULL,
  manager_name            TEXT NOT NULL,
  settings                JSONB NOT NULL,
  players                 JSONB NOT NULL,
  called_numbers_sequence JSONB NOT NULL,
  winner                  JSONB
);

CREATE INDEX IF NOT EXISTS game_logs_created_at_idx ON game_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export const DEFAULT_WINNING_PATTERNS = [
  "Any Line",
  "Two Lines",
  "X Pattern",
  "Rectangle",
  "Four Corners",
  "Full House",
];

export const isDbConfigured = (): boolean => Boolean(process.env.DATABASE_URL);

let pool: pg.Pool | null = null;

function db(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      // Without a limit a request waits forever when PostgreSQL cannot be reached;
      // failing after a while lets players see "server not responding" and retry.
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (err) =>
      console.error("Unexpected PostgreSQL client error:", err.message),
    );
  }
  return pool;
}

/** The shared connection pool (also used by the version 2 modules). */
export const getPool = (): pg.Pool => db();

export async function closeDatabase(): Promise<void> {
  await pool?.end();
  pool = null;
}

const CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (starting up)
  "53300", // too_many_connections
]);

/** The database could not be reached (down, restarting, overloaded), as opposed to a bad query. */
export function isDbConnectionError(err: any): boolean {
  if (!err) return false;
  if (CONNECTION_ERROR_CODES.has(err.code) || String(err.code ?? "").startsWith("08")) return true;
  const message = String(err.message ?? "");
  return /Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/i.test(message);
}

/** Turns common connection failures into an actionable message. */
export function describeDbError(err: any): string {
  switch (err?.code) {
    case "28P01":
      return "password authentication failed - check the password in DATABASE_URL in .env.local (restart the server after changing it)";
    case "3D000":
      return `${err.message} - run "npm run db:setup" to create it`;
    case "ECONNREFUSED":
      return "cannot reach PostgreSQL - is the server running on the host/port in DATABASE_URL?";
    default:
      return err?.message ?? String(err);
  }
}

/** Creates missing tables and seeds default accounts/settings. Idempotent. */
export async function initDatabase(): Promise<void> {
  await db().query(SCHEMA_SQL);

  const { rows: userCount } = await db().query(
    "SELECT COUNT(*)::int AS count FROM users",
  );
  if (userCount[0].count === 0) {
    console.log("Seeding initial users...");
    // On a server, SUPERADMIN_PASSWORD replaces the well-known demo accounts:
    // only `superadmin` is created, with that password, and the Super Admin
    // adds the other staff from the dashboard.
    const superAdminPassword = process.env.SUPERADMIN_PASSWORD ?? "";
    if (superAdminPassword && superAdminPassword.length < 10) {
      throw new Error("SUPERADMIN_PASSWORD must be at least 10 characters.");
    }
    const defaults: [string, string, string][] = superAdminPassword
      ? [["superadmin", "super_admin", superAdminPassword]]
      : [
          ["superadmin", "super_admin", "superadmin123"],
          ["admin", "admin", "admin123"],
          ["manager1", "manager", "pass123"],
          ["manager2", "manager", "pass123"],
        ];
    for (const [name, role, password] of defaults) {
      await db().query(
        "INSERT INTO users (name, role, password) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING",
        [name, role, await hashPassword(password)],
      );
    }
  }

  const { rows: settingCount } = await db().query(
    "SELECT COUNT(*)::int AS count FROM settings",
  );
  if (settingCount[0].count === 0) {
    console.log("Seeding initial settings...");
    await db().query(
      `INSERT INTO settings (key, value) VALUES ($1, $2), ($3, $4)
       ON CONFLICT (key) DO NOTHING`,
      [
        "winner_prize_percentage",
        "0.7",
        "enabled_winning_patterns",
        JSON.stringify(DEFAULT_WINNING_PATTERNS),
      ],
    );
  }
  console.log("Database schema and seed data are ready.");
}

// --- Users ---

export interface UserRow {
  id: string;
  name: string;
  role: string;
  password: string;
}

export async function listUsers(
  role?: string,
): Promise<Omit<UserRow, "password">[]> {
  const { rows } = role
    ? await db().query("SELECT id, name, role FROM users WHERE role = $1", [role])
    : await db().query("SELECT id, name, role FROM users");
  return rows;
}

export async function findUserByName(name: string): Promise<UserRow | null> {
  const { rows } = await db().query(
    "SELECT id, name, role, password FROM users WHERE name = $1",
    [name],
  );
  return rows[0] ?? null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const { rows } = await db().query(
    "SELECT id, name, role, password FROM users WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

export async function deleteUser(id: string): Promise<void> {
  await db().query("DELETE FROM users WHERE id = $1", [id]);
}

export async function updateUserPassword(id: string, passwordHash: string): Promise<void> {
  await db().query("UPDATE users SET password = $1 WHERE id = $2", [passwordHash, id]);
}

/** Returns false when the username is already taken. */
export async function createUser(
  name: string,
  passwordHash: string,
  role: string,
): Promise<boolean> {
  const { rowCount } = await db().query(
    "INSERT INTO users (name, password, role) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING",
    [name, passwordHash, role],
  );
  return rowCount === 1;
}

// --- Game logs ---

export async function listGameLogs(filters: {
  since?: Date;
  managerId?: string;
}) {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (filters.since) {
    params.push(filters.since);
    conditions.push(`created_at >= $${params.length}`);
  }
  if (filters.managerId) {
    params.push(filters.managerId);
    conditions.push(`manager_id = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await db().query(
    `SELECT * FROM game_logs ${where} ORDER BY created_at DESC`,
    params,
  );
  return rows.map((log) => ({
    gameId: log.game_id,
    startTime: log.start_time,
    managerId: log.manager_id,
    managerName: log.manager_name,
    settings: log.settings,
    players: log.players,
    calledNumbersSequence: log.called_numbers_sequence,
    winner: log.winner,
  }));
}

export async function insertGameLog(log: any): Promise<void> {
  // JSON values are stringified explicitly: node-postgres would otherwise send
  // JS arrays as PostgreSQL arrays, which JSONB columns reject.
  await db().query(
    `INSERT INTO game_logs
       (game_id, start_time, manager_id, manager_name, settings, players, called_numbers_sequence, winner)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb)`,
    [
      log.gameId,
      log.startTime,
      log.managerId,
      log.managerName,
      JSON.stringify(log.settings),
      JSON.stringify(log.players),
      JSON.stringify(log.calledNumbersSequence),
      log.winner == null ? null : JSON.stringify(log.winner),
    ],
  );
}

/** Deletes logs created before `before`, or all logs when omitted. */
export async function deleteGameLogs(before?: Date): Promise<number> {
  const { rowCount } = before
    ? await db().query("DELETE FROM game_logs WHERE created_at < $1", [before])
    : await db().query("DELETE FROM game_logs");
  return rowCount ?? 0;
}

// --- Settings ---

export async function getSetting(key: string): Promise<string | null> {
  const { rows } = await db().query(
    "SELECT value FROM settings WHERE key = $1",
    [key],
  );
  return rows[0]?.value ?? null;
}

export async function upsertSetting(key: string, value: string): Promise<void> {
  await db().query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, value],
  );
}
