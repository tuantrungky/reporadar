import type { PublicDigestRepoCard, PublicDigestSnapshot, PublicNewsCluster, PublicNewsSnapshot } from '../../types';
import type { EditorialMotif } from './EditorialMedia';
import type { WeeklyInfographicSnapshot, WeeklyNewsCard, WeeklyRepoCard, WeeklyStoryArc } from './types';

function inferMotif(text: string, category?: string): EditorialMotif {
  const hay = `${category ?? ''} ${text ?? ''}`.toLowerCase();
  if (/video|youtube|phim|clip|media|audio|voice/.test(hay)) return 'video';
  if (/luật|chính sách|policy|tài chính|châu âu|quốc gia/.test(hay)) return 'policy';
  if (/bảo mật|mật mã|pentest|sandbox|security|hack|crypto|cấp phép/.test(hay)) return 'security';
  if (/chip|lượng tử|laptop|phần cứng|gpu|bán dẫn|hardware/.test(hay)) return 'hardware';
  if (/mcp|context|memory|router|rag|index/.test(hay)) return 'mcp';
  if (/model|claude|gpt|gemini|llm|opus|sonnet|benchmark|science/.test(hay)) return 'model';
  return 'repo';
}

const fmtVi = (n: number) => Math.round(n).toLocaleString('vi-VN');

function mapRepo(c: PublicDigestRepoCard): WeeklyRepoCard {
  const summary = c.tldr || c.description || '';
  return {
    id: c.full_name,
    name: c.full_name,
    short_name: c.name || c.full_name.split('/')[1] || c.full_name,
    category: c.artifact_type || 'Product candidate',
    domain_category: c.category || '',
    url: c.github_url,
    release_tag: c.latest_release_tag,
    user_status: c.user_status || 'unread',
    metrics: {
      stars_7d: c.stars_7d || 0,
      fit_score: c.fit_score ?? 0,
      stars_1d: c.stars_1d || 0,
      stars: c.stars || 0,
      forks: c.forks || 0,
    },
    tags: c.compatibility_tags || [],
    summary: summary.slice(0, 240),
    image_url: c.is_hero_image ? c.preview_image_url : `https://opengraph.githubassets.com/1/${c.full_name}`,
    motif: inferMotif(`${c.full_name} ${summary}`, c.category),
  };
}

function mapNews(n: PublicNewsCluster): WeeklyNewsCard {
  const first = n.source_links?.[0];
  let sourceName = first?.source_name || 'T-Radar';
  if (!first?.source_name && first?.url) {
    try {
      sourceName = new URL(first.url).hostname.replace(/^www\./, '');
    } catch {
      // keep default
    }
  }
  return {
    id: n.id,
    headline: n.headline_vi,
    summary: n.summary_vi,
    takeaway: n.takeaway_vi || '',
    category: n.category || 'AI',
    trust_level: n.trust_level,
    source_count: n.source_links?.length || 1,
    source_name: sourceName,
    url: first?.url || null,
    importance_score: n.importance_score,
    key_points: n.key_points || [],
    tags: n.tags || [],
    updated_at: n.updated_at,
    image_url: n.hero_image_url || null,
    motif: inferMotif(`${n.headline_vi} ${n.summary_vi}`, n.category),
  };
}

function computeShare(items: WeeklyNewsCard[]): Array<{ label: string; pct: number }> {
  if (!items.length) return [{ label: 'Chưa có dữ liệu', pct: 100 }];
  const m = new Map<string, number>();
  for (const x of items) m.set(x.category || 'AI', (m.get(x.category || 'AI') ?? 0) + 1);
  const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = top.reduce((s, [, c]) => s + c, 0) || 1;
  let rem = 100;
  return top.map(([label, c], i) => {
    const pct = i === top.length - 1 ? rem : Math.max(1, Math.round((c / total) * 100));
    rem -= pct;
    return { label, pct: Math.max(0, pct) };
  });
}

