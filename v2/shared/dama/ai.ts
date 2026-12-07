// Computer opponent for Dama: negamax with alpha-beta pruning, iterative deepening,
// a transposition table and capture extension (a position with a capture pending is
// never judged statically, so exchanges are always read to the end).
//
// Levels:
//   easy   - looks 2 moves ahead, often picks a weaker move and sometimes a random one;
//   medium - looks 4 moves ahead, rarely slips;
//   hard   - searches as deep as its time allows and always plays its best move.
// Pure and synchronous: the browser runs it in a Web Worker, tests run it directly.
import {
  type DamaAction,
  type DamaMove,
  type DamaRules,
  type DamaState,
  type Side,
  DARK_KING,
  DARK_MAN,
  EMPTY,
  LIGHT_KING,
  LIGHT_MAN,
  PLAYABLE,
  colOf,
  generateMoves,
  isKing,
  legalMoves,
  other,
  rowOf,
} from './rules';

export type AiLevel = 'easy' | 'medium' | 'hard';
export const AI_LEVELS: AiLevel[] = ['easy', 'medium', 'hard'];

interface LevelConfig {
  /** Deepest full-width search (plies). */
  depth: number;
  timeMs: number;
  /** Root moves within this many points of the best are equally likely. */
  margin: number;
  /** Chance of playing a random legal move instead. */
  blunder: number;
}

const LEVELS: Record<AiLevel, LevelConfig> = {
  easy: { depth: 2, timeMs: 400, margin: 70, blunder: 0.3 },
  medium: { depth: 4, timeMs: 900, margin: 12, blunder: 0.04 },
  hard: { depth: 40, timeMs: 1600, margin: 0, blunder: 0 },
};

export interface AiOptions {
  level: AiLevel;
  /** Overrides the level's thinking time (milliseconds). */
  timeMs?: number;
  /** Overrides the level's depth (tests). */
  maxDepth?: number;
  random?: () => number;
}

const MATE = 100_000;
const MATE_BOUND = MATE - 1_000;
const INF = 1_000_000;
const MAX_PLY = 96;
const MAN = 100;
/** Bonus for a man by rows advanced (0 = still on its home row). */
const ADVANCE = [0, 2, 5, 9, 14, 20, 28, 0];
const CENTER = new Set([27, 29, 34, 36, 18, 20, 43, 45]);

const kingValue = (rules: DamaRules) => (rules.mode === 'tankegna' ? 320 : rules.menCaptureKings ? 165 : 210);

// --- Zobrist hashing (two 32-bit halves folded into one safe integer) ---

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const zobristRandom = mulberry32(0xda3a);
const Z_HI = Array.from({ length: 64 * 5 }, () => (zobristRandom() * 4294967296) >>> 0);
const Z_LO = Array.from({ length: 64 * 5 }, () => (zobristRandom() * 4294967296) >>> 0);
const SIDE_HI = (zobristRandom() * 4294967296) >>> 0;
const SIDE_LO = (zobristRandom() * 4294967296) >>> 0;

function hashBoard(board: ArrayLike<number>, side: Side): number {
  let hi = side === 'dark' ? SIDE_HI : 0;
  let lo = side === 'dark' ? SIDE_LO : 0;
  for (const square of PLAYABLE) {
    const piece = board[square];
    if (piece === EMPTY) continue;
    const index = square * 5 + piece + 2;
    hi ^= Z_HI[index];
    lo ^= Z_LO[index];
  }
  return (hi >>> 0) * 0x200000 + ((lo >>> 0) & 0x1fffff);
}

const KEY_PIECES: Record<string, number> = { '.': EMPTY, l: LIGHT_MAN, L: LIGHT_KING, d: DARK_MAN, D: DARK_KING };
function hashKey(key: string): number {
  const board = new Array<number>(64).fill(EMPTY);
  PLAYABLE.forEach((square, i) => (board[square] = KEY_PIECES[key[i + 1]] ?? EMPTY));
  return hashBoard(board, key[0] === 'L' ? 'light' : 'dark');
}

// --- Evaluation ---

/** Static score for `side` (positive = good for `side`). */
export function evaluate(board: ArrayLike<number>, side: Side, rules: DamaRules): number {
  const king = kingValue(rules);
  let score = 0;
  let lightMaterial = 0;
  let darkMaterial = 0;
  let pieces = 0;
  for (const square of PLAYABLE) {
    const piece = board[square];
    if (piece === EMPTY) continue;
    pieces++;
    const row = rowOf(square);
    if (piece === LIGHT_MAN || piece === DARK_MAN) {
      const light = piece === LIGHT_MAN;
      const advanced = light ? 7 - row : row;
      let value = MAN + ADVANCE[advanced] + (CENTER.has(square) ? 4 : 0);
      if (advanced === 0) value += 6; // guards its own back row
      if (light) {
        score += value;
        lightMaterial += MAN;
      } else {
        score -= value;
        darkMaterial += MAN;
      }
    } else {
      let value = king;
      if (rules.mode === 'tankegna' && row + colOf(square) === 7) value += 12; // the long diagonal
      else if (CENTER.has(square)) value += 6;
      if (piece === LIGHT_KING) {
        score += value;
        lightMaterial += king;
      } else {
        score -= value;
        darkMaterial += king;
      }
    }
  }
  // The side that is ahead wants to trade down.
  if (lightMaterial !== darkMaterial) score += Math.sign(lightMaterial - darkMaterial) * (24 - pieces) * 3;
  return side === 'light' ? score : -score;
}

