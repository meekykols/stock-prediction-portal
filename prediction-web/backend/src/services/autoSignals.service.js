import { CryptoConfig, CryptoSignal, StrategyReport } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { runJob } from '../utils/jobRunner.js';
import { initialState, rewardRisk, targetPrices, validateLevels } from '../utils/signalMath.js';
import { STRATEGIES } from '../research/strategies.js';
import { RISK_DEFAULTS } from '../research/run.js';
import { exchange, roundToTick } from './exchanges/index.js';
import { notifySignalSafely, styleOf } from './cryptoSignals.service.js';
import { RESEARCH_COINS } from '../constants/crypto.js';
import { tradedCoins } from './instruments.service.js';
import { newsCheck } from './news.service.js';
import { cryptoSignalWaiting } from './staffAlerts.service.js';

/**
 * Automatic signal generator. Runs the research strategies on live Binance candles, with exactly
 * the code the backtests used (research/strategies.js), so live signals match what was tested:
 *  - evaluated on the candle that just closed; market entry at the current price
 *  - stop `slDist` away, take-profits at the strategy's R multiples, one open signal per coin
 * A strategy in `paper` mode posts staff-only signals, tracked like real ones; `live` ones reach
 * customers. Binance only: it's where the research data came from.
 */

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
export const BAR_MS = { '30m': 30 * MINUTE, '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR };
// Optional, behind the "faster timeframes" switch: every strategy on bars under 4h lost money after
// costs in research so far.
export const FAST_TIMEFRAMES = ['30m', '1h'];
const HISTORY_BARS = 400; // enough for 200-bar averages and 90-day lookbacks
const EXCHANGE = 'binance';

// Strategies that run on plain candles. Funding and order-flow variants need data the live
// candle feed doesn't carry yet.
export const LIVE_STRATEGIES = ['trend_breakout', 'trend_pullback', 'range_reversion', 'time_momentum', 'cross_momentum'];

export const paramsKey = (params) => JSON.stringify(Object.fromEntries(Object.entries(params || {}).sort(([a], [b]) => a.localeCompare(b))));

/** Checks and tidies the strategy list from the console. Throws on anything unknown. */
export function cleanStrategies(list, { allowFast = false } = {}) {
  if (!Array.isArray(list)) throw ApiError.badRequest('strategies must be a list');
  const seen = new Set();
  return list.map((s, i) => {
    const strat = STRATEGIES[s.id];
    if (!strat || !LIVE_STRATEGIES.includes(s.id)) throw ApiError.badRequest(`Strategy ${i + 1}: unknown or not available live (${s.id})`);
    const tfs = strat.timeframes || Object.keys(BAR_MS);
    if (!tfs.includes(s.timeframe) || !BAR_MS[s.timeframe]) throw ApiError.badRequest(`Strategy ${i + 1}: ${strat.name} can't run on ${s.timeframe}`);
    if (FAST_TIMEFRAMES.includes(s.timeframe) && !allowFast) throw ApiError.badRequest(`Strategy ${i + 1}: switch on faster timeframes (30m / 1h) first`);
    const keys = Object.keys(strat.grid[0]);
    const params = {};
    for (const k of keys) {
      const v = Number(s.params?.[k]);
      if (!Number.isFinite(v) || v <= 0) throw ApiError.badRequest(`Strategy ${i + 1}: set ${k} to a positive number`);
      params[k] = v;
    }
    const key = `${s.id}@${s.timeframe}@${paramsKey(params)}`;
    if (seen.has(key)) throw ApiError.badRequest(`Strategy ${i + 1}: listed twice with the same settings`);
    seen.add(key);
    const mode = ['off', 'paper', 'live'].includes(s.mode) ? s.mode : 'paper';
    const maxHoldHours = Math.min(2160, Math.max(1, Number(s.maxHoldHours) || 720));
    return { id: s.id, timeframe: s.timeframe, params, mode, maxHoldHours, ...(s.acknowledgeUnverified && { acknowledgeUnverified: true }) };
  });
}

/** The strategy's verdict on the last closed candle: { side, slDist, maxHoldMs? } or null. Pure. */
export function evaluate(strategy, params, candles, extra = {}) {
  if (candles.length < 2) return null;
  const ctx = strategy.prepare(candles, params, extra);
  const sig = strategy.signal(candles.length - 1, ctx, params);
  return sig && sig.slDist > 0 ? sig : null;
}

/** Entry, stop and take-profits around the current price, on the contract's tick size. Pure. */
export function levelsFor(sig, price, tps, tickSize) {
  const d = sig.side === 'long' ? 1 : -1;
  const tick = (p) => roundToTick(p, tickSize);
  const entry = tick(price);
  const targets = targetPrices({ side: sig.side, entry, slDist: sig.slDist, rs: tps }).map(tick).filter((p) => p > 0);
  const levels = { side: sig.side, entry, sl: tick(entry - d * sig.slDist), tps: targets };
  return targets.length && !validateLevels(levels) ? levels : null;
}

/** The risk limits in force (Admin → Automatic strategies), research defaults otherwise. */
export function riskLimits(config) {
  const r = config?.autoRules || {};
  return {
    maxStopPct: (r.maxStopPct ?? RISK_DEFAULTS.maxStopPct * 100) / 100,
    maxOpen: r.maxOpenPerStrategy ?? RISK_DEFAULTS.maxOpen,
    maxSameSide: r.maxSameSidePerStrategy ?? RISK_DEFAULTS.maxSameSide,
    maxOpenTotal: r.maxOpenTotal ?? 6,
  };
}

/**
 * Which of one strategy's new signals may be posted, given what's already open. Strongest first;
 * a stop further than maxStopPct is never posted; then at most maxOpen open for the strategy,
 * maxSameSide in one direction, and maxOpenTotal across all automatic strategies. Pure.
 */
export function applyLimits(candidates, open, limits) {
  const accepted = [];
  const skipped = [];
  const n = { ...open };
  for (const c of [...candidates].sort((a, b) => b.score - a.score)) {
    let reason = null;
    if (c.stopPct > limits.maxStopPct) reason = `stop ${(c.stopPct * 100).toFixed(1)}% away (limit ${Math.round(limits.maxStopPct * 100)}%)`;
    else if (n.total >= limits.maxOpen) reason = `${limits.maxOpen} already open for this strategy`;
    else if (n[c.side] >= limits.maxSameSide) reason = `${limits.maxSameSide} ${c.side}s already open for this strategy`;
    else if (n.overall >= limits.maxOpenTotal) reason = `${limits.maxOpenTotal} automatic signals already open`;
    if (reason) { skipped.push({ symbol: c.symbol, side: c.side, reason }); continue; }
    accepted.push(c);
    n.total += 1; n[c.side] += 1; n.overall += 1;
  }
  return { accepted, skipped };
}

/** Paper record → may this strategy go live? Pure. */
export function paperVerdict(record, minTrades) {
  if (!record || record.n < minTrades) return { ok: false, reason: `${record?.n ?? 0} closed paper signals with these settings (need ${minTrades})` };
  if (!(record.avgR > 0)) return { ok: false, reason: `paper average is ${record.avgR}R per signal (must be above 0)` };
  return { ok: true };
}

/**
 * The latest saved research verdict for a strategy on a timeframe with these exact settings, or
 * why there isn't one. Pure (given the report).
 */
export function researchVerdict(report, s) {
  const r = report?.results?.find((x) => x.strategy === s.id && x.timeframe === s.timeframe);
  if (!r) return { ok: false, reason: 'not tested in the latest research run' };
  if (paramsKey(r.params) !== paramsKey(s.params)) return { ok: false, reason: `research chose different settings (${Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(', ')})` };
  if (!r.verdict?.pass) return { ok: false, reason: `failed research: ${(r.verdict?.reasons || []).join('; ') || 'did not pass'}` };
  return { ok: true, provisional: Boolean(r.verdict.provisional) };
}

/** Both tests a strategy should pass before customers see it. Pure. */
export function verification(paper, research) {
  const reasons = [paper, research].filter((v) => !v.ok).map((v) => v.reason);
  return { ok: reasons.length === 0, reasons };
}

/** Results of automatic signals by strategy, timeframe, settings and paper/public. */
export async function strategyRecords() {
  const rows = await CryptoSignal.aggregate([
    { $match: { source: 'auto' } },
    {
      $group: {
        _id: { strategy: '$strategy', timeframe: '$timeframe', paramsKey: '$paramsKey', visibility: '$visibility' },
        n: { $sum: { $cond: [{ $eq: ['$status', 'closed'] }, 1, 0] } },
        open: { $sum: { $cond: [{ $in: ['$status', ['pending', 'active']] }, 1, 0] } },
        wins: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'closed'] }, { $gt: ['$resultR', 0] }] }, 1, 0] } },
        totalR: { $sum: { $cond: [{ $eq: ['$status', 'closed'] }, '$resultR', 0] } },
        first: { $min: '$createdAt' },
      },
    },
  ]);
  return rows.map(({ _id, n, open, wins, totalR, first }) => ({
    ..._id, n, open, wins, first,
    winRate: n ? wins / n : null,
    totalR: Math.round(totalR * 100) / 100,
    avgR: n ? Math.round((totalR / n) * 1000) / 1000 : null,
  }));
}

