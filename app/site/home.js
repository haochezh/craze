import { reveal, marquee, smooth } from '/motion.js';
import { ripples, percolator } from '/visuals.js';
import { still, shown, frame, trends, ago, out, pic, stack, $, el, dots, S, live, cur, choose, step, start, failed, onChange, refresh, liveChart, spark, stats, statsHTML, wireRange, ticket, tick, kind, change, since, hint, pcText, dir, money } from '/core.js';

/* ---------- dial ---------- */
const C = [500, 574], R = 405, SPAN = 51.6, ang = s => (s / 100 * 2 - 1) * SPAN, at = (r, a) => [C[0] + r * Math.sin(a * Math.PI / 180), C[1] - r * Math.cos(a * Math.PI / 180)];
const arc = (r, a, b) => { const p = at(r, a), q = at(r, b); return `M${p[0]} ${p[1]}A${r} ${r} 0 0 1 ${q[0]} ${q[1]}`; };
{
  let t = '';
  for (let s = 0; s <= 100; s += 2) { const big = s % 10 === 0, hot = s >= 80, a = ang(s), p = at(R - 6, a), q = at(R - (big ? 28 : 14), a); t += `<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${hot ? '#ff6b2c' : big ? '#c9c9d0' : '#3b3b46'}" stroke-opacity="${hot && !big ? .5 : 1}" stroke-width="${big ? 2 : 1.2}"/>`; if (s % 20 === 0 || s === 90 || s === 50) { const n = at(R - 48, a); t += `<text class="num" x="${n[0]}" y="${n[1] + 5}" text-anchor="middle" font-size="13" fill="${hot ? '#ff6b2c' : '#8a8a96'}">${s}</text>`; } }
  const rings = [315, 287, 259, 231].map(r => `<path d="${arc(r, -50, 50)}" fill="none" stroke="#17171e"/>`).join('');
  $('#dial').innerHTML = `<defs><radialGradient id="glow"><stop stop-color="#ff6b2c" stop-opacity=".5"/><stop offset=".6" stop-color="#ff6b2c" stop-opacity=".16"/><stop offset="1" stop-color="#ff6b2c" stop-opacity="0"/></radialGradient><linearGradient id="box" x2="0" y2="1"><stop stop-color="#1b1b23"/><stop offset="1" stop-color="#0a0a0e"/></linearGradient><linearGradient id="sheen" x1="0" y1="1" x2="1" y2="0"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".55" stop-color="#fff" stop-opacity=".07"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="soft" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="9"/></filter><clipPath id="cut"><rect width="1000" height="558"/></clipPath></defs>
${rings}<path d="M150 558L190 500Q430 460 640 372L735 420Q520 500 330 558Z" fill="url(#sheen)" filter="url(#soft)"/>
<path d="${arc(R, -SPAN, SPAN)}" fill="none" stroke="#2a2a33" stroke-width="2"/><path id="lit" d="${arc(R, -SPAN, SPAN)}" fill="none" stroke="#f4f3ef" stroke-width="3" pathLength="100" stroke-dasharray="0 200"/><path d="${arc(R + 9, ang(80), SPAN)}" fill="none" stroke="#ff6b2c" stroke-width="3"/>
${t}<text x="500" y="397" text-anchor="middle" style="font:500 27px var(--s);letter-spacing:-.04em" fill="#6a6a76">craze</text><circle id="led" cx="842" cy="353" r="5" fill="#3a2015"/><text x="853" y="357" font-size="10" letter-spacing="1.500" fill="#8a8a96">PEAK</text>
<g id="labs"></g><g clip-path="url(#cut)"><g id="ndl"><circle cx="500" cy="${C[1] - R + 4}" r="96" fill="url(#glow)"/><line x1="500" y1="${C[1]}" x2="500" y2="${C[1] - R - 16}" stroke="#000" stroke-opacity=".5" stroke-width="5" transform="translate(7 3)"/><line x1="500" y1="${C[1]}" x2="500" y2="${C[1] - R - 16}" stroke="#ff6b2c" stroke-width="2.500"/></g></g>
<path d="M318 558V533Q318 517 334 517H666Q682 517 682 533V558" fill="url(#box)" stroke="#2a2a34"/><g fill="none" stroke="#43434e"><circle cx="341" cy="539" r="3.500"/><circle cx="659" cy="539" r="3.500"/><path d="M338.500 541.500l5-5M656.500 541.500l5-5"/></g><text id="plate" x="500" y="542" text-anchor="middle" font-size="10" letter-spacing="2" fill="#8a8a96"></text>`;
}
let at0 = 0, vel = 0, goal = 0, seen = true, labs = [], reading = 0, wrote = 0;
const needle = v => { $('#ndl').setAttribute('transform', `rotate(${ang(Math.max(-1, Math.min(101, v)))} ${C[0]} ${C[1]})`); $('#lit').setAttribute('stroke-dasharray', `${Math.max(0, v)} 200`); $('#led').setAttribute('fill', v >= 80 ? '#ff6b2c' : '#3a2015'); };
new IntersectionObserver(([e]) => { seen = e.isIntersecting; }).observe($('#dial'));
// Like a real meter, the needle shivers around the score, more for busier metas. The needle, the big number and the names
// on the dial all show that same reading. Orders and charts use the exact score.
const shiver = (t, k, m) => still ? 0 : (Math.sin(t / 430 + k * 2.1) * .5 + Math.sin(t / 173 + k) * .22 + Math.sin(t / 1730 + k * 5) * .6) * (.4 + Math.max(0, (m.heat ?? 0) + 15) / 30 * .8);
function drawLabels(t) {
  const write = still || t - wrote > 110; if (write) wrote = t;
  const l = labs.map((o, k) => { const r = shown(o.x) + shiver(t, k, o.x); return { o, r, a: ang(r) }; }).sort((p, q) => p.o.x.score - q.o.x.score || (p.o.x.slug < q.o.x.slug ? -1 : 1)); l.forEach(p => p.b = p.a); // by real score: the shiver would keep swapping two equal ones, and their names would meet
  for (let k = 0; k < 40; k++) for (let i = 1; i < l.length; i++) { const need = 3 - (l[i].b - l[i - 1].b); if (need > .01) { l[i].b += need / 2; l[i - 1].b -= need / 2; } } // spread crowded names, dots stay exact
  for (const { o, r, a, b } of l) { o.b = o.b == null || still ? b : o.b + (b - o.b) * .18; const d = at(R + 13, a), e = at(R + 34, o.b), p = at(R + 41, o.b), v = (o.x.slug === S.slug && Math.abs(r - reading) < .3 ? reading : r).toFixed(1);
    o.dot.setAttribute('cx', d[0]); o.dot.setAttribute('cy', d[1]); o.ln.setAttribute('x1', d[0]); o.ln.setAttribute('y1', d[1]); o.ln.setAttribute('x2', e[0]); o.ln.setAttribute('y2', e[1]); o.tx.setAttribute('transform', `translate(${p[0]} ${p[1]}) rotate(${o.b - 90})`);
    if (write && o.v !== v) { o.v = v; o.tx.textContent = `${tick(o.x)} ${v}`; } }
  if (write) dots($('#nowScore'), reading.toFixed(1));
}
function labels(m) {
  const l = live(), same = l.length === labs.length && l.every(x => labs.some(o => o.x.slug === x.slug));
  if (!same) { $('#labs').innerHTML = l.map(() => '<g class="lab" role="button" tabindex="0"><circle r="3"/><line/><text y="4" font-size="12.500"></text></g>').join(''); labs = l.map((x, i) => { const g = $('#labs').children[i]; g.dataset.s = x.slug; return { x, g, dot: $('circle', g), ln: $('line', g), tx: $('text', g) }; }); }
  for (const o of labs) { o.x = l.find(x => x.slug === o.g.dataset.s); const on = o.x.slug === m.slug; o.g.classList.toggle('on', on); o.g.setAttribute('aria-label', `${o.x.name}, ${o.x.score.toFixed(1)}`); o.dot.setAttribute('fill', dir(change(o.x).pc) === 'up' ? '#ff6b2c' : '#96c0ff'); o.ln.setAttribute('stroke', on ? '#ff6b2c' : '#3b3b46'); o.tx.setAttribute('fill', on ? '#ff6b2c' : '#8a8a96'); o.tx.setAttribute('font-weight', on ? 600 : 400); }
}
frame((t, dt) => {
  if (!seen || !cur()) return; const m = cur(); goal = shown(m);
  if (still) { reading = goal; needle(goal); drawLabels(0); return; }
  vel += ((goal - at0) * 38 - vel * 7) * dt; at0 += vel * dt; reading = Math.max(0, Math.min(100, at0 + shiver(t, labs.findIndex(o => o.x.slug === m.slug), m))); needle(reading); drawLabels(t);
});
const pickLab = e => { const g = e.target.closest?.('.lab'); if (g) choose(g.dataset.s); };
$('#labs').onclick = pickLab; $('#labs').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const s = e.target.dataset.s; pickLab(e); $(`#labs [data-s="${s}"]`)?.focus(); } };
$('#prev').onclick = () => S.data && step(-1); $('#next').onclick = () => S.data && step(1);
onChange(m => { labels(m); $('#plate').textContent = tick(m); $('#nowTag').textContent = `${tick(m)}-PERP · ${kind(m)}`; const c = change(m), b = $('#nowPc'); $('#nowName').textContent = kind(m) === 'Pump.fun' ? m.about : `${m.name} coins on pump.fun`; b.textContent = `${pcText(c.pc)} · ${since(m)}`; b.className = dir(c.pc); });
failed(() => { $('#nowName').textContent = 'Can’t reach the score feed. Trying again.'; });

