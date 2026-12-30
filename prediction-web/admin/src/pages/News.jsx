import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowDownRight, ArrowUpRight, CircleAlert, Minus, Play, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import { newsApi } from '../api/endpoints';
import { errorMessage, fieldErrors } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime } from '../utils/format';

const STATUS_BADGE = { classified: 'badge-success', irrelevant: 'badge-ghost', pending: 'badge-info', failed: 'badge-error', stale: 'badge-ghost' };
const DIR = {
  bullish: { icon: ArrowUpRight, cls: 'text-success' },
  bearish: { icon: ArrowDownRight, cls: 'text-error' },
  neutral: { icon: Minus, cls: 'text-base-content/60' },
};
const short = (s) => s.replace(/USDT$/, '').replace('_', '/');

function Impact({ i }) {
  const d = DIR[i.direction];
  return (
    <span className={`badge badge-sm badge-soft gap-1 ${i.severity === 'high' ? 'badge-warning' : 'badge-ghost'}`} title={`${i.direction}, ${i.severity} severity, ${Math.round(i.confidence * 100)}% confident, effect over ${i.horizon}`}>
      <d.icon className={`size-3.5 ${d.cls}`} />{short(i.symbol)} · {i.severity}
    </span>
  );
}

function Settings({ data, onSaved }) {
  const { user } = useAuth();
  const superadmin = user?.role === 'superadmin';
  const [c, setC] = useState(data.config);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setC((x) => ({ ...x, ...patch }));
  const setIn = (k, patch) => setC((x) => ({ ...x, [k]: { ...x[k], ...patch } }));
  const feeds = c.sources.rss.feeds;
  const setFeeds = (list) => setC((x) => ({ ...x, sources: { ...x.sources, rss: { ...x.sources.rss, feeds: list } } }));
  const save = async () => {
    setSaving(true);
    try {
      const body = { enabled: c.enabled, sources: c.sources, limits: c.limits, veto: c.veto, ...(superadmin && { provider: c.provider, models: c.models }) };
      const res = await newsApi.saveConfig(body);
      toast.success(res.message); onSaved();
    } catch (e) { toast.error(Object.values(fieldErrors(e))[0] || errorMessage(e)); } finally { setSaving(false); }
  };
  const providerReady = data.configured[c.provider];

  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <div className="glass-card space-y-3 p-5">
        <h3 className="font-semibold">AI classifier</h3>
        <label className="label cursor-pointer justify-between text-sm">News on
          <input type="checkbox" className="toggle toggle-sm toggle-success" checked={c.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">Provider
          <select className="select select-sm w-auto" value={c.provider} disabled={!superadmin} onChange={(e) => set({ provider: e.target.value })}>
            <option value="gemini">Google Gemini (free tier)</option>
            <option value="claude">Anthropic Claude (paid)</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">Model
          <input className="input input-sm w-48 font-mono" value={c.models[c.provider]} disabled={!superadmin} onChange={(e) => setIn('models', { [c.provider]: e.target.value })} />
        </label>
        {!providerReady && <p className="flex items-start gap-2 text-xs text-warning"><CircleAlert className="mt-0.5 size-4 shrink-0" />{c.provider === 'gemini' ? 'Add GEMINI_API_KEY to backend/.env (free key at aistudio.google.com) and restart.' : 'Add ANTHROPIC_API_KEY to backend/.env (key from platform.claude.com) and restart.'} Headlines are still collected meanwhile.</p>}
        {c.provider === 'claude' && <p className="text-xs text-base-content/60">Claude is billed per use. Watch the daily request count below.</p>}
        {!superadmin && <p className="text-xs text-base-content/50">Only a superadmin can change the provider or model.</p>}
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="form-control"><span className="mb-1 text-xs">Requests / minute</span><input type="number" min={1} className="input input-sm" value={c.limits.requestsPerMinute} onChange={(e) => setIn('limits', { requestsPerMinute: Number(e.target.value) })} /></label>
          <label className="form-control"><span className="mb-1 text-xs">Requests / day</span><input type="number" min={1} className="input input-sm" value={c.limits.requestsPerDay} onChange={(e) => setIn('limits', { requestsPerDay: Number(e.target.value) })} /></label>
          <label className="form-control"><span className="mb-1 text-xs">Headlines per request</span><input type="number" min={1} max={50} className="input input-sm" value={c.limits.batchSize} onChange={(e) => setIn('limits', { batchSize: Number(e.target.value) })} /></label>
          <label className="form-control"><span className="mb-1 text-xs">Requests per run</span><input type="number" min={1} className="input input-sm" value={c.limits.maxRequestsPerRun} onChange={(e) => setIn('limits', { maxRequestsPerRun: Number(e.target.value) })} /></label>
        </div>
        <p className="text-xs text-base-content/50">Defaults stay inside Gemini&apos;s free tier (about 10 a minute and 1,500 a day).</p>
      </div>

      <div className="glass-card space-y-3 p-5">
        <h3 className="font-semibold">News over chart signals</h3>
        <label className="label cursor-pointer justify-between text-sm">Block signals against the news
          <input type="checkbox" className="toggle toggle-sm toggle-primary" checked={c.veto.enabled} onChange={(e) => setIn('veto', { enabled: e.target.checked })} />
        </label>
        <p className="text-xs text-base-content/60">A strategy signal is not posted when a recent headline clearly points the other way for that instrument (for example a long while a high-severity bearish story is live). Applies to paper and live signals, so the paper record measures the combined system.</p>
        <label className="flex items-center justify-between gap-3 text-sm">Look back
          <span className="flex items-center gap-1"><input type="number" min={1} max={168} className="input input-sm w-20" value={c.veto.hours} onChange={(e) => setIn('veto', { hours: Number(e.target.value) })} />hours</span>
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">Block on news of at least
          <select className="select select-sm w-auto" value={c.veto.minSeverity} onChange={(e) => setIn('veto', { minSeverity: e.target.value })}>
            <option value="high">High severity</option><option value="medium">Medium severity</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">…and confidence of at least
          <span className="flex items-center gap-1"><input type="number" min={0} max={100} step={5} className="input input-sm w-20" value={Math.round(c.veto.minConfidence * 100)} onChange={(e) => setIn('veto', { minConfidence: Number(e.target.value) / 100 })} />%</span>
        </label>
      </div>

      <div className="glass-card space-y-3 p-5">
        <h3 className="font-semibold">Sources (free)</h3>
        <label className="label cursor-pointer justify-between text-sm">GDELT world news
          <input type="checkbox" className="toggle toggle-sm toggle-primary" checked={c.sources.gdelt.enabled} onChange={(e) => setC((x) => ({ ...x, sources: { ...x.sources, gdelt: { enabled: e.target.checked } } }))} />
        </label>
        <label className="label cursor-pointer justify-between text-sm">RSS feeds
          <input type="checkbox" className="toggle toggle-sm toggle-primary" checked={c.sources.rss.enabled} onChange={(e) => setC((x) => ({ ...x, sources: { ...x.sources, rss: { ...x.sources.rss, enabled: e.target.checked } } }))} />
        </label>
        <ul className="space-y-1">
          {feeds.map((f, i) => (
            <li key={i} className="flex items-center gap-1">
              <input className="input input-xs w-24" value={f.name} onChange={(e) => setFeeds(feeds.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} aria-label="Feed name" />
              <input className="input input-xs flex-1 font-mono" value={f.url} onChange={(e) => setFeeds(feeds.map((x, k) => (k === i ? { ...x, url: e.target.value } : x)))} aria-label="Feed link" />
              <button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => setFeeds(feeds.filter((_, k) => k !== i))} aria-label="Remove feed"><Trash2 className="size-3.5" /></button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-ghost btn-xs border-base-content/10" onClick={() => setFeeds([...feeds, { name: '', url: 'https://' }])}><Plus className="size-3" />Add feed</button>
        <p className="text-xs text-base-content/50">Headlines are used to classify news and shown here with a link to the source. Check a feed&apos;s terms before showing its headlines to customers.</p>
      </div>

      <div className="xl:col-span-3">
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? <span className="loading loading-spinner loading-xs" /> : <Save className="size-4" />} Save settings</button>
      </div>
    </div>
  );
}

export default function News() {
  useDocumentTitle('News');
  const [filters, setFilters] = useState({ status: 'classified', symbol: '', direction: '', page: 1 });
  const [data, setData] = useState(null);
  const load = useCallback(() => newsApi.list(filters).then(setData).catch((e) => toast.error(errorMessage(e))), [filters]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!data?.running) return undefined; const t = setInterval(load, 5000); return () => clearInterval(t); }, [data?.running, load]);
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const run = async () => { try { const r = await newsApi.run(); toast.success(r.message); setTimeout(load, 1500); } catch (e) { toast.error(errorMessage(e)); } };
  const retry = async () => { try { const r = await newsApi.retry(); toast.success(r.message); load(); } catch (e) { toast.error(errorMessage(e)); } };
  if (!data) return <div className="skeleton h-64 rounded-box" />;
  const u = data.usage;
  const l = data.last24h;

  return (
    <>
      <PageHeader title="News" subtitle="Headlines from free sources, filtered to what we trade and classified by AI. Read every 10 minutes."
        actions={<button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={run} disabled={data.running}>{data.running ? <span className="loading loading-spinner loading-xs" /> : <Play className="size-4" />} Run now</button>} />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="glass-card p-4"><p className="text-xs text-base-content/60">AI requests today ({u.provider})</p><p className="mt-1 font-display text-2xl font-semibold">{u.requests} <span className="text-sm text-base-content/50">/ {u.limit}</span></p><p className="text-xs text-base-content/50">{(u.inputTokens + u.outputTokens).toLocaleString()} tokens · {u.errors} errors</p></div>
        <div className="glass-card p-4"><p className="text-xs text-base-content/60">Last 24 hours</p><p className="mt-1 font-display text-2xl font-semibold">{l.classified || 0} <span className="text-sm text-base-content/50">market-moving</span></p><p className="text-xs text-base-content/50">{l.irrelevant || 0} not relevant · {l.pending || 0} waiting · {l.failed || 0} failed</p></div>
      </div>

      <Settings key={JSON.stringify(data.config)} data={data} onSaved={load} />

      <div className="mb-3 mt-10 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-semibold">Headlines</h2>
        <div className="flex flex-wrap gap-2">
          <select className="select select-sm w-auto" value={filters.status} onChange={(e) => setFilter({ status: e.target.value })} aria-label="Status">
            <option value="classified">Market-moving</option><option value="irrelevant">Not relevant</option><option value="pending">Waiting</option><option value="failed">Failed</option><option value="stale">Too old</option><option value="">All</option>
          </select>
          <select className="select select-sm w-auto" value={filters.direction} onChange={(e) => setFilter({ direction: e.target.value })} aria-label="Direction">
            <option value="">Any direction</option><option value="bullish">Bullish</option><option value="bearish">Bearish</option><option value="neutral">Neutral</option>
          </select>
          <input className="input input-sm w-32" placeholder="Symbol, e.g. BTCUSDT" value={filters.symbol} onChange={(e) => setFilter({ symbol: e.target.value })} aria-label="Symbol" />
          {filters.status === 'failed' && <button type="button" className="btn btn-sm btn-ghost border-base-content/10" onClick={retry}><RefreshCw className="size-4" />Retry failed</button>}
        </div>
      </div>
      {!data.items.length ? <div className="glass-card p-6 text-sm text-base-content/60">No headlines match.</div> : (
        <>
          <div className="glass-card overflow-x-auto">
            <table className="table table-sm">
              <thead><tr><th>Published</th><th>Headline</th><th>Impact</th><th>Status</th></tr></thead>
              <tbody>{data.items.map((n) => (
                <tr key={n.id}>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(n.publishedAt)}<span className="block text-base-content/50">{n.sourceName}</span></td>
                  <td className="max-w-xl"><a href={n.url} target="_blank" rel="noreferrer noopener" className="link link-hover font-medium">{n.title}</a>
                    {n.classification?.reason && <p className="text-xs text-base-content/60">{n.classification.reason}</p>}
                    {n.classification?.error && <p className="text-xs text-error">{n.classification.error}</p>}</td>
                  <td><div className="flex max-w-xs flex-wrap gap-1">{(n.classification?.impacts || []).map((i) => <Impact key={i.symbol} i={i} />)}</div></td>
                  <td className="whitespace-nowrap"><span className={`badge badge-sm badge-soft ${STATUS_BADGE[n.status]}`}>{n.status}</span>{n.classification?.provider && <span className="block text-xs text-base-content/50">{n.classification.provider}</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={(page) => setFilter({ page })} />
        </>
      )}
    </>
  );
}
