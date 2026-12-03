import React from 'react';
import type { BingoCard } from '../../../../types';
import type { CardSource } from '../../../shared/types';
import { BINGO_LETTERS } from '../../../../constants';
import { LETTER_STYLES } from '../../../../components/NumberBoard';
import { StarIcon } from '../../../../components/icons';
import { Badge, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';

/** A small, non-interactive preview of a card (pass `card = null` for a "mystery" system card). */
export const CardThumb: React.FC<{ card: BingoCard | null; className?: string }> = ({ card, className }) => (
  <div className={cx('rounded-xl bg-gray-900 p-2 ring-1 ring-white/10', className)} aria-hidden="true">
    <div className="grid grid-cols-5 gap-0.5">
      {BINGO_LETTERS.map((letter) => (
        <div key={letter} className={cx('text-center font-display text-[10px] font-extrabold', LETTER_STYLES[letter].text)}>
          {letter}
        </div>
      ))}
      {Array.from({ length: 25 }, (_, index) => {
        const row = Math.floor(index / 5);
        const col = index % 5;
        const cell = card ? card[row][col] : row === 2 && col === 2 ? 'FREE' : null;
        return (
          <div key={index} className="grid aspect-square place-items-center rounded-[3px] bg-white/5">
            {cell === 'FREE' ? (
              <StarIcon className="size-3 text-amber-400" />
            ) : (
              <span className={cx('font-mono text-[10px] sm:text-[11px]', cell === null ? 'text-gray-600' : 'text-gray-200')}>{cell ?? '?'}</span>
            )}
          </div>
        );
      })}
    </div>
  </div>
);

const SOURCE_TONES: Record<CardSource, 'gray' | 'violet' | 'blue'> = { random: 'gray', saved: 'violet', custom: 'blue' };

/** Where the card in play came from. */
export const CardSourceBadge: React.FC<{ source: CardSource }> = ({ source }) => {
  const { t } = useV2Text();
  return <Badge tone={SOURCE_TONES[source]}>{t(`card_source.${source}`)}</Badge>;
};
