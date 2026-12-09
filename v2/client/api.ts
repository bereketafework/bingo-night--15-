// REST client for version 2. Players use their own session token; the admin
// console reuses the staff session from the v1 sign-in (services/api.ts).
import type { CallSpeed, EconomyConfig, PublicEconomyConfig, WalletBucket } from '../shared/config';
import type {
  EmailLinkResult,
  AdminAuditEntry,
  AdminHubRow,
  AdminOverview,
  AdminPlayerDetail,
  AdminPlayerRow,
  AppConfigResponse,
  AuthResponse,
  CardChoice,
  CoinRequest,
  ConfigResponse,
  CreateHubInput,
  GameHistoryItem,
  HubDetail,
  HubJoinRequest,
  HubSummary,
  IntegrityReport,
  LedgerTxView,
  Paged,
  PlayerProfile,
  SavedCard,
  SupplyStats,
  WalletBalances,
  WalletMovement,
} from '../shared/types';
import type { CreateDamaMatchInput, DamaHistoryItem, DamaMatchView, DamaSnapshot, DamaTakeBackChoice } from '../shared/dama/match';
import type { DamaAction } from '../shared/dama/rules';
import type { CreateKartaTableInput, KartaHistoryItem, KartaSnapshot, KartaTableView } from '../shared/karta/table';
import type { KartaAction } from '../shared/karta/rules';
import { clearSession as clearStaffSession, loadSession as loadStaffSession } from '../../services/api';
import {
  RequestTimeoutError,
  fetchWithTimeout,
  isServerDownStatus,
  reportServerFailure,
  reportServerOk,
} from '../../components/connectivity';
import type { BingoCard } from '../../types';

// --- Player session storage ---

const PLAYER_TOKEN_KEY = 'bingo_v2_player_token';

export const loadPlayerToken = (): string | null => {
  try {
    return localStorage.getItem(PLAYER_TOKEN_KEY);
  } catch {
    return memoryToken;
  }
};

let memoryToken: string | null = null;

export const savePlayerToken = (token: string) => {
  memoryToken = token;
  try {
    localStorage.setItem(PLAYER_TOKEN_KEY, token);
  } catch {
    // Private mode: the session lasts until the tab closes.
  }
};

export const clearPlayerToken = () => {
  memoryToken = null;
  try {
    localStorage.removeItem(PLAYER_TOKEN_KEY);
  } catch {
    // ignore
  }
};

// --- Errors ---

export class V2ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: any,
  ) {
    super(message);
  }
}

type AuthKind = 'player' | 'staff' | 'none';
let playerUnauthorized: (() => void) | null = null;
let staffUnauthorized: (() => void) | null = null;
export const onPlayerUnauthorized = (handler: (() => void) | null) => {
  playerUnauthorized = handler;
};
export const onStaffUnauthorized = (handler: (() => void) | null) => {
  staffUnauthorized = handler;
};

interface CallOptions {
  method?: string;
  body?: unknown;
  auth?: AuthKind;
  base?: string;
  /** Give up after this long (default 20 s), so a hung server never leaves a spinner turning. */
  timeoutMs?: number;
  /**
   * Safe to send again when the first try may not have arrived: reads, and writes
   * the server applies once (an idempotency key). These retry by themselves.
   */
  idempotent?: boolean;
}

