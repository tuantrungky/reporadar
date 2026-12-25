import type {
  NewsMediaType,
  NewsSourceRecord,
  NormalizedNewsItem,
} from '../types.js';

type FeedSource = Pick<NewsSourceRecord, 'id' | 'kind' | 'region' | 'url'>;

interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
  rawInner: string;
  selfClosing: boolean;
}

const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  'fbclid',
  'gclid',
  'ref',
  'mc_cid',
  'mc_eid',
  'igshid',
  'si',
]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  // Core XML
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  // Common typography & punctuation
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  iexcl: '¡',
  cent: '¢',
  pound: '£',
  curren: '¤',
  yen: '¥',
  brvbar: '¦',
  sect: '§',
  uml: '¨',
  copy: '©',
  ordf: 'ª',
  laquo: '«',
  not: '¬',
  reg: '®',
  macr: '¯',
  deg: '°',
  plusmn: '±',
  sup2: '²',
  sup3: '³',
  acute: '´',
  micro: 'µ',
  para: '¶',
  middot: '·',
  cedil: '¸',
  sup1: '¹',
  ordm: 'º',
  raquo: '»',
  frac14: '¼',
  frac12: '½',
  frac34: '¾',
  iquest: '¿',
  times: '×',
  divide: '÷',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  dagger: '†',
  Dagger: '‡',
  bull: '•',
  hellip: '…',
  permil: '‰',
  prime: '′',
  Prime: '″',
  lsaquo: '‹',
  rsaquo: '›',
  euro: '€',
  trade: '™',
  larr: '←',
  uarr: '↑',
  rarr: '→',
  darr: '↓',
  harr: '↔',
  // Full Latin-1 accented letters (covers Vietnamese HTML named entities like &aacute;, &ecirc;, &otilde;, ...)
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ',
  Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í',
  Icirc: 'Î', Iuml: 'Ï', ETH: 'Ð', Ntilde: 'Ñ', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô',
  Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø', Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü',
  Yacute: 'Ý', THORN: 'Þ', szlig: 'ß',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í',
  icirc: 'î', iuml: 'ï', eth: 'ð', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô',
  otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü',
  yacute: 'ý', thorn: 'þ', yuml: 'ÿ',
  OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ',
  // Vietnamese Latin Extended-A/B named entities occasionally emitted by editors
  Abreve: 'Ă', abreve: 'ă',
  Dstrok: 'Đ', dstrok: 'đ',
  Ohorn: 'Ơ', ohorn: 'ơ',
  Uhorn: 'Ư', uhorn: 'ư',
};

const SUMMARY_TAGS: readonly string[] = [
  'content:encoded',
  'content',
  'description',
  'summary',
  'media:description',
];

const DATE_TAGS: readonly string[] = [
  'pubdate',
  'published',
  'updated',
  'dc:date',
  'date',
];

const DEFAULT_SUMMARY_LIMIT = 4500;

/**
 * Strips tracking params, hash fragments and trailing slashes so that the
 * same story arriving through several feeds collapses to one key.
 * Falls back to the trimmed input when the URL cannot be parsed.
 */
export function canonicalizeNewsUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return trimmed;
  }

  const kept = new URLSearchParams();
  parsed.searchParams.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_')) return;
    if (TRACKING_PARAMS.has(lower)) return;
    kept.append(key, value);
  });

  const sortedEntries = [...kept.entries()].sort((a, b) =>
    a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1,
  );
  const search = new URLSearchParams(sortedEntries).toString();

  let pathname = parsed.pathname || '/';
  if (pathname.length > 1) {
    pathname = pathname.replace(/\/+$/, '') || '/';
  }

  return `${parsed.protocol}//${parsed.host}${pathname}${search ? `?${search}` : ''}`;
}

function decodeNumericEntity(token: string): string {
  const isHex = /^#[xX][0-9a-fA-F]+$/.test(token);
  const digits = isHex ? token.slice(2) : token.slice(1);
  const code = isHex ? Number.parseInt(digits, 16) : Number.parseInt(digits, 10);
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return `&${token};`;
  try {
    return String.fromCodePoint(code);
  } catch {
    return `&${token};`;
  }
}

