import mongoose from 'mongoose';

export const LEGAL_SLUGS = ['terms', 'privacy', 'refunds', 'risk'];

/**
 * A legal page (terms, privacy, refunds, risk), editable in Admin → Legal pages. Content is simple
 * markdown ("## Heading", "- item", "**bold**") with placeholders such as {{siteName}} filled
 * from Site settings. `version` goes up on a material change; customers accept terms and privacy
 * by version, so a new version asks them to accept again.
 */
const legalPageSchema = new mongoose.Schema(
  {
    slug: { type: String, enum: LEGAL_SLUGS, required: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    content: { type: String, required: true, maxlength: 100_000 },
    version: { type: Number, default: 1 },
    versionDate: { type: Date, default: Date.now }, // when the current version took effect
    reviewed: { type: Boolean, default: false }, // checked by a lawyer (shown to staff only)
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: { virtuals: true, transform(_d, ret) { delete ret.__v; delete ret._id; return ret; } } },
);

export const LegalPage = mongoose.model('LegalPage', legalPageSchema);
