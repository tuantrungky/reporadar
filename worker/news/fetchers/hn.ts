import type { NewsSourceRecord, NormalizedNewsItem } from '../types.js';
import { canonicalizeNewsUrl } from './rss.js';

const HN_API_BASE = 'https://hacker-news.firebaseio.com/v0';
const DEFAULT_TOP_STORIES_URL = `${HN_API_BASE}/topstories.json`;
const BEST_STORIES_URL = `${HN_API_BASE}/beststories.json`;
const HN_ITEM_URL_PREFIX = `${HN_API_BASE}/item/`;
const HN_THREAD_URL_PREFIX = 'https://news.ycombinator.com/item?id=';

const DEFAULT_MAX_IDS_TO_INSPECT = 40;
const DEFAULT_MAX_ITEMS = 20;
const DEFAULT_CONCURRENCY = 5;

export interface HnStoryPayload {
  id: number;
  title?: string;
  url?: string;
  by?: string;
  score?: number;
  descendants?: number;
  time?: number;
  type?: string;
  deleted?: boolean;
  dead?: boolean;
}

export interface FetchHnNewsOptions {
  maxIdsToInspect?: number;
  maxItems?: number;
  concurrency?: number;
}

const HN_AI_PATTERNS: readonly RegExp[] = [
  /\bai\b/i,
  /\bgen[-\s]?ai\b/i,
  /\bgeneral ai\b/i,
  /\bml\b/i,
  /\bmachine learning\b/i,
  /\bdeep learning\b/i,
  /\breinforcement learning\b/i,
  /\bllms?\b/i,
  /\bgpt\b/i,
  /\bchatgpt\b/i,
  /\bgpt-?\d/i,
  /\bclaude\b/i,
  /\banthropic\b/i,
  /\bopenai\b/i,
  /\bgemini\b/i,
  /\bdeepmind\b/i,
  /\bllama\b/i,
  /\bqwen\b/i,
  /\bmistral\b/i,
  /\bdeepseek\b/i,
  /\b(language|foundation|reasoning|vision)\s+models?\b/i,
  /\b(ai|coding|autonomous)\s+agents?\b/i,
  /\bagentic\b/i,
  /\bmcp\b/i,
  /\bmodel context protocol\b/i,
  /\brags?\b/i,
  /\bembeddings?\b/i,
  /\btransformers?\b/i,
  /\bneural\b/i,
  /\bdiffusion\b/i,
  /\binference\b/i,
  /\bcuda\b/i,
  /\bvllm\b/i,
  /\bollama\b/i,
  /\bhugging\s?face\b/i,
  /\blangchain\b/i,
  /\blanggraph\b/i,
  /\bcopilot\b/i,
  /\bcursor\b/i,
  /\b(ai|llm)\s+benchmarks?\b/i,
  /\bcontext window\b/i,
  /\bfine[-\s]?tun(e|ed|ing)\b/i,
  /\bopen[-\s]source ai\b/i,
  /\bopen[-\s]weights?\b/i,
  /\bprompt\s+engineering\b/i,
  /\bchatbots?\b/i,
];

/**
 * Focused, word-bounded matcher so unrelated words such as "air", "mail",
 * "paid", "wait", or "train" do not trigger a false positive.
 */
export function isAiRelatedHnTitle(title: string, url?: string): boolean {
  const haystack = `${title ?? ''}${url ? ` ${url}` : ''}`.trim();
  if (haystack.length === 0) {
    return false;
  }
  return HN_AI_PATTERNS.some((pattern) => pattern.test(haystack));
}

function normalizeIdList(raw: string): number[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const ids: number[] = [];
  for (const entry of parsed) {
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      ids.push(entry);
      continue;
    }
    if (typeof entry === 'string' && entry.trim().length > 0) {
      const asNumber = Number(entry);
      if (Number.isFinite(asNumber)) {
        ids.push(asNumber);
      }
    }
  }
  return ids;
}

async function fetchIdList(fetchText: (url: string) => Promise<string>, url: string): Promise<number[]> {
  try {
    const raw = await fetchText(url);
    return normalizeIdList(raw);
  } catch {
    return [];
  }
}

