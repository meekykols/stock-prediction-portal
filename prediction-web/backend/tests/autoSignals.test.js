import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanStrategies, evaluate, levelsFor, paperVerdict, paramsKey } from '../src/services/autoSignals.service.js';
import { STRATEGIES } from '../src/research/strategies.js';
import { simulate } from '../src/research/backtest.js';

const D = 24 * 3600e3;
// A choppy uptrend with pullbacks, so breakouts fire now and then.
const closes = Array.from({ length: 500 }, (_, i) => 100 + i * 0.4 + 12 * Math.sin(i / 9));
const candles = closes.map((c, i) => {
  const o = i ? closes[i - 1] : c;
  return { t: i * D, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 1 };
});

test('live evaluation fires on exactly the candles the backtest traded', () => {
  const strat = STRATEGIES.trend_breakout;
  const params = { lookback: 55, atrMult: 2.5 };
  const trades = simulate(candles, strat, params, { from: 0, to: Infinity, barMs: D, maxHoldMs: 30 * D });
  assert.ok(trades.length >= 2, 'the series produces trades');
  for (const t of trades) {
    const signalBar = t.t / D - 1; // backtest enters at the open after the signal candle
    const sig = evaluate(strat, params, candles.slice(0, signalBar + 1), { barMs: D });
    assert.ok(sig, `signal on candle ${signalBar}`);
    assert.equal(sig.side, t.side);
  }
});

test('levels: stop and targets in R around the price, on the tick size', () => {
  assert.deepEqual(levelsFor({ side: 'long', slDist: 2.5 }, 100.04, [1.5, 3], 0.1), { side: 'long', entry: 100, sl: 97.5, tps: [103.8, 107.5] });
  assert.deepEqual(levelsFor({ side: 'short', slDist: 2 }, 50, [2, 4], 0.01), { side: 'short', entry: 50, sl: 52, tps: [46, 42] });
  // Wide-stop short: the 6R target would be below zero, so it's dropped (the backtest does the same).
  assert.deepEqual(levelsFor({ side: 'short', slDist: 20 }, 100, [2, 4, 6], 0.01), { side: 'short', entry: 100, sl: 120, tps: [60, 20] });
  // A stop smaller than one tick collapses onto the entry: refused.
  assert.equal(levelsFor({ side: 'long', slDist: 0.001 }, 100, [1.5], 0.1), null);
});

test('strategy settings are checked against the strategy', () => {
  const [s] = cleanStrategies([{ id: 'time_momentum', timeframe: '1d', params: { lookback: '30', atrMult: 4, junk: 1 }, mode: 'paper' }]);
  assert.deepEqual(s, { id: 'time_momentum', timeframe: '1d', params: { lookback: 30, atrMult: 4 }, mode: 'paper', maxHoldHours: 720 });
  assert.throws(() => cleanStrategies([{ id: 'time_momentum', timeframe: '4h', params: { lookback: 30, atrMult: 4 } }]), /can't run on 4h/);
  assert.throws(() => cleanStrategies([{ id: 'funding_fade', timeframe: '1d', params: {} }]), /not available live/);
  assert.throws(() => cleanStrategies([{ id: 'trend_breakout', timeframe: '1d', params: { lookback: 55 } }]), /atrMult/);
  const dup = { id: 'trend_breakout', timeframe: '1d', params: { lookback: 55, atrMult: 2.5 } };
  assert.throws(() => cleanStrategies([dup, dup]), /twice/);
  assert.equal(paramsKey({ b: 1, a: 2 }), paramsKey({ a: 2, b: 1 }));
});

test('going live needs enough closed paper signals and a positive average', () => {
  assert.equal(paperVerdict(null, 30).ok, false);
  assert.match(paperVerdict({ n: 12, avgR: 0.4 }, 30).reason, /12 closed paper signals/);
  assert.match(paperVerdict({ n: 40, avgR: -0.02 }, 30).reason, /above 0/);
  assert.equal(paperVerdict({ n: 40, avgR: 0.1 }, 30).ok, true);
});

test('30m and 1h strategies need the faster-timeframes switch', async () => {
  const { cleanStrategies: clean } = await import('../src/services/autoSignals.service.js');
  const s = { id: 'trend_breakout', timeframe: '30m', params: { lookback: 20, atrMult: 1.5 } };
  assert.throws(() => clean([s]), /faster timeframes/);
  assert.throws(() => clean([{ ...s, timeframe: '1h' }]), /faster timeframes/);
  assert.equal(clean([s], { allowFast: true })[0].timeframe, '30m');
});

test('verification: research with the same settings and a qualifying paper record', async () => {
  const { researchVerdict, verification } = await import('../src/services/autoSignals.service.js');
  const s = { id: 'trend_breakout', timeframe: '1d', params: { lookback: 55, atrMult: 2.5 } };
  const report = (pass, params = s.params) => ({ results: [{ strategy: 'trend_breakout', timeframe: '1d', params, verdict: { pass, reasons: pass ? [] : ['beat 99.2% of random-entry runs (need ≥ 99.5%)'] } }] });
  assert.equal(researchVerdict(null, s).reason, 'not tested in the latest research run');
  assert.match(researchVerdict(report(false), s).reason, /failed research: beat 99.2%/);
  assert.match(researchVerdict(report(true, { lookback: 20, atrMult: 2.5 }), s).reason, /different settings/);
  assert.equal(researchVerdict(report(true), s).ok, true);
  const v = verification(paperVerdict({ n: 3, avgR: 1 }, 30), researchVerdict(report(false), s));
  assert.equal(v.ok, false); assert.equal(v.reasons.length, 2);
  assert.equal(verification(paperVerdict({ n: 40, avgR: 0.2 }, 30), researchVerdict(report(true), s)).ok, true);
});

test('risk limits: strongest first, stop too far, per-strategy, per-direction and overall caps', async () => {
  const { applyLimits } = await import('../src/services/autoSignals.service.js');
  const L = { maxStopPct: 0.15, maxOpen: 4, maxSameSide: 2, maxOpenTotal: 6 };
  const c = (symbol, side, score, stopPct = 0.08) => ({ symbol, side, score, stopPct });
  // Nine shorts at once (the 30 Dec case): only the two strongest get through.
  const shorts = ['ADA', 'AVAX', 'BNB', 'BTC', 'DOGE', 'LINK', 'LTC', 'SOL', 'XRP'].map((s, i) => c(s, 'short', i));
  const r = applyLimits(shorts, { total: 0, long: 0, short: 0, overall: 0 }, L);
  assert.deepEqual(r.accepted.map((x) => x.symbol), ['XRP', 'SOL']);
  assert.equal(r.skipped.length, 7);
  assert.match(r.skipped[0].reason, /2 shorts already open/);
  // A wide stop is never posted, whatever its strength.
  assert.match(applyLimits([c('BTC', 'long', 99, 0.22)], { total: 0, long: 0, short: 0, overall: 0 }, L).skipped[0].reason, /stop 22.0% away/);
  // Already 3 open for the strategy: one more, then the strategy cap.
  const mixed = applyLimits([c('A', 'long', 3), c('B', 'short', 2)], { total: 3, long: 1, short: 2, overall: 3 }, L);
  assert.deepEqual([mixed.accepted.map((x) => x.symbol), mixed.skipped.map((x) => x.reason)], [['A'], ['4 already open for this strategy']]);
  // Overall ceiling across strategies.
  assert.match(applyLimits([c('A', 'long', 1)], { total: 0, long: 0, short: 0, overall: 6 }, L).skipped[0].reason, /6 automatic signals already open/);
});
