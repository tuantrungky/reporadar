export type UserStatus = 'unread' | 'read' | 'watchlist' | 'ignored';
export type ReleaseStatus = 'new' | 'new_release' | 'unchanged' | 'no_release';
export type TabKey =
  | 'new_today'
  | 'new_release'
  | 'fit_high'
  | 'unread'
  | 'watchlist'
  | 'all'
  | 'ignored';

export interface RepoSummary {
  id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  license: string;
  latest_release_tag: string | null;
  release_status: ReleaseStatus;
  user_status: UserStatus;
  rank: number;
  rank_delta: number;
  stars: number;
  stars_1d: number;
  stars_1d_pct: number;
  stars_7d: number;
  stars_7d_pct: number;
  forks: number;
  is_new_badge: boolean;
  first_seen_at: string;
  last_seen_at: string;
  relevance_score: number;
  tldr: string;
  compatibility_tags: string[];
  risk_flags: string[];
  latest_analysis_mode: string | null;
  latest_analysis_engine: string | null;
  latest_analysis_at: string | null;
}

export interface RepoSnapshot {
  id: string;
  repo_id: string;
  sync_run_id: string | null;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_1d_pct: number;
  stars_7d: number;
  stars_7d_pct: number;
  forks: number;
  captured_at: string;
}

export interface RepoAnalysisStructured {
  tldr: string;
  quick_info: {
    author_or_org: string;
    stars: number;
    stars_1d: number;
    stars_7d: number;
    forks: number;
    license: string;
    latest_release: string | null;
    activity_level: string;
    platforms: string[];
  };
  architecture_and_features: {
    overview: string;
    key_modules: Array<{ path: string; role: string }>;
    core_mechanisms: string[];
  };
  setup_and_structure: {
    directory_tree: string;
    windows_antigravity_cmd: string | null;
    linux_cli_cmd: string | null;
    antigravity_prompt: string;
  };
  release_delta: {
    version: string | null;
    summary: string;
    highlights: string[];
  };
  risks_and_trust: {
    flags: string[];
    details: string[];
  };
  workflow_fit: {
    score: number;
    recommendation: 'install' | 'watch' | 'skip';
    targets: Array<{ target: string; fit: 'high' | 'medium' | 'low' | 'none'; note: string }>;
    rationale: string;
  };
  compatibility_tags: string[];
  usefulness_summary?: {
    what_it_does: string;
    why_useful: string;
    practical_use_cases: string[];
  };
  ecosystem_relation?: {
    duplicates_or_overlaps: Array<{ repo: string; reason: string }>;
    combine_with: Array<{ target: string; how: string }>;
    upgrade_opportunity: string;
  };
  raw_metadata_snapshot?: {
    homepage?: string | null;
    default_branch?: string;
    open_issues?: number;
    language?: string | null;
    topics?: string[];
    pushed_at?: string | null;
    manifest_name?: string | null;
    root_entries?: string[];
  };
  markdown_vi: string;
}

export interface RepoAnalysis {
  id: string;
  repo_id: string;
  mode: 'full' | 'delta' | 'deep';
  engine: string;
  release_tag: string | null;
  relevance_score: number;
  tldr: string;
  compatibility_tags: string[];
  risk_flags: string[];
  structured: RepoAnalysisStructured;
  markdown_vi: string;
  created_at: string;
}

