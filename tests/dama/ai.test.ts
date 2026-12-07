// The computer opponent: always legal, avoids obvious blunders at medium and hard,
// uses huffs, and finishes whole games in both modes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_LEVELS, type AiLevel, chooseAction } from '../../v2/shared/dama/ai';
import {
  DEFAULT_RULES,
  type DamaRules,
  type DamaState,
  type Side,
  applyAction,
  initialState,
  legalMoves,
  normalizeRules,
  positionKey,
  squareName,
} from '../../v2/shared/dama/rules';

const sq = (name: string) => (8 - Number(name[1])) * 8 + 'abcdefgh'.indexOf(name[0]);

/** Deterministic random numbers, so a failing game can be reproduced. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function custom(pieces: Record<string, number>, turn: Side, rules: DamaRules): DamaState {
  const board = new Array<number>(64).fill(0);
  for (const [name, piece] of Object.entries(pieces)) board[sq(name)] = piece;
  let id = 1;
  return {
    rules,
    board,
    ids: board.map((p) => (p ? id++ : 0)),
    turn,
    ply: 0,
    quiet: 0,
    positions: [positionKey(board, turn)],
    huffable: [],
    last: null,
    result: null,
  };
}

test('every level answers with a legal move from the opening, in both modes', () => {
  for (const mode of ['egiregna', 'tankegna'] as const) {
    const state = initialState(DEFAULT_RULES[mode]);
    for (const level of AI_LEVELS) {
      const action = chooseAction(state, { level, timeMs: 300, random: seeded(7) });
      assert.ok(action && action.kind === 'move', `${mode}/${level}`);
      assert.doesNotThrow(() => applyAction(state, action!));
    }
  }
});

test('no move once the game is over; the only legal move is played at once', () => {
  const state = custom({ c3: 1, d4: -1 }, 'light', DEFAULT_RULES.egiregna);
  const start = Date.now();
  const action = chooseAction(state, { level: 'hard', random: seeded(1) });
  assert.deepEqual(action, { kind: 'move', path: [sq('c3'), sq('e5')] });
  assert.ok(Date.now() - start < 100, 'no thinking needed for a forced move');
  const over = applyAction(state, action!).state;
  assert.equal(chooseAction(over, { level: 'hard' }), null);
});

test('medium and hard do not hang a piece', () => {
  // Light's d4 can go to c5 (taken at once by b6) or e5 (safe).
  const state = custom({ d4: 1, b6: -1, h8: -1 }, 'light', DEFAULT_RULES.egiregna);
  for (const level of ['medium', 'hard'] as AiLevel[]) {
    for (let seed = 1; seed <= 5; seed++) {
      const action = chooseAction(state, { level, timeMs: 400, random: seeded(seed * 97) });
      assert.ok(action?.kind === 'move');
      assert.equal(squareName(action.path[1]), 'e5', `${level} (seed ${seed}) played ${action.path.map(squareName).join('-')}`);
    }
  }
});

test('the computer huffs a piece that skipped a capture', () => {
  const rules = normalizeRules({ mode: 'egiregna', capture: 'huff' })!;
  let state = custom({ c3: 1, g3: 1, d4: -1, a7: -1 }, 'light', rules);
  state = applyAction(state, { kind: 'move', path: [sq('g3'), sq('h4')] }).state;
  assert.deepEqual(state.huffable, [sq('c3')]);
  const action = chooseAction(state, { level: 'easy', random: seeded(3) });
  assert.deepEqual(action, { kind: 'huff', square: sq('c3') });
});

function playGame(rules: DamaRules, players: Record<Side, AiLevel>, seed: number, timeMs = 120): DamaState {
  const random = seeded(seed);
  let state = initialState(rules);
  let guard = 0;
  while (!state.result) {
    assert.ok(guard++ < 1500, 'the game must end');
    const action = chooseAction(state, { level: players[state.turn], timeMs, maxDepth: players[state.turn] === 'hard' ? 6 : undefined, random });
    assert.ok(action, 'a move while the game is running');
    state = applyAction(state, action!).state; // throws if the computer ever played an illegal move
  }
  return state;
}

test('computer against computer: whole games end with a result in both modes', () => {
  const variants: DamaRules[] = [
    DEFAULT_RULES.egiregna,
    DEFAULT_RULES.tankegna,
    normalizeRules({ mode: 'egiregna', capture: 'huff', menCaptureKings: true })!,
    normalizeRules({ mode: 'tankegna', capture: 'huff', menCaptureBackward: false })!,
  ];
  variants.forEach((rules, i) => {
    const end = playGame(rules, { light: 'medium', dark: 'easy' }, 11 + i, 60);
    assert.ok(end.result, `${rules.mode}/${rules.capture} ended`);
  });
});

test('hard beats easy', () => {
  let hardPoints = 0;
  const games = [
    { rules: DEFAULT_RULES.egiregna, hard: 'light' as Side, seed: 5 },
    { rules: DEFAULT_RULES.egiregna, hard: 'dark' as Side, seed: 6 },
    { rules: DEFAULT_RULES.tankegna, hard: 'light' as Side, seed: 7 },
    { rules: DEFAULT_RULES.tankegna, hard: 'dark' as Side, seed: 8 },
  ];
  for (const game of games) {
    const players = { light: 'easy', dark: 'easy' } as Record<Side, AiLevel>;
    players[game.hard] = 'hard';
    const end = playGame(game.rules, players, game.seed, 2000);
    hardPoints += end.result!.winner === game.hard ? 1 : end.result!.winner === null ? 0.5 : 0;
  }
  assert.ok(hardPoints >= 3, `hard scored ${hardPoints} of ${games.length}`);
});

test('hard search is fast enough for the browser', () => {
  for (const rules of [DEFAULT_RULES.egiregna, DEFAULT_RULES.tankegna]) {
    let state = initialState(rules);
    // A few opening moves, then time one decision.
    for (let i = 0; i < 6; i++) state = applyAction(state, { kind: 'move', path: legalMoves(state)[0].path }).state;
    const start = Date.now();
    const action = chooseAction(state, { level: 'hard', random: seeded(42) });
    const elapsed = Date.now() - start;
    assert.ok(action);
    assert.ok(elapsed < 2500, `hard took ${elapsed} ms`);
  }
});
