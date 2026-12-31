import test from 'node:test';
import assert from 'node:assert/strict';
import { FEE, SPREAD, MAX_LEV, freshLiq } from './site/trade.js';
import { LIMITS } from './chain.mjs';
import { MARKET_DEFAULTS } from 'craze-sdk';
test('the page and the exchange use the same fee, spread and leverage', () => { assert.equal(SPREAD, Number(LIMITS.spreadBps) / 1e4); assert.equal(FEE, Number(MARKET_DEFAULTS.tradeFeeBps) / 1e4); assert.ok(MAX_LEV <= 1e4 / Number(MARKET_DEFAULTS.imBps)); });
test('liquidation is on the losing side, and closer with more leverage', () => { for (const [side, way] of [['long', -1], ['short', 1]]) { const d = [2, 5, 10, 15].map((lev) => (freshLiq(side, 60, 1, lev) - 60) * way); assert.ok(d.every((x) => x > 0), `${side} ${d}`); assert.deepEqual([...d].sort((a, b) => b - a), d); } });
test('at the liquidation score the account is worth exactly the maintenance margin', () => { for (const side of ['long', 'short']) { const at = freshLiq(side, 60, 1, 8), q = 8 / 60, worth = 1 - 8 * (FEE + SPREAD) + q * (at - 60) * (side === 'long' ? 1 : -1); assert.ok(Math.abs(worth - q * at * .025) < 1e-9); } });
