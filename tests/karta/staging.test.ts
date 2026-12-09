// The client's turn preview (melds, lay-offs and joker swaps built before the
// discard) must agree with the server's rules: same cards left, same opening
// value, and the same rules broken.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseAction } from '../../v2/shared/karta/ai';
import { type KartaState, type PlayMove, applyAction, newMatch, viewFor } from '../../v2/shared/karta/rules';
import { EMPTY_STAGE, type Stage, addLayoff, layoffTargets, previewStage, swapTargets, toMove } from '../../v2/client/player/karta/staging';
import { c, cs, rulesFor, seeded, table } from './helpers';

const konker = rulesFor('konker');
const seka = rulesFor('seka');
const sorted = (cards: number[]) => [...cards].sort((a, b) => a - b);

/** A table where seat 0 has drawn `drawn` from the stock and is about to play. */
function afterDraw(state: KartaState): KartaState {
  return applyAction(state, 0, { type: 'draw', source: 'stock' }, seeded(3));
}

test('staging: a valid opening is previewed exactly as the server plays it', () => {
  const start = table(konker, { hands: ['KH KS KD 9C 10C JC 2H 4S', '3D 3S 3H 5C'], stockTop: '7D' });
  const state = afterDraw(start);
  const view = viewFor(state, 0);
  const stage: Stage = { ...EMPTY_STAGE, melds: [cs('KH KS KD'), cs('9C 10C JC')] };
  const preview = previewStage(view, 0, stage);
  assert.equal(preview.error, null);
  assert.deepEqual(preview.flaws, []);
  assert.equal(preview.points, 30 + 29);
  assert.deepEqual(sorted(preview.hand), sorted(cs('2H 4S 7D')));

  const after = applyAction(state, 0, toMove(stage, c('2H')), seeded(4));
  assert.deepEqual(sorted(after.seats[0].hand), sorted(cs('4S 7D')));
  assert.equal(after.seats[0].opened, true);
});

test('staging: a low opening is named, and refused without table policing', () => {
  const state = afterDraw(table(konker, { hands: ['2H 3H 4H 9S 9D', '5C 6C 7C'], stockTop: 'KS' }));
  const stage: Stage = { ...EMPTY_STAGE, melds: [cs('2H 3H 4H')] };
  const preview = previewStage(viewFor(state, 0), 0, stage);
  assert.deepEqual(preview.flaws, ['LOW_OPENING']);
  assert.equal(preview.points, 9);
  assert.throws(() => applyAction(state, 0, toMove(stage, c('9S')), seeded(1)), (err: any) => err.code === 'LOW_OPENING');
});

test('staging: Seka lay-offs only on your own melds; Konker on anyone once open', () => {
  const sekaState = afterDraw(
    table(seka, {
      hands: ['8H 2C 5D', '4S'],
      opened: [true, true],
      melds: [
        { owner: 0, cards: '5H 6H 7H' },
        { owner: 1, cards: '8S 8D 8C' },
      ],
      stockTop: 'KD',
    }),
  );
  const sekaView = viewFor(sekaState, 0);
  const sekaPreview = previewStage(sekaView, 0, EMPTY_STAGE);
  assert.deepEqual([...layoffTargets(sekaView, 0, EMPTY_STAGE, sekaPreview, [c('8H')])], [1]);

  const konkerState = afterDraw(
    table(konker, {
      hands: ['8H 2C 5D', '4S'],
      opened: [true, true],
      melds: [
        { owner: 0, cards: '5H 6H 7H' },
        { owner: 1, cards: '8S 8D 8C' },
      ],
      stockTop: 'KD',
    }),
  );
  const konkerView = viewFor(konkerState, 0);
  const konkerPreview = previewStage(konkerView, 0, EMPTY_STAGE);
  assert.deepEqual(sorted([...layoffTargets(konkerView, 0, EMPTY_STAGE, konkerPreview, [c('8H')])]), [1, 2]);
});

test('staging: lay-offs on one meld are merged and accepted by the server', () => {
  const state = afterDraw(
    table(konker, { hands: ['8H 9H 5D 2C', '4S'], opened: [true, true], melds: [{ owner: 1, cards: '5H 6H 7H' }], stockTop: 'KD' }),
  );
  const view = viewFor(state, 0);
  let stage = addLayoff(EMPTY_STAGE, 1, [c('8H')]);
  stage = addLayoff(stage, 1, [c('9H')]);
  assert.deepEqual(stage.layoffs, [{ meld: 1, cards: cs('8H 9H') }]);
  const preview = previewStage(view, 0, stage);
  assert.equal(preview.error, null);
  assert.deepEqual(preview.melds[0].cards, cs('5H 6H 7H 8H 9H'));
  const after = applyAction(state, 0, toMove(stage, c('2C')), seeded(2));
  assert.deepEqual(after.melds[0].cards, preview.melds[0].cards);
});

