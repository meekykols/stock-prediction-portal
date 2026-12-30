import mongoose from 'mongoose';

const impactSchema = new mongoose.Schema(
  {
    symbol: String, // an instrument symbol (BTCUSDT, EUR_USD, XAU_USD)
    direction: { type: String, enum: ['bullish', 'bearish', 'neutral'] },
    severity: { type: String, enum: ['low', 'medium', 'high'] },
    confidence: Number, // 0-1
    horizon: { type: String, enum: ['hours', 'days', 'weeks'] },
  },
  { _id: false },
);

/**
 * A news headline from a free source, kept if it mentions something we trade, then classified by
 * the AI provider: which instruments it moves, which way, how much. Kept as training data.
 */
const newsItemSchema = new mongoose.Schema(
  {
    source: { type: String, enum: ['gdelt', 'rss', 'finnhub'], required: true },
    sourceName: String, // feed or site name, for attribution
    url: { type: String, required: true },
    key: { type: String, required: true }, // normalised title, to drop the same story from other sites
    title: { type: String, required: true },
    summary: String,
    publishedAt: { type: Date, required: true },
    candidates: [String], // instruments the keyword filter matched; ['*'] = market-wide (rates, war…)
    status: { type: String, enum: ['pending', 'classified', 'irrelevant', 'failed', 'stale'], default: 'pending', index: true },
    classification: {
      _id: false,
      provider: String,
      model: String,
      at: Date,
      reason: String,
      impacts: { type: [impactSchema], default: undefined },
      error: String,
    },
  },
  { timestamps: true, toJSON: { virtuals: true, transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } } },
);

newsItemSchema.index({ url: 1 }, { unique: true });
newsItemSchema.index({ key: 1 });
newsItemSchema.index({ 'classification.impacts.symbol': 1, publishedAt: -1 });
newsItemSchema.index({ publishedAt: -1 });

export const NewsItem = mongoose.model('NewsItem', newsItemSchema);
