// The Karta table, the same for games against the computer and online. It looks
// like a real table: the other players sit around the top of the felt holding
// their cards, the stock and the discard pile lie in the middle, every player's
// melds lie in front of them, and my hand is held at the bottom in the groups I
// keep. Cards are dealt one by one and fly wherever they go. A turn is built on the
// client (melds, cards added to melds, joker swaps) and only sent with the discard,
// so it can be taken back until then; cards can be tapped or dragged. With table
// policing, a play that breaks a rule may be sent after a warning, and the last
// play can be called out.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Card, cardLabel } from '../../../shared/karta/cards';
import { type KartaReaction, KARTA_REACTIONS } from '../../../shared/karta/table';
import { type KartaAction, type KartaFlaw, type KartaView, type RoundResult, OPEN_POINTS, analyzeMeld } from '../../../shared/karta/rules';
import { VolumeOffIcon, VolumeUpIcon } from '../../../../components/icons';
import { useToast } from '../../../../components/Toast';
import { Badge, Button, ConfirmDialog, IconButton, Panel, cx } from '../../../../components/ui';
import { usePersistentState } from '../../../../hooks';
import { useV2Text } from '../../i18n';
import { useCountdown, useV2 } from '../../realtime';
import { BookIcon } from '../dama/parts';
import { PlayingCard } from './cards';
import { LayersIcon, LogList, MegaphoneIcon, ReturnIcon, RulesSummary, SwapIcon, logText, useKartaSounds, useSoundSetting } from './parts';
import { type Stage, EMPTY_STAGE, addLayoff, isEmptyStage, layoffTargets, previewStage, swapTargets, toMove, underReview } from './staging';
import { type ArrangeMode, type Groups, type Slot, arrangeHand, describeGroup, groupCards, insertAt, reconcile, without } from './table/arrange';
import { DiscardPile, MeldView, MeldZone, SHUFFLE_MS, StagedMeld, StockPile, discardHistory } from './table/Felt';
import HandRack, { type HandCardState } from './table/HandRack';
import { type Drops, MotionLayer, anchorPoint, useCardMotion, useMotion } from './table/motion';
import { type Bubble, type SeatInfo, type Showdown, Avatar, SEAT_TONES, SeatPod, SpeechBubble, bubblesFor } from './table/Seats';
import { type Advice, adviseDraw, advisePlay } from './table/hint';
import { buzz, cardSound } from './table/sfx';

export type { SeatInfo };

type T = (key: string, vars?: Record<string, string | number>) => string;

export interface KartaTableProps {
  view: KartaView;
  /** My seat; null when watching. */
  mySeat: number | null;
  seats: SeatInfo[];
  /** Online: when the player to move runs out of time, or when the next round is dealt. */
  deadline?: string | null;
  turnSeconds?: number;
  /** An action is on its way. */
  busy?: boolean;
  onAction: (action: KartaAction) => void;
  /** Against the computer: deal the next round (online the server deals after a pause). */
  onNextRound?: () => void;
  /** The title row: name of the game, badges. */
  title: React.ReactNode;
  /** Buttons at the end of the title row (leave, ...). */
  menu?: React.ReactNode;
  /** Shown in the result card: what the game did to my coins. */
  coins?: React.ReactNode;
  /** Buttons in the result card (play again, back to the tables). */
  resultActions?: React.ReactNode;
  /** More panels for the side column (stake, players). */
  side?: React.ReactNode;
  /** Shown above the hand instead of the turn hint (for example: you left this game). */
  notice?: React.ReactNode;
  onRules: () => void;
  /** Keeps the way I arranged my hand across reloads (the table id, or "local"). */
  handKey?: string;
  /** Cards are being dealt: the computer players wait. */
  onAnimating?: (busy: boolean) => void;
  /** Practice games: a Hint button suggests the next step. */
  hints?: boolean;
  /** Quick reactions the others sent (newest last; `id` counts up). */
  reactions?: { id: number; seat: number; reaction: string }[];
  /** Sends my reaction to the table (no button without it). */
  onReact?: (reaction: KartaReaction) => void;
}

const KartaTable: React.FC<KartaTableProps> = (props) => (
  <MotionLayer>
    <TableInner {...props} />
  </MotionLayer>
);

// --- Dragging cards ---

type DropTarget =
  | { kind: 'slot'; slot: Slot }
  | { kind: 'discard'; ok: boolean }
  | { kind: 'meld'; id: number; action: 'layoff' | 'swap' | null }
  | { kind: 'staged'; index: number; ok: boolean }
  | { kind: 'new-meld'; ok: boolean }
  | { kind: 'draw'; ok: boolean };

interface DragState {
  source: 'hand' | 'stock' | 'discard';
  /** Hand: the cards moved; discard: its top card; stock: none (face down). */
  cards: Card[];
  /** Card width in px, and where in the card it was grabbed (from its centre). */
  w: number;
  dx: number;
  dy: number;
  target: DropTarget | null;
  /** Melds the cards can be added to, or whose joker the card can replace. */
  layoff: Set<number>;
  swap: Set<number>;
}

interface Press {
  source: DragState['source'];
  cards: Card[];
  x0: number;
  y0: number;
  w: number;
  dx: number;
  dy: number;
  pointerId: number;
}

const sameTarget = (a: DropTarget | null, b: DropTarget | null) => JSON.stringify(a) === JSON.stringify(b);

/** The rect a dragged card had when it was let go of. */
const ghostRect = (x: number, y: number, drag: Pick<DragState, 'w' | 'dx' | 'dy'>, index = 0) => {
  const left = x - drag.dx - drag.w / 2 + index * drag.w * 0.32;
  const top = y - drag.dy - drag.w * 0.7;
  return new DOMRect(left, top, drag.w, drag.w * 1.4);
};

/** The groups saved for this table and round (they survive a reload). */
function loadGroups(key: string | null, round: number): Groups {
  if (!key) return [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.round !== round || !Array.isArray(saved.groups)) return [];
    return saved.groups.filter((g: unknown) => Array.isArray(g) && g.every((c) => Number.isInteger(c)));
  } catch {
    return [];
  }
}

