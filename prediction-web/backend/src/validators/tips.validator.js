import { body, param, query } from 'express-validator';
import { SPORTS } from '../constants/sports.js';

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export const listTipsRules = [
  query('sport').optional().isIn(SPORTS).withMessage('Unknown sport'),
  query('date').optional().custom(isDate).withMessage('Use YYYY-MM-DD'),
];

export const tipsConfigRules = [
  body('enabled').optional().isBoolean().toBoolean(),
  ...SPORTS.flatMap((s) => [
    body(`sports.${s}.enabled`).optional().isBoolean().toBoolean(),
    body(`sports.${s}.leagues`).optional().isArray({ max: 100 }).withMessage('Up to 100 leagues per sport'),
    body(`sports.${s}.leagues.*`).isInt({ min: 1 }).toInt(),
  ]),
  body('fullAccessPlans').optional().isArray({ max: 20 }),
  body('fullAccessPlans.*').isString().trim().toLowerCase(),
  body('previewCount').optional().isInt({ min: 0, max: 50 }).toInt(),
  body('featuredConfidence').optional().isIn(['high', 'medium']),
  body('approval.required').optional().isBoolean().toBoolean(),
  body('odds.enabled').optional().isBoolean().toBoolean(),
  body('odds.marketWeight').optional().isFloat({ min: 0, max: 1 }).toFloat(),
  body('odds.valueEdge').optional().isFloat({ min: 0, max: 0.5 }).toFloat(),
  body('odds.maxCallsPerRun').optional().isInt({ min: 0, max: 1000 }).toInt(),
  body('odds.refreshMinutes').optional().isInt({ min: 0, max: 240 }).withMessage('0 to 240 minutes').toInt(),
  body('odds.closingOdds').optional().isBoolean().toBoolean(),
];

export const leaguesRules = [query('sport').isIn(SPORTS).withMessage('Unknown sport')];
export const runTipsJobRules = [body('job').isIn(['sports-tips', 'tips-settle', 'tips-refresh', 'tips-closing']).withMessage('Unknown job')];
export const overrideRules = [
  param('id').isMongoId(),
  body('state').isIn(['won', 'lost', 'void']).withMessage('Choose won, lost or void'),
  body('note').optional().isString().trim().isLength({ max: 200 }),
];
export const reviewTipsRules = [
  body('action').isIn(['approve', 'reject']).withMessage('Approve or reject'),
  body('ids').optional().isArray({ max: 500 }),
  body('ids.*').isMongoId(),
  body('sport').optional().isIn(SPORTS),
  body('date').optional().custom(isDate).withMessage('Use YYYY-MM-DD'),
  body('note').optional().isString().trim().isLength({ max: 300 }),
];