const recordFor = (records, s, visibility) => records.find((r) => r.strategy === s.id && r.timeframe === s.timeframe && r.paramsKey === paramsKey(s.params) && (r.visibility || 'public') === visibility);

/** The console's view: configured strategies with their paper and live records, and what can be added. */
export async function strategiesOverview() {
  const [config, records, coins, report] = await Promise.all([CryptoConfig.getSingleton(), strategyRecords(), tradedCoins(), StrategyReport.findOne().sort({ createdAt: -1 })]);
  const min = config.autoRules?.minPaperTrades ?? 30;
  return {
    minPaperTrades: min,
    fastTimeframes: Boolean(config.autoRules?.fastTimeframes),
    limits: {
      maxStopPct: config.autoRules?.maxStopPct ?? 15,
      maxOpenPerStrategy: config.autoRules?.maxOpenPerStrategy ?? 4,
      maxSameSidePerStrategy: config.autoRules?.maxSameSidePerStrategy ?? 2,
      maxOpenTotal: config.autoRules?.maxOpenTotal ?? 6,
    },
    researchReportAt: report?.createdAt ?? null,
    coins, // from Admin → Instruments
    researchCoins: RESEARCH_COINS,
    strategies: config.strategies.map((s) => {
      const entry = s.toObject ? s.toObject() : s;
      const paper = recordFor(records, entry, 'staff') || null;
      return {
        ...entry,
        name: STRATEGIES[entry.id]?.name,
        description: STRATEGIES[entry.id]?.description,
        tps: STRATEGIES[entry.id]?.tps,
        paper,
        live: recordFor(records, entry, 'public') || null,
        canGoLive: paperVerdict(paper, min),
        research: researchVerdict(report, entry),
        verification: verification(paperVerdict(paper, min), researchVerdict(report, entry)),
      };
    }),
    available: LIVE_STRATEGIES.map((id) => ({
      id, name: STRATEGIES[id].name, description: STRATEGIES[id].description,
      timeframes: (STRATEGIES[id].timeframes || Object.keys(BAR_MS)).filter((tf) => BAR_MS[tf]),
      defaults: STRATEGIES[id].grid[0],
    })),
  };
}

