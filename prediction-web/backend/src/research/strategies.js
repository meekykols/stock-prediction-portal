import { adx, atr, bollinger, donchian, ema, rsi, sma } from './indicators.js';

/**
 * Candidate strategies. Each is a few well-known rules with a deliberately small settings grid:
 * the more knobs a strategy has, the easier it is to fit the past and fail live.
 *
 * `prepare` computes indicators once; `signal(i, ctx)` looks only at bars up to and including i
 * (already closed) and returns { side, slDist } or null. Entry happens at the next bar's open,
 * the stop is slDist away, and take-profits sit at `tps` multiples of that risk.
 */
export const STRATEGIES = {
  trend_breakout: {
    name: 'Trend breakout',
    description: 'Close breaks the highest high (or lowest low) of the last N bars, in the direction of the 200-bar trend. Stop a multiple of ATR away.',
    tps: [1.5, 3],
    grid: [
      { lookback: 20, atrMult: 1.5 }, { lookback: 20, atrMult: 2.5 },
      { lookback: 55, atrMult: 1.5 }, { lookback: 55, atrMult: 2.5 },
    ],
    prepare(c, p) {
      const closes = c.map((k) => k.c);
      return { closes, trend: ema(closes, 200), atr: atr(c, 14), dc: donchian(c, p.lookback) };
    },
    signal(i, x, p) {
      const close = x.closes[i];
      if (Number.isNaN(x.trend[i]) || Number.isNaN(x.atr[i]) || Number.isNaN(x.dc.high[i])) return null;
      // score: how far past the channel the close is, in ATRs (strongest breakouts first under a cap)
      if (close > x.dc.high[i] && close > x.trend[i]) return { side: 'long', slDist: p.atrMult * x.atr[i], score: (close - x.dc.high[i]) / x.atr[i] };
      if (close < x.dc.low[i] && close < x.trend[i]) return { side: 'short', slDist: p.atrMult * x.atr[i], score: (x.dc.low[i] - close) / x.atr[i] };
      return null;
    },
  },

  trend_pullback: {
    name: 'Trend pullback',
    description: 'In an established trend (50 above 200 EMA for longs), buy when RSI recovers through a level after a dip; mirror for shorts.',
    tps: [1.5, 3],
    grid: [
      { trigger: 40, atrMult: 1.5 }, { trigger: 40, atrMult: 2.5 },
      { trigger: 45, atrMult: 1.5 }, { trigger: 45, atrMult: 2.5 },
    ],
    prepare(c) {
      const closes = c.map((k) => k.c);
      return { closes, fast: ema(closes, 50), slow: ema(closes, 200), rsi: rsi(closes, 14), atr: atr(c, 14) };
    },
    signal(i, x, p) {
      if (i < 1 || Number.isNaN(x.slow[i]) || Number.isNaN(x.rsi[i - 1]) || Number.isNaN(x.atr[i])) return null;
      const up = x.fast[i] > x.slow[i] && x.closes[i] > x.slow[i];
      const down = x.fast[i] < x.slow[i] && x.closes[i] < x.slow[i];
      if (up && x.rsi[i - 1] < p.trigger && x.rsi[i] >= p.trigger) return { side: 'long', slDist: p.atrMult * x.atr[i] };
      const t = 100 - p.trigger;
      if (down && x.rsi[i - 1] > t && x.rsi[i] <= t) return { side: 'short', slDist: p.atrMult * x.atr[i] };
      return null;
    },
  },

  range_reversion: {
    name: 'Range reversion',
    description: 'When the market is not trending (low ADX), fade closes outside the Bollinger Bands with RSI stretched.',
    tps: [1, 2],
    grid: [
      { adxMax: 20, atrMult: 1 }, { adxMax: 20, atrMult: 1.5 },
      { adxMax: 25, atrMult: 1 }, { adxMax: 25, atrMult: 1.5 },
    ],
    prepare(c) {
      const closes = c.map((k) => k.c);
      return { closes, bb: bollinger(closes, 20, 2), rsi: rsi(closes, 14), adx: adx(c, 14), atr: atr(c, 14) };
    },
    signal(i, x, p) {
      if (Number.isNaN(x.adx[i]) || Number.isNaN(x.bb.lower[i]) || Number.isNaN(x.atr[i]) || x.adx[i] >= p.adxMax) return null;
      if (x.closes[i] < x.bb.lower[i] && x.rsi[i] < 30) return { side: 'long', slDist: p.atrMult * x.atr[i] };
      if (x.closes[i] > x.bb.upper[i] && x.rsi[i] > 70) return { side: 'short', slDist: p.atrMult * x.atr[i] };
      return null;
    },
  },
};

