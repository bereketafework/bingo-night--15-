import "./server/env";
import express, { type NextFunction, type Request, type Response } from "express";
import {
  DEFAULT_WINNING_PATTERNS,
  createUser,
  deleteGameLogs,
  deleteUser,
  describeDbError,
  findUserById,
  findUserByName,
  getPool,
  getSetting,
  initDatabase,
  insertGameLog,
  isDbConfigured,
  isDbConnectionError,
  listGameLogs,
  listUsers,
  updateUserPassword,
  upsertSetting,
} from "./server/db";
import {
  type SessionUser,
  type UserRole,
  clearLoginFailures,
  createToken,
  hashPassword,
  isLoginBlocked,
  manageableRoles,
  recordLoginFailure,
  verifyPassword,
  verifyToken,
} from "./server/auth";
import { appVersionRouter } from "./server/appVersion";
import { v2Router } from "./server/v2/routes";

// Demo accounts, used only when no DATABASE_URL is configured at all.
const OFFLINE_USERS: Record<string, { password: string; role: UserRole }> = {
  superadmin: { password: "superadmin123", role: "super_admin" },
  admin: { password: "admin123", role: "admin" },
  manager1: { password: "pass123", role: "manager" },
  manager2: { password: "pass123", role: "manager" },
};

const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,32}$/;
const MIN_PASSWORD_LENGTH = 6;

// Who may change each setting, and what values are allowed.
const SETTING_RULES: Record<
  string,
  { roles: UserRole[]; validate: (value: string) => string | null }
> = {
  winner_prize_percentage: {
    roles: ["admin", "super_admin"],
    validate: (value) => {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 && n <= 1
        ? null
        : "Prize percentage must be between 0 and 100.";
    },
  },
  enabled_winning_patterns: {
    roles: ["super_admin"],
    validate: (value) => {
      try {
        const list = JSON.parse(value);
        return Array.isArray(list) &&
          list.length > 0 &&
          list.every((p) => DEFAULT_WINNING_PATTERNS.includes(p))
          ? null
          : "Enable at least one valid winning pattern.";
      } catch {
        return "Invalid winning pattern list.";
      }
    },
  },
};

// Schema creation + seeding runs lazily on the first request (this also covers
// the serverless entry in api/index.ts). After a failure, retry at most every
// few seconds instead of on every request.
const INIT_RETRY_MS = 10_000;
let dbInit: Promise<void> | null = null;
let lastInitFailure = 0;

function ensureDbReady(): Promise<void> {
  if (!isDbConfigured()) return Promise.resolve();
  if (!dbInit && Date.now() - lastInitFailure >= INIT_RETRY_MS) {
    dbInit = initDatabase().catch((err) => {
      console.error(`Database initialization failed: ${describeDbError(err)}`);
      lastInitFailure = Date.now();
      dbInit = null;
    });
  }
  return dbInit ?? Promise.resolve();
}

// --- Auth middleware ---

/** Requires a valid session token; the signed-in user ends up in res.locals.user. */
async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? "";
  const session = header.startsWith("Bearer ") ? verifyToken(header.slice(7)) : null;
  if (!session) {
    return res.status(401).json({ error: "Your session has expired. Please sign in again." });
  }

  if (isDbConfigured()) {
    // Reject tokens of users that were deleted or changed role after signing in.
    try {
      const user = await findUserById(session.id);
      if (!user || user.role !== session.role) {
        return res.status(401).json({ error: "Your session is no longer valid. Please sign in again." });
      }
    } catch (err) {
      return res.status(503).json({ error: `Database unavailable: ${describeDbError(err)}` });
    }
  }

  res.locals.user = session;
  next();
}

const requireRole =
  (...roles: UserRole[]) =>
  (_req: Request, res: Response, next: NextFunction) => {
    const user = res.locals.user as SessionUser;
    if (!roles.includes(user.role)) {
      return res.status(403).json({ error: "You do not have permission to do that." });
    }
    next();
  };

const requireDb = (_req: Request, res: Response, next: NextFunction) => {
  if (!isDbConfigured()) {
    return res
      .status(503)
      .json({ error: "The database is not configured, so changes cannot be saved." });
  }
  next();
};

const app = express();
// Behind a reverse proxy (nginx, Caddy, a load balancer) set TRUST_PROXY (e.g. "1")
// so req.ip is the player's address, which rate limits and audit logs rely on.
if (process.env.TRUST_PROXY) {
  const value = process.env.TRUST_PROXY;
  app.set("trust proxy", /^\d+$/.test(value) ? Number(value) : value === "true" ? true : value);
}
app.use(express.json({ limit: "1mb" }));

const dbReady = async (_req: Request, _res: Response, next: NextFunction) => {
  await ensureDbReady();
  next();
};

