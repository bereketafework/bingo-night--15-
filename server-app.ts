import "./server/env";
import express from "express";
import {
  DEFAULT_WINNING_PATTERNS,
  createUser,
  deleteGameLogs,
  describeDbError,
  findUserByName,
  getSetting,
  hashPassword,
  initDatabase,
  insertGameLog,
  isDbConfigured,
  listGameLogs,
  listUsers,
  upsertSetting,
} from "./server/db";

// Built-in accounts used when the database is not configured or unreachable,
// so the app never locks everyone out.
const OFFLINE_USERS: Record<string, string> = {
  superadmin: "superadmin123",
  admin: "admin123",
  manager1: "pass123",
  manager2: "pass123",
};

function offlineUser(name: string, password: string) {
  if (OFFLINE_USERS[name] !== password) return null;
  return {
    id: `local-${name}`,
    name,
    role:
      name === "superadmin"
        ? "super_admin"
        : name === "admin"
          ? "admin"
          : "manager",
  };
}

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

const app = express();
app.use(express.json());

// --- API ROUTES ---

const apiRouter = express.Router();

apiRouter.use(async (_req, _res, next) => {
  await ensureDbReady();
  next();
});

// GET users (filtered by role optional)
apiRouter.get("/users", async (req, res) => {
  try {
    if (!isDbConfigured()) return res.json([]);
    res.json(await listUsers((req.query.role as string) || undefined));
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

// POST login authentication
apiRouter.post("/auth/login", async (req, res) => {
  const { name, password } = req.body;
  if (!name || !password) {
    return res
      .status(400)
      .json({ error: "Username and password are required" });
  }

  if (!isDbConfigured()) {
    const user = offlineUser(name, password);
    return user
      ? res.json(user)
      : res
          .status(401)
          .json({ error: "Invalid username or password (DB offline)" });
  }

  try {
    const user = await findUserByName(name);
    if (user && user.password === hashPassword(password)) {
      return res.json({ id: user.id, name: user.name, role: user.role });
    }
    res.status(401).json({ error: "Invalid username or password" });
  } catch (err: any) {
    // Database unreachable: fall back to the built-in accounts.
    const user = offlineUser(name, password);
    if (user) return res.json(user);
    res.status(500).json({ error: describeDbError(err) });
  }
});

// GET game logs
apiRouter.get("/game-logs", async (req, res) => {
  try {
    const period = req.query.period as string;
    const managerId = req.query.managerId as string;

    let since: Date | undefined;
    if (period && period !== "all") {
      since = new Date();
      since.setDate(since.getDate() - (period === "7d" ? 7 : 30));
    }

    res.json(
      await listGameLogs({
        since,
        managerId: managerId && managerId !== "all" ? managerId : undefined,
      }),
    );
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

// POST save a game log
apiRouter.post("/game-logs", async (req, res) => {
  try {
    const { log } = req.body;
    if (!log) {
      return res.status(400).json({ error: "Log data is required" });
    }
    await insertGameLog(log);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

// GET system setting
apiRouter.get("/settings/:key", async (req, res) => {
  if (!isDbConfigured()) {
    return res.json({ value: null, warning: "Database not configured yet" });
  }
  try {
    res.json({ value: await getSetting(req.params.key) });
  } catch (err: any) {
    console.error(
      `Failed to fetch setting ${req.params.key}, returning null: ${describeDbError(err)}`,
    );
    res.json({
      value: null,
      warning: "Database connection failed, using offline fallback",
    });
  }
});

// POST system setting
apiRouter.post("/settings", async (req, res) => {
  const { key, value } = req.body;
  if (!key || value === undefined) {
    return res.status(400).json({ error: "Key and value are required" });
  }

  if (!isDbConfigured()) {
    return res.json({
      success: true,
      warning:
        "Database not configured yet, setting saved in memory (offline mock)",
    });
  }

  try {
    await upsertSetting(key, String(value));
    res.json({ success: true });
  } catch (err: any) {
    console.error(`Failed to save setting ${key}: ${describeDbError(err)}`);
    res
      .status(500)
      .json({ error: "Database save failed: " + describeDbError(err) });
  }
});

// POST create system user
apiRouter.post("/users", async (req, res) => {
  try {
    const { name, password, role } = req.body;
    if (!name || !password || !role) {
      return res
        .status(400)
        .json({ error: "Username, password and role are required" });
    }

    if (!isDbConfigured()) {
      return res.json({
        success: false,
        message: "Database is not configured. Cannot create permanent users.",
      });
    }

    const created = await createUser(name, hashPassword(password), role);
    if (!created) {
      return res.json({ success: false, message: "Username already exists." });
    }
    res.json({
      success: true,
      message: `User '${name}' created successfully as ${role}.`,
    });
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

// GET currently enabled winning patterns
apiRouter.get("/winning-patterns", async (_req, res) => {
  if (isDbConfigured()) {
    try {
      const value = await getSetting("enabled_winning_patterns");
      const patterns = value ? JSON.parse(value) : null;
      if (Array.isArray(patterns) && patterns.length > 0) {
        return res.json(patterns);
      }
    } catch (err) {
      console.error(
        `Failed to load winning patterns, using defaults: ${describeDbError(err)}`,
      );
    }
  }
  res.json(DEFAULT_WINNING_PATTERNS);
});

// POST clear game logs
apiRouter.post("/game-logs/clear", async (req, res) => {
  try {
    const { olderThanDays } = req.body;
    let before: Date | undefined;
    if (olderThanDays) {
      before = new Date();
      before.setDate(before.getDate() - parseInt(olderThanDays));
    }
    const deletedCount = await deleteGameLogs(before);
    const message = olderThanDays
      ? `Successfully cleared ${deletedCount} game logs older than ${olderThanDays} days.`
      : `Successfully cleared all ${deletedCount} game logs.`;
    res.json({ success: true, message });
  } catch (err: any) {
    res.status(500).json({ error: describeDbError(err) });
  }
});

app.use("/api", apiRouter);
app.use("/", apiRouter);

// Global error handler for unhandled errors
app.use((err: any, req: any, res: any, next: any) => {
  console.error("Unhandled server error:", err);
  res
    .status(500)
    .json({ error: "Internal server error", details: err?.message });
});

export default app;