const pieceWorth = (piece: number, square: number) => {
  if (isKing(piece)) return 1_000;
  return 100 + (piece > 0 ? 7 - rowOf(square) : rowOf(square));
};

/** Huff rule: the most valuable piece among those that skipped a capture. */
export function bestHuff(board: ArrayLike<number>, squares: number[]): number {
  let best = squares[0];
  for (const square of squares) if (pieceWorth(board[square], square) > pieceWorth(board[best], best)) best = square;
  return best;
}

// --- Search ---

const STOP = Symbol('stop');
type Bound = 0 | 1 | 2; // exact, lower, upper
interface TTEntry {
  depth: number;
  score: number;
  bound: Bound;
  move: string | null;
}

const pathKey = (move: DamaMove) => move.path.join(',');

class Searcher {
  private board: Int8Array;
  private nodes = 0;
  private tt = new Map<number, TTEntry>();
  private killers: (string | null)[] = new Array(MAX_PLY + 2).fill(null);
  private stack: number[] = [];
  private seen: Set<number>;

  constructor(
    state: DamaState,
    private rules: DamaRules,
    private deadline: number,
  ) {
    this.board = Int8Array.from(state.board);
    // Earlier positions of the real game: returning to one counts as a draw.
    this.seen = new Set(state.positions.slice(0, -1).map(hashKey));
  }

  /** Score of every root move, searched to `depth`. */
  scoreRoot(moves: DamaMove[], side: Side, depth: number): number[] {
    this.stack = [hashBoard(this.board, side)];
    return moves.map((move) => {
      const undo = this.make(move);
      const score = -this.negamax(depth - 1, -INF, INF, 1, other(side), this.huffAfter(move, moves, side));
      this.unmake(move, undo);
      return score;
    });
  }

  /** Iterative deepening; returns the best move of the deepest finished iteration. */
  bestMove(moves: DamaMove[], side: Side, maxDepth: number, softDeadline: number): DamaMove {
    let ordered = [...moves];
    let best = ordered[0];
    const rootHash = hashBoard(this.board, side);
    for (let depth = 1; depth <= maxDepth; depth++) {
      this.stack = [rootHash];
      let alpha = -INF;
      let bestThis: DamaMove | null = null;
      try {
        for (const move of ordered) {
          const undo = this.make(move);
          const score = -this.negamax(depth - 1, -INF, -alpha, 1, other(side), this.huffAfter(move, moves, side));
          this.unmake(move, undo);
          if (score > alpha || !bestThis) {
            alpha = score;
            bestThis = move;
          }
        }
      } catch (err) {
        if (err === STOP) break;
        throw err;
      }
      best = bestThis!;
      ordered = [best, ...ordered.filter((m) => m !== best)];
      if (Math.abs(alpha) >= MATE_BOUND || Date.now() >= softDeadline) break;
    }
    return best;
  }

  /** Huff rule: pieces that skipped a capture with this move (the opponent will remove one). */
  private huffAfter(move: DamaMove, moves: DamaMove[], _side: Side): number[] {
    if (this.rules.capture !== 'huff' || move.captures.length > 0 || moves.length === 0 || moves[0].captures.length === 0) return [];
    const from = move.path[0];
    const to = move.path[move.path.length - 1];
    const capturers = new Set<number>();
    for (const m of moves) if (m.captures.length > 0) capturers.add(m.path[0] === from ? to : m.path[0]);
    return [...capturers];
  }

  private make(move: DamaMove): number[] {
    const board = this.board;
    const from = move.path[0];
    const to = move.path[move.path.length - 1];
    const piece = board[from];
    const undo = [piece];
    board[from] = EMPTY;
    for (const square of move.captures) {
      undo.push(board[square]);
      board[square] = EMPTY;
    }
    board[to] = move.crown ? (piece > 0 ? LIGHT_KING : DARK_KING) : piece;
    return undo;
  }

  private unmake(move: DamaMove, undo: number[]): void {
    const board = this.board;
    board[move.path[move.path.length - 1]] = EMPTY;
    move.captures.forEach((square, i) => (board[square] = undo[i + 1]));
    board[move.path[0]] = undo[0];
  }

