import crypto from 'node:crypto';
import { CryptoConfig, CryptoSignal, Signal, SignalConfig, StaffAlertConfig, Tip, TipsConfig } from '../models/index.js';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { hasPermission, PERMISSIONS } from '../utils/permissions.js';
import { sendMessage, telegramConfigured } from './telegram.service.js';

/**
 * Staff alerts on Telegram: errors (failed jobs, server errors, crashes) and items waiting for
 * approval. Never throws and never alerts about its own failures, so it can be called from error
 * handlers. Repeats are held back for a cooldown so one stuck job can't flood the chat.
 */

const MINUTE = 60e3;
const LINK_TTL_MS = 30 * MINUTE;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const utcTime = (d) => `${new Date(d).toISOString().slice(11, 16)} UTC`;
const link = (path, label) => (env.adminUrl ? `\n<a href="${esc(env.adminUrl + path)}">${label}</a>` : '');

// ---------------------------------------------------------------- once-only guard

const memory = new Map();
/** True the first time a key is seen within ttl (across instances when Redis is on). */
export async function claimOnce(key, ttlMs) {
  if (redis) {
    try { return (await redis.set(`alert:${key}`, '1', 'PX', ttlMs, 'NX')) === 'OK'; } catch { /* fall back to memory */ }
  }
  const now = Date.now();
  const until = memory.get(key);
  if (until && until > now) return false;
  memory.set(key, now + ttlMs);
  if (memory.size > 2000) for (const [k, v] of memory) if (v <= now) memory.delete(k);
  return true;
}

// ---------------------------------------------------------------- sending

async function deliver(kind, text) {
  try {
    if (!telegramConfigured()) return false;
    const config = await StaffAlertConfig.getSingleton();
    const field = kind === 'errors' ? 'errorAlerts' : 'approvalAlerts';
    if (!config.telegram?.chatId || !config[field]?.enabled) return false;
    await sendMessage(config.telegram.chatId, text);
    return true;
  } catch (err) {
    console.error(`[alerts] could not send ${kind} alert:`, err.response?.data?.description || err.message);
    return false;
  }
}

/**
 * An error worth a human's attention. `key` groups repeats: the same key alerts at most once per
 * cooldown. Safe to call without awaiting.
 */
export async function alertError(source, error, { key = `${source}:${String(error?.message || error).slice(0, 80)}`, cooldownMinutes = 30 } = {}) {
  try {
    if (!(await claimOnce(`err:${key}`, cooldownMinutes * MINUTE))) return false;
    const message = String(error?.message || error || 'Unknown error').slice(0, 600);
    return await deliver('errors', `🚨 <b>${esc(source)}</b>\n<code>${esc(message)}</code>\n${utcTime(new Date())}${env.isProd ? '' : ' · development'}`);
  } catch {
    return false;
  }
}

