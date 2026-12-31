/**
 * Lightweight, SSRF-safe article body & cover image extractor.
 * Reuses safeFetchText so private IPs, redirects, oversized payloads, and
 * timeouts are strictly enforced. Zero headless browser / external dependencies.
 */

import * as cheerio from 'cheerio';
import { detectUrlPlatform } from './ingest.js';
import { safeFetchText, type SafeFetchOptions } from './safe-fetch.js';
import { decodeXmlEntities } from './fetchers/rss.js';

export interface ExtractedVideoLink {
  url: string;
  title?: string;
  platform?: string;
}

export interface ExtractedArticleData {
  url: string;
  imageUrl: string | null;
  imageUrls?: string[];
  videoLinks?: ExtractedVideoLink[];
  text: string;
  chars: number;
}

const DEFAULT_FETCH_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_TEXT_CHARS = 9_000;
const MIN_PARAGRAPH_CHARS = 30;
const MAX_INLINE_LINKS = 24;
const MAX_TABLE_ROWS = 20;
const MAX_TABLE_COLS = 8;
const MAX_CODE_BLOCK_CHARS = 1_200;

const COMMENT_RE = /<!--[\s\S]*?-->/g;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const LINK_TAG_RE = /<link\b[^>]*>/gi;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const EXPLICIT_BODY_SELECTORS = [
  '[itemprop="articleBody"]',
  '.post-content',
  '.entry-content',
  '.article-content',
  '.article-body',
  '.article__body',
  '.post-body',
  '.story-body',
  '.content-detail',
  '.detail-content',
  '.detail__content',
  '.knc-content',
  '.fck_detail',
  '.singular-content',
  '.c-entry-content',
  '.xfBody',
  '[data-role="content"]',
];
const NOISE_SUBTREE_SELECTOR =
  'script, style, noscript, svg, iframe, form, nav, header, footer, aside, button, select, textarea, .sidebar, .related-posts, .related-articles, [role="complementary"]';
const SIDEBAR_CARD_CLASS_RE = /\b(?:sidebar|related|promo|widget|teaser|card-list)\b/i;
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

interface LinkExtractState {
  count: number;
  seen: Set<string>;
}

