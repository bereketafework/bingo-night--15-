// Online Dama matches: opening, joining by list, code or challenge, server-checked
// moves, clocks, draws, resigning, abandonment, rematches, housekeeping, coin
// stakes (escrow, payouts, refunds) and take-backs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeTestDatabase, db, nextMeta, rejectsWithCode, superAdmin, useTestDatabase } from './helpers';
import * as players from '../../server/v2/players';
import * as dama from '../../server/v2/dama';
import * as wallet from '../../server/v2/wallet';
import { getConfigWithMeta, updateConfig } from '../../server/v2/config';
import { Accounts, getAccountBalance, verifyLedger } from '../../server/v2/ledger';
import { splitPot } from '../../v2/shared/config';
import { presence } from '../../server/v2/state';
import { chooseAction } from '../../v2/shared/dama/ai';
import { TIME_CONTROLS } from '../../v2/shared/dama/match';
import { DEFAULT_RULES, normalizeRules, positionKey, type DamaState } from '../../v2/shared/dama/rules';

before(() => useTestDatabase('bingo_night_test_dama'));
after(() => closeTestDatabase());

let counter = 0;
async function player() {
  const name = `Dama Player ${++counter}`;
  const auth = await players.register({ name, password: 'correct-horse' }, nextMeta());
  return { id: auth.player.id, name };
}

const sq = (name: string) => (8 - Number(name[1])) * 8 + 'abcdefgh'.indexOf(name[0]);
const move = (...names: string[]) => ({ kind: 'move' as const, path: names.map(sq) });
const egiregna = { rules: DEFAULT_RULES.egiregna, timeControl: 'rapid', visibility: 'public' };

/** Opens a match with `a` on light and seats `b` on dark. */
async function startMatch(rules = DEFAULT_RULES.egiregna) {
  const a = await player();
  const b = await player();
  const open = await dama.createMatch(a, { ...egiregna, rules, color: 'light' });
  const view = await dama.joinMatch(b, open.id);
  return { a, b, id: view.id, view };
}

test('an open match is listed, then starts when a second player joins', async () => {
  const a = await player();
  const b = await player();
  const open = await dama.createMatch(a, { ...egiregna, color: 'dark' });
  assert.equal(open.status, 'waiting');
  assert.equal(open.dark?.playerId, a.id);
  assert.equal(open.light, null);
  assert.equal(open.me?.side, 'dark');
  assert.match(open.code, /^[A-Z0-9]{6}$/);
  assert.ok((await dama.listOpenMatches()).some((m) => m.id === open.id));
  assert.equal(await dama.currentMatchId(db(), a.id), open.id);

  await rejectsWithCode(dama.joinMatch(a, open.id), 'OWN_MATCH');
  await rejectsWithCode(dama.createMatch(a, egiregna), 'ALREADY_IN_MATCH');

  const view = await dama.joinMatch(b, open.id);
  assert.equal(view.status, 'active');
  assert.equal(view.light?.playerId, b.id, 'the joiner takes the free seat');
  assert.equal(view.me?.side, 'light');
  assert.equal(view.state.turn, 'light');
  assert.equal(view.clocks.light, TIME_CONTROLS.rapid.baseMs);
  assert.ok(view.clocks.runningSince);
  assert.ok(!(await dama.listOpenMatches()).some((m) => m.id === open.id), 'no longer open');
  await rejectsWithCode(dama.joinMatch((await player()), open.id), 'MATCH_NOT_OPEN');
});

test('invalid options are refused', async () => {
  const a = await player();
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, rules: { mode: 'chess' } }), 'INVALID_RULES');
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, timeControl: 'forever' }), 'INVALID_TIME_CONTROL');
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, opponentId: a.id }), 'INVALID_OPPONENT');
  await rejectsWithCode(dama.joinMatch(a, 'ZZZZZZ'), 'MATCH_NOT_FOUND');
});