// Positioning ("fundamental" for futures): extreme funding means one side is crowded and paying
// heavily to stay in. Fade it once price starts turning against the crowd.
STRATEGIES.funding_fade = {
  name: 'Funding fade',
  description: 'When the latest funding rate is extreme (crowded longs or shorts) and price closes back through its 20-bar EMA, trade against the crowd.',
  tps: [1.5, 3],
  grid: [
    { threshold: 0.0005, atrMult: 1.5 }, { threshold: 0.0005, atrMult: 2.5 },
    { threshold: 0.001, atrMult: 1.5 }, { threshold: 0.001, atrMult: 2.5 },
  ],
  prepare(c, p, extra = {}) {
    const closes = c.map((k) => k.c);
    // Latest funding rate known at each bar's close.
    const rows = [...(extra.fundingRows || [])].sort((a, b) => a.t - b.t);
    const rate = new Array(c.length).fill(NaN);
    let j = -1;
    for (let i = 0; i < c.length; i += 1) {
      while (j + 1 < rows.length && rows[j + 1].t <= c[i].t) j += 1;
      if (j >= 0) rate[i] = rows[j].rate;
    }
    return { closes, rate, fast: ema(closes, 20), atr: atr(c, 14) };
  },
  signal(i, x, p) {
    if (i < 1 || Number.isNaN(x.rate[i]) || Number.isNaN(x.fast[i]) || Number.isNaN(x.atr[i])) return null;
    const crossDown = x.closes[i - 1] >= x.fast[i - 1] && x.closes[i] < x.fast[i];
    const crossUp = x.closes[i - 1] <= x.fast[i - 1] && x.closes[i] > x.fast[i];
    if (x.rate[i] >= p.threshold && crossDown) return { side: 'short', slDist: p.atrMult * x.atr[i] };
    if (x.rate[i] <= -p.threshold && crossUp) return { side: 'long', slDist: p.atrMult * x.atr[i] };
    return null;
  },
};

// ---------------------------------------------------------------- order flow (phase 3)
// Binance candles carry taker buy volume: trades where the buyer crossed the spread. The
// imbalance over the last few bars, (aggressive buys − aggressive sells) / volume, from −1 to +1,
// confirms a signal: longs need buyers in control, shorts need sellers.
function takerImbalance(c, bars) {
  const out = new Array(c.length).fill(NaN);
  let buy = 0;
  let vol = 0;
  for (let i = 0; i < c.length; i += 1) {
    buy += c[i].tb ?? NaN;
    vol += c[i].v;
    if (i >= bars) { buy -= c[i - bars].tb ?? NaN; vol -= c[i - bars].v; }
    if (i >= bars - 1 && vol > 0) out[i] = (2 * buy - vol) / vol;
  }
  return out;
}

/**
 * The phase-2 strategy with its in-sample settings, plus an order-flow confirmation. Only the
 * confirmation strength is new, to keep the number of tried combinations small.
 */
function withOrderFlow(baseId, bases) {
  const base = STRATEGIES[baseId];
  return {
    name: `${base.name} + order flow`,
    description: `${base.description} Only taken when the taker imbalance over the last 6 bars agrees (aggressive buyers for longs, sellers for shorts) by at least the set margin.`,
    tps: base.tps,
    grid: bases.flatMap((b) => [0, 0.02, 0.05].map((flowMin) => ({ ...b, flowMin }))),
    prepare(c, p, extra) {
      return { base: base.prepare(c, p, extra), flow: takerImbalance(c, 6) };
    },
    signal(i, x, p) {
      const sig = base.signal(i, x.base, p);
      if (!sig || Number.isNaN(x.flow[i])) return null;
      return (sig.side === 'long' ? x.flow[i] >= p.flowMin : x.flow[i] <= -p.flowMin) ? sig : null;
    },
  };
}

// Settings chosen for each base strategy in the phase-2 run (4h and 1h).
STRATEGIES.trend_breakout_flow = withOrderFlow('trend_breakout', [{ lookback: 20, atrMult: 2.5 }]);
STRATEGIES.trend_pullback_flow = withOrderFlow('trend_pullback', [{ trigger: 40, atrMult: 1.5 }, { trigger: 45, atrMult: 2.5 }]);
STRATEGIES.funding_fade_flow = withOrderFlow('funding_fade', [{ threshold: 0.0005, atrMult: 1.5 }]);

