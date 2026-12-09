// What lies on the felt: the stock, the discard pile (a little untidy, the way
// cards land when people throw them), and the melds each player has laid down in
// front of their seat. Piles and melds are drop targets for dragged cards.
import React, { useLayoutEffect, useRef } from 'react';
import type { Card } from '../../../../shared/karta/cards';
import { type KartaRules, type KartaView, type MeldShape, type TableMeld, isWild, wildStandsFor } from '../../../../shared/karta/rules';
import { cx } from '../../../../../components/ui';
import { useV2Text } from '../../../i18n';
import { PlayingCard, cardName } from '../cards';
import type { SeatTone } from './Seats';

/** A steady small tilt and offset for a card, so the pile looks thrown, not stacked. */
const tiltOf = (card: number, spread = 9) => (((card * 37 + 11) % 19) / 18 - 0.5) * 2 * spread;
const nudgeOf = (card: number) => ({ x: (((card * 53) % 9) - 4) * 0.06, y: (((card * 29) % 7) - 3) * 0.06 });

type PressHandler = (event: React.PointerEvent<HTMLElement>) => void;

/** Points at the pile a hint suggests. */
const HintArrow: React.FC = () => (
  <span className="pointer-events-none absolute -top-[1.7em] left-1/2 z-20 -translate-x-1/2 animate-bounce text-[1.2em] text-amber-300 drop-shadow-[0_0.1em_0.2em_rgba(0,0,0,0.6)]" aria-hidden="true">
    ▼
  </span>
);

/** How long the dealer's shuffle takes, before the first card is dealt. */
export const SHUFFLE_MS = 1150;

/**
 * The dealer's riffle: the deck splits into two halves, the thumbs bend the corners
 * up, the cards fall together one by one from either side, and the deck is squared.
 */
const ShuffleDeck: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const box = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    const cards = [...(box.current?.children ?? [])] as HTMLElement[];
    const animations = cards.map((el, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      // Its place in its half: the halves show their edges, like a real split deck.
      const k = Math.floor(i / 2);
      const fall = 0.34 + i * 0.042;
      const split = `translate(${side * (1.45 + k * 0.13)}em, ${-k * 0.09}em) rotate(${side * -7}deg)`;
      const bent = `translate(${side * (1.4 + k * 0.13)}em, ${-0.3 - k * 0.09}em) rotate(${side * -13}deg)`;
      const down = `translate(${side * 0.12}em, ${-i * 0.035}em) rotate(${side * 2}deg)`;
      return el.animate(
        [
          { offset: 0, transform: 'none' },
          { offset: 0.2, transform: split },
          { offset: fall, transform: bent },
          { offset: fall + 0.08, transform: down },
          { offset: 0.88, transform: down },
          { offset: 1, transform: `translate(0, ${-i * 0.035}em)` },
        ],
        { duration: SHUFFLE_MS - 50, easing: 'ease-in-out', fill: 'forwards' },
      );
    });
    const last = animations[animations.length - 1];
    if (last) last.onfinish = () => done.current?.();
    return () =>
      animations.forEach((a) => {
        a.onfinish = null;
        a.cancel();
      });
  }, []);
  return (
    <span ref={box} className="pointer-events-none absolute inset-0 z-10" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <span key={i} className="absolute inset-0" style={{ zIndex: i }}>
          <PlayingCard card={null} />
        </span>
      ))}
    </span>
  );
};

