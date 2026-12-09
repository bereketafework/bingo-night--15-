// Data shapes exchanged between the version 2 server and client (REST + WebSocket).
import type { BingoCard } from '../../types';
import type { CallSpeed, PublicEconomyConfig, WalletBucket } from './config';
import type { DamaMatchSummary, DamaMatchView, DamaSnapshot } from './dama/match';
import type { KartaSnapshot, KartaTableSummary, KartaTableView } from './karta/table';

export type AppVersion = 'v1' | 'v2';

export interface AppConfigResponse {
  /** The version the client should render. */
  version: AppVersion;
  /** Where the active version came from. */
  source: 'cli' | 'saved' | 'env' | 'fallback';
  /** The version the server starts in when nothing was saved (APP_VERSION or v1). */
  serverDefault: AppVersion;
  /** False where WebSockets are unavailable (e.g. serverless hosting): v2 cannot run. */
  v2Supported: boolean;
}

// --- Players ---

export interface PlayerProfile {
  id: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  status: 'active' | 'suspended';
  createdAt: string;
  /** True while the signup bonus waits for a verified email. */
  bonusPending: boolean;
}

export interface AuthResponse {
  token: string;
  player: PlayerProfile;
  /** Set when an email was given: a confirmation link was sent (or logged in development). */
  verificationSent?: boolean;
}

export type EmailLinkPurpose = 'verify' | 'login' | 'reset';

/** Result of opening an emailed link. A reset link first asks for the new password. */
export type EmailLinkResult =
  | (AuthResponse & { purpose: EmailLinkPurpose })
  | { purpose: 'reset'; needsPassword: true; name: string };

// --- Wallet ---

export interface WalletBalances {
  bonus: number;
  purchased: number;
  winnings: number;
  /** Coins locked by pending return requests. */
  held: number;
  /** bonus + purchased + winnings: what can be staked. */
  spendable: number;
  /** What can be requested back to the vault right now. */
  returnable: number;
}

export type LedgerTxType =
  | 'signup_bonus'
  | 'purchase'
  | 'return_hold'
  | 'return_release'
  | 'return_settle'
  | 'stake'
  | 'refund'
  | 'payout'
  | 'adjustment'
  | 'vault_mint';

export type AccountKind = WalletBucket | 'held' | 'escrow' | 'issuance' | 'vault';

/** One wallet movement as a player sees it. */
export interface WalletMovement {
  txId: number;
  type: LedgerTxType;
  createdAt: string;
  /** Net change of spendable + held coins for this player. */
  amount: number;
  /** Per-bucket change, only non-zero buckets. */
  buckets: Partial<Record<WalletBucket | 'held', number>>;
  memo: string | null;
  referenceType: string | null;
  referenceId: string | null;
}

export type CoinRequestType = 'purchase' | 'return';
export type CoinRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface CoinRequest {
  id: string;
  playerId: string;
  playerName: string;
  type: CoinRequestType;
  amount: number;
  status: CoinRequestStatus;
  paymentReference: string | null;
  note: string | null;
  adminNote: string | null;
  requiresSuperAdmin: boolean;
  breakdown: Partial<Record<WalletBucket, number>> | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewedByName: string | null;
  ledgerTxId: number | null;
}

// --- Hubs ---

export type HubStatus = 'waiting' | 'running' | 'finished' | 'cancelled';
export type HubVisibility = 'public' | 'private';

export interface HubSummary {
  id: string;
  code: string;
  name: string;
  ownerId: string;
  ownerName: string;
  stake: number;
  pattern: string;
  visibility: HubVisibility;
  status: HubStatus;
  speed: CallSpeed;
  playerCount: number;
  minPlayers: number;
  maxPlayers: number;
  feePercent: number;
  /** Prize for a single winner if the hub started now. */
  prizePreview: number;
  createdAt: string;
  /** When the hub is cancelled if it has not started. */
  expiresAt: string | null;
}

export interface HubPlayer {
  id: string;
  name: string;
  online: boolean;
  isOwner: boolean;
  joinedAt: string;
}

export interface HubWinner {
  playerId: string;
  name: string;
  payout: number;
  card: BingoCard;
  winningCells: [number, number][];
}

