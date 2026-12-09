// Cards moving across the table. Every face-up card on the table is rendered with
// `data-card` inside a `data-zone` (my hand, a staged meld, a meld, the discard
// pile). After each change the table compares where every card is now with where
// it was: a card that moved inside its zone slides there (FLIP), a card that
// changed zone flies there in a layer above the page, and a card that appeared or
// left flies from or to the player who played or took it. Seats, the stock and my
// hand carry `data-anchor` so cards can fly to them.
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Card } from '../../../../shared/karta/cards';
import type { KartaLogEntry, KartaRules, KartaView } from '../../../../shared/karta/rules';
import { PlayingCard } from '../cards';

/** A card's centre on screen, its width in px and its tilt in degrees. */
export interface Point {
  x: number;
  y: number;
  w: number;
  rot?: number;
}

export interface FlightSpec {
  /** null: face down all the way. */
  card: Card | null;
  from: Point;
  to: Point;
  delay?: number;
  duration?: number;
  /** Turn the card face up on the way (it starts face down). */
  flip?: boolean;
  /** Turn the card face down on the way (it ends face down). */
  hide?: boolean;
  rules?: KartaRules;
  onDone?: () => void;
}

interface Flight extends FlightSpec {
  id: number;
}

interface MotionApi {
  fly: (spec: FlightSpec) => void;
  /** Animations are off (the system asks for reduced motion). */
  still: boolean;
}

const MotionContext = createContext<MotionApi>({ fly: (spec) => spec.onDone?.(), still: true });
export const useMotion = () => useContext(MotionContext);

export function usePrefersStill(): boolean {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [still, setStill] = useState(() => !!query?.matches);
  useEffect(() => {
    if (!query) return;
    const update = () => setStill(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, [query]);
  return still;
}

/** Hosts the cards in flight above everything else. */
export const MotionLayer: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const still = usePrefersStill();
  const [flights, setFlights] = useState<Flight[]>([]);
  const nextId = useRef(1);
  const fly = useCallback(
    (spec: FlightSpec) => {
      if (still || typeof document === 'undefined') {
        spec.onDone?.();
        return;
      }
      const id = nextId.current++;
      const from = { ...spec.from, w: spec.from.w > 0 ? spec.from.w : spec.to.w || 40 };
      const to = { ...spec.to, w: spec.to.w > 0 ? spec.to.w : from.w };
      setFlights((list) => [...list, { ...spec, from, to, id }]);
    },
    [still],
  );
  const land = useCallback((id: number) => setFlights((list) => list.filter((f) => f.id !== id)), []);
  const api = useMemo(() => ({ fly, still }), [fly, still]);
  return (
    <MotionContext.Provider value={api}>
      {children}
      {flights.length > 0 &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden="true">
            {flights.map((flight) => (
              <FlyingCard key={flight.id} flight={flight} onLand={land} />
            ))}
          </div>,
          document.body,
        )}
    </MotionContext.Provider>
  );
};

const FlyingCard: React.FC<{ flight: Flight; onLand: (id: number) => void }> = ({ flight, onLand }) => {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    const el = outer.current;
    const turn = inner.current;
    if (!el || !turn) return;
    const { from, to } = flight;
    const duration = flight.duration ?? 420;
    const delay = flight.delay ?? 0;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const scale = to.w / from.w;
    const lift = Math.min(70, Math.hypot(dx, dy) * 0.16);
    const r0 = from.rot ?? 0;
    const r1 = to.rot ?? 0;
    const midScale = ((1 + scale) / 2) * 1.08;
    const move = el.animate(
      [
        { opacity: 1, transform: `translate(0px, 0px) rotate(${r0}deg) scale(1)` },
        { opacity: 1, transform: `translate(${dx / 2}px, ${dy / 2 - lift}px) rotate(${(r0 + r1) / 2 + (dx > 0 ? 6 : -6)}deg) scale(${midScale})`, offset: 0.5 },
        { opacity: 1, transform: `translate(${dx}px, ${dy}px) rotate(${r1}deg) scale(${scale})` },
      ],
      { duration, delay, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)', fill: 'forwards' },
    );
    const turning =
      flight.flip || flight.hide
        ? turn.animate([{ transform: `rotateY(${flight.flip ? 180 : 0}deg)` }, { transform: `rotateY(${flight.flip ? 0 : 180}deg)` }], {
            duration: duration * 0.8,
            delay: delay + duration * 0.1,
            easing: 'ease-in-out',
            fill: 'both',
          })
        : null;
    move.onfinish = () => {
      if (done.current) return;
      done.current = true;
      flight.onDone?.();
      onLand(flight.id);
    };
    // StrictMode runs this twice (mount, cleanup, mount): the cleanup only stops
    // the animation, so the second run starts it again from the beginning.
    return () => {
      move.onfinish = null;
      move.cancel();
      turning?.cancel();
    };
    // A flight runs once, from where it was asked to start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { from } = flight;
  const showFace = flight.card !== null;
  return (
    <div
      ref={outer}
      className="absolute top-0 left-0 opacity-0 [perspective:40em]"
      style={{ left: from.x - from.w / 2, top: from.y - from.w * 0.7, fontSize: from.w / 4, willChange: 'transform' }}
    >
      <div ref={inner} className="relative [transform-style:preserve-3d]" style={{ transform: flight.flip ? 'rotateY(180deg)' : undefined }}>
        <div className="[backface-visibility:hidden]">
          {showFace ? <PlayingCard card={flight.card} rules={flight.rules} className="shadow-[0_0.6em_1.4em_rgba(0,0,0,0.55)]" /> : <PlayingCard card={null} />}
        </div>
        <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]">
          <PlayingCard card={null} className="shadow-[0_0.6em_1.4em_rgba(0,0,0,0.55)]" />
        </div>
      </div>
    </div>
  );
};

