import { createHash } from 'node:crypto';
import type {
  NewsMediaType,
  NewsSourceKind,
  NewsTrustLevel,
  NormalizedNewsItem,
} from './types.js';

export interface ClusterableNewsItem extends NormalizedNewsItem {
  id?: string;
  source_name?: string;
  source_kind: NewsSourceKind;
  source_weight: number;
  source_sort_order?: number;
  is_ai_slop?: boolean;
  is_manual?: boolean;
}

export interface ClusterSourceLink {
  title: string;
  url: string;
  source_id: string;
  kind: NewsSourceKind;
  source_name?: string;
  region?: 'intl' | 'vn';
  author?: string | null;
}

export interface NewsClusterDraft {
  id: string;
  region?: 'intl' | 'vn';
  primary_title: string;
  primary_media_type: NewsMediaType;
  hero_image_url: string | null;
  video_embed_url: string | null;
  media_images?: string[];
  media_videos?: Array<{ url: string; title?: string; platform?: string }>;
  items: ClusterableNewsItem[];
  vn_matches: ClusterableNewsItem[];
  vn_match_count: number;
  intl_heat_score: number;
  vn_gap_estimate: number;
  trust_level: NewsTrustLevel;
  is_ai_slop_media: boolean;
  has_manual_item: boolean;
  source_links: ClusterSourceLink[];
}

export interface ClusterNewsOptions {
  similarityThreshold?: number;
  vnWindowHours?: number;
  now?: Date;
  officialSourceIds?: Set<string>;
}

const DEFAULT_SIMILARITY_THRESHOLD = 0.42;
const VN_MATCH_SIMILARITY_THRESHOLD = 0.3;
const DEFAULT_VN_WINDOW_HOURS = 72;
const HOUR_MS = 3_600_000;

const DEFAULT_OFFICIAL_SOURCE_IDS: readonly string[] = [
  'src-openai-news',
  'src-anthropic-news',
  'src-google-deepmind',
  'src-huggingface-blog',
  'src-vercel-blog',
  'src-cloudflare-blog',
];

const OFFICIAL_SOURCE_PREFIXES: readonly string[] = [
  'src-openai',
  'src-anthropic',
  'src-google-deepmind',
  'src-huggingface',
  'src-vercel',
  'src-cloudflare',
];

const STOPWORDS: ReadonlySet<string> = new Set<string>([
  // English
  'the', 'a', 'an', 'for', 'with', 'and', 'or', 'in', 'on', 'of', 'to',
  'is', 'are', 'how', 'why', 'new', 'via', 'from', 'by', 'show', 'ask', 'hn',
  // Vietnamese
  'cua', 'va', 'la', 'cho', 'voi', 'trong', 'tu', 've', 'mot', 'nhung', 'cac', 'duoc', 'khi',
  'của', 'và', 'là', 'cho', 'với', 'trong', 'từ', 'về', 'một', 'những', 'các', 'được', 'khi',
]);

const TECH_TOKENS: ReadonlySet<string> = new Set<string>([
  'ai', 'ml', 'llm', 'agi', 'gpu', 'tpu', 'npu', 'cpu', 'api', 'sdk', 'oss',
  'gpt', 'gpt-4', 'gpt-5', 'qwen', 'mcp', 'llama', 'claude', 'gemini', 'cuda',
  'deepseek', 'mistral', 'grok', 'sora', 'openai', 'anthropic', 'deepmind',
  'huggingface', 'vercel', 'cloudflare', 'rag', 'agent', 'agents', 'diffusion',
  'transformer', 'fine-tune', 'inference', 'benchmark',
]);

const PHRASE_STOP_RE = /\b(?:show|ask)\s+hn\b/giu;
const TOKEN_RE = /[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)*/gu;
const TECH_TAG_RE = /^(?=.*\p{L})(?=.*\p{N})[\p{L}\p{N}.-]+$/u;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function shortHash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 12);
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return '';
  const withoutHash = trimmed.split('#')[0] ?? trimmed;
  const [base, query] = withoutHash.split('?');
  const params = (query ?? '')
    .split('&')
    .filter((part) => part.length > 0 && !part.startsWith('utm_'));
  const withQuery = params.length > 0 ? `${base}?${params.join('&')}` : base;
  return withQuery.replace(/\/+$/, '');
}

