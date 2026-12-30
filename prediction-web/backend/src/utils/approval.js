import mongoose from 'mongoose';

/**
 * Staff approval for automatically generated predictions (sports tips, the daily signals feed,
 * live crypto strategy signals). Each feature has a switch: approval required, or publish
 * automatically.
 *
 *   auto      published without review (approval switched off when it was made)
 *   pending   waiting for staff; never shown to customers while approval is required
 *   approved  published by a member of staff
 *   rejected  never published
 *   expired   not reviewed in time (crypto signals); never published
 *
 * Records made before approval existed have no state and count as published.
 */
export const APPROVAL_STATES = ['auto', 'pending', 'approved', 'rejected', 'expired'];

export const approvalSchema = new mongoose.Schema(
  {
    state: { type: String, enum: APPROVAL_STATES },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: Date,
    note: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);

export const initialApproval = (required) => ({ state: required ? 'pending' : 'auto' });

/**
 * Mongo filter for what customers may see. With approval switched off, items still pending
 * from before are released too; rejected and expired ones never are.
 */
export const publishedFilter = (required) => ({
  'approval.state': { $nin: required ? ['pending', 'rejected', 'expired'] : ['rejected', 'expired'] },
});

export function isPublished(doc, required) {
  const state = doc?.approval?.state;
  if (state === 'rejected' || state === 'expired') return false;
  return !(required && state === 'pending');
}

export const decided = (action, user, note) => ({
  state: action === 'approve' ? 'approved' : 'rejected', by: user._id, at: new Date(), ...(note && { note }),
});
