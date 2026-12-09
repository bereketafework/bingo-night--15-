// The computer opponent for Karta. It finds the best way to split its hand into
// melds (a depth-first search over every set and run the hand can make), opens
// when it reaches 41 in Konker, adds cards to melds on the table, swaps jokers,
// and discards the card least likely to help it (and, when it plays well, least
// likely to help the others). Every play it chooses is checked against the rules
// before it is returned, so it never makes an illegal move.
import { type Card, faceOf, positionPoints, rankOf, rankPoints, suitOf } from './cards';
import {
  type KartaAction,
  type KartaRules,
  type KartaState,
  type LayoffMove,
  type PlayMove,
  type SwapMove,
  type TableMeld,
  OPEN_POINTS,
  WILD_PENALTY,
  analyzeMeld,
  applyAction,
  autoDiscard,
  canCallOut,
  cardPenalty,
  discardNeedsOpening,
  extendMeld,
  isWild,
  meldsUnderReview,
  swapIndex,
} from './rules';

export type KartaAiLevel = 'easy' | 'medium' | 'hard';
export const KARTA_AI_LEVELS: KartaAiLevel[] = ['easy', 'medium', 'hard'];

export interface Partition {
  melds: Card[][];
  /** Opening value of the melds. */
  points: number;
  /** Penalty of the cards left over. */
  dead: number;
  rest: Card[];
}

interface Candidate {
  faces: number[];
  wilds: number;
  points: number;
}

/**
 * The best way to lay this hand down: either the most meld points (for a Konker
 * opening) or the least penalty left in hand. `mustInclude` must end up in a meld.
 */
export function findMelds(
  hand: readonly Card[],
  rules: KartaRules,
  opts: { maximize: 'points' | 'deadwood'; mustInclude?: Card; nodeLimit?: number },
): Partition {
  const count = new Array<number>(52).fill(0);
  const cardsOfFace: Card[][] = Array.from({ length: 52 }, () => []);
  const wildCards: Card[] = [];
  for (const card of hand) {
    if (isWild(card, rules)) wildCards.push(card);
    else {
      count[faceOf(card)] += 1;
      cardsOfFace[faceOf(card)].push(card);
    }
  }
  const wilds = wildCards.length;
  const byFace: Candidate[][] = Array.from({ length: 52 }, () => []);
  const add = (candidate: Candidate) => candidate.faces.forEach((face) => byFace[face].push(candidate));

  // Sets: two to four suits of one rank, filled up with wild cards.
  for (let rank = 1; rank <= 13; rank++) {
    const suits = [0, 1, 2, 3].filter((suit) => count[suit * 13 + rank - 1] > 0);
    for (let mask = 1; mask < 1 << suits.length; mask++) {
      const picked = suits.filter((_, i) => mask & (1 << i));
      if (picked.length < 2) continue;
      for (let used = 0; used <= Math.min(wilds, 4 - picked.length); used++) {
        if (picked.length + used < 3) continue;
        add({ faces: picked.map((suit) => suit * 13 + rank - 1), wilds: used, points: (picked.length + used) * rankPoints(rank) });
      }
    }
  }
  // Runs: every window of positions with at least two natural cards and few enough gaps.
  const top = rules.mode === 'konker' || rules.aceHigh ? 14 : 13;
  for (let suit = 0; suit < 4; suit++) {
    for (let low = 1; low <= top - 2; low++) {
      const lowFace = suit * 13 + (low === 14 ? 0 : low - 1);
      const faces: number[] = [];
      let missing = 0;
      let points = 0;
      for (let high = low; high <= Math.min(top, low + 12); high++) {
        const face = suit * 13 + (high === 14 ? 0 : high - 1);
        if (count[face] > 0) faces.push(face);
        else missing++;
        points += positionPoints(high);
        if (missing > wilds) break;
        if (high - low < 2 || faces.length < 2) continue;
        // A wild at the low end is laid out at the high end anyway, unless the run cannot grow upward.
        if (count[lowFace] === 0 && high < top) continue;
        add({ faces: [...faces], wilds: missing, points });
      }
    }
  }
  for (const list of byFace) list.sort((a, b) => b.points - a.points);

  const mustFace = opts.mustInclude !== undefined && !isWild(opts.mustInclude, rules) ? faceOf(opts.mustInclude) : -1;
  const mustWild = opts.mustInclude !== undefined && isWild(opts.mustInclude, rules);
  const limit = opts.nodeLimit ?? 40_000;
  let nodes = 0;
  let best: { score: number; chosen: Candidate[] } | null = null;
  const chosen: Candidate[] = [];
  const search = (start: number, wildsLeft: number, points: number, dead: number): void => {
    if (++nodes > limit) return;
    let face = start;
    while (face < 52 && count[face] === 0) face++;
    if (face === 52) {
      if (mustFace >= 0 && !chosen.some((c) => c.faces.includes(mustFace))) return;
      if (mustWild && wildsLeft === wilds) return;
      const totalDead = dead + wildsLeft * WILD_PENALTY;
      const score = opts.maximize === 'points' ? points * 1000 - totalDead : -totalDead * 1000 + points;
      if (!best || score > best.score) best = { score, chosen: [...chosen] };
      return;
    }
    for (const candidate of byFace[face]) {
      if (candidate.wilds > wildsLeft || !candidate.faces.every((f) => count[f] > 0)) continue;
      candidate.faces.forEach((f) => count[f]--);
      chosen.push(candidate);
      search(face, wildsLeft - candidate.wilds, points + candidate.points, dead);
      chosen.pop();
      candidate.faces.forEach((f) => count[f]++);
    }
    count[face]--;
    search(face, wildsLeft, points, dead + rankPoints((face % 13) + 1));
    count[face]++;
  };
  search(0, wilds, 0, 0);

  const pools = cardsOfFace.map((cards) => [...cards]);
  const wildPool = [...wildCards];
  if (opts.mustInclude !== undefined) {
    const pool = mustWild ? wildPool : pools[faceOf(opts.mustInclude)];
    const at = pool.indexOf(opts.mustInclude);
    if (at > 0) pool.unshift(...pool.splice(at, 1));
  }
  const melds: Card[][] = [];
  let points = 0;
  for (const candidate of (best as { chosen: Candidate[] } | null)?.chosen ?? []) {
    const cards = [...candidate.faces.map((face) => pools[face].shift()!), ...wildPool.splice(0, candidate.wilds)];
    const shape = analyzeMeld(cards, rules);
    if (!shape) continue;
    melds.push(cards);
    points += shape.points;
  }
  const used = new Set(melds.flat());
  const rest = hand.filter((card) => !used.has(card));
  return { melds, points, dead: rest.reduce((sum, card) => sum + cardPenalty(card, rules), 0), rest };
}

