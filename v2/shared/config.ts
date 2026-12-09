// Version 2 economy configuration: the single source of truth for every rule a
// Super Admin can tune. Shared by the server (validation, enforcement) and the
// client (forms, limits shown to players).

import { WinningPattern } from '../../types';

export type WalletBucket = 'bonus' | 'purchased' | 'winnings';
export const WALLET_BUCKETS: WalletBucket[] = ['bonus', 'purchased', 'winnings'];

/** Buckets that may ever be returned to the admin vault. The signup bonus never can. */
export const RETURNABLE_CANDIDATES: WalletBucket[] = ['purchased', 'winnings'];

export type CallSpeed = 'slow' | 'normal' | 'fast';
export const CALL_SPEEDS: CallSpeed[] = ['slow', 'normal', 'fast'];

export const ALL_PATTERNS: string[] = Object.values(WinningPattern);

export interface EconomyConfig {
  // --- Registration ---
  registrationOpen: boolean;
  /** New accounts allowed from one IP address per 24 hours (0 = unlimited). */
  maxRegistrationsPerIpPerDay: number;
  /** Coins every new player receives. They can be staked but never returned. */
  signupBonus: number;
  /** Hold the signup bonus until the player confirms an email address. */
  signupBonusRequiresVerifiedEmail: boolean;

  // --- Game hubs ---
  /** Share of every pot that goes to the admin vault, in percent (0-50). */
  houseFeePercent: number;
  /** Stake amounts players can pick when creating a hub. */
  stakeOptions: number[];
  /** Allow any stake between minStake and maxStake, not only the options. */
  allowCustomStake: boolean;
  minStake: number;
  maxStake: number;
  /** Open (not started) hubs allowed per stake amount; above that, players must join one. */
  maxOpenHubsPerStake: number;
  minPlayersToStart: number;
  /** Largest player limit a hub creator may choose. */
  maxPlayersPerHub: number;
  /** Open hubs that never start are cancelled and refunded after this many minutes. */
  hubWaitTimeoutMinutes: number;
  /** Seconds between "start" and the first number. */
  startCountdownSeconds: number;
  /** Milliseconds between called numbers for each speed. */
  callIntervalsMs: Record<CallSpeed, number>;
  enabledPatterns: string[];
  /** Maintenance switch: blocks creating and joining hubs (running games finish). */
  newHubsPaused: boolean;
  /** Players may play with cards they design (saved or one-off); otherwise only system cards. */
  customCardsEnabled: boolean;
  /** How many cards a player can keep in "My cards". */
  maxSavedCards: number;

  // --- Dama ---
  /** Dama matches may be played for coins (same wallet and stake amounts as hubs). */
  damaStakesEnabled: boolean;
  /** Take the house fee from a drawn staked match; otherwise both stakes are refunded in full. */
  damaFeeOnDraw: boolean;

  // --- Karta (Konker and Seka card tables) ---
  /** Karta tables may be played for coins (same wallet and stake amounts as hubs). */
  kartaStakesEnabled: boolean;

  // --- Buying coins ---
  purchaseMin: number;
  purchaseMax: number;
  purchaseMaxPending: number;
  /** Purchases above this amount need a Super Admin to approve (0 = never). */
  purchaseSuperAdminAbove: number;
  /** Shown to players in the buy dialog (bank account, mobile money number...). */
  paymentInstructions: string;

  // --- Returning coins ---
  /** Players may return coins to the admin. Off hides the Return button and refuses requests. */
  returnsEnabled: boolean;
  returnMin: number;
  returnMax: number;
  returnMaxPending: number;
  /** Coins one player may return per 24 hours, pending + approved (0 = unlimited). */
  returnDailyLimit: number;
  /** Which buckets can be returned. Never includes the signup bonus. */
  returnableBuckets: WalletBucket[];
  /** Returns above this amount need a Super Admin to approve (0 = never). */
  returnSuperAdminAbove: number;
}

export const DEFAULT_ECONOMY_CONFIG: EconomyConfig = {
  registrationOpen: true,
  maxRegistrationsPerIpPerDay: 5,
  signupBonus: 100,
  signupBonusRequiresVerifiedEmail: false,

  houseFeePercent: 10,
  stakeOptions: [10, 20, 50, 100, 200, 500],
  allowCustomStake: false,
  minStake: 5,
  maxStake: 10_000,
  maxOpenHubsPerStake: 5,
  minPlayersToStart: 2,
  maxPlayersPerHub: 30,
  hubWaitTimeoutMinutes: 30,
  startCountdownSeconds: 5,
  callIntervalsMs: { slow: 6000, normal: 4000, fast: 2500 },
  enabledPatterns: [...ALL_PATTERNS],
  newHubsPaused: false,
  customCardsEnabled: true,
  maxSavedCards: 20,

  damaStakesEnabled: true,
  damaFeeOnDraw: false,

  kartaStakesEnabled: true,

  purchaseMin: 10,
  purchaseMax: 100_000,
  purchaseMaxPending: 3,
  purchaseSuperAdminAbove: 10_000,
  paymentInstructions: '',

  returnsEnabled: true,
  returnMin: 50,
  returnMax: 100_000,
  returnMaxPending: 1,
  returnDailyLimit: 50_000,
  returnableBuckets: ['purchased', 'winnings'],
  returnSuperAdminAbove: 10_000,
};

