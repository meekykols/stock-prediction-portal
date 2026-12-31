import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atr, donchian, ema, rsi, sma } from '../src/research/indicators.js';
import { metrics, mulberry32, prepareFunding, randomRun, simulate, verdict } from '../src/research/backtest.js';
import { resample } from '../src/research/data.js';

const H = 3600e3;
const bars = (closes, step = H) => closes.map((c, i) => ({ t: i * step, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c) + 0.5, l: Math.min(c, i ? closes[i - 1] : c) - 0.5, c }));

test('indicators match hand-worked values', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.ok(Number.isNaN(e[1])); assert.equal(e[2], 2); assert.equal(e[3], 3); assert.equal(e[4], 4);
  assert.equal(rsi([1, 2, 3, 4, 5, 6], 3)[5], 100); // only gains
  const a = atr(bars([10, 10, 10, 10]), 3);
  assert.equal(a[2], 1);
  const dc = donchian(bars([1, 5, 3, 2]), 2);
  assert.equal(dc.high[2], 5.5); assert.ok(Number.isNaN(dc.high[1]));
});

test('resample builds complete 1h candles from 15m only', () => {
  const m = 15 * 60e3;
  const c = [0, 1, 2, 3, 4].map((i) => ({ t: i * m, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1 }));
  const h = resample(c, '1h');
  assert.equal(h.length, 1);
  assert.deepEqual(h[0], { t: 0, o: 0, h: 4, l: -1, c: 3.5, v: 4, tb: 0 });
});

const always = { tps: [1, 2], prepare: () => ({}), signal: () => ({ side: 'long', slDist: 1 }) };

test('simulate: next-bar entry, one position at a time, costs and funding', () => {
  // Steady uptrend of +1 per bar: every long reaches TP1 (+1) then TP2 (+2) => 1.5R gross.
  const c = bars(Array.from({ length: 30 }, (_, i) => 100 + i));
  const opts = { from: 0, to: Infinity, barMs: H, maxHoldMs: 48 * H, feePct: 0, slippagePct: 0 };
  const trades = simulate(c, always, {}, opts);
  assert.ok(trades.length > 3);
  assert.ok(trades.every((t) => t.R === 1.5 && t.outcome === 'tp2'));
  for (let k = 1; k < trades.length; k += 1) assert.ok(trades[k].t > trades[k - 1].t + trades[k - 1].bars * H - 1, 'no overlap');
  // Costs: 0.07% per side at ~100 with a 1-point stop = 0.14R
  const costed = simulate(c, always, {}, { ...opts, feePct: 0.0005, slippagePct: 0.0002 });
  assert.ok(Math.abs(costed[0].R - (1.5 - 2 * 0.0007 * c[2].o)) < 0.002);
  // Funding of +0.01% paid by longs during the trade
  const f = prepareFunding([{ t: c[2].t + 1, rate: 0.0001 }]);
  const funded = simulate(c, always, {}, { ...opts, funding: f });
  assert.ok(funded[0].R < 1.5 && Math.abs(funded[0].R - (1.5 - 0.0001 * c[2].o)) < 0.002);
});

test('metrics, verdict and the random baseline are deterministic', () => {
  const m = metrics([{ t: 0, R: 2 }, { t: 1, R: -1 }, { t: 2, R: -1 }, { t: 3, R: 1.5 }]);
  assert.deepEqual([m.n, m.winRate, m.totalR, m.profitFactor, m.maxDrawdownR], [4, 0.5, 1.5, 1.75, 2]);
  const v = verdict({ oos: { n: 10, avgR: 0.01, profitFactor: 1.0 }, is: { avgR: -0.1 }, randomPercentile: 40, coinsPositive: 0.2 });
  assert.equal(v.pass, false); assert.equal(v.reasons.length, 6);
  const c = bars(Array.from({ length: 400 }, (_, i) => 100 + 5 * Math.sin(i / 7)));
  const opts = { from: 0, to: Infinity, barMs: H, maxHoldMs: 24 * H };
  const a = randomRun(c, 20, 1.5, [1, 2], opts, mulberry32(7)).map((t) => t.R);
  const b = randomRun(c, 20, 1.5, [1, 2], opts, mulberry32(7)).map((t) => t.R);
  assert.deepEqual(a, b);
});

test('order-flow filter keeps only signals the taker imbalance agrees with', async () => {
  const { STRATEGIES } = await import('../src/research/strategies.js');
  const s = STRATEGIES.trend_breakout_flow;
  assert.equal(s.grid.length, 3);
  // 260 rising bars (breakouts need 200 bars of trend history); buyers dominate until bar 230, then sellers.
  const c = Array.from({ length: 260 }, (_, i) => ({ t: i * H, o: 100 + i, h: 101.5 + i, l: 99.5 + i, c: 101 + i, v: 10, tb: i < 230 ? 8 : 2 }));
  const p = { ...s.grid[2] };
  const x = s.prepare(c, p, {});
  const fired = [...Array(c.length).keys()].filter((i) => s.signal(i, x, p));
  assert.ok(fired.length > 0, 'some breakouts confirmed');
  assert.ok(fired.every((i) => i < 236), 'no longs once sellers dominate');
});

