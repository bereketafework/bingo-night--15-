// Karta rules: melds (sets, runs, wild cards, aces), Konker's 41 opening and its
// discard rule, joker swaps, Seka's own-melds-only lay-offs, going out, penalties,
// elimination, table policing, leaving and the timer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardLabel, makeDeck } from '../../v2/shared/karta/cards';
import {
  type KartaState,
  MAX_RESHUFFLES,
  NEVER_OPENED_PENALTY,
  analyzeMeld,
  applyAction,
  extendMeld,
  handPenalty,
  isWild,
  newMatch,
  normalizeRules,
  swapIndex,
  viewFor,
} from '../../v2/shared/karta/rules';
import { allCards, c, cs, rulesFor, seeded, table } from './helpers';

const konker = rulesFor('konker');
const seka = rulesFor('seka');
const rnd = seeded(7);

const act = (state: KartaState, seat: number, action: Parameters<typeof applyAction>[2]) => applyAction(state, seat, action, rnd);
const throwsCode = (fn: () => unknown, code: string) => assert.throws(fn, (err: any) => err?.code === code, `expected ${code}`);

test('cards: labels and deck sizes', () => {
  assert.equal(cardLabel(c('7H')), '7♥');
  assert.equal(cardLabel(c('10S')), '10♠');
  assert.equal(cardLabel(c("AD'")), 'A♦');
  assert.equal(cardLabel(c('JK')), 'Joker');
  assert.equal(makeDeck(2, 4).length, 108);
  assert.equal(makeDeck(1, 0).length, 52);
});

test('rules: options that do not apply to the mode are fixed', () => {
  assert.equal(normalizeRules({ mode: 'poker' }), null);
  const s = normalizeRules({ mode: 'seka', policing: true, calledWild: { rank: 7, color: 'red' }, aceHigh: true, limit: 300 })!;
  assert.equal(s.policing, false);
  assert.equal(s.calledWild, null);
  assert.equal(s.aceHigh, true);
  assert.equal(s.limit, 300);
  const k = normalizeRules({ mode: 'konker', aceHigh: false, limit: 123, calledWild: { rank: 7, color: 'red' }, format: 'elimination' })!;
  assert.equal(k.aceHigh, true);
  assert.equal(k.limit, 200);
  assert.deepEqual(k.calledWild, { rank: 7, color: 'red' });
  assert.equal(k.format, 'elimination');
});

test('sets: 3 or 4 of a rank in different suits, never the same card twice', () => {
  assert.equal(analyzeMeld(cs('KS KH KD'), konker)?.points, 30);
  assert.equal(analyzeMeld(cs('AS AH AD AC'), konker)?.points, 44);
  assert.equal(analyzeMeld(cs("9S 9S' 9H"), konker), null, 'two identical cards');
  assert.equal(analyzeMeld(cs("9S 9H 9D 9C 9H'"), konker), null, 'five cards');
  assert.equal(analyzeMeld(cs('9S 9H'), konker), null, 'two cards');
  assert.equal(analyzeMeld(cs('9S 9H 8D'), konker), null, 'mixed ranks');
});

test('runs: same suit in sequence, aces low or high but never around the corner', () => {
  assert.equal(analyzeMeld(cs('7C 8C 9C'), konker)?.points, 24);
  assert.equal(analyzeMeld(cs('AS 2S 3S'), konker)?.points, 6, 'ace low counts 1');
  assert.equal(analyzeMeld(cs('QS KS AS'), konker)?.points, 31, 'ace high counts 11');
  assert.equal(analyzeMeld(cs('KS AS 2S'), konker), null, 'no wrap');
  assert.equal(analyzeMeld(cs('7C 8C 9D'), konker), null, 'mixed suits');
  assert.equal(analyzeMeld(cs('7C 9C 10C'), konker), null, 'gap');
  assert.deepEqual(analyzeMeld(cs('9C 7C 8C'), konker)?.cards, cs('7C 8C 9C'), 'laid out in order');
  // Seka: aces are low unless the table allows them high.
  assert.equal(analyzeMeld(cs('QS KS AS'), seka), null);
  assert.ok(analyzeMeld(cs('QS KS AS'), rulesFor('seka', { aceHigh: true })));
  assert.ok(analyzeMeld(cs('AS 2S 3S'), seka));
});

