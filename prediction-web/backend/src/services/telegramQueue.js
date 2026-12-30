import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { newRedisConnection, redisEnabled } from '../config/redis.js';
import { sendMessage } from './telegram.service.js';

/**
 * Telegram alert queue (Redis/BullMQ). Thousands of alerts go out in the background with
 * retries and Telegram's rate limit (~30 messages/second), without holding up requests.
 * Without Redis, telegram.service sends directly instead.
 */
const NAME = 'telegram-alerts';
let queue = null;
let worker = null;

export const queueEnabled = () => redisEnabled;

function getQueue() {
  if (!queue) queue = new Queue(NAME, { connection: newRedisConnection('tg-queue') });
  return queue;
}

export async function enqueueMessages(messages) {
  if (!messages.length) return 0;
  await getQueue().addBulk(messages.map(({ chatId, text }) => ({
    name: 'send',
    data: { chatId, text },
    opts: { attempts: 4, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 },
  })));
  return messages.length;
}

export function startTelegramWorker() {
  if (!redisEnabled || worker) return;
  worker = new Worker(NAME, async (job) => {
    try {
      await sendMessage(job.data.chatId, job.data.text);
    } catch (err) {
      const code = err.response?.data?.error_code;
      // Blocked bot / deleted chat (already unlinked by sendMessage) or a bad message: don't retry.
      if (code === 403 || code === 400) throw new UnrecoverableError(err.response?.data?.description || err.message);
      throw err;
    }
  }, { connection: newRedisConnection('tg-worker'), limiter: { max: 25, duration: 1000 }, concurrency: 5 });
  worker.on('failed', (job, err) => { if (job?.attemptsMade >= (job?.opts.attempts ?? 1)) console.warn('[telegram] alert dropped:', err.message); });
}

export async function stopTelegramQueue() {
  await Promise.all([worker?.close(), queue?.close()].filter(Boolean)).catch(() => {});
  worker = null;
  queue = null;
}
