// Online Karta tables: opening, joining (list, code, invitation), starting, hidden
// hands, server-checked actions, whole games played through the API, the turn
// timer, leaving, rematches, housekeeping, table policing and coin stakes
// (escrow, payouts, refunds, ledger integrity).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, nextMeta, rejectsWithCode, superAdmin, useTestDatabase } from './helpers';
import * as players from '../../server/v2/players';
import * as karta from '../../server/v2/karta';
import * as wallet from '../../server/v2/wallet';
import { getConfigWithMeta, updateConfig } from '../../server/v2/config';
import { Accounts, getAccountBalance, verifyLedger } from '../../server/v2/ledger';
import { splitPot } from '../../v2/shared/config';
import { presence } from '../../server/v2/state';
import { clearRateLimit } from '../../server/v2/rateLimit';
import { events } from '../../server/v2/events';
import { chooseAction } from '../../v2/shared/karta/ai';
import { DEFAULT_RULES, MAX_IDLE_TURNS, type KartaState } from '../../v2/shared/karta/rules';

before(() => useTestDatabase('bingo_night_test_karta'));
after(() => closeTestDatabase());

let counter = 0;
async function player() {
  const name = `Karta Player ${++counter}`;
  const auth = await players.register({ name, password: 'correct-horse' }, nextMeta());
  return { id: auth.player.id, name };
}
async function richPlayer(purchase: number) {
  const p = await player();
  const request = await wallet.createPurchaseRequest(p, { amount: purchase });
  await wallet.reviewRequest(superAdmin, request.id, 'approve', undefined);
  return p;
}
const coinsOf = (id: string) => wallet.getWallet(db(), id);
const escrowOf = (tableId: string) => getAccountBalance(db(), Accounts.kartaEscrow(tableId).code);
async function setConfig(changes: Record<string, unknown>) {
  const { revision } = await getConfigWithMeta();
  await updateConfig(changes, revision, superAdmin);
}
async function stateOf(tableId: string): Promise<KartaState> {
  const { rows } = await db().query('SELECT state FROM v2_karta_tables WHERE id = $1', [tableId]);
  return rows[0].state;
}

const konker = (extra: Record<string, unknown> = {}) => ({ rules: DEFAULT_RULES.konker, seats: 2, turnSeconds: 60, visibility: 'public', ...extra });
const seka = (extra: Record<string, unknown> = {}) => ({ rules: DEFAULT_RULES.seka, seats: 2, turnSeconds: 60, visibility: 'public', ...extra });

/** Plays the game to the end through the API, the computer choosing each player's action. */
async function playOut(tableId: string, people: { id: string; name: string }[], maxActions = 3000) {
  for (let i = 0; i < maxActions; i++) {
    const view = await karta.getTableView(db(), tableId, null);
    if (view.status !== 'active') return view;
    const state = await stateOf(tableId);
    if (state.phase === 'roundOver') {
      await karta.deadlineNowForTests(tableId);
      continue;
    }
    const who = view.players.find((p) => p.seat === state.turn)!;
    const action = chooseAction(state, state.turn, 'hard', Math.random)!;
    clearRateLimit(`karta-move:${who.playerId}`); // a computer plays far faster than a person
    await karta.playAction(people.find((p) => p.id === who.playerId)!, tableId, { action });
  }
  throw new Error('The game did not finish');
}

