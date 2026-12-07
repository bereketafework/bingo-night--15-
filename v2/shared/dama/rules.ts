// Ethiopian Dama (ዳማ): diagonal draughts on the 32 dark squares of an 8x8 board,
// in its two traditional modes:
//   Egiregna (እግረኛ, "foot soldier"): kings step one square; men move and capture forward only.
//   Tankegna (ታንከኛ, "tank"): flying kings slide and capture along whole diagonals.
// Shared by the server (authoritative online matches) and the client (local games,
// the computer opponent and move hints), so both always agree on what is legal.
//
// Board: 64 cells, index = row * 8 + col, row 0 at the top. Light starts on rows 5-7,
// moves up and plays first; dark starts on rows 0-2 and moves down. Only the dark
// squares (row + col odd) are used, so a1 (bottom left) is a playing square.
//
// Rules that every table agrees on, as implemented here:
//   - men step one square diagonally forward; capturing is a jump over an adjacent
//     enemy piece onto the empty square behind it;
//   - a capture continues from the landing square while another capture is possible
//     (chain capture); captured pieces leave the board when the move ends and cannot
//     be jumped twice;
//   - a man that ends on the far row is crowned. In Tankegna a man that reaches the far
//     row in the middle of a chain is crowned at once and keeps capturing as a king;
//     in Egiregna the move ends there (its men cannot capture backward anyway);
//   - you win when your opponent has no pieces left or no legal move.
// House rules (chosen before the game, see DamaRules) cover what varies by table.

export type Side = 'light' | 'dark';
export type DamaMode = 'egiregna' | 'tankegna';
/** forced: a capture must be taken. huff: it may be skipped, but the opponent may then remove a piece that could have captured. */
export type CaptureRule = 'forced' | 'huff';

export interface DamaRules {
  mode: DamaMode;
  capture: CaptureRule;
  /** Egiregna house rule: men may capture kings (traditionally only a king takes a king). Always true in Tankegna. */
  menCaptureKings: boolean;
  /** Tankegna house rule: men may capture backward. Always false in Egiregna. */
  menCaptureBackward: boolean;
}

export const DAMA_MODES: DamaMode[] = ['egiregna', 'tankegna'];

export const DEFAULT_RULES: Record<DamaMode, DamaRules> = {
  egiregna: { mode: 'egiregna', capture: 'forced', menCaptureKings: false, menCaptureBackward: false },
  tankegna: { mode: 'tankegna', capture: 'forced', menCaptureKings: true, menCaptureBackward: true },
};

/** Validates rules from untrusted input; returns null when the mode is unknown. Options that do not apply to the mode are fixed. */
export function normalizeRules(input: unknown): DamaRules | null {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const mode = raw.mode === 'egiregna' || raw.mode === 'tankegna' ? raw.mode : null;
  if (!mode) return null;
  const capture: CaptureRule = raw.capture === 'huff' ? 'huff' : 'forced';
  return mode === 'egiregna'
    ? { mode, capture, menCaptureKings: raw.menCaptureKings === true, menCaptureBackward: false }
    : { mode, capture, menCaptureKings: true, menCaptureBackward: raw.menCaptureBackward !== false };
}

// --- Pieces and squares ---

export const EMPTY = 0;
export const LIGHT_MAN = 1;
export const LIGHT_KING = 2;
export const DARK_MAN = -1;
export const DARK_KING = -2;

export const other = (side: Side): Side => (side === 'light' ? 'dark' : 'light');
export const sideOf = (piece: number): Side | null => (piece > 0 ? 'light' : piece < 0 ? 'dark' : null);
export const isKing = (piece: number): boolean => piece === LIGHT_KING || piece === DARK_KING;
export const owns = (side: Side, piece: number): boolean => (side === 'light' ? piece > 0 : piece < 0);
const isEnemy = (side: Side, piece: number): boolean => (side === 'light' ? piece < 0 : piece > 0);
const kingOf = (side: Side) => (side === 'light' ? LIGHT_KING : DARK_KING);

