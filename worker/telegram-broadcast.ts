import type { PublicDigestRepoCard, PublicDigestSnapshot } from './publish/schema.js';

const TELEGRAM_MESSAGE_LIMIT = 4096;
const MAX_BULLETS = 5;
const MIN_BULLETS = 3;
const BENEFIT_MAX_CHARS = 120;
const DEFAULT_TIMEOUT_MS = 8000;
const ERROR_MAX_CHARS = 300;

export interface TelegramSendResult {
  ok: boolean;
  messageId?: number;
  error?: string;
  latencyMs: number;
}

type SourceKind = 'watchlist' | 'top10' | 'featured';

interface Candidate {
  card: PublicDigestRepoCard;
  source: SourceKind;
  score: number;
}

export function escapeTelegramHtml(text: string): string {
  const raw = typeof text === 'string' ? text : String(text ?? '');
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeTelegramAttr(text: string): string {
  return escapeTelegramHtml(text).replace(/"/g, '&quot;');
}

export function derivePublicBaseUrl(vercelPublishUrl?: string | null): string | null {
  const raw = typeof vercelPublishUrl === 'string' ? vercelPublishUrl.trim() : '';
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const origin = url.origin.replace(/\/+$/, '');
    return origin.length > 0 ? origin : null;
  } catch {
    return null;
  }
}

function normalizePublicBaseUrl(publicBaseUrl?: string | null): string | null {
  const raw = typeof publicBaseUrl === 'string' ? publicBaseUrl.trim() : '';
  if (!raw) return null;
  const derived = derivePublicBaseUrl(raw);
  if (derived) return derived;
  const stripped = raw.replace(/\/+$/, '');
  return stripped.length > 0 ? stripped : null;
}

function collectOpenTags(fragment: string): string[] {
  const stack: string[] = [];
  const pattern = /<\/?([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(fragment)) !== null) {
    const tag = (match[1] ?? '').toLowerCase();
    if (!tag) continue;
    if (match[0].startsWith('</')) {
      const idx = stack.lastIndexOf(tag);
      if (idx >= 0) stack.length = idx;
    } else {
      stack.push(tag);
    }
  }
  return stack;
}

function safeTruncateTelegramHtml(text: string, max: number): string {
  if (max <= 0) return '';
  const raw = typeof text === 'string' ? text : String(text ?? '');
  if (raw.length <= max) return raw;
  let cut = raw.slice(0, max);
  const lastOpen = cut.lastIndexOf('<');
  const lastClose = cut.lastIndexOf('>');
  if (lastOpen > lastClose) cut = cut.slice(0, lastOpen);
  const closers = collectOpenTags(cut)
    .reverse()
    .map((tag) => `</${tag}>`)
    .join('');
  let result = `${cut}${closers}`;
  if (result.length > max) {
    const room = max - closers.length;
    if (room <= 0) return closers.slice(0, max);
    cut = raw.slice(0, room);
    const openIdx = cut.lastIndexOf('<');
    const closeIdx = cut.lastIndexOf('>');
    if (openIdx > closeIdx) cut = cut.slice(0, openIdx);
    result = `${cut}${closers}`;
  }
  return result.length > max ? result.slice(0, max) : result;
}

function shortenBenefit(text: string, max: number = BENEFIT_MAX_CHARS): string {
  const collapsed = (typeof text === 'string' ? text : String(text ?? ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return '';
  if (collapsed.length <= max) return collapsed;
  const cut = collapsed.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > Math.floor(max * 0.6) ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,.;:!?)\]}-]+$/, '')}…`;
}

function pickBenefitSource(card: PublicDigestRepoCard): string {
  const editorial = card.article?.editorial_v2?.tom_tat;
  if (typeof editorial === 'string' && editorial.trim()) return editorial;
  if (typeof card.tldr === 'string' && card.tldr.trim()) return card.tldr;
  if (typeof card.description === 'string' && card.description.trim()) return card.description;
  return '';
}

function pickTitle(card: PublicDigestRepoCard): string {
  const editorial = card.article?.editorial_v2?.tieu_de;
  if (typeof editorial === 'string' && editorial.trim()) return editorial.trim();
  return (card.full_name ?? '').trim();
}

function scoreCandidate(card: PublicDigestRepoCard, source: SourceKind): number {
  let score = 0;
  if (card.novelty === 'new' || card.novelty === 'new_release') score += 1000;
  else if (card.novelty === 'trending_streak') score += 400;
  if (card.has_analysis && typeof card.fit_score === 'number' && Number.isFinite(card.fit_score)) {
    score += Math.max(0, Math.min(100, card.fit_score));
  }
  if (typeof card.rank === 'number' && card.rank >= 1 && card.rank <= 10) {
    score += 200 - card.rank;
  }
  if (source === 'watchlist') score += 60;
  else if (source === 'top10') score += 40;
  else score += 20;
  if (typeof card.stars_1d === 'number' && Number.isFinite(card.stars_1d) && card.stars_1d > 0) {
    score += Math.min(50, card.stars_1d);
  }
  if (typeof card.streak_days === 'number' && Number.isFinite(card.streak_days) && card.streak_days > 0) {
    score += Math.min(30, card.streak_days);
  }
  return score;
}

function collectCandidates(snapshot: PublicDigestSnapshot): Candidate[] {
  const groups: Array<{ kind: SourceKind; items: PublicDigestRepoCard[] }> = [
    { kind: 'watchlist', items: Array.isArray(snapshot.watchlist_items) ? snapshot.watchlist_items : [] },
    { kind: 'top10', items: Array.isArray(snapshot.top10_goodailist) ? snapshot.top10_goodailist : [] },
    { kind: 'featured', items: Array.isArray(snapshot.featured_analyzed) ? snapshot.featured_analyzed : [] },
  ];
  const byKey = new Map<string, Candidate>();
  for (const group of groups) {
    for (const card of group.items) {
      if (!card || typeof card.full_name !== 'string' || !card.full_name.trim()) continue;
      const key = card.full_name.trim().toLowerCase();
      const candidate: Candidate = { card, source: group.kind, score: scoreCandidate(card, group.kind) };
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, candidate);
        continue;
      }
      const existingHasArticle = Boolean(existing.card.article);
      const candidateHasArticle = Boolean(card.article);
      if (candidateHasArticle && !existingHasArticle) {
        byKey.set(key, candidate);
      } else if (candidateHasArticle === existingHasArticle && candidate.score > existing.score) {
        byKey.set(key, candidate);
      }
    }
  }
  return Array.from(byKey.values());
}

function selectCards(candidates: Candidate[]): PublicDigestRepoCard[] {
  if (candidates.length === 0) return [];
  const sorted = candidates
    .slice()
    .sort((a, b) => b.score - a.score || (a.card.rank ?? 999) - (b.card.rank ?? 999));
  const pool = sorted.length;
  const target = pool >= MIN_BULLETS ? Math.min(MAX_BULLETS, pool) : pool;
  return sorted.slice(0, Math.max(0, target)).map((c) => c.card);
}

function buildArticleHref(
  card: PublicDigestRepoCard,
  editionDate: string,
  base: string | null,
): string {
  if (base) {
    return `${base}/r/${encodeURIComponent(card.owner)}/${encodeURIComponent(card.name)}?date=${encodeURIComponent(editionDate)}`;
  }
  return card.github_url;
}

function formatStoryBullet(
  card: PublicDigestRepoCard,
  editionDate: string,
  base: string | null,
): string {
  const title = escapeTelegramHtml(pickTitle(card));
  const fitPart =
    card.has_analysis && typeof card.fit_score === 'number' && Number.isFinite(card.fit_score)
      ? ` · Fit ${Math.round(card.fit_score)}/100`
      : '';
  const benefitRaw = shortenBenefit(pickBenefitSource(card), BENEFIT_MAX_CHARS);
  const benefit = benefitRaw ? `\n  ${escapeTelegramHtml(benefitRaw)}` : '';
  const href = escapeTelegramAttr(buildArticleHref(card, editionDate, base));
  return `• <b>${title}</b>${fitPart}${benefit} — <a href="${href}">Đọc bài</a>`;
}

export function formatMorningTelegramHtml(
  snapshot: PublicDigestSnapshot,
  publicBaseUrl?: string | null,
): string {
  const base = normalizePublicBaseUrl(publicBaseUrl);
  const header = `<b>Sáng nay 5 phút · ${escapeTelegramHtml(snapshot.edition_date)}</b>`;
  const footer = base
    ? `<a href="${escapeTelegramAttr(base)}">Xem toàn bộ số báo</a> · Bản tổng hợp AI · Đọc trọn 5 phút mỗi sáng`
    : 'Bản tổng hợp AI · Đọc trọn 5 phút mỗi sáng';

  const selected = selectCards(collectCandidates(snapshot));
  if (selected.length === 0) {
    const emptyMsg = `${header}\n\nHôm nay chưa có mục nổi bật mới.\n\n${footer}`;
    return safeTruncateTelegramHtml(emptyMsg, TELEGRAM_MESSAGE_LIMIT);
  }

  const bullets = selected.map((c) => formatStoryBullet(c, snapshot.edition_date, base));

  // Ensure total length stays strictly under Telegram 4096 char limit
  for (let count = bullets.length; count >= 1; count -= 1) {
    const candidate = `${header}\n\n${bullets.slice(0, count).join('\n\n')}\n\n${footer}`;
    if (candidate.length <= TELEGRAM_MESSAGE_LIMIT) {
      return candidate;
    }
  }

  return safeTruncateTelegramHtml(`${header}\n\n${bullets[0]}\n\n${footer}`, TELEGRAM_MESSAGE_LIMIT);
}

export interface NewsTelegramBullet {
  id: string;
  region: 'intl' | 'vn';
  headline_vi: string;
  summary_vi: string;
  url?: string | null;
  source_name?: string | null;
  importance_score?: number;
}

export function formatNewsTelegramHtml(params: {
  editionDate: string;
  region: 'intl' | 'vn';
  items: NewsTelegramBullet[];
  publicBaseUrl?: string | null;
}): string {
  const base = normalizePublicBaseUrl(params.publicBaseUrl);
  const regionTitle = params.region === 'vn' ? 'Tin Việt Nam' : 'Tin Quốc Tế';
  const viewQuery = params.region === 'vn' ? 'vn' : 'news';
  const header = `<b>${regionTitle} · ${escapeTelegramHtml(params.editionDate)} (${Math.min(5, params.items.length)} tin mới)</b>`;
  const footer = base
    ? `<a href="${escapeTelegramAttr(`${base}/?view=${viewQuery}`)}">Xem toàn bộ ${regionTitle}</a> · T-Radar`
    : 'Radar Công Nghệ (T-Radar) · Tin mới không trùng lặp';

  const bullets = params.items.slice(0, 5).map((item) => {
    const title = escapeTelegramHtml((item.headline_vi || item.id).trim());
    const summaryRaw = shortenBenefit(item.summary_vi || '', 130);
    const summary = summaryRaw ? `\n  ${escapeTelegramHtml(summaryRaw)}` : '';
    const sourceMeta = item.source_name ? ` · ${escapeTelegramHtml(item.source_name)}` : '';
    const href = base
      ? `${base}/tin/${encodeURIComponent(item.id)}`
      : (item.url || '').trim();
    const link = href ? ` — <a href="${escapeTelegramAttr(href)}">Đọc</a>` : '';
    return `• <b>${title}</b>${sourceMeta}${summary}${link}`;
  });

  if (bullets.length === 0) {
    return safeTruncateTelegramHtml(`${header}\n\nKhông có tin mới chưa gửi.\n\n${footer}`, TELEGRAM_MESSAGE_LIMIT);
  }

  for (let count = bullets.length; count >= 1; count -= 1) {
    const candidate = `${header}\n\n${bullets.slice(0, count).join('\n\n')}\n\n${footer}`;
    if (candidate.length <= TELEGRAM_MESSAGE_LIMIT) {
      return candidate;
    }
  }

  return safeTruncateTelegramHtml(`${header}\n\n${bullets[0]}\n\n${footer}`, TELEGRAM_MESSAGE_LIMIT);
}

export function formatTestTelegramHtml(publicBaseUrl?: string | null): string {
  const base = normalizePublicBaseUrl(publicBaseUrl);
  const siteLine = base
    ? `\nTrang đọc công khai: <a href="${escapeTelegramAttr(base)}">${escapeTelegramHtml(base)}</a>`
    : '';
  return [
    '<b>Radar Công Nghệ (T-Radar) · Kiểm tra kênh Telegram</b>',
    'Kết nối Bot API thành công. Bản tin "Sáng nay 5 phút" sẽ tự động gửi vào buổi sáng sau khi xuất bản Vercel.',
    siteLine ? siteLine.trim() : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function scrubBotToken(text: string, botToken: string): string {
  let out = typeof text === 'string' ? text : String(text ?? '');
  out = out.replace(/https?:\/\/api\.telegram\.org\/bot[^\s/]+(?:\/[^\s]*)?/gi, '[telegram-api]');
  out = out.replace(/\bbot[0-9]{6,}:[A-Za-z0-9_-]{10,}\b/g, 'bot[REDACTED]');
  if (botToken && botToken.trim().length > 0) {
    out = out.split(botToken.trim()).join('[REDACTED]');
  }
  if (out.length > ERROR_MAX_CHARS) {
    return `${out.slice(0, ERROR_MAX_CHARS)}…`;
  }
  return out;
}

export async function sendTelegramBroadcast(params: {
  botToken: string;
  channelId: string;
  html: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<TelegramSendResult> {
  const botToken = (params.botToken ?? '').trim();
  const channelId = (params.channelId ?? '').trim();
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = params.fetchImpl ?? fetch;

  if (!botToken || !channelId) {
    return {
      ok: false,
      error: 'Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHANNEL_ID.',
      latencyMs: 0,
    };
  }

  const startedAt = Date.now();
  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const text = safeTruncateTelegramHtml(params.html, TELEGRAM_MESSAGE_LIMIT);

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        chat_id: channelId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    });

    const latencyMs = Date.now() - startedAt;
    const rawBody = await res.text().catch(() => '');

    let parsed: { ok?: boolean; result?: { message_id?: number }; description?: string } | null = null;
    if (rawBody) {
      try {
        parsed = JSON.parse(rawBody) as {
          ok?: boolean;
          result?: { message_id?: number };
          description?: string;
        };
      } catch {
        parsed = null;
      }
    }

    if (!res.ok || !parsed?.ok) {
      const reason = parsed?.description || rawBody || `HTTP ${res.status}`;
      return {
        ok: false,
        error: scrubBotToken(`HTTP ${res.status}: ${reason}`, botToken),
        latencyMs,
      };
    }

    return {
      ok: true,
      messageId: typeof parsed.result?.message_id === 'number' ? parsed.result.message_id : undefined,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const msg = err instanceof Error ? err.message : String(err ?? 'Telegram request failed');
    return {
      ok: false,
      error: scrubBotToken(msg, botToken),
      latencyMs,
    };
  }
}
