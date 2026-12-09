// The other players around the table: each holds a fan of face-down cards above
// their name, a ring around the picture counts down their turn, and a speech
// bubble says what they just did. My own seat sits on the rack with my hand.
import React from 'react';
import { type Card, cardLabel } from '../../../../shared/karta/cards';
import type { KartaLogEntry, KartaRules, KartaView } from '../../../../shared/karta/rules';
import { cx } from '../../../../../components/ui';
import { useV2Text } from '../../../i18n';
import { useCountdown, useV2 } from '../../../realtime';
import { CpuIcon } from '../../dama/parts';
import { PlayingCard } from '../cards';

type T = (key: string, vars?: Record<string, string | number>) => string;

export interface SeatInfo {
  name: string;
  /** Online games: whether the player is connected. */
  online?: boolean;
  /** A computer player. */
  bot?: boolean;
}

/** One colour per player, used for their seat and the melds in front of them. */
export const SEAT_TONES = [
  { ring: 'ring-amber-300', text: 'text-amber-200', dot: 'bg-amber-300', soft: 'bg-amber-300/[0.07]', line: 'ring-amber-300/30', stroke: '#fcd34d' },
  { ring: 'ring-sky-300', text: 'text-sky-200', dot: 'bg-sky-300', soft: 'bg-sky-300/[0.07]', line: 'ring-sky-300/30', stroke: '#7dd3fc' },
  { ring: 'ring-violet-300', text: 'text-violet-200', dot: 'bg-violet-300', soft: 'bg-violet-300/[0.07]', line: 'ring-violet-300/30', stroke: '#c4b5fd' },
  { ring: 'ring-rose-300', text: 'text-rose-200', dot: 'bg-rose-300', soft: 'bg-rose-300/[0.07]', line: 'ring-rose-300/30', stroke: '#fda4af' },
  { ring: 'ring-teal-300', text: 'text-teal-200', dot: 'bg-teal-300', soft: 'bg-teal-300/[0.07]', line: 'ring-teal-300/30', stroke: '#5eead4' },
] as const;
export type SeatTone = (typeof SEAT_TONES)[number];

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? '')
    .join('') || '?';

/** What a player just did, in a few words. */
export interface Bubble {
  key: number;
  text: string;
  card?: Card;
  tone?: 'good' | 'bad';
  /** A quick reaction sent by the player (an emoji is shown big). */
  reaction?: 'emoji' | 'phrase';
}

// When one update holds several things a player did, the bubble shows the most telling.
const BUBBLE_ORDER: KartaLogEntry['kind'][] = ['out', 'callout', 'open', 'meld', 'layoff', 'swap', 'discard', 'draw', 'return', 'timeout', 'left'];

export function bubbleFor(t: T, entry: KartaLogEntry): Omit<Bubble, 'key'> | null {
  switch (entry.kind) {
    case 'draw':
      return entry.source === 'discard' && entry.card !== undefined
        ? { text: t('karta.bubble.draw_discard', { card: cardLabel(entry.card) }), card: entry.card }
        : { text: t('karta.bubble.draw_stock') };
    case 'return':
      return { text: t('karta.bubble.return', { card: cardLabel(entry.card) }), card: entry.card };
    case 'open':
      return { text: t('karta.bubble.open', { points: entry.points }), tone: 'good' };
    case 'meld':
      return { text: entry.count === 1 ? t('karta.bubble.meld') : t('karta.bubble.melds', { count: entry.count }), tone: 'good' };
    case 'layoff':
      return { text: t('karta.bubble.layoff', { count: entry.count }) };
    case 'swap':
      return { text: t('karta.bubble.swap') };
    case 'discard':
      return { text: t('karta.bubble.discard', { card: cardLabel(entry.card) }), card: entry.card };
    case 'out':
      return { text: t(entry.clean ? 'karta.bubble.out_clean' : 'karta.bubble.out'), tone: 'good' };
    case 'callout':
      return { text: t(entry.caught ? 'karta.bubble.caught' : 'karta.bubble.callout'), tone: entry.caught ? 'good' : 'bad' };
    case 'timeout':
      return { text: t('karta.bubble.timeout'), tone: 'bad' };
    case 'left':
      return { text: t('karta.bubble.left'), tone: 'bad' };
    default:
      return null;
  }
}

