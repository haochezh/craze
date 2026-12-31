// Writes src/Cases.antt: prices worked out by the code CRAZE runs, for the proof checker to work out again from the proved rules.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fillPrice, LIMITS } from '../app/chain.mjs';
import { RULES, step, cappedVolume } from '../app/score.mjs';
const market = { maxMoveBps: 100n, imBps: 666n, mmBps: 333n }, bps = LIMITS.spreadBps, M = 1_000_000n, out = [];
for (const [mark, live] of [[50n * M, 50n * M], [64_900_000n, 65_120_311n], [65_120_311n, 64_900_000n], [5n * M, 5_010_007n], [99_999_999n, 100n * M], [12_345_678n, 12_300_001n], [87_654_321n, 88_000_123n]]) {
  out.push(`buy ${bps} ${mark} ${live} ≡ ${fillPrice({ side: 'long', close: false, mark, live, market })}`);
  out.push(`sell ${bps} ${mark} ${live} ≡ ${fillPrice({ side: 'short', close: false, mark, live, market })}`);
}
for (const [before, target] of [[50, 90], [50, 10], [50, 51], [2, 0], [99, 100], [80, 80]]) out.push(`moved 3 ${before} ${target} ≡ ${step(before, target)}`);
for (const [volume, rest] of [[900, 100], [400, 600], [100, 900]]) { const v = [volume, rest].map((h24) => ({ volume: { h24 } })), total = volume + rest, cap = (x) => Math.min(x, total * 0.4); if (cappedVolume(v, 'h24') !== cap(volume) + cap(rest)) throw new Error('cappedVolume changed'); out.push(`counted ${volume} ${total} + counted ${rest} ${total} ≡ ${cappedVolume(v, 'h24')}`); }
for (const [volume, wallets] of [[1_000_000, 5], [2_000, 5], [410_000, 276]]) { const v = [{ volume: { h24: volume }, wallets: { h24: wallets } }], got = cappedVolume(v, 'h24', { ...RULES, coinCap: 1 }); out.push(`believed ${RULES.perWallet} ${volume} ${wallets} ≡ ${got}`); }
export const text = `-- Made by proofs/cases.mjs from the JavaScript that CRAZE runs. Do not edit by hand.
from Prim.Native.Nat use ◌+◌
from std.Path use refl, ◌≡◌
from craze.Rules use believed, buy, counted, larger, moved, sell, smaller
${out.map((line, i) => `
case${i + 1} : ${line}
unfolding believed buy counted larger moved sell smaller
case${i + 1} = refl`).join('\n')}
`;
export const file = fileURLToPath(new URL('./src/Cases.antt', import.meta.url));
if (process.argv[2] === '--write') await writeFile(file, text);
if (process.argv[2] === '--check' && await readFile(file, 'utf8') !== text) { console.error('proofs/src/Cases.antt is out of date. Run: npm run proofs:cases'); process.exit(1); }
