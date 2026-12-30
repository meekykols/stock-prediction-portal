import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// A fake Gemini endpoint (set before the env module loads).
const server = http.createServer();
await new Promise((r) => server.listen(0, r));
process.env.GEMINI_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.GEMINI_API_KEY = 'test-key';

const { buildMatcher, titleKey } = await import('../src/services/news/keywords.js');
const { parseFeed, gdeltDate } = await import('../src/services/news/sources.js');
const { classify, validateResults, userPrompt } = await import('../src/services/news/classifiers.js');
const { vetoDecision } = await import('../src/services/news.service.js');

const INSTRUMENTS = [
  { assetClass: 'crypto', symbol: 'BTCUSDT', name: 'BTC' },
  { assetClass: 'crypto', symbol: 'ETHUSDT', name: 'ETH' },
  { assetClass: 'forex', symbol: 'EUR_USD', name: 'EUR/USD' },
  { assetClass: 'commodity', symbol: 'WTICO_USD', name: 'Crude oil (WTI)' },
];

test('keyword filter: names, market-wide crypto words, macro drivers, and no false word hits', () => {
  const match = buildMatcher(INSTRUMENTS);
  assert.deepEqual(match('Bitcoin ETF sees record inflows'), ['BTCUSDT']);
  assert.deepEqual(match('ECB holds, Lagarde sounds cautious').sort(), ['EUR_USD']);
  assert.deepEqual(match('OPEC+ agrees deeper output cuts'), ['WTICO_USD']);
  assert.deepEqual(match('Stablecoin bill clears Senate').sort(), ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(match('US inflation comes in hotter than expected'), ['*']);
  assert.deepEqual(match('Weather warning issued for the weekend'), []); // "war" inside "warning"
  assert.deepEqual(match('Local football club signs striker'), []);
  assert.equal(titleKey('Bitcoin  hits $100K!! – CoinDesk'), titleKey('bitcoin hits $100k - coindesk'));
});

test('feed parsing: RSS with CDATA and Atom; GDELT dates', () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>X</title>
    <item><title><![CDATA[Fed signals <b>pause</b>]]></title><link>https://x.test/a</link><pubDate>Tue, 29 Dec 2026 23:36:14 +0000</pubDate><description>&lt;p&gt;Rates on hold&lt;/p&gt;</description></item>
    <item><title>Oil jumps</title><link>https://x.test/b</link></item></channel></rss>`;
  const items = parseFeed(rss, 'X');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Fed signals pause');
  assert.equal(items[0].publishedAt.toISOString(), '2026-12-29T23:36:14.000Z');
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Gold steady</title><link href="https://y.test/1"/><updated>2026-12-30T08:00:00Z</updated></entry></feed>`;
  assert.deepEqual(parseFeed(atom, 'Y').map((i) => i.url), ['https://y.test/1']);
  assert.equal(gdeltDate('20261229T230000Z').toISOString(), '2026-12-29T23:00:00.000Z');
});

test('model output is checked: unknown ids and symbols, bad enums and out-of-range confidence', () => {
  const raw = { results: [
    { id: 'a', relevant: true, reason: 'ok', impacts: [
      { symbol: 'BTCUSDT', direction: 'bullish', severity: 'high', confidence: 1.7, horizon: 'days' },
      { symbol: 'DOGEUSDT', direction: 'bullish', severity: 'high', confidence: 0.9, horizon: 'days' }, // not traded
      { symbol: 'ETHUSDT', direction: 'up', severity: 'high', confidence: 0.9, horizon: 'days' }, // bad enum
    ] },
    { id: 'b', relevant: true, reason: 'nothing valid', impacts: [] },
    { id: 'zzz', relevant: true, reason: 'not asked', impacts: [] },
  ] };
  const out = validateResults(raw, ['a', 'b'], ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(out.get('a').impacts, [{ symbol: 'BTCUSDT', direction: 'bullish', severity: 'high', confidence: 1, horizon: 'days' }]);
  assert.equal(out.get('b').relevant, false); // relevant needs at least one valid impact
  assert.equal(out.has('zzz'), false);
  assert.match(userPrompt(INSTRUMENTS, [{ id: 'a', title: 'T', sourceName: 'S', publishedAt: 'P' }]), /EUR_USD: EUR\/USD \(forex pair: bullish = first currency strengthens\)/);
});

test('news over technicals: strong opposing news blocks, weak or supporting news does not', () => {
  const item = (direction, severity, confidence) => ({ title: `${direction} ${severity}`, url: 'u', classification: { impacts: [{ symbol: 'BTCUSDT', direction, severity, confidence }] } });
  const cfg = { minSeverity: 'high', minConfidence: 0.6 };
  assert.equal(vetoDecision([item('bearish', 'high', 0.8)], 'BTCUSDT', 'long', cfg).blocked, true);
  assert.equal(vetoDecision([item('bearish', 'high', 0.8)], 'BTCUSDT', 'short', cfg).blocked, false);
  assert.equal(vetoDecision([item('bearish', 'medium', 0.9)], 'BTCUSDT', 'long', cfg).blocked, false);
  assert.equal(vetoDecision([item('bearish', 'medium', 0.9)], 'BTCUSDT', 'long', { ...cfg, minSeverity: 'medium' }).blocked, true);
  assert.equal(vetoDecision([item('bearish', 'high', 0.4)], 'BTCUSDT', 'long', cfg).blocked, false);
  const mixed = vetoDecision([item('bullish', 'high', 0.9), item('bearish', 'high', 0.7)], 'BTCUSDT', 'long', cfg);
  assert.deepEqual([mixed.blocked, mixed.opposing, mixed.supporting], [true, 1, 1]);
});

test('Gemini request: documented JSON format, key header, fallback to the older fields on a 400', async () => {
  const seen = [];
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = JSON.parse(body);
      seen.push({ url: req.url, key: req.headers['x-goog-api-key'], config: json.generationConfig });
      if (json.generationConfig.responseFormat) { // pretend this API version doesn't know it yet
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'Unknown name "responseFormat"' } }));
      }
      const text = JSON.stringify({ results: [{ id: 'h1', relevant: true, reason: 'Fed cut helps risk assets', impacts: [{ symbol: 'BTCUSDT', direction: 'bullish', severity: 'high', confidence: 0.7, horizon: 'days' }] }] });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 80 } }));
    });
  });
  const { results, usage } = await classify('gemini', 'gemini-3.6-flash', INSTRUMENTS, [{ id: 'h1', title: 'Fed cuts rates', sourceName: 'X', publishedAt: '2026-12-30T00:00:00Z' }]);
  assert.equal(seen[0].url, '/models/gemini-3.6-flash:generateContent');
  assert.equal(seen[0].key, 'test-key');
  assert.equal(seen[0].config.responseFormat.text.mimeType, 'APPLICATION_JSON');
  assert.equal(seen[1].config.responseMimeType, 'application/json');
  assert.equal(results.get('h1').impacts[0].direction, 'bullish');
  assert.deepEqual(usage, { inputTokens: 900, outputTokens: 80 });
  server.close();
});

test('Claude is not used without its key', { skip: Boolean(process.env.ANTHROPIC_API_KEY) && 'a real key is configured' }, async () => {
  await assert.rejects(classify('claude', 'claude-opus-5-5', INSTRUMENTS, [{ id: 'x', title: 't' }]), /ANTHROPIC_API_KEY is not set/);
});