test('the server only accepts legal moves, in turn, from the players', async () => {
  const { a, b, id } = await startMatch();
  const stranger = await player();
  await rejectsWithCode(dama.playAction(stranger, id, { action: move('c3', 'd4') }), 'NOT_IN_MATCH');
  await rejectsWithCode(dama.playAction(b, id, { action: move('f6', 'e5') }), 'NOT_YOUR_TURN');
  await rejectsWithCode(dama.playAction(a, id, { action: move('c3', 'e5') }), 'ILLEGAL_MOVE');
  await rejectsWithCode(dama.playAction(a, id, { action: { kind: 'move', path: 'c3' } }), 'INVALID_MOVE');
  await rejectsWithCode(dama.playAction(a, id, { ply: 3, action: move('c3', 'd4') }), 'STALE_MOVE');

  const after = await dama.playAction(a, id, { ply: 0, action: move('c3', 'd4') });
  assert.equal(after.state.turn, 'dark');
  assert.equal(after.state.ply, 1);
  assert.equal(after.moves.length, 1);
  assert.ok(after.clocks.light > TIME_CONTROLS.rapid.baseMs, 'the increment is added after a move');
  // The same move sent twice (double click) is refused, not played again.
  await rejectsWithCode(dama.playAction(a, id, { ply: 0, action: move('c3', 'd4') }), 'NOT_YOUR_TURN');
  const forB = await dama.getMatchView(db(), id, b.id);
  assert.equal(forB.me?.side, 'dark');
  assert.deepEqual(forB.state.board, after.state.board);
});

