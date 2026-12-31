// The on-chain account: connect, guest keys, deposit, withdraw, trade. Loaded only by the app page.
import { $, el, S, FEE, SPREAD, MAX_LEV, freshLiq, refresh, tick, usd } from '/core.js';
let W = null; const wallet = async () => (W ||= await import('/vendor/wallet.js'));
const L = 1e6, num = v => Number(v) / L;
export const R = { net: 'devnet', me: null, acct: null, entries: {} }, NAME = { devnet: 'Devnet', mainnet: 'Mainnet' };
const box = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
export const chain = () => S.data?.chains?.[R.net] ?? null;
export const unit = () => R.net === 'devnet' ? 'Test USDC' : 'USDC';
const simulated = () => chain()?.cluster === 'local';
const short = a => `${a.slice(0, 4)}…${a.slice(-4)}`;
const explorer = sig => sig && !simulated() ? `https://explorer.solana.com/tx/${encodeURIComponent(sig)}${R.net === 'devnet' ? '?cluster=devnet' : ''}` : null;

export function toast(text, { bad, href, tx } = {}) {
  let box = $('.toasts'); if (!box) document.body.append(box = el('div', { className: 'toasts' })); box.setAttribute('role', 'status');
  const n = el('p', { className: bad ? 'bad' : '' }, text, ...(href ? [' ', el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: 'See it on Solana' })] : []), ...(tx && R.net === 'devnet' ? [' ', el('a', { href: `/check?tx=${tx}`, target: '_blank', rel: 'noopener', textContent: 'Check the price' })] : [])); box.append(n); setTimeout(() => { n.classList.add('gone'); setTimeout(() => n.remove(), 400); }, bad ? 9e3 : 6e3);
}
// Entry scores are kept per network and per wallet: the same wallet can be long on one and short on the other.
const book = () => `craze-entries-${R.net}-${R.me.address}`;
const loadEntries = () => { try { R.entries = JSON.parse(box.get(book())) || {}; } catch { R.entries = {}; } };
const saveEntries = () => box.set(book(), JSON.stringify(R.entries));
let turn = 0; // goes up when the network or wallet changes, so an answer about the old one is thrown away
let loading = -1;
export async function sync() {
  if (!R.me || !chain() || loading === turn) return; const mine = loading = turn;
  try { const a = await (await wallet()).account(R.net); if (mine === turn) { R.acct = a; for (const s in R.entries) if (!a.positions.some(p => p.slug === s && p.side === R.entries[s].side)) delete R.entries[s]; saveEntries(); refresh(); } } catch (e) { if (mine === turn && !R.acct) toast(e.message, { bad: true }); } finally { if (loading === mine) loading = -1; }
}
const fresh = () => { turn++; R.acct = null; R.entries = {}; if (R.me) loadEntries(); refresh(); return sync(); };
export async function begin() {
  const w = await wallet(); w.onSession(me => { R.me = me; fresh(); }); await w.resume(); setInterval(() => { if (!document.hidden) sync(); }, 1e4);
}
export function setNet(net) { if (net === R.net || !NAME[net]) return; R.net = net; box.set('craze-net', net); fresh(); }
export const lastNet = () => box.get('craze-net');