/** The one bubble per seat for a batch of new log entries. */
export function bubblesFor(t: T, entries: KartaLogEntry[]): Map<number, Omit<Bubble, 'key'>> {
  const best = new Map<number, { rank: number; entry: KartaLogEntry }>();
  for (const entry of entries) {
    const seat = (entry as { seat?: number }).seat;
    if (seat === undefined) continue;
    const rank = BUBBLE_ORDER.indexOf(entry.kind);
    if (rank < 0) continue;
    const current = best.get(seat);
    if (!current || rank <= current.rank) best.set(seat, { rank, entry });
  }
  const out = new Map<number, Omit<Bubble, 'key'>>();
  for (const [seat, { entry }] of best) {
    const bubble = bubbleFor(t, entry);
    if (bubble) out.set(seat, bubble);
  }
  return out;
}

/**
 * A hand held up: cards fanned from the bottom, face down (or face up, `cards`, when
 * the round is over and everyone shows what they kept). Sized by font-size (1em = a quarter card).
 */
export const HeldFan: React.FC<{ count: number; cards?: Card[]; rules?: KartaRules; anchor?: string; className?: string; max?: number }> = ({
  count,
  cards,
  rules,
  anchor,
  className,
  max = 14,
}) => {
  const shown = Math.min(cards ? cards.length : count, max);
  const spread = shown > 1 ? Math.min(7, 64 / (shown - 1)) : 0;
  const step = shown > 1 ? Math.min(1.25, 7.5 / (shown - 1)) : 0;
  return (
    <span
      className={cx('relative inline-flex h-[6.4em] items-end justify-center', className)}
      style={{ width: `${4 + step * Math.max(0, shown - 1) + 1.2}em` }}
      aria-hidden="true"
    >
      {/* Cards fly to and from the middle of the fan, at the size of one card. */}
      <span data-anchor={anchor} className="pointer-events-none invisible absolute bottom-0 left-1/2 h-[5.6em] w-[4em] -translate-x-1/2" />
      {Array.from({ length: shown }, (_, i) => {
        const angle = (i - (shown - 1) / 2) * spread;
        return (
          <span
            key={i}
            className="absolute bottom-0 left-1/2"
            style={{
              transform: `translateX(${(i - (shown - 1) / 2) * step - 2}em) rotate(${angle}deg)`,
              transformOrigin: '50% 115%',
              zIndex: i,
            }}
          >
            {cards ? (
              <PlayingCard
                card={cards[i]}
                rules={rules}
                compact={i < shown - 1}
                className="animate-card-reveal"
                style={{ animationDelay: `${i * 60}ms` }}
              />
            ) : (
              <PlayingCard card={null} />
            )}
          </span>
        );
      })}
    </span>
  );
};

/** What a player kept when the round ended: their cards face up, and the points they cost. */
export interface Showdown {
  cards: Card[];
  penalty: number | null;
  winner: boolean;
}

/** A ring around the picture that empties as the turn runs out. */
const TimerRing: React.FC<{ deadline: string; turnSeconds: number; stroke: string }> = ({ deadline, turnSeconds, stroke }) => {
  const { clockOffset } = useV2();
  const left = useCountdown(deadline, clockOffset, 250);
  const fraction = Math.max(0, Math.min(1, left / (turnSeconds * 1000)));
  const radius = 23;
  const length = 2 * Math.PI * radius;
  const low = left < 10_000;
  return (
    <svg viewBox="0 0 50 50" className="pointer-events-none absolute -inset-[5px] -rotate-90" role="timer" aria-label={`${Math.ceil(left / 1000)}s`}>
      <circle cx="25" cy="25" r={radius} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
      <circle
        cx="25"
        cy="25"
        r={radius}
        fill="none"
        stroke={low ? '#f43f5e' : stroke}
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - fraction)}
        style={{ transition: 'stroke-dashoffset 250ms linear' }}
      />
    </svg>
  );
};

