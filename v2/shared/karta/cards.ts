// Playing cards for Karta (ካርታ), the Ethiopian card games.
//
// A card is a number. 0-51 are one deck: suit * 13 + (rank - 1), with suits in the
// order spade, heart, diamond, club and ranks 1 (ace) to 13 (king). Konker plays with
// two decks and four jokers, so its second deck is 52-103 (the same cards again) and
// the jokers are 104-107. Every physical card keeps its own number, so two copies of
// the 7 of hearts can always be told apart.

export type Card = number;

/** 0 = spade (ፒክ), 1 = heart (ልብ), 2 = diamond (ካሮ), 3 = club (ፊዮሪ). */
export type Suit = 0 | 1 | 2 | 3;
export const SUITS: Suit[] = [0, 1, 2, 3];
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;
export const SUIT_KEYS = ['spade', 'heart', 'diamond', 'club'] as const;

export const FIRST_JOKER = 104;
export const DECK_SIZE = 52;

export const isJoker = (card: Card): boolean => card >= FIRST_JOKER;
/** 0-51: the same value for both copies of a card (meaningless for jokers). */
export const faceOf = (card: Card): number => card % DECK_SIZE;
export const suitOf = (card: Card): Suit => Math.floor(faceOf(card) / 13) as Suit;
/** 1 (ace) to 13 (king). */
export const rankOf = (card: Card): number => (faceOf(card) % 13) + 1;
export const isRedSuit = (suit: number): boolean => suit === 1 || suit === 2;
export const cardOf = (suit: number, rank: number, copy = 0): Card => copy * DECK_SIZE + suit * 13 + (rank - 1);

const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
/** A rank or run position (14 is an ace played high) as printed on a card. */
export const rankLabel = (rank: number): string => RANK_LABELS[rank] ?? '?';

/** Short name such as "7♥", "10♠" or "Joker". */
export const cardLabel = (card: Card): string => (isJoker(card) ? 'Joker' : `${rankLabel(rankOf(card))}${SUIT_SYMBOLS[suitOf(card)]}`);

/** Konker: two decks and four jokers (108 cards). Seka: one deck, no jokers (52 cards). */
export function makeDeck(decks: 1 | 2, jokers: number): Card[] {
  const cards: Card[] = [];
  for (let i = 0; i < decks * DECK_SIZE; i++) cards.push(i);
  for (let j = 0; j < jokers; j++) cards.push(FIRST_JOKER + j);
  return cards;
}

/** Fisher-Yates shuffle in place, with the caller's random source (crypto on the server). */
export function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** Points of a rank: ace 11, kings, queens and jacks 10, number cards their face value. */
export const rankPoints = (rank: number): number => (rank === 1 || rank === 14 ? 11 : Math.min(rank, 10));

/**
 * Points of a run position: 1 is an ace played low (A-2-3), worth 1; 14 is an ace
 * played high (Q-K-A), worth 11.
 */
export const positionPoints = (position: number): number => (position === 1 ? 1 : rankPoints(position));
