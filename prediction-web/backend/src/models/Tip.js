import mongoose from 'mongoose';
import { SPORTS } from '../constants/sports.js';
import { approvalSchema } from '../utils/approval.js';

const { Mixed } = mongoose.Schema.Types;
const side = { _id: false, id: Number, name: String, logo: String };

/**
 * One published tip per event. Generated before the start, never changed after kick-off,
 * then settled from the final result. Kept forever: it's the track record and training data.
 */
const tipSchema = new mongoose.Schema(
  {
    sport: { type: String, enum: SPORTS, required: true },
    eventId: { type: Number, required: true },
    date: { type: String, required: true }, // YYYY-MM-DD (UTC) of the start
    kickoff: { type: Date, required: true },
    league: { _id: false, id: Number, name: String, country: String, logo: String, season: Mixed },
    home: side,
    away: side,
    extra: { type: Mixed, default: {} },
    model: { _id: false, name: String, description: String },
    prediction: {
      _id: false,
      pick: { _id: false, market: String, outcome: String, probability: Number, odds: Number },
      probabilities: Mixed,
      predictedScore: Mixed,
      markets: Mixed,
      confidence: { type: String, enum: ['low', 'medium', 'high'] },
      details: Mixed,
      inputs: Mixed,
      source: { type: String, enum: ['model', 'blend', 'market'], default: 'model' },
      model: Mixed, // the model's own chances, kept to measure model vs market
      market: Mixed, // bookmakers' consensus: odds, margin-free chances, margin
      value: Mixed, // outcome the model rates clearly above the bookmakers
    },
    approval: { type: approvalSchema, default: undefined }, // see utils/approval.js
    featured: { type: Boolean, default: false }, // "Top tip"
    generatedAt: Date,
    refreshedAt: Date, // set by the pre-kick-off refresh; later scheduled runs leave the tip alone
    earlierPick: Mixed, // the pick before that refresh, when the refresh changed it
    // Bookmakers' consensus just before the start: { at, odds, probabilities, bookmakers, margin, clv }
    // or { at, missing: true }. clv.pick / clv.value: expected profit per unit at the published price
    // if the closing price is the fair one; above 0 means the tip beat the closing line.
    closing: Mixed,
    status: { _id: false, short: String, long: String, state: String },
    result: {
      _id: false,
      state: { type: String, enum: ['pending', 'won', 'lost', 'void'], default: 'pending' },
      score: Mixed,
      winner: String,
      markets: Mixed, // [{key, line, outcome, won}]
      settledAt: Date,
      note: String,
      // Profit per 1-unit stake at the consensus price (won: odds - 1, lost: -1, void: 0).
      returns: { _id: false, pick: Number, value: Number },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true, transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } },
  },
);

tipSchema.index({ sport: 1, eventId: 1 }, { unique: true });
tipSchema.index({ date: 1, sport: 1, kickoff: 1 });
tipSchema.index({ 'result.state': 1, kickoff: 1 });
tipSchema.index({ 'approval.state': 1, kickoff: 1 });

export const Tip = mongoose.model('Tip', tipSchema);