test('staging: a swapped joker must be played, and the server agrees', () => {
  const state = afterDraw(
    table(konker, {
      hands: ['6H 9S 9D 2C', '4S'],
      opened: [true, true],
      melds: [{ owner: 1, cards: '5H JK 7H' }],
      stockTop: 'KD',
    }),
  );
  const view = viewFor(state, 0);
  const preview0 = previewStage(view, 0, EMPTY_STAGE);
  assert.deepEqual([...swapTargets(view, 0, EMPTY_STAGE, preview0, c('6H'))], [1]);
  assert.equal(swapTargets(view, 0, EMPTY_STAGE, preview0, c('9S')).size, 0);

  const swapped: Stage = { ...EMPTY_STAGE, swaps: [{ meld: 1, card: c('6H') }] };
  const preview1 = previewStage(view, 0, swapped);
  assert.deepEqual(preview1.mustUse, [c('JK')]);
  assert.deepEqual(preview1.melds[0].cards, cs('5H 6H 7H'));
  assert.throws(() => applyAction(state, 0, toMove(swapped, c('2C')), seeded(1)), (err: any) => err.code === 'USE_SWAPPED_JOKER');

  const used: Stage = { ...swapped, melds: [[c('9S'), c('9D'), c('JK')]] };
  const preview2 = previewStage(view, 0, used);
  assert.deepEqual(preview2.mustUse, []);
  assert.deepEqual(preview2.flaws, []);
  const after = applyAction(state, 0, toMove(used, c('2C')), seeded(1));
  assert.deepEqual(sorted(after.seats[0].hand), sorted(cs('KD')));
});

test('staging: taking the discard before opening must open with it', () => {
  const start = table(konker, { hands: ['KH KS 4C 7D', '3D'], discard: 'KD' });
  const state = applyAction(start, 0, { type: 'draw', source: 'discard' }, seeded(1));
  const view = viewFor(state, 0);
  assert.deepEqual(previewStage(view, 0, EMPTY_STAGE).flaws, ['DISCARD_PICKUP']);
  // Opening with it, but under 41: both rules are named.
  const low = previewStage(view, 0, { ...EMPTY_STAGE, melds: [cs('KH KS KD')] });
  assert.deepEqual(low.flaws, ['LOW_OPENING', 'DISCARD_PICKUP']);
});

test('staging: melds under review cannot be added to at a policed table', () => {
  const policed = rulesFor('konker', { policing: true });
  let state = table(policed, { hands: ['2H 3H 4H 9C KC', '5H 6C 8D 2S'], opened: [true, true], phase: 'play', stockTop: 'KD QD' });
  state = applyAction(state, 0, { type: 'play', melds: [cs('2H 3H 4H')], discard: c('9C') }, seeded(1));
  state = applyAction(state, 1, { type: 'draw', source: 'stock' }, seeded(1));
  const view = viewFor(state, 1);
  const preview = previewStage(view, 1, EMPTY_STAGE);
  assert.equal(layoffTargets(view, 1, EMPTY_STAGE, preview, [c('5H')]).size, 0);
  assert.equal(previewStage(view, 1, addLayoff(EMPTY_STAGE, 1, [c('5H')])).error, 'MELD_UNDER_REVIEW');
});

test('staging: every play the computer makes previews clean and leaves the same hand', () => {
  for (const [mode, players, seed] of [
    ['konker', 4, 11],
    ['konker', 2, 12],
    ['seka', 3, 13],
    ['seka', 4, 14],
  ] as const) {
    const random = seeded(seed);
    let state = newMatch(rulesFor(mode, mode === 'konker' ? { calledWild: { rank: 7, color: 'red' } } : {}), players, random);
    let checked = 0;
    for (let step = 0; step < 600 && state.phase !== 'over' && state.phase !== 'roundOver'; step++) {
      const seat = state.turn;
      const action = chooseAction(state, seat, 'hard', random)!;
      if (action.type === 'play') {
        const move = action as PlayMove;
        const stage: Stage = { swaps: move.swaps ?? [], melds: move.melds ?? [], layoffs: move.layoffs ?? [] };
        const preview = previewStage(viewFor(state, seat), seat, stage);
        assert.equal(preview.error, null, `${mode}: preview error`);
        assert.deepEqual(preview.flaws, [], `${mode}: preview flaws`);
        assert.deepEqual(preview.mustUse, [], `${mode}: jokers left to use`);
        const next = applyAction(state, seat, action, random);
        const left = [...preview.hand];
        if (move.discard !== null) left.splice(left.indexOf(move.discard), 1);
        assert.deepEqual(sorted(left), sorted(next.seats[seat].hand), `${mode}: hand after the play`);
        checked++;
        state = next;
      } else {
        state = applyAction(state, seat, action, random);
      }
    }
    assert.ok(checked > 10, `${mode}: enough plays checked (${checked})`);
  }
});
