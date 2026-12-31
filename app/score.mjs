// The craze score, 0 to 100. Every number the site shows comes from here.
export const RULES = { minCoins: 5, coinCap: 0.4, perWallet: 500, perTenfold: 18, baseMax: 85, heatMax: 15, stepMax: 3 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export const pumpPairs = pairs => {
  const best = new Map(); // one pool per coin, the busiest, so a coin with several pools is not counted twice
  for (const p of pairs || []) {
    if (p.chainId !== 'solana' || !p.baseToken?.address?.endsWith('pump')) continue;
    const old = best.get(p.baseToken.address);
    if (!old || (p.volume?.h24 || 0) > (old.volume?.h24 || 0)) best.set(p.baseToken.address, p);
  }
  return [...best.values()];
};

const sum = v => v.reduce((a, b) => a + b, 0);
// A few wallets trading back and forth make volume, not a craze: a coin counts for at most $500 per wallet that traded it.
// A coin whose wallets are not known yet counts as one wallet. Readings from before this rule carry no wallets at all.
const believed = (coins, k, R) => coins.map(c => { const v = c.volume?.[k] || 0; return R.perWallet && c.wallets ? Math.min(v, Math.max(1, c.wallets[k] || 0) * R.perWallet) : v; });
// Then no coin may count for more than 40% of what is left in its meta. This is what each coin adds to the score.
export const counted = (coins, k, R = RULES) => { const v = believed(coins, k, R), most = sum(v) * R.coinCap; return v.map(x => Math.min(x, most)); };
export const cappedVolume = (coins, k, R = RULES) => sum(counted(coins, k, R));

export const rawScore = (v24, v1, R = RULES) => {
  const base = clamp(R.perTenfold * Math.log10(Math.max(v24, 1) / 100), 0, R.baseMax);
  // heat: is the last hour busier than this meta's own average hour?
  const heat = clamp(20 * Math.log10((v1 * 24 + 1) / (v24 + 1)), -R.heatMax, R.heatMax);
  return { base, heat, score: clamp(base + heat, 0, 100) };
};

// At most three points a minute, so shorter gaps between readings allow proportionally smaller moves.
export const step = (prev, next, minutes = 1, R = RULES) => { const d = R.stepMax * Math.min(1, Math.max(0, minutes)); return prev == null ? next : clamp(next, prev - d, prev + d); };

// The busiest coin's share of a meta's 24h volume before the 40% cap, 0 to 100.
export const topShare = (coins, R = RULES) => { const v = believed(coins, 'h24', R), t = sum(v); return t ? Math.max(...v) / t * 100 : 0; };
