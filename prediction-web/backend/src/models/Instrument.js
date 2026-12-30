import mongoose from 'mongoose';

export const ASSET_CLASSES_TRADED = ['crypto', 'forex', 'commodity'];

/**
 * Instruments the signal models trade, managed by staff in the console. Crypto trades on Binance
 * USDT perpetuals (checked against Binance when added). Forex and commodities use OANDA's naming
 * (EUR_USD, XAU_USD); they're checked against OANDA once an OANDA key is configured, until then
 * `verified` stays false.
 */
const instrumentSchema = new mongoose.Schema(
  {
    assetClass: { type: String, enum: ASSET_CLASSES_TRADED, required: true },
    symbol: { type: String, required: true, trim: true, uppercase: true }, // BTCUSDT, EUR_USD, XAU_USD
    name: { type: String, trim: true, maxlength: 60 },
    provider: { type: String, enum: ['binance', 'oanda'], required: true },
    enabled: { type: Boolean, default: true },
    verified: { type: Boolean, default: false },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: { virtuals: true, transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } } },
);

instrumentSchema.index({ assetClass: 1, symbol: 1 }, { unique: true });

export const Instrument = mongoose.model('Instrument', instrumentSchema);
