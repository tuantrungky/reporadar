import { list } from '@vercel/blob';
import { PublicNewsSnapshotSchema, type PublicNewsSnapshot } from './_lib/news-schema.js';
import { resolveSafeOrigin } from './_lib/origin.js';
import { escapeXml } from './_lib/rss.js';
import { PublicDigestSnapshotSchema, type PublicDigestSnapshot } from './_lib/schema.js';

export interface SeoHandlerDeps {
  listBlobs?: typeof list;
  fetchImpl?: typeof fetch;
}

const CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

async function readLatestJson<T>(
  pathname: string,
  parse: (data: unknown) => T | null,
  listFn: typeof list,
  fetchFn: typeof fetch,
): Promise<T | null> {
  try {
    const listing = await listFn({ prefix: pathname, limit: 3 });
    const blob = listing.blobs.find((b) => b.pathname === pathname);
    if (!blob) return null;
    const res = await fetchFn(blob.url, { cache: 'no-store' });
    if (!res.ok) return null;
    return parse(await res.json());
  } catch {
    return null;
  }
}

function buildRobotsTxt(origin: string): string {
  const aiBots = [
    'Googlebot',
    'Bingbot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'PerplexityBot',
    'ClaudeBot',
    'Claude-SearchBot',
    'Google-Extended',
    'Applebot',
  ];
  const lines = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/publish',
    'Disallow: /api/shoutout',
    'Disallow: /api/img',
    '',
  ];
  for (const bot of aiBots) {
    lines.push(`User-agent: ${bot}`);
    lines.push('Allow: /');
    lines.push('Disallow: /api/publish');
    lines.push('Disallow: /api/shoutout');
    lines.push('Disallow: /api/img');
    lines.push('');
  }
  lines.push(`Sitemap: ${origin}/sitemap.xml`);
  lines.push(`# AI Index: ${origin}/llms.txt`);
  lines.push(`# Full AI Context: ${origin}/llms-full.txt`);
  lines.push('');
  return lines.join('\n');
}

function toIsoDateOnly(raw: string | null | undefined, fallback: string): string {
  if (raw && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return fallback;
}

function buildSitemapXml(
  origin: string,
  digest: PublicDigestSnapshot | null,
  news: PublicNewsSnapshot | null,
): string {
  const today = new Date().toISOString().slice(0, 10);
  const digestDate = toIsoDateOnly(digest?.edition_date || digest?.published_at, today);
  const newsDate = toIsoDateOnly(news?.edition_date || news?.published_at, today);

  const entries: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
    { loc: `${origin}/`, lastmod: digestDate > newsDate ? digestDate : newsDate, changefreq: 'hourly', priority: '1.0' },
    { loc: `${origin}/llms.txt`, lastmod: newsDate, changefreq: 'daily', priority: '0.8' },
    { loc: `${origin}/feed.xml`, lastmod: digestDate, changefreq: 'daily', priority: '0.6' },
    { loc: `${origin}/news-feed.xml`, lastmod: newsDate, changefreq: 'hourly', priority: '0.7' },
    { loc: `${origin}/feed.json`, lastmod: digestDate, changefreq: 'daily', priority: '0.6' },
    { loc: `${origin}/news-feed.json`, lastmod: newsDate, changefreq: 'hourly', priority: '0.7' },
  ];

  const seenNews = new Set<string>();
  for (const cluster of news?.clusters.slice(0, 80) ?? []) {
    if (!cluster.id || seenNews.has(cluster.id)) continue;
    seenNews.add(cluster.id);
    entries.push({
      loc: `${origin}/tin/${encodeURIComponent(cluster.id)}`,
      lastmod: toIsoDateOnly(cluster.updated_at, newsDate),
      changefreq: 'daily',
      priority: '0.8',
    });
  }

  const seenRepos = new Set<string>();
  const repoPools = [
    ...(digest?.watchlist_items ?? []),
    ...(digest?.top10_goodailist ?? []),
    ...(digest?.featured_analyzed ?? []),
  ];
  for (const card of repoPools) {
    const key = card.full_name.toLowerCase();
    if (!card.owner || !card.name || seenRepos.has(key)) continue;
    seenRepos.add(key);
    entries.push({
      loc: `${origin}/r/${encodeURIComponent(card.owner)}/${encodeURIComponent(card.name)}`,
      lastmod: toIsoDateOnly(card.analyzed_date || card.created_at, digestDate),
      changefreq: 'weekly',
      priority: '0.7',
    });
    if (seenRepos.size >= 50) break;
  }

  const body = entries
    .map((e) =>
      [
        '  <url>',
        `    <loc>${escapeXml(e.loc)}</loc>`,
        `    <lastmod>${escapeXml(e.lastmod)}</lastmod>`,
        `    <changefreq>${e.changefreq}</changefreq>`,
        `    <priority>${e.priority}</priority>`,
        '  </url>',
      ].join('\n'),
    )
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    '</urlset>',
    '',
  ].join('\n');
}