/**
 * Saves the strategy list. Going live (or lowering the paper bar) is for a superadmin only, and
 * going live needs a qualifying paper record with the same settings.
 */
export async function saveStrategies({ strategies, minPaperTrades, fastTimeframes, limits }, user) {
  const config = await CryptoConfig.getSingleton();
  const superadmin = user.role === 'superadmin';
  const allowFast = fastTimeframes === undefined ? Boolean(config.autoRules?.fastTimeframes) : Boolean(fastTimeframes);
  const current = config.strategies.map((s) => (s.toObject ? s.toObject() : s));
  const next = strategies === undefined ? current : cleanStrategies(strategies, { allowFast });
  if (!allowFast && next.some((s) => FAST_TIMEFRAMES.includes(s.timeframe))) {
    throw ApiError.badRequest('Remove or change the 30m / 1h strategies before switching faster timeframes off');
  }
  const min = minPaperTrades === undefined ? config.autoRules?.minPaperTrades ?? 30 : Number(minPaperTrades);
  if (min !== (config.autoRules?.minPaperTrades ?? 30) && !superadmin) throw ApiError.forbidden('Only a superadmin can change the paper-trading requirement');

  // Going live: staff decide. A strategy that hasn't passed research and paper trading may still go
  // live, but only with an explicit acknowledgement; it's recorded and its signals are labelled
  // "unverified" for customers.
  const key = (s) => `${s.id}@${s.timeframe}@${paramsKey(s.params)}`;
  const before = new Map(current.map((s) => [key(s), s]));
  const [records, report] = await Promise.all([strategyRecords(), StrategyReport.findOne().sort({ createdAt: -1 })]);
  for (const s of next) {
    const prev = before.get(key(s));
    const ack = s.acknowledgeUnverified;
    delete s.acknowledgeUnverified;
    if (s.mode !== 'live') continue;
    const v = verification(paperVerdict(recordFor(records, s, 'staff'), min), researchVerdict(report, s));
    if (v.ok) continue; // passed both: no label (also lifts an earlier one)
    if (prev?.mode === 'live' && prev.unverified) { s.unverified = prev.unverified; continue; }
    if (!ack) {
      throw new ApiError(422, `${STRATEGIES[s.id].name} (${s.timeframe}) hasn't passed the tests: ${v.reasons.join('; ')}. Confirm to publish it anyway.`, { reasons: v.reasons, strategy: key(s) }, 'unverified_needs_ack');
    }
    s.unverified = { reasons: v.reasons, by: user._id, at: new Date() };
  }
  if (limits) {
    for (const k of ['maxStopPct', 'maxOpenPerStrategy', 'maxSameSidePerStrategy', 'maxOpenTotal']) {
      if (limits[k] !== undefined) config.set(`autoRules.${k}`, Number(limits[k]));
    }
    if (config.autoRules.maxSameSidePerStrategy > config.autoRules.maxOpenPerStrategy) {
      throw ApiError.badRequest('"Same direction" can\'t be more than "open per strategy"');
    }
  }
  config.strategies = next;
  config.set('autoRules.minPaperTrades', min);
  config.set('autoRules.fastTimeframes', allowFast);
  await config.save();
  return strategiesOverview();
}