test('wild cards fill gaps, need two natural cards, and count as the card they stand for', () => {
  const run = analyzeMeld(cs('10H JK QH'), konker)!;
  assert.equal(run.kind, 'run');
  assert.deepEqual(run.cards, cs('10H JK QH'));
  assert.equal(run.points, 30);
  assert.equal(analyzeMeld(cs('10H JK JK2'), konker), null, 'only one natural card');
  // A spare wild goes on the high end, or the low end when the run already ends at the ace.
  assert.deepEqual(analyzeMeld(cs('5D 6D JK'), konker)!.cards, cs('5D 6D JK'));
  assert.equal(analyzeMeld(cs('5D 6D JK'), konker)!.rank, 5);
  assert.equal(analyzeMeld(cs('KD AD JK'), konker)!.rank, 12);
  const set = analyzeMeld(cs('7S 7H JK'), konker)!;
  assert.equal(set.kind, 'set');
  assert.equal(set.points, 21);
  assert.equal(analyzeMeld(cs('7S 7H 7D 7C JK'), konker), null, 'a set has at most 4 cards');
});

test('called wild cards: the table can call a rank and colour wild', () => {
  const red7 = rulesFor('konker', { calledWild: { rank: 7, color: 'red' } });
  assert.ok(isWild(c('7H'), red7));
  assert.ok(isWild(c("7D'"), red7));
  assert.ok(!isWild(c('7S'), red7));
  assert.ok(analyzeMeld(cs('KS KH 7D'), red7));
  assert.equal(handPenalty(cs('7H JK AS KS 5C'), red7), 20 + 20 + 11 + 10 + 5);
});

test('extending melds and swapping jokers', () => {
  const run = { kind: 'run' as const, ...analyzeMeld(cs('5S 6S 7S'), konker)! };
  assert.deepEqual(extendMeld(run, cs('4S'), konker)?.cards, cs('4S 5S 6S 7S'));
  assert.deepEqual(extendMeld(run, cs('8S 9S'), konker)?.cards, cs('5S 6S 7S 8S 9S'));
  assert.deepEqual(extendMeld(run, cs('9S JK'), konker)?.cards, cs('5S 6S 7S JK 9S'), 'a wild fills the gap');
  assert.equal(extendMeld(run, cs('9S'), konker), null);
  assert.equal(extendMeld(run, cs("6S'"), konker), null, 'no duplicate position');
  const set = analyzeMeld(cs('KS KH KD'), konker)!;
  assert.ok(extendMeld(set, cs('KC'), konker));
  assert.equal(extendMeld(set, cs("KH'"), konker), null, 'that suit is already there');

  const withJoker = analyzeMeld(cs('10H JK QH'), konker)!;
  assert.equal(swapIndex(withJoker, c('JH'), konker), 1);
  assert.equal(swapIndex(withJoker, c('JS'), konker), -1, 'not the exact card');
  const setJoker = analyzeMeld(cs('7S 7H JK'), konker)!;
  assert.equal(swapIndex(setJoker, c('7D'), konker), 2);
  assert.equal(swapIndex(setJoker, c("7S'"), konker), -1);
});

test('dealing: Konker 14 for the dealer and 13 for the rest; Seka 11 and 10. The dealer discards first', () => {
  const k = newMatch(konker, 4, seeded(3), 2);
  assert.deepEqual(k.seats.map((s) => s.hand.length), [13, 13, 14, 13]);
  assert.equal(k.stock.length, 108 - 53);
  assert.equal(k.turn, 2);
  assert.equal(k.phase, 'play');
  assert.equal(new Set(allCards(k)).size, 108);
  throwsCode(() => act(k, 2, { type: 'draw', source: 'stock' }), 'ALREADY_DREW');
  throwsCode(() => act(k, 0, { type: 'play', discard: k.seats[0].hand[0] }), 'NOT_YOUR_TURN');
  const after = act(k, 2, { type: 'play', discard: k.seats[2].hand[0] });
  assert.equal(after.turn, 3);
  assert.equal(after.phase, 'draw');
  assert.equal(after.discard.length, 1);

  const s = newMatch(seka, 2, seeded(4));
  assert.deepEqual(s.seats.map((x) => x.hand.length), [11, 10]);
  assert.equal(s.stock.length, 31);
  throwsCode(() => newMatch(seka, 5, rnd), 'INVALID_ACTION');
});

