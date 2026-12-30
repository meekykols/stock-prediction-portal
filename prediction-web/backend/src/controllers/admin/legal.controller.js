import * as legal from '../../services/legal.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

export const list = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await legal.adminList() });
});

export const save = asyncHandler(async (req, res) => {
  const page = await legal.savePage(req.params.slug, req.body, req.user);
  res.json({ success: true, message: req.body.material ? `Published as version ${page.version}` : 'Saved', data: page });
});

export const reset = asyncHandler(async (req, res) => {
  res.json({ success: true, message: 'Restored the original draft', data: await legal.resetToDraft(req.params.slug, req.user) });
});
