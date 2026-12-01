import crypto from "crypto";
import { promisify } from "util";

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export type UserRole = "super_admin" | "admin" | "manager";

export interface SessionUser {
  id: string;
  name: string;
  role: UserRole;
}

// --- Passwords ---

const KEY_LENGTH = 64;

/** Hashes a password as `scrypt$<salt>$<hash>` (hex). */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

/**
 * Checks a password against a stored hash. Earlier versions stored unsalted
 * SHA-256 hashes; those still verify, and `needsRehash` tells the caller to
 * upgrade them to scrypt.
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (stored.startsWith("scrypt$")) {
    const [, saltHex, hashHex] = stored.split("$");
    if (!saltHex || !hashHex) return { ok: false, needsRehash: false };
    const expected = Buffer.from(hashHex, "hex");
    const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
    return { ok: crypto.timingSafeEqual(actual, expected), needsRehash: false };
  }

  const legacy = crypto.createHash("sha256").update(password).digest();
  const storedBytes = Buffer.from(stored, "hex");
  const ok =
    storedBytes.length === legacy.length && crypto.timingSafeEqual(storedBytes, legacy);
  return { ok, needsRehash: ok };
}

// --- Session tokens ---
// Stateless HMAC-signed tokens: `<base64url payload>.<base64url signature>`.

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
let secret: Buffer | null = null;

function signingSecret(): Buffer {
  if (!secret) {
    if (process.env.SESSION_SECRET) {
      secret = Buffer.from(process.env.SESSION_SECRET);
    } else {
      secret = crypto.randomBytes(32);
      console.warn(
        "SESSION_SECRET is not set - using a random secret, so sign-ins end when the server restarts.",
      );
    }
  }
  return secret;
}

const sign = (payload: string) =>
  crypto.createHmac("sha256", signingSecret()).update(payload).digest("base64url");

export function createToken(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({ id: user.id, name: user.name, role: user.role, exp: Date.now() + TOKEN_TTL_MS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyToken(token: string): SessionUser | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { id: data.id, name: data.name, role: data.role };
  } catch {
    return null;
  }
}

// --- Login throttling ---
// Counts failed logins per client; successful logins clear the counter.

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; resetAt: number }>();

export function isLoginBlocked(clientKey: string): boolean {
  const entry = failures.get(clientKey);
  if (!entry) return false;
  if (entry.resetAt < Date.now()) {
    failures.delete(clientKey);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

export function recordLoginFailure(clientKey: string): void {
  const entry = failures.get(clientKey);
  if (!entry || entry.resetAt < Date.now()) {
    failures.set(clientKey, { count: 1, resetAt: Date.now() + FAILURE_WINDOW_MS });
  } else {
    entry.count++;
  }
}

export function clearLoginFailures(clientKey: string): void {
  failures.delete(clientKey);
}

// --- Role rules ---

/** Which roles an actor may create, delete or reset passwords for. */
export function manageableRoles(actor: UserRole): UserRole[] {
  if (actor === "super_admin") return ["admin", "manager"];
  if (actor === "admin") return ["manager"];
  return [];
}
