// Helpers for the Karta tests: cards by name, seeded random numbers and custom tables.
import { type Card, cardOf, FIRST_JOKER } from '../../v2/shared/karta/cards';
import { type KartaRules, type KartaState, type TableMeld, DEFAULT_RULES, analyzeMeld, newMatch } from '../../v2/shared/karta/rules';

const SUIT_LETTERS = 'SHDC';
const RANKS: Record<string, number> = { A: 1, J: 11, Q: 12, K: 13 };

/** "7H" = 7 of hearts, "10S", "AD", "KC"; "JK" (or "JK2") = a joker; a trailing "'" means the second deck's copy. */
export function c(name: string): Card {
  if (name.startsWith('JK')) return FIRST_JOKER + (Number(name.slice(2)) || 1) - 1;
  const copy = name.endsWith("'") ? 1 : 0;
  const body = copy ? name.slice(0, -1) : name;
  const suit = SUIT_LETTERS.indexOf(body.slice(-1));
  const rankText = body.slice(0, -1);
  const rank = RANKS[rankText] ?? Number(rankText);
  if (suit < 0 || !(rank >= 1 && rank <= 13)) throw new Error(`Bad card name ${name}`);
  return cardOf(suit, rank, copy);
}

export const cs = (names: string): Card[] => names.split(/\s+/).filter(Boolean).map(c);

/** Deterministic random numbers, so a failing game can be reproduced. */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export const rulesFor = (mode: 'konker' | 'seka', extra: Partial<KartaRules> = {}): KartaRules => ({ ...DEFAULT_RULES[mode], ...extra });

/**
 * A table set up by hand. Cards named in hands, melds and the discard pile are taken
 * out of a fresh deck; the rest is the stock (with `stockTop` on top, last card drawn first).
 */
export function table(
  rules: KartaRules,
  setup: {
    hands: string[];
    turn?: number;
    phase?: KartaState['phase'];
    opened?: boolean[];
    discard?: string;
    stockTop?: string;
    melds?: { owner: number; cards: string }[];
    dealer?: number;
  },
): KartaState {
  const state = newMatch(rules, setup.hands.length, seeded(1), setup.dealer ?? 0);
  const used = new Set<Card>();
  const takeAll = (names: string) => {
    const cards = cs(names);
    for (const card of cards) {
      if (used.has(card)) throw new Error(`Card ${card} used twice in the test setup`);
      used.add(card);
    }
    return cards;
  };
  state.seats.forEach((seat, i) => {
    seat.hand = takeAll(setup.hands[i]);
    seat.opened = setup.opened?.[i] ?? false;
  });
  state.discard = takeAll(setup.discard ?? '');
  const top = takeAll(setup.stockTop ?? '');
  const melds: TableMeld[] = [];
  let id = 1;
  for (const meld of setup.melds ?? []) {
    const shape = analyzeMeld(takeAll(meld.cards), rules);
    if (!shape) throw new Error(`Not a meld: ${meld.cards}`);
    melds.push({ id: id++, owner: meld.owner, kind: shape.kind, cards: shape.cards, rank: shape.rank, suit: shape.suit });
  }
  state.melds = melds;
  state.nextMeldId = id;
  const deckSize = rules.mode === 'konker' ? 108 : 52;
  const rest: Card[] = [];
  for (let card = 0; card < 108; card++) {
    if (card >= deckSize && card < 104) continue;
    if (rules.mode === 'seka' && card >= 52) continue;
    if (!used.has(card)) rest.push(card);
  }
  state.stock = [...rest, ...[...top].reverse()];
  state.turn = setup.turn ?? 0;
  state.phase = setup.phase ?? 'draw';
  state.drawn = null;
  state.lastPlay = null;
  state.log = [];
  return state;
}

/** Every card of the game, wherever it is: in hands, stock, discard or melds. */
export function allCards(state: KartaState): Card[] {
  return [...state.seats.flatMap((s) => s.hand), ...state.stock, ...state.discard, ...state.melds.flatMap((m) => m.cards)];
}