/* ---------- terminal ---------- */
$('#stats').innerHTML = statsHTML; wireRange($('#stats')); const order = ticket($('#ticket'), { next: (m, t) => { location.href = `/trade?${new URLSearchParams({ m: m.slug, side: t.side, size: t.coll, lev: t.lev })}`; } });
document.querySelectorAll('.now [data-side]').forEach(b => b.onclick = () => { order.side(b.dataset.side); smooth.to('#terminal .term'); });
const press = (n, on) => (n.setAttribute('aria-pressed', on), n);
onChange(m => {
  const box = $('#tabs'), x = box.scrollLeft; box.replaceChildren(...live().map(q => press(el('button', { type: 'button', textContent: tick(q), onclick: () => choose(q.slug) }), q.slug === m.slug))); box.scrollLeft = x;
  stats($('#stats'), m); $('#hint').textContent = hint(m);
});
liveChart($('#chart'));
onChange(m => { const box = $('#tcoins'), k = m.top.map(c => c.mint + c.change).join(); if (box.dataset.k === k) return; box.dataset.k = k; box.replaceChildren(...m.top.slice(0, 6).map(c => { const a = el('span', { className: 'tc' }); a.append(pic(c, 22), c.symbol, el('b', { className: dir(c.change ?? 0), textContent: c.change == null ? '' : pcText(c.change) })); return a; })); });

