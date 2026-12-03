// Pure logic: provably fair draws, pot splitting and config validation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveDrawSequence, verifyDraw, webCryptoHmac, webCryptoSha256 } from '../../v2/shared/fairness';
import { drawSequence, newSeed, nodeHmac, randomCard, seedHash, cardKey } from '../../server/v2/fairness';
import { DEFAULT_ECONOMY_CONFIG, splitPot, validateEconomyConfig } from '../../v2/shared/config';
import { isValidCard } from '../../services/gameLogic';

test('a draw is a permutation of 1..75, fixed by the seed and hub', async () => {
  const seed = newSeed();
  const a = await drawSequence(seed, 'hub-1');
  const b = await drawSequence(seed, 'hub-1');
  const c = await drawSequence(seed, 'hub-2');
  const d = await drawSequence(newSeed(), 'hub-1');
  assert.deepEqual([...a].sort((x, y) => x - y), Array.from({ length: 75 }, (_, i) => i + 1));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.notDeepEqual(a, d);
});

test('browsers recompute exactly the same draw and seed hash as the server', async () => {
  const seed = newSeed();
  const server = await deriveDrawSequence(seed, 'abc', nodeHmac);
  const browser = await deriveDrawSequence(seed, 'abc', webCryptoHmac);
  assert.deepEqual(browser, server);
  assert.equal(await webCryptoSha256(seed), seedHash(seed));
  const verified = await verifyDraw({ hubId: 'abc', seed, seedHash: seedHash(seed), called: server.slice(0, 20) });
  assert.equal(verified.hashMatches, true);
  assert.equal(verified.sequenceMatches, true);
  const forged = await verifyDraw({ hubId: 'abc', seed, seedHash: seedHash(seed), called: [server[1], server[0]] });
  assert.equal(forged.sequenceMatches, false);
});

test('each number is equally likely to be drawn first', async () => {
  const counts = new Array(76).fill(0);
  const runs = 3000;
  for (let i = 0; i < runs; i++) counts[(await drawSequence(newSeed(), 'h'))[0]]++;
  const expected = runs / 75;
  const chiSquare = counts.slice(1).reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0);
  // 74 degrees of freedom: p = 0.001 critical value is about 116.
  assert.ok(chiSquare < 116, `chi-square ${chiSquare.toFixed(1)} suggests a biased draw`);
});

test('server cards are valid 75-ball cards', () => {
  const keys = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const card = randomCard();
    assert.equal(isValidCard(card), true);
    keys.add(cardKey(card));
  }
  assert.equal(keys.size, 200);
});

test('pots split into whole coins; the fee and leftovers go to the vault', () => {
  assert.deepEqual(splitPot(100, 1000, 1), { fee: 10, prizePool: 90, prizeEach: 90, remainder: 0, toVault: 10 });
  assert.deepEqual(splitPot(100, 1000, 4), { fee: 10, prizePool: 90, prizeEach: 22, remainder: 2, toVault: 12 });
  assert.deepEqual(splitPot(55, 0, 2), { fee: 0, prizePool: 55, prizeEach: 27, remainder: 1, toVault: 1 });
  for (let pot = 1; pot < 500; pot += 7) {
    for (const winners of [1, 2, 3, 7]) {
      const s = splitPot(pot, 1250, winners);
      assert.equal(s.prizeEach * winners + s.toVault, pot);
    }
  }
});

test('config validation keeps the economy safe', () => {
  assert.equal(validateEconomyConfig({}).ok, true);
  const bad = validateEconomyConfig({ returnableBuckets: ['bonus'], houseFeePercent: 75, minPlayersToStart: 1, stakeOptions: [] });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 4);
  assert.equal(validateEconomyConfig({ unknownSetting: 1 }).ok, false);
  const sorted = validateEconomyConfig({ stakeOptions: [50, 10, 50, 20] });
  assert.deepEqual(sorted.config.stakeOptions, [10, 20, 50]);
  assert.equal(DEFAULT_ECONOMY_CONFIG.signupBonus, 100);
  assert.equal(DEFAULT_ECONOMY_CONFIG.maxOpenHubsPerStake, 5);
  assert.equal(DEFAULT_ECONOMY_CONFIG.houseFeePercent, 10);
});
