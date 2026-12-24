// Serves the site, the live scores, the trends and, when an exchange is set up, real trading on Percolator.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { RULES } from './score.mjs';
import { Feed, readJson } from './feed.mjs';
import { Trends } from './trends.mjs';
import { Exchange, Refused } from './chain.mjs';
import { GENESIS, loadKeys } from './setup.mjs';
import { headers } from './headers.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), site = join(root, 'site'), data = process.env.DATA_DIR || join(root, 'data');
const PORT = process.env.PORT || 8101, CLUSTER = process.env.CLUSTER || 'off', proxied = process.env.TRUST_PROXY === '1', ipHeader = process.env.CLIENT_IP_HEADER?.toLowerCase();
const feed = await new Feed(join(data, 'history.json')).load(), trends = await new Trends(join(data, 'trends.json')).load();
const live = (slug) => { const m = feed.db.metas[slug]; return m && feed.isOpen(m) ? m : null; };

let exchange = null, connection = null, rent = null;
if (CLUSTER === 'local') ({ exchange, connection } = await (await import('./local.mjs')).start({ feed, live, dir: data }));
else if (CLUSTER !== 'off') {
  if (!GENESIS[CLUSTER]) throw new Error('CLUSTER must be off, local, devnet or mainnet');
  const deployment = await readJson(join(root, 'deployments', `${CLUSTER}.json`), null);
  if (!deployment) throw new Error(`No exchange on ${CLUSTER} yet. Run: npm run setup -- --cluster ${CLUSTER}`);
  connection = new Connection(process.env.RPC_URL || `https://api.${CLUSTER === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, 'confirmed');
  if (await connection.getGenesisHash() !== GENESIS[CLUSTER]) throw new Error(`RPC_URL is not ${CLUSTER}`);
  exchange = new Exchange({ connection, deployment, program: deployment.program, live, ...await loadKeys(process.env.KEYS_DIR || join(root, '..', '.keys', CLUSTER)), limits: process.env.MAX_TRADE_SOL ? { maxTrade: BigInt(Math.round(process.env.MAX_TRADE_SOL * 1e9)) } : {} });
}
if (exchange) { const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)); rent = { token: await size(165), portfolio: await size(c.SIZE.portfolio) }; }

// ------------------------------------------------------------------ what the site reads
const thin = (h) => { const n = Math.ceil(h.length / 240); return h.filter((_, i) => i % n === 0 || i === h.length - 1); };
const chain = () => exchange && { cluster: exchange.cluster, program: exchange.program.toBase58(), dex: exchange.dex.toBase58(), healthy: Date.now() - (exchange.healthy || 0) < 9e4, spreadBps: exchange.limits.spreadBps, minTrade: exchange.limits.minTrade, maxTrade: exchange.limits.maxTrade, rent,
  markets: Object.fromEntries(exchange.markets.filter((m) => exchange.state.has(m.slug)).map((m) => { const s = exchange.state.get(m.slug); return [m.slug, { key: m.key.toBase58(), status: s.status, price: Number(s.price) / 1e6, imBps: s.imBps, mmBps: s.mmBps, feeBps: s.tradeFeeBps, open: c.notional(s.oiLong, s.price) }]; })) };
const metas = () => ({ since: feed.db.since, updated: feed.db.updated, now: Date.now(), rules: RULES, chain: chain(), metas: feed.list().map(({ seen, hist, ...m }) => ({ ...m, open: feed.isOpen(m), stories: trends.db.metas[m.slug]?.stories ?? null, hist: thin(hist) })) });
const tick = () => ({ now: Date.now(), updated: feed.db.updated, chain: chain(), metas: feed.list().map((m) => ({ slug: m.slug, at: m.at, score: m.score, base: m.base, heat: m.heat, share: m.share, v24: m.v24, v1: m.v1, coins: m.coins, open: feed.isOpen(m) })) });
const account = async (owner) => {
  const [a, wallet] = await Promise.all([exchange.account(owner), connection.getBalance(owner, 'confirmed')]), by = exchange.marketsByKey();
  return { owner: owner.toBase58(), portfolio: a.key.toBase58(), exists: a.exists, wallet, capital: a.capital, equity: c.equity(a, by), free: a.exists ? free(a, by) : 0n, maintenance: maintenance(a, by),
    positions: a.legs.filter((l) => l.side !== 'flat').map((l) => { const m = by[l.market.toBase58()], pnl = c.unsettled(l, m) + l.gain; return { slug: m?.slug, market: l.market.toBase58(), side: l.side, qty: l.qty, price: Number(m?.price ?? 0n) / 1e6, size: m ? c.notional(l.qty, m.price) : 0n, unsettled: pnl, liquidation: m ? liquidation(a, l, m, by) : null }; }) };
};
const free = (a, by) => { const v = c.equity(a, by), im = a.legs.filter((l) => l.side !== 'flat').reduce((n, l) => { const m = by[l.market.toBase58()], x = (c.notional(l.qty, m.price) * m.imBps) / 10000n + 1n; return n + (x > m.minMm ? x : m.minMm); }, 0n); const f = (v < a.capital + a.lockedMm ? v : a.capital + a.lockedMm) - im; return f > 0n ? f : 0n; };
const maintenance = (a, by) => a.legs.filter((l) => l.side !== 'flat').reduce((n, l) => { const m = by[l.market.toBase58()], x = (c.notional(l.qty, m.price) * m.mmBps) / 10000n + 1n; return n + (x > m.minMm ? x : m.minMm); }, 0n);
/** Score at which this position would be liquidated if nothing else in the account changed. */
const liquidation = (a, leg, m, by) => {
  const cushion = Number(c.equity(a, by) - maintenance(a, by));
  const q = Number(leg.qty) / 1e6, mm = Number(m.mmBps) / 1e4, d = cushion / (q * (leg.side === 'long' ? 1 - mm : 1 + mm)), p = (Number(m.price) + (leg.side === 'long' ? -d : d)) / 1e6;
  return p > 0 ? p : 0;
};

// ------------------------------------------------------------------ http
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v))); };
const hits = new Map(); setInterval(() => hits.clear(), 6e4).unref();
const limited = (req, cost, cap) => { const ip = (ipHeader && String(req.headers[ipHeader] || '').trim()) || (proxied && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress, n = (hits.get(ip) || 0) + cost; hits.set(ip, n); return n > cap; };
const body = (req) => new Promise((ok, no) => { let s = ''; req.setEncoding('utf8'); req.on('data', (d) => { s += d; if (s.length > 6000) { no(new Refused('That request is too large.')); req.destroy(); } }).on('end', () => { try { const v = JSON.parse(s); v && typeof v === 'object' ? ok(v) : no(new Refused('That request is not valid.')); } catch { no(new Refused('That request is not valid.')); } }).on('error', no); });
const key = (v) => { try { const k = new PublicKey(String(v)); if (PublicKey.isOnCurve(k.toBytes())) return k; } catch { /* below */ } throw new Refused('That is not a wallet address.'); };
const bytes = (v) => { if (typeof v !== 'string' || !/^[A-Za-z0-9+/=]{100,2000}$/.test(v)) throw new Refused('That transaction is not valid.'); return Buffer.from(v, 'base64'); };
const lamports = (v) => { if (typeof v !== 'string' || !/^\d{1,18}$/.test(v)) throw new Refused('Enter an amount.'); return BigInt(v); };
const POST = {
  '/api/quote': async (b) => { const slug = String(b.slug), close = b.close === true; return exchange.quote({ owner: key(b.owner), slug, side: b.side, close, notional: close ? 0n : lamports(b.notional) }); },
  '/api/fill': async (b) => ({ signature: await exchange.fill(String(b.id), bytes(b.tx)) }),
  '/api/relay': async (b) => ({ signature: await exchange.relay(bytes(b.tx)) }),
};
const listeners = new Set(), publish = () => { const s = `data: ${JSON.stringify(tick(), (_, v) => (typeof v === 'bigint' ? v.toString() : v))}\n\n`; for (const r of listeners) r.write(s); };
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const pages = { '/': 'index.html', '/trade': 'trade.html', '/docs': 'docs.html' };
const SAFE = headers(), origins = new Set((process.env.ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean)); // other sites allowed to use this server

http.createServer(async (req, res) => {
  let path; try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  for (const k in SAFE) res.setHeader(k, SAFE[k]);
  if (path.startsWith('/api/')) {
    if (origins.size) res.setHeader('vary', 'origin');
    if (origins.has(req.headers.origin)) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' }); return res.end(); }
    }
    try {
      if (limited(req, req.method === 'POST' ? 5 : 1, 300)) return json(res, 429, { error: 'Too many requests. Wait a minute and try again.' });
      if (req.method === 'GET' && path === '/api/metas') return json(res, 200, metas());
      if (req.method === 'GET' && path === '/api/trends') return json(res, 200, trends.db);
      if (req.method === 'GET' && path === '/api/stream') {
        if (listeners.size >= 2000) return json(res, 503, { error: 'Busy' });
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); res.write('retry: 5000\n\n');
        listeners.add(res); return req.on('close', () => listeners.delete(res));
      }
      if (!exchange) return json(res, 503, { error: 'Real trading is not open yet. Paper trading works now.' });
      if (req.method === 'GET' && path === '/api/blockhash') return json(res, 200, await connection.getLatestBlockhash('confirmed'));
      if (req.method === 'GET' && path.startsWith('/api/account/')) return json(res, 200, await account(key(path.slice(13))));
      if (req.method === 'POST' && POST[path]) {
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'Send JSON.' });
        return json(res, 200, await POST[path](await body(req)));
      }
      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      if (res.headersSent) return res.end();
      if (e instanceof Refused) return json(res, 400, { error: e.message, signature: e.signature });
      const x = c.explain(e); if (x.code === null) console.error(path, e.message);
      return json(res, x.code === null ? 502 : 400, { error: x.message, code: x.code });
    }
  }
  const f = normalize(join(site, pages[path] || path));
  if (!f.startsWith(site + '/')) { res.writeHead(403); return res.end(); }
  try { const b = await readFile(f); res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); res.end(b); }
  catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); }
}).on('clientError', (_, s) => s.destroy()).listen(PORT, () => console.log(`craze on ${PORT}, trading: ${CLUSTER}`));

// ------------------------------------------------------------------ the loops
const every = (ms, name, f) => { const run = async () => { try { await f(); } catch (e) { console.error(name, e.message); } setTimeout(run, ms); }; return run(); };
const must = () => (exchange ? exchange.markets.map((m) => m.slug) : []);
every(2e4, 'scores', async () => { await feed.update(must()); publish(); });
every(6e5, 'trends', () => trends.update(feed.list().filter((m) => feed.isOpen(m)).map((m) => m.slug)));
if (exchange) every(1e4, 'exchange', async () => { await exchange.tick(); publish(); });