const isLegal = (state: KartaState, seat: number, action: KartaAction): boolean => {
  try {
    applyAction(state, seat, action, () => 0.5);
    return true;
  } catch {
    return false;
  }
};

const copyMeld = (meld: TableMeld): TableMeld => ({ ...meld, cards: [...meld.cards] });

/** How much keeping `card` is worth: cards that nearly make a meld with others in hand. */
export function connections(card: Card, hand: readonly Card[], rules: KartaRules): number {
  let value = 0;
  for (const other of hand) {
    if (other === card || isWild(other, rules)) continue;
    if (rankOf(other) === rankOf(card) && suitOf(other) !== suitOf(card)) value += 7;
    if (suitOf(other) === suitOf(card)) {
      let gap = Math.abs(rankOf(other) - rankOf(card));
      if (rules.mode === 'konker' || rules.aceHigh) {
        const highGap = Math.abs((rankOf(other) === 1 ? 14 : rankOf(other)) - (rankOf(card) === 1 ? 14 : rankOf(card)));
        gap = Math.min(gap, highGap);
      }
      if (gap === 1) value += 7;
      else if (gap === 2) value += 4;
    }
  }
  return value;
}

/** Whether another player could add `card` to a meld on the table. */
function helpsOthers(card: Card, state: KartaState, seat: number, table: TableMeld[]): boolean {
  const konker = state.rules.mode === 'konker';
  const opponentOpen = state.seats.some((s, i) => i !== seat && !s.left && !s.out && (s.opened || !konker));
  if (!opponentOpen) return false;
  return table.some((meld) => (konker || meld.owner !== seat) && !!extendMeld(meld, [card], state.rules));
}

