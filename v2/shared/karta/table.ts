// Online Karta tables: the shapes the server sends and the choices a player makes
// when opening a table. A table seats 2-5 players (Seka 2-4) and is free, or every
// player stakes the same amount from the wallet they also use for bingo and Dama;
// the winner takes the pot minus the house fee (a shared win splits it).
import type { KartaMode, KartaResult, KartaRules, KartaView } from './rules';

export type KartaTableStatus = 'waiting' | 'active' | 'finished' | 'cancelled';
export type KartaVisibility = 'public' | 'private';

/** Seconds each player has for a turn. */
export const KARTA_TURN_SECONDS = [30, 60, 90];
export const DEFAULT_TURN_SECONDS = 60;
/** Open tables that do not fill up are closed after this long. */
export const KARTA_WAIT_MINUTES = 20;
/** Pause between rounds (elimination tables), so everyone can see the scores. */
export const KARTA_ROUND_PAUSE_MS = 10_000;

/**
 * Quick reactions players send each other at the table: emoji as they are, and short
 * phrases by name (each player reads them in their own language).
 */
export const KARTA_REACTIONS = ['👍', '😂', '😮', '😢', '😡', '🔥', '👏', '🙏', 'nice', 'hurry', 'gg', 'thanks', 'oops', 'lucky', 'think'] as const;
export type KartaReaction = (typeof KARTA_REACTIONS)[number];
export const isKartaReaction = (value: unknown): value is KartaReaction => typeof value === 'string' && (KARTA_REACTIONS as readonly string[]).includes(value);

export interface KartaPlayer {
  playerId: string;
  name: string;
  online: boolean;
  /** Place at the table once the game has started. */
  seat: number | null;
  /** Left the table (or was dropped) during the game. */
  left: boolean;
  /** Coins paid back when the table closed (prize or refund); null while open or for free tables. */
  payout: number | null;
}

/** A table as listed in the lobby. */
export interface KartaTableSummary {
  id: string;
  code: string;
  status: KartaTableStatus;
  mode: KartaMode;
  rules: KartaRules;
  /** Players the table is for. */
  seats: number;
  turnSeconds: number;
  visibility: KartaVisibility;
  owner: { id: string; name: string };
  /** Seated players, in seat order once the game has started (join order before). */
  players: KartaPlayer[];
  /** Players the owner invited who have not joined yet. */
  invited: { id: string; name: string }[];
  /** Coins each player puts in (0 = free table). */
  stake: number;
  /** House fee taken from the pot, in basis points (fixed when the table was opened). */
  feeBps: number;
  createdAt: string;
  /** When an open table closes if it does not fill up. */
  expiresAt: string | null;
}

/** A table for one viewer: the lobby details plus the game as that player may see it. */
export interface KartaTableView extends KartaTableSummary {
  /** Null until the game starts. */
  game: KartaView | null;
  /** The viewer's seat (null for someone not playing). */
  mySeat: number | null;
  /** When the player to move runs out of time, or when the next round is dealt. */
  deadline: string | null;
  result: KartaResult | null;
  rematchId: string | null;
  cancelReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CreateKartaTableInput {
  rules: KartaRules;
  seats: number;
  turnSeconds: number;
  visibility: KartaVisibility;
  /** Coins each player stakes (0 or missing = free). */
  stake?: number;
  /** Online players to invite right away. */
  invite?: string[];
}

/** A finished table in the player's history. */
export interface KartaHistoryItem {
  id: string;
  mode: KartaMode;
  rules: KartaRules;
  status: 'finished' | 'cancelled';
  players: string[];
  won: boolean;
  /** Shared the win with others. */
  shared: boolean;
  rounds: number;
  stake: number;
  /** Coins paid back to this player (prize or refund); null for free tables. */
  payout: number | null;
  finishedAt: string | null;
}

/** Everything the Karta screens need, sent in the first snapshot after connecting. */
export interface KartaSnapshot {
  current: KartaTableView | null;
  open: KartaTableSummary[];
  /** Open tables this player was invited to. */
  invites: KartaTableSummary[];
}
