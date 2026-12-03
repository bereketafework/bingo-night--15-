// Player accounts: registration, password sign-in, server-side sessions and
// email magic links (confirm an address, or sign in with a confirmed one).
import crypto from 'crypto';
import type { AuthResponse, EmailLinkResult, PlayerProfile } from '../../v2/shared/types';
import { hashPassword, verifyPassword } from '../auth';
import { iso, pool, withTransaction, type Db } from './db';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized, PG } from './errors';
import { getConfig } from './config';
import { grantSignupBonus } from './wallet';
import { rateLimit, clearRateLimit } from './rateLimit';
import { emailDelivery, publicBaseUrl, sendMagicLinkEmail } from './mailer';
import { events } from './events';
import { audit, type StaffActor } from './audit';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const EMAIL_TOKEN_TTL_MIN = { verify: 24 * 60, login: 15, reset: 30 } as const;
type EmailPurpose = keyof typeof EMAIL_TOKEN_TTL_MIN;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;

export interface SessionPlayer {
  id: string;
  name: string;
  sessionId: string;
}

// --- Input rules ---

/** Names: letters (any script, e.g. Amharic), digits, spaces, dot, dash, underscore; 3-24 characters. */
export function normalizeName(raw: unknown): { name: string; key: string } {
  const name = String(raw ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 3 || name.length > 24) throw badRequest('INVALID_NAME', 'Your name must be 3-24 characters long.');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(name)) {
    throw badRequest('INVALID_NAME', 'Use letters, numbers, spaces, dots, dashes or underscores, starting with a letter or number.');
  }
  return { name, key: name.toLowerCase() };
}

export function normalizeEmail(raw: unknown): string | null {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!email) return null;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw badRequest('INVALID_EMAIL', 'Enter a valid email address.');
  }
  return email;
}

export function normalizePhone(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const compact = text.replace(/[\s()-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(compact)) throw badRequest('INVALID_PHONE', 'Enter a valid phone number, e.g. +251911234567.');
  return compact;
}

function checkPassword(raw: unknown): string {
  const password = String(raw ?? '');
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw badRequest('WEAK_PASSWORD', `Passwords must be at least ${MIN_PASSWORD} characters.`);
  }
  return password;
}

// --- Profiles ---

const PROFILE_COLUMNS = 'id, name, email, email_verified_at, phone, status, created_at, bonus_pending';

export const mapProfile = (row: any): PlayerProfile => ({
  id: row.id,
  name: row.name,
  email: row.email,
  emailVerified: Boolean(row.email_verified_at),
  phone: row.phone,
  status: row.status,
  createdAt: iso(row.created_at)!,
  bonusPending: row.bonus_pending,
});

export async function getProfile(db: Db, playerId: string): Promise<PlayerProfile> {
  const { rows } = await db.query(`SELECT ${PROFILE_COLUMNS} FROM v2_players WHERE id = $1`, [playerId]);
  if (!rows[0]) throw notFound('Player not found.');
  return mapProfile(rows[0]);
}

// --- Sessions ---

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

async function createSession(db: Db, playerId: string, meta: { ip: string | null; userAgent: string | null }): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO v2_sessions (player_id, token_hash, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`,
    [playerId, sha256(token), new Date(Date.now() + SESSION_TTL_MS), meta.ip, meta.userAgent?.slice(0, 300) ?? null],
  );
  return token;
}

/** Resolves a bearer token to its player; null when the session is unknown, expired, revoked or the player suspended. */
export async function authenticateSession(token: string): Promise<SessionPlayer | null> {
  if (!token || token.length > 100) return null;
  const { rows } = await pool().query(
    `SELECT s.id AS session_id, s.last_used_at, p.id, p.name, p.status
       FROM v2_sessions s JOIN v2_players p ON p.id = s.player_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [sha256(token)],
  );
  const row = rows[0];
  if (!row || row.status !== 'active') return null;
  if (Date.now() - new Date(row.last_used_at).getTime() > TOUCH_INTERVAL_MS) {
    pool()
      .query('UPDATE v2_sessions SET last_used_at = now() WHERE id = $1', [row.session_id])
      .catch(() => {});
    pool()
      .query('UPDATE v2_players SET last_seen_at = now() WHERE id = $1', [row.id])
      .catch(() => {});
  }
  return { id: row.id, name: row.name, sessionId: row.session_id };
}