/** Decodes XML/HTML entities (including Vietnamese named entities & double-encoded feeds) and unwraps CDATA sections. */
export function decodeXmlEntities(input: string): string {
  if (!input) return '';
  let out = input.replace(/<!\[CDATA\[((?:[\s\S]*?))\]\]>/g, (_m, inner: string) => inner);
  const entityRe = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g;
  // Run up to 2 passes to recover double-encoded feeds like "&amp;aacute;" or "&amp;#225;"
  for (let pass = 0; pass < 2; pass += 1) {
    if (!out.includes('&')) break;
    const next = out.replace(entityRe, (match, token: string) => {
      if (token.startsWith('#')) return decodeNumericEntity(token);
      const exact = NAMED_ENTITIES[token];
      if (exact !== undefined) return exact;
      const lower = NAMED_ENTITIES[token.toLowerCase()];
      return lower !== undefined ? lower : match;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Removes markup, collapses whitespace and truncates on a word boundary. */
export function stripHtmlTags(input: string, maxLength: number = DEFAULT_SUMMARY_LIMIT): string {
  if (!input) return '';
  const decoded = decodeXmlEntities(input);
  const withoutBlocks = decoded.replace(/<(script|style|noscript)[\s\S]*?<\/\1\s*>/gi, ' ');
  const spaced = withoutBlocks.replace(/<[^>]*>/g, ' ');
  const collapsed = spaced.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;

  const head = collapsed.slice(0, maxLength);
  const lastSpace = head.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLength * 0.6) ? head.slice(0, lastSpace) : head;
  return `${cut.replace(/[\s.,;:!?)\]-]+$/, '')}…`;
}

/** Strips HTML markup while preserving readable paragraph breaks (\n\n). */
export function stripHtmlToParagraphs(input: string, maxLength: number = DEFAULT_SUMMARY_LIMIT): string {
  if (!input) return '';
  const decoded = decodeXmlEntities(input);
  const withoutBlocks = decoded.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1\s*>/gi, ' ');
  const withBreaks = withoutBlocks
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6]|\/blockquote)\b[^>]*>/gi, '\n\n')
    .replace(/<\s*li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, ' ');
  const normalized = withBreaks
    .split('\n')
    .map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (normalized.length <= maxLength) return normalized;

  const head = normalized.slice(0, maxLength);
  const paraBreak = head.lastIndexOf('\n\n');
  if (paraBreak > Math.floor(maxLength * 0.5)) {
    return head.slice(0, paraBreak).trim();
  }
  const lastSpace = head.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLength * 0.6) ? head.slice(0, lastSpace) : head;
  return `${cut.replace(/[\s.,;:!?)\]-]+$/, '')}…`;
}

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i += 1) {
    const ch = xml[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return -1;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const value = match[3] ?? match[4] ?? match[5] ?? '';
    attrs[match[1].toLowerCase()] = decodeXmlEntities(value);
  }
  return attrs;
}

function parseTagStart(body: string): { name: string; attrs: Record<string, string> } {
  const nameMatch = /^([A-Za-z_][\w.:-]*)/.exec(body);
  if (!nameMatch) return { name: '', attrs: {} };
  return { name: nameMatch[1], attrs: parseAttributes(body.slice(nameMatch[0].length)) };
}

function createElement(name: string, attrs: Record<string, string>, selfClosing: boolean): XmlElement {
  return { name, attrs, children: [], text: '', rawInner: '', selfClosing };
}

