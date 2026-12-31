import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Feed, remember } from './feed.mjs';
const mint = (i) => 'abcdefgh'[i] + 'A'.repeat(35) + 'pump', H = 36e5;
const fake = (o = {}) => async (url) => {
  if (url.includes('geckoterminal')) { if (o.down) throw new Error('down'); return { data: [...Array(8).keys()].map((i) => ({ relationships: { base_token: { data: { id: `solana_${mint(i)}` } } } })).concat({ relationships: { base_token: { data: { id: 'solana_notours' } } } }) }; }
  if (url.includes('/tokens/v1/')) return url.split('/').at(-1).split(',').map((a, i) => ({ chainId: 'solana', baseToken: { address: a, symbol: 'X' + i, name: 'X' }, volume: { h24: 1e6, h1: 1e6 / 24 }, liquidity: { usd: i === 7 ? 50 : 5e4 }, pairCreatedAt: Date.now() - (i < 5 ? 2 : 90) * H }));
  return [];
};
const make = async (o) => new Feed(join(await mkdtemp(join(tmpdir(), 'craze-')), 'h.json'), fake(o)).load();
test('Trending holds every trending coin with real liquidity', async () => {
  const f = await make(); await f.update(); const t = f.db.metas.trending;
  assert.equal(t.coins, 7); assert.ok(f.isOpen(t)); assert.ok(Math.abs(t.score - 85) < 0.1);
});
test('our own metas count only new coins whose name fits, and keep the ones search stops returning', async () => {
  const names = ['Santa Rally', 'XMAS', 'Rudolph', 'The Grinch', 'Christmas Inu', 'Himself', 'Old Santa', 'N1gga Santa'], now = Date.now(); let hide = false;
  const pair = (i) => ({ chainId: 'solana', baseToken: { address: mint(i), symbol: 'C' + i, name: names[i] }, volume: { h24: 1e6 - i, h1: 1e6 / 24 }, pairCreatedAt: now - (i === 6 ? 40 * 24 : 5) * H });
  const get = async (url) => (url.includes('/search?q=') ? { pairs: names.map((_, i) => pair(i)).slice(0, hide ? 2 : 8) } : url.includes('/tokens/v1/') ? url.split('/').at(-1).split(',').map((a) => pair('abcdefgh'.indexOf(a[0]))) : []);
  const f = await new Feed(join(await mkdtemp(join(tmpdir(), 'craze-')), 'h.json'), get).load(); await f.update();
  assert.deepEqual(f.db.metas.christmas.top.map((x) => x.name), names.slice(0, 5)); assert.ok(f.isOpen(f.db.metas.christmas)); assert.ok(!f.isOpen(f.db.metas.kekius ?? { coins: 0 }));
  hide = true; f.db.themes.christmas.tried = 0; await f.update(); assert.equal(f.db.metas.christmas.coins, 5);
});
test('without a fresh list Trending stops being scored', async () => {
  const o = {}, f = await make(o); await f.update(); o.down = true; const at = f.db.metas.trending.at;
  f.db.trending.at -= 2 * H; f.db.trending.tried = 0; await assert.rejects(f.update(), /no meta/); assert.equal(f.db.metas.trending.at, at);
});
test('wallets are counted for every coin before they limit a score, and old counts are kept when the count fails', async () => {
  const asked = []; let broken = false, traders = 4000; const base = fake(), get = async (u) => { if (!u.includes('/pools/multi/')) { const d = await base(u); return Array.isArray(d) ? d.map((p) => ({ ...p, pairAddress: 'P' + p.baseToken.address })) : d; } if (broken) throw new Error('429'); const k = u.split('/').at(-1).split(','); asked.push(k.length); return { data: k.map((address) => ({ attributes: { address, transactions: { h24: { unique_traders: traders }, h1: { unique_traders: 400 } } } })) }; };
  const f = await new Feed(join(await mkdtemp(join(tmpdir(), 'craze-')), 'h.json'), get).load(), go = async () => { await f.update(); await f.counting; }, t = () => f.db.metas.trending; await go(); assert.equal(t().v24, 7e6, 'nothing is limited before the first count'); await go(); await go();
  assert.ok(f.db.wallets.ready); assert.equal(t().v24, 7e6, '4,000 wallets are plenty for $1 million'); assert.deepEqual(asked, [7], 'a fresh count is not asked for again, nor are coins with no liquidity');
  traders = 10; for (const p of Object.values(f.db.wallets.pools)) p.asked -= 3e5; await go(); await go(); assert.equal(t().v24, 7 * 5000);
  broken = true; for (const p of Object.values(f.db.wallets.pools)) p.asked -= 3e5; await go(); await go(); assert.equal(t().v24, 7 * 5000); f.db.wallets.at -= 4 * H; const at = t().at; await assert.rejects(f.update(), /no meta/); assert.equal(t().at, at);
});
test('keeps every minute of the last day and every ten minutes of the last week', () => {
  const now = Date.now(), M = 6e4, D = 1440; let h = []; const at = (t) => { h.push([t, 50]); h = remember(h, t); };
  for (let i = 9 * D; i >= 0; i--) at(now - i * M);
  const day = h.filter((p) => now - p[0] < D * M), old = h.filter((p) => now - p[0] >= D * M);
  assert.equal(day.length, D); assert.ok(old.length >= 863 && old.length <= 865, `${old.length}`);
  assert.ok(now - h[0][0] > 6.98 * D * M && now - h[0][0] < 7 * D * M); assert.deepEqual(h, [...h].sort((a, b) => a[0] - b[0])); assert.equal(h.at(-1)[0], now);
});