export const rowOf = (square: number) => square >> 3;
export const colOf = (square: number) => square & 7;
export const isPlayable = (square: number) => square >= 0 && square < 64 && (rowOf(square) + colOf(square)) % 2 === 1;
export const PLAYABLE: number[] = Array.from({ length: 64 }, (_, i) => i).filter(isPlayable);
export const promotionRow = (side: Side) => (side === 'light' ? 0 : 7);

/** "a1".."h8" as seen from light's side (a1 bottom left). */
export const squareName = (square: number) => `${'abcdefgh'[colOf(square)]}${8 - rowOf(square)}`;

// Directions: 0 up-left, 1 up-right, 2 down-left, 3 down-right ("up" = toward row 0).
const DIRECTIONS: [number, number][] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];
const ALL_DIRS = [0, 1, 2, 3];
const FORWARD: Record<Side, number[]> = { light: [0, 1], dark: [2, 3] };

/** RAYS[square][direction]: the squares from `square` to the board edge, nearest first. */
const RAYS: number[][][] = Array.from({ length: 64 }, (_, square) =>
  DIRECTIONS.map(([dr, dc]) => {
    const ray: number[] = [];
    let r = rowOf(square) + dr;
    let c = colOf(square) + dc;
    while (r >= 0 && r < 8 && c >= 0 && c < 8) {
      ray.push(r * 8 + c);
      r += dr;
      c += dc;
    }
    return ray;
  }),
);

export function initialBoard(): number[] {
  const board = new Array<number>(64).fill(EMPTY);
  for (const square of PLAYABLE) {
    const row = rowOf(square);
    if (row <= 2) board[square] = DARK_MAN;
    else if (row >= 5) board[square] = LIGHT_MAN;
  }
  return board;
}

export function countPieces(board: ArrayLike<number>, side: Side): { men: number; kings: number; total: number } {
  let men = 0;
  let kings = 0;
  for (const square of PLAYABLE) {
    const piece = board[square];
    if (!owns(side, piece)) continue;
    if (isKing(piece)) kings++;
    else men++;
  }
  return { men, kings, total: men + kings };
}

// --- Move generation ---

export interface DamaMove {
  /** The start square, then every square the piece lands on. */
  path: number[];
  /** Squares of the captured pieces, in the order they were jumped. */
  captures: number[];
  /** The man is crowned by this move. */
  crown: boolean;
}

type Board = number[] | Int8Array;

const canTake = (rules: DamaRules, attackerIsKing: boolean, target: number) =>
  attackerIsKing || rules.menCaptureKings || rules.mode !== 'egiregna' || !isKing(target);

/** Explores capture chains from `at`; returns true when at least one further capture was made. */
function captureChains(
  board: Board,
  rules: DamaRules,
  side: Side,
  at: number,
  king: boolean,
  crowned: boolean,
  path: number[],
  captured: number[],
  out: DamaMove[],
): boolean {
  const flying = king && rules.mode === 'tankegna';
  const dirs = king || (rules.mode === 'tankegna' && rules.menCaptureBackward) ? ALL_DIRS : FORWARD[side];
  let extended = false;

  for (const dir of dirs) {
    const ray = RAYS[at][dir];
    let i = 0;
    if (flying) while (i < ray.length && board[ray[i]] === EMPTY) i++;
    if (i >= ray.length - 1) continue; // no piece in reach, or nothing behind it
    const over = ray[i];
    const target = board[over];
    // Captured pieces stay on the board until the move ends: they block and cannot be taken twice.
    if (!isEnemy(side, target) || captured.includes(over) || !canTake(rules, king, target)) continue;

    const landings: number[] = [];
    for (let j = i + 1; j < ray.length && board[ray[j]] === EMPTY; j++) {
      landings.push(ray[j]);
      if (!flying) break;
    }
    if (landings.length === 0) continue;
    extended = true;
    captured.push(over);

    if (!flying) {
      const land = landings[0];
      path.push(land);
      const reachesCrown = !king && rowOf(land) === promotionRow(side);
      if (reachesCrown && rules.mode === 'egiregna') {
        out.push({ path: [...path], captures: [...captured], crown: true });
      } else {
        captureChains(board, rules, side, land, king || reachesCrown, crowned || reachesCrown, path, captured, out);
      }
      path.pop();
    } else {
      // A flying king may land on any empty square beyond the captured piece, but if
      // some landing squares allow the chain to continue it must use one of them.
      const continuing: DamaMove[] = [];
      const ending: DamaMove[] = [];
      for (const land of landings) {
        path.push(land);
        const found: DamaMove[] = [];
        if (captureChains(board, rules, side, land, true, crowned, path, captured, found)) continuing.push(...found);
        else ending.push(...found);
        path.pop();
      }
      out.push(...(continuing.length ? continuing : ending));
    }
    captured.pop();
  }

  if (!extended && captured.length > 0) out.push({ path: [...path], captures: [...captured], crown: crowned });
  return extended;
}

