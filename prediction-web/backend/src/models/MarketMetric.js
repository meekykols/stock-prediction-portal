import mongoose from 'mongoose';

/**
 * Daily market metrics from paid data providers (CryptoQuant now, CoinGlass later), stored as
 * they're collected so we build our own history: the current CryptoQuant plan only serves the
 * last 30 days, and research needs years.
 */
const marketMetricSchema = new mongoose.Schema(
  {
    source: { type: String, enum: ['cryptoquant', 'coinglass'], required: true },
    asset: { type: String, required: true }, // btc, eth
    metric: { type: String, required: true }, // e.g. liquidations
    date: { type: String, required: true }, // YYYY-MM-DD (UTC)
    values: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true, toJSON: { transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } } },
);

marketMetricSchema.index({ source: 1, asset: 1, metric: 1, date: 1 }, { unique: true });

export const MarketMetric = mongoose.model('MarketMetric', marketMetricSchema);
