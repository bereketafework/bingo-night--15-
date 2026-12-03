// A card being designed: a 5x5 grid where empty cells are null and the centre
// is always FREE. Helpers to fill, clear and validate it.
import type { BingoCard } from '../../../../types';
import { BINGO_LETTERS, NUMBER_RANGES } from '../../../../constants';
import { generateBingoCard, isValidCard } from '../../../../services/gameLogic';

export type DraftCell = number | null | 'FREE';
export type CardDraft = DraftCell[][];

export const SIZE = 5;
export const isCentre = (row: number, col: number) => row === 2 && col === 2;
export const columnRange = (col: number): [number, number] => NUMBER_RANGES[BINGO_LETTERS[col]];

export const emptyDraft = (): CardDraft =>
  Array.from({ length: SIZE }, (_, r) => Array.from({ length: SIZE }, (_, c) => (isCentre(r, c) ? 'FREE' : null)));

export const draftFromCard = (card: BingoCard): CardDraft => card.map((row) => row.map((cell) => cell));

/** Numbers already placed in a column (optionally ignoring one row). */
export const usedInColumn = (draft: CardDraft, col: number, exceptRow: number | null = null): Set<number> => {
  const used = new Set<number>();
  for (let r = 0; r < SIZE; r++) {
    const cell = draft[r][col];
    if (r !== exceptRow && typeof cell === 'number') used.add(cell);
  }
  return used;
};

export const missingCount = (draft: CardDraft): number => draft.flat().filter((cell) => cell === null).length;

/** The finished card, or null while cells are missing or the card is invalid. */
export const draftToCard = (draft: CardDraft): BingoCard | null => {
  if (missingCount(draft) > 0) return null;
  const card = draft.map((row) => row.map((cell) => cell as number | 'FREE'));
  return isValidCard(card) ? card : null;
};

export const setCell = (draft: CardDraft, row: number, col: number, value: number | null): CardDraft =>
  draft.map((cells, r) => (r === row ? cells.map((cell, c) => (c === col ? value : cell)) : cells));

/** Fills only the empty cells with random unused numbers from each column's range. */
export const fillEmpty = (draft: CardDraft): CardDraft => {
  const next = draft.map((row) => [...row]);
  for (let col = 0; col < SIZE; col++) {
    const [min, max] = columnRange(col);
    const used = usedInColumn(next, col);
    const free = Array.from({ length: max - min + 1 }, (_, i) => min + i).filter((n) => !used.has(n));
    for (let i = free.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [free[i], free[j]] = [free[j], free[i]];
    }
    for (let row = 0; row < SIZE; row++) {
      if (next[row][col] === null) next[row][col] = free.pop() ?? null;
    }
  }
  return next;
};

export const randomDraft = (): CardDraft => draftFromCard(generateBingoCard());

/** Next empty cell after (row, col), going down each column then to the next column. */
export const nextEmptyCell = (draft: CardDraft, row: number, col: number): [number, number] | null => {
  const order: [number, number][] = [];
  for (let c = 0; c < SIZE; c++) for (let r = 0; r < SIZE; r++) order.push([r, c]);
  const start = order.findIndex(([r, c]) => r === row && c === col);
  for (let i = 1; i <= order.length; i++) {
    const [r, c] = order[(start + i) % order.length];
    if (draft[r][c] === null) return [r, c];
  }
  return null;
};
