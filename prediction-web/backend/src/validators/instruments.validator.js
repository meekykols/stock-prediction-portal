import { body, param, query } from 'express-validator';
import { ASSET_CLASSES_TRADED } from '../models/Instrument.js';

export const listInstrumentsRules = [query('assetClass').optional().isIn(ASSET_CLASSES_TRADED)];
export const createInstrumentRules = [
  body('assetClass').isIn(ASSET_CLASSES_TRADED).withMessage('Choose crypto, forex or commodity'),
  body('symbol').isString().trim().isLength({ min: 2, max: 30 }).withMessage('Enter a symbol, e.g. BTC, EUR/USD or gold'),
  body('name').optional({ values: 'falsy' }).isString().trim().isLength({ max: 60 }),
];
export const updateInstrumentRules = [
  param('id').isMongoId(),
  body('enabled').optional().isBoolean().toBoolean(),
  body('name').optional().isString().trim().isLength({ max: 60 }),
];
export const instrumentIdRules = [param('id').isMongoId()];