/* ---------- score layers ---------- */
onChange(m => {
  const share = m.share ?? 0, set = (k, v, w) => { dots($(`#sig${k} .dots`), v); $(`#sig${k} .bar i`).style.width = `${w}%`; $(`#lay${k} span:last-child`).textContent = v; };
  set(1, m.base.toFixed(1), m.base / .85); set(2, `${m.heat < 0 ? '−' : '+'}${Math.abs(m.heat).toFixed(1)}`, (m.heat + 15) / 30 * 100); set(3, `${Math.round(share)}%`, share);
  $('#lay0 span:last-child').textContent = m.score.toFixed(1); $('#lay0 span').textContent = `${tick(m)} · craze score`;
  $('#sig1 p').textContent = `${money(m.v24)} traded in ${m.name} coins over 24 hours. Ten times more adds 18 points.`;
  $('#sig2 p').textContent = `${money(m.v1)} in the last hour, against this meta’s own hourly average. Worth up to 15 points either way.`;
  $('#sig3 p').textContent = `The biggest coin’s share of the meta. Anything past 40% doesn’t count.`;
  spark($('#lay0 svg'), m.hist, '#ff6b2c', 1, 3); spark($('#lay1 svg'), m.hist, '#f4f3ef', 2); spark($('#lay2 svg'), m.hist, '#f4f3ef', 3);
  const W = 400, n = Math.max(1, m.top.length), top = Math.max(1, ...m.top.map(c => c.v24)); $('#lay3 svg').innerHTML = m.top.map((c, i) => `<rect x="${i * W / n}" y="${180 - c.v24 / top * 170}" width="${W / n - 10}" height="${Math.max(1, c.v24 / top * 170)}" rx="3" fill="${i ? '#4a4a57' : '#f4f3ef'}"/>`).join('');
});
[1, 2, 3].forEach(k => { const s = $(`#sig${k}`); s.onpointerenter = () => $(`#lay${k}`).classList.add('lit'); s.onpointerleave = () => $(`#lay${k}`).classList.remove('lit'); });

