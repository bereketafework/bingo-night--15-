// Ethiopian Dama rules: both modes, the house rules, chain captures, crowning,
// huffing and how games end. Boards are drawn as diagrams, rank 8 at the top:
//   l = light man, L = light king, d = dark man, D = dark king, anything else = empty.
// Playing squares: a1 c1 e1 g1 / b2 d2 f2 h2 / a3 c3 ... (a1 is dark).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_RULES,
  type DamaRules,
  type DamaState,
  type Side,
  applyAction,
  generateMoves,
  initialState,
  legalMoves,
  normalizeRules,
  notation,
  positionKey,
  recordToAction,
  replay,
  squareName,
} from '../../v2/shared/dama/rules';

const PIECES: Record<string, number> = { l: 1, L: 2, d: -1, D: -2 };

/** Square index from a name like "c3". */
const sq = (name: string) => (8 - Number(name[1])) * 8 + 'abcdefgh'.indexOf(name[0]);

function board(rows: string[]): number[] {
  assert.equal(rows.length, 8);
  const cells = new Array<number>(64).fill(0);
  rows.forEach((line, r) => {
    const chars = line.replace(/\s+/g, '');
    assert.equal(chars.length, 8, `rank ${8 - r} must have 8 cells`);
    [...chars].forEach((ch, c) => {
      if (!(ch in PIECES)) return;
      assert.equal((r + c) % 2, 1, `${'abcdefgh'[c]}${8 - r} is not a playing square`);
      cells[r * 8 + c] = PIECES[ch];
    });
  });
  return cells;
}

function stateFrom(rows: string[], turn: Side, rules: DamaRules): DamaState {
  const cells = board(rows);
  let id = 1;
  return {
    rules,
    board: cells,
    ids: cells.map((p) => (p ? id++ : 0)),
    turn,
    ply: 0,
    quiet: 0,
    positions: [positionKey(cells, turn)],
    huffable: [],
    last: null,
    result: null,
  };
}

const paths = (moves: { path: number[] }[]) => moves.map((m) => m.path.map(squareName).join('-')).sort();
const move = (state: DamaState, ...names: string[]) => applyAction(state, { kind: 'move', path: names.map(sq) }).state;

const EGI = DEFAULT_RULES.egiregna;
const TANK = DEFAULT_RULES.tankegna;
const EMPTY_ROW = '. . . . . . . .';

test('the board starts with 12 pieces each on the dark squares; light moves first', () => {
  const state = initialState(EGI);
  assert.equal(state.board.filter((p) => p === 1).length, 12);
  assert.equal(state.board.filter((p) => p === -1).length, 12);
  assert.equal(state.turn, 'light');
  assert.equal(state.board[sq('a1')], 1, 'a1 is a playing square with a light man');
  assert.deepEqual(paths(legalMoves(state)), ['a3-b4', 'c3-b4', 'c3-d4', 'e3-d4', 'e3-f4', 'g3-f4', 'g3-h4']);
  const after = move(state, 'c3', 'd4');
  assert.equal(after.turn, 'dark');
  assert.equal(legalMoves(after).length, 7);
});

test('normalizeRules fixes options that do not belong to the mode and rejects unknown modes', () => {
  assert.equal(normalizeRules({ mode: 'chess' }), null);
  assert.equal(normalizeRules(null), null);
  assert.deepEqual(normalizeRules({ mode: 'egiregna', menCaptureBackward: true, menCaptureKings: true }), {
    mode: 'egiregna',
    capture: 'forced',
    menCaptureKings: true,
    menCaptureBackward: false,
  });
  assert.deepEqual(normalizeRules({ mode: 'tankegna', capture: 'huff', menCaptureKings: false, menCaptureBackward: false }), {
    mode: 'tankegna',
    capture: 'huff',
    menCaptureKings: true,
    menCaptureBackward: false,
  });
});

test('capturing is mandatory under the forced rule', () => {
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . d . . . .', '. . l . . . l .', EMPTY_ROW, EMPTY_ROW],
    'light',
    EGI,
  );
  assert.deepEqual(paths(legalMoves(state)), ['c3-e5']);
  const after = move(state, 'c3', 'e5');
  assert.equal(after.board[sq('d4')], 0, 'the jumped piece is removed');
  assert.equal(after.board[sq('e5')], 1);
  assert.deepEqual(after.result, { winner: 'light', reason: 'no_pieces' });
});

