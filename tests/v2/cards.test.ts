// Player-designed cards: the "My cards" library and choosing a card per game.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, nextMeta, plainAdmin, rejectsWithCode, superAdmin, useTestDatabase } from './helpers';
import * as players from '../../server/v2/players';
import * as hubs from '../../server/v2/hubs';
import * as cards from '../../server/v2/cards';
import * as wallet from '../../server/v2/wallet';
import { callNowForTests } from '../../server/v2/engine';
import { getConfigWithMeta, updateConfig } from '../../server/v2/config';
import { verifyLedger } from '../../server/v2/ledger';
import { randomCard } from '../../server/v2/fairness';
import type { BingoCard } from '../../types';

before(async () => {
  await useTestDatabase('bingo_night_test_cards');
  await setConfig({ startCountdownSeconds: 0, maxSavedCards: 3 });
});
after(() => closeTestDatabase());

async function setConfig(changes: Record<string, unknown>) {
  const { revision } = await getConfigWithMeta();
  await updateConfig(changes, revision, superAdmin);
}

let counter = 0;
async function player() {
  const name = `Card Player ${++counter}`;
  const auth = await players.register({ name, password: 'correct-horse' }, nextMeta());
  return { id: auth.player.id, name };
}

const hubInput = { pattern: 'Any Line', maxPlayers: 10, visibility: 'public' as const, speed: 'fast' as const, autoStart: false, stake: 10 };
const myCard = (hubDetail: { me: { card: BingoCard } | null }) => JSON.stringify(hubDetail.me!.card);

test('players save, rename, edit and delete their own cards', async () => {
  const p = await player();
  const card = randomCard();
  const saved = await cards.createSavedCard(p, { name: '  Lucky   Sevens ', card });
  assert.equal(saved.name, 'Lucky Sevens');
  assert.deepEqual(saved.card, card);

  const renamed = await cards.updateSavedCard(p, saved.id, { name: 'Friday' });
  assert.equal(renamed.name, 'Friday');
  const other = randomCard();
  const edited = await cards.updateSavedCard(p, saved.id, { card: other });
  assert.deepEqual(edited.card, other);

  const stranger = await player();
  await rejectsWithCode(cards.updateSavedCard(stranger, saved.id, { name: 'Mine now' }), 'CARD_NOT_FOUND');
  await rejectsWithCode(cards.deleteSavedCard(stranger, saved.id), 'CARD_NOT_FOUND');
  await cards.deleteSavedCard(p, saved.id);
  assert.equal((await cards.listSavedCards(p.id)).length, 0);
});

test('only valid 75-ball cards are accepted', async () => {
  const p = await player();
  const good = randomCard();
  const wrongColumn = good.map((row) => [...row]);
  wrongColumn[0][0] = 70; // 70 belongs to O, not B
  const duplicate = good.map((row) => [...row]);
  duplicate[1][0] = duplicate[0][0];
  const noFree = good.map((row) => [...row]);
  noFree[2][2] = 40;
  for (const bad of [wrongColumn, duplicate, noFree, [[1, 2, 3]], 'not a card', null]) {
    await rejectsWithCode(cards.createSavedCard(p, { card: bad }), 'INVALID_CARD');
  }
});

test('the same card cannot be saved twice, and the library has a limit', async () => {
  const p = await player();
  const card = randomCard();
  await cards.createSavedCard(p, { card });
  await rejectsWithCode(cards.createSavedCard(p, { card }), 'CARD_ALREADY_SAVED');
  await cards.createSavedCard(p, { card: randomCard() });
  await cards.createSavedCard(p, { card: randomCard() });
  await rejectsWithCode(cards.createSavedCard(p, { card: randomCard() }), 'SAVED_CARD_LIMIT');
});