test('an open table is listed and starts when the last seat is taken; hands stay hidden', async () => {
  const a = await player();
  const b = await player();
  const c = await player();
  const open = await karta.createTable(a, konker({ seats: 3 }));
  assert.equal(open.status, 'waiting');
  assert.equal(open.players.length, 1);
  assert.equal(open.game, null);
  assert.match(open.code, /^[A-Z0-9]{6}$/);
  assert.ok((await karta.listOpenTables()).some((t) => t.id === open.id));
  assert.equal(await karta.currentTableId(db(), a.id), open.id);
  await rejectsWithCode(karta.createTable(a, konker()), 'ALREADY_AT_TABLE');

  const two = await karta.joinTable(b, open.id);
  assert.equal(two.status, 'waiting');
  assert.equal((await karta.joinTable(b, open.id)).players.length, 2, 'joining twice is harmless');
  const view = await karta.joinTable(c, open.code.toLowerCase());
  assert.equal(view.status, 'active');
  assert.deepEqual(view.players.map((p) => p.seat), [0, 1, 2]);
  assert.equal(view.mySeat, 2);
  const game = view.game!;
  assert.equal(game.hand?.length, game.dealer === 2 ? 14 : 13);
  assert.equal(game.seats.reduce((n, s) => n + s.handCount, 0), 40);
  assert.equal(game.stockCount, 108 - 40);
  assert.equal((game as any).stock, undefined);
  const stranger = await karta.getTableView(db(), open.id, null);
  assert.equal(stranger.game?.hand, null, 'someone not seated sees no hand');
  assert.ok(!(await karta.listOpenTables()).some((t) => t.id === open.id), 'no longer open');
  await rejectsWithCode(karta.joinTable(await player(), open.id), 'TABLE_NOT_OPEN');
  await karta.leaveTable(a, open.id);
  await karta.leaveTable(b, open.id);
});

test('quick reactions reach the table: only listed ones, only from players seated there', async () => {
  const a = await player();
  const b = await player();
  const open = await karta.createTable(a, konker());
  await rejectsWithCode(karta.sendReaction(a, open.id, { reaction: '👍' }), 'TABLE_NOT_ACTIVE');
  assert.equal((await karta.joinTable(b, open.id)).status, 'active');
  const heard: [string, number, string][] = [];
  const listen = (tableId: string, seat: number, reaction: string) => heard.push([tableId, seat, reaction]);
  events.on('kartaReact', listen);
  try {
    await karta.sendReaction(b, open.id, { reaction: 'gg' });
    await karta.sendReaction(a, open.id, { reaction: '🔥' });
    assert.deepEqual(heard, [
      [open.id, 1, 'gg'],
      [open.id, 0, '🔥'],
    ]);
    await rejectsWithCode(karta.sendReaction(a, open.id, { reaction: 'anything I like' }), 'INVALID_REACTION');
    await rejectsWithCode(karta.sendReaction(a, open.id, {}), 'INVALID_REACTION');
    await rejectsWithCode(karta.sendReaction(await player(), open.id, { reaction: '👍' }), 'NOT_IN_GAME');
    await rejectsWithCode(karta.sendReaction(a, '00000000-0000-4000-8000-000000000000', { reaction: '👍' }), 'TABLE_NOT_FOUND');
    assert.equal(heard.length, 2, 'refused reactions are not passed on');
  } finally {
    events.off('kartaReact', listen);
  }
  await karta.leaveTable(a, open.id);
  await karta.leaveTable(b, open.id);
});

test('invalid options and seats are refused', async () => {
  const a = await player();
  await rejectsWithCode(karta.createTable(a, konker({ rules: { mode: 'poker' } })), 'INVALID_RULES');
  await rejectsWithCode(karta.createTable(a, seka({ seats: 5 })), 'INVALID_SEATS');
  await rejectsWithCode(karta.createTable(a, konker({ seats: 1 })), 'INVALID_SEATS');
  await rejectsWithCode(karta.createTable(a, konker({ invite: [a.id] })), 'PLAYER_NOT_FOUND');
  await rejectsWithCode(karta.joinTable(a, 'ZZZZZZ'), 'TABLE_NOT_FOUND');
  const hidden = await karta.createTable(a, konker({ visibility: 'private', seats: 3 }));
  assert.ok(!(await karta.listOpenTables()).some((t) => t.id === hidden.id), 'private tables are not listed');
  await rejectsWithCode(karta.joinTable(await player(), hidden.id), 'TABLE_PRIVATE');
  const b = await player();
  assert.equal((await karta.joinTable(b, hidden.code)).players.length, 2, 'the code opens a private table');
  await rejectsWithCode(karta.startNow(b, hidden.id), 'NOT_TABLE_OWNER');
  const started = await karta.startNow(a, hidden.id);
  assert.equal(started.status, 'active');
  assert.equal(started.seats, 2, 'the table shrinks to the players seated');
  await karta.leaveTable(a, hidden.id);
});

