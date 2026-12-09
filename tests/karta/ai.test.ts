// The Karta computer opponent: finds good melds, opens only with 41, never makes an
// illegal play, and finishes whole games (both modes, every table size, elimination
// and table policing) without losing or duplicating a card.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type KartaAiLevel, chooseAction, findMelds, wantsToCallOut } from '../../v2/shared/karta/ai';
import { type KartaRules, type KartaState, OPEN_POINTS, applyAction, newMatch } from '../../v2/shared/karta/rules';
import { allCards, c, cs, rulesFor, seeded, table } from './helpers';

test('findMelds: the split with the least left over, or the most points for an opening', () => {
  const konker = rulesFor('konker');
  const hand = cs('KS KH KD 7C 8C 9C 10C 2D 5H JK');
  const least = findMelds(hand, konker, { maximize: 'deadwood' });
  assert.deepEqual(least.rest.sort(), cs('2D 5H').sort());
  assert.equal(least.dead, 7);
  const most = findMelds(cs('KS KH KD 7C 8C 9C 2D'), konker, { maximize: 'points' });
  assert.equal(most.points, 54);
  // Two copies of a card can go to two different melds.
  const copies = findMelds(cs("7H 7H' 7S 7D 8H 9H"), konker, { maximize: 'deadwood' });
  assert.equal(copies.rest.length, 0);
  // mustInclude: a discard taken before opening has to be in a meld.
  const forced = findMelds(cs('QS QH QD 4C 5C 6C KH'), konker, { maximize: 'points', mustInclude: c('KH') });
  assert.equal(forced.melds.length, 0, 'KH fits no meld here');
});

test('the computer opens Konker only with 41 or more, and only takes the discard to open', () => {
  const rules = rulesFor('konker');
  const weak = table(rules, { hands: ['2S 3S 4S 9D 9H 5C 6C 8H JD QC KH 2H 3D', 'AS'], discard: 'KD' });
  const draw = chooseAction(weak, 0, 'hard', seeded(1));
  assert.deepEqual(draw, { type: 'draw', source: 'stock' });
  const strong = table(rules, { hands: ['KS KH QS QH QD 2C 9H 4D 6S 8C JD 3H 5D', 'AS'], discard: 'KD' });
  assert.deepEqual(chooseAction(strong, 0, 'hard', seeded(1)), { type: 'draw', source: 'discard' });
  const took = applyAction(strong, 0, { type: 'draw', source: 'discard' }, seeded(1));
  const play = chooseAction(took, 0, 'hard', seeded(1));
  assert.equal(play?.type, 'play');
  const after = applyAction(took, 0, play!, seeded(1));
  assert.equal(after.seats[0].opened, true);
  assert.ok(after.melds.some((m) => m.cards.includes(c('KD'))));
});

/** Plays a whole game with computer players; checks every action is legal and no card is lost or duplicated. */
function playOut(rules: KartaRules, players: number, seed: number, levels: KartaAiLevel[]): { state: KartaState; actions: number } {
  const random = seeded(seed);
  let state = newMatch(rules, players, random, seed % players);
  const deckSize = rules.mode === 'konker' ? 108 : 52;
  let actions = 0;
  const calledPlays = new Set<number>();
  for (let guard = 0; guard < 6000 && state.phase !== 'over'; guard++) {
    if (state.phase === 'roundOver') {
      state = applyAction(state, 0, { type: 'next' }, random);
      continue;
    }
    // Table policing: other computers may call out the last play once.
    if (state.lastPlay && !calledPlays.has(state.seq)) {
      calledPlays.add(state.seq);
      for (let seat = 0; seat < players; seat++) {
        if (wantsToCallOut(state, seat, levels[seat % levels.length], random)) {
          state = applyAction(state, seat, { type: 'callout' }, random);
          break;
        }
      }
    }
    const seat = state.turn;
    const action = chooseAction(state, seat, levels[seat % levels.length], random);
    assert.ok(action, `no action for seat ${seat} in phase ${state.phase}`);
    state = applyAction(state, seat, action!, random);
    actions++;
    const cards = allCards(state);
    assert.equal(cards.length, deckSize, `card count after action ${actions}`);
    assert.equal(new Set(cards).size, deckSize, `duplicate card after action ${actions}`);
    for (const meld of state.melds) {
      if (meld.kind === 'loose') assert.ok(rules.policing, 'illegal melds only stand at policed tables');
    }
  }
  assert.equal(state.phase, 'over', 'the game finished');
  assert.ok(state.result && state.result.winners.length >= 1);
  return { state, actions };
}

test('computer games finish legally: Konker with 2 to 5 players', () => {
  for (let players = 2; players <= 5; players++) {
    for (const seed of [1, 2, 3]) {
      const { state } = playOut(rulesFor('konker'), players, seed * 10 + players, ['hard', 'medium', 'easy']);
      for (const round of state.rounds) {
        if (round.winner !== null) assert.equal(round.penalties[round.winner], 0);
      }
    }
  }
});

test('computer games finish legally: Seka with 2 to 4 players, aces high or low', () => {
  for (let players = 2; players <= 4; players++) {
    for (const seed of [4, 5, 6]) {
      playOut(rulesFor('seka', { aceHigh: seed % 2 === 0 }), players, seed * 10 + players, ['medium', 'hard']);
    }
  }
});

test('computer games finish legally: elimination, called wild cards and table policing', () => {
  const elimination = playOut(rulesFor('konker', { format: 'elimination', limit: 100 }), 3, 77, ['hard', 'medium', 'easy']);
  assert.ok(elimination.state.rounds.length >= 1);
  const totals = elimination.state.rounds[elimination.state.rounds.length - 1].totals;
  const winner = elimination.state.result!.winners[0];
  assert.ok(totals[winner] < 100 || elimination.state.result!.winners.length > 1);
  playOut(rulesFor('konker', { calledWild: { rank: 7, color: 'red' } }), 4, 78, ['hard']);
  playOut(rulesFor('konker', { policing: true }), 3, 79, ['easy', 'hard']);
  playOut(rulesFor('seka', { format: 'elimination', limit: 100 }), 2, 80, ['hard', 'easy']);
});

test('the computer opening play is worth at least 41', () => {
  for (const seed of [11, 12, 13, 14, 15]) {
    const random = seeded(seed);
    let state = newMatch(rulesFor('konker'), 3, random);
    for (let i = 0; i < 400 && state.phase !== 'over' && state.phase !== 'roundOver'; i++) {
      const seat = state.turn;
      const before = state.seats[seat].opened;
      const action = chooseAction(state, seat, 'hard', random)!;
      const next = applyAction(state, seat, action, random);
      const opening = next.log.find((e) => e.seq === next.seq && e.kind === 'open');
      if (!before && opening && opening.kind === 'open') assert.ok(opening.points >= OPEN_POINTS);
      state = next;
    }
  }
});
