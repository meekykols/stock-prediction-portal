import { body, param } from 'express-validator';

export const checkoutRules = [
  body('plan').trim().matches(/^[a-z0-9-]+$/).withMessage('Choose a plan'),
  body('provider').optional().isIn(['paystack', 'flutterwave']).withMessage('Choose Paystack or Flutterwave'),
];

export const referenceRules = [
  param('reference').matches(/^[A-Za-z0-9_.=-]{6,100}$/).withMessage('Invalid payment reference'),
];