test('a whole game played through the server ends with a result and shows in history', async () => {
  const { a, b, id } = await startMatch(DEFAULT_RULES.tankegna);
  let view = await dama.getMatchView(db(), id, a.id);
  let random = 17;
  const rand = () => ((random = (random * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let guard = 0; view.status === 'active'; guard++) {
    assert.ok(guard < 700, 'the game ends');
    const mover = view.state.turn === 'light' ? a : b;
    const state = { ...view.state, positions: [positionKey(view.state.board, view.state.turn)] } as DamaState;
    const action = chooseAction(state, { level: 'medium', timeMs: 40, random: rand })!;
    view = await dama.playAction(mover, id, { ply: view.state.ply, action });
  }
  assert.equal(view.status, 'finished');
  assert.ok(view.result);
  assert.ok(view.finishedAt);
  assert.equal(view.clocks.runningSince, null);
  assert.equal(await dama.currentMatchId(db(), a.id), null, 'both players are free again');
  const history = await dama.listDamaHistory(a.id);
  assert.equal(history[0].id, id);
  assert.equal(history[0].side, 'light');
  assert.equal(history[0].opponentName, b.name);
  assert.deepEqual(history[0].result, view.result);
  await rejectsWithCode(dama.playAction(a, id, { action: move('c3', 'd4') }), 'MATCH_NOT_ACTIVE');
});

test('resigning ends the game; a rematch starts when both ask, colours swapped', async () => {
  const { a, b, id } = await startMatch();
  const resigned = await dama.resign(b, id);
  assert.deepEqual(resigned.result, { winner: 'light', reason: 'resign' });
  assert.equal(resigned.status, 'finished');

  const asked = await dama.requestRematch(a, id);
  assert.equal(asked.id, id, 'one request is not enough');
  assert.equal(asked.rematch.light, true);
  const rematch = await dama.requestRematch(b, id);
  assert.notEqual(rematch.id, id);
  assert.equal(rematch.status, 'active');
  assert.equal(rematch.light?.playerId, b.id);
  assert.equal(rematch.dark?.playerId, a.id);
  assert.equal(rematch.visibility, 'private');
  assert.deepEqual(rematch.rules, DEFAULT_RULES.egiregna);
  assert.equal((await dama.getMatchView(db(), id, a.id)).rematch.nextMatchId, rematch.id);
  // Asking again just returns the rematch.
  assert.equal((await dama.requestRematch(a, id)).id, rematch.id);
});

test('draws by agreement: offers lapse when the opponent moves, and cannot be spammed', async () => {
  const { a, b, id } = await startMatch();
  await rejectsWithCode(dama.answerDraw(b, id, 'accept'), 'NO_DRAW_OFFER');
  let view = await dama.answerDraw(a, id, 'offer');
  assert.equal(view.drawOfferBy, 'light');
  await rejectsWithCode(dama.answerDraw(a, id, 'offer'), 'DRAW_PENDING');
  view = await dama.answerDraw(b, id, 'decline');
  assert.equal(view.drawOfferBy, null);
  await rejectsWithCode(dama.answerDraw(a, id, 'offer'), 'DRAW_LIMIT');

  await dama.playAction(a, id, { action: move('c3', 'd4') });
  view = await dama.answerDraw(a, id, 'offer');
  assert.equal(view.drawOfferBy, 'light', 'an offer may be made on the opponent turn too');
  view = await dama.playAction(b, id, { action: move('f6', 'g5') });
  assert.equal(view.drawOfferBy, null, 'moving instead of answering declines');

  view = await dama.answerDraw(b, id, 'offer');
  view = await dama.answerDraw(a, id, 'offer'); // both offered: agreed
  assert.deepEqual(view.result, { winner: null, reason: 'agreement' });
});

test('running out of time loses the game', async () => {
  const { a, b, id } = await startMatch();
  await dama.playAction(a, id, { action: move('c3', 'd4') });
  // Dark has used all of their time.
  await db().query("UPDATE v2_dama_matches SET turn_started_at = now() - interval '11 minutes' WHERE id = $1", [id]);
  await rejectsWithCode(dama.playAction(b, id, { action: move('f6', 'g5') }), 'TIME_UP');
  const view = await dama.getMatchView(db(), id, a.id);
  assert.deepEqual(view.result, { winner: 'light', reason: 'timeout' });
  assert.equal(view.clocks.dark, 0);

  // The clock timer ends it too, without anyone moving.
  const second = await startMatch();
  await db().query("UPDATE v2_dama_matches SET turn_started_at = now() - interval '11 minutes' WHERE id = $1", [second.id]);
  await dama.flagNowForTests(second.id);
  assert.deepEqual((await dama.getMatchView(db(), second.id, null)).result, { winner: 'dark', reason: 'timeout' });
  // With time left, the timer changes nothing.
  const third = await startMatch();
  await dama.flagNowForTests(third.id);
  assert.equal((await dama.getMatchView(db(), third.id, null)).status, 'active');
});

test('a player whose opponent disconnected for a minute can claim the win', async () => {
  const { a, b, id } = await startMatch();
  presence.add(b.id);
  await rejectsWithCode(dama.claimAbandoned(a, id), 'OPPONENT_CONNECTED');
  presence.remove(b.id);
  assert.ok((await dama.getMatchView(db(), id, a.id)).opponentAwaySince, 'the opponent shows as away');
  await rejectsWithCode(dama.claimAbandoned(a, id), 'OPPONENT_CONNECTED');
  presence.setAwaySinceForTests(b.id, Date.now() - 61_000);
  const view = await dama.claimAbandoned(a, id);
  assert.deepEqual(view.result, { winner: 'light', reason: 'abandoned' });
});

test('direct challenges: online players only, private, accepted or declined', async () => {
  const a = await player();
  const b = await player();
  const c = await player();
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, opponentId: b.id }), 'OPPONENT_OFFLINE');
  presence.add(b.id);
  const challenge = await dama.createMatch(a, { ...egiregna, color: 'random', opponentId: b.id });
  assert.equal(challenge.visibility, 'private');
  assert.equal(challenge.invited?.id, b.id);
  assert.ok(!(await dama.listOpenMatches()).some((m) => m.id === challenge.id), 'challenges are not listed publicly');
  assert.deepEqual((await dama.listChallengesFor(db(), b.id)).map((m) => m.id), [challenge.id]);
  await rejectsWithCode(dama.joinMatch(c, challenge.id), 'MATCH_PRIVATE');
  await rejectsWithCode(dama.declineChallenge(c, challenge.id), 'NOT_INVITED');

  await dama.declineChallenge(b, challenge.id);
  const declined = await dama.getMatchView(db(), challenge.id, a.id);
  assert.equal(declined.status, 'cancelled');
  assert.equal(declined.cancelReason, 'declined');
  assert.deepEqual(await dama.listChallengesFor(db(), b.id), []);

  // A second challenge, accepted.
  const again = await dama.createMatch(a, { ...egiregna, opponentId: b.id });
  const accepted = await dama.joinMatch(b, again.id);
  assert.equal(accepted.status, 'active');
  // A player who is busy in a match cannot be challenged.
  await rejectsWithCode(dama.createMatch(c, { ...egiregna, opponentId: b.id }), 'OPPONENT_BUSY');
  presence.remove(b.id);
});

