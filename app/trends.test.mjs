import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTrends, parseNews, coinFor, pick } from './trends.mjs';
test('Google Trends items are read, tagged with metas and sorted by searches', () => {
  const x = parseTrends('<item><title>small</title><ht:approx_traffic>200+</ht:approx_traffic></item><item><title>sam altman &amp; ai</title><ht:approx_traffic>20,000+</ht:approx_traffic><pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate><ht:news_item><ht:news_item_title>A &#39;story&#39;</ht:news_item_title><ht:news_item_url>https://a.com/x</ht:news_item_url><ht:news_item_source>A</ht:news_item_source></ht:news_item></item>');
  assert.equal(x[0].name, 'sam altman & ai'); assert.equal(x[0].searches, 20000); assert.deepEqual(x[0].metas, ['ai']); assert.equal(x[0].headline, "A 'story'"); assert.equal(x[1].url, null);
});
test('news loses the source suffix and unsafe links', () => {
  const x = parseNews('<item><title>Big news - Paper</title><link>https://news.google.com/a</link><source url="https://p.com">Paper</source></item><item><title>bad</title><link>javascript:alert(1)</link></item>');
  assert.deepEqual(x.map((n) => n.title), ['Big news']);
});
test('a search only gets a coin with the same name, and the busiest one', () => {
  const pair = (name, v, dexId = 'pumpswap') => ({ chainId: 'solana', dexId, baseToken: { name, symbol: 'X', address: `${name}${v}pump` }, volume: { h24: v } });
  assert.equal(coinFor('Home Alone', [pair('home alone', 500), pair('HomeAlone', 900), pair('home alone 2', 9e6)]).v24, 900);
  assert.equal(coinFor('Home Alone', [pair('home', 500)]), null);
});
test('one outlet cannot fill the news, and referral spam is dropped', () => {
  const n = (title, source) => ({ title, source });
  assert.deepEqual(pick([n('a', 'X'), n('Referral code 2027', 'Y'), n('b', 'X'), n('c', 'X'), n('d', 'Y')]).map((x) => x.title), ['a', 'b', 'd']);
});
