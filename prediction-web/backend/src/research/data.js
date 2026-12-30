import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getJson } from '../services/exchanges/http.js';
import { env } from '../config/env.js';

/**
 * Historical Binance USDⓈ-M futures data for research, cached on disk (backend/.cache/market).
 * 15-minute candles are downloaded once; 1h, 4h and 1d are built from them (UTC days). Funding history is
 * downloaded too, so backtests can charge it on positions held across funding times.
 */
const CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.cache/market');
const MIN15 = 15 * 60e3;
export const BAR_MS = { '15m': MIN15, '30m': 2 * MIN15, '1h': 60 * 60e3, '4h': 4 * 60 * 60e3, '1d': 24 * 60 * 60e3 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Exchange request with retries; research runs make hundreds of calls and one blip shouldn't end them. */
async function fetchRetry(url, params, attempts = 4) {
  for (let k = 1; ; k += 1) {
    try {
      return await getJson(url, params);
    } catch (err) {
      if (k >= attempts) throw err;
      await sleep(1000 * 2 ** k);
    }
  }
}

async function readCache(name) {
  try { return JSON.parse(await fs.readFile(path.join(CACHE, name), 'utf8')); } catch { return null; }
}
async function writeCache(name, data) {
  await fs.mkdir(CACHE, { recursive: true });
  await fs.writeFile(path.join(CACHE, name), JSON.stringify(data));
}

/**
 * A cache that starts after `from` is only incomplete if the exchange has older data: coins listed
 * after `from` always start late. One small request tells which (on failure, keep the cache).
 */
async function startsLate(firstCachedT, fetchFirstT) {
  try {
    const t = await fetchFirstT();
    return t != null && t < firstCachedT;
  } catch {
    return false;
  }
}

/** 15-minute candles from `from` to now, extending the cache incrementally. */
export async function candles15m(symbol, from, { log = () => {} } = {}) {
  // v2 rows also keep taker buy volume (aggressive buyers), for order-flow research.
  const name = `binance_${symbol}_15m_v2.json`;
  let rows = (await readCache(name)) || [];
  if (rows.length && rows[0][0] > from && await startsLate(rows[0][0], async () => (await getJson(`${env.exchanges.binance}/fapi/v1/klines`, { symbol, interval: '15m', startTime: from, limit: 1 }))[0]?.[0])) {
    rows = []; // the exchange has older candles than the cache: rebuild
  }
  let start = rows.length ? rows.at(-1)[0] + MIN15 : from;
  const now = Date.now();
  let calls = 0;
  while (start + MIN15 <= now) {
    let batch;
    try {
      batch = await fetchRetry(`${env.exchanges.binance}/fapi/v1/klines`, { symbol, interval: '15m', startTime: start, limit: 1500 });
    } catch (err) {
      if (!rows.length) throw err;
      log(`${symbol}: couldn't update from Binance (${err.message}); using cached candles up to ${new Date(rows.at(-1)[0]).toISOString()}`);
      break;
    }
    calls += 1;
    if (!batch.length) break;
    for (const k of batch) if (k[0] + MIN15 <= now) rows.push([k[0], +k[1], +k[2], +k[3], +k[4], +k[5], +k[9]]);
    start = batch.at(-1)[0] + MIN15;
    if (calls % 20 === 0) { log(`${symbol}: ${rows.length} candles…`); await writeCache(name, rows); }
    await sleep(120); // stay far below Binance's request-weight limit
    if (batch.length < 1500) break;
  }
  if (calls) await writeCache(name, rows);
  return rows.filter((r) => r[0] >= from).map(([t, o, h, l, c, v, tb]) => ({ t, o, h, l, c, v, tb }));
}

/** Builds 1h / 4h candles from 15-minute ones (only complete buckets). */
export function resample(candles, timeframe) {
  const size = BAR_MS[timeframe];
  if (size === MIN15) return candles;
  const per = size / MIN15;
  const out = [];
  let bucket = null;
  for (const k of candles) {
    const t = Math.floor(k.t / size) * size;
    if (!bucket || bucket.t !== t) {
      if (bucket && bucket.n === per) out.push(bucket);
      bucket = { t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v, tb: k.tb ?? 0, n: 1 };
    } else {
      bucket.h = Math.max(bucket.h, k.h);
      bucket.l = Math.min(bucket.l, k.l);
      bucket.c = k.c;
      bucket.v += k.v;
      bucket.tb += k.tb ?? 0;
      bucket.n += 1;
    }
  }
  if (bucket && bucket.n === per) out.push(bucket);
  return out.map(({ n, ...k }) => k); // eslint-disable-line no-unused-vars
}

/** Funding rate history: [{t, rate}] — positive rates mean longs pay shorts. */
export async function funding(symbol, from) {
  const name = `binance_${symbol}_funding.json`;
  let rows = (await readCache(name)) || [];
  if (rows.length && rows[0].t > from + 8 * 3600e3 && await startsLate(rows[0].t, async () => (await getJson(`${env.exchanges.binance}/fapi/v1/fundingRate`, { symbol, startTime: from, limit: 1 }))[0]?.fundingTime)) {
    rows = [];
  }
  let start = rows.length ? rows.at(-1).t + 1 : from;
  let calls = 0;
  for (;;) {
    let batch;
    try {
      batch = await fetchRetry(`${env.exchanges.binance}/fapi/v1/fundingRate`, { symbol, startTime: start, limit: 1000 });
    } catch (err) {
      if (!rows.length) throw err;
      break; // keep the cached history
    }
    calls += 1;
    if (!batch.length) break;
    rows.push(...batch.map((f) => ({ t: f.fundingTime, rate: +f.fundingRate })));
    start = batch.at(-1).fundingTime + 1;
    await sleep(120);
    if (batch.length < 1000) break;
  }
  if (calls) await writeCache(name, rows);
  return rows.filter((r) => r.t >= from);
}