test('Konker opening: 41 points or more in one turn; 39 is refused', () => {
  const start = table(konker, { hands: ['KS KH KD 7C 8C 9C 2D 5H', '3S 4S 5S'], phase: 'play' });
  const opened = act(start, 0, { type: 'play', melds: [cs('KS KH KD'), cs('7C 8C 9C')], discard: c('2D') });
  assert.equal(opened.seats[0].opened, true);
  assert.equal(opened.melds.length, 2);
  assert.deepEqual(opened.seats[0].hand, cs('5H'));

  const low = table(konker, { hands: ['QS QH QD 2S 3S 4S 9D 5H', '6S'], phase: 'play' });
  throwsCode(() => act(low, 0, { type: 'play', melds: [cs('QS QH QD'), cs('2S 3S 4S')], discard: c('9D') }), 'LOW_OPENING');
  // Adding to melds before opening is not allowed either.
  const table2 = table(konker, { hands: ['KC 5H', '6S'], phase: 'play', melds: [{ owner: 1, cards: 'KS KH KD' }] });
  throwsCode(() => act(table2, 0, { type: 'play', layoffs: [{ meld: 1, cards: [c('KC')] }], discard: c('5H') }), 'NOT_OPENED');
});

test('Konker discard: before opening only to open with it; it can be put back', () => {
  const state = table(konker, { hands: ['4S 9H', 'KH KD QS QH QD 2C'], turn: 1, discard: 'KS', stockTop: '8D' });
  const took = act(state, 1, { type: 'draw', source: 'discard' });
  // Not using it to open is refused...
  throwsCode(() => act(took, 1, { type: 'play', discard: c('2C') }), 'DISCARD_PICKUP');
  // ...using it in a 41+ opening is fine (KKK = 30 + QQQ = 30).
  const done = act(took, 1, { type: 'play', melds: [cs('KS KH KD'), cs('QS QH QD')], discard: c('2C') });
  assert.equal(done.seats[1].opened, true);
  // Or put it back and draw from the stock.
  const back = act(took, 1, { type: 'return' });
  assert.equal(back.phase, 'draw');
  assert.equal(back.discard[back.discard.length - 1], c('KS'));
  const drew = act(back, 1, { type: 'draw', source: 'stock' });
  assert.equal(drew.drawn?.card, c('8D'));
  // Once opened, the discard can be taken freely.
  const open = table(konker, { hands: ['4S', '2C 3C'], turn: 1, discard: 'KS', opened: [false, true] });
  const free = act(act(open, 1, { type: 'draw', source: 'discard' }), 1, { type: 'play', discard: c('2C') });
  assert.equal(free.turn, 0);
});

test('Konker lay-offs on anyone’s melds and joker swaps (the joker must be played at once)', () => {
  const state = table(konker, {
    hands: ['KC JH 9S 9D 4C 2H', '5S'],
    phase: 'play',
    opened: [true, true],
    melds: [
      { owner: 1, cards: 'KS KH KD' },
      { owner: 1, cards: '10H JK QH' },
    ],
  });
  const after = act(state, 0, {
    type: 'play',
    layoffs: [{ meld: 1, cards: [c('KC')] }],
    swaps: [{ meld: 2, card: c('JH') }],
    melds: [cs('9S 9D JK')],
    discard: c('2H'),
  });
  assert.deepEqual(after.melds.find((m) => m.id === 2)!.cards, cs('10H JH QH'));
  assert.equal(after.melds.find((m) => m.id === 1)!.cards.length, 4);
  assert.deepEqual(after.seats[0].hand, cs('4C'));
  // Keeping the joker is refused.
  throwsCode(
    () => act(state, 0, { type: 'play', swaps: [{ meld: 2, card: c('JH') }], discard: c('2H') }),
    'USE_SWAPPED_JOKER',
  );
  throwsCode(() => act(state, 0, { type: 'play', swaps: [{ meld: 2, card: c('9S') }], discard: c('2H') }), 'BAD_SWAP');
});

test('Seka: no opening minimum, the discard is always free, and lay-offs only on your own melds', () => {
  const state = table(seka, {
    hands: ['4S 5S 6S 2D 9H', 'JS JH 7C 8D'],
    turn: 1,
    discard: 'JC',
    melds: [{ owner: 0, cards: '8C 9C 10C' }],
  });
  const took = act(state, 1, { type: 'draw', source: 'discard' });
  const played = act(took, 1, { type: 'play', melds: [cs('JS JH JC')], discard: c('8D') });
  assert.equal(played.seats[1].opened, true);
  const drew = act(played, 0, { type: 'draw', source: 'stock' });
  const seat1Turn: KartaState = { ...played, phase: 'play', turn: 1 };
  throwsCode(() => act(seat1Turn, 1, { type: 'play', layoffs: [{ meld: 1, cards: [c('7C')] }], discard: c('JS') }), 'NOT_YOUR_MELD');
  const own = act(drew, 0, { type: 'play', melds: [cs('4S 5S 6S')], discard: c('2D') });
  assert.equal(own.melds.length, 3);
});