  private negamax(depth: number, alpha: number, beta: number, ply: number, side: Side, huffable: number[]): number {
    if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw STOP;

    // Huff rule: assume the opponent removes the best piece that skipped a capture.
    let huffSquare = -1;
    let huffPiece = EMPTY;
    if (huffable.length > 0) {
      huffSquare = bestHuff(this.board, huffable);
      huffPiece = this.board[huffSquare];
      this.board[huffSquare] = EMPTY;
    }
    const score = this.node(depth, alpha, beta, ply, side);
    if (huffSquare >= 0) this.board[huffSquare] = huffPiece;
    return score;
  }

  private node(depth: number, alpha: number, beta: number, ply: number, side: Side): number {
    const rules = this.rules;
    const hash = hashBoard(this.board, side);
    if (this.seen.has(hash) || this.stack.includes(hash)) return 0;

    const entry = this.tt.get(hash);
    if (entry && entry.depth >= depth && depth > 0) {
      const score = entry.score >= MATE_BOUND ? entry.score - ply : entry.score <= -MATE_BOUND ? entry.score + ply : entry.score;
      if (entry.bound === 0) return score;
      if (entry.bound === 1 && score >= beta) return score;
      if (entry.bound === 2 && score <= alpha) return score;
    }

    const moves = generateMoves(this.board, side, rules);
    if (moves.length === 0) return -MATE + ply;
    const capturing = moves[0].captures.length > 0;

    let candidates = moves;
    let best = -INF;
    if (depth <= 0 || ply >= MAX_PLY) {
      if (rules.capture === 'forced') {
        // Forced captures: keep reading the exchange, otherwise the position is quiet.
        if (!capturing || ply >= MAX_PLY) return evaluate(this.board, side, rules);
      } else {
        const standPat = evaluate(this.board, side, rules);
        if (standPat >= beta || ply >= MAX_PLY) return standPat;
        candidates = moves.filter((m) => m.captures.length > 0);
        if (candidates.length === 0) return standPat;
        best = standPat;
        if (standPat > alpha) alpha = standPat;
      }
    }

    const ttMove = entry?.move ?? null;
    const killer = this.killers[ply];
    const ranked = candidates
      .map((move) => {
        const key = pathKey(move);
        let order = 0;
        if (key === ttMove) order = 1e7;
        else if (move.captures.length > 0) {
          order = 1e5 * move.captures.length;
          for (const square of move.captures) if (isKing(this.board[square])) order += 5e4;
        } else if (key === killer) order = 9e4;
        if (move.crown) order += 2e4;
        return { move, key, order };
      })
      .sort((a, b) => b.order - a.order);

    const alphaStart = alpha;
    let bestKey: string | null = null;
    this.stack.push(hash);
    for (const { move, key } of ranked) {
      const huffNext = capturing ? this.huffAfter(move, moves, side) : [];
      const undo = this.make(move);
      const score = -this.negamax(depth - 1, -beta, -alpha, ply + 1, other(side), huffNext);
      this.unmake(move, undo);
      if (score > best) {
        best = score;
        bestKey = key;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (move.captures.length === 0) this.killers[ply] = key;
        break;
      }
    }
    this.stack.pop();

    if (depth > 0) {
      const stored = best >= MATE_BOUND ? best + ply : best <= -MATE_BOUND ? best - ply : best;
      const bound: Bound = best <= alphaStart ? 2 : best >= beta ? 1 : 0;
      this.tt.set(hash, { depth, score: stored, bound, move: bestKey });
      if (this.tt.size > 400_000) this.tt.clear();
    }
    return best;
  }
}

/** Picks the computer's next action: a huff when one is available, otherwise a move. Null when the game is over. */
export function chooseAction(state: DamaState, options: AiOptions): DamaAction | null {
  if (state.result) return null;
  if (state.huffable.length > 0) return { kind: 'huff', square: bestHuff(state.board, state.huffable) };
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  if (moves.length === 1) return { kind: 'move', path: moves[0].path };

  const config = LEVELS[options.level] ?? LEVELS.medium;
  const random = options.random ?? Math.random;
  if (config.blunder > 0 && random() < config.blunder) {
    return { kind: 'move', path: moves[Math.floor(random() * moves.length)].path };
  }

  const timeMs = options.timeMs ?? config.timeMs;
  const start = Date.now();
  const searcher = new Searcher(state, state.rules, start + timeMs);
  const depth = options.maxDepth ?? config.depth;
  // Shuffle first, so equally good moves vary from game to game.
  const shuffled = [...moves];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  if (config.margin === 0) {
    const best = searcher.bestMove(shuffled, state.turn, depth, start + timeMs * 0.5);
    return { kind: 'move', path: best.path };
  }

  let scores: number[];
  try {
    scores = searcher.scoreRoot(shuffled, state.turn, depth);
  } catch (err) {
    if (err !== STOP) throw err;
    // Out of time: fall back to a one-move look-ahead.
    scores = new Searcher(state, state.rules, Date.now() + 60_000).scoreRoot(shuffled, state.turn, 1);
  }
  const top = Math.max(...scores);
  const good = shuffled.filter((_, i) => scores[i] >= top - config.margin);
  return { kind: 'move', path: good[Math.floor(random() * good.length)].path };
}
