// The house side of CRAZE on Percolator: posts prices, quotes and countersigns trades, and liquidates.
import { randomUUID } from 'node:crypto';
import { ComputeBudgetProgram, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { MEMO, memo } from './proof.mjs';
export const LIMITS = { spreadBps: 15n, moveBps: 25n, exposure: 1n, minTrade: 5_000_000n, maxTrade: 100_000_000n, minScore: 5, quoteMs: 25_000, quietBps: 5n };
/** Money is in millionths of a dollar, as USDC counts it. */
export const dollars = (x) => `$${(Number(x) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const BPS = 10_000n, abs = (x) => (x < 0n ? -x : x), max = (a, b) => (a > b ? a : b), min = (a, b) => (a < b ? a : b);
/** Bytes a transaction takes on the wire, or more than fits. */
const size = (tx) => { try { return tx.serialize({ requireAllSignatures: false }).length; } catch { return Infinity; } };
/** The fingerprint of the saved scores a price came from, written next to it on Solana. */
const stamped = (stamp, mark) => (stamp?.head ? [new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [], data: Buffer.from(memo(stamp, mark)) })] : []);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const CLAIM = 1_000_000_000n; // test dollars a wallet can have for free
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
  /** `bank` is the key that makes test dollars. Real money has none. `live(slug)` gives { score, at, head }, and `posted` hears about every price update. */
  constructor({ connection, program, deployment, house, oracle, keeper, bank = null, live, posted = null, limits = {} }) {
    Object.assign(this, { connection, program: new PublicKey(program), house, oracle, keeper, bank, live, posted, limits: { ...LIMITS, ...limits } });
    this.dex = new PublicKey(deployment.dex); this.mint = new PublicKey(deployment.mint); this.cluster = deployment.cluster; this.quotes = new Map(); this.busy = false;
    this.keeperPortfolio = new PublicKey(deployment.keeperPortfolio);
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
      if (s && s.confirmationStatus !== 'processed') { this.landed = s.slot ?? null; return signature; }
      await wait(750);
    }
    throw Object.assign(new Refused('Solana has not confirmed this yet. Check your account before trying again.'), { signature });
  }
  /** One transaction moves every market a step toward its live score. Quiet markets are touched about once a minute to stay fresh. */
  async pushPrices() {
    const ixs = [], goes = []; let behind = false, stamp = null;
    for (const m of this.markets) {
      const s = this.state.get(m.slug), live = this.live(m.slug);
      if (!s || s.status !== 'active' || !live) continue; // no live score: say nothing, and let the engine's staleness rule protect traders
      const since = this.slot - s.lastUpdate, goal = toPrice(Math.max(1, live.score)), next = c.stepToward(s.price, goal, s.maxMoveBps, 2n < since ? 2n : since);
      const far = abs(goal - s.price) * BPS > s.price * this.limits.quietBps; // a change under 0.05% waits, because every update costs a fee
      if (far && next !== goal) behind = true;
      if (since > 0n && (far || since > 300n)) { stamp = live; goes.push([m.slug, Number(next) / 1e6]); ixs.push(c.updateOracle(this.program, { market: m.key, oracle: this.oracle.publicKey, price: next })); }
    }
    this.behind = behind; // one step per update is all Percolator allows, so the next one should come soon
    for (let i = 0; i < ixs.length; i += 12) { const signature = await this.send([...stamped(stamp), ...ixs.slice(i, i + 12)], [this.oracle], 80_000); if (stamp?.head) await this.posted?.({ signature, slot: this.landed, n: stamp.n, prices: Object.fromEntries(goes.slice(i, i + 12)) }); }
    return ixs.length;
  }
  async account(owner) {
    const x = await c.findPortfolio(this.program, this.dex, owner, async (k) => (await this.read([k]))[0]?.data ?? null);
    return { key: x.key, n: x.n, owner, exists: x.exists, ...(x.exists ? c.parsePortfolio(x.data) : { capital: 0n, lockedMm: 0n, mm: 0n, im: 0n, legs: [] }) };
  }
  /** Contracts the house holds on a market: positive when it is long. */
  net(s) { return s.house.legs.reduce((n, l) => n + (l.marketId !== s.id ? 0n : l.side === 'long' ? c.contracts(l, s) : -c.contracts(l, s)), 0n); }
  /** The largest position each side can open right now: the house never carries more than it holds, so a score has to nearly double before the house can go broke (`exposure`). */
  room(slug) {
    const s = this.state.get(slug), net = this.net(s);
    const cap = max(0n, c.equity(s.house, this.marketsByKey())) * this.limits.exposure, held = (c.notional(abs(net), s.price) * (net < 0n ? -1n : 1n)), fit = (x) => max(0n, min(this.limits.maxTrade, (x * 99n) / 100n)); // 1% spare for the spread
    return { long: fit(cap + held), short: fit(cap - held) };
  }
  marketsByKey() { return Object.fromEntries(this.markets.filter((m) => this.state.has(m.slug)).map((m) => [m.key.toBase58(), { ...this.state.get(m.slug), slug: m.slug }])); }
  price(slug, side, close) {
    const s = this.state.get(slug), live = this.live(slug);
    if (!s) throw new Refused('That market is not on-chain yet.');
    if (s.status !== 'active') throw new Refused('This market is being wound down.');
    if (!s.price) throw new Refused('This market is about to open. Try again in a moment.');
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
    if (!user.exists) throw new Refused('Deposit some USDC first.');
    const price = this.price(slug, side, close), stamp = this.live(slug); let qty;
    if (close) {
      qty = held?.side === side ? c.contracts(held, s) : 0n;
      if (!qty) throw new Refused('That position is already closed.');
    } else {
      if (user.legs.some((l) => !this.markets.some((x) => x.key.equals(l.market)))) throw new Refused('Your account has a position in a market outside CRAZE. Close it there first.');
      if (held && held.side !== side) throw new Refused(`Close your ${held.side} on this meta first.`);
      if (notional < this.limits.minTrade) throw new Refused(`The smallest position is ${dollars(this.limits.minTrade)}.`);
      if (notional > this.limits.maxTrade) throw new Refused(`The largest position right now is ${dollars(this.limits.maxTrade)}.`);
      qty = c.qtyFor(notional, price);
      const net = this.net(s) + (side === 'long' ? -qty : qty);
      const worth = c.equity(s.house, this.marketsByKey());
      if (c.notional(abs(net), s.price) > max(0n, worth) * this.limits.exposure) throw new Refused('This market is full on that side for now. Try a smaller size.');
    }
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed');
    const house = { key: m.house, owner: this.house.publicKey, legs: s.house.legs };
    const write = (note) => new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      ...note, ...c.tradeWithHouse(this.program, { dex: this.dex, market: m.key, marketId: s.id, user, house, side, close, qty, price }));
    let tx = write(stamped(stamp, s.price)); if (size(tx) > 1232) tx = write([]); // with positions in many markets there is no room for the fingerprint, which is then found through the price updates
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
    const tx = Transaction.from(raw), ok = new Set([this.program.toBase58(), c.TOKEN_PROGRAM.toBase58(), c.ATA_PROGRAM.toBase58(), '11111111111111111111111111111111', ComputeBudgetProgram.programId.toBase58()]);
    if (!tx.instructions.length || tx.instructions.some((i) => !ok.has(i.programId.toBase58()))) throw new Refused('That is not a CRAZE transaction.');
    if ([this.house, this.oracle, this.keeper].some((k) => tx.feePayer?.equals(k.publicKey)) || !tx.verifySignatures()) throw new Refused('Your signature is missing or wrong.');
    return this.confirm(raw);
  }
  /** Test dollars for one wallet, which signs and pays the network fee itself. Real money has no `bank`, so mainnet refuses. */
  async claim(owner, amount = CLAIM) {
    if (!this.bank) throw new Refused('Free dollars are only for trying CRAZE out.');
    const to = c.tokenAccountOf(owner, this.mint), [a, [t]] = await Promise.all([this.account(owner), this.read([to])]);
    if (c.tokensIn(t?.data) + a.capital + a.lockedMm >= amount) throw new Refused(`You already have ${dollars(amount)} or more.`);
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash('confirmed'), tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight })
      .add(c.openTokenAccount({ payer: owner, mint: this.mint }), c.mintTokens({ mint: this.mint, to, authority: this.bank.publicKey, amount }));
    tx.partialSign(this.bank); return { tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), amount };
  }
  refreshOf(x) { return x.legs.length ? [c.refresh(this.program, { dex: this.dex, portfolio: x.key, legs: x.legs })] : []; }
  /**
   * When the last trader on a side goes bankrupt, the engine closes the other side's contracts too but leaves its empty
   * positions behind, and refuses every new trade until they are cleared. Anyone may do that, so we do.
   */
  async clearEmptied(found) {
    const byKey = this.marketsByKey(); let done = 0;
    for (const { pubkey, account } of found) {
      const legs = c.parsePortfolio(account.data).legs;
      for (const l of legs) {
        const m = byKey[l.market.toBase58()]; if (!m || m.status !== 'active' || l.side === 'flat' || c.contracts(l, m) !== 0n) continue;
        try { await this.send([...this.refreshOf({ key: pubkey, legs }), c.clearPosition(this.program, { market: l.market, portfolio: pubkey })], [this.keeper]); done++; } catch (e) { console.error('clearing', m.slug, c.explain(e).message); }
      }
    }
    return done;
  }
  portfolios() { return this.connection.getProgramAccounts(this.program, { commitment: 'confirmed', filters: [{ dataSize: c.SIZE.portfolio }, { memcmp: { offset: 8, bytes: this.dex.toBase58() } }] }); }
  /** Closes out accounts below maintenance margin, using the keeper's own account to take over the solvent ones. */
  async liquidateAll() {
    const found = await this.portfolios();
    const byKey = this.marketsByKey(), ours = new Set([this.keeperPortfolio.toBase58(), ...this.markets.map((m) => m.house.toBase58())]); let done = 0;
    // Anyone can add a market to an exchange and set its price, so positions there never excuse an account from being checked.
    const people = found.map(({ pubkey, account }) => ({ key: pubkey, ...c.parsePortfolio(account.data) })).filter((x) => !ours.has(x.key.toBase58())), strange = [...new Set(people.filter((p) => p.legs.some((l) => l.side !== 'flat' && byKey[l.market.toBase58()])).flatMap((p) => p.legs.map((l) => l.market.toBase58())).filter((k) => !byKey[k]))];
    const theirs = Object.fromEntries((strange.length ? await this.read(strange.map((k) => new PublicKey(k))) : []).map((x, i) => [strange[i], x && { ...c.parseMarket(x.data), stranger: true }]));
    for (const p of people) {
      const at = (l) => byKey[l.market.toBase58()] ?? theirs[l.market.toBase58()], open = p.legs.filter((l) => l.side !== 'flat'), known = open.filter((l) => !at(l)?.stranger);
      if (!known.length || p.legs.some((l) => !at(l))) continue;
      const size = (l) => c.notional(c.contracts(l, at(l)), at(l).price), worth = p.legs.reduce((n, l) => { const pnl = l.gain + c.unsettled(l, at(l)); return n + (at(l).stranger ? min(0n, pnl) : pnl); }, p.capital + p.lockedMm);
      if (worth >= open.reduce((n, l) => n + max((size(l) * at(l).mmBps) / BPS, at(l).minMm), 0n)) continue;
      // The engine has the last word on which positions may go and how, so we try each way out. A refused try costs nothing.
      const ways = known.sort((a, b) => (size(a) < size(b) ? 1 : -1)).map((l) => () => this.takeOver(p, l)), broke = () => this.send([c.closeBankrupt(this.program, { dex: this.dex, portfolio: p.key, legs: p.legs })], [this.keeper]);
      const attempt = async () => { let first = null; for (const way of worth > 0n ? [...ways, broke] : [broke, ...ways]) try { await way(); return null; } catch (e) { first ??= e; if (c.explain(e).code === null) break; } return first; };
      let why = await attempt(); if (why && await this.exposeGains(found, p.legs.filter((l) => at(l).stranger))) why = await attempt();
      if (!why) done++;
      if (why) console.error('liquidation', p.key.toBase58().slice(0, 8), c.explain(why).message);
    }
    if (done) await this.refresh();
    await this.passOn(); await this.clearEmptied(done ? await this.portfolios() : found);
    return done;
  }
  /**
   * The engine counts a gain in any market in full, even one nobody can pay (percolator-lean#484), so a rigged market can hold
   * a liquidation off. Whoever owes that gain is broke, and anyone may close them out: a market with no money left then ends,
   * and its gains stop counting.
   */
  async exposeGains(found, legs) {
    const rigged = new Set(legs.map((l) => l.market.toBase58())); let done = 0; if (!rigged.size) return 0;
    for (const { pubkey, account } of found) {
      const debtor = c.parsePortfolio(account.data); if (!debtor.legs.some((l) => l.side !== 'flat' && rigged.has(l.market.toBase58()))) continue;
      try { await this.send([c.closeBankrupt(this.program, { dex: this.dex, portfolio: pubkey, legs: debtor.legs })], [this.keeper]); done++; } catch { /* not broke */ }
    }
    return done;
  }
  async mine() { return { key: this.keeperPortfolio, owner: this.keeper.publicKey, ...c.parsePortfolio((await this.read([this.keeperPortfolio]))[0].data) }; }
  async takeOver(p, leg) {
    const K = await this.mine();
    return this.send([...this.refreshOf(p), ...this.refreshOf(K), c.takeOver(this.program, { dex: this.dex, market: leg.market, loser: p, taker: K })], [this.keeper]);
  }
  /** Hands what the liquidator took over to the house, which holds the other side of it. */
  async passOn() {
    const open = (await this.mine()).legs.filter((l) => l.side !== 'flat');
    for (const leg of open) {
      const m = this.markets.find((x) => x.key.equals(leg.market)), s = m && this.state.get(m.slug), qty = s ? c.contracts(leg, s) : 0n; if (!qty || s.status !== 'active') continue;
      try { await this.send(c.tradeWithHouse(this.program, { dex: this.dex, market: m.key, marketId: s.id, user: await this.mine(), house: { key: m.house, owner: this.house.publicKey, legs: s.house.legs }, side: leg.side, close: true, qty, price: 0n }), [this.keeper, this.house]); }
      catch (e) { console.error('passing on', m.slug, c.explain(e).message); }
    }
    if (open.length) await this.refresh();
  }
  async tick() {
    if (this.busy) return; this.busy = true;
    try { await this.refresh(); await this.pushPrices(); await this.refresh(); await this.liquidateAll(); this.healthy = Date.now(); } finally { this.busy = false; }
  }
}