test('a chain capture must be completed and may branch', () => {
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . d . d . . .', EMPTY_ROW, '. . d . . . . .', '. l . . . . . .', EMPTY_ROW],
    'light',
    EGI,
  );
  // b2 jumps c3 to d4, then must go on over c5 (to b6) or e5 (to f6).
  assert.deepEqual(paths(legalMoves(state)), ['b2-d4-b6', 'b2-d4-f6']);
  assert.throws(() => move(state, 'b2', 'd4'), /not allowed/);
  const after = move(state, 'b2', 'd4', 'f6');
  assert.equal(after.board[sq('c3')], 0);
  assert.equal(after.board[sq('e5')], 0);
  assert.equal(after.board[sq('c5')], -1);
  assert.equal(after.board[sq('f6')], 1);
});

test('Egiregna men move and capture forward only', () => {
  const rows = [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . l . . . .', '. . d . . . . .', EMPTY_ROW, EMPTY_ROW];
  // The dark man behind (c3) cannot be taken backward from d4.
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', EGI))), ['d4-c5', 'd4-e5']);
});

test('Tankegna men capture backward by default, and not when the table forbids it', () => {
  const rows = [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . l . . . .', '. . d . . . . .', EMPTY_ROW, EMPTY_ROW];
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', TANK))), ['d4-b2']);
  const forwardOnly = normalizeRules({ mode: 'tankegna', menCaptureBackward: false })!;
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', forwardOnly))), ['d4-c5', 'd4-e5']);
});

test('Egiregna: a man cannot capture a king unless the table allows it; a king can', () => {
  const rows = [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . D . . . .', '. . l . L . . .', EMPTY_ROW, EMPTY_ROW];
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', EGI))), ['e3-c5']);
  const anyPiece = normalizeRules({ mode: 'egiregna', menCaptureKings: true })!;
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', anyPiece))), ['c3-e5', 'e3-c5']);
  // In Tankegna men always may take kings (and the flying king may land anywhere beyond).
  assert.deepEqual(paths(legalMoves(stateFrom(rows, 'light', TANK))), ['c3-e5', 'e3-a7', 'e3-b6', 'e3-c5']);
});

test('Egiregna kings step one square in every direction and only take adjacent pieces', () => {
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, '. . . . . d . .', EMPTY_ROW, '. . . L . . . .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW],
    'light',
    EGI,
  );
  // f6 is two squares away: no capture, so the king just steps.
  assert.deepEqual(paths(legalMoves(state)), ['d4-c3', 'd4-c5', 'd4-e3', 'd4-e5']);
  // Moved next to it with room behind, the king takes it.
  const near = move(state, 'd4', 'e5');
  const darkPass = { ...near, turn: 'light' as const };
  assert.deepEqual(paths(legalMoves(darkPass)), ['e5-g7']);
});

test('Tankegna flying kings slide along whole diagonals', () => {
  const state = stateFrom([EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, 'L . . . . . . .'], 'light', TANK);
  assert.deepEqual(paths(legalMoves(state)), ['a1-b2', 'a1-c3', 'a1-d4', 'a1-e5', 'a1-f6', 'a1-g7', 'a1-h8']);
});

test('a flying king captures from a distance and may land on any empty square beyond', () => {
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . d . . . .', EMPTY_ROW, EMPTY_ROW, 'L . . . . . . .'],
    'light',
    TANK,
  );
  assert.deepEqual(paths(legalMoves(state)), ['a1-e5', 'a1-f6', 'a1-g7', 'a1-h8']);
});

test('a flying king must use a landing square that lets the chain continue', () => {
  // a1 x d4 can only land on e5 (f6 is occupied); from e5 it goes on over f6.
  const straight = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, '. . . . . d . .', EMPTY_ROW, '. . . d . . . .', EMPTY_ROW, EMPTY_ROW, 'L . . . . . . .'],
    'light',
    TANK,
  );
  assert.deepEqual(paths(legalMoves(straight)), ['a1-e5-g7', 'a1-e5-h8']);

  // a1 x d4 could stop on e5, f6, g7 or h8, but only from f6 can it turn and take g5: so it must.
  const crossing = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . . . . . d .', '. . . d . . . .', EMPTY_ROW, EMPTY_ROW, 'L . . . . . . .'],
    'light',
    TANK,
  );
  assert.deepEqual(paths(legalMoves(crossing)), ['a1-f6-h4']);
  const after = move(crossing, 'a1', 'f6', 'h4');
  assert.equal(after.board[sq('h4')], 2);
  assert.equal(after.board[sq('d4')], 0);
  assert.equal(after.board[sq('g5')], 0);
});

