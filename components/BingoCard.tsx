import React, { useMemo } from 'react';
import { Player } from '../types';
import { BINGO_LETTERS } from '../constants';
import { useLanguage } from '../contexts/LanguageContext';
import { StarIcon, EyeSlashIcon, UserCircleIcon } from './icons';
import { LETTER_STYLES } from './NumberBoard';
import { Badge, cx } from './ui';

interface BingoCardProps {
  player: Player;
  onToggleMark?: (playerId: string, row: number, col: number) => void;
  onToggleVisibility?: (playerId: string) => void;
  /** Cells become buttons the user can mark/unmark. */
  isInteractive?: boolean;
  /** Extra label next to the name (e.g. "You"). */
  tag?: React.ReactNode;
  className?: string;
}

const BingoCard: React.FC<BingoCardProps> = ({ player, onToggleMark, onToggleVisibility, isInteractive = false, tag, className }) => {
  const { id, card, markedCells, winningCells, name, isHuman, disconnected, isWinner } = player;
  const { t, t_str } = useLanguage();
  const winningSet = useMemo(() => new Set(winningCells.map(([r, c]) => `${r}-${c}`)), [winningCells]);

  if (card.length === 0) {
    return (
      <div className={cx('grid aspect-square w-full place-items-center rounded-2xl bg-gray-900/60 text-sm text-gray-500 ring-1 ring-white/10', className)}>
        {t('loading_card')}
      </div>
    );
  }

  return (
    <div
      className={cx(
        '@container relative rounded-2xl bg-gray-900/80 shadow-xl shadow-black/20 ring-1 transition-shadow duration-300',
        isWinner ? 'ring-2 ring-emerald-400 shadow-emerald-500/20' : isHuman ? 'ring-amber-400/30' : 'ring-white/10',
        className,
      )}
    >
     {/* Padding lives on an inner element: cqw units on the container itself would resolve against the viewport. */}
     <div className="p-[3.5cqw]">
      <div className="mb-[2.5cqw] flex items-center justify-between gap-2 px-[1cqw]">
        <div className="flex min-w-0 items-center gap-1.5">
          {!isHuman && <UserCircleIcon className="size-4 shrink-0 text-sky-400" />}
          <h3 className="truncate text-[max(12px,4.2cqw)] font-semibold text-gray-200">{name}</h3>
          {tag}
        </div>
        {onToggleVisibility && isHuman && (
          <button
            type="button"
            onClick={() => onToggleVisibility(id)}
            className="-m-1 rounded-md p-1 text-gray-500 transition-colors hover:bg-white/5 hover:text-white"
            aria-label={t_str('hide_card_named', { name })}
            title={t_str('hide_card_named', { name })}
          >
            <EyeSlashIcon className="size-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-5 gap-[1.8cqw]">
        {BINGO_LETTERS.map((letter) => (
          <div key={letter} className={cx('text-center font-display text-[8cqw] leading-tight font-black', LETTER_STYLES[letter].text)}>
            {letter}
          </div>
        ))}
        {card.map((row, r) =>
          row.map((cell, c) => {
            const isFree = cell === 'FREE';
            const isMarked = markedCells[r]?.[c] ?? false;
            const isWinningCell = winningSet.has(`${r}-${c}`);
            const clickable = isInteractive && !isFree && !disconnected;
            const content = (
              <>
                {isMarked && !isFree && !isWinningCell && (
                  <span className="absolute inset-[9%] rounded-full bg-amber-400/90 shadow-md shadow-amber-500/30 animate-pop-in" />
                )}
                {isFree ? (
                  <StarIcon className={cx('relative size-[55%]', isWinningCell ? 'text-white' : 'text-amber-400')} />
                ) : (
                  <span className="relative font-mono text-[7.2cqw] font-bold tabular-nums">{cell}</span>
                )}
              </>
            );
            const cellClass = cx(
              'relative grid aspect-square place-items-center overflow-hidden rounded-[2cqw] transition-colors duration-200',
              isWinningCell
                ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
                : isMarked && !isFree
                  ? 'bg-white/5 text-gray-950'
                  : isFree
                    ? 'bg-amber-400/10'
                    : 'bg-white/[0.06] text-gray-100',
            );

            return clickable ? (
              <button
                key={`${r}-${c}`}
                type="button"
                onClick={() => onToggleMark?.(id, r, c)}
                aria-pressed={isMarked}
                aria-label={`${BINGO_LETTERS[c]} ${cell}`}
                className={cx(cellClass, 'hover:ring-2 hover:ring-amber-400/60 focus-visible:ring-2 focus-visible:ring-amber-400 active:scale-95')}
              >
                {content}
              </button>
            ) : (
              <div key={`${r}-${c}`} className={cellClass}>
                {content}
              </div>
            );
          }),
        )}
      </div>
     </div>

      {isWinner && (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2">
          <Badge tone="green" className="bg-gray-950 px-3 py-1 text-sm">BINGO!</Badge>
        </div>
      )}

      {disconnected && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center rounded-2xl bg-black/70 p-2 backdrop-blur-sm animate-fade-in">
          <UserCircleIcon className="size-10 text-gray-500" />
          <p className="mt-2 text-center font-bold text-gray-400">{t('disconnected')}</p>
        </div>
      )}
    </div>
  );
};

export default React.memo(BingoCard);