/** Card names in "My cards". */
export const CARD_NAME_MAX_LENGTH = 30;

/** Every return request must explain itself (e.g. how the player wants to be paid). */
export const RETURN_REMARK_MIN_LENGTH = 5;
export const RETURN_REMARK_MAX_LENGTH = 500;

/** Upper bound for any single coin amount; keeps arithmetic far from 2^53. */
export const MAX_COIN_AMOUNT = 1_000_000_000;

/** Fee in basis points (1/100 of a percent), as stored on each hub. */
export const feeBps = (percent: number) => Math.round(percent * 100);

/** How a pot is split: integer coins only, rounding leftovers go to the vault. */
export function splitPot(pot: number, bps: number, winners: number) {
  const fee = Math.floor((pot * bps) / 10_000);
  const prizePool = pot - fee;
  const prizeEach = winners > 0 ? Math.floor(prizePool / winners) : 0;
  const remainder = prizePool - prizeEach * winners;
  return { fee, prizePool, prizeEach, remainder, toVault: fee + remainder };
}

// --- Validation ---

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * Validates a full or partial config against the rules above. Returns the merged
 * config, or the list of problems (English; shown to Super Admins).
 */
export function validateEconomyConfig(
  input: unknown,
  base: EconomyConfig = DEFAULT_ECONOMY_CONFIG,
): { ok: boolean; config: EconomyConfig; errors: string[] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, config: base, errors: ['Configuration must be an object.'] };
  }
  const known = new Set(Object.keys(DEFAULT_ECONOMY_CONFIG));
  const unknown = Object.keys(input).filter((k) => !known.has(k));
  if (unknown.length) return { ok: false, config: base, errors: [`Unknown settings: ${unknown.join(', ')}`] };

  const c = { ...base, ...(input as Partial<EconomyConfig>) } as EconomyConfig;
  if ((input as any).callIntervalsMs) c.callIntervalsMs = { ...base.callIntervalsMs, ...(input as any).callIntervalsMs };
  const errors: string[] = [];
  const need = (ok: boolean, message: string) => !ok && errors.push(message);

  need(typeof c.registrationOpen === 'boolean', 'registrationOpen must be true or false.');
  need(isInt(c.maxRegistrationsPerIpPerDay, 0, 10_000), 'Registrations per IP must be 0-10000.');
  need(isInt(c.signupBonus, 0, 1_000_000), 'Signup bonus must be a whole number from 0 to 1,000,000.');
  need(typeof c.signupBonusRequiresVerifiedEmail === 'boolean', 'signupBonusRequiresVerifiedEmail must be true or false.');

  need(
    typeof c.houseFeePercent === 'number' && c.houseFeePercent >= 0 && c.houseFeePercent <= 50 && Number.isInteger(c.houseFeePercent * 100),
    'House fee must be between 0% and 50% (up to 2 decimals).',
  );
  need(isInt(c.minStake, 1, MAX_COIN_AMOUNT), 'Minimum stake must be at least 1.');
  need(isInt(c.maxStake, 1, MAX_COIN_AMOUNT) && c.maxStake >= c.minStake, 'Maximum stake must be at least the minimum stake.');
  if (!Array.isArray(c.stakeOptions) || c.stakeOptions.length === 0 || c.stakeOptions.length > 20) {
    errors.push('Provide 1-20 stake options.');
  } else if (!c.stakeOptions.every((s) => isInt(s, c.minStake, c.maxStake))) {
    errors.push('Every stake option must be a whole number between the minimum and maximum stake.');
  } else {
    c.stakeOptions = [...new Set(c.stakeOptions)].sort((a, b) => a - b);
  }
  need(typeof c.allowCustomStake === 'boolean', 'allowCustomStake must be true or false.');
  need(isInt(c.maxOpenHubsPerStake, 1, 1000), 'Open hubs per stake must be 1-1000.');
  need(isInt(c.minPlayersToStart, 2, 100), 'Minimum players must be 2-100.');
  need(isInt(c.maxPlayersPerHub, 2, 200) && c.maxPlayersPerHub >= c.minPlayersToStart, 'Maximum players must be 2-200 and at least the minimum.');
  need(isInt(c.hubWaitTimeoutMinutes, 1, 24 * 60), 'Hub wait timeout must be 1-1440 minutes.');
  need(isInt(c.startCountdownSeconds, 0, 60), 'Start countdown must be 0-60 seconds.');
  const intervals = c.callIntervalsMs;
  need(
    !!intervals && CALL_SPEEDS.every((s) => isInt(intervals[s], 1000, 30_000)),
    'Call intervals must be 1,000-30,000 ms for slow, normal and fast.',
  );
  if (!Array.isArray(c.enabledPatterns) || c.enabledPatterns.length === 0 || !c.enabledPatterns.every((p) => ALL_PATTERNS.includes(p))) {
    errors.push('Enable at least one valid winning pattern.');
  } else {
    c.enabledPatterns = ALL_PATTERNS.filter((p) => c.enabledPatterns.includes(p));
  }
  need(typeof c.newHubsPaused === 'boolean', 'newHubsPaused must be true or false.');
  need(typeof c.customCardsEnabled === 'boolean', 'customCardsEnabled must be true or false.');
  need(isInt(c.maxSavedCards, 0, 200), 'Saved cards per player must be 0-200.');
  need(typeof c.damaStakesEnabled === 'boolean', 'damaStakesEnabled must be true or false.');
  need(typeof c.damaFeeOnDraw === 'boolean', 'damaFeeOnDraw must be true or false.');
  need(typeof c.kartaStakesEnabled === 'boolean', 'kartaStakesEnabled must be true or false.');

  need(isInt(c.purchaseMin, 1, MAX_COIN_AMOUNT), 'Minimum purchase must be at least 1.');
  need(isInt(c.purchaseMax, 1, MAX_COIN_AMOUNT) && c.purchaseMax >= c.purchaseMin, 'Maximum purchase must be at least the minimum.');
  need(isInt(c.purchaseMaxPending, 1, 50), 'Pending purchase requests per player must be 1-50.');
  need(isInt(c.purchaseSuperAdminAbove, 0, MAX_COIN_AMOUNT), 'Purchase Super Admin threshold must be 0 or more.');
  need(typeof c.paymentInstructions === 'string' && c.paymentInstructions.length <= 2000, 'Payment instructions must be at most 2000 characters.');

  need(typeof c.returnsEnabled === 'boolean', 'returnsEnabled must be true or false.');
  need(isInt(c.returnMin, 1, MAX_COIN_AMOUNT), 'Minimum return must be at least 1.');
  need(isInt(c.returnMax, 1, MAX_COIN_AMOUNT) && c.returnMax >= c.returnMin, 'Maximum return must be at least the minimum.');
  need(isInt(c.returnMaxPending, 1, 50), 'Pending return requests per player must be 1-50.');
  need(isInt(c.returnDailyLimit, 0, MAX_COIN_AMOUNT), 'Daily return limit must be 0 or more.');
  if (
    !Array.isArray(c.returnableBuckets) ||
    c.returnableBuckets.length === 0 ||
    !c.returnableBuckets.every((b) => RETURNABLE_CANDIDATES.includes(b))
  ) {
    errors.push('Returnable coins must be "winnings" and/or "purchased" (the signup bonus can never be returned).');
  } else {
    c.returnableBuckets = RETURNABLE_CANDIDATES.filter((b) => c.returnableBuckets.includes(b));
  }
  need(isInt(c.returnSuperAdminAbove, 0, MAX_COIN_AMOUNT), 'Return Super Admin threshold must be 0 or more.');

  return { ok: errors.length === 0, config: c, errors };
}

