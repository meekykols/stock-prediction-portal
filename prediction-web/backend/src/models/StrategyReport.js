import mongoose from 'mongoose';

// One research run: every strategy × timeframe with in-sample, unseen-period and baseline results.
const strategyReportSchema = new mongoose.Schema(
  {
    settings: mongoose.Schema.Types.Mixed,
    results: mongoose.Schema.Types.Mixed,
    durationMs: Number,
    passed: [String], // "strategy@timeframe" that cleared every gate
    note: String,
  },
  { timestamps: true, toJSON: { virtuals: true, transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } } },
);

export const StrategyReport = mongoose.model('StrategyReport', strategyReportSchema);