export interface HubJoinRequest {
  id: string;
  hubId: string;
  hubName: string;
  hubCode: string;
  stake: number;
  playerId: string;
  playerName: string;
  /** request: a player asked to join a private hub. invite: the owner invited a player. */
  kind: 'request' | 'invite';
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';
  /** Who sent an invite (the hub owner at the time); null for join requests. */
  invitedByName: string | null;
  createdAt: string;
}

export interface HubDetail extends HubSummary {
  players: HubPlayer[];
  called: number[];
  /** First number is called at this time (countdown before it). */
  startsAt: string | null;
  nextCallAt: string | null;
  callIntervalMs: number;
  /** SHA-256 of the secret draw seed, published before the game starts. */
  seedHash: string;
  /** The secret seed, revealed once the game is over so anyone can verify the draw. */
  seed: string | null;
  pot: number;
  fee: number;
  prizeEach: number;
  winningNumber: number | null;
  winners: HubWinner[];
  cancelReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Present when the viewer is (or was) in this hub. */
  me: {
    entryId: string;
    card: BingoCard;
    /** Card changes left before the game starts (any kind of change counts). */
    shufflesLeft: number;
    cardSource: CardSource;
    /** The "My cards" entry this card came from, when it did. */
    savedCardId: string | null;
    isWinner: boolean;
    payout: number;
    status: 'active' | 'left' | 'kicked' | 'refunded' | 'completed';
  } | null;
  /** Pending join requests and invites; only sent to the owner. */
  pendingRequests: HubJoinRequest[];
}

export interface CreateHubInput {
  name?: string;
  stake: number;
  pattern: string;
  maxPlayers: number;
  visibility: HubVisibility;
  speed: CallSpeed;
  autoStart: boolean;
  /** The creator's card; a system card when omitted. */
  card?: CardChoice;
}

// --- Cards ---

/** Where a seat's card came from. */
export type CardSource = 'random' | 'saved' | 'custom';

/**
 * How a player picks their card for a game:
 *   random: a fresh card generated by the server (unique in the hub);
 *   saved:  one of the player's cards from "My cards";
 *   custom: a card designed for this game only (`saveAs` also keeps it in "My cards").
 */
export type CardChoice =
  | { source: 'random' }
  | { source: 'saved'; savedCardId: string }
  | { source: 'custom'; card: BingoCard; saveAs?: string | null };

