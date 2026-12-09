// How a player holds their cards. At a real table people keep their hand in small
// groups: finished melds together, half-made ones next to them, the odd cards at
// the edge, and a card just drawn at the end until they find a place for it. The
// hand here works the same way: groups the player can rearrange, sort or let the
// computer arrange, kept in step with the cards actually in hand.
import { type Card, rankOf, suitOf } from '../../../../shared/karta/cards';
import { findMelds } from '../../../../shared/karta/ai';
import { type KartaRules, analyzeMeld, isWild } from '../../../../shared/karta/rules';
import { sortHand } from '../cards';

export type Groups = Card[][];
export type ArrangeMode = 'auto' | 'suit' | 'rank';

/** Where dragged cards go: into group `group` before its card `index`, or as a new group at `group`. */
export interface Slot {
  group: number;
  index: number;
  fresh: boolean;
}

export const sameGroups = (a: Groups, b: Groups): boolean =>
  a.length === b.length && a.every((group, i) => group.length === b[i].length && group.every((card, j) => card === b[i][j]));

/**
 * Keeps the groups in step with the hand: cards no longer held are dropped, and a
 * card just drawn goes where a player would slot it (into the group it makes or
 * nearly makes a meld with, or its suit or rank in those modes), otherwise into a
 * group of its own at the end. A whole new hand is arranged from scratch. Returns
 * `groups` itself when nothing changed.
 */
export function reconcile(groups: Groups, hand: readonly Card[], rules: KartaRules, mode: ArrangeMode, opened = false): Groups {
  const inHand = new Set(hand);
  const seen = new Set<Card>();
  const kept = groups
    .map((group) =>
      group.filter((card) => {
        if (!inHand.has(card) || seen.has(card)) return false;
        seen.add(card);
        return true;
      }),
    )
    .filter((group) => group.length > 0);
  const fresh = hand.filter((card) => !seen.has(card));
  let next: Groups;
  if (kept.length === 0) next = arrangeHand(hand, mode, rules, opened);
  else if (fresh.length === 0) next = kept;
  else if (fresh.length >= 3) next = [...kept, ...arrangeHand(fresh, 'suit', rules)];
  else {
    next = kept.map((group) => [...group]);
    const homeless: Card[] = [];
    for (const card of fresh) {
      const at = slotFor(next, card, rules, mode);
      if (at < 0) homeless.push(card);
      else next[at] = placeIn(next[at], card, rules);
    }
    if (homeless.length > 0) next.push(homeless);
  }
  return sameGroups(next, groups) ? groups : next;
}

