import { candles15m, funding, resample, BAR_MS } from './data.js';
import { atr } from './indicators.js';
import { COSTS, GATES, HOLDOUT_GATES, capPortfolio, metrics, mulberry32, prepareFunding, randomRun, requiredPercentile, simulate, verdict } from './backtest.js';
import { STRATEGIES, TIMEFRAME_STYLE } from './strategies.js';

import { RESEARCH_COINS } from '../constants/crypto.js';

export const DEFAULT_COINS = [...RESEARCH_COINS];
const HOUR = 3600e3;
// Longest a trade may stay open, by timeframe: daily trend trades need weeks to play out.
const MAX_HOLD_MS = { '15m': 24 * HOUR, '30m': 24 * HOUR, '1h': 168 * HOUR, '4h': 168 * HOUR, '1d': 30 * 24 * HOUR };
// The last research runs (phases 2-3) looked at data up to 23 Nov 2026. Everything after it is unseen
// by any decision so far, so it is the holdout: only strategies that pass everything else are scored on it.
export const DEFAULT_HOLDOUT = '2026-11-24';
// Defaults for the live risk limits (CryptoConfig.autoRules uses the same values).
export const RISK_DEFAULTS = { maxStopPct: 0.15, maxOpen: 4, maxSameSide: 2 };

/**
 * Walk-forward research: settings are chosen on [from, split) and judged on [split, holdout).
 * Strategies that pass every gate there are then scored once on [holdout, now): data that no
 * earlier research decision has seen.
 */