/** A card in a player's "My cards" library. */
export interface SavedCard {
  id: string;
  name: string;
  card: BingoCard;
  timesUsed: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GameHistoryItem {
  hubId: string;
  hubName: string;
  code: string;
  stake: number;
  pattern: string;
  status: HubStatus;
  playerCount: number;
  isWinner: boolean;
  payout: number;
  entryStatus: string;
  finishedAt: string | null;
  createdAt: string;
}

// --- Presence & notifications ---

export interface OnlinePlayer {
  id: string;
  name: string;
  status: 'idle' | 'waiting' | 'playing';
  hubId: string | null;
  /** Dama: waiting for an opponent, or playing a match. */
  dama: 'idle' | 'waiting' | 'playing';
  /** Karta: at an open table, or playing. */
  karta: 'idle' | 'waiting' | 'playing';
}

export type NotificationKind =
  | 'invite'
  | 'join_request'
  | 'join_approved'
  | 'join_declined'
  | 'kicked'
  | 'hub_cancelled'
  | 'request_approved'
  | 'request_rejected'
  | 'game_won'
  | 'game_lost'
  | 'account_suspended'
  | 'balance_adjusted'
  | 'dama_challenge'
  | 'dama_declined'
  | 'dama_joined'
  | 'karta_invite'
  | 'karta_declined';

export interface PlayerNotification {
  id: string;
  kind: NotificationKind;
  createdAt: string;
  /** Values for the translated message (names, amounts...). */
  params: Record<string, string | number>;
  hubId?: string;
  requestId?: string;
  /** Dama match the notification is about. */
  matchId?: string;
  /** Karta table the notification is about. */
  tableId?: string;
}

// --- WebSocket messages (server -> client) ---

export type ServerMessage =
  | {
      type: 'hello';
      player: PlayerProfile;
      wallet: WalletBalances;
      online: OnlinePlayer[];
      hubs: HubSummary[];
      currentHub: HubDetail | null;
      invites: HubJoinRequest[];
      config: PublicEconomyConfig;
      dama: DamaSnapshot;
      karta: KartaSnapshot;
    }
  | { type: 'online'; players: OnlinePlayer[] }
  | { type: 'hubs'; hubs: HubSummary[] }
  | { type: 'hub'; hub: HubDetail }
  | { type: 'hub_left'; hubId: string }
  | { type: 'call'; hubId: string; number: number; index: number; nextCallAt: string | null }
  | { type: 'wallet'; wallet: WalletBalances }
  | { type: 'invites'; invites: HubJoinRequest[] }
  | { type: 'notify'; notification: PlayerNotification }
  | { type: 'config'; config: PublicEconomyConfig }
  | { type: 'profile'; player: PlayerProfile }
  | { type: 'dama'; match: DamaMatchView }
  | { type: 'dama_open'; matches: DamaMatchSummary[] }
  | { type: 'dama_challenges'; challenges: DamaMatchSummary[] }
  | { type: 'karta'; table: KartaTableView }
  | { type: 'karta_open'; tables: KartaTableSummary[] }
  | { type: 'karta_invites'; invites: KartaTableSummary[] }
  /** Someone at my Karta table sent a quick reaction (an emoji or a short phrase). */
  | { type: 'karta_react'; tableId: string; seat: number; reaction: string }
  | { type: 'session_ended'; reason: 'logout' | 'suspended' | 'revoked' | 'version_switched' }
  | { type: 'pong' };

/** Client -> server. Everything else goes through REST. */
export type ClientMessage = { type: 'auth'; token: string } | { type: 'ping' };

// --- Admin ---

export type StaffRole = 'admin' | 'super_admin';

export interface SupplyStats {
  /** Coins ever created (signup bonuses, purchases, credits). */
  issued: number;
  circulating: { bonus: number; purchased: number; winnings: number; total: number };
  held: number;
  escrow: number;
  vault: number;
  /** issued == circulating + held + escrow + vault, i.e. the books balance. */
  balanced: boolean;
}

export interface IntegrityReport {
  ok: boolean;
  checkedAt: string;
  durationMs: number;
  transactions: number;
  entries: number;
  accounts: number;
  problems: string[];
}

export interface AdminOverview {
  supply: SupplyStats;
  players: { total: number; active: number; suspended: number; verified: number; online: number; newToday: number };
  hubs: { waiting: number; running: number; finishedToday: number; cancelledToday: number };
  requests: { pendingPurchases: number; pendingPurchaseAmount: number; pendingReturns: number; pendingReturnAmount: number };
  fees: { today: number; last7Days: number; allTime: number };
  lastIntegrityCheck: IntegrityReport | null;
  version: AppConfigResponse;
}

export interface AdminPlayerRow {
  id: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  status: 'active' | 'suspended';
  statusReason: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  registrationIp: string | null;
  online: boolean;
  balances: WalletBalances;
}

export interface AdminPlayerDetail extends AdminPlayerRow {
  stats: { games: number; wins: number; totalStaked: number; totalWon: number; totalPurchased: number; totalReturned: number };
  requests: CoinRequest[];
  recentHubs: GameHistoryItem[];
}

export interface LedgerEntryView {
  accountCode: string;
  accountKind: AccountKind;
  ownerType: 'player' | 'system' | 'hub' | 'dama' | 'karta';
  ownerId: string | null;
  ownerName: string | null;
  amount: number;
  balanceAfter: number;
}

export interface LedgerTxView {
  id: number;
  type: LedgerTxType;
  createdAt: string;
  actorType: 'system' | 'player' | 'staff';
  actorId: string | null;
  actorName: string | null;
  memo: string | null;
  referenceType: string | null;
  referenceId: string | null;
  hash: string;
  entries: LedgerEntryView[];
}

export interface Paged<T> {
  items: T[];
  /** Pass back as `cursor` for the next page; null when there is none. */
  nextCursor: string | null;
}

export interface AdminAuditEntry {
  id: number;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export interface AdminHubRow extends HubSummary {
  pot: number;
  fee: number;
  startedAt: string | null;
  finishedAt: string | null;
  cancelReason: string | null;
  winners: { playerId: string; name: string; payout: number }[];
}

export interface ConfigResponse {
  config: import('./config').EconomyConfig;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Error body returned by every v2 endpoint. `code` is stable; `error` is English text. */
export interface ApiErrorBody {
  error: string;
  code?: string;
  details?: unknown;
}
