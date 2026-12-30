import axios from 'axios';
import { XMLParser } from 'fast-xml-parser';

/**
 * Free, keyless news sources. Each returns [{ source, sourceName, url, title, summary, publishedAt }].
 *  - GDELT: worldwide news monitoring (politics, wars, economies) in near real time.
 *  - RSS: specialist feeds (crypto, forex, oil, business), list editable in Admin → News.
 */

const http = axios.create({ timeout: 20_000, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; prediction-web news reader)' } });
const GDELT_URL = 'https://api.gdeltproject.org/api/v2/doc/doc';

// Broad enough to catch market news, narrow enough to skip sport and celebrity stories.
export const GDELT_QUERY = '(bitcoin OR ethereum OR crypto OR "federal reserve" OR inflation OR "interest rates" OR "crude oil" OR opec OR gold OR forex OR "central bank" OR tariffs OR sanctions OR recession) sourcelang:english';

const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

/** "20261229T230000Z" -> Date */
export function gdeltDate(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(s || ''));
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

export async function fetchGdelt({ minutes = 20, max = 75 } = {}) {
  const { data } = await http.get(GDELT_URL, {
    params: { query: GDELT_QUERY, mode: 'artlist', format: 'json', maxrecords: max, timespan: `${minutes}min`, sort: 'datedesc' },
  });
  return (data?.articles || []).map((a) => ({
    source: 'gdelt', sourceName: a.domain, url: a.url, title: stripHtml(a.title).replace(/\s+([,.:;!?])/g, '$1'),
    summary: '', publishedAt: gdeltDate(a.seendate) || new Date(),
  })).filter((a) => a.url && a.title);
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
const text = (v) => (v && typeof v === 'object' ? v['#text'] ?? '' : v ?? '');

/** RSS 2.0 or Atom, from the XML text. Pure. */
export function parseFeed(xml, sourceName) {
  const doc = parser.parse(xml);
  const rssItems = doc?.rss?.channel?.item;
  const atomItems = doc?.feed?.entry;
  const items = [].concat(rssItems || atomItems || []);
  return items.map((it) => {
    const link = typeof it.link === 'object' ? it.link['@_href'] || text(it.link) : it.link;
    const date = it.pubDate || it.published || it.updated || it['dc:date'];
    return {
      source: 'rss', sourceName, url: String(text(link) || '').trim(), title: stripHtml(text(it.title)),
      summary: stripHtml(text(it.description || it.summary)).slice(0, 400),
      publishedAt: date ? new Date(text(date)) : new Date(),
    };
  }).filter((a) => a.url && a.title && !Number.isNaN(a.publishedAt.getTime()));
}

export async function fetchFeed({ name, url }) {
  const { data } = await http.get(url, { responseType: 'text' });
  return parseFeed(data, name);
}
