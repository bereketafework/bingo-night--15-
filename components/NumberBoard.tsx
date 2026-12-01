import React, { useMemo } from 'react';
import { BINGO_LETTERS } from '../constants';
import { getBingoLetter } from '../services/gameLogic';
import { useLanguage } from '../contexts/LanguageContext';
import { cx } from './ui';

// Classic ball colours per column: B blue, I red, N white, G green, O orange.
export const LETTER_STYLES: Record<string, { ball: string; text: string; soft: string }> = {
  B: { ball: 'from-sky-300 to-sky-600', text: 'text-sky-300', soft: 'bg-sky-400/20 text-sky-100 ring-1 ring-sky-400/40' },
  I: { ball: 'from-rose-300 to-rose-600', text: 'text-rose-300', soft: 'bg-rose-400/20 text-rose-100 ring-1 ring-rose-400/40' },
  N: { ball: 'from-gray-100 to-gray-400', text: 'text-gray-200', soft: 'bg-gray-200/20 text-white ring-1 ring-gray-200/40' },
  G: { ball: 'from-emerald-300 to-emerald-600', text: 'text-emerald-300', soft: 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-400/40' },
  O: { ball: 'from-amber-300 to-orange-500', text: 'text-amber-300', soft: 'bg-amber-400/20 text-amber-100 ring-1 ring-amber-400/40' },
};

const styleFor = (n: number) => LETTER_STYLES[getBingoLetter(n)] ?? LETTER_STYLES.N;

/** The big ball showing the number that was just called. Text scales with the ball. */
export const BingoBall: React.FC<{ number: number | null; className?: string }> = ({ number, className }) => {
  if (!number) {
    return (
      <div className={cx('@container grid aspect-square place-items-center rounded-full border-2 border-dashed border-white/10 bg-white/5', className)}>
        <span className="font-mono text-[30cqw] font-bold text-gray-600">–</span>
      </div>
    );
  }
  const letter = getBingoLetter(number);
  return (
    <div
      key={number}
      className={cx(
        '@container relative grid aspect-square place-items-center rounded-full bg-linear-to-br shadow-2xl shadow-black/40 animate-ball-in',
        styleFor(number).ball,
        className,
      )}
    >
      <div className="grid size-[68%] place-items-center rounded-full bg-white shadow-inner shadow-black/30">
        <div className="text-center leading-none text-gray-950">
          <div className="font-display text-[15cqw] font-black">{letter}</div>
          <div className="font-mono text-[28cqw] font-bold tracking-tight">{number}</div>
        </div>
      </div>
      <div className="pointer-events-none absolute top-[7%] left-[17%] h-[20%] w-[34%] -rotate-[25deg] rounded-full bg-white/40 blur-[2px]" />
    </div>
  );
};

/** Coloured chips for the calls before the current one, newest first. */
export const RecentCalls: React.FC<{ called: number[]; count?: number; className?: string }> = ({ called, count = 5, className }) => {
  const recent = called.slice(0, -1).slice(-count).reverse();
  const { t } = useLanguage();
  if (recent.length === 0) {
    return <p className={cx('text-sm text-gray-500', className)}>{t('no_previous_calls')}</p>;
  }
  return (
    <ol className={cx('flex flex-wrap gap-1.5', className)}>
      {recent.map((n, i) => (
        <li
          key={n}
          className={cx(
            'flex h-9 min-w-12 items-center justify-center gap-0.5 rounded-full px-2.5 font-mono text-sm font-bold tabular-nums',
            styleFor(n).soft,
            i > 0 && 'opacity-70',
          )}
        >
          <span className="font-display text-xs font-black opacity-80">{getBingoLetter(n)}</span>
          {n}
        </li>
      ))}
    </ol>
  );
};

/** The full 1-75 board, one row per letter, with called numbers lit up. */
export const NumberBoard: React.FC<{ called: number[]; current: number | null; className?: string }> = ({
  called,
  current,
  className,
}) => {
  const calledSet = useMemo(() => new Set(called), [called]);
  const { t_str } = useLanguage();
  return (
    <div className={cx('@container', className)}>
      <p className="sr-only">{t_str('numbers_called', { count: called.length })}</p>
      <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[0.6cqw]" aria-hidden="true">
        {BINGO_LETTERS.map((letter, row) => (
          <React.Fragment key={letter}>
            <div
              className={cx(
                'grid aspect-square place-items-center rounded-[1cqw] bg-linear-to-br font-display text-[3.4cqw] font-black text-gray-950',
                LETTER_STYLES[letter].ball,
              )}
            >
              {letter}
            </div>
            {Array.from({ length: 15 }, (_, i) => {
              const n = row * 15 + i + 1;
              const isCurrent = n === current;
              const isCalled = calledSet.has(n);
              return (
                <div
                  key={n}
                  className={cx(
                    'grid aspect-square place-items-center rounded-[1cqw] font-mono text-[max(10px,2.7cqw)] font-bold tabular-nums transition-colors duration-500',
                    isCurrent
                      ? 'bg-white text-gray-950 shadow-lg shadow-white/20 ring-2 ring-amber-400 animate-pop-in'
                      : isCalled
                        ? LETTER_STYLES[letter].soft
                        : 'bg-white/[0.03] text-gray-600',
                  )}
                >
                  {n}
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

/** Current ball, progress and previous calls. `compact` is a horizontal strip for phones. */
export const CallPanel: React.FC<{ called: number[]; current: number | null; compact?: boolean; className?: string }> = ({
  called,
  current,
  compact,
  className,
}) => {
  const { t, t_str } = useLanguage();
  const announcement = current ? `${getBingoLetter(current)} ${current}` : '';

  if (compact) {
    return (
      <div className={cx('flex items-center gap-3 rounded-2xl bg-gray-900/80 p-3 ring-1 ring-white/10 backdrop-blur', className)}>
        <BingoBall number={current} className="size-16 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-gray-400">{t('numbers_called', { count: called.length })}</p>
          <RecentCalls called={called} count={4} className="mt-1.5" />
        </div>
        <p className="sr-only" aria-live="assertive">{announcement}</p>
      </div>
    );
  }

  return (
    <div className={cx('flex flex-col items-center gap-4 rounded-2xl bg-gray-900/70 p-5 ring-1 ring-white/10 backdrop-blur-sm', className)}>
      <p className="text-xs font-semibold tracking-[0.2em] text-gray-400 uppercase">{t('current_number')}</p>
      <BingoBall number={current} className="w-full max-w-52 3xl:max-w-64" />
      <div className="w-full">
        <div className="flex items-center justify-between text-xs font-medium text-gray-400">
          <span>{t('numbers_called', { count: called.length })}</span>
          <span className="font-mono">{Math.round((called.length / 75) * 100)}%</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/5" role="progressbar" aria-valuemin={0} aria-valuemax={75} aria-valuenow={called.length} aria-label={t_str('numbers_called', { count: called.length })}>
          <div className="h-full rounded-full bg-amber-400 transition-[width] duration-500" style={{ width: `${(called.length / 75) * 100}%` }} />
        </div>
      </div>
      <div className="w-full">
        <p className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('previous_calls')}</p>
        <RecentCalls called={called} />
      </div>
      <p className="sr-only" aria-live="assertive">{announcement}</p>
    </div>
  );
};