// ------------------------------------------------------------------ what the order ticket needs to know
export const real = {
  unit, free: () => R.acct ? num(R.acct.free) : null, busy: () => R.me?.kind === 'guest' ? 'Sending it to Solana' : 'Confirm in your wallet',
  needs(m, { side, coll, lev } = {}) {
    const c = chain(), k = c?.markets[m.slug]; if (!c) return { label: `${NAME[R.net]} isn’t open yet` }; if (!c.healthy) return { label: 'Paused: prices are out of date' };
    if (k?.status !== 'active') return { label: `Not on ${R.net} yet` };
    if (!R.me) return { label: 'Connect or play as guest', run: openConnect }; if (!R.acct) return { label: 'Reading your account' };
    if (!R.acct.exists || (num(R.acct.capital) < .01 && !R.acct.positions.length)) return { label: 'Deposit to start', run: openAccount };
    const held = R.acct.positions.find(p => p.slug === m.slug); if (held && held.side !== side) return { label: `Close your ${held.side} first` };
    if (coll > 0) { const size = coll * lev, room = num(k.room[side]); if (coll > num(R.acct.free)) return { label: 'Deposit more', run: openAccount }; if (size < num(c.minTrade)) return { label: `Smallest position: ${usd(num(c.minTrade))}` }; if (size > room) return { label: room >= num(c.minTrade) ? `Largest ${side} now: ${usd(Math.floor(room))}` : `No ${side}s left on this meta` }; }
    return null;
  },
  /** Your whole balance backs every position, so the liquidation score depends on all of it. */
  liq(m, side, coll, lev) {
    const a = R.acct, k = chain()?.markets[m.slug]; if (!(coll > 0)) return null; if (!a?.exists || !k) return freshLiq(side, m.score, coll, lev); const same = a.positions.find(p => p.slug === m.slug && p.side === side), px = m.score, add = coll * lev, q = add / px + (same ? num(same.size) / k.price : 0), mm = Number(k.mmBps) / 1e4;
    const cushion = num(a.equity) - add * (FEE + SPREAD) - num(a.maintenance) - add * mm, d = cushion / (q * (side === 'long' ? 1 - mm : 1 + mm)); return side === 'long' ? px - d : px + d;
  },
  async open(m, { side, coll, lev }) {
    const mine = turn, c = chain(); const free = num(R.acct.free); if (coll > free) throw new Error(`You have ${usd(free)} free to trade.`);
    const notional = BigInt(Math.round(coll * lev * L)), r = await (await wallet()).trade(c, { slug: m.slug, side, notional, seen: m.score, n: R.acct.n }), qty = Number(r.qty), link = explorer(r.signature); if (mine !== turn) return ''; const old = R.entries[m.slug];
    R.entries[m.slug] = old?.side === side ? { side, qty: old.qty + qty, entry: (old.entry * old.qty + r.price * qty) / (old.qty + qty), tx: r.signature } : { side, qty, entry: r.price, tx: r.signature }; if (R.acct.positions.some(p => p.slug === m.slug) && !old) delete R.entries[m.slug]; saveEntries();
    toast(`${side === 'long' ? 'Long' : 'Short'} ${tick(m)} from ${r.price.toFixed(2)}.`, { href: link, tx: r.signature }); await sync(); return '';
  },
};
export const positions = () => (R.acct?.positions ?? []).map(p => { const e = R.entries[p.slug], q = Number(p.qty) / L, m = S.data.metas.find(x => x.slug === p.slug), k = e?.entry ?? null; return { ...p, name: m ? tick(m) : p.slug, entry: k, tx: e?.tx ?? null, size: num(p.size), gain: k == null ? num(p.unsettled) : q * (p.price - k) * (p.side === 'long' ? 1 : -1) }; }); // quantity × score is money
export async function closeReal(p) {
  try { const r = await (await wallet()).trade(chain(), { slug: p.slug, side: p.side, close: true, qty: p.qty, seen: p.price, n: R.acct.n }); toast(`Closed ${p.name} at ${r.price.toFixed(2)}.`, { href: explorer(r.signature), tx: r.signature }); } catch (e) { toast(e.message, { bad: true }); } await sync();
}

