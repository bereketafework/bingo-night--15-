// My hand, held the way people hold cards: a gentle arc, the cards overlapping
// so each corner shows, and small gaps between the groups the player keeps. Under
// each group that makes a meld a tag says what it is; during my turn the tag lays
// the group down. Cards can be tapped (select) or dragged (rearrange, or onto the
// table). Sizes are in em: the rack picks the font size that fits the width.
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { Card } from '../../../../shared/karta/cards';
import type { KartaRules } from '../../../../shared/karta/rules';
import { cx } from '../../../../../components/ui';
import { useV2Text } from '../../../i18n';
import { PlayingCard, cardName } from '../cards';
import type { GroupTag } from './arrange';

export interface HandLayout {
  font: number;
  step: number;
  gap: number;
}

/** The biggest cards that fit: overlap and gaps shrink first, then the cards. */
export function fitHand(width: number, cards: number, groups: number, maxFont: number): HandLayout {
  if (cards === 0 || width <= 0) return { font: maxFont, step: 2.4, gap: 1 };
  const inner = Math.max(0, cards - groups);
  const widthEm = (font: number) => width / font;
  const stepFor = (font: number, gap: number) => (inner > 0 ? (widthEm(font) - groups * 4 - (groups - 1) * gap) / inner : 0);
  let gap = 1.1;
  let step = Math.min(2.7, stepFor(maxFont, gap));
  if (inner === 0 || step >= 1.5) {
    if (inner === 0 && groups * 4 + (groups - 1) * gap > widthEm(maxFont)) {
      gap = 0.5;
      const font = Math.max(8, width / (groups * 4 + (groups - 1) * gap));
      return { font: Math.min(maxFont, font), step: 0, gap };
    }
    return { font: maxFont, step: Math.max(step, 0), gap };
  }
  gap = 0.6;
  const font = Math.min(maxFont, Math.max(8.5, width / (groups * 4 + inner * 1.5 + (groups - 1) * gap)));
  step = Math.min(2.7, Math.max(1.15, stepFor(font, gap)));
  return { font, step, gap };
}

export interface HandCardState {
  card: Card;
  /** Where dragged cards will land (drawn faint). */
  ghost?: boolean;
}

