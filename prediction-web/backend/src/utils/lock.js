import crypto from 'node:crypto';
import { redis } from '../config/redis.js';

/**
 * Cross-instance locks. With Redis, a job wrapped in withLock runs on one instance at a time,
 * so every instance can run the scheduler safely. Without Redis it just runs (single server).
 */
const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
const RENEW = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

export async function withLock(name, ttlMs, fn) {
  if (!redis) return fn();
  const token = crypto.randomUUID();
  const got = await redis.set(`lock:${name}`, token, 'PX', ttlMs, 'NX').catch(() => null);
  if (!got) return { skipped: true, reason: 'running on another instance' };
  try {
    return await fn();
  } finally {
    await redis.eval(RELEASE, 1, `lock:${name}`, token).catch(() => {});
  }
}

/**
 * Leader election for long-running singletons (the Telegram poller): calls onLead() on the
 * one instance holding the lease and onLose() if the lease is lost. Returns a stop function.
 */
export function leadership(name, { onLead, onLose, leaseMs = 45_000, everyMs = 15_000 }) {
  if (!redis) {
    onLead();
    return () => onLose();
  }
  const token = crypto.randomUUID();
  let leading = false;
  const tick = async () => {
    try {
      if (leading) {
        const ok = await redis.eval(RENEW, 1, `leader:${name}`, token, leaseMs);
        if (!ok) { leading = false; onLose(); }
      } else if (await redis.set(`leader:${name}`, token, 'PX', leaseMs, 'NX')) {
        leading = true;
        onLead();
      }
    } catch (err) {
      console.error(`[leader:${name}]`, err.message);
    }
  };
  tick();
  const timer = setInterval(tick, everyMs);
  return async () => {
    clearInterval(timer);
    if (leading) {
      leading = false;
      onLose();
      await redis.eval(RELEASE, 1, `leader:${name}`, token).catch(() => {});
    }
  };
}

/**
 * Run a scheduled job at most once per tick across all instances: the first instance to claim
 * "<name>:<minute>" runs it, the others skip. The claim isn't released, so an instance whose
 * clock is slightly behind can't run the same tick again.
 */
export async function oncePerTick(name, fn, { at = new Date(), holdMs = 10 * 60_000 } = {}) {
  if (!redis) return fn();
  const minute = at.toISOString().slice(0, 16);
  const got = await redis.set(`tick:${name}:${minute}`, '1', 'PX', holdMs, 'NX').catch(() => null);
  if (!got) return { skipped: true };
  return fn();
}
