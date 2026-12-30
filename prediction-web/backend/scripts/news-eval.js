/**
 * Accuracy check for the news classifier against hand-made reference labels.
 *
 *   node scripts/news-eval.js                                   # Gemini, model from Admin → News default
 *   node scripts/news-eval.js --model gemini-3.6-flash --batch 10
 *   node scripts/news-eval.js --provider claude --model claude-opus-5-5
 *
 * Labels live in scripts/news-eval/headlines.json. "either" marks a debatable headline: it is left
 * out of the relevance score, but its direction is still checked if the model flags it.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { QuotaError, TransientError, classify } from '../src/services/news/classifiers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: { provider: { type: 'string' }, model: { type: 'string' }, batch: { type: 'string' } } });
const provider = values.provider || 'gemini';
const model = values.model || (provider === 'claude' ? 'claude-opus-5-5' : 'gemini-3.5-flash-lite');
const batchSize = Number(values.batch) || 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const set = JSON.parse(await fs.readFile(path.join(here, 'news-eval/headlines.json'), 'utf8'));
const predictions = new Map();
const t0 = Date.now();
let requests = 0;
for (let i = 0; i < set.headlines.length; i += batchSize) {
  const batch = set.headlines.slice(i, i + batchSize).map((h) => ({ id: h.id, title: h.title, summary: h.summary, sourceName: h.source, publishedAt: h.publishedAt }));
  for (let attempt = 1; ; attempt += 1) {
    try {
      requests += 1;
      const { results } = await classify(provider, model, set.instruments, batch);
      for (const [id, r] of results) predictions.set(id, r);
      break;
    } catch (err) {
      if (err instanceof TransientError && attempt < 5) { console.log(`  busy, retrying in 20 s (${attempt}/4)`); await sleep(20_000); continue; }
      if (err instanceof QuotaError) { console.log(`Stopped: ${err.message}`); break; }
      throw err;
    }
  }
}

// ---------------------------------------------------------------- scoring
const OPPOSITE = { bullish: 'bearish', bearish: 'bullish' };
const s = { tp: 0, fp: 0, fn: 0, tn: 0, missing: 0, impactsChecked: 0, directionRight: 0, severityRight: 0, wrongDirection: [], falseBlocks: [], missedHigh: [], extraSymbols: 0, priceReportsFlagged: [] };
const blocking = (i) => i.severity === 'high' && i.confidence >= 0.6; // the default news-block rule
for (const h of set.headlines) {
  const p = predictions.get(h.id);
  if (!p) { s.missing += 1; continue; }
  const { label } = h;
  if (label.relevant === true) p.relevant ? s.tp += 1 : s.fn += 1;
  if (label.relevant === false) {
    if (p.relevant) { s.fp += 1; if (label.note === 'price report') s.priceReportsFlagged.push(h.title); } else s.tn += 1;
  }
  for (const want of label.impacts) {
    const got = p.impacts.find((i) => i.symbol === want.symbol);
    if (want.severity.includes('high') && !(got && got.severity === 'high')) s.missedHigh.push(h.title);
    if (!got || label.relevant === 'either' && !p.relevant) continue;
    s.impactsChecked += 1;
    if (got.direction === want.direction) s.directionRight += 1;
    if (want.severity.includes(got.severity)) s.severityRight += 1;
    if (OPPOSITE[want.direction] === got.direction) s.wrongDirection.push(`${h.title} (${want.symbol}: model ${got.direction}, reference ${want.direction})`);
  }
  for (const got of p.impacts) {
    const want = label.impacts.find((w) => w.symbol === got.symbol);
    if (!want) s.extraSymbols += 1;
    if (blocking(got) && !(want && want.severity.includes('high'))) s.falseBlocks.push(`${h.title} (${got.symbol} ${got.direction} high ${Math.round(got.confidence * 100)}%)`);
  }
}
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a');
const clear = s.tp + s.fp + s.fn + s.tn;
const report = {
  provider, model, batchSize, requests, seconds: Math.round((Date.now() - t0) / 1000), headlines: set.headlines.length, answered: predictions.size,
  relevance: { clearCases: clear, accuracy: pct(s.tp + s.tn, clear), precision: pct(s.tp, s.tp + s.fp), recall: pct(s.tp, s.tp + s.fn), tp: s.tp, fp: s.fp, fn: s.fn, tn: s.tn },
  impacts: { checked: s.impactsChecked, directionRight: pct(s.directionRight, s.impactsChecked), severityInRange: pct(s.severityRight, s.impactsChecked), extraSymbols: s.extraSymbols },
  newsBlock: { falseBlocks: s.falseBlocks, wrongDirection: s.wrongDirection, missedHigh: s.missedHigh },
  priceReportsFlagged: s.priceReportsFlagged,
};
console.log(JSON.stringify(report, null, 2));
const out = path.join(here, `news-eval/results-${model}-${new Date().toISOString().slice(0, 10)}.json`);
await fs.writeFile(out, JSON.stringify({ report, predictions: Object.fromEntries(predictions) }, null, 1));
console.log(`Saved ${path.relative(process.cwd(), out)}`);