function canonicalUrlOf(item: ClusterableNewsItem): string | null {
  const raw = (item.canonical_url || item.url || '').trim();
  if (!raw) return null;
  const normalized = normalizeUrl(raw);
  return normalized.length > 0 ? normalized : null;
}

function publishedAtMs(item: ClusterableNewsItem): number | null {
  if (!item.published_at) return null;
  const parsed = Date.parse(item.published_at);
  return Number.isNaN(parsed) ? null : parsed;
}

function isOfficialSourceId(sourceId: string, officialSourceIds: Set<string>): boolean {
  if (!sourceId) return false;
  if (officialSourceIds.has(sourceId)) return true;
  return OFFICIAL_SOURCE_PREFIXES.some((prefix) => sourceId.startsWith(prefix));
}

function primaryScore(item: ClusterableNewsItem, officialSourceIds: Set<string>): number {
  const manual = item.is_manual === true;
  const official = !manual && isOfficialSourceId(item.source_id, officialSourceIds) ? 1_000 : 0;
  const slopPenalty = item.is_ai_slop === true ? -25 : 0;
  const manualBoost = manual ? 5 : 0;
  const weight = Number.isFinite(item.source_weight) ? Math.max(0, item.source_weight) : 0;
  const engagement = Number.isFinite(item.engagement_score) ? Math.max(0, item.engagement_score) : 0;
  return official + weight * 10 + engagement / 10 + slopPenalty + manualBoost;
}

export function tokenizeHeadline(text: string): Set<string> {
  const tokens = new Set<string>();
  if (typeof text !== 'string' || text.length === 0) return tokens;

  const normalized = text
    .normalize('NFC')
    .toLowerCase()
    .replace(PHRASE_STOP_RE, ' ');

  for (const match of normalized.matchAll(TOKEN_RE)) {
    const token = (match[0] ?? '').replace(/^[-.]+/, '').replace(/[-.]+$/, '');
    if (token.length === 0) continue;
    if (STOPWORDS.has(token)) continue;
    if (token.length < 2 && !TECH_TAG_RE.test(token) && !TECH_TOKENS.has(token)) continue;
    tokens.add(token);
  }

  return tokens;
}

export function computeTitleSimilarity(a: string, b: string): number {
  const tokensA = tokenizeHeadline(a);
  const tokensB = tokenizeHeadline(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection += 1;
  }

  const union = tokensA.size + tokensB.size - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlap = intersection / Math.min(tokensA.size, tokensB.size);

  return clamp01(0.5 * jaccard + 0.5 * overlap);
}

interface WorkingCluster {
  items: ClusterableNewsItem[];
  repTitle: string;
}

