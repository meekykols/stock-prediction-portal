import cron from 'node-cron';
import { expireLapsedSubscriptions } from '../services/subscription.service.js';
import { abandonStalePayments } from '../services/billing.service.js';
import { runMarketSignals, runSportsSignals } from '../services/signals.service.js';
import { captureClosingOdds, generateTips, refreshTips, settleTips } from '../services/tips.service.js';
import { endExpiredPromos } from '../services/contest.service.js';
import { trackSignals } from '../services/cryptoSignals.service.js';
import { runAutoSignals } from '../services/autoSignals.service.js';
import { collectNews } from '../services/news.service.js';
import { alertError, approvalReminders } from '../services/staffAlerts.service.js';
import { checkBackups } from '../services/backupMonitor.service.js';
import { collectMarketData } from '../services/marketData.service.js';
import { startPolling, stopPolling } from '../services/telegram.service.js';
import { leadership, oncePerTick } from '../utils/lock.js';
import { redisEnabled } from '../config/redis.js';

/**
 * Without Redis, run the scheduler on exactly one instance (RUN_SCHEDULER=false on the others).
 * With Redis, every instance may run it: each tick of each job is claimed by one instance only,
 * and one elected instance reads Telegram updates.
 */
function safely(name, fn) {
  return async () => {
    try {
      await oncePerTick(name, fn);
    } catch (err) {
      console.error(`[scheduler] ${name} failed:`, err.message);
      // "Already running" (a slow run overlapping the next tick) is normal, not an error.
      if (err.statusCode !== 409) alertError(`Scheduled job crashed: ${name}`, err, { key: `sched:${name}`, cooldownMinutes: 60 }).catch(() => {});
    }
  };
}

export function startScheduler() {
  if (process.env.RUN_SCHEDULER === 'false') {
    console.log('[scheduler] disabled on this instance (RUN_SCHEDULER=false)');
    return () => {};
  }
  const utc = { timezone: 'Etc/UTC' };
  const jobs = [
    // Every 15 minutes: lapse subscriptions past their end date.
    cron.schedule('*/15 * * * *', safely('expire', async () => {
      const n = await expireLapsedSubscriptions();
      if (n) console.log(`[scheduler] expired ${n} subscription(s)`);
    }), utc),
    // Hourly: close checkouts that were never completed.
    cron.schedule('7 * * * *', safely('abandon', async () => {
      const n = await abandonStalePayments();
      if (n) console.log(`[scheduler] marked ${n} checkout(s) abandoned`);
    }), utc),
    // Daily 21:30 UTC, after the US close: all markets on weekdays, crypto only at weekends.
    cron.schedule('30 21 * * *', safely('market-signals', () => runMarketSignals()), utc),
    // Daily 06:00 UTC: sports signals for today's fixtures.
    cron.schedule('0 6 * * *', safely('sports-signals', () => runSportsSignals()), utc),
    // 05:00 and 15:00 UTC: tips for today and tomorrow (the afternoon run picks up late fixtures
    // and refreshes unstarted tips with the latest results).
    cron.schedule('0 5,15 * * *', safely('sports-tips', () => generateTips()), utc),
    // Every 5 minutes: re-predict tips starting within the refresh window with fresh prices, and
    // record the closing price of tips starting in the next 10 minutes (offset to spread the calls).
    cron.schedule('*/5 * * * *', safely('tips-refresh', () => refreshTips()), utc),
    cron.schedule('2-59/5 * * * *', safely('tips-closing', () => captureClosingOdds()), utc),
    // Hourly at :20: settle tips whose events should have finished.
    cron.schedule('20 * * * *', safely('tips-settle', () => settleTips()), utc),
    // Every minute: follow open crypto signals through the latest 1-minute candles.
    cron.schedule('* * * * *', safely('crypto-track', () => trackSignals()), utc),
    // Hourly at :45: alert staff if backups failed, stopped, or aren't reaching the bucket
    // (production only: needs BACKUP_STATUS_DIR).
    cron.schedule('45 * * * *', safely('backup-check', () => checkBackups()), utc),
    // Every 15 minutes: remind staff about tips starting soon and crypto signals about to expire
    // that still need approval.
    cron.schedule('*/15 * * * *', safely('approval-reminders', () => approvalReminders()), utc),
    // Every 10 minutes (:00, :10…): read news and classify what concerns our instruments. Runs
    // before the strategies at :02 / :32, so their news check is fresh.
    cron.schedule('*/10 * * * *', safely('news', () => collectNews()), utc),
    // Every half hour (:02, :32): automatic strategies whose candle just closed (paper or live).
    cron.schedule('2,32 * * * *', safely('crypto-auto', () => runAutoSignals()), utc),
    // Daily 00:40 UTC: store the previous days' paid market data (CryptoQuant) to build history.
    cron.schedule('40 0 * * *', safely('market-data', () => collectMarketData()), utc),
    // Hourly: take down adverts past their end date.
    cron.schedule('3 * * * *', safely('promos', async () => {
      const n = await endExpiredPromos();
      if (n) console.log(`[scheduler] ended ${n} advert(s)`);
    }), utc),
  ];
  // Telegram updates (account linking, /stop) are read by one instance at a time.
  const stopLeading = leadership('telegram-poller', {
    onLead: () => startPolling().catch((err) => console.error('[telegram] stopped:', err.message)),
    onLose: () => stopPolling(),
  });
  if (redisEnabled) console.log('[scheduler] using Redis: jobs run once per tick across instances');
  return () => {
    jobs.forEach((j) => j.stop());
    stopLeading();
  };
}