function chooseDiscard(
  hand: Card[],
  state: KartaState,
  seat: number,
  level: KartaAiLevel,
  table: TableMeld[],
  avoid: Card[],
  random: () => number,
): Card | null {
  const { rules } = state;
  const options = hand.filter((card) => !avoid.includes(card));
  if (options.length === 0) return null;
  let best: Card | null = null;
  let bestScore = -Infinity;
  for (const card of options) {
    let score = isWild(card, rules) ? -1000 : cardPenalty(card, rules) - connections(card, hand, rules);
    if (level !== 'easy' && !isWild(card, rules) && helpsOthers(card, state, seat, table)) score -= level === 'hard' ? 16 : 7;
    if (level === 'easy') score += (random() - 0.5) * 16;
    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }
  return best;
}

interface PlanOptions {
  swaps: boolean;
  layoffs: boolean;
}

/** A whole play (swaps, melds, layoffs and the discard) for the player to move, after drawing. */
export function planPlay(
  state: KartaState,
  seat: number,
  level: KartaAiLevel,
  random: () => number,
  opts: PlanOptions = { swaps: true, layoffs: true },
): PlayMove | null {
  const { rules } = state;
  const konker = rules.mode === 'konker';
  const me = state.seats[seat];
  let hand = [...me.hand];
  const review = meldsUnderReview(state, seat);
  const table = state.melds.filter((m) => m.kind !== 'loose' && !review.has(m.id)).map(copyMeld);

  // Swap jokers on the table for the natural cards they stand for.
  const swaps: SwapMove[] = [];
  const mustUse: Card[] = [];
  if (opts.swaps && konker && me.opened && level !== 'easy') {
    for (const meld of table) {
      const card = hand.find((c) => swapIndex(meld, c, rules) >= 0);
      if (card === undefined) continue;
      const index = swapIndex(meld, card, rules);
      const wild = meld.cards[index];
      meld.cards[index] = card;
      hand = hand.filter((c) => c !== card);
      hand.push(wild);
      swaps.push({ meld: meld.id, card });
      mustUse.push(wild);
    }
  }

  // Melds: in Konker before opening only a 41-point opening (using a discard taken this turn).
  const drawnDiscard = state.drawn?.source === 'discard' ? state.drawn.card : undefined;
  const opening = konker && !me.opened;
  const partition = findMelds(hand, rules, {
    maximize: opening ? 'points' : 'deadwood',
    mustInclude: opening ? drawnDiscard : undefined,
  });
  let melds: Card[][] = [];
  let open = !opening;
  if (!opening || (partition.points >= OPEN_POINTS && partition.melds.length > 0)) {
    melds = partition.melds.map((m) => [...m]);
    hand = partition.rest;
    open = true;
  }

  // Add what still fits: to the new melds first, then to melds on the table.
  const layoffs: LayoffMove[] = [];
  if (opts.layoffs && open) {
    let changed = true;
    while (changed && hand.length > 0) {
      changed = false;
      for (const card of [...hand]) {
        // Jokers stay in hand for later melds unless the hand is nearly done.
        if (isWild(card, rules) && !mustUse.includes(card) && hand.length > 3) continue;
        let placed = false;
        for (const meld of melds) {
          if (analyzeMeld([...meld, card], rules)) {
            meld.push(card);
            placed = true;
            break;
          }
        }
        if (!placed) {
          for (const meld of table) {
            if (!konker && meld.owner !== seat) continue;
            const shape = extendMeld(meld, [card], rules);
            if (!shape) continue;
            Object.assign(meld, { kind: shape.kind, cards: shape.cards, rank: shape.rank, suit: shape.suit });
            layoffs.push({ meld: meld.id, cards: [card] });
            placed = true;
            break;
          }
        }
        if (placed) {
          hand = hand.filter((c) => c !== card);
          changed = true;
        }
      }
    }
  }
  if (mustUse.some((card) => hand.includes(card))) return null;

  if (hand.length === 0) {
    // A clean Konker: everything down in one turn without having opened before.
    if (konker && !me.opened) return { type: 'play', swaps, melds, layoffs, discard: null };
    // Otherwise keep one card back to discard.
    const lastLayoff = layoffs.pop();
    if (lastLayoff) hand.push(...lastLayoff.cards);
    else {
      const meld = melds.find((m) => m.length > 3 && m.some((c) => !mustUse.includes(c) && !!analyzeMeld(m.filter((x) => x !== c), rules)));
      const card = meld?.find((c) => !mustUse.includes(c) && !!analyzeMeld(meld.filter((x) => x !== c), rules));
      if (meld && card !== undefined) {
        meld.splice(meld.indexOf(card), 1);
        hand.push(card);
      } else if (melds.length > 0) {
        // Keep a whole meld back for now (it cannot go out this turn anyway).
        hand.push(...melds.pop()!);
      } else {
        return null;
      }
    }
  }
  const discard = chooseDiscard(hand, state, seat, level, table, mustUse, random);
  if (discard === null) return null;
  return { type: 'play', swaps, melds, layoffs, discard };
}