test('a hub can be created and joined with a saved card or a one-off custom card', async () => {
  const owner = await player();
  const guest = await player();
  const saved = await cards.createSavedCard(owner, { name: 'Owner card', card: randomCard() });
  const hub = await hubs.createHub(owner, { ...hubInput, card: { source: 'saved', savedCardId: saved.id } });
  assert.equal(hub.me?.cardSource, 'saved');
  assert.equal(hub.me?.savedCardId, saved.id);
  assert.deepEqual(hub.me?.card, saved.card);

  const custom = randomCard();
  const joined = await hubs.joinHub(guest, hub.id, { source: 'custom', card: custom });
  assert.equal(joined.status, 'joined');
  if (joined.status !== 'joined') return;
  assert.equal(joined.hub.me?.cardSource, 'custom');
  assert.deepEqual(joined.hub.me?.card, custom);
  assert.equal((await cards.listSavedCards(guest.id)).length, 0, 'a one-off card is not saved');
  assert.equal((await cards.listSavedCards(owner.id))[0].timesUsed, 1);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('a custom card can be kept in My cards while joining', async () => {
  const owner = await player();
  const guest = await player();
  const hub = await hubs.createHub(owner, hubInput);
  const custom = randomCard();
  const joined = await hubs.joinHub(guest, hub.code, { source: 'custom', card: custom, saveAs: 'Kept' });
  assert.equal(joined.status, 'joined');
  const library = await cards.listSavedCards(guest.id);
  assert.equal(library.length, 1);
  assert.equal(library[0].name, 'Kept');
  if (joined.status === 'joined') assert.equal(joined.hub.me?.savedCardId, library[0].id);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('two players cannot hold the same card in one hub', async () => {
  const owner = await player();
  const guest = await player();
  const card = randomCard();
  const hub = await hubs.createHub(owner, { ...hubInput, card: { source: 'custom', card } });
  await rejectsWithCode(hubs.joinHub(guest, hub.id, { source: 'custom', card }), 'CARD_TAKEN');
  assert.equal((await wallet.getWallet(db(), guest.id)).spendable, 100, 'no stake taken for a refused seat');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('a saved card belongs to its owner only', async () => {
  const owner = await player();
  const thief = await player();
  const saved = await cards.createSavedCard(owner, { card: randomCard() });
  const hub = await hubs.createHub(owner, hubInput);
  await rejectsWithCode(hubs.joinHub(thief, hub.id, { source: 'saved', savedCardId: saved.id }), 'CARD_NOT_FOUND');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('changing the card before the start accepts any choice and counts toward the limit', async () => {
  const owner = await player();
  const hub = await hubs.createHub(owner, hubInput);
  const saved = await cards.createSavedCard(owner, { card: randomCard() });
  let detail = await hubs.changeCard(owner, hub.id, { source: 'saved', savedCardId: saved.id });
  assert.equal(detail.me?.cardSource, 'saved');
  assert.equal(detail.me?.shufflesLeft, 4);
  const custom = randomCard();
  detail = await hubs.changeCard(owner, hub.id, { source: 'custom', card: custom });
  assert.equal(myCard(detail), JSON.stringify(custom));
  detail = await hubs.changeCard(owner, hub.id, { source: 'random' });
  assert.equal(detail.me?.cardSource, 'random');
  // Re-picking your own current card is fine (it is not "taken" by someone else).
  detail = await hubs.changeCard(owner, hub.id, { source: 'custom', card: detail.me!.card });
  await hubs.shuffleCard(owner, hub.id);
  await rejectsWithCode(hubs.changeCard(owner, hub.id, { source: 'random' }), 'NO_SHUFFLES_LEFT');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('a private hub request keeps the chosen card until the owner approves', async () => {
  const owner = await player();
  const asker = await player();
  const custom = randomCard();
  const hub = await hubs.createHub(owner, { ...hubInput, visibility: 'private' });
  const asked = await hubs.joinHub(asker, hub.id, { source: 'custom', card: custom });
  assert.equal(asked.status, 'requested');
  if (asked.status !== 'requested') return;
  await hubs.respondToRequest(owner, asked.request.id, true);
  const detail = await hubs.getHubDetail(db(), hub.id, asker.id);
  assert.equal(detail.me?.cardSource, 'custom');
  assert.equal(myCard(detail), JSON.stringify(custom));
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('an approved request whose card became unusable gets a system card instead of failing', async () => {
  const owner = await player();
  const asker = await player();
  const saved = await cards.createSavedCard(asker, { card: randomCard() });
  const hub = await hubs.createHub(owner, { ...hubInput, visibility: 'private' });
  const asked = await hubs.joinHub(asker, hub.id, { source: 'saved', savedCardId: saved.id });
  if (asked.status !== 'requested') throw new Error('expected a request');
  await cards.deleteSavedCard(asker, saved.id);
  const approved = await hubs.respondToRequest(owner, asked.request.id, true);
  assert.equal(approved.status, 'joined');
  assert.equal((await hubs.getHubDetail(db(), hub.id, asker.id)).me?.cardSource, 'random');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('invited players pick their card when accepting', async () => {
  const owner = await player();
  const friend = await player();
  const custom = randomCard();
  const hub = await hubs.createHub(owner, { ...hubInput, visibility: 'private' });
  const invite = await hubs.invitePlayer(owner, hub.id, friend.id);
  await hubs.respondToRequest(friend, invite.id, true, { source: 'custom', card: custom });
  assert.equal(myCard(await hubs.getHubDetail(db(), hub.id, friend.id)), JSON.stringify(custom));
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('editing or deleting a saved card never changes a game in progress', async () => {
  const owner = await player();
  const guest = await player();
  const saved = await cards.createSavedCard(owner, { card: randomCard() });
  const hub = await hubs.createHub(owner, { ...hubInput, card: { source: 'saved', savedCardId: saved.id } });
  await hubs.joinHub(guest, hub.id);
  await hubs.startHub(owner, hub.id);
  await cards.updateSavedCard(owner, saved.id, { card: randomCard() });
  await cards.deleteSavedCard(owner, saved.id);
  assert.equal(myCard(await hubs.getHubDetail(db(), hub.id, owner.id)), JSON.stringify(saved.card));
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('custom cards play and settle like any other card', async () => {
  const a = await player();
  const b = await player();
  const hub = await hubs.createHub(a, { ...hubInput, card: { source: 'custom', card: randomCard() } });
  await hubs.joinHub(b, hub.id, { source: 'custom', card: randomCard(), saveAs: 'B card' });
  await hubs.startHub(a, hub.id);
  let detail = await hubs.getHubDetail(db(), hub.id, a.id);
  for (let i = 0; i < 75 && detail.status === 'running'; i++) {
    await callNowForTests(hub.id);
    detail = await hubs.getHubDetail(db(), hub.id, a.id);
  }
  assert.equal(detail.status, 'finished');
  assert.ok(detail.winners.length >= 1);
  const report = await verifyLedger();
  assert.equal(report.ok, true, report.problems.join('\n'));
});

test('when custom cards are turned off, only system cards are allowed', async () => {
  const p = await player();
  await setConfig({ customCardsEnabled: false });
  try {
    await rejectsWithCode(cards.createSavedCard(p, { card: randomCard() }), 'CUSTOM_CARDS_DISABLED');
    await rejectsWithCode(hubs.createHub(p, { ...hubInput, card: { source: 'custom', card: randomCard() } }), 'CUSTOM_CARDS_DISABLED');
    const hub = await hubs.createHub(p, { ...hubInput, card: { source: 'random' } });
    assert.equal(hub.me?.cardSource, 'random');
    await hubs.cancelHub(hub.id, 'test', plainAdmin);
  } finally {
    await setConfig({ customCardsEnabled: true });
  }
});
