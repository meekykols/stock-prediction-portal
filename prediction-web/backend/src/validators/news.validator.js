import { body, query } from 'express-validator';

export const newsListRules = [
  query('status').optional().isIn(['pending', 'classified', 'irrelevant', 'failed', 'stale']),
  query('direction').optional().isIn(['bullish', 'bearish', 'neutral']),
  query('symbol').optional().isString().trim().isLength({ max: 20 }),
];
export const newsConfigRules = [
  body('enabled').optional().isBoolean().toBoolean(),
  body('provider').optional().isIn(['gemini', 'claude']),
  body('models.gemini').optional().isString().trim().matches(/^[a-z0-9.\-]{3,60}$/).withMessage('Use a Gemini model ID such as gemini-3.5-flash-lite'),
  body('models.claude').optional().isString().trim().matches(/^claude-[a-z0-9\-]{3,60}$/).withMessage('Use a Claude model ID such as claude-opus-5-5'),
  body('sources.gdelt.enabled').optional().isBoolean().toBoolean(),
  body('sources.rss.enabled').optional().isBoolean().toBoolean(),
  body('sources.rss.feeds').optional().isArray({ max: 30 }),
  body('sources.rss.feeds.*.name').isString().trim().isLength({ min: 1, max: 60 }),
  body('sources.rss.feeds.*.url').isURL({ protocols: ['https', 'http'], require_protocol: true }).withMessage('Feed links must start with https://'),
  body('limits.requestsPerMinute').optional().isInt({ min: 1, max: 1000 }).toInt(),
  body('limits.requestsPerDay').optional().isInt({ min: 1, max: 100000 }).toInt(),
  body('limits.batchSize').optional().isInt({ min: 1, max: 50 }).toInt(),
  body('limits.maxRequestsPerRun').optional().isInt({ min: 1, max: 200 }).toInt(),
  body('veto.enabled').optional().isBoolean().toBoolean(),
  body('veto.hours').optional().isInt({ min: 1, max: 168 }).toInt(),
  body('veto.minSeverity').optional().isIn(['medium', 'high']),
  body('veto.minConfidence').optional().isFloat({ min: 0, max: 1 }).toFloat(),
];
