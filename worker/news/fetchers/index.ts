/**
 * GoodAIList Daily Radar — news fetcher dispatcher.
 *
 * Routes a `NewsSourceRecord` to the matching fetch/parse strategy based on
 * `source.kind`. Every network request goes through `safeFetchText` so SSRF
 * validation, redirect checks, timeouts, and byte limits are always enforced.
 */

import type { NewsSourceRecord, NormalizedNewsItem } from '../types.js';
import { safeFetchText, type SafeFetchOptions } from '../safe-fetch.js';
import { canonicalizeNewsUrl, parseFeedXml } from './rss.js';
import { fetchHnNews, isAiRelatedHnTitle, parseHnStoryToNewsItem } from './hn.js';

export interface DispatchFetchOptions extends SafeFetchOptions {
  /** Upper bound on HN item ids inspected before stopping (HN fetcher only). */
  maxHnIdsToInspect?: number;
  /** Upper bound on normalized items returned by the HN fetcher. */
  maxHnItems?: number;
}

const FEED_KINDS: ReadonlySet<NewsSourceRecord['kind']> = new Set([
  'rss',
  'vn_rss',
  'reddit',
  'youtube',
]);

export const DEFAULT_NEWS_USER_AGENT = 'GoodAIListRadar/1.0 (+rss-aggregator)';

export async function fetchNewsSource(
  source: NewsSourceRecord,
  options: DispatchFetchOptions = {},
): Promise<NormalizedNewsItem[]> {
  const mergedHeaders: Record<string, string> = {
    'User-Agent': DEFAULT_NEWS_USER_AGENT,
    Accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.8',
    ...(options.headers ?? {}),
  };
  const fetchOptions: DispatchFetchOptions = {
    ...options,
    headers: mergedHeaders,
  };
  const fetchText = async (url: string): Promise<string> => {
    const response = await safeFetchText(url, fetchOptions);
    return response.text;
  };

  switch (source.kind) {
    case 'hn':
      return await fetchHnNews(source, fetchText, {
        maxIdsToInspect: options.maxHnIdsToInspect,
        maxItems: options.maxHnItems,
      });

    case 'rss':
    case 'vn_rss':
    case 'reddit':
    case 'youtube': {
      const xml = await fetchText(source.url);
      return parseFeedXml(xml, source);
    }

    case 'manual':
      return [];

    default: {
      const exhaustive: never = source.kind;
      throw new Error(
        `fetchNewsSource: unsupported news source kind "${String(exhaustive)}" for source "${source.id}"`,
      );
    }
  }
}

export function isPollableNewsKind(kind: NewsSourceRecord['kind']): boolean {
  if (kind === 'manual') return false;
  return FEED_KINDS.has(kind) || kind === 'hn';
}

export { parseFeedXml, canonicalizeNewsUrl };
export { fetchHnNews, isAiRelatedHnTitle, parseHnStoryToNewsItem };
export { safeFetchText };
export type { SafeFetchOptions };
export type {
  NewsSourceRecord,
  NewsSourceKind,
  NewsRegion,
  NewsMediaType,
  NormalizedNewsItem,
} from '../types.js';