export const StockPile: React.FC<{
  count: number;
  active: boolean;
  label: string;
  /** The dealer is shuffling before the deal. */
  shuffling?: boolean;
  /** The shuffle has finished on screen. */
  onShuffled?: () => void;
  /** A hint points here. */
  hinted?: boolean;
  onTake?: () => void;
  onPress?: PressHandler;
}> = ({ count, active, label, shuffling, onShuffled, hinted, onTake, onPress }) => {
  const layers = Math.min(4, Math.max(0, Math.ceil(count / 14)));
  return (
    <div className="relative flex flex-col items-center gap-1.5">
      {hinted && <HintArrow />}
      <div className="relative">
        {shuffling && <ShuffleDeck onDone={onShuffled} />}
        {count === 0 ? (
          <span className="block h-[5.6em] w-[4em] rounded-[0.45em] border-[0.12em] border-dashed border-white/25" aria-label={label} />
        ) : (
          <>
            {Array.from({ length: shuffling ? 0 : layers }, (_, i) => (
              <span
                key={i}
                className="absolute block h-[5.6em] w-[4em] rounded-[0.45em] bg-rose-950 shadow-[0_0.1em_0.2em_rgba(0,0,0,0.5)] ring-1 ring-black/40"
                style={{ top: `${(layers - i) * 0.09}em`, left: `${(layers - i) * 0.06}em` }}
                aria-hidden="true"
              />
            ))}
            <span
              data-anchor="stock"
              className={cx('relative block', shuffling && 'opacity-0')}
              onPointerDown={active ? onPress : undefined}
              style={active ? { touchAction: 'none' } : undefined}
            >
              <PlayingCard
                card={null}
                onClick={active ? onTake : undefined}
                disabled={!active}
                label={label}
                className={cx(active && 'animate-pulse-soft shadow-[0_0_1.4em_rgba(52,211,153,0.55)] ring-[0.16em] ring-emerald-300')}
              />
            </span>
          </>
        )}
      </div>
      <span className="rounded-full bg-black/30 px-2 py-0.5 text-[0.62em] font-bold tracking-wide text-emerald-50/80 uppercase tabular-nums">{count}</span>
    </div>
  );
};

export const DiscardPile: React.FC<{
  top: Card | null;
  count: number;
  /** The cards under the top one, most recent first (as far as the table remembers). */
  under: Card[];
  rules: KartaRules;
  active: boolean;
  /** A dragged card is over the pile: it can be discarded (ok) or not (bad). */
  drop: 'ok' | 'bad' | 'near' | null;
  /** The top card is on its way to my hand (dragged). */
  lifting?: boolean;
  /** A hint points here. */
  hinted?: boolean;
  onTake?: () => void;
  onPress?: PressHandler;
}> = ({ top, count, under, rules, active, drop, lifting, hinted, onTake, onPress }) => {
  const { t } = useV2Text();
  return (
    <div className="relative flex flex-col items-center gap-1.5">
      {hinted && <HintArrow />}
      <div
        data-zone="discard"
        data-drop="discard"
        data-anchor="discard"
        className={cx(
          'relative grid h-[5.6em] w-[4em] place-items-center rounded-[0.55em] transition-shadow',
          drop === 'ok' && 'shadow-[0_0_0_0.2em_#34d399,0_0_1.6em_rgba(52,211,153,0.6)]',
          drop === 'near' && 'shadow-[0_0_0_0.14em_rgba(52,211,153,0.6)]',
          drop === 'bad' && 'shadow-[0_0_0_0.2em_#fb7185]',
        )}
      >
        {count === 0 && top === null && (
          <span className="absolute inset-0 grid place-items-center rounded-[0.45em] border-[0.12em] border-dashed border-white/25 text-[0.7em] text-emerald-100/50">
            {t('karta.discard_empty')}
          </span>
        )}
        {under.slice(0, 3).reverse().map((card) => {
          const nudge = nudgeOf(card);
          return (
            <span
              key={`u${card}`}
              className="absolute inset-0"
              style={{ transform: `translate(${nudge.x * 4}em, ${nudge.y * 4}em) rotate(${tiltOf(card, 12)}deg)` }}
              aria-hidden="true"
            >
              <PlayingCard card={card} rules={rules} className="brightness-[0.82]" />
            </span>
          );
        })}
        {top !== null && (
          <span
            key={top}
            data-card={top}
            data-rot={tiltOf(top, 5)}
            className={cx('absolute inset-0', lifting && 'opacity-30')}
            style={{ transform: `rotate(${tiltOf(top, 5)}deg)`, touchAction: active ? 'none' : undefined }}
            onPointerDown={active ? onPress : undefined}
          >
            <PlayingCard
              card={top}
              rules={rules}
              onClick={active ? onTake : undefined}
              disabled={!active}
              mark={active ? 'target' : null}
              label={`${t('karta.discard')}: ${cardName(t, top)}`}
              className={cx(active && 'animate-pulse-soft')}
            />
          </span>
        )}
      </div>
      <span className="rounded-full bg-black/30 px-2 py-0.5 text-[0.62em] font-bold tracking-wide text-emerald-50/80 uppercase tabular-nums">{count}</span>
    </div>
  );
};

