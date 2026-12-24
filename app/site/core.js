// Shared by the home page and the trading app: live data, paper account, chart and order ticket.
import { T, open, close, pnl, liqScore, settle } from '/trade.js';
export { T, pnl };
export const API = document.querySelector('meta[name="craze-api"]')?.content ?? ''; // empty when the backend serves the site itself
export const $ = (s, r = document) => r.querySelector(s);
export const el = (t, p = {}, ...k) => { const n = Object.assign(document.createElement(t), p); n.append(...k); return n; };
// Doto's full stop is a small cross, so scores use a square drawn in CSS instead.
// Only the characters that changed are replaced, and those roll in the direction the number moved.
export const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const dots = (n, t) => {
  t = String(t); const old = n.dataset.t; if (old === t) return n; n.dataset.t = t; n.setAttribute('role', 'img'); n.setAttribute('aria-label', t);
  const make = ch => ch === '.' ? el('i', { className: 'pt' }) : el('span', { className: 'dg', textContent: ch });
  if (old?.length !== t.length || n.childNodes.length !== t.length) { n.replaceChildren(...[...t].map(make)); return n; }
  const way = parseFloat(t) >= parseFloat(old) ? 'ru' : 'rd';
  [...t].forEach((ch, i) => { if (ch !== old[i]) { const k = make(ch); if (!still && ch !== '.') k.classList.add(way); n.childNodes[i].replaceWith(k); } }); return n;
};
export const money = v => v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v)}`;
export const time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const sol = (v, d = 3) => `${(+v.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d })} SOL`;
export const signed = (v, d = 1) => { const a = Math.abs(v).toFixed(d); return +a === 0 ? a : (v < 0 ? '−' : '+') + a; };
const SHORT = { trending: 'TRENDING', 'new-runners': 'RUNNERS', 'internet-animals': 'ANIMALS', 'elon-musk': 'ELON', 'knockoff-legends': 'KNOCKOFFS', 'meme-hall-of-fame': 'CLASSICS' };
export const tick = m => SHORT[m.slug] || m.name.toUpperCase().replace(/\s+/g, '');
const KIND = { trending: 'Pump.fun', 'new-runners': 'Pump.fun', cat: 'Animals', dog: 'Animals', 'internet-animals': 'Animals', character: 'Animals', ai: 'Tech', x402: 'Tech', nft: 'Tech', tiktok: 'Internet', slang: 'Internet', brainrot: 'Internet', 'knockoff-legends': 'Internet', 'meme-hall-of-fame': 'Internet', chinese: 'Internet', degen: 'Money', stonks: 'Money', trump: 'People', 'elon-musk': 'People', celebrity: 'People' };
export const kind = m => KIND[m.slug] || 'Other';
const DAY = 864e5;
// Change over 24h, or since we started recording if that is more recent. The label always says which.
export const change = m => { const a = m.hist[0]; return { pc: a[1] ? (m.score - a[1]) / a[1] * 100 : 0, full: Date.now() - a[0] > DAY * .97, from: a[0] }; };
export const since = m => { const c = change(m); return c.full ? '24h' : `since ${time(c.from)}`; };
export const pcText = v => `${v < -.05 ? '▼' : '▲'} ${Math.abs(v).toFixed(1)}%`, dir = v => v < -.05 ? 'down' : 'up';

export const S = { data: null, slug: null, got: 0, trends: null, acct: { sol: T.start, pos: [] } };
const readAcct = () => { try { const a = JSON.parse(localStorage.craze); if (Number.isFinite(a.sol) && Array.isArray(a.pos)) S.acct = a; } catch {} };
readAcct();
const save = () => { try { localStorage.craze = JSON.stringify(S.acct); } catch {} };
export const live = () => S.data.metas.filter(m => m.open), cur = () => S.data?.metas.find(m => m.slug === S.slug);
export const stale = () => !S.data || Date.now() - S.got > 3e5 || S.data.now - S.data.updated > 3e5;
const subs = []; export const onChange = f => subs.push(f);
export const refresh = () => { if (cur()) subs.forEach(f => f(cur())); };
export const choose = s => { S.slug = s; refresh(); };
export const step = d => { const l = live(), i = l.findIndex(m => m.slug === S.slug); choose(l[(i + d + l.length) % l.length].slug); };
let onFail = () => {}; export const failed = f => onFail = f;
let say = () => {}; export const tell = t => say(t);
const check = () => { readAcct(); const gone = settle(S.acct, S.data.metas); if (gone.length) save(); refresh(); if (gone.length) say(`Liquidated: ${gone.map(p => `${p.side} ${p.name}`).join(', ')}.`); };
async function load(first) {
  const r = await fetch(`${API}/api/metas`, { cache: 'no-store' }); if (!r.ok) throw new Error('scores'); const d = await r.json(); if (!d.metas.some(m => m.open)) throw new Error('scores');
  S.data = d; S.got = Date.now(); if (!cur()) S.slug = live().find(m => m.slug === first)?.slug || live()[0].slug; check();
}
// The server pushes every new reading. A full reload now and then keeps the charts exact.
function patch(d) {
  if (!S.data) return; if (d.metas.some(m => !S.data.metas.some(x => x.slug === m.slug))) return void load().catch(() => {});
  for (const m of d.metas) { const x = S.data.metas.find(q => q.slug === m.slug), L = x.hist.at(-1); Object.assign(x, m); if (m.at > L[0]) { const p = [m.at, m.score, m.base, m.heat], B = x.hist.at(-2); if (B && L[0] - B[0] < 54e3) x.hist[x.hist.length - 1] = p; else x.hist.push(p); } }
  Object.assign(S.data, { now: d.now, updated: d.updated, chain: d.chain }); S.got = Date.now(); S.data.metas.sort((a, b) => b.score - a.score); check();
}
export async function start(first) {
  try { await load(first); } catch { onFail(); return void setTimeout(start, 4e3, first); }
  const es = new EventSource(`${API}/api/stream`); es.onmessage = e => { try { patch(JSON.parse(e.data)); } catch (x) { console.error(x); } }; es.onerror = () => { if (stale()) say('Lost the score feed. Trying again.'); };
  setInterval(() => load().catch(() => {}), 3e5);
}
export async function trends(f) { try { const r = await fetch(`${API}/api/trends`, { cache: 'no-store' }); if (r.ok) { S.trends = await r.json(); f(S.trends); } } catch {} setTimeout(trends, S.trends?.updated ? 3e5 : 8e3, f); }
export const ago = t => { const m = Math.max(1, Math.round((Date.now() - t) / 6e4)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
/** A coin's own picture, or its first letter when there is none. */
export const picUrl = (c, px) => { const s = [64, 128, 160, 256].find(n => n >= px) ?? 256; return `${c.img}?width=${s}&height=${s}&quality=80&format=auto`; }; // the only sizes the host serves
export const pic = (c, size = 28) => { const letter = () => el('span', { className: 'pic', textContent: [...(c.symbol || '?')][0], ariaHidden: 'true' }), n = c.img ? el('img', { className: 'pic', alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', width: size, height: size, src: picUrl(c, size * 2) }) : letter(); if (c.img) n.onerror = () => { const l = letter(); l.style.cssText = n.style.cssText; n.replaceWith(l); }; n.style.setProperty('--sz', `${size}px`); return n; };
export const stack = (box, coins, size = 24) => { const k = coins.map(c => c.mint).join(); if (box.dataset.c === k) return; box.dataset.c = k; box.replaceChildren(...coins.map(c => pic(c, size))); };
export const coinUrl = c => `https://pump.fun/coin/${encodeURIComponent(c.mint)}`;
export const out = (href, text, p = {}) => el(href ? 'a' : 'span', { textContent: text, ...(href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {}), ...p });

