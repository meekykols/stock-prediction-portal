import { COMMODITIES } from '../instruments.service.js';

/**
 * Cheap keyword filter in front of the AI: only headlines that mention something we trade (or a
 * market-wide driver such as interest rates or war) are classified. Pure, so it's unit-tested.
 */

const COIN_NAMES = {
  BTC: ['bitcoin', 'btc'], ETH: ['ethereum', 'ether', 'eth'], BNB: ['bnb', 'binance coin'], XRP: ['xrp', 'ripple'],
  SOL: ['solana'], DOGE: ['dogecoin', 'doge'], ADA: ['cardano'], LINK: ['chainlink'], AVAX: ['avalanche', 'avax'],
  LTC: ['litecoin'], TRX: ['tron'], DOT: ['polkadot'], TON: ['toncoin'], SHIB: ['shiba inu'], SUI: ['sui network'],
};
// Words that concern the whole crypto market, so every coin we trade is a candidate.
const CRYPTO_WIDE = ['crypto', 'cryptocurrency', 'cryptocurrencies', 'stablecoin', 'stablecoins', 'crypto etf', 'digital assets', 'coinbase', 'binance', 'sec crypto'];

const CURRENCY_NAMES = {
  USD: ['dollar', 'federal reserve', 'the fed', 'fomc', 'powell', 'treasury yields', 'nonfarm', 'payrolls', 'u.s. inflation', 'us inflation'],
  EUR: ['euro', 'ecb', 'lagarde', 'eurozone', 'euro zone'],
  GBP: ['pound', 'sterling', 'bank of england', 'boe'],
  JPY: ['yen', 'bank of japan', 'boj'],
  CHF: ['swiss franc', 'snb'],
  AUD: ['australian dollar', 'aussie dollar', 'rba'],
  CAD: ['canadian dollar', 'loonie', 'bank of canada'],
  NZD: ['new zealand dollar', 'kiwi dollar', 'rbnz'],
  CNY: ['yuan', 'renminbi', 'pboc'], CNH: ['yuan', 'renminbi', 'pboc'],
  ZAR: ['rand', 'south african reserve bank'],
  NGN: ['naira', 'central bank of nigeria', 'cbn'],
  MXN: ['peso', 'banxico'],
  INR: ['rupee', 'reserve bank of india'],
};

const COMMODITY_EXTRA = {
  WTICO_USD: ['oil', 'crude', 'opec', 'opec+'], BCO_USD: ['oil', 'crude', 'opec', 'brent'],
  NATGAS_USD: ['natural gas', 'lng'], XAU_USD: ['gold', 'bullion'], XAG_USD: ['silver'],
};

// Market-wide drivers: every instrument is a candidate.
export const MACRO_TERMS = [
  'inflation', 'cpi', 'interest rate', 'interest rates', 'rate cut', 'rate cuts', 'rate hike', 'rate hikes', 'recession',
  'gdp', 'tariff', 'tariffs', 'sanctions', 'war', 'ceasefire', 'invasion', 'central bank', 'jobs report', 'unemployment',
  'stimulus', 'debt ceiling', 'government shutdown', 'default',
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (terms) => new RegExp(`(^|[^a-z0-9])(${terms.map(escapeRe).join('|')})(?=$|[^a-z0-9])`, 'i');

/** Names to look for per instrument, from its symbol and name. */
export function termsFor(inst) {
  if (inst.assetClass === 'crypto') {
    const base = inst.symbol.replace(/USDT$/, '');
    return [...new Set([...(COIN_NAMES[base] || [base.toLowerCase()]), ...(inst.name && inst.name !== base ? [inst.name.toLowerCase()] : [])])];
  }
  if (inst.assetClass === 'forex') {
    const [a, b] = inst.symbol.split('_');
    return [...new Set([inst.symbol.replace('_', '/').toLowerCase(), `${a}${b}`.toLowerCase(), ...(CURRENCY_NAMES[a] || [a.toLowerCase()]), ...(CURRENCY_NAMES[b] || [b.toLowerCase()])])];
  }
  const c = COMMODITIES[inst.symbol];
  return [...new Set([...(c ? [c.name.toLowerCase(), ...c.aliases.map((x) => x.toLowerCase())] : []), ...(COMMODITY_EXTRA[inst.symbol] || [])])]
    .filter((t) => t.length > 2 || t === 'oil');
}

/** A matcher over the enabled instruments: title -> candidate symbols, ['*'] for market-wide, [] for none. */
export function buildMatcher(instruments) {
  const per = instruments.map((i) => ({ symbol: i.symbol, assetClass: i.assetClass, re: wordRe(termsFor(i)) }));
  const cryptoWide = wordRe(CRYPTO_WIDE);
  const macro = wordRe(MACRO_TERMS);
  return (text) => {
    const t = String(text || '');
    if (macro.test(t)) return ['*'];
    const hits = new Set(per.filter((p) => p.re.test(t)).map((p) => p.symbol));
    if (cryptoWide.test(t)) for (const p of per) if (p.assetClass === 'crypto') hits.add(p.symbol);
    return [...hits];
  };
}

/** Same story on different sites: lowercase words only, first 120 characters. */
export const titleKey = (title) => String(title || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
