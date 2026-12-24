// Smooth scrolling, reveals and the moving tape. All of it switches off when someone asks their device for less motion.
import { still, $ } from '/core.js';
let lenis = null;
export const smooth = { to: (target, offset = -90) => lenis ? lenis.scrollTo(target, { offset, duration: 1.2 }) : (typeof target === 'string' ? $(target) : target)?.scrollIntoView({ block: 'start' }) };
if (!still) import('/vendor/smooth.js').then(({ Lenis }) => {
  lenis = new Lenis({ lerp: .11, wheelMultiplier: 1 }); document.documentElement.classList.add('lenis'); const run = t => { lenis.raf(t); requestAnimationFrame(run); }; requestAnimationFrame(run);
}).catch(() => {});
document.addEventListener('click', e => { const a = e.target.closest?.('a[href^="#"]'); if (!a || !lenis || e.metaKey || e.ctrlKey) return; const n = a.hash.length > 1 && document.getElementById(a.hash.slice(1)); if (!n) return; e.preventDefault(); lenis.scrollTo(n, { duration: 1.3 }); history.replaceState(null, '', a.hash); });
export function reveal() {
  if (still || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('.sec .eye,.sec h2,.sec .lead,.term,.sig,.fil,.why table,.two>div,.flow li,.links,.perc,.wall').forEach(n => { n.classList.add('rv'); n.style.setProperty('--d', `${[...n.parentElement.children].indexOf(n) % 5 * 70}ms`); io.observe(n); });
}
/** An endless strip. `make` returns fresh nodes; two copies side by side make the loop seamless. */
export function marquee(root, make, copies = 4) {
  const track = document.createElement('div'); root.append(track);
  const fill = () => { const a = make(); if (!a.length) return setTimeout(fill, 500); track.replaceChildren(...a, ...Array.from({ length: copies - 1 }, make).flat()); track.style.setProperty('--loop', `${-100 / copies}%`); setTimeout(fill, 6e4); }; fill();
}
