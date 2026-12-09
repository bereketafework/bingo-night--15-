// A turn being built on the client before it is sent: joker swaps, new melds and
// cards added to melds on the table. Nothing is final until the discard, so the
// player can try things and take them back. The preview follows the server's rules
// step by step (swaps, then new melds, then lay-offs) so what it shows is what the
// server will accept, and it names the rules a play would break (table policing
// lets such plays stand; elsewhere they are refused).
import { type Card, suitOf } from '../../../shared/karta/cards';
import {
  type KartaFlaw,
  type KartaView,
  type LayoffMove,
  type MeldShape,
  type PlayMove,
  type SwapMove,
  type TableMeld,
  OPEN_POINTS,
  analyzeMeld,
  extendMeld,
  isWild,
  swapIndex,
} from '../../../shared/karta/rules';

export interface Stage {
  swaps: SwapMove[];
  melds: Card[][];
  layoffs: LayoffMove[];
}

export const EMPTY_STAGE: Stage = { swaps: [], melds: [], layoffs: [] };

export const isEmptyStage = (stage: Stage) => stage.swaps.length === 0 && stage.melds.length === 0 && stage.layoffs.length === 0;

export interface StagePreview {
  /** Cards still in hand (jokers taken in swaps included). */
  hand: Card[];
  /** The table melds with the swaps and lay-offs applied. */
  melds: TableMeld[];
  /** New melds and what they make (null: not a set or a run). */
  newMelds: { cards: Card[]; shape: MeldShape | null }[];
  /** Opening value of the valid new melds. */
  points: number;
  /** Ids of table melds this turn changes. */
  changed: Set<number>;
  /** Cards each table meld gains this turn (shown highlighted). */
  added: Map<number, Set<Card>>;
  /** Jokers taken in swaps that are not played yet. */
  mustUse: Card[];
  /** Rules this play would break. */
  flaws: KartaFlaw[];
  /** A step that cannot be done at all (refused even with table policing). */
  error: 'BAD_SWAP' | 'BAD_LAYOFF' | 'NOT_IN_HAND' | 'NO_SUCH_MELD' | 'NOT_YOUR_MELD' | 'MELD_UNDER_REVIEW' | null;
}

/** Melds the last play made or changed while they can still be called out: nothing can be added to them yet. */
export function underReview(view: KartaView, seat: number): Set<number> {
  const last = view.lastPlay;
  if (!view.rules.policing || !last || !last.callable || last.seat === seat) return new Set();
  return new Set([...last.created, ...last.touched]);
}

export function previewStage(view: KartaView, seat: number, stage: Stage): StagePreview {
  const { rules } = view;
  const konker = rules.mode === 'konker';
  const openedBefore = !!view.seats[seat]?.opened;
  const review = underReview(view, seat);
  const hand = [...(view.hand ?? [])];
  const melds = view.melds.map((m) => ({ ...m, cards: [...m.cards] }));
  const changed = new Set<number>();
  const added = new Map<number, Set<Card>>();
  const flaws: KartaFlaw[] = [];
  let error: StagePreview['error'] = null;
  const flaw = (code: KartaFlaw) => {
    if (!flaws.includes(code)) flaws.push(code);
  };
  const take = (card: Card) => {
    const at = hand.indexOf(card);
    if (at < 0) {
      error ??= 'NOT_IN_HAND';
      return false;
    }
    hand.splice(at, 1);
    return true;
  };
  const meldFor = (id: number) => {
    const meld = melds.find((m) => m.id === id);
    if (!meld) error ??= 'NO_SUCH_MELD';
    else if (review.has(id)) error ??= 'MELD_UNDER_REVIEW';
    return meld && !review.has(id) ? meld : null;
  };
  const mark = (id: number, cards: Card[]) => {
    changed.add(id);
    const set = added.get(id) ?? new Set<Card>();
    cards.forEach((c) => set.add(c));
    added.set(id, set);
  };

  // 1. Swaps.
  const swapped: Card[] = [];
  for (const swap of stage.swaps) {
    const meld = meldFor(swap.meld);
    if (!meld) continue;
    const index = swapIndex(meld, swap.card, rules);
    if (index < 0 || !take(swap.card)) {
      error ??= 'BAD_SWAP';
      continue;
    }
    const wild = meld.cards[index];
    meld.cards[index] = swap.card;
    if (meld.kind === 'set') {
      const naturals = meld.cards.filter((c) => !isWild(c, rules)).sort((a, b) => suitOf(a) - suitOf(b));
      meld.cards = [...naturals, ...meld.cards.filter((c) => isWild(c, rules))];
    }
    hand.push(wild);
    swapped.push(wild);
    mark(meld.id, [swap.card]);
  }

  // 2. New melds.
  const newMelds = stage.melds.map((cards) => {
    cards.forEach(take);
    return { cards, shape: analyzeMeld(cards, rules) };
  });
  const points = newMelds.reduce((sum, m) => sum + (m.shape?.points ?? 0), 0);
  if (newMelds.some((m) => !m.shape)) flaw('BAD_MELD');
  if (konker && !openedBefore && newMelds.length > 0 && points < OPEN_POINTS) flaw('LOW_OPENING');
  const openNow = openedBefore || newMelds.length > 0;
  if (konker && stage.swaps.length > 0 && !openNow) flaw('NOT_OPENED');

  // 3. Lay-offs.
  for (const layoff of stage.layoffs) {
    const meld = meldFor(layoff.meld);
    if (!meld) continue;
    if (!konker && meld.owner !== seat) {
      error ??= 'NOT_YOUR_MELD';
      continue;
    }
    if (konker && !openNow) flaw('NOT_OPENED');
    layoff.cards.forEach(take);
    const shape = extendMeld(meld, layoff.cards, rules);
    if (!shape) {
      error ??= 'BAD_LAYOFF';
      continue;
    }
    Object.assign(meld, { kind: shape.kind, cards: shape.cards, rank: shape.rank, suit: shape.suit });
    mark(meld.id, layoff.cards);
  }

  // 4. The discard taken before opening must open now.
  const drawn = view.drawn;
  if (konker && !openedBefore && drawn?.source === 'discard' && drawn.card !== null) {
    const used = newMelds.some((m) => m.shape && m.cards.includes(drawn.card!));
    if (!used || points < OPEN_POINTS) flaw('DISCARD_PICKUP');
  }

  return { hand, melds, newMelds, points, changed, added, mustUse: swapped.filter((c) => hand.includes(c)), flaws, error };
}