const TableInner: React.FC<KartaTableProps> = ({
  view,
  mySeat,
  seats,
  deadline,
  turnSeconds,
  busy = false,
  onAction,
  onNextRound,
  title,
  menu,
  coins,
  resultActions,
  side,
  notice,
  onRules,
  handKey,
  onAnimating,
  hints = false,
  reactions,
  onReact,
}) => {
  const { t } = useV2Text();
  const toast = useToast();
  const { fly, still } = useMotion();
  const root = useRef<HTMLDivElement>(null);
  const { rules } = view;
  const konker = rules.mode === 'konker';
  const names = seats.map((s) => s.name);
  const me = mySeat !== null ? view.seats[mySeat] : null;
  const active = !!me && !me.out && !me.left;
  const live = view.phase === 'draw' || view.phase === 'play';
  const openedBefore = !!me?.opened;

  const [sound, setSound] = useSoundSetting();
  useKartaSounds(view, mySeat, sound);
  /** A sound (and on phones a buzz) for something my own hand just did. */
  const feel = (kind: Parameters<typeof cardSound>[0], opts?: Parameters<typeof cardSound>[1], pattern?: number) => {
    if (!sound) return;
    cardSound(kind, opts);
    if (pattern) buzz(pattern);
  };

  // --- Dealing: one card at a time from the stock, round the table ---
  const [deal, setDeal] = useState<{ round: number; total: number[]; landed: number[]; started: boolean } | null>(null);
  const [shuffling, setShuffling] = useState(false);
  const [reveal, setReveal] = useState(false);
  const dealtRound = useRef<number | null>(null);
  const dealTimers = useRef<number[]>([]);
  const shuffled = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (dealtRound.current === view.round) return;
    dealtRound.current = view.round;
    const last = view.log[view.log.length - 1];
    const justDealt = last?.kind === 'deal' && last.round === view.round && last.seq === view.seq && live;
    if (!justDealt) return;
    if (still) {
      // No flying cards: just the sound of the shuffle.
      if (sound) cardSound('shuffle');
      return;
    }
    const total = view.seats.map((s) => (s.out || s.left ? 0 : s.handCount));
    setDeal({ round: view.round, total, landed: total.map(() => 0), started: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.round, view.seq]);
  const dealing = deal !== null;
  useEffect(() => {
    onAnimating?.(dealing);
  }, [dealing, onAnimating]);
  useEffect(() => () => dealTimers.current.forEach((id) => window.clearTimeout(id)), []);
  useEffect(() => {
    if (!deal || deal.started) return;
    setDeal({ ...deal, started: true });
    const el = root.current;
    const stock = anchorPoint(el, 'stock');
    const n = view.seats.length;
    const sequence: number[] = [];
    const max = Math.max(0, ...deal.total);
    for (let r = 0; r < max; r++) for (let k = 1; k <= n; k++) {
      const seat = (view.dealer + k) % n;
      if (r < deal.total[seat]) sequence.push(seat);
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setDeal(null);
      setShuffling(false);
      setReveal(true);
      if (sound) cardSound('flip', { delay: 0.05 });
      dealTimers.current.push(window.setTimeout(() => setReveal(false), 1400));
    };
    if (!stock || sequence.length === 0) {
      finish();
      return;
    }
    // The dealer shuffles first, then deals one card at a time round the table. Each
    // card takes off when it is dealt (not all queued at once), so the page stays
    // free to show the shuffle, and its flick is heard as it leaves the deck.
    setShuffling(true);
    if (sound) cardSound('shuffle');
    const stagger = Math.max(26, Math.min(70, 1900 / sequence.length));
    let landedCount = 0;
    const land = (seat: number) => {
      landedCount++;
      setDeal((d) => (d ? { ...d, landed: d.landed.map((v, i) => (i === seat ? v + 1 : v)) } : d));
      if (landedCount >= sequence.length) dealTimers.current.push(window.setTimeout(finish, 180));
    };
    let dealing = false;
    const dealNow = () => {
      if (dealing) return;
      dealing = true;
      shuffled.current = null;
      setShuffling(false);
      const from = anchorPoint(root.current, 'stock') ?? stock;
      sequence.forEach((seat, k) =>
        dealTimers.current.push(
          window.setTimeout(() => {
            const to = anchorPoint(root.current, seat === mySeat ? 'hand' : `seat-${seat}`);
            if (!to) {
              land(seat);
              return;
            }
            if (sound) cardSound('deal');
            fly({ card: null, from, to, duration: 380, onDone: () => land(seat) });
          }, k * stagger),
        ),
      );
      dealTimers.current.push(window.setTimeout(finish, sequence.length * stagger + 2500));
    };
    // Dealing starts when the shuffle has finished on screen (or after a while anyway).
    shuffled.current = dealNow;
    dealTimers.current.push(window.setTimeout(dealNow, SHUFFLE_MS + 900));
    // The deal runs once, when it is set up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deal]);

  const myTurn = active && live && view.turn === mySeat && !dealing;
  const canDraw = myTurn && view.phase === 'draw' && !busy;
  const canPlay = myTurn && view.phase === 'play' && !busy;

  // --- The turn being built ---
  const [stage, setStage] = useState<Stage>(EMPTY_STAGE);
  const [selected, setSelected] = useState<Card[]>([]);
  const [picking, setPicking] = useState<'swap' | null>(null);
  const [warn, setWarn] = useState<{ discard: Card | null; flaws: KartaFlaw[]; points: number } | null>(null);
  const [confirmCall, setConfirmCall] = useState(false);
  const [showResult, setShowResult] = useState(true);

  // A new turn, a draw or a put-back starts the plan again.
  const turnKey = `${view.round}:${view.turn}:${view.phase}:${view.drawn?.source ?? ''}:${view.drawn?.card ?? ''}`;
  useEffect(() => {
    setStage(EMPTY_STAGE);
    setPicking(null);
    setWarn(null);
  }, [turnKey]);
  // When a round ends at the table everyone first lays their cards face up (the
  // showdown); the results follow a moment later. Opened later, they show at once.
  const wasLive = useRef<boolean | null>(null);
  useEffect(() => {
    const before = wasLive.current;
    wasLive.current = live;
    if (view.phase !== 'roundOver' && view.phase !== 'over') return;
    if (!before) {
      setShowResult(true);
      return;
    }
    setShowResult(false);
    if (sound) cardSound('flip', { delay: 0.35 });
    const timer = window.setTimeout(() => setShowResult(true), 3000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.phase, view.round]);

  const preview = useMemo(
    () => (mySeat !== null && view.hand ? previewStage(view, mySeat, canPlay ? stage : EMPTY_STAGE) : null),
    [view, mySeat, stage, canPlay],
  );
  // Something changed at the table (a call-out) and the plan no longer fits: start again.
  useEffect(() => {
    if (preview?.error && !isEmptyStage(stage)) setStage(EMPTY_STAGE);
  }, [preview?.error, stage]);

  const handCards = preview?.hand ?? [];
  const handKeyNow = handCards.join(',');
  useEffect(() => {
    setSelected((current) => current.filter((c) => handCards.includes(c)));
    // Only when the cards in hand change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handKeyNow]);

  // --- My hand, in the groups I keep ---
  const [arrangeMode, setArrangeMode] = usePersistentState<ArrangeMode>('bingo_v2_karta_arrange', 'auto');
  const storeKey = handKey ? `bingo_v2_karta_hand:${handKey}` : null;
  const [groups, setGroups] = useState<Groups>(() => loadGroups(storeKey, view.round));
  const fullHand = view.hand ?? [];
  // Cards I hold, counting jokers taken in swaps (staged cards keep their place in the groups).
  const holding = useMemo(() => [...fullHand, ...handCards.filter((c) => !fullHand.includes(c))], [fullHand.join(','), handKeyNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const arranged = useMemo(
    () => reconcile(groups, holding, rules, arrangeMode, openedBefore),
    [groups, holding, rules], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    if (arranged !== groups) setGroups(arranged);
  }, [arranged, groups]);
  useEffect(() => {
    if (!storeKey) return;
    try {
      sessionStorage.setItem(storeKey, JSON.stringify({ round: view.round, groups: arranged }));
    } catch {
      // Private mode: the arrangement just lasts until the page closes.
    }
  }, [arranged, storeKey, view.round]);

  // A card sent to the discard pile by dragging, until the table answers.
  const [pending, setPending] = useState<{ cards: Card[]; rect: DOMRect; seq: number } | null>(null);
  useEffect(() => {
    if (pending && (view.seq !== pending.seq || !busy)) setPending(null);
  }, [view.seq, busy, pending]);

  const inHand = useMemo(() => new Set(handCards), [handKeyNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown: Groups = useMemo(
    () => arranged.map((g) => g.filter((c) => inHand.has(c) && !pending?.cards.includes(c))).filter((g) => g.length > 0),
    [arranged, inHand, pending],
  );
  const sortedList = shown.flat();
  const selectedList = sortedList.filter((c) => selected.includes(c));
  const drawnCard = myTurn && view.drawn?.card != null ? view.drawn.card : null;

  // --- What the selection can do ---
  const selShape = selectedList.length >= 3 ? analyzeMeld(selectedList, rules) : null;
  const canMeld = canPlay && selectedList.length >= 3 && (!!selShape || rules.policing);
  const layoffSet = useMemo(
    () => (canPlay && preview && mySeat !== null && selectedList.length > 0 ? layoffTargets(view, mySeat, stage, preview, selectedList) : new Set<number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canPlay, preview, mySeat, stage, selectedList.join(','), view],
  );
  const swapSet = useMemo(
    () =>
      canPlay && konker && preview && mySeat !== null && selectedList.length === 1
        ? swapTargets(view, mySeat, stage, preview, selectedList[0])
        : new Set<number>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canPlay, konker, preview, mySeat, stage, selectedList.join(','), view],
  );
  useEffect(() => {
    if (picking === 'swap' && swapSet.size === 0) setPicking(null);
  }, [picking, swapSet.size]);
  const stagedFits = stage.melds.map((cards) => canPlay && selectedList.length > 0 && !!analyzeMeld([...cards, ...selectedList], rules));

  // --- Ending the turn ---
  const handLeft = handCards.length;
  const discardCard = selectedList.length === 1 ? selectedList[0] : null;
  const goingOut = discardCard !== null && handLeft === 1;
  const clean = konker && !openedBefore && handLeft === 0 && stage.melds.length > 0;
  const flaws = preview?.flaws ?? [];
  let block: string | null = null;
  if (preview?.mustUse.length) block = t('karta.hint.use_joker');
  else if (handLeft === 0 && !clean) block = t('karta.hint.keep_one');
  else if (flaws.length > 0 && (!rules.policing || goingOut || clean)) block = t(`error.${flaws[0]}`);
  /** Why this card cannot be discarded now (null: it can). */
  const discardBlock = (): string | null => {
    if (preview?.mustUse.length) return t('karta.hint.use_joker');
    if (flaws.length > 0 && (!rules.policing || handLeft === 1)) return t(`error.${flaws[0]}`);
    return null;
  };

  // --- Actions ---
  const drops = useRef<Drops>(new Map());
  const remember = (cards: Card[], x: number, y: number, drag: Pick<DragState, 'w' | 'dx' | 'dy'>) =>
    cards.forEach((card, i) => drops.current.set(card, { rect: ghostRect(x, y, drag, i), at: Date.now() }));

  const tryStage = (next: Stage) => {
    if (mySeat === null) return false;
    const result = previewStage(view, mySeat, next);
    if (result.error) {
      toast.error(t(`error.${result.error}`));
      return false;
    }
    const size = (st: Stage) => st.swaps.length + st.melds.flat().length + st.layoffs.reduce((n, l) => n + l.cards.length, 0);
    const change = size(next) - size(stage);
    if (change > 0) feel('lay', { count: change }, 12);
    else if (change < 0) feel('slide');
    setStage(next);
    setSelected([]);
    setPicking(null);
    return true;
  };
  const suppressClick = useRef(0);
  const toggle = (card: Card) => {
    if (Date.now() - suppressClick.current < 350) return;
    setPicking(null);
    setSelected((current) => (current.includes(card) ? current.filter((c) => c !== card) : [...current, card]));
  };
  const meld = () => {
    if (!canMeld) return;
    tryStage({ ...stage, melds: [...stage.melds, selShape?.cards ?? selectedList] });
  };
  const tapMeld = (id: number) => {
    if (!canPlay) return;
    if (picking === 'swap' && swapSet.has(id)) tryStage({ ...stage, swaps: [...stage.swaps, { meld: id, card: selectedList[0] }] });
    else if (layoffSet.has(id)) tryStage(addLayoff(stage, id, selectedList));
  };
  const tapStaged = (index: number) => {
    if (!stagedFits[index]) return;
    tryStage({ ...stage, melds: stage.melds.map((cards, i) => (i === index ? [...cards, ...selectedList] : cards)) });
  };
  const send = (action: KartaAction) => {
    if (busy) return;
    onAction(action);
  };
  /** A tap on a pile (not the end of a drag that started there). */
  const take = (source: 'stock' | 'discard') => {
    if (Date.now() - suppressClick.current < 350) return;
    send({ type: 'draw', source });
  };
  const submit = (discard: Card | null, from?: DOMRect) => {
    if (!canPlay || (from ? discardBlock() : block)) return;
    if (flaws.length > 0) {
      setWarn({ discard, flaws, points: preview?.points ?? 0 });
      return;
    }
    if (discard !== null && from) {
      drops.current.set(discard, { rect: from, at: Date.now() });
      setPending({ cards: [discard], rect: from, seq: view.seq });
    }
    send(toMove(stage, discard));
  };
  const arrange = (mode: ArrangeMode) => {
    setArrangeMode(mode);
    setGroups(arrangeHand(holding, mode, rules, openedBefore));
  };
  const groupSelected = () => {
    if (selectedList.length < 2) return;
    setGroups(groupCards(arranged, selectedList, rules));
    setSelected([]);
  };
  const layGroup = (index: number) => {
    const cards = shown[index];
    if (!canPlay || !cards) return;
    const shape = analyzeMeld(cards, rules);
    if (!shape) return;
    tryStage({ ...stage, melds: [...stage.melds, shape.cards] });
  };

  // --- Hints (practice games): one step at a time ---
  const [advice, setAdvice] = useState<{ advice: Advice | null; text: string } | null>(null);
  useEffect(() => setAdvice(null), [turnKey, stage]);
  const giveHint = () => {
    if (mySeat === null || !myTurn) return;
    const next = view.phase === 'draw' ? adviseDraw(view, mySeat) : preview ? advisePlay(view, mySeat, stage, preview) : null;
    let text = t('karta.advice.none');
    if (next?.kind === 'draw') {
      if (next.source === 'stock') text = next.card !== null ? t('karta.advice.stock', { card: cardLabel(next.card) }) : t('karta.advice.stock_plain');
      else if (next.open) text = t('karta.advice.take_open', { card: cardLabel(next.card!), points: next.open });
      else text = t('karta.advice.take', { card: cardLabel(next.card!) });
    } else if (next?.kind === 'return') text = t('karta.advice.return', { card: cardLabel(next.card) });
    else if (next?.kind === 'lay') {
      setSelected(next.cards);
      text = t('karta.advice.lay', { cards: next.cards.map(cardLabel).join(' '), kind: t(`karta.group.${next.meld}`) });
    } else if (next?.kind === 'add') {
      setSelected([next.card]);
      text = t('karta.advice.add', { card: cardLabel(next.card) });
    } else if (next?.kind === 'discard') {
      setSelected([next.card]);
      text = t(next.out ? 'karta.advice.go_out' : 'karta.advice.discard', { card: cardLabel(next.card) });
    }
    setPicking(null);
    setAdvice({ advice: next, text });
    feel('pop');
  };
  const hintPile = advice?.advice?.kind === 'draw' && canDraw ? advice.advice.source : null;

  // --- Dragging ---
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const press = useRef<Press | null>(null);
  const pointer = useRef({ x: 0, y: 0, tilt: 0 });
  const frame = useRef(0);

  /** Where in my hand dragged cards would go, from the cards still in place (ghosts left out). */
  const slotAt = (x: number): Slot => {
    const zone = root.current?.querySelector('[data-zone="hand"]');
    const groupsOnScreen: DOMRect[][] = [];
    zone?.querySelectorAll<HTMLElement>('[data-group]').forEach((groupEl) => {
      const rects = [...groupEl.querySelectorAll<HTMLElement>('[data-card]')].map((el) => el.getBoundingClientRect());
      if (rects.length > 0) groupsOnScreen.push(rects);
    });
    const count = groupsOnScreen.length;
    if (count === 0) return { group: 0, index: 0, fresh: true };
    const cardW = groupsOnScreen[0][0].width;
    const edge = cardW * 0.22;
    for (let g = 0; g < count; g++) {
      const rects = groupsOnScreen[g];
      const left = rects[0].left;
      const right = rects[rects.length - 1].right;
      if (g === 0 && x < left) return x < left - cardW * 0.4 ? { group: 0, index: 0, fresh: true } : { group: 0, index: 0, fresh: false };
      if (x < right - edge) {
        for (let i = 0; i < rects.length; i++) {
          const start = rects[i].left;
          const end = i + 1 < rects.length ? rects[i + 1].left : rects[i].right;
          if (x < end || i === rects.length - 1) return { group: g, index: x < (start + end) / 2 ? i : i + 1, fresh: false };
        }
      }
      const nextLeft = g + 1 < count ? groupsOnScreen[g + 1][0].left : Infinity;
      if (x < nextLeft + edge) {
        if (g === count - 1) return x > right + cardW * 0.4 ? { group: count, index: 0, fresh: true } : { group: g, index: rects.length, fresh: false };
        return { group: g + 1, index: 0, fresh: true };
      }
    }
    return { group: count, index: 0, fresh: true };
  };

  const targetAt = (x: number, y: number, d: DragState): DropTarget | null => {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    const name = hit?.dataset.drop ?? null;
    if (d.source !== 'hand') return name === 'hand' ? { kind: 'draw', ok: canDraw } : null;
    if (!name) return null;
    if (name === 'discard') return { kind: 'discard', ok: canPlay && d.cards.length === 1 && !discardBlock() };
    if (name.startsWith('meld:')) {
      const id = Number(name.slice(5));
      return { kind: 'meld', id, action: d.layoff.has(id) ? 'layoff' : d.swap.has(id) ? 'swap' : null };
    }
    if (name.startsWith('staged:')) {
      const index = Number(name.slice(7));
      return { kind: 'staged', index, ok: canPlay && !!stage.melds[index] && !!analyzeMeld([...stage.melds[index], ...d.cards], rules) };
    }
    if (name === 'new-meld') return { kind: 'new-meld', ok: canPlay && d.cards.length >= 3 && (!!analyzeMeld(d.cards, rules) || rules.policing) };
    if (name === 'hand') return { kind: 'slot', slot: slotAt(x) };
    return null;
  };

  /** Why cards cannot be played now (null: they can). */
  const notNow = (): string | null => {
    if (canPlay) return null;
    if (!myTurn) return live ? t('karta.turn.wait', { name: names[view.turn] ?? '' }) : null;
    return view.phase === 'draw' ? t('karta.hint.draw_first') : null;
  };
  const drop = (d: DragState, x: number, y: number) => {
    const target = d.target;
    const cards = d.cards;
    const back = () => remember(cards, x, y, d);
    if (!target) {
      back();
      return;
    }
    switch (target.kind) {
      case 'slot':
        remember(cards, x, y, d);
        setGroups(insertAt(without(shown, cards), cards, target.slot));
        feel('snap', undefined, 6);
        return;
      case 'discard': {
        const why = notNow() ?? (!canPlay ? null : cards.length !== 1 ? t('karta.hint.discard_one') : discardBlock());
        if (!target.ok || why) {
          back();
          if (why) toast.error(why);
          return;
        }
        submit(cards[0], ghostRect(x, y, d));
        return;
      }
      case 'meld':
        if (!target.action) {
          back();
          const why = notNow() ?? (canPlay ? t('karta.hint.no_fit') : null);
          if (why) toast.error(why);
          return;
        }
        remember(cards, x, y, d);
        if (target.action === 'swap') tryStage({ ...stage, swaps: [...stage.swaps, { meld: target.id, card: cards[0] }] });
        else tryStage(addLayoff(stage, target.id, cards));
        return;
      case 'staged':
        if (!target.ok) {
          back();
          return;
        }
        remember(cards, x, y, d);
        tryStage({ ...stage, melds: stage.melds.map((m, i) => (i === target.index ? [...m, ...cards] : m)) });
        return;
      case 'new-meld': {
        if (!target.ok) {
          back();
          const why = notNow() ?? (canPlay ? (cards.length < 3 ? t('karta.hint.need_three') : t('karta.hint.not_meld')) : null);
          if (why) toast.error(why);
          return;
        }
        remember(cards, x, y, d);
        tryStage({ ...stage, melds: [...stage.melds, analyzeMeld(cards, rules)?.cards ?? cards] });
        return;
      }
      case 'draw':
        if (!target.ok) return;
        if (d.source === 'discard' && cards[0] !== undefined) drops.current.set(cards[0], { rect: ghostRect(x, y, d), at: Date.now() });
        else drops.current.set('draw', { rect: ghostRect(x, y, d), at: Date.now() });
        send({ type: 'draw', source: d.source === 'discard' ? 'discard' : 'stock' });
        return;
    }
  };

  // The window listeners call the latest handlers.
  const handlers = useRef({ move: (_e: PointerEvent) => {}, up: (_e: PointerEvent) => {} });
  handlers.current.move = (e: PointerEvent) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    const x = e.clientX;
    const y = e.clientY;
    const last = pointer.current;
    pointer.current = { x, y, tilt: Math.max(-14, Math.min(14, last.tilt * 0.75 + (x - last.x) * 0.5)) };
    if (!dragRef.current) {
      if (Math.hypot(x - p.x0, y - p.y0) < 7) return;
      const cards = p.cards;
      const layoff = p.source === 'hand' && canPlay && preview && mySeat !== null ? layoffTargets(view, mySeat, stage, preview, cards) : new Set<number>();
      const swap =
        p.source === 'hand' && canPlay && konker && preview && mySeat !== null && cards.length === 1
          ? swapTargets(view, mySeat, stage, preview, cards[0])
          : new Set<number>();
      const start: DragState = { source: p.source, cards, w: p.w, dx: p.dx, dy: p.dy, target: null, layoff, swap };
      dragRef.current = start;
      setDrag(start);
      setPicking(null);
      feel('pick', undefined, 8);
    }
    if (e.cancelable) e.preventDefault();
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const d = dragRef.current;
      if (!d) return;
      const target = targetAt(pointer.current.x, pointer.current.y, d);
      if (!sameTarget(target, d.target)) {
        const next = { ...d, target };
        dragRef.current = next;
        setDrag(next);
      }
    });
  };
  handlers.current.up = (e: PointerEvent) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    press.current = null;
    window.removeEventListener('pointermove', onWindowMove);
    window.removeEventListener('pointerup', onWindowUp);
    window.removeEventListener('pointercancel', onWindowUp);
    cancelAnimationFrame(frame.current);
    const d = dragRef.current;
    if (!d) return;
    suppressClick.current = Date.now();
    const final = e.type === 'pointercancel' ? { ...d, target: null } : { ...d, target: targetAt(e.clientX, e.clientY, d) };
    dragRef.current = null;
    setDrag(null);
    drop(final, e.clientX, e.clientY);
  };
  const onWindowMove = useCallback((e: PointerEvent) => handlers.current.move(e), []);
  const onWindowUp = useCallback((e: PointerEvent) => handlers.current.up(e), []);
  useEffect(
    () => () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowUp);
      cancelAnimationFrame(frame.current);
    },
    [onWindowMove, onWindowUp],
  );

  const startPress = (source: DragState['source'], cards: Card[], event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (press.current || dealing) return;
    const el = event.currentTarget;
    const rect = el.getBoundingClientRect();
    const w = (el.firstElementChild as HTMLElement | null)?.offsetWidth || el.offsetWidth || rect.width;
    press.current = {
      source,
      cards,
      x0: event.clientX,
      y0: event.clientY,
      w,
      dx: event.clientX - (rect.left + rect.width / 2),
      dy: event.clientY - (rect.top + rect.height / 2),
      pointerId: event.pointerId,
    };
    pointer.current = { x: event.clientX, y: event.clientY, tilt: 0 };
    window.addEventListener('pointermove', onWindowMove, { passive: false });
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowUp);
  };
  const pressHandCard = (card: Card, event: React.PointerEvent<HTMLElement>) => {
    // Dragging a selected card takes all the selected cards along.
    const cards = selected.includes(card) && selectedList.length > 1 ? selectedList : [card];
    startPress('hand', cards, event);
  };

  // --- Cards moving on the table ---
  useCardMotion({ root, view, mySeat, enabled: !dealing, drops });

  // --- What the others just did ---
  const [bubbles, setBubbles] = useState<Record<number, Bubble>>({});
  const bubbleSeq = useRef<number | null>(null);
  const bubbleKey = useRef(1);
  const bubbleTimers = useRef<number[]>([]);
  const say = useCallback((seat: number, bubble: Omit<Bubble, 'key'>) => {
    const key = bubbleKey.current++;
    setBubbles((current) => ({ ...current, [seat]: { ...bubble, key } }));
    bubbleTimers.current.push(
      window.setTimeout(
        () =>
          setBubbles((current) => {
            if (current[seat]?.key !== key) return current;
            const next = { ...current };
            delete next[seat];
            return next;
          }),
        2800,
      ),
    );
  }, []);
  useEffect(() => () => bubbleTimers.current.forEach((id) => window.clearTimeout(id)), []);
  useEffect(() => {
    const before = bubbleSeq.current;
    bubbleSeq.current = view.seq;
    if (before === null || view.seq <= before) return;
    for (const [seat, bubble] of bubblesFor(t, view.log.filter((e) => e.seq > before))) if (seat !== mySeat) say(seat, bubble);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.seq]);
  useEffect(() => {
    if (deal && !deal.started && view.dealer !== mySeat) say(view.dealer, { text: t('karta.bubble.deal') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deal?.round]);

  // --- Quick reactions ---
  const [myBubble, setMyBubble] = useState<Bubble | null>(null);
  const reactionBubble = (reaction: string): Omit<Bubble, 'key'> =>
    isPhrase(reaction) ? { text: t(`karta.react.${reaction}`), reaction: 'phrase' } : { text: reaction, reaction: 'emoji' };
  const showReaction = (seat: number, reaction: string) => {
    if (seat === mySeat) {
      const key = bubbleKey.current++;
      setMyBubble({ ...reactionBubble(reaction), key });
      bubbleTimers.current.push(window.setTimeout(() => setMyBubble((b) => (b?.key === key ? null : b)), 2800));
    } else {
      say(seat, reactionBubble(reaction));
      if (sound) cardSound('pop');
    }
  };
  const seenReaction = useRef(Math.max(0, ...(reactions ?? []).map((r) => r.id)));
  useEffect(() => {
    for (const r of reactions ?? []) {
      if (r.id <= seenReaction.current) continue;
      seenReaction.current = r.id;
      // Mine showed when I sent it.
      if (r.seat !== mySeat) showReaction(r.seat, r.reaction);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reactions]);
  const lastReact = useRef(0);
  const react = (reaction: KartaReaction) => {
    if (mySeat === null || !onReact || Date.now() - lastReact.current < 1200) return;
    lastReact.current = Date.now();
    showReaction(mySeat, reaction);
    feel('pop', undefined, 8);
    onReact(reaction);
  };

  // --- Tips ---
  const [tipSeen, setTipSeen] = usePersistentState('bingo_v2_karta_drag_tip', false);

  const callable = !!view.lastPlay?.callable && active && view.lastPlay.seat !== mySeat;
  const review = mySeat !== null ? underReview(view, mySeat) : new Set<number>();
  const fresh = new Set([...(view.lastPlay?.created ?? []), ...(view.lastPlay?.touched ?? [])]);

  // --- Seats in turn order, starting after mine ---
  const order = useMemo(() => {
    const n = view.seats.length;
    const start = mySeat ?? 0;
    return Array.from({ length: n }, (_, i) => (start + i) % n);
  }, [view.seats.length, mySeat]);
  const others = order.filter((s) => s !== mySeat);
  const toneOf = (seat: number) => SEAT_TONES[seat === mySeat ? 0 : (others.indexOf(seat) + 1) % SEAT_TONES.length];
  const turnName = names[view.turn] ?? '';
  const heldCount = (seat: number) => (deal ? deal.landed[seat] ?? 0 : view.seats[seat]?.handCount ?? 0);
  const stockShown = view.stockCount + (deal ? deal.total.reduce((a, b) => a + b, 0) - deal.landed.reduce((a, b) => a + b, 0) : 0);

  // --- The line above the hand ---
  let status: React.ReactNode = null;
  let statusTone: 'turn' | 'wait' | 'warn' | 'info' = 'wait';
  if (notice) {
    status = notice;
    statusTone = 'info';
  } else if (dealing) {
    status = t('karta.dealing');
  } else if (live && mySeat !== null && active) {
    if (myTurn && view.phase === 'draw') {
      status = t(konker && !openedBefore ? 'karta.turn.draw_konker' : 'karta.turn.draw');
      statusTone = 'turn';
    } else if (myTurn) {
      statusTone = block && !isEmptyStage(stage) ? 'warn' : 'turn';
      if (picking === 'swap') status = t('karta.pick.swap');
      else if (layoffSet.size > 0 && selectedList.length > 0) status = t('karta.pick.layoff');
      else if (block && !isEmptyStage(stage)) status = block;
      else if (view.drawn === null) status = t('karta.turn.dealer');
      else if (konker && !openedBefore && view.drawn.source === 'discard') status = t('karta.hint.pickup');
      else status = t('karta.turn.play');
    } else {
      status = t('karta.turn.wait', { name: turnName });
    }
  }

  // The round is over and its results are hidden (the showdown, or "view board"): a way back to them.
  if (!notice && mySeat !== null && (view.phase === 'roundOver' || view.phase === 'over') && !showResult) {
    status = (
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span>{view.phase === 'over' ? resultTitle(t, view, names, mySeat) : t('karta.round.over', { round: view.round })}</span>
        <Button size="sm" variant="secondary" onClick={() => setShowResult(true)}>
          {t('dama.result.title_short')}
        </Button>
      </span>
    );
    statusTone = 'info';
  }
  if (advice && myTurn && !notice) {
    status = (
      <span className="flex items-start gap-1.5">
        <BulbIcon className="mt-0.5 size-4 shrink-0 text-amber-300" />
        {advice.text}
      </span>
    );
    statusTone = 'info';
  }

  const lastRound = view.rounds[view.rounds.length - 1] ?? null;
  const ended = view.phase === 'roundOver' || view.phase === 'over';
  // The round that just ended, while its cards are still on show.
  const shownRound = ended && lastRound && lastRound.round === view.round ? lastRound : null;
  const showdownOf = (seat: number): Showdown | undefined =>
    shownRound && shownRound.penalties[seat] !== null
      ? { cards: shownRound.hands[seat] ?? [], penalty: shownRound.penalties[seat], winner: shownRound.winner === seat }
      : undefined;
  const myShowdown = mySeat !== null ? showdownOf(mySeat) : undefined;
  const tableMelds = canPlay && preview ? preview.melds : view.melds;
  const added = canPlay && preview ? preview.added : new Map<number, Set<Card>>();
  const handDragging = drag?.source === 'hand';
  const dragTarget = drag?.target ?? null;

  /** How a meld looks: one my selection or my dragged cards can go to glows. */
  const meldTarget = (id: number): 'layoff' | 'swap' | null => {
    if (drag) return drag.layoff.has(id) ? 'layoff' : drag.swap.has(id) ? 'swap' : null;
    if (picking === 'swap') return swapSet.has(id) ? 'swap' : null;
    return layoffSet.has(id) ? 'layoff' : null;
  };
  const renderMeld = (meld: (typeof tableMelds)[number]) => (
    <MeldView
      key={meld.id}
      meld={meld}
      rules={rules}
      added={added.get(meld.id)}
      fresh={fresh.has(meld.id)}
      review={review.has(meld.id)}
      target={meldTarget(meld.id)}
      hover={dragTarget?.kind === 'meld' && dragTarget.id === meld.id && !!dragTarget.action}
      onTap={() => tapMeld(meld.id)}
    />
  );

  // My hand as it is drawn: while dragging, the moved cards show faintly where they will land.
  const handView: HandCardState[][] = useMemo(() => {
    if (!drag || drag.source !== 'hand') return shown.map((g) => g.map((card) => ({ card })));
    const moving = new Set(drag.cards);
    const layout = drag.target?.kind === 'slot' ? insertAt(without(shown, drag.cards), drag.cards, drag.target.slot) : shown;
    return layout.map((g) => g.map((card) => ({ card, ghost: moving.has(card) })));
  }, [shown, drag]);
  const tags = handView.map((g) => describeGroup(g.map((c) => c.card), rules));

  const discardDrop: 'ok' | 'bad' | 'near' | null =
    handDragging && dragTarget?.kind === 'discard' ? (dragTarget.ok ? 'ok' : 'bad') : handDragging && canPlay && drag.cards.length === 1 ? 'near' : null;
  const meldDrop: 'ok' | 'bad' | 'near' | null =
    handDragging && dragTarget?.kind === 'new-meld' ? (dragTarget.ok ? 'ok' : 'bad') : handDragging && canPlay && drag.cards.length >= 3 ? 'near' : null;
  const drawDrop: 'ok' | 'near' | null = drag && drag.source !== 'hand' ? (dragTarget?.kind === 'draw' && dragTarget.ok ? 'ok' : 'near') : null;

  const myMelds = mySeat !== null ? tableMelds.filter((m) => m.owner === mySeat) : [];
  const theirZones = others.filter((seat) => tableMelds.some((m) => m.owner === seat));
  const staging = canPlay && preview && preview.newMelds.length > 0;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{title}</div>
        <div className="flex items-center gap-1">
          <IconButton
            size="sm"
            variant="ghost"
            icon={sound ? <VolumeUpIcon /> : <VolumeOffIcon />}
            onClick={() => setSound(!sound)}
            label={sound ? t('dama.action.sound_off') : t('dama.action.sound_on')}
          />
          <IconButton size="sm" variant="ghost" icon={<BookIcon />} onClick={onRules} label={t('karta.menu.rules')} />
          {menu}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div ref={root} className={cx('min-w-0 space-y-3', drag && 'cursor-grabbing select-none')}>
          {/* The table: a wooden rim around the felt */}
          <div className="relative rounded-[2rem] bg-gradient-to-b from-[#7c4a22] via-[#4f2c13] to-[#2a1608] p-[6px] shadow-[0_1.6rem_3rem_-1.2rem_rgba(0,0,0,0.85)] ring-1 ring-black/50 sm:rounded-[3rem] sm:p-[9px]">
            <div className="relative rounded-[1.7rem] bg-[radial-gradient(ellipse_at_50%_38%,#22804a_0%,#166534_42%,#0d3d22_78%,#082816_100%)] px-1.5 pt-2 pb-3 shadow-[inset_0_0_3.5rem_rgba(0,0,0,0.6)] sm:rounded-[2.6rem] sm:px-5 sm:pt-3 sm:pb-5">
              {/* felt grain and the gold line painted round the edge */}
              <div
                className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-[0.18] [background-image:radial-gradient(rgba(255,255,255,0.35)_0.5px,transparent_0.6px)] [background-size:5px_5px]"
                aria-hidden="true"
              />
              <div className="pointer-events-none absolute inset-[7px] rounded-[1.45rem] ring-1 ring-amber-200/15 sm:inset-3 sm:rounded-[2.2rem]" aria-hidden="true" />

              {/* The other players, round the far side of the table */}
              <div className="relative flex items-start justify-around gap-0.5 px-0.5 sm:gap-3 sm:px-4">
                {others.map((seat, i) => (
                  <SeatPod
                    key={seat}
                    view={view}
                    seat={seat}
                    info={seats[seat]}
                    tone={toneOf(seat)}
                    count={heldCount(seat)}
                    deadline={deadline}
                    turnSeconds={turnSeconds}
                    bubble={bubbles[seat]}
                    tight={others.length > 2}
                    drop={(1 - Math.sin((Math.PI * (i + 1)) / (others.length + 1))) * 1.5}
                    showdown={showdownOf(seat)}
                  />
                ))}
              </div>

              {/* Their melds, in front of them */}
              {theirZones.length > 0 && (
                <div className="relative mt-9 flex flex-wrap gap-2 [&>*]:min-w-[min(100%,13rem)] [&>*]:flex-1">
                  {theirZones.map((seat) => (
                    <MeldZone key={seat} label={names[seat] ?? '—'} tone={toneOf(seat)}>
                      {tableMelds.filter((m) => m.owner === seat).map(renderMeld)}
                    </MeldZone>
                  ))}
                </div>
              )}

              {/* The stock and the discard pile */}
              <div className={cx('relative flex items-center justify-center gap-6 text-[12.5px] sm:gap-12 sm:text-[15px]', theirZones.length > 0 ? 'mt-4' : 'mt-10 sm:mt-12')}>
                <StockPile
                  count={stockShown}
                  shuffling={shuffling}
                  onShuffled={() => shuffled.current?.()}
                  hinted={hintPile === 'stock'}
                  active={canDraw && view.stockCount > 0}
                  label={`${t('karta.stock')} · ${t('karta.cards_count', { count: view.stockCount })}`}
                  onTake={() => take('stock')}
                  onPress={(event) => startPress('stock', [], event)}
                />
                <div className="hidden max-w-[11rem] text-center text-[11px] leading-snug text-emerald-50/75 sm:block">
                  <p className="font-display text-sm font-bold text-emerald-50/90">{t('karta.round', { round: view.round })}</p>
                  {view.log.length > 0 && <p className="mt-0.5 line-clamp-2">{lastLogLine(t, view, names)}</p>}
                </div>
                <DiscardPile
                  top={view.discardTop}
                  count={view.discardCount}
                  under={discardHistory(view)}
                  rules={rules}
                  active={canDraw && view.discardTop !== null}
                  drop={discardDrop}
                  lifting={drag?.source === 'discard'}
                  hinted={hintPile === 'discard'}
                  onTake={() => take('discard')}
                  onPress={(event) => view.discardTop !== null && startPress('discard', [view.discardTop], event)}
                />
              </div>
              <p className="relative mt-2 text-center text-[11px] text-emerald-50/75 sm:hidden">
                <span className="font-semibold text-emerald-50/90">{t('karta.round', { round: view.round })}</span>
                {view.log.length > 0 && <span> · {lastLogLine(t, view, names)}</span>}
              </p>

              {/* My melds, in front of me: new melds are dropped here */}
              {mySeat !== null && (
                <MeldZone
                  className="mt-4"
                  label={t('karta.melds.mine')}
                  tone={toneOf(mySeat)}
                  dropZone={active}
                  drop={meldDrop}
                  empty={
                    myMelds.length === 0 && !staging ? (
                      <p className="px-1 pb-1 text-xs text-emerald-50/55">{canPlay ? t('karta.melds.drop_here') : t('karta.melds.mine_empty')}</p>
                    ) : null
                  }
                >
                  {myMelds.map(renderMeld)}
                  {canPlay &&
                    preview?.newMelds.map((m, i) => (
                      <StagedMeld
                        key={`s${i}`}
                        index={i}
                        shape={m.shape}
                        cards={m.cards}
                        rules={rules}
                        showPoints={konker && !openedBefore}
                        fits={stagedFits[i] || (handDragging && dragTarget?.kind === 'staged' && dragTarget.index === i && dragTarget.ok)}
                        hover={dragTarget?.kind === 'staged' && dragTarget.index === i && dragTarget.ok}
                        onTap={() => tapStaged(i)}
                        onRemove={() => tryStage({ ...stage, melds: stage.melds.filter((_, j) => j !== i) })}
                      />
                    ))}
                </MeldZone>
              )}
            </div>

            {ended && showResult && (
              <ResultOverlay
                view={view}
                round={lastRound}
                names={names}
                mySeat={mySeat}
                deadline={deadline}
                onNextRound={onNextRound}
                onHide={() => setShowResult(false)}
                coins={coins}
              >
                {resultActions}
              </ResultOverlay>
            )}
          </div>

          {/* Call-out */}
          {callable && (
            <StatusRow
              tone="warn"
              action={
                <Button size="sm" variant="danger" icon={<MegaphoneIcon />} onClick={() => setConfirmCall(true)} disabled={busy}>
                  {t('karta.act.callout')}
                </Button>
              }
            >
              {t('karta.callout.hint')}
            </StatusRow>
          )}
          {ended && !showResult && (mySeat === null || !me) && (
            <StatusRow
              tone="info"
              action={
                <Button size="sm" variant="secondary" onClick={() => setShowResult(true)}>
                  {view.phase === 'over' ? t('dama.result.title_short') : t('karta.round.over', { round: view.round })}
                </Button>
              }
            >
              {view.phase === 'over' ? resultTitle(t, view, names, mySeat) : t('karta.round.over', { round: view.round })}
            </StatusRow>
          )}

          {/* My seat: my hand and what I can do */}
          {mySeat !== null && me && (
            <section
              data-drop="hand"
              aria-label={t('karta.you')}
              className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 rounded-[1.6rem] bg-gray-950/90 p-2 shadow-[0_-0.8rem_2rem_-1rem_rgba(0,0,0,0.8)] ring-1 ring-white/10 backdrop-blur-md sm:p-3 md:bottom-2"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-1">
                <span className="relative flex">
                  <Avatar
                    info={seats[mySeat]}
                    tone={toneOf(mySeat)}
                    turn={myTurn}
                    dealer={view.dealer === mySeat}
                    deadline={deadline}
                    turnSeconds={turnSeconds}
                    size="sm"
                  />
                  {myBubble && <SpeechBubble key={myBubble.key} bubble={myBubble} above align="start" className="-left-1" />}
                </span>
                <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-white">
                  <span className="truncate">{seats[mySeat]?.name ?? t('karta.you')}</span>
                  <span className="text-xs font-medium text-amber-300">({t('karta.you')})</span>
                </p>
                {me.opened && <Badge tone="green">{t(konker ? 'karta.opened' : 'karta.melded')}</Badge>}
                {rules.format === 'elimination' && <Badge>{t('karta.points', { points: me.score })}</Badge>}
                {myTurn && <span className="animate-pop-in rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-bold text-gray-950">{t('karta.turn.yours')}</span>}
                {myShowdown && (
                  <span
                    className={cx(
                      'animate-pop-in rounded-full px-2.5 py-0.5 text-xs font-extrabold tabular-nums ring-1',
                      myShowdown.winner ? 'bg-amber-400 text-gray-950 ring-amber-200' : 'bg-rose-500 text-white ring-rose-300',
                    )}
                  >
                    {myShowdown.winner ? `🏆 ${t('karta.round.you_out')}` : t('karta.showdown.penalty', { points: myShowdown.penalty ?? 0 })}
                  </span>
                )}
                {canPlay && konker && !openedBefore && <OpeningMeter points={preview?.points ?? 0} />}
                {myTurn && deadline && turnSeconds ? <TurnTimer deadline={deadline} turnSeconds={turnSeconds} className="min-w-[7rem] flex-1" /> : null}
                {onReact && active && <ReactionButton onPick={react} />}
              </div>

              {status && (
                <p
                  role="status"
                  className={cx(
                    'mt-2 rounded-xl px-3 py-1.5 text-[13px] leading-snug ring-1 sm:text-sm',
                    statusTone === 'turn' && 'bg-emerald-400/10 text-emerald-100 ring-emerald-400/25',
                    statusTone === 'wait' && 'bg-white/[0.04] text-gray-300 ring-white/10',
                    statusTone === 'warn' && 'bg-amber-400/10 text-amber-100 ring-amber-400/30',
                    statusTone === 'info' && 'bg-sky-400/10 text-sky-100 ring-sky-400/25',
                  )}
                >
                  {status}
                </p>
              )}

              <HandRack
                groups={handView}
                tags={tags}
                rules={rules}
                selected={selected}
                newCard={drawnCard}
                must={preview?.mustUse ?? []}
                showPoints={konker && !openedBefore}
                canLay={canPlay}
                dealing={deal ? (deal.landed[mySeat] ?? 0) : null}
                reveal={reveal}
                drawHover={drawDrop}
                maxFont={17}
                onToggle={active && live && !dealing ? toggle : undefined}
                onPress={active && !dealing ? pressHandCard : undefined}
                onLay={layGroup}
              />

              {/* What I can do */}
              {active && live && !dealing && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <ArrangeControls mode={arrangeMode} onArrange={arrange} />
                  {hints && myTurn && !busy && (
                    <Button size="sm" variant="ghost" icon={<BulbIcon className="text-amber-300" />} onClick={giveHint}>
                      {t('karta.advice.button')}
                    </Button>
                  )}
                  {selectedList.length >= 2 && (
                    <Button size="sm" variant="ghost" icon={<GroupIcon />} onClick={groupSelected}>
                      {t('karta.act.group')}
                    </Button>
                  )}
                  {canPlay && !isEmptyStage(stage) && (
                    <Button size="sm" variant="ghost" icon={<ReturnIcon />} onClick={() => tryStage(EMPTY_STAGE)}>
                      {t('karta.act.undo')}
                    </Button>
                  )}
                  {canPlay && view.drawn?.source === 'discard' && (
                    <Button size="sm" variant="secondary" onClick={() => send({ type: 'return' })}>
                      {t('karta.act.return')}
                    </Button>
                  )}
                  <div className="ml-auto flex flex-wrap justify-end gap-1.5">
                    {canPlay && swapSet.size > 0 && (
                      <Button
                        size="sm"
                        variant={picking === 'swap' ? 'info' : 'secondary'}
                        icon={<SwapIcon />}
                        onClick={() => setPicking(picking === 'swap' ? null : 'swap')}
                      >
                        {picking === 'swap' ? t('karta.act.cancel') : t('karta.act.swap')}
                      </Button>
                    )}
                    {canPlay && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<LayersIcon />}
                        onClick={meld}
                        disabled={!canMeld}
                        title={selectedList.length >= 3 && !selShape ? t('karta.hint.not_meld') : undefined}
                      >
                        {t('karta.act.meld')}
                      </Button>
                    )}
                    {canPlay &&
                      (clean ? (
                        <Button size="sm" variant="primary" onClick={() => submit(null)} disabled={!!block}>
                          {t('karta.act.clean')}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant={goingOut ? 'success' : 'primary'}
                          onClick={() => discardCard !== null && submit(discardCard)}
                          disabled={discardCard === null || !!block}
                          title={discardCard === null ? t('karta.hint.discard_one') : (block ?? undefined)}
                          loading={busy}
                        >
                          {goingOut ? t('karta.act.go_out') : t('karta.act.discard')}
                        </Button>
                      ))}
                  </div>
                </div>
              )}
              {canPlay && selectedList.length >= 3 && !selShape && <p className="mt-1 text-right text-xs text-amber-200/80">{t('karta.hint.not_meld')}</p>}
              {active && live && !dealing && !tipSeen && (
                <p className="mt-2 flex items-center gap-2 rounded-xl bg-sky-400/10 px-3 py-1.5 text-xs text-sky-100 ring-1 ring-sky-400/20">
                  <span aria-hidden="true">☝</span>
                  <span className="min-w-0 flex-1">{t('karta.tip.drag')}</span>
                  <button type="button" onClick={() => setTipSeen(true)} className="shrink-0 font-bold text-sky-200 hover:text-white">
                    {t('karta.tip.ok')}
                  </button>
                </p>
              )}
            </section>
          )}
        </div>

        <aside className="min-w-0 space-y-4">
          <Panel className="p-4">
            <RulesSummary rules={rules} turnSeconds={turnSeconds} />
            {rules.format === 'elimination' && <Scoreboard view={view} names={names} mySeat={mySeat} />}
          </Panel>
          {side}
          <Panel className="p-3">
            <h2 className="px-1.5 pb-2 text-sm font-bold text-white">{t('karta.log.title')}</h2>
            <LogList log={view.log} names={names} className="max-h-[min(22rem,38dvh)]" />
          </Panel>
        </aside>
      </div>

      {drag && <DragGhost drag={drag} pointer={pointer} rules={rules} />}
      {pending && <PendingGhost rect={pending.rect} card={pending.cards[0]} rules={rules} />}

      <ConfirmDialog
        open={warn !== null}
        title={t('karta.warn.title')}
        message={
          <div className="space-y-2">
            <ul className="space-y-1">
              {warn?.flaws.map((flaw) => (
                <li key={flaw} className="flex gap-2 text-amber-100">
                  <span aria-hidden="true">⚠</span>
                  {t(`karta.warn.${flaw}`, { points: warn.points })}
                </li>
              ))}
            </ul>
            <p className="text-gray-400">{t('karta.warn.body')}</p>
          </div>
        }
        confirmLabel={t('karta.warn.play')}
        cancelLabel={t('karta.act.cancel')}
        onCancel={() => setWarn(null)}
        onConfirm={() => {
          const pendingPlay = warn;
          setWarn(null);
          if (pendingPlay) send(toMove(stage, pendingPlay.discard));
        }}
      />
      <ConfirmDialog
        open={confirmCall}
        title={t('karta.callout.title', { name: view.lastPlay ? (names[view.lastPlay.seat] ?? '') : '' })}
        message={t('karta.callout.body')}
        confirmLabel={t('karta.act.callout')}
        cancelLabel={t('karta.act.cancel')}
        onCancel={() => setConfirmCall(false)}
        onConfirm={() => {
          setConfirmCall(false);
          if (view.lastPlay) send({ type: 'callout', play: view.lastPlay.seq });
        }}
      />
    </>
  );
};

