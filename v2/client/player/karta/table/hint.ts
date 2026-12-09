// A hint for the player to move, in practice games: which pile to draw from, a meld
// to lay down, a card to add to a meld, or the card to throw away. It reads only
// what the player can see (their own hand, the table and the top of the pile), and
// it gives one step at a time: after that step, ask again.
import type { Card } from '../../../../shared/karta/cards';
import { connections, findMelds } from '../../../../shared/karta/ai';
import { type KartaView, OPEN_POINTS, analyzeMeld, cardPenalty, extendMeld, isWild } from '../../../../shared/karta/rules';
import { type Stage, type StagePreview, layoffTargets } from '../staging';

export type Advice =
  | { kind: 'draw'; source: 'stock' | 'discard'; card: Card | null; open?: number }
  | { kind: 'return'; card: Card }
  | { kind: 'lay'; cards: Card[]; meld: 'run' | 'set' }
  | { kind: 'add'; card: Card; meld: number }
  | { kind: 'discard'; card: Card; out: boolean };

/** Draw from the stock, or take the top of the pile when it makes a meld (or, in Konker before opening, opens). */
export function adviseDraw(view: KartaView, seat: number): Advice {
  const { rules } = view;
  const konker = rules.mode === 'konker';
  const hand = view.hand ?? [];
  const top = view.discardTop;
  const stock: Advice = { kind: 'draw', source: 'stock', card: top };
  if (top === null) return stock;
  if (konker && !view.seats[seat]?.opened) {
    const opening = findMelds([...hand, top], rules, { maximize: 'points', mustInclude: top, nodeLimit: 25_000 });
    const uses = opening.melds.some((m) => m.includes(top));
    return uses && opening.points >= OPEN_POINTS ? { kind: 'draw', source: 'discard', card: top, open: opening.points } : stock;
  }
  if (isWild(top, rules)) return { kind: 'draw', source: 'discard', card: top };
  const fitsTable = view.melds.some((m) => m.kind !== 'loose' && (konker || m.owner === seat) && !!extendMeld(m, [top], rules));
  if (fitsTable) return { kind: 'draw', source: 'discard', card: top };
  const now = findMelds(hand, rules, { maximize: 'deadwood', nodeLimit: 15_000 });
  const withTop = findMelds([...hand, top], rules, { maximize: 'deadwood', nodeLimit: 15_000 });
  return !withTop.rest.includes(top) && withTop.dead < now.dead ? { kind: 'draw', source: 'discard', card: top } : stock;
}

/** The next step of the turn, after what is already laid out (null: nothing to suggest). */
export function advisePlay(view: KartaView, seat: number, stage: Stage, preview: StagePreview): Advice | null {
  const { rules } = view;
  const konker = rules.mode === 'konker';
  const hand = preview.hand;
  if (hand.length === 0 || preview.mustUse.length > 0) return null;
  const openedBefore = !!view.seats[seat]?.opened;
  const drawn = view.drawn?.source === 'discard' ? view.drawn.card : null;
  const drawnHeld = drawn !== null && hand.includes(drawn);

  // Melds: in Konker before opening, only when the melds reach 41 together.
  const opening = konker && !openedBefore;
  const partition = findMelds(hand, rules, {
    maximize: opening ? 'points' : 'deadwood',
    mustInclude: opening && drawnHeld ? drawn! : undefined,
    nodeLimit: 25_000,
  });
  const canOpen = !opening || preview.points + partition.points >= OPEN_POINTS;
  if (canOpen) {
    for (const cards of partition.melds) {
      // Keep a card to throw away at the end (a clean Konker lays everything down at once).
      const clean = opening && partition.rest.length === 0;
      if (hand.length - cards.length < 1 && !clean) continue;
      const shape = analyzeMeld(cards, rules);
      if (shape) return { kind: 'lay', cards: shape.cards, meld: shape.kind };
    }
  }
  if (opening && drawnHeld) return { kind: 'return', card: drawn! };

  // Cards that fit melds on the table (once the player has opened).
  const openNow = openedBefore || (opening && stage.melds.length > 0 && preview.points >= OPEN_POINTS) || !konker;
  if (openNow && hand.length > 1) {
    const order = [...hand].sort((a, b) => Number(isWild(a, rules)) - Number(isWild(b, rules)));
    for (const card of order) {
      const targets = layoffTargets(view, seat, stage, preview, [card]);
      const first = targets.values().next();
      if (!first.done) return { kind: 'add', card, meld: first.value };
    }
  }

  // The card that helps the hand least: high points, nothing near it; never a joker.
  let best: Card | null = null;
  let bestScore = -Infinity;
  for (const card of hand) {
    const score = isWild(card, rules) ? -1000 : cardPenalty(card, rules) - connections(card, hand, rules);
    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }
  return best === null ? null : { kind: 'discard', card: best, out: hand.length === 1 };
}