/* ---------- markets ---------- */
let filter = 'All';
onChange(m => {
  const kinds = ['All', ...new Set(live().map(kind))]; if (!kinds.includes(filter)) filter = 'All';
  $('#fil').replaceChildren(...kinds.map(k => press(el('button', { type: 'button', className: 'pill', textContent: k, onclick: () => { filter = k; refresh(); } }), k === filter)));
  const go = (s, side) => () => { choose(s); order.side(side); smooth.to('#terminal .term'); };
  const list = live().filter(x => filter === 'All' || kind(x) === filter), had = new Map([...$('#cards').children].map(n => [n.dataset.s, n]));
  const cards = list.map(x => { const c = change(x); let n = had.get(x.slug);
    if (!n) { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('aria-hidden', 'true');
      n = el('article', { className: 'card' }, el('div', {}, el('h3', {}, el('button', { type: 'button', textContent: tick(x), onclick: () => choose(x.slug) })), el('span', { className: 'pc' })), el('div', { className: 'mt' }, el('span', { className: 'mono' }), el('span', { className: 'stk' })), svg,
        el('div', {}, el('div', { className: 'big' }, el('span', { className: 'dots' }), el('small', { textContent: '/100' })), el('div', { className: 'bs' }, el('button', { type: 'button', className: 'up', textContent: 'Long', onclick: go(x.slug, 'long') }), el('button', { type: 'button', className: 'down', textContent: 'Short', onclick: go(x.slug, 'short') })))); n.dataset.s = x.slug; $('.dots', n).dataset.live = x.slug; }
    n.classList.toggle('on', x.slug === m.slug); const pc = $('.pc', n); pc.className = `pc ${dir(c.pc)}`; pc.textContent = pcText(c.pc); pc.title = since(x); $('.mono', n).textContent = `${kind(x)} · ${x.coins} coins${x.stories ? ` · ${x.stories}${x.stories >= 100 ? '+' : ''} ${x.stories === 1 ? 'story' : 'stories'}` : ''}`; dots($('.dots', n), shown(x).toFixed(1)); stack($('.stk', n), x.top.slice(0, 5), 26); return { n, x, c }; });
  const box = $('#cards'), order1 = [...box.children].map(n => n.dataset.s).join(), next = cards.map(c => c.n.dataset.s).join();
  if (order1 !== next) { const from = new Map([...box.children].map(n => [n, n.getBoundingClientRect()])); box.replaceChildren(...cards.map(c => c.n));
    if (!still && from.size) for (const { n } of cards) { const a = from.get(n), b = n.getBoundingClientRect(); if (!a) n.animate([{ opacity: 0, transform: 'translateY(14px)' }, {}], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' }); else if (a.x !== b.x || a.y !== b.y) n.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px)` }, {}], { duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' }); } }
  cards.forEach(({ n, x, c }) => spark($('svg', n), x.hist, dir(c.pc) === 'up' ? '#ff6b2c' : '#96c0ff'));
});
$('#cards').addEventListener('pointermove', e => { const n = e.target.closest('.card'); if (!n || still || e.pointerType === 'touch') return; const r = n.getBoundingClientRect(), x = (e.clientX - r.x) / r.width, y = (e.clientY - r.y) / r.height; n.style.setProperty('--mx', `${x * 100}%`); n.style.setProperty('--my', `${y * 100}%`); n.style.transform = `perspective(900px) rotateX(${(.5 - y) * 4}deg) rotateY(${(x - .5) * 5}deg)`; });
$('#cards').addEventListener('pointerout', e => { const n = e.target.closest('.card'); if (n && !n.contains(e.relatedTarget)) n.style.transform = ''; });

/* ---------- trends and the engine ---------- */
trends(d => {
  $('#hot').replaceChildren(...d.searches.slice(0, 7).map((t, i) => el('li', {}, el('span', { className: 'mono', textContent: String(i + 1).padStart(2, '0') }), out(t.url, t.name), ...(t.coin ? [el('span', { textContent: `$${t.coin.symbol}`, className: 'tag', title: `A pump.fun coin with this name. ${money(t.coin.v24)} traded in 24 hours.` })] : []), el('b', { textContent: t.searches >= 1000 ? `${t.searches / 1000}K+` : `${t.searches}+` }))));
  $('#read').replaceChildren(...d.news.slice(0, 5).map(n => el('li', {}, out(n.url, n.title), el('span', { className: 'mono', textContent: `${n.source}${n.at ? ` · ${ago(n.at)}` : ''}` }))));
  $('#trends').hidden = !d.searches.length && !d.news.length;
});
marquee($('#tape'), () => S.data ? live().map(m => { const c = change(m), n = el('span', { className: 'dots', textContent: '' }); n.dataset.live = m.slug; dots(n, shown(m).toFixed(1)); return el('span', { className: 'it' }, tick(m), n, el('b', { className: dir(c.pc), textContent: pcText(c.pc) })); }) : []);