/** Errors worth one more try: the request may never have reached the server. */
const TRANSIENT = new Set(['NETWORK', 'TIMEOUT', 'SERVER_DOWN']);
const RETRY_DELAYS_MS = [600, 1800];
const DEFAULT_TIMEOUT_MS = 20_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function callOnce<T>(path: string, options: CallOptions): Promise<T> {
  const auth = options.auth ?? 'player';
  const token = auth === 'player' ? loadPlayerToken() : auth === 'staff' ? loadStaffSession()?.token : null;
  let response: Response;
  try {
    response = await fetchWithTimeout(
      `${options.base ?? '/api/v2'}${path}`,
      {
        method: options.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  } catch (err) {
    reportServerFailure();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new V2ApiError("You're offline. Check your internet connection.", 0, 'OFFLINE');
    }
    if (err instanceof RequestTimeoutError) throw new V2ApiError('The server took too long to answer. Try again.', 0, 'TIMEOUT');
    throw new V2ApiError('Cannot reach the server. Check your connection.', 0, 'NETWORK');
  }
  const data = await response.json().catch(() => ({}));
  // A proxy's "bad gateway" page, or our server saying it cannot work right now
  // (database unreachable): either way the game server is effectively down.
  if (isServerDownStatus(response.status) && (!data?.code || data.code === 'SERVICE_UNAVAILABLE')) {
    reportServerFailure();
    throw new V2ApiError('The game server is not responding right now. Try again in a moment.', response.status, 'SERVER_DOWN');
  }
  reportServerOk();
  if (response.status === 401 && token) {
    if (auth === 'player') {
      clearPlayerToken();
      playerUnauthorized?.();
    } else if (auth === 'staff') {
      clearStaffSession();
      staffUnauthorized?.();
    }
  }
  if (!response.ok) {
    if (response.status >= 500 && !data?.code) {
      throw new V2ApiError('Something went wrong on the server. Please try again.', response.status, 'INTERNAL');
    }
    throw new V2ApiError(data?.error || `Request failed (${response.status})`, response.status, data?.code, data?.details);
  }
  return data as T;
}

async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
  const retryable = (options.method ?? 'GET') === 'GET' || options.idempotent === true;
  for (let attempt = 0; ; attempt++) {
    try {
      return await callOnce<T>(path, options);
    } catch (err) {
      const transient = err instanceof V2ApiError && !!err.code && TRANSIENT.has(err.code);
      if (!retryable || !transient || attempt >= RETRY_DELAYS_MS.length) throw err;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Network-level failures (offline, no answer, server down), as opposed to the server saying no. */
export const isConnectionError = (err: unknown) =>
  err instanceof V2ApiError && (err.code === 'OFFLINE' || (!!err.code && TRANSIENT.has(err.code)));

const enc = encodeURIComponent;
const query = (params: Record<string, unknown>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** A fresh key so a retried request (double click, flaky network) is applied once. */
export const newIdempotencyKey = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9]/g, '');

// --- Player API ---

export type JoinResult = { status: 'joined'; hub: HubDetail } | { status: 'requested'; request: HubJoinRequest };

export const playerApi = {
  publicConfig: () => call<PublicEconomyConfig>('/config/public', { auth: 'none' }),

  register: async (input: { name: string; password: string; email?: string; phone?: string }) => {
    const result = await call<AuthResponse>('/auth/register', { method: 'POST', body: input, auth: 'none' });
    savePlayerToken(result.token);
    return result;
  },
  login: async (identifier: string, password: string) => {
    const result = await call<AuthResponse>('/auth/login', { method: 'POST', body: { identifier, password }, auth: 'none' });
    savePlayerToken(result.token);
    return result;
  },
  requestMagicLink: (email: string) => call<{ ok: true }>('/auth/magic-link', { method: 'POST', body: { email }, auth: 'none' }),
  requestPasswordReset: (identifier: string) =>
    call<{ sentTo: string | null }>('/auth/password-reset', { method: 'POST', body: { identifier }, auth: 'none' }),
  /** Opens an emailed link. A reset link answers `needsPassword` until it is sent again with the new `password`. */
  consumeEmailToken: async (token: string, password?: string) => {
    const result = await call<EmailLinkResult>('/auth/email-token', {
      method: 'POST',
      body: { token, password },
      auth: 'none',
    });
    if ('token' in result) savePlayerToken(result.token);
    return result;
  },
  logout: async () => {
    try {
      await call('/auth/logout', { method: 'POST' });
    } finally {
      clearPlayerToken();
    }
  },

  me: () => call<{ player: PlayerProfile; wallet: WalletBalances }>('/me'),
  updateContact: (input: { email?: string | null; phone?: string | null }) =>
    call<{ player: PlayerProfile; verificationSent: boolean }>('/me/contact', { method: 'PATCH', body: input }),
  resendVerification: () => call<{ ok: true }>('/me/resend-verification', { method: 'POST' }),
  changePassword: (current: string, next: string) => call<{ ok: true }>('/me/password', { method: 'POST', body: { current, next } }),

  wallet: () => call<WalletBalances>('/wallet'),
  movements: (cursor?: string | null) => call<Paged<WalletMovement>>(`/wallet/movements${query({ cursor })}`),
  requests: () => call<CoinRequest[]>('/wallet/requests'),
  // The idempotency key makes a resend create the request once, so these retry on a flaky network.
  requestPurchase: (input: { amount: number; paymentReference?: string; note?: string; idempotencyKey: string }) =>
    call<CoinRequest>('/wallet/purchase-requests', { method: 'POST', body: input, idempotent: true }),
  requestReturn: (input: { amount: number; note?: string; idempotencyKey: string }) =>
    call<CoinRequest>('/wallet/return-requests', { method: 'POST', body: input, idempotent: true }),
  cancelRequest: (id: string) => call<CoinRequest>(`/wallet/requests/${enc(id)}/cancel`, { method: 'POST' }),

  hubs: (stake?: number | 'all') => call<HubSummary[]>(`/hubs${query({ stake })}`),
  currentHub: () => call<{ hub: HubDetail | null }>('/hubs/current'),
  hub: (id: string) => call<HubDetail>(`/hubs/${enc(id)}`),
  createHub: (input: CreateHubInput) => call<HubDetail>('/hubs', { method: 'POST', body: input }),
  /** Join with a card choice (a system card when omitted). Private hubs keep the choice until the owner approves. */
  joinHub: (idOrCode: string, card?: CardChoice) => call<JoinResult>(`/hubs/${enc(idOrCode)}/join`, { method: 'POST', body: { card } }),
  leaveHub: (id: string) => call<{ ok: true }>(`/hubs/${enc(id)}/leave`, { method: 'POST' }),
  startHub: (id: string) => call<HubDetail>(`/hubs/${enc(id)}/start`, { method: 'POST' }),
  shuffleCard: (id: string) => call<HubDetail>(`/hubs/${enc(id)}/shuffle-card`, { method: 'POST' }),
  /** Change my card before the start (counts toward the card-change limit). */
  changeCard: (id: string, card: CardChoice) => call<HubDetail>(`/hubs/${enc(id)}/card`, { method: 'POST', body: { card } }),
  kick: (id: string, playerId: string) => call<{ ok: true }>(`/hubs/${enc(id)}/kick`, { method: 'POST', body: { playerId } }),
  invite: (id: string, playerId: string) => call<HubJoinRequest>(`/hubs/${enc(id)}/invite`, { method: 'POST', body: { playerId } }),
  /** Answer a request (owner) or an invite (invited player; `card` is their card choice when accepting). */
  respond: (requestId: string, accept: boolean, card?: CardChoice) =>
    call<JoinResult | { status: 'declined' }>(`/hub-requests/${enc(requestId)}/respond`, { method: 'POST', body: { accept, card } }),
  /** Withdraw my own join request, or an invite I sent as hub owner. */
  withdrawRequest: (requestId: string) => call<{ ok: true }>(`/hub-requests/${enc(requestId)}/cancel`, { method: 'POST' }),
  invites: () => call<HubJoinRequest[]>('/invites'),
  // My cards
  cards: () => call<SavedCard[]>('/cards'),
  saveCard: (input: { name?: string; card: BingoCard }) => call<SavedCard>('/cards', { method: 'POST', body: input }),
  updateCard: (id: string, input: { name?: string; card?: BingoCard }) =>
    call<SavedCard>(`/cards/${enc(id)}`, { method: 'PATCH', body: input }),
  deleteCard: (id: string) => call<{ ok: true }>(`/cards/${enc(id)}`, { method: 'DELETE' }),
  history: (cursor?: string | null) => call<Paged<GameHistoryItem>>(`/history${query({ cursor })}`),
};

// --- Dama (two-player matches) ---

const match = (id: string, action: string, body?: unknown) =>
  call<DamaMatchView>(`/dama/matches/${enc(id)}/${action}`, { method: 'POST', body });

export const damaApi = {
  snapshot: () => call<DamaSnapshot>('/dama'),
  history: () => call<DamaHistoryItem[]>('/dama/history'),
  create: (input: CreateDamaMatchInput) => call<DamaMatchView>('/dama/matches', { method: 'POST', body: input }),
  get: (id: string) => call<DamaMatchView>(`/dama/matches/${enc(id)}`),
  /** Join an open match by id, or any open match by its code. */
  join: (idOrCode: string) => match(idOrCode, 'join'),
  cancel: (id: string) => call<{ ok: true }>(`/dama/matches/${enc(id)}/cancel`, { method: 'POST' }),
  decline: (id: string) => call<{ ok: true }>(`/dama/matches/${enc(id)}/decline`, { method: 'POST' }),
  /** `ply` is the move number the board showed, so a stale or repeated submit is refused. */
  play: (id: string, ply: number, action: DamaAction) => match(id, 'move', { ply, action }),
  resign: (id: string) => match(id, 'resign'),
  draw: (id: string, choice: 'offer' | 'accept' | 'decline') => match(id, 'draw', { choice }),
  takeBack: (id: string, choice: DamaTakeBackChoice) => match(id, 'takeback', { choice }),
  claim: (id: string) => match(id, 'claim'),
  rematch: (id: string) => match(id, 'rematch'),
};

// --- Karta (Konker and Seka card tables) ---

const kartaTable = (id: string, action: string, body?: unknown) =>
  call<KartaTableView>(`/karta/tables/${enc(id)}/${action}`, { method: 'POST', body });

export const kartaApi = {
  snapshot: () => call<KartaSnapshot>('/karta'),
  history: () => call<KartaHistoryItem[]>('/karta/history'),
  create: (input: CreateKartaTableInput) => call<KartaTableView>('/karta/tables', { method: 'POST', body: input }),
  get: (id: string) => call<KartaTableView>(`/karta/tables/${enc(id)}`),
  /** Join an open table by id, or any open table by its code. */
  join: (idOrCode: string) => kartaTable(idOrCode, 'join'),
  start: (id: string) => kartaTable(id, 'start'),
  leave: (id: string) => kartaTable(id, 'leave'),
  invite: (id: string, playerId: string) => kartaTable(id, 'invite', { playerId }),
  decline: (id: string) => call<{ ok: true }>(`/karta/tables/${enc(id)}/decline`, { method: 'POST' }),
  act: (id: string, action: KartaAction) => kartaTable(id, 'action', { action }),
  rematch: (id: string) => kartaTable(id, 'rematch'),
  /** A quick reaction to everyone at the table. */
  react: (id: string, reaction: string) => call<{ ok: true }>(`/karta/tables/${enc(id)}/react`, { method: 'POST', body: { reaction } }),
};

// --- Admin API (staff session) ---

const staff = <T,>(path: string, options: { method?: string; body?: unknown; timeoutMs?: number } = {}) =>
  call<T>(path, { ...options, auth: 'staff' });

export const adminApi = {
  overview: () => staff<AdminOverview>('/admin/overview'),
  supply: () => staff<SupplyStats>('/admin/supply'),

  requests: (filter: { status?: string; type?: string; playerId?: string; cursor?: string | null } = {}) =>
    staff<Paged<CoinRequest>>(`/admin/requests${query(filter)}`),
  approve: (id: string, note?: string) => staff<CoinRequest>(`/admin/requests/${enc(id)}/approve`, { method: 'POST', body: { note } }),
  reject: (id: string, note: string) => staff<CoinRequest>(`/admin/requests/${enc(id)}/reject`, { method: 'POST', body: { note } }),

  players: (filter: { search?: string; status?: string; cursor?: string | null } = {}) =>
    staff<Paged<AdminPlayerRow>>(`/admin/players${query(filter)}`),
  player: (id: string) => staff<AdminPlayerDetail>(`/admin/players/${enc(id)}`),
  playerMovements: (id: string, filter: { cursor?: string | null; type?: string } = {}) =>
    staff<Paged<LedgerTxView>>(`/admin/players/${enc(id)}/movements${query(filter)}`),
  setPlayerStatus: (id: string, status: 'active' | 'suspended', reason?: string) =>
    staff<PlayerProfile>(`/admin/players/${enc(id)}/status`, { method: 'POST', body: { status, reason } }),
  adjustBalance: (id: string, input: { bucket: WalletBucket; amount: number; reason: string; source?: 'issuance' | 'vault' }) =>
    staff<WalletBalances>(`/admin/players/${enc(id)}/adjust`, { method: 'POST', body: input }),

  hubs: (filter: { status?: string; cursor?: string | null } = {}) => staff<Paged<AdminHubRow>>(`/admin/hubs${query(filter)}`),
  hub: (id: string) => staff<HubDetail>(`/admin/hubs/${enc(id)}`),
  cancelHub: (id: string, reason: string) => staff<{ ok: true }>(`/admin/hubs/${enc(id)}/cancel`, { method: 'POST', body: { reason } }),

  ledger: (filter: { type?: string; playerId?: string; hubId?: string; cursor?: string | null; from?: string; to?: string } = {}) =>
    staff<Paged<LedgerTxView>>(`/admin/ledger${query(filter)}`),
  // Re-checks every transaction: allow far longer than an ordinary request.
  verifyLedger: () => staff<IntegrityReport>('/admin/ledger/verify', { method: 'POST', timeoutMs: 180_000 }),
  mintToVault: (amount: number, reason: string) => staff<{ txId: number }>('/admin/vault/mint', { method: 'POST', body: { amount, reason } }),

  config: () => staff<ConfigResponse>('/admin/config'),
  updateConfig: (changes: Partial<EconomyConfig>, revision: number) =>
    staff<ConfigResponse>('/admin/config', { method: 'PUT', body: { changes, revision } }),
  audit: (filter: { cursor?: string | null; targetId?: string } = {}) => staff<Paged<AdminAuditEntry>>(`/admin/audit${query(filter)}`),
};

// --- App version (served outside /api/v2) ---

export const versionApi = {
  appConfig: () => call<AppConfigResponse>('/app-config', { auth: 'none', base: '/api' }),
  switchVersion: (version: 'v1' | 'v2' | 'default', force = false) =>
    call<AppConfigResponse & { cancelledHubs: number }>('/app-version', {
      method: 'POST',
      body: { version, force },
      auth: 'staff',
      base: '/api',
    }),
};

export type { CallSpeed };