// --- Where things are ---

interface Spot {
  el: HTMLElement;
  zone: string;
  /** On screen, for flights. */
  rect: DOMRect;
  /** In its zone, ignoring transforms, for slides. */
  pos: { x: number; y: number };
  rot: number;
}

function zoneOf(el: HTMLElement): HTMLElement | null {
  return el.parentElement?.closest<HTMLElement>('[data-zone]') ?? null;
}

/** Position inside the zone, from offsets (transforms and running animations do not count). */
function layoutPos(el: HTMLElement, zone: HTMLElement | null): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== zone) {
    x += node.offsetLeft;
    y += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null;
    if (!parent || (zone && !zone.contains(parent) && parent !== zone)) break;
    node = parent;
  }
  return { x, y };
}

function snapshot(root: HTMLElement): Map<Card, Spot> {
  const spots = new Map<Card, Spot>();
  root.querySelectorAll<HTMLElement>('[data-card]').forEach((el) => {
    const card = Number(el.dataset.card);
    if (!Number.isFinite(card)) return;
    const zone = zoneOf(el);
    spots.set(card, {
      el,
      zone: zone?.dataset.zone ?? '',
      rect: el.getBoundingClientRect(),
      pos: layoutPos(el, zone),
      rot: Number(el.dataset.rot ?? 0) || 0,
    });
  });
  return spots;
}

export function pointOf(el: Element | null | undefined, width?: number): Point | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const w = width ?? (Number((el as HTMLElement).dataset?.w) || (el as HTMLElement).offsetWidth || rect.width);
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w, rot: Number((el as HTMLElement).dataset?.rot ?? 0) || 0 };
}

const spotPoint = (spot: Spot): Point => ({
  x: spot.rect.left + spot.rect.width / 2,
  y: spot.rect.top + spot.rect.height / 2,
  w: spot.el.offsetWidth || spot.rect.width,
  rot: spot.rot,
});

export const rectPoint = (rect: DOMRect, rot = 0): Point => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w: rect.width, rot });

export function anchorPoint(root: HTMLElement | null, name: string): Point | null {
  return pointOf(root?.querySelector(`[data-anchor="${name}"]`));
}

/** Slides an element from where it was laid out to where it is now, on top of anything else moving it. */
function slide(el: HTMLElement, from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  try {
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }], {
      duration: 280,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      composite: 'add',
    });
  } catch {
    // Browsers without additive animations just place the card.
  }
}

export interface CardMotionOptions {
  root: React.RefObject<HTMLElement | null>;
  view: KartaView;
  mySeat: number | null;
  /** Off while the cards are being dealt. */
  enabled: boolean;
  /** Where cards were let go of in a drag, by card (and 'draw' for a card drawn by dragging). */
  drops: React.MutableRefObject<Drops>;
}

/** A drop is used by the first change that moves its card, or forgotten after a few seconds (a refused move). */
export type Drops = Map<Card | 'draw', { rect: DOMRect; at: number }>;
const DROP_TTL = 5000;

const PLAY_KINDS = new Set(['open', 'meld', 'layoff', 'swap']);

