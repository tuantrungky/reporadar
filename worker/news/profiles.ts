/**
 * Lightweight Declarative Format Registry & editorial auto-tagging.
 * Single source of truth for news format routing across:
 *   sync pipeline, raw-items promote, resummarize, bulk tasks, and manual ingest.
 * Keeps STATIC_*_SYSTEM_PROMPT byte-stable for KV-prefix caching by putting
 * format hints inside the user prompt.
 */

import type { NewsClusterDraft } from './clustering.js';

export type EditorialProfile = 'tech_news' | 'tech_blog' | 'video' | 'vn_casual';

export type ContentFormatKey =
  | 'social_wall'
  | 'interactive'
  | 'emagazine'
  | 'infographic'
  | 'video'
  | 'bookmark_spa'
  | 'vn_article'
  | 'reddit'
  | 'tech_blog'
  | 'tech_news';

export type PromptMode = 'news' | 'vn_casual' | 'bookmark' | 'skip_social';

export interface ContentFormatRule {
  key: ContentFormatKey;
  editorialProfile: EditorialProfile;
  promptMode: PromptMode;
  promptSnippetCap: number;
  detailMaxWords: number;
  publishDetailCap: number;
  userHint: string;
}

export const CONTENT_FORMAT_RULES: Record<ContentFormatKey, ContentFormatRule> = {
  social_wall: {
    key: 'social_wall',
    editorialProfile: 'tech_news',
    promptMode: 'skip_social',
    promptSnippetCap: 2000,
    detailMaxWords: 300,
    publishDetailCap: 2000,
    userHint: 'Editorial format [social_wall]: Insufficient quoted text; mark unreadable if empty.',
  },
  interactive: {
    key: 'interactive',
    editorialProfile: 'tech_news',
    promptMode: 'news',
    promptSnippetCap: 12000,
    detailMaxWords: 2200,
    publishDetailCap: 12000,
    userHint:
      'Editorial format [interactive]: This is an interactive multi-card feature. Summarize the big picture and highlight 3-5 standout events/metrics with exact URLs from the source; ignore any unrelated sidebar/hot-news items.',
  },
  emagazine: {
    key: 'emagazine',
    editorialProfile: 'tech_news',
    promptMode: 'news',
    promptSnippetCap: 10000,
    detailMaxWords: 2000,
    publishDetailCap: 12000,
    userHint:
      'Editorial format [emagazine]: Preserve major sections, pull quotes, key figures, and concrete narrative flow; ignore unrelated sidebar items.',
  },
  infographic: {
    key: 'infographic',
    editorialProfile: 'tech_news',
    promptMode: 'news',
    promptSnippetCap: 6000,
    detailMaxWords: 1400,
    publishDetailCap: 9000,
    userHint:
      'Editorial format [infographic]: Focus on extracted statistics/labels and remind readers to view the original full-resolution graphic.',
  },
  video: {
    key: 'video',
    editorialProfile: 'video',
    promptMode: 'news',
    promptSnippetCap: 9000,
    detailMaxWords: 1200,
    publishDetailCap: 9000,
    userHint:
      'Editorial profile [video]: Focus on the actual spoken insights, demos, benchmarks, and practical conclusions from the video transcript/description. Include 2-5 concise topic tags.',
  },
  bookmark_spa: {
    key: 'bookmark_spa',
    editorialProfile: 'tech_news',
    promptMode: 'bookmark',
    promptSnippetCap: 4000,
    detailMaxWords: 400,
    publishDetailCap: 4000,
    userHint:
      'Editorial format [bookmark_spa]: Concise 3-4 line Vietnamese card explaining what this site/tool/book is.',
  },
  vn_article: {
    key: 'vn_article',
    editorialProfile: 'vn_casual',
    promptMode: 'vn_casual',
    promptSnippetCap: 5500,
    detailMaxWords: 1400,
    publishDetailCap: 9000,
    userHint:
      'Editorial profile [vn_casual]: Summarize concisely in everyday Vietnamese without over-analyzing. Include 2-4 concise topic tags.',
  },
  reddit: {
    key: 'reddit',
    editorialProfile: 'tech_news',
    promptMode: 'news',
    promptSnippetCap: 8500,
    detailMaxWords: 1200,
    publishDetailCap: 9000,
    userHint:
      'Editorial format [reddit]: Synthesize the community post, linked resource, and concrete takeaways (or attached image evidence) clearly in Vietnamese.',
  },
  tech_blog: {
    key: 'tech_blog',
    editorialProfile: 'tech_blog',
    promptMode: 'news',
    promptSnippetCap: 9000,
    detailMaxWords: 1200,
    publishDetailCap: 9000,
    userHint:
      'Editorial profile [tech_blog]: Focus on engineering trade-offs, core architecture/problem, real metrics, benchmarks, tables, and exact links for builders. Include 2-5 concise topic tags.',
  },
  tech_news: {
    key: 'tech_news',
    editorialProfile: 'tech_news',
    promptMode: 'news',
    promptSnippetCap: 8500,
    detailMaxWords: 1200,
    publishDetailCap: 9000,
    userHint:
      'Editorial profile [tech_news]: Focus on what happened, who launched it, availability/pricing, ecosystem impact, and practical opportunities. Include 2-5 concise topic tags.',
  },
};

