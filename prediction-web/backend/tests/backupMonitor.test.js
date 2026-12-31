import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assess, checkBackups } from '../src/services/backupMonitor.service.js';

const now = Date.parse('2027-01-10T12:00:00Z');
const ok = (iso, uploaded = 'yes') => [iso, 'prediction-x.archive.gz.enc', '12345', uploaded];

test('healthy, failed, stale, local-only and not-yet-run backups', () => {
  assert.equal(assess({ success: ok('2027-01-10T02:31:00Z'), error: null, now }), null);
  assert.equal(assess({ success: ok('2027-01-10T02:31:00Z'), error: ['2027-01-09T02:30:00Z', 'old'], now }), null); // fixed since
  assert.equal(assess({ success: ok('2027-01-09T02:31:00Z'), error: ['2027-01-10T02:30:00Z', 'mongodump: auth failed'], now }).problem, 'failed');
  assert.match(assess({ success: ok('2027-01-08T02:31:00Z'), error: null, now }).message, /57 hours ago/);
  assert.equal(assess({ success: ok('2027-01-10T02:31:00Z', 'no'), error: null, now }).problem, 'local-only');
  assert.equal(assess({ success: null, error: null, now, uptimeMs: 3600e3 }), null); // just deployed
  assert.equal(assess({ success: null, error: null, now, uptimeMs: 30 * 3600e3 }).problem, 'none-yet');
});

test('reads the files the backup script writes; off when not configured', async () => {
  assert.equal(await checkBackups(undefined), null);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bk-'));
  await fs.writeFile(path.join(dir, 'last-success'), `${new Date().toISOString().slice(0, 19)}Z\tprediction-y.archive.gz.enc\t999\tyes\n`);
  assert.equal(await checkBackups(dir), null);
  await fs.rm(dir, { recursive: true });
});
