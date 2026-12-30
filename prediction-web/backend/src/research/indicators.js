/**
 * Technical indicators over arrays (oldest first). Values before an indicator has enough data
 * are NaN. Wilder smoothing is used for ATR, RSI and ADX, as in most charting platforms.
 */

export function ema(values, n) {
  const out = new Array(values.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (i < n) {
      sum += values[i];
      if (i === n - 1) { prev = sum / n; out[i] = prev; }
      continue;
    }
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function sma(values, n) {
  const out = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function wilder(values, n, start = 0) {
  const out = new Array(values.length).fill(NaN);
  let prev = NaN;
  let sum = 0;
  let count = 0;
  for (let i = start; i < values.length; i += 1) {
    if (Number.isNaN(prev)) {
      sum += values[i];
      count += 1;
      if (count === n) { prev = sum / n; out[i] = prev; }
      continue;
    }
    prev = (prev * (n - 1) + values[i]) / n;
    out[i] = prev;
  }
  return out;
}

const trueRange = (c) => c.map((k, i) => (i === 0 ? k.h - k.l : Math.max(k.h - k.l, Math.abs(k.h - c[i - 1].c), Math.abs(k.l - c[i - 1].c))));

export const atr = (candles, n = 14) => wilder(trueRange(candles), n);

export function rsi(closes, n = 14) {
  const gains = closes.map((c, i) => (i ? Math.max(0, c - closes[i - 1]) : 0));
  const losses = closes.map((c, i) => (i ? Math.max(0, closes[i - 1] - c) : 0));
  const g = wilder(gains, n, 1);
  const l = wilder(losses, n, 1);
  return closes.map((_, i) => (Number.isNaN(g[i]) ? NaN : l[i] === 0 ? 100 : 100 - 100 / (1 + g[i] / l[i])));
}

export function bollinger(closes, n = 20, mult = 2) {
  const mid = sma(closes, n);
  const upper = new Array(closes.length).fill(NaN);
  const lower = new Array(closes.length).fill(NaN);
  for (let i = n - 1; i < closes.length; i += 1) {
    let v = 0;
    for (let j = i - n + 1; j <= i; j += 1) v += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(v / n);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

export function adx(candles, n = 14) {
  const plusDM = candles.map((k, i) => {
    if (!i) return 0;
    const up = k.h - candles[i - 1].h;
    const down = candles[i - 1].l - k.l;
    return up > down && up > 0 ? up : 0;
  });
  const minusDM = candles.map((k, i) => {
    if (!i) return 0;
    const up = k.h - candles[i - 1].h;
    const down = candles[i - 1].l - k.l;
    return down > up && down > 0 ? down : 0;
  });
  const tr = wilder(trueRange(candles), n, 1);
  const p = wilder(plusDM, n, 1);
  const m = wilder(minusDM, n, 1);
  const dx = candles.map((_, i) => {
    const pdi = (100 * p[i]) / tr[i];
    const mdi = (100 * m[i]) / tr[i];
    return Number.isNaN(pdi) || pdi + mdi === 0 ? NaN : (100 * Math.abs(pdi - mdi)) / (pdi + mdi);
  });
  const firstDx = dx.findIndex((v) => !Number.isNaN(v));
  return firstDx < 0 ? dx.map(() => NaN) : wilder(dx.map((v) => (Number.isNaN(v) ? 0 : v)), n, firstDx);
}

/** Highest high / lowest low of the previous n bars (excluding the current bar). */
export function donchian(candles, n = 20) {
  const high = new Array(candles.length).fill(NaN);
  const low = new Array(candles.length).fill(NaN);
  for (let i = n; i < candles.length; i += 1) {
    let h = -Infinity;
    let l = Infinity;
    for (let j = i - n; j < i; j += 1) {
      if (candles[j].h > h) h = candles[j].h;
      if (candles[j].l < l) l = candles[j].l;
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}
