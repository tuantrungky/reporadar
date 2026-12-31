import { z } from 'zod';
import type { AppConfig } from '../../apps/api/src/config.js';
import type { WeeklyDigest, WeeklyDigestNewsItem, WeeklyDigestRepoItem } from './weekly.js';

export type EditorialMotif =
  | 'repo'
  | 'model'
  | 'security'
  | 'policy'
  | 'hardware'
  | 'video'
  | 'mcp'
  | 'interests';

export type WeeklyInfographicTabKey = 'repo' | 'intl' | 'vn' | 'interests';

export interface WeeklyInfographicNewsCard {
  id: string;
  headline: string;
  summary: string;
  takeaway: string;
  category: string;
  trust_level: string;
  source_count: number;
  source_name: string;
  url: string | null;
  importance_score: number;
  key_points: string[];
  tags: string[];
  updated_at: string;
  image_url: string | null;
  motif: EditorialMotif;
}

export interface WeeklyInfographicRepoCard {
  id: string;
  name: string;
  short_name: string;
  category: string;
  domain_category: string;
  url: string;
  release_tag: string | null;
  user_status: string;
  metrics: {
    stars_7d: number;
    fit_score: number;
    stars_1d: number;
    stars: number;
    forks: number;
  };
  tags: string[];
  summary: string;
  image_url: string | null;
  motif: EditorialMotif;
}

export interface WeeklyInfographicStoryArc {
  id: string;
  step: string;
  theme: string;
  title: string;
  narrative: string;
  pull_quote: string;
  stat: string;
  stat_label: string;
  image_url: string | null;
  motif: EditorialMotif;
  stories: Array<{
    id: string;
    headline: string;
    source_name: string;
    trust_level: string;
    importance_score: number;
    url: string | null;
  }>;
}

export interface WeeklyInfographicExplainer {
  id: string;
  tag: string;
  title: string;
  what_happened: string;
  why_it_matters: string;
  impact_on_you: string;
  contrast_left: { label: string; value: string };
  contrast_right: { label: string; value: string };
  source_note: string;
  motif: EditorialMotif;
}

export interface WeeklyInfographicSnapshot {
  schema_version: 1;
  generated_at: string;
  generated_by: 'deterministic' | 'strata';
  model: string | null;
  period: {
    days: number;
    from: string;
    to: string;
    label: string;
  };
  health_metrics: WeeklyDigest['health_metrics'];
  trending_tags: Array<{ tag: string; count: number }>;
  editions: {
    repo: {
      template: 'repo';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; delta: string; note: string }>;
      story_arcs: WeeklyInfographicStoryArc[];
      items: WeeklyInfographicRepoCard[];
      editor_note: string;
    };
    intl: {
      template: 'news';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; note: string }>;
      topic_share: Array<{ label: string; pct: number }>;
      story_arcs: WeeklyInfographicStoryArc[];
      articles: WeeklyInfographicNewsCard[];
      quick_explainers: WeeklyInfographicExplainer[];
      editor_note: string;
    };
    vn: {
      template: 'news';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; note: string }>;
      topic_share: Array<{ label: string; pct: number }>;
      story_arcs: WeeklyInfographicStoryArc[];
      articles: WeeklyInfographicNewsCard[];
      quick_explainers: WeeklyInfographicExplainer[];
      editor_note: string;
    };
    interests: {
      template: 'interests';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      total_interest_count: number;
      topic_mix: Array<{ label: string; pct: number; note: string }>;
      watchlist_repos: WeeklyInfographicRepoCard[];
      saved_news: WeeklyInfographicNewsCard[];
      action_shelf: {
        try_this_weekend: Array<{ title: string; badge: string; reason: string; url: string | null; image_url: string | null; motif: EditorialMotif }>;
        keep_watching: Array<{ title: string; badge: string; reason: string; url: string | null; image_url: string | null; motif: EditorialMotif }>;
      };
      editor_note: string;
    };
  };
}

