/**
 * GoodAIList Daily Radar — shared news domain types.
 * Zero dependencies, strict TypeScript, ESM.
 */

export type NewsSourceKind = 'rss' | 'hn' | 'reddit' | 'youtube' | 'vn_rss' | 'manual';

export type NewsRegion = 'intl' | 'vn';

export type NewsMediaType = 'article' | 'video' | 'social_link';

export type NewsTrustLevel = 'official' | 'multi_source' | 'rumor';

export type NewsClusterStatus = 'published' | 'hidden' | 'pending';

/** Row shape of the SQLite `news_sources` table. */
export interface NewsSourceRecord {
  id: string;
  name: string;
  kind: NewsSourceKind;
  url: string;
  channel_id: string | null;
  weight: number;
  sort_order?: number;
  max_items_per_run?: number;
  enabled: number;
  region: NewsRegion;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}

/** Minimal source projection required by feed fetchers. */
export type NewsSourceRef = Pick<NewsSourceRecord, 'id' | 'kind' | 'region' | 'url'>;

/** Normalized, source-agnostic news item produced by every fetcher. */
export interface NormalizedNewsItem {
  source_id: string;
  external_id: string | null;
  url: string;
  canonical_url: string;
  title: string;
  summary_raw: string;
  author?: string | null;
  media_type: NewsMediaType;
  thumbnail_url: string | null;
  embed_url: string | null;
  engagement_score: number;
  region: NewsRegion;
  published_at: string | null;
}