test('the server checks every action: turn, phase, cards and rules', async () => {
  const a = await player();
  const b = await player();
  const open = await karta.createTable(a, seka());
  await karta.joinTable(b, open.id);
  const state = await stateOf(open.id);
  const dealer = state.dealer === 0 ? a : b;
  const other = dealer === a ? b : a;
  const stranger = await player();
  await rejectsWithCode(karta.playAction(stranger, open.id, { action: { type: 'draw', source: 'stock' } }), 'NOT_IN_GAME');
  await rejectsWithCode(karta.playAction(other, open.id, { action: { type: 'draw', source: 'stock' } }), 'NOT_YOUR_TURN');
  await rejectsWithCode(karta.playAction(dealer, open.id, { action: { type: 'draw', source: 'stock' } }), 'ALREADY_DREW');
  await rejectsWithCode(karta.playAction(dealer, open.id, { action: { type: 'dance' } }), 'INVALID_ACTION');
  const foreign = state.seats[state.dealer === 0 ? 1 : 0].hand[0];
  await rejectsWithCode(karta.playAction(dealer, open.id, { action: { type: 'play', discard: foreign } }), 'NOT_IN_HAND');
  const mine = state.seats[state.dealer].hand[0];
  const after = await karta.playAction(dealer, open.id, { action: { type: 'play', discard: mine } });
  assert.equal(after.game?.discardTop, mine);
  assert.equal(after.game?.turn, state.dealer === 0 ? 1 : 0);
  const view = await karta.getTableView(db(), open.id, other.id);
  assert.ok(view.deadline && new Date(view.deadline).getTime() > Date.now(), 'the next player has a deadline');
  await karta.leaveTable(a, open.id);
});

test('whole games through the API: Konker for three and Seka for two', async () => {
  const [a, b, c] = [await player(), await player(), await player()];
  const open = await karta.createTable(a, konker({ seats: 3 }));
  await karta.joinTable(b, open.id);
  await karta.joinTable(c, open.id);
  const done = await playOut(open.id, [a, b, c]);
  assert.equal(done.status, 'finished');
  assert.ok(done.result && done.result.winners.length >= 1);
  assert.equal(await karta.currentTableId(db(), a.id), null, 'a finished table frees its players');
  const history = await karta.listKartaHistory(a.id);
  assert.equal(history[0].id, open.id);
  assert.equal(history[0].players.length, 3);

  const [d, e] = [await player(), await player()];
  const s = await karta.createTable(d, seka({ rules: { ...DEFAULT_RULES.seka, format: 'elimination', limit: 100 } }));
  await karta.joinTable(e, s.id);
  const finished = await playOut(s.id, [d, e], 8000);
  assert.equal(finished.status, 'finished');
  assert.equal(finished.result?.reason, 'last_standing');
});

test('a staked table escrows every stake and pays the winner the pot minus the fee', async () => {
  const a = await richPlayer(100);
  const b = await player();
  const c = await player();
  const open = await karta.createTable(a, konker({ seats: 3, stake: 50 }));
  assert.equal(open.feeBps, 1000);
  assert.equal(await escrowOf(open.id), 50);
  assert.equal((await coinsOf(a.id)).bonus, 50, 'bonus coins are staked first');
  await karta.joinTable(b, open.id);
  await karta.joinTable(c, open.id);
  assert.equal(await escrowOf(open.id), 150);
  const done = await playOut(open.id, [a, b, c]);
  const split = splitPot(150, 1000, done.result!.winners.length);
  assert.equal(await escrowOf(open.id), 0);
  for (const p of done.players) {
    const won = done.result!.winners.includes(p.seat!);
    assert.equal(p.payout, won ? split.prizeEach : 0);
  }
  const winner = done.players.find((p) => done.result!.winners.includes(p.seat!))!;
  const bucket = await coinsOf(winner.playerId);
  assert.ok(bucket.winnings >= split.prizeEach, 'prizes go to winnings');
  const report = await verifyLedger();
  assert.deepEqual(report.problems, []);
});

