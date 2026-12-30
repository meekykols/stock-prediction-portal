import mongoose from 'mongoose';

// Free feeds that respond to automated reads (checked December 2026).
export const DEFAULT_FEEDS = [
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { name: 'FXStreet', url: 'https://www.fxstreet.com/rss/news' },
  { name: 'OilPrice', url: 'https://oilprice.com/rss/main' },
  { name: 'BBC Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
];

const newsConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true, immutable: true },
    enabled: { type: Boolean, default: true },
    // Which AI classifies headlines. Gemini's free tier by default; Claude when switched.
    provider: { type: String, enum: ['gemini', 'claude'], default: 'gemini' },
    models: {
      // Flash-Lite: answered in ~3 s where the larger Flash models took 70 s or timed out (Dec 2026).
      gemini: { type: String, default: 'gemini-3.5-flash-lite' },
      claude: { type: String, default: 'claude-opus-5-5' },
    },
    sources: {
      gdelt: { enabled: { type: Boolean, default: true } },
      rss: {
        enabled: { type: Boolean, default: true },
        feeds: { type: [{ _id: false, name: String, url: String }], default: () => DEFAULT_FEEDS.map((f) => ({ ...f })) },
      },
    },
    // Stays inside Gemini's free tier (about 10 requests a minute, 1,500 a day) with room to spare.
    limits: {
      requestsPerMinute: { type: Number, default: 8, min: 1, max: 1000 },
      requestsPerDay: { type: Number, default: 1000, min: 1, max: 100000 },
      batchSize: { type: Number, default: 20, min: 1, max: 50 },
      maxRequestsPerRun: { type: Number, default: 10, min: 1, max: 200 },
    },
    // "Fundamentals over technicals": a strategy signal is blocked when recent classified news
    // points clearly the other way for that instrument.
    veto: {
      enabled: { type: Boolean, default: true },
      hours: { type: Number, default: 24, min: 1, max: 168 },
      minSeverity: { type: String, enum: ['medium', 'high'], default: 'high' },
      minConfidence: { type: Number, default: 0.6, min: 0, max: 1 },
    },
  },
  { timestamps: true, toJSON: { transform(_d, ret) { delete ret.__v; delete ret._id; delete ret.key; return ret; } } },
);

newsConfigSchema.statics.getSingleton = function getSingleton() {
  return this.findOneAndUpdate({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
};

export const NewsConfig = mongoose.model('NewsConfig', newsConfigSchema);
