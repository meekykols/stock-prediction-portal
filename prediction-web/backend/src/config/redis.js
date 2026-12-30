import Redis from 'ioredis';
import { env } from './env.js';

/**
 * Optional Redis connection (REDIS_URL). Everything that uses it falls back to in-process
 * behaviour when it isn't set, which is fine for a single server.
 */
export const redisEnabled = Boolean(env.redisUrl);

function connect(name) {
  // maxRetriesPerRequest: null is required by BullMQ and makes commands wait out short outages.
  const client = new Redis(env.redisUrl, { maxRetriesPerRequest: null, connectionName: `prediction-web:${name}` });
  client.on('error', (err) => console.error(`[redis:${name}]`, err.message));
  return client;
}

export const redis = redisEnabled ? connect('main') : null;
export const newRedisConnection = (name) => (redisEnabled ? connect(name) : null);

export async function redisStatus() {
  if (!redisEnabled) return 'off';
  try { return (await redis.ping()) === 'PONG' ? 'ok' : 'down'; } catch { return 'down'; }
}

export async function closeRedis() {
  if (redis) await redis.quit().catch(() => {});
}