/** The picture of a player: initials (or a chip for the computer), the dealer button and the turn ring. */
export const Avatar: React.FC<{
  info: SeatInfo | undefined;
  tone: SeatTone;
  turn: boolean;
  dealer: boolean;
  deadline?: string | null;
  turnSeconds?: number;
  size?: 'sm' | 'md';
  className?: string;
}> = ({ info, tone, turn, dealer, deadline, turnSeconds, size = 'md', className }) => {
  const { t } = useV2Text();
  return (
    <span
      className={cx(
        'relative grid shrink-0 place-items-center rounded-full font-bold ring-2',
        size === 'md' ? 'size-10 text-sm' : 'size-8 text-xs',
        info?.bot ? 'bg-sky-950 text-sky-100' : 'bg-gray-800 text-white',
        turn ? tone.ring : 'ring-white/15',
        turn && 'shadow-[0_0_1.2rem_rgba(252,211,77,0.35)]',
        className,
      )}
    >
      {info?.bot ? <CpuIcon className={size === 'md' ? 'size-5' : 'size-4'} /> : initials(info?.name ?? '?')}
      {turn && deadline && turnSeconds ? <TimerRing deadline={deadline} turnSeconds={turnSeconds} stroke={tone.stroke} /> : null}
      {turn && !deadline && <span className={cx('pointer-events-none absolute -inset-[4px] animate-dama-pulse rounded-full ring-2', tone.ring)} />}
      {dealer && (
        <span
          className="absolute -right-1.5 -bottom-1 grid size-[1.15rem] place-items-center rounded-full bg-gradient-to-b from-white to-stone-200 text-[9px] font-black text-gray-900 shadow ring-1 ring-black/30"
          title={t('karta.dealer')}
        >
          D
        </span>
      )}
      {info?.online !== undefined && (
        <span
          className={cx('absolute -top-0.5 -left-0.5 size-2.5 rounded-full ring-2 ring-gray-950', info.online ? 'bg-emerald-400' : 'bg-gray-500')}
          aria-label={info.online ? t('common.online') : t('karta.away')}
        />
      )}
    </span>
  );
};

