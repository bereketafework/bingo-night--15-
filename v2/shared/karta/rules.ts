// Karta (ካርታ): the Ethiopian rummy games Konker (ኮንከር) and Seka (ሴካ).
// Shared by the server (authoritative online tables) and the client (games against
// the computer and the hints shown while building a turn), so both always agree on
// what is legal.
//
// Konker: 2-5 players, two decks and four jokers (108 cards). The dealer gets 14
//   cards, everyone else 13. Jokers (and, if the table calls one, a rank and colour
//   such as "red 7s") are wild. Your first melds, laid down in one turn, must be
//   worth at least 41 points ("opening"). Before you have opened you may only take
//   the discard if you open with it in the same turn. Once open you may add cards to
//   anyone's melds and swap a joker for the exact natural card it stands for (the
//   joker must be played again in the same turn).
// Seka: 2-4 players, one deck, no jokers. The dealer gets 11 cards, everyone else
//   10. No opening minimum, the discard can always be taken, and you may only add
//   cards to your own melds.
//
// A meld is a set (3-4 cards of one rank, all different suits) or a run (3 or more
// cards of one suit in sequence; aces low A-2-3 or high Q-K-A, never K-A-2). A meld
// with wild cards needs at least two natural cards. The dealer starts by
// discarding; then each turn is: draw (stock or discard), meld or add to melds, and
// discard. You go out by melding everything and discarding your last card; in
// Konker you may instead lay all 14 cards down in one turn without having opened
// before (a "clean Konker").
//
// When a round ends everyone else counts the cards left in their hand: aces 11,
// kings, queens and jacks 10, number cards their value, wild cards 20. A Konker
// player who never opened takes 100. A table plays one round (going out wins) or
// plays on until penalties eliminate all but one player.
//
// Table policing (Konker, optional): an illegal opening, meld or discard grab is
// not stopped. Until the next player finishes their turn, anyone may call it out:
// the offender takes the cards back and draws a penalty card. A false call costs
// the caller a penalty card. Going out is always checked.
import {
  type Card,
  cardLabel,
  isJoker,
  isRedSuit,
  makeDeck,
  positionPoints,
  rankOf,
  rankPoints,
  shuffle,
  suitOf,
} from './cards';

export type KartaMode = 'konker' | 'seka';
/** single: one round, going out wins. elimination: rounds until one player is left under the limit. */
export type KartaFormat = 'single' | 'elimination';
export type WildColor = 'red' | 'black';

/** A rank and colour called as extra wild cards (Konker), e.g. red 7s. */
export interface CalledWild {
  rank: number;
  color: WildColor;
}

export interface KartaRules {
  mode: KartaMode;
  format: KartaFormat;
  /** Elimination: a player whose penalty total reaches this is out. */
  limit: number;
  /** Konker: extra wild cards besides the jokers. */
  calledWild: CalledWild | null;
  /** Seka: aces may also be played high (Q-K-A). Always true in Konker. */
  aceHigh: boolean;
  /** Konker: illegal plays are not stopped; other players may call them out. */
  policing: boolean;
}

export const KARTA_MODES: KartaMode[] = ['konker', 'seka'];
export const KARTA_LIMITS = [100, 200, 300];
export const OPEN_POINTS = 41;
export const NEVER_OPENED_PENALTY = 100;
export const WILD_PENALTY = 20;
/** How often the discard pile may be turned into a new stock before the round is blocked. */
export const MAX_RESHUFFLES = 6;
/** Safety stop: a round with this many turns ends as blocked (only reachable if players keep trading discards). */
export const MAX_ROUND_TURNS = 400;
/** Turns in a row played by the timer before a player is dropped from the table. */
export const MAX_IDLE_TURNS = 3;
export const SEAT_LIMITS: Record<KartaMode, { min: number; max: number }> = {
  konker: { min: 2, max: 5 },
  seka: { min: 2, max: 4 },
};
/** Cards dealt to every player except the dealer, who gets one more. */
export const HAND_SIZE: Record<KartaMode, number> = { konker: 13, seka: 10 };

export const DEFAULT_RULES: Record<KartaMode, KartaRules> = {
  konker: { mode: 'konker', format: 'single', limit: 200, calledWild: null, aceHigh: true, policing: false },
  seka: { mode: 'seka', format: 'single', limit: 100, calledWild: null, aceHigh: false, policing: false },
};

/** Validates rules from untrusted input; null when the mode is unknown. Options that do not apply to the mode are fixed. */
export function normalizeRules(input: unknown): KartaRules | null {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const mode = raw.mode === 'konker' || raw.mode === 'seka' ? (raw.mode as KartaMode) : null;
  if (!mode) return null;
  const defaults = DEFAULT_RULES[mode];
  const format: KartaFormat = raw.format === 'elimination' ? 'elimination' : 'single';
  const limit = KARTA_LIMITS.includes(Number(raw.limit)) ? Number(raw.limit) : defaults.limit;
  let calledWild: CalledWild | null = null;
  const wild = raw.calledWild;
  if (mode === 'konker' && wild && typeof wild === 'object') {
    const rank = Number(wild.rank);
    if (Number.isInteger(rank) && rank >= 1 && rank <= 13 && (wild.color === 'red' || wild.color === 'black')) {
      calledWild = { rank, color: wild.color };
    }
  }
  return {
    mode,
    format,
    limit,
    calledWild,
    aceHigh: mode === 'konker' ? true : raw.aceHigh === true,
    policing: mode === 'konker' && raw.policing === true,
  };
}

