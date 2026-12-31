// The score check on the trading panel. This browser works the score out again and reads its fingerprint from Solana itself.
import { API, S, $, el, onChange } from '/core.js';
import { R, chain } from '/real.js';
let lib = null; const RPC = { devnet: 'https://api.devnet.solana.com' }, line = (good, ...t) => el('li', { className: good == null ? 'na' : good ? '' : 'no' }, ...t);
export function verify(form) {
  const list = el('ul', { className: 'oks' }), at = el('span'), more = el('a', { textContent: 'See every coin' }), again = el('button', { type: 'button', textContent: 'Check again', onclick: () => run() }), box = el('section', { className: 'vf', ariaLabel: 'Score check' }, el('div', { className: 'vh' }, el('span', { className: 'mono', textContent: 'Score check' }), at), list, el('div', { className: 'va' }, more, again));
  const sum = el('a', { textContent: 'Checking' }), row = el('div', {}, el('dt', { textContent: 'Score check' }), el('dd', {}, sum)); $('dl', form).append(row); // the short answer, right above the order button
  list.setAttribute('role', 'status'); form.append(box); let slug = '', net = '', turn = 0, wait = 0;
  const say = (...x) => list.replaceChildren(...x);
  async function run() {
    const c = chain(), rpc = c?.cluster === 'local' ? `${API}/api/${net}/rpc` : RPC[net], me = ++turn, s = slug; if (!c?.markets[s] || !rpc) return; again.disabled = true;
    try {
      const { checkScore } = await (lib ||= import('/vendor/check.js')), k = await checkScore({ api: API, rpc, net, chain: c, slug: s, at: S.data.metas.find((m) => m.slug === s).at - 4e4 }); if (me !== turn) return;
      const n = k.record.coins.length, kept = k.sealed && k.onChain, held = k.record.coins.filter((x, i) => x[4] != null && k.maths.day[i] < x[2] - 1e-6).length, tx = c.cluster === 'local' || !k.signature ? 'Solana' : el('a', { href: `https://explorer.solana.com/tx/${k.signature}?cluster=${net}`, target: '_blank', rel: 'noopener', textContent: 'Solana' });
      at.textContent = `${k.record.score.toFixed(3)} at ${new Date(k.record.at).toLocaleTimeString()}`;
      say(line(k.same, k.same ? `Your browser gets the same score from ${n} coins` : `Your browser gets ${k.maths.score.toFixed(3)} instead`), line(kept ? true : k.sealed && k.onChain == null ? null : false, ...(kept ? ['It matches the fingerprint on ', tx] : k.sealed && k.onChain == null ? ['Couldn’t read Solana just now'] : ['It doesn’t match the fingerprint on ', tx])), ...(held ? [line(true, `${held} ${held === 1 ? 'coin' : 'coins'} counted for less because of few wallets or the 40% cap`)] : []));
      sum.textContent = !k.same || (!kept && k.onChain != null) ? '✕ Doesn’t match' : kept ? '✓ Matches Solana' : '✓ Math matches'; sum.href = more.href = `/check?m=${s}&t=${k.record.at}`;
    } catch { if (me === turn) { at.textContent = ''; sum.textContent = 'Try again'; say(line(null, 'Couldn’t check it just now')); } } finally { if (me === turn) again.disabled = false; }
  }
  onChange((m) => {
    if (m.slug === slug && R.net === net) return; slug = m.slug; net = R.net; turn++; clearTimeout(wait); const on = !!chain()?.markets[slug] && (chain().cluster === 'local' || !!RPC[net]); box.hidden = row.hidden = !on; if (!on) { net = ''; return; }
    at.textContent = ''; sum.textContent = 'Checking'; sum.href = more.href = `/check?m=${slug}`; again.disabled = true; say(line(null, 'Working the score out again')); wait = setTimeout(run, 700); // moving through the list doesn't check every market on the way
  });
}
