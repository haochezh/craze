// The house side of CRAZE on Percolator: posts prices, quotes and countersigns trades, and liquidates.
import { randomUUID } from 'node:crypto';
import { ComputeBudgetProgram, PublicKey, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
export const LIMITS = { spreadBps: 15n, moveBps: 25n, exposure: 1n, minTrade: 10_000_000n, maxTrade: 1_000_000_000n, minScore: 5, quoteMs: 25_000, quietBps: 5n };
const BPS = 10_000n, abs = (x) => (x < 0n ? -x : x), max = (a, b) => (a > b ? a : b), min = (a, b) => (a < b ? a : b);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export class Refused extends Error {}
export const toPrice = (score) => BigInt(Math.max(1, Math.round(score * 1e6)));

/**
 * The house always quotes the worse of the on-chain price and the live score, plus a small spread. The on-chain price
 * is allowed to move only a little per update, so without this rule anyone could trade against it while it catches up.
 */
export function fillPrice({ side, close, mark, live, market, limits = LIMITS }) {
  const buying = (side === 'long') !== close, ref = buying ? max(mark, live) : min(mark, live);
  const p = buying ? ref + (ref * limits.spreadBps) / BPS + 1n : ref - (ref * limits.spreadBps) / BPS - 1n;
  const band = (mark * (close ? market.maxMoveBps : market.imBps - market.mmBps)) / BPS;
  if (abs(p - mark) <= band) return p;
  if (!close) throw new Refused('This score is moving too fast to open a trade right now. Try again in a minute.');
  return buying ? mark + band : mark - band; // closing always works, at the edge of what the engine allows
}

export class Exchange {
  constructor({ connection, program, deployment, house, oracle, keeper, live, limits = {} }) {
    Object.assign(this, { connection, program: new PublicKey(program), house, oracle, keeper, live, limits: { ...LIMITS, ...limits } });
    this.dex = new PublicKey(deployment.dex); this.cluster = deployment.cluster; this.quotes = new Map(); this.busy = false;
    this.keeperPortfolio = new PublicKey(deployment.keeperPortfolio); this.keeperToken = new PublicKey(deployment.keeperToken);
    this.markets = deployment.markets.map((m) => ({ slug: m.slug, key: new PublicKey(m.market), house: new PublicKey(m.house) }));
    this.bySlug = new Map(this.markets.map((m) => [m.slug, m])); this.state = new Map(); this.slot = 0n;
  }
  async read(keys) { const out = []; for (let i = 0; i < keys.length; i += 100) out.push(...await this.connection.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed')); return out; }
  async refresh() {
    const [slot, accounts] = await Promise.all([this.connection.getSlot('confirmed'), this.read(this.markets.flatMap((m) => [m.key, m.house]))]);
    this.slot = BigInt(slot);
    this.markets.forEach((m, i) => { const [a, b] = [accounts[2 * i], accounts[2 * i + 1]]; if (a && b) this.state.set(m.slug, { ...c.parseMarket(a.data), house: c.parsePortfolio(b.data) }); });
  }
  async send(instructions, signers, units = 200_000) {
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...instructions);
    tx.sign(...signers); return this.confirm(tx.serialize());
  }
  async confirm(raw) {
    const signature = await this.connection.sendRawTransaction(raw, { preflightCommitment: 'confirmed', maxRetries: 5 });
    for (let i = 0; i < 40; i++) {
      const s = (await this.connection.getSignatureStatuses([signature])).value[0];
      if (s?.err) throw Object.assign(new Error('failed'), { transactionError: s.err, signature });
      if (s && s.confirmationStatus !== 'processed') return signature;
      await wait(750);
    }
    throw Object.assign(new Refused('Solana has not confirmed this yet. Check your account before trying again.'), { signature });
  }
  /** One transaction moves every market a step toward its live score. Quiet markets are touched about once a minute to stay fresh. */
  async pushPrices() {
    const ixs = []; let behind = false;
    for (const m of this.markets) {
      const s = this.state.get(m.slug), live = this.live(m.slug);
      if (!s || s.status !== 'active' || !live) continue; // no live score: say nothing, and let the engine's staleness rule protect traders
      const since = this.slot - s.lastUpdate, goal = toPrice(Math.max(1, live.score)), next = c.stepToward(s.price, goal, s.maxMoveBps, 2n < since ? 2n : since);
      const far = abs(goal - s.price) * BPS > s.price * this.limits.quietBps; // a change under 0.05% waits, because every update costs a fee
      if (far && next !== goal) behind = true;
      if (since > 0n && (far || since > 300n)) ixs.push(c.updateOracle(this.program, { market: m.key, oracle: this.oracle.publicKey, price: next }));
    }
    this.behind = behind; // one step per update is all Percolator allows, so the next one should come soon
    for (let i = 0; i < ixs.length; i += 12) await this.send(ixs.slice(i, i + 12), [this.oracle], 60_000);
    return ixs.length;
  }
  async account(owner) {
    const key = await c.portfolioOf(this.program, this.dex, owner), [info] = await this.read([key]);
    return { key, owner, ...(info ? { exists: true, ...c.parsePortfolio(info.data) } : { exists: false, capital: 0n, lockedMm: 0n, mm: 0n, im: 0n, legs: [] }) };
  }
  /** The largest position each side can open right now, in lamports: the house never carries more than it holds, so a score has to nearly double before the house can go broke (`exposure`). */
  room(slug) {
    const s = this.state.get(slug), net = s.house.legs.reduce((n, l) => n + (l.side === 'long' ? l.qty : l.side === 'short' ? -l.qty : 0n), 0n);
    const cap = max(0n, c.equity(s.house, this.marketsByKey())) * this.limits.exposure, held = (c.notional(abs(net), s.price) * (net < 0n ? -1n : 1n)), fit = (x) => max(0n, min(this.limits.maxTrade, (x * 99n) / 100n)); // 1% spare for the spread
    return { long: fit(cap + held), short: fit(cap - held) };
  }
  marketsByKey() { return Object.fromEntries(this.markets.filter((m) => this.state.has(m.slug)).map((m) => [m.key.toBase58(), { ...this.state.get(m.slug), slug: m.slug }])); }
  price(slug, side, close) {
    const s = this.state.get(slug), live = this.live(slug);
    if (!s) throw new Refused('That market is not on-chain yet.');
    if (s.status !== 'active') throw new Refused('This market is being wound down.');
    if (!live && !close) throw new Refused('This meta is not being scored right now, so new trades are paused.');
    if (!close && live.score < this.limits.minScore) throw new Refused(`This meta is too quiet to trade. It needs a score of at least ${this.limits.minScore}.`);
    return fillPrice({ side, close, mark: s.price, live: live ? toPrice(live.score) : s.price, market: s, limits: this.limits });
  }
  /** Prepares a trade for the trader to check and sign first. Nothing is signed by the house here. */
  async quote({ owner, slug, side, notional, close = false }) {
    const m = this.bySlug.get(slug); if (!m) throw new Refused('That market is not on-chain yet.');
    if (side !== 'long' && side !== 'short') throw new Refused('Pick long or short.');
    await this.refresh();
    const user = await this.account(owner), s = this.state.get(slug), held = user.legs.find((l) => l.market.equals(m.key) && l.side !== 'flat');
    if (!user.exists) throw new Refused('Deposit some SOL first.');
    const price = this.price(slug, side, close); let qty;
    if (close) {
      if (!held || held.side !== side) throw new Refused('That position is already closed.');
      qty = held.qty;
    } else {
      if (user.legs.some((l) => !this.markets.some((x) => x.key.equals(l.market)))) throw new Refused('Your account has a position in a market outside CRAZE. Close it there first.');
      if (held && held.side !== side) throw new Refused(`Close your ${held.side} on this meta first.`);
      if (notional < this.limits.minTrade) throw new Refused(`The smallest position is ${Number(this.limits.minTrade) / 1e9} SOL.`);
      if (notional > this.limits.maxTrade) throw new Refused(`The largest position right now is ${Number(this.limits.maxTrade) / 1e9} SOL.`);
      qty = c.qtyFor(notional, price);
      const net = s.house.legs.reduce((n, l) => n + (l.side === 'long' ? l.qty : l.side === 'short' ? -l.qty : 0n), 0n) + (side === 'long' ? -qty : qty);
      const worth = c.equity(s.house, this.marketsByKey());
      if (c.notional(abs(net), s.price) > max(0n, worth) * this.limits.exposure) throw new Refused('This market is full on that side for now. Try a smaller size.');
    }
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    const house = { key: m.house, owner: this.house.publicKey, legs: s.house.legs };
    const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      ...c.tradeWithHouse(this.program, { dex: this.dex, market: m.key, user, house, side, close, qty, price }));
    const id = randomUUID(), now = Date.now();
    for (const [k, q] of this.quotes) if (q.until < now) this.quotes.delete(k);
    if (this.quotes.size > 5000) throw new Refused('Too busy right now. Try again in a moment.');
    this.quotes.set(id, { owner, slug, side, close, price, message: tx.serializeMessage(), until: now + this.limits.quoteMs });
    return { id, tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), price, qty, notional: c.notional(qty, price), until: now + this.limits.quoteMs };
  }
  /** The house signs last, only for a transaction it wrote itself, and only if the price is still fair. */
  async fill(id, raw) {
    const q = this.quotes.get(id); this.quotes.delete(id); // one use, whatever happens
    if (!q || q.until < Date.now()) throw new Refused('That price expired. Try again.');
    const tx = Transaction.from(raw);
    if (!tx.serializeMessage().equals(q.message)) throw new Refused('Your wallet changed the transaction, so it was not sent. Turn off automatic priority fees and try again.');
    await this.refresh();
    const now = this.price(q.slug, q.side, q.close), buying = (q.side === 'long') !== q.close, better = buying ? now - q.price : q.price - now;
    if (better * BPS > q.price * this.limits.moveBps) throw new Refused('The price moved while you were signing. Try again.');
    tx.partialSign(this.house);
    if (!tx.verifySignatures()) throw new Refused('Your signature is missing or wrong.');
    return this.confirm(tx.serialize());
  }
  /** Relays a deposit or withdrawal the trader has already signed. Refuses anything that is not CRAZE's own kind of transaction. */
  async relay(raw) {
    const tx = Transaction.from(raw), ok = new Set([this.program.toBase58(), c.TOKEN_PROGRAM.toBase58(), '11111111111111111111111111111111', ComputeBudgetProgram.programId.toBase58()]);
    if (!tx.instructions.length || tx.instructions.some((i) => !ok.has(i.programId.toBase58()))) throw new Refused('That is not a CRAZE transaction.');
    if ([this.house, this.oracle, this.keeper].some((k) => tx.feePayer?.equals(k.publicKey)) || !tx.verifySignatures()) throw new Refused('Your signature is missing or wrong.');
    return this.confirm(raw);
  }
  /**
   * When the last trader on a side goes bankrupt, the engine closes the other side's contracts too but leaves its empty
   * positions behind, and refuses every new trade (code 115) until they are cleared. Anyone may do that, so we do.
   */
  async clearEmptied(found) {
    const byKey = this.marketsByKey(); let done = 0;
    for (const { pubkey, account } of found) for (const l of c.parsePortfolio(account.data).legs) {
      const m = byKey[l.market.toBase58()]; if (!m || m.status !== 'active' || l.side === 'flat' || (l.side === 'long' ? m.oiLong : m.oiShort) !== 0n) continue;
      try { await this.send([c.refreshLeg(this.program, { dex: this.dex, market: l.market, portfolio: pubkey }), c.closeAtFrozenPrice(this.program, { dex: this.dex, market: l.market, portfolio: pubkey })], [this.keeper]); done++; } catch (e) { console.error('clearing', m.slug, c.explain(e).message); }
    }
    return done;
  }
  portfolios() { return this.connection.getProgramAccounts(this.program, { commitment: 'confirmed', filters: [{ dataSize: c.SIZE.portfolio }, { memcmp: { offset: 24, bytes: this.dex.toBase58() } }] }); }
  /** Closes out accounts below maintenance margin, using the keeper's own account to take over the solvent ones. */
  async liquidateAll() {
    const found = await this.portfolios();
    const byKey = this.marketsByKey(), ours = new Set([this.keeperPortfolio.toBase58(), ...this.markets.map((m) => m.house.toBase58())]); let done = 0, bankrupt = false;
    // Anyone can add a market to an exchange and set its price, so positions there never excuse an account from being checked.
    const people = found.map(({ pubkey, account }) => ({ pubkey, p: c.parsePortfolio(account.data) })).filter((x) => !ours.has(x.pubkey.toBase58())), strange = [...new Set(people.filter(({ p }) => p.legs.some((l) => l.side !== 'flat' && byKey[l.market.toBase58()])).flatMap(({ p }) => p.legs.map((l) => l.market.toBase58())).filter((k) => !byKey[k]))];
    const theirs = Object.fromEntries((strange.length ? await this.read(strange.map((k) => new PublicKey(k))) : []).map((x, i) => [strange[i], x && { ...c.parseMarket(x.data), stranger: true }]));
    for (const { pubkey, p } of people) {
      const at = (l) => byKey[l.market.toBase58()] ?? theirs[l.market.toBase58()], legs = p.legs.filter((l) => l.side !== 'flat'), known = legs.filter((l) => !at(l)?.stranger), mixed = p.legs.some((l) => at(l)?.stranger);
      if (!known.length || p.legs.some((l) => !at(l))) continue;
      const worth = p.legs.reduce((n, l) => { const pnl = l.gain + c.unsettled(l, at(l)); return n + (at(l).stranger ? min(0n, pnl) : pnl); }, p.capital + p.lockedMm), need = legs.reduce((n, l) => { const m = at(l); return n + max((c.notional(l.qty, m.price) * m.mmBps) / BPS, m.minMm); }, 0n);
      if (worth >= need) continue;
      const size = (l) => c.notional(l.qty, at(l).price), leg = known.reduce((a, l) => (size(l) > size(a) ? l : a)), solvent = worth > 0n;
      try {
        // With a stranger's market in the account our sums can be off, so if the engine refuses one way out we try the other.
        await this.liquidateLeg(pubkey, leg, legs, solvent).catch((e) => { if (!mixed) throw e; bankrupt = true; return this.liquidateLeg(pubkey, leg, legs, !solvent); });
        done++; if (!solvent) bankrupt = true;
      } catch (e) { console.error('liquidation', pubkey.toBase58().slice(0, 8), c.explain(e).message); }
    }
    if (bankrupt) await this.refresh();
    await this.clearEmptied(bankrupt ? await this.portfolios() : found);
    return done;
  }
  async liquidateLeg(portfolio, leg, legs, solvent) {
    const market = leg.market, m = this.markets.find((x) => x.key.equals(market)), a = { dex: this.dex, market }, others = legs.map((l) => l.market).filter((k) => !k.equals(market));
    const refresh = others.map((k) => c.refreshLeg(this.program, { dex: this.dex, market: k, portfolio }));
    if (!solvent) return this.send([...refresh, c.liquidate(this.program, { ...a, portfolio, token: this.keeperToken, legMarkets: others })], [this.keeper]);
    const s = this.state.get(m.slug), hold = s.house.legs.filter((l) => l.side !== 'flat').map((l) => c.refreshLeg(this.program, { dex: this.dex, market: l.market, portfolio: m.house })), K = { key: this.keeperPortfolio, owner: this.keeper.publicKey }, H = { key: m.house, owner: this.house.publicKey }, [buyer, seller] = leg.side === 'long' ? [H, K] : [K, H];
    return this.send([...refresh, c.liquidate(this.program, { ...a, portfolio, token: this.keeperToken, taker: { portfolio: K.key, owner: K.owner }, legMarkets: others }), ...hold,
      c.trade(this.program, { ...a, long: buyer.key, longOwner: buyer.owner, short: seller.key, shortOwner: seller.owner, mode: c.MODE.net, qty: leg.qty, price: s.price })], [this.keeper, this.house]);
  }
  async tick() {
    if (this.busy) return; this.busy = true;
    try { await this.refresh(); await this.pushPrices(); await this.refresh(); await this.liquidateAll(); this.healthy = Date.now(); } finally { this.busy = false; }
  }
}