/** Every capture available to `side` (complete chains only). */
export function captureMoves(board: Board, side: Side, rules: DamaRules): DamaMove[] {
  const out: DamaMove[] = [];
  for (const square of PLAYABLE) {
    const piece = board[square];
    if (!owns(side, piece)) continue;
    // The moving piece leaves its square, so a chain may pass over or end on it.
    board[square] = EMPTY;
    try {
      captureChains(board, rules, side, square, isKing(piece), false, [square], [], out);
    } finally {
      board[square] = piece;
    }
  }
  return out;
}

/** Every non-capturing move available to `side`. */
export function quietMoves(board: Board, side: Side, rules: DamaRules): DamaMove[] {
  const out: DamaMove[] = [];
  const crownRow = promotionRow(side);
  for (const square of PLAYABLE) {
    const piece = board[square];
    if (!owns(side, piece)) continue;
    const king = isKing(piece);
    const flying = king && rules.mode === 'tankegna';
    for (const dir of king ? ALL_DIRS : FORWARD[side]) {
      for (const to of RAYS[square][dir]) {
        if (board[to] !== EMPTY) break;
        out.push({ path: [square, to], captures: [], crown: !king && rowOf(to) === crownRow });
        if (!flying) break;
      }
    }
  }
  return out;
}

/** All legal moves for `side` on `board` (ignores whether the game is over). */
export function generateMoves(board: Board, side: Side, rules: DamaRules): DamaMove[] {
  const captures = captureMoves(board, side, rules);
  if (rules.capture === 'forced' && captures.length > 0) return captures;
  return captures.concat(quietMoves(board, side, rules));
}

// --- Game state ---

export type DamaResultReason =
  | 'no_pieces'
  | 'no_moves'
  | 'resign'
  | 'timeout'
  | 'abandoned'
  | 'agreement'
  | 'repetition'
  | 'no_progress'
  | 'lone_kings';

export interface DamaResult {
  /** null for a draw. */
  winner: Side | null;
  reason: DamaResultReason;
}

/** One action as it appears in the move list. */
export interface DamaMoveRecord {
  side: Side;
  /** huff: the side removed an opponent piece that skipped a capture (path = [that square]). */
  kind: 'move' | 'huff';
  path: number[];
  captures: number[];
  crown: boolean;
  /** Huff rule: a capture was available but this move did not take it. */
  missedCapture?: boolean;
}

export type DamaAction = { kind: 'move'; path: number[] } | { kind: 'huff'; square: number };

