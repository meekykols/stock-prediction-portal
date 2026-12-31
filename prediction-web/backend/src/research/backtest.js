import { advance, initialState, targetPrices } from '../utils/signalMath.js';
import { atr } from './indicators.js';

/**
 * Backtest engine. Uses the same trade maths as the live tracker (utils/signalMath.js), so a
 * tested strategy is scored exactly like a live signal would be:
 *  - signal on a closed bar, market entry at the next bar's open
 *  - stop and take-profits from the risk distance; equal shares per TP; stop to entry after TP1
 *  - stop assumed first when a bar touches both; time exit at the style's maximum hold
 *  - costs: taker fee + slippage per side, and real funding on positions held across funding times
 *  - one position per coin at a time
 *
 * A signal may set its own `maxHoldMs` (e.g. hold until the next rebalance). A strategy with
 * `reenterOnExitBar` may signal again on the bar its last trade closed, for back-to-back holdings.
 * `opts.maxStopPct` skips signals whose stop is further than that fraction of the price (the live
 * generator applies the same rule), and capPortfolio() limits how many trades are open at once.
 */

export const COSTS = { feePct: 0.0005, slippagePct: 0.0002 }; // per side

const DIR = { long: 1, short: -1 };

/** Funding history as running totals, so the sum over any holding period is two lookups. */
export function prepareFunding(rows) {
  const sorted = [...rows].sort((a, b) => a.t - b.t);
  const ts = sorted.map((r) => r.t);
  const cum = [0];
  for (const r of sorted) cum.push(cum.at(-1) + r.rate);
  return { ts, cum };
}

const countUpTo = (ts, x) => {
  let lo = 0; let hi = ts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= x) lo = mid + 1; else hi = mid; }
  return lo;
};

function fundingR(f, side, entryT, exitT, entry, slDist) {
  const sum = f.cum[countUpTo(f.ts, exitT)] - f.cum[countUpTo(f.ts, entryT)];
  // Positive funding: longs pay. Converted to R via the notional/risk ratio.
  return (-DIR[side] * sum * entry) / slDist;
}

/** Runs one trade from bar `e` (entry at its open). Returns { trade, exitIndex }. */
function runTrade(candles, e, { side, slDist }, tps, opts) {
  const entry = candles[e].o;
  const d = DIR[side];
  const targets = targetPrices({ side, entry, slDist, rs: tps });
  if (!targets.length) return { trade: null, exitIndex: e }; // no reachable target: no trade
  const s = {
    ...initialState({ side, entry, sl: entry - d * slDist, tps: targets, entryType: 'market' }),
    feePct: opts.feePct,
    lastCandleT: candles[e].t - 1,
    maxHoldUntil: new Date(candles[e].t + opts.maxHoldMs),
  };
  const window = candles.slice(e, e + Math.ceil(opts.maxHoldMs / opts.barMs) + 2);
  advance(s, window, { breakeven: true, barMs: opts.barMs });
  if (s.status !== 'closed') return null; // ran out of data
  const exitT = new Date(s.closedAt).getTime();
  const exitIndex = e + window.findIndex((k) => k.t + opts.barMs >= exitT);
  const r = s.resultR + (opts.funding ? fundingR(opts.funding, side, candles[e].t, exitT, entry, slDist) : 0);
  return { trade: { t: candles[e].t, exitT, side, R: Math.round(r * 1000) / 1000, outcome: s.outcome, bars: exitIndex - e + 1 }, exitIndex };
}

/** All trades of a strategy on one coin, entries limited to [from, to). */
export function simulate(candles, strategy, params, opts) {
  const ctx = strategy.prepare(candles, params, opts.extra);
  const trades = [];
  const feePct = (opts.feePct ?? COSTS.feePct) + (opts.slippagePct ?? COSTS.slippagePct);
  for (let i = 1; i < candles.length - 1; i += 1) {
    const e = i + 1;
    if (candles[e].t < opts.from || candles[e].t >= opts.to) continue;
    const sig = strategy.signal(i, ctx, params);
    if (!sig || !(sig.slDist > 0)) continue;
    if (opts.maxStopPct && sig.slDist / candles[i].c > opts.maxStopPct) continue; // stop too far for customers
    const res = runTrade(candles, e, sig, strategy.tps, { ...opts, feePct, maxHoldMs: sig.maxHoldMs ?? opts.maxHoldMs });
    if (!res) break;
    if (!res.trade) continue;
    trades.push({ ...res.trade, score: sig.score ?? 0 });
    i = strategy.reenterOnExitBar ? res.exitIndex - 1 : res.exitIndex; // one position at a time
  }
  return trades;
}

