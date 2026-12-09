// REST API for version 2, mounted at /api/v2.
//   /auth/*, /me, /wallet/*, /hubs/*, /online ... player endpoints (player session token)
//   /admin/*                                        admin console (staff token, admin or super_admin)
import express, { type NextFunction, type Request, type Response } from 'express';
import { publicConfig } from '../../v2/shared/config';
import type { SessionUser } from '../auth';
import { authenticateStaff, requireStaffRole } from '../staffAuth';
import { getAppConfig, isV2Active, registerVersionSwitchHooks } from '../appVersion';
import { isDbConfigured, pool } from './db';
import { describeDbError, isDbConnectionError } from '../db';
import { AppError, unauthorized } from './errors';
import { ensureV2Schema } from './schema';
import { startEngine } from './engine';
import { getConfig, getConfigWithMeta, updateConfig } from './config';
import * as players from './players';
import * as wallet from './wallet';
import * as hubs from './hubs';
import * as admin from './admin';
import * as cards from './cards';
import * as dama from './dama';
import * as karta from './karta';
import { verifyLedger } from './ledger';
import { presence } from './state';
import { audit, type StaffActor } from './audit';
import { events } from './events';
import { disconnectAll } from './realtime';

// --- Startup ---

let ready: Promise<void> | null = null;

/** Creates/updates the v2 tables and starts the game engine. Safe to call repeatedly. */
export function initV2(): Promise<void> {
  ready ??= (async () => {
    await ensureV2Schema();
    await startEngine();
    await dama.startDama();
    await karta.startKarta();
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

registerVersionSwitchHooks({
  // Open or running Dama matches and Karta tables count as live games too: switching
  // to v1 calls them off and refunds their stakes.
  countLiveHubs: async () => (await hubs.countLiveHubs()) + (await dama.countLiveMatches()) + (await karta.countLiveTables()),
  cancelLiveHubs: async (actor) =>
    (await hubs.cancelAllLiveHubs('version_switch', toStaffActor(actor))) +
    (await dama.closeAllLiveMatches('version_switch')) +
    (await karta.closeAllLiveTables('version_switch')),
  onSwitched: (from, to, actor) => {
    if (to === 'v1') {
      dama.closeAllLiveMatches('version_switch').catch((err) => console.error('[v2] Could not close Dama matches:', err.message));
      karta.closeAllLiveTables('version_switch').catch((err) => console.error('[v2] Could not close Karta tables:', err.message));
      disconnectAll('version_switched');
    }
    audit(pool(), toStaffActor(actor), 'app.version_switch', 'app', 'version', { from, to }).catch((err) =>
      console.error('[v2] Could not audit the version switch:', err.message),
    );
  },
});

// --- Helpers ---

type Handler = (req: Request, res: Response) => Promise<unknown>;

/** Wraps an async handler: the returned value is sent as JSON (201 for POSTs that create). */
const handle =
  (fn: Handler, status = 200) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res)
      .then((body) => {
        if (!res.headersSent) res.status(status).json(body ?? { ok: true });
      })
      .catch(next);
  };

const requestMeta = (req: Request) => ({
  ip: req.ip ?? null,
  userAgent: req.get('user-agent') ?? null,
  origin: req.get('host') ? `${req.protocol}://${req.get('host')}` : null,
});

const toStaffActor = (staff: SessionUser, ip?: string | null): StaffActor => ({
  id: staff.id,
  name: staff.name,
  role: staff.role === 'super_admin' ? 'super_admin' : 'admin',
  ip: ip ?? null,
});

const staffOf = (req: Request, res: Response) => toStaffActor(res.locals.staff as SessionUser, req.ip);
const playerOf = (res: Response) => res.locals.player as players.SessionPlayer;
const param = (req: Request, name: string) => String(req.params[name] ?? '');

// --- Middleware ---

async function ensureReady(_req: Request, _res: Response, next: NextFunction) {
  if (!isDbConfigured()) {
    return next(new AppError(503, 'NO_DATABASE', 'Version 2 needs a PostgreSQL database (set DATABASE_URL).'));
  }
  try {
    await initV2();
    next();
  } catch (err) {
    console.error('[v2] Initialisation failed:', (err as Error).message);
    next(new AppError(503, 'NOT_READY', 'The game server is starting up or its database is unavailable. Try again shortly.'));
  }
}

async function requireV2Active(_req: Request, _res: Response, next: NextFunction) {
  if (await isV2Active()) return next();
  next(new AppError(503, 'V2_INACTIVE', 'Version 2 is not active on this server right now.'));
}

async function requirePlayer(req: Request, res: Response, next: NextFunction) {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    const session = token ? await players.authenticateSession(token) : null;
    if (!session) return next(unauthorized('Your session has ended. Please sign in again.'));
    res.locals.player = session;
    next();
  } catch (err) {
    next(err);
  }
}

