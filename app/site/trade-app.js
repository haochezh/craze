import { $, el, dots, S, pnl, live, choose, start, failed, onChange, refresh, liveChart, keyed, shown, stats, statsHTML, wireRange, ticket, trends, ago, out, pic, stack, tick, kind, change, pcText, dir, money, sol, signed, time, stale, closeTrade } from '/core.js';
import { R, real, begin, setMode, wanted, positions, closeReal, openAccount, openConnect, label, chain, unit } from '/real.js';
$('#stats').innerHTML = statsHTML; wireRange($('#stats')); liveChart($('#chart')); const order = ticket($('#ticket'), { real });
S.lines = m => R.on ? positions().filter(p => p.slug === m.slug && p.entry) : S.acct.pos.filter(p => p.slug === m.slug);

/* ---------- views ---------- */
const VIEWS = ['trade', 'pump', 'trends'];
function route() { const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'trade'; for (const k of VIEWS) $(`#v-${k}`).hidden = k !== v; document.querySelectorAll('.tabs3 a').forEach(a => a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); scrollTo(0, 0); refresh(); }
addEventListener('hashchange', route);
const go = (slug, side) => { choose(slug); if (side) order.side(side); if (location.hash && location.hash !== '#trade') location.hash = 'trade'; };

/* ---------- money switch ---------- */
$('#mPaper').onclick = () => setMode(false); $('#mReal').onclick = () => { setMode(true); if (chain() && !R.me) openConnect(); };
$('#who').onclick = () => R.me ? openAccount() : openConnect();
onChange(() => {
  const c = chain(), test = c && c.cluster !== 'mainnet'; if (R.on && !c) R.on = false;
  $('#mPaper').setAttribute('aria-pressed', !R.on); $('#mReal').setAttribute('aria-pressed', R.on); $('#mReal').textContent = test ? 'Test SOL' : 'Real SOL'; $('#mReal').disabled = !c; $('#mReal').title = c ? '' : 'Real trading isn’t open yet.'; $('#who').textContent = label(); $('#who').hidden = !c;
  const s = $('#strip'), t = !c ? '' : c.cluster === 'local' ? 'CRAZE’s own test chain, running toly’s real program. The SOL here is free and resets when we restart it.' : c.cluster === 'devnet' ? 'Solana’s test network. The SOL here is free and worth nothing.' : 'Real SOL. The engine is unaudited, so only trade what you can lose.'; s.hidden = !R.on || !t; s.textContent = t;
  const L = 1e9, a = R.acct; $('#balT').textContent = R.on ? 'Free to trade' : 'Paper balance';
  if (R.on) { $('#bal').textContent = a ? sol(Number(a.free) / L) : '–'; $('#worth').textContent = a ? sol(Number(a.equity) / L) : '–'; }
  else { $('#bal').textContent = sol(S.acct.sol); $('#worth').textContent = sol(Math.max(0, S.acct.pos.reduce((t, p) => { const m = S.data.metas.find(z => z.slug === p.slug); return t + p.coll + (m ? pnl(p, m.score) : 0); }, S.acct.sol))); }
});

