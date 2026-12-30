import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import frontendRoutes from './routes/frontend/index.js';
import adminRoutes from './routes/admin/index.js';
import { apiLimiter } from './middlewares/rateLimit.js';
import { errorHandler, notFound } from './middlewares/error.js';
import { paystackWebhook } from './controllers/webhooks/paystack.controller.js';
import { flutterwaveWebhook } from './controllers/webhooks/flutterwave.controller.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(cors({ origin: env.clientUrls, credentials: true }));
  app.use(compression());

  // Webhooks need the raw body for signature checks, so they go before express.json().
  app.post('/api/webhooks/paystack', express.raw({ type: '*/*', limit: '1mb' }), paystackWebhook);
  app.post('/api/webhooks/flutterwave', express.raw({ type: '*/*', limit: '1mb' }), flutterwaveWebhook);

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  if (!env.isProd) app.use(morgan('dev'));

  app.get('/api/health', (_req, res) => res.json({ success: true, status: 'ok', time: new Date() }));

  app.use('/api', apiLimiter);
  app.use('/api/v1', frontendRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
