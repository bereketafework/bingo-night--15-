// Game hubs: escrowed stakes, the per-stake hub limit, joining rules, refunds,
// a full game played to the end, settlement and provably fair draws.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, nextMeta, plainAdmin, rejectsWithCode, superAdmin, useTestDatabase } from './helpers';
import * as players from '../../server/v2/players';
import * as wallet from '../../server/v2/wallet';
import * as hubs from '../../server/v2/hubs';
import { callNowForTests } from '../../server/v2/engine';
import { getConfigWithMeta, updateConfig } from '../../server/v2/config';
import { getSupply } from '../../server/v2/admin';
import { Accounts, getAccountBalance, verifyLedger } from '../../server/v2/ledger';
import { drawSequence, seedHash } from '../../server/v2/fairness';
import { checkWin, marksFromCalls } from '../../services/gameLogic';
import { splitPot } from '../../v2/shared/config';
import type { WinningPattern } from '../../types';

before(async () => {
  await useTestDatabase('bingo_night_test_hubs');
  const { revision } = await getConfigWithMeta();
  await updateConfig({ startCountdownSeconds: 0, purchaseMaxPending: 50 }, revision, superAdmin);
});
after(() => closeTestDatabase());

let counter = 0;
async function player(purchase = 0) {
  const name = `Hub Player ${++counter}`;
  const auth = await players.register({ name, password: 'correct-horse' }, nextMeta());
  const p = { id: auth.player.id, name };
  if (purchase > 0) {
    const request = await wallet.createPurchaseRequest(p, { amount: purchase });
    await wallet.reviewRequest(superAdmin, request.id, 'approve', undefined);
  }
  return p;
}

const w = (id: string) => wallet.getWallet(db(), id);
const escrow = (hubId: string) => getAccountBalance(db(), Accounts.escrow(hubId).code);
const baseHub = { pattern: 'Any Line', maxPlayers: 10, visibility: 'public' as const, speed: 'fast' as const, autoStart: false };

test('creating a hub escrows the creator stake, bonus coins first', async () => {
  const owner = await player(100);
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 50 });
  assert.equal(hub.status, 'waiting');
  assert.equal(hub.playerCount, 1);
  assert.equal(hub.me?.status, 'active');
  assert.equal(await escrow(hub.id), 50);
  const balance = await w(owner.id);
  assert.equal(balance.bonus, 50, 'stakes spend bonus coins first');
  assert.equal(balance.purchased, 100);
  assert.equal(hub.seedHash.length, 64);
  assert.equal(hub.seed, null, 'the seed stays secret until the game ends');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('only allowed stakes and enabled patterns are accepted', async () => {
  const p = await player();
  await rejectsWithCode(hubs.createHub(p, { ...baseHub, stake: 37 }), 'INVALID_STAKE');
  await rejectsWithCode(hubs.createHub(p, { ...baseHub, stake: 10, pattern: 'Nope' }), 'INVALID_PATTERN');
  await rejectsWithCode(hubs.createHub(p, { ...baseHub, stake: 10, maxPlayers: 1 }), 'INVALID_MAX_PLAYERS');
});