/* ---------- coin art ---------- */
const allCoins = () => { const seen = new Map(); for (const m of S.data?.metas ?? []) for (const c of m.top) if (c.img && c.change != null && !seen.has(c.mint)) seen.set(c.mint, c); return [...seen.values()].sort((a, b) => b.v24 - a.v24).slice(0, 44); };
const tile = c => { const a = el('div', { className: 'tl' }); a.append(pic(c, 132), el('span', {}, el('b', { textContent: c.symbol }), el('i', { className: dir(c.change), textContent: pcText(c.change) }))); return a; };
[0, 1].forEach(k => marquee($(`#wall${k}`), () => allCoins().filter((_, i) => i % 2 === k).map(tile), 2));
const pot = percolator($('#pot'), { onMeta: m => { $('#potN').textContent = m.name; } });
onChange(m => pot.show(m)); $('#potNext').onclick = () => pot.next();
ripples($('#field'), () => { const d = $('#dial').getBoundingClientRect(), f = $('#field').getBoundingClientRect(), p = at(R, ang(reading)), s = d.width / 1000; return { x: d.x - f.x + p[0] * s, y: d.y - f.y + p[1] * s, k: reading / 100 }; });

/* ---------- closing: a crack that spreads as you move across ---------- */
const FORKS = ['M20 74L74 38L112 78L160 20L226 62L310 26', 'M112 78L128 112', 'M160 20L150 -8', 'M226 62L246 104L286 112', 'M74 38L62 6L30 -6', 'M246 104L232 134', 'M286 112L330 92L352 104', 'M310 26L344 6', 'M30 -6L4 -2', 'M128 112L104 140L70 134'];
$('#crack').innerHTML = FORKS.map((d, i) => `<path d="${d}" pathLength="1" fill="none" stroke="#ff6b2c" stroke-width="${i ? 3.5 : 5.5}" stroke-dasharray="1 2"/>`).join('');
const spread = k => { [...$('#crack').children].forEach((p, i) => p.style.strokeDashoffset = i ? 1 - Math.max(0, Math.min(1, k * FORKS.length - i + .4)) : 0); $('.end h2').style.fontWeight = Math.round(300 + k * 600); };
let hand = 0, crack = .35; $('.end').onpointermove = e => { hand = performance.now(); crack = e.clientX / innerWidth; }; let kNow = .35;
spread(.35); if (!still) frame(t => { const b = $('.end').getBoundingClientRect(); if (b.bottom < 0 || b.top > innerHeight) return; if (t - hand > 1600) crack = .52 + Math.sin(t / 1500) * .46; kNow += (crack - kNow) * .07; spread(kNow); });

/* ---------- sound: a crackle that speeds up with the score ---------- */
let ctx, timer; const snd = $('#sound');
const crackle = () => { const n = 90 + Math.random() * 260 | 0, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.frequency.value = 1200 + Math.random() * 3800; g.gain.value = .08 + Math.random() * .22; s.buffer = b; s.connect(f).connect(g).connect(ctx.destination); s.start(); timer = setTimeout(crackle, -Math.log(1 - Math.random()) * 1000 / (.6 + (goal / 100) ** 2 * 34)); };
snd.onclick = () => { const on = snd.getAttribute('aria-pressed') !== 'true'; press(snd, on); $('span:last-child', snd).textContent = on ? 'Sound on' : 'Sound off'; clearTimeout(timer); if (on) { ctx ||= new AudioContext(); ctx.resume(); crackle(); } else ctx?.suspend(); };
reveal();
// The score layers come apart as you scroll through them.
const layers = $('.stack'); if (!still) frame(() => { const r = layers.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return; const k = Math.max(0, Math.min(1, (innerHeight - r.top) / (innerHeight * .95))); layers.style.setProperty('--open', (.15 + .85 * k * k * (3 - 2 * k)).toFixed(3)); });
start($('meta[name=craze-meta]')?.content ?? 'christmas'); // a share link picks the meta; otherwise Christmas while it is running, then the highest score
