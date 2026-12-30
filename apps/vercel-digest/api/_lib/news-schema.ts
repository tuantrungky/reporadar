import crypto from 'node:crypto';
import { z } from 'zod';

export const PublicNewsSourceLinkSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  source_id: z.string(),
  kind: z.string(),
  source_name: z.string().optional(),
  region: z.enum(['intl', 'vn']).optional(),
  author: z.string().nullable().optional(),
});

export const PublicNewsDeepAnalysisSchema = z.object({
  tom_tat_sau: z.string().min(1),
  boi_canh_va_tac_dong: z.string().min(1),
  diem_then_chot: z.array(z.string().min(1)).min(1).max(6),
  muc_do_lien_quan: z.number().int().min(0).max(100),
  ly_do_lien_quan: z.string().min(1),
  swot: z.object({
    strengths: z.array(z.string().min(1)).min(1).max(4),
    weaknesses: z.array(z.string().min(1)).min(1).max(4),
    opportunities: z.array(z.string().min(1)).min(1).max(4),
    threats: z.array(z.string().min(1)).min(1).max(4),
  }),
  hanh_dong_de_xuat: z
    .array(
      z.object({
        buoc: z.string().min(1),
        muc_uu_tien: z.enum(['thu_ngay', 'theo_doi', 'bo_qua']),
        ly_do: z.string().min(1),
      }),
    )
    .min(1)
    .max(6),
  cau_hoi_mo: z.array(z.string().min(1)).min(1).max(3),
  do_tin_cay_nguon: z.string().min(1),
  fetched_sources: z.array(
    z.object({
      url: z.string().min(1),
      title: z.string().min(1),
      chars: z.number().int().min(0),
    }),
  ),
  engine: z.enum(['strata', 'fallback']),
  analyzed_at: z.string().min(1),
});

