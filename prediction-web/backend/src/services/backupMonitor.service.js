import fs from 'node:fs/promises';
import path from 'node:path';
import { alertError } from './staffAlerts.service.js';

/**
 * Watches the status files the backup container writes (deploy/backup/backup.sh) and alerts staff
 * when backups fail, stop, or aren't reaching off-site storage. Only active when
 * BACKUP_STATUS_DIR is set (the production stack mounts the backups volume there, read-only).
 */
const HOUR = 3600e3;
export const MAX_AGE_HOURS = 26; // daily backups, plus slack

const readLine = async (file) => {
  try { return (await fs.readFile(file, 'utf8')).trim().split('\t'); } catch { return null; }
};

/** What's wrong, if anything. Pure. */
export function assess({ success, error, now = Date.now(), uptimeMs = Infinity }) {
  const okAt = success ? Date.parse(success[0]) : null;
  const errAt = error ? Date.parse(error[0]) : null;
  if (errAt && (!okAt || errAt > okAt)) return { problem: 'failed', message: `Last backup failed at ${error[0]}: ${error[1] || 'unknown error'}` };
  if (!okAt) return uptimeMs > MAX_AGE_HOURS * HOUR ? { problem: 'none-yet', message: 'No backup has completed since this server started' } : null;
  const hours = Math.floor((now - okAt) / HOUR);
  if (hours >= MAX_AGE_HOURS) return { problem: 'stale', message: `The last successful backup was ${hours} hours ago (${success[1]})` };
  if (success[3] === 'no') return { problem: 'local-only', message: `Backup ${success[1]} was kept on the server only: the bucket isn't configured or the upload failed` };
  return null;
}

export async function checkBackups(dir = process.env.BACKUP_STATUS_DIR) {
  if (!dir) return null;
  const [success, error] = await Promise.all([readLine(path.join(dir, 'last-success')), readLine(path.join(dir, 'last-error'))]);
  const issue = assess({ success, error, uptimeMs: process.uptime() * 1000 });
  if (issue) await alertError('Backups', issue.message, { key: `backup:${issue.problem}`, cooldownMinutes: 6 * 60 });
  return issue;
}