test('going out: meld everything and discard the last card; the others count their hands', () => {
  const state = table(konker, {
    hands: ['9S', 'AS KH 7C', 'QS QH'],
    phase: 'draw',
    opened: [true, true, false],
    stockTop: '5D',
    melds: [{ owner: 1, cards: '5S 5H 5C' }],
  });
  throwsCode(() => act(act(state, 0, { type: 'draw', source: 'stock' }), 0, { type: 'play', discard: null }), 'MUST_DISCARD');
  const drew = act(state, 0, { type: 'draw', source: 'stock' });
  const out = act(drew, 0, { type: 'play', layoffs: [{ meld: 1, cards: [c('5D')] }], melds: [], discard: c('9S') });
  assert.equal(out.phase, 'over');
  assert.deepEqual(out.result, { winners: [0], reason: 'out' });
  const round = out.rounds[0];
  assert.deepEqual(round.penalties, [0, 11 + 10 + 7, NEVER_OPENED_PENALTY]);
  assert.deepEqual(round.hands[2], cs('QS QH'));
  // Melding everything without a discard is only a clean Konker (never opened before).
  const keep = table(konker, { hands: ['5S 6S 7S', '2C'], phase: 'play', opened: [true, false] });
  throwsCode(() => act(keep, 0, { type: 'play', melds: [cs('5S 6S 7S')], discard: null }), 'KEEP_ONE');
});

test('clean Konker: all 14 cards down in one turn without having opened before', () => {
  const state = table(konker, {
    hands: ['AS KS QS JS 10S 9S 8S 7S 7H 7D 2C 3C 4C 5C', '2D'],
    phase: 'play',
  });
  const out = act(state, 0, { type: 'play', melds: [cs('AS KS QS JS 10S 9S 8S'), cs('7S 7H 7D'), cs('2C 3C 4C 5C')], discard: null });
  assert.equal(out.rounds[0].clean, true);
  assert.deepEqual(out.result?.winners, [0]);
});

test('Seka going out needs a final discard', () => {
  const state = table(seka, { hands: ['4S 5S 6S', '2D'], phase: 'play' });
  throwsCode(() => act(state, 0, { type: 'play', melds: [cs('4S 5S 6S')], discard: null }), 'KEEP_ONE');
});

test('elimination: penalties add up, the dealer moves on, and the last player under the limit wins', () => {
  const rules = rulesFor('konker', { format: 'elimination', limit: 100 });
  const round1 = table(rules, {
    hands: ['KS KH KD QS QH QD 2C', '3D', '4D'],
    phase: 'play',
    opened: [false, false, true],
  });
  const done = act(round1, 0, { type: 'play', melds: [cs('KS KH KD'), cs('QS QH QD')], discard: c('2C') });
  assert.equal(done.phase, 'roundOver');
  assert.deepEqual(done.rounds[0].penalties, [0, 100, 4]);
  assert.deepEqual(done.rounds[0].eliminated, [1]);
  assert.equal(done.seats[1].out, true);
  const next = act(done, 0, { type: 'next' });
  assert.equal(next.round, round1.round + 1);
  assert.equal(next.dealer, 2, 'the eliminated seat is skipped');
  assert.equal(next.seats[1].hand.length, 0);
  assert.equal(next.seats[2].hand.length, 14);
  assert.equal(next.seats[0].score, 0);
});

test('table policing: a low opening stands until called out; a correct call undoes it with a penalty card', () => {
  const rules = rulesFor('konker', { policing: true });
  const state = table(rules, { hands: ['QS QH QD 2S 3S 4S 9D 5H', '6S 7H', '8C'], phase: 'play', stockTop: 'KC AC' });
  const played = act(state, 0, { type: 'play', melds: [cs('QS QH QD'), cs('2S 3S 4S')], discard: c('9D') });
  assert.equal(played.seats[0].opened, true);
  assert.deepEqual(played.lastPlay?.flaws, ['LOW_OPENING']);
  const view = viewFor(played, 1);
  assert.equal(view.lastPlay?.callable, true);
  assert.equal((view.lastPlay as any).flaws, undefined, 'other players cannot see the mistake');
  // The new melds cannot be touched while they can still be called.
  const called = act(played, 2, { type: 'callout' });
  assert.equal(called.melds.length, 0);
  assert.equal(called.seats[0].opened, false);
  const byNumber = (a: number, b: number) => a - b;
  assert.deepEqual([...called.seats[0].hand].sort(byNumber), [...cs('QS QH QD 2S 3S 4S 5H'), c('KC')].sort(byNumber));
  assert.equal(called.discard[called.discard.length - 1], c('9D'), 'the discard stays');
  throwsCode(() => act(called, 1, { type: 'callout' }), 'NOTHING_TO_CALL');
});

