import mongoose from 'mongoose';

/**
 * Where staff alerts go: one Telegram chat (usually a staff group the bot was added to), linked
 * with a one-time code from Admin → Alerts. Two kinds of alert, each with its own switch.
 */
const staffAlertConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true, immutable: true },
    telegram: {
      chatId: String,
      title: String, // group name or person, for the console
      linkedAt: Date,
      linkedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    linkCode: { code: String, expiresAt: Date, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } },
    // ("errors" is reserved on Mongoose documents, hence the longer names.)
    errorAlerts: { enabled: { type: Boolean, default: true } }, // failed jobs, server errors, crashes
    approvalAlerts: { enabled: { type: Boolean, default: true } }, // items waiting for staff approval
  },
  { timestamps: true, toJSON: { transform(_d, ret) { delete ret.__v; delete ret._id; delete ret.key; delete ret.linkCode; return ret; } } },
);

staffAlertConfigSchema.statics.getSingleton = function getSingleton() {
  return this.findOneAndUpdate({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
};

export const StaffAlertConfig = mongoose.model('StaffAlertConfig', staffAlertConfigSchema);