/**
 * Random-entry baseline: the same number of trades, at random bars, same stop sizing (ATR
 * multiple) and take-profits. Directions are random but in the strategy's own long/short mix
 * (`opts.longShare`), so a long-leaning strategy can't "beat random" just by riding a bull market.
 * A strategy has an edge only if it beats most of these.
 */
export function randomRun(candles, count, atrMult, tps, opts, rng) {
  const a = opts.atrCache || atr(candles, 14);
  const idx = [];
  for (let i = 0; i < candles.length; i += 1) if (candles[i].t >= opts.from && candles[i].t < opts.to && !Number.isNaN(a[i - 1])) idx.push(i);
  if (!idx.length || !count) return [];
  const picks = Array.from({ length: count }, () => idx[Math.floor(rng() * idx.length)]).sort((x, y) => x - y);
  const feePct = (opts.feePct ?? COSTS.feePct) + (opts.slippagePct ?? COSTS.slippagePct);
  const trades = [];
  let busyUntil = -1;
  for (const e of picks) {
    if (e <= busyUntil) continue;
    if (opts.maxStopPct && (atrMult * a[e - 1]) / candles[e - 1].c > opts.maxStopPct) continue;
    const res = runTrade(candles, e, { side: rng() < (opts.longShare ?? 0.5) ? 'long' : 'short', slDist: atrMult * a[e - 1] }, tps, { ...opts, feePct });
    if (!res) break;
    if (!res.trade) continue;
    trades.push(res.trade);
    busyUntil = res.exitIndex;
  }
  return trades;
}

/**
 * Portfolio limits, as the live generator applies them: at most `maxOpen` trades open at once and
 * at most `maxSameSide` in one direction (coins that all move with Bitcoin are one bet, not ten).
 * Trades are taken in time order; signals on the same bar compete by `score` (strongest first).
 * Each coin's trades come from its own simulation, so a skipped trade doesn't free the coin for an
 * earlier re-entry: a close, slightly conservative approximation. Pure.
 */
export function capPortfolio(tradesByCoin, { maxOpen = Infinity, maxSameSide = Infinity } = {}) {
  const all = Object.entries(tradesByCoin)
    .flatMap(([coin, trades]) => trades.map((t) => ({ ...t, coin })))
    .sort((a, b) => a.t - b.t || (b.score ?? 0) - (a.score ?? 0));
  const open = [];
  const kept = Object.fromEntries(Object.keys(tradesByCoin).map((c) => [c, []]));
  for (const t of all) {
    for (let k = open.length - 1; k >= 0; k -= 1) if (open[k].exitT <= t.t) open.splice(k, 1);
    if (open.length >= maxOpen || open.filter((o) => o.side === t.side).length >= maxSameSide) continue;
    open.push(t);
    const { coin, ...trade } = t;
    kept[coin].push(trade);
  }
  return kept;
}