export interface AnalysisJob {
  id: string;
  repo_id: string;
  engine: string;
  mode: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface QueueJobWithRepo extends AnalysisJob {
  repo_full_name: string;
  relevance_score?: number | null;
}

export interface ActiveQueueSnapshot {
  active_count: number;
  running_job: QueueJobWithRepo | null;
  queued_jobs: QueueJobWithRepo[];
  recently_completed: QueueJobWithRepo[];
}

export interface RepoDetailResponse {
  repo: Omit<
    RepoSummary,
    | 'relevance_score'
    | 'tldr'
    | 'compatibility_tags'
    | 'risk_flags'
    | 'latest_analysis_mode'
    | 'latest_analysis_engine'
    | 'latest_analysis_at'
  >;
  analyses: RepoAnalysis[];
  snapshots: RepoSnapshot[];
  jobs: AnalysisJob[];
}

export interface ReposListResponse {
  items: RepoSummary[];
  counts: Record<TabKey, number>;
  filter_options: {
    artifact_types: string[];
    layers: string[];
    dates: string[];
  };
}

export interface HealthServiceItem {
  key: string;
  name: string;
  status: 'ok' | 'mock' | 'degraded' | 'offline';
  detail: string;
  latency_ms?: number;
  meta?: Record<string, string | number | boolean>;
}

export interface HealthResponse {
  ok: boolean;
  bridge_mode: 'mock' | 'http';
  auth_mode: string;
  tz: string;
  sync_cron: string;
  schedule_times?: string[];
  max_analyses_per_run?: number;
  storage?: {
    db_bytes: number;
    db_wal_bytes: number;
    backup_count: number;
    latest_backup_date: string | null;
  };
  integrations?: Array<{
    key: string;
    name: string;
    enabled: boolean;
    configured: boolean;
    detail: string;
  }>;
  ui_flags?: UiFlags;
  services: HealthServiceItem[];
}

export interface UiFlags {
  widget_utility: boolean;
  widget_ticker: boolean;
  footer_donate: boolean;
  footer_shoutout: boolean;
  shoutout_telegram_enabled?: boolean;
  shoutout_telegram_max_per_hour?: number;
  updated_at?: string;
}

export interface SyncRun {
  id: string;
  trigger: string;
  status: string;
  scanned_count: number;
  new_count: number;
  new_release_count: number;
  unchanged_count: number;
  error_count: number;
  github_quota_remaining: number | null;
  notes: string;
  started_at: string;
  finished_at: string | null;
}

export interface DirectoryItem {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_1d_pct: number;
  stars_7d: number;
  stars_7d_pct: number;
  forks: number;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  created_date: string;
  updated_date: string;
  is_new_badge: boolean;
  source: string;
  fetched_at: string;
  in_radar: boolean;
  repo_id: string | null;
  user_status: UserStatus | null;
  fit_score: number | null;
  latest_release_tag: string | null;
  release_status: ReleaseStatus | null;
  analysis_count: number;
  has_new_release: boolean;
}

export interface DirectoryResponse {
  items: DirectoryItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  source: 'live' | 'fixture' | string;
  fetchedAt: string | null;
  facets: {
    artifactTypes: string[];
    layers: string[];
    categories: string[];
    countries: string[];
  };
}

export interface SecretStatus {
  isSet: boolean;
  masked: string | null;
  source: 'db' | 'env' | 'none';
}

export type DirectoryEndpointKind = 'goodaistack_html' | 'goodailist_json' | 'auto';

export interface DirectoryEndpointConfig {
  id: string;
  name: string;
  url: string;
  kind: DirectoryEndpointKind;
  enabled: boolean;
}

export interface TestDirectoryEndpointResult {
  ok: boolean;
  latencyMs: number;
  detectedKind: 'goodaistack_html' | 'goodailist_json' | null;
  repoCount: number;
  sampleTop3: string[];
  message: string;
  detail: string;
}

export interface PublicSettingsResponse {
  values: {
    GOODAILIST_MAX_PAGES: number;
    GOODAILIST_INCLUDE_NEW_ONLY: boolean;
    GOODAILIST_MIN_REPOS: number;
    DIRECTORY_ENDPOINTS?: DirectoryEndpointConfig[];
    CHECK_TAGS_IF_NO_RELEASE: boolean;
    SYNC_CRON: string;
    TZ: string;
    MAX_ANALYSES_PER_RUN: number;
    IDLE_BACKFILL_COUNT: number;
    ANALYZER_CHAIN: string[];
    STRATA_BASE_URL: string;
    STRATA_MODEL: string;
    STRATA_MAX_CONCURRENCY: number;
    STRATA_MAX_TOKENS: number;
    STRATA_CONNECT_TIMEOUT_MS: number;
    STRATA_READ_TIMEOUT_MS: number;
    ENABLE_AI_FACTCHECK: boolean;
    BRIDGE_MODE: 'mock' | 'http';
    AGENT_BRIDGE_URL: string;
    ENABLE_HERMES_NOTIFY: boolean;
    VERCEL_PUBLISH_URL: string;
    VERCEL_AUTO_PUBLISH: boolean;
    TELEGRAM_CHANNEL_ID: string;
    TELEGRAM_BROADCAST_ENABLED: boolean;
    TELEGRAM_INGEST_ENABLED: boolean;
    TELEGRAM_ALLOWED_USER_ID: string;
    OBSIDIAN_ENABLED: boolean;
    OBSIDIAN_API_URL: string;
    OBSIDIAN_VAULT_FOLDER: string;
    OBSIDIAN_AUTO_SYNC: boolean;
    NEWS_ENABLED: boolean;
    NEWS_CRON: string;
    NEWS_MAX_CLUSTERS_PER_RUN: number;
    VIDEO_MAX_PER_RUN: number;
    NEWS_MAX_ITEM_AGE_HOURS: number;
    NEWS_PUBLISH_SCORE_INTL?: number;
    NEWS_PUBLISH_SCORE_VN?: number;
    NEWS_PUBLISH_SCORE_REDDIT?: number;
    NEWS_TTL_DAYS?: number;
    NEWS_RAW_PRUNE_DAYS?: number;
    STRATA_VISION_ENABLED?: boolean;
    MCP_ENABLED?: boolean;
    WEEKLY_TELEGRAM_ENABLED?: boolean;
    WEEKLY_AI_AUTO_ENABLED?: boolean;
    WEEKLY_AI_CRON?: string;
    WEEKLY_AI_AUTO_PUBLISH?: boolean;
    WIDGET_UTILITY_ENABLED?: boolean;
    WIDGET_TICKER_ENABLED?: boolean;
    FOOTER_DONATE_ENABLED?: boolean;
    FOOTER_SHOUTOUT_ENABLED?: boolean;
    SHOUTOUT_TELEGRAM_ENABLED?: boolean;
    SHOUTOUT_TELEGRAM_MAX_PER_HOUR?: number;
    READER_PROFILE: string;
    EDITORIAL_RULES_MD?: string;
    RSSHUB_BASE_URL: string;
    AUTH_MODE: 'none' | 'passcode' | 'basic';
    AUTH_USER: string;
  };
  secrets: {
    GITHUB_TOKEN: SecretStatus;
    AGENT_BRIDGE_TOKEN: SecretStatus;
    WEBHOOK_URL: SecretStatus;
    VERCEL_PUBLISH_TOKEN: SecretStatus;
    TELEGRAM_BOT_TOKEN: SecretStatus;
    YOUTUBE_API_KEY: SecretStatus;
    OBSIDIAN_API_KEY: SecretStatus;
    MCP_API_TOKEN?: SecretStatus;
    AUTH_PASS: SecretStatus;
  };
  sources: Record<string, 'db' | 'env'>;
  vercel_policy_sync?: {
    attempted: boolean;
    ok: boolean;
    updated_at?: string;
    error?: string;
  };
}

export interface CineticScene {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  narrationVi: string;
  onScreenTextVi: string;
  visualHint: string;
}

export interface CineticVideoBrief {
  schemaVersion?: number;
  language?: 'vi';
  aspectRatio?: string;
  resolution?: string;
  fps?: number;
  engine: string;
  recommendedTts: string;
  sourceId?: string;
  sourceUrl?: string | null;
  sourceName?: string | null;
  titleVi: string;
  hookVi?: string;
  totalDurationSec: number;
  heroImageUrl?: string | null;
  scenes: CineticScene[];
  srtVi: string;
  cineticPromptVi: string;
}

export interface TestConnectionResult {
  ok: boolean;
  target: string;
  latencyMs: number;
  message: string;
  detail: string;
}

export interface DigestWatchlistItem {
  repo_id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  release_status: string;
  latest_release_tag: string | null;
  user_status: UserStatus;
  has_analysis: boolean;
  fit_score: number | null;
  tldr: string | null;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string | null;
  created_at: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

export interface DigestFeaturedItem {
  id: string;
  repo_id: string;
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  release_status: string;
  latest_release_tag: string | null;
  user_status: UserStatus;
  fit_score: number;
  tldr: string;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string;
  created_at: string;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

export interface DigestTop10Item {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  is_new_badge: boolean;
  in_radar: boolean;
  repo_id: string | null;
  has_analysis: boolean;
  fit_score: number | null;
  tldr: string | null;
  release_status: string | null;
  latest_release_tag: string | null;
  user_status: UserStatus | null;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string | null;
  created_at: string | null;
  last_seen_at?: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
}

export interface DigestResponse {
  watchlist_items: DigestWatchlistItem[];
  top10_goodailist: DigestTop10Item[];
  featured_analyzed: DigestFeaturedItem[];
  schedule_times: string[];
  stats: {
    watchlist_count: number;
    top10_analyzed_count: number;
    fit_high_count: number;
    last_sync_at: string | null;
  };
  facets: {
    artifact_types: string[];
    layers: string[];
  };
  generated_at: string;
}

export type NewsSourceKind = 'rss' | 'hn' | 'reddit' | 'youtube' | 'vn_rss' | 'manual';
export type NewsRegion = 'intl' | 'vn';

export interface NewsSourceItem {
  id: string;
  name: string;
  kind: NewsSourceKind;
  url: string;
  channel_id: string | null;
  weight: number;
  sort_order?: number;
  max_items_per_run?: number;
  enabled: boolean;
  region: NewsRegion;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
  item_count?: number;
}

export type RawItemReason = 'cap_waiting' | 'expired_window' | 'ai_slop';

export interface RawNewsItem {
  id: string;
  source_id: string;
  source_name: string;
  source_kind: NewsSourceKind;
  source_weight?: number;
  heat_score?: number;
  raw_reason?: RawItemReason;
  raw_reason_label?: string;
  region: NewsRegion;
  title: string;
  summary_raw: string;
  author: string | null;
  url: string;
  media_type: NewsMediaType;
  thumbnail_url: string | null;
  engagement_score: number;
  published_at: string | null;
  fetched_at: string;
}

export interface RawNewsItemsResponse {
  items: RawNewsItem[];
  source_counts: Array<{
    source_id: string;
    source_name: string;
    kind: NewsSourceKind;
    region: NewsRegion;
    count: number;
  }>;
  total: number;
}

export interface TestNewsSourceResult {
  ok: boolean;
  count: number;
  sampleTitles: string[];
  latencyMs: number;
  error?: string;
}

export interface NewsSyncSummary {
  ok: boolean;
  sourcesScanned: number;
  sourcesFailed: number;
  itemsIngested: number;
  itemsSkippedOld?: number;
  clustersCreated: number;
  publishedCount: number;
  pendingCount: number;
  hiddenCount: number;
  slopFilteredCount: number;
  expiredCount: number;
  notes: string[];
}

export interface NewsSyncRun {
  id: string;
  trigger: string;
  status: string;
  sources_scanned: number;
  sources_failed: number;
  items_ingested: number;
  items_skipped_old: number;
  clusters_created: number;
  published_count: number;
  pending_count: number;
  hidden_count: number;
  logs: string[];
  notes: string;
  started_at: string;
  finished_at: string | null;
}

export interface NewsSyncStatus {
  running: boolean;
  phase: 'idle' | 'fetching' | 'clustering' | 'summarizing' | 'publishing' | 'done' | 'error';
  sourceIndex: number;
  sourceTotal: number;
  currentSourceName: string;
  currentSourceKind: string;
  clusterIndex: number;
  clusterTotal: number;
  currentClusterTitle: string;
  sourcesOk: number;
  sourcesFailed: number;
  itemsKept: number;
  itemsSkippedOld: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

export type NewsClusterStatus = 'published' | 'pending' | 'hidden';
export type NewsTrustLevel = 'official' | 'multi_source' | 'rumor';
export type NewsMediaType = 'article' | 'video' | 'social_link';

export interface NewsSourceLinkItem {
  title: string;
  url: string;
  source_id: string;
  kind: string;
  source_name?: string;
  region?: NewsRegion;
  author?: string | null;
}

export interface NewsDeepAnalysisAction {
  buoc: string;
  muc_uu_tien: 'thu_ngay' | 'theo_doi' | 'bo_qua';
  ly_do: string;
}

export interface NewsDeepAnalysisFetchedSource {
  url: string;
  title: string;
  chars: number;
}

export interface NewsDeepAnalysis {
  tom_tat_sau: string;
  boi_canh_va_tac_dong: string;
  diem_then_chot: string[];
  muc_do_lien_quan: number;
  ly_do_lien_quan: string;
  swot: {
    strengths: string[];
    weaknesses: string[];
    opportunities: string[];
    threats: string[];
  };
  hanh_dong_de_xuat: NewsDeepAnalysisAction[];
  cau_hoi_mo: string[];
  do_tin_cay_nguon: string;
  fetched_sources: NewsDeepAnalysisFetchedSource[];
  engine: 'strata' | 'fallback';
  analyzed_at: string;
}

export interface NewsComment {
  id: string;
  author: string;
  score: number;
  body: string;
  url: string;
  created_at: string;
  platform: 'reddit' | 'youtube';
}

export interface NewsCommentsDiscussion {
  tom_tat_y_kien: string;
  dong_thuan: string[];
  phan_bien: string[];
  meo_thuc_te: string[];
  engine: 'strata' | 'fallback';
  generated_at: string;
}

export interface DeepChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface DeepChatResponse {
  ok: boolean;
  reply: string;
  model: string;
  error?: string;
  latencyMs: number;
}

export interface NewsClusterItem {
  id: string;
  region?: NewsRegion;
  is_interest?: boolean;
  submitted_via?: string | null;
  headline_vi: string;
  summary_vi: string;
  detail_vi?: string;
  key_points?: string[];
  opportunities?: string[];
  tags?: string[];
  media_images?: string[];
  media_videos?: Array<{ url: string; title?: string; platform?: string }>;
  editorial_profile?: string | null;
  takeaway_vi: string;
  category: string;
  trust_level: NewsTrustLevel;
  importance_score: number;
  vn_gap_estimate: number | null;
  safety_ok: boolean;
  is_ai_slop_media: boolean;
  primary_media_type: NewsMediaType;
  hero_image_url: string | null;
  video_embed_url: string | null;
  source_links: NewsSourceLinkItem[];
  deep_analysis?: NewsDeepAnalysis | null;
  deep_analyzed_at?: string | null;
  deep_engine?: 'strata' | 'fallback' | null;
  comments?: NewsComment[];
  comments_discussion?: NewsCommentsDiscussion | null;
  comments_fetched_at?: string | null;
  status: NewsClusterStatus;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface NewsClustersResponse {
  items: NewsClusterItem[];
  counts: {
    published: number;
    pending: number;
    hidden: number;
    archived?: number;
  };
}

export interface KnowledgeArchiveStats {
  totalNews: number;
  activeNews: number;
  archivedNews: number;
  interestNews: number;
  totalRepos: number;
  oldestNewsAt: string | null;
}

export interface KnowledgeSearchItem {
  kind: 'news' | 'repo';
  id: string;
  title: string;
  snippet: string;
  region: 'intl' | 'vn' | 'interests' | null;
  category: string;
  tags: string[];
  is_archived: boolean;
  is_interest: boolean;
  score: number;
  stars?: number;
  stars_7d?: number;
  fit_score?: number | null;
  url: string | null;
  date: string;
}

export interface KnowledgeSearchResponse {
  items: KnowledgeSearchItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  stats: KnowledgeArchiveStats;
  ftsQuery: string;
}

export interface NewsBulkTaskStatus {
  running: boolean;
  kind: 'idle' | 'resummarize' | 'deep_dive';
  currentIndex: number;
  total: number;
  currentClusterId: string;
  currentTitle: string;
  succeeded: number;
  fallbackCount: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

export interface IngestNewsLinkResult {
  itemId: string;
  clusterId: string;
  platform: 'facebook' | 'x' | 'reddit' | 'youtube' | 'web';
  status: NewsClusterStatus;
  headlineVi: string;
  summaryVi: string;
  usedFallback: boolean;
  warning?: string;
}

export interface MarketSnapshot {
  fetched_at: string;
  vcb_usd: {
    buy_cash: number | null;
    buy_transfer: number | null;
    sell: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  sjc_gold: {
    bar_buy: number | null;
    bar_sell: number | null;
    ring_buy: number | null;
    ring_sell: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  world_gold: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    spread_vs_sjc: number | null;
    source: string;
  } | null;
  world_silver: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    source: string;
  } | null;
  vn_silver: {
    buy: number | null;
    sell: number | null;
    unit: string;
    source: string;
  } | null;
}

export interface WeatherSnapshot {
  fetched_at: string;
  city: string;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
  location_source: 'gps' | 'ip' | 'vercel_geo' | 'default';
  temp_c: number;
  feels_like_c: number | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  weather_code: number;
  condition_vi: string;
  icon: 'sun' | 'moon' | 'partly-cloudy' | 'cloud' | 'fog' | 'rain' | 'storm';
  is_day: boolean;
}

export interface HotNewsItem {
  id: string;
  kind: 'news' | 'repo';
  region: 'intl' | 'vn' | 'repo';
  title: string;
  source: string;
  score: number | null;
  updated_at: string;
}

export interface ShoutoutItem {
  id: string;
  author: string;
  message: string;
  source: string;
  page: string | null;
  created_at: string;
}

export type AnalyticsGranularity = 'month' | 'quarter' | 'year';
export type ReaderCommentStatus = 'approved' | 'hidden' | 'deleted';

export interface AnalyticsTopItem {
  item_id: string;
  item_type: 'news' | 'repo';
  title: string;
  category: string;
  views: number;
  likes: number;
  shares: number;
  saves: number;
  comments_count: number;
}

export interface AnalyticsSeriesPoint {
  bucket: string;
  label: string;
  news_published: number;
  repos_analyzed: number;
  views: number;
  likes: number;
  shares: number;
  comments: number;
}

export interface AnalyticsBreakdownRow {
  label: string;
  count: number;
}

export interface PeriodAnalyticsSummary {
  granularity: AnalyticsGranularity;
  period: string;
  label: string;
  start_iso: string;
  end_iso: string;
  production: {
    repos_analyzed: number;
    news_published_intl: number;
    news_published_vn: number;
    news_published_total: number;
    deep_dives_count: number;
    shoutouts_count: number;
  };
  engagement: {
    total_views: number;
    total_likes: number;
    total_shares: number;
    total_saves: number;
    total_comments: number;
    approved_comments: number;
    hidden_comments: number;
  };
  top_items: AnalyticsTopItem[];
  series: AnalyticsSeriesPoint[];
  by_category: AnalyticsBreakdownRow[];
  by_source: AnalyticsBreakdownRow[];
  available_periods: {
    months: string[];
    quarters: string[];
    years: string[];
  };
}

export interface ReaderCommentItem {
  id: string;
  item_id: string;
  item_type: 'news' | 'repo';
  item_title: string;
  author: string;
  message: string;
  source: 'vercel' | 'nas';
  status: ReaderCommentStatus;
  created_at: string;
  updated_at: string;
}

export interface ReaderCommentsResponse {
  items: ReaderCommentItem[];
  counts: {
    all: number;
    approved: number;
    hidden: number;
  };
}

export interface VercelAnalyticsSyncResult {
  ok: boolean;
  synced_periods: string[];
  upserted_items: number;
  upserted_comments: number;
  upserted_shoutouts: number;
  warnings?: string[];
  error?: string;
}

export type UnifiedSyncTarget = 'repo' | 'intl' | 'vn';
export type UnifiedPublishTarget = 'repo' | 'news' | 'weekly' | 'ui_policy';
export type WeeklyTabTarget = 'repo' | 'intl' | 'vn' | 'interests';

export interface UnifiedSyncResponse {
  ok: boolean;
  partial?: boolean;
  targets: UnifiedSyncTarget[];
  results: {
    repo?: { ok: boolean; error?: string; sync_run_id?: string };
    news?: {
      ok: boolean;
      error?: string;
      regions?: Array<'intl' | 'vn'>;
      clustersCreated?: number;
      itemsIngested?: number;
      publishedCount?: number;
    };
  };
  error?: string;
}

export interface UnifiedPublishResponse {
  ok: boolean;
  partial?: boolean;
  targets: UnifiedPublishTarget[];
  results: {
    repo?: { ok: boolean; edition_date?: string; error?: string; telegram_sent?: boolean };
    news?: {
      ok: boolean;
      edition_date?: string;
      count?: number;
      added?: number;
      updated?: number;
      skipped?: boolean;
      error?: string;
    };
    weekly?: { ok: boolean; error?: string };
    ui_policy?: { ok: boolean; error?: string };
  };
  error?: string;
}
