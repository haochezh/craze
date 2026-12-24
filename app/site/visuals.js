// Live drawings: ripples behind the dial, and the percolator full of real coins. They only run while on screen.
import { S, live, still, pcText, coinUrl, picUrl } from '/core.js';
const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Calls draw(ctx, w, h, t, dt) while the canvas is visible. With reduced motion it draws only when asked. */
function run(cv, draw, fps = 60) {
  const ctx = cv.getContext('2d'); let w = 0, h = 0, on = false, last = 0, raf = 0;
  const size = () => { const d = Math.min(2, devicePixelRatio || 1); w = cv.clientWidth; h = cv.clientHeight; cv.width = w * d; cv.height = h * d; ctx.setTransform(d, 0, 0, d, 0, 0); if (still) paint(0, 0); };
  const paint = (t, dt) => { if (w && h) { ctx.clearRect(0, 0, w, h); draw(ctx, w, h, t, dt); } };
  const loop = t => { raf = on ? requestAnimationFrame(loop) : 0; if (document.hidden || t - last < 1000 / fps - 2) return; paint(t, Math.min(.05, (t - last) / 1000)); last = t; };
  new ResizeObserver(size).observe(cv); if (!still) new IntersectionObserver(([e]) => { on = e.isIntersecting; if (on && !raf) raf = requestAnimationFrame(loop); }).observe(cv);
  return () => paint(performance.now(), 0);
}

export function ripples(cv, tip) {
  const waves = [], P = { x: -999, y: -999 }; let next = 0;
  cv.parentElement.addEventListener('pointermove', e => { const b = cv.getBoundingClientRect(); P.x = e.clientX - b.x; P.y = e.clientY - b.y; }); cv.parentElement.addEventListener('pointerleave', () => { P.x = P.y = -999; });
  run(cv, (c, w, h, t) => {
    const s = tip(); if (t > next && !still) { waves.push({ x: s.x, y: s.y, t }); next = t + 2300 - s.k * 1500; } while (waves[0] && t - waves[0].t > 4200) waves.shift();
    for (let y = 9; y < h; y += 19) for (let x = 9.5 + (w / 2) % 19 - 19; x < w; x += 19) {
      let a = .13, hot = 0; for (const q of waves) { const age = (t - q.t) / 4200, d = Math.abs(Math.hypot(x - q.x, y - q.y) - age * 760); if (d < 46) hot += (1 - d / 46) * (1 - age) ** 1.5; }
      const m = Math.hypot(x - P.x, y - P.y); if (m < 150) a += (1 - m / 150) * .55; hot = Math.min(1, hot);
      const r = 1.2 + hot * 1.5 + (a - .13) * 1.6; c.fillStyle = hot > .03 ? `rgba(255,${107 + 90 * (1 - hot) | 0},${44 + 150 * (1 - hot) | 0},${Math.min(1, a + hot * .75)})` : `rgba(255,255,255,${a})`; c.fillRect(x - r / 2, y - r / 2, r, r);
    }
  }, 40);
}