/** The group a card just drawn belongs in (-1: none, it starts a group of its own). */
export function slotFor(groups: Groups, card: Card, rules: KartaRules, mode: ArrangeMode): number {
  if (isWild(card, rules)) return groups.findIndex((group) => group.every((c) => isWild(c, rules)));
  let best = -1;
  let bestScore = 0;
  groups.forEach((group, i) => {
    const naturals = group.filter((c) => !isWild(c, rules));
    if (naturals.length === 0) return;
    const sameSuit = naturals.every((c) => suitOf(c) === suitOf(card));
    let score = 0;
    if (mode === 'suit') score = sameSuit ? 2 : 0;
    else if (mode === 'rank') score = naturals.every((c) => rankOf(c) === rankOf(card)) ? 2 : 0;
    // It makes the group a meld (or a longer one).
    else if (group.length >= 2 && analyzeMeld([...group, card], rules)) score = 3;
    // A pair (or a single) waiting for this card: close in the same suit, or the same rank in another suit.
    else if (group.length <= 2) {
      const nearRun = sameSuit && naturals.every((c) => rankGap(c, card, rules) >= 1 && rankGap(c, card, rules) <= 2);
      const nearSet = naturals.every((c) => rankOf(c) === rankOf(card) && suitOf(c) !== suitOf(card));
      score = nearRun || nearSet ? 2 : 0;
    }
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** The group with `card` in it: in meld order when it makes one, otherwise by rank. */
function placeIn(group: Card[], card: Card, rules: KartaRules): Card[] {
  const shape = group.length >= 2 ? analyzeMeld([...group, card], rules) : null;
  if (shape) return [...shape.cards];
  const at = group.findIndex((c) => !isWild(c, rules) && rankOf(c) > rankOf(card));
  return at < 0 ? [...group, card] : [...group.slice(0, at), card, ...group.slice(at)];
}

export function arrangeHand(hand: readonly Card[], mode: ArrangeMode, rules: KartaRules, opened = false): Groups {
  if (hand.length === 0) return [];
  if (mode === 'suit') return bySuit(hand, rules);
  if (mode === 'rank') return byRank(hand, rules);
  return byMelds(hand, rules, opened);
}

/** One group per suit (♠ ♥ ♣ ♦, alternating colours), wild cards last. */
function bySuit(hand: readonly Card[], rules: KartaRules): Groups {
  const groups: Groups = [];
  let last: number | null = null;
  for (const card of sortHand(hand, 'suit', rules)) {
    const key = isWild(card, rules) ? -1 : suitOf(card);
    if (groups.length === 0 || key !== last) groups.push([]);
    groups[groups.length - 1].push(card);
    last = key;
  }
  return groups;
}

/** Cards of the same rank together, the single cards in one group after them, wild cards last. */
function byRank(hand: readonly Card[], rules: KartaRules): Groups {
  const sorted = sortHand(hand, 'rank', rules);
  const ranks = new Map<number, Card[]>();
  for (const card of sorted) {
    if (isWild(card, rules)) continue;
    const rank = rankOf(card);
    ranks.set(rank, [...(ranks.get(rank) ?? []), card]);
  }
  const groups: Groups = [];
  const singles: Card[] = [];
  for (const cards of ranks.values()) {
    if (cards.length >= 2) groups.push(cards);
    else singles.push(...cards);
  }
  const wilds = sorted.filter((card) => isWild(card, rules));
  return [...groups, ...(singles.length > 0 ? [singles] : []), ...(wilds.length > 0 ? [wilds] : [])];
}

/** How far apart two ranks are, counting the ace high as well as low where runs allow it. */
function rankGap(a: Card, b: Card, rules: KartaRules): number {
  const ra = rankOf(a);
  const rb = rankOf(b);
  let gap = Math.abs(ra - rb);
  if (rules.mode === 'konker' || rules.aceHigh) gap = Math.min(gap, Math.abs((ra === 1 ? 14 : ra) - (rb === 1 ? 14 : rb)));
  return gap;
}

/**
 * The way a careful player sorts: every meld the hand can make (the most points
 * while a Konker player still has to open, otherwise the least left over), then
 * pairs that need one more card, then the rest by suit, wild cards last.
 */
function byMelds(hand: readonly Card[], rules: KartaRules, opened: boolean): Groups {
  const maximize = rules.mode === 'konker' && !opened ? 'points' : 'deadwood';
  const partition = findMelds(hand, rules, { maximize, nodeLimit: 25_000 });
  const melds = partition.melds.map((cards) => analyzeMeld(cards, rules)?.cards ?? cards);
  const naturals = sortHand(
    partition.rest.filter((card) => !isWild(card, rules)),
    'suit',
    rules,
  );
  const wilds = partition.rest.filter((card) => isWild(card, rules));
  const used = new Set<Card>();
  const pairs: Groups = [];
  // Two cards of a suit close together: a run waiting for its middle or its end.
  for (let i = 0; i < naturals.length; i++) {
    const a = naturals[i];
    if (used.has(a)) continue;
    for (let j = i + 1; j < naturals.length; j++) {
      const b = naturals[j];
      if (used.has(b) || suitOf(b) !== suitOf(a)) continue;
      const gap = rankGap(a, b, rules);
      if (gap >= 1 && gap <= 2) {
        pairs.push([a, b]);
        used.add(a);
        used.add(b);
        break;
      }
    }
  }
  // Two of a rank in different suits: a set waiting for a third.
  for (let i = 0; i < naturals.length; i++) {
    const a = naturals[i];
    if (used.has(a)) continue;
    const b = naturals.find((c) => c !== a && !used.has(c) && rankOf(c) === rankOf(a) && suitOf(c) !== suitOf(a));
    if (b !== undefined) {
      pairs.push([a, b]);
      used.add(a);
      used.add(b);
    }
  }
  const loose = naturals.filter((card) => !used.has(card));
  return [...melds, ...pairs, ...(loose.length > 0 ? [loose] : []), ...(wilds.length > 0 ? [wilds] : [])];
}

/** The groups without `cards` (groups left empty are dropped). */
export function without(groups: Groups, cards: readonly Card[]): Groups {
  const out = new Set(cards);
  return groups.map((group) => group.filter((card) => !out.has(card))).filter((group) => group.length > 0);
}

/** Puts `cards` at `slot` of `base`, groups that do not hold them. */
export function insertAt(base: Groups, cards: readonly Card[], slot: Slot): Groups {
  const next = base.map((group) => [...group]);
  const group = Math.max(0, Math.min(slot.group, next.length));
  if (slot.fresh || group >= next.length) {
    next.splice(group, 0, [...cards]);
    return next;
  }
  const target = next[group];
  target.splice(Math.max(0, Math.min(slot.index, target.length)), 0, ...cards);
  return next;
}

/** Moves the cards into a group of their own, next to where the first of them was, in meld order when they make one. */
export function groupCards(groups: Groups, cards: readonly Card[], rules: KartaRules): Groups {
  const pick = new Set(cards);
  const at = groups.findIndex((group) => group.some((card) => pick.has(card)));
  if (at < 0 || cards.length === 0) return groups;
  let index = 0;
  for (let i = 0; i <= at; i++) if (groups[i].some((card) => !pick.has(card))) index++;
  const ordered = analyzeMeld(cards, rules)?.cards ?? sortHand(cards, 'suit', rules);
  return insertAt(without(groups, cards), ordered, { group: index, index: 0, fresh: true });
}

export type GroupTag = { kind: 'run' | 'set'; points: number } | null;

/** What a group of three or more cards makes, if anything. */
export function describeGroup(cards: readonly Card[], rules: KartaRules): GroupTag {
  if (cards.length < 3) return null;
  const shape = analyzeMeld(cards, rules);
  return shape ? { kind: shape.kind, points: shape.points } : null;
}
