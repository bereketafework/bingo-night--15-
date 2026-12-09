// Playing cards for Karta: faces, backs, the stock pile and a small fan of backs
// for an opponent's hand. Every size is in `em`, so a card is sized by the font
// size its parent (or className) sets: 1em = a quarter of the card's width.
import React from 'react';
import { type Card, isJoker, isRedSuit, rankLabel, rankOf, suitOf, SUIT_SYMBOLS } from '../../../shared/karta/cards';
import { type KartaRules, isWild } from '../../../shared/karta/rules';
import { cx } from '../../../../components/ui';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** "Queen of hearts" / "ልብ ዳማ", for screen readers and titles. */
export function cardName(t: T, card: Card): string {
  if (isJoker(card)) return t('karta.card.joker');
  const rank = rankOf(card);
  const rankText = rank === 1 || rank >= 11 ? t(`karta.rank.${rank}`) : String(rank);
  return t('karta.card.name', { rank: rankText, suit: t(`karta.suit.${suitOf(card)}`) });
}

// Suits alternate colour when a hand is sorted by suit: ♠ ♥ ♣ ♦.
const SUIT_ORDER = [0, 1, 3, 2];

/** Sorts a hand by suit then rank, or by rank then suit. Wild cards go last. */
export function sortHand(hand: readonly Card[], by: 'suit' | 'rank', rules: KartaRules): Card[] {
  const rankKey = (card: Card) => {
    const rank = rankOf(card);
    return rank === 1 && rules.aceHigh ? 14 : rank;
  };
  const key = (card: Card): number[] => {
    if (isJoker(card)) return [2, 0, 0, card];
    const wild = isWild(card, rules) ? 1 : 0;
    const suit = SUIT_ORDER.indexOf(suitOf(card));
    return by === 'suit' ? [wild, suit, rankKey(card), card] : [wild, rankKey(card), suit, card];
  };
  return [...hand].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
}

const FACE_LETTERS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K' };

/** The card face, or its back when `card` is null. */
export const PlayingCard: React.FC<{
  card: Card | null;
  rules?: KartaRules;
  /** Only the top-left corner (cards overlapping in a meld). */
  compact?: boolean;
  selected?: boolean;
  /** Greyed out (cannot be used now). */
  dim?: boolean;
  /** A ring around the card: just drawn, newly played, or a target to tap. */
  mark?: 'new' | 'played' | 'target' | 'must' | null;
  badge?: string;
  className?: string;
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  style?: React.CSSProperties;
}> = ({ card, rules, compact, selected, dim, mark, badge, className, label, onClick, disabled, style }) => {
  const back = card === null;
  const joker = !back && isJoker(card);
  const wild = !back && !joker && !!rules && isWild(card, rules);
  const red = !back && !joker && isRedSuit(suitOf(card));
  const rank = back || joker ? 0 : rankOf(card);
  const symbol = back || joker ? '' : SUIT_SYMBOLS[suitOf(card)];
  const tone = joker ? 'text-violet-700' : red ? 'text-rose-600' : 'text-gray-900';

  const body = back ? (
    <span className="absolute inset-[0.22em] overflow-hidden rounded-[0.3em] ring-1 ring-amber-300/60 [background:repeating-linear-gradient(45deg,rgba(252,211,77,.28)_0_0.12em,transparent_0.12em_0.7em),repeating-linear-gradient(-45deg,rgba(252,211,77,.28)_0_0.12em,transparent_0.12em_0.7em),linear-gradient(160deg,#9f1239,#7f1d1d_55%,#450a0a)]">
      <span className="absolute inset-0 grid place-items-center">
        <span className="grid size-[1.7em] rotate-45 place-items-center rounded-[0.25em] bg-amber-300/90 shadow-inner ring-1 ring-amber-100/70">
          <span className="-rotate-45 text-[0.9em] font-black text-rose-900">ካ</span>
        </span>
      </span>
    </span>
  ) : (
    <>
      <span className={cx('absolute top-[0.22em] left-[0.28em] flex flex-col items-center leading-[0.95]', tone)}>
        {joker ? (
          <>
            <span className="text-[1.05em] font-black">★</span>
            <span className="mt-[0.1em] text-[0.5em] font-extrabold tracking-[0.05em] [writing-mode:vertical-rl]">JOKER</span>
          </>
        ) : (
          <>
            <span className="font-display text-[1.2em] font-extrabold tracking-tighter">{rankLabel(rank)}</span>
            <span className="text-[0.95em]">{symbol}</span>
          </>
        )}
      </span>
      {!compact && (
        <>
          <span className="absolute inset-0 grid place-items-center">
            {joker ? (
              <span className="bg-gradient-to-br from-violet-500 via-fuchsia-500 to-amber-400 bg-clip-text text-[2.4em] leading-none font-black text-transparent">
                ★
              </span>
            ) : FACE_LETTERS[rank] ? (
              <span
                className={cx(
                  'flex h-[3.3em] w-[2.3em] flex-col items-center justify-center rounded-[0.25em] bg-gradient-to-b ring-1',
                  red ? 'from-rose-50 to-amber-50 ring-rose-300/70' : 'from-slate-50 to-amber-50 ring-slate-400/60',
                )}
              >
                <span className={cx('font-display text-[1.6em] leading-none font-black', tone)}>{FACE_LETTERS[rank]}</span>
                <span className={cx('text-[1em] leading-none', tone)}>{symbol}</span>
              </span>
            ) : (
              <span className={cx('leading-none', tone, rank === 1 ? 'text-[2.5em]' : 'text-[2em]')}>{symbol}</span>
            )}
          </span>
          <span className={cx('absolute right-[0.28em] bottom-[0.22em] flex rotate-180 flex-col items-center leading-[0.95]', tone)}>
            {joker ? (
              <span className="text-[1.05em] font-black">★</span>
            ) : (
              <>
                <span className="font-display text-[1.2em] font-extrabold tracking-tighter">{rankLabel(rank)}</span>
                <span className="text-[0.95em]">{symbol}</span>
              </>
            )}
          </span>
        </>
      )}
      {wild && (
        <span className="absolute top-[0.2em] right-[0.2em] grid size-[1.05em] place-items-center rounded-full bg-amber-400 text-[0.75em] leading-none font-black text-gray-950 shadow">
          ★
        </span>
      )}
    </>
  );

  const classes = cx(
    'relative inline-block h-[5.6em] w-[4em] shrink-0 rounded-[0.45em] text-left align-top transition-[transform,box-shadow,opacity] duration-150',
    back ? 'bg-rose-950 ring-1 ring-black/40' : 'bg-gradient-to-b from-white to-stone-100 ring-1 ring-black/15',
    'shadow-[0_0.12em_0.35em_rgba(0,0,0,0.45)]',
    selected && '-translate-y-[0.9em] shadow-[0_0.5em_1em_rgba(0,0,0,0.5)] ring-[0.16em] ring-amber-400',
    !selected && mark === 'new' && 'ring-[0.14em] ring-sky-400',
    !selected && mark === 'played' && 'ring-[0.14em] ring-amber-300/90',
    !selected && mark === 'target' && 'ring-[0.16em] ring-emerald-400',
    !selected && mark === 'must' && 'ring-[0.16em] ring-rose-500',
    dim && 'opacity-45 saturate-50',
    onClick && !disabled && 'cursor-pointer hover:-translate-y-[0.35em] focus-visible:-translate-y-[0.35em] focus-visible:outline-none focus-visible:ring-[0.16em] focus-visible:ring-amber-300',
    selected && onClick && 'hover:-translate-y-[0.9em]',
    className,
  );
  const extra =
    badge !== undefined ? (
      <span className="absolute -top-[0.55em] left-1/2 z-10 -translate-x-1/2 rounded-full bg-sky-400 px-[0.4em] py-[0.05em] text-[0.55em] font-bold whitespace-nowrap text-gray-950 shadow">
        {badge}
      </span>
    ) : null;

  if (onClick) {
    return (
      <button type="button" className={classes} onClick={onClick} disabled={disabled} aria-pressed={selected} aria-label={label} title={label} style={style}>
        {body}
        {extra}
      </button>
    );
  }
  return (
    <span className={classes} role="img" aria-label={label} title={label} style={style}>
      {body}
      {extra}
    </span>
  );
};