export async function runResearch({
  coins = DEFAULT_COINS, from = '2020-01-01', split = '2024-01-01', holdout = DEFAULT_HOLDOUT, timeframes = ['1d', '4h', '1h', '15m'],
  strategies = Object.keys(STRATEGIES), randomRuns = 500, log = console.log,
  fixedParams = null, // e.g. { threshold: 0.0005, atrMult: 1.5 }: no selection, judge these settings only
  // The live generator's risk limits, applied here too so research judges what customers would get.
  maxStopPct = RISK_DEFAULTS.maxStopPct, maxOpen = RISK_DEFAULTS.maxOpen, maxSameSide = RISK_DEFAULTS.maxSameSide,
} = {}) {
  const t0 = Date.now();
  const fromT = Date.parse(`${from}T00:00:00Z`);
  const splitT = Date.parse(`${split}T00:00:00Z`);
  const raw = {};
  const fund = {};
  const fundRows = {};
  for (const s of coins) {
    raw[s] = await candles15m(s, fromT, { log });
    fundRows[s] = await funding(s, fromT);
    fund[s] = prepareFunding(fundRows[s]);
  }
  const to = Math.min(...coins.map((s) => raw[s].at(-1).t));
  const holdoutT = holdout ? Date.parse(`${holdout}T00:00:00Z`) : to + 1;
  const results = [];
  const runsFor = (tf) => strategies.filter((id) => !STRATEGIES[id].timeframes || STRATEGIES[id].timeframes.includes(tf));
  // Every strategy × timeframe judged in this run counts as a try: more tries, higher bar.
  const tests = timeframes.reduce((n, tf) => n + runsFor(tf).length, 0);
  const minPercentile = requiredPercentile(tests);
  log(`${tests} strategy × timeframe tests: each must beat ${minPercentile}% of random runs`);

  for (const tf of timeframes) {
    const style = TIMEFRAME_STYLE[tf];
    const data = Object.fromEntries(coins.map((s) => [s, resample(raw[s], tf)]));
    const atrs = Object.fromEntries(coins.map((s) => [s, atr(data[s], 14)]));
    const base = { barMs: BAR_MS[tf], maxHoldMs: MAX_HOLD_MS[tf], maxStopPct, ...COSTS };
    const cap = (byCoin) => capPortfolio(byCoin, { maxOpen, maxSameSide });
    const period = (a, b) => ({ ...base, from: a, to: b });

    for (const id of runsFor(tf)) {
      const strat = STRATEGIES[id];
      // `universe` and `symbol` let cross-sectional strategies rank each coin against the others.
      const extra = (s) => ({ fundingRows: fundRows[s], universe: data, symbol: s, barMs: BAR_MS[tf] });
      const run = (p, a, b) => cap(Object.fromEntries(coins.map((s) => [s, simulate(data[s], strat, p, { ...period(a, b), funding: fund[s], extra: extra(s) })])));
      const grid = (fixedParams ? [fixedParams] : strat.grid).map((p) => {
        const isTrades = Object.values(run(p, fromT, splitT)).flat();
        return { params: p, is: metrics(isTrades) };
      });
      // Choose on the in-sample years only.
      const chosen = [...grid].sort((a, b) => (b.is.n >= 30) - (a.is.n >= 30) || b.is.totalR - a.is.totalR)[0];
      const oosByCoinTrades = run(chosen.params, splitT, holdoutT);
      const oosTrades = Object.values(oosByCoinTrades).flat();
      const oos = metrics(oosTrades);
      const oosByCoin = Object.fromEntries(Object.entries(oosByCoinTrades).map(([s, tr]) => [s, metrics(tr)]));
      const coinsWithTrades = Object.values(oosByCoin).filter((m) => m.n);
      const coinsPositive = coinsWithTrades.length ? coinsWithTrades.filter((m) => m.totalR > 0).length / coinsWithTrades.length : 0;
      for (const g of grid) g.oos = g === chosen ? oos : metrics(Object.values(run(g.params, splitT, holdoutT)).flat());

      // Random entries with the same count per coin, stop sizing and targets.
      const rng = mulberry32(42);
      const totals = [];
      for (let k = 0; k < randomRuns; k += 1) {
        // Random entries per coin, then the same portfolio limits as the strategy.
        const byCoin = {};
        for (const s of coins) {
          const n = oosByCoin[s].n;
          if (!n) continue;
          const longShare = oosByCoinTrades[s].filter((t) => t.side === 'long').length / n;
          byCoin[s] = randomRun(data[s], n, chosen.params.atrMult, strat.tps, { ...period(splitT, holdoutT), funding: fund[s], atrCache: atrs[s], longShare, ...(strat.holdMs && { maxHoldMs: strat.holdMs(chosen.params, BAR_MS[tf]) }) }, rng);
        }
        totals.push(Object.values(cap(byCoin)).flat().reduce((a, t) => a + t.R, 0));
      }
      totals.sort((a, b) => a - b);
      const randomPercentile = totals.length ? Math.round((totals.filter((x) => x < oos.totalR).length / totals.length) * 1000) / 10 : 0;
      const result = {
        strategy: id, name: strat.name, description: strat.description, timeframe: tf, style, tps: strat.tps,
        params: chosen.params, is: chosen.is, oos, oosByCoin, grid,
        random: { runs: randomRuns, percentile: randomPercentile, median: Math.round(totals[Math.floor(totals.length / 2)] * 100) / 100, p95: Math.round(totals[Math.floor(totals.length * 0.95)] * 100) / 100 },
        coinsPositive: Math.round(coinsPositive * 100) / 100,
      };
      // With fixed settings there is no selection period, so the in-sample gate doesn't apply.
      const judged = { oos, is: fixedParams ? { avgR: 1 } : chosen.is, randomPercentile, coinsPositive, minPercentile, informed: Boolean(strat.informed) };
      result.verdict = verdict(judged);
      if (result.verdict.pass && holdout) {
        // Looked at only now, and only for strategies that cleared everything else.
        result.holdout = metrics(Object.values(run(chosen.params, holdoutT, to + 1)).flat());
        result.verdict = verdict({ ...judged, holdout: result.holdout });
      }
      result.informed = Boolean(strat.informed);
      result.fixedParams = Boolean(fixedParams);
      results.push(result);
      log(`${tf.padEnd(3)} ${strat.name.padEnd(16)} IS ${String(chosen.is.n).padStart(5)} trades avg ${String(chosen.is.avgR).padStart(6)}R | OOS ${String(oos.n).padStart(5)} avg ${String(oos.avgR).padStart(6)}R PF ${oos.profitFactor} total ${oos.totalR}R vs random median ${result.random.median}R (beats ${randomPercentile}%) coins+ ${Math.round(coinsPositive * 100)}% → ${result.verdict.pass ? (result.verdict.provisional ? 'PASS (holdout pending)' : 'PASS') : 'fail'}${result.holdout ? ` | holdout ${result.holdout.n} trades avg ${result.holdout.avgR}R` : ''}`);
    }
  }
  return {
    settings: {
      coins, from, split, holdout, fixedParams, to: new Date(to).toISOString(), timeframes, costs: COSTS, randomRuns, tests,
      risk: { maxStopPct, maxOpen, maxSameSide },
      gates: { ...GATES, minRandomPercentile: minPercentile }, holdoutGates: HOLDOUT_GATES,
      maxHoldHours: Object.fromEntries(timeframes.map((tf) => [tf, MAX_HOLD_MS[tf] / HOUR])),
    },
    results,
    durationMs: Date.now() - t0,
  };
}