export async function logout(sessionId: string, playerId: string): Promise<void> {
  await pool().query('UPDATE v2_sessions SET revoked_at = now() WHERE id = $1 AND player_id = $2', [sessionId, playerId]);
}

export async function revokeAllSessions(db: Db, playerId: string): Promise<void> {
  await db.query('UPDATE v2_sessions SET revoked_at = now() WHERE player_id = $1 AND revoked_at IS NULL', [playerId]);
}

// --- Email tokens ---

async function issueEmailToken(
  db: Db,
  player: { id: string; name: string },
  email: string,
  purpose: EmailPurpose,
  requestOrigin: string | null,
): Promise<boolean> {
  if (emailDelivery() === 'disabled') {
    console.error(`[v2] Cannot send the ${purpose} email: SMTP is not configured.`);
    return false;
  }
  const base = publicBaseUrl(requestOrigin);
  if (!base) {
    console.error('[v2] APP_BASE_URL is not set, so email links cannot be sent in production.');
    return false;
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const minutes = EMAIL_TOKEN_TTL_MIN[purpose];
  // Older unused links for the same purpose stop working.
  await db.query(
    'UPDATE v2_email_tokens SET used_at = now() WHERE player_id = $1 AND purpose = $2 AND used_at IS NULL',
    [player.id, purpose],
  );
  await db.query(
    `INSERT INTO v2_email_tokens (token_hash, player_id, email, purpose, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [sha256(token), player.id, email, purpose, new Date(Date.now() + minutes * 60_000)],
  );
  const link = `${base}/auth/email?token=${encodeURIComponent(token)}`;
  // Sending happens outside the transaction's critical path; failures are logged, not fatal.
  sendMagicLinkEmail({ to: email, name: player.name, link, purpose, expiresMinutes: minutes }).catch((err) =>
    console.error(`[v2] Failed to send ${purpose} email:`, err.message),
  );
  return true;
}

// --- Registration & sign-in ---

interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  origin: string | null;
}

export async function register(
  input: { name?: unknown; password?: unknown; email?: unknown; phone?: unknown },
  meta: RequestMeta,
): Promise<AuthResponse> {
  rateLimit(`register:${meta.ip}`, 10, 60 * 60_000, 'Too many sign-ups from this network. Try again later.');
  const config = await getConfig();
  if (!config.registrationOpen) throw forbidden('Registration is closed right now.', 'REGISTRATION_CLOSED');

  const { name, key } = normalizeName(input.name);
  const password = checkPassword(input.password);
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const passwordHash = await hashPassword(password);

  const result = await withTransaction(async (tx) => {
    if (config.maxRegistrationsPerIpPerDay > 0 && meta.ip) {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`register-ip:${meta.ip}`]);
      const { rows } = await tx.query(
        "SELECT count(*)::int AS n FROM v2_players WHERE registration_ip = $1 AND created_at > now() - interval '24 hours'",
        [meta.ip],
      );
      if (rows[0].n >= config.maxRegistrationsPerIpPerDay) {
        throw forbidden('Too many accounts were created from this network today.', 'REGISTRATION_LIMIT');
      }
    }
    const bonusPending = config.signupBonus > 0 && config.signupBonusRequiresVerifiedEmail;
    let row: any;
    try {
      ({
        rows: [row],
      } = await tx.query(
        `INSERT INTO v2_players (name, name_key, password_hash, email, phone, registration_ip, bonus_pending)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${PROFILE_COLUMNS}`,
        [name, key, passwordHash, email, phone, meta.ip, bonusPending],
      ));
    } catch (err: any) {
      if (err?.code === PG.uniqueViolation) throw conflict('NAME_TAKEN', `The name "${name}" is already taken.`);
      throw err;
    }
    if (!bonusPending) await grantSignupBonus(tx, row.id, config.signupBonus);
    const token = await createSession(tx, row.id, meta);
    const verificationSent = email ? await issueEmailToken(tx, row, email, 'verify', meta.origin) : false;
    return { token, player: mapProfile(row), verificationSent };
  });
  return result;
}

// A real scrypt hash, so unknown names take as long to reject as wrong passwords.
let dummyHash: Promise<string> | null = null;

export async function login(input: { identifier?: unknown; password?: unknown }, meta: RequestMeta): Promise<AuthResponse> {
  const identifier = String(input.identifier ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const password = String(input.password ?? '');
  if (!identifier || !password) throw badRequest('MISSING_FIELDS', 'Enter your name (or email) and password.');
  rateLimit(`login-ip:${meta.ip}`, 60, 15 * 60_000, 'Too many sign-in attempts. Try again in a few minutes.');
  const failureKey = `login-fail:${meta.ip}:${identifier}`;

  const { rows } = await pool().query(
    identifier.includes('@')
      ? `SELECT ${PROFILE_COLUMNS}, password_hash FROM v2_players WHERE email = $1 AND email_verified_at IS NOT NULL`
      : `SELECT ${PROFILE_COLUMNS}, password_hash FROM v2_players WHERE name_key = $1`,
    [identifier],
  );
  const row = rows[0];
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
  const { ok } = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
  if (!row || !ok) {
    rateLimit(failureKey, 8, 15 * 60_000, 'Too many failed sign-ins for this account. Try again in 15 minutes.');
    throw unauthorized('Wrong name or password.');
  }
  if (row.status !== 'active') throw forbidden('This account is suspended. Contact an admin.', 'ACCOUNT_SUSPENDED');
  clearRateLimit(failureKey);
  const token = await createSession(pool(), row.id, meta);
  await pool().query('UPDATE v2_players SET last_seen_at = now() WHERE id = $1', [row.id]);
  return { token, player: mapProfile(row) };
}

/** Sends a sign-in link to a confirmed email. Always succeeds, so it cannot reveal which emails exist. */
export async function requestMagicLink(input: { email?: unknown }, meta: RequestMeta): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email) throw badRequest('INVALID_EMAIL', 'Enter a valid email address.');
  rateLimit(`magic-ip:${meta.ip}`, 10, 60 * 60_000);
  rateLimit(`magic-email:${email}`, 3, 15 * 60_000, 'A link was sent recently. Check your inbox or wait a few minutes.');
  const { rows } = await pool().query(
    "SELECT id, name, status FROM v2_players WHERE email = $1 AND email_verified_at IS NOT NULL",
    [email],
  );
  if (!rows[0] || rows[0].status !== 'active') return;
  await issueEmailToken(pool(), rows[0], email, 'login', meta.origin);
}

/** "jo***@gmail.com": enough for the player to recognise the address, without revealing it. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, local.length > 3 ? 2 : 1)}***@${domain}`;
}

/**
 * Forgot password: emails a reset link to the account's confirmed email
 * address. The player enters their name (or that email); they never type the
 * address the link goes to, so the link can only reach the address on file.
 */
export async function requestPasswordReset(input: { identifier?: unknown }, meta: RequestMeta): Promise<{ sentTo: string | null }> {
  const identifier = String(input.identifier ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!identifier) throw badRequest('MISSING_FIELDS', 'Enter your name or your confirmed email.');
  rateLimit(`reset-ip:${meta.ip}`, 10, 60 * 60_000, 'Too many reset requests from this network. Try again later.');
  const byEmail = identifier.includes('@');

  const { rows } = await pool().query(
    byEmail
      ? 'SELECT id, name, status, email, email_verified_at FROM v2_players WHERE email = $1 AND email_verified_at IS NOT NULL'
      : 'SELECT id, name, status, email, email_verified_at FROM v2_players WHERE name_key = $1',
    [byEmail ? normalizeEmail(identifier) : identifier],
  );
  const row = rows[0];
  // An email address gets the same answer whether or not an account uses it,
  // so this cannot be used to find out who plays. Names are public anyway.
  if (byEmail && (!row || row.status !== 'active')) return { sentTo: null };
  if (!row) throw notFound('No player has this name. Check the spelling.', 'NO_ACCOUNT');
  if (row.status !== 'active') throw forbidden('This account is suspended. Contact an admin.', 'ACCOUNT_SUSPENDED');
  if (!row.email || !row.email_verified_at) {
    throw badRequest(
      'NO_VERIFIED_EMAIL',
      'This account has no confirmed email, so its password cannot be reset by email. Contact an admin.',
    );
  }
  rateLimit(`reset-player:${row.id}`, 3, 15 * 60_000, 'A reset link was sent recently. Check your inbox or wait a few minutes.');
  const sent = await issueEmailToken(pool(), row, row.email, 'reset', meta.origin);
  if (!sent) throw new AppError(503, 'EMAIL_UNAVAILABLE', 'Email cannot be sent right now. Contact an admin.');
  return { sentTo: byEmail ? null : maskEmail(row.email) };
}

/**
 * Opens an emailed link: confirms the email (and releases a held signup
 * bonus), signs in, or - for a reset link, together with `password` - sets a
 * new password, signs out every other device and signs in.
 */
export async function consumeEmailToken(
  input: { token?: unknown; password?: unknown },
  meta: RequestMeta,
): Promise<EmailLinkResult> {
  const token = String(input.token ?? '');
  if (!token || token.length > 100) throw badRequest('INVALID_LINK', 'This link is invalid.');
  rateLimit(`email-token:${meta.ip}`, 30, 15 * 60_000);
  const config = await getConfig();
  const newPasswordHash = input.password === undefined ? null : await hashPassword(checkPassword(input.password));

  const result = await withTransaction(async (tx): Promise<EmailLinkResult> => {
    const { rows } = await tx.query(
      `SELECT t.*, p.name, p.email AS current_email, p.email_verified_at, p.status, p.bonus_pending
         FROM v2_email_tokens t JOIN v2_players p ON p.id = t.player_id
        WHERE t.token_hash = $1 FOR UPDATE OF t`,
      [sha256(token)],
    );
    const row = rows[0];
    if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
      throw badRequest('LINK_EXPIRED', 'This link has expired or was already used. Ask for a new one.');
    }
    if (row.status !== 'active') throw forbidden('This account is suspended. Contact an admin.', 'ACCOUNT_SUSPENDED');

    if (row.purpose === 'reset') {
      if (row.current_email !== row.email || !row.email_verified_at) {
        throw badRequest('LINK_EXPIRED', 'Your email address changed after this link was sent. Ask for a new one.');
      }
      if (!newPasswordHash) return { purpose: 'reset', needsPassword: true, name: row.name };
      await tx.query('UPDATE v2_email_tokens SET used_at = now() WHERE player_id = $1 AND used_at IS NULL', [row.player_id]);
      await tx.query('UPDATE v2_players SET password_hash = $2 WHERE id = $1', [row.player_id, newPasswordHash]);
      await revokeAllSessions(tx, row.player_id);
      const sessionToken = await createSession(tx, row.player_id, meta);
      return { token: sessionToken, player: await getProfile(tx, row.player_id), purpose: 'reset' };
    }

    await tx.query('UPDATE v2_email_tokens SET used_at = now() WHERE token_hash = $1', [row.token_hash]);

    if (row.purpose === 'verify') {
      if (row.current_email !== row.email) {
        throw badRequest('LINK_EXPIRED', 'Your email address changed after this link was sent. Use the newest link.');
      }
      try {
        await tx.query('UPDATE v2_players SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [row.player_id]);
      } catch (err: any) {
        if (err?.code === PG.uniqueViolation) {
          throw conflict('EMAIL_TAKEN', 'Another account already confirmed this email address.');
        }
        throw err;
      }
      if (row.bonus_pending) {
        await tx.query('UPDATE v2_players SET bonus_pending = false WHERE id = $1', [row.player_id]);
        await grantSignupBonus(tx, row.player_id, config.signupBonus);
      }
    }
    const sessionToken = await createSession(tx, row.player_id, meta);
    return { token: sessionToken, player: await getProfile(tx, row.player_id), purpose: row.purpose as EmailPurpose };
  });
  if ('player' in result) {
    // A new password signs out every open tab and device.
    if (result.purpose === 'reset') events.emit('endSessions', result.player.id, 'revoked');
    events.emit('profile', result.player.id);
    events.emit('wallet', result.player.id);
  }
  return result;
}

export async function updateContact(
  player: SessionPlayer,
  input: { email?: unknown; phone?: unknown },
  meta: RequestMeta,
): Promise<{ player: PlayerProfile; verificationSent: boolean }> {
  rateLimit(`contact:${player.id}`, 10, 60 * 60_000);
  const result = await withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT email, email_verified_at FROM v2_players WHERE id = $1 FOR UPDATE', [player.id]);
    const current = rows[0];
    let verificationSent = false;
    if (input.email !== undefined) {
      const email = normalizeEmail(input.email);
      if (email !== current.email) {
        await tx.query('UPDATE v2_players SET email = $2, email_verified_at = NULL WHERE id = $1', [player.id, email]);
        await tx.query("UPDATE v2_email_tokens SET used_at = now() WHERE player_id = $1 AND used_at IS NULL", [player.id]);
        if (email) verificationSent = await issueEmailToken(tx, player, email, 'verify', meta.origin);
      }
    }
    if (input.phone !== undefined) {
      await tx.query('UPDATE v2_players SET phone = $2 WHERE id = $1', [player.id, normalizePhone(input.phone)]);
    }
    return { player: await getProfile(tx, player.id), verificationSent };
  });
  events.emit('profile', player.id);
  return result;
}