function refreshRepresentative(cluster: WorkingCluster, officialSourceIds: Set<string>): void {
  let best = cluster.items[0];
  let bestScore = primaryScore(best, officialSourceIds);
  for (const item of cluster.items) {
    const score = primaryScore(item, officialSourceIds);
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  cluster.repTitle = best.title.trim();
}

function orderItems(
  items: ClusterableNewsItem[],
  officialSourceIds: Set<string>,
): ClusterableNewsItem[] {
  return [...items].sort((left, right) => {
    const scoreDelta =
      primaryScore(right, officialSourceIds) - primaryScore(left, officialSourceIds);
    if (scoreDelta !== 0) return scoreDelta;

    const leftTime = publishedAtMs(left);
    const rightTime = publishedAtMs(right);
    if (leftTime !== null && rightTime !== null && leftTime !== rightTime) {
      return rightTime - leftTime;
    }
    if (leftTime !== null && rightTime === null) return -1;
    if (leftTime === null && rightTime !== null) return 1;

    return left.title.localeCompare(right.title);
  });
}

function pickPrimaryMediaType(
  primary: ClusterableNewsItem,
  ordered: ClusterableNewsItem[],
): NewsMediaType {
  const allVideo = ordered.length > 0 && ordered.every((item) => item.media_type === 'video');
  if (primary.media_type === 'video' || allVideo) return 'video';
  if (primary.media_type === 'social_link') return 'social_link';
  return 'article';
}

function computeRecencyScore(ordered: ClusterableNewsItem[], nowMs: number): number {
  let newestMs: number | null = null;
  for (const item of ordered) {
    const ms = publishedAtMs(item);
    if (ms !== null && (newestMs === null || ms > newestMs)) {
      newestMs = ms;
    }
  }
  if (newestMs === null) return 0.35;
  const ageHours = Math.max(0, (nowMs - newestMs) / HOUR_MS);
  if (ageHours <= 6) return 1.0;
  if (ageHours <= 24) return 0.8;
  if (ageHours <= 48) return 0.55;
  if (ageHours <= 72) return 0.35;
  return 0.2;
}

function computeIntlHeatScore(
  ordered: ClusterableNewsItem[],
  distinctSources: number,
  nowMs: number,
): number {
  const weights = ordered.map((item) =>
    Number.isFinite(item.source_weight) ? Math.max(0, item.source_weight) : 0,
  );
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const maxWeight = weights.length > 0 ? Math.max(...weights) : 0;
  const totalEngagement = ordered.reduce(
    (sum, item) =>
      sum + (Number.isFinite(item.engagement_score) ? Math.max(0, item.engagement_score) : 0),
    0,
  );
  const hasEngagementSignal = ordered.some(
    (item) =>
      item.source_kind === 'hn' ||
      item.source_kind === 'reddit' ||
      (Number.isFinite(item.engagement_score) && item.engagement_score > 0),
  );

  const sourceScore = clamp01(distinctSources / 4);
  const weightScore = clamp01(totalWeight / 6);
  const engagementScore = clamp01(Math.log10(1 + Math.max(0, totalEngagement)) / 3);
  const recencyScore = computeRecencyScore(ordered, nowMs);

  const raw = hasEngagementSignal
    ? 20 + 24 * sourceScore + 16 * weightScore + 32 * engagementScore + 8 * recencyScore
    : 28 + 24 * sourceScore + 28 * clamp01(maxWeight / 1.5) + 20 * recencyScore;
  return clamp(Math.round(raw), 0, 100);
}

function computeVnGapEstimate(intlHeatScore: number, vnMatchCount: number): number {
  const decay =
    vnMatchCount === 0 ? 1 : vnMatchCount === 1 ? 0.55 : vnMatchCount === 2 ? 0.25 : 0.1;
  return clamp(Math.round(intlHeatScore * decay), 0, 100);
}

function buildSourceLinks(
  ordered: ClusterableNewsItem[],
  fallbackTitle: string,
): ClusterSourceLink[] {
  const seen = new Set<string>();
  const links: ClusterSourceLink[] = [];

  for (const item of ordered) {
    const url = (item.canonical_url || item.url || '').trim();
    const title = item.title.trim() || fallbackTitle;
    const key = url.length > 0 ? normalizeUrl(url) : `title:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      title,
      url,
      source_id: item.source_id,
      kind: item.source_kind,
      ...(item.source_name ? { source_name: item.source_name } : {}),
      region: item.region,
      ...(item.author ? { author: item.author } : {}),
    });
  }

  return links;
}

export function clusterNewsItems(
  items: ClusterableNewsItem[],
  options: ClusterNewsOptions = {},
): NewsClusterDraft[] {
  const similarityThreshold = clamp(
    options.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD,
    0,
    1,
  );
  const vnWindowHours = options.vnWindowHours ?? DEFAULT_VN_WINDOW_HOURS;
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const windowMs = Math.max(0, vnWindowHours) * HOUR_MS;

  const officialSourceIds = new Set<string>([
    ...DEFAULT_OFFICIAL_SOURCE_IDS,
    ...(options.officialSourceIds ?? []),
  ]);

  const intlItems: ClusterableNewsItem[] = [];
  const vnItems: ClusterableNewsItem[] = [];
  const seenItemIds = new Set<string>();

  for (const item of items) {
    if (item.id) {
      if (seenItemIds.has(item.id)) continue;
      seenItemIds.add(item.id);
    }

    if (item.region === 'vn') {
      const publishedMs = publishedAtMs(item);
      if (publishedMs === null || publishedMs >= nowMs - windowMs) {
        vnItems.push(item);
      }
      continue;
    }
    intlItems.push(item);
  }

  if (intlItems.length === 0) return [];

  const clusters: WorkingCluster[] = [];
  const urlIndex = new Map<string, number>();

  for (const item of intlItems) {
    const url = canonicalUrlOf(item);
    if (url !== null) {
      const existing = urlIndex.get(url);
      if (existing !== undefined) {
        const cluster = clusters[existing];
        if (cluster && !cluster.items.includes(item)) {
          cluster.items.push(item);
          refreshRepresentative(cluster, officialSourceIds);
        }
        continue;
      }
    }

    const title = item.title.trim();
    let targetIndex = -1;
    if (title.length > 0) {
      for (let index = 0; index < clusters.length; index += 1) {
        const candidate = clusters[index];
        if (!candidate || !candidate.repTitle) continue;
        // Keep video items and article items in separate clusters unless canonical_url matches
        if (candidate.items[0]?.media_type !== item.media_type) continue;
        if (computeTitleSimilarity(title, candidate.repTitle) >= similarityThreshold) {
          targetIndex = index;
          break;
        }
      }
    }

    if (targetIndex === -1) {
      const cluster: WorkingCluster = {
        items: [item],
        repTitle: title,
      };
      clusters.push(cluster);
      if (url !== null) urlIndex.set(url, clusters.length - 1);
      continue;
    }

    const cluster = clusters[targetIndex];
    if (cluster) {
      cluster.items.push(item);
      refreshRepresentative(cluster, officialSourceIds);
      if (url !== null) urlIndex.set(url, targetIndex);
    }
  }

  const drafts: NewsClusterDraft[] = [];

  for (const cluster of clusters) {
    if (cluster.items.length === 0) continue;

    const ordered = orderItems(cluster.items, officialSourceIds);
    const primary = ordered[0];
    const primaryTitle =
      primary.title.trim() || ordered[1]?.title.trim() || 'Untitled story';

    const clusterUrls = new Set<string>();
    for (const item of ordered) {
      const url = canonicalUrlOf(item);
      if (url !== null) clusterUrls.add(url);
    }

    const vnMatches = vnItems.filter((vnItem) => {
      const url = canonicalUrlOf(vnItem);
      if (url !== null && clusterUrls.has(url)) return true;
      return (
        computeTitleSimilarity(vnItem.title, primaryTitle) >= VN_MATCH_SIMILARITY_THRESHOLD
      );
    });

    const distinctSources = new Set<string>();
    for (const item of ordered) {
      if (item.is_manual) continue;
      distinctSources.add(item.source_id);
    }

    const hasOfficialItem = ordered.some(
      (item) => !item.is_manual && isOfficialSourceId(item.source_id, officialSourceIds),
    );
    const trustLevel: NewsTrustLevel = hasOfficialItem
      ? 'official'
      : distinctSources.size >= 2
        ? 'multi_source'
        : 'rumor';

    const intlHeatScore = computeIntlHeatScore(ordered, distinctSources.size, nowMs);
    const vnGapEstimate = computeVnGapEstimate(intlHeatScore, vnMatches.length);

    const primaryMediaType = pickPrimaryMediaType(primary, ordered);
    const heroImageUrl =
      ordered.map((item) => item.thumbnail_url).find((v) => typeof v === 'string' && v.length > 0) ??
      null;
    const videoEmbedUrl =
      ordered.map((item) => item.embed_url).find((v) => typeof v === 'string' && v.length > 0) ??
      null;

    const primaryIsSlop = primary.is_ai_slop === true;
    const allSlop = ordered.every((item) => item.is_ai_slop === true);
    const anyVideoSlop = ordered.some(
      (item) => item.media_type === 'video' && item.is_ai_slop === true,
    );
    const isAiSlopMedia =
      primaryIsSlop || allSlop || (primaryMediaType === 'video' && anyVideoSlop);

    const seed = canonicalUrlOf(primary) ?? primaryTitle.toLowerCase();

    drafts.push({
      id: `clu-${shortHash(seed)}`,
      region: primary.region,
      primary_title: primaryTitle,
      primary_media_type: primaryMediaType,
      hero_image_url: heroImageUrl,
      video_embed_url: videoEmbedUrl,
      items: ordered,
      vn_matches: vnMatches,
      vn_match_count: vnMatches.length,
      intl_heat_score: intlHeatScore,
      vn_gap_estimate: vnGapEstimate,
      trust_level: trustLevel,
      is_ai_slop_media: isAiSlopMedia,
      has_manual_item: ordered.some((item) => item.is_manual === true),
      source_links: buildSourceLinks(ordered, primaryTitle),
    });
  }

  drafts.sort((left, right) => {
    if (left.intl_heat_score !== right.intl_heat_score) {
      return right.intl_heat_score - left.intl_heat_score;
    }
    if (left.vn_match_count !== right.vn_match_count) {
      return right.vn_match_count - left.vn_match_count;
    }
    return left.primary_title.localeCompare(right.primary_title);
  });

  return drafts;
}

const DEFAULT_VN_SIMILARITY_THRESHOLD = 0.45;

export function clusterVnNewsItems(
  items: Array<ClusterableNewsItem & { cluster_id_present?: boolean }>,
  options: { similarityThreshold?: number; now?: Date } = {},
): NewsClusterDraft[] {
  const similarityThreshold = clamp(
    options.similarityThreshold ?? DEFAULT_VN_SIMILARITY_THRESHOLD,
    0,
    1,
  );
  const nowMs = (options.now ?? new Date()).getTime();

  const clusters: WorkingCluster[] = [];
  const urlIndex = new Map<string, number>();

  const orderVn = (list: ClusterableNewsItem[]): ClusterableNewsItem[] =>
    [...list].sort((left, right) => {
      const wLeft = Number.isFinite(left.source_weight) ? left.source_weight : 0;
      const wRight = Number.isFinite(right.source_weight) ? right.source_weight : 0;
      if (wLeft !== wRight) return wRight - wLeft;
      const tLeft = publishedAtMs(left);
      const tRight = publishedAtMs(right);
      if (tLeft !== null && tRight !== null && tLeft !== tRight) return tRight - tLeft;
      if (tLeft !== null && tRight === null) return -1;
      if (tLeft === null && tRight !== null) return 1;
      return left.title.localeCompare(right.title);
    });

  for (const item of items) {
    if (item.cluster_id_present) continue;
    const url = canonicalUrlOf(item);
    if (url !== null) {
      const existing = urlIndex.get(url);
      if (existing !== undefined) {
        const cluster = clusters[existing];
        if (cluster && !cluster.items.includes(item)) {
          cluster.items.push(item);
          cluster.repTitle = orderVn(cluster.items)[0]?.title.trim() ?? cluster.repTitle;
        }
        continue;
      }
    }

    const title = item.title.trim();
    let targetIndex = -1;
    if (title.length > 0) {
      for (let index = 0; index < clusters.length; index += 1) {
        const candidate = clusters[index];
        if (!candidate || !candidate.repTitle) continue;
        if (candidate.items[0]?.media_type !== item.media_type) continue;
        if (computeTitleSimilarity(title, candidate.repTitle) >= similarityThreshold) {
          targetIndex = index;
          break;
        }
      }
    }

    if (targetIndex === -1) {
      clusters.push({ items: [item], repTitle: title });
      if (url !== null) urlIndex.set(url, clusters.length - 1);
      continue;
    }

    const cluster = clusters[targetIndex];
    if (cluster) {
      cluster.items.push(item);
      cluster.repTitle = orderVn(cluster.items)[0]?.title.trim() ?? cluster.repTitle;
      if (url !== null) urlIndex.set(url, targetIndex);
    }
  }

  const drafts: NewsClusterDraft[] = [];
  for (const cluster of clusters) {
    if (cluster.items.length === 0) continue;
    const ordered = orderVn(cluster.items);
    const primary = ordered[0]!;
    const primaryTitle = primary.title.trim() || 'Tin công nghệ Việt Nam';
    const distinctSourceIds = new Set<string>();
    for (const item of ordered) {
      if (!item.is_manual) distinctSourceIds.add(item.source_id);
    }
    const distinctSources = distinctSourceIds.size;
    const maxWeight = Math.max(
      ...ordered.map((item) => (Number.isFinite(item.source_weight) ? Math.max(0, item.source_weight) : 1)),
    );
    const recencyScore = computeRecencyScore(ordered, nowMs);
    const heatScore = clamp(
      Math.round(
        40 +
          maxWeight * 14 +
          Math.min(24, Math.max(0, distinctSources - 1) * 12) +
          recencyScore * 12,
      ),
      0,
      100,
    );
    const seed = canonicalUrlOf(primary) ?? primaryTitle.toLowerCase();
    const heroImageUrl =
      ordered.map((item) => item.thumbnail_url).find((v) => typeof v === 'string' && v.length > 0) ??
      null;
    const videoEmbedUrl =
      ordered.map((item) => item.embed_url).find((v) => typeof v === 'string' && v.length > 0) ??
      null;

    drafts.push({
      id: `clu-vn-${shortHash(seed)}`,
      region: 'vn',
      primary_title: primaryTitle,
      primary_media_type: primary.media_type,
      hero_image_url: heroImageUrl,
      video_embed_url: videoEmbedUrl,
      items: ordered,
      vn_matches: [],
      vn_match_count: 0,
      intl_heat_score: heatScore,
      vn_gap_estimate: 0,
      trust_level: primary.is_manual && distinctSources === 0 ? 'rumor' : 'multi_source',
      is_ai_slop_media: false,
      has_manual_item: ordered.some((item) => item.is_manual === true),
      source_links: buildSourceLinks(ordered, primaryTitle),
    });
  }

  drafts.sort((left, right) => {
    if (left.intl_heat_score !== right.intl_heat_score) {
      return right.intl_heat_score - left.intl_heat_score;
    }
    return left.primary_title.localeCompare(right.primary_title);
  });

  return drafts;
}

export function estimateRawItemHeatScore(
  item: {
    region: 'intl' | 'vn';
    source_kind: NewsSourceKind;
    source_weight: number;
    engagement_score: number;
    published_at: string | null;
  },
  nowMs = Date.now(),
): number {
  const minimal: ClusterableNewsItem = {
    source_id: '',
    source_kind: item.source_kind,
    source_weight: Number.isFinite(item.source_weight) ? item.source_weight : 1,
    external_id: null,
    url: '',
    canonical_url: '',
    title: '',
    summary_raw: '',
    media_type: 'article',
    thumbnail_url: null,
    embed_url: null,
    engagement_score: Number.isFinite(item.engagement_score) ? item.engagement_score : 0,
    region: item.region,
    published_at: item.published_at,
  };

  if (item.region === 'vn') {
    const recencyScore = computeRecencyScore([minimal], nowMs);
    const weight = Math.max(0, minimal.source_weight || 1);
    return clamp(Math.round(40 + weight * 14 + recencyScore * 12), 0, 100);
  }

  return computeIntlHeatScore([minimal], 1, nowMs);
}