function buildNewsArcs(items: WeeklyNewsCard[], prefix: string): WeeklyStoryArc[] {
  const groups = new Map<string, WeeklyNewsCard[]>();
  for (const it of items) {
    const arr = groups.get(it.category || 'AI') ?? [];
    arr.push(it);
    groups.set(it.category || 'AI', arr);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1][0]!.importance_score - a[1][0]!.importance_score)
    .slice(0, 3)
    .map(([cat, list], idx) => {
      const lead = list[0]!;
      return {
        id: `${prefix}-${idx}`,
        step: String(idx + 1).padStart(2, '0'),
        theme: cat,
        title: lead.headline,
        narrative: list.slice(0, 2).map((x) => x.summary).join(' '),
        pull_quote: lead.takeaway || lead.summary,
        stat: `${lead.importance_score}/100`,
        stat_label: `${list.length} cụm tin · ${lead.source_name}`,
        image_url: list.find((x) => x.image_url)?.image_url ?? null,
        motif: lead.motif,
        stories: list.slice(0, 3).map((x) => ({
          id: x.id,
          headline: x.headline,
          source_name: x.source_name,
          trust_level: x.trust_level,
          importance_score: x.importance_score,
          url: x.url,
        })),
      };
    });
}

let remoteCache: { loaded: boolean; snapshot: WeeklyInfographicSnapshot | null } = {
  loaded: false,
  snapshot: null,
};

export async function fetchRemoteWeeklySnapshot(): Promise<WeeklyInfographicSnapshot | null> {
  if (remoteCache.loaded) return remoteCache.snapshot;
  try {
    const res = await fetch('/api/weekly');
    if (!res.ok) return null;
    const data = (await res.json()) as { empty?: boolean; snapshot?: WeeklyInfographicSnapshot };
    remoteCache = { loaded: true, snapshot: data?.snapshot ?? null };
    return remoteCache.snapshot;
  } catch {
    return null;
  }
}