// Readings arrive every 20 seconds. Between two real readings the shown number travels steadily from one to the other.
const glide = new Map();
export const shown = m => { const now = performance.now(), g = glide.get(m.slug); if (still) return m.score; if (!g) { glide.set(m.slug, { a: m.score, b: m.score, t: now }); return m.score; }
  const v = g.a + (g.b - g.a) * Math.min(1, (now - g.t) / 2e4); if (g.b !== m.score) glide.set(m.slug, { a: v, b: m.score, t: now }); return v; };
export const frame = f => { let on = true, prev = 0; const run = t => { if (!document.hidden) f(t, Math.min(.05, (t - prev) / 1000 || 0)); prev = t; if (on) requestAnimationFrame(run); }; if (still) { f(0, 0); onChange(() => f(0, 0)); } else requestAnimationFrame(run); return () => { on = false; }; };

const line = (h, k, X, Y) => h.map(p => `${X(p[0]).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(' ');
export function spark(svg, h, color, k = 1, w = 2) { // small line with no axes
  h = h.filter(p => p[k] != null); const W = svg.clientWidth || 344, H = svg.clientHeight || 60; if (!h.length) return;
  if (h.length === 1) h = [[h[0][0] - 1, ...h[0].slice(1)], h[0]];
  const v = h.map(p => p[k]), mid = (Math.max(...v) + Math.min(...v)) / 2, half = Math.max(.6, (Math.max(...v) - Math.min(...v)) / 2), a = h[0][0], b = h.at(-1)[0];
  svg.innerHTML = `<polyline points="${line(h, k, t => (t - a) / (b - a) * W, y => H / 2 - (y - mid) / half * H * .44)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round"/>`;
}
export const view = { hours: 24 };
export function chart(svg, m) {
  const cs = getComputedStyle(svg), W = svg.clientWidth - parseFloat(cs.paddingLeft) * 2, H = svg.clientHeight, R = 58; if (W < 50) return;
  let h = m.hist.filter(p => Date.now() - p[0] < view.hours * 36e5); if (!h.length) h = m.hist.slice(-1);
  const v = h.map(p => p[1]), max = Math.max(...v), min = Math.min(...v), mid = (max + min) / 2, half = Math.max(1.5, (max - min) * .7), lo = Math.max(0, mid - half), hi = Math.min(100, mid + half);
  const t0 = h[0][0], t1 = Math.max(h.at(-1)[0], t0 + 3e5), L = h.at(-1), X = t => (t - t0) / (t1 - t0) * (W - R), Y = y => 16 + (hi - y) / (hi - lo) * (H - 50), c = dir(change(m).pc) === 'up' ? '#ff6b2c' : '#96c0ff', y = Y(L[1]);
  const grid = [.12, .37, .62, .87].map(k => { const g = lo + (hi - lo) * k; return `<line x1="0" x2="${W - R}" y1="${Y(g)}" y2="${Y(g)}" stroke="#23232c" stroke-dasharray="3 3"/>` + (Math.abs(Y(g) - y) > 20 ? `<text x="${W - R + 14}" y="${Y(g) + 4}">${g.toFixed(1)}</text>` : ''); }).join('');
  const mine = (S.lines ? S.lines(m) : S.acct.pos.filter(p => p.slug === m.slug)).filter(p => p.entry > lo && p.entry < hi).map(p => `<line x1="0" x2="${W - R}" y1="${Y(p.entry)}" y2="${Y(p.entry)}" stroke="#f4f3ef" stroke-opacity=".55" stroke-dasharray="7 5"/><text x="4" y="${Y(p.entry) - 6}">${p.side === 'long' ? 'long' : 'short'} from ${p.entry.toFixed(1)}</text>`).join('');
  let hover = ''; if (view.x != null && view.x >= 0 && view.x <= W - R) { const t = t0 + view.x / (W - R) * (t1 - t0), p = h.reduce((q, r) => Math.abs(r[0] - t) < Math.abs(q[0] - t) ? r : q), x = X(p[0]), left = x > W - R - 130; hover = `<line x1="${x}" x2="${x}" y1="10" y2="${H - 28}" stroke="#4a4a58"/><circle cx="${x}" cy="${Y(p[1])}" r="4" fill="#f4f3ef"/><text x="${x + (left ? -10 : 10)}" y="22" text-anchor="${left ? 'end' : 'start'}" style="fill:#f4f3ef">${p[1].toFixed(1)} · ${time(p[0])}</text>`; }
  const ticks = [0, .5, 1].map((k, i) => `<text x="${(W - R) * k}" y="${H - 8}" text-anchor="${['start', 'middle', 'end'][i]}">${time(t0 + (t1 - t0) * k)}</text>`).join('');
  svg.innerHTML = `<defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="${c}" stop-opacity=".2"/><stop offset="1" stop-color="${c}" stop-opacity=".04"/></linearGradient></defs>${grid}<polygon points="0,${H - 28} ${line(h, 1, X, Y)} ${X(L[0])},${H - 28}" fill="url(#fill)"/>${mine}<line x1="0" x2="${W - R}" y1="${y}" y2="${y}" stroke="${c}" stroke-opacity=".6" stroke-dasharray="3 3"/><polyline points="${line(h, 1, X, Y)}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><circle cx="${X(L[0])}" cy="${y}" r="5" fill="${c}"/><rect x="${W - R + 8}" y="${y - 11}" width="42" height="22" rx="5" fill="${c}"/><text x="${W - R + 29}" y="${y + 4}" text-anchor="middle" style="fill:#07070a;font-weight:600">${L[1].toFixed(1)}</text>${ticks}${hover}`;
}
/** Keeps one chart alive: the tip travels with the score and the pointer reads off any moment. */
export function liveChart(svg) {
  let last = 0; const draw = () => { const m = cur(); if (m && svg.clientWidth) chart(svg, still ? m : { ...m, hist: [...m.hist, [Date.now(), shown(m)]] }); };
  svg.addEventListener('pointermove', e => { view.x = e.clientX - svg.getBoundingClientRect().left - parseFloat(getComputedStyle(svg).paddingLeft); draw(); }); svg.addEventListener('pointerleave', () => { view.x = null; draw(); });
  new ResizeObserver(draw).observe(svg); onChange(draw); frame(t => { if (t - last > 120) { last = t; const b = svg.getBoundingClientRect(); if (b.bottom > 0 && b.top < innerHeight) draw(); } });
}
/** Redraws a list without throwing its rows away, so rows slide to their new place instead of blinking. */
export function keyed(box, items, key, make, update) {
  const had = new Map([...box.children].map(n => [n.dataset.k, n])), rows = items.map(x => { const k = String(key(x)); let n = had.get(k); if (!n) { n = make(x); n.dataset.k = k; } update(n, x); return n; });
  const same = rows.length === box.children.length && rows.every((n, i) => n === box.children[i]); if (same) return;
  const from = new Map([...box.children].map(n => [n, n.getBoundingClientRect()])); box.replaceChildren(...rows); if (still || !from.size) return;
  for (const n of rows) { const a = from.get(n), b = n.getBoundingClientRect(), o = { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' }; if (!a) n.animate([{ opacity: 0, transform: 'translateY(10px)' }, {}], o); else if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 1) n.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px)` }, {}], o); }
}
export function stats(root, m) {
  const c = change(m), h = m.hist.map(p => p[1]), d = $('dl', root), row = (a, b, k = '') => el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b, className: k }));
  $('.mono', root).textContent = `${tick(m)}-PERP · ${kind(m)}`; $('.dots', root).dataset.live = m.slug; dots($('.dots', root), shown(m).toFixed(1));
  d.replaceChildren(row(since(m), pcText(c.pc), dir(c.pc)), row('Range', `${Math.min(...h).toFixed(1)} – ${Math.max(...h).toFixed(1)}`), row('Volume / 24h', money(m.v24)));
}
export const statsHTML = `<div><span class="mono"></span><div class="big"><span class="dots">–</span><small>/100</small></div></div><dl></dl><div class="rng" role="group" aria-label="Chart range"><button type="button" data-h="1" aria-pressed="false">1H</button><button type="button" data-h="6" aria-pressed="false">6H</button><button type="button" data-h="24" aria-pressed="true">1D</button></div>`;
export const wireRange = root => root.addEventListener('click', e => { const h = e.target.dataset?.h; if (!h) return; view.hours = +h; root.querySelectorAll('[data-h]').forEach(b => b.setAttribute('aria-pressed', b === e.target)); refresh(); });
const UP = '<svg viewBox="0 0 15 12" fill="none" stroke="currentColor" stroke-width="1.700" aria-hidden="true"><path d="M1 11l4-5 3 2 6-7M10 1h4v4"/></svg>', DOWN = '<svg viewBox="0 0 15 12" fill="none" stroke="currentColor" stroke-width="1.700" aria-hidden="true"><path d="M1 1l4 5 3-2 6 7M10 11h4V7"/></svg>';
document.querySelectorAll('.side.long[data-side]').forEach(b => b.insertAdjacentHTML('beforeend', UP)); document.querySelectorAll('.side.short[data-side]').forEach(b => b.insertAdjacentHTML('beforeend', DOWN));