export async function resendVerification(player: SessionPlayer, meta: RequestMeta): Promise<void> {
  rateLimit(`resend:${player.id}`, 3, 15 * 60_000, 'A link was sent recently. Check your inbox or wait a few minutes.');
  const { rows } = await pool().query('SELECT email, email_verified_at FROM v2_players WHERE id = $1', [player.id]);
  if (!rows[0]?.email) throw badRequest('NO_EMAIL', 'Add an email address first.');
  if (rows[0].email_verified_at) throw conflict('ALREADY_VERIFIED', 'Your email is already confirmed.');
  await issueEmailToken(pool(), player, rows[0].email, 'verify', meta.origin);
}

export async function changePassword(player: SessionPlayer, input: { current?: unknown; next?: unknown }): Promise<void> {
  rateLimit(`password:${player.id}`, 5, 15 * 60_000);
  const next = checkPassword(input.next);
  const { rows } = await pool().query('SELECT password_hash FROM v2_players WHERE id = $1', [player.id]);
  const { ok } = await verifyPassword(String(input.current ?? ''), rows[0].password_hash);
  if (!ok) throw badRequest('WRONG_PASSWORD', 'Your current password is wrong.');
  const hash = await hashPassword(next);
  await withTransaction(async (tx) => {
    await tx.query('UPDATE v2_players SET password_hash = $2 WHERE id = $1', [player.id, hash]);
    // Sign out everywhere else.
    await tx.query('UPDATE v2_sessions SET revoked_at = now() WHERE player_id = $1 AND id <> $2 AND revoked_at IS NULL', [
      player.id,
      player.sessionId,
    ]);
  });
}

