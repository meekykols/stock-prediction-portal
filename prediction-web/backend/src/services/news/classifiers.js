import axios from 'axios';
import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env.js';

/**
 * News classifiers behind one interface: classify(model, instruments, headlines) ->
 * { results: Map(id -> { relevant, reason, impacts }), usage: { inputTokens, outputTokens } }.
 * Gemini (free tier) is the default; Claude is switched on in Admin → News.
 */

export class QuotaError extends Error {
  constructor(message) { super(message); this.name = 'QuotaError'; }
}

/** The provider is busy or slow right now: keep the headlines queued and try next run. */
export class TransientError extends Error {
  constructor(message) { super(message); this.name = 'TransientError'; }
}

const geminiError = (err) => {
  const status = err.response?.status;
  const msg = err.response?.data?.error?.message || err.message;
  if (status === 429) return new QuotaError('Gemini rate limit or daily quota reached');
  if (status === 503 || status === 500 || status === 504 || err.code === 'ECONNABORTED' || /timeout|high demand|overloaded|unavailable/i.test(msg)) {
    return new TransientError(`Gemini is busy (${msg.slice(0, 120)}); will retry next run`);
  }
  return new Error(`Gemini: ${msg}`);
};

export const SYSTEM_PROMPT = `You classify financial news headlines for a trading-signals service that trades the instruments listed in each request.

For every headline, decide which listed instruments it is likely to move over the next hours to weeks, and how:
- direction: "bullish" if the instrument's price is likely to rise because of this news, "bearish" if likely to fall, "neutral" if it matters but the direction is unclear. For a currency pair such as EUR_USD, bullish means the first currency strengthens against the second.
- severity: "high" only for rare news that typically moves the instrument a lot (central-bank rate decisions, major regulation or lawsuits, new wars or attacks on supply, large exchange hacks, ETF approvals or rejections, OPEC output decisions, defaults); "medium" for notable news, including routine scheduled data such as weekly inventories or PMIs even when the surprise is large; "low" for minor news.
- confidence: a number from 0 to 1, how sure you are of the direction.
- horizon: "hours", "days" or "weeks", how long the effect is likely to last.

Rules:
- Most headlines move nothing we trade: set relevant to false and impacts to an empty list.
- Only new information counts. These are not news, so relevant is false: price reports and market wraps ("Bitcoin falls 3%", "EUR/USD slides to 1.06", "Gold struggles near lows ahead of the Fed minutes"), technical analysis and price forecasts, daily summaries, and features or analysis that discuss conditions already known. They count only if they report a new event or new data (a decision, an attack, an official figure such as inventories or inflation).
- Use only symbols from the list, and only where there is a clear causal link.
- Opinion pieces, commentators' predictions and promotional articles are low severity at most.
- reason: one short sentence on the main impact, or why the headline is irrelevant.
Return exactly one result per headline id.`;

export function responseSchema(symbols) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'relevant', 'reason', 'impacts'],
          properties: {
            id: { type: 'string' },
            relevant: { type: 'boolean' },
            reason: { type: 'string' },
            impacts: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['symbol', 'direction', 'severity', 'confidence', 'horizon'],
                properties: {
                  symbol: { type: 'string', enum: symbols },
                  direction: { type: 'string', enum: ['bullish', 'bearish', 'neutral'] },
                  severity: { type: 'string', enum: ['low', 'medium', 'high'] },
                  confidence: { type: 'number' },
                  horizon: { type: 'string', enum: ['hours', 'days', 'weeks'] },
                },
              },
            },
          },
        },
      },
    },
  };
}

const CLASS_NOTE = { crypto: 'crypto', forex: 'forex pair: bullish = first currency strengthens', commodity: 'commodity' };

export function userPrompt(instruments, headlines) {
  const list = instruments.map((i) => `${i.symbol}: ${i.name || i.symbol} (${CLASS_NOTE[i.assetClass]})`).join('\n');
  const items = headlines.map((h) => JSON.stringify({ id: h.id, title: h.title, ...(h.summary && { summary: h.summary.slice(0, 300) }), source: h.sourceName, published: h.publishedAt })).join('\n');
  return `Instruments we trade:\n${list}\n\nHeadlines (one JSON object per line):\n${items}`;
}

