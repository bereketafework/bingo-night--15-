// How the hand is held: groups kept in step with the cards, sorted the way a
// careful player sorts, and moved around by dragging. No card may ever be lost or
// doubled by any of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeMeld, newMatch } from '../../v2/shared/karta/rules';
import { arrangeHand, describeGroup, groupCards, insertAt, reconcile, without } from '../../v2/client/player/karta/table/arrange';
import { fitHand } from '../../v2/client/player/karta/table/HandRack';
import { cs, rulesFor, seeded } from './helpers';

const konker = rulesFor('konker');
const seka = rulesFor('seka');
const sorted = (cards: number[]) => [...cards].sort((a, b) => a - b);
const flat = (groups: number[][]) => sorted(groups.flat());

test('arrange: melds come first, then pairs that need one card, then the rest', () => {
  const hand = cs('KH KS KD 9C 10C JC 5H 6H 2S 2D AC 8D QS');
  const groups = arrangeHand(hand, 'auto', konker);
  assert.deepEqual(flat(groups), sorted(hand));
  assert.ok(analyzeMeld(groups[0], konker), 'first group is a meld');
  assert.ok(analyzeMeld(groups[1], konker), 'second group is a meld');
  const melds = groups.filter((g) => analyzeMeld(g, konker));
  assert.equal(melds.length, 2);
  // 5H 6H wait for a run; 2S 2D wait for a set.
  assert.ok(groups.some((g) => g.length === 2 && sorted(g).join() === sorted(cs('5H 6H')).join()));
  assert.ok(groups.some((g) => g.length === 2 && sorted(g).join() === sorted(cs('2S 2D')).join()));
});

test('arrange: by suit gives one group per suit, by rank keeps equal ranks together', () => {
  const hand = cs('3H 9S 3S 7H 9D KC 3C');
  const bySuit = arrangeHand(hand, 'suit', seka);
  assert.equal(bySuit.length, 4);
  assert.deepEqual(flat(bySuit), sorted(hand));
  const byRank = arrangeHand(hand, 'rank', seka);
  assert.deepEqual(sorted(byRank[0]), sorted(cs('3H 3S 3C')));
  assert.deepEqual(sorted(byRank[1]), sorted(cs('9S 9D')));
  assert.deepEqual(flat(byRank), sorted(hand));
});

test('reconcile: played cards leave, a drawn card joins the group it fits, a new hand is arranged', () => {
  const groups = [cs('KH KS KD'), cs('5H 6H'), cs('2C')];
  const afterDraw = reconcile(groups, cs('KH KS KD 5H 6H 2C 7H'), konker, 'auto');
  assert.deepEqual(afterDraw, [cs('KH KS KD'), cs('5H 6H 7H'), cs('2C')]);
  // A card that fits nowhere waits in a group of its own at the end.
  const stray = reconcile(afterDraw, cs('KH KS KD 5H 6H 7H 2C 9S'), konker, 'auto');
  assert.deepEqual(stray, [...afterDraw, cs('9S')]);
  const afterPlay = reconcile(afterDraw, cs('5H 6H 7H'), konker, 'auto');
  assert.deepEqual(afterPlay, [cs('5H 6H 7H')]);
  assert.equal(reconcile(afterPlay, cs('5H 6H 7H'), konker, 'auto'), afterPlay, 'unchanged groups are the same object');
  const fresh = reconcile(afterPlay, cs('AS AH AD 4C'), konker, 'auto');
  assert.deepEqual(flat(fresh), sorted(cs('AS AH AD 4C')));
  assert.ok(analyzeMeld(fresh[0], konker));
});

