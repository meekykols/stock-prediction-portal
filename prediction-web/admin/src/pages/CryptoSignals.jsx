import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, Bot, CircleCheck, CircleX, Database, FlaskConical, Pause, Play, Plus, RefreshCw, Save, Search, Send, Trash2, X } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import { cryptoApi } from '../api/endpoints';
import { errorMessage, fieldErrors } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime, fullName } from '../utils/format';

const KIND = { manual: 'Staff', swing: 'Swing', day: 'Day trade' };
const STATUS_BADGE = { review: 'badge-warning', pending: 'badge-ghost', active: 'badge-info', closed: 'badge-success', expired: 'badge-ghost', cancelled: 'badge-ghost' };
const num = (v) => (v === '' || v == null ? null : Number(v));
const price = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 8 }));
const r = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}R`);
const kindOf = (s) => (s.source === 'manual' ? 'manual' : s.style);

// Same rules as the server (utils/signalMath.js), for instant feedback.
function check({ side, entry, sl, tps }) {
  const d = side === 'long' ? 1 : -1;
  if (!(entry > 0) || !(sl > 0) || !tps.length) return { error: 'Fill in the stop-loss and at least one take-profit' };
  if (d * (entry - sl) <= 0) return { error: `The stop-loss must be ${side === 'long' ? 'below' : 'above'} the entry` };
  let prev = entry;
  for (const [i, tp] of tps.entries()) {
    if (d * (tp - prev) <= 0) return { error: `TP${i + 1} must be ${side === 'long' ? 'above' : 'below'} ${i ? `TP${i}` : 'the entry'}` };
    prev = tp;
  }
  const risk = Math.abs(entry - sl);
  return { rr: tps.map((tp) => Math.round((d * (tp - entry) / risk) * 100) / 100), riskPct: (risk / entry) * 100 };
}

function PostForm({ config, onPosted }) {
  const [f, setF] = useState({ exchange: 'binance', symbol: 'BTC', timeframe: '1h', side: 'long', entryType: 'market', entry: '', sl: '', tp1: '', tp2: '', tp3: '', note: '' });
  const [market, setMarket] = useState(null);
  const [candles, setCandles] = useState([]);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const lookup = useCallback(async () => {
    try {
      const m = await cryptoApi.market(f.exchange, f.symbol);
      setMarket(m);
      const c = await cryptoApi.candles(f.exchange, m.symbol, f.timeframe);
      setCandles(c.candles.map((k) => ({ t: k.t, c: k.c })));
    } catch (e) { setMarket(null); setCandles([]); toast.error(errorMessage(e)); }
  }, [f.exchange, f.symbol, f.timeframe]);
  useEffect(() => { lookup(); }, [f.exchange, f.timeframe]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = f.entryType === 'market' ? market?.price : num(f.entry);
  const tps = [f.tp1, f.tp2, f.tp3].map(num).filter((v) => v != null);
  const preview = useMemo(() => (entry ? check({ side: f.side, entry, sl: num(f.sl), tps }) : null), [entry, f.side, f.sl, tps.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const style = f.timeframe === '15m' ? 'day' : 'swing';
  const styleOff = config && !config.styles[style].enabled;

  const submit = async () => {
    setSaving(true);
    try {
      const res = await cryptoApi.create({
        exchange: f.exchange, symbol: market?.symbol || f.symbol, timeframe: f.timeframe, side: f.side, entryType: f.entryType,
        ...(f.entryType === 'limit' && { entry: num(f.entry) }), sl: num(f.sl), tps, note: f.note || undefined,
      });
      toast.success(`${res.message}: ${res.data.side.toUpperCase()} ${res.data.symbol}`);
      setF({ ...f, entry: '', sl: '', tp1: '', tp2: '', tp3: '', note: '' });
      onPosted();
    } catch (e) { toast.error(Object.values(fieldErrors(e))[0] || errorMessage(e)); } finally { setSaving(false); }
  };

  const lines = [
    entry && { y: entry, label: 'Entry', color: '#38bdf8' },
    num(f.sl) && { y: num(f.sl), label: 'SL', color: '#f87171' },
    ...tps.map((tp, i) => ({ y: tp, label: `TP${i + 1}`, color: '#4ade80' })),
  ].filter(Boolean);
  const ys = [...candles.map((c) => c.c), ...lines.map((l) => l.y)];

  return (
    <div className="glass-card grid gap-6 p-5 xl:grid-cols-[22rem_1fr]">
      <div className="space-y-3">
        <h3 className="font-semibold">Post a signal</h3>
        <div className="grid grid-cols-2 gap-2">
          <select className="select select-sm" value={f.exchange} onChange={set('exchange')} aria-label="Exchange">
            {['binance', 'bybit'].map((x) => <option key={x} value={x} disabled={config && !config.exchanges[x]}>{x === 'binance' ? 'Binance' : 'Bybit'}{config && !config.exchanges[x] ? ' (off)' : ''}</option>)}
          </select>
          <select className="select select-sm" value={f.timeframe} onChange={set('timeframe')} aria-label="Timeframe">
            <option value="15m">15m · day trade</option><option value="1h">1h · swing</option><option value="4h">4h · swing</option>
          </select>
        </div>
        <div className="join w-full">
          <input className="input input-sm join-item w-full font-mono uppercase" value={f.symbol} onChange={set('symbol')} onKeyDown={(e) => e.key === 'Enter' && lookup()} placeholder="Coin, e.g. BTC" aria-label="Coin" />
          <button type="button" className="btn btn-sm join-item" onClick={lookup}><Search className="size-4" />Check</button>
        </div>
        {market && <p className="text-xs text-base-content/60"><span className="font-mono">{market.symbol}</span> · last <span className="font-mono font-semibold text-base-content">{price(market.price)}</span> · tick {market.tickSize}</p>}
        <div className="grid grid-cols-2 gap-2">
          <div className="join">
            {['long', 'short'].map((sd) => <button key={sd} type="button" className={`btn btn-sm join-item flex-1 ${f.side === sd ? (sd === 'long' ? 'btn-success' : 'btn-error') : ''}`} onClick={() => setF({ ...f, side: sd })}>{sd === 'long' ? 'Long' : 'Short'}</button>)}
          </div>
          <div className="join">
            {['market', 'limit'].map((t) => <button key={t} type="button" className={`btn btn-sm join-item flex-1 ${f.entryType === t ? 'btn-primary' : ''}`} onClick={() => setF({ ...f, entryType: t })}>{t === 'market' ? 'Market' : 'Limit'}</button>)}
          </div>
        </div>
        {f.entryType === 'limit' && <input type="number" step="any" className="input input-sm w-full" value={f.entry} onChange={set('entry')} placeholder="Limit entry price" aria-label="Entry" />}
        <input type="number" step="any" className="input input-sm w-full" value={f.sl} onChange={set('sl')} placeholder="Stop-loss" aria-label="Stop-loss" />
        <div className="grid grid-cols-3 gap-2">
          {['tp1', 'tp2', 'tp3'].map((k, i) => <input key={k} type="number" step="any" className="input input-sm" value={f[k]} onChange={set(k)} placeholder={`TP${i + 1}${i ? ' (opt.)' : ''}`} aria-label={`TP${i + 1}`} />)}
        </div>
        <textarea className="textarea textarea-sm w-full" rows={2} maxLength={500} value={f.note} onChange={set('note')} placeholder="Note for customers (optional): the setup, invalidation…" />
        {preview && (preview.error
          ? <p className="text-xs text-error">{preview.error}</p>
          : <p className="text-xs text-base-content/70">Risk {preview.riskPct.toFixed(2)}% of price · targets {preview.rr.map((x) => `${x}R`).join(' / ')}{preview.rr[0] < 1 ? <span className="text-warning"> · TP1 is below 1R</span> : ''}</p>)}
        {styleOff && <p className="text-xs text-warning">{style === 'day' ? 'Day-trading' : 'Swing'} signals are switched off in settings.</p>}
        <button type="button" className="btn btn-primary btn-sm w-full" onClick={submit} disabled={saving || !market || preview?.error || styleOff || config?.paused?.on}>
          {saving ? <span className="loading loading-spinner loading-xs" /> : <Send className="size-4" />}{config?.paused?.on ? 'Signals are paused' : 'Post signal'}
        </button>
      </div>
      <div className="min-h-72">
        {candles.length ? (
          <ResponsiveContainer width="100%" height={320}>
            <LineChart data={candles} margin={{ left: 8, right: 48, top: 8 }}>
              <CartesianGrid strokeOpacity={0.1} vertical={false} />
              <XAxis dataKey="t" tickFormatter={(t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit' })} minTickGap={60} fontSize={11} />
              <YAxis domain={[Math.min(...ys) * 0.998, Math.max(...ys) * 1.002]} tickFormatter={(v) => price(+v.toPrecision(6))} width={72} fontSize={11} />
              <Tooltip labelFormatter={(t) => formatDateTime(t)} formatter={(v) => price(v)} />
              <Line type="monotone" dataKey="c" stroke="#a78bfa" dot={false} strokeWidth={1.5} isAnimationActive={false} name="Close" />
              {lines.map((l) => <ReferenceLine key={l.label} y={l.y} stroke={l.color} strokeDasharray="4 3" label={{ value: l.label, position: 'right', fill: l.color, fontSize: 11 }} />)}
            </LineChart>
          </ResponsiveContainer>
        ) : <div className="grid h-full place-items-center text-sm text-base-content/50">Check a coin to see its {f.timeframe} chart.</div>}
      </div>
    </div>
  );
}

function Settings({ onSaved }) {
  const [c, setC] = useState(null);
  const [plans, setPlans] = useState([]);
  const [tg, setTg] = useState(false);
  const [sources, setSources] = useState(null);
  const [coin, setCoin] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { cryptoApi.config().then((d) => { setC(d.config); setPlans(d.plans); setTg(d.telegramConfigured); setSources(d.dataSources); }).catch((e) => toast.error(errorMessage(e))); }, []);
  if (!c) return <div className="skeleton h-72 rounded-box" />;
  const upd = (path, value) => setC((prev) => {
    const next = structuredClone(prev);
    const keys = path.split('.');
    keys.slice(0, -1).reduce((o, k) => o[k], next)[keys.at(-1)] = value;
    return next;
  });
  const togglePlan = (kind, slug) => upd(`plans.${kind}`, c.plans[kind].includes(slug) ? c.plans[kind].filter((x) => x !== slug) : [...c.plans[kind], slug]);
  const save = async (patch) => {
    setSaving(true);
    try {
      const body = patch || { enabled: c.enabled, paused: c.paused, styles: c.styles, automatic: c.automatic, coins: c.coins, exchanges: c.exchanges, plans: c.plans, rules: c.rules, telegram: c.telegram, dataSources: c.dataSources, approval: c.approval };
      const res = await cryptoApi.saveConfig(body);
      setC(res.data); toast.success(res.message); onSaved(res.data);
    } catch (e) { toast.error(Object.values(fieldErrors(e))[0] || errorMessage(e)); } finally { setSaving(false); }
  };
  const Toggle = ({ path, label }) => {
    const v = path.split('.').reduce((o, k) => o?.[k], c);
    return <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">{label}<input type="checkbox" className="toggle toggle-sm toggle-primary" checked={Boolean(v)} onChange={(e) => upd(path, e.target.checked)} /></label>;
  };
  const addCoin = () => {
    const s = coin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s) upd('coins.fixed.list', [...new Set([...c.coins.fixed.list, s.endsWith('USDT') ? s : `${s}USDT`])]);
    setCoin('');
  };

  return (
    <div className="space-y-4">
      <div className={`glass-card flex flex-wrap items-center gap-3 p-4 ${c.paused.on ? 'border border-warning/50' : ''}`}>
        {c.paused.on ? <Pause className="size-5 text-warning" /> : <Play className="size-5 text-success" />}
        <p className="flex-1 text-sm">{c.paused.on ? <>New signals are <b>paused</b>{c.paused.reason ? `: ${c.paused.reason}` : ''}. Open trades are still tracked and updated.</> : 'Signals are live.'}</p>
        {!c.paused.on && <input className="input input-sm w-56" placeholder="Reason, e.g. US CPI at 13:30" value={c.paused.reason || ''} onChange={(e) => upd('paused.reason', e.target.value)} />}
        <button type="button" className={`btn btn-sm ${c.paused.on ? 'btn-success' : 'btn-warning'}`} disabled={saving}
          onClick={() => save({ paused: { on: !c.paused.on, reason: c.paused.on ? null : c.paused.reason || null } })}>
          {c.paused.on ? <><Play className="size-4" />Resume</> : <><Pause className="size-4" />Pause signals</>}
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="glass-card space-y-3 p-5">
          <h3 className="font-semibold">Trading styles & exchanges</h3>
          <Toggle path="enabled" label="Crypto signals on" />
          <Toggle path="styles.swing.enabled" label="Swing (1h / 4h / daily)" />
          <Toggle path="styles.day.enabled" label="Day trading (15m)" />
          <div className="space-y-2 rounded-box bg-base-content/5 p-3">
            <p className="text-xs font-medium text-base-content/70">Automatic signals (strategies)</p>
            <Toggle path="automatic.swing" label="Automatic swing signals" />
            <Toggle path="automatic.day" label="Automatic day-trading signals" />
            {c.automatic?.day && <p className="text-xs text-warning">Every day-trading strategy lost money after costs in research. Only switch this on for a strategy that has since passed.</p>}
            <Toggle path="approval.required" label="Staff approve live strategy signals" />
            {(c.approval?.required ?? true) && (
              <label className="flex items-center justify-between gap-3 text-sm">Expire unapproved after
                <span className="flex items-center gap-1"><input type="number" min={5} max={1440} className="input input-xs w-20" value={c.approval?.expiryMinutes ?? 120} onChange={(e) => upd('approval.expiryMinutes', Number(e.target.value))} />min</span>
              </label>
            )}
            <p className="text-xs text-base-content/50">{(c.approval?.required ?? true) ? 'Live strategy signals wait under "Awaiting approval". On approval, entry, stop and targets are recalculated from the current price; if price has already passed the stop or first target, it can only be rejected.' : 'Live strategy signals publish the moment they fire.'} Paper signals and staff-posted signals never need approval.</p>
            <p className="text-xs text-base-content/50">Staff can post signals of either style whatever these are set to. These switches only let <em>live</em> strategies reach customers; paper strategies keep running for staff either way (see Automatic strategies).</p>
          </div>
          <Toggle path="exchanges.binance" label="Binance Futures" />
          <Toggle path="exchanges.bybit" label="Bybit Futures" />
          <Toggle path="telegram.enabled" label="Telegram alerts" />
          {!tg && <p className="text-xs text-warning">Telegram isn&apos;t set up: add TELEGRAM_BOT_TOKEN to backend/.env and restart.</p>}
        </div>

        <div className="glass-card space-y-3 p-5">
          <h3 className="font-semibold">Coins watched by strategies</h3>
          <Toggle path="coins.top.enabled" label="Top coins by futures volume" />
          {c.coins.top.enabled && (
            <div className="flex items-center gap-2 text-sm">Top
              <input type="number" min={1} max={100} className="input input-sm w-20" value={c.coins.top.n} onChange={(e) => upd('coins.top.n', Number(e.target.value))} />
              on <select className="select select-sm w-auto" value={c.coins.top.exchange} onChange={(e) => upd('coins.top.exchange', e.target.value)}><option value="binance">Binance</option><option value="bybit">Bybit</option></select>
            </div>
          )}
          <Toggle path="coins.fixed.enabled" label="Fixed list" />
          {c.coins.fixed.enabled && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {c.coins.fixed.list.map((s) => <span key={s} className="badge badge-primary badge-soft gap-1 font-mono">{s}<button type="button" onClick={() => upd('coins.fixed.list', c.coins.fixed.list.filter((x) => x !== s))} aria-label={`Remove ${s}`}><X className="size-3" /></button></span>)}
              </div>
              <div className="join w-full"><input className="input input-sm join-item w-full font-mono uppercase" value={coin} onChange={(e) => setCoin(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCoin()} placeholder="Add, e.g. DOGE" /><button type="button" className="btn btn-sm join-item" onClick={addCoin}>Add</button></div>
            </>
          )}
          <p className="text-xs text-base-content/50">Used by automatic strategies once they pass testing. Staff can post signals for any listed coin.</p>
        </div>

        <div className="glass-card space-y-3 p-5">
          <h3 className="font-semibold">Who sees live signals</h3>
          <table className="table table-xs">
            <thead><tr><th>Plan</th>{Object.entries(KIND).map(([k, l]) => <th key={k} className="text-center">{l}</th>)}</tr></thead>
            <tbody>{plans.map((p) => (
              <tr key={p.slug}><td>{p.name}</td>{Object.keys(KIND).map((k) => (
                <td key={k} className="text-center"><input type="checkbox" className="checkbox checkbox-xs checkbox-primary" checked={c.plans[k].includes(p.slug)} onChange={() => togglePlan(k, p.slug)} aria-label={`${p.name} sees ${KIND[k]}`} /></td>
              ))}</tr>
            ))}</tbody>
          </table>
          <p className="text-xs text-base-content/50">Also controls Telegram alerts. Finished signals are public as the track record.</p>
        </div>
      </div>

      <div className="glass-card space-y-3 p-5">
        <h3 className="flex items-center gap-2 font-semibold"><Database className="size-4" />Data sources</h3>
        <div className="grid gap-4 md:grid-cols-2">
          {[
            ['cryptoquant', 'CryptoQuant', 'CRYPTOQUANT_API_KEY', 'Daily BTC/ETH liquidations, open interest, funding, taker flow and Coinbase premium, stored every day to build history.'],
            ['coinglass', 'CoinGlass', 'COINGLASS_API_KEY', 'Liquidations, open interest and long/short data across exchanges. Connected once a key is added.'],
          ].map(([k, name, envName, desc]) => (
            <div key={k} className="space-y-1.5 rounded-box bg-base-content/5 p-3">
              <Toggle path={`dataSources.${k}.enabled`} label={name} />
              <p className="text-xs text-base-content/60">{desc}</p>
              <p className={`text-xs ${sources?.[k]?.keyConfigured ? 'text-success' : 'text-warning'}`}>
                {sources?.[k]?.keyConfigured ? 'API key found' : `No key: add ${envName} to backend/.env and restart`}
                {k === 'coinglass' && sources?.coinglass?.keyConfigured && !sources.coinglass.integrated ? ' · integration pending' : ''}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="glass-card grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-5">
        <label className="form-control text-sm"><span className="mb-1">Fee per side (%)</span><input type="number" step="0.01" min={0} max={1} className="input input-sm" value={+(c.rules.feePct * 100).toFixed(4)} onChange={(e) => upd('rules.feePct', Number(e.target.value) / 100)} /></label>
        <label className="form-control text-sm"><span className="mb-1">Limit expiry, swing / day (h)</span>
          <div className="flex gap-1"><input type="number" className="input input-sm w-full" value={c.rules.limitExpiryHours.swing} onChange={(e) => upd('rules.limitExpiryHours.swing', Number(e.target.value))} /><input type="number" className="input input-sm w-full" value={c.rules.limitExpiryHours.day} onChange={(e) => upd('rules.limitExpiryHours.day', Number(e.target.value))} /></div></label>
        <label className="form-control text-sm"><span className="mb-1">Max hold, swing / day (h)</span>
          <div className="flex gap-1"><input type="number" className="input input-sm w-full" value={c.rules.maxHoldHours.swing} onChange={(e) => upd('rules.maxHoldHours.swing', Number(e.target.value))} /><input type="number" className="input input-sm w-full" value={c.rules.maxHoldHours.day} onChange={(e) => upd('rules.maxHoldHours.day', Number(e.target.value))} /></div></label>
        <label className="form-control text-sm"><span className="mb-1">Max limit distance (%)</span><input type="number" min={0.5} max={50} className="input input-sm" value={c.rules.maxEntryDistancePct} onChange={(e) => upd('rules.maxEntryDistancePct', Number(e.target.value))} /></label>
        <div className="flex flex-col justify-end gap-2"><Toggle path="rules.breakeven" label="Stop to entry after TP1" /></div>
      </div>
      <div className="flex justify-end"><button type="button" className="btn btn-primary btn-sm" onClick={() => save()} disabled={saving}><Save className="size-4" />Save settings</button></div>
    </div>
  );
}

const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

const compact = (v) => (v == null ? '—' : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(v));

function MarketData() {
  const [asset, setAsset] = useState('btc');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => cryptoApi.marketData(asset).then(setData).catch(() => setData({ series: [] })), [asset]);
  useEffect(() => { load(); }, [load]);
  const collect = async () => {
    setBusy(true);
    try { const r = await cryptoApi.collectMarketData(); toast.success(r.message); load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const rows = (data?.series || []).map((d) => ({
    ...d,
    longLiq: d['liquidations.long_liquidations_usd'], shortLiq: d['liquidations.short_liquidations_usd'],
    funding: d['funding-rates.funding_rates'], oi: d['open-interest.open_interest'],
    takerRatio: d['taker-buy-sell-stats.taker_buy_sell_ratio'], premium: d['coinbase-premium-index.coinbase_premium_index'],
  }));
  const chart = (title, children, height = 180) => (
    <div className="glass-card p-4">
      <p className="mb-2 text-sm font-medium">{title}</p>
      <ResponsiveContainer width="100%" height={height}>{children}</ResponsiveContainer>
    </div>
  );
  const axis = { fontSize: 10 };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="tabs tabs-box">
          {['btc', 'eth'].map((a) => <button key={a} type="button" role="tab" aria-selected={asset === a} className={`tab ${asset === a ? 'tab-active' : ''}`} onClick={() => setAsset(a)}>{a.toUpperCase()}</button>)}
        </div>
        <div className="flex items-center gap-3 text-xs text-base-content/60">
          {data?.lastRun && <span>Last collected {formatDateTime(data.lastRun.finishedAt || data.lastRun.startedAt)} · {data.lastRun.note}</span>}
          <button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={collect} disabled={busy}>{busy ? <span className="loading loading-spinner loading-xs" /> : <RefreshCw className="size-4" />}Collect now</button>
        </div>
      </div>
      {!rows.length ? <div className="glass-card p-5 text-sm text-base-content/60">No market data yet. Press &quot;Collect now&quot; (needs CRYPTOQUANT_API_KEY and the CryptoQuant switch on).</div> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {chart('Liquidations (USD): longs vs shorts', (
            <BarChart data={rows}><CartesianGrid strokeOpacity={0.1} vertical={false} /><XAxis dataKey="date" tick={axis} minTickGap={30} /><YAxis tickFormatter={compact} tick={axis} width={48} />
              <Tooltip formatter={(v) => compact(v)} /><Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="longLiq" name="Longs liquidated" fill="#f87171" /><Bar dataKey="shortLiq" name="Shorts liquidated" fill="#4ade80" /></BarChart>
          ))}
          {chart('Funding rate (average, all exchanges)', (
            <LineChart data={rows}><CartesianGrid strokeOpacity={0.1} vertical={false} /><XAxis dataKey="date" tick={axis} minTickGap={30} /><YAxis tick={axis} width={48} tickFormatter={(v) => `${(v * 100).toFixed(3)}%`} />
              <Tooltip formatter={(v) => `${(v * 100).toFixed(4)}%`} /><ReferenceLine y={0} stroke="#888" strokeDasharray="3 3" /><Line dataKey="funding" name="Funding" stroke="#a78bfa" dot={false} /></LineChart>
          ))}
          {chart('Open interest (USD)', (
            <LineChart data={rows}><CartesianGrid strokeOpacity={0.1} vertical={false} /><XAxis dataKey="date" tick={axis} minTickGap={30} /><YAxis tickFormatter={compact} tick={axis} width={48} domain={['auto', 'auto']} />
              <Tooltip formatter={(v) => compact(v)} /><Line dataKey="oi" name="Open interest" stroke="#38bdf8" dot={false} /></LineChart>
          ))}
          {chart(asset === 'btc' ? 'Taker buy/sell ratio and Coinbase premium' : 'Taker buy/sell ratio', (
            <LineChart data={rows}><CartesianGrid strokeOpacity={0.1} vertical={false} /><XAxis dataKey="date" tick={axis} minTickGap={30} /><YAxis yAxisId="r" tick={axis} width={40} domain={['auto', 'auto']} />
              {asset === 'btc' && <YAxis yAxisId="p" orientation="right" tick={axis} width={48} tickFormatter={(v) => `${v.toFixed(2)}%`} />}
              <Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} /><ReferenceLine yAxisId="r" y={1} stroke="#888" strokeDasharray="3 3" />
              <Line yAxisId="r" dataKey="takerRatio" name="Taker buy/sell" stroke="#fbbf24" dot={false} />
              {asset === 'btc' && <Line yAxisId="p" dataKey="premium" name="Coinbase premium %" stroke="#4ade80" dot={false} />}</LineChart>
          ))}
        </div>
      )}
      <p className="text-xs text-base-content/50">
        Source: CryptoQuant (daily). The current plan serves the last 30 days; a daily job stores each day so history grows {data?.firstDate ? `(kept since ${data.firstDate})` : ''}.
        For staff analysis. CryptoQuant&apos;s non-Premium licences are personal, so check their terms before showing this data to customers.
      </p>
    </div>
  );
}

const MODE_BADGE = { off: 'badge-ghost', paper: 'badge-info', live: 'badge-success' };
const recordText = (rec) => (rec?.n ? `${rec.n} closed · ${Math.round(rec.winRate * 100)}% in profit · avg ${r(rec.avgR)} · total ${r(rec.totalR)}` : 'No closed signals yet');

function Strategies({ onRun }) {
  const { user } = useAuth();
  const superadmin = user?.role === 'superadmin';
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]);
  const [min, setMin] = useState(30);
  const [fast, setFast] = useState(false);
  const [limits, setLimits] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => cryptoApi.strategies().then((d) => {
    setData(d);
    setRows(d.strategies.map(({ id, timeframe, params, mode, maxHoldHours }) => ({ id, timeframe, params, mode, maxHoldHours })));
    setMin(d.minPaperTrades);
    setFast(d.fastTimeframes);
    setLimits(d.limits);
  }).catch((e) => toast.error(errorMessage(e))), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className="skeleton h-32 rounded-box" />;

  const avail = Object.fromEntries(data.available.map((a) => [a.id, a]));
  const setRow = (i, patch) => setRows(rows.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const add = () => { const a = data.available[0]; setRows([...rows, { id: a.id, timeframe: a.timeframes.at(-1), params: { ...a.defaults }, mode: 'paper', maxHoldHours: 720 }]); };
  // Going live without passing the tests needs an explicit confirmation per strategy.
  const save = async (list = rows) => {
    setBusy(true);
    try {
      const res = await cryptoApi.saveStrategies({ strategies: list, fastTimeframes: fast, limits, ...(superadmin && { minPaperTrades: min }) });
      toast.success(res.message); await load();
    } catch (e) {
      const d = e?.response?.data;
      if (d?.code === 'unverified_needs_ack') {
        const ok = window.confirm(`WARNING: this strategy has not passed the tests.\n\n- ${(d.errors?.reasons || []).join('\n- ')}\n\nCustomers may lose money following it. Its signals will be labelled "Unverified strategy" in the app and on Telegram, and your name is recorded as the person who published it.\n\nPublish it to customers anyway?`);
        if (ok) {
          const key = d.errors?.strategy;
          const k = (s) => `${s.id}@${s.timeframe}@${JSON.stringify(Object.fromEntries(Object.entries(s.params).sort(([a], [b]) => a.localeCompare(b))))}`;
          setBusy(false);
          return save(list.map((s) => (k(s) === key ? { ...s, acknowledgeUnverified: true } : s)));
        }
      } else toast.error(errorMessage(e));
    } finally { setBusy(false); }
    return undefined;
  };
  const runNow = async () => {
    setBusy(true);
    try { const res = await cryptoApi.runStrategies(); toast.success(res.message); onRun?.(); await load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const saved = (i) => data.strategies[i];

  return (
    <div className="space-y-3">
      <p className="text-sm text-base-content/70">
        Strategies run on Binance candles as each candle closes, with the same code as the research. <strong>Paper</strong> signals are tracked like real ones but only staff see them: no customer feed, no Telegram, not in the public record.
        A strategy is <strong>verified</strong> when it passed the latest research run with these exact settings and has {data.minPaperTrades} closed paper signals with a positive average. Staff may still set an unverified strategy <strong>live</strong> after confirming a warning: its signals are labelled &ldquo;Unverified strategy&rdquo; for customers. Live signals reach customers when that style&apos;s automatic switch is on in Settings (and after approval, if required).
        Changing a strategy&apos;s settings starts a new paper record.
      </p>
      <div className="glass-card overflow-x-auto">
        <table className="table table-sm">
          <thead><tr><th>Strategy</th><th>TF</th><th>Settings</th><th>Max hold</th><th>Mode</th><th>Paper record</th><th>Live record</th><th /></tr></thead>
          <tbody>
            {rows.map((s, i) => {
              const a = avail[s.id];
              const rec = saved(i)?.id === s.id && saved(i)?.timeframe === s.timeframe && JSON.stringify(saved(i)?.params) === JSON.stringify(s.params) ? saved(i) : null;
              return (
                <tr key={i}>
                  <td className="min-w-48">
                    <select className="select select-sm" value={s.id} onChange={(e) => { const n = avail[e.target.value]; setRow(i, { id: n.id, timeframe: n.timeframes.at(-1), params: { ...n.defaults } }); }}>
                      {data.available.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    <p className="mt-1 max-w-72 text-xs text-base-content/50">{a?.description}</p>
                  </td>
                  <td><select className="select select-sm w-20" value={s.timeframe} onChange={(e) => setRow(i, { timeframe: e.target.value })}>{a?.timeframes.map((tf) => <option key={tf} disabled={['30m', '1h'].includes(tf) && !fast}>{tf}</option>)}</select></td>
                  <td className="space-y-1">{Object.keys(a?.defaults || {}).map((k) => (
                    <label key={k} className="flex items-center justify-between gap-2 text-xs">{k}<input type="number" step="any" min={0} className="input input-xs w-20" value={s.params[k] ?? ''} onChange={(e) => setRow(i, { params: { ...s.params, [k]: Number(e.target.value) } })} /></label>
                  ))}</td>
                  <td><span className="flex items-center gap-1 text-xs"><input type="number" min={1} max={2160} className="input input-xs w-16" value={s.maxHoldHours} onChange={(e) => setRow(i, { maxHoldHours: Number(e.target.value) })} />h</span></td>
                  <td>
                    <select className="select select-sm w-24" value={s.mode} onChange={(e) => setRow(i, { mode: e.target.value })}>
                      <option value="off">Off</option><option value="paper">Paper</option>
                      <option value="live">Live{rec && !rec.verification?.ok ? ' (unverified)' : ''}</option>
                    </select>
                    {rec && <span className={`badge badge-xs badge-soft mt-1 block w-fit ${MODE_BADGE[rec.mode]}`}>saved: {rec.mode}</span>}
                    {rec?.unverified && rec.mode === 'live' && <span className="badge badge-xs badge-warning mt-1 block w-fit" title={rec.unverified.reasons?.join('; ')}>unverified</span>}
                  </td>
                  <td className="text-xs">{rec ? <>{recordText(rec.paper)}{rec.paper?.open ? <span className="block text-base-content/50">{rec.paper.open} open</span> : null}{rec.verification?.ok
                    ? <span className="block text-success">Verified: passed research and paper trading</span>
                    : <span className="block text-warning" title={rec.verification?.reasons?.join('; ')}>Not verified: {rec.verification?.reasons?.join('; ')}</span>}</> : <span className="text-base-content/50">Save to start a record</span>}</td>
                  <td className="text-xs">{rec?.live ? recordText(rec.live) : '—'}</td>
                  <td><button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => setRows(rows.filter((_, k) => k !== i))} aria-label="Remove"><Trash2 className="size-4" /></button></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={8} className="text-base-content/50">No strategies. Add one to start paper trading.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="glass-card space-y-2 p-4">
        <p className="text-sm"><span className="font-medium">Coins traded:</span> <span className="font-mono text-xs">{data.coins.map((c) => c.replace('USDT', '')).join(', ') || 'none'}</span></p>
        <p className="text-xs text-base-content/50">
          Managed under <Link to="/instruments" className="link">Instruments</Link> (needs the Instruments permission).{' '}
          {data.coins.join(',') === [...data.researchCoins].sort().join(',') || [...data.coins].sort().join(',') === [...data.researchCoins].sort().join(',') ? 'These are the 10 researched coins.' : 'Differs from the 10 researched coins: paper results test a different set than the research did.'}
        </p>
        <label className="label cursor-pointer justify-start gap-3 text-sm">
          <input type="checkbox" className="toggle toggle-sm toggle-warning" checked={fast} onChange={(e) => setFast(e.target.checked)} />
          Allow faster timeframes (30m / 1h)
        </label>
        {fast && <p className="text-xs text-warning">Every strategy on timeframes under 4 hours lost money after fees in research so far. Use these for paper trading first. Save to apply.</p>}
      </div>
      {limits && (
        <div className="glass-card space-y-2 p-4">
          <p className="text-sm font-medium">Risk limits <span className="font-normal text-base-content/50">(paper and live; research tests strategies with the same limits)</span></p>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ['maxStopPct', 'Largest stop from entry', '%', 'Signals with a wider stop are never posted.'],
              ['maxOpenPerStrategy', 'Open at once, per strategy', '', 'Strongest signals first.'],
              ['maxSameSidePerStrategy', 'Same direction, per strategy', '', 'Coins move with Bitcoin: five shorts are one bet.'],
              ['maxOpenTotal', 'Open at once, all strategies', '', 'Counted separately for paper and live.'],
            ].map(([k, label, unit, hint]) => (
              <label key={k} className="form-control text-xs">
                <span className="mb-1 font-medium">{label}</span>
                <span className="flex items-center gap-1"><input type="number" min={1} className="input input-sm w-20" value={limits[k]} onChange={(e) => setLimits({ ...limits, [k]: Number(e.target.value) })} />{unit}</span>
                <span className="mt-1 text-base-content/50">{hint}</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-base-content/50">Signals held back by these limits are listed in the last run&apos;s note. Changing them changes what the research tested; re-run it with the same values (<code>npm run research -- --max-stop {limits.maxStopPct / 100} --max-open {limits.maxOpenPerStrategy} --max-same-side {limits.maxSameSidePerStrategy}</code>).</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={add}><Plus className="size-4" />Add strategy</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => save()} disabled={busy}><Save className="size-4" />Save strategies</button>
        <button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={runNow} disabled={busy} title="Evaluate the last closed candle now (no duplicates: one signal per candle)"><Play className="size-4" />Run now</button>
        {superadmin && <label className="ml-auto flex items-center gap-2 text-sm">Paper signals needed to go live<input type="number" min={1} max={1000} className="input input-sm w-20" value={min} onChange={(e) => setMin(Number(e.target.value))} /></label>}
      </div>
      {data.lastRun && <p className="text-xs text-base-content/50">Last run {formatDateTime(data.lastRun.startedAt)} ({data.lastRun.trigger}): {data.lastRun.note || data.lastRun.status}{data.lastRun.errors?.length ? ` · ${data.lastRun.errors.length} issue(s): ${data.lastRun.errors.slice(0, 3).join('; ')}` : ''}</p>}
    </div>
  );
}

function Research() {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback((id) => cryptoApi.research(id).then(setData).catch(() => setData({ report: null, history: [] })), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return <div className="skeleton h-40 rounded-box" />;
  const { report, history } = data;
  if (!report) {
    return (
      <div className="glass-card p-5 text-sm text-base-content/70">
        No research has been run yet. On the server, run <code className="font-mono">npm run research</code> in the backend folder (it downloads history from Binance the first time).
      </div>
    );
  }
  const s = report.settings;
  return (
    <div className="space-y-3">
      {report.note && <p className="text-sm font-medium">{report.note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-base-content/70">
        <p>{s.fixedParams && <>Fixed settings (no selection): {Object.entries(s.fixedParams).map(([k, v]) => `${k} ${v}`).join(', ')} · </>}
          {s.coins.length} coins · settings chosen on {s.from} to {s.split}, judged on {s.split} to {s.holdout || s.to.slice(0, 10)} (unseen)
          {s.holdout && <> · holdout {s.holdout} to {s.to.slice(0, 10)}</>} ·
          costs {(s.costs.feePct + s.costs.slippagePct) * 100}% per side plus funding · {s.randomRuns} random-entry runs{s.tests ? ` · ${s.tests} tests` : ''}
        </p>
        {history.length > 1 && (
          <select className="select select-sm w-auto" value={report.id} onChange={(e) => load(e.target.value)} aria-label="Report">
            {history.map((h) => <option key={h.id} value={h.id}>{formatDateTime(h.createdAt)} · {h.passed?.length || 0} passed</option>)}
          </select>
        )}
      </div>
      <div className="glass-card overflow-x-auto">
        <table className="table table-sm">
          <thead><tr><th>Strategy</th><th>TF</th><th className="text-right">Trades</th><th className="text-right">In profit</th><th className="text-right">Avg</th><th className="text-right">Profit factor</th><th className="text-right">Total</th><th className="text-right">Worst run</th><th className="text-right">Beats random</th><th className="text-right">Coins +</th><th>Verdict</th></tr></thead>
          <tbody>
            {report.results.map((r) => {
              const key = `${r.strategy}@${r.timeframe}`;
              return [
                <tr key={key} className="cursor-pointer hover:bg-base-content/5" onClick={() => setOpen(open === key ? null : key)}>
                  <td><p className="font-medium">{r.name}</p><p className="text-xs text-base-content/50">{Object.entries(r.params).map(([k, v]) => `${k} ${v}`).join(' · ')}</p></td>
                  <td>{r.timeframe}</td>
                  <td className="text-right font-mono">{r.oos.n}</td>
                  <td className="text-right font-mono">{pct(r.oos.winRate)}</td>
                  <td className={`text-right font-mono ${r.oos.avgR > 0 ? 'text-success' : 'text-error'}`}>{r.oos.avgR ?? '—'}R</td>
                  <td className="text-right font-mono">{r.oos.profitFactor ?? '—'}</td>
                  <td className={`text-right font-mono ${r.oos.totalR > 0 ? 'text-success' : 'text-error'}`}>{r.oos.totalR}R</td>
                  <td className="text-right font-mono">−{r.oos.maxDrawdownR}R</td>
                  <td className="text-right font-mono">{r.random.percentile}%</td>
                  <td className="text-right font-mono">{pct(r.coinsPositive)}</td>
                  <td>{r.verdict.pass && r.verdict.provisional
                    ? <span className="badge badge-warning badge-soft gap-1 whitespace-nowrap" title="Passed every gate; waiting for enough holdout trades to confirm"><CircleCheck className="size-3.5" />Pass · holdout pending</span>
                    : r.verdict.pass
                    ? <span className="badge badge-success badge-soft gap-1"><CircleCheck className="size-3.5" />Pass</span>
                    : <span className="badge badge-error badge-soft gap-1"><CircleX className="size-3.5" />Fail</span>}</td>
                </tr>,
                open === key && (
                  <tr key={`${key}-x`}><td colSpan={11} className="bg-base-content/[0.03] text-xs">
                    <p className="mb-2 text-base-content/70">{r.description} Targets {r.tps.join('R / ')}R.</p>
                    {r.verdict.reasons?.length > 0 && <ul className={`mb-2 list-disc pl-5 ${r.verdict.pass ? 'text-warning' : 'text-error/90'}`}>{r.verdict.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
                    {r.informed && <p className="mb-1 text-warning">Built after seeing earlier unseen-period results, so it must also pass the holdout.</p>}
                    {r.holdout && <p className="mb-1 font-medium">Holdout ({s.holdout} onwards): {r.holdout.n} trades, avg {r.holdout.avgR ?? '—'}R, total {r.holdout.totalR}R.</p>}
                    <p className="mb-1 font-medium">Years used to choose settings: {r.is.n} trades, avg {r.is.avgR}R, total {r.is.totalR}R. Random entries: median {r.random.median}R, best 5% above {r.random.p95}R.</p>
                    <p className="mb-1 font-medium">Every setting on unseen data (a strategy that only works with one setting is fragile):</p>
                    <ul className="mb-2 pl-5">{r.grid.map((g) => <li key={JSON.stringify(g.params)} className="font-mono">{Object.entries(g.params).map(([k, v]) => `${k}=${v}`).join(', ')}: {g.oos.n} trades, avg {g.oos.avgR}R, total {g.oos.totalR}R</li>)}</ul>
                    <p className="mb-1 font-medium">By coin (unseen period):</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono">{Object.entries(r.oosByCoin).map(([c, m]) => <span key={c} className={m.totalR > 0 ? 'text-success' : m.totalR < 0 ? 'text-error' : ''}>{c.replace('USDT', '')} {m.n ? `${m.totalR}R/${m.n}` : '—'}</span>)}</div>
                  </td></tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-base-content/50">
        Pass means every gate on unseen data: at least {s.gates.minTrades} trades, average ≥ {s.gates.minAvgR}R after costs, profit factor ≥ {s.gates.minProfitFactor},
        beats {s.gates.minRandomPercentile}% of random-entry runs in the same long/short mix{s.tests ? ` (raised for the ${s.tests} tests in this run)` : ''}, profitable on ≥ {s.gates.minCoinsPositive * 100}% of coins, and profitable on the earlier years too.
        {s.holdout && ` Strategies that pass are then scored once on the holdout, data no earlier decision has seen: losing money there fails them; with fewer than ${s.holdoutGates?.minTrades ?? 20} trades the pass is provisional.`}
        Passing strategies go to paper trading next, never straight to customers.
      </p>
    </div>
  );
}

export default function CryptoSignals() {
  useDocumentTitle('Crypto signals');
  const [config, setConfig] = useState(null);
  const [filters, setFilters] = useState({ view: 'open', page: 1 });
  const [list, setList] = useState(null);
  const [stats, setStats] = useState(null);

  const loadList = useCallback(() => cryptoApi.list(filters).then(setList).catch((e) => toast.error(errorMessage(e))), [filters]);
  const loadStats = useCallback(() => cryptoApi.stats().then(setStats).catch(() => {}), []);
  useEffect(() => { cryptoApi.config().then((d) => setConfig(d.config)).catch(() => {}); loadStats(); }, [loadStats]);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { if (filters.view !== 'open') return undefined; const t = setInterval(loadList, 30000); return () => clearInterval(t); }, [filters.view, loadList]);

  const refresh = () => { loadList(); loadStats(); };
  const cancel = async (s) => {
    const msg = s.status === 'pending' ? `Cancel the ${s.symbol} signal before entry?` : `Close the ${s.symbol} trade at the market price now?`;
    if (!window.confirm(msg)) return;
    try { const res = await cryptoApi.cancel(s.id); toast.success(res.message); refresh(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const review = async (s, action) => {
    if (action === 'approve' && !window.confirm(`Publish ${s.side.toUpperCase()} ${s.symbol} to customers? Entry, stop and targets are recalculated from the current price.`)) return;
    try { const res = await cryptoApi.review(s.id, { action }); toast.success(res.message); refresh(); } catch (e) { toast.error(errorMessage(e)); refresh(); }
  };
  const trackNow = async () => { try { const res = await cryptoApi.track(); toast.success(res.message); refresh(); } catch (e) { toast.error(errorMessage(e)); } };
  const o = stats?.last30?.overall;

  return (
    <>
      <PageHeader title="Crypto signals" subtitle="Futures signals for Binance and Bybit. Every signal is tracked on 1-minute candles until it closes."
        actions={<button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={trackNow}><RefreshCw className="size-4" />Check now</button>} />

      <PostForm config={config} onPosted={refresh} />

      <div className="mb-3 mt-10 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="tabs tabs-box">
          {[['review', 'Awaiting approval'], ['open', 'Open'], ['finished', 'Finished']].map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={filters.view === v} className={`tab ${filters.view === v ? 'tab-active' : ''}`} onClick={() => setFilters({ view: v, page: 1 })}>{l}</button>)}
        </div>
        {o?.n > 0 && <p className="text-sm text-base-content/70">30 days: {o.n} closed · {Math.round(o.winRate * 100)}% in profit · avg {r(o.avgR)} · total {r(o.totalR)}</p>}
      </div>
      {!list ? <div className="skeleton h-40 rounded-box" /> : !list.items.length ? <div className="glass-card p-6 text-sm text-base-content/60">No {filters.view} signals.</div> : (
        <>
          <div className="glass-card overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>Posted</th><th>Signal</th><th>Type</th><th className="text-right">Entry</th><th className="text-right">SL</th><th className="text-right">TPs</th><th>Status</th><th className="text-right">Result</th><th>By</th><th /></tr></thead>
              <tbody>{list.items.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(s.createdAt)}</td>
                  <td className="whitespace-nowrap"><span className={`font-semibold ${s.side === 'long' ? 'text-success' : 'text-error'}`}>{s.side.toUpperCase()}</span> <span className="font-mono">{s.symbol}</span><span className="block text-xs text-base-content/50">{s.exchange} · {s.timeframe}</span></td>
                  <td className="text-xs">{KIND[kindOf(s)]}{s.visibility === 'staff' && <span className="badge badge-xs badge-info badge-soft ml-1" title="Paper trading: staff only, not sent to customers">Paper</span>}{s.note && s.source === 'auto' && <span className="block text-base-content/50">{s.note.replace(' (paper)', '')}</span>}{s.news && <span className="block text-base-content/50" title={s.news.headlines?.map((h) => `${h.direction}: ${h.title}`).join('\n') || 'No strong news either way when it fired'}>News: {s.news.supporting ? `${s.news.supporting} supporting` : 'none strong'}</span>}</td>
                  <td className="text-right font-mono text-xs">{price(s.entry)}<span className="block text-base-content/50">{s.entryType}</span></td>
                  <td className="text-right font-mono text-xs">{price(s.stop ?? s.sl)}</td>
                  <td className="text-right font-mono text-xs">{s.tps.map((tp, i) => <span key={tp} className={`block ${s.tpHit?.[i] ? 'text-success' : ''}`}>{price(tp)}{s.tpHit?.[i] ? ' ✓' : ''}</span>)}</td>
                  <td><span className={`badge badge-sm badge-soft ${STATUS_BADGE[s.status]}`}>{s.status === 'review' ? 'awaiting approval' : s.status}{s.outcome && ['closed', 'expired', 'cancelled'].includes(s.status) && s.outcome !== s.status ? ` · ${s.outcome.replace('_', ' ')}` : ''}</span>{s.status === 'review' && <span className="block text-xs text-base-content/50">proposed {formatDateTime(s.createdAt)}</span>}</td>
                  <td className={`text-right font-mono ${s.resultR > 0 ? 'text-success' : s.resultR < 0 ? 'text-error' : ''}`}>{r(s.resultR)}</td>
                  <td className="whitespace-nowrap text-xs">{s.createdBy ? fullName(s.createdBy) : 'Strategy'}</td>
                  <td className="whitespace-nowrap">
                    {['pending', 'active'].includes(s.status) && <button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => cancel(s)}>{s.status === 'pending' ? 'Cancel' : 'Close now'}</button>}
                    {s.status === 'review' && <>
                      <button type="button" className="btn btn-success btn-xs" onClick={() => review(s, 'approve')}>Approve</button>
                      <button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => review(s, 'reject')}>Reject</button>
                    </>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pagination page={list.page} pages={list.pages} total={list.total} onPage={(page) => setFilters((f) => ({ ...f, page }))} />
        </>
      )}

      {stats && (
        <div className="mt-8 grid gap-4 lg:grid-cols-2">
          <div className="glass-card overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>Type · 90 days</th><th className="text-right">Closed</th><th className="text-right">In profit</th><th className="text-right">Avg</th><th className="text-right">Total</th></tr></thead>
              <tbody>{Object.entries(stats.last90.byKind).map(([k, v]) => <tr key={k}><td>{KIND[k]}</td><td className="text-right font-mono">{v.n}</td><td className="text-right font-mono">{Math.round(v.winRate * 100)}%</td><td className="text-right font-mono">{r(v.avgR)}</td><td className="text-right font-mono">{r(v.totalR)}</td></tr>)}
                {!Object.keys(stats.last90.byKind).length && <tr><td colSpan={5} className="text-base-content/50">No closed signals yet.</td></tr>}</tbody>
            </table>
          </div>
          <div className="glass-card overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>Staff · 90 days</th><th className="text-right">Closed</th><th className="text-right">In profit</th><th className="text-right">Total</th></tr></thead>
              <tbody>{stats.staff.map((s) => <tr key={s._id}><td>{s.name}</td><td className="text-right font-mono">{s.n}</td><td className="text-right font-mono">{Math.round((s.wins / s.n) * 100)}%</td><td className="text-right font-mono">{r(s.totalR)}</td></tr>)}
                {!stats.staff.length && <tr><td colSpan={4} className="text-base-content/50">No closed staff signals yet.</td></tr>}</tbody>
            </table>
          </div>
        </div>
      )}

      <h2 className="mb-3 mt-10 flex items-center gap-2 font-semibold"><Bot className="size-5" />Automatic strategies</h2>
      <Strategies onRun={refresh} />

      <h2 className="mb-3 mt-10 flex items-center gap-2 font-semibold"><Activity className="size-5" />Market data</h2>
      <MarketData />

      <h2 className="mb-3 mt-10 flex items-center gap-2 font-semibold"><FlaskConical className="size-5" />Strategy research</h2>
      <Research />

      <h2 className="mb-3 mt-10 font-semibold">Settings</h2>
      <Settings onSaved={setConfig} />
    </>
  );
}