// --- Router ---

export const v2Router = express.Router();
v2Router.use(ensureReady);

// Public
v2Router.get(
  '/config/public',
  handle(async () => publicConfig(await getConfig())),
);

// Email links work even while v1 is active (they only confirm an address / sign in).
v2Router.post(
  '/auth/email-token',
  handle(async (req) => players.consumeEmailToken(req.body ?? {}, requestMeta(req))),
);

// ----- Player API (only while v2 is active) -----
const player = express.Router();
player.use(requireV2Active);

player.post('/auth/register', handle(async (req) => players.register(req.body ?? {}, requestMeta(req)), 201));
player.post('/auth/login', handle(async (req) => players.login(req.body ?? {}, requestMeta(req))));
player.post(
  '/auth/magic-link',
  handle(async (req) => {
    await players.requestMagicLink(req.body ?? {}, requestMeta(req));
    return { ok: true };
  }),
);
player.post('/auth/password-reset', handle(async (req) => players.requestPasswordReset(req.body ?? {}, requestMeta(req))));

player.use(requirePlayer);

player.post(
  '/auth/logout',
  handle(async (_req, res) => {
    const me = playerOf(res);
    await players.logout(me.sessionId, me.id);
    return { ok: true };
  }),
);
player.get(
  '/me',
  handle(async (_req, res) => {
    const me = playerOf(res);
    return { player: await players.getProfile(pool(), me.id), wallet: await wallet.getWallet(pool(), me.id) };
  }),
);
player.patch('/me/contact', handle(async (req, res) => players.updateContact(playerOf(res), req.body ?? {}, requestMeta(req))));
player.post(
  '/me/resend-verification',
  handle(async (req, res) => {
    await players.resendVerification(playerOf(res), requestMeta(req));
    return { ok: true };
  }),
);
player.post(
  '/me/password',
  handle(async (req, res) => {
    await players.changePassword(playerOf(res), req.body ?? {});
    return { ok: true };
  }),
);

// Wallet
player.get('/wallet', handle(async (_req, res) => wallet.getWallet(pool(), playerOf(res).id)));
player.get('/wallet/movements', handle(async (req, res) => wallet.listMovements(playerOf(res).id, req.query.cursor)));
player.get('/wallet/requests', handle(async (_req, res) => wallet.listOwnRequests(playerOf(res).id)));
player.post('/wallet/purchase-requests', handle(async (req, res) => wallet.createPurchaseRequest(playerOf(res), req.body ?? {}), 201));
player.post('/wallet/return-requests', handle(async (req, res) => wallet.createReturnRequest(playerOf(res), req.body ?? {}), 201));
player.post('/wallet/requests/:id/cancel', handle(async (req, res) => wallet.cancelOwnRequest(playerOf(res), param(req, 'id'))));

