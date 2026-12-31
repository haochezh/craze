// The craze score, 0 to 100. Every number the site shows comes from here.
export const RULES = { minCoins: 5, coinCap: 0.4, perTenfold: 18, baseMax: 85, heatMax: 15, stepMax: 3 };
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

// No coin may count for more than 40% of its meta's raw volume.
export const cappedVolume = (coins, k, R = RULES) => {
  const v = coins.map(c => c.volume?.[k] || 0), total = v.reduce((a, b) => a + b, 0);
  return v.reduce((a, b) => a + Math.min(b, total * R.coinCap), 0);
};

export const rawScore = (v24, v1, R = RULES) => {
  const base = clamp(R.perTenfold * Math.log10(Math.max(v24, 1) / 100), 0, R.baseMax);
  // heat: is the last hour busier than this meta's own average hour?
  const heat = clamp(20 * Math.log10((v1 * 24 + 1) / (v24 + 1)), -R.heatMax, R.heatMax);
  return { base, heat, score: clamp(base + heat, 0, 100) };
};

// At most three points a minute, so shorter gaps between readings allow proportionally smaller moves.
export const step = (prev, next, minutes = 1, R = RULES) => { const d = R.stepMax * Math.min(1, Math.max(0, minutes)); return prev == null ? next : clamp(next, prev - d, prev + d); };

// The busiest coin's share of a meta's raw 24h volume, 0 to 100.
export const topShare = coins => { const v = coins.map(c => c.volume?.h24 || 0), t = v.reduce((a, b) => a + b, 0); return t ? Math.max(...v) / t * 100 : 0; };
