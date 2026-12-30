import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CircleAlert, Plus, Trash2 } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { instrumentsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { fullName } from '../utils/format';

const CLASSES = [
  { value: 'crypto', label: 'Crypto', placeholder: 'e.g. BTC, ETH, SOLUSDT', hint: 'Binance USDT perpetuals. Checked against Binance when added.' },
  { value: 'forex', label: 'Forex', placeholder: 'e.g. EUR/USD, GBPJPY', hint: 'Any currency pair, written EUR/USD. Checked against OANDA once it is connected.' },
  { value: 'commodity', label: 'Commodities', placeholder: 'e.g. gold, oil, XAU_USD', hint: 'Plain names work (gold, silver, oil, brent, natural gas, copper…). Checked against OANDA once it is connected.' },
];
// The coins every strategy was researched on (backend/src/constants/crypto.js).
const RESEARCHED = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'XRPUSDT', 'SOLUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT', 'AVAXUSDT', 'LTCUSDT'];

export default function Instruments() {
  useDocumentTitle('Instruments');
  const [tab, setTab] = useState('crypto');
  const [data, setData] = useState(null);
  const [symbol, setSymbol] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => instrumentsApi.list({ assetClass: tab }).then(setData).catch((e) => toast.error(errorMessage(e))), [tab]);
  useEffect(() => { setData(null); load(); }, [load]);
  const cls = CLASSES.find((c) => c.value === tab);

  const add = async (value = symbol) => {
    if (!value.trim()) return;
    setBusy(true);
    try { const res = await instrumentsApi.create({ assetClass: tab, symbol: value.trim() }); toast.success(res.message); setSymbol(''); load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const toggle = async (i) => { try { await instrumentsApi.update(i.id, { enabled: !i.enabled }); load(); } catch (e) { toast.error(errorMessage(e)); } };
  const remove = async (i) => {
    if (!window.confirm(`Remove ${i.name || i.symbol}? Open signals on it keep being tracked.`)) return;
    try { const res = await instrumentsApi.remove(i.id); toast.success(res.message); load(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const items = data?.items || [];
  const untested = tab === 'crypto' ? items.filter((i) => i.enabled && !RESEARCHED.includes(i.symbol)) : [];
  const listed = new Set(items.map((i) => i.symbol));

  return (
    <>
      <PageHeader title="Instruments" subtitle="The coins, forex pairs and commodities the signal models trade." />
      <div role="tablist" className="tabs tabs-box mb-4 w-fit">
        {CLASSES.map((c) => <button key={c.value} type="button" role="tab" aria-selected={tab === c.value} className={`tab ${tab === c.value ? 'tab-active' : ''}`} onClick={() => setTab(c.value)}>{c.label}</button>)}
      </div>

      <div className="glass-card mb-4 space-y-3 p-5">
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input input-sm w-64" placeholder={cls.placeholder} value={symbol} onChange={(e) => setSymbol(e.target.value)} aria-label="Symbol" />
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !symbol.trim()}><Plus className="size-4" />Add</button>
        </form>
        <p className="text-xs text-base-content/60">{cls.hint}</p>
        {tab === 'commodity' && data?.commodities && (
          <div className="flex flex-wrap gap-1">
            {data.commodities.filter((c) => !listed.has(c.symbol)).map((c) => <button key={c.symbol} type="button" className="btn btn-ghost btn-xs border-base-content/10" onClick={() => add(c.symbol)} disabled={busy}><Plus className="size-3" />{c.name}</button>)}
          </div>
        )}
        {tab === 'crypto' && <p className="text-xs text-base-content/60">Enabled coins are traded by the automatic crypto strategies (paper and live).</p>}
        {tab !== 'crypto' && !data?.oandaConfigured && (
          <p className="flex items-center gap-2 text-xs text-warning"><CircleAlert className="size-4" />OANDA isn&apos;t connected yet: forex and commodity signals start once an OANDA API token is added. You can build the list now.</p>
        )}
        {untested.length > 0 && (
          <p className="flex items-center gap-2 text-xs text-warning"><CircleAlert className="size-4" />{untested.map((i) => i.symbol.replace('USDT', '')).join(', ')} {untested.length === 1 ? 'was' : 'were'} not in the research: the strategies haven&apos;t been tested on {untested.length === 1 ? 'it' : 'them'}, and the paper record will now include {untested.length === 1 ? 'it' : 'them'}.</p>
        )}
      </div>

      {!data ? <div className="skeleton h-40 rounded-box" /> : !items.length ? <div className="glass-card p-6 text-sm text-base-content/60">No {cls.label.toLowerCase()} yet.</div> : (
        <div className="glass-card overflow-x-auto">
          <table className="table table-sm">
            <thead><tr><th>Instrument</th><th>Symbol</th><th>Source</th><th>Checked</th><th>Added by</th><th>Trading</th><th /></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id} className={i.enabled ? '' : 'opacity-60'}>
                <td className="font-medium">{i.name || i.symbol}{tab === 'crypto' && RESEARCHED.includes(i.symbol) && <span className="badge badge-xs badge-ghost ml-2">researched</span>}</td>
                <td className="font-mono text-xs">{i.symbol}</td>
                <td className="text-xs">{i.provider === 'binance' ? 'Binance' : 'OANDA'}</td>
                <td className="text-xs">{i.verified ? 'Yes' : <span className="text-base-content/50">When OANDA is connected</span>}</td>
                <td className="text-xs">{i.addedBy ? fullName(i.addedBy) : 'Default'}</td>
                <td><input type="checkbox" className="toggle toggle-sm toggle-success" checked={i.enabled} onChange={() => toggle(i)} aria-label={`Trade ${i.symbol}`} /></td>
                <td><button type="button" className="btn btn-ghost btn-xs text-error" onClick={() => remove(i)} aria-label="Remove"><Trash2 className="size-4" /></button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
