import axios from 'axios';
import { env } from '../config/env.js';
import { CryptoConfig, MarketMetric } from '../models/index.js';
import { runJob } from '../utils/jobRunner.js';

/**
 * Daily collector for paid market data. Each run stores whatever the plan allows (CryptoQuant
 * Basic: the last 30 days of daily market data), so history accumulates in our database.
 * Shown to staff on the crypto dashboard; usable for research once enough history exists.
 */

const CQ_BASE = 'https://api.cryptoquant.com/v1';
const CQ_METRICS = [
  // [path, params, assets]
  ['market-data/funding-rates', { exchange: 'all_exchange' }, ['btc', 'eth']],
  ['market-data/open-interest', { exchange: 'all_exchange' }, ['btc', 'eth']],
  ['market-data/liquidations', { exchange: 'all_exchange' }, ['btc', 'eth']],
  ['market-data/taker-buy-sell-stats', { exchange: 'all_exchange' }, ['btc', 'eth']],
  ['market-data/coinbase-premium-index', {}, ['btc']],
];
const CQ_GAP_MS = 6500; // Basic plan: 10 requests per minute

export function dataSourceStatus(config) {
  return {
    cryptoquant: { enabled: Boolean(config.dataSources?.cryptoquant?.enabled), keyConfigured: Boolean(env.dataSources.cryptoquantKey) },
    coinglass: {
      enabled: Boolean(config.dataSources?.coinglass?.enabled),
      keyConfigured: Boolean(env.dataSources.coinglassKey),
      // Wired up once a key is available to test the endpoints and plan against.
      integrated: false,
    },
  };
}

async function cqGet(path, params) {
  const { data } = await axios.get(`${CQ_BASE}/${path}`, {
    params: { window: 'day', limit: 1000, ...params },
    headers: { Authorization: `Bearer ${env.dataSources.cryptoquantKey}` },
    timeout: 20_000,
    validateStatus: () => true,
  });
  if (data?.status?.code !== 200) throw new Error(data?.status?.description || 'CryptoQuant request failed');
  return data.result?.data || [];
}

export function collectMarketData(opts = {}) {
  return runJob('market-data', opts, async (run) => {
    const config = await CryptoConfig.getSingleton();
    const status = dataSourceStatus(config);
    const notes = [];
    if (!status.cryptoquant.enabled) notes.push('CryptoQuant is switched off');
    else if (!status.cryptoquant.keyConfigured) notes.push('CryptoQuant key missing (CRYPTOQUANT_API_KEY)');
    else {
      let first = true;
      for (const [path, params, assets] of CQ_METRICS) {
        for (const asset of assets) {
          if (!first) await new Promise((r) => setTimeout(r, opts.gapMs ?? CQ_GAP_MS));
          first = false;
          const metric = path.split('/').pop();
          try {
            const rows = await cqGet(`${asset}/${path}`, params);
            const ops = rows.filter((row) => row.date).map(({ date, datetime, ...values }) => ({
              updateOne: { filter: { source: 'cryptoquant', asset, metric, date: date.slice(0, 10) }, update: { $set: { values } }, upsert: true },
            }));
            if (ops.length) await MarketMetric.bulkWrite(ops);
            run.created += ops.length;
          } catch (err) {
            run.failed += 1;
            run.errors.push(`${asset} ${metric}: ${err.message}`);
          }
        }
      }
    }
    if (status.coinglass.enabled) notes.push(status.coinglass.keyConfigured ? 'CoinGlass key found: integration to be wired next' : 'CoinGlass is on but COINGLASS_API_KEY is missing');
    return { note: [`${run.created} daily values stored`, ...notes].join('; ') };
  });
}

/** Series for the staff dashboard: one row per date with every metric's values. */
export async function marketSeries({ asset = 'btc', days = 90 } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const rows = await MarketMetric.find({ source: 'cryptoquant', asset, date: { $gte: since } }).sort({ date: 1 }).lean();
  const byDate = new Map();
  for (const r of rows) {
    const d = byDate.get(r.date) || { date: r.date };
    for (const [k, v] of Object.entries(r.values)) d[`${r.metric}.${k}`] = v;
    byDate.set(r.date, d);
  }
  const first = await MarketMetric.findOne({ source: 'cryptoquant' }).sort({ date: 1 }).select('date').lean();
  return { asset, firstDate: first?.date ?? null, series: [...byDate.values()] };
}
