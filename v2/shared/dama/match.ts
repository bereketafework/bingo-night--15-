// Online Dama matches between two players: the shapes the server sends and the
// options a player picks. A match is free, or both players stake the same amount
// of coins from the wallet they also use for bingo; the winner takes the pot minus
// the house fee.
import type { DamaMoveRecord, DamaResult, DamaRules, DamaState, Side } from './rules';

export type DamaTimeControl = 'blitz' | 'rapid' | 'classic';

/** Each player's clock: a starting amount plus a bonus after every move. */
export const TIME_CONTROLS: Record<DamaTimeControl, { baseMs: number; incrementMs: number }> = {
  blitz: { baseMs: 3 * 60_000, incrementMs: 2_000 },
  rapid: { baseMs: 10 * 60_000, incrementMs: 5_000 },
  classic: { baseMs: 20 * 60_000, incrementMs: 10_000 },
};
export const DAMA_TIME_CONTROLS = Object.keys(TIME_CONTROLS) as DamaTimeControl[];

export type DamaColorChoice = 'light' | 'dark' | 'random';
export type DamaVisibility = 'public' | 'private';
export type DamaMatchStatus = 'waiting' | 'active' | 'finished' | 'cancelled';

/** Open matches that nobody joins are cancelled after this long. */
export const DAMA_WAIT_MINUTES = 15;
/** A player whose opponent has been disconnected this long during the game may claim the win. */
export const DAMA_ABANDON_MS = 60_000;

/** Choices made when a game is set up (online and offline). */
export interface DamaOptions {
  /** Show move guides: target dots, path preview, capture marks and hints. */
  guides: boolean;
  /** Allow taking back a move (online, the opponent has to agree). */
  takeBack: boolean;
}

export const DEFAULT_DAMA_OPTIONS: DamaOptions = { guides: true, takeBack: true };

/** Reads options sent by a client or stored by an older version (missing values get the defaults). */
export function normalizeDamaOptions(input: unknown): DamaOptions {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof DamaOptions, unknown>>;
  return {
    guides: typeof raw.guides === 'boolean' ? raw.guides : DEFAULT_DAMA_OPTIONS.guides,
    takeBack: typeof raw.takeBack === 'boolean' ? raw.takeBack : DEFAULT_DAMA_OPTIONS.takeBack,
  };
}

export interface DamaSeat {
  playerId: string;
  name: string;
  online: boolean;
}

/** A match as listed in the lobby (open public matches, challenges). */
export interface DamaMatchSummary {
  id: string;
  code: string;
  status: DamaMatchStatus;
  rules: DamaRules;
  timeControl: DamaTimeControl;
  visibility: DamaVisibility;
  owner: { id: string; name: string };
  light: DamaSeat | null;
  dark: DamaSeat | null;
  /** The player this match was offered to as a direct challenge. */
  invited: { id: string; name: string } | null;
  /** Coins each player puts in (0 = free match). */
  stake: number;
  /** House fee taken from the pot, in basis points (fixed when the match was created). */
  feeBps: number;
  options: DamaOptions;
  createdAt: string;
  /** When an open match is cancelled if nobody joins. */
  expiresAt: string | null;
}

/** Board state as the client needs it (repetition bookkeeping stays on the server). */
export type DamaBoardState = Omit<DamaState, 'positions'>;

/** Full match for one viewer. */
export interface DamaMatchView extends DamaMatchSummary {
  state: DamaBoardState;
  moves: DamaMoveRecord[];
  /** Time left at `runningSince` for each side; the side to move is running when `runningSince` is set. */
  clocks: { light: number; dark: number; runningSince: string | null };
  incrementMs: number;
  drawOfferBy: Side | null;
  /** The side asking to take back its last move. */
  takeBackBy: Side | null;
  /** Moves taken back so far: with the move count, orders views of the same match (the list can shrink). */
  takeBacks: number;
  rematch: { light: boolean; dark: boolean; nextMatchId: string | null };
  result: DamaResult | null;
  /** Coins paid to each side when the match closed (prize or refund); null while open or for free matches. */
  payouts: { light: number | null; dark: number | null };
  cancelReason: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** The viewer's seat, when they play in this match. */
  me: { side: Side } | null;
  /** Since when the viewer's opponent is disconnected (null while connected). */
  opponentAwaySince: string | null;
}

export interface CreateDamaMatchInput {
  rules: DamaRules;
  timeControl: DamaTimeControl;
  color: DamaColorChoice;
  visibility: DamaVisibility;
  /** Challenge this online player directly (the match is then private). */
  opponentId?: string | null;
  /** Coins each player stakes (0 or missing = free). */
  stake?: number;
  options?: DamaOptions;
}

/** A finished match in the player's history. */
export interface DamaHistoryItem {
  id: string;
  rules: DamaRules;
  timeControl: DamaTimeControl;
  side: Side;
  opponentName: string;
  status: 'finished' | 'cancelled';
  result: DamaResult | null;
  plies: number;
  stake: number;
  /** Coins paid back to this player (prize or refund); null for free matches. */
  payout: number | null;
  finishedAt: string | null;
}

export type DamaTakeBackChoice = 'ask' | 'accept' | 'decline' | 'cancel';

/** Everything the Dama screens need, sent in the first snapshot after connecting. */
export interface DamaSnapshot {
  current: DamaMatchView | null;
  open: DamaMatchSummary[];
  challenges: DamaMatchSummary[];
}
