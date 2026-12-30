import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';

// With Redis, limits are counted across every API instance instead of per process.
const store = (name) => (redis ? new RedisStore({ sendCommand: (command, ...args) => redis.call(command, ...args), prefix: `rl:${name}:` }) : undefined);

const message = { success: false, message: 'Too many requests, please try again later.' };

export const apiLimiter = rateLimit({
  store: store('api'),
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

export const authLimiter = rateLimit({
  store: store('auth'),
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message,
});

export const contactLimiter = rateLimit({
  store: store('contact'),
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

// Burst guard on the expensive ML calls; daily plan quotas are enforced separately.
export const predictionLimiter = rateLimit({
  store: store('prediction'),
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

export const chatLimiter = rateLimit({
  store: store('chat'),
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

// Contest entries: per account rather than per IP, since many mobile users share a carrier IP.
// Use after requireAuth.
export const contestLimiter = rateLimit({
  store: store('contest'),
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user._id}`,
  message,
});