export const WeeklyInfographicSnapshotSchema = z.object({
  schema_version: z.literal(1),
  generated_at: z.string(),
  generated_by: z.enum(['deterministic', 'strata']),
  model: z.string().nullable(),
  period: z.object({
    days: z.number(),
    from: z.string(),
    to: z.string(),
    label: z.string(),
  }),
  health_metrics: z.object({
    total_published_news: z.number(),
    intl_count: z.number(),
    vn_count: z.number(),
    pending_count: z.number(),
    hidden_count: z.number(),
    interest_count: z.number(),
    repos_seen_count: z.number(),
  }),
  trending_tags: z.array(z.object({ tag: z.string(), count: z.number() })),
  editions: z.object({
    repo: z.any(),
    intl: z.any(),
    vn: z.any(),
    interests: z.any(),
  }),
});

export function inferEditorialMotif(text: string, category?: string): EditorialMotif {
  const hay = `${category ?? ''} ${text ?? ''}`.toLowerCase();
  if (/video|youtube|phim|clip|media|dubbing|voice|audio|film/.test(hay)) return 'video';
  if (/luật|chính sách|nghị định|policy|sàn|tài chính|châu âu|quốc gia/.test(hay)) return 'policy';
  if (/bảo mật|mật mã|pentest|sandbox|security|hack|lỗ hổng|red team|crypto|cấp phép/.test(hay)) return 'security';
  if (/chip|lượng tử|laptop|phần cứng|gpu|bán dẫn|hardware|robot|iot|wifi/.test(hay)) return 'hardware';
  if (/mcp|context|memory|router|rag|index|symbol/.test(hay)) return 'mcp';
  if (/model|claude|gpt|gemini|llm|opus|sonnet|benchmark|eval|research|science/.test(hay)) return 'model';
  return 'repo';
}

function shortRepoName(fullName: string): string {
  const parts = fullName.split('/');
  return parts.length === 2 ? parts[1]! : fullName;
}

function fmtShortDate(iso: string): string {
  const d = iso.slice(0, 10);
  const parts = d.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : d;
}

function formatVi(n: number): string {
  return Math.round(n).toLocaleString('vi-VN');
}

function mapRepoCard(r: WeeklyDigestRepoItem): WeeklyInfographicRepoCard {
  const motif = inferEditorialMotif(`${r.full_name} ${r.description} ${r.tldr}`, r.category);
  return {
    id: r.full_name,
    name: r.full_name,
    short_name: shortRepoName(r.full_name),
    category: r.artifact_type || 'Product candidate',
    domain_category: r.category || '',
    url: r.github_url,
    release_tag: r.latest_release_tag,
    user_status: r.user_status,
    metrics: {
      stars_7d: r.stars_7d,
      fit_score: r.fit_score ?? 0,
      stars_1d: r.stars_1d,
      stars: r.stars,
      forks: r.forks,
    },
    tags: r.compatibility_tags.slice(0, 6),
    summary: (r.tldr || r.description || '').slice(0, 260),
    image_url: r.preview_image_url || null,
    motif,
  };
}

function mapNewsCard(n: WeeklyDigestNewsItem): WeeklyInfographicNewsCard {
  const motif = inferEditorialMotif(`${n.headline_vi} ${n.summary_vi}`, n.category);
  return {
    id: n.id,
    headline: n.headline_vi,
    summary: n.summary_vi,
    takeaway: n.takeaway_vi || '',
    category: n.category || 'AI',
    trust_level: n.trust_level || 'multi_source',
    source_count: n.source_count || 1,
    source_name: n.source_name || 'RepoRadar',
    url: n.source_url,
    importance_score: n.importance_score,
    key_points: n.key_points || [],
    tags: n.tags || [],
    updated_at: n.updated_at,
    image_url: n.hero_image_url || null,
    motif,
  };
}

function computeTopicShare(items: WeeklyInfographicNewsCard[]): Array<{ label: string; pct: number }> {
  if (items.length === 0) return [{ label: 'Chưa có dữ liệu', pct: 100 }];
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = item.category || 'AI';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = sorted.reduce((s, [, c]) => s + c, 0) || 1;
  let remaining = 100;
  return sorted.map(([label, c], idx) => {
    const pct = idx === sorted.length - 1 ? remaining : Math.max(1, Math.round((c / total) * 100));
    remaining -= pct;
    return { label, pct: Math.max(0, pct) };
  });
}