// --- Pieces of the table ---

function lastLogLine(t: T, view: KartaView, names: string[]): string {
  const entry = [...view.log].reverse().find((e) => e.kind !== 'deal') ?? view.log[view.log.length - 1];
  if (!entry) return '';
  // The round is shown next to this line already.
  if (entry.kind === 'deal') return t('karta.status.deals', { name: names[entry.dealer] ?? '—' });
  return logText(t, entry, names);
}

/** The card (or cards) under the finger while dragging. It follows the pointer without re-rendering the table. */
const DragGhost: React.FC<{ drag: DragState; pointer: React.MutableRefObject<{ x: number; y: number; tilt: number }>; rules: KartaView['rules'] }> = ({
  drag,
  pointer,
  rules,
}) => {
  const { t } = useV2Text();
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const follow = () => {
      const node = el.current;
      if (node) {
        const { x, y, tilt } = pointer.current;
        node.style.transform = `translate(${x - drag.dx - drag.w / 2}px, ${y - drag.dy - drag.w * 0.7}px) rotate(${tilt}deg) scale(1.07)`;
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [drag.dx, drag.dy, drag.w, pointer]);
  const target = drag.target;
  let label: string | null = null;
  let good = true;
  if (target?.kind === 'discard') [label, good] = [target.ok ? t('karta.act.discard') : t('karta.drop.no'), target.ok];
  else if (target?.kind === 'meld') [label, good] = [target.action === 'swap' ? t('karta.act.swap') : target.action ? t('karta.act.layoff') : t('karta.drop.no'), !!target.action];
  else if (target?.kind === 'new-meld') [label, good] = [target.ok ? t('karta.drop.meld') : t('karta.drop.no'), target.ok];
  else if (target?.kind === 'staged') [label, good] = [target.ok ? t('karta.act.layoff') : t('karta.drop.no'), target.ok];
  else if (target?.kind === 'draw') [label, good] = [target.ok ? t('karta.drop.take') : t('karta.drop.no'), target.ok];
  return createPortal(
    <div ref={el} className="pointer-events-none fixed top-0 left-0 z-[80] origin-center" style={{ fontSize: drag.w / 4, willChange: 'transform' }} aria-hidden="true">
      <div className="relative drop-shadow-[0_1.2em_1.4em_rgba(0,0,0,0.55)]">
        {drag.cards.length === 0 ? (
          <PlayingCard card={null} />
        ) : (
          drag.cards.map((card, i) => (
            <span key={card} className={cx(i === 0 ? 'relative' : 'absolute top-0', 'inline-block')} style={i === 0 ? undefined : { left: `${i * 1.28}em` }}>
              <PlayingCard card={card} rules={rules} />
            </span>
          ))
        )}
      </div>
      {label && (
        <span
          className={cx(
            'absolute top-full left-1/2 mt-[0.5em] -translate-x-1/2 rounded-full px-[0.8em] py-[0.2em] text-[0.7em] font-extrabold whitespace-nowrap shadow-lg',
            good ? 'bg-emerald-400 text-gray-950' : 'bg-rose-500 text-white',
          )}
        >
          {label}
        </span>
      )}
    </div>,
    document.body,
  );
};

/** A card let go of over the discard pile, waiting for the table to accept it. */
const PendingGhost: React.FC<{ rect: DOMRect; card: Card; rules: KartaView['rules'] }> = ({ rect, card, rules }) =>
  createPortal(
    <div className="pointer-events-none fixed z-[79]" style={{ left: rect.left, top: rect.top, fontSize: rect.width / 4 }} aria-hidden="true">
      <PlayingCard card={card} rules={rules} className="shadow-[0_0.8em_1.6em_rgba(0,0,0,0.55)]" />
    </div>,
    document.body,
  );

const isPhrase = (reaction: string) => /^[a-z]+$/.test(reaction);

/** A smiley that opens the quick reactions: emoji, and a few things people say at a card table. */
const ReactionButton: React.FC<{ onPick: (reaction: KartaReaction) => void }> = ({ onPick }) => {
  const { t } = useV2Text();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  const pick = (reaction: KartaReaction) => {
    setOpen(false);
    onPick(reaction);
  };
  const emoji = KARTA_REACTIONS.filter((r) => !isPhrase(r));
  const phrases = KARTA_REACTIONS.filter(isPhrase);
  return (
    <div ref={box} className="relative ml-auto">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={t('karta.react.open')}
        title={t('karta.react.open')}
        className={cx(
          'grid size-8 place-items-center rounded-full text-gray-300 ring-1 transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:outline-none',
          open ? 'bg-white/10 text-white ring-white/25' : 'ring-white/10',
        )}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-[1.1rem]" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
          <path d="M9 9.5h.01M15 9.5h.01" />
        </svg>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t('karta.react.title')}
          className="absolute right-0 bottom-full z-40 mb-2 w-[17rem] max-w-[calc(100vw-2rem)] animate-pop-in rounded-2xl bg-gray-900/95 p-2 shadow-2xl ring-1 ring-white/15 backdrop-blur"
        >
          <div className="grid grid-cols-8 gap-0.5">
            {emoji.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => pick(r)}
                className="grid aspect-square place-items-center rounded-lg text-xl transition hover:scale-110 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:outline-none"
              >
                {r}
              </button>
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1 border-t border-white/10 pt-1.5">
            {phrases.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => pick(r)}
                className="rounded-full bg-white/[0.06] px-2.5 py-1 text-xs font-semibold text-gray-100 ring-1 ring-white/10 transition hover:bg-amber-300 hover:text-gray-950 focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:outline-none"
              >
                {t(`karta.react.${r}`)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const BulbIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M9 18h6" />
    <path d="M10 21h4" />
    <path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z" />
  </svg>
);

const GroupIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="3" y="6" width="7" height="12" rx="1.5" />
    <rect x="14" y="6" width="7" height="12" rx="1.5" />
    <path d="M10 12h4" />
  </svg>
);

/** Arrange the hand: melds first (auto), by suit, or by rank. */
const ArrangeControls: React.FC<{ mode: ArrangeMode; onArrange: (mode: ArrangeMode) => void }> = ({ mode, onArrange }) => {
  const { t } = useV2Text();
  const options: { value: ArrangeMode; label: string; icon: React.ReactNode; hint: string }[] = [
    { value: 'auto', label: t('karta.arrange.auto'), icon: <span aria-hidden="true">✦</span>, hint: t('karta.arrange.auto_hint') },
    { value: 'suit', label: t('karta.arrange.suit'), icon: <span aria-hidden="true">♠</span>, hint: t('karta.act.sort_suit') },
    { value: 'rank', label: t('karta.arrange.rank'), icon: <span aria-hidden="true">7</span>, hint: t('karta.act.sort_rank') },
  ];
  return (
    <div role="group" aria-label={t('karta.arrange.title')} className="flex rounded-xl bg-white/[0.05] p-0.5 ring-1 ring-white/10">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onArrange(option.value)}
          title={option.hint}
          aria-pressed={mode === option.value}
          className={cx(
            'flex items-center gap-1 rounded-[0.6rem] px-2 py-1 text-xs font-semibold transition',
            mode === option.value ? 'bg-white/12 text-white shadow-sm' : 'text-gray-400 hover:bg-white/[0.06] hover:text-gray-200',
          )}
        >
          <span className="font-bold">{option.icon}</span>
          {option.label}
        </button>
      ))}
    </div>
  );
};