test('a private match can be joined by its code', async () => {
  const a = await player();
  const b = await player();
  const open = await dama.createMatch(a, { ...egiregna, visibility: 'private' });
  await rejectsWithCode(dama.joinMatch(b, open.id), 'MATCH_PRIVATE');
  const joined = await dama.joinMatch(b, open.code.toLowerCase());
  assert.equal(joined.status, 'active');
});

test('the huff rule is played through the server', async () => {
  const rules = normalizeRules({ mode: 'egiregna', capture: 'huff' })!;
  const { a, b, id } = await startMatch(rules);
  // Light c3 could take d4 but plays g3-h4 instead; dark then huffs c3 and still moves.
  const board = new Array<number>(64).fill(0);
  board[sq('c3')] = 1;
  board[sq('g3')] = 1;
  board[sq('d4')] = -1;
  board[sq('a7')] = -1;
  const state: DamaState = {
    rules,
    board,
    ids: board.map((p, i) => (p ? i + 1 : 0)),
    turn: 'light',
    ply: 0,
    quiet: 0,
    positions: [positionKey(board, 'light')],
    huffable: [],
    last: null,
    result: null,
  };
  await db().query('UPDATE v2_dama_matches SET state = $2::jsonb WHERE id = $1', [id, JSON.stringify(state)]);
  let view = await dama.playAction(a, id, { action: move('g3', 'h4') });
  assert.deepEqual(view.state.huffable, [sq('c3')]);
  const clockBefore = view.clocks;
  view = await dama.playAction(b, id, { action: { kind: 'huff', square: sq('c3') } });
  assert.equal(view.state.board[sq('c3')], 0);
  assert.equal(view.state.turn, 'dark', 'still dark to move');
  assert.equal(view.clocks.runningSince, clockBefore.runningSince, 'the clock keeps running');
  view = await dama.playAction(b, id, { action: move('d4', 'c3') });
  assert.equal(view.state.turn, 'light');
  assert.equal(view.moves.length, 3);
  assert.equal(view.moves[1].kind, 'huff');
});

test('housekeeping: expired open matches close; suspension and version switches end matches', async () => {
  const a = await player();
  const open = await dama.createMatch(a, egiregna);
  await db().query("UPDATE v2_dama_matches SET expires_at = now() - interval '1 second' WHERE id = $1", [open.id]);
  await dama.sweepDama();
  const expired = await dama.getMatchView(db(), open.id, a.id);
  assert.equal(expired.status, 'cancelled');
  assert.equal(expired.cancelReason, 'timeout');

  const { a: winner, b: suspended, id } = await startMatch();
  await dama.removeSuspendedPlayer(suspended.id);
  assert.deepEqual((await dama.getMatchView(db(), id, winner.id)).result, { winner: 'light', reason: 'abandoned' });

  const live = await startMatch();
  const waiting = await dama.createMatch(await player(), egiregna);
  const closed = await dama.closeAllLiveMatches('version_switch');
  assert.ok(closed >= 2);
  assert.equal((await dama.getMatchView(db(), live.id, null)).status, 'cancelled');
  assert.equal((await dama.getMatchView(db(), waiting.id, null)).cancelReason, 'version_switch');
  assert.equal(await dama.currentMatchId(db(), live.a.id), null);
});

// --- Coins: stakes come from the same wallet as bingo ---