// ---------------------------------------------------------------- daily trend (time-series momentum)
// The best-documented crypto edge: coins that rose over the last weeks or months tend to keep
// rising (and fallers keep falling). Daily bars only: on shorter bars the effect drowns in costs.
// Each trade risks a fixed multiple of ATR, so position size already scales down when volatility is high.
STRATEGIES.time_momentum = {
  name: 'Time-series momentum',
  description: 'Daily bars: trade in the direction of the last N days\' return when price is on the same side of its N-day average, so only established trends are followed. Stop 1.5-2 ATR away, targets at 2R and 4R, closed after 30 days at most.',
  // Was 3-4 ATR stops with 2/4/6R targets: stops of 19-27% that customers can't follow, and most
  // trades ended at the time limit. Re-chosen Dec 2026 on 2020-2023 data only, under the 15% stop
  // limit and portfolio cap.
  tps: [2, 4],
  timeframes: ['1d'],
  grid: [
    { lookback: 30, atrMult: 1.5 }, { lookback: 30, atrMult: 2 },
    { lookback: 90, atrMult: 1.5 }, { lookback: 90, atrMult: 2 },
  ],
  prepare(c, p) {
    const closes = c.map((k) => k.c);
    return { closes, avg: sma(closes, p.lookback), atr: atr(c, 20) };
  },
  signal(i, x, p) {
    if (i < p.lookback || Number.isNaN(x.avg[i]) || Number.isNaN(x.atr[i])) return null;
    const ret = x.closes[i] / x.closes[i - p.lookback] - 1;
    // score: the move over the lookback in units of daily volatility (strongest trends first)
    const score = Math.abs(ret) / (x.atr[i] / x.closes[i]);
    if (ret > 0 && x.closes[i] > x.avg[i]) return { side: 'long', slDist: p.atrMult * x.atr[i], score };
    if (ret < 0 && x.closes[i] < x.avg[i]) return { side: 'short', slDist: p.atrMult * x.atr[i], score };
    return null;
  },
};

// ---------------------------------------------------------------- cross-sectional momentum
// Rank the coins against each other by their return over the last N days. Every week, go long the
// top k and short the bottom k, holding until the next rebalance. Unlike time-series momentum it
// bets on relative strength, so it can make money whether the whole market rises or falls.
// Each holding risks the same multiple of its own ATR, so volatile coins get smaller positions.
const rankCache = new WeakMap(); // universe -> "lookback|period|barMs" -> Map(t -> {symbol: {rank, n}})

/** Ranks at each rebalance bar (the last bar of every period): 1 = strongest return over `lookback` bars. */
export function momentumRanks(universe, lookback, periodMs, barMs) {
  let byKey = rankCache.get(universe);
  if (!byKey) rankCache.set(universe, (byKey = new Map()));
  const key = `${lookback}|${periodMs}|${barMs}`;
  if (byKey.has(key)) return byKey.get(key);
  const closeAt = Object.entries(universe).map(([s, cs]) => [s, new Map(cs.map((k) => [k.t, k.c]))]);
  const times = new Set();
  for (const [, m] of closeAt) for (const t of m.keys()) if ((t + barMs) % periodMs === 0) times.add(t);
  const out = new Map();
  for (const t of times) {
    const rets = [];
    for (const [s, m] of closeAt) {
      const now = m.get(t);
      const past = m.get(t - lookback * barMs);
      if (now > 0 && past > 0) rets.push([s, now / past - 1]); // coins without the full history sit out
    }
    rets.sort((a, b) => b[1] - a[1]);
    out.set(t, Object.fromEntries(rets.map(([s], i) => [s, { rank: i + 1, n: rets.length }])));
  }
  byKey.set(key, out);
  return out;
}

STRATEGIES.cross_momentum = {
  name: 'Cross-sectional momentum',
  description: 'Daily bars, weekly rebalance: rank the coins by their return over the last N days; long the strongest k, short the weakest k, held until the next rebalance. Stop a multiple of ATR away.',
  tps: [3, 6],
  timeframes: ['1d'],
  reenterOnExitBar: true,
  grid: [
    { lookback: 30, k: 2, hold: 7, atrMult: 3 }, { lookback: 30, k: 3, hold: 7, atrMult: 3 },
    { lookback: 90, k: 2, hold: 7, atrMult: 3 }, { lookback: 90, k: 3, hold: 7, atrMult: 3 },
  ],
  holdMs: (p, barMs) => p.hold * barMs,
  prepare(c, p, extra = {}) {
    const periodMs = p.hold * extra.barMs;
    return {
      t: c.map((k) => k.t), atr: atr(c, 20), periodMs, barMs: extra.barMs, symbol: extra.symbol,
      ranks: extra.universe ? momentumRanks(extra.universe, p.lookback, periodMs, extra.barMs) : new Map(),
    };
  },
  signal(i, x, p) {
    if ((x.t[i] + x.barMs) % x.periodMs !== 0 || Number.isNaN(x.atr[i])) return null;
    const r = x.ranks.get(x.t[i])?.[x.symbol];
    if (!r || r.n < 2 * p.k + 1) return null; // too few coins to tell leaders from laggards
    const hold = { slDist: p.atrMult * x.atr[i], maxHoldMs: x.periodMs };
    if (r.rank <= p.k) return { side: 'long', ...hold };
    if (r.rank > r.n - p.k) return { side: 'short', ...hold };
    return null;
  },
};

// The order-flow variants were built after seeing phase-2 unseen-period results, so that period
// isn't clean evidence for them: they must pass the holdout outright.
for (const id of ['trend_breakout_flow', 'trend_pullback_flow', 'funding_fade_flow']) STRATEGIES[id].informed = true;

export const TIMEFRAME_STYLE = { '15m': 'day', '30m': 'day', '1h': 'swing', '4h': 'swing', '1d': 'swing' };