// ------------------------------------------------------------------ dialogs
function dialog(title, ...kids) {
  const d = el('dialog', { className: 'dlg' }, el('div', { className: 'dh' }, el('h2', { textContent: title }), el('button', { type: 'button', className: 'x', ariaLabel: 'Close', textContent: '×', onclick: () => d.close() })), ...kids);
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', e => { if (e.target === d) d.close(); }); d.setAttribute('data-lenis-prevent', ''); document.body.append(d); d.showModal(); return d;
}
const note = () => { const n = el('p', { className: 'msg' }); n.setAttribute('role', 'alert'); return n; };
const btn = (textContent, className, onclick) => el('button', { type: 'button', textContent, className, onclick });
const copier = (text, label = 'Copy') => btn(label, 'pill', async e => { try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select and copy it by hand'; } setTimeout(() => { e.target.textContent = label; }, 1800); });

export async function openConnect() {
  const w = await wallet(), msg = note(), list = el('div', { className: 'wl' });
  const draw = () => { const ws = w.wallets(); list.replaceChildren(...(ws.length ? ws.map(x => { const b = btn('', '', async () => { msg.textContent = `Approve it in ${x.name}.`; try { await w.connect(x.name); d.close(); } catch (e) { msg.textContent = e.message; } }); b.append(x.icon ? el('img', { src: x.icon, alt: '', width: 28, height: 28 }) : '', x.name); return b; }) : [el('p', { className: 'dim', textContent: 'No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, or play as a guest.' })])); };
  const key = el('input', { type: 'password', placeholder: 'Paste your secret key', autocomplete: 'off', spellcheck: false, ariaLabel: 'Secret key' });
  const form = el('form', { className: 'row', onsubmit: e => { e.preventDefault(); try { w.login(key.value); key.value = ''; d.close(); } catch (x) { msg.textContent = x.message; } } }, key, el('button', { className: 'pill w', textContent: 'Log in' }));
  const d = dialog('Connect', list, el('p', { className: 'or mono', textContent: 'or' }), btn('New guest account', 'side plain wide', () => { d.close(); openGuest(); }), el('p', { className: 'dim', textContent: 'Already have a guest key? It stays in this browser and is never sent to us.' }), form, msg);
  draw(); const off = w.onWallets(draw); d.addEventListener('close', off);
}
export async function openGuest() {
  const w = await wallet(), k = w.newGuestKey(), ok = el('input', { type: 'checkbox', id: 'saved' }), go = btn('Start trading', 'side long wide', () => { w.login(k.secret); d.close(); if (chain()) openAccount(); }); go.disabled = true; ok.onchange = () => { go.disabled = !ok.checked; };
  const d = dialog('Save your guest key', el('p', { textContent: 'This key is your account. Anyone who has it can take your money, and we can’t recover it if you lose it. It’s shown once here.' }), el('code', { className: 'key', textContent: k.secret }), el('div', { className: 'row' }, copier(k.secret, 'Copy key')), el('label', { className: 'check', htmlFor: 'saved' }, ok, 'I’ve saved it somewhere safe'), go, el('p', { className: 'dim', textContent: 'You stay logged in until you close this tab. The key also works in Phantom and other Solana wallets.' }));
}
export function openAccount() {
  if (!R.me) return openConnect(); if (!chain()) return toast(`${NAME[R.net]} isn’t open yet.`, { bad: true }); const msg = note(), guest = R.me.kind === 'guest', c = chain();
  const bal = el('dl'), amt = el('input', { inputMode: 'decimal', placeholder: '0.0', autocomplete: 'off', ariaLabel: 'Amount in USDC' }), row = (a, b) => el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b }));
  // Solana's own fees are paid in SOL, and the first deposit also pays for the account there.
  const need = () => (.0005 + (R.acct?.exists ? 0 : Number(c.rent.portfolio) / 1e9) + (R.acct?.opened ? 0 : Number(c.rent.token) / 1e9)), poor = () => R.acct && R.acct.sol / 1e9 < need();
  const draw = () => { const a = R.acct; bal.replaceChildren(row(guest ? 'In your guest wallet' : 'In your wallet', a ? usd(num(a.wallet)) : '–'), row('In CRAZE', a ? usd(num(a.equity)) : '–'), row('Free to withdraw', a ? usd(num(a.free)) : '–'), row('SOL for network fees', a ? (+(a.sol / 1e9).toFixed(4)).toString() : '–'));
    fees.hidden = !poor(); get.hidden = !c.test || !a || num(a.wallet) + num(a.equity) >= 1000; send.hidden = c.test || !a || num(a.wallet) > 0; };
  const act = async (f) => { all.forEach(b => b.disabled = true); msg.textContent = guest ? 'Sending it to Solana.' : 'Confirm in your wallet.'; try { await f(await wallet()); msg.textContent = ''; } catch (e) { msg.textContent = e.message; } all.forEach(b => b.disabled = false); await sync(); draw(); };
  const lacking = () => { if (!R.acct) return true; if (poor()) { msg.textContent = `You need about ${need().toFixed(3)} SOL in your wallet for Solana’s network fees.`; return true; } return false; };
  const run = what => { const v = parseFloat(amt.value.replace(/[,$]/g, '')); if (!(v > 0)) { msg.textContent = 'Enter an amount.'; return; } if (lacking()) return; const n = BigInt(Math.round(v * L)), most = what === 'deposit' ? R.acct.wallet : R.acct.free;
    if (n > most) { msg.textContent = `You can ${what} up to ${usd(Math.floor(num(most) * 100) / 100)}.`; return; }
    return act(async w => { const r = what === 'deposit' ? await w.deposit(c, n, R.acct) : await w.withdraw(c, n, R.acct); amt.value = ''; toast(`${what === 'deposit' ? 'Deposited' : 'Withdrew'} ${usd(v)}.`, { href: explorer(r.signature) }); }); };
  const both = [btn('Deposit', 'side long', () => run('deposit')), btn('Withdraw', 'side plain', () => run('withdraw'))];
  const get = btn('Get $1,000 of test USDC', 'side plain wide', () => { if (!lacking()) return act(async w => { const r = await w.claim(c); toast(`${usd(num(r.amount))} of test USDC is in your wallet. Deposit it to trade.`, { href: explorer(r.signature) }); amt.value = '1000'; }); }), all = [...both, get]; get.hidden = true;
  const fees = el('p', { className: 'dim', hidden: true }, 'Solana’s network fees are paid in SOL, so your wallet needs a little.', ...(R.net === 'devnet' ? [' ', el('a', { href: 'https://faucet.solana.com', target: '_blank', rel: 'noopener noreferrer', textContent: 'Get free devnet SOL' })] : []));
  const send = el('p', { className: 'dim', hidden: true, textContent: 'Send USDC on Solana to the address above to get started.' });
  const free = [el('p', { className: 'dim', textContent: R.net === 'devnet' ? 'These are test dollars. They’re free and worth nothing, so don’t send real USDC or SOL here.' : 'This is mainnet, so this is real USDC. The engine is unaudited: only deposit what you can lose.' })];
  const d = dialog(`Your ${NAME[R.net]} account`, ...free, el('div', { className: 'row addr' }, el('code', { textContent: R.me.address }), copier(R.me.address)), bal, fees, get, send, el('div', { className: 'amt' }, amt, btn('Max', 'mx', () => { amt.value = String(Math.floor(num(R.acct?.wallet ?? 0) * 100) / 100); }), el('span', { className: 'mono', textContent: unit() })), el('div', { className: 'pair' }, ...both), msg,
    el('div', { className: 'row foot2' }, ...(guest ? [btn('Show my key', 'link', async e => { const w = await wallet(); e.target.replaceWith(el('code', { className: 'key', textContent: w.guestKey() })); })] : []), btn(guest ? 'Log out' : 'Disconnect', 'link', async () => { if (guest && !confirm('Log out? You need your saved key to get back in.')) return; (await wallet()).leave(); d.close(); })));
  draw(); sync().then(draw); const first = setInterval(() => { if (R.acct) { draw(); clearInterval(first); } }, 150), t = setInterval(() => sync().then(draw), 5e3); d.addEventListener('close', () => { clearInterval(t); clearInterval(first); });
}
export const label = () => R.me ? (R.me.kind === 'guest' ? `Guest ${short(R.me.address)}` : short(R.me.address)) : 'Connect';
