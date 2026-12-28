/**
 * Horizon-inspired editorial processing profiles & deterministic topic auto-tagging.
 * Keeps STATIC_NEWS_SYSTEM_PROMPT byte-stable for KV-prefix caching by putting
 * profile hints inside the user prompt.
 */

import type { NewsClusterDraft } from './clustering.js';

export type EditorialProfile = 'tech_news' | 'tech_blog' | 'video' | 'vn_casual';

const TECH_BLOG_SOURCE_RE =
  /(?:arxiv|simonwillison|huggingface|cloudflare|vercel|openai|anthropic|deepmind|github\.com)/i;
const TECH_BLOG_TITLE_RE =
  /\b(?:benchmark|architecture|postmortem|how\s+we|deep\s+dive|paper|arxiv|internals|quantiz|inference|kernel)\b/i;

export function detectEditorialProfile(cluster: NewsClusterDraft): EditorialProfile {
  if (cluster.primary_media_type === 'video') {
    return 'video';
  }
  if (cluster.region === 'vn') {
    return 'vn_casual';
  }
  const hasBlogSource = cluster.items.some((item) => {
    const hay = `${item.source_id} ${item.source_name ?? ''} ${item.url}`;
    return TECH_BLOG_SOURCE_RE.test(hay);
  });
  const hasBlogTitle = TECH_BLOG_TITLE_RE.test(cluster.primary_title ?? '');
  if (hasBlogSource || hasBlogTitle) {
    return 'tech_blog';
  }
  return 'tech_news';
}

export function buildProfileUserHint(profile: EditorialProfile): string {
  switch (profile) {
    case 'video':
      return 'Editorial profile [video]: Focus on the actual spoken insights, demos, benchmarks, and practical conclusions from the video transcript/description. Include 2-5 concise topic tags.';
    case 'tech_blog':
      return 'Editorial profile [tech_blog]: Focus on engineering trade-offs, core architecture/problem, real metrics, benchmarks, and concrete takeaways for builders. Include 2-5 concise topic tags.';
    case 'vn_casual':
      return 'Editorial profile [vn_casual]: Summarize concisely in everyday Vietnamese without over-analyzing. Include 2-4 concise topic tags.';
    case 'tech_news':
    default:
      return 'Editorial profile [tech_news]: Focus on what happened, who launched it, availability/pricing, ecosystem impact, and practical opportunities. Include 2-5 concise topic tags.';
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