// Health check for the app (connection banner, offline page) and for monitors:
// 200 when the server can serve games, 503 when its database cannot be reached.
// No auth, never cached, and cheap: one "SELECT 1" with a short time limit.
const HEALTH_DB_TIMEOUT_MS = 3_000;
app.get("/api/health", async (_req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!isDbConfigured()) return res.json({ ok: true, db: "off" });
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getPool().query("SELECT 1"),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("database check timed out")), HEALTH_DB_TIMEOUT_MS);
      }),
    ]);
    res.json({ ok: true, db: "up" });
  } catch {
    res.status(503).json({ ok: false, db: "down" });
  } finally {
    clearTimeout(timer);
  }
});

// Version 2 (player accounts, game hubs, coins) and the version switch.
app.use("/api/v2", dbReady, v2Router);
app.use("/api", dbReady, appVersionRouter);

// --- API ROUTES ---

const apiRouter = express.Router();

apiRouter.use(async (_req, _res, next) => {
  await ensureDbReady();
  next();
});

// POST login: returns the user and a session token
apiRouter.post("/auth/login", async (req, res) => {
  const name = String(req.body?.name ?? "").trim();
  const password = String(req.body?.password ?? "");
  if (!name || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }

  const clientKey = req.ip ?? "unknown";
  if (isLoginBlocked(clientKey)) {
    return res
      .status(429)
      .json({ error: "Too many failed sign-in attempts. Try again in a few minutes." });
  }

  let user: SessionUser | null = null;
  if (!isDbConfigured()) {
    const offline = OFFLINE_USERS[name];
    if (offline && offline.password === password) {
      user = { id: `local-${name}`, name, role: offline.role };
    }
  } else {
    try {
      const row = await findUserByName(name);
      if (row) {
        const { ok, needsRehash } = await verifyPassword(password, row.password);
        if (ok) {
          user = { id: row.id, name: row.name, role: row.role as UserRole };
          if (needsRehash) {
            // Upgrade legacy SHA-256 hashes; a failure here must not block sign-in.
            hashPassword(password)
              .then((hash) => updateUserPassword(row.id, hash))
              .catch((err) =>
                console.error(`Failed to upgrade password hash: ${describeDbError(err)}`),
              );
          }
        }
      }
    } catch (err) {
      return res.status(503).json({ error: `Database unavailable: ${describeDbError(err)}` });
    }
  }

  if (!user) {
    recordLoginFailure(clientKey);
    return res.status(401).json({ error: "Invalid username or password" });
  }
  clearLoginFailures(clientKey);
  res.json({ user, token: createToken(user) });
});

// GET the signed-in user (used to restore a session after a page reload)
apiRouter.get("/auth/me", authenticate, (_req, res) => {
  res.json({ user: res.locals.user });
});

