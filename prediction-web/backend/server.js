import http from 'node:http';
import { env } from './src/config/env.js';
import { connectDB, disconnectDB } from './src/config/db.js';
import { createApp } from './src/app.js';
import { initSocket } from './src/socket/index.js';
import { startScheduler } from './src/jobs/scheduler.js';
import { closeRedis } from './src/config/redis.js';
import { startTelegramWorker, stopTelegramQueue } from './src/services/telegramQueue.js';

// Crashes: tell staff, then exit as Node would (the process manager restarts the server).
async function crashed(kind, err) {
  console.error(`[server] ${kind}:`, err);
  try {
    const { alertError } = await import('./src/services/staffAlerts.service.js');
    await Promise.race([alertError(`Server crashed (${kind})`, err, { cooldownMinutes: 10 }), new Promise((r) => setTimeout(r, 3000))]);
  } finally {
    process.exit(1);
  }
}
process.on('uncaughtException', (err) => crashed('uncaught exception', err));
process.on('unhandledRejection', (err) => crashed('unhandled promise rejection', err));

async function main() {
  await connectDB();

  const server = http.createServer(createApp());
  const io = initSocket(server);
  const stopScheduler = startScheduler();
  startTelegramWorker(); // every instance helps send queued Telegram alerts (Redis only)

  server.listen(env.port, () => {
    console.log(`[server] listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down`);
    stopScheduler();
    io.close();
    server.close(async () => {
      await stopTelegramQueue();
      await closeRedis();
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
