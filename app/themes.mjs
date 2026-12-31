// Metas we follow ourselves, because they are running on pump.fun before anyone lists them. To add one, add a line.
// `find` is what we search DexScreener for. `is` decides, on a coin's name or ticker, whether it belongs.
export const THEMES = {
  christmas: { name: 'Christmas', about: 'Santa, Rudolph, the Grinch and every other Christmas coin', find: ['christmas', 'merry christmas', 'christmas inu', 'xmas', 'santa', 'santa inu', 'rudolph', 'reindeer', 'grinch', 'snowman', 'frosty', 'gingerbread', 'jingle', 'elf', 'trenchmas', 'pumpmas'], is: /christmas|xmas|santa|rudolph|reindeer|grinch|snowman|frosty|gingerbread|jingle|\belf\b|(trench|pump|ponz)mas\b/i },
  kekius: { name: 'Kekius', about: 'Kekius Maximus and the kek coins around him', find: ['kek', 'kekius', 'kekius maximus'], is: /\bkek/i },
  'math-balls': { name: 'Math Balls', about: 'Exponential ball, logarithmic ball and their copies', find: ['ball', 'x ball', 'math ball', 'exponential ball', 'logarithmic ball', 'trigonometric ball'], is: /(exponential|logarithmic|trig|cubic|quadratic|linear|parabol|math|polynomial|hyperbol|integral|x\)|ˣ).*ball/i },
  'new-year': { name: 'New Year', about: 'New year, new me, new coin', find: ['new year', 'happy new year', 'new year new me', 'nynm', '2027'], is: /new year|\bnynm\b|\b2027\b/i },
  bagworkers: { name: 'Bagworkers', about: 'The bagworker and bagholder coins', find: ['bagworker', 'the bagworker', 'bagholder', 'the bagholder'], is: /bagwork|baghold/i },
};
const SLUR = /n[i1!]gg|f[a4@]gg?[o0]t|k[i1]ke|tr[a4]nn|r[e3]tard|ch[i1]nk\b|sp[i1]c\b/i, MONTH = 30 * 864e5;
/** Only coins from the last month count, so an old coin with a seasonal name can't carry a new meta. */
export const belongs = (t, p, now) => [p.baseToken?.name, p.baseToken?.symbol].some((s) => t.is.test(s ?? '')) && !SLUR.test(`${p.baseToken?.name} ${p.baseToken?.symbol}`) && now - p.pairCreatedAt < MONTH;