/** The discard pile under its top card, from the table log (most recent first). */
export function discardHistory(view: KartaView): Card[] {
  const pile: Card[] = [];
  for (const entry of view.log) {
    if (entry.kind === 'deal') pile.length = 0;
    else if (entry.kind === 'discard' || entry.kind === 'return') pile.push(entry.card);
    else if (entry.kind === 'draw' && entry.source === 'discard') pile.pop();
    else if (entry.kind === 'reshuffle') pile.splice(0, Math.max(0, pile.length - 1));
  }
  if (pile[pile.length - 1] !== view.discardTop) return [];
  return pile.slice(0, -1).reverse();
}

export type MeldTarget = 'layoff' | 'swap';

/** A meld on the table. Its cards overlap, showing the corner of each. */
export const MeldView: React.FC<{
  meld: TableMeld;
  rules: KartaRules;
  /** Cards this meld gains in the turn being built. */
  added?: Set<Card>;
  fresh: boolean;
  review: boolean;
  target: MeldTarget | null;
  /** A dragged card is over this meld. */
  hover: boolean;
  onTap: () => void;
}> = ({ meld, rules, added, fresh, review, target, hover, onTap }) => {
  const { t } = useV2Text();
  const cards = meld.cards.map((card, i) => {
    const standsFor = isWild(card, rules) && meld.kind !== 'loose' ? wildStandsFor(meld, i) : '';
    const label = cardName(t, card) + (standsFor ? ` (${standsFor})` : '');
    return (
      <span key={card} data-card={card} className={cx('relative inline-block', i > 0 && '-ml-[2.55em]')}>
        <PlayingCard card={card} rules={rules} compact={i < meld.cards.length - 1} mark={added?.has(card) ? 'new' : null} label={label} />
      </span>
    );
  });
  const classes = cx(
    'relative inline-flex rounded-[0.6em] p-[0.28em] transition',
    target && !hover && 'bg-emerald-300/10 ring-2 ring-emerald-300/80 animate-pulse-soft',
    target && hover && 'scale-105 bg-emerald-300/25 ring-[3px] ring-emerald-200 shadow-[0_0_1.4em_rgba(52,211,153,0.5)]',
    !target && fresh && 'bg-amber-300/10 ring-1 ring-amber-300/50',
    !target && review && 'ring-2 ring-dashed ring-amber-300/70',
    meld.kind === 'loose' && 'bg-rose-500/10 ring-1 ring-rose-400/50',
  );
  const zone = { 'data-zone': `meld-${meld.id}`, 'data-drop': `meld:${meld.id}` };
  if (target) {
    return (
      <button type="button" {...zone} className={cx(classes, 'cursor-pointer')} onClick={onTap} aria-label={t(target === 'swap' ? 'karta.act.swap' : 'karta.act.layoff')}>
        {cards}
      </button>
    );
  }
  return (
    <div {...zone} className={classes} title={review ? t('karta.melds.review') : undefined}>
      {cards}
    </div>
  );
};