function buildLlmsTxt(
  origin: string,
  digest: PublicDigestSnapshot | null,
  news: PublicNewsSnapshot | null,
  full: boolean,
): string {
  const lines: string[] = [
    '# Radar Công Nghệ (T-Radar)',
    '',
    '> Bản tin tổng hợp tin tức công nghệ, trí tuệ nhân tạo (AI) và các kho mã nguồn GitHub xu hướng hằng ngày bằng tiếng Việt, được chọn lọc và đối chiếu đa nguồn.',
    '',
    '## Nguồn cấp dữ liệu (Feeds & Discovery)',
    `- [RSS Tin tức AI](${origin}/news-feed.xml): Nguồn RSS 2.0 cập nhật tin công nghệ & AI.`,
    `- [JSON Feed Tin tức AI](${origin}/news-feed.json): JSON Feed 1.1 cho tin công nghệ & AI.`,
    `- [RSS Repo AI](${origin}/feed.xml): Nguồn RSS 2.0 các repository AI xu hướng.`,
    `- [JSON Feed Repo AI](${origin}/feed.json): JSON Feed 1.1 các repository AI xu hướng.`,
    `- [Sitemap XML](${origin}/sitemap.xml): Sơ đồ chỉ mục trang.`,
    full
      ? `- [Bản tóm tắt ngắn llms.txt](${origin}/llms.txt): Phiên bản gọn cho AI crawler.`
      : `- [Bản đầy đủ llms-full.txt](${origin}/llms-full.txt): Nội dung tóm tắt chi tiết kèm điểm nhấn và nguồn trích dẫn.`,
    '',
  ];

  const newsClusters = news?.clusters.slice(0, full ? 40 : 15) ?? [];
  if (newsClusters.length > 0) {
    lines.push('## Tin công nghệ & AI mới nhất');
    for (const c of newsClusters) {
      const link = `${origin}/tin/${encodeURIComponent(c.id)}`;
      if (full) {
        lines.push('');
        lines.push(`### [${c.headline_vi}](${link})`);
        lines.push(`- Phân loại: ${c.category || 'AI'} · Khu vực: ${c.region === 'vn' ? 'Việt Nam' : 'Quốc tế'} · Cập nhật: ${c.updated_at}`);
        if (c.summary_vi) lines.push(`- Tóm tắt: ${c.summary_vi}`);
        if (c.takeaway_vi) lines.push(`- Điểm nhanh: ${c.takeaway_vi}`);
        if (c.key_points?.length) {
          lines.push(`- Ý chính: ${c.key_points.slice(0, 5).join(' | ')}`);
        }
        const srcUrls = c.source_links.slice(0, 3).map((s) => `[${s.source_name || s.title}](${s.url})`);
        if (srcUrls.length) lines.push(`- Nguồn: ${srcUrls.join(', ')}`);
      } else {
        const summary = (c.summary_vi || '').replace(/\s+/g, ' ').slice(0, 180);
        lines.push(`- [${c.headline_vi}](${link})${summary ? `: ${summary}` : ''}`);
      }
    }
    lines.push('');
  }

  const seenRepos = new Set<string>();
  const repos = [
    ...(digest?.watchlist_items ?? []),
    ...(digest?.top10_goodailist ?? []),
    ...(digest?.featured_analyzed ?? []),
  ]
    .filter((card) => {
      const k = card.full_name.toLowerCase();
      if (seenRepos.has(k)) return false;
      seenRepos.add(k);
      return true;
    })
    .slice(0, full ? 25 : 10);

  if (repos.length > 0) {
    lines.push('## Repo AI xu hướng');
    for (const r of repos) {
      const link = `${origin}/r/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`;
      const title = r.article?.editorial_v2?.tieu_de || r.full_name;
      const tldr = (r.article?.editorial_v2?.tom_tat || r.tldr || r.description || '').replace(/\s+/g, ' ').trim();
      if (full) {
        lines.push('');
        lines.push(`### [${title} (${r.full_name})](${link})`);
        lines.push(`- GitHub: ${r.github_url} · Stars: ${r.stars} (+${r.stars_1d} 1d) · Loại: ${r.artifact_type}`);
        if (tldr) lines.push(`- Tóm tắt: ${tldr}`);
        if (r.article?.editorial_v2?.nen_thu_neu) {
          lines.push(`- Nên thử nếu: ${r.article.editorial_v2.nen_thu_neu}`);
        }
      } else {
        lines.push(`- [${r.full_name}](${link}): ${tldr.slice(0, 160)}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

export async function handleSeoRequest(
  request: Request,
  deps: SeoHandlerDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const type = (url.searchParams.get('type') || 'robots').trim().toLowerCase();
  const origin = resolveSafeOrigin(request);

  if (type === 'robots') {
    return new Response(buildRobotsTxt(origin), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': CACHE_CONTROL,
      },
    });
  }

  const listFn = deps.listBlobs ?? list;
  const fetchFn = deps.fetchImpl ?? fetch;

  const [digest, news] = await Promise.all([
    readLatestJson(
      'digest/latest.json',
      (data) => {
        const p = PublicDigestSnapshotSchema.safeParse(data);
        return p.success ? p.data : null;
      },
      listFn,
      fetchFn,
    ),
    readLatestJson(
      'news/latest.json',
      (data) => {
        const p = PublicNewsSnapshotSchema.safeParse(data);
        return p.success ? p.data : null;
      },
      listFn,
      fetchFn,
    ),
  ]);

  if (type === 'sitemap') {
    return new Response(buildSitemapXml(origin, digest, news), {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': CACHE_CONTROL,
      },
    });
  }

  if (type === 'llms' || type === 'llms-full') {
    return new Response(buildLlmsTxt(origin, digest, news, type === 'llms-full'), {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': CACHE_CONTROL,
      },
    });
  }

  return new Response('Not Found', { status: 404 });
}

export async function GET(request: Request): Promise<Response> {
  return handleSeoRequest(request);
}