export const isWild = (card: Card, rules: KartaRules): boolean => {
  if (isJoker(card)) return true;
  const called = rules.calledWild;
  return !!called && rankOf(card) === called.rank && isRedSuit(suitOf(card)) === (called.color === 'red');
};

/** Points a card costs when it is still in hand at the end of a round. */
export const cardPenalty = (card: Card, rules: KartaRules): number => (isWild(card, rules) ? WILD_PENALTY : rankPoints(rankOf(card)));
export const handPenalty = (hand: readonly Card[], rules: KartaRules): number => hand.reduce((sum, card) => sum + cardPenalty(card, rules), 0);

const maxPosition = (rules: KartaRules) => (rules.mode === 'konker' || rules.aceHigh ? 14 : 13);
/** A run holds at most 13 cards (an ace is low or high, never both). */
const MAX_RUN = 13;

// --- Melds ---

export type MeldKind = 'set' | 'run';

/** A valid meld laid out in order. */
export interface MeldShape {
  kind: MeldKind;
  /** Runs: lowest to highest, each wild card in the place it stands for. Sets: naturals by suit, then wilds. */
  cards: Card[];
  /** Sets: the rank. Runs: the position of the first card (1 = ace low, 14 = ace high). */
  rank: number;
  /** Runs: the suit. Sets: -1. */
  suit: number;
  /** Opening value: ace 11 (1 when low in A-2-3), faces 10, numbers face value; a wild counts as the card it stands for. */
  points: number;
}

/** A meld on the table. "loose" melds are illegal melds that stood (table policing): nothing can be added to them. */
export interface TableMeld {
  id: number;
  owner: number;
  kind: MeldKind | 'loose';
  cards: Card[];
  rank: number;
  suit: number;
}

function setShape(naturals: Card[], wilds: Card[]): MeldShape | null {
  const rank = rankOf(naturals[0]);
  if (naturals.some((card) => rankOf(card) !== rank)) return null;
  const suits = new Set(naturals.map(suitOf));
  if (suits.size !== naturals.length || naturals.length + wilds.length > 4) return null;
  const cards = [...[...naturals].sort((a, b) => suitOf(a) - suitOf(b)), ...wilds];
  return { kind: 'set', cards, rank, suit: -1, points: cards.length * rankPoints(rank) };
}

/** Lays out a run from fixed cards (position -> card), new naturals with their possible positions and new wild cards. */
function layoutRun(
  suit: number,
  fixed: Map<number, Card>,
  naturals: Card[],
  wilds: Card[],
  rules: KartaRules,
): MeldShape | null {
  if (naturals.some((card) => suitOf(card) !== suit)) return null;
  const top = maxPosition(rules);
  const choices = naturals.map((card) => (rankOf(card) === 1 ? (top === 14 ? [1, 14] : [1]) : [rankOf(card)]));
  let best: MeldShape | null = null;
  const tryPositions = (positions: number[]) => {
    const taken = new Set(fixed.keys());
    for (const position of positions) {
      if (taken.has(position)) return;
      taken.add(position);
    }
    if (taken.size === 0) return;
    const low = Math.min(...taken);
    const high = Math.max(...taken);
    const span = high - low + 1;
    const gaps = span - taken.size;
    if (gaps > wilds.length) return;
    const extra = wilds.length - gaps;
    if (span + extra > MAX_RUN) return;
    const up = Math.min(extra, top - high);
    const down = extra - up;
    if (low - down < 1) return;
    const at = new Map(fixed);
    positions.forEach((position, i) => at.set(position, naturals[i]));
    const spare = [...wilds];
    const cards: Card[] = [];
    let points = 0;
    for (let position = low - down; position <= high + up; position++) {
      cards.push(at.get(position) ?? spare.shift()!);
      points += positionPoints(position);
    }
    if (!best || points > best.points) best = { kind: 'run', cards, rank: low - down, suit, points };
  };
  const walk = (i: number, picked: number[]) => {
    if (i === choices.length) return tryPositions(picked);
    for (const position of choices[i]) walk(i + 1, [...picked, position]);
  };
  walk(0, []);
  return best;
}

/** The meld these cards make (sets are tried first), or null. */
export function analyzeMeld(cards: readonly Card[], rules: KartaRules): MeldShape | null {
  if (cards.length < 3 || new Set(cards).size !== cards.length) return null;
  const wilds = cards.filter((card) => isWild(card, rules));
  const naturals = cards.filter((card) => !isWild(card, rules));
  if (naturals.length < 2) return null;
  return setShape(naturals, wilds) ?? layoutRun(suitOf(naturals[0]), new Map(), naturals, wilds, rules);
}