export interface DamaState {
  rules: DamaRules;
  board: number[];
  /** A stable id per piece (0 = empty), so a display can animate pieces. */
  ids: number[];
  turn: Side;
  /** Moves made so far (huffs do not count). */
  ply: number;
  /** Moves since the last capture or man move (a draw at NO_PROGRESS_LIMIT). */
  quiet: number;
  /** Position keys since the last irreversible change, for threefold repetition. */
  positions: string[];
  /** Huff rule: squares of opponent pieces the side to move may remove before moving. */
  huffable: number[];
  last: DamaMoveRecord | null;
  result: DamaResult | null;
}

/** 25 moves each without a capture or a man moving: nobody can force progress, a draw. */
export const NO_PROGRESS_LIMIT = 50;
/** Hard stop for endless games. */
export const MAX_PLIES = 600;

const PIECE_CHARS: Record<number, string> = { [EMPTY]: '.', [LIGHT_MAN]: 'l', [LIGHT_KING]: 'L', [DARK_MAN]: 'd', [DARK_KING]: 'D' };

export const positionKey = (board: ArrayLike<number>, turn: Side) =>
  (turn === 'light' ? 'L' : 'D') + PLAYABLE.map((square) => PIECE_CHARS[board[square]] ?? '?').join('');

export function initialState(rules: DamaRules): DamaState {
  const board = initialBoard();
  let nextId = 1;
  const ids = board.map((piece) => (piece === EMPTY ? 0 : nextId++));
  return {
    rules,
    board,
    ids,
    turn: 'light',
    ply: 0,
    quiet: 0,
    positions: [positionKey(board, 'light')],
    huffable: [],
    last: null,
    result: null,
  };
}

/** Legal moves for the side to move; none once the game is over. */
export function legalMoves(state: DamaState): DamaMove[] {
  if (state.result) return [];
  return generateMoves(state.board, state.turn, state.rules);
}

export class DamaRuleError extends Error {
  constructor(
    public code: 'GAME_OVER' | 'ILLEGAL_MOVE' | 'NOT_HUFFABLE',
    message: string,
  ) {
    super(message);
  }
}

const samePath = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, i) => value === b[i]);

/** Finds the legal move with exactly this path. */
export function findMove(state: DamaState, path: readonly number[]): DamaMove | null {
  return legalMoves(state).find((move) => samePath(move.path, path)) ?? null;
}

/** Applies a move or a huff for the side to move. Throws DamaRuleError when it is not legal. */
export function applyAction(state: DamaState, action: DamaAction): { state: DamaState; record: DamaMoveRecord } {
  if (state.result) throw new DamaRuleError('GAME_OVER', 'The game is over.');
  return action.kind === 'huff' ? applyHuff(state, action.square) : applyMove(state, action.path);
}

function applyMove(state: DamaState, path: readonly number[]): { state: DamaState; record: DamaMoveRecord } {
  if (!Array.isArray(path) || path.length < 2 || !path.every((square) => Number.isInteger(square))) {
    throw new DamaRuleError('ILLEGAL_MOVE', 'That move is not allowed.');
  }
  const { rules, turn } = state;
  const board = [...state.board];
  const ids = [...state.ids];
  const moves = generateMoves(board, turn, rules);
  const move = moves.find((candidate) => samePath(candidate.path, path));
  if (!move) throw new DamaRuleError('ILLEGAL_MOVE', 'That move is not allowed.');

  // Huff rule: skipping an available capture lets the opponent remove one of the
  // pieces that could have captured (found where they stand after this move).
  let huffable: number[] = [];
  let missedCapture = false;
  if (rules.capture === 'huff' && move.captures.length === 0) {
    const capturers = [...new Set(moves.filter((m) => m.captures.length > 0).map((m) => m.path[0]))];
    if (capturers.length > 0) {
      missedCapture = true;
      const from = move.path[0];
      huffable = capturers.map((square) => (square === from ? move.path[move.path.length - 1] : square));
    }
  }

  const from = move.path[0];
  const to = move.path[move.path.length - 1];
  const piece = board[from];
  const id = ids[from];
  board[from] = EMPTY;
  ids[from] = 0;
  for (const square of move.captures) {
    board[square] = EMPTY;
    ids[square] = 0;
  }
  board[to] = move.crown ? kingOf(turn) : piece;
  ids[to] = id;

  const irreversible = move.captures.length > 0 || !isKing(piece);
  const next = other(turn);
  const key = positionKey(board, next);
  const record: DamaMoveRecord = {
    side: turn,
    kind: 'move',
    path: [...move.path],
    captures: [...move.captures],
    crown: move.crown,
    ...(missedCapture ? { missedCapture: true } : {}),
  };
  const nextState: DamaState = {
    rules,
    board,
    ids,
    turn: next,
    ply: state.ply + 1,
    quiet: irreversible ? 0 : state.quiet + 1,
    positions: irreversible ? [key] : [...state.positions, key],
    huffable,
    last: record,
    result: null,
  };
  nextState.result = outcome(nextState);
  return { state: nextState, record };
}