const HandRack: React.FC<{
  groups: HandCardState[][];
  tags: GroupTag[];
  rules: KartaRules;
  selected: Card[];
  newCard: Card | null;
  must: Card[];
  /** Points on the tags (Konker, where opening needs 41). */
  showPoints: boolean;
  /** Tags lay groups down (my turn to play). */
  canLay: boolean;
  /** Cards being dealt to me, face down (null: not dealing). */
  dealing: number | null;
  /** The hand has just been picked up: turn the cards over one by one. */
  reveal: boolean;
  /** A card from the stock or the discard is being dragged over the hand. */
  drawHover: 'ok' | 'near' | null;
  maxFont: number;
  onToggle?: (card: Card) => void;
  onPress?: (card: Card, event: React.PointerEvent<HTMLElement>) => void;
  onLay: (group: number) => void;
}> = ({ groups, tags, rules, selected, newCard, must, showPoints, canLay, dealing, reveal, drawHover, maxFont, onToggle, onPress, onLay }) => {
  const { t } = useV2Text();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const count = groups.reduce((n, g) => n + g.length, 0);
  // Room is kept for the tilted cards at both ends.
  const fit = fitHand(width - 8 - maxFont * 1.6, dealing ?? count, dealing !== null ? 1 : Math.max(1, groups.length), maxFont);
  const { font, step, gap } = fit;

  // The arc: where each card's centre sits across the hand, from -1 (left) to 1.
  const total = groups.reduce((w, g, i) => w + 4 + (g.length - 1) * step + (i > 0 ? gap : 0), 0);
  const maxTilt = Math.min(9, count * 0.75);
  let cursor = 0;
  const arc = groups.map((group, g) => {
    if (g > 0) cursor += gap;
    const row = group.map((_, i) => {
      const centre = cursor + i * step + 2;
      const p = total > 4 ? (centre - total / 2) / (total / 2) : 0;
      return { rot: +(p * maxTilt).toFixed(2), lift: +(p * p * 0.75).toFixed(3) };
    });
    cursor += 4 + (group.length - 1) * step;
    return row;
  });

  let order = 0;
  return (
    <div
      ref={box}
      data-zone="hand"
      className={cx(
        'relative flex min-h-[8.6em] items-end justify-center rounded-2xl px-1 pt-[1.4em] pb-[2.3em] transition-[background-color,box-shadow]',
        drawHover === 'ok' && 'bg-emerald-300/10 shadow-[inset_0_0_0_2px_rgba(110,231,183,0.8)]',
        drawHover === 'near' && 'bg-emerald-300/[0.04] shadow-[inset_0_0_0_2px_rgba(110,231,183,0.3)]',
      )}
      style={{ fontSize: font }}
    >
      {/* Cards dealt to me fly here. */}
      <span data-anchor="hand" className="pointer-events-none invisible absolute bottom-[2em] left-1/2 h-[5.6em] w-[4em] -translate-x-1/2" aria-hidden="true" />
      {dealing !== null ? (
        <div className="flex items-end" aria-label={t('karta.dealing')} role="status">
          {Array.from({ length: dealing }, (_, i) => (
            <span key={i} className="inline-block" style={{ marginLeft: i === 0 ? 0 : `${Math.min(step, 1.6) - 4}em`, transform: `rotate(${(i - (dealing - 1) / 2) * 1.2}deg)` }}>
              <PlayingCard card={null} />
            </span>
          ))}
        </div>
      ) : (
        groups.map((group, g) => {
          const tag = tags[g];
          const lay = canLay && tag && !group.some((c) => c.ghost);
          return (
            <div key={`g${g}`} data-group={g} className="relative flex items-end" style={{ marginLeft: g === 0 ? 0 : `${gap}em` }}>
              {group.map(({ card, ghost }, i) => {
                const { rot, lift } = arc[g][i];
                const isNew = card === newCard;
                const delay = order++ * 35;
                return (
                  <span
                    key={card}
                    data-card={ghost ? undefined : card}
                    data-ghost={ghost ? '1' : undefined}
                    data-rot={rot}
                    className={cx('relative inline-block', ghost && 'opacity-35')}
                    style={{
                      marginLeft: i === 0 ? 0 : `${step - 4}em`,
                      transform: `translateY(${lift}em) rotate(${rot}deg)`,
                      transformOrigin: '50% 100%',
                      touchAction: onPress ? 'none' : undefined,
                    }}
                    onPointerDown={onPress && !ghost ? (event) => onPress(card, event) : undefined}
                  >
                    <PlayingCard
                      card={card}
                      rules={rules}
                      selected={!ghost && selected.includes(card)}
                      dim={ghost}
                      mark={must.includes(card) ? 'must' : isNew ? 'new' : null}
                      badge={isNew && !ghost ? t('karta.card.new') : undefined}
                      onClick={onToggle && !ghost ? () => onToggle(card) : undefined}
                      label={cardName(t, card)}
                      className={cx(reveal && 'animate-card-reveal')}
                      style={reveal ? { animationDelay: `${delay}ms` } : undefined}
                    />
                  </span>
                );
              })}
              {tag &&
                (lay ? (
                  <button
                    type="button"
                    onClick={() => onLay(g)}
                    className="absolute -bottom-[2.05em] left-1/2 z-[60] flex -translate-x-1/2 items-center gap-[0.3em] rounded-full bg-emerald-400 px-[0.65em] py-[0.15em] text-[0.68em] font-extrabold whitespace-nowrap text-gray-950 shadow-lg ring-1 ring-emerald-200 transition hover:bg-emerald-300 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
                    title={t('karta.group.lay')}
                  >
                    <span aria-hidden="true">▲</span>
                    {t(`karta.group.${tag.kind}`, { points: tag.points })}
                    {showPoints && <span className="tabular-nums">· {tag.points}</span>}
                  </button>
                ) : (
                  <span className="pointer-events-none absolute -bottom-[2.05em] left-1/2 z-[60] -translate-x-1/2 rounded-full bg-gray-950/90 px-[0.6em] py-[0.12em] text-[0.64em] font-bold whitespace-nowrap text-emerald-200 ring-1 ring-emerald-300/30">
                    {t(`karta.group.${tag.kind}`, { points: tag.points })}
                    {showPoints && <span className="tabular-nums"> · {tag.points}</span>}
                  </span>
                ))}
            </div>
          );
        })
      )}
    </div>
  );
};

export default HandRack;
