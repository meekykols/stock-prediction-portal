import { AiUsage, Instrument, NewsConfig, NewsItem } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { runJob } from '../utils/jobRunner.js';
import { buildMatcher, titleKey } from './news/keywords.js';
import { fetchFeed, fetchGdelt } from './news/sources.js';
import { QuotaError, TransientError, classify, providerConfigured } from './news/classifiers.js';

/**
 * News pipeline, every 10 minutes:
 *  1. read free sources (GDELT, RSS);
 *  2. keep headlines that mention something we trade (keyword filter, no AI cost);
 *  3. classify them in batches with the configured AI provider, inside its quota;
 *  4. strategy signals check the result: clear opposing news blocks a signal (news over technicals).
 */

const HOUR = 3600e3;
const STALE_AFTER_MS = 24 * HOUR; // older headlines aren't worth an AI request any more
const SEVERITY = { low: 1, medium: 2, high: 3 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

export async function usageToday(provider) {
  return (await AiUsage.findOne({ date: today(), provider })) || { requests: 0, errors: 0, inputTokens: 0, outputTokens: 0 };
}

const recordUsage = (provider, inc) => AiUsage.updateOne({ date: today(), provider }, { $inc: inc }, { upsert: true });

async function saveArticles(articles, matcher, run) {
  let kept = 0;
  for (const a of articles) {
    const candidates = matcher(`${a.title} ${a.summary || ''}`);
    if (!candidates.length) continue;
    if (Date.now() - a.publishedAt.getTime() > STALE_AFTER_MS) continue;
    const key = titleKey(a.title);
    if (await NewsItem.exists({ $or: [{ url: a.url }, { key }] })) continue;
    try {
      await NewsItem.create({ ...a, key, candidates });
      kept += 1;
    } catch (err) {
      if (err.code !== 11000) run.errors.push(`save: ${err.message}`);
    }
  }
  return kept;
}

/** Classifies pending headlines in batches, newest first, stopping at the quota. */
async function classifyPending(config, instruments, run) {
  const { provider } = config;
  if (!providerConfigured(provider)) return { note: `${provider === 'claude' ? 'Claude' : 'Gemini'} isn't configured (add its API key to backend/.env)` };
  const model = config.models[provider];
  const { requestsPerMinute, requestsPerDay, batchSize, maxRequestsPerRun } = config.limits;
  const used = (await usageToday(provider)).requests;
  let budget = Math.min(maxRequestsPerRun, requestsPerDay - used);
  if (budget <= 0) return { note: `daily limit of ${requestsPerDay} ${provider} requests reached` };
  const gap = Math.ceil(60_000 / requestsPerMinute);
  let classified = 0;
  let requests = 0;
  while (budget > 0) {
    const batch = await NewsItem.find({ status: 'pending' }).sort({ publishedAt: -1 }).limit(batchSize);
    if (!batch.length) break;
    if (requests) await sleep(gap); // stay under the per-minute limit
    budget -= 1;
    requests += 1;
    const headlines = batch.map((n) => ({ id: n.id, title: n.title, summary: n.summary, sourceName: n.sourceName, publishedAt: n.publishedAt.toISOString() }));
    try {
      const { results, usage } = await classify(provider, model, instruments, headlines);
      await recordUsage(provider, { requests: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
      const at = new Date();
      for (const n of batch) {
        const r = results.get(n.id);
        n.classification = r
          ? { provider, model, at, reason: r.reason, impacts: r.impacts }
          : { provider, model, at, error: 'No result returned for this headline' };
        n.status = !r ? 'failed' : r.relevant ? 'classified' : 'irrelevant';
        await n.save();
        if (r) classified += 1;
      }
    } catch (err) {
      await recordUsage(provider, { requests: 1, errors: 1 });
      // Quota reached or provider busy: leave the headlines queued for the next run.
      if (err instanceof QuotaError || err instanceof TransientError) { run.errors.push(err.message); break; }
      run.failed += batch.length;
      run.errors.push(err.message);
      // Mark them so one bad batch can't block the queue; staff can retry from the console.
      await NewsItem.updateMany({ _id: { $in: batch.map((n) => n._id) } }, { $set: { status: 'failed', classification: { provider, model, at: new Date(), error: err.message.slice(0, 300) } } });
      if (/API key|not set|rejected/i.test(err.message)) break;
    }
  }
  return { classified, requests };
}

export function collectNews(opts = {}) {
  return runJob('news', opts, async (run) => {
    const config = await NewsConfig.getSingleton();
    if (!config.enabled) return { skipped: true, note: 'News is switched off' };
    const instruments = await Instrument.find({ enabled: true }).select('assetClass symbol name');
    if (!instruments.length) return { skipped: true, note: 'No instruments to follow (Admin → Instruments)' };
    const matcher = buildMatcher(instruments);

    const articles = [];
    if (config.sources.gdelt.enabled) {
      try { articles.push(...await fetchGdelt()); } catch (err) { run.errors.push(`GDELT: ${err.message}`); }
    }
    if (config.sources.rss.enabled) {
      for (const feed of config.sources.rss.feeds) {
        try { articles.push(...await fetchFeed(feed)); } catch (err) { run.errors.push(`${feed.name}: ${err.message}`); }
      }
    }
    run.created = await saveArticles(articles, matcher, run);
    await NewsItem.updateMany({ status: 'pending', publishedAt: { $lt: new Date(Date.now() - STALE_AFTER_MS) } }, { $set: { status: 'stale' } });

    const c = await classifyPending(config, instruments, run);
    const parts = [`${articles.length} headlines read, ${run.created} new about our instruments`];
    if (c.note) parts.push(c.note);
    else parts.push(`${c.classified} classified with ${c.requests} ${config.provider} request${c.requests === 1 ? '' : 's'}`);
    return { note: parts.join('; ') };
  });
}

// ---------------------------------------------------------------- news over technicals

/** Recent classified news for one instrument, newest first. */
export async function newsFor(symbol, hours = 24) {
  return NewsItem.find({
    status: 'classified', 'classification.impacts.symbol': symbol, publishedAt: { $gte: new Date(Date.now() - hours * HOUR) },
  }).sort({ publishedAt: -1 }).limit(50).lean(); // plain objects: vetoDecision copies their fields
}

/**
 * Should a technical signal be blocked by the news? Blocks when a recent headline of at least
 * `minSeverity` and `minConfidence` points the other way. Pure (given the items).
 */
export function vetoDecision(items, symbol, side, { minSeverity = 'high', minConfidence = 0.6 } = {}) {
  const against = side === 'long' ? 'bearish' : 'bullish';
  const forIt = side === 'long' ? 'bullish' : 'bearish';
  const rows = items.flatMap((n) => (n.classification?.impacts || [])
    .filter((i) => i.symbol === symbol)
    .map((i) => ({ title: n.title, url: n.url, publishedAt: n.publishedAt, ...i })));
  const strong = (i) => SEVERITY[i.severity] >= SEVERITY[minSeverity] && i.confidence >= minConfidence;
  const opposing = rows.filter((i) => i.direction === against && strong(i));
  const supporting = rows.filter((i) => i.direction === forIt && strong(i));
  return {
    blocked: opposing.length > 0,
    opposing: opposing.length,
    supporting: supporting.length,
    headlines: [...opposing, ...supporting].slice(0, 3).map(({ title, url, direction, severity, confidence }) => ({ title, url, direction, severity, confidence })),
  };
}

/** The live check used by the signal generator: null when the veto is off. */
export async function newsCheck(symbol, side) {
  const config = await NewsConfig.getSingleton();
  if (!config.enabled || !config.veto?.enabled) return null;
  const items = await newsFor(symbol, config.veto.hours);
  return { ...vetoDecision(items, symbol, side, config.veto.toObject ? config.veto.toObject() : config.veto), at: new Date() };
}

// ---------------------------------------------------------------- console

export async function adminNews(query = {}) {
  const filter = {};
  if (['pending', 'classified', 'irrelevant', 'failed', 'stale'].includes(query.status)) filter.status = query.status;
  if (query.symbol) filter['classification.impacts.symbol'] = String(query.symbol).toUpperCase();
  if (query.direction) filter['classification.impacts.direction'] = query.direction;
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const config = await NewsConfig.getSingleton();
  const [items, total, counts, usage] = await Promise.all([
    NewsItem.find(filter).sort({ publishedAt: -1 }).skip((page - 1) * limit).limit(limit),
    NewsItem.countDocuments(filter),
    NewsItem.aggregate([{ $match: { createdAt: { $gte: new Date(Date.now() - 24 * HOUR) } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    usageToday(config.provider),
  ]);
  return {
    items, total, page, pages: Math.max(1, Math.ceil(total / limit)),
    last24h: Object.fromEntries(counts.map((c) => [c._id, c.n])),
    usage: { provider: config.provider, requests: usage.requests, errors: usage.errors, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, limit: config.limits.requestsPerDay },
    configured: { gemini: providerConfigured('gemini'), claude: providerConfigured('claude') },
    config,
  };
}

/** Settings. Switching provider or model costs money, so only a superadmin may. */
export async function saveNewsConfig(body, user) {
  const config = await NewsConfig.getSingleton();
  const superadmin = user.role === 'superadmin';
  if ((body.provider && body.provider !== config.provider) || (body.models && JSON.stringify({ ...config.models.toObject(), ...body.models }) !== JSON.stringify(config.models.toObject()))) {
    if (!superadmin) throw ApiError.forbidden('Only a superadmin can change the AI provider or model');
  }
  if (body.enabled !== undefined) config.enabled = body.enabled;
  if (body.provider) config.provider = body.provider;
  if (body.models) for (const [k, v] of Object.entries(body.models)) if (v) config.set(`models.${k}`, String(v).trim());
  if (body.sources?.gdelt?.enabled !== undefined) config.set('sources.gdelt.enabled', body.sources.gdelt.enabled);
  if (body.sources?.rss?.enabled !== undefined) config.set('sources.rss.enabled', body.sources.rss.enabled);
  if (body.sources?.rss?.feeds) config.set('sources.rss.feeds', body.sources.rss.feeds.map((f) => ({ name: String(f.name).trim(), url: String(f.url).trim() })));
  if (body.limits) for (const [k, v] of Object.entries(body.limits)) config.set(`limits.${k}`, v);
  if (body.veto) for (const [k, v] of Object.entries(body.veto)) config.set(`veto.${k}`, v);
  await config.save();
  return config;
}

export async function retryFailed() {
  const res = await NewsItem.updateMany(
    { status: 'failed', publishedAt: { $gte: new Date(Date.now() - STALE_AFTER_MS) } },
    { $set: { status: 'pending' }, $unset: { classification: 1 } },
  );
  return res.modifiedCount;
}
