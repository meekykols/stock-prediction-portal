import { CryptoConfig, Instrument } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { RESEARCH_COINS } from '../constants/crypto.js';
import { resolveSymbol } from './exchanges/index.js';

/**
 * The instrument registry: which coins, forex pairs and commodities the signal models trade.
 * Staff type friendly names ("EUR/USD", "gold", "btc"); they're stored in the provider's naming.
 */

// OANDA names for common commodities, with the words staff are likely to type.
export const COMMODITIES = {
  XAU_USD: { name: 'Gold', aliases: ['GOLD', 'XAU', 'XAUUSD'] },
  XAG_USD: { name: 'Silver', aliases: ['SILVER', 'XAG', 'XAGUSD'] },
  XPT_USD: { name: 'Platinum', aliases: ['PLATINUM', 'XPT'] },
  XPD_USD: { name: 'Palladium', aliases: ['PALLADIUM', 'XPD'] },
  XCU_USD: { name: 'Copper', aliases: ['COPPER', 'XCU'] },
  WTICO_USD: { name: 'Crude oil (WTI)', aliases: ['OIL', 'WTI', 'CRUDE', 'CRUDEOIL', 'USOIL'] },
  BCO_USD: { name: 'Brent crude oil', aliases: ['BRENT', 'UKOIL'] },
  NATGAS_USD: { name: 'Natural gas', aliases: ['NATGAS', 'GAS', 'NATURALGAS'] },
  CORN_USD: { name: 'Corn', aliases: ['CORN'] },
  WHEAT_USD: { name: 'Wheat', aliases: ['WHEAT'] },
  SOYBN_USD: { name: 'Soybeans', aliases: ['SOYBEANS', 'SOYBEAN', 'SOY'] },
  SUGAR_USD: { name: 'Sugar', aliases: ['SUGAR'] },
};

const squash = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** "eur/usd", "EURUSD", "EUR_USD" -> EUR_USD. Pure. */
export function forexSymbol(raw) {
  const s = squash(raw);
  if (!/^[A-Z]{6}$/.test(s)) return null;
  return `${s.slice(0, 3)}_${s.slice(3)}`;
}

/** "gold", "XAUUSD", "XAU_USD" -> XAU_USD; unknown names in OANDA form are accepted as typed. Pure. */
export function commoditySymbol(raw) {
  const s = squash(raw);
  for (const [symbol, c] of Object.entries(COMMODITIES)) {
    if (squash(symbol) === s || c.aliases.includes(s)) return symbol;
  }
  const typed = String(raw || '').toUpperCase().trim();
  return /^[A-Z0-9]{2,10}_[A-Z]{3}$/.test(typed) ? typed : null;
}

/** Turns what staff typed into a stored instrument, checking crypto against Binance. */
export async function normalize(assetClass, raw) {
  if (assetClass === 'crypto') {
    const info = await resolveSymbol('binance', raw); // throws a clear message if not listed
    return { symbol: info.symbol, name: info.base, provider: 'binance', verified: true };
  }
  if (assetClass === 'forex') {
    const symbol = forexSymbol(raw);
    if (!symbol) throw new ApiError(422, `"${raw}" isn't a currency pair. Use the form EUR/USD.`, { symbol: 'Use the form EUR/USD' });
    return { symbol, name: symbol.replace('_', '/'), provider: 'oanda', verified: false };
  }
  if (assetClass === 'commodity') {
    const symbol = commoditySymbol(raw);
    if (!symbol) throw new ApiError(422, `"${raw}" isn't a commodity we recognise. Try gold, silver, oil, brent, natural gas, copper, or OANDA's name such as XAU_USD.`, { symbol: 'Unknown commodity' });
    return { symbol, name: COMMODITIES[symbol]?.name || symbol, provider: 'oanda', verified: false };
  }
  throw ApiError.badRequest('Choose crypto, forex or commodity');
}

/**
 * First use: the crypto list starts as the coins the automatic strategies already trade (the
 * researched 10 by default), so nothing changes for them.
 */
async function ensureSeeded() {
  const config = await CryptoConfig.getSingleton();
  if (config.autoRules?.instrumentsSeeded) return;
  const coins = config.autoRules?.coins?.length ? config.autoRules.coins : RESEARCH_COINS;
  if (!(await Instrument.exists({ assetClass: 'crypto' }))) {
    await Instrument.insertMany(coins.map((symbol) => ({
      assetClass: 'crypto', symbol, name: symbol.replace(/USDT$/, ''), provider: 'binance', verified: true,
    })), { ordered: false }).catch(() => {});
  }
  config.set('autoRules.instrumentsSeeded', true);
  await config.save();
}

export async function listInstruments({ assetClass } = {}) {
  await ensureSeeded();
  const filter = assetClass ? { assetClass } : {};
  return Instrument.find(filter).sort({ assetClass: 1, enabled: -1, symbol: 1 }).populate('addedBy', 'firstName lastName');
}

/** Enabled coins for the automatic crypto strategies. */
export async function tradedCoins() {
  await ensureSeeded();
  return (await Instrument.find({ assetClass: 'crypto', enabled: true }).sort({ symbol: 1 })).map((i) => i.symbol);
}

export async function addInstrument({ assetClass, symbol, name }, user) {
  const n = await normalize(assetClass, symbol);
  if (await Instrument.exists({ assetClass, symbol: n.symbol })) throw ApiError.conflict(`${n.symbol} is already on the list`);
  return Instrument.create({ assetClass, ...n, ...(name && { name }), addedBy: user._id });
}

export async function updateInstrument(id, { enabled, name }) {
  const inst = await Instrument.findById(id);
  if (!inst) throw ApiError.notFound('Instrument not found');
  if (enabled !== undefined) inst.enabled = enabled;
  if (name !== undefined) inst.name = name;
  await inst.save();
  return inst;
}

export async function removeInstrument(id) {
  const inst = await Instrument.findByIdAndDelete(id);
  if (!inst) throw ApiError.notFound('Instrument not found');
  return inst;
}