/** `real` is the on-chain account. Without it, or while it is switched off, everything here is paper. */
export function ticket(form, { link, real } = {}) {
  form.noValidate = true; form.className = 'tick';
  form.innerHTML = `<div class="seg" role="radiogroup" aria-label="Side"><label><input type="radio" name="side" value="long" checked><span>Long ${UP}</span></label><label><input type="radio" name="side" value="short"><span>Short ${DOWN}</span></label></div>
<label class="mono" for="amt">Size</label><div class="amt"><input id="amt" inputmode="decimal" autocomplete="off" value="0.5"><span class="mono unit"></span></div><div class="chips"><button type="button" data-a="0.1">0.1</button><button type="button" data-a="0.5">0.5</button><button type="button" data-a="1">1</button><button type="button" data-a="5">5</button></div>
<div class="lev"><label class="mono" for="lev">Leverage</label><output class="dots" for="lev"></output></div><input id="lev" type="range" min="1" max="20" value="10"><div class="scale" aria-hidden="true"></div>
<dl><div><dt>Entry score</dt><dd></dd></div><div><dt>Position</dt><dd></dd></div><div><dt>Liquidation</dt><dd></dd></div><div><dt>Fee to open</dt><dd></dd></div><div><dt>Free to trade</dt><dd></dd></div></dl><button class="side go" type="submit"></button><p class="msg" role="status"></p>`;
  const on = () => !!real?.on(), read = () => ({ side: form.elements.side.value, coll: parseFloat(form.elements.amt.value.replace(',', '.')), lev: +form.elements.lev.value }), msg = $('.msg', form), go = $('.go', form); let busy = false;
  say = t => { msg.textContent = t; };
  const draw = m => {
    const top = on() ? real.maxLev : T.maxLev; if (+form.elements.lev.max !== top || !$('.scale', form).children.length) { form.elements.lev.max = top; $('.scale', form).replaceChildren(...[1, ...[1, 2, 3, 4].map(k => Math.round(top * k / 4))].map(n => el('span', { textContent: `${n}×` }))); }
    const { side, coll, lev } = read(), ok = coll > 0, l = on() ? real.liq(m, side, coll, lev) : liqScore(side, m.score, lev), dd = form.querySelectorAll('dd'), unit = on() ? real.unit() : 'Paper SOL'; $('.unit', form).textContent = unit;
    [shown(m).toFixed(1), ok ? sol(coll * lev) : '–', l == null ? '–' : l > 100 ? 'None, over 100' : l <= 0 ? 'None' : l.toFixed(1), ok ? sol(coll * lev * T.fee, 4) : '–', on() ? (real.free() == null ? '–' : sol(real.free())) : sol(S.acct.sol)].forEach((t, i) => dd[i].textContent = t); dd[2].className = side === 'long' ? 'up' : 'down';
    $('output', form).textContent = `${lev}×`; form.elements.lev.style.setProperty('--p', `${(lev - 1) / (top - 1) * 100}%`); form.elements.lev.style.setProperty('--c', side === 'long' ? 'var(--hot)' : 'var(--cool)');
    const ask = on() ? real.needs(m) : null; // something to do before trading, such as connecting
    go.className = ask ? 'side go plain' : `side go ${side}`; go.textContent = busy ? 'Confirm in your wallet' : ask ? ask.label : `${side === 'long' ? 'Long' : 'Short'} ${tick(m)} · ${lev}×`; go.disabled = busy || (ask ? !ask.run : !m.open || stale()); go.classList.toggle('busy', busy); if (!ask && !m.open) say('This meta is closed to new trades right now.');
  };
  onChange(draw); form.oninput = () => { say(''); cur() && draw(cur()); };
  form.addEventListener('click', e => { const a = e.target.dataset?.a; if (a) { form.elements.amt.value = a; cur() && draw(cur()); } });
  form.onsubmit = async e => {
    e.preventDefault(); const m = cur(); if (!m || busy) return; const t = read();
    if (on()) {
      const ask = real.needs(m); if (ask) return ask.run?.(); if (!m.open || stale()) return say('The score feed is out of date. Try again in a minute.');
      busy = true; say(''); draw(m); try { say(await real.open(m, t)); } catch (x) { say(x.message); } busy = false; return refresh();
    }
    readAcct(); const err = m.open && !stale() ? open(S.acct, { slug: m.slug, name: tick(m), entry: m.score, ...t }) : 'The score feed is out of date. Try again in a minute.';
    if (!err) save(); refresh(); say(err || `You’re ${t.side} ${tick(m)} from ${m.score.toFixed(1)}. `); if (!err && link) msg.append(el('a', { href: '/trade', textContent: 'See your trades' }));
  };
  return { side: s => { form.elements.side.value = s; cur() && draw(cur()); } };
}
export function closeTrade(id, m) { readAcct(); const p = S.acct.pos.find(x => x.id === id), r = close(S.acct, id, m.score); save(); refresh(); if (p) say(`Closed ${p.name}: ${signed(r, 3)} SOL after the fee.`); }

/** Keeps every number marked data-live moving with its meta. */
let lastLive = 0; frame(t => { if (t - lastLive < 90 || !S.data) return; lastLive = t; for (const n of document.querySelectorAll('[data-live]')) { const m = S.data.metas.find(x => x.slug === n.dataset.live); if (m) dots(n, shown(m).toFixed(+n.dataset.dp || 1)); } });