test('stakes are checked, and come back when a table closes before it starts', async () => {
  const poor = await player(); // 100 coins
  await rejectsWithCode(karta.createTable(poor, konker({ stake: 37 })), 'INVALID_STAKE');
  await rejectsWithCode(karta.createTable(poor, konker({ stake: 200 })), 'INSUFFICIENT_FUNDS');
  assert.equal(await karta.currentTableId(db(), poor.id), null, 'a refused stake leaves no table behind');

  const owner = await richPlayer(500);
  const open = await karta.createTable(owner, konker({ seats: 4, stake: 200 }));
  await rejectsWithCode(karta.joinTable(poor, open.id), 'INSUFFICIENT_FUNDS');
  const guest = await richPlayer(300);
  await karta.joinTable(guest, open.id);
  assert.equal(await escrowOf(open.id), 400);
  await karta.leaveTable(guest, open.id);
  assert.equal((await coinsOf(guest.id)).spendable, 400, 'leaving an open table refunds the stake');
  await karta.joinTable(guest, open.id);
  await karta.leaveTable(guest, open.id);
  assert.equal((await coinsOf(guest.id)).spendable, 400, 'and again after coming back');
  assert.equal(await escrowOf(open.id), 200);

  await setConfig({ kartaStakesEnabled: false });
  try {
    await rejectsWithCode(karta.createTable(poor, konker({ stake: 10 })), 'KARTA_STAKES_DISABLED');
    await rejectsWithCode(karta.joinTable(await richPlayer(500), open.id), 'KARTA_STAKES_DISABLED');
  } finally {
    await setConfig({ kartaStakesEnabled: true });
  }
  await karta.leaveTable(owner, open.id);
  const closed = await karta.getTableView(db(), open.id, owner.id);
  assert.equal(closed.status, 'cancelled');
  assert.equal(closed.players[0].payout, 200);
  assert.equal((await coinsOf(owner.id)).spendable, 600, 'the owner leaving closes the table and refunds');

  // An open table that never fills expires and refunds.
  const late = await karta.createTable(owner, konker({ stake: 20 }));
  await db().query("UPDATE v2_karta_tables SET expires_at = now() - interval '1 second' WHERE id = $1", [late.id]);
  await karta.sweepKarta();
  assert.equal((await karta.getTableView(db(), late.id, null)).status, 'cancelled');
  assert.equal((await coinsOf(owner.id)).spendable, 600);
  assert.equal(await escrowOf(late.id), 0);
});

test('leaving a running game forfeits: the stake stays in the pot for the winner', async () => {
  const a = await richPlayer(100);
  const b = await richPlayer(100);
  const open = await karta.createTable(a, seka({ stake: 100 }));
  await karta.joinTable(b, open.id);
  const view = await karta.leaveTable(b, open.id);
  assert.equal(view.status, 'finished');
  assert.equal(view.result?.reason, 'forfeit');
  const prize = splitPot(200, 1000, 1).prizeEach;
  assert.equal(view.players.find((p) => p.playerId === a.id)?.payout, prize);
  assert.equal((await coinsOf(a.id)).winnings, prize);
  assert.equal((await coinsOf(b.id)).spendable, 100);
});

test('the timer plays for an idle player and drops them after three turns', async () => {
  const a = await player();
  const b = await player();
  const open = await karta.createTable(a, seka());
  await karta.joinTable(b, open.id);
  let state = await stateOf(open.id);
  const idle = state.dealer;
  for (let turn = 0; turn < MAX_IDLE_TURNS; turn++) {
    state = await stateOf(open.id);
    assert.equal(state.turn, idle);
    await karta.deadlineNowForTests(open.id);
    state = await stateOf(open.id);
    if (state.phase === 'over') break;
    // The other player plays normally.
    const other = state.turn;
    const person = other === 0 ? a : b;
    const view = await karta.getTableView(db(), open.id, person.id);
    if (view.players[other].playerId !== person.id) throw new Error('seat order');
    await karta.playAction(person, open.id, { action: { type: 'draw', source: 'stock' } });
    const hand = (await stateOf(open.id)).seats[other].hand;
    await karta.playAction(person, open.id, { action: { type: 'play', discard: hand[hand.length - 1] } });
  }
  const done = await karta.getTableView(db(), open.id, null);
  assert.equal(done.status, 'finished');
  assert.deepEqual(done.result, { winners: [idle === 0 ? 1 : 0], reason: 'forfeit' });
  assert.ok(done.players[idle].left);
});

