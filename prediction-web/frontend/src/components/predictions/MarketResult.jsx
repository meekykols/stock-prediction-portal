import { useMemo, useState } from 'react';
import {
  Area, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Brain, FlaskConical, Info, TriangleAlert } from 'lucide-react';
import { C, axisProps, downsample, tooltipStyle } from './chartTheme';
import { useSiteConfig } from '../../hooks/useSiteConfig';
import { assetLabel, axisNumber, formatDate, formatPct, formatPrice } from '../../utils/format';

const RANGES = [
  { key: '6M', days: 126 },
  { key: '1Y', days: 252 },
  { key: '3Y', days: 756 },
  { key: 'All', days: Infinity },
];

const TABS = [
  { key: 'price', label: 'Price & trend' },
  { key: 'forecast', label: 'Forecast' },
  { key: 'backtest', label: 'Backtest' },
];

function Metric({ label, value, hint, tone }) {
  return (
    <div className="glass-card p-4">
      <p className="text-xs uppercase tracking-wider text-base-content/50">{label}</p>
      <p className={`mt-1 font-display text-2xl font-bold ${tone || ''}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-base-content/60">{hint}</p>}
    </div>
  );
}

export default function MarketResult({ result }) {
  const { legal } = useSiteConfig();
  const [tab, setTab] = useState('price');
  const [range, setRange] = useState('1Y');
  const [showModel, setShowModel] = useState(false); // the experimental LSTM path is opt-in
  const { currency, outlook, metrics, model, ranges } = result;
  const range80 = ranges?.final?.p80;
  const range50 = ranges?.final?.p50;
  // Older saved predictions have no naive comparison.
  const hasNaive = metrics.naiveMape != null;
  const coverage = ranges?.trackRecord?.coverage;
  const unreliable = coverage != null && coverage < 0.7;
  const name = result.displayName || result.ticker;
  const money = (v) => formatPrice(v, currency, result.lastClose);
  const tick = (v) => axisNumber(v, result.lastClose);

  const priceRows = useMemo(() => {
    const { dates, close, ma100, ma200 } = result.history;
    const days = RANGES.find((r) => r.key === range).days;
    const start = Number.isFinite(days) ? Math.max(0, dates.length - days) : 0;
    const rows = [];
    for (let i = start; i < dates.length; i += 1) rows.push({ date: dates[i], close: close[i], ma100: ma100[i], ma200: ma200[i] });
    return downsample(rows);
  }, [result.history, range]);

  const backtestRows = useMemo(() => {
    const { dates, actual, predicted } = result.backtest;
    const days = RANGES.find((r) => r.key === range).days;
    const start = Number.isFinite(days) ? Math.max(0, dates.length - days) : 0;
    const rows = [];
    for (let i = start; i < dates.length; i += 1) rows.push({ date: dates[i], actual: actual[i], predicted: predicted[i] });
    return downsample(rows);
  }, [result.backtest, range]);

  const forecastRows = useMemo(() => {
    const { dates, close } = result.history;
    const tail = dates.slice(-60).map((d, i) => ({ date: d, close: close[close.length - 60 + i] }));
    // Bridge: the forecast line starts at the last real close.
    const last = tail[tail.length - 1].close;
    tail[tail.length - 1] = { ...tail[tail.length - 1], forecast: last, ...(ranges && { band80: [last, last], band50: [last, last] }) };
    const byDate = new Map((ranges?.days || []).map((d) => [d.date, d]));
    return [...tail, ...result.forecast.map((f) => {
      const r = byDate.get(f.date);
      return { date: f.date, forecast: f.price, ...(r && { band80: r.p80, band50: r.p50 }) };
    })];
  }, [result.history, result.forecast, ranges]);


  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="glass-card p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-base-content/50">
                <span className="badge badge-primary badge-soft badge-sm">{assetLabel(result.assetClass)}</span>
                <span className="font-mono">{result.unit || currency || '—'} · last close {formatDate(result.lastDate)}</span>
              </div>
              <h2 className="mt-1 font-display text-4xl font-bold">{name}</h2>
              {result.symbol && result.symbol !== name && <p className="font-mono text-xs text-base-content/40">{result.symbol}</p>}
            </div>
            <div className="text-right">
              <p className="font-display text-3xl font-bold">{money(result.lastClose)}</p>
              <p className={`text-sm font-medium ${result.dayChangePct >= 0 ? 'text-success' : 'text-error'}`}>{formatPct(result.dayChangePct, 2)} on the day</p>
            </div>
          </div>
        </div>
        <div className="glass-card relative overflow-hidden p-6">
          <div className="glow-orb -right-10 -top-10 size-40 bg-secondary/30" />
          {range80 ? (
            <>
              <p className="relative text-sm text-base-content/60">Likely range in {outlook.horizonDays} day{outlook.horizonDays === 1 ? '' : 's'} ({formatDate(ranges.final.date)})</p>
              <p className="relative mt-2 font-display text-2xl font-bold leading-tight">{money(range80[0])} – {money(range80[1])}</p>
              <p className="relative text-xs text-base-content/60">8 in 10 chance, from this market&apos;s own volatility</p>
              {range50 && <p className="relative mt-2 font-mono text-sm">{money(range50[0])} – {money(range50[1])} <span className="font-sans text-xs text-base-content/50">(even odds)</span></p>}
              {coverage != null && (
                <p className={`relative mt-3 border-t border-base-content/10 pt-3 text-xs ${unreliable ? 'text-warning' : 'text-base-content/60'}`}>
                  {unreliable && <TriangleAlert className="mr-1 inline size-3.5" />}
                  The 80% range held {Math.round(coverage * 100)}% of the time over the last {ranges.trackRecord.years} years{unreliable ? ': less reliable here (sudden jumps)' : ''}.
                </p>
              )}
              {ranges.upRate != null && (
                <p className="relative mt-1 text-xs text-base-content/60">
                  Up or down? Over the last {ranges.trackRecord?.years || 3} years the price was higher {outlook.horizonDays} days later {Math.round(ranges.upRate * 100)}% of the time. No model here beats that reliably, so we don&apos;t call a direction.
                </p>
              )}
            </>
          ) : (
            <p className="relative text-sm text-base-content/70">Not enough price history to estimate a reliable range for this market yet.</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Metric label="Range track record" value={coverage != null ? `${Math.round(coverage * 100)}%` : '—'} hint="How often the 80% range held in past years (aim: about 80%)" tone={unreliable ? 'text-warning' : ''} />
        <Metric label="Typical daily move" value={ranges?.dailyVolatilityPct != null ? `±${ranges.dailyVolatilityPct.toFixed(2)}%` : '—'} hint="Current daily volatility" />
        <Metric label={`Higher after ${outlook.horizonDays} days`} value={ranges?.upRate != null ? `${Math.round(ranges.upRate * 100)}%` : '—'} hint="Share of past periods, last 3 years" />
        <Metric
          label="Experimental model"
          value={hasNaive ? (metrics.beatsNaive ? 'Beats "no change"' : 'Below "no change"') : '—'}
          hint={hasNaive ? `Average error ${metrics.mape.toFixed(2)}% vs ${metrics.naiveMape.toFixed(2)}% for simply repeating yesterday's price` : 'Not measured for this saved forecast'}
          tone={hasNaive && !metrics.beatsNaive ? 'text-warning' : ''}
        />
      </div>

      <div className="glass-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" className="tabs tabs-box tabs-sm">
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" className={`tab ${tab === t.key ? 'tab-active' : ''}`} onClick={() => setTab(t.key)} aria-selected={tab === t.key}>
                {t.label}
              </button>
            ))}
          </div>
          {tab === 'forecast' && (
            <label className="label cursor-pointer gap-2 text-xs">
              <input type="checkbox" className="toggle toggle-xs" checked={showModel} onChange={(e) => setShowModel(e.target.checked)} />
              Show experimental model path
            </label>
          )}
          {tab !== 'forecast' && (
            <div className="join">
              {RANGES.map((r) => (
                <button key={r.key} type="button" className={`btn join-item btn-xs ${range === r.key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setRange(r.key)}>{r.key}</button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-6 h-80 sm:h-96">
          <ResponsiveContainer width="100%" height="100%">
            {tab === 'price' ? (
              <ComposedChart data={priceRows} margin={{ left: 4, right: 8, top: 4 }}>
                <defs>
                  <linearGradient id="closeFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={C.primary} stopOpacity={0.3} />
                    <stop offset="1" stopColor={C.primary} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} minTickGap={48} />
                <YAxis {...axisProps} width={72} domain={['auto', 'auto']} tickFormatter={tick} />
                <Tooltip {...tooltipStyle} formatter={(v) => money(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area type="monotone" dataKey="close" name="Close" stroke={C.primary} strokeWidth={2} fill="url(#closeFill)" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="ma100" name="100-day avg" stroke={C.accent} strokeWidth={1.5} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="ma200" name="200-day avg" stroke={C.secondary} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            ) : tab === 'backtest' ? (
              <ComposedChart data={backtestRows} margin={{ left: 4, right: 8, top: 4 }}>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} minTickGap={48} />
                <YAxis {...axisProps} width={72} domain={['auto', 'auto']} tickFormatter={tick} />
                <Tooltip {...tooltipStyle} formatter={(v) => money(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="actual" name="Actual" stroke={C.primary} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="predicted" name="Model" stroke={C.secondary} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              </ComposedChart>
            ) : (
              <ComposedChart data={forecastRows} margin={{ left: 4, right: 8, top: 4 }}>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} minTickGap={32} />
                <YAxis {...axisProps} width={72} domain={['auto', 'auto']} tickFormatter={tick} />
                <Tooltip {...tooltipStyle} formatter={(v) => (Array.isArray(v) ? `${money(v[0])} – ${money(v[1])}` : money(v))} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine x={result.lastDate} stroke={C.axis} strokeDasharray="3 3" label={{ value: 'Last close', fill: C.axis, fontSize: 11, position: 'insideTopLeft' }} />
                {ranges && <Area type="monotone" dataKey="band80" name="80% range" stroke="none" fill={C.secondary} fillOpacity={0.12} isAnimationActive={false} />}
                {ranges && <Area type="monotone" dataKey="band50" name="50% range" stroke="none" fill={C.secondary} fillOpacity={0.22} isAnimationActive={false} />}
                <Line type="monotone" dataKey="close" name="Close" stroke={C.primary} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
                {showModel && <Line type="monotone" dataKey="forecast" name="Experimental model path" stroke={C.accent} strokeWidth={1.5} strokeDasharray="6 4" dot={{ r: 2 }} isAnimationActive={false} />}
              </ComposedChart>
            )}
          </ResponsiveContainer>
        </div>

        {tab === 'forecast' && (
          <div className="mt-6 overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>Date</th><th className="text-right">Even odds (50%)</th><th className="text-right">8 in 10 (80%)</th>{showModel && <th className="text-right">Experimental path</th>}</tr></thead>
              <tbody>
                {result.forecast.map((f, i) => {
                  const r80 = ranges?.days?.[i]?.p80;
                  const r50 = ranges?.days?.[i]?.p50;
                  return (
                    <tr key={f.date}>
                      <td>{formatDate(f.date)}</td>
                      <td className="text-right font-mono">{r50 ? `${money(r50[0])} – ${money(r50[1])}` : '—'}</td>
                      <td className="text-right font-mono">{r80 ? `${money(r80[0])} – ${money(r80[1])}` : '—'}</td>
                      {showModel && <td className="text-right font-mono text-base-content/60">{money(f.price)} ({formatPct((f.price / result.lastClose - 1) * 100, 2)})</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {tab === 'backtest' && (
          <p className="mt-4 text-xs text-base-content/60">
            The experimental model only sees data up to each day, then predicts the next close. Lines that hug each other look impressive but mostly reflect that tomorrow&apos;s price is close to today&apos;s.
            {hasNaive && <> Its average error is {metrics.mape.toFixed(2)}%, against {metrics.naiveMape.toFixed(2)}% for simply repeating yesterday&apos;s price; it called the next day&apos;s direction right {Math.round((metrics.directionalAccuracy ?? 0) * 100)}% of the time.</>}
          </p>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="glass-card flex gap-4 p-5">
          <Brain className="size-6 shrink-0 text-primary" />
          <div className="text-sm">
            {ranges?.method && <p className="text-base-content/70"><span className="font-semibold text-base-content">{ranges.method.name}:</span> {ranges.method.description}</p>}
            <p className="mt-3 flex items-center gap-1.5 font-semibold"><FlaskConical className="size-4 text-base-content/60" />Experimental: {model.name}</p>
            <p className="mt-1 text-base-content/70">Trained on {model.trainedOn}. Shown for transparency only: in testing it was not more accurate than assuming no change, so it doesn&apos;t drive any number above.</p>
          </div>
        </div>
        <div className="glass-card flex gap-4 p-5">
          <Info className="size-6 shrink-0 text-warning" />
          <p className="text-sm text-base-content/70">
            Ranges describe how far the price may move, not which way. Sudden news can move a market outside them. {legal.disclaimer}
          </p>
        </div>
      </div>
    </div>
  );
}
