// Which version of the app is served: v1 (manager-hosted P2P games) or v2
// (player accounts, game hubs and coins). Both stay installed; one is active.
//
// The active version at startup comes from, in order:
//   1. the command line:  npm run dev:v2  /  node dist/server.cjs --app-version=v2
//   2. the version a Super Admin last switched to (saved in the database)
//   3. the APP_VERSION environment variable
//   4. v1
// A Super Admin can switch at any time without a restart.
import express, { type Request, type Response } from 'express';
import type { AppConfigResponse, AppVersion } from '../v2/shared/types';
import { describeDbError, getSetting, isDbConfigured, upsertSetting } from './db';
import { authenticateStaff, requireStaffRole } from './staffAuth';
import type { SessionUser } from './auth';

const SETTING_KEY = 'app_version';

const parseVersion = (value: unknown): AppVersion | null => {
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'v1' || text === '1' ? 'v1' : text === 'v2' || text === '2' ? 'v2' : null;
};

/** Reads `--app-version=v2`, `--app-version v2`, `--v2` or `--v1` from the process arguments. */
export function parseVersionArg(argv: string[]): AppVersion | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--v1' || arg === '--v2') return arg.slice(2) as AppVersion;
    if (arg.startsWith('--app-version=')) return parseVersion(arg.slice('--app-version='.length));
    if (arg === '--app-version') return parseVersion(argv[i + 1]);
  }
  return null;
}

let cliVersion: AppVersion | null = null;
let realtimeAvailable = false;
let state: { version: AppVersion; source: AppConfigResponse['source'] } | null = null;
let loading: Promise<void> | null = null;

export const setCliVersion = (version: AppVersion | null) => {
  cliVersion = version;
  state = null;
};

/** Called by server.ts once the WebSocket endpoint is attached (not on serverless hosts). */
export const setRealtimeAvailable = (available: boolean) => {
  realtimeAvailable = available;
};

export const serverDefault = (): AppVersion => parseVersion(process.env.APP_VERSION) ?? 'v1';

const v2Supported = () => realtimeAvailable && isDbConfigured();

async function load(): Promise<void> {
  if (cliVersion) {
    state = { version: cliVersion, source: 'cli' };
    return;
  }
  let saved: AppVersion | null = null;
  if (isDbConfigured()) {
    try {
      saved = parseVersion(await getSetting(SETTING_KEY));
    } catch (err) {
      console.error(`Could not read the saved app version, using the default: ${describeDbError(err)}`);
      return; // leave state unset so the next request tries again
    }
  }
  if (saved) state = { version: saved, source: 'saved' };
  else if (process.env.APP_VERSION && parseVersion(process.env.APP_VERSION)) state = { version: serverDefault(), source: 'env' };
  else state = { version: 'v1', source: 'fallback' };
}

export async function getAppConfig(): Promise<AppConfigResponse> {
  if (!state) {
    loading ??= load().finally(() => {
      loading = null;
    });
    await loading;
  }
  const current = state ?? { version: serverDefault(), source: 'env' as const };
  const supported = v2Supported();
  return {
    version: current.version === 'v2' && !supported ? 'v1' : current.version,
    source: current.source,
    serverDefault: serverDefault(),
    v2Supported: supported,
  };
}

export const isV2Active = async () => (await getAppConfig()).version === 'v2';

/** Hooks the v2 module registers so switching away can close live games. */
export interface VersionSwitchHooks {
  countLiveHubs: () => Promise<number>;
  cancelLiveHubs: (actor: SessionUser) => Promise<number>;
  onSwitched: (from: AppVersion, to: AppVersion, actor: SessionUser) => void;
}
let hooks: VersionSwitchHooks | null = null;
export const registerVersionSwitchHooks = (h: VersionSwitchHooks) => {
  hooks = h;
};

/** Express routes: GET /app-config (public) and POST /app-version (Super Admin). */
export const appVersionRouter = express.Router();

appVersionRouter.get('/app-config', async (_req: Request, res: Response) => {
  res.json(await getAppConfig());
});

appVersionRouter.post(
  '/app-version',
  authenticateStaff,
  requireStaffRole('super_admin'),
  async (req: Request, res: Response) => {
    const requested = req.body?.version;
    const target = requested === 'default' ? 'default' : parseVersion(requested);
    if (!target) return res.status(400).json({ error: 'Version must be v1, v2 or default.', code: 'INVALID_VERSION' });
    if (!isDbConfigured()) {
      return res.status(503).json({ error: 'The database is not configured, so the version cannot be saved.', code: 'NO_DATABASE' });
    }
    const resolved: AppVersion = target === 'default' ? serverDefault() : target;
    if (resolved === 'v2' && !v2Supported()) {
      return res.status(409).json({
        error: 'Version 2 needs the Node server with WebSockets (npm start or Docker); it cannot run on this host.',
        code: 'V2_UNSUPPORTED',
      });
    }

    const before = await getAppConfig();
    const actor = res.locals.staff as SessionUser;
    let cancelledHubs = 0;
    if (before.version === 'v2' && resolved === 'v1' && hooks) {
      const live = await hooks.countLiveHubs();
      if (live > 0 && req.body?.force !== true) {
        return res.status(409).json({
          error: `${live} game hub(s) are open or running. Switching to v1 cancels them and refunds every stake.`,
          code: 'LIVE_HUBS',
          details: { liveHubs: live },
        });
      }
      if (live > 0) cancelledHubs = await hooks.cancelLiveHubs(actor);
    }

    try {
      await upsertSetting(SETTING_KEY, target === 'default' ? '' : target);
    } catch (err) {
      return res.status(500).json({ error: `Could not save the version: ${describeDbError(err)}`, code: 'SAVE_FAILED' });
    }
    state = cliVersion && target !== 'default' ? { version: resolved, source: 'saved' } : null;
    if (target === 'default' && cliVersion) state = { version: resolved, source: 'env' };
    const after = await getAppConfig();
    console.log(`App version switched from ${before.version} to ${after.version} by ${actor.name}.`);
    if (after.version !== before.version) hooks?.onSwitched(before.version, after.version, actor);
    res.json({ ...after, cancelledHubs });
  },
);