/* ---------- trade ---------- */
const coinRow = c => { const n = out(`https://pump.fun/coin/${encodeURIComponent(c.mint)}`, '', { className: 'coin' }); n.append(el('b', {}, pic(c, 26), el('span')), el('span', { className: 'nm' }), el('span'), el('span'), el('span'), el('span')); return n; };
const age = t => t ? ago(t) : '–';
const coinFill = (n, c) => { const [a, b, v, cap, ch, born] = n.children; a.lastChild.textContent = c.symbol; b.textContent = c.name ?? ''; v.textContent = money(c.v24); cap.textContent = c.cap ? money(c.cap) : '–'; ch.textContent = c.change == null ? '–' : pcText(c.change); ch.className = c.change == null ? '' : dir(c.change); born.textContent = age(c.born); };
const HEAD = () => el('div', { className: 'coin hd mono' }, ...['Coin', '', '24h volume', 'Market cap', '24h', 'Age'].map(t => el('span', { textContent: t })));
const heads = new WeakSet(), coins = (box, list) => { if (!heads.has(box)) { box.replaceChildren(HEAD(), el('div')); heads.add(box); } keyed(box.lastChild, list, c => c.mint, coinRow, coinFill); };
const cell = small => el('div', {}, el('b'), el('small', { textContent: small }));
const closing = new Set();
onChange(m => {
  keyed($('#list'), live(), q => q.slug, q => { const b = el('button', { type: 'button', onclick: () => choose(q.slug) }, el('i', { textContent: tick(q) }), el('span', { className: 'n' }), el('em'), el('small')); $('.n', b).dataset.live = q.slug; return b; },
    (n, q) => { const c = change(q); n.setAttribute('aria-pressed', q.slug === m.slug); dots($('.n', n), shown(q).toFixed(1)); $('em', n).style.setProperty('--w', `${q.score}%`); $('small', n).textContent = pcText(c.pc); $('small', n).className = dir(c.pc); });
  stats($('#stats'), m); $('#hint').textContent = change(m).full ? 'A new score every 20 seconds, from real pump.fun volume.' : `Real scores, recorded since ${time(m.hist[0][0])}.`;
  $('#coinT').textContent = `Top ${tick(m)} coins`; coins($('#coins'), m.top);
  const list = R.on ? positions().map(p => ({ id: `r-${p.slug}`, p, side: p.side, name: p.name, sub: `${sol(p.size)} position`, entry: p.entry, now: p.price, gain: p.gain, liq: p.liquidation, ok: true })) : S.acct.pos.map(p => { const q = S.data.metas.find(z => z.slug === p.slug), g = q ? pnl(p, q.score) : 0; return { id: p.id, p, q, side: p.side, name: p.name, sub: `${p.lev}× on ${sol(p.coll)}`, entry: p.entry, now: q?.score, gain: g, pc: g / p.coll * 100, ok: q && !stale() }; });
  if (!list.length) { $('#pos').replaceChildren(el('p', { textContent: R.on ? (R.me ? 'No positions open.' : 'Connect a wallet or play as a guest to trade on-chain.') : 'No trades open. You have paper SOL to try it with.' })); return; }
  if ($('#pos>p')) $('#pos').replaceChildren();
  keyed($('#pos'), list, x => x.id, () => el('article', {}, cell(''), cell('Entry'), cell('Now'), cell(''), el('button', { type: 'button', className: 'pill', textContent: 'Close' })), (n, x) => {
    const [a, b, c, d, btn] = n.children; a.firstChild.textContent = `${x.side === 'long' ? 'Long' : 'Short'} ${x.name}`; a.firstChild.className = x.side === 'long' ? 'up' : 'down'; a.lastChild.textContent = x.sub; b.firstChild.textContent = x.entry ? x.entry.toFixed(2) : '–'; if (x.liq != null) b.lastChild.textContent = x.liq > 1 && x.liq < 100 ? `Entry · liq ${x.liq.toFixed(1)}` : 'Entry';
    c.firstChild.textContent = x.now ? x.now.toFixed(2) : '–'; d.firstChild.textContent = `${signed(x.gain, 3)} SOL`; d.firstChild.className = x.gain < 0 ? 'down' : 'up'; d.lastChild.textContent = x.pc == null ? 'Profit or loss' : `${signed(x.pc)}%`;
    btn.disabled = !x.ok || closing.has(x.id); btn.textContent = closing.has(x.id) ? 'Closing' : 'Close'; btn.onclick = async () => { if (!R.on) return closeTrade(x.id, x.q); closing.add(x.id); refresh(); await closeReal(x.p); closing.delete(x.id); refresh(); };
  });
});

