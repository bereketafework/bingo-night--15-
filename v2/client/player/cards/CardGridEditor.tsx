import React, { useEffect, useRef, useState } from 'react';
import { BINGO_LETTERS } from '../../../../constants';
import { LETTER_STYLES } from '../../../../components/NumberBoard';
import { CheckCircleIcon, RefreshIcon, StarIcon, TrashIcon } from '../../../../components/icons';
import { Button, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { type CardDraft, SIZE, columnRange, fillEmpty, emptyDraft, isCentre, missingCount, nextEmptyCell, randomDraft, setCell, usedInColumn } from './cardDraft';

/**
 * Designs a bingo card: tap a cell, then pick one of its column's 15 numbers.
 * Numbers already on the card are disabled; the centre is always FREE.
 */
const CardGridEditor: React.FC<{ draft: CardDraft; onChange: (draft: CardDraft) => void; className?: string }> = ({
  draft,
  onChange,
  className,
}) => {
  const { t } = useV2Text();
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const pickerRef = useRef<HTMLDivElement>(null);
  const missing = missingCount(draft);

  // Put focus on the picker's current (or first free) number whenever a cell is chosen.
  useEffect(() => {
    if (!selected) return;
    const target =
      pickerRef.current?.querySelector<HTMLButtonElement>('[data-current="true"]') ??
      pickerRef.current?.querySelector<HTMLButtonElement>('button[data-number]:not(:disabled)');
    target?.focus();
  }, [selected]);

  const closePicker = () => {
    if (selected) cellRefs.current.get(`${selected[0]}-${selected[1]}`)?.focus();
    setSelected(null);
  };

  const pick = (value: number | null) => {
    if (!selected) return;
    const [row, col] = selected;
    const next = setCell(draft, row, col, value);
    onChange(next);
    // After placing a number, jump to the next empty cell; clearing stays put.
    if (value !== null) {
      const following = nextEmptyCell(next, row, col);
      setSelected(following);
      // Card complete: the picker closes, so give focus back to the cell just filled.
      if (!following) requestAnimationFrame(() => cellRefs.current.get(`${row}-${col}`)?.focus());
    }
  };

  const letterOf = (col: number) => BINGO_LETTERS[col];

  return (
    <div className={className}>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<RefreshIcon />} onClick={() => onChange(randomDraft())}>
          {t('player.cards.fill_random')}
        </Button>
        <Button size="sm" onClick={() => onChange(fillEmpty(draft))} disabled={missing === 0}>
          {t('player.cards.fill_empty')}
        </Button>
        <Button size="sm" variant="ghost" icon={<TrashIcon />} onClick={() => onChange(emptyDraft())} disabled={missing === SIZE * SIZE - 1}>
          {t('player.cards.clear')}
        </Button>
      </div>

      <div className="mx-auto mt-4 max-w-sm">
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label={t('player.cards.grid_label')}>
          {BINGO_LETTERS.map((letter) => (
            <div key={letter} aria-hidden="true" className={cx('text-center font-display text-xl font-black', LETTER_STYLES[letter].text)}>
              {letter}
            </div>
          ))}
          {draft.map((row, r) =>
            row.map((cell, c) => {
              if (isCentre(r, c)) {
                return (
                  <div
                    key={`${r}-${c}`}
                    role="img"
                    aria-label={t('player.cards.free_cell')}
                    className="grid aspect-square place-items-center rounded-lg bg-amber-400/10 ring-1 ring-amber-400/30"
                  >
                    <StarIcon className="size-1/2 text-amber-400" />
                  </div>
                );
              }
              const isSelected = selected?.[0] === r && selected?.[1] === c;
              const empty = cell === null;
              return (
                <button
                  key={`${r}-${c}`}
                  ref={(el) => {
                    if (el) cellRefs.current.set(`${r}-${c}`, el);
                    else cellRefs.current.delete(`${r}-${c}`);
                  }}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={
                    empty
                      ? t('player.cards.cell_empty', { letter: letterOf(c), row: r + 1 })
                      : t('player.cards.cell_value', { letter: letterOf(c), row: r + 1, number: cell as number })
                  }
                  onClick={() => setSelected(isSelected ? null : [r, c])}
                  className={cx(
                    'grid aspect-square place-items-center rounded-lg font-mono text-base font-bold tabular-nums transition sm:text-lg',
                    isSelected
                      ? 'bg-amber-400 text-gray-950 ring-2 ring-amber-300'
                      : empty
                        ? 'border border-dashed border-white/20 bg-black/20 text-gray-500 hover:border-amber-400/60'
                        : cx('ring-1 hover:ring-amber-400/60', LETTER_STYLES[letterOf(c)].soft),
                  )}
                >
                  {empty ? '+' : cell}
                </button>
              );
            }),
          )}
        </div>

        <p className={cx('mt-3 flex items-center justify-center gap-1.5 text-sm', missing === 0 ? 'text-emerald-300' : 'text-gray-400')} aria-live="polite">
          {missing === 0 ? (
            <>
              <CheckCircleIcon className="size-4" /> {t('player.cards.complete')}
            </>
          ) : (
            t('player.cards.cells_left', { count: missing })
          )}
        </p>
      </div>

      {selected && (
        <NumberPicker
          ref={pickerRef}
          col={selected[1]}
          row={selected[0]}
          current={draft[selected[0]][selected[1]] as number | null}
          used={usedInColumn(draft, selected[1], selected[0])}
          onPick={pick}
          onClose={closePicker}
        />
      )}
    </div>
  );
};