/** The meld after adding `cards` to it (cards already in it keep their places), or null when they do not fit. */
export function extendMeld(meld: Pick<TableMeld, 'kind' | 'cards' | 'rank' | 'suit'>, cards: readonly Card[], rules: KartaRules): MeldShape | null {
  if (meld.kind === 'loose' || cards.length === 0) return null;
  const all = [...meld.cards, ...cards];
  if (new Set(all).size !== all.length) return null;
  const wilds = cards.filter((card) => isWild(card, rules));
  const naturals = cards.filter((card) => !isWild(card, rules));
  if (meld.kind === 'set') {
    const existing = meld.cards.filter((card) => !isWild(card, rules));
    const existingWilds = meld.cards.filter((card) => isWild(card, rules));
    if (existing.length === 0) return null;
    return setShape([...existing, ...naturals], [...existingWilds, ...wilds]);
  }
  const fixed = new Map<number, Card>();
  meld.cards.forEach((card, i) => fixed.set(meld.rank + i, card));
  return layoutRun(meld.suit, fixed, naturals, wilds, rules);
}

/** Where `natural` can replace a wild card in this meld (the exact card the wild stands for), or -1. */
export function swapIndex(meld: Pick<TableMeld, 'kind' | 'cards' | 'rank' | 'suit'>, natural: Card, rules: KartaRules): number {
  if (isWild(natural, rules) || meld.kind === 'loose') return -1;
  if (meld.kind === 'run') {
    if (suitOf(natural) !== meld.suit) return -1;
    const rank = rankOf(natural);
    const positions = rank === 1 ? [1, 14] : [rank];
    for (const position of positions) {
      const index = position - meld.rank;
      if (index >= 0 && index < meld.cards.length && isWild(meld.cards[index], rules)) return index;
    }
    return -1;
  }
  if (rankOf(natural) !== meld.rank) return -1;
  const suits = new Set(meld.cards.filter((card) => !isWild(card, rules)).map(suitOf));
  if (suits.has(suitOf(natural))) return -1;
  return meld.cards.findIndex((card) => isWild(card, rules));
}

/** The card a wild in a meld stands for, as a label ("J♥", or "7" for a set where the suit is open). */
export function wildStandsFor(meld: TableMeld, index: number): string {
  if (meld.kind === 'run') {
    const position = meld.rank + index;
    return cardLabel((meld.suit * 13 + ((position === 14 ? 1 : position) - 1)) as Card);
  }
  if (meld.kind === 'set') return cardLabel((meld.rank - 1) as Card).replace(/[♠♥♦♣]/, '');
  return '';
}

// --- Game state ---

export interface KartaSeat {
  hand: Card[];
  /** Konker: has opened with 41 or more. Seka: has laid down a meld. */
  opened: boolean;
  /** Penalty points so far. */
  score: number;
  /** Eliminated (elimination format). */
  out: boolean;
  /** Left the table or was dropped after too many turns in a row played by the timer. */
  left: boolean;
  /** Turns in a row played by the timer. */
  idle: number;
}

export type KartaPhase = 'play' | 'draw' | 'roundOver' | 'over';

export type KartaFlaw = 'LOW_OPENING' | 'BAD_MELD' | 'DISCARD_PICKUP' | 'NOT_OPENED';

/** The last play, kept until the next player finishes their turn (for highlights and table policing). */
export interface PlayRecord {
  /** The game's change counter when the play was made: names the play for call-outs. */
  seq: number;
  seat: number;
  created: number[];
  touched: number[];
  /** Hidden from other players: what the play broke, and how to undo it if it is called out. */
  flaws: KartaFlaw[];
  handBefore: Card[];
  openedBefore: boolean;
  meldsBefore: TableMeld[];
  discard: Card | null;
  called: boolean;
}

export interface RoundResult {
  round: number;
  /** The seat that went out; null when the stock ran out (blocked round). */
  winner: number | null;
  /** Went out by laying all 14 cards down in one turn without having opened before. */
  clean: boolean;
  /** Penalty of each seat this round; null for seats that did not play it. */
  penalties: (number | null)[];
  /** The cards each seat still held. */
  hands: Card[][];
  /** Penalty totals after the round. */
  totals: number[];
  eliminated: number[];
}

export type KartaEndReason = 'out' | 'blocked' | 'last_standing' | 'forfeit';

export interface KartaResult {
  /** Seats that share the win (more than one only after a tie). */
  winners: number[];
  reason: KartaEndReason;
}

export type KartaEvent =
  | { kind: 'deal'; round: number; dealer: number }
  | { kind: 'draw'; seat: number; source: 'stock' | 'discard'; card?: Card }
  | { kind: 'return'; seat: number; card: Card }
  | { kind: 'open'; seat: number; points: number }
  | { kind: 'meld'; seat: number; count: number }
  | { kind: 'layoff'; seat: number; count: number }
  | { kind: 'swap'; seat: number; count: number }
  | { kind: 'discard'; seat: number; card: Card }
  | { kind: 'out'; seat: number; clean: boolean }
  | { kind: 'callout'; seat: number; target: number; caught: boolean }
  | { kind: 'penalty'; seat: number }
  | { kind: 'reshuffle' }
  | { kind: 'blocked' }
  | { kind: 'timeout'; seat: number }
  | { kind: 'left'; seat: number }
  | { kind: 'eliminated'; seat: number };

export type KartaLogEntry = KartaEvent & { seq: number };