test('captured pieces stay until the move ends: they block and cannot be jumped twice', () => {
  // An Egiregna king on d2 circles around four men and lands back where it started.
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '. . d . d . . .', EMPTY_ROW, '. . d . d . . .', '. . . L . . . .', EMPTY_ROW],
    'light',
    EGI,
  );
  const moves = legalMoves(state);
  assert.ok(moves.length > 0);
  for (const m of moves) {
    assert.equal(new Set(m.captures).size, m.captures.length, 'no piece is captured twice');
    assert.equal(m.captures.length, 4, 'every chain goes all the way round');
    assert.equal(m.path[0], m.path[m.path.length - 1], 'the king ends on the square it started from');
  }
  const after = applyAction(state, { kind: 'move', path: moves[0].path }).state;
  assert.equal(after.board[sq('d2')], 2);
  assert.deepEqual(after.result, { winner: 'light', reason: 'no_pieces' });
});

test('Egiregna: a man reaching the far row by capture is crowned and the move ends', () => {
  const state = stateFrom(
    [EMPTY_ROW, '. . d . . . . .', '. . . l . . . .', EMPTY_ROW, '. . . . . . . d', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW],
    'light',
    EGI,
  );
  const moves = legalMoves(state);
  assert.deepEqual(paths(moves), ['d6-b8']);
  assert.equal(moves[0].crown, true);
  const after = move(state, 'd6', 'b8');
  assert.equal(after.board[sq('b8')], 2);
  assert.equal(after.turn, 'dark');
});

