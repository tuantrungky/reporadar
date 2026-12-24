import { z } from 'zod';

export const PublicNewsSourceLinkSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source_id: z.string(),
  kind: z.string(),
});

export const PublicNewsClusterSchema = z.object({
  id: z.string().min(1),
  headline_vi: z.string().min(1),
  summary_vi: z.string().min(1),
  detail_vi: z.string().optional().default(''),
  takeaway_vi: z.string(),
  category: z.string(),
  trust_level: z.enum(['official', 'multi_source', 'rumor']),
  importance_score: z.number().int().min(0).max(100),
  vn_gap_estimate: z.number().int().min(0).max(100).nullable(),
  primary_media_type: z.enum(['article', 'video', 'social_link']),
  hero_image_url: z.string().nullable(),
  video_embed_url: z.string().nullable(),
  source_links: z.array(PublicNewsSourceLinkSchema),
  updated_at: z.string(),
  expires_at: z.string(),
});

export const PublicNewsSnapshotSchema = z.object({
  schema_version: z.literal(1).default(1),
  edition_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  published_at: z.string(),
  schedule_times: z.array(z.string()),
  stats: z.object({
    total: z.number().int().nonnegative(),
    articles: z.number().int().nonnegative(),
    videos: z.number().int().nonnegative(),
    official_count: z.number().int().nonnegative(),
  }),
  clusters: z.array(PublicNewsClusterSchema),
});

export const PublicNewsEditionSummarySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  published_at: z.string(),
  archive_url: z.string(),
  total: z.number().int().nonnegative(),
  headline: z.string(),
});

export const PublicNewsEditionIndexSchema = z.object({
  updated_at: z.string(),
  editions: z.array(PublicNewsEditionSummarySchema),
});

export type PublicNewsSourceLink = z.infer<typeof PublicNewsSourceLinkSchema>;
export type PublicNewsCluster = z.infer<typeof PublicNewsClusterSchema>;
export type PublicNewsSnapshot = z.infer<typeof PublicNewsSnapshotSchema>;
export type PublicNewsEditionSummary = z.infer<typeof PublicNewsEditionSummarySchema>;
export type PublicNewsEditionIndex = z.infer<typeof PublicNewsEditionIndexSchema>;

export const NEWS_RSS_ITEM_LIMIT = 30;
const XML_ILLEGAL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function stripXmlIllegalChars(value: unknown): string {
  return String(value ?? '').replace(XML_ILLEGAL_CHARS, '');
}

export function escapeNewsXml(value: unknown): string {
  return stripXmlIllegalChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRfc822(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return new Date(ms).toUTCString();
  }
  return new Date().toUTCString();
}

export function renderNewsRssFeedXml(snapshot: PublicNewsSnapshot, baseUrl: string): string {
  const cleanBase = (baseUrl || 'https://reporadar.vercel.app').trim().replace(/\/+$/, '');
  const items = snapshot.clusters.slice(0, NEWS_RSS_ITEM_LIMIT);

  const itemXml = items
    .map((cluster) => {
      const link = `${cleanBase}/tin/${encodeURIComponent(cluster.id)}`;
      const title = stripXmlIllegalChars(cluster.headline_vi || cluster.id).trim() || cluster.id;
      const summary = stripXmlIllegalChars(cluster.summary_vi || '').trim();
      const takeaway = stripXmlIllegalChars(cluster.takeaway_vi || '').trim();
      const description = takeaway ? `${summary}\n\nĐiểm nhanh: ${takeaway}` : summary;
      const primary = cluster.source_links[0];

      return [
        '    <item>',
        `      <title>${escapeNewsXml(title)}</title>`,
        `      <link>${escapeNewsXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeNewsXml(link)}</guid>`,
        `      <pubDate>${escapeNewsXml(toRfc822(cluster.updated_at))}</pubDate>`,
        `      <description>${escapeNewsXml(description)}</description>`,
        cluster.category ? `      <category>${escapeNewsXml(cluster.category)}</category>` : null,
        primary?.url
          ? `      <source url="${escapeNewsXml(primary.url)}">${escapeNewsXml(primary.title || primary.url)}</source>`
          : null,
        '    </item>',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeNewsXml(`Báo sáng Công nghệ · Tin tức AI ${snapshot.edition_date}`)}</title>`,
    `    <link>${escapeNewsXml(`${cleanBase}/?view=news`)}</link>`,
    `    <description>${escapeNewsXml('Bản tin AI tổng hợp, đối chiếu đa nguồn cho kỹ sư.')}</description>`,
    `    <atom:link href="${escapeNewsXml(`${cleanBase}/news-feed.xml`)}" rel="self" type="application/rss+xml" />`,
    '    <language>vi</language>',
    `    <lastBuildDate>${escapeNewsXml(toRfc822(snapshot.published_at))}</lastBuildDate>`,
    itemXml,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