test('table policing: a false call costs the caller a card; going out is always checked', () => {
  const rules = rulesFor('konker', { policing: true });
  const state = table(rules, { hands: ['KS KH KD QS QH QD 2C 9H', '6S'], phase: 'play', stockTop: '3H' });
  const played = act(state, 0, { type: 'play', melds: [cs('KS KH KD'), cs('QS QH QD')], discard: c('2C') });
  const wrong = act(played, 1, { type: 'callout' });
  assert.equal(wrong.melds.length, 2);
  assert.deepEqual(wrong.seats[1].hand, cs('6S 3H'));
  const out = table(rules, { hands: ['QS QH QD 2S 3S 4S 9D', '6S'], phase: 'play' });
  throwsCode(() => act(out, 0, { type: 'play', melds: [cs('QS QH QD'), cs('2S 3S 4S')], discard: c('9D') }), 'LOW_OPENING');
  // Melds still under review cannot be added to.
  const review = act(played, 1, { type: 'draw', source: 'stock' });
  throwsCode(() => act({ ...review, seats: review.seats.map((s, i) => (i === 1 ? { ...s, opened: true } : s)) }, 1, {
    type: 'play',
    layoffs: [{ meld: review.melds[0].id, cards: [review.seats[1].hand[0]] }],
    discard: review.seats[1].hand[1],
  }), 'MELD_UNDER_REVIEW');
});

test('leaving: with two players the other wins; with more the game goes on', () => {
  const two = newMatch(konker, 2, seeded(9));
  const left = act(two, 1, { type: 'leave' });
  assert.deepEqual(left.result, { winners: [0], reason: 'forfeit' });
  const three = newMatch(seka, 3, seeded(9));
  const gone = act(three, 0, { type: 'leave' });
  assert.equal(gone.result, null);
  assert.equal(gone.turn, 1);
  assert.equal(gone.phase, 'draw');
});

test('the timer draws and discards for an idle player, and drops them after three turns', () => {
  let state = newMatch(seka, 2, seeded(11));
  state = act(state, 0, { type: 'timeout' });
  assert.equal(state.turn, 1);
  assert.equal(state.seats[0].hand.length, 10);
  assert.equal(state.seats[0].idle, 1);
  state = act(state, 1, { type: 'draw', source: 'stock' });
  state = act(state, 1, { type: 'play', discard: state.seats[1].hand[0] });
  state = act(state, 0, { type: 'timeout' });
  state = act(state, 1, { type: 'timeout' });
  state = act(state, 0, { type: 'timeout' });
  assert.deepEqual(state.result, { winners: [1], reason: 'forfeit' });
});

test('the stock is rebuilt from the discard pile, and a round with no cards left is blocked', () => {
  const state = table(seka, { hands: ['2S 9D', '3H 8C'], phase: 'play', discard: 'KD QD JD' });
  state.stock = [];
  const after = act(state, 0, { type: 'play', discard: c('9D') });
  assert.equal(after.reshuffles, 1);
  assert.equal(after.stock.length, 3);
  assert.deepEqual(after.discard, cs('9D'));
  const blocked = { ...state, reshuffles: MAX_RESHUFFLES };
  const end = act(blocked, 0, { type: 'play', discard: c('9D') });
  assert.equal(end.result?.reason, 'blocked');
  assert.deepEqual(end.result?.winners, [0], 'lowest hand wins a blocked round');
});

test('views: only your own hand; the stock card someone else drew stays hidden', () => {
  const state = newMatch(konker, 3, seeded(5));
  const v = viewFor(state, 1);
  assert.equal(v.hand?.length, 13);
  assert.equal(v.seats[0].handCount, 14);
  assert.equal((v as any).stock, undefined);
  const drew = act(act(state, 0, { type: 'play', discard: state.seats[0].hand[0] }), 1, { type: 'draw', source: 'stock' });
  assert.equal(viewFor(drew, 2).drawn?.card, null);
  assert.equal(viewFor(drew, 1).drawn?.card, drew.drawn?.card);
  assert.equal(viewFor(drew, null).hand, null);
});
