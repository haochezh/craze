// The few trading rules the page works out for itself. The rest comes from the chain. Checked against it by fidelity.mjs.
export const FEE = .001, SPREAD = .0015, MAX_LEV = 15;
/** Where a new position on an otherwise empty account would be liquidated. */
export const freshLiq = (side, score, coll, lev, mm = .025) => { const add = coll * lev, d = (coll - add * (FEE + SPREAD) - add * mm) / (add / score * (side === 'long' ? 1 - mm : 1 + mm)); return side === 'long' ? score - d : score + d; };
