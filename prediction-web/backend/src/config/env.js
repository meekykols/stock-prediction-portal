import 'dotenv/config';

function required(key) {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

const nodeEnv = process.env.NODE_ENV || 'development';

export const env = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  port: Number(process.env.PORT || 5050),
  mongoUri: required('MONGO_URI'),
  jwt: {
    accessSecret: required('JWT_ACCESS_SECRET'),
    refreshSecret: required('JWT_REFRESH_SECRET'),
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshTtlDays: Number(process.env.JWT_REFRESH_TTL_DAYS || 30),
  },
  clientUrls: (process.env.CLIENT_URLS || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  cookieSameSite: process.env.COOKIE_SAMESITE || 'lax',
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
  },
  paystack: {
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
    publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    baseUrl: process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co',
  },
  // Second payment option (optional). Secret key and the webhook "secret hash" from the
  // Flutterwave dashboard (Settings → API keys / Webhooks).
  flutterwave: {
    secretKey: process.env.FLUTTERWAVE_SECRET_KEY || '',
    webhookHash: process.env.FLUTTERWAVE_WEBHOOK_HASH || '',
    baseUrl: (process.env.FLUTTERWAVE_BASE_URL || 'https://api.flutterwave.com/v3').replace(/\/$/, ''),
  },
  // Admin console URL, for links in staff alerts (optional).
  adminUrl: (process.env.ADMIN_URL || '').trim().replace(/\/$/, ''),
  // Public URL of the customer site (Paystack redirects here after checkout).
  appUrl: (process.env.APP_URL || (process.env.CLIENT_URLS || 'http://localhost:5173').split(',')[0]).trim().replace(/\/$/, ''),
  mlService: {
    url: process.env.ML_SERVICE_URL || 'http://127.0.0.1:8000',
    apiKey: process.env.ML_SERVICE_API_KEY || '',
  },
  apiFootballKey: process.env.API_FOOTBALL_KEY || '',
  // Public futures market data. Overridable for tests or a regional proxy.
  exchanges: {
    binance: (process.env.BINANCE_FUTURES_URL || 'https://fapi.binance.com').replace(/\/$/, ''),
    bybit: (process.env.BYBIT_URL || 'https://api.bybit.com').replace(/\/$/, ''),
  },
  // Optional. When set, caches, rate limits, Socket.IO, job locks and the Telegram queue are
  // shared through Redis, so several API instances can run side by side.
  redisUrl: process.env.REDIS_URL || '',
  // Paid market data (optional). Switched on/off per source in Admin → Crypto signals.
  dataSources: {
    cryptoquantKey: process.env.CRYPTOQUANT_API_KEY || '',
    coinglassKey: process.env.COINGLASS_API_KEY || '',
  },
  // News classifier (Admin → News). Gemini is the default (free tier); Claude can be switched on
  // in the console. The Anthropic SDK reads ANTHROPIC_API_KEY itself.
  news: {
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiBaseUrl: (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
    claudeConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
  },
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    apiBase: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''),
  },
};