// GET users (admins see managers; super admins see everyone)
apiRouter.get(
  "/users",
  authenticate,
  requireRole("admin", "super_admin"),
  async (req, res) => {
    try {
      if (!isDbConfigured()) return res.json([]);
      const actor = res.locals.user as SessionUser;
      const requested = (req.query.role as string) || undefined;
      const role = actor.role === "admin" ? "manager" : requested;
      res.json(await listUsers(role));
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

// POST create a user with a role the signed-in user may manage
apiRouter.post(
  "/users",
  authenticate,
  requireRole("admin", "super_admin"),
  requireDb,
  async (req, res) => {
    const actor = res.locals.user as SessionUser;
    const name = String(req.body?.name ?? "").trim();
    const password = String(req.body?.password ?? "");
    const role = req.body?.role as UserRole;

    if (!USERNAME_PATTERN.test(name)) {
      return res.status(400).json({
        error: "Usernames must be 3-32 characters: letters, numbers, dots, dashes or underscores.",
      });
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .json({ error: `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    if (!manageableRoles(actor.role).includes(role)) {
      return res.status(403).json({ error: "You cannot create users with that role." });
    }

    try {
      const created = await createUser(name, await hashPassword(password), role);
      if (!created) {
        return res.status(409).json({ error: `The username '${name}' is already taken.` });
      }
      res.status(201).json({ message: `User '${name}' created as ${role}.` });
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

/** Loads the target user and checks the signed-in user may manage them. */
async function loadManageableUser(req: Request, res: Response) {
  const actor = res.locals.user as SessionUser;
  const target = await findUserById(String(req.params.id));
  if (!target) {
    res.status(404).json({ error: "User not found." });
    return null;
  }
  if (target.id === actor.id) {
    res.status(400).json({ error: "You cannot change your own account here." });
    return null;
  }
  if (!manageableRoles(actor.role).includes(target.role as UserRole)) {
    res.status(403).json({ error: "You do not have permission to manage this user." });
    return null;
  }
  return target;
}

// DELETE a user
apiRouter.delete(
  "/users/:id",
  authenticate,
  requireRole("admin", "super_admin"),
  requireDb,
  async (req, res) => {
    try {
      const target = await loadManageableUser(req, res);
      if (!target) return;
      await deleteUser(target.id);
      res.json({ message: `User '${target.name}' deleted.` });
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

// PUT reset a user's password
apiRouter.put(
  "/users/:id/password",
  authenticate,
  requireRole("admin", "super_admin"),
  requireDb,
  async (req, res) => {
    const password = String(req.body?.password ?? "");
    if (password.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .json({ error: `Passwords must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    try {
      const target = await loadManageableUser(req, res);
      if (!target) return;
      await updateUserPassword(target.id, await hashPassword(password));
      res.json({ message: `Password for '${target.name}' updated.` });
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

// GET game logs (managers only ever see their own games)
apiRouter.get("/game-logs", authenticate, async (req, res) => {
  try {
    if (!isDbConfigured()) return res.json([]);
    const actor = res.locals.user as SessionUser;
    const period = req.query.period as string;
    const requestedManager = req.query.managerId as string;

    let since: Date | undefined;
    if (period && period !== "all") {
      since = new Date();
      since.setDate(since.getDate() - (period === "7d" ? 7 : 30));
    }

    const managerId =
      actor.role === "manager"
        ? actor.id
        : requestedManager && requestedManager !== "all"
          ? requestedManager
          : undefined;

    res.json(await listGameLogs({ since, managerId }));
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

// POST save a game log for the signed-in manager
apiRouter.post(
  "/game-logs",
  authenticate,
  requireRole("manager"),
  requireDb,
  async (req, res) => {
    const log = req.body?.log;
    if (
      !log ||
      typeof log.gameId !== "string" ||
      typeof log.startTime !== "string" ||
      !log.settings ||
      !Array.isArray(log.players) ||
      !Array.isArray(log.calledNumbersSequence)
    ) {
      return res.status(400).json({ error: "A complete game log is required." });
    }
    try {
      const actor = res.locals.user as SessionUser;
      await insertGameLog({ ...log, managerId: actor.id, managerName: actor.name });
      res.status(201).json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

// POST clear game logs (all, or older than N days)
apiRouter.post(
  "/game-logs/clear",
  authenticate,
  requireRole("super_admin"),
  requireDb,
  async (req, res) => {
    try {
      const days = parseInt(req.body?.olderThanDays, 10);
      let before: Date | undefined;
      if (Number.isFinite(days) && days > 0) {
        before = new Date();
        before.setDate(before.getDate() - days);
      }
      const deletedCount = await deleteGameLogs(before);
      res.json({
        deletedCount,
        message: before
          ? `Cleared ${deletedCount} game logs older than ${days} days.`
          : `Cleared all ${deletedCount} game logs.`,
      });
    } catch (err: any) {
      res.status(500).json({ error: describeDbError(err) });
    }
  },
);

// GET a system setting
apiRouter.get("/settings/:key", authenticate, async (req, res) => {
  if (!isDbConfigured()) {
    return res.json({ value: null, warning: "Database not configured yet" });
  }
  const key = String(req.params.key);
  try {
    res.json({ value: await getSetting(key) });
  } catch (err: any) {
    console.error(`Failed to fetch setting ${key}: ${describeDbError(err)}`);
    res.json({ value: null, warning: "Database connection failed, using defaults" });
  }
});

// POST update a system setting
apiRouter.post("/settings", authenticate, requireDb, async (req, res) => {
  const actor = res.locals.user as SessionUser;
  const key = String(req.body?.key ?? "");
  const value = req.body?.value;
  const rule = SETTING_RULES[key];
  if (!rule || value === undefined) {
    return res.status(400).json({ error: "Unknown setting." });
  }
  if (!rule.roles.includes(actor.role)) {
    return res.status(403).json({ error: "You do not have permission to change this setting." });
  }
  const problem = rule.validate(String(value));
  if (problem) return res.status(400).json({ error: problem });

  try {
    await upsertSetting(key, String(value));
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: "Database save failed: " + describeDbError(err) });
  }
});

// GET currently enabled winning patterns (public: also used as a health check)
apiRouter.get("/winning-patterns", async (_req, res) => {
  if (isDbConfigured()) {
    try {
      const value = await getSetting("enabled_winning_patterns");
      const patterns = value ? JSON.parse(value) : null;
      if (Array.isArray(patterns) && patterns.length > 0) {
        return res.json(patterns);
      }
    } catch (err) {
      console.error(`Failed to load winning patterns, using defaults: ${describeDbError(err)}`);
    }
  }
  res.json(DEFAULT_WINNING_PATTERNS);
});

app.use("/api", apiRouter);
app.use("/", apiRouter);

// Global error handler for unhandled errors. Bad requests get a 4xx, a database
// outage a 503 (clients treat it as "server down" and retry), anything else a
// 500 that does not leak internals to the browser.
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON body." });
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
  if (isDbConnectionError(err)) {
    console.error(`Database unavailable: ${describeDbError(err)}`);
    return res.status(503).json({ error: "The game server is having trouble right now. Please try again shortly." });
  }
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Something went wrong on the server. Please try again." });
});

export { ensureDbReady };
export default app;
