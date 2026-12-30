import * as legal from '../../services/legal.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

export const list = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await legal.publicList() });
});

export const page = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await legal.publicPage(req.params.slug) });
});

export const status = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await legal.acceptanceStatus(req.user._id) });
});

export const accept = asyncHandler(async (req, res) => {
  res.json({ success: true, message: 'Thank you', data: await legal.recordAcceptance(req.user._id, req.ip) });
});