async function fetchStory(
  fetchText: (url: string) => Promise<string>,
  id: number,
): Promise<HnStoryPayload | null> {
  try {
    const raw = await fetchText(`${HN_ITEM_URL_PREFIX}${id}.json`);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    return parsed as HnStoryPayload;
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  handler: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let cursor = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) {
        return;
      }
      results[index] = await handler(items[index], index);
    }
  };

  const workers: Promise<void>[] = [];
  for (let i = 0; i < limit; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

export function parseHnStoryToNewsItem(
  story: HnStoryPayload,
  source: Pick<NewsSourceRecord, 'id' | 'region'>,
): NormalizedNewsItem | null {
  if (!story || typeof story !== 'object') {
    return null;
  }
  if (story.deleted === true || story.dead === true) {
    return null;
  }
  if (story.type !== undefined && story.type !== 'story') {
    return null;
  }

  const title = typeof story.title === 'string' ? story.title.trim() : '';
  if (title.length === 0) {
    return null;
  }

  const rawUrl = typeof story.url === 'string' ? story.url.trim() : '';
  const url = rawUrl.length > 0 ? rawUrl : `${HN_THREAD_URL_PREFIX}${story.id}`;

  if (!isAiRelatedHnTitle(title, url)) {
    return null;
  }

  const engagementScore = Math.max(0, (story.score ?? 0) + (story.descendants ?? 0));
  const publishedAt =
    typeof story.time === 'number' && Number.isFinite(story.time)
      ? new Date(story.time * 1000).toISOString()
      : null;

  return {
    source_id: source.id,
    external_id: String(story.id),
    url,
    canonical_url: canonicalizeNewsUrl(url),
    title,
    summary_raw: `HN score: ${story.score ?? 0}, comments: ${story.descendants ?? 0}`,
    author: typeof story.by === 'string' && story.by.trim() ? story.by.trim().slice(0, 120) : null,
    media_type: 'article',
    thumbnail_url: null,
    embed_url: null,
    engagement_score: engagementScore,
    region: source.region,
    published_at: publishedAt,
  };
}

export async function fetchHnNews(
  source: NewsSourceRecord,
  fetchText: (url: string) => Promise<string>,
  options?: FetchHnNewsOptions,
): Promise<NormalizedNewsItem[]> {
  const maxIdsToInspect = Math.max(1, options?.maxIdsToInspect ?? DEFAULT_MAX_IDS_TO_INSPECT);
  const maxItems = Math.max(1, options?.maxItems ?? DEFAULT_MAX_ITEMS);
  const concurrency = Math.max(1, options?.concurrency ?? DEFAULT_CONCURRENCY);

  const configuredUrl =
    typeof source.url === 'string' && source.url.trim().length > 0
      ? source.url.trim()
      : DEFAULT_TOP_STORIES_URL;

  const listUrls: string[] = [configuredUrl];
  if (configuredUrl.endsWith('topstories.json')) {
    listUrls.push(BEST_STORIES_URL);
  }

  const idLists = await Promise.all(listUrls.map((listUrl) => fetchIdList(fetchText, listUrl)));

  const seen = new Set<number>();
  const ids: number[] = [];
  for (const list of idLists) {
    for (const id of list) {
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      ids.push(id);
      if (ids.length >= maxIdsToInspect) {
        break;
      }
    }
    if (ids.length >= maxIdsToInspect) {
      break;
    }
  }

  if (ids.length === 0) {
    return [];
  }

  const stories = await mapWithConcurrency(ids, concurrency, (id) => fetchStory(fetchText, id));

  const items: NormalizedNewsItem[] = [];
  for (const story of stories) {
    if (!story) {
      continue;
    }
    const item = parseHnStoryToNewsItem(story, source);
    if (item) {
      items.push(item);
    }
  }

  items.sort((a, b) => {
    if (b.engagement_score !== a.engagement_score) {
      return b.engagement_score - a.engagement_score;
    }
    const aTime = a.published_at ?? '';
    const bTime = b.published_at ?? '';
    if (aTime === bTime) {
      return 0;
    }
    return aTime < bTime ? 1 : -1;
  });

  return items.slice(0, maxItems);
}