const pics = new Map();
const picture = c => { if (!c.img) return null; let i = pics.get(c.img); if (!i) { i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = picUrl(c, 160); i.onload = () => { i.ok = true; if (still) redraws.forEach(f => f()); }; pics.set(c.img, i); } return i.ok ? i : null; };
const redraws = new Set();
export function percolator(cv, { onMeta }) {
  let meta = null, chosen = null, auto = 0, balls = [], fizz = [], drops = [], level = .5, mouse = null, over = null;
  const top = m => m.top.filter(c => c.v24 > 0).slice(0, 11);
  const fill = m => {
    meta = m; onMeta(m); const list = top(m), big = Math.max(...list.map(c => c.v24), 1);
    for (const b of balls) if (!list.some(c => c.mint === b.c.mint)) b.out = true;
    for (const c of list) { const size = .052 + .062 * Math.sqrt(c.v24 / big), b = balls.find(q => q.c.mint === c.mint && !q.out); if (b) { b.c = c; b.size = size; } else balls.push({ c, size, x: .5 + (Math.random() - .5) * .3, y: .9, vx: 0, vy: 0, r: 0, seed: Math.random() * 9 }); }
  };
  const next = () => { const l = live(); if (!l.length) return; fill(l[(l.findIndex(m => m.slug === meta?.slug) + 1) % l.length]); auto = performance.now() + 14e3; };
  // The pot, in units of the canvas height with x measured from the middle.
  const TOP = .27, BOT = .9, side = y => .235 + (y - TOP) / (BOT - TOP) * .1;
  const step = (dt, t) => {
    level += ((.42 + (meta?.score ?? 50) / 100 * .5) - level) * dt * 1.5; const surf = BOT - (BOT - TOP) * level;
    for (const b of balls) {
      b.r += ((b.out ? 0 : b.size) - b.r) * Math.min(1, dt * 5); const up = Math.tanh((b.c.change ?? 0) / 30), goal = surf + b.r * .7 + (1 - (up + 1) / 2) * (BOT - surf - b.r * 1.9);
      b.vy += ((goal - b.y) * 5 + Math.sin(t / 800 + b.seed) * .05) * dt; b.vx += (Math.sin(t / 1300 + b.seed * 3) * .16 - (b.x - .5) * .25) * dt;
      if (mouse) { const dx = b.x - mouse.x, dy = b.y - mouse.y, d = Math.hypot(dx, dy); if (d < .16 && d > b.r) { b.vx += dx / d * dt * 1.3; b.vy += dy / d * dt * 1.3; } }
      const f = Math.exp(-dt * 2.2); b.vx *= f; b.vy *= f; b.x += b.vx * dt; b.y += b.vy * dt;
    }
    for (let k = 0; k < 3; k++) for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) { const a = balls[i], b = balls[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || .001, o = (a.r + b.r) * 1.04 - d; if (o > 0) { const m = a.r * a.r / (a.r * a.r + b.r * b.r + 1e-9); a.x -= dx / d * o * (1 - m); a.y -= dy / d * o * (1 - m); b.x += dx / d * o * m; b.y += dy / d * o * m; } }
    for (const b of balls) { const s = side(b.y) - b.r - .012; if (Math.abs(b.x - .5) > s) { b.x = .5 + Math.sign(b.x - .5) * Math.max(0, s); b.vx *= -.4; } if (b.y > BOT - b.r - .012) { b.y = BOT - b.r - .012; b.vy *= -.3; } if (b.y < surf + b.r * .25) b.y = surf + b.r * .25; }
    balls = balls.filter(b => !(b.out && b.r < .004));
    const heat = clamp(((meta?.heat ?? 0) + 15) / 30, .1, 1); if (Math.random() < dt * (10 + heat * 45)) fizz.push({ x: .5 + (Math.random() - .5) * .56, y: BOT - .015, r: .002 + Math.random() * .006, s: Math.random() * 9 });
    fizz = fizz.filter(b => { b.y -= dt * (.12 + b.r * 26); b.x += Math.sin(t / 220 + b.s) * dt * .03; return b.y > surf; });
    if (Math.random() < dt * (2 + heat * 7)) drops.push({ y: BOT - .04, v: .5 + Math.random() * .3 }); drops = drops.filter(d => (d.y -= d.v * dt) > .13);
    return surf;
  };
  const paint = run(cv, (c, w, h, t, dt) => {
    if (!meta) return; if (!still && t > auto && !over) next();
    let surf = 0; if (dt) surf = step(dt, t); else for (let i = 0; i < 260; i++) surf = step(1 / 60, i * 16);
    const X = x => w / 2 + (x - .5) * h, Y = y => y * h, line = (col, wd) => { c.strokeStyle = col; c.lineWidth = wd; };
    c.lineJoin = c.lineCap = 'round'; const sT = side(TOP), sB = side(BOT);
    const gr = Math.min(w / 2, h * .42), glow = c.createRadialGradient(w / 2, Y(.58), 0, w / 2, Y(.58), gr); glow.addColorStop(0, '#ff6b2c2e'); glow.addColorStop(.6, '#ff6b2c12'); glow.addColorStop(1, '#ff6b2c00'); c.fillStyle = glow; c.fillRect(0, 0, w, h);
    // coffee
    const wave = x => surf + Math.sin(x * 26 + t / 420) * .004 + Math.sin(x * 11 - t / 700) * .005; c.beginPath(); const sS = side(surf); c.moveTo(X(.5 - sS), Y(wave(.5 - sS))); for (let k = 0; k <= 30; k++) { const x = .5 - sS + k / 30 * sS * 2; c.lineTo(X(x), Y(wave(x))); } c.lineTo(X(.5 + sB), Y(BOT)); c.lineTo(X(.5 - sB), Y(BOT)); c.closePath();
    const g = c.createLinearGradient(0, Y(surf), 0, Y(BOT)); g.addColorStop(0, '#ff6b2c3d'); g.addColorStop(1, '#ff6b2c14'); c.fillStyle = g; c.fill();
    c.beginPath(); for (let k = 0; k <= 30; k++) { const x = .5 - sS + k / 30 * sS * 2; k ? c.lineTo(X(x), Y(wave(x))) : c.moveTo(X(x), Y(wave(x))); } line('#ff6b2c', 1.6); c.stroke();
    // stem, basket and what climbs through it
    line('#3a3a46', 1.4); for (const s of [-1, 1]) { c.beginPath(); c.moveTo(X(.5 + s * .016), Y(.17)); c.lineTo(X(.5 + s * .016), Y(BOT - .05)); c.lineTo(X(.5 + s * .07), Y(BOT - .012)); c.stroke(); }
    for (const d of drops) { c.globalAlpha = .9; c.fillStyle = '#ff6b2c'; c.beginPath(); c.ellipse(X(.5), Y(d.y), h * .006, h * .012, 0, 0, TAU); c.fill(); } c.globalAlpha = 1;
    c.fillStyle = '#ffb08a'; for (const b of fizz) { c.globalAlpha = .5; c.beginPath(); c.arc(X(b.x), Y(b.y), b.r * h, 0, TAU); c.fill(); } c.globalAlpha = 1;
    // coins
    over = null; if (mouse) for (const b of balls) if (Math.hypot(b.x - mouse.x, b.y - mouse.y) < b.r) over = b; cv.style.cursor = over ? 'pointer' : '';
    for (const b of balls) { const x = X(b.x), y = Y(b.y), r = b.r * h * (b === over ? 1.08 : 1), i = picture(b.c), up = (b.c.change ?? 0) >= 0; if (r < 1) continue; c.save(); c.translate(x, y); c.rotate(still ? 0 : clamp(b.vx * 2, -.4, .4)); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.closePath(); c.save(); c.clip(); c.fillStyle = '#1b1b23'; c.fillRect(-r, -r, r * 2, r * 2); if (i) c.drawImage(i, -r, -r, r * 2, r * 2); else { c.fillStyle = '#f4f3ef'; c.font = `600 ${r}px Geist,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText([...b.c.symbol][0], 0, 0); } c.restore(); line(up ? '#ff6b2c' : '#96c0ff', b === over ? 3 : 2); c.stroke(); c.restore(); }
    // glass
    line('#565664', 2); c.beginPath(); c.moveTo(X(.5 - sT), Y(TOP)); c.lineTo(X(.5 - sB), Y(BOT - .02)); c.quadraticCurveTo(X(.5 - sB), Y(BOT), X(.5 - sB + .03), Y(BOT)); c.lineTo(X(.5 + sB - .03), Y(BOT)); c.quadraticCurveTo(X(.5 + sB), Y(BOT), X(.5 + sB), Y(BOT - .02)); c.lineTo(X(.5 + sT), Y(TOP)); c.stroke();
    c.beginPath(); c.moveTo(X(.5 - sT - .004), Y(TOP + .03)); c.lineTo(X(.5 - sT - .075), Y(TOP - .005)); c.lineTo(X(.5 - sT), Y(TOP)); c.stroke();
    line('#565664', 7); c.beginPath(); c.moveTo(X(.5 + sT + .014), Y(TOP + .05)); c.bezierCurveTo(X(.5 + sT + .2), Y(TOP + .02), X(.5 + sB + .15), Y(BOT - .16), X(.5 + side(BOT - .12) + .012), Y(BOT - .12)); c.stroke(); line('#0d0d12', 3.5); c.stroke();
    line('#565664', 2); c.fillStyle = '#101016'; c.beginPath(); c.moveTo(X(.5 - sT - .012), Y(TOP)); c.lineTo(X(.5 - .1), Y(.19)); c.lineTo(X(.5 + .1), Y(.19)); c.lineTo(X(.5 + sT + .012), Y(TOP)); c.closePath(); c.fill(); c.stroke();
    const beat = still ? .5 : .5 + Math.sin(t / 260) * .5; c.beginPath(); c.arc(X(.5), Y(.135), h * .055, Math.PI * .8, Math.PI * .2); c.closePath(); c.fillStyle = `rgba(255,107,44,${.12 + beat * .25})`; c.fill(); c.stroke();
    line('#ffffff22', 3); c.beginPath(); c.moveTo(X(.5 - sT + .025), Y(TOP + .05)); c.lineTo(X(.5 - side(.7) + .025), Y(.7)); c.stroke();
    if (over) { const s = `${over.c.symbol}  ${over.c.change == null ? '' : pcText(over.c.change)}`; c.font = '500 14px Geist,sans-serif'; const tw = c.measureText(s).width + 24, x = clamp(X(over.x) - tw / 2, 4, w - tw - 4), y = Math.max(4, Y(over.y - over.r) - 40); c.fillStyle = '#f4f3ef'; c.beginPath(); c.roundRect(x, y, tw, 30, 15); c.fill(); c.fillStyle = '#07070a'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(s, x + 12, y + 16); }
  });
  redraws.add(paint);
  const where = e => { const b = cv.getBoundingClientRect(); return { x: .5 + (e.clientX - b.x - b.width / 2) / b.height, y: (e.clientY - b.y) / b.height }; };
  cv.addEventListener('pointermove', e => { mouse = where(e); }); cv.addEventListener('pointerleave', () => { mouse = null; });
  cv.addEventListener('click', e => { const p = where(e), b = balls.find(q => Math.hypot(q.x - p.x, q.y - p.y) < q.r); if (b) window.open(coinUrl(b.c), '_blank', 'noopener,noreferrer'); });
  return { next: () => { next(); if (still) paint(); }, show: m => { if (m.slug !== chosen) { chosen = m.slug; auto = performance.now() + 14e3; fill(m); } else { const x = S.data.metas.find(q => q.slug === meta?.slug); if (x) fill(x); } if (still) paint(); } };
}