export const PublicNewsClusterSchema = z.object({
  id: z.string().min(1),
  region: z.enum(['intl', 'vn']).optional().default('intl'),
  is_interest: z.boolean().optional(),
  submitted_via: z.string().nullable().optional(),
  headline_vi: z.string().min(1),
  summary_vi: z.string().min(1),
  detail_vi: z.string().optional().default(''),
  key_points: z.array(z.string()).optional(),
  opportunities: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  media_images: z.array(z.string()).optional(),
  media_videos: z
    .array(
      z.object({
        url: z.string(),
        title: z.string().optional(),
        platform: z.string().optional(),
      }),
    )
    .optional(),
  editorial_profile: z.string().nullable().optional(),
  related_articles: z
    .array(
      z.object({
        id: z.string(),
        headline_vi: z.string(),
        category: z.string(),
        region: z.enum(['intl', 'vn']),
        updated_at: z.string(),
        tags: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  takeaway_vi: z.string(),
  category: z.string(),
  trust_level: z.enum(['official', 'multi_source', 'rumor']),
  importance_score: z.number().int().min(0).max(100),
  vn_gap_estimate: z.number().int().min(0).max(100).nullable(),
  primary_media_type: z.enum(['article', 'video', 'social_link']),
  hero_image_url: z.string().nullable(),
  video_embed_url: z.string().nullable(),
  source_links: z.array(PublicNewsSourceLinkSchema),
  deep_analysis: PublicNewsDeepAnalysisSchema.nullable().optional().default(null),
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
export type PublicNewsDeepAnalysis = z.infer<typeof PublicNewsDeepAnalysisSchema>;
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

/**
 * Deterministic content fingerprint for a published news cluster.
 * Excludes transport/cache timestamps (`updated_at`, `expires_at`) so unchanged
 * items are cleanly skipped during Vercel publish while any edit to summary,
 * detail_vi, or deep_analysis triggers an update.
 */
export function computeNewsClusterFingerprint(cluster: PublicNewsCluster): string {
  const canonicalPayload = {
    id: cluster.id,
    region: cluster.region ?? 'intl',
    is_interest: Boolean(cluster.is_interest),
    submitted_via: cluster.submitted_via ?? null,
    headline_vi: cluster.headline_vi,
    summary_vi: cluster.summary_vi,
    detail_vi: cluster.detail_vi ?? '',
    key_points: cluster.key_points ?? [],
    opportunities: cluster.opportunities ?? [],
    tags: cluster.tags ?? [],
    media_images: cluster.media_images ?? [],
    media_videos: cluster.media_videos ?? [],
    editorial_profile: cluster.editorial_profile ?? null,
    related_articles: (cluster.related_articles ?? []).map((r) => ({
      id: r.id,
      headline_vi: r.headline_vi,
      category: r.category,
      region: r.region,
    })),
    takeaway_vi: cluster.takeaway_vi,
    category: cluster.category,
    trust_level: cluster.trust_level,
    importance_score: cluster.importance_score,
    vn_gap_estimate: cluster.vn_gap_estimate,
    primary_media_type: cluster.primary_media_type,
    hero_image_url: cluster.hero_image_url,
    video_embed_url: cluster.video_embed_url,
    source_links: [...cluster.source_links]
      .map((s) => ({
        title: s.title,
        url: s.url,
        source_id: s.source_id,
        kind: s.kind,
        source_name: s.source_name ?? '',
        region: s.region ?? 'intl',
        author: s.author ?? null,
      }))
      .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)),
    deep_analysis: cluster.deep_analysis
      ? {
          tom_tat_sau: cluster.deep_analysis.tom_tat_sau,
          boi_canh_va_tac_dong: cluster.deep_analysis.boi_canh_va_tac_dong,
          diem_then_chot: cluster.deep_analysis.diem_then_chot,
          muc_do_lien_quan: cluster.deep_analysis.muc_do_lien_quan,
          ly_do_lien_quan: cluster.deep_analysis.ly_do_lien_quan,
          swot: cluster.deep_analysis.swot,
          hanh_dong_de_xuat: cluster.deep_analysis.hanh_dong_de_xuat,
          cau_hoi_mo: cluster.deep_analysis.cau_hoi_mo,
          do_tin_cay_nguon: cluster.deep_analysis.do_tin_cay_nguon,
          fetched_sources: cluster.deep_analysis.fetched_sources,
          engine: cluster.deep_analysis.engine,
          analyzed_at: cluster.deep_analysis.analyzed_at,
        }
      : null,
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonicalPayload)).digest('hex');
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

      const mediaLine =
        cluster.hero_image_url && /^https:\/\//i.test(cluster.hero_image_url)
          ? `      <media:content url="${escapeNewsXml(cluster.hero_image_url)}" medium="image" />`
          : null;

      return [
        '    <item>',
        `      <title>${escapeNewsXml(title)}</title>`,
        `      <link>${escapeNewsXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeNewsXml(link)}</guid>`,
        `      <pubDate>${escapeNewsXml(toRfc822(cluster.updated_at))}</pubDate>`,
        `      <description>${escapeNewsXml(description)}</description>`,
        cluster.category ? `      <category>${escapeNewsXml(cluster.category)}</category>` : null,
        mediaLine,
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
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    `    <title>${escapeNewsXml(`Radar Công Nghệ (T-Radar) · Tin tức Công nghệ & AI ${snapshot.edition_date}`)}</title>`,
    `    <link>${escapeNewsXml(`${cleanBase}/?view=news`)}</link>`,
    `    <description>${escapeNewsXml('Bản tin AI và công nghệ tổng hợp, đối chiếu đa nguồn trên Radar Công Nghệ (T-Radar).')}</description>`,
    `    <atom:link href="${escapeNewsXml(`${cleanBase}/news-feed.xml`)}" rel="self" type="application/rss+xml" />`,
    '    <language>vi</language>',
    `    <lastBuildDate>${escapeNewsXml(toRfc822(snapshot.published_at))}</lastBuildDate>`,
    itemXml,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export function renderNewsJsonFeed(snapshot: PublicNewsSnapshot, baseUrl: string) {
  const cleanBase = (baseUrl || 'https://reporadar.vercel.app').trim().replace(/\/+$/, '');
  const items = snapshot.clusters.slice(0, NEWS_RSS_ITEM_LIMIT);
  return {
    version: 'https://jsonfeed.org/version/1.1' as const,
    title: `Radar Công Nghệ (T-Radar) · Tin tức Công nghệ & AI`,
    home_page_url: `${cleanBase}/?view=news`,
    feed_url: `${cleanBase}/news-feed.json`,
    description: 'Bản tin AI và công nghệ tổng hợp, đối chiếu đa nguồn trên Radar Công Nghệ (T-Radar).',
    language: 'vi',
    icon: `${cleanBase}/icon-512.png`,
    favicon: `${cleanBase}/icon.svg`,
    items: items.map((cluster) => {
      const link = `${cleanBase}/tin/${encodeURIComponent(cluster.id)}`;
      const primary = cluster.source_links[0];
      const image =
        cluster.hero_image_url && /^https:\/\//i.test(cluster.hero_image_url)
          ? cluster.hero_image_url
          : undefined;
      const dateObj = new Date(cluster.updated_at || snapshot.published_at);
      const datePublished = Number.isNaN(dateObj.getTime())
        ? snapshot.published_at
        : dateObj.toISOString();
      return {
        id: link,
        url: link,
        ...(primary?.url ? { external_url: primary.url } : {}),
        title: cluster.headline_vi || cluster.id,
        summary: cluster.takeaway_vi
          ? `${cluster.summary_vi} — Điểm nhanh: ${cluster.takeaway_vi}`
          : cluster.summary_vi,
        ...(image ? { image } : {}),
        date_published: datePublished,
        tags: [cluster.category, ...(cluster.tags ?? [])].filter(Boolean).slice(0, 6),
      };
    }),
  };
}