async function richPlayer(purchase: number) {
  const p = await player();
  const request = await wallet.createPurchaseRequest(p, { amount: purchase });
  await wallet.reviewRequest(superAdmin, request.id, 'approve', undefined);
  return p;
}
const coinsOf = (id: string) => wallet.getWallet(db(), id);
const damaEscrow = (matchId: string) => getAccountBalance(db(), Accounts.damaEscrow(matchId).code);

async function setConfig(changes: Record<string, unknown>) {
  const { revision } = await getConfigWithMeta();
  await updateConfig(changes, revision, superAdmin);
}

test('a staked match escrows both stakes, bonus first, and the winner takes the pot minus the fee', async () => {
  const a = await richPlayer(100); // 100 bonus + 100 purchased
  const b = await player(); // 100 bonus
  const open = await dama.createMatch(a, { ...egiregna, color: 'light', stake: 50 });
  assert.equal(open.stake, 50);
  assert.equal(open.feeBps, 1000);
  assert.equal(await damaEscrow(open.id), 50);
  assert.equal((await coinsOf(a.id)).bonus, 50, 'bonus coins are staked first');
  assert.equal((await coinsOf(a.id)).purchased, 100);
  assert.ok((await dama.listOpenMatches()).some((m) => m.id === open.id && m.stake === 50), 'the lobby shows the price');

  const view = await dama.joinMatch(b, open.id);
  assert.equal(view.status, 'active');
  assert.equal(await damaEscrow(open.id), 100);
  assert.equal((await coinsOf(b.id)).spendable, 50);

  const done = await dama.resign(b, open.id);
  assert.deepEqual(done.result, { winner: 'light', reason: 'resign' });
  const pot = splitPot(100, 1000, 1);
  assert.deepEqual(done.payouts, { light: pot.prizeEach, dark: 0 });
  assert.equal(await damaEscrow(open.id), 0);
  const aAfter = await coinsOf(a.id);
  assert.equal(aAfter.winnings, pot.prizeEach, 'the prize lands in winnings');
  assert.equal(aAfter.spendable, 150 + pot.prizeEach);
  assert.equal((await coinsOf(b.id)).spendable, 50);

  const history = await dama.listDamaHistory(a.id);
  const item = history.find((h) => h.id === open.id)!;
  assert.equal(item.stake, 50);
  assert.equal(item.payout, pot.prizeEach);
  assert.equal((await verifyLedger()).ok, true);
});

test('stakes are checked: allowed amounts only, enough coins, and the admin switch', async () => {
  const a = await player(); // 100 coins
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, stake: 37 }), 'INVALID_STAKE');
  await rejectsWithCode(dama.createMatch(a, { ...egiregna, stake: 200 }), 'INSUFFICIENT_FUNDS');
  assert.equal(await dama.currentMatchId(db(), a.id), null, 'a refused stake leaves no match behind');

  const owner = await richPlayer(500);
  const open = await dama.createMatch(owner, { ...egiregna, stake: 200 });
  await rejectsWithCode(dama.joinMatch(a, open.id), 'INSUFFICIENT_FUNDS');
  assert.equal((await dama.getMatchView(db(), open.id, null)).status, 'waiting');
  assert.equal((await coinsOf(a.id)).spendable, 100);

  await setConfig({ damaStakesEnabled: false });
  try {
    await rejectsWithCode(dama.createMatch(a, { ...egiregna, stake: 10 }), 'DAMA_STAKES_DISABLED');
    await rejectsWithCode(dama.joinMatch(await richPlayer(500), open.id), 'DAMA_STAKES_DISABLED');
    const free = await dama.createMatch(a, egiregna);
    assert.equal(free.stake, 0, 'free matches still work');
    await dama.cancelMatch(a, free.id);
  } finally {
    await setConfig({ damaStakesEnabled: true });
  }
  await dama.cancelMatch(owner, open.id);
  assert.equal((await coinsOf(owner.id)).spendable, 600, 'cancelling refunds the stake');
});