/** Another player at the table. */
export const SeatPod: React.FC<{
  view: KartaView;
  seat: number;
  info: SeatInfo | undefined;
  tone: SeatTone;
  /** Cards to show in the hand (fewer than they hold while the cards are being dealt). */
  count: number;
  deadline?: string | null;
  turnSeconds?: number;
  bubble?: Bubble;
  /** Several players: a smaller pod. */
  tight?: boolean;
  /** Moved down to follow the curve of the table. */
  drop?: number;
  /** The round is over: the hand is shown face up. */
  showdown?: Showdown;
}> = ({ view, seat, info, tone, count, deadline, turnSeconds, bubble, tight, drop = 0, showdown }) => {
  const { t } = useV2Text();
  const s = view.seats[seat];
  const live = view.phase === 'draw' || view.phase === 'play';
  const turn = live && view.turn === seat && !s.out && !s.left;
  const gone = s.out || s.left;
  return (
    <div className={cx('relative flex min-w-0 flex-1 flex-col items-center', gone && !showdown && 'opacity-50 grayscale')} style={{ transform: `translateY(${drop}rem)` }}>
      {/* The cards in their hand */}
      {showdown ? (
        <div className={cx('relative -mb-1.5', tight ? 'text-[6px] sm:text-[7.5px]' : 'text-[7px] sm:text-[8.5px]')}>
          {showdown.cards.length > 0 ? (
            <HeldFan count={showdown.cards.length} cards={showdown.cards} rules={view.rules} anchor={`seat-${seat}`} />
          ) : (
            <span className="block h-[6.4em]" />
          )}
          <span
            className={cx(
              'absolute top-0 right-0 z-20 animate-pop-in rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums shadow-lg ring-1 sm:text-[11px]',
              showdown.winner ? 'bg-amber-400 text-gray-950 ring-amber-200' : 'bg-rose-500 text-white ring-rose-300',
            )}
            style={{ animationDelay: `${showdown.cards.length * 60 + 250}ms` }}
          >
            {showdown.winner ? '🏆' : `+${showdown.penalty ?? 0}`}
          </span>
        </div>
      ) : (
        <div className={cx('relative -mb-1.5 transition-transform duration-300', turn && '-translate-y-1', tight ? 'text-[4.6px] sm:text-[5.5px]' : 'text-[5.5px] sm:text-[6.5px]')}>
          {gone ? <span className="block h-[6.4em]" /> : <HeldFan count={count} anchor={`seat-${seat}`} />}
        </div>
      )}
      <div
        className={cx(
          'relative z-10 flex max-w-full min-w-0 items-center shadow-lg ring-1 backdrop-blur transition-colors',
          turn ? 'bg-gray-950/85 ring-amber-300/60' : 'bg-gray-950/70 ring-white/10',
          // Several players on a phone: picture, name and count stacked, so each seat stays narrow.
          tight
            ? 'flex-col gap-0.5 rounded-2xl px-1.5 pt-1 pb-0.5 sm:flex-row sm:gap-2 sm:rounded-full sm:py-1 sm:pr-2 sm:pl-1'
            : 'gap-2 rounded-full py-1 pr-3 pl-1',
        )}
      >
        <Avatar info={info} tone={tone} turn={turn} dealer={view.dealer === seat && !gone} deadline={deadline} turnSeconds={turnSeconds} size={tight ? 'sm' : 'md'} />
        <span className={cx('max-w-full min-w-0 leading-tight', tight && 'text-center sm:text-left')}>
          <span className={cx('block truncate font-semibold text-white', tight ? 'max-w-[4.4rem] text-[10.5px] sm:max-w-[7rem] sm:text-xs' : 'max-w-[8rem] text-sm')}>
            {info?.name ?? '—'}
          </span>
          <span className={cx('flex items-center gap-1 whitespace-nowrap text-gray-300', tight ? 'justify-center text-[9.5px] sm:justify-start sm:text-[10px]' : 'text-[11px]')}>
            {gone ? (
              <span className="font-semibold text-rose-300">{t(s.left ? 'karta.left' : 'karta.out')}</span>
            ) : (
              <>
                <span className="tabular-nums">{t('karta.cards_count', { count })}</span>
                {s.opened && (
                  <span className="font-bold text-emerald-300" title={t(view.rules.mode === 'konker' ? 'karta.opened' : 'karta.melded')}>
                    ✓
                  </span>
                )}
                {view.rules.format === 'elimination' && <span className="tabular-nums text-gray-400">· {s.score}</span>}
              </>
            )}
          </span>
        </span>
        {turn && info?.bot && (
          <span className={cx('gap-0.5', tight ? 'hidden sm:flex' : 'flex')} aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-1 animate-dama-think rounded-full bg-amber-300" style={{ animationDelay: `${i * 0.2}s` }} />
            ))}
          </span>
        )}
      </div>
      {bubble && <SpeechBubble key={bubble.key} bubble={bubble} />}
    </div>
  );
};

/** What a player just did or said, in a bubble under their seat (or above my picture). */
export const SpeechBubble: React.FC<{ bubble: Bubble; above?: boolean; align?: 'center' | 'start'; className?: string }> = ({
  bubble,
  above,
  align = 'center',
  className,
}) => {
  const fill = bubble.reaction
    ? 'bg-amber-50 text-gray-900 ring-amber-200'
    : bubble.tone === 'good'
      ? 'bg-emerald-400 text-gray-950 ring-emerald-200'
      : bubble.tone === 'bad'
        ? 'bg-rose-500 text-white ring-rose-300'
        : 'bg-white text-gray-900 ring-black/10';
  const tail = bubble.reaction ? 'bg-amber-50' : bubble.tone === 'good' ? 'bg-emerald-400' : bubble.tone === 'bad' ? 'bg-rose-500' : 'bg-white';
  return (
    <div
      role="status"
      className={cx(
        'pointer-events-none absolute z-20 flex max-w-[11rem] animate-pop-in items-center gap-1.5 rounded-xl font-semibold whitespace-nowrap shadow-xl ring-1',
        above ? 'bottom-full mb-2' : 'top-full mt-1.5',
        bubble.reaction === 'emoji' ? 'px-2 py-0.5 text-2xl leading-tight' : 'px-2.5 py-1 text-xs',
        fill,
        className,
      )}
    >
      <span
        className={cx('absolute size-2 -translate-x-1/2 rotate-45', align === 'start' ? 'left-5' : 'left-1/2', above ? '-bottom-1' : '-top-1', tail)}
        aria-hidden="true"
      />
      <span className="relative truncate">{bubble.text}</span>
    </div>
  );
};