test('invitations: online players only; the invited join a private table by id or say no', async () => {
  const owner = await player();
  const friend = await player();
  const busy = await player();
  await rejectsWithCode(karta.createTable(owner, konker({ visibility: 'private', seats: 3, invite: [friend.id] })), 'PLAYER_OFFLINE');
  presence.add(friend.id);
  presence.add(busy.id);
  try {
    const open = await karta.createTable(owner, konker({ visibility: 'private', seats: 3, invite: [friend.id] }));
    assert.deepEqual(open.invited.map((i) => i.id), [friend.id]);
    assert.equal((await karta.listInvitesFor(db(), friend.id))[0]?.id, open.id);
    await karta.invitePlayer(owner, open.id, busy.id);
    await karta.declineInvite(busy, open.id);
    assert.deepEqual((await karta.listInvitesFor(db(), busy.id)), []);
    await rejectsWithCode(karta.joinTable(busy, open.id), 'TABLE_PRIVATE');
    const joined = await karta.joinTable(friend, open.id);
    assert.equal(joined.players.length, 2);
    assert.deepEqual(joined.invited, []);
    await karta.leaveTable(owner, open.id);
  } finally {
    presence.remove(friend.id);
    presence.remove(busy.id);
  }
});

test('play again: the first to ask opens a table and invites the others, who join it', async () => {
  const a = await player();
  const b = await player();
  const open = await karta.createTable(a, seka());
  await karta.joinTable(b, open.id);
  await karta.leaveTable(a, open.id); // b wins by forfeit
  presence.add(a.id);
  try {
    const next = await karta.requestRematch(b, open.id);
    assert.equal(next.status, 'waiting');
    assert.equal(next.visibility, 'private');
    assert.deepEqual(next.invited.map((i) => i.id), [a.id]);
    assert.equal((await karta.getTableView(db(), open.id, a.id)).rematchId, next.id);
    const started = await karta.requestRematch(a, open.id);
    assert.equal(started.id, next.id);
    assert.equal(started.status, 'active');
    await karta.leaveTable(a, next.id);
  } finally {
    presence.remove(a.id);
  }
});

test('table policing over the API: a call names the play it means', async () => {
  const a = await player();
  const b = await player();
  const open = await karta.createTable(a, konker({ rules: { ...DEFAULT_RULES.konker, policing: true } }));
  await karta.joinTable(b, open.id);
  const state = await stateOf(open.id);
  const dealer = state.dealer === 0 ? a : b;
  const other = dealer === a ? b : a;
  await karta.playAction(dealer, open.id, { action: { type: 'play', discard: state.seats[state.dealer].hand[0] } });
  const view = await karta.getTableView(db(), open.id, other.id);
  assert.equal(view.game?.lastPlay?.callable, true);
  await rejectsWithCode(karta.playAction(other, open.id, { action: { type: 'callout', play: 9999 } }), 'NOTHING_TO_CALL');
  const called = await karta.playAction(other, open.id, { action: { type: 'callout', play: view.game!.lastPlay!.seq } });
  assert.equal(called.game?.hand?.length, 14, 'a false call costs the caller a card');
  await karta.leaveTable(a, open.id);
});

test('switching versions and suspending players close tables and refund stakes', async () => {
  const owner = await richPlayer(100);
  const open = await karta.createTable(owner, konker({ stake: 50, seats: 3 }));
  const guest = await richPlayer(100);
  await karta.joinTable(guest, open.id);
  assert.ok((await karta.countLiveTables()) >= 1);
  await karta.removeSuspendedPlayer(guest.id);
  assert.equal((await coinsOf(guest.id)).spendable, 200, 'a suspended guest gets their stake back');
  const closed = await karta.closeAllLiveTables('version_switch');
  assert.ok(closed >= 1);
  assert.equal((await karta.getTableView(db(), open.id, null)).cancelReason, 'version_switch');
  assert.equal((await coinsOf(owner.id)).spendable, 200);
  assert.equal(await karta.countLiveTables(), 0);
  const report = await verifyLedger();
  assert.deepEqual(report.problems, []);
});
