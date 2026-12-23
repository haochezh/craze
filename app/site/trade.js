// Paper trading rules. No wallet, no real money: positions live in this browser only.
export const T = { start: 10, fee: .001, liqAt: .1, maxLev: 20, maxWin: 5, minColl: .01, minScore: 5 };
export const pnl = (p, score) => Math.min(T.maxWin * p.coll, p.coll * p.lev * (p.side === 'long' ? 1 : -1) * (score - p.entry) / p.entry);
export const liqScore = (side, entry, lev) => side === 'long' ? entry * (1 - (1 - T.liqAt) / lev) : entry * (1 + (1 - T.liqAt) / lev);
export const isLiq = (p, score) => p.coll + pnl(p, score) <= T.liqAt * p.coll + 1e-9;
export function open(acct, { slug, name, side, coll, lev, entry }) {
  const fee = coll * lev * T.fee;
  if (!(coll >= T.minColl)) return `The smallest trade is ${T.minColl} SOL.`;
  if (!(lev >= 1 && lev <= T.maxLev)) return `Leverage goes from 1x to ${T.maxLev}x.`;
  if (!(entry >= T.minScore)) return `This meta is too quiet to trade. It needs a score of at least ${T.minScore}.`;
  if (coll + fee > acct.sol) return 'You don’t have enough paper SOL for that, fee included.';
  acct.sol -= coll + fee; acct.pos.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), slug, name, side, coll, lev, entry, at: Date.now() }); return null;
}
export function close(acct, id, score) {
  const i = acct.pos.findIndex(p => p.id === id); if (i < 0) return null;
  const [p] = acct.pos.splice(i, 1), back = Math.max(0, p.coll + pnl(p, score)); acct.sol += back; return back - p.coll * (1 + p.lev * T.fee); // the fee is charged on opening only, like Percolator does
}
// Runs through every recorded score since the last check, so a crash while the page was closed still counts.
export function settle(acct, metas) {
  const gone = [];
  for (const p of [...acct.pos]) { const m = metas.find(x => x.slug === p.slug); if (!m) continue;
    const hit = [...m.hist.filter(h => h[0] > p.at), [m.at, m.score]].find(h => h[0] > p.at && isLiq(p, h[1]));
    if (hit) { acct.pos.splice(acct.pos.indexOf(p), 1); gone.push(p); } }
  return gone;
}
