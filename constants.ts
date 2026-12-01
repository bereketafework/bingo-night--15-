import { WinningPattern } from './types';
import type { TranslationKey } from './services/translations';

export const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

export const NUMBER_RANGES: { [key: string]: [number, number] } = {
  B: [1, 15],
  I: [16, 30],
  N: [31, 45],
  G: [46, 60],
  O: [61, 75],
};

export const WINNING_PATTERNS = [
  WinningPattern.ANY_LINE,
  WinningPattern.TWO_LINES,
  WinningPattern.X_PATTERN,
  WinningPattern.RECTANGLE,
  WinningPattern.FOUR_CORNERS,
  WinningPattern.FULL_HOUSE_75,
];

/** Translation keys for each pattern's name and description. */
export const PATTERN_TEXT: Record<WinningPattern, { name: TranslationKey; description: TranslationKey }> = {
  [WinningPattern.ANY_LINE]: { name: 'pattern_any_line', description: 'pattern_any_line_desc' },
  [WinningPattern.TWO_LINES]: { name: 'pattern_two_lines', description: 'pattern_two_lines_desc' },
  [WinningPattern.X_PATTERN]: { name: 'pattern_x', description: 'pattern_x_desc' },
  [WinningPattern.RECTANGLE]: { name: 'pattern_rectangle', description: 'pattern_rectangle_desc' },
  [WinningPattern.FOUR_CORNERS]: { name: 'pattern_four_corners', description: 'pattern_four_corners_desc' },
  [WinningPattern.FULL_HOUSE_75]: { name: 'pattern_full_house', description: 'pattern_full_house_desc' },
};