const TECH_BLOG_SOURCE_RE =
  /(?:arxiv|simonwillison|huggingface|cloudflare|vercel|openai|anthropic|deepmind|github\.com)/i;
const TECH_BLOG_TITLE_RE =
  /\b(?:benchmark|architecture|postmortem|how\s+we|deep\s+dive|paper|arxiv|internals|quantiz|inference|kernel)\b/i;
const REDDIT_URL_RE = /(?:reddit\.com|redd\.it)/i;
const VN_NEWS_HOST_RE =
  /(?:\.vn$|(?:^|\.)(?:vnexpress\.net|tuoitre\.vn|thanhnien\.vn|dantri\.com\.vn|genk\.vn|tinhte\.vn|viblo\.asia|cafef\.vn|cafebiz\.vn|kenh14\.vn|soha\.vn|vietnamnet\.vn|znews\.vn|vtv\.vn|ictnews\.vietnamnet\.vn)$)/i;

const INTERACTIVE_MARKER = '**Bài đặc thù (Đồ họa tương tác';
const EMAGAZINE_MARKER = '**Bài đặc thù (eMagazine';
const INFOGRAPHIC_MARKER = '**Bài đặc thù (Infographic';

export function detectNewsRegionFromUrl(rawUrl: string): 'intl' | 'vn' {
  try {
    const host = new URL(String(rawUrl ?? '').trim()).hostname.toLowerCase().replace(/^www\./, '');
    return VN_NEWS_HOST_RE.test(host) ? 'vn' : 'intl';
  } catch {
    return 'intl';
  }
}

export function getPublishDetailCapForContent(detailVi: string): number {
  const src = String(detailVi ?? '');
  if (src.includes(INTERACTIVE_MARKER) || src.includes(EMAGAZINE_MARKER)) {
    return CONTENT_FORMAT_RULES.interactive.publishDetailCap;
  }
  return CONTENT_FORMAT_RULES.tech_news.publishDetailCap;
}

/**
 * Fast, ordered rule resolver. Short-circuits on the first matching format.
 * Special VN articles keep `promptMode: 'vn_casual'` (preserve original VN Markdown
 * + concise 100-word summary box) while inheriting the larger word/publish caps.
 */
export function resolveContentFormat(cluster: NewsClusterDraft): ContentFormatRule {
  const maxRawLen = cluster.items.reduce(
    (max, it) => Math.max(max, String(it.summary_raw ?? '').trim().length),
    0,
  );
  const combinedRaw = cluster.items.map((it) => String(it.summary_raw ?? '')).join('\n');

  // 1. Social wall with no meaningful quote
  if (cluster.primary_media_type === 'social_link' && maxRawLen < 40) {
    return CONTENT_FORMAT_RULES.social_wall;
  }

  // 2. Video (YouTube transcript / description)
  if (cluster.primary_media_type === 'video') {
    return CONTENT_FORMAT_RULES.video;
  }

  // 3. Special extracted formats (interactive / eMagazine / infographic)
  const specialKey: 'interactive' | 'emagazine' | 'infographic' | null = combinedRaw.includes(
    INTERACTIVE_MARKER,
  )
    ? 'interactive'
    : combinedRaw.includes(EMAGAZINE_MARKER)
      ? 'emagazine'
      : combinedRaw.includes(INFOGRAPHIC_MARKER)
        ? 'infographic'
        : null;
  if (specialKey) {
    const base = CONTENT_FORMAT_RULES[specialKey];
    if (cluster.region === 'vn') {
      return {
        ...base,
        editorialProfile: 'vn_casual',
        promptMode: 'vn_casual',
      };
    }
    return base;
  }

  // 4. Manual bookmark ONLY when sparse SPA/landing page (< 400 chars, no Markdown sections/transcript).
  // Long articles submitted manually via Web/Telegram automatically flow into full article formatting!
  const hasArticleStructure =
    /(?:^|\n)#{2,4}\s+/.test(combinedRaw) || combinedRaw.includes('[Transcript YouTube');
  if (
    cluster.has_manual_item &&
    cluster.primary_media_type !== 'social_link' &&
    maxRawLen < 400 &&
    !hasArticleStructure
  ) {
    return CONTENT_FORMAT_RULES.bookmark_spa;
  }

  // 5. Vietnamese casual news
  if (cluster.region === 'vn') {
    return CONTENT_FORMAT_RULES.vn_article;
  }

  // 6. Reddit discussion threads
  const isReddit = cluster.items.some(
    (item) => item.source_kind === 'reddit' || REDDIT_URL_RE.test(item.url),
  );
  if (isReddit) {
    return CONTENT_FORMAT_RULES.reddit;
  }

  // 7. Engineering blogs / papers / benchmarks
  const hasBlogSource = cluster.items.some((item) => {
    const hay = `${item.source_id} ${item.source_name ?? ''} ${item.url}`;
    return TECH_BLOG_SOURCE_RE.test(hay);
  });
  if (hasBlogSource || TECH_BLOG_TITLE_RE.test(cluster.primary_title ?? '')) {
    return CONTENT_FORMAT_RULES.tech_blog;
  }

  // 8. Default technology news
  return CONTENT_FORMAT_RULES.tech_news;
}

