/**
 * Lightweight, SSRF-safe article body & cover image extractor.
 * Reuses safeFetchText so private IPs, redirects, oversized payloads, and
 * timeouts are strictly enforced. Zero headless browser / external dependencies.
 */

import { detectUrlPlatform } from './ingest.js';
import { safeFetchText, type SafeFetchOptions } from './safe-fetch.js';
import { decodeXmlEntities } from './fetchers/rss.js';

export interface ExtractedArticleData {
  url: string;
  imageUrl: string | null;
  text: string;
  chars: number;
}

const DEFAULT_FETCH_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_TEXT_CHARS = 5_000;
const MIN_PARAGRAPH_CHARS = 30;

const BLOCK_STRIP_RE = /<(script|style|noscript|svg|iframe|form|nav|header|footer|aside|button|select|textarea)\b[\s\S]*?<\/\1\s*>/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const LINK_TAG_RE = /<link\b[^>]*>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const ARTICLE_CONTAINER_RE = /<article\b[^>]*>([\s\S]*?)<\/article>/i;
const MAIN_CONTAINER_RE = /<main\b[^>]*>([\s\S]*?)<\/main>/i;
const BODY_CONTAINER_RE = /<body\b[^>]*>([\s\S]*?)<\/body>/i;
const BLOCK_ELEMENT_RE = /<(p|h2|h3|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const NOISE_LINE_RE = /^(?:đọc thêm|xem thêm|tin liên quan|bài viết liên quan|chia sẻ|theo dõi chúng tôi|bản quyền|cookie|đăng ký nhận bản tin|advertisement|quảng cáo|read more|related posts|share this|subscribe)/i;

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(tag)) !== null) {
    const key = String(match[1] ?? '').toLowerCase();
    if (!key || key in attrs) continue;
    attrs[key] = String(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function resolveHttpImageUrl(raw: string, pageUrl: string): string | null {
  const trimmed = decodeXmlEntities(String(raw ?? '')).trim();
  if (!trimmed) return null;
  if (/^data:/i.test(trimmed)) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const resolved = new URL(candidate, pageUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    if (/\.svg(?:$|\?)/i.test(resolved.pathname) && /logo|icon|sprite/i.test(resolved.pathname)) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractCoverImage(html: string, pageUrl: string): string | null {
  let ogImage = '';
  let twitterImage = '';
  let linkImage = '';

  META_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = META_TAG_RE.exec(html)) !== null) {
    const attrs = parseAttrs(m[0]);
    const key = String(attrs['property'] ?? attrs['name'] ?? '').trim().toLowerCase();
    const content = String(attrs['content'] ?? '').trim();
    if (!key || !content) continue;
    if ((key === 'og:image' || key === 'og:image:secure_url') && !ogImage) ogImage = content;
    else if ((key === 'twitter:image' || key === 'twitter:image:src') && !twitterImage) {
      twitterImage = content;
    }
  }

  if (!ogImage && !twitterImage) {
    LINK_TAG_RE.lastIndex = 0;
    while ((m = LINK_TAG_RE.exec(html)) !== null) {
      const attrs = parseAttrs(m[0]);
      if ((attrs['rel'] ?? '').toLowerCase() === 'image_src' && attrs['href']) {
        linkImage = attrs['href'];
        break;
      }
    }
  }

  return (
    resolveHttpImageUrl(ogImage, pageUrl) ??
    resolveHttpImageUrl(twitterImage, pageUrl) ??
    resolveHttpImageUrl(linkImage, pageUrl)
  );
}

function stripInlineHtml(raw: string): string {
  return decodeXmlEntities(
    raw
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00A0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function capAtWordBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const window = text.slice(0, maxChars);
  const paraIdx = window.lastIndexOf('\n\n');
  if (paraIdx >= Math.floor(maxChars * 0.5)) {
    return window.slice(0, paraIdx).trim();
  }
  const sentenceIdx = Math.max(
    window.lastIndexOf('. '),
    window.lastIndexOf('! '),
    window.lastIndexOf('? '),
  );
  if (sentenceIdx >= Math.floor(maxChars * 0.5)) {
    return window.slice(0, sentenceIdx + 1).trim();
  }
  const lastSpace = window.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? window.slice(0, lastSpace) : window;
  return cut.replace(/[\s,;:\-]+$/, '').trim();
}

export function extractArticleFromHtml(
  html: string,
  pageUrl: string,
  maxChars = DEFAULT_MAX_TEXT_CHARS,
): ExtractedArticleData {
  const rawHtml = String(html ?? '');
  const imageUrl = extractCoverImage(rawHtml, pageUrl);

  const cleanedDoc = rawHtml.replace(COMMENT_RE, ' ');
  const containerMatch =
    ARTICLE_CONTAINER_RE.exec(cleanedDoc) ??
    MAIN_CONTAINER_RE.exec(cleanedDoc) ??
    BODY_CONTAINER_RE.exec(cleanedDoc);
  const container = (containerMatch?.[1] ?? cleanedDoc).replace(BLOCK_STRIP_RE, ' ');

  const blocks: string[] = [];
  const seen = new Set<string>();
  BLOCK_ELEMENT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BLOCK_ELEMENT_RE.exec(container)) !== null) {
    const tag = (match[1] ?? '').toLowerCase();
    const rawInner = match[2] ?? '';
    // Skip pure hyperlink list items (typical "Tin liên quan" / nav link lists)
    if (tag === 'li') {
      const strippedLinkless = stripInlineHtml(rawInner.replace(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi, ' '));
      if (strippedLinkless.length < 15) continue;
    }
    const text = stripInlineHtml(rawInner);
    if (!text) continue;
    const isHeading = tag === 'h2' || tag === 'h3';
    if (!isHeading && text.length < MIN_PARAGRAPH_CHARS) continue;
    if (NOISE_LINE_RE.test(text)) continue;
    const normKey = text.toLowerCase().slice(0, 120);
    if (seen.has(normKey)) continue;
    seen.add(normKey);
    blocks.push(tag === 'li' ? `• ${text}` : text);
    if (blocks.join('\n\n').length >= maxChars + 400) break;
  }

  let text = blocks.join('\n\n');
  if (text.length < 120) {
    // Fallback for pages that put copy in <div> elements without semantic <p> tags
    const fallback = stripInlineHtml(container);
    if (fallback.length > text.length) {
      text = fallback;
    }
  }

  const capped = capAtWordBoundary(text.trim(), maxChars);
  return {
    url: pageUrl,
    imageUrl,
    text: capped,
    chars: capped.length,
  };
}

export function isSkippableArticleUrl(url: string): boolean {
  const trimmed = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return true;
  const platform = detectUrlPlatform(trimmed);
  if (platform === 'facebook' || platform === 'x' || platform === 'youtube' || platform === 'reddit') {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'news.google.com') return true;
    if (host === 'news.ycombinator.com') return true;
    if (/\.(?:pdf|zip|png|jpe?g|webp|gif|mp4|mp3|xml)$/i.test(parsed.pathname)) return true;
  } catch {
    return true;
  }
  return false;
}

export async function fetchAndExtractArticle(
  url: string,
  options: SafeFetchOptions & { maxChars?: number; signal?: AbortSignal } = {},
): Promise<ExtractedArticleData | null> {
  if (isSkippableArticleUrl(url) || options.signal?.aborted) return null;
  try {
    const res = await safeFetchText(url, {
      timeoutMs: options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
      maxRedirects: options.maxRedirects,
      fetchImpl: options.fetchImpl,
      dnsLookup: options.dnsLookup,
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    const html = res.text;
    if (!html || (!/<html|<body|<article|<meta/i.test(html) && html.length < 300)) {
      return null;
    }
    return extractArticleFromHtml(html, res.url || url, options.maxChars ?? DEFAULT_MAX_TEXT_CHARS);
  } catch {
    return null;
  }
}