// --- Admin actions ---

export async function setPlayerStatus(
  staff: StaffActor,
  playerId: string,
  input: { status?: unknown; reason?: unknown },
): Promise<PlayerProfile> {
  const status = input.status;
  if (status !== 'active' && status !== 'suspended') throw badRequest('INVALID_STATUS', 'Status must be active or suspended.');
  const reason = String(input.reason ?? '').trim().slice(0, 500) || null;
  if (status === 'suspended' && (!reason || reason.length < 5)) {
    throw badRequest('REASON_REQUIRED', 'Explain why the account is suspended (at least 5 characters).');
  }
  const profile = await withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT name, status FROM v2_players WHERE id = $1 FOR UPDATE', [playerId]);
    if (!rows[0]) throw notFound('Player not found.');
    await tx.query('UPDATE v2_players SET status = $2, status_reason = $3 WHERE id = $1', [playerId, status, reason]);
    if (status === 'suspended') await revokeAllSessions(tx, playerId);
    await audit(tx, staff, status === 'suspended' ? 'player.suspend' : 'player.reactivate', 'player', playerId, {
      playerName: rows[0].name,
      reason,
    });
    return getProfile(tx, playerId);
  });
  if (status === 'suspended') events.emit('endSessions', playerId, 'suspended');
  events.emit('profile', playerId);
  return profile;
}