export interface KartaState {
  rules: KartaRules;
  seats: KartaSeat[];
  round: number;
  dealer: number;
  turn: number;
  phase: KartaPhase;
  /** Face down; the last card is the top. */
  stock: Card[];
  /** Face up; the last card is the top. */
  discard: Card[];
  melds: TableMeld[];
  nextMeldId: number;
  /** What the player to move drew this turn. */
  drawn: { source: 'stock' | 'discard'; card: Card } | null;
  reshuffles: number;
  /** Turns played in this round. */
  turns: number;
  lastPlay: PlayRecord | null;
  rounds: RoundResult[];
  result: KartaResult | null;
  /** Counts every change; stale actions are refused against it. */
  seq: number;
  log: KartaLogEntry[];
}

export interface SwapMove {
  meld: number;
  card: Card;
}
export interface LayoffMove {
  meld: number;
  cards: Card[];
}
export interface PlayMove {
  type: 'play';
  /** Natural cards that replace a wild card in a table meld; the wild comes to your hand and must be played now. */
  swaps?: SwapMove[];
  /** New melds. */
  melds?: Card[][];
  /** Cards added to melds already on the table. */
  layoffs?: LayoffMove[];
  /** The card you end with; null only for a clean Konker (all cards laid down). */
  discard: Card | null;
}

export type KartaAction =
  | { type: 'draw'; source: 'stock' | 'discard' }
  | { type: 'return' }
  | PlayMove
  /** `play`: the seq of the play being called (refused if a newer play came in between). */
  | { type: 'callout'; play?: number }
  | { type: 'next' }
  | { type: 'leave' }
  | { type: 'timeout' };

export type KartaErrorCode =
  | KartaFlaw
  | 'GAME_OVER'
  | 'NOT_YOUR_TURN'
  | 'DRAW_FIRST'
  | 'ALREADY_DREW'
  | 'NO_DISCARD'
  | 'STOCK_EMPTY'
  | 'NOTHING_TO_RETURN'
  | 'NOT_IN_HAND'
  | 'NO_SUCH_MELD'
  | 'MELD_UNDER_REVIEW'
  | 'NOT_YOUR_MELD'
  | 'BAD_LAYOFF'
  | 'BAD_SWAP'
  | 'USE_SWAPPED_JOKER'
  | 'MUST_DISCARD'
  | 'KEEP_ONE'
  | 'NO_POLICING'
  | 'NOTHING_TO_CALL'
  | 'NOT_PLAYING'
  | 'ROUND_NOT_OVER'
  | 'INVALID_ACTION';