test('reconcile: a drawn card is slotted the way a player would, in every arrangement', () => {
  // Auto: the third card of a set, the card a pair of a suit is waiting for, a joker to the jokers.
  const auto = [cs('9S 9H'), cs('5D'), cs('QC 2H'), cs('JK')];
  const set = reconcile(auto, [...auto.flat(), ...cs('9D')], konker, 'auto');
  assert.deepEqual(sorted(set[0]), sorted(cs('9S 9H 9D')));
  const near = reconcile(auto, [...auto.flat(), ...cs('7D')], konker, 'auto');
  assert.deepEqual(near[1], cs('5D 7D'));
  const joker = reconcile(auto, [...auto.flat(), ...cs('JK2')], konker, 'auto');
  assert.deepEqual(joker[3], cs('JK JK2'));
  assert.equal(joker.length, 4);
  // By suit: into its suit, in rank order.
  const suits = [cs('3S 9S'), cs('4D 10D'), cs('KC')];
  const bySuit = reconcile(suits, [...suits.flat(), ...cs('8D')], seka, 'suit');
  assert.deepEqual(bySuit[1], cs('4D 8D 10D'));
  // By rank: next to the cards of its rank.
  const ranks = [cs('QS QH'), cs('3C 7D')];
  const byRank = reconcile(ranks, [...ranks.flat(), ...cs('QD')], seka, 'rank');
  assert.deepEqual(sorted(byRank[0]), sorted(cs('QS QH QD')));
  assert.equal(byRank.length, 2);
});

test('dragging: cards land where they are dropped, in a group or as a new one', () => {
  const groups = [cs('KH KS'), cs('5H 6H 8H'), cs('2C')];
  const moving = cs('KD');
  const base = [...groups, moving];
  const into = insertAt(without(base, moving), moving, { group: 0, index: 2, fresh: false });
  assert.deepEqual(into[0], cs('KH KS KD'));
  assert.equal(into.length, 3);
  const seven = cs('2C');
  const between = insertAt(without(groups, seven), seven, { group: 1, index: 2, fresh: false });
  assert.deepEqual(between[1], cs('5H 6H 2C 8H'));
  const alone = insertAt(without(groups, cs('8H')), cs('8H'), { group: 3, index: 0, fresh: true });
  assert.deepEqual(alone, [cs('KH KS'), cs('5H 6H'), cs('2C'), cs('8H')]);
});

test('grouping the selected cards puts them in meld order next to where they were', () => {
  const groups = [cs('2C 9D'), cs('7H 5H QS 6H')];
  const next = groupCards(groups, cs('7H 5H 6H'), konker);
  assert.deepEqual(next, [cs('2C 9D'), cs('QS'), cs('5H 6H 7H')]);
  assert.deepEqual(describeGroup(next[2], konker), { kind: 'run', points: 18 });
  assert.equal(describeGroup(next[0], konker), null);
});

test('arranging never loses or doubles a card, for any dealt hand', () => {
  for (const [rules, players] of [
    [konker, 5],
    [rulesFor('konker', { calledWild: { rank: 7, color: 'red' } }), 3],
    [seka, 4],
  ] as const) {
    for (let seed = 1; seed <= 12; seed++) {
      const state = newMatch(rules, players, seeded(seed));
      for (const seat of state.seats) {
        for (const mode of ['auto', 'suit', 'rank'] as const) {
          const groups = arrangeHand(seat.hand, mode, rules);
          assert.deepEqual(flat(groups), sorted(seat.hand), `${rules.mode} ${mode} seed ${seed}`);
          assert.ok(groups.every((g) => g.length > 0));
        }
      }
    }
  }
});

test('the hand fits its width: overlap and gaps shrink before the cards do', () => {
  const wide = fitHand(1000, 14, 5, 17);
  assert.equal(wide.font, 17);
  const phone = fitHand(360, 14, 5, 17);
  assert.ok(phone.font < 17 && phone.font >= 8.5);
  const used = (phone.font * (5 * 4 + 9 * phone.step + 4 * phone.gap));
  assert.ok(used <= 360.5, `fits: ${used}`);
  assert.ok(phone.step >= 1.15, 'every corner still shows');
});
