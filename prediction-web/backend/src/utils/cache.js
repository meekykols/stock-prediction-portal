import { redis } from '../config/redis.js';

/**
 * Small shared cache for data that is the same for every customer (exchange prices, symbol
 * lists, candles). Uses Redis when configured, so every API instance shares one copy;
 * otherwise an in-process Map. Never cache per-customer responses here.
 */
const memory = new Map();

export async function getCached(key, ttlMs, load) {
  if (!ttlMs) return load();
  if (redis) {
    const hit = await redis.get(`cache:${key}`).catch(() => null);
    if (hit) return JSON.parse(hit);
    const value = await load();
    redis.set(`cache:${key}`, JSON.stringify(value), 'PX', ttlMs).catch(() => {});
    return value;
  }
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await load();
  memory.set(key, { at: Date.now(), value });
  if (memory.size > 5000) memory.delete(memory.keys().next().value);
  return value;
}