/** Something staff must approve. `key` makes it once-only for a day. */
export async function alertApproval(text, { key, cooldownMinutes = 24 * 60 } = {}) {
  try {
    if (key && !(await claimOnce(`appr:${key}`, cooldownMinutes * MINUTE))) return false;
    return await deliver('approvals', text);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- approval messages

export async function tipsWaiting(reason = 'new') {
  const config = await TipsConfig.getSingleton();
  if (!(config.approval?.required ?? true)) return;
  const pending = await Tip.find({ 'approval.state': 'pending', kickoff: { $gt: new Date() } }).select('kickoff sport').sort({ kickoff: 1 });
  if (!pending.length) return;
  const bySport = Object.entries(pending.reduce((a, t) => ({ ...a, [t.sport]: (a[t.sport] || 0) + 1 }), {})).map(([s, n]) => `${n} ${s.replace('-', ' ')}`).join(', ');
  await alertApproval(
    `📝 <b>${pending.length} sports tip${pending.length === 1 ? '' : 's'} waiting for approval</b> (${bySport})\nFirst kick-off: ${utcTime(pending[0].kickoff)}. Unapproved tips are not shown to customers.${link('/tips', 'Open sports tips')}`,
    { key: `tips:${reason}:${pending.length}:${pending[0].id}`, cooldownMinutes: 60 },
  );
}

export async function tipPickChanged(tip, before) {
  await alertApproval(
    `🔁 <b>Tip changed after approval</b>: ${esc(tip.home?.name)} v ${esc(tip.away?.name)}\nPick moved from <b>${esc(before)}</b> to <b>${esc(tip.prediction?.pick?.outcome)}</b> with the latest prices. It is hidden until approved again; kick-off ${utcTime(tip.kickoff)}.${link('/tips', 'Review it')}`,
    { key: `tip-changed:${tip.id}` },
  );
}

export async function feedSignalsWaiting(runDate, count) {
  const config = await SignalConfig.getSingleton();
  if (!(config.approval?.required ?? true) || !count) return;
  await alertApproval(`📝 <b>${count} daily signal${count === 1 ? '' : 's'} waiting for approval</b> (${runDate})\nPremium customers see them once approved.${link('/signals', 'Open signals')}`, { key: `feed:${runDate}:${count}` });
}

export async function cryptoSignalWaiting(signal) {
  const config = await CryptoConfig.getSingleton();
  const expires = new Date(signal.createdAt.getTime() + (config.approval?.expiryMinutes ?? 120) * MINUTE);
  await alertApproval(
    `⏳ <b>Crypto signal waiting for approval</b>\n${signal.side === 'long' ? '🟢 LONG' : '🔴 SHORT'} <b>${esc(signal.symbol)}</b> · ${esc(signal.note || signal.strategy)} · ${signal.timeframe}\nProposed entry ${signal.entry}, stop ${signal.sl}\nExpires ${utcTime(expires)}. Levels are recalculated from the price when approved.${link('/crypto', 'Review it')}`,
    { key: `crypto:${signal.id}` },
  );
}

/**
 * Every 15 minutes: last calls for things about to be missed. Tips starting within 90 minutes that
 * are still unapproved, and crypto signals in their last 30 minutes before expiry. Once per item.
 */
export async function approvalReminders() {
  const now = Date.now();
  const [tipsCfg, cryptoCfg] = await Promise.all([TipsConfig.getSingleton(), CryptoConfig.getSingleton()]);
  if (tipsCfg.approval?.required ?? true) {
    const soon = await Tip.find({ 'approval.state': 'pending', kickoff: { $gt: new Date(now), $lte: new Date(now + 90 * MINUTE) } }).sort({ kickoff: 1 });
    const fresh = [];
    for (const t of soon) if (await claimOnce(`appr:remind-tip:${t.id}`, 24 * 60 * MINUTE)) fresh.push(t);
    if (fresh.length) {
      const lines = fresh.slice(0, 10).map((t) => `• ${utcTime(t.kickoff)} ${esc(t.home?.name)} v ${esc(t.away?.name)}`).join('\n');
      await deliver('approvals', `⏰ <b>${fresh.length === 1 ? '1 tip starts' : `${fresh.length} tips start`} within 90 minutes and still ${fresh.length === 1 ? 'needs' : 'need'} approval</b>\n${lines}${fresh.length > 10 ? `\n…and ${fresh.length - 10} more` : ''}${link('/tips', 'Approve now')}`);
    }
  }
  const expiry = (cryptoCfg.approval?.expiryMinutes ?? 120) * MINUTE;
  const late = await CryptoSignal.find({ status: 'review', createdAt: { $lte: new Date(now - expiry + 30 * MINUTE) } });
  for (const s of late) {
    if (!(await claimOnce(`appr:remind-crypto:${s.id}`, 24 * 60 * MINUTE))) continue;
    await deliver('approvals', `⏰ <b>${esc(s.symbol)} ${s.side} signal expires at ${utcTime(new Date(s.createdAt.getTime() + expiry))}</b> unless approved.${link('/crypto', 'Review it')}`);
  }
}

// ---------------------------------------------------------------- what's waiting (console badges)

/** Counts per approval queue, only for queues this staff member may act on. */
export async function pendingCounts(user) {
  const now = new Date();
  const out = {};
  if (hasPermission(user, PERMISSIONS.TIPS_MANAGE)) out.tips = await Tip.countDocuments({ 'approval.state': 'pending', kickoff: { $gt: now }, 'result.state': 'pending' });
  if (hasPermission(user, PERMISSIONS.PREDICTIONS_MANAGE)) {
    const latest = (await Signal.distinct('runDate')).sort().at(-1);
    out.signals = latest ? await Signal.countDocuments({ runDate: latest, 'approval.state': 'pending' }) : 0;
  }
  if (hasPermission(user, PERMISSIONS.CRYPTO_SIGNALS)) out.crypto = await CryptoSignal.countDocuments({ status: 'review' });
  return out;
}

// ---------------------------------------------------------------- linking the chat (console + bot)

export async function alertsStatus() {
  const config = await StaffAlertConfig.getSingleton();
  await config.populate('telegram.linkedBy', 'firstName lastName');
  return {
    telegramConfigured: telegramConfigured(),
    adminLinks: Boolean(env.adminUrl),
    linked: Boolean(config.telegram?.chatId),
    chat: config.telegram?.chatId ? { title: config.telegram.title, linkedAt: config.telegram.linkedAt, linkedBy: config.telegram.linkedBy } : null,
    errors: { enabled: config.errorAlerts?.enabled ?? true }, approvals: { enabled: config.approvalAlerts?.enabled ?? true },
  };
}

export async function createStaffLinkCode(user) {
  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  const config = await StaffAlertConfig.getSingleton();
  config.linkCode = { code, expiresAt: new Date(Date.now() + LINK_TTL_MS), by: user._id };
  await config.save();
  return { code, expiresAt: config.linkCode.expiresAt, command: `/staffalerts ${code}` };
}

/** Called by the bot when someone sends /staffalerts <code> in a chat. Returns the reply text. */
export async function linkStaffChat(chat, code) {
  const config = await StaffAlertConfig.getSingleton();
  const valid = config.linkCode?.code && code && config.linkCode.code === String(code).toUpperCase() && config.linkCode.expiresAt > new Date();
  if (!valid) return 'That staff alerts code is wrong or has expired. Create a new one in Admin → Alerts.';
  config.telegram = { chatId: String(chat.id), title: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || 'Telegram chat', linkedAt: new Date(), linkedBy: config.linkCode.by };
  config.linkCode = undefined;
  await config.save();
  return '✅ Staff alerts connected. Errors and items waiting for approval will be posted here.';
}

export async function unlinkStaffChat() {
  const config = await StaffAlertConfig.getSingleton();
  const chatId = config.telegram?.chatId;
  config.telegram = undefined;
  await config.save();
  if (chatId && telegramConfigured()) sendMessage(chatId, 'Staff alerts are turned off for this chat.').catch(() => {});
}

export async function saveAlertSettings({ errors, approvals }) {
  const config = await StaffAlertConfig.getSingleton();
  if (errors?.enabled !== undefined) config.set('errorAlerts.enabled', errors.enabled);
  if (approvals?.enabled !== undefined) config.set('approvalAlerts.enabled', approvals.enabled);
  await config.save();
  return alertsStatus();
}

export async function sendTestAlert(user) {
  const config = await StaffAlertConfig.getSingleton();
  if (!telegramConfigured()) throw new Error('Telegram isn\'t configured (TELEGRAM_BOT_TOKEN)');
  if (!config.telegram?.chatId) throw new Error('No chat is connected yet');
  await sendMessage(config.telegram.chatId, `🔔 Test alert from ${esc(user.firstName)}. Staff alerts work.`);
}