test('random baseline follows the strategy\'s long/short mix', async () => {
  const { randomRun: rr, mulberry32: prng } = await import('../src/research/backtest.js');
  const c = bars(Array.from({ length: 600 }, (_, i) => 100 + 5 * Math.sin(i / 7)));
  const opts = { from: 0, to: Infinity, barMs: H, maxHoldMs: 6 * H };
  const longs = rr(c, 40, 1.5, [1, 2], { ...opts, longShare: 1 }, prng(3));
  assert.ok(longs.length > 5 && longs.every((t) => t.side === 'long'));
  assert.ok(rr(c, 40, 1.5, [1, 2], { ...opts, longShare: 0 }, prng(3)).every((t) => t.side === 'short'));
});

test('more tests in a run raise the random-beat bar', async () => {
  const { requiredPercentile } = await import('../src/research/backtest.js');
  assert.equal(requiredPercentile(1), 95);
  assert.equal(requiredPercentile(10), 99.5);
  assert.equal(requiredPercentile(4), 98.8);
});

test('holdout: judged only after the other gates; informed strategies must pass it outright', () => {
  const good = { oos: { n: 100, avgR: 0.2, profitFactor: 1.5 }, is: { avgR: 0.1 }, randomPercentile: 99, coinsPositive: 0.8, minPercentile: 98 };
  assert.deepEqual(verdict(good), { pass: true, reasons: [] });
  const pending = verdict({ ...good, holdout: { n: 5, avgR: 1 } });
  assert.equal(pending.pass, true); assert.equal(pending.provisional, true); assert.equal(pending.holdout, 'pending');
  assert.equal(verdict({ ...good, holdout: { n: 30, avgR: -0.1 } }).pass, false);
  assert.equal(verdict({ ...good, holdout: { n: 30, avgR: 0.1 } }).provisional, false);
  assert.equal(verdict({ ...good, informed: true, holdout: { n: 5, avgR: 1 } }).pass, false);
  assert.equal(verdict({ ...good, informed: true, holdout: { n: 30, avgR: 0.1 } }).pass, true);
});

test('time-series momentum goes with the trend on daily bars only', async () => {
  const { STRATEGIES } = await import('../src/research/strategies.js');
  const s = STRATEGIES.time_momentum;
  assert.deepEqual(s.timeframes, ['1d']);
  const up = bars(Array.from({ length: 120 }, (_, i) => 100 + i));
  const p = s.grid[0];
  const x = s.prepare(up, p);
  assert.equal(s.signal(10, x, p), null); // not enough history
  assert.equal(s.signal(100, x, p).side, 'long');
  const down = bars(Array.from({ length: 120 }, (_, i) => 300 - i));
  assert.equal(s.signal(100, s.prepare(down, p), p).side, 'short');
});

test('cross-sectional momentum: weekly ranks, long leaders, short laggards, back-to-back holdings', async () => {
  const { STRATEGIES, momentumRanks } = await import('../src/research/strategies.js');
  const D = 24 * H;
  // Five coins trending at different speeds: A strongest … E weakest (falling).
  const speeds = { A: 0.02, B: 0.01, C: 0, D: -0.005, E: -0.01 };
  const universe = Object.fromEntries(Object.entries(speeds).map(([s, g]) => [s, bars(Array.from({ length: 200 }, (_, i) => 100 * (1 + g) ** i), D)]));
  const ranks = momentumRanks(universe, 30, 7 * D, D);
  const t = [...ranks.keys()].sort((a, b) => a - b).at(-1);
  assert.deepEqual(Object.fromEntries(Object.entries(ranks.get(t)).map(([s, r]) => [s, r.rank])), { A: 1, B: 2, C: 3, D: 4, E: 5 });

  const s = STRATEGIES.cross_momentum;
  const p = { lookback: 30, k: 2, hold: 7, atrMult: 3 };
  const side = (sym) => {
    const x = s.prepare(universe[sym], p, { universe, symbol: sym, barMs: D });
    const fired = [...universe[sym].keys()].map((i) => s.signal(i, x, p)).filter(Boolean);
    return [...new Set(fired.map((f) => f.side))];
  };
  assert.deepEqual(side('A'), ['long']);
  assert.deepEqual(side('C'), []); // middle of the pack: no trade
  assert.deepEqual(side('E'), ['short']);

  // Held a week, then straight into the next week's holding (no missed rebalance).
  const trades = simulate(universe.A, s, p, { from: 0, to: Infinity, barMs: D, maxHoldMs: 30 * D, extra: { universe, symbol: 'A', barMs: D } });
  assert.ok(trades.length >= 15);
  for (let k = 1; k < trades.length; k += 1) assert.equal(trades[k].t - trades[k - 1].t, 7 * D);
});

test('portfolio cap keeps the strongest overlapping trades and respects direction limits', async () => {
  const { capPortfolio } = await import('../src/research/backtest.js');
  const t = (t0, t1, side, score) => ({ t: t0, exitT: t1, side, score, R: 1 });
  const kept = capPortfolio({
    A: [t(0, 10, 'short', 1)], B: [t(0, 10, 'short', 3)], C: [t(0, 10, 'short', 2)], D: [t(5, 8, 'long', 0)], E: [t(10, 12, 'short', 0)],
  }, { maxOpen: 3, maxSameSide: 2 });
  assert.deepEqual(Object.fromEntries(Object.entries(kept).map(([k, v]) => [k, v.length])), { A: 0, B: 1, C: 1, D: 1, E: 1 });
});