const StatusRow: React.FC<{ tone: 'warn' | 'info'; action?: React.ReactNode; children: React.ReactNode }> = ({ tone, action, children }) => (
  <div
    role="status"
    className={cx(
      'flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl px-3 py-2 text-sm ring-1',
      tone === 'warn' ? 'bg-rose-500/10 text-rose-100 ring-rose-400/30' : 'bg-sky-400/10 text-sky-100 ring-sky-400/25',
    )}
  >
    <span className="min-w-0 flex-1">{children}</span>
    {action && <span className="flex shrink-0 gap-2">{action}</span>}
  </div>
);

/** Time left for me to move (online), as a shrinking bar. */
const TurnTimer: React.FC<{ deadline: string; turnSeconds: number; className?: string }> = ({ deadline, turnSeconds, className }) => {
  const { clockOffset } = useV2();
  const left = useCountdown(deadline, clockOffset, 250);
  const fraction = Math.max(0, Math.min(1, left / (turnSeconds * 1000)));
  const low = left < 10_000;
  return (
    <div className={cx('flex items-center gap-2', className)} role="timer" aria-label={`${Math.ceil(left / 1000)}s`}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div
          className={cx('h-full rounded-full transition-[width] duration-300 ease-linear', low ? 'bg-rose-500' : 'bg-amber-300')}
          style={{ width: `${fraction * 100}%` }}
        />
      </div>
      <span className={cx('w-7 text-right font-mono text-xs font-bold tabular-nums', low ? 'text-rose-300' : 'text-gray-300')}>{Math.ceil(left / 1000)}</span>
    </div>
  );
};