/** The first plan that passes the rules: everything, then without swaps, then melds only. */
function legalPlay(state: KartaState, seat: number, level: KartaAiLevel, random: () => number): PlayMove | null {
  const attempts: PlanOptions[] = [
    { swaps: true, layoffs: true },
    { swaps: false, layoffs: true },
    { swaps: false, layoffs: false },
  ];
  for (const opts of attempts) {
    const plan = planPlay(state, seat, level, random, opts);
    if (plan && isLegal(state, seat, plan)) return plan;
  }
  return null;
}

/** Whether to take the top of the discard pile instead of drawing from the stock. */
function wantsDiscard(state: KartaState, seat: number, level: KartaAiLevel, random: () => number): boolean {
  const top = state.discard[state.discard.length - 1];
  if (top === undefined) return false;
  if (level === 'easy' && random() < 0.4) return false;
  const { rules } = state;
  const me = state.seats[seat];
  if (discardNeedsOpening(state, seat)) {
    // Only when it opens: try the whole turn with it.
    let taken: KartaState;
    try {
      taken = applyAction(state, seat, { type: 'draw', source: 'discard' }, random);
    } catch {
      return false;
    }
    const plan = legalPlay(taken, seat, level, random);
    return !!plan && (plan.melds?.length ?? 0) > 0;
  }
  // Take it when this turn's play puts it on the table, or (with a big hand) when it
  // clearly builds toward melds. Small hands trading discards back and forth never
  // finish, so they draw from the stock instead.
  let taken: KartaState;
  try {
    taken = applyAction(state, seat, { type: 'draw', source: 'discard' }, random);
  } catch {
    return false;
  }
  const plan = legalPlay(taken, seat, level, random);
  if (!plan || plan.discard === top) return false;
  const used = (plan.melds ?? []).some((m) => m.includes(top)) || (plan.layoffs ?? []).some((l) => l.cards.includes(top));
  if (used) return true;
  if (isWild(top, rules)) return me.hand.length >= 4;
  if (me.hand.length < 7) return false;
  const now = findMelds(me.hand, rules, { maximize: 'deadwood', nodeLimit: 15_000 });
  const withTop = findMelds([...me.hand, top], rules, { maximize: 'deadwood', nodeLimit: 15_000 });
  return !withTop.rest.includes(top) && withTop.dead < now.dead - 4;
}

/** The computer's next action as `seat`, or null when it has nothing to do. */
export function chooseAction(state: KartaState, seat: number, level: KartaAiLevel, random: () => number): KartaAction | null {
  if (state.turn !== seat || (state.phase !== 'draw' && state.phase !== 'play')) return null;
  const me = state.seats[seat];
  if (me.left || me.out) return null;
  if (state.phase === 'draw') return { type: 'draw', source: wantsDiscard(state, seat, level, random) ? 'discard' : 'stock' };
  const plan = legalPlay(state, seat, level, random);
  if (plan) return plan;
  if (state.drawn?.source === 'discard' && discardNeedsOpening(state, seat)) return { type: 'return' };
  return { type: 'play', discard: autoDiscard(me.hand, state.rules) };
}

const CALL_CHANCE: Record<KartaAiLevel, number> = { easy: 0.35, medium: 0.7, hard: 0.95 };

/**
 * Table policing: whether the computer at `seat` calls out the last play. It only
 * calls real mistakes, and spots them more often the better it plays. Ask once per play.
 */
export function wantsToCallOut(state: KartaState, seat: number, level: KartaAiLevel, random: () => number): boolean {
  if (!canCallOut(state, seat)) return false;
  return state.lastPlay!.flaws.length > 0 && random() < CALL_CHANCE[level];
}