/** Deterministic PRNG so reports are reproducible. */
export function mulberry32(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function metrics(trades) {
  const n = trades.length;
  if (!n) return { n: 0, winRate: null, avgR: null, totalR: 0, profitFactor: null, maxDrawdownR: 0, tStat: null, monthsPositive: null };
  const rs = trades.map((t) => t.R);
  const total = rs.reduce((a, b) => a + b, 0);
  const avg = total / n;
  const sd = Math.sqrt(rs.reduce((a, r) => a + (r - avg) ** 2, 0) / Math.max(1, n - 1));
  const gains = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const losses = -rs.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  let peak = 0; let cum = 0; let dd = 0;
  for (const t of [...trades].sort((x, y) => x.t - y.t)) {
    cum += t.R;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  const months = {};
  for (const t of trades) {
    const m = new Date(t.t).toISOString().slice(0, 7);
    months[m] = (months[m] || 0) + t.R;
  }
  const mv = Object.values(months);
  const round = (v, k = 3) => Math.round(v * 10 ** k) / 10 ** k;
  return {
    n,
    winRate: round(rs.filter((r) => r > 0).length / n),
    avgR: round(avg),
    totalR: round(total, 2),
    profitFactor: losses ? round(gains / losses) : null,
    maxDrawdownR: round(dd, 2),
    tStat: sd ? round((avg / sd) * Math.sqrt(n), 2) : null,
    monthsPositive: round(mv.filter((v) => v > 0).length / mv.length),
  };
}

/** The bar a strategy must clear on unseen data before it may run live (on paper first). */
export const GATES = {
  minTrades: 60,
  minAvgR: 0.05,
  minProfitFactor: 1.1,
  minRandomPercentile: 95,
  minCoinsPositive: 0.6,
};

/**
 * Random-beat percentile required when `tests` strategy × timeframe combinations are judged in one
 * run. With 20 tries at the 95th percentile, one lucky pass is expected; this keeps the chance of
 * any false pass near 5% (Bonferroni), capped where the random runs can still resolve it.
 */
export function requiredPercentile(tests) {
  return Math.min(99.5, Math.max(GATES.minRandomPercentile, Math.round((100 - 5 / Math.max(1, tests)) * 10) / 10));
}

/** Holdout: data no research decision has seen. Judged only for strategies that pass the rest. */
export const HOLDOUT_GATES = { minTrades: 20, minAvgR: 0 };

export function holdoutVerdict(h) {
  if (!h || h.n < HOLDOUT_GATES.minTrades) return { state: 'pending', reason: `holdout has ${h?.n ?? 0} trades so far (need ${HOLDOUT_GATES.minTrades} to judge)` };
  if (!(h.avgR > HOLDOUT_GATES.minAvgR)) return { state: 'fail', reason: `lost money on the holdout (${h.avgR}R per trade over ${h.n} trades)` };
  return { state: 'pass' };
}

/**
 * pass: every gate on the unseen period, and the holdout not failed. A pass with the holdout still
 * pending is provisional. `informed`: the strategy was designed after seeing unseen-period results,
 * so that period is not clean evidence and it must pass the holdout outright.
 */
export function verdict({ oos, is, randomPercentile, coinsPositive, minPercentile = GATES.minRandomPercentile, holdout, informed = false }) {
  const reasons = [];
  if (oos.n < GATES.minTrades) reasons.push(`only ${oos.n} trades on unseen data (need ${GATES.minTrades})`);
  if (!(oos.avgR >= GATES.minAvgR)) reasons.push(`average ${oos.avgR}R per trade after costs (need ≥ ${GATES.minAvgR}R)`);
  if (!(oos.profitFactor >= GATES.minProfitFactor)) reasons.push(`profit factor ${oos.profitFactor} (need ≥ ${GATES.minProfitFactor})`);
  if (!(randomPercentile >= minPercentile)) reasons.push(`beat ${randomPercentile}% of random-entry runs (need ≥ ${minPercentile}%)`);
  if (!(coinsPositive >= GATES.minCoinsPositive)) reasons.push(`profitable on ${Math.round(coinsPositive * 100)}% of coins (need ≥ ${GATES.minCoinsPositive * 100}%)`);
  if (!(is.avgR > 0)) reasons.push('not profitable even on the years used to choose its settings');
  if (reasons.length || holdout === undefined) return { pass: reasons.length === 0, reasons };
  const h = holdoutVerdict(holdout);
  if (h.state === 'fail' || (informed && h.state === 'pending')) {
    return { pass: false, reasons: [h.reason + (informed && h.state === 'pending' ? ' — required: this strategy was built after seeing the unseen-period results' : '')], holdout: h.state };
  }
  return { pass: true, provisional: h.state === 'pending', reasons: h.reason ? [h.reason] : [], holdout: h.state };
}