const OpeningMeter: React.FC<{ points: number }> = ({ points }) => {
  const { t } = useV2Text();
  const ok = points >= OPEN_POINTS;
  return (
    <div className="flex min-w-[9rem] flex-1 items-center gap-2 sm:max-w-[16rem]">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div
          className={cx('h-full rounded-full transition-[width] duration-300', ok ? 'bg-emerald-400' : 'bg-amber-400')}
          style={{ width: `${Math.min(100, (points / OPEN_POINTS) * 100)}%` }}
        />
      </div>
      <span className={cx('shrink-0 text-[11px] font-bold tabular-nums', ok ? 'text-emerald-300' : 'text-amber-200')}>
        {ok ? t('karta.opening_ok', { points }) : t('karta.opening', { points })}
      </span>
    </div>
  );
};

const Scoreboard: React.FC<{ view: KartaView; names: string[]; mySeat: number | null }> = ({ view, names, mySeat }) => {
  const { t } = useV2Text();
  const limit = view.rules.limit;
  return (
    <ul className="mt-3 space-y-2 border-t border-white/5 pt-3">
      {view.seats.map((s, seat) => (
        <li key={seat} className={cx('text-sm', (s.out || s.left) && 'opacity-50')}>
          <div className="flex items-center justify-between gap-2">
            <span className={cx('truncate', seat === mySeat ? 'font-semibold text-amber-200' : 'text-gray-200')}>{names[seat]}</span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-gray-300">
              {s.score} / {limit}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className={cx('h-full rounded-full', s.score >= limit ? 'bg-rose-500' : s.score >= limit * 0.75 ? 'bg-amber-400' : 'bg-emerald-400')}
              style={{ width: `${Math.min(100, (s.score / limit) * 100)}%` }}
            />
          </div>
          {(s.out || s.left) && <p className="mt-0.5 text-[11px] text-rose-300">{t(s.left ? 'karta.left' : 'karta.round.eliminated')}</p>}
        </li>
      ))}
    </ul>
  );
};