function resolveHttpLinkUrl(raw: string, pageUrl: string): string | null {
  const trimmed = decodeXmlEntities(String(raw ?? '')).trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (/^(?:javascript|mailto|tel|data):/i.test(trimmed)) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const resolved = new URL(candidate, pageUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    // Skip links pointing to the exact same page/anchor
    try {
      const page = new URL(pageUrl);
      if (
        resolved.origin === page.origin &&
        resolved.pathname.replace(/\/+$/, '') === page.pathname.replace(/\/+$/, '') &&
        resolved.search === page.search
      ) {
        return null;
      }
    } catch {
      // keep resolved URL
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function sanitizeMdLabel(label: string): string {
  return label
    .replace(/[\[\]\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inlineHtmlToMarkdown(
  $: cheerio.CheerioAPI,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $node: cheerio.Cheerio<any>,
  pageUrl: string,
  linkState: LinkExtractState,
): string {
  const parts: string[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const walk = (node: any): void => {
    if (!node) return;
    if (node.type === 'text') {
      const raw = decodeXmlEntities(String(node.data ?? ''));
      if (raw) parts.push(raw);
      return;
    }
    if (node.type !== 'tag') return;
    const tag = String(node.name ?? node.tagName ?? '').toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg' || tag === 'button') {
      return;
    }
    if (tag === 'br') {
      parts.push(' ');
      return;
    }
    if (tag === 'code') {
      const codeText = decodeXmlEntities($(node).text()).replace(/`/g, "'").replace(/\s+/g, ' ').trim();
      if (codeText) parts.push(`\`${codeText}\``);
      return;
    }
    if (tag === 'a') {
      const hrefRaw = String($(node).attr('href') ?? '').trim();
      const label = sanitizeMdLabel(decodeXmlEntities($(node).text()));
      const resolved = resolveHttpLinkUrl(hrefRaw, pageUrl);
      if (resolved && label) {
        const lower = resolved.toLowerCase();
        const isUrlLabel = /^https?:\/\//i.test(label) && label.replace(/\/+$/, '') === resolved.replace(/\/+$/, '');
        if (!isUrlLabel && linkState.count < MAX_INLINE_LINKS && !linkState.seen.has(lower)) {
          linkState.seen.add(lower);
          linkState.count += 1;
          parts.push(`[${label}](${resolved})`);
          return;
        }
        if (!isUrlLabel && linkState.seen.has(lower)) {
          parts.push(label);
          return;
        }
        parts.push(label);
        return;
      }
      if (label) parts.push(label);
      return;
    }
    if (tag === 'strong' || tag === 'b') {
      const before = parts.length;
      for (const child of node.children ?? []) walk(child);
      const inner = parts.slice(before).join('').trim();
      parts.length = before;
      if (inner) parts.push(`**${inner}**`);
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };

  for (const child of $node.contents().toArray()) {
    walk(child);
  }

  return parts
    .join('')
    .replace(/[ \t\u00A0]+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}

function tableToMarkdown(
  $: cheerio.CheerioAPI,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $table: cheerio.Cheerio<any>,
  pageUrl: string,
  linkState: LinkExtractState,
): string | null {
  const rows: string[][] = [];
  $table.find('tr').each((_i, tr) => {
    if (rows.length >= MAX_TABLE_ROWS) return;
    const cells: string[] = [];
    $(tr)
      .children('th, td')
      .each((_j, cell) => {
        if (cells.length >= MAX_TABLE_COLS) return;
        const cellMd = inlineHtmlToMarkdown($, $(cell), pageUrl, linkState)
          .replace(/\|/g, '\\|')
          .replace(/\r?\n/g, ' ')
          .trim();
        cells.push(cellMd);
      });
    if (cells.length >= 2 && cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  });
  if (rows.length < 2) return null;
  const colCount = Math.min(
    MAX_TABLE_COLS,
    rows.reduce((max, r) => Math.max(max, r.length), 0),
  );
  if (colCount < 2) return null;

  const normalizeRow = (r: string[]) => {
    const padded = Array.from({ length: colCount }, (_x, i) => r[i] ?? '');
    return `| ${padded.join(' | ')} |`;
  };
  const header = rows[0]!;
  const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map(normalizeRow);
  return [normalizeRow(header), sep, ...body].join('\n');
}

function codeBlockToMarkdown(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $pre: cheerio.Cheerio<any>,
): string | null {
  const raw = decodeXmlEntities($pre.text())
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '');
  if (!raw || raw.trim().length < 6) return null;
  const capped = raw.length > MAX_CODE_BLOCK_CHARS ? `${raw.slice(0, MAX_CODE_BLOCK_CHARS)}\n...` : raw;
  const fence = capped.includes('```') ? '````' : '```';
  return `${fence}\n${capped}\n${fence}`;
}

function capAtWordBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const window = text.slice(0, maxChars);
  const paraIdx = window.lastIndexOf('\n\n');
  if (paraIdx >= Math.floor(maxChars * 0.45)) {
    const candidate = window.slice(0, paraIdx).trim();
    // Avoid cutting inside an open fenced code block
    const fenceCount = (candidate.match(/```/g) ?? []).length;
    if (fenceCount % 2 === 0) return candidate;
  }
  const lineIdx = window.lastIndexOf('\n');
  if (lineIdx >= Math.floor(maxChars * 0.5)) {
    const candidate = window.slice(0, lineIdx).trim();
    const fenceCount = (candidate.match(/```/g) ?? []).length;
    if (fenceCount % 2 === 0) return candidate;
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

const IMG_TAG_RE = /<img\b[^>]*>/gi;
const IFRAME_TAG_RE = /<iframe\b[^>]*>/gi;
const VIDEO_SOURCE_TAG_RE = /<(?:video|source)\b[^>]*>/gi;
const ANCHOR_TAG_RE = /<a\b[^>]*>/gi;
const NOISE_IMG_RE = /(?:avatar|icon|logo|emoji|sprite|1x1|pixel|badge|spinner|placeholder|gravatar)/i;
const MAX_EXTRACTED_IMAGES = 12;
const MAX_EXTRACTED_VIDEOS = 8;

function extractAllImages(
  containerHtml: string,
  coverImage: string | null,
  pageUrl: string,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined) => {
    if (!raw || out.length >= MAX_EXTRACTED_IMAGES) return;
    const first = raw.includes(',') && !raw.includes('http') ? raw : raw;
    const resolved = resolveHttpImageUrl(first, pageUrl);
    if (!resolved) return;
    if (NOISE_IMG_RE.test(resolved)) return;
    const key = resolved.split('#')[0]!.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(resolved);
  };

  if (coverImage) push(coverImage);

  IMG_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IMG_TAG_RE.exec(containerHtml)) !== null && out.length < MAX_EXTRACTED_IMAGES) {
    const attrs = parseAttrs(m[0]);
    const widthAttr = Number(attrs['width'] ?? 0);
    const heightAttr = Number(attrs['height'] ?? 0);
    if (
      (widthAttr > 0 && widthAttr < 120) ||
      (heightAttr > 0 && heightAttr < 80)
    ) {
      continue;
    }
    const srcsetFirst = (attrs['srcset'] ?? '').split(',')[0]?.trim().split(/\s+/)[0];
    const candidate = attrs['data-src'] || attrs['data-original'] || attrs['src'] || srcsetFirst;
    push(candidate);
  }
  return out;
}

function normalizeVideoLink(rawUrl: string, pageUrl: string, title?: string): ExtractedVideoLink | null {
  const trimmed = decodeXmlEntities(String(rawUrl ?? '')).trim();
  if (!trimmed || /^data:|^javascript:/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed, pageUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    let vid = '';
    if (host === 'youtu.be') {
      vid = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    } else {
      vid =
        parsed.searchParams.get('v') ??
        (/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{6,24})/i.exec(parsed.pathname)?.[1] ?? '');
    }
    if (vid && /^[A-Za-z0-9_-]{6,24}$/.test(vid)) {
      return {
        url: `https://www.youtube.com/watch?v=${vid}`,
        title: title?.trim() || undefined,
        platform: 'youtube',
      };
    }
    return null;
  }

  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = /\/(?:video\/)?(\d{5,15})/.exec(parsed.pathname);
    if (m?.[1]) {
      return {
        url: `https://vimeo.com/${m[1]}`,
        title: title?.trim() || undefined,
        platform: 'vimeo',
      };
    }
    return null;
  }

  if (/\.(?:mp4|webm|m3u8)(?:$|\?)/i.test(parsed.pathname)) {
    return {
      url: parsed.toString(),
      title: title?.trim() || undefined,
      platform: 'video',
    };
  }
  return null;
}

function extractAllVideoLinks(containerHtml: string, pageUrl: string): ExtractedVideoLink[] {
  const out: ExtractedVideoLink[] = [];
  const seen = new Set<string>();
  const push = (link: ExtractedVideoLink | null) => {
    if (!link || out.length >= MAX_EXTRACTED_VIDEOS) return;
    const key = link.url.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(link);
  };

  for (const re of [IFRAME_TAG_RE, VIDEO_SOURCE_TAG_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(containerHtml)) !== null && out.length < MAX_EXTRACTED_VIDEOS) {
      const attrs = parseAttrs(m[0]);
      push(normalizeVideoLink(attrs['src'] || attrs['data-src'] || '', pageUrl, attrs['title']));
    }
  }

  ANCHOR_TAG_RE.lastIndex = 0;
  let am: RegExpExecArray | null;
  while ((am = ANCHOR_TAG_RE.exec(containerHtml)) !== null && out.length < MAX_EXTRACTED_VIDEOS) {
    const attrs = parseAttrs(am[0]);
    if (attrs['href']) {
      push(normalizeVideoLink(attrs['href'], pageUrl, attrs['title']));
    }
  }
  return out;
}

function extractBlocksFromNode(
  $: cheerio.CheerioAPI,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  $node: cheerio.Cheerio<any>,
  pageUrl: string,
  maxChars: number,
  stripSidebarArticles: boolean,
): string {
  const clone = $node.clone();
  clone.find(NOISE_SUBTREE_SELECTOR).remove();
  if (stripSidebarArticles) {
    clone.find('article').each((_i, el) => {
      const cls = $(el).attr('class') ?? '';
      if (SIDEBAR_CARD_CLASS_RE.test(cls)) {
        $(el).remove();
      }
    });
  }

  const blocks: string[] = [];
  const seen = new Set<string>();
  const linkState: LinkExtractState = { count: 0, seen: new Set<string>() };

  clone.find('h2, h3, h4, p, blockquote, li, table, pre').each((_i, el) => {
    if (blocks.join('\n\n').length >= maxChars + 600) return;
    const tag = String(el.tagName ?? '').toLowerCase();
    const $el = $(el);

    // Avoid duplicating content nested inside already-serialized containers
    if (tag !== 'table' && $el.parents('table').length > 0) return;
    if (tag !== 'pre' && $el.parents('pre').length > 0) return;
    if (tag !== 'blockquote' && $el.parents('blockquote').length > 0) return;

    if (tag === 'table') {
      const mdTable = tableToMarkdown($, $el, pageUrl, linkState);
      if (mdTable) {
        const key = mdTable.toLowerCase().slice(0, 120);
        if (!seen.has(key)) {
          seen.add(key);
          blocks.push(mdTable);
        }
      }
      return;
    }

    if (tag === 'pre') {
      const mdCode = codeBlockToMarkdown($el);
      if (mdCode) {
        const key = mdCode.toLowerCase().slice(0, 120);
        if (!seen.has(key)) {
          seen.add(key);
          blocks.push(mdCode);
        }
      }
      return;
    }

    const plainText = stripInlineHtml($el.html() ?? '');
    if (!plainText) return;
    if (NOISE_LINE_RE.test(plainText)) return;

    // For <li>, skip pure hyperlink related-article bullets (non-link prose < 15 chars)
    if (tag === 'li') {
      const liClone = $el.clone();
      liClone.find('a').remove();
      const nonLinkLen = liClone.text().replace(/\s+/g, ' ').trim().length;
      if (nonLinkLen < 15) return;
    }

    const isHeading = tag === 'h2' || tag === 'h3' || tag === 'h4';
    if (!isHeading && tag !== 'blockquote' && plainText.length < MIN_PARAGRAPH_CHARS) {
      // Allow short lines that carry an explicit outbound link (e.g. "GitHub: repo")
      const hasLink = $el.find('a[href]').length > 0;
      if (!(hasLink && plainText.length >= 12)) return;
    }

    const mdText = inlineHtmlToMarkdown($, $el, pageUrl, linkState) || plainText;
    const normKey = plainText.toLowerCase().slice(0, 120);
    if (seen.has(normKey)) return;
    seen.add(normKey);

    if (tag === 'h2') blocks.push(`## ${mdText}`);
    else if (tag === 'h3') blocks.push(`### ${mdText}`);
    else if (tag === 'h4') blocks.push(`#### ${mdText}`);
    else if (tag === 'blockquote') blocks.push(`> ${mdText}`);
    else if (tag === 'li') blocks.push(`- ${mdText}`);
    else blocks.push(mdText);
  });

  let text = blocks.join('\n\n');
  if (text.length < 120) {
    // Fallback for pages that put copy in <div> elements without semantic <p> tags
    const fallback = stripInlineHtml(clone.html() ?? '');
    if (fallback.length > text.length) {
      text = fallback;
    }
  }
  return text;
}

export function extractArticleFromHtml(
  html: string,
  pageUrl: string,
  maxChars = DEFAULT_MAX_TEXT_CHARS,
): ExtractedArticleData {
  const rawHtml = String(html ?? '');
  const imageUrl = extractCoverImage(rawHtml, pageUrl);

  const $ = cheerio.load(rawHtml.replace(COMMENT_RE, ' '));
  const candidates: Array<{ rawHtml: string; text: string; priority: number }> = [];

  const isInsideNoise = (el: Parameters<typeof $>[0]) =>
    $(el).parents('aside, nav, footer, header, .sidebar, [role="complementary"]').length > 0;

  // Priority 3: explicit article body containers (.post-content, .entry-content, [itemprop="articleBody"], ...)
  $(EXPLICIT_BODY_SELECTORS.join(', ')).each((_i, el) => {
    if (isInsideNoise(el)) return;
    const $el = $(el);
    const text = extractBlocksFromNode($, $el, pageUrl, maxChars, false);
    if (text) {
      candidates.push({ rawHtml: $el.html() ?? '', text, priority: 3 });
    }
  });

  // Priority 2: semantic <article> containers excluding sidebar/promo cards
  $('article').each((_i, el) => {
    if (isInsideNoise(el)) return;
    const cls = $(el).attr('class') ?? '';
    if (SIDEBAR_CARD_CLASS_RE.test(cls)) return;
    const $el = $(el);
    const text = extractBlocksFromNode($, $el, pageUrl, maxChars, false);
    if (text) {
      candidates.push({ rawHtml: $el.html() ?? '', text, priority: 2 });
    }
  });

  // Priority 1: <main> / [role="main"]
  $('main, [role="main"]').each((_i, el) => {
    if (isInsideNoise(el)) return;
    const $el = $(el);
    const text = extractBlocksFromNode($, $el, pageUrl, maxChars, true);
    if (text) {
      candidates.push({ rawHtml: $el.html() ?? '', text, priority: 1 });
    }
  });

  // Priority 0: <body> fallback
  const bodyEl = $('body');
  if (bodyEl.length > 0) {
    const $body = bodyEl.first();
    candidates.push({
      rawHtml: $body.html() ?? rawHtml,
      text: extractBlocksFromNode($, $body, pageUrl, maxChars, true),
      priority: 0,
    });
  } else {
    const rootClone = cheerio.load(rawHtml.replace(COMMENT_RE, ' '));
    rootClone(NOISE_SUBTREE_SELECTOR).remove();
    candidates.push({
      rawHtml,
      text: stripInlineHtml(rootClone.html() ?? rawHtml),
      priority: 0,
    });
  }

  const maxTextLen = candidates.reduce((acc, c) => Math.max(acc, c.text.length), 0);
  const viable = candidates.filter(
    (c) => c.text.length >= 250 && c.text.length >= Math.floor(maxTextLen * 0.55),
  );
  const pool = viable.length > 0 ? viable : candidates;
  pool.sort((a, b) => {
    if (viable.length > 0 && b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return b.text.length - a.text.length;
  });

  const winner = pool[0] ?? { rawHtml, text: '', priority: 0 };
  const imageUrls = extractAllImages(winner.rawHtml, imageUrl, pageUrl);
  const videoLinks = extractAllVideoLinks(winner.rawHtml, pageUrl);
  const capped = capAtWordBoundary(winner.text.trim(), maxChars);

  return {
    url: pageUrl,
    imageUrl,
    imageUrls,
    videoLinks,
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
