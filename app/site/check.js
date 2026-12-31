// Works a score out again in the browser and compares it with the fingerprint on Solana.
import { checkScore, checkTransaction } from '/vendor/check.js';
const $ = (s) => document.querySelector(s), el = (t, p = {}, ...k) => { const n = Object.assign(document.createElement(t), p); n.append(...k); return n; };
const API = $('meta[name="craze-api"]')?.content ?? '', RPC = { devnet: 'https://api.devnet.solana.com' }, box = $('#out'), q = new URLSearchParams(location.search), net = 'devnet';
const usd = (v) => `$${Math.round(v).toLocaleString('en-US')}`, num = (v, d = 3) => v.toFixed(d), when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
let chain = null, names = {}, turn = 0;
const seeTx = (s, text) => (chain.cluster === 'local' ? el('span', { textContent: text }) : el('a', { href: `https://explorer.solana.com/tx/${s}?cluster=${net}`, target: '_blank', rel: 'noopener', textContent: text }));
const line = (good, ...parts) => el('li', { className: good == null ? 'na' : good ? '' : 'no' }, ...parts);

function show(c, t) {
  const { record: r, maths: m } = c, oks = el('ul', { className: 'oks' }), name = names[c.slug] ?? c.slug, limited = r.coins[0]?.[4] != null;
  oks.append(line(c.same, el('b', { textContent: c.same ? 'The math gives the same score. ' : 'The math gives a different score. ' }), `Your browser got ${num(m.score, 6)} from the ${r.coins.length} coins below. We saved ${num(r.score, 6)}.`));
  const chainOk = c.sealed && c.onChain;
  oks.append(line(c.sealed && c.onChain == null ? null : chainOk, el('b', { textContent: chainOk ? 'The record wasn’t changed. ' : !c.sealed || c.onChain === false ? 'The record doesn’t match its fingerprint. ' : 'Not checked on Solana yet. ' }), ...(c.signature ? [chainOk ? 'Its fingerprint is in ' : 'Compare it with ', seeTx(c.signature, t?.signature === c.signature ? `this ${t.kind === 'trade' ? 'trade' : 'update'} itself` : 'this price update'), '.'] : ['The next price update will carry its fingerprint. Try again in a minute.'])));
  if (t && t.kind !== 'price') {
    if (t.mark != null && !t.markSignature) oks.append(line(null, el('b', { textContent: `The trade says the on-chain price was ${num(t.mark)}. ` }), 'We couldn’t find the update that set it.'));
    else if (t.mark != null) oks.append(line(true, el('b', { textContent: `The on-chain price was ${num(t.mark)}. ` }), 'It was set in ', seeTx(t.markSignature, 'this update'), t.kind === 'liquidation' ? ', the last one before the liquidation. Percolator only uses this price.' : '.'));
    if (t.kind === 'trade') oks.append(line(t.fair, el('b', { textContent: `The fill was ${num(t.price)}. ` }), t.want == null ? 'It used the on-chain price.' : t.fair ? `That’s the worse of the score and the on-chain price for the trader, plus the 0.15% spread.` : `By our rule it should have been ${num(t.want)}.`));
  }
  const sum = `volume = 18 × log10(${usd(m.v24)} ÷ $100) = ${num(m.base)}\nheat   = 20 × log10(${usd(m.v1)} × 24 ÷ ${usd(m.v24)}) = ${num(m.heat)}\nscore  = ${num(m.target)}${Math.abs(m.target - m.score) > 5e-4 ? `\n\nIt was ${num(r.before)} before and can move 3 points a minute, so it went to ${num(m.score)}.` : ''}`;
  const less = (v, n) => (n < v - 0.5 ? usd(n) : 'all'), rows = r.coins.map((x, i) => [...x.slice(0, 4), m.day[i], m.hour[i], x[4], x[5]]).sort((a, b) => b[2] - a[2]).map(([mint, pool, v24, v1, d, h, w24, w1]) => el('tr', {}, el('td', {}, pool ? el('a', { href: `https://dexscreener.com/solana/${pool}`, target: '_blank', rel: 'noopener', textContent: `${mint.slice(0, 6)}…${mint.slice(-6)}` }) : mint.slice(0, 12)), ...[usd(v24), ...(limited ? [w24 ? w24.toLocaleString('en-US') : '–'] : []), less(v24, d), usd(v1), ...(limited ? [w1 ? w1.toLocaleString('en-US') : '–'] : []), less(v1, h)].map((x) => el('td', { textContent: x }))));
  const file = el('a', { href: URL.createObjectURL(new Blob([c.got.text], { type: 'application/json' })), download: `craze-${c.slug}-${r.at}.json`, textContent: 'Download this record' });
  box.replaceChildren(el('span', { className: 'mono', textContent: t ? { trade: `${t.buys ? 'Bought' : 'Sold'} ${name}`, liquidation: `Liquidation on ${name}`, price: `Price update for ${name}` }[t.kind] : name }), el('div', { className: 'big' }, el('b', { textContent: num(m.score) }), el('span', { textContent: `score at ${when(r.at)}` })), oks, el('code', { textContent: sum }), el('p', { textContent: limited ? `Each coin counts for at most ${usd(r.rules.perWallet)} per wallet that traded it, and then for at most 40% of the meta. A dash means we don’t have its wallet count, so it counts as one wallet.` : 'Each coin counts for at most 40% of the meta. This score is from before we counted wallets.' }), el('div', { className: 'scr', tabIndex: 0 }, el('table', {}, el('thead', {}, el('tr', {}, ...['Coin', '24h volume', ...(limited ? ['Wallets'] : []), 'Counted', 'Last hour', ...(limited ? ['Wallets'] : []), 'Counted'].map((x) => el('th', { textContent: x })))), el('tbody', {}, ...rows))), el('p', {}, file));
}
async function run(work, link) {
  const me = ++turn; box.textContent = 'Working it out.';
  try { const f = await work(); if (me !== turn) return; f(); if (link) history.replaceState(null, '', `/check?${link}`); } catch (e) { if (me === turn) box.textContent = e instanceof TypeError ? 'Solana or our server didn’t answer. Try again in a moment.' : e.message; }
}
const rpc = () => (chain.cluster === 'local' ? `${API}/api/${net}/rpc` : RPC[net]);
const byTime = (slug, at, link) => run(async () => { const c = await checkScore({ api: API, rpc: rpc(), net, chain, slug, at }); return () => show(c); }, link && `m=${slug}&t=${at}`);
const byTx = (signature) => run(async () => { const t = await checkTransaction({ api: API, rpc: rpc(), net, chain, signature }); return () => show(t.score, t); }, `tx=${signature}`);
const setTime = (m, t) => { $('#mk').value = m; $('#when').value = new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 19); };
// Takes whatever gets pasted: a signature, a Solana explorer link, one of our own check links, or just the time from one.
$('#byTx').onsubmit = (e) => {
  e.preventDefault(); if (!chain) return; const v = $('#sig').value.trim(), p = new URLSearchParams(v.split('?')[1] ?? ''), s = p.get('tx') ?? v.split('?')[0].replace(/^.*\/tx\//, ''), time = /^\d{13}$/.test(v) ? v : p.get('t'), m = p.get('m') ?? $('#mk').value;
  if (/^\w{60,90}$/.test(s)) return byTx(s);
  if (/^\d{13}$/.test(time ?? '') && chain.markets[m]) { setTime(m, +time); return byTime(m, +time, true); }
  turn++; box.textContent = 'That isn’t a transaction signature. It’s the long code of about 88 letters and numbers in a Solana explorer link. You can also paste a check link, or pick a market and a time.';
};
$('#byTime').onsubmit = (e) => { e.preventDefault(); const t = new Date($('#when').value).getTime(); if (!t) box.textContent = 'Pick a time.'; else byTime($('#mk').value, t, true); };
try {
  const d = await (await fetch(`${API}/api/metas`, { cache: 'no-store' })).json(); chain = d.chains?.[net]; if (!chain) throw new Error();
  names = Object.fromEntries(d.metas.map((m) => [m.slug, m.name])); $('#mk').append(...d.metas.filter((m) => chain.markets[m.slug]).map((m) => el('option', { value: m.slug, textContent: m.name })));
  const t = Number(q.get('t')) || Date.now() - 45e3, m = chain.markets[q.get('m')] ? q.get('m') : $('#mk').value; setTime(m, t);
  if (q.get('tx')) { $('#sig').value = q.get('tx'); byTx(q.get('tx')); } else byTime(m, t);
} catch { box.textContent = 'Our server didn’t answer. Reload the page in a moment.'; }