// --- Results ---

export function resultTitle(t: T, view: KartaView, names: string[], mySeat: number | null): string {
  const winners = view.result?.winners ?? [];
  if (mySeat !== null && winners.includes(mySeat)) return t(winners.length > 1 ? 'karta.result.you_share' : 'karta.result.you_win');
  if (winners.length === 0) return t('karta.result.closed');
  if (winners.length === 1) return t('karta.result.wins', { name: names[winners[0]] ?? '—' });
  return t('karta.result.share', { names: winners.map((w) => names[w] ?? '—').join(', ') });
}

const ResultOverlay: React.FC<{
  view: KartaView;
  round: RoundResult | null;
  names: string[];
  mySeat: number | null;
  deadline?: string | null;
  onNextRound?: () => void;
  onHide: () => void;
  coins?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ view, round, names, mySeat, deadline, onNextRound, onHide, coins, children }) => {
  const { t } = useV2Text();
  const over = view.phase === 'over';
  const won = over && mySeat !== null && !!view.result?.winners.includes(mySeat);
  // The round shown is the one that just ended (a game can also end without one: everyone else left).
  const showRound = round && round.round === view.round ? round : null;
  let heading: string;
  if (over) heading = resultTitle(t, view, names, mySeat);
  else if (showRound?.winner != null) heading = showRound.winner === mySeat ? t('karta.round.you_out') : t('karta.round.went_out', { name: names[showRound.winner] ?? '—' });
  else heading = t('karta.round.over', { round: view.round });
  const sub = over
    ? t(`karta.result.reason.${view.result?.reason ?? 'out'}`)
    : showRound?.clean
      ? t('karta.round.clean')
      : showRound?.winner == null
        ? t('karta.round.blocked')
        : t('karta.round.over', { round: view.round });

  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto rounded-[2rem] bg-black/60 p-3 backdrop-blur-[2px] animate-fade-in sm:items-center sm:rounded-[3rem]">
      <div
        role="dialog"
        aria-label={heading}
        className={cx('w-full max-w-lg rounded-2xl bg-gray-900/95 p-4 text-center shadow-2xl ring-1 animate-pop-in sm:p-5', won ? 'ring-amber-400/60' : 'ring-white/15')}
      >
        <div className="mx-auto flex w-fit -space-x-3 text-[10px]" aria-hidden="true">
          <PlayingCard card={13 + 12} className="-rotate-12" />
          <PlayingCard card={104} className="z-10 -translate-y-1" />
          <PlayingCard card={0} className="rotate-12" />
        </div>
        <h2 className={cx('mt-3 font-display text-2xl font-extrabold', won ? 'text-amber-300' : 'text-white')}>{heading}</h2>
        <p className="mt-0.5 text-sm text-gray-300">{sub}</p>
        {showRound?.clean && over && <p className="text-sm font-semibold text-amber-200">{t('karta.round.clean')}</p>}
        {coins && <div className="mt-3 flex justify-center">{coins}</div>}

        {showRound && (
          <div className="mt-4 overflow-x-auto rounded-xl text-left ring-1 ring-white/10">
            <table className="w-full min-w-[20rem] text-sm">
              <thead className="bg-white/[0.04] text-[11px] tracking-wide text-gray-400 uppercase">
                <tr>
                  <th className="px-2.5 py-1.5 font-semibold">{t('karta.round.player')}</th>
                  <th className="px-2.5 py-1.5 font-semibold">{t('karta.round.left')}</th>
                  <th className="px-2.5 py-1.5 text-right font-semibold">{t('karta.round.penalty')}</th>
                  {view.rules.format === 'elimination' && <th className="px-2.5 py-1.5 text-right font-semibold">{t('karta.round.total')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {showRound.penalties.map((penalty, seat) =>
                  penalty === null ? null : (
                    <tr key={seat} className={cx(seat === showRound.winner && 'bg-amber-400/[0.07]')}>
                      <td className="px-2.5 py-1.5">
                        <span className={cx('font-semibold', seat === mySeat ? 'text-amber-200' : 'text-gray-100')}>{names[seat]}</span>
                        {seat === showRound.winner && <span className="ml-1">🏆</span>}
                        {showRound.eliminated.includes(seat) && (
                          <Badge tone="red" className="ml-1.5">
                            {t('karta.round.eliminated')}
                          </Badge>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5">
                        {showRound.hands[seat].length > 0 ? (
                          <span className="inline-flex text-[8px]">
                            {showRound.hands[seat].slice(0, 14).map((card, i, all) => (
                              <PlayingCard key={card} card={card} rules={view.rules} compact={i < all.length - 1} className={cx(i > 0 && '-ml-[2.6em]')} />
                            ))}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-500">—</span>
                        )}
                        {view.rules.mode === 'konker' && penalty === 100 && seat !== showRound.winner && (
                          <span className="ml-1 text-[11px] text-rose-300">{t('karta.round.never_opened')}</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-gray-200">{penalty}</td>
                      {view.rules.format === 'elimination' && (
                        <td className="px-2.5 py-1.5 text-right font-mono font-bold tabular-nums text-white">{showRound.totals[seat]}</td>
                      )}
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2">
          {!over &&
            (onNextRound ? (
              <Button variant="primary" onClick={onNextRound}>
                {t('karta.round.next')}
              </Button>
            ) : deadline ? (
              <NextRoundCountdown deadline={deadline} />
            ) : null)}
          {over && children}
        </div>
        <button type="button" onClick={onHide} className="mt-3 text-xs font-semibold text-gray-400 underline-offset-2 hover:text-white hover:underline">
          {t('dama.result.view_board')}
        </button>
      </div>
    </div>
  );
};

const NextRoundCountdown: React.FC<{ deadline: string }> = ({ deadline }) => {
  const { t } = useV2Text();
  const { clockOffset } = useV2();
  const left = useCountdown(deadline, clockOffset, 250);
  return <p className="rounded-xl bg-white/[0.04] px-3 py-2 text-sm text-gray-300 ring-1 ring-white/10">{t('karta.round.next_in', { seconds: Math.max(0, Math.ceil(left / 1000)) })}</p>;
};

export default KartaTable;