export class KartaRuleError extends Error {
  constructor(
    public code: KartaErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const FLAW_MESSAGES: Record<KartaFlaw, string> = {
  LOW_OPENING: `Your first melds must be worth at least ${OPEN_POINTS} points.`,
  BAD_MELD: 'Those cards are not a set or a run.',
  DISCARD_PICKUP: `Before you have opened, you can only take the discard if you open with it this turn.`,
  NOT_OPENED: `Open with ${OPEN_POINTS} points before adding to melds or swapping a joker.`,
};

const fail = (code: KartaErrorCode, message?: string): never => {
  throw new KartaRuleError(code, message ?? FLAW_MESSAGES[code as KartaFlaw] ?? 'That is not allowed.');
};

const LOG_LIMIT = 40;

function log(state: KartaState, event: KartaEvent): void {
  state.log.push({ ...event, seq: state.seq });
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

/** Seats still in the match (not eliminated, not gone). */
export const activeSeats = (state: KartaState): number[] =>
  state.seats.map((seat, i) => (seat.out || seat.left ? -1 : i)).filter((i) => i >= 0);

export function nextActive(state: KartaState, from: number): number {
  const n = state.seats.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (!state.seats[i].out && !state.seats[i].left) return i;
  }
  return from;
}

/** Melds the last play created or changed, while they may still be called out: nothing can be added to them yet. */
export function meldsUnderReview(state: KartaState, seat: number): Set<number> {
  const last = state.lastPlay;
  if (!state.rules.policing || !last || last.called || last.seat === seat) return new Set();
  return new Set([...last.created, ...last.touched]);
}

/** Whether `seat` may call out the last play right now (it does not reveal whether the play was legal). */
export function canCallOut(state: KartaState, seat: number): boolean {
  const last = state.lastPlay;
  const me = state.seats[seat];
  return (
    state.rules.policing &&
    (state.phase === 'draw' || state.phase === 'play') &&
    !!last &&
    !last.called &&
    last.seat !== seat &&
    !!me &&
    !me.out &&
    !me.left
  );
}

/** Konker before opening: the discard may only be taken to open with it this turn. */
export const discardNeedsOpening = (state: KartaState, seat: number): boolean =>
  state.rules.mode === 'konker' && !state.seats[seat].opened;

function deal(state: KartaState, random: () => number): void {
  const konker = state.rules.mode === 'konker';
  const deck = shuffle(makeDeck(konker ? 2 : 1, konker ? 4 : 0), random);
  const size = HAND_SIZE[state.rules.mode];
  for (const seat of state.seats) {
    seat.hand = [];
    seat.opened = false;
  }
  const order = [state.dealer];
  for (let i = nextActive(state, state.dealer); i !== state.dealer; i = nextActive(state, i)) order.push(i);
  for (const i of order) state.seats[i].hand = deck.splice(0, i === state.dealer ? size + 1 : size);
  state.round += 1;
  state.stock = deck;
  state.discard = [];
  state.melds = [];
  state.nextMeldId = 1;
  state.drawn = null;
  state.reshuffles = 0;
  state.turns = 0;
  state.lastPlay = null;
  state.turn = state.dealer;
  state.phase = 'play'; // the dealer starts by discarding
  log(state, { kind: 'deal', round: state.round, dealer: state.dealer });
}

/** A new match with `players` seats; round 1 is dealt by `dealer`. */
export function newMatch(rules: KartaRules, players: number, random: () => number, dealer = 0): KartaState {
  const { min, max } = SEAT_LIMITS[rules.mode];
  if (players < min || players > max) throw new KartaRuleError('INVALID_ACTION', `${rules.mode} is played by ${min} to ${max} players.`);
  const state: KartaState = {
    rules,
    seats: Array.from({ length: players }, () => ({ hand: [], opened: false, score: 0, out: false, left: false, idle: 0 })),
    round: 0,
    dealer: dealer % players,
    turn: 0,
    phase: 'play',
    stock: [],
    discard: [],
    melds: [],
    nextMeldId: 1,
    drawn: null,
    reshuffles: 0,
    turns: 0,
    lastPlay: null,
    rounds: [],
    result: null,
    seq: 0,
    log: [],
  };
  deal(state, random);
  return state;
}

/** Turns the discard pile (all but its top card) into a new stock. False when that is not possible. */
function refillStock(state: KartaState, random: () => number): boolean {
  if (state.stock.length > 0) return true;
  if (state.discard.length <= 1 || state.reshuffles >= MAX_RESHUFFLES) return false;
  const top = state.discard.pop()!;
  state.stock = shuffle(state.discard, random);
  state.discard = [top];
  state.reshuffles += 1;
  log(state, { kind: 'reshuffle' });
  return true;
}

function endRound(state: KartaState, winner: number | null, clean: boolean): void {
  const { rules } = state;
  const playing = activeSeats(state);
  const penalties = state.seats.map((seat, i) => {
    if (!playing.includes(i)) return null;
    if (i === winner) return 0;
    return rules.mode === 'konker' && !seat.opened ? NEVER_OPENED_PENALTY : handPenalty(seat.hand, rules);
  });
  const lowest = (seats: number[], value: (i: number) => number) => {
    const min = Math.min(...seats.map(value));
    return seats.filter((i) => value(i) === min);
  };
  playing.forEach((i) => (state.seats[i].score += penalties[i]!));
  const eliminated: number[] = [];
  if (rules.format === 'single') {
    state.result =
      winner !== null ? { winners: [winner], reason: 'out' } : { winners: lowest(playing, (i) => penalties[i]!), reason: 'blocked' };
  } else {
    for (const i of playing) {
      if (i !== winner && state.seats[i].score >= rules.limit) {
        state.seats[i].out = true;
        eliminated.push(i);
      }
    }
    const remaining = activeSeats(state);
    if (remaining.length === 1) state.result = { winners: remaining, reason: 'last_standing' };
    else if (remaining.length === 0) state.result = { winners: lowest(playing, (i) => state.seats[i].score), reason: 'last_standing' };
  }
  state.rounds.push({
    round: state.round,
    winner,
    clean,
    penalties,
    hands: state.seats.map((seat) => [...seat.hand]),
    totals: state.seats.map((seat) => seat.score),
    eliminated,
  });
  if (winner !== null) log(state, { kind: 'out', seat: winner, clean });
  else log(state, { kind: 'blocked' });
  eliminated.forEach((seat) => log(state, { kind: 'eliminated', seat }));
  state.phase = state.result ? 'over' : 'roundOver';
  state.drawn = null;
  state.lastPlay = null;
}

/** Passes the turn on; ends the round when the stock is gone for good. */
function advanceTurn(state: KartaState, random: () => number): void {
  state.drawn = null;
  state.turns += 1;
  if (state.turns >= MAX_ROUND_TURNS || !refillStock(state, random)) {
    endRound(state, null, false);
    return;
  }
  state.turn = nextActive(state, state.turn);
  state.phase = 'draw';
}

function assertTurn(state: KartaState, seat: number): void {
  if (state.phase === 'over') fail('GAME_OVER', 'The game is over.');
  if (state.phase === 'roundOver') fail('NOT_YOUR_TURN', 'The round is over.');
  if (state.turn !== seat) fail('NOT_YOUR_TURN', "It is not your turn.");
}

function draw(state: KartaState, seat: number, source: 'stock' | 'discard'): void {
  assertTurn(state, seat);
  if (state.phase !== 'draw') fail('ALREADY_DREW', state.drawn ? 'You already drew this turn.' : 'The dealer starts by discarding.');
  let card: Card;
  if (source === 'discard') {
    if (state.discard.length === 0) fail('NO_DISCARD', 'There is no discard to take.');
    card = state.discard.pop()!;
  } else {
    if (state.stock.length === 0) fail('STOCK_EMPTY', 'The stock is empty.');
    card = state.stock.pop()!;
  }
  state.seats[seat].hand.push(card);
  state.drawn = { source, card };
  state.phase = 'play';
  log(state, source === 'discard' ? { kind: 'draw', seat, source, card } : { kind: 'draw', seat, source });
}

function returnDiscard(state: KartaState, seat: number): void {
  assertTurn(state, seat);
  const drawn = state.drawn;
  if (state.phase !== 'play' || drawn?.source !== 'discard') fail('NOTHING_TO_RETURN', 'You can only put back a card you took from the discard pile.');
  const hand = state.seats[seat].hand;
  const at = hand.indexOf(drawn!.card);
  if (at < 0) fail('NOTHING_TO_RETURN', 'You can only put back a card you took from the discard pile.');
  hand.splice(at, 1);
  state.discard.push(drawn!.card);
  state.drawn = null;
  state.phase = 'draw';
  log(state, { kind: 'return', seat, card: drawn!.card });
}

const isCardList = (value: unknown, max = 14): value is Card[] =>
  Array.isArray(value) && value.length <= max && value.every((card) => Number.isInteger(card) && card >= 0 && card < 108);

/** Checks the shape of a play sent by a client; throws INVALID_ACTION when it cannot be read. */
export function parsePlay(raw: any): PlayMove {
  const swaps = raw?.swaps ?? [];
  const melds = raw?.melds ?? [];
  const layoffs = raw?.layoffs ?? [];
  const discard = raw?.discard ?? null;
  const ok =
    Array.isArray(swaps) &&
    swaps.length <= 8 &&
    swaps.every((s: any) => Number.isInteger(s?.meld) && isCardList([s?.card])) &&
    Array.isArray(melds) &&
    melds.length <= 8 &&
    melds.every((m: unknown) => isCardList(m)) &&
    Array.isArray(layoffs) &&
    layoffs.length <= 20 &&
    layoffs.every((l: any) => Number.isInteger(l?.meld) && isCardList(l?.cards) && l.cards.length > 0) &&
    (discard === null || isCardList([discard]));
  if (!ok) fail('INVALID_ACTION', 'That play could not be read.');
  return {
    type: 'play',
    swaps: swaps.map((s: any) => ({ meld: s.meld, card: s.card })),
    melds: melds.map((m: Card[]) => [...m]),
    layoffs: layoffs.map((l: any) => ({ meld: l.meld, cards: [...l.cards] })),
    discard,
  };
}

/** Points of the new melds in a play (what counts toward the 41 opening). Invalid melds count 0. */
export const meldsPoints = (melds: readonly (readonly Card[])[], rules: KartaRules): number =>
  melds.reduce((sum, cards) => sum + (analyzeMeld(cards, rules)?.points ?? 0), 0);

function play(state: KartaState, seat: number, move: PlayMove, random: () => number, byTimer = false): void {
  assertTurn(state, seat);
  if (state.phase !== 'play') fail('DRAW_FIRST', 'Draw a card first.');
  const { rules } = state;
  const konker = rules.mode === 'konker';
  const me = state.seats[seat];
  const flaws: KartaFlaw[] = [];
  // Table policing lets illegal plays stand (they can be called out); otherwise they are refused.
  const flaw = (code: KartaFlaw) => {
    if (!rules.policing) fail(code);
    if (!flaws.includes(code)) flaws.push(code);
  };

  const handBefore = [...me.hand];
  const openedBefore = me.opened;
  const hand = [...me.hand];
  const take = (card: Card) => {
    const at = hand.indexOf(card);
    if (at < 0) fail('NOT_IN_HAND', `${cardLabel(card)} is not in your hand.`);
    hand.splice(at, 1);
  };
  const review = meldsUnderReview(state, seat);
  const before = new Map<number, TableMeld>();
  const meldFor = (id: number): TableMeld => {
    const meld = state.melds.find((m) => m.id === id);
    if (!meld) fail('NO_SUCH_MELD', 'That meld is not on the table.');
    if (review.has(id)) fail('MELD_UNDER_REVIEW', 'That meld was just played and can still be called out. Wait a turn.');
    if (!before.has(id)) before.set(id, { ...meld!, cards: [...meld!.cards] });
    return meld!;
  };

  // 1. Swaps: a natural card replaces the wild card standing for it.
  const swapped: Card[] = [];
  for (const swap of move.swaps ?? []) {
    const meld = meldFor(swap.meld);
    const index = swapIndex(meld, swap.card, rules);
    if (index < 0) fail('BAD_SWAP', `${cardLabel(swap.card)} is not the card that wild card stands for.`);
    take(swap.card);
    const wild = meld.cards[index];
    meld.cards = [...meld.cards];
    meld.cards[index] = swap.card;
    if (meld.kind === 'set') meld.cards = setShape(meld.cards.filter((c) => !isWild(c, rules)), meld.cards.filter((c) => isWild(c, rules)))!.cards;
    hand.push(wild);
    swapped.push(wild);
  }

  // 2. New melds.
  const created: TableMeld[] = [];
  let points = 0;
  for (const cards of move.melds ?? []) {
    cards.forEach(take);
    const shape = analyzeMeld(cards, rules);
    if (!shape) {
      flaw('BAD_MELD');
      created.push({ id: 0, owner: seat, kind: 'loose', cards: [...cards], rank: 0, suit: -1 });
      continue;
    }
    points += shape.points;
    created.push({ id: 0, owner: seat, kind: shape.kind, cards: shape.cards, rank: shape.rank, suit: shape.suit });
  }
  if (konker && !openedBefore && created.length > 0 && points < OPEN_POINTS) flaw('LOW_OPENING');
  const openNow = openedBefore || created.length > 0;
  if (konker && (move.swaps?.length ?? 0) > 0 && !openNow) flaw('NOT_OPENED');

  // 3. Cards added to melds on the table.
  let laidOff = 0;
  for (const layoff of move.layoffs ?? []) {
    const meld = meldFor(layoff.meld);
    if (!konker && meld.owner !== seat) fail('NOT_YOUR_MELD', 'In Seka you can only add cards to your own melds.');
    if (konker && !openNow) flaw('NOT_OPENED');
    layoff.cards.forEach(take);
    const shape = extendMeld(meld, layoff.cards, rules);
    if (!shape) fail('BAD_LAYOFF', `${layoff.cards.map(cardLabel).join(' ')} does not fit that meld.`);
    Object.assign(meld, { kind: shape!.kind, cards: shape!.cards, rank: shape!.rank, suit: shape!.suit });
    laidOff += layoff.cards.length;
  }

  // 4. A joker taken in a swap must be played in the same turn.
  if (swapped.some((card) => hand.includes(card))) fail('USE_SWAPPED_JOKER', 'Play the wild card you took in a meld this turn.');

  // 5. Before opening, the discard may only be taken to open with it.
  if (konker && !openedBefore && state.drawn?.source === 'discard') {
    const card = state.drawn.card;
    const used = created.some((m) => m.kind !== 'loose' && m.cards.includes(card));
    if (!used || points < OPEN_POINTS) flaw('DISCARD_PICKUP');
  }

  // 6. Discard, and going out.
  if (move.discard !== null) take(move.discard);
  else if (hand.length > 0) fail('MUST_DISCARD', 'End your turn by discarding a card.');
  const goingOut = hand.length === 0;
  let clean = false;
  if (goingOut) {
    if (move.discard === null) {
      if (!konker || openedBefore) fail('KEEP_ONE', 'Keep one card: you go out by discarding your last card.');
      clean = true;
    }
    // Going out is always checked, even at a policed table.
    if (flaws.length > 0) fail(flaws[0]);
  }

  // Commit.
  me.hand = hand;
  me.opened = openNow;
  if (!byTimer) me.idle = 0;
  for (const meld of created) meld.id = state.nextMeldId++;
  state.melds.push(...created);
  if (move.discard !== null) state.discard.push(move.discard);
  state.lastPlay = {
    seq: state.seq,
    seat,
    created: created.map((m) => m.id),
    touched: [...before.keys()],
    flaws,
    handBefore,
    openedBefore,
    meldsBefore: [...before.values()],
    discard: move.discard,
    called: false,
  };
  if (swapped.length) log(state, { kind: 'swap', seat, count: swapped.length });
  if (konker && !openedBefore && created.length > 0) log(state, { kind: 'open', seat, points });
  else if (created.length) log(state, { kind: 'meld', seat, count: created.length });
  if (laidOff) log(state, { kind: 'layoff', seat, count: laidOff });
  if (move.discard !== null) log(state, { kind: 'discard', seat, card: move.discard });

  if (goingOut) endRound(state, seat, clean);
  else advanceTurn(state, random);
}

function callOut(state: KartaState, seat: number, random: () => number, play?: number): void {
  if (!state.rules.policing) fail('NO_POLICING', 'This table does not use table policing.');
  if (!canCallOut(state, seat) || (play !== undefined && state.lastPlay!.seq !== play)) {
    fail('NOTHING_TO_CALL', 'There is no play to call out right now.');
  }
  const last = state.lastPlay!;
  last.called = true;
  const caught = last.flaws.length > 0;
  const penalized = caught ? last.seat : seat;
  if (caught) {
    const offender = state.seats[last.seat];
    state.melds = state.melds
      .filter((m) => !last.created.includes(m.id))
      .map((m) => last.meldsBefore.find((b) => b.id === m.id) ?? m);
    const hand = [...last.handBefore];
    if (last.discard !== null) hand.splice(hand.indexOf(last.discard), 1);
    offender.hand = hand;
    offender.opened = last.openedBefore;
  }
  log(state, { kind: 'callout', seat, target: last.seat, caught });
  if (refillStock(state, random)) {
    state.seats[penalized].hand.push(state.stock.pop()!);
    log(state, { kind: 'penalty', seat: penalized });
  }
}

function leave(state: KartaState, seat: number): void {
  const me = state.seats[seat];
  if (state.phase === 'over') fail('GAME_OVER', 'The game is over.');
  if (!me || me.left) fail('NOT_PLAYING', 'You are not playing at this table.');
  const wasActive = !me.out;
  me.left = true;
  log(state, { kind: 'left', seat });
  if (!wasActive) return;
  const remaining = activeSeats(state);
  if (remaining.length <= 1) {
    state.result = { winners: remaining, reason: 'forfeit' };
    state.phase = 'over';
    state.drawn = null;
    state.lastPlay = null;
    return;
  }
  if ((state.phase === 'draw' || state.phase === 'play') && state.turn === seat) {
    // A card taken from the discard goes back where it was.
    if (state.drawn?.source === 'discard') {
      const at = me.hand.indexOf(state.drawn.card);
      if (at >= 0) {
        me.hand.splice(at, 1);
        state.discard.push(state.drawn.card);
      }
    }
    state.drawn = null;
    state.turn = nextActive(state, seat);
    state.phase = 'draw';
  }
}

/** The card the timer discards: the costliest natural card (a wild only when nothing else is left). */
export function autoDiscard(hand: readonly Card[], rules: KartaRules): Card {
  const naturals = hand.filter((card) => !isWild(card, rules));
  const pool = naturals.length ? naturals : hand;
  return pool.reduce((best, card) => (cardPenalty(card, rules) > cardPenalty(best, rules) ? card : best), pool[0]);
}

function timeout(state: KartaState, seat: number, random: () => number): void {
  assertTurn(state, seat);
  const me = state.seats[seat];
  me.idle += 1;
  log(state, { kind: 'timeout', seat });
  if (me.idle >= MAX_IDLE_TURNS) {
    leave(state, seat);
    return;
  }
  if (state.phase === 'play' && state.drawn?.source === 'discard' && discardNeedsOpening(state, seat)) returnDiscard(state, seat);
  if (state.phase === 'draw') {
    if (state.stock.length === 0 && !refillStock(state, random)) {
      endRound(state, null, false);
      return;
    }
    draw(state, seat, 'stock');
  }
  play(state, seat, { type: 'play', discard: autoDiscard(me.hand, state.rules) }, random, true);
}

function nextRound(state: KartaState, random: () => number): void {
  if (state.phase !== 'roundOver') fail('ROUND_NOT_OVER', 'The round is still being played.');
  state.dealer = nextActive(state, state.dealer);
  deal(state, random);
}

/**
 * Applies `action` by `seat` and returns the new state (the input is not changed).
 * Throws KartaRuleError when the action is not allowed.
 */
export function applyAction(state: KartaState, seat: number, action: KartaAction, random: () => number): KartaState {
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats.length) fail('NOT_PLAYING', 'You are not playing at this table.');
  const next: KartaState = structuredClone(state);
  next.seq += 1;
  const me = next.seats[seat];
  if (action.type !== 'leave' && action.type !== 'next' && (me.left || me.out)) fail('NOT_PLAYING', 'You are no longer playing in this game.');
  switch (action.type) {
    case 'draw':
      draw(next, seat, action.source === 'discard' ? 'discard' : 'stock');
      if (!next.seats[seat].left) next.seats[seat].idle = 0;
      break;
    case 'return':
      returnDiscard(next, seat);
      break;
    case 'play':
      play(next, seat, action, random);
      break;
    case 'callout':
      callOut(next, seat, random, action.play);
      break;
    case 'next':
      nextRound(next, random);
      break;
    case 'leave':
      leave(next, seat);
      break;
    case 'timeout':
      timeout(next, seat, random);
      break;
    default:
      fail('INVALID_ACTION', 'Unknown action.');
  }
  return next;
}

// --- What each player may see ---

export interface KartaSeatView {
  handCount: number;
  opened: boolean;
  score: number;
  out: boolean;
  left: boolean;
  idle: number;
}

/** The table as one player sees it: only their own hand, the top of the discard pile, and the stock's size. */
export interface KartaView {
  rules: KartaRules;
  seats: KartaSeatView[];
  round: number;
  dealer: number;
  turn: number;
  phase: KartaPhase;
  stockCount: number;
  discardTop: Card | null;
  discardCount: number;
  melds: TableMeld[];
  /** The viewer's hand (null for someone not seated). */
  hand: Card[] | null;
  /** What the player to move drew; the card only when it was the discard or the viewer drew it. */
  drawn: { source: 'stock' | 'discard'; card: Card | null } | null;
  lastPlay: { seq: number; seat: number; created: number[]; touched: number[]; callable: boolean } | null;
  rounds: RoundResult[];
  result: KartaResult | null;
  seq: number;
  log: KartaLogEntry[];
}

export function viewFor(state: KartaState, seat: number | null): KartaView {
  const mine = seat !== null && seat >= 0 && seat < state.seats.length ? seat : null;
  const last = state.lastPlay;
  return {
    rules: state.rules,
    seats: state.seats.map((s) => ({ handCount: s.hand.length, opened: s.opened, score: s.score, out: s.out, left: s.left, idle: s.idle })),
    round: state.round,
    dealer: state.dealer,
    turn: state.turn,
    phase: state.phase,
    stockCount: state.stock.length,
    discardTop: state.discard.length ? state.discard[state.discard.length - 1] : null,
    discardCount: state.discard.length,
    melds: state.melds,
    hand: mine === null ? null : [...state.seats[mine].hand],
    drawn: state.drawn
      ? { source: state.drawn.source, card: state.drawn.source === 'discard' || state.turn === mine ? state.drawn.card : null }
      : null,
    lastPlay: last
      ? { seq: last.seq, seat: last.seat, created: last.created, touched: last.touched, callable: !last.called && state.rules.policing && (state.phase === 'draw' || state.phase === 'play') }
      : null,
    rounds: state.rounds,
    result: state.result,
    seq: state.seq,
    log: state.log,
  };
}