/** The part of the configuration players are allowed to see. */
export type PublicEconomyConfig = Pick<
  EconomyConfig,
  | 'registrationOpen'
  | 'signupBonus'
  | 'signupBonusRequiresVerifiedEmail'
  | 'houseFeePercent'
  | 'stakeOptions'
  | 'allowCustomStake'
  | 'minStake'
  | 'maxStake'
  | 'maxOpenHubsPerStake'
  | 'minPlayersToStart'
  | 'maxPlayersPerHub'
  | 'hubWaitTimeoutMinutes'
  | 'callIntervalsMs'
  | 'enabledPatterns'
  | 'newHubsPaused'
  | 'customCardsEnabled'
  | 'maxSavedCards'
  | 'damaStakesEnabled'
  | 'damaFeeOnDraw'
  | 'kartaStakesEnabled'
  | 'purchaseMin'
  | 'purchaseMax'
  | 'paymentInstructions'
  | 'returnsEnabled'
  | 'returnMin'
  | 'returnMax'
  | 'returnDailyLimit'
  | 'returnableBuckets'
>;

export function publicConfig(c: EconomyConfig): PublicEconomyConfig {
  const {
    maxRegistrationsPerIpPerDay: _a,
    purchaseMaxPending: _b,
    purchaseSuperAdminAbove: _c,
    returnMaxPending: _d,
    returnSuperAdminAbove: _e,
    startCountdownSeconds: _f,
    ...rest
  } = c;
  return rest;
}