/** Closed candles only, oldest first. */
async function closedCandles(ex, symbol, tf, now) {
  const rows = await ex.klines(symbol, tf, { limit: HISTORY_BARS });
  return rows.filter((k) => k.t + BAR_MS[tf] <= now);
}

/**
 * Every half hour (:02 and :32): every strategy whose candle has just closed is evaluated on every
 * coin in the universe. `force` (console "run now") evaluates the last closed candle whenever it
 * closed; the one-signal-per-candle rule still prevents duplicates.
 */
export function runAutoSignals({ force = false, now = Date.now(), ...opts } = {}) {
  return runJob('crypto-auto', opts, async (run) => {
    const config = await CryptoConfig.getSingleton();
    if (!config.enabled) return { skipped: true, note: 'Crypto signals are switched off' };
    if (config.paused.on && (!config.paused.until || config.paused.until > new Date(now))) return { skipped: true, note: 'Signals are paused' };
    if (!config.exchanges?.[EXCHANGE]) return { skipped: true, note: 'Binance is switched off in settings' };

    const due = config.strategies.filter((s) => {
      if (s.mode === 'off' || !BAR_MS[s.timeframe] || !STRATEGIES[s.id]) return false;
      if (FAST_TIMEFRAMES.includes(s.timeframe) && !config.autoRules?.fastTimeframes) return false;
      if (!config.styles[styleOf(s.timeframe)]?.enabled) return false;
      const lastClose = Math.floor(now / BAR_MS[s.timeframe]) * BAR_MS[s.timeframe];
      return force || now - lastClose < 30 * MINUTE; // runs at :02 and :32
    });
    if (!due.length) return { note: 'No strategy candle closed this hour' };

    const ex = exchange(EXCHANGE);
    const listed = await ex.symbols();
    // Coins come from the instrument registry (Admin → Instruments), seeded with the researched 10.
    const wanted = await tradedCoins();
    const coins = wanted.filter((s) => listed.has(s));
    const delisted = wanted.filter((s) => !listed.has(s));
    if (delisted.length) run.errors.push(`Not trading on Binance, skipped: ${delisted.join(', ')}`);
    const candleCache = new Map(); // `${tf}` -> { symbol: candles }
    const candlesFor = async (tf) => {
      if (candleCache.has(tf)) return candleCache.get(tf);
      const out = {};
      for (const symbol of coins) {
        try {
          const rows = await closedCandles(ex, symbol, tf, now);
          // Stale data (exchange lag) would evaluate an old candle: skip the coin this time.
          if (rows.length && rows.at(-1).t + 2 * BAR_MS[tf] > now) out[symbol] = rows;
        } catch (err) {
          run.errors.push(`${symbol} ${tf}: ${err.message}`);
        }
      }
      candleCache.set(tf, out);
      return out;
    };

    let paper = 0;
    let awaiting = 0;
    const blocked = [];
    const limited = [];
    const limits = riskLimits(config);
    const OPEN = ['review', 'pending', 'active'];
    const overallOpen = {
      staff: await CryptoSignal.countDocuments({ source: 'auto', visibility: 'staff', status: { $in: OPEN } }),
      public: await CryptoSignal.countDocuments({ source: 'auto', visibility: { $ne: 'staff' }, status: { $in: OPEN } }),
    };
    for (const s of due) {
      const strat = STRATEGIES[s.id];
      const params = s.params || {};
      const key = paramsKey(params);
      const barMs = BAR_MS[s.timeframe];
      const style = styleOf(s.timeframe);
      const visibility = s.mode === 'live' && config.automatic?.[style] ? 'public' : 'staff';
      // Public signals wait for staff when approval is required (paper signals never need it).
      const review = visibility === 'public' && (config.approval?.required ?? true);
      const data = await candlesFor(s.timeframe);

      // 1. Every coin's signal on the candle that just closed (deduplicated, news-checked).
      const candidates = [];
      for (const [symbol, candles] of Object.entries(data)) {
        try {
          const sig = evaluate(strat, params, candles, { universe: data, symbol, barMs });
          if (!sig) continue;
          const barT = candles.at(-1).t;
          const base = { source: 'auto', strategy: s.id, timeframe: s.timeframe, symbol };
          // One open position per strategy and coin (as in the backtest), one signal per candle.
          if (await CryptoSignal.exists({ ...base, $or: [{ status: { $in: OPEN } }, { barT }] })) continue;
          // News over technicals: clear opposing news blocks the signal.
          const news = await newsCheck(symbol, sig.side);
          if (news?.blocked) {
            blocked.push(`${symbol.replace('USDT', '')} ${sig.side} (${s.id}): ${news.headlines[0]?.title}`);
            continue;
          }
          candidates.push({ symbol, side: sig.side, score: sig.score ?? 0, stopPct: sig.slDist / candles.at(-1).c, sig, barT, base, news });
        } catch (err) {
          run.failed += 1;
          run.errors.push(`${s.id} ${symbol}: ${err.message}`);
        }
      }

      // 2. Risk limits, exactly as the research applied them: strongest signals first.
      const mine = await CryptoSignal.find({ source: 'auto', strategy: s.id, timeframe: s.timeframe, status: { $in: OPEN }, ...(visibility === 'staff' ? { visibility: 'staff' } : { visibility: { $ne: 'staff' } }) }).select('side');
      const { accepted, skipped } = applyLimits(candidates, {
        total: mine.length,
        long: mine.filter((x) => x.side === 'long').length,
        short: mine.filter((x) => x.side === 'short').length,
        overall: overallOpen[visibility],
      }, limits);
      for (const k of skipped) limited.push(`${k.symbol.replace('USDT', '')} ${k.side} (${s.id}): ${k.reason}`);

      // 3. Post what's left.
      for (const c of accepted) {
        const { symbol, sig, barT, base, news } = c;
        try {
          const price = await ex.price(symbol);
          const info = listed.get(symbol);
          const levels = levelsFor(sig, price, strat.tps, info.tickSize);
          if (!levels) continue;
          const at = Date.now();
          const signal = await CryptoSignal.create({
            ...base, params, paramsKey: key, barT, visibility, style, exchange: EXCHANGE, base: info.base,
            ...(visibility === 'public' && s.unverified && { unverified: true }),
            ...(news && { news }),
            entryType: 'market', ...levels, rr: rewardRisk(levels), priceAtPost: price,
            note: `${strat.name}${visibility === 'staff' ? ' (paper)' : ''}`,
            ...initialState({ ...levels, entryType: 'market' }),
            feePct: config.rules.feePct,
            breakeven: config.rules.breakeven,
            lastCandleT: Math.floor(at / MINUTE) * MINUTE,
            maxHoldUntil: new Date(at + (sig.maxHoldMs ?? s.maxHoldHours * HOUR)),
            ...(review
              ? { status: 'review', approval: { state: 'pending' }, events: [{ type: 'proposed', at: new Date(at), price: levels.entry }] }
              : {
                filledAt: new Date(at),
                ...(visibility === 'public' && { approval: { state: 'auto' } }),
                events: [{ type: 'posted', at: new Date(at), price: levels.entry }, { type: 'filled', at: new Date(at), price: levels.entry }],
              }),
          });
          overallOpen[visibility] += 1;
          run.created += 1;
          if (visibility === 'staff') paper += 1;
          if (review) { awaiting += 1; cryptoSignalWaiting(signal).catch(() => {}); }
          else notifySignalSafely(signal, [{ type: 'posted' }]);
        } catch (err) {
          run.failed += 1;
          run.errors.push(`${s.id} ${symbol}: ${err.message}`);
        }
      }
    }
    return { note: `${run.created} signal(s) from ${due.length} strateg${due.length === 1 ? 'y' : 'ies'} on ${coins.length} coins${paper ? ` (${paper} paper)` : ''}${awaiting ? `; ${awaiting} awaiting approval` : ''}${blocked.length ? `; ${blocked.length} blocked by news: ${blocked.join(' | ')}` : ''}${limited.length ? `; ${limited.length} held back by risk limits: ${limited.join(' | ')}` : ''}` };
  });
}