function parseXmlTree(xml: string): XmlElement {
  const root = createElement('#root', {}, false);
  const stack: XmlElement[] = [root];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    const current = stack[stack.length - 1] as XmlElement;

    if (lt === -1) {
      const tail = xml.slice(i);
      current.text += tail;
      current.rawInner += tail;
      break;
    }

    if (lt > i) {
      const text = xml.slice(i, lt);
      current.text += text;
      current.rawInner += text;
    }

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      const stop = end === -1 ? len : end + 3;
      current.rawInner += xml.slice(lt, stop);
      i = stop;
      continue;
    }

    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const stop = end === -1 ? len : end + 3;
      const raw = xml.slice(lt, stop);
      current.text += raw;
      current.rawInner += raw;
      i = stop;
      continue;
    }

    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      const stop = end === -1 ? len : end + 2;
      current.rawInner += xml.slice(lt, stop);
      i = stop;
      continue;
    }

    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      const stop = end === -1 ? len : end + 1;
      current.rawInner += xml.slice(lt, stop);
      i = stop;
      continue;
    }

    if (xml.startsWith('</', lt)) {
      const end = findTagEnd(xml, lt + 2);
      if (end === -1) break;
      const name = xml.slice(lt + 2, end).trim().toLowerCase();
      for (let s = stack.length - 1; s > 0; s -= 1) {
        if ((stack[s] as XmlElement).name.toLowerCase() === name) {
          stack.length = s;
          break;
        }
      }
      current.rawInner += xml.slice(lt, end + 1);
      i = end + 1;
      continue;
    }

    const end = findTagEnd(xml, lt + 1);
    if (end === -1) break;
    const inner = xml.slice(lt + 1, end);
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const { name, attrs } = parseTagStart(body);
    if (name) {
      const el = createElement(name, attrs, selfClosing);
      current.children.push(el);
      current.rawInner += xml.slice(lt, end + 1);
      if (!selfClosing) stack.push(el);
    } else {
      current.rawInner += xml.slice(lt, end + 1);
    }
    i = end + 1;
  }

  return root;
}

function findDescendants(el: XmlElement, name: string): XmlElement[] {
  const target = name.toLowerCase();
  const out: XmlElement[] = [];
  const walk = (node: XmlElement): void => {
    for (const child of node.children) {
      if (child.name.toLowerCase() === target) out.push(child);
      walk(child);
    }
  };
  walk(el);
  return out;
}

function findDirectChild(el: XmlElement, name: string): XmlElement | null {
  const target = name.toLowerCase();
  for (const child of el.children) {
    if (child.name.toLowerCase() === target) return child;
  }
  return null;
}

function collectItems(root: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (node: XmlElement): void => {
    for (const child of node.children) {
      const name = child.name.toLowerCase();
      if (name === 'item' || name === 'entry') {
        out.push(child);
        continue;
      }
      walk(child);
    }
  };
  walk(root);
  return out;
}

function elementText(el: XmlElement): string {
  let out = el.text;
  for (const child of el.children) out += elementText(child);
  return out;
}

function isHttpUrl(value: string | null | undefined): boolean {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function cleanText(value: string): string {
  return decodeXmlEntities(value).replace(/\s+/g, ' ').trim();
}

function toIsoDate(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function extractTitle(item: XmlElement): string {
  const el = findDirectChild(item, 'title') ?? findDescendants(item, 'title')[0];
  if (!el) return '';
  return cleanText(stripHtmlTags(elementText(el), 500));
}

function extractLink(item: XmlElement): string {
  let fallback = '';
  for (const link of findDescendants(item, 'link')) {
    const href = (link.attrs.href ?? '').trim();
    const rel = (link.attrs.rel ?? '').trim().toLowerCase();
    if (href) {
      if (rel === 'self' || rel === 'enclosure' || rel.startsWith('http://schemas')) continue;
      if (rel === '' || rel === 'alternate') return href;
      if (!fallback) fallback = href;
      continue;
    }
    const text = cleanText(elementText(link));
    if (text && !fallback) fallback = text;
  }
  return fallback;
}

function extractExternalId(item: XmlElement): string | null {
  for (const tag of ['guid', 'id', 'dc:identifier']) {
    const el = findDirectChild(item, tag) ?? findDescendants(item, tag)[0];
    if (!el) continue;
    const value = cleanText(elementText(el));
    if (value) return value;
  }
  return null;
}

function extractAuthor(item: XmlElement): string | null {
  for (const tag of ['dc:creator', 'author', 'itunes:author', 'media:credit']) {
    const el = findDirectChild(item, tag) ?? findDescendants(item, tag)[0];
    if (!el) continue;
    if (tag === 'author') {
      const nameEl = findDirectChild(el, 'name');
      if (nameEl) {
        const nameText = cleanText(stripHtmlTags(elementText(nameEl), 120));
        if (nameText) return nameText;
      }
    }
    let raw = cleanText(stripHtmlTags(elementText(el), 120));
    // Skip email-only RSS <author> values like "noreply@example.com" when cleaner names aren't present.
    if (!raw) continue;
    const parenMatch = /\(([^)]+)\)/.exec(raw);
    if (parenMatch?.[1] && raw.includes('@')) {
      raw = cleanText(parenMatch[1]);
    } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      continue;
    }
    if (raw) return raw.slice(0, 120);
  }
  return null;
}

