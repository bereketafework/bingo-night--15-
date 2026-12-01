import React, { useState } from 'react';
import { BingoCard } from '../types';
import { BINGO_LETTERS, NUMBER_RANGES } from '../constants';
import { useLanguage } from '../contexts/LanguageContext';
import { LETTER_STYLES } from './NumberBoard';
import { StarIcon } from './icons';
import { Button, cx } from './ui';

const emptyGrid = () => Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => ''));
const COLUMN_RANGES = BINGO_LETTERS.map((letter) => NUMBER_RANGES[letter]);

const CardCreator: React.FC<{ onSubmit: (card: BingoCard) => void }> = ({ onSubmit }) => {
  const [inputs, setInputs] = useState<string[][]>(emptyGrid);
  const [errors, setErrors] = useState<string[][]>(emptyGrid);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const { t, t_str } = useLanguage();

  const validateCell = (value: string, col: number): string => {
    const num = parseInt(value, 10);
    if (isNaN(num)) return t_str('validation_nan');
    const [min, max] = COLUMN_RANGES[col];
    if (num < min || num > max) return t_str('validation_out_of_range', { min, max });
    return '';
  };

  const handleChange = (value: string, row: number, col: number) => {
    const digits = value.replace(/\D/g, '').slice(0, 2);
    setInputs((prev) => prev.map((r, ri) => (ri === row ? r.map((c, ci) => (ci === col ? digits : c)) : r)));
    setErrors((prev) => prev.map((r, ri) => (ri === row ? r.map((c, ci) => (ci === col ? (digits ? validateCell(digits, col) : '') : c)) : r)));
    setGlobalError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors = emptyGrid();
    const positions = new Map<number, [number, number][]>();
    const card: BingoCard = Array.from({ length: 5 }, () => Array<number | 'FREE'>(5));
    let hasError = false;

    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if (r === 2 && c === 2) {
          card[r][c] = 'FREE';
          continue;
        }
        const value = inputs[r][c];
        const problem = value ? validateCell(value, c) : t_str('validation_required');
        if (problem) {
          nextErrors[r][c] = problem;
          hasError = true;
          continue;
        }
        const num = parseInt(value, 10);
        positions.set(num, [...(positions.get(num) ?? []), [r, c]]);
        card[r][c] = num;
      }
    }

    let hasDuplicate = false;
    positions.forEach((cells) => {
      if (cells.length > 1) {
        hasDuplicate = true;
        cells.forEach(([r, c]) => (nextErrors[r][c] = t_str('validation_duplicate')));
      }
    });

    setErrors(nextErrors);
    if (hasError || hasDuplicate) {
      setGlobalError(hasDuplicate ? t_str('validation_fix_duplicates') : t_str('validation_fix_errors'));
      return;
    }
    onSubmit(card);
  };

  const firstError = errors.flat().find(Boolean);

  return (
    <form onSubmit={handleSubmit} className="animate-fade-in" noValidate>
      <h2 className="font-display text-lg font-bold text-white">{t('create_your_own_card_title')}</h2>
      <p className="mt-1 mb-4 text-sm text-gray-400">{t('create_card_description')}</p>

      <div className="mx-auto grid max-w-sm grid-cols-5 gap-1.5 sm:gap-2">
        {BINGO_LETTERS.map((letter) => (
          <div key={letter} className="text-center">
            <p className={cx('font-display text-xl font-black', LETTER_STYLES[letter].text)}>{letter}</p>
            <p className="font-mono text-[10px] text-gray-500">
              {NUMBER_RANGES[letter][0]}–{NUMBER_RANGES[letter][1]}
            </p>
          </div>
        ))}
        {inputs.map((row, r) =>
          row.map((value, c) => {
            if (r === 2 && c === 2) {
              return (
                <div key="free" className="grid aspect-square place-items-center rounded-lg bg-amber-400/10 text-amber-400" title={t_str('free_space')}>
                  <StarIcon className="size-6" />
                </div>
              );
            }
            const error = errors[r][c];
            return (
              <input
                key={`${r}-${c}`}
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={value}
                onChange={(e) => handleChange(e.target.value, r, c)}
                aria-label={`${BINGO_LETTERS[c]} ${t_str('row')} ${r + 1}`}
                aria-invalid={error ? true : undefined}
                title={error || undefined}
                className={cx(
                  'aspect-square w-full rounded-lg bg-black/30 text-center font-mono text-lg font-bold text-white ring-1 ring-inset transition focus:ring-2 focus:outline-none sm:text-xl',
                  error ? 'ring-rose-500 focus:ring-rose-400' : 'ring-white/10 focus:ring-amber-400',
                )}
              />
            );
          }),
        )}
      </div>

      {(globalError || firstError) && (
        <p role="alert" className="mt-4 text-center text-sm text-rose-300">
          {globalError ?? firstError}
        </p>
      )}

      <Button type="submit" variant="success" size="lg" className="mt-5 w-full">
        {t('submit_my_card')}
      </Button>
    </form>
  );
};

export default CardCreator;