test('Tankegna: a man crowned in the middle of a chain keeps capturing as a flying king', () => {
  const state = stateFrom(
    [EMPTY_ROW, '. . . . d . d .', '. . . l . . . .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW],
    'light',
    TANK,
  );
  // d6 x e7 lands on f8 and is crowned, then flies on over g7 to h6.
  const chain = legalMoves(state);
  assert.deepEqual(paths(chain), ['d6-f8-h6']);
  assert.equal(chain[0].crown, true);
  const after = applyAction(state, { kind: 'move', path: chain[0].path }).state;
  assert.equal(after.board[sq('h6')], 2, 'it ends as a king');

  // In Egiregna the same capture stops on f8.
  const egi = stateFrom(
    [EMPTY_ROW, '. . . . d . d .', '. . . l . . . .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW],
    'light',
    EGI,
  );
  assert.deepEqual(paths(legalMoves(egi)), ['d6-f8']);
});

test('huff rule: a skipped capture lets the opponent remove the piece that could have captured', () => {
  const rules = normalizeRules({ mode: 'egiregna', capture: 'huff' })!;
  const state = stateFrom(
    [EMPTY_ROW, 'd . . . . . . .', EMPTY_ROW, EMPTY_ROW, '. . . d . . . .', '. . l . . . l .', EMPTY_ROW, EMPTY_ROW],
    'light',
    rules,
  );
  // Both the capture and the quiet moves are allowed.
  assert.deepEqual(paths(legalMoves(state)), ['c3-b4', 'c3-e5', 'g3-f4', 'g3-h4']);
  const skipped = applyAction(state, { kind: 'move', path: [sq('g3'), sq('h4')] });
  assert.equal(skipped.record.missedCapture, true);
  assert.deepEqual(skipped.state.huffable, [sq('c3')]);
  assert.throws(() => applyAction(skipped.state, { kind: 'huff', square: sq('h4') }), /cannot be huffed/);
  const huffed = applyAction(skipped.state, { kind: 'huff', square: sq('c3') });
  assert.equal(huffed.state.board[sq('c3')], 0);
  assert.equal(huffed.state.turn, 'dark', 'huffing does not use up the turn');
  assert.deepEqual(huffed.state.huffable, []);
  assert.equal(notation(huffed.record), '×c3');
  const afterMove = applyAction(huffed.state, { kind: 'move', path: [sq('d4'), sq('c3')] });
  assert.equal(afterMove.state.turn, 'light');

  // Declining to huff is fine: c3 stays. But dark skipped its own capture (d4 over c3),
  // so now light may huff d4.
  const declined = applyAction(skipped.state, { kind: 'move', path: [sq('a7'), sq('b6')] });
  assert.equal(declined.state.board[sq('c3')], 1);
  assert.deepEqual(declined.state.huffable, [sq('d4')]);
  assert.equal(declined.record.missedCapture, true);

  // When the capturing piece itself moved away, it is huffable on its new square.
  const movedAway = applyAction(state, { kind: 'move', path: [sq('c3'), sq('b4')] });
  assert.deepEqual(movedAway.state.huffable, [sq('b4')]);
  // Taking the capture leaves nothing to huff.
  assert.deepEqual(applyAction(state, { kind: 'move', path: [sq('c3'), sq('e5')] }).state.huffable, []);
});

test('a side left without a legal move loses', () => {
  const state = stateFrom(
    [EMPTY_ROW, EMPTY_ROW, '. . . . . . . d', '. . d . . . . .', '. d . . . . . .', 'l . . . . . . .', EMPTY_ROW, EMPTY_ROW],
    'dark',
    EGI,
  );
  // After h6-g5 light's only man (a3) is stuck: b4 is taken and c5 behind it is occupied.
  const after = move(state, 'h6', 'g5');
  assert.deepEqual(generateMoves(after.board, 'light', EGI), []);
  assert.deepEqual(after.result, { winner: 'dark', reason: 'no_moves' });
  assert.deepEqual(legalMoves(after), [], 'no moves once the game is over');
});

test('draws: two lone kings, threefold repetition and too long without progress', () => {
  const oneEach = stateFrom(
    [EMPTY_ROW, '. . . . . . D .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, 'L . . . . . . .'],
    'light',
    EGI,
  );
  assert.deepEqual(move(oneEach, 'a1', 'b2').result, { winner: null, reason: 'lone_kings' });

  const kings = stateFrom(
    [EMPTY_ROW, '. . . . D . D .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, 'L . L . . . . .'],
    'light',
    EGI,
  );
  let s = kings;
  const cycle: [string, string][] = [
    ['a1', 'b2'],
    ['g7', 'h6'],
    ['b2', 'a1'],
    ['h6', 'g7'],
  ];
  for (let round = 0; round < 2; round++) {
    for (const [from, to] of cycle) {
      assert.equal(s.result, null);
      s = move(s, from, to);
    }
  }
  assert.deepEqual(s.result, { winner: null, reason: 'repetition' });

  const stale = { ...kings, quiet: 49 };
  assert.deepEqual(move(stale, 'a1', 'b2').result, { winner: null, reason: 'no_progress' });
  // A man move resets the count.
  const withMan = stateFrom(
    [EMPTY_ROW, '. . . . D . D .', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, 'l . . . . . . .', EMPTY_ROW, 'L . . . . . . .'],
    'light',
    EGI,
  );
  const reset = move({ ...withMan, quiet: 49 }, 'a3', 'b4');
  assert.equal(reset.result, null);
  assert.equal(reset.quiet, 0);
});

test('moves after the end are refused, and a game can be replayed from its records', () => {
  let state = initialState(TANK);
  const records = [];
  for (const [from, to] of [
    ['c3', 'd4'],
    ['f6', 'e5'],
  ]) {
    const result = applyAction(state, { kind: 'move', path: [sq(from), sq(to)] });
    records.push(result.record);
    state = result.state;
  }
  assert.deepEqual(paths(legalMoves(state)), ['d4-f6']);
  const result = applyAction(state, { kind: 'move', path: [sq('d4'), sq('f6')] });
  records.push(result.record);
  assert.equal(notation(result.record), 'd4:f6');
  assert.equal(notation(records[0]), 'c3-d4');
  const rebuilt = replay(TANK, records.map(recordToAction));
  assert.deepEqual(rebuilt.board, result.state.board);
  assert.deepEqual(rebuilt.ids, result.state.ids);
  const ended = { ...result.state, result: { winner: 'light' as const, reason: 'resign' as const } };
  assert.throws(() => applyAction(ended, { kind: 'move', path: [sq('e7'), sq('d6')] }), /over/);
  assert.throws(() => applyAction(initialState(TANK), { kind: 'move', path: [sq('c3')] }), /not allowed/);
  assert.throws(() => applyAction(initialState(TANK), { kind: 'move', path: 'c3-d4' as any }), /not allowed/);
});

test('generateMoves leaves the board untouched', () => {
  const state = initialState(TANK);
  const before = [...state.board];
  generateMoves(state.board, 'light', TANK);
  generateMoves(state.board, 'dark', TANK);
  assert.deepEqual(state.board, before);
});