function applyHuff(state: DamaState, square: number): { state: DamaState; record: DamaMoveRecord } {
  if (!state.huffable.includes(square) || !isEnemy(state.turn, state.board[square])) {
    throw new DamaRuleError('NOT_HUFFABLE', 'That piece cannot be huffed.');
  }
  const board = [...state.board];
  const ids = [...state.ids];
  board[square] = EMPTY;
  ids[square] = 0;
  const record: DamaMoveRecord = { side: state.turn, kind: 'huff', path: [square], captures: [square], crown: false };
  const nextState: DamaState = {
    ...state,
    board,
    ids,
    quiet: 0,
    positions: [positionKey(board, state.turn)],
    huffable: [],
    last: record,
    result: null,
  };
  nextState.result = outcome(nextState);
  return { state: nextState, record };
}

/** Ends the game from outside the board (resignation, clock, agreement...). */
export function endGame(state: DamaState, result: DamaResult): DamaState {
  return state.result ? state : { ...state, result, huffable: [] };
}

/** Whether the position decides the game, judged for the side to move. */
export function outcome(state: DamaState): DamaResult | null {
  const { board, turn } = state;
  const mine = countPieces(board, turn);
  const theirs = countPieces(board, other(turn));
  if (theirs.total === 0) return { winner: turn, reason: 'no_pieces' };
  if (mine.total === 0) return { winner: other(turn), reason: 'no_pieces' };
  // A side that may still huff is not stuck yet: removing a piece can open a move.
  if (state.huffable.length === 0 && generateMoves(board, turn, state.rules).length === 0) {
    return { winner: other(turn), reason: 'no_moves' };
  }
  if (mine.total === 1 && theirs.total === 1 && mine.kings === 1 && theirs.kings === 1) return { winner: null, reason: 'lone_kings' };
  const key = state.positions[state.positions.length - 1];
  if (key && state.positions.filter((k) => k === key).length >= 3) return { winner: null, reason: 'repetition' };
  if (state.quiet >= NO_PROGRESS_LIMIT || state.ply >= MAX_PLIES) return { winner: null, reason: 'no_progress' };
  return null;
}

/** Replays a list of actions from the start (used to rebuild or verify a game). */
export function replay(rules: DamaRules, actions: DamaAction[]): DamaState {
  let state = initialState(rules);
  for (const action of actions) state = applyAction(state, action).state;
  return state;
}

export const recordToAction = (record: DamaMoveRecord): DamaAction =>
  record.kind === 'huff' ? { kind: 'huff', square: record.path[0] } : { kind: 'move', path: record.path };

/** "c3-d4", "c3:e5:c7" for captures, "×e5" for a huff; a crown adds "♛". */
export function notation(record: DamaMoveRecord): string {
  if (record.kind === 'huff') return `×${squareName(record.path[0])}`;
  const separator = record.captures.length > 0 ? ':' : '-';
  return record.path.map(squareName).join(separator) + (record.crown ? ' ♛' : '');
}
