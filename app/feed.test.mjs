import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Feed } from './feed.mjs';
const mint = (i) => 'abcdefgh'[i] + 'A'.repeat(35) + 'pump', H = 36e5;
const fake = (o = {}) => async (url) => {
  if (url.includes('geckoterminal')) { if (o.down) throw new Error('down'); return { data: [...Array(8).keys()].map((i) => ({ relationships: { base_token: { data: { id: `solana_${mint(i)}` } } } })).concat({ relationships: { base_token: { data: { id: 'solana_notours' } } } }) }; }
  if (url.includes('/tokens/v1/')) return url.split('/').at(-1).split(',').map((a, i) => ({ chainId: 'solana', baseToken: { address: a, symbol: 'X' + i, name: 'X' }, volume: { h24: 1e6, h1: 1e6 / 24 }, liquidity: { usd: i === 7 ? 50 : 5e4 }, pairCreatedAt: Date.now() - (i < 5 ? 2 : 90) * H }));
  return [];
};
const make = async (o) => new Feed(join(await mkdtemp(join(tmpdir(), 'craze-')), 'h.json'), fake(o)).load();
test('Trending holds every trending coin with real liquidity, Runners only the ones under two days old', async () => {
  const f = await make(); await f.update(); const [t, r] = ['trending', 'new-runners'].map((s) => f.db.metas[s]);
  assert.equal(t.coins, 7); assert.equal(r.coins, 5); assert.ok(f.isOpen(t) && f.isOpen(r)); assert.ok(Math.abs(t.score - 85) < 0.1);
});
test('without a fresh list the two markets stop being scored', async () => {
  const o = {}, f = await make(o); await f.update(); o.down = true; const at = f.db.metas.trending.at;
  f.db.trending.at -= 2 * H; f.db.trending.tried = 0; await assert.rejects(f.update(), /no meta/); assert.equal(f.db.metas.trending.at, at);
});
