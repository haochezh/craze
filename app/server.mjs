// Serves the site, the live scores, the trends and, when an exchange is set up, real trading on Percolator.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { RULES } from './score.mjs';
import { DAYS, Feed, getJson, readJson } from './feed.mjs';
import { Ledger } from './ledger.mjs';
import { Trends } from './trends.mjs';
import { Exchange, Refused } from './chain.mjs';
import { GENESIS, MINT, PROGRAM, loadKeys, verifyProgram } from './setup.mjs';
import { headers } from './headers.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), site = join(root, 'site'), data = process.env.DATA_DIR || join(root, 'data');
const PORT = process.env.PORT || 8101, NETWORKS = (process.env.NETWORKS || '').split(',').map((n) => n.trim()).filter(Boolean), proxied = process.env.TRUST_PROXY === '1', ipHeader = process.env.CLIENT_IP_HEADER?.toLowerCase();
const ledger = await new Ledger(join(data, 'scores')).load(), feed = await new Feed(join(data, 'history.json'), getJson, ledger).load(), trends = await new Trends(join(data, 'trends.json')).load();
const live = (slug) => ledger.live(slug, RULES.minCoins); // only a score that is already saved can set a price or fill a trade

// Each network is its own exchange with its own keys, markets and money. One failing never stops the other.
const nets = new Map(), LOCAL = NETWORKS.includes('local');
for (const n of NETWORKS) if (n !== 'local' && !GENESIS[n]) throw new Error('NETWORKS is a list of devnet and mainnet, or local on its own');
if (LOCAL && (NETWORKS.length > 1 || process.env.RAILWAY_ENVIRONMENT)) throw new Error('local is only for this computer: a simulator must never be shown as devnet or mainnet');
async function join1(net) {
  const posted = (a) => ledger.anchor({ net, ...a }).catch((e) => console.error(net, 'saving a price update', e.message)), env = (k) => process.env[`${k}_${net.toUpperCase()}`]; let connection, exchange;
  if (LOCAL) ({ exchange, connection } = await (await import('./local.mjs')).start({ feed, live, posted }));
  else {
    const deployment = await readJson(join(root, 'deployments', `${net}.json`), null);
    if (!deployment) return console.log(`${net}: no exchange yet. Run: npm run setup -- --cluster ${net}`);
    if (deployment.cluster !== net || deployment.program !== PROGRAM[net] || deployment.mint !== MINT[net]) throw new Error(`deployments/${net}.json is not for ${net}`);
    connection = new Connection(env('RPC_URL') || `https://api.${net === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, 'confirmed');
    await verifyProgram(connection, net);
    const most = env('MAX_TRADE_USD') || (net === 'devnet' ? 5000 : 0), { bank, ...keys } = await loadKeys(join(root, '..', '.keys', net), { secret: env('KEYS') });
    exchange = new Exchange({ connection, deployment, program: deployment.program, live, posted, ...keys, bank: net === 'mainnet' ? null : bank, limits: most ? { maxTrade: BigInt(Math.round(most * 1e6)) } : {} }); // only play money can be handed out
  }
  const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), rent = { token: await size(165), portfolio: await size(c.SIZE.portfolio) }; // in lamports
  nets.set(net, { exchange, connection, rent }); console.log(`${net}: open with ${exchange.markets.length} markets`);
  every(() => (exchange.behind ? 2e3 : 1e4), `${net} exchange`, // catches up quickly in a fast move, then goes back to resting
    async () => { await exchange.tick(); publish(); });
  if (!LOCAL) every(6e5, `${net} fees`, async () => { for (const k of ['oracle', 'keeper']) { const left = await connection.getBalance(exchange[k].publicKey) / 1e9; if (left < 0.1) console.error(`${net}: ${k} ${exchange[k].publicKey.toBase58()} has ${left} SOL left for fees. Top it up, or prices stop.`); } });
}
const opening = async (net) => { try { await join1(net); } catch (e) { console.error(net, e.message); setTimeout(opening, 6e4, net); } };

// ------------------------------------------------------------------ what the site reads
const DAY = 864e5, recent = (h) => h.filter((p) => Date.now() - p[0] < DAY), older = (h) => thin(h.filter((p) => Date.now() - p[0] >= DAY), 160).map((p) => p.slice(0, 2));
const thin = (h, most = 240) => { const n = Math.ceil(h.length / most); return h.filter((_, i) => i % n === 0 || i === h.length - 1); };
const chain = ({ exchange: x, rent }, net) => ({ net, cluster: x.cluster, program: x.program.toBase58(), dex: x.dex.toBase58(), mint: x.mint.toBase58(), test: !!x.bank, oracle: x.oracle.publicKey.toBase58(), house: x.house.publicKey.toBase58(), healthy: Date.now() - (x.healthy || 0) < 9e4, spreadBps: x.limits.spreadBps, minTrade: x.limits.minTrade, maxTrade: x.limits.maxTrade, rent,
  markets: Object.fromEntries(x.markets.filter((m) => x.state.has(m.slug)).map((m) => { const s = x.state.get(m.slug); return [m.slug, { key: m.key.toBase58(), status: s.status, price: Number(s.price) / 1e6, imBps: s.imBps, mmBps: s.mmBps, feeBps: s.tradeFeeBps, maxMoveBps: s.maxMoveBps, open: c.notional(s.oiLong, s.price), room: x.room(m.slug) }]; })) });
const chains = () => Object.fromEntries([...nets].map(([n, v]) => [n, chain(v, n)]));
const metas = () => ({ since: feed.db.since, updated: feed.db.updated, now: Date.now(), rules: RULES, days: DAYS, chains: chains(), metas: feed.list().map(({ seen, hist, ...m }) => ({ ...m, open: feed.isOpen(m), stories: trends.db.metas[m.slug]?.stories ?? null, hist: thin(recent(hist)), old: older(hist) })) });
const tick = () => ({ now: Date.now(), updated: feed.db.updated, chains: chains(), metas: feed.list().map((m) => ({ slug: m.slug, at: m.at, score: m.score, base: m.base, heat: m.heat, share: m.share, v24: m.v24, v1: m.v1, coins: m.coins, open: feed.isOpen(m) })) });
const account = async ({ exchange, connection }, owner) => {
  const [a, sol, [purse]] = await Promise.all([exchange.account(owner), connection.getBalance(owner, 'confirmed'), exchange.read([c.tokenAccountOf(owner, exchange.mint)])]), by = exchange.marketsByKey();
  return { owner: owner.toBase58(), portfolio: a.key.toBase58(), n: a.n, exists: a.exists, sol, opened: !!purse, wallet: c.tokensIn(purse?.data), capital: a.capital, equity: worth(a, by), free: a.exists ? free(a, by) : 0n, maintenance: maintenance(a, by),
    legs: a.legs.map((l) => ({ market: l.market.toBase58(), marketId: l.marketId })), // what a withdrawal has to pass along
    positions: a.legs.filter((l) => l.side !== 'flat').map((l) => { const m = by[l.market.toBase58()], pnl = (m ? c.unsettled(l, m) : 0n) + l.gain; return { slug: m?.slug, market: l.market.toBase58(), side: l.side, qty: m ? c.contracts(l, m) : l.qty, price: Number(m?.price ?? 0n) / 1e6, size: m ? c.notional(c.contracts(l, m), m.price) : 0n, unsettled: pnl, liquidation: m ? liquidation(a, l, m, by) : null }; }) };
};
const ours = (a, by) => a.legs.filter((l) => by[l.market.toBase58()]), margin = (a, by, rate) => ours(a, by).filter((l) => l.side !== 'flat').reduce((n, l) => { const m = by[l.market.toBase58()], x = (c.notional(c.contracts(l, m), m.price) * m[rate]) / 10000n + 1n; return n + (x > m.minMm ? x : m.minMm); }, 0n);
const worth = (a, by) => c.equity({ ...a, legs: ours(a, by) }, by), maintenance = (a, by) => margin(a, by, 'mmBps');
/** What can be withdrawn or traded with now: losses count at once, gains only when the engine has paid them out. */
const free = (a, by) => { const v = ours(a, by).reduce((n, l) => { const pnl = c.unsettled(l, by[l.market.toBase58()]) + l.gain; return pnl < 0n ? n + pnl : n; }, a.capital + a.lockedMm) - margin(a, by, 'imBps'); return v < 0n ? 0n : v < a.capital + a.lockedMm ? v : a.capital + a.lockedMm; };
/** Score at which this position would be liquidated if nothing else in the account changed. */
const liquidation = (a, leg, m, by) => {
  const cushion = Number(worth(a, by) - maintenance(a, by));
  const q = Number(c.contracts(leg, m)) / 1e6, mm = Number(m.mmBps) / 1e4, d = cushion / (q * (leg.side === 'long' ? 1 - mm : 1 + mm)), p = (Number(m.price) + (leg.side === 'long' ? -d : d)) / 1e6;
  return p > 0 ? p : 0;
};

// ------------------------------------------------------------------ http
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v))); };
const hits = new Map(); setInterval(() => hits.clear(), 6e4).unref();
const limited = (req, cost, cap) => { const ip = (ipHeader && String(req.headers[ipHeader] || '').trim()) || (proxied && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || req.socket.remoteAddress, n = (hits.get(ip) || 0) + cost; hits.set(ip, n); return n > cap; };
const body = (req) => new Promise((ok, no) => { let s = ''; req.setEncoding('utf8'); req.on('data', (d) => { s += d; if (s.length > 6000) { no(new Refused('That request is too large.')); req.destroy(); } }).on('end', () => { try { const v = JSON.parse(s); v && typeof v === 'object' ? ok(v) : no(new Refused('That request is not valid.')); } catch { no(new Refused('That request is not valid.')); } }).on('error', no); });
const key = (v) => { try { const k = new PublicKey(String(v)); if (PublicKey.isOnCurve(k.toBytes())) return k; } catch { /* below */ } throw new Refused('That is not a wallet address.'); };
const bytes = (v) => { if (typeof v !== 'string' || !/^[A-Za-z0-9+/=]{100,2000}$/.test(v)) throw new Refused('That transaction is not valid.'); return Buffer.from(v, 'base64'); };
const money = (v) => { if (typeof v !== 'string' || !/^\d{1,18}$/.test(v)) throw new Refused('Enter an amount.'); return BigInt(v); };
const POST = {
  quote: async (exchange, b) => { const slug = String(b.slug), close = b.close === true; return exchange.quote({ owner: key(b.owner), slug, side: b.side, close, notional: close ? 0n : money(b.notional) }); },
  fill: async (exchange, b) => ({ signature: await exchange.fill(String(b.id), bytes(b.tx)) }),
  claim: async (exchange, b) => exchange.claim(key(b.owner)),
  relay: async (exchange, b) => ({ signature: await exchange.relay(bytes(b.tx)) }),
};
const listeners = new Set(), publish = () => { const s = `data: ${JSON.stringify(tick(), (_, v) => (typeof v === 'bigint' ? v.toString() : v))}\n\n`; for (const r of listeners) r.write(s); };
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
const pages = { '/': 'index.html', '/trade': 'trade.html', '/docs': 'docs.html', '/check': 'check.html' };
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
      const [, on, kind, slug] = /^\/api\/(devnet|mainnet)\/(record|prices)\/([\w-]{1,60})$/.exec(path) ?? [];
      if (on && req.method === 'GET') {
        if (limited(req, 4, 300)) return json(res, 429, { error: 'Too many requests. Wait a minute and try again.' });
        const q = new URL(req.url, 'http://x').searchParams, at = Number(q.get('at')), slot = Number(q.get('slot')); if (!Number.isSafeInteger(at) || at < 1e12 || at > Date.now() + 6e4) throw new Refused('Pick a time in the past.');
        if (kind === 'prices') return json(res, 200, { prices: await ledger.prices(on, slug, slot, at) });
        const found = await ledger.find(on, slug, at); return found ? json(res, 200, found) : json(res, 404, { error: 'We have no saved score for that market at that time.' });
      }
      const [, net, what, who] = /^\/api\/(devnet|mainnet)\/(\w+)(?:\/(\w+))?$/.exec(path) ?? [];
      if (net) {
        const at = nets.get(net); if (!at) return json(res, 503, { error: `Trading on ${net} isn’t open yet.` });
        if (req.method === 'GET' && what === 'blockhash') return json(res, 200, await at.connection.getLatestBlockhash('confirmed'));
        if (req.method === 'GET' && what === 'account' && who) return json(res, 200, await account(at, key(who)));
        if (LOCAL && req.method === 'POST' && what === 'rpc') { const b = await body(req); return json(res, 200, { result: at.connection.parsed(b.params[0]) }); } // the page reads real networks from Solana itself
        if (req.method === 'POST' && Object.hasOwn(POST, what) && !who) {
          if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'Send JSON.' });
          return json(res, 200, await POST[what](at.exchange, await body(req)));
        }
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
}).on('clientError', (_, s) => s.destroy()).listen(PORT, () => console.log(`craze on ${PORT}, networks: ${NETWORKS.join(', ') || 'none'}`));

// ------------------------------------------------------------------ the loops
const every = (ms, name, f) => { const run = async () => { try { await f(); } catch (e) { console.error(name, e.message); } setTimeout(run, typeof ms === 'function' ? ms() : ms); }; return run(); };
const must = () => [...nets.values()].flatMap((n) => n.exchange.markets.map((m) => m.slug));
const scored = every(2e4, 'scores', async () => { await feed.update(must()); publish(); });
every(6e5, 'trends', () => trends.update(feed.list().filter((m) => feed.isOpen(m)).map((m) => m.slug)));
if (LOCAL) await scored; // a simulator opens a market for every meta that is open right now
for (const net of LOCAL ? ['devnet', 'mainnet'] : NETWORKS) opening(net);
