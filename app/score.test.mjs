import test from 'node:test';
import assert from 'node:assert/strict';
import { pumpPairs, cappedVolume, topShare, rawScore, step } from './score.mjs';
const coin = (a, h24, chainId = 'solana') => ({ chainId, baseToken: { address: a }, volume: { h24 } });
test('only pump.fun coins on Solana, one pool each', () => {
  const r = pumpPairs([coin('Apump', 5), coin('Apump', 9), coin('Bother', 50), coin('Cpump', 7, 'base')]);
  assert.deepEqual(r.map(x => x.volume.h24), [9]);
});
test('one coin cannot carry a meta', () => assert.equal(cappedVolume([coin('a', 900), coin('b', 100)], 'h24'), 500));
test('ten times the volume adds 18 points', () => assert.ok(Math.abs(rawScore(1e6, 1e6 / 24).score - rawScore(1e5, 1e5 / 24).score - 18) < .01));
test('a dead hour costs 15, and the score stays in 0-100', () => {
  assert.equal(rawScore(1e5, 0).heat, -15);
  assert.equal(rawScore(0, 0).score, 0);
  assert.equal(rawScore(1e12, 1e12).score, 100);
});
test('moves at most 3 points per update', () => { assert.equal(step(50, 90), 53); assert.equal(step(50, 10), 47); assert.equal(step(null, 61), 61); });
test('top coin share', () => { assert.equal(topShare([coin('a', 75), coin('b', 25)]), 75); assert.equal(topShare([]), 0); });
