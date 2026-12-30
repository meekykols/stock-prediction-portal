import * as news from '../../services/news.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { isRunning } from '../../utils/jobRunner.js';

export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: { ...(await news.adminNews(req.query)), running: isRunning('news') } });
});

export const saveConfig = asyncHandler(async (req, res) => {
  res.json({ success: true, message: 'News settings saved', data: await news.saveNewsConfig(req.body, req.user) });
});

export const runNow = asyncHandler(async (req, res) => {
  if (isRunning('news')) return res.status(409).json({ success: false, message: 'A news run is already going' });
  // A run waits between AI requests to respect the free tier, so it can take a minute or two.
  news.collectNews({ trigger: 'manual', triggeredBy: req.user._id }).catch((err) => console.error('[news] manual run failed', err));
  res.status(202).json({ success: true, message: 'News run started' });
});

export const retry = asyncHandler(async (_req, res) => {
  const n = await news.retryFailed();
  res.json({ success: true, message: `${n} headline(s) queued again` });
});
