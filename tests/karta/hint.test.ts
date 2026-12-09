// Hints for practice games: they read only what the player can see and suggest one
// step at a time (which pile to draw from, a meld to lay, a card to add, what to throw).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viewFor } from '../../v2/shared/karta/rules';
import { adviseDraw, advisePlay } from '../../v2/client/player/karta/table/hint';
import { EMPTY_STAGE, previewStage } from '../../v2/client/player/karta/staging';
import { c, cs, rulesFor, table } from './helpers';

const konker = rulesFor('konker');
const seka = rulesFor('seka');
// The other player's hand, from the second deck so it never takes a card named in mine.
const OTHER = "AS' AH' 2C' 2D' 3C' 3D' 4C' 5S' 6H' 7S' 8H' 9S' 10C'";

test('hint, drawing in Konker before opening: take the discard only when it opens', () => {
  const hand = 'QH JH 10H KS KC 2D 5S 7C 9D 4H 3S 8C 6D';
  const opens = viewFor(table(konker, { hands: [hand, OTHER], discard: 'KD' }), 0);
  assert.deepEqual(adviseDraw(opens, 0), { kind: 'draw', source: 'discard', card: c('KD'), open: 60 });
  const useless = viewFor(table(konker, { hands: [hand, OTHER], discard: '2H' }), 0);
  assert.deepEqual(adviseDraw(useless, 0), { kind: 'draw', source: 'stock', card: c('2H') });
});

test('hint, drawing after opening: take a card that makes a meld or fits the table', () => {
  const hand = '7S 7H 2C 9D KH';
  const set = viewFor(table(konker, { hands: [hand, OTHER], opened: [true, true], discard: '7D' }), 0);
  assert.equal((adviseDraw(set, 0) as { source: string }).source, 'discard');
  const fits = viewFor(table(seka, { hands: ['4S 9D KH', '2H 6C 10D'], opened: [true, true], discard: 'QC', melds: [{ owner: 0, cards: 'JC 10C 9C' }] }), 0);
  assert.equal((adviseDraw(fits, 0) as { source: string }).source, 'discard');
  const notMine = viewFor(table(seka, { hands: ['4S 9D KH', '2H 6C 10D'], opened: [true, true], discard: 'QC', melds: [{ owner: 1, cards: 'JC 10C 9C' }] }), 0);
  assert.equal((adviseDraw(notMine, 0) as { source: string }).source, 'stock', 'in Seka only my own melds take cards');
});

const playView = (rules = konker, setup: Parameters<typeof table>[1]) => {
  const state = table(rules, { ...setup, phase: 'play' });
  return viewFor(state, 0);
};
const advise = (view: ReturnType<typeof viewFor>) => advisePlay(view, 0, EMPTY_STAGE, previewStage(view, 0, EMPTY_STAGE));

test('hint, playing: a meld first, then a card for the table, then the card to throw', () => {
  const meld = advise(playView(konker, { hands: ['6D 4D 5D KS 2H', OTHER], opened: [true, true] }));
  assert.deepEqual(meld, { kind: 'lay', cards: cs('4D 5D 6D'), meld: 'run' });
  const add = advise(playView(konker, { hands: ['8C KD 2S', OTHER], opened: [true, true], melds: [{ owner: 1, cards: '5C 6C 7C' }] }));
  assert.deepEqual(add, { kind: 'add', card: c('8C'), meld: 1 });
  const discard = advise(playView(konker, { hands: ['KS 2H 3H 9C', OTHER], opened: [true, true] }));
  assert.deepEqual(discard, { kind: 'discard', card: c('KS'), out: false });
  const out = advise(playView(konker, { hands: ['9C', OTHER], opened: [true, true] }));
  assert.deepEqual(out, { kind: 'discard', card: c('9C'), out: true });
});

test('hint, playing in Konker before opening: no melds under 41; a taken discard that cannot open goes back', () => {
  const state = table(konker, { hands: ['2S 3S 4S 9H KD 6C 8D 10S JC QD 5H 7C AD 4C', OTHER], phase: 'play' });
  state.drawn = { source: 'discard', card: c('4S') };
  const view = viewFor(state, 0);
  assert.deepEqual(advise(view), { kind: 'return', card: c('4S') });
  const low = advise(playView(konker, { hands: ['2S 3S 4S 9H KD 6C 8D 10S JC QD 5H 7C AD 4C', OTHER] }));
  assert.equal(low?.kind, 'discard', 'a 9-point run cannot open, so the hint is what to throw');
});