/** The meld ids `cards` could be added to right now (after what is already staged). */
export function layoffTargets(view: KartaView, seat: number, stage: Stage, preview: StagePreview, cards: Card[]): Set<number> {
  const targets = new Set<number>();
  if (cards.length === 0) return targets;
  const konker = view.rules.mode === 'konker';
  const review = underReview(view, seat);
  for (const meld of preview.melds) {
    if (meld.kind === 'loose' || review.has(meld.id)) continue;
    if (!konker && meld.owner !== seat) continue;
    if (extendMeld(meld, cards, view.rules)) targets.add(meld.id);
  }
  // A lay-off is checked against the meld after the swaps, so try it on the whole plan.
  for (const id of [...targets]) {
    const next = addLayoff(stage, id, cards);
    if (previewStage(view, seat, next).error) targets.delete(id);
  }
  return targets;
}

/** The meld ids where `card` can replace a wild card (the exact card it stands for). */
export function swapTargets(view: KartaView, seat: number, stage: Stage, preview: StagePreview, card: Card): Set<number> {
  const targets = new Set<number>();
  if (isWild(card, view.rules)) return targets;
  const review = underReview(view, seat);
  for (const meld of preview.melds) {
    if (meld.kind === 'loose' || review.has(meld.id)) continue;
    if (swapIndex(meld, card, view.rules) < 0) continue;
    const next: Stage = { ...stage, swaps: [...stage.swaps, { meld: meld.id, card }] };
    if (!previewStage(view, seat, next).error) targets.add(meld.id);
  }
  return targets;
}

export function addLayoff(stage: Stage, meld: number, cards: Card[]): Stage {
  const existing = stage.layoffs.find((l) => l.meld === meld);
  return {
    ...stage,
    layoffs: existing
      ? stage.layoffs.map((l) => (l.meld === meld ? { meld, cards: [...l.cards, ...cards] } : l))
      : [...stage.layoffs, { meld, cards: [...cards] }],
  };
}

/** Takes one card back from a staged lay-off (or a whole staged meld). */
export function unstageCard(stage: Stage, card: Card): Stage {
  return {
    swaps: stage.swaps,
    melds: stage.melds.map((m) => m.filter((c) => c !== card)).filter((m) => m.length > 0),
    layoffs: stage.layoffs.map((l) => ({ ...l, cards: l.cards.filter((c) => c !== card) })).filter((l) => l.cards.length > 0),
  };
}

export function toMove(stage: Stage, discard: Card | null): PlayMove {
  return { type: 'play', swaps: stage.swaps, melds: stage.melds, layoffs: stage.layoffs, discard };
}