function extractPublishedAt(item: XmlElement): string | null {
  for (const tag of DATE_TAGS) {
    const el = findDirectChild(item, tag) ?? findDescendants(item, tag)[0];
    if (!el) continue;
    const iso = toIsoDate(cleanText(elementText(el)));
    if (iso) return iso;
  }
  return null;
}

function normalizeImageCandidate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /^data:/i.test(trimmed)) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return isHttpUrl(candidate) ? candidate : null;
}

function findSummaryElement(item: XmlElement): XmlElement | null {
  let best: XmlElement | null = null;
  let bestLen = 0;
  for (const tag of SUMMARY_TAGS) {
    const el = findDirectChild(item, tag) ?? findDescendants(item, tag)[0];
    if (!el) continue;
    const textLen = cleanText(stripHtmlTags(elementText(el), DEFAULT_SUMMARY_LIMIT)).length;
    if (textLen === 0) continue;
    if (!best || (tag === 'content:encoded' && textLen > 0) || textLen > bestLen + 120) {
      best = el;
      bestLen = textLen;
      if (tag === 'content:encoded' && textLen >= 200) return el;
    }
  }
  return best;
}

function extractThumbnail(item: XmlElement, summaryEl: XmlElement | null): string | null {
  const thumb = findDescendants(item, 'media:thumbnail')[0];
  const thumbUrl = normalizeImageCandidate(thumb?.attrs.url);
  if (thumbUrl) return thumbUrl;

  for (const content of findDescendants(item, 'media:content')) {
    const medium = (content.attrs.medium ?? '').trim().toLowerCase();
    const type = (content.attrs.type ?? '').trim().toLowerCase();
    if (medium === 'image' || (!medium && type.startsWith('image/'))) {
      const u = normalizeImageCandidate(content.attrs.url);
      if (u) return u;
    }
  }

  for (const enclosure of findDescendants(item, 'enclosure')) {
    const type = (enclosure.attrs.type ?? '').trim().toLowerCase();
    if (type.startsWith('image/')) {
      const u = normalizeImageCandidate(enclosure.attrs.url);
      if (u) return u;
    }
  }

  for (const img of findDescendants(item, 'img')) {
    const u =
      normalizeImageCandidate(img.attrs['data-src']) ??
      normalizeImageCandidate(img.attrs['data-original']) ??
      normalizeImageCandidate(img.attrs['data-lazy-src']) ??
      normalizeImageCandidate(img.attrs.src);
    if (u) return u;
  }

  const htmlCandidates: string[] = [];
  if (summaryEl) htmlCandidates.push(summaryEl.rawInner);
  for (const tag of SUMMARY_TAGS) {
    const el = findDirectChild(item, tag) ?? findDescendants(item, tag)[0];
    if (el && el !== summaryEl) htmlCandidates.push(el.rawInner);
  }
  const imgAttrRe = /<img[^>]+(?:data-src|data-original|data-lazy-src|src)\s*=\s*["']([^"']+)["']/gi;
  for (const rawHtml of htmlCandidates) {
    const decoded = decodeXmlEntities(rawHtml);
    imgAttrRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = imgAttrRe.exec(decoded)) !== null) {
      const u = normalizeImageCandidate(match[1]);
      if (u) return u;
    }
  }

  // Reddit Atom feeds often link directly to i.redd.it / preview.redd.it / .jpg/.png/.webp inside <a href>
  const directImgLinkRe = /href\s*=\s*["'](https?:\/\/(?:i\.redd\.it|preview\.redd\.it|i\.imgur\.com)\/[^"']+|https?:\/\/[^"']+\.(?:jpe?g|png|webp|gif)(?:\?[^"']*)?)["']/gi;
  for (const rawHtml of htmlCandidates) {
    const decoded = decodeXmlEntities(rawHtml);
    directImgLinkRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = directImgLinkRe.exec(decoded)) !== null) {
      const u = normalizeImageCandidate(match[1]);
      if (u) return u;
    }
  }

  return null;
}

