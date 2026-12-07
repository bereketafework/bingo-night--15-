// The Dama board: wooden squares, bottle-cap pieces and every way to move them.
//   - tap a piece, then a highlighted square (or drag the piece there);
//   - chain captures: tap the final square, or each landing square in turn;
//   - the keyboard works too (arrow keys move between squares, Enter selects).
// Moves animate square by square, captured caps fade out as they are jumped,
// and the last move stays visible. With move guides on (the default), legal
// targets, the path under the pointer and the captures-to-be are shown too; with
// guides off the player has to find the moves, and a wrong tap is pointed out.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DamaBoardState } from '../../../shared/dama/match';
import {
  type DamaAction,
  type DamaMove,
  type DamaMoveRecord,
  type Side,
  PLAYABLE,
  colOf,
  generateMoves,
  isKing,
  isPlayable,
  rowOf,
  sideOf,
  squareName,
} from '../../../shared/dama/rules';
import { cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { Cap } from './Cap';

const startsWith = (path: readonly number[], prefix: readonly number[]) => prefix.every((value, i) => path[i] === value);

function commonPrefix(paths: number[][]): number[] {
  const out: number[] = [];
  for (let i = 0; paths.every((p) => i < p.length && p[i] === paths[0][i]); i++) out.push(paths[0][i]);
  return out;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Where a square is drawn (column x, row y from the top-left) for the given side at the bottom. */
const toScreen = (square: number, bottom: Side) =>
  bottom === 'light' ? { x: colOf(square), y: rowOf(square) } : { x: 7 - colOf(square), y: 7 - rowOf(square) };
const fromScreen = (x: number, y: number, bottom: Side) => (bottom === 'light' ? y * 8 + x : (7 - y) * 8 + (7 - x));

/** True when `next` is exactly `prev` with `last` applied (then the change can be animated). */
function follows(prev: number[], next: number[], last: DamaMoveRecord): boolean {
  if (last.kind === 'huff') {
    const square = last.path[0];
    return prev[square] !== 0 && PLAYABLE.every((s) => next[s] === (s === square ? 0 : prev[s]));
  }
  const from = last.path[0];
  const to = last.path[last.path.length - 1];
  const id = prev[from];
  if (!id) return false;
  return PLAYABLE.every((s) => next[s] === (s === to ? id : s === from || last.captures.includes(s) ? 0 : prev[s]));
}

export interface DamaBoardProps {
  state: DamaBoardState;
  /** The side drawn at the bottom. */
  orientation: Side;
  /** Sides the viewer may move (empty: watch only). */
  controls: Side[];
  /** Ignore input (a move is on its way to the server, the computer is thinking...). */
  busy?: boolean;
  onAction: (action: DamaAction) => void;
  /** A suggested move to highlight. */
  hint?: DamaAction | null;
  coordinates?: boolean;
  /** Huff rule: the opponent piece picked for removal (the parent asks to confirm). */
  huffTarget: number | null;
  onHuffTarget: (square: number | null) => void;
  /** Show legal targets, path previews and capture marks (default true). */
  guides?: boolean;
  className?: string;
}

interface Motion {
  id: number;
  square: number;
  ms: number;
}

const DamaBoard: React.FC<DamaBoardProps> = ({
  state,
  orientation,
  controls,
  busy,
  onAction,
  hint,
  coordinates = true,
  huffTarget,
  onHuffTarget,
  guides = true,
  className,
}) => {
  const { t } = useV2Text();
  const boardRef = useRef<HTMLDivElement>(null);
  const pieceRefs = useRef(new Map<number, HTMLDivElement>());
  const squareRefs = useRef(new Map<number, HTMLButtonElement>());

  // --- What is on screen: it trails `state` while a move animates ---
  const stateKey = `${state.ids.join(',')}|${state.board.join(',')}`;
  const [shown, setShown] = useState(() => ({ board: state.board, ids: state.ids }));
  const [motion, setMotion] = useState<Motion | null>(null);
  const [fading, setFading] = useState<ReadonlySet<number>>(() => new Set());
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** A move that was dragged into place lands without replaying it. */
  const instantRef = useRef<string | null>(null);

  useEffect(() => {
    const prev = shownRef.current;
    const next = { board: state.board, ids: state.ids };
    const last = state.last;
    const timers: number[] = [];
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      setMotion(null);
      setFading(new Set());
      setShown(next);
    };
    const instant = last && last.kind === 'move' && instantRef.current === last.path.join(',');
    instantRef.current = null;
    if (!last || instant || prefersReducedMotion() || !follows(prev.ids, state.ids, last)) {
      finish();
      return;
    }
    if (last.kind === 'huff') {
      setFading(new Set([prev.ids[last.path[0]]]));
      timers.push(window.setTimeout(finish, 300));
    } else {
      const id = prev.ids[last.path[0]];
      let step = 1;
      const advance = () => {
        if (cancelled) return;
        if (step >= last.path.length) {
          timers.push(window.setTimeout(finish, 60));
          return;
        }
        const from = last.path[step - 1];
        const to = last.path[step];
        const ms = Math.min(380, 130 + Math.abs(rowOf(to) - rowOf(from)) * 45);
        setMotion({ id, square: to, ms });
        const captured = last.captures[step - 1];
        timers.push(
          window.setTimeout(() => {
            if (captured !== undefined && prev.ids[captured]) setFading((current) => new Set(current).add(prev.ids[captured]));
            step++;
            advance();
          }, ms),
        );
      };
      advance();
    }
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
    // Re-run only when the position really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey]);

  const animating = motion !== null || fading.size > 0;

  // --- Legal moves and the current selection ---
  const controlKey = controls.join(',');
  const moves = useMemo(
    () => (!state.result && controls.includes(state.turn) ? generateMoves(state.board, state.turn, state.rules) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stateKey, state.turn, state.result, state.rules, controlKey],
  );
  const canAct = !busy && !animating && moves.length > 0 && !state.result;
  const movable = useMemo(() => new Set(moves.map((m) => m.path[0])), [moves]);
  const capturing = moves.length > 0 && moves[0].captures.length > 0;
  const mustCapture = capturing && state.rules.capture === 'forced';

  const [path, setPath] = useState<number[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    setPath([]);
    setHover(null);
  }, [stateKey]);
  // When only one piece can move, pick it up for the player (a guide: not without guides).
  useEffect(() => {
    if (guides && canAct && movable.size === 1 && huffTarget === null) setPath((current) => (current.length ? current : [...movable]));
  }, [guides, canAct, movable, huffTarget]);

  // Without guides, a tap that is not a legal move flashes the square and says why.
  const [wrong, setWrong] = useState<{ square: number; key: number; capture: boolean } | null>(null);
  const flagWrong = (square: number) => {
    if (!guides) setWrong({ square, key: Date.now(), capture: mustCapture });
  };
  useEffect(() => {
    if (!wrong) return;
    const id = window.setTimeout(() => setWrong(null), 1400);
    return () => window.clearTimeout(id);
  }, [wrong]);
  useEffect(() => setWrong(null), [stateKey]);

  const candidates = useMemo(() => (path.length ? moves.filter((m) => startsWith(m.path, path)) : []), [moves, path]);
  const nextSteps = useMemo(
    () => new Set(candidates.filter((m) => m.path.length > path.length).map((m) => m.path[path.length])),
    [candidates, path.length],
  );
  const finals = useMemo(() => {
    const map = new Map<number, DamaMove[]>();
    for (const m of candidates) {
      if (m.path.length <= path.length) continue;
      const end = m.path[m.path.length - 1];
      map.set(end, [...(map.get(end) ?? []), m]);
    }
    return map;
  }, [candidates, path.length]);

  const submit = (move: DamaMove, instant = false) => {
    if (instant) instantRef.current = move.path.join(',');
    setPath([]);
    setHover(null);
    onAction({ kind: 'move', path: move.path });
  };

  /** Moves the selection along: one landing square, or straight to a final square. */
  const goTo = (square: number, from: number[], instant = false): boolean => {
    const options = from.length ? moves.filter((m) => startsWith(m.path, from)) : [];
    const viaStep = options.filter((m) => m.path[from.length] === square);
    if (viaStep.length > 0) {
      const next = [...from, square];
      const exact = viaStep.find((m) => m.path.length === next.length);
      if (exact && viaStep.length === 1) submit(exact, instant);
      else setPath(next);
      return true;
    }
    const ending = options.filter((m) => m.path.length > from.length && m.path[m.path.length - 1] === square);
    if (ending.length === 1) {
      submit(ending[0], instant);
      return true;
    }
    if (ending.length > 1) {
      setPath(commonPrefix(ending.map((m) => m.path)));
      return true;
    }
    return false;
  };

  const selectable = (square: number) => movable.has(square) && !(path.length > 1 && nextSteps.has(square));

  const clickSquare = (square: number) => {
    if (!canAct && !(state.huffable.length > 0 && controls.includes(state.turn) && !busy)) return;
    if (state.huffable.includes(square)) {
      onHuffTarget(huffTarget === square ? null : square);
      setPath([]);
      return;
    }
    if (huffTarget !== null) onHuffTarget(null);
    if (!canAct) return;
    if (selectable(square)) {
      if (path.length === 1 && path[0] === square) {
        if (movable.size > 1) setPath([]);
        return;
      }
      setPath([square]);
      return;
    }
    if (path.length > 0 && goTo(square, path)) return;
    if (path.length > 0 || sideOf(state.board[square]) === state.turn) flagWrong(square);
    setPath(guides && movable.size === 1 ? [...movable] : []);
  };

  // --- Pointer input: taps and drags are handled on the board itself ---
  const drag = useRef<{ pointerId: number; square: number; id: number; x: number; y: number; moved: boolean; wasSelected: boolean } | null>(null);

  const squareFromPoint = (clientX: number, clientY: number): number | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const square = fromScreen(x, y, orientation);
    return isPlayable(square) ? square : null;
  };

  const resetDragVisual = (id: number) => {
    const el = pieceRefs.current.get(id);
    if (!el) return;
    el.classList.remove('is-dragging');
    el.style.translate = '';
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const square = squareFromPoint(e.clientX, e.clientY);
    if (square === null) return;
    const id = shown.ids[square];
    if (canAct && selectable(square) && id) {
      const wasSelected = path.length === 1 && path[0] === square;
      if (!wasSelected) setPath([square]);
      drag.current = { pointerId: e.pointerId, square, id, x: e.clientX, y: e.clientY, moved: false, wasSelected };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      drag.current = { pointerId: e.pointerId, square, id: 0, x: e.clientX, y: e.clientY, moved: false, wasSelected: false };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId || !d.id) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    const el = pieceRefs.current.get(d.id);
    if (el) {
      el.classList.add('is-dragging');
      el.style.translate = `${dx}px ${dy}px`;
    }
    setHover(squareFromPoint(e.clientX, e.clientY));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.pointerId !== e.pointerId) return;
    if (d.id) resetDragVisual(d.id);
    if (d.moved) {
      const target = squareFromPoint(e.clientX, e.clientY);
      if (target !== null && target !== d.square) {
        const from = path.length && path[0] === d.square ? path : [d.square];
        if (!goTo(target, from, true)) flagWrong(target);
      }
      return;
    }
    // A tap. Pressing an unselected piece already selected it.
    if (d.id && !d.wasSelected) return;
    clickSquare(d.square);
  };

  const onPointerCancel = () => {
    if (drag.current?.id) resetDragVisual(drag.current.id);
    drag.current = null;
  };

  // --- Keyboard: a roving focus over the playing squares ---
  const [focusSquare, setFocusSquare] = useState<number>(() => PLAYABLE[PLAYABLE.length - 1]);
  const keyboardMove = useRef(false);
  useEffect(() => {
    if (!keyboardMove.current) return;
    keyboardMove.current = false;
    squareRefs.current.get(focusSquare)?.focus();
  }, [focusSquare]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setPath([]);
      onHuffTarget(null);
      return;
    }
    const { x, y } = toScreen(focusSquare, orientation);
    let nx = x;
    let ny = y;
    if (e.key === 'ArrowLeft') nx = x - 2;
    else if (e.key === 'ArrowRight') nx = x + 2;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      ny = y + (e.key === 'ArrowUp' ? -1 : 1);
      nx = x + 1 <= 7 && isPlayable(fromScreen(x + 1, ny, orientation)) ? x + 1 : x - 1;
    } else return;
    e.preventDefault();
    if (nx < 0 || nx > 7 || ny < 0 || ny > 7) return;
    const next = fromScreen(nx, ny, orientation);
    if (!isPlayable(next)) return;
    keyboardMove.current = true;
    setFocusSquare(next);
  };

  // --- What to draw ---
  const previewPath = useMemo(() => {
    if (!guides || hover === null || path.length === 0) return null;
    const viaStep = candidates.find((m) => m.path[path.length] === hover);
    if (viaStep) return { path: [...path, hover], captures: viaStep.captures.slice(0, path.length) };
    const ending = finals.get(hover);
    if (ending && ending.length === 1) return { path: ending[0].path, captures: ending[0].captures };
    return null;
  }, [guides, hover, path, candidates, finals]);
  const visitedCaptures = useMemo(() => {
    if (!guides || path.length < 2 || candidates.length === 0) return [];
    return candidates[0].captures.slice(0, path.length - 1);
  }, [guides, path, candidates]);

  const last = state.last;
  const lastSquares = new Set(last && !animating ? last.path : []);
  const hintPath = hint?.kind === 'move' ? hint.path : null;
  const hintSquares = new Set(hintPath ? [hintPath[0], hintPath[hintPath.length - 1]] : []);
  const glowing = new Set(guides && canAct && path.length === 0 && capturing ? moves.map((m) => m.path[0]) : []);
  const youMayHuff = controls.includes(state.turn) && !state.result;

  const sideName = (side: Side) => t(`dama.side.${side}`);
  const center = (square: number) => {
    const { x, y } = toScreen(square, orientation);
    return `${x + 0.5},${y + 0.5}`;
  };

  const pieces: { id: number; square: number; piece: number }[] = [];
  for (const square of PLAYABLE) {
    const id = shown.ids[square];
    if (id) pieces.push({ id, square, piece: shown.board[square] });
  }
  pieces.sort((a, b) => a.id - b.id);

  return (
    <div className={cx('dama-frame relative mx-auto aspect-square w-full rounded-[1.1rem] p-[4%] select-none', className)}>
      {coordinates && (
        <>
          <div className="pointer-events-none absolute inset-x-[4%] bottom-0 grid h-[4%] grid-cols-8 text-center font-mono text-[clamp(8px,1.5vw,12px)] leading-none font-semibold text-amber-100/60">
            {Array.from({ length: 8 }, (_, x) => (
              <span key={x} className="self-center">
                {'abcdefgh'[orientation === 'light' ? x : 7 - x]}
              </span>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-y-[4%] left-0 grid w-[4%] grid-rows-8 text-center font-mono text-[clamp(8px,1.5vw,12px)] leading-none font-semibold text-amber-100/60">
            {Array.from({ length: 8 }, (_, y) => (
              <span key={y} className="self-center">
                {orientation === 'light' ? 8 - y : y + 1}
              </span>
            ))}
          </div>
        </>
      )}

      <div
        ref={boardRef}
        role="grid"
        aria-label={t('dama.board_label', { side: sideName(orientation) })}
        className="relative size-full overflow-hidden rounded-[3px] shadow-[0_0_0_2px_rgb(0_0_0/0.45),0_2px_10px_rgb(0_0_0/0.5)]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
      >
        <div className="grid size-full grid-cols-8 grid-rows-8">
          {Array.from({ length: 64 }, (_, index) => {
            const x = index % 8;
            const y = Math.floor(index / 8);
            const square = fromScreen(x, y, orientation);
            if (!isPlayable(square)) return <div key={index} className="dama-sq-light" />;

            const piece = state.board[square];
            const owner = sideOf(piece);
            const selected = path[0] === square;
            const isTarget = guides && (nextSteps.has(square) || finals.has(square));
            const isFinal = finals.has(square);
            const visited = path.indexOf(square) > 0;
            const grabbable = canAct && selectable(square);
            const label = piece
              ? t('dama.square.piece', {
                  square: squareName(square),
                  side: sideName(owner!),
                  piece: t(isKing(piece) ? 'dama.piece.king' : 'dama.piece.man'),
                })
              : t('dama.square.empty', { square: squareName(square) });
            const extra = isTarget ? `, ${t('dama.square.target')}` : state.huffable.includes(square) && youMayHuff ? `, ${t('dama.square.huffable')}` : '';

            return (
              <button
                key={index}
                ref={(el) => {
                  if (el) squareRefs.current.set(square, el);
                  else squareRefs.current.delete(square);
                }}
                type="button"
                role="gridcell"
                tabIndex={focusSquare === square ? 0 : -1}
                aria-label={label + extra}
                aria-selected={selected}
                onClick={(e) => {
                  // Mouse and touch are handled by the pointer events above; this is the keyboard.
                  if (e.detail === 0) clickSquare(square);
                }}
                onFocus={() => setFocusSquare(square)}
                onPointerEnter={() => setHover(square)}
                onPointerLeave={() => setHover((current) => (current === square ? null : current))}
                className={cx(
                  'dama-sq-dark relative outline-none focus-visible:z-10 focus-visible:shadow-[inset_0_0_0_3px_rgb(125_211_252)]',
                  grabbable && 'cursor-grab touch-none',
                  isTarget && 'cursor-pointer',
                  state.huffable.includes(square) && youMayHuff && 'cursor-pointer',
                )}
              >
                {lastSquares.has(square) && <span className="absolute inset-0 bg-amber-300/25" />}
                {hintSquares.has(square) && <span className="absolute inset-[4%] rounded-sm ring-[3px] ring-emerald-300/90 ring-inset" />}
                {selected && <span className="absolute inset-0 bg-amber-200/20 shadow-[inset_0_0_0_3px_rgb(252_211_77/0.9)]" />}
                {visited && <span className="absolute inset-[38%] rounded-full bg-amber-300/80" />}
                {wrong?.square === square && <span key={wrong.key} className="absolute inset-0 animate-dama-wrong bg-rose-500/40" />}
                {isTarget && (
                  <span
                    className={cx(
                      'absolute rounded-full transition-transform',
                      capturing
                        ? 'inset-[14%] shadow-[inset_0_0_0_3px_rgb(252_211_77/0.85)]'
                        : 'inset-[36%] bg-amber-100/75 shadow-[0_1px_3px_rgb(0_0_0/0.5)]',
                      !nextSteps.has(square) && isFinal && 'opacity-60',
                      hover === square && 'scale-110 bg-amber-200/30',
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Pieces */}
        <div className="pointer-events-none absolute inset-0">
          {pieces.map(({ id, square, piece }) => {
            const at = motion?.id === id ? motion.square : square;
            const { x, y } = toScreen(at, orientation);
            const side = sideOf(piece)!;
            const selected = path[0] === square && !animating;
            const huffable = youMayHuff && state.huffable.includes(square) && !animating;
            const ring = huffable
              ? huffTarget === square
                ? 'shadow-[0_0_0_3px_rgb(251_113_133)] bg-rose-500/25'
                : 'shadow-[0_0_0_3px_rgb(251_113_133/0.9)] animate-dama-pulse'
              : glowing.has(square)
                ? mustCapture
                  ? 'shadow-[0_0_0_3px_rgb(252_211_77/0.95),0_0_14px_rgb(252_211_77/0.6)] animate-dama-pulse'
                  : 'shadow-[0_0_0_2px_rgb(252_211_77/0.6)]'
                : hintPath && hintPath[0] === square
                  ? 'shadow-[0_0_0_3px_rgb(110_231_183)] animate-dama-pulse'
                  : null;
            return (
              <div
                key={id}
                ref={(el) => {
                  if (el) pieceRefs.current.set(id, el);
                  else pieceRefs.current.delete(id);
                }}
                className="dama-piece"
                style={
                  {
                    transform: `translate(${x * 100}%, ${y * 100}%)`,
                    zIndex: motion?.id === id ? 30 : selected ? 20 : 10,
                    '--dama-ms': motion?.id === id ? `${motion.ms}ms` : undefined,
                  } as React.CSSProperties
                }
              >
                <div className="absolute inset-[7%]">
                  {ring && <span className={cx('absolute -inset-[5%] rounded-full', ring)} />}
                  <Cap side={side} king={isKing(piece)} lifted={selected || motion?.id === id} fading={fading.has(id)} />
                </div>
              </div>
            );
          })}
        </div>

        {wrong && (
          <div key={wrong.key} className="pointer-events-none absolute inset-x-0 top-[5%] z-40 flex justify-center px-3" role="status">
            <span className="rounded-full bg-gray-950/90 px-3 py-1 text-xs font-semibold text-rose-200 shadow-lg ring-1 ring-rose-400/40 sm:text-sm">
              {t(wrong.capture ? 'dama.guides.must_capture' : 'dama.guides.illegal')}
            </span>
          </div>
        )}

        {/* Paths: the last move, a preview of the move under the pointer, and a hint */}
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 8 8" aria-hidden="true">
          <defs>
            <marker id="dama-arrow-hint" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto">
              <path d="M0 0 L10 5 L0 10 z" fill="rgb(110 231 183)" />
            </marker>
          </defs>
          {last && last.kind === 'move' && last.path.length > 2 && !animating && !previewPath && (
            <polyline
              points={last.path.map(center).join(' ')}
              fill="none"
              stroke="rgb(252 211 77)"
              strokeOpacity="0.55"
              strokeWidth="0.07"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {path.length > 1 && (
            <polyline
              points={path.map(center).join(' ')}
              fill="none"
              stroke="rgb(252 211 77)"
              strokeWidth="0.09"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {previewPath && (
            <polyline
              points={previewPath.path.map(center).join(' ')}
              fill="none"
              stroke="rgb(254 243 199)"
              strokeOpacity="0.9"
              strokeWidth="0.08"
              strokeDasharray="0.18 0.14"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {[...new Set([...(previewPath?.captures ?? []), ...visitedCaptures])].map((square) => {
            const { x, y } = toScreen(square, orientation);
            return (
              <g key={`x${square}`} stroke="rgb(244 63 94)" strokeWidth="0.11" strokeLinecap="round">
                <line x1={x + 0.3} y1={y + 0.3} x2={x + 0.7} y2={y + 0.7} />
                <line x1={x + 0.7} y1={y + 0.3} x2={x + 0.3} y2={y + 0.7} />
              </g>
            );
          })}
          {hintPath && (
            <polyline
              points={hintPath.map(center).join(' ')}
              fill="none"
              stroke="rgb(110 231 183)"
              strokeWidth="0.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd="url(#dama-arrow-hint)"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

export default DamaBoard;
