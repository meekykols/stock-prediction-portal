import mongoose from 'mongoose';

// AI requests per provider per UTC day: keeps the news classifier inside its quota and shows cost.
const aiUsageSchema = new mongoose.Schema(
  {
    date: { type: String, required: true }, // YYYY-MM-DD
    provider: { type: String, required: true },
    requests: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
  },
  { timestamps: true, suppressReservedKeysWarning: true },
);
aiUsageSchema.index({ date: 1, provider: 1 }, { unique: true });

export const AiUsage = mongoose.model('AiUsage', aiUsageSchema);