/** Checks the model's JSON against what we asked for; drops anything malformed. Pure. */
export function validateResults(raw, ids, symbols) {
  const allowed = new Set(symbols);
  const out = new Map();
  for (const r of raw?.results || []) {
    if (!ids.includes(String(r?.id))) continue;
    const impacts = (Array.isArray(r.impacts) ? r.impacts : [])
      .filter((x) => allowed.has(x?.symbol) && ['bullish', 'bearish', 'neutral'].includes(x.direction) && ['low', 'medium', 'high'].includes(x.severity))
      .map((x) => ({
        symbol: x.symbol, direction: x.direction, severity: x.severity,
        confidence: Math.min(1, Math.max(0, Number(x.confidence) || 0)),
        horizon: ['hours', 'days', 'weeks'].includes(x.horizon) ? x.horizon : 'days',
      }));
    out.set(String(r.id), { relevant: Boolean(r.relevant) && impacts.length > 0, reason: String(r.reason || '').slice(0, 300), impacts });
  }
  return out;
}

// ---------------------------------------------------------------- Gemini (REST)

async function geminiRequest(model, body) {
  return axios.post(`${env.news.geminiBaseUrl}/models/${encodeURIComponent(model)}:generateContent`, body, {
    headers: { 'x-goog-api-key': env.news.geminiApiKey, 'Content-Type': 'application/json' },
    timeout: 90_000,
  });
}

async function classifyGemini(model, instruments, headlines) {
  if (!env.news.geminiApiKey) throw new Error('GEMINI_API_KEY is not set');
  const schema = responseSchema(instruments.map((i) => i.symbol));
  const base = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt(instruments, headlines) }] }],
  };
  let res;
  try {
    // Current REST form (Gemini docs, Dec 2026).
    res = await geminiRequest(model, { ...base, generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } });
  } catch (err) {
    // Older API versions only know the SDK-style fields.
    if (err.response?.status !== 400) throw geminiError(err);
    try {
      res = await geminiRequest(model, { ...base, generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema } });
    } catch (err2) {
      throw geminiError(err2);
    }
  }
  const cand = res.data?.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error(`Gemini returned no text (${cand?.finishReason || res.data?.promptFeedback?.blockReason || 'unknown reason'})`);
  const u = res.data?.usageMetadata || {};
  return { json: JSON.parse(text), usage: { inputTokens: u.promptTokenCount || 0, outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } };
}

// ---------------------------------------------------------------- Claude (Anthropic SDK)

// Models that accept server-side refusal fallbacks (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
let anthropic;

async function classifyClaude(model, instruments, headlines) {
  if (!env.news.claudeConfigured) throw new Error('ANTHROPIC_API_KEY is not set');
  anthropic ||= new Anthropic(); // reads ANTHROPIC_API_KEY
  const withFallback = FALLBACK_MODELS.has(model);
  let res;
  try {
    res = await anthropic.beta.messages.create({
      model,
      max_tokens: 16000,
      ...(withFallback && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
      cache_control: { type: 'ephemeral' }, // the system prompt is the same on every request
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt(instruments, headlines) }],
      // Classification does well at low effort.
      output_config: { effort: 'low', format: { type: 'json_schema', schema: responseSchema(instruments.map((i) => i.symbol)) } },
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new QuotaError('Claude rate limit reached');
    if (err instanceof Anthropic.InternalServerError || err instanceof Anthropic.APIConnectionError) throw new TransientError(`Claude is unavailable right now (${err.message}); will retry next run`);
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Claude: the API key was rejected');
    if (err instanceof Anthropic.APIError) throw new Error(`Claude: ${err.status} ${err.message}`);
    throw err;
  }
  if (res.stop_reason === 'refusal') throw new Error(`Claude declined this batch (${res.stop_details?.category || 'no category'})`);
  if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of output tokens; lower the batch size');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { json: JSON.parse(text), usage: { inputTokens: res.usage?.input_tokens || 0, outputTokens: res.usage?.output_tokens || 0 } };
}

const PROVIDERS = { gemini: classifyGemini, claude: classifyClaude };

export const providerConfigured = (provider) => (provider === 'claude' ? env.news.claudeConfigured : Boolean(env.news.geminiApiKey));

/** headlines: [{ id, title, summary, sourceName, publishedAt }] */
export async function classify(provider, model, instruments, headlines) {
  const fn = PROVIDERS[provider];
  if (!fn) throw new Error(`Unknown provider ${provider}`);
  const { json, usage } = await fn(model, instruments, headlines);
  return { results: validateResults(json, headlines.map((h) => h.id), instruments.map((i) => i.symbol)), usage };
}