function extractYouTubeVideoId(link: string, item: XmlElement): string | null {
  const yt = findDescendants(item, 'yt:videoid')[0];
  const declared = yt ? cleanText(elementText(yt)) : '';
  if (/^[A-Za-z0-9_-]{6,20}$/.test(declared)) return declared;

  if (!isHttpUrl(link)) return null;
  try {
    const url = new URL(link.trim());
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0] ?? '';
      if (/^[A-Za-z0-9_-]{6,20}$/.test(id)) return id;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return v;
      const pathMatch = /\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{6,20})/.exec(url.pathname);
      if (pathMatch && pathMatch[1]) return pathMatch[1];
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Parses RSS 2.0 and Atom feeds into normalized items.
 * Metadata only: no transcripts, no page fetches, no extra requests.
 */
export function parseFeedXml(xml: string, source: FeedSource): NormalizedNewsItem[] {
  const items: NormalizedNewsItem[] = [];
  if (!xml || !xml.trim()) return items;

  const root = parseXmlTree(xml);
  const nodes = collectItems(root);
  const seen = new Set<string>();

  for (const node of nodes) {
    const title = extractTitle(node);
    if (!title) continue;

    const externalId = extractExternalId(node);
    let url = extractLink(node);
    if (!isHttpUrl(url) && isHttpUrl(externalId)) url = (externalId as string).trim();
    if (!isHttpUrl(url)) continue;

    const canonicalUrl = canonicalizeNewsUrl(url);
    if (!isHttpUrl(canonicalUrl) || seen.has(canonicalUrl)) continue;
    seen.add(canonicalUrl);

    const summaryEl = findSummaryElement(node);
    const summaryRaw = summaryEl ? stripHtmlToParagraphs(elementText(summaryEl)) : '';
    const author = extractAuthor(node);

    let mediaType: NewsMediaType = 'article';
    let thumbnailUrl: string | null = null;
    let embedUrl: string | null = null;

    if (source.kind === 'youtube') {
      mediaType = 'video';
      const videoId = extractYouTubeVideoId(url, node);
      if (videoId) {
        thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}`;
      } else {
        thumbnailUrl = extractThumbnail(node, summaryEl);
      }
    } else {
      thumbnailUrl = extractThumbnail(node, summaryEl);
    }

    const cleanedSummaryRaw =
      source.kind === 'reddit'
        ? summaryRaw
            .replace(/submitted\s+by\s+\/?u\/[A-Za-z0-9_-]+/gi, '')
            .replace(/\[\s*link\s*\]/gi, '')
            .replace(/\[\s*comments\s*\]/gi, '')
            .trim()
        : summaryRaw;

    items.push({
      source_id: source.id,
      external_id: externalId,
      url: url.trim(),
      canonical_url: canonicalUrl,
      title,
      summary_raw: cleanedSummaryRaw,
      author,
      media_type: mediaType,
      thumbnail_url: thumbnailUrl,
      embed_url: embedUrl,
      engagement_score: 0,
      region: source.region,
      published_at: extractPublishedAt(node),
    });
  }

  return items;
}