/* ---------- pump.fun metas ---------- */
const openMetas = new Set();
onChange(m => {
  if ($('#v-pump').hidden) return;
  keyed($('#pm'), S.data.metas, q => q.slug, q => {
    const num = el('span', { className: 'dots' }); num.dataset.live = q.slug; const head = el('button', { type: 'button', className: 'mh2', onclick: () => { openMetas.has(q.slug) ? openMetas.delete(q.slug) : openMetas.add(q.slug); refresh(); } }, num, el('span', { className: 'ti' }, el('b', { textContent: q.name }), el('small', { textContent: q.about ?? '' })), el('span', { className: 'stk' }), ...['24h volume', 'Last hour', 'Coins'].map(t => cell(t)), el('span', { className: 'pc' }), el('i', { className: 'ch', ariaHidden: 'true', textContent: '+' }));
    return el('article', {}, head, el('div', { className: 'bs' }, el('button', { type: 'button', className: 'up', textContent: 'Long', onclick: () => go(q.slug, 'long') }), el('button', { type: 'button', className: 'down', textContent: 'Short', onclick: () => go(q.slug, 'short') })), el('div', { className: 'fold' }, el('div', { className: 'coins' })));
  }, (n, q) => { const c = change(q), on = openMetas.has(q.slug), k = $('.mh2', n).children; stack(k[2], q.top.slice(0, 5), 28); dots(k[0], shown(q).toFixed(1)); k[3].firstChild.textContent = money(q.v24); k[4].firstChild.textContent = money(q.v1); k[5].firstChild.textContent = q.coins; k[6].textContent = pcText(c.pc); k[6].className = `pc ${dir(c.pc)}`; n.classList.toggle('open', on); $('.mh2', n).setAttribute('aria-expanded', on); $('.fold', n).inert = !on; n.querySelectorAll('.bs button').forEach(b => b.disabled = !q.open); coins($('.coins', n), q.top); });
});

/* ---------- trends ---------- */
let T = null; trends(d => { T = d; drawTrends(); }); onChange(() => { if (!$('#v-trends').hidden) drawTrends(); });
function drawTrends() {
  if (!T || !S.data) return; const metas = S.data.metas, by = s => metas.find(m => m.slug === s), row = (...k) => el('div', { className: 'tw' }, ...k), chip = s => { const m = by(s); return m && m.open ? el('button', { type: 'button', className: 'tag', textContent: `Trade ${tick(m)}`, onclick: () => go(s) }) : ''; };
  $('#trU').textContent = `What people are searching for and reading about. ${T.updated ? `Updated ${ago(T.updated)} ago. ` : ''}None of this changes the score.`;
  const b = Object.entries(T.metas).filter(([s]) => by(s)).sort((x, y) => y[1].stories - x[1].stories), most = Math.max(1, ...b.map(x => x[1].stories));
  $('#buzz').replaceChildren(...b.map(([s, v]) => { const n = row(el('div', { className: 'g' }, el('b', { textContent: by(s).name }), chip(s), el('span', { className: 'r mono', textContent: `${v.stories}${v.stories >= 100 ? '+' : ''} ${v.stories === 1 ? 'story' : 'stories'}` })), el('i', { className: 'bw' }), v.top[0] ? out(v.top[0].url, v.top[0].title) : ''); $('.bw', n).style.setProperty('--w', `${v.stories / most * 100}%`); return n; }));
  $('#srch').replaceChildren(...T.searches.slice(0, 15).map(t => row(el('div', { className: 'g' }, el('b', { textContent: t.name }), ...t.metas.map(chip), ...(t.coin ? [out(`https://pump.fun/coin/${encodeURIComponent(t.coin.mint)}`, `$${t.coin.symbol} · ${money(t.coin.v24)}`, { className: 'tag hot' })] : []), el('span', { className: 'r mono', textContent: t.searches >= 1000 ? `${t.searches / 1000}K+` : `${t.searches}+` })), t.headline ? out(t.url, t.headline) : '')));
  $('#news').replaceChildren(...T.news.slice(0, 15).map(n => row(out(n.url, n.title), el('small', { className: 'mono', textContent: `${n.source}${n.at ? ` · ${ago(n.at)} ago` : ''}` }))));
}
failed(() => { $('#hint').textContent = 'Can’t reach the score feed. Trying again.'; });
await start(new URLSearchParams(location.search).get('m')); route();
if (chain()) { if (wanted()) setMode(true); begin(); }