export function detectEditorialProfile(cluster: NewsClusterDraft): EditorialProfile {
  return resolveContentFormat(cluster).editorialProfile;
}

export function buildProfileUserHint(profile: EditorialProfile): string {
  switch (profile) {
    case 'video':
      return CONTENT_FORMAT_RULES.video.userHint;
    case 'tech_blog':
      return CONTENT_FORMAT_RULES.tech_blog.userHint;
    case 'vn_casual':
      return CONTENT_FORMAT_RULES.vn_article.userHint;
    case 'tech_news':
    default:
      return CONTENT_FORMAT_RULES.tech_news.userHint;
  }
}

const KEYWORD_TAG_RULES: ReadonlyArray<{ tag: string; re: RegExp }> = [
  { tag: 'llm', re: /\b(?:llm|large language model|gpt|qwen|llama|mistral|deepseek|grok|gemini|claude)\b/i },
  { tag: 'agent', re: /\b(?:agent|agents|agentic|multi-agent|autonomous|tác nhân)\b/i },
  { tag: 'mcp', re: /\bmcp\b/i },
  { tag: 'gpu', re: /\b(?:gpu|cuda|vram|h100|h200|b200|blackwell|rtx|npu|tpu)\b/i },
  { tag: 'open-source', re: /\b(?:open[- ]source|open[- ]weight|apache|mit license|mã nguồn mở|github)\b/i },
  { tag: 'security', re: /\b(?:security|vulnerability|exploit|breach|cve|bảo mật|lỗ hổng)\b/i },
  { tag: 'coding', re: /\b(?:coding|copilot|cursor|ide|compiler|typescript|python|rust|lập trình)\b/i },
  { tag: 'cloud', re: /\b(?:cloud|serverless|cloudflare|vercel|aws|gcp|azure|docker|kubernetes)\b/i },
  { tag: 'robotics', re: /\b(?:robot|robotics|humanoid|drone|autonomous vehicle)\b/i },
  { tag: 'mobile', re: /\b(?:iphone|android|ios|smartphone|điện thoại|galaxy|pixel)\b/i },
  { tag: 'apple', re: /\bapple\b/i },
  { tag: 'google', re: /\b(?:google|deepmind|android|gemini)\b/i },
  { tag: 'openai', re: /\b(?:openai|chatgpt|sora|gpt-\d)\b/i },
  { tag: 'anthropic', re: /\b(?:anthropic|claude)\b/i },
  { tag: 'meta', re: /\b(?:meta|llama)\b/i },
  { tag: 'nvidia', re: /\bnvidia\b/i },
  { tag: 'vietnam', re: /\b(?:việt nam|vietnam|vnpt|fpt|viettel|vtv|vinai)\b/i },
  { tag: 'startup', re: /\b(?:startup|funding|valuation|series [abc]|gọi vốn|khởi nghiệp)\b/i },
  { tag: 'research', re: /\b(?:paper|arxiv|benchmark|nghiên cứu|preprint)\b/i },
  { tag: 'video', re: /\b(?:video|youtube|podcast|demo|sora|veo)\b/i },
];

export function cleanSingleTag(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}\s._-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 28);
}

export function normalizeNewsTags(
  rawTags: unknown,
  fallback?: { category?: string; title?: string; summary?: string },
): string[] {
  const out: string[] = [];
  const push = (val: unknown) => {
    const cleaned = cleanSingleTag(val);
    if (!cleaned || cleaned.length < 2) return;
    if (!out.includes(cleaned)) out.push(cleaned);
  };

  if (Array.isArray(rawTags)) {
    for (const item of rawTags) {
      push(item);
      if (out.length >= 5) return out;
    }
  } else if (typeof rawTags === 'string' && rawTags.trim()) {
    for (const part of rawTags.split(',')) {
      push(part);
      if (out.length >= 5) return out;
    }
  }

  if (out.length < 2 && fallback) {
    const cat = cleanSingleTag(fallback.category);
    if (cat) push(cat);
    const haystack = `${fallback.title ?? ''} ${fallback.summary ?? ''}`;
    for (const rule of KEYWORD_TAG_RULES) {
      if (out.length >= 5) break;
      if (rule.re.test(haystack)) push(rule.tag);
    }
    if (out.length === 0) push('ai');
  }

  return out.slice(0, 5);
}