const NumberPicker = React.forwardRef<
  HTMLDivElement,
  { col: number; row: number; current: number | null; used: Set<number>; onPick: (value: number | null) => void; onClose: () => void }
>(({ col, row, current, used, onPick, onClose }, ref) => {
  const { t } = useV2Text();
  const [min, max] = columnRange(col);
  const letter = BINGO_LETTERS[col];
  const numbers = Array.from({ length: max - min + 1 }, (_, i) => min + i);

  return (
    <div
      ref={ref}
      className="mt-4 rounded-xl bg-gray-950/60 p-3 ring-1 ring-amber-400/30 animate-fade-in"
      role="group"
      aria-label={t('player.cards.pick_title', { letter, row: row + 1, min, max })}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Close only the picker, not a surrounding dialog.
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-gray-200">{t('player.cards.pick_title', { letter, row: row + 1, min, max })}</p>
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t('player.cards.done')}
        </Button>
      </div>
      <div className="mt-3 grid grid-cols-5 gap-1.5">
        {numbers.map((n) => {
          const isCurrent = n === current;
          const taken = used.has(n);
          return (
            <button
              key={n}
              type="button"
              data-number={n}
              data-current={isCurrent ? 'true' : undefined}
              disabled={taken}
              aria-pressed={isCurrent}
              aria-label={taken ? t('player.cards.number_taken', { number: n }) : String(n)}
              onClick={() => onPick(n)}
              className={cx(
                'h-10 rounded-lg font-mono text-sm font-bold tabular-nums transition disabled:cursor-not-allowed',
                isCurrent
                  ? 'bg-amber-400 text-gray-950'
                  : taken
                    ? 'bg-white/[0.02] text-gray-700 line-through'
                    : cx('hover:ring-2 hover:ring-amber-400/60', LETTER_STYLES[letter].soft),
              )}
            >
              {n}
            </button>
          );
        })}
      </div>
      {current !== null && (
        <Button size="sm" variant="ghost" className="mt-3 text-rose-200" icon={<TrashIcon />} onClick={() => onPick(null)}>
          {t('player.cards.clear_cell')}
        </Button>
      )}
    </div>
  );
});
NumberPicker.displayName = 'NumberPicker';

export default CardGridEditor;