/** The face-down stock: a short stack of backs with the count. */
export const StockPile: React.FC<{ count: number; onClick?: () => void; active?: boolean; label: string; className?: string }> = ({
  count,
  onClick,
  active,
  label,
  className,
}) => {
  const layers = Math.min(3, Math.max(0, Math.ceil(count / 20)));
  return (
    <div className={cx('relative', className)}>
      {count === 0 ? (
        <span className="block h-[5.6em] w-[4em] rounded-[0.45em] border-[0.12em] border-dashed border-white/20" aria-label={label} />
      ) : (
        <>
          {Array.from({ length: layers }, (_, i) => (
            <span
              key={i}
              className="absolute block h-[5.6em] w-[4em] rounded-[0.45em] bg-rose-950 shadow ring-1 ring-black/40"
              style={{ top: `${-(layers - i) * 0.12}em`, left: `${-(layers - i) * 0.12}em` }}
              aria-hidden="true"
            />
          ))}
          <PlayingCard
            card={null}
            onClick={onClick}
            disabled={!onClick}
            label={label}
            className={cx(active && 'ring-[0.16em] ring-emerald-400 shadow-[0_0_1.2em_rgba(52,211,153,0.45)]', active && 'animate-pulse-soft')}
          />
        </>
      )}
    </div>
  );
};

/** An opponent's hand: a few overlapping backs. */
export const BackFan: React.FC<{ count: number; className?: string }> = ({ count, className }) => {
  const shown = Math.min(count, 5);
  return (
    <span className={cx('relative inline-flex items-end', className)} aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => {
        const angle = (i - (shown - 1) / 2) * 9;
        return (
          <span
            key={i}
            className="block h-[1.55em] w-[1.1em] rounded-[0.15em] bg-gradient-to-br from-rose-800 to-rose-950 shadow ring-1 ring-amber-300/40"
            style={{ transform: `rotate(${angle}deg)`, marginLeft: i === 0 ? 0 : '-0.62em', transformOrigin: '50% 100%' }}
          />
        );
      })}
    </span>
  );
};