test('stakes come back when a match is cancelled, declined, expires or is called off', async () => {
  const owner = await player();
  const before = await coinsOf(owner.id);

  let open = await dama.createMatch(owner, { ...egiregna, stake: 20 });
  await dama.cancelMatch(owner, open.id);
  let closed = await dama.getMatchView(db(), open.id, owner.id);
  assert.equal(closed.payouts.light ?? closed.payouts.dark, 20);
  assert.deepEqual(await coinsOf(owner.id), before);

  const friend = await player();
  presence.add(friend.id);
  open = await dama.createMatch(owner, { ...egiregna, stake: 20, opponentId: friend.id });
  presence.remove(friend.id);
  assert.equal((await dama.listChallengesFor(db(), friend.id))[0]?.stake, 20, 'challenges show their stake');
  await dama.declineChallenge(friend, open.id);
  assert.deepEqual(await coinsOf(owner.id), before);

  open = await dama.createMatch(owner, { ...egiregna, stake: 20 });
  await db().query("UPDATE v2_dama_matches SET expires_at = now() - interval '1 second' WHERE id = $1", [open.id]);
  await dama.sweepDama();
  assert.deepEqual(await coinsOf(owner.id), before);

  // A running match that is called off refunds both players.
  const other = await player();
  open = await dama.createMatch(owner, { ...egiregna, stake: 50, color: 'light' });
  await dama.joinMatch(other, open.id);
  await dama.playAction(owner, open.id, { action: move('c3', 'd4') });
  await dama.closeAllLiveMatches('version_switch');
  closed = await dama.getMatchView(db(), open.id, owner.id);
  assert.equal(closed.status, 'cancelled');
  assert.deepEqual(closed.payouts, { light: 50, dark: 50 });
  assert.deepEqual(await coinsOf(owner.id), before);
  assert.equal((await coinsOf(other.id)).spendable, 100);
  assert.equal(await damaEscrow(open.id), 0);
  assert.equal((await verifyLedger()).ok, true);
});

test('a drawn staked match refunds both stakes to their buckets, or splits after the fee when the admin says so', async () => {
  const a = await player();
  const b = await richPlayer(100);
  let open = await dama.createMatch(a, { ...egiregna, color: 'light', stake: 20 });
  await dama.joinMatch(b, open.id);
  await dama.answerDraw(a, open.id, 'offer');
  let view = await dama.answerDraw(b, open.id, 'accept');
  assert.deepEqual(view.result, { winner: null, reason: 'agreement' });
  assert.deepEqual(view.payouts, { light: 20, dark: 20 });
  assert.equal((await coinsOf(a.id)).bonus, 100, 'bonus coins go back to bonus, not winnings');
  assert.equal((await coinsOf(b.id)).winnings, 0);

  await setConfig({ damaFeeOnDraw: true });
  try {
    open = await dama.createMatch(a, { ...egiregna, color: 'light', stake: 50 });
    await dama.joinMatch(b, open.id);
    await dama.answerDraw(a, open.id, 'offer');
    view = await dama.answerDraw(b, open.id, 'accept');
    const split = splitPot(100, 1000, 2);
    assert.deepEqual(view.payouts, { light: split.prizeEach, dark: split.prizeEach });
    assert.equal((await coinsOf(a.id)).spendable, 100 - 50 + split.prizeEach);
  } finally {
    await setConfig({ damaFeeOnDraw: false });
  }
  assert.equal((await verifyLedger()).ok, true);
});

test('a staked rematch takes both stakes again, or is refused when someone is short', async () => {
  const a = await richPlayer(100);
  const b = await player();
  const open = await dama.createMatch(a, { ...egiregna, color: 'light', stake: 50 });
  await dama.joinMatch(b, open.id);
  await dama.resign(a, open.id); // b wins 90: b has 50 + 90 = 140
  await dama.requestRematch(b, open.id);
  const rematch = await dama.requestRematch(a, open.id);
  assert.notEqual(rematch.id, open.id);
  assert.equal(rematch.stake, 50);
  assert.equal(await damaEscrow(rematch.id), 100);
  await dama.resign(a, rematch.id);
  assert.equal(await damaEscrow(rematch.id), 0);

  // Someone who cannot cover the stake any more cannot start a rematch.
  const poor = await player();
  const rich = await richPlayer(500);
  const third = await dama.createMatch(rich, { ...egiregna, color: 'light', stake: 100 });
  await dama.joinMatch(poor, third.id);
  await dama.resign(poor, third.id); // poor has 0 left
  await rejectsWithCode(dama.requestRematch(poor, third.id), 'INSUFFICIENT_FUNDS');
  await dama.requestRematch(rich, third.id);
  await rejectsWithCode(dama.requestRematch(poor, third.id), 'INSUFFICIENT_FUNDS');
  assert.equal((await dama.getMatchView(db(), third.id, null)).rematch.nextMatchId, null);
  assert.equal((await verifyLedger()).ok, true);
});