/** A meld put down this turn but not played yet (it is played with the discard). */
export const StagedMeld: React.FC<{
  index: number;
  shape: MeldShape | null;
  cards: Card[];
  rules: KartaRules;
  showPoints: boolean;
  fits: boolean;
  hover: boolean;
  onTap: () => void;
  onRemove: () => void;
}> = ({ index, shape, cards, rules, showPoints, fits, hover, onTap, onRemove }) => {
  const { t } = useV2Text();
  const laid = shape?.cards ?? cards;
  const content = laid.map((card, i) => (
    <span key={card} data-card={card} className={cx('relative inline-block', i > 0 && '-ml-[2.55em]')}>
      <PlayingCard card={card} rules={rules} compact={i < laid.length - 1} label={cardName(t, card)} />
    </span>
  ));
  return (
    <div
      data-zone={`staged-${index}`}
      data-drop={`staged:${index}`}
      className={cx(
        'relative inline-flex flex-col items-center gap-[0.25em] rounded-[0.7em] border-[0.12em] border-dashed p-[0.3em] pb-[0.2em] transition',
        shape ? 'border-amber-300/70 bg-amber-300/[0.08]' : 'border-rose-400/70 bg-rose-500/10',
        fits && 'animate-pulse-soft border-emerald-300 bg-emerald-300/10',
        hover && 'scale-105 border-emerald-200 bg-emerald-300/20',
      )}
    >
      {fits ? (
        <button type="button" onClick={onTap} className="inline-flex" aria-label={t('karta.act.layoff')}>
          {content}
        </button>
      ) : (
        <span className="inline-flex">{content}</span>
      )}
      <span className={cx('text-[0.72em] font-bold whitespace-nowrap tabular-nums', shape ? 'text-amber-100' : 'text-rose-200')}>
        {shape ? (showPoints ? t('karta.points', { points: shape.points }) : t(`karta.group.${shape.kind}`)) : t('karta.group.bad')}
      </span>
      <button
        type="button"
        onClick={onRemove}
        className="absolute -top-[0.7em] -right-[0.7em] grid size-[1.6em] place-items-center rounded-full bg-gray-900 text-[0.85em] font-bold text-gray-200 shadow ring-1 ring-white/25 hover:bg-rose-600 hover:text-white"
        aria-label={t('karta.act.take_back')}
        title={t('karta.act.take_back')}
      >
        ×
      </button>
    </div>
  );
};

/** The melds one player has in front of them. */
export const MeldZone: React.FC<{
  label: React.ReactNode;
  tone: SeatTone;
  children: React.ReactNode;
  /** My own zone: where new melds are dropped. */
  dropZone?: boolean;
  drop?: 'ok' | 'bad' | 'near' | null;
  empty?: React.ReactNode;
  className?: string;
}> = ({ label, tone, children, dropZone, drop, empty, className }) => (
  <section
    data-drop={dropZone ? 'new-meld' : undefined}
    className={cx(
      'relative min-w-0 rounded-[1.1rem] p-2 ring-1 transition-[box-shadow,background-color]',
      tone.soft,
      tone.line,
      drop === 'ok' && 'bg-emerald-300/15 shadow-[0_0_0_2px_#6ee7b7,0_0_1.6rem_rgba(52,211,153,0.35)]',
      drop === 'near' && 'shadow-[0_0_0_2px_rgba(110,231,183,0.5)]',
      drop === 'bad' && 'shadow-[0_0_0_2px_#fb7185]',
      className,
    )}
  >
    <p className={cx('mb-1.5 flex items-center gap-1.5 px-0.5 text-[10px] font-bold tracking-wide uppercase sm:text-[11px]', tone.text)}>
      <span className={cx('size-1.5 rounded-full', tone.dot)} aria-hidden="true" />
      {label}
    </p>
    <div className="flex flex-wrap items-end gap-x-2.5 gap-y-2.5 text-[8.5px] min-[420px]:text-[9.5px] sm:text-[11px]">{children}</div>
    {empty}
  </section>
);