export function buildVercelWeeklySnapshot(
  digest: PublicDigestSnapshot | null,
  news: PublicNewsSnapshot | null,
): WeeklyInfographicSnapshot {
  const seen = new Set<string>();
  const allCards: PublicDigestRepoCard[] = [];
  if (digest) {
    for (const c of [...digest.watchlist_items, ...digest.featured_analyzed, ...digest.top10_goodailist]) {
      if (!seen.has(c.full_name)) {
        seen.add(c.full_name);
        allCards.push(c);
      }
    }
  }
  const repoItems = allCards
    .map(mapRepo)
    .sort((a, b) => b.metrics.stars_7d - a.metrics.stars_7d || b.metrics.fit_score - a.metrics.fit_score)
    .slice(0, 15);
  const watchlistRepos = (digest?.watchlist_items ?? []).map(mapRepo);

  const clusters = news?.clusters ?? [];
  const intlItems = clusters.filter((c) => (c.region ?? 'intl') === 'intl' && !c.is_interest).map(mapNews);
  const vnItems = clusters.filter((c) => c.region === 'vn' && !c.is_interest).map(mapNews);
  const interestNews = clusters.filter((c) => Boolean(c.is_interest)).map(mapNews);

  const total7d = repoItems.reduce((s, r) => s + r.metrics.stars_7d, 0);
  const total1d = repoItems.reduce((s, r) => s + r.metrics.stars_1d, 0);
  const scored = repoItems.filter((r) => r.metrics.fit_score > 0);
  const avgFit = scored.length
    ? (scored.reduce((s, r) => s + r.metrics.fit_score, 0) / scored.length).toFixed(1).replace('.', ',')
    : '—';
  const topFit = [...scored].sort((a, b) => b.metrics.fit_score - a.metrics.fit_score)[0];
  const topVel = repoItems[0];

  const editionDate = digest?.edition_date || news?.edition_date || new Date().toISOString().slice(0, 10);
  const label = `Số ${editionDate}`;

  const intlLead = intlItems[0];
  const vnLead = vnItems[0];

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    generated_by: 'deterministic',
    model: null,
    period: { days: 7, from: editionDate, to: editionDate, label },
    health_metrics: {
      total_published_news: intlItems.length + vnItems.length,
      intl_count: intlItems.length,
      vn_count: vnItems.length,
      pending_count: 0,
      hidden_count: 0,
      interest_count: interestNews.length,
      repos_seen_count: allCards.length,
    },
    trending_tags: [],
    editions: {
      repo: {
        template: 'repo',
        tab_label: 'Repo',
        eyebrow: `REPO · ${label}`,
        headline: topFit
          ? `${allCards.length} repo nổi bật, ${topFit.short_name} dẫn đầu Fit ${topFit.metrics.fit_score}`
          : `Tổng hợp ${allCards.length} repo nổi bật`,
        lead: topVel
          ? `Nhóm ${repoItems.length} repo dẫn đầu cộng thêm +${fmtVi(total7d)} sao/7d. Tốc độ cao nhất: ${topVel.name}.`
          : 'Dữ liệu tổng hợp trực tiếp từ số báo Radar Công Nghệ (T-Radar) hiện tại.',
        cover_image_url: topVel?.image_url ?? topFit?.image_url ?? null,
        cover_motif: 'repo',
        kpis: [
          { id: 'rk1', label: 'Repo trong số', value: `${allCards.length}`, delta: 'Dữ liệu trực tiếp', note: label },
          { id: 'rk2', label: 'Sao tăng 7d (top)', value: `+${fmtVi(total7d)}`, delta: `+${fmtVi(total1d)} trong 24h`, note: `${repoItems.length} repo dẫn đầu` },
          { id: 'rk3', label: 'Fit TB', value: avgFit, delta: topFit ? `Đỉnh: ${topFit.short_name}` : '', note: 'Thang 0–100' },
          { id: 'rk4', label: 'Watchlist', value: `${watchlistRepos.length}`, delta: 'Repo theo dõi', note: 'Đánh dấu quan tâm' },
        ],
        story_arcs: [
          {
            id: 'vr-1',
            step: '01',
            theme: 'Nổi bật',
            title: topFit ? `${topFit.name} giữ đỉnh Fit ${topFit.metrics.fit_score}` : 'Các repo tăng trưởng tuần',
            narrative: topFit?.summary || 'Nhấn mở từng repo để đọc bản phân tích đầy đủ.',
            pull_quote: `+${fmtVi(total7d)} sao tăng trong 7 ngày trên nhóm repo đầu bảng.`,
            stat: topFit ? `${topFit.metrics.fit_score}/100` : `${allCards.length}`,
            stat_label: 'Fit Score cao nhất',
            image_url: topFit?.image_url ?? null,
            motif: topFit?.motif ?? 'repo',
            stories: repoItems.slice(0, 3).map((r) => ({
              id: r.id,
              headline: `${r.name} (${r.release_tag || 'No tag'})`,
              source_name: `+${fmtVi(r.metrics.stars_7d)} ★/7d`,
              trust_level: 'official',
              importance_score: r.metrics.fit_score,
              url: r.url,
            })),
          },
        ],
        items: repoItems,
        editor_note: 'Tổng hợp trực tiếp từ số báo công khai Radar Công Nghệ (T-Radar). Ưu tiên ảnh thật từ GitHub/README và tự rơi về SVG minh họa khi thiếu ảnh.',
      },
      intl: {
        template: 'news',
        tab_label: 'Quốc Tế',
        eyebrow: `QUỐC TẾ · ${label}`,
        headline: intlLead?.headline || `Điểm tin Quốc Tế (${intlItems.length} tin)`,
        lead: intlLead?.summary || 'Tổng hợp tin tức AI Quốc Tế từ Radar Công Nghệ (T-Radar).',
        cover_image_url: intlItems.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: intlLead?.motif ?? 'model',
        kpis: [
          { id: 'ik1', label: 'Tin Quốc tế', value: `${intlItems.length}`, note: label },
          { id: 'ik2', label: 'Nguồn chính thức', value: `${intlItems.filter((x) => x.trust_level === 'official').length}`, note: 'Từ hãng công bố' },
          { id: 'ik3', label: 'Điểm cao nhất', value: intlLead ? `${intlLead.importance_score}/100` : '—', note: intlLead?.category || '' },
          { id: 'ik4', label: 'Đa nguồn', value: `${intlItems.filter((x) => x.source_count >= 2).length}`, note: 'Kiểm chứng chéo' },
        ],
        topic_share: computeShare(intlItems),
        story_arcs: buildNewsArcs(intlItems, 'intl'),
        articles: intlItems.slice(0, 10),
        quick_explainers: intlItems.slice(0, 3).map((it, i) => ({
          id: `ie-${i}`,
          tag: 'ĐỌC NHANH 60S',
          title: it.headline,
          what_happened: it.summary,
          why_it_matters: it.key_points[0] || `Điểm nóng ${it.importance_score}/100 trong nhóm ${it.category}.`,
          impact_on_you: it.takeaway || 'Mở nguồn gốc để xem chi tiết.',
          contrast_left: { label: 'Chủ đề', value: it.category },
          contrast_right: { label: 'Điểm tin', value: `${it.importance_score}/100` },
          source_note: it.source_name,
          motif: it.motif,
        })),
        editor_note: 'Bài tổng hợp dựng trực tiếp từ snapshot tin Quốc Tế đang phát hành.',
      },
      vn: {
        template: 'news',
        tab_label: 'Việt Nam',
        eyebrow: `VIỆT NAM · ${label}`,
        headline: vnLead?.headline || `Điểm tin Việt Nam (${vnItems.length} tin)`,
        lead: vnLead?.summary || 'Tổng hợp tin công nghệ Việt Nam từ Radar Công Nghệ (T-Radar).',
        cover_image_url: vnItems.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: vnLead?.motif ?? 'hardware',
        kpis: [
          { id: 'vk1', label: 'Tin Việt Nam', value: `${vnItems.length}`, note: label },
          { id: 'vk2', label: 'Đa nguồn', value: `${vnItems.filter((x) => x.source_count >= 2).length}`, note: 'Nhiều báo đưa' },
          { id: 'vk3', label: 'Điểm cao nhất', value: vnLead ? `${vnLead.importance_score}/100` : '—', note: vnLead?.category || '' },
          { id: 'vk4', label: 'Có ảnh thật', value: `${vnItems.filter((x) => x.image_url).length}`, note: 'Phần còn lại SVG' },
        ],
        topic_share: computeShare(vnItems),
        story_arcs: buildNewsArcs(vnItems, 'vn'),
        articles: vnItems.slice(0, 10),
        quick_explainers: vnItems.slice(0, 3).map((it, i) => ({
          id: `ve-${i}`,
          tag: 'ĐỌC NHANH 60S',
          title: it.headline,
          what_happened: it.summary,
          why_it_matters: it.key_points[0] || `Điểm nóng ${it.importance_score}/100 trong nhóm ${it.category}.`,
          impact_on_you: it.takeaway || 'Mở nguồn gốc để đọc đầy đủ.',
          contrast_left: { label: 'Chủ đề', value: it.category },
          contrast_right: { label: 'Điểm tin', value: `${it.importance_score}/100` },
          source_note: it.source_name,
          motif: it.motif,
        })),
        editor_note: 'Bài tổng hợp dựng trực tiếp từ snapshot tin Việt Nam đang phát hành.',
      },
      interests: {
        template: 'interests',
        tab_label: 'Quan tâm',
        eyebrow: `BẢN TIN RIÊNG · ${label}`,
        headline: `${watchlistRepos.length} repo Watchlist & ${interestNews.length} tin Quan tâm`,
        lead: 'Gom gọn các cập nhật trên những repo và chủ đề bạn đánh dấu theo dõi.',
        cover_image_url: watchlistRepos.find((x) => x.image_url)?.image_url ?? interestNews.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: 'interests',
        total_interest_count: interestNews.length,
        topic_mix: [
          { label: 'Watchlist Repo', pct: watchlistRepos.length ? 55 : 0, note: `${watchlistRepos.length} repo` },
          { label: 'Tin Quan tâm', pct: watchlistRepos.length ? 45 : 100, note: `${interestNews.length} tin` },
        ].filter((x) => x.pct > 0),
        watchlist_repos: watchlistRepos,
        saved_news: interestNews.slice(0, 8),
        action_shelf: {
          try_this_weekend: watchlistRepos.filter((r) => r.metrics.fit_score >= 70).slice(0, 3).map((r) => ({
            title: r.name,
            badge: `${r.release_tag || 'Repo'} · Fit ${r.metrics.fit_score}`,
            reason: r.summary.slice(0, 140),
            url: r.url,
            image_url: r.image_url,
            motif: r.motif,
          })),
          keep_watching: watchlistRepos.filter((r) => r.metrics.fit_score < 70).slice(0, 3).map((r) => ({
            title: r.name,
            badge: `${r.release_tag || 'Repo'} · +${fmtVi(r.metrics.stars_7d)} ★/7d`,
            reason: r.summary.slice(0, 140),
            url: r.url,
            image_url: r.image_url,
            motif: r.motif,
          })),
        },
        editor_note: 'Chỉ giữ đúng các repo & tin bài bạn đánh dấu Quan tâm.',
      },
    },
  };
}
