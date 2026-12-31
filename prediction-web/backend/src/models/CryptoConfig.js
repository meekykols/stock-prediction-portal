import mongoose from 'mongoose';
import { RESEARCH_COINS } from '../constants/crypto.js';

const cryptoConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true, immutable: true },
    enabled: { type: Boolean, default: true },
    // Pause posting and notifications around big news; tracking of open trades continues.
    paused: { on: { type: Boolean, default: false }, reason: String, until: Date },
    styles: {
      swing: { enabled: { type: Boolean, default: true }, timeframes: { type: [String], default: () => ['1h', '4h'] } },
      day: { enabled: { type: Boolean, default: true }, timeframes: { type: [String], default: () => ['15m'] } },
    },
    // Automatic (strategy) signals, separate from what staff may post. On by default (the owner's
    // choice); staff switch them off in the console. Even when on, only strategies approved after
    // research and paper trading publish anything.
    automatic: {
      swing: { type: Boolean, default: true },
      day: { type: Boolean, default: true },
    },
    // Strategies the automatic generator runs. mode: off | paper (staff-only signals, tracked like
    // real ones) | live (customers, when the style's `automatic` switch is on). Only a superadmin
    // may set live, and only once the paper record with these exact settings qualifies.
    strategies: {
      type: [{
        _id: false,
        id: { type: String, required: true },
        timeframe: { type: String, enum: ['30m', '1h', '4h', '1d'], required: true },
        params: { type: mongoose.Schema.Types.Mixed, default: {} },
        mode: { type: String, enum: ['off', 'paper', 'live'], default: 'paper' },
        maxHoldHours: { type: Number, default: 720, min: 1, max: 2160 },
        // Set when staff published it live without it passing research and paper trading.
        unverified: { type: mongoose.Schema.Types.Mixed, default: undefined }, // { reasons, by, at }
      }],
      // The two daily strategies closest to passing research, on paper, with the settings research
      // chose under the risk limits below (31 Dec 2026).
      default: () => [
        { id: 'trend_breakout', timeframe: '1d', params: { lookback: 20, atrMult: 1.5 }, mode: 'paper', maxHoldHours: 720 },
        { id: 'time_momentum', timeframe: '1d', params: { lookback: 30, atrMult: 1.5 }, mode: 'paper', maxHoldHours: 720 },
      ],
    },
    // Staff approve each live strategy signal before customers get it. On approval the levels are
    // recalculated from the current price; unreviewed signals expire. Off: live signals publish at once.
    approval: {
      required: { type: Boolean, default: true },
      expiryMinutes: { type: Number, default: 120, min: 5, max: 1440 },
    },
    autoRules: {
      // Closed paper signals (same settings) and a positive average needed before going live.
      minPaperTrades: { type: Number, default: 30, min: 1, max: 1000 },
      // Coins the automatic strategies trade (Binance USDT perpetuals). Separate from the staff
      // universe below; defaults to the researched coins.
      coins: { type: [String], default: () => [...RESEARCH_COINS] }, // legacy: seeds Admin → Instruments once
      instrumentsSeeded: { type: Boolean, default: false },
      // 30m and 1h strategies are allowed only with this on (they lost money in research so far).
      fastTimeframes: { type: Boolean, default: false },
      // Risk limits for automatic signals; research applies the same ones (research/run.js).
      maxStopPct: { type: Number, default: 15, min: 1, max: 50 }, // never post a stop further than this from entry
      maxOpenPerStrategy: { type: Number, default: 4, min: 1, max: 50 },
      maxSameSidePerStrategy: { type: Number, default: 2, min: 1, max: 50 }, // coins move with BTC: one direction is one bet
      maxOpenTotal: { type: Number, default: 6, min: 1, max: 100 }, // across all automatic strategies
    },
    coins: {
      top: { enabled: { type: Boolean, default: true }, n: { type: Number, default: 10, min: 1, max: 100 }, exchange: { type: String, default: 'binance' } },
      fixed: { enabled: { type: Boolean, default: true }, list: { type: [String], default: () => ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'] } },
    },
    exchanges: { binance: { type: Boolean, default: true }, bybit: { type: Boolean, default: true } },
    // Plans (by slug) that see each kind of signal live. Closed signals are visible to everyone.
    plans: {
      manual: { type: [String], default: () => ['pro', 'elite'] },
      swing: { type: [String], default: () => ['elite'] },
      day: { type: [String], default: () => ['elite'] },
    },
    rules: {
      feePct: { type: Number, default: 0.0005, min: 0, max: 0.01 }, // per side, taker
      breakeven: { type: Boolean, default: true },
      limitExpiryHours: { swing: { type: Number, default: 24 }, day: { type: Number, default: 4 } },
      maxHoldHours: { swing: { type: Number, default: 168 }, day: { type: Number, default: 24 } },
      maxEntryDistancePct: { type: Number, default: 15 }, // limit entries this far from price are refused
    },
    telegram: { enabled: { type: Boolean, default: true } },
    // Paid data feeds. Keys live in backend/.env; these switches decide whether they're used.
    dataSources: {
      cryptoquant: { enabled: { type: Boolean, default: true } },
      coinglass: { enabled: { type: Boolean, default: false } },
    },
  },
  {
    timestamps: true,
    toJSON: { transform(_d, ret) { delete ret.__v; delete ret._id; delete ret.key; return ret; } },
  },
);

cryptoConfigSchema.statics.getSingleton = function getSingleton() {
  return this.findOneAndUpdate({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
};

export const CryptoConfig = mongoose.model('CryptoConfig', cryptoConfigSchema);
