import * as alerts from '../../services/staffAlerts.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';

export const status = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await alerts.alertsStatus() });
});

export const save = asyncHandler(async (req, res) => {
  res.json({ success: true, message: 'Alert settings saved', data: await alerts.saveAlertSettings(req.body) });
});

export const linkCode = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await alerts.createStaffLinkCode(req.user) });
});

export const unlink = asyncHandler(async (_req, res) => {
  await alerts.unlinkStaffChat();
  res.json({ success: true, message: 'Staff alerts disconnected' });
});

export const test = asyncHandler(async (req, res) => {
  try {
    await alerts.sendTestAlert(req.user);
  } catch (err) {
    throw ApiError.badRequest(err.response?.data?.description || err.message);
  }
  res.json({ success: true, message: 'Test alert sent' });
});

/** What's waiting for this staff member's approval, for the console's menu badges. */
export const pending = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await alerts.pendingCounts(req.user) });
});
