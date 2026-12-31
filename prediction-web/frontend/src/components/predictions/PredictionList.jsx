import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, CandlestickChart, ChevronRight, Trophy } from 'lucide-react';
import { assetLabel, formatDateTime, formatPct, formatPrice, formatProb } from '../../utils/format';

function MarketRow({ p }) {
  const s = p.summary;
  const up = s.direction === 'up';
  const money = (v) => formatPrice(v, s.currency, s.lastClose);
  return (
    <>
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary"><CandlestickChart className="size-5" /></div>
      <div className="min-w-0 flex-1">
        <p className="font-mono font-semibold">{s.displayName || s.ticker}</p>
        <p className="text-xs text-base-content/50">{assetLabel(s.assetClass)} · {s.horizonDays}-day range · {formatDateTime(p.createdAt)}</p>
      </div>
      <div className="text-right">
        {s.range80 ? (
          <>
            <p className="font-mono text-sm">{money(s.range80[0])} – {money(s.range80[1])}</p>
            <p className="text-xs text-base-content/50">80% likely range</p>
          </>
        ) : (
          // Forecasts saved before ranges led: the old model target, kept as it was.
          <>
            <p className="font-mono text-sm">{money(s.targetPrice)}</p>
            <p className={`flex items-center justify-end gap-0.5 text-xs font-medium ${up ? 'text-success' : 'text-error'}`}>
              {up ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}{formatPct(s.changePct)} (old model target)
            </p>
          </>
        )}
      </div>
    </>
  );
}

function SportsRow({ p }) {
  const s = p.summary;
  const pick = { home: s.home, draw: 'Draw', away: s.away }[s.pick?.outcome];
  return (
    <>
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary/15 text-secondary"><Trophy className="size-5" /></div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{s.home} vs {s.away}</p>
        <p className="truncate text-xs text-base-content/50">{s.league} · {formatDateTime(s.kickoff)}</p>
      </div>
      <div className="text-right">
        <p className="max-w-32 truncate text-sm">{pick}</p>
        <p className="text-xs text-base-content/60">{formatProb(s.pick?.probability)}</p>
      </div>
    </>
  );
}

export default function PredictionList({ items }) {
  return (
    <ul className="glass-card divide-y divide-base-content/10">
      {items.map((p) => (
        <li key={p.id}>
          <Link to={`/app/predictions/${p.id}`} className="flex items-center gap-4 px-4 py-3 transition hover:bg-base-content/5 sm:px-5">
            {p.type === 'market' ? <MarketRow p={p} /> : <SportsRow p={p} />}
            <ChevronRight className="size-4 shrink-0 text-base-content/30" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
