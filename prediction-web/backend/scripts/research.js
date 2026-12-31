/**
 * Crypto strategy research: walk-forward backtests with costs, funding and a random-entry baseline.
 *
 *   npm run research                       # all strategies, 1d/4h/1h/15m, 10 coins, 2020→now (split 2024, holdout from 2026-11-24)
 *   npm run research -- --tf 4h --coins BTCUSDT,ETHUSDT --runs 100
 *   npm run research -- --holdout none     # no holdout: judge on everything after the split (not for decisions)
 *   npm run research -- --no-save --out /path/report.json
 *
 * Saves a StrategyReport (shown in Admin → Crypto signals → Strategy research).
 */
import { parseArgs } from 'node:util';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { StrategyReport } from '../src/models/index.js';
import { runResearch } from '../src/research/run.js';

const { values } = parseArgs({
  options: {
    tf: { type: 'string' }, coins: { type: 'string' }, strategies: { type: 'string' },
    from: { type: 'string' }, split: { type: 'string' }, holdout: { type: 'string' }, out: { type: 'string' }, runs: { type: 'string' }, 'no-save': { type: 'boolean' },
    params: { type: 'string' }, note: { type: 'string' }, 'max-stop': { type: 'string' }, 'max-open': { type: 'string' }, 'max-same-side': { type: 'string' },
  },
});

const report = await runResearch({
  ...(values.tf && { timeframes: values.tf.split(',') }),
  ...(values.coins && { coins: values.coins.split(',') }),
  ...(values.strategies && { strategies: values.strategies.split(',') }),
  ...(values.from && { from: values.from }),
  ...(values.split && { split: values.split }),
  ...(values.holdout && { holdout: values.holdout === 'none' ? null : values.holdout }),
  ...(values.runs && { randomRuns: Number(values.runs) }),
  ...(values.params && { fixedParams: JSON.parse(values.params) }),
  ...(values['max-stop'] && { maxStopPct: Number(values['max-stop']) }),
  ...(values['max-open'] && { maxOpen: Number(values['max-open']) }),
  ...(values['max-same-side'] && { maxSameSide: Number(values['max-same-side']) }),
});
const passed = report.results.filter((r) => r.verdict.pass).map((r) => `${r.strategy}@${r.timeframe}${r.verdict.provisional ? ' (holdout pending)' : ''}`);
if (values.out) {
  const fs = await import('node:fs/promises');
  await fs.writeFile(values.out, JSON.stringify({ ...report, passed }, null, 2));
}
console.log(`\nDone in ${Math.round(report.durationMs / 1000)}s. Passed: ${passed.length ? passed.join(', ') : 'none'}`);
if (!values['no-save']) {
  await connectDB();
  const doc = await StrategyReport.create({ ...report, passed, note: values.note });
  console.log(`Saved report ${doc.id}`);
  await disconnectDB();
}