test('at most five open hubs per stake amount; everyone else must join one', async () => {
  const owners = await Promise.all(Array.from({ length: 6 }, () => player()));
  const created = [];
  for (const owner of owners.slice(0, 5)) created.push(await hubs.createHub(owner, { ...baseHub, stake: 20 }));
  await rejectsWithCode(hubs.createHub(owners[5], { ...baseHub, stake: 20 }), 'STAKE_HUB_LIMIT');
  // A different stake is still fine, and joining an existing 20-coin hub works.
  const other = await hubs.createHub(owners[5], { ...baseHub, stake: 10 });
  await hubs.leaveHub(owners[5], other.id);
  const joined = await hubs.joinHub(owners[5], created[0].code);
  assert.equal(joined.status, 'joined');
  for (const hub of created) await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('concurrent creation respects the per-stake limit', async () => {
  const owners = await Promise.all(Array.from({ length: 9 }, () => player()));
  const results = await Promise.allSettled(owners.map((o) => hubs.createHub(o, { ...baseHub, stake: 100 })));
  const created = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled').map((r) => r.value);
  const refused = results.filter((r) => r.status === 'rejected').map((r: any) => r.reason.code);
  assert.equal(created.length, 5);
  assert.deepEqual([...new Set(refused)], ['STAKE_HUB_LIMIT']);
  for (const hub of created) await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('a player can only sit in one live hub at a time', async () => {
  const a = await player();
  const b = await player();
  const hubA = await hubs.createHub(a, { ...baseHub, stake: 10 });
  await rejectsWithCode(hubs.createHub(a, { ...baseHub, stake: 50 }), 'ALREADY_IN_HUB');
  const hubB = await hubs.createHub(b, { ...baseHub, stake: 10 });
  await rejectsWithCode(hubs.joinHub(a, hubB.id), 'ALREADY_IN_HUB');
  await hubs.cancelHub(hubA.id, 'test', plainAdmin);
  await hubs.cancelHub(hubB.id, 'test', plainAdmin);
});

test('players without enough coins cannot join', async () => {
  const rich = await player(1000);
  const poor = await player();
  const hub = await hubs.createHub(rich, { ...baseHub, stake: 500 });
  await rejectsWithCode(hubs.joinHub(poor, hub.id), 'INSUFFICIENT_FUNDS');
  assert.equal((await w(poor.id)).spendable, 100);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('leaving refunds the exact buckets; the owner leaving hands the hub over', async () => {
  const owner = await player();
  const guest = await player(30);
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 100 });
  // guest has 100 bonus + 30 purchased: stake takes 100 bonus.
  await hubs.joinHub(guest, hub.id);
  assert.equal(await escrow(hub.id), 200);
  await hubs.leaveHub(owner, hub.id);
  const after = await hubs.getHubDetail(db(), hub.id, guest.id);
  assert.equal(after.status, 'waiting');
  assert.equal(after.ownerId, guest.id, 'ownership passes to the next player');
  assert.deepEqual(await w(owner.id), { bonus: 100, purchased: 0, winnings: 0, held: 0, spendable: 100, returnable: 0 });
  await hubs.leaveHub(guest, hub.id);
  const closed = await hubs.getHubDetail(db(), hub.id, guest.id);
  assert.equal(closed.status, 'cancelled');
  assert.equal(closed.cancelReason, 'owner_left');
  assert.equal(await escrow(hub.id), 0);
  const g = await w(guest.id);
  assert.equal(g.bonus, 100);
  assert.equal(g.purchased, 30);
});

test('private hubs need the owner to approve a join request', async () => {
  const owner = await player();
  const asker = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10, visibility: 'private' });
  const result = await hubs.joinHub(asker, hub.id);
  assert.equal(result.status, 'requested');
  assert.equal((await w(asker.id)).spendable, 100, 'no stake is taken for a request');
  const detail = await hubs.getHubDetail(db(), hub.id, owner.id);
  assert.equal(detail.pendingRequests.length, 1);
  if (result.status !== 'requested') return;
  await rejectsWithCode(hubs.respondToRequest(asker, result.request.id, true), 'FORBIDDEN');
  const accepted = await hubs.respondToRequest(owner, result.request.id, true);
  assert.equal(accepted.status, 'joined');
  assert.equal((await w(asker.id)).spendable, 90);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('owners can invite players; the invited player decides', async () => {
  const owner = await player();
  const friend = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10, visibility: 'private' });
  const invite = await hubs.invitePlayer(owner, hub.id, friend.id);
  assert.equal(invite.kind, 'invite');
  const invites = await hubs.listInvitesFor(db(), friend.id);
  assert.equal(invites.length, 1);
  await rejectsWithCode(hubs.respondToRequest(owner, invite.id, true), 'FORBIDDEN');
  const joined = await hubs.respondToRequest(friend, invite.id, true);
  assert.equal(joined.status, 'joined');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('join requests can be withdrawn by the player; invites name who sent them', async () => {
  const owner = await player();
  const asker = await player();
  const friend = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10, visibility: 'private' });
  const asked = await hubs.joinHub(asker, hub.id);
  assert.equal(asked.status, 'requested');
  if (asked.status !== 'requested') return;
  await rejectsWithCode(hubs.withdrawRequest(owner, asked.request.id), 'FORBIDDEN');
  await hubs.withdrawRequest(asker, asked.request.id);
  assert.equal((await hubs.getHubDetail(db(), hub.id, owner.id)).pendingRequests.length, 0);
  await rejectsWithCode(hubs.withdrawRequest(asker, asked.request.id), 'NOT_PENDING');

  const invite = await hubs.invitePlayer(owner, hub.id, friend.id);
  assert.equal(invite.invitedByName, owner.name);
  await hubs.withdrawRequest(owner, invite.id);
  assert.equal((await hubs.listInvitesFor(db(), friend.id)).length, 0);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('owners can remove waiting players, who get their stake back', async () => {
  const owner = await player();
  const guest = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 50 });
  await hubs.joinHub(guest, hub.id);
  await rejectsWithCode(hubs.kickPlayer(guest, hub.id, owner.id), 'FORBIDDEN');
  await hubs.kickPlayer(owner, hub.id, guest.id);
  assert.equal((await w(guest.id)).spendable, 100);
  assert.equal(await escrow(hub.id), 50);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('cards are unique within a hub and can be changed a few times', async () => {
  const owner = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10 });
  const seen = new Set([JSON.stringify(hub.me!.card)]);
  for (let i = 0; i < 5; i++) {
    const shuffled = await hubs.shuffleCard(owner, hub.id);
    seen.add(JSON.stringify(shuffled.me!.card));
  }
  assert.ok(seen.size > 1);
  await rejectsWithCode(hubs.shuffleCard(owner, hub.id), 'NO_SHUFFLES_LEFT');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('a full game: auto-detected winners, exact settlement, verifiable draw', async () => {
  const people = await Promise.all([player(), player(), player()]);
  const vaultBefore = (await getSupply()).vault;
  const hub = await hubs.createHub(people[0], { ...baseHub, stake: 50, pattern: 'Four Corners' });
  await rejectsWithCode(hubs.startHub(people[0], hub.id), 'NOT_ENOUGH_PLAYERS');
  await hubs.joinHub(people[1], hub.id);
  await hubs.joinHub(people[2], hub.id);
  await rejectsWithCode(hubs.startHub(people[1], hub.id), 'FORBIDDEN');
  const started = await hubs.startHub(people[0], hub.id);
  assert.equal(started.status, 'running');
  await rejectsWithCode(hubs.leaveHub(people[1], hub.id), 'GAME_RUNNING');
  await rejectsWithCode(hubs.joinHub(await player(), hub.id), 'HUB_NOT_OPEN');

  let detail = started;
  for (let i = 0; i < 75 && detail.status === 'running'; i++) {
    await callNowForTests(hub.id);
    detail = await hubs.getHubDetail(db(), hub.id, people[0].id);
  }
  assert.equal(detail.status, 'finished');

  // The draw is exactly what the committed seed produces.
  assert.ok(detail.seed);
  assert.equal(seedHash(detail.seed!), hub.seedHash);
  const sequence = await drawSequence(detail.seed!, hub.id);
  assert.deepEqual(detail.called, sequence.slice(0, detail.called.length));
  assert.equal(detail.winningNumber, detail.called[detail.called.length - 1]);

  // Winners really won on the last number, and nobody had won one call earlier.
  assert.ok(detail.winners.length >= 1);
  for (const winner of detail.winners) {
    assert.equal(checkWin(marksFromCalls(winner.card, detail.called), 'Four Corners' as WinningPattern).win, true);
    assert.equal(checkWin(marksFromCalls(winner.card, detail.called.slice(0, -1)), 'Four Corners' as WinningPattern).win, false);
  }

  // Settlement: 150 pot, 10% fee, prize split evenly; leftovers to the vault.
  const split = splitPot(150, 1000, detail.winners.length);
  assert.equal(detail.pot, 150);
  assert.equal(detail.prizeEach, split.prizeEach);
  assert.equal(detail.fee, split.toVault);
  assert.equal(await escrow(hub.id), 0);
  assert.equal((await getSupply()).vault, vaultBefore + split.toVault);
  for (const p of people) {
    const balance = await w(p.id);
    const won = detail.winners.some((x) => x.playerId === p.id);
    assert.equal(balance.winnings, won ? split.prizeEach : 0);
    assert.equal(balance.bonus, 50);
  }
  const report = await verifyLedger();
  assert.equal(report.ok, true, report.problems.join('\n'));
});

test('a hub that fills up starts by itself', async () => {
  const a = await player();
  const b = await player();
  const hub = await hubs.createHub(a, { ...baseHub, stake: 10, maxPlayers: 2, autoStart: true });
  const joined = await hubs.joinHub(b, hub.id);
  assert.equal(joined.status, 'joined');
  if (joined.status === 'joined') assert.equal(joined.hub.status, 'running');
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('cancelling a running hub refunds every stake', async () => {
  const a = await player(40);
  const b = await player();
  const hub = await hubs.createHub(a, { ...baseHub, stake: 100 });
  await hubs.joinHub(b, hub.id);
  await hubs.startHub(a, hub.id);
  await callNowForTests(hub.id);
  assert.equal(await hubs.cancelHub(hub.id, 'cancelled_by_admin', superAdmin), true);
  assert.equal(await hubs.cancelHub(hub.id, 'again', superAdmin), false);
  assert.equal(await escrow(hub.id), 0);
  assert.equal((await w(a.id)).spendable, 140);
  assert.equal((await w(b.id)).spendable, 100);
  const detail = await hubs.getHubDetail(db(), hub.id, a.id);
  assert.ok(detail.seed, 'the seed is revealed once the hub is closed');
});

test('suspending a player frees their seat in a waiting hub', async () => {
  const owner = await player();
  const guest = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10 });
  await hubs.joinHub(guest, hub.id);
  await players.setPlayerStatus(plainAdmin, guest.id, { status: 'suspended', reason: 'Testing suspension' });
  await hubs.removeFromWaitingHubs(guest.id);
  assert.equal((await w(guest.id)).spendable, 100);
  assert.equal((await hubs.getHubDetail(db(), hub.id, owner.id)).playerCount, 1);
  await hubs.cancelHub(hub.id, 'test', plainAdmin);
});

test('expired open hubs are cancelled and refunded by the sweeper', async () => {
  const owner = await player();
  const hub = await hubs.createHub(owner, { ...baseHub, stake: 10 });
  await db().query("UPDATE v2_hubs SET expires_at = now() - interval '1 minute' WHERE id = $1", [hub.id]);
  await hubs.sweep();
  const detail = await hubs.getHubDetail(db(), hub.id, owner.id);
  assert.equal(detail.status, 'cancelled');
  assert.equal(detail.cancelReason, 'timeout');
  assert.equal((await w(owner.id)).spendable, 100);
});

test('after all of it, the books still balance', async () => {
  const supply = await getSupply();
  assert.equal(supply.balanced, true);
  assert.equal(supply.escrow, 0);
  const report = await verifyLedger();
  assert.equal(report.ok, true, report.problems.join('\n'));
});