function buildNewsArcs(
  items: WeeklyInfographicNewsCard[],
  prefix: string,
): WeeklyInfographicStoryArc[] {
  if (items.length === 0) return [];
  const groups = new Map<string, WeeklyInfographicNewsCard[]>();
  for (const item of items) {
    const key = item.category || 'AI';
    const arr = groups.get(key) ?? [];
    arr.push(item);
    groups.set(key, arr);
  }
  const topGroups = [...groups.entries()]
    .sort((a, b) => b[1][0]!.importance_score - a[1][0]!.importance_score || b[1].length - a[1].length)
    .slice(0, 3);

  return topGroups.map(([cat, list], idx) => {
    const lead = list[0]!;
    const bestImg = list.find((x) => x.image_url)?.image_url ?? null;
    return {
      id: `${prefix}-arc-${idx + 1}`,
      step: String(idx + 1).padStart(2, '0'),
      theme: cat,
      title: lead.headline,
      narrative: list
        .slice(0, 2)
        .map((x) => x.summary)
        .filter(Boolean)
        .join(' '),
      pull_quote: lead.takeaway || lead.summary,
      stat: `${lead.importance_score}/100`,
      stat_label: `${list.length} cụm tin · ${lead.source_name}`,
      image_url: bestImg,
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

function buildQuickExplainers(items: WeeklyInfographicNewsCard[], prefix: string): WeeklyInfographicExplainer[] {
  return items.slice(0, 3).map((item, idx) => ({
    id: `${prefix}-ex-${idx + 1}`,
    tag: 'ĐỌC NHANH 60S',
    title: item.headline,
    what_happened: item.summary,
    why_it_matters:
      item.key_points[0] || `Điểm đáng chú ý ${item.importance_score}/100 từ ${item.source_count} nguồn trong nhóm ${item.category}.`,
    impact_on_you:
      item.takeaway || 'Mở nguồn gốc để đánh giá mức độ phù hợp với công việc hiện tại của bạn.',
    contrast_left: { label: 'Phân loại', value: item.category },
    contrast_right: { label: 'Độ tin cậy', value: item.trust_level === 'official' ? 'Chính thức' : item.trust_level === 'multi_source' ? 'Đa nguồn' : 'Tin nhanh' },
    source_note: `${item.source_name} · Điểm ${item.importance_score}/100`,
    motif: item.motif,
  }));
}

export function buildDeterministicWeeklyInfographic(digest: WeeklyDigest): WeeklyInfographicSnapshot {
  const fromLabel = fmtShortDate(digest.period.from);
  const toLabel = fmtShortDate(digest.period.to);
  const year = digest.period.to.slice(0, 4);
  const periodLabel = `${fromLabel}–${toLabel}/${year}`;

  const repoCards = digest.top_repos.map(mapRepoCard);
  const watchlistCards = digest.watchlist_repos.map(mapRepoCard);
  const intlCards = digest.top_intl_news.map(mapNewsCard);
  const vnCards = digest.top_vn_news.map(mapNewsCard);
  const interestNewsCards = digest.top_interest_news.map(mapNewsCard);

  const totalStars7d = repoCards.reduce((s, r) => s + r.metrics.stars_7d, 0);
  const totalStars1d = repoCards.reduce((s, r) => s + r.metrics.stars_1d, 0);
  const scoredRepos = repoCards.filter((r) => r.metrics.fit_score > 0);
  const avgFit = scoredRepos.length
    ? (scoredRepos.reduce((s, r) => s + r.metrics.fit_score, 0) / scoredRepos.length).toFixed(1).replace('.', ',')
    : '—';
  const topFit = [...scoredRepos].sort((a, b) => b.metrics.fit_score - a.metrics.fit_score)[0];
  const topVelocity = [...repoCards].sort((a, b) => b.metrics.stars_7d - a.metrics.stars_7d)[0];

  // Repo story arcs grouped by artifact_type
  const repoGroups = new Map<string, WeeklyInfographicRepoCard[]>();
  for (const r of repoCards) {
    const arr = repoGroups.get(r.category) ?? [];
    arr.push(r);
    repoGroups.set(r.category, arr);
  }
  const repoArcs: WeeklyInfographicStoryArc[] = [...repoGroups.entries()]
    .slice(0, 4)
    .map(([cat, list], idx) => {
      const lead = list[0]!;
      const sum7d = list.reduce((s, x) => s + x.metrics.stars_7d, 0);
      return {
        id: `repo-arc-${idx + 1}`,
        step: String(idx + 1).padStart(2, '0'),
        theme: cat,
        title: `${lead.short_name} dẫn đầu nhóm ${cat}`,
        narrative: lead.summary || `Ghi nhận ${list.length} repo thuộc nhóm ${cat} trong tuần.`,
        pull_quote: `${list.length} repo cộng thêm +${formatVi(sum7d)} sao trong 7 ngày.`,
        stat: `+${formatVi(sum7d)}`,
        stat_label: `sao 7d của ${list.length} repo nhóm ${cat}`,
        image_url: lead.image_url,
        motif: lead.motif,
        stories: list.slice(0, 3).map((x) => ({
          id: x.id,
          headline: `${x.name} (${x.release_tag || 'No tag'} · Fit ${x.metrics.fit_score})`,
          source_name: `+${formatVi(x.metrics.stars_7d)} ★/7d`,
          trust_level: x.user_status === 'watchlist' ? 'official' : 'multi_source',
          importance_score: x.metrics.fit_score,
          url: x.url,
        })),
      };
    });

  // Interests topic mix
  const mixCounts = new Map<string, { count: number; sample: string }>();
  for (const r of watchlistCards) {
    const key = r.category || 'Watchlist';
    const cur = mixCounts.get(key) ?? { count: 0, sample: r.short_name };
    mixCounts.set(key, { count: cur.count + 1, sample: cur.sample });
  }
  for (const n of interestNewsCards) {
    const key = n.category || 'Tin lưu';
    const cur = mixCounts.get(key) ?? { count: 0, sample: n.source_name };
    mixCounts.set(key, { count: cur.count + 1, sample: cur.sample });
  }
  const mixSorted = [...mixCounts.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 4);
  const mixTotal = mixSorted.reduce((s, [, v]) => s + v.count, 0) || 1;
  let mixRem = 100;
  const topicMix = mixSorted.length
    ? mixSorted.map(([label, v], i) => {
        const pct = i === mixSorted.length - 1 ? mixRem : Math.max(1, Math.round((v.count / mixTotal) * 100));
        mixRem -= pct;
        return { label, pct: Math.max(0, pct), note: v.sample };
      })
    : [{ label: 'Chưa có mục theo dõi', pct: 100, note: 'Đánh dấu Quan tâm hoặc Watchlist' }];

  const tryList = watchlistCards
    .filter((r) => r.metrics.fit_score >= 70)
    .slice(0, 3)
    .map((r) => ({
      title: r.name,
      badge: `${r.release_tag || 'Repo'} · Fit ${r.metrics.fit_score}`,
      reason: r.summary.slice(0, 140) || `Tăng +${formatVi(r.metrics.stars_7d)} sao trong 7 ngày.`,
      url: r.url,
      image_url: r.image_url,
      motif: r.motif,
    }));
  const watchList = watchlistCards
    .filter((r) => r.metrics.fit_score < 70)
    .slice(0, 3)
    .map((r) => ({
      title: r.name,
      badge: `${r.release_tag || 'Repo'} · +${formatVi(r.metrics.stars_7d)} ★/7d`,
      reason: r.summary.slice(0, 140) || 'Giữ theo dõi cập nhật phát hành mới.',
      url: r.url,
      image_url: r.image_url,
      motif: r.motif,
    }));

  const intlLead = intlCards[0];
  const vnLead = vnCards[0];

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    generated_by: 'deterministic',
    model: null,
    period: {
      days: digest.period.days,
      from: digest.period.from,
      to: digest.period.to,
      label: periodLabel,
    },
    health_metrics: digest.health_metrics,
    trending_tags: digest.trending_tags,
    editions: {
      repo: {
        template: 'repo',
        tab_label: 'Repo',
        eyebrow: `REPO TUẦN · ${periodLabel}`,
        headline: topFit
          ? `${digest.health_metrics.repos_seen_count} repo hoạt động, ${topFit.short_name} dẫn đầu Fit ${topFit.metrics.fit_score}`
          : `${digest.health_metrics.repos_seen_count} repo hoạt động trong tuần`,
        lead: topVelocity
          ? `${repoCards.length} repo nổi bật cộng thêm +${formatVi(totalStars7d)} sao trong 7 ngày. Tốc độ tăng nhanh nhất là ${topVelocity.name} (+${formatVi(topVelocity.metrics.stars_7d)} ★/7d).`
          : `Tổng hợp số liệu repo từ RepoRadar giai đoạn ${periodLabel}.`,
        cover_image_url: topVelocity?.image_url ?? topFit?.image_url ?? null,
        cover_motif: 'repo',
        kpis: [
          { id: 'rk1', label: 'Repo hoạt động', value: `${digest.health_metrics.repos_seen_count}`, delta: `Giai đoạn ${digest.period.days} ngày`, note: 'Dữ liệu thật từ SQLite' },
          { id: 'rk2', label: 'Sao tăng 7d (top)', value: `+${formatVi(totalStars7d)}`, delta: `+${formatVi(totalStars1d)} trong 24h`, note: `Tính trên ${repoCards.length} repo đầu` },
          { id: 'rk3', label: 'Điểm Fit TB', value: avgFit, delta: topFit ? `Đỉnh: ${topFit.short_name} (${topFit.metrics.fit_score})` : 'Chưa có phân tích', note: 'Thang 0–100 theo stack' },
          { id: 'rk4', label: 'Đang lưu Watchlist', value: `${watchlistCards.length}`, delta: `${watchlistCards.filter((w) => w.release_tag).length} có release tag`, note: 'Theo dõi riêng của bạn' },
        ],
        story_arcs: repoArcs,
        items: repoCards,
        editor_note: `Bản tổng hợp tự động từ ${digest.health_metrics.repos_seen_count} repo trong ${digest.period.days} ngày gần nhất. Bấm "Biên tập AI" trên NAS để Strata viết mạch chuyện sâu hơn.`,
      },
      intl: {
        template: 'news',
        tab_label: 'Quốc Tế',
        eyebrow: `QUỐC TẾ · ${periodLabel}`,
        headline: intlLead?.headline || `Điểm tin Quốc Tế (${digest.health_metrics.intl_count} tin)`,
        lead: intlLead?.summary || `Tổng hợp ${digest.health_metrics.intl_count} cụm tin Quốc Tế đã xuất bản trong ${digest.period.days} ngày qua.`,
        cover_image_url: intlCards.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: intlLead?.motif ?? 'model',
        kpis: [
          { id: 'ik1', label: 'Tin Quốc tế xuất bản', value: `${digest.health_metrics.intl_count}`, note: periodLabel },
          { id: 'ik2', label: 'Tin chính thức', value: `${intlCards.filter((x) => x.trust_level === 'official').length}/${intlCards.length}`, note: 'Trong nhóm nổi bật' },
          { id: 'ik3', label: 'Điểm cao nhất', value: intlLead ? `${intlLead.importance_score}/100` : '—', note: intlLead?.category || '' },
          { id: 'ik4', label: 'Số nguồn tối đa', value: intlCards.length ? `${Math.max(...intlCards.map((x) => x.source_count))} nguồn` : '—', note: 'Đa nguồn kiểm chứng' },
        ],
        topic_share: computeTopicShare(intlCards),
        story_arcs: buildNewsArcs(intlCards, 'intl'),
        articles: intlCards,
        quick_explainers: buildQuickExplainers(intlCards, 'intl'),
        editor_note: `Tập hợp ${digest.health_metrics.intl_count} tin Quốc Tế đã xuất bản trong kỳ ${periodLabel}. Ưu tiên ảnh thật từ nguồn, tự rơi về minh họa SVG theo theme khi nguồn thiếu ảnh.`,
      },
      vn: {
        template: 'news',
        tab_label: 'Việt Nam',
        eyebrow: `VIỆT NAM · ${periodLabel}`,
        headline: vnLead?.headline || `Điểm tin Việt Nam (${digest.health_metrics.vn_count} tin)`,
        lead: vnLead?.summary || `Tổng hợp ${digest.health_metrics.vn_count} cụm tin công nghệ Việt Nam đã xuất bản trong ${digest.period.days} ngày qua.`,
        cover_image_url: vnCards.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: vnLead?.motif ?? 'hardware',
        kpis: [
          { id: 'vk1', label: 'Tin Việt Nam xuất bản', value: `${digest.health_metrics.vn_count}`, note: periodLabel },
          { id: 'vk2', label: 'Tin chọn lọc vào số', value: `${vnCards.length}`, note: 'Xếp theo điểm quan trọng' },
          { id: 'vk3', label: 'Điểm cao nhất', value: vnLead ? `${vnLead.importance_score}/100` : '—', note: vnLead?.category || '' },
          { id: 'vk4', label: 'Đa nguồn xác nhận', value: `${vnCards.filter((x) => x.source_count >= 2).length}`, note: 'Trong nhóm nổi bật' },
        ],
        topic_share: computeTopicShare(vnCards),
        story_arcs: buildNewsArcs(vnCards, 'vn'),
        articles: vnCards,
        quick_explainers: buildQuickExplainers(vnCards, 'vn'),
        editor_note: `Tập hợp ${digest.health_metrics.vn_count} tin Việt Nam trong kỳ ${periodLabel}, nhấn mạnh góc nhìn ứng dụng và tác động thực tế.`,
      },
      interests: {
        template: 'interests',
        tab_label: 'Quan tâm',
        eyebrow: `BẢN TIN RIÊNG · ${periodLabel}`,
        headline: `Bạn đang theo dõi ${watchlistCards.length} repo & ${digest.health_metrics.interest_count} mục tin`,
        lead: `Tổng hợp ngắn gọn những biến động trên danh sách Watchlist và các tin bài bạn đã đánh dấu Quan tâm trong kỳ ${periodLabel}.`,
        cover_image_url: watchlistCards.find((x) => x.image_url)?.image_url ?? interestNewsCards.find((x) => x.image_url)?.image_url ?? null,
        cover_motif: 'interests',
        total_interest_count: digest.health_metrics.interest_count,
        topic_mix: topicMix,
        watchlist_repos: watchlistCards,
        saved_news: interestNewsCards,
        action_shelf: {
          try_this_weekend: tryList,
          keep_watching: watchList,
        },
        editor_note: 'Bản tin Quan tâm chỉ giữ đúng những mục bạn đã lưu để đọc nhanh cuối tuần — không trộn tin đại trà.',
      },
    },
  };
}

export async function enrichWeeklyInfographicWithStrata(
  digest: WeeklyDigest,
  config: Pick<AppConfig, 'strataBaseUrl' | 'strataModel' | 'strataReadTimeoutMs'>,
  options: {
    tabs?: WeeklyInfographicTabKey[];
    previousSnapshot?: WeeklyInfographicSnapshot | null;
  } = {},
): Promise<WeeklyInfographicSnapshot> {
  const base = buildDeterministicWeeklyInfographic(digest);
  const allTabs: WeeklyInfographicTabKey[] = ['repo', 'intl', 'vn', 'interests'];
  const selectedTabs: WeeklyInfographicTabKey[] =
    options.tabs && options.tabs.length > 0
      ? Array.from(new Set(options.tabs.filter((t) => allTabs.includes(t))))
      : allTabs;

  // Preserve previous AI-edited prose for tabs that were not selected in this run
  if (options.previousSnapshot?.editions) {
    for (const tab of allTabs) {
      if (selectedTabs.includes(tab)) continue;
      const prevTab = options.previousSnapshot.editions[tab];
      if (!prevTab) continue;
      if (typeof prevTab.headline === 'string' && prevTab.headline.trim()) {
        base.editions[tab].headline = prevTab.headline;
      }
      if (typeof prevTab.lead === 'string' && prevTab.lead.trim()) {
        base.editions[tab].lead = prevTab.lead;
      }
      if (typeof prevTab.editor_note === 'string' && prevTab.editor_note.trim()) {
        base.editions[tab].editor_note = prevTab.editor_note;
      }
    }
  }

  const baseUrl = (config.strataBaseUrl || '').trim().replace(/\/+$/, '');
  const model = (config.strataModel || '').trim();
  if (!baseUrl || !model) return base;

  const compactContext: Record<string, unknown> = {
    period: base.period.label,
  };
  const schemaShape: Record<string, { headline: string; lead: string; editor_note: string }> = {};
  const tabProseSpec = { headline: '<=60 chars', lead: '2 câu', editor_note: '1-2 câu' };

  if (selectedTabs.includes('repo')) {
    compactContext.repo_top = base.editions.repo.items.slice(0, 8).map((r) => ({
      name: r.name,
      stars_7d: r.metrics.stars_7d,
      fit: r.metrics.fit_score,
      rel: r.release_tag,
      summary: r.summary.slice(0, 140),
    }));
    schemaShape.repo = tabProseSpec;
  }
  if (selectedTabs.includes('intl')) {
    compactContext.intl_top = base.editions.intl.articles.slice(0, 7).map((n) => ({
      headline: n.headline,
      cat: n.category,
      score: n.importance_score,
      summary: n.summary.slice(0, 180),
      takeaway: n.takeaway.slice(0, 120),
    }));
    schemaShape.intl = tabProseSpec;
  }
  if (selectedTabs.includes('vn')) {
    compactContext.vn_top = base.editions.vn.articles.slice(0, 7).map((n) => ({
      headline: n.headline,
      cat: n.category,
      score: n.importance_score,
      summary: n.summary.slice(0, 180),
      takeaway: n.takeaway.slice(0, 120),
    }));
    schemaShape.vn = tabProseSpec;
  }
  if (selectedTabs.includes('interests')) {
    compactContext.interests_top = {
      watchlist: base.editions.interests.watchlist_repos.slice(0, 5).map((r) => r.name),
      saved_news: base.editions.interests.saved_news.slice(0, 6).map((n) => n.headline),
    };
    schemaShape.interests = tabProseSpec;
  }

  const controller = new AbortController();
  const timeoutMs = Math.min(90_000, Math.max(15_000, config.strataReadTimeoutMs || 60_000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.25,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Return ONLY valid raw JSON. Write crisp, natural Vietnamese magazine prose strictly grounded in the provided facts. Never invent numbers or claims.',
          },
          {
            role: 'user',
            content: `Dựa CHỈ vào dữ liệu thật dưới đây, viết lời dẫn tạp chí ngắn gọn cho RepoRadar Weekly (${base.period.label}) cho các mục: ${selectedTabs.join(', ')}:\n${JSON.stringify(compactContext)}\n\nTrả về JSON:\n${JSON.stringify(schemaShape)}`,
          },
        ],
      }),
    });
    if (!res.ok) return base;
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = json.choices?.[0]?.message?.content;
    if (!content) return base;
    const parsed = JSON.parse(content) as Record<string, { headline?: string; lead?: string; editor_note?: string }>;

    const applyProse = (target: { headline: string; lead: string; editor_note: string }, patch?: { headline?: string; lead?: string; editor_note?: string }) => {
      if (!patch) return;
      if (typeof patch.headline === 'string' && patch.headline.trim().length > 6) target.headline = patch.headline.trim();
      if (typeof patch.lead === 'string' && patch.lead.trim().length > 10) target.lead = patch.lead.trim();
      if (typeof patch.editor_note === 'string' && patch.editor_note.trim().length > 10) target.editor_note = patch.editor_note.trim();
    };

    for (const tab of selectedTabs) {
      applyProse(base.editions[tab], parsed[tab]);
    }
    base.generated_by = 'strata';
    base.model = model;
    base.generated_at = new Date().toISOString();
    return base;
  } catch {
    return base;
  } finally {
    clearTimeout(timer);
  }
}

export async function publishWeeklySnapshotToVercel(
  snapshot: WeeklyInfographicSnapshot,
  publishUrl: string,
  publishToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  const target = publishUrl.trim();
  const token = publishToken.trim();
  if (!target || !token) return { ok: false, error: 'Chưa cấu hình Vercel Publish URL/Token' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchImpl(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ kind: 'weekly', snapshot }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối Vercel' };
  } finally {
    clearTimeout(timer);
  }
}