// My cards
player.get('/cards', handle(async (_req, res) => cards.listSavedCards(playerOf(res).id)));
player.post('/cards', handle(async (req, res) => cards.createSavedCard(playerOf(res), req.body ?? {}), 201));
player.patch('/cards/:id', handle(async (req, res) => cards.updateSavedCard(playerOf(res), param(req, 'id'), req.body ?? {})));
player.delete(
  '/cards/:id',
  handle(async (req, res) => {
    await cards.deleteSavedCard(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);

// Hubs
player.get('/hubs', handle(async (req) => hubs.listLobbyHubs({ stake: req.query.stake })));
player.post('/hubs', handle(async (req, res) => hubs.createHub(playerOf(res), req.body ?? {}), 201));
player.get('/hubs/current', handle(async (_req, res) => {
  const me = playerOf(res);
  const hubId = await hubs.currentHubId(pool(), me.id);
  return { hub: hubId ? await hubs.getHubDetail(pool(), hubId, me.id) : null };
}));
player.get('/hubs/:id', handle(async (req, res) => hubs.getHubDetail(pool(), param(req, 'id'), playerOf(res).id)));
player.post('/hubs/:id/join', handle(async (req, res) => hubs.joinHub(playerOf(res), param(req, 'id'), req.body?.card)));
player.post(
  '/hubs/:id/leave',
  handle(async (req, res) => {
    await hubs.leaveHub(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);
player.post('/hubs/:id/start', handle(async (req, res) => hubs.startHub(playerOf(res), param(req, 'id'))));
player.post('/hubs/:id/shuffle-card', handle(async (req, res) => hubs.shuffleCard(playerOf(res), param(req, 'id'))));
player.post('/hubs/:id/card', handle(async (req, res) => hubs.changeCard(playerOf(res), param(req, 'id'), req.body?.card)));
player.post(
  '/hubs/:id/kick',
  handle(async (req, res) => {
    await hubs.kickPlayer(playerOf(res), param(req, 'id'), String(req.body?.playerId ?? ''));
    return { ok: true };
  }),
);
player.post(
  '/hubs/:id/invite',
  handle(async (req, res) => hubs.invitePlayer(playerOf(res), param(req, 'id'), String(req.body?.playerId ?? '')), 201),
);
player.post(
  '/hub-requests/:id/respond',
  handle(async (req, res) => hubs.respondToRequest(playerOf(res), param(req, 'id'), req.body?.accept === true, req.body?.card)),
);
player.post(
  '/hub-requests/:id/cancel',
  handle(async (req, res) => {
    await hubs.withdrawRequest(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);
player.get('/invites', handle(async (_req, res) => hubs.listInvitesFor(pool(), playerOf(res).id)));
player.get('/history', handle(async (req, res) => hubs.listHistory(playerOf(res).id, req.query.cursor)));

// Dama (two-player matches, free or for coins from the same wallet as bingo)
player.get('/dama', handle(async (_req, res) => dama.getSnapshot(pool(), playerOf(res).id)));
player.get('/dama/history', handle(async (_req, res) => dama.listDamaHistory(playerOf(res).id)));
player.post('/dama/matches', handle(async (req, res) => dama.createMatch(playerOf(res), req.body ?? {}), 201));
player.get('/dama/matches/:id', handle(async (req, res) => dama.getMatchView(pool(), param(req, 'id'), playerOf(res).id)));
player.post('/dama/matches/:id/join', handle(async (req, res) => dama.joinMatch(playerOf(res), param(req, 'id'))));
player.post(
  '/dama/matches/:id/cancel',
  handle(async (req, res) => {
    await dama.cancelMatch(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);
player.post(
  '/dama/matches/:id/decline',
  handle(async (req, res) => {
    await dama.declineChallenge(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);
player.post('/dama/matches/:id/move', handle(async (req, res) => dama.playAction(playerOf(res), param(req, 'id'), req.body ?? {})));
player.post('/dama/matches/:id/resign', handle(async (req, res) => dama.resign(playerOf(res), param(req, 'id'))));
player.post('/dama/matches/:id/draw', handle(async (req, res) => dama.answerDraw(playerOf(res), param(req, 'id'), req.body?.choice)));
player.post('/dama/matches/:id/takeback', handle(async (req, res) => dama.answerTakeBack(playerOf(res), param(req, 'id'), req.body?.choice)));
player.post('/dama/matches/:id/claim', handle(async (req, res) => dama.claimAbandoned(playerOf(res), param(req, 'id'))));
player.post('/dama/matches/:id/rematch', handle(async (req, res) => dama.requestRematch(playerOf(res), param(req, 'id'))));

// Karta (Konker and Seka card tables for 2-5 players, free or for coins from the same wallet)
player.get('/karta', handle(async (_req, res) => karta.getSnapshot(pool(), playerOf(res).id)));
player.get('/karta/history', handle(async (_req, res) => karta.listKartaHistory(playerOf(res).id)));
player.post('/karta/tables', handle(async (req, res) => karta.createTable(playerOf(res), req.body ?? {}), 201));
player.get('/karta/tables/:id', handle(async (req, res) => karta.getTableView(pool(), param(req, 'id'), playerOf(res).id)));
player.post('/karta/tables/:id/join', handle(async (req, res) => karta.joinTable(playerOf(res), param(req, 'id'))));
player.post('/karta/tables/:id/start', handle(async (req, res) => karta.startNow(playerOf(res), param(req, 'id'))));
player.post('/karta/tables/:id/leave', handle(async (req, res) => karta.leaveTable(playerOf(res), param(req, 'id'))));
player.post('/karta/tables/:id/invite', handle(async (req, res) => karta.invitePlayer(playerOf(res), param(req, 'id'), req.body?.playerId)));
player.post(
  '/karta/tables/:id/decline',
  handle(async (req, res) => {
    await karta.declineInvite(playerOf(res), param(req, 'id'));
    return { ok: true };
  }),
);
player.post('/karta/tables/:id/action', handle(async (req, res) => karta.playAction(playerOf(res), param(req, 'id'), req.body ?? {})));
player.post('/karta/tables/:id/rematch', handle(async (req, res) => karta.requestRematch(playerOf(res), param(req, 'id'))));
player.post('/karta/tables/:id/react', handle(async (req, res) => karta.sendReaction(playerOf(res), param(req, 'id'), req.body ?? {})));
player.get(
  '/online',
  handle(async () => ({ count: presence.count() })),
);

// ----- Admin API -----
const adminRouter = express.Router();
adminRouter.use(authenticateStaff, requireStaffRole('admin', 'super_admin'));
const superAdminOnly = requireStaffRole('super_admin');

adminRouter.get('/overview', handle(async () => admin.getOverview(await getAppConfig())));
adminRouter.get('/requests', handle(async (req) => wallet.listRequestsForAdmin(req.query)));
adminRouter.post(
  '/requests/:id/approve',
  handle(async (req, res) => wallet.reviewRequest(staffOf(req, res), param(req, 'id'), 'approve', req.body?.note)),
);
adminRouter.post(
  '/requests/:id/reject',
  handle(async (req, res) => wallet.reviewRequest(staffOf(req, res), param(req, 'id'), 'reject', req.body?.note)),
);

adminRouter.get('/players', handle(async (req) => admin.listPlayers(req.query)));
adminRouter.get('/players/:id', handle(async (req) => admin.getPlayerDetail(param(req, 'id'))));
adminRouter.get(
  '/players/:id/movements',
  handle(async (req) => admin.listLedger({ playerId: param(req, 'id'), cursor: req.query.cursor, type: req.query.type })),
);
adminRouter.post(
  '/players/:id/status',
  handle(async (req, res) => {
    const profile = await players.setPlayerStatus(staffOf(req, res), param(req, 'id'), req.body ?? {});
    if (profile.status === 'suspended') {
      await hubs.removeFromWaitingHubs(profile.id);
      await dama.removeSuspendedPlayer(profile.id);
      await karta.removeSuspendedPlayer(profile.id);
    }
    return profile;
  }),
);
adminRouter.post(
  '/players/:id/adjust',
  superAdminOnly,
  handle(async (req, res) => wallet.adjustBalance(staffOf(req, res), param(req, 'id'), req.body ?? {})),
);

adminRouter.get('/hubs', handle(async (req) => hubs.listHubsForAdmin(req.query)));
adminRouter.get('/hubs/:id', handle(async (req) => hubs.getHubDetail(pool(), param(req, 'id'), null)));
adminRouter.post(
  '/hubs/:id/cancel',
  handle(async (req, res) => {
    const reason = String(req.body?.reason ?? '').trim().slice(0, 200) || 'cancelled_by_admin';
    const cancelled = await hubs.cancelHub(param(req, 'id'), reason, staffOf(req, res));
    if (!cancelled) throw new AppError(409, 'HUB_NOT_OPEN', 'This hub is already finished or cancelled.');
    return { ok: true };
  }),
);

adminRouter.get('/ledger', superAdminOnly, handle(async (req) => admin.listLedger(req.query)));
adminRouter.post(
  '/ledger/verify',
  superAdminOnly,
  handle(async (req, res) => {
    const report = await verifyLedger();
    await audit(pool(), staffOf(req, res), 'ledger.verify', 'ledger', null, { ok: report.ok, problems: report.problems.length });
    return report;
  }),
);
adminRouter.post(
  '/vault/mint',
  superAdminOnly,
  handle(async (req, res) => ({ txId: await wallet.mintToVault(staffOf(req, res), req.body ?? {}) })),
);
adminRouter.get('/supply', handle(async () => admin.getSupply()));

adminRouter.get('/config', superAdminOnly, handle(async () => getConfigWithMeta()));
adminRouter.put(
  '/config',
  superAdminOnly,
  handle(async (req, res) => updateConfig(req.body?.changes ?? {}, Number(req.body?.revision ?? -1), staffOf(req, res))),
);
adminRouter.get('/audit', superAdminOnly, handle(async (req) => admin.listAudit(req.query)));
// Unknown admin endpoint: answer here instead of falling through to the player routes.
adminRouter.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found.', code: 'NOT_FOUND' });
});

v2Router.use('/admin', adminRouter);
v2Router.use(player);

// Errors: stable JSON shape { error, code, details? }.
v2Router.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.', code: 'INVALID_JSON' });
  }
  if (isDbConnectionError(err)) {
    // Not a bug in the request: the database is down or restarting. Clients show
    // "server not responding" and retry; nothing was changed (transactions roll back).
    console.error(`[v2] Database unavailable: ${describeDbError(err)}`);
    return res
      .status(503)
      .json({ error: 'The game server is having trouble right now. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
  }
  console.error('[v2] Unhandled error:', err);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.', code: 'INTERNAL' });
});

// Unknown v2 endpoint.
v2Router.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found.', code: 'NOT_FOUND' });
});

export { events };