/** Watches the table and moves every card that changed place. */
export function useCardMotion({ root, view, mySeat, enabled, drops }: CardMotionOptions) {
  const { fly, still } = useMotion();
  const spots = useRef<Map<Card, Spot> | null>(null);
  const lastSeq = useRef<number | null>(null);

  // Scrolling moves everything on screen: keep the last known places current.
  useEffect(() => {
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (root.current) spots.current = snapshot(root.current);
      });
    };
    window.addEventListener('scroll', refresh, { passive: true, capture: true });
    window.addEventListener('resize', refresh);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', refresh, { capture: true } as EventListenerOptions);
      window.removeEventListener('resize', refresh);
    };
  }, [root]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const prev = spots.current;
    const now = snapshot(el);
    spots.current = now;
    const seqBefore = lastSeq.current;
    lastSeq.current = view.seq;
    const fresh: KartaLogEntry[] = seqBefore !== null && view.seq !== seqBefore ? view.log.filter((e) => e.seq > seqBefore) : [];
    const dropped = drops.current;
    const time = Date.now();
    for (const [key, drop] of dropped) if (time - drop.at > DROP_TTL) dropped.delete(key);
    if (!prev || !enabled || still) return;
    /** The drop for a card that has just moved (and forget it). */
    const takeDrop = (key: Card | 'draw'): DOMRect | null => {
      const drop = dropped.get(key);
      if (!drop) return null;
      dropped.delete(key);
      return drop.rect;
    };

    const seat = (n: number) => anchorPoint(el, `seat-${n}`);
    const stock = anchorPoint(el, 'stock');
    const myStockDraw = fresh.some((e) => ((e.kind === 'draw' && e.source === 'stock') || e.kind === 'penalty') && e.seat === mySeat);
    const discardedBy = new Map<Card, number>();
    for (const e of fresh) if (e.kind === 'discard' || e.kind === 'return') discardedBy.set(e.card, e.seat);
    const player = [...fresh].reverse().find((e) => PLAY_KINDS.has(e.kind)) as (KartaLogEntry & { seat: number }) | undefined;
    const caught = fresh.find((e) => e.kind === 'callout' && e.caught) as Extract<KartaLogEntry, { kind: 'callout' }> | undefined;
    const tookDiscard = fresh.find((e) => e.kind === 'draw' && e.source === 'discard' && e.seat !== mySeat) as
      | Extract<KartaLogEntry, { kind: 'draw' }>
      | undefined;
    const played = [...now.values()].filter((s) => s.zone.startsWith('meld') && !prev.has(Number(s.el.dataset.card))).length;
    const discardDelay = player && player.seat !== mySeat ? 220 + played * 70 : 0;
    let meldIndex = 0;

    const send = (card: Card, from: Point, spot: Spot, opts: { flip?: boolean; delay?: number } = {}) => {
      const target = spot.el;
      const delay = opts.delay ?? 0;
      target.style.visibility = 'hidden';
      let shown = false;
      const show = () => {
        if (shown) return;
        shown = true;
        target.style.visibility = '';
      };
      // However the flight ends, the card comes back.
      window.setTimeout(show, delay + 1400);
      fly({ card, from, to: spotPoint(spot), flip: opts.flip, delay, duration: 440, rules: view.rules, onDone: show });
    };

    for (const [card, spot] of now) {
      const before = prev.get(card);
      const moved = !before || before.zone !== spot.zone || Math.abs(before.pos.x - spot.pos.x) > 1 || Math.abs(before.pos.y - spot.pos.y) > 1;
      const dropAt = moved ? takeDrop(card) : null;
      if (dropAt) {
        send(card, rectPoint(dropAt), spot);
      } else if (before) {
        if (before.zone === spot.zone) slide(spot.el, before.pos, spot.pos);
        else send(card, spotPoint(before), spot, { delay: spot.zone === 'discard' ? discardDelay : 0 });
      } else if (spot.zone === 'hand' && myStockDraw && stock) {
        const draggedTo = takeDrop('draw');
        send(card, draggedTo ? rectPoint(draggedTo) : stock, spot, { flip: !draggedTo });
      } else if (spot.zone === 'discard' && discardedBy.has(card) && discardedBy.get(card) !== mySeat) {
        const from = seat(discardedBy.get(card)!);
        if (from) send(card, from, spot, { flip: true, delay: discardDelay });
      } else if (spot.zone.startsWith('meld') && player && player.seat !== mySeat) {
        const from = seat(player.seat);
        if (from) send(card, from, spot, { flip: true, delay: 80 + meldIndex++ * 70 });
      }
    }

    // Cards that left the table went into someone's hand.
    for (const [card, spot] of prev) {
      if (now.has(card)) continue;
      let to: Point | null = null;
      if (spot.zone === 'discard' && tookDiscard) to = seat(tookDiscard.seat);
      else if (spot.zone.startsWith('meld') && caught && caught.target !== mySeat) to = seat(caught.target);
      if (to) fly({ card, from: spotPoint(spot), to, duration: 460, rules: view.rules });
    }

    // Draws from the stock by the others, face down.
    for (const e of fresh) {
      if (!stock) break;
      if ((e.kind === 'draw' && e.source === 'stock') || e.kind === 'penalty') {
        if (e.seat === mySeat) continue;
        const to = seat(e.seat);
        if (to) fly({ card: null, from: stock, to, duration: 420 });
      }
    }
    if (fresh.some((e) => e.kind === 'reshuffle')) {
      const from = anchorPoint(el, 'discard');
      if (from && stock) for (let i = 0; i < 4; i++) fly({ card: null, from, to: stock, delay: i * 70, duration: 380 });
    }
  });
}
