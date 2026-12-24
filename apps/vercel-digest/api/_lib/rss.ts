import type { z } from 'zod';
import type { PublicDigestRepoCardSchema, PublicDigestSnapshot } from './schema.js';

type PublicDigestRepoCard = z.infer<typeof PublicDigestRepoCardSchema>;

const DEFAULT_BASE_URL = 'https://reporadar.vercel.app';
const MAX_ITEMS = 20;

const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

export function escapeXml(value: string): string {
  const stripped = String(value ?? '').replace(INVALID_XML_CHARS, '');
  return stripped
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeBaseUrl(baseUrl: string): string {
  const raw = (baseUrl ?? '').trim();
  if (!raw) return DEFAULT_BASE_URL;
  return raw.replace(/\/+$/, '');
}

function toRfc2822(value: string | null | undefined): string {
  const fallback = new Date();
  const parsed = value ? new Date(value) : null;
  const date = parsed && !Number.isNaN(parsed.getTime()) ? parsed : fallback;
  return date.toUTCString();
}

function buildItemTitle(card: PublicDigestRepoCard): string {
  const tieuDe = card.article?.editorial_v2?.tieu_de?.trim();
  if (!tieuDe) return card.full_name;
  if (tieuDe.includes(card.name)) return tieuDe;
  return `${tieuDe} (${card.full_name})`;
}

function buildItemLink(cleanBase: string, card: PublicDigestRepoCard, editionDate: string): string {
  return `${cleanBase}/r/${encodeURIComponent(card.owner)}/${encodeURIComponent(card.name)}?date=${encodeURIComponent(editionDate)}`;
}

function buildItemDescription(card: PublicDigestRepoCard): string {
  return (
    card.article?.editorial_v2?.tom_tat?.trim() ||
    card.tldr?.trim() ||
    card.description?.trim() ||
    ''
  );
}

function collectUniqueCards(snapshot: PublicDigestSnapshot): PublicDigestRepoCard[] {
  const seen = new Set<string>();
  const cards: PublicDigestRepoCard[] = [];
  const pools: PublicDigestRepoCard[][] = [
    snapshot.watchlist_items ?? [],
    snapshot.top10_goodailist ?? [],
    snapshot.featured_analyzed ?? [],
  ];

  for (const pool of pools) {
    for (const card of pool) {
      if (!card || typeof card.full_name !== 'string') continue;
      const key = card.full_name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(card);
      if (cards.length >= MAX_ITEMS) return cards;
    }
  }

  return cards;
}

export function renderRssFeedXml(snapshot: PublicDigestSnapshot, baseUrl: string): string {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const editionDate = snapshot.edition_date;
  const channelLink = `${cleanBase}/`;
  const channelDescription = snapshot.source_summary || 'Bản tin công nghệ hằng ngày từ RepoRadar.';
  const cards = collectUniqueCards(snapshot);

  const items = cards
    .map((card) => {
      const title = escapeXml(buildItemTitle(card));
      const link = escapeXml(buildItemLink(cleanBase, card, editionDate));
      const guid = escapeXml(`${editionDate}:${card.full_name}`);
      const pubDate = escapeXml(toRfc2822(card.created_at || snapshot.published_at));
      const description = escapeXml(buildItemDescription(card));

      return [
        '    <item>',
        `      <title>${title}</title>`,
        `      <link>${link}</link>`,
        `      <guid isPermaLink="false">${guid}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <description>${description}</description>`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Báo sáng Công nghệ · GoodAIList Daily Radar</title>',
    `    <link>${escapeXml(channelLink)}</link>`,
    `    <description>${escapeXml(channelDescription)}</description>`,
    '    <language>vi</language>',
    `    <lastBuildDate>${escapeXml(toRfc2822(snapshot.published_at))}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(`${cleanBase}/feed.xml`)}" rel="self" type="application/rss+xml" />`,
    items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