test('take-backs: only when allowed, only the last mover asks, and the opponent decides', async () => {
  const a = await player();
  const b = await player();
  const open = await dama.createMatch(a, { ...egiregna, color: 'light', options: { guides: false, takeBack: true } });
  assert.deepEqual(open.options, { guides: false, takeBack: true });
  const id = (await dama.joinMatch(b, open.id)).id;

  await rejectsWithCode(dama.answerTakeBack(a, id, 'ask'), 'NOTHING_TO_TAKE_BACK');
  await dama.playAction(a, id, { action: move('c3', 'd4') });
  await rejectsWithCode(dama.answerTakeBack(b, id, 'ask'), 'NOTHING_TO_TAKE_BACK');
  await rejectsWithCode(dama.answerTakeBack(b, id, 'accept'), 'NO_TAKEBACK');

  let view = await dama.answerTakeBack(a, id, 'ask');
  assert.equal(view.takeBackBy, 'light');
  await rejectsWithCode(dama.answerTakeBack(a, id, 'ask'), 'TAKEBACK_PENDING');
  view = await dama.answerTakeBack(b, id, 'decline');
  assert.equal(view.takeBackBy, null);
  await rejectsWithCode(dama.answerTakeBack(a, id, 'ask'), 'TAKEBACK_LIMIT');

  // After the next pair of moves light may ask again; dark accepts.
  await dama.playAction(b, id, { action: move('f6', 'g5') });
  await dama.playAction(a, id, { action: move('b2', 'c3') });
  const clockBefore = (await dama.getMatchView(db(), id, null)).clocks.light;
  await dama.answerTakeBack(a, id, 'ask');
  view = await dama.answerTakeBack(b, id, 'accept');
  assert.equal(view.moves.length, 2, 'the last move is gone');
  assert.equal(view.takeBacks, 1, 'clients can tell the shorter move list is newer');
  assert.equal(view.state.turn, 'light');
  assert.equal(view.state.ply, 2);
  assert.equal(view.takeBackBy, null);
  assert.equal(view.clocks.light, clockBefore - TIME_CONTROLS.rapid.incrementMs, 'the increment for the undone move is removed');
  view = await dama.playAction(a, id, { ply: 2, action: move('g3', 'h4') });
  assert.equal(view.moves.length, 3);

  // Moving instead of answering declines; matches without take-backs refuse them.
  await dama.answerTakeBack(a, id, 'ask');
  view = await dama.playAction(b, id, { action: move('g7', 'f6') });
  assert.equal(view.takeBackBy, null);
  const owner = await player();
  const strict = await dama.createMatch(owner, { ...egiregna, color: 'light', options: { guides: true, takeBack: false } });
  assert.equal(strict.options.takeBack, false);
  await dama.joinMatch(await player(), strict.id);
  await dama.playAction(owner, strict.id, { action: move('c3', 'd4') });
  await rejectsWithCode(dama.answerTakeBack(owner, strict.id, 'ask'), 'TAKEBACK_OFF');
});

test('players cannot return coins while the admin has returns turned off', async () => {
  const p = await richPlayer(200);
  await setConfig({ returnsEnabled: false });
  try {
    await rejectsWithCode(wallet.createReturnRequest(p, { amount: 100, note: 'Mobile money please' }), 'RETURNS_DISABLED');
  } finally {
    await setConfig({ returnsEnabled: true });
  }
  const request = await wallet.createReturnRequest(p, { amount: 100, note: 'Mobile money please' });
  assert.equal(request.status, 'pending');
});
