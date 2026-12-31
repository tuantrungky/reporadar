import type {
  ActiveQueueSnapshot,
  AnalyticsGranularity,
  AnalysisJob,
  CineticVideoBrief,
  DeepChatMessage,
  DeepChatResponse,
  DigestResponse,
  DirectoryEndpointKind,
  DirectoryResponse,
  TestDirectoryEndpointResult,
  HealthResponse,
  HotNewsItem,
  IngestNewsLinkResult,
  KnowledgeSearchResponse,
  MarketSnapshot,
  NewsClusterItem,
  NewsClusterStatus,
  NewsClustersResponse,
  NewsBulkTaskStatus,
  NewsComment,
  NewsCommentsDiscussion,
  NewsDeepAnalysis,
  NewsRegion,
  NewsSourceItem,
  NewsSourceKind,
  NewsSyncRun,
  NewsSyncStatus,
  NewsSyncSummary,
  NewsTrustLevel,
  PeriodAnalyticsSummary,
  PublicSettingsResponse,
  RawNewsItemsResponse,
  ReaderCommentsResponse,
  ReaderCommentStatus,
  RepoDetailResponse,
  ReposListResponse,
  ShoutoutItem,
  SyncRun,
  TabKey,
  TestConnectionResult,
  TestNewsSourceResult,
  UserStatus,
  UnifiedPublishResponse,
  UnifiedPublishTarget,
  UnifiedSyncResponse,
  UnifiedSyncTarget,
  VercelAnalyticsSyncResult,
  WeatherSnapshot,
  WeeklyTabTarget,
} from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export function fetchRepos(params: {
  tab: TabKey;
  artifactType: string;
  layer: string;
  q: string;
  date: string;
}): Promise<ReposListResponse> {
  const qs = new URLSearchParams();
  qs.set('tab', params.tab);
  if (params.artifactType) qs.set('artifact_type', params.artifactType);
  if (params.layer) qs.set('layer', params.layer);
  if (params.q) qs.set('q', params.q);
  if (params.date) qs.set('date', params.date);
  return requestJson<ReposListResponse>(`/api/repos?${qs.toString()}`);
}

export function fetchRepoDetail(id: string): Promise<RepoDetailResponse> {
  return requestJson<RepoDetailResponse>(`/api/repos/${encodeURIComponent(id)}`);
}

export function updateRepoStatus(
  id: string,
  status: UserStatus,
): Promise<{
  ok: boolean;
  id: string;
  status: UserStatus;
  user_status: UserStatus;
  queued_job?: AnalysisJob | null;
  queue_position?: number | null;
}> {
  return requestJson(`/api/repos/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function triggerRepoAnalyze(
  id: string,
  payload: { engine?: string; mode?: 'full' | 'delta' | 'deep' } = {},
): Promise<{ job: AnalysisJob; position?: number; already_queued?: boolean }> {
  return requestJson(`/api/repos/${encodeURIComponent(id)}/analyze`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchJob(jobId: string): Promise<{ job: AnalysisJob }> {
  return requestJson(`/api/jobs?id=${encodeURIComponent(jobId)}`);
}

export function fetchActiveQueue(): Promise<ActiveQueueSnapshot> {
  return requestJson<ActiveQueueSnapshot>('/api/jobs?active=true');
}

export function cancelJob(jobId: string): Promise<{ ok: boolean; job?: AnalysisJob }> {
  return requestJson<{ ok: boolean; job?: AnalysisJob }>(
    `/api/jobs/${encodeURIComponent(jobId)}`,
    { method: 'DELETE' },
  );
}

export function stopAllJobs(): Promise<{ ok: boolean; cancelled: number }> {
  return requestJson<{ ok: boolean; cancelled: number }>('/api/jobs/stop-all', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function stopRepoSync(): Promise<{ ok: boolean; wasRunning: boolean }> {
  return requestJson<{ ok: boolean; wasRunning: boolean }>('/api/sync/stop', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function stopNewsSync(): Promise<{ ok: boolean; wasRunning: boolean }> {
  return requestJson<{ ok: boolean; wasRunning: boolean }>('/api/news/sync/stop', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchHealth(): Promise<HealthResponse> {
  return requestJson('/api/health');
}

export function fetchSyncRuns(): Promise<{ items: SyncRun[] }> {
  return requestJson('/api/sync-runs');
}

export function triggerManualSync(): Promise<{ sync_run: SyncRun }> {
  return requestJson('/api/sync', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchDirectory(params: {
  page: number;
  limit: number;
  search: string;
  artifact_type: string;
  layer: string;
  category: string;
  country: string;
  is_new: boolean;
  sort_by: string;
  sort_order: 'asc' | 'desc';
  radar_state: 'all' | 'tracked' | 'untracked' | 'analyzed';
}): Promise<DirectoryResponse> {
  const qs = new URLSearchParams();
  qs.set('page', String(params.page));
  qs.set('limit', String(params.limit));
  if (params.search) qs.set('search', params.search);
  if (params.artifact_type) qs.set('artifact_type', params.artifact_type);
  if (params.layer) qs.set('layer', params.layer);
  if (params.category) qs.set('category', params.category);
  if (params.country) qs.set('country', params.country);
  if (params.is_new) qs.set('is_new', 'true');
  qs.set('sort_by', params.sort_by);
  qs.set('sort_order', params.sort_order);
  qs.set('radar_state', params.radar_state);
  return requestJson<DirectoryResponse>(`/api/directory?${qs.toString()}`);
}

export function refreshDirectory(): Promise<{
  ok: boolean;
  count: number;
  source: string;
  endpointName?: string;
  endpointUrl?: string;
  fetchedAt: string;
  partial?: boolean;
  warning?: string;
  error?: string;
}> {
  return requestJson('/api/directory/refresh', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function testDirectoryEndpoint(payload: {
  url: string;
  kind: DirectoryEndpointKind;
}): Promise<TestDirectoryEndpointResult> {
  return requestJson<TestDirectoryEndpointResult>('/api/directory/endpoints/test', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function trackDirectoryRepo(payload: {
  full_name: string;
  analyze?: boolean;
  user_status?: 'unread' | 'watchlist';
}): Promise<{
  repo_id: string;
  job_id: string | null;
  queue_position?: number | null;
  already_existed: boolean;
  already_queued?: boolean;
}> {
  return requestJson('/api/directory/track', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchSettings(): Promise<PublicSettingsResponse> {
  return requestJson<PublicSettingsResponse>('/api/settings');
}

export function saveSettings(
  payload: Record<string, unknown>,
): Promise<PublicSettingsResponse> {
  return requestJson<PublicSettingsResponse>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function testSettingsConnection(
  target:
    | 'goodailist'
    | 'github'
    | 'strata'
    | 'bridge'
    | 'webhook'
    | 'telegram'
    | 'rsshub'
    | 'obsidian',
): Promise<TestConnectionResult> {
  return requestJson<TestConnectionResult>('/api/settings/test', {
    method: 'POST',
    body: JSON.stringify({ target }),
  });
}

async function postJsonAllowingErrorPayload<T extends { ok: boolean }>(
  url: string,
  body: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text().catch(() => '');
  if (text) {
    try {
      const parsed = JSON.parse(text) as Partial<T>;
      if (typeof parsed.ok === 'boolean') {
        return parsed as T;
      }
    } catch {
      // fall through
    }
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  throw new Error('Phản hồi máy chủ không hợp lệ.');
}

export function discoverStrataModels(baseUrl?: string): Promise<{
  ok: boolean;
  baseUrl: string;
  models: string[];
  latencyMs: number;
  error?: string;
}> {
  return postJsonAllowingErrorPayload('/api/settings/strata-models', {
    ...(baseUrl?.trim() ? { baseUrl: baseUrl.trim() } : {}),
  });
}

export function syncAllToObsidian(limit = 30): Promise<{
  ok: boolean;
  exportedNews: number;
  exportedRepos: number;
  failed: number;
  error?: string;
}> {
  return postJsonAllowingErrorPayload('/api/obsidian/sync', { limit });
}

export function exportNewsToObsidian(id: string): Promise<{
  ok: boolean;
  path: string;
  entities?: string[];
  error?: string;
}> {
  return postJsonAllowingErrorPayload(
    `/api/news/clusters/${encodeURIComponent(id)}/obsidian`,
    {},
  );
}

export function exportRepoToObsidian(id: string): Promise<{
  ok: boolean;
  path: string;
  entities?: string[];
  error?: string;
}> {
  return postJsonAllowingErrorPayload(
    `/api/repos/${encodeURIComponent(id)}/obsidian`,
    {},
  );
}

export function fetchNewsVideoBrief(id: string): Promise<{
  ok: boolean;
  brief: CineticVideoBrief;
  error?: string;
}> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/video-brief`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchDigest(): Promise<DigestResponse> {
  return requestJson<DigestResponse>('/api/digest');
}

export function refreshDigestImages(): Promise<{
  ok: boolean;
  processed: number;
  heroesFound: number;
}> {
  return requestJson('/api/digest/refresh-images', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function publishDigestToVercel(): Promise<{
  ok: boolean;
  edition_date?: string;
  archive_url?: string;
  error?: string;
}> {
  const res = await fetch('/api/digest/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return res.json() as Promise<{
    ok: boolean;
    edition_date?: string;
    archive_url?: string;
    error?: string;
  }>;
}

export function fetchWeeklyInfographic(days = 7): Promise<{
  snapshot: import('./components/weekly/types').WeeklyInfographicSnapshot;
  cached: boolean;
}> {
  return requestJson(`/api/digest/weekly/infographic?days=${days}`);
}

export function generateWeeklyInfographic(
  days = 7,
  publish = true,
  tabs?: WeeklyTabTarget[],
): Promise<{
  ok: boolean;
  snapshot: import('./components/weekly/types').WeeklyInfographicSnapshot;
  published?: { ok: boolean; error?: string };
  error?: string;
}> {
  return requestJson('/api/digest/weekly/generate', {
    method: 'POST',
    body: JSON.stringify({ days, publish, ...(tabs && tabs.length > 0 ? { tabs } : {}) }),
  });
}

export function fetchNewsSources(): Promise<{ items: NewsSourceItem[] }> {
  return requestJson<{ items: NewsSourceItem[] }>('/api/news/sources');
}

export function createNewsSource(payload: {
  name: string;
  kind: NewsSourceKind;
  url: string;
  channel_id?: string | null;
  weight?: number;
  enabled?: boolean;
  region: NewsRegion;
}): Promise<{ item: NewsSourceItem }> {
  return requestJson<{ item: NewsSourceItem }>('/api/news/sources', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateNewsSource(
  id: string,
  payload: Partial<{
    name: string;
    kind: NewsSourceKind;
    url: string;
    channel_id: string | null;
    weight: number;
    sort_order?: number;
    max_items_per_run?: number;
    enabled: boolean;
    region: NewsRegion;
  }>,
): Promise<{ item: NewsSourceItem }> {
  return requestJson<{ item: NewsSourceItem }>(
    `/api/news/sources/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export function reorderNewsSources(ids: string[]): Promise<{ ok: boolean; items: NewsSourceItem[] }> {
  return requestJson<{ ok: boolean; items: NewsSourceItem[] }>('/api/news/sources/reorder', {
    method: 'PATCH',
    body: JSON.stringify({ ids }),
  });
}

export function fetchRawNewsItems(params: {
  source_id?: string;
  region?: 'all' | NewsRegion;
  kind?: 'all' | NewsSourceKind;
  media_type?: 'all' | 'article' | 'video';
  sort?: 'heat' | 'newest' | 'engagement';
  reason?: 'all' | 'cap_waiting' | 'expired_window' | 'ai_slop';
  q?: string;
  limit?: number;
} = {}): Promise<RawNewsItemsResponse> {
  const qs = new URLSearchParams();
  if (params.source_id) qs.set('source_id', params.source_id);
  if (params.region) qs.set('region', params.region);
  if (params.kind) qs.set('kind', params.kind);
  if (params.media_type && params.media_type !== 'all') qs.set('media_type', params.media_type);
  if (params.sort) qs.set('sort', params.sort);
  if (params.reason && params.reason !== 'all') qs.set('reason', params.reason);
  if (params.q) qs.set('q', params.q);
  if (params.limit) qs.set('limit', String(params.limit));
  return requestJson<RawNewsItemsResponse>(`/api/news/raw-items?${qs.toString()}`);
}

export function promoteRawNewsItems(
  ids: string[],
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  promoted: number;
  skipped: number;
  failed: number;
  clusterIds: string[];
}> {
  return requestJson('/api/news/raw-items/promote', {
    method: 'POST',
    body: JSON.stringify({ ids }),
    signal,
  });
}

export function deleteNewsSource(id: string): Promise<{ ok: boolean; id: string }> {
  return requestJson<{ ok: boolean; id: string }>(
    `/api/news/sources/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function testNewsSource(id: string): Promise<TestNewsSourceResult> {
  return requestJson<TestNewsSourceResult>(
    `/api/news/sources/${encodeURIComponent(id)}/test`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export function triggerNewsSync(regions?: Array<'intl' | 'vn'>): Promise<NewsSyncSummary> {
  return requestJson<NewsSyncSummary>('/api/news/sync', {
    method: 'POST',
    body: JSON.stringify(regions && regions.length > 0 ? { regions } : {}),
  });
}

export function fetchNewsStatus(): Promise<NewsSyncStatus> {
  return requestJson<NewsSyncStatus>('/api/news/status');
}

export function fetchNewsRuns(limit = 25): Promise<{ items: NewsSyncRun[] }> {
  return requestJson<{ items: NewsSyncRun[] }>(`/api/news/runs?limit=${encodeURIComponent(String(limit))}`);
}

export function bulkUpdateNewsClusterStatus(
  ids: string[],
  status: NewsClusterStatus,
): Promise<{ ok: boolean; updated: number }> {
  return requestJson<{ ok: boolean; updated: number }>('/api/news/clusters/bulk-status', {
    method: 'POST',
    body: JSON.stringify({ ids, status }),
  });
}

export function fetchNewsClusters(params: {
  status?: NewsClusterStatus | 'archived' | 'all';
  region?: 'all' | NewsRegion;
  interest?: boolean;
  include_expired?: boolean;
  media?: 'all' | 'article' | 'video';
  trust?: 'all' | 'official' | 'multi_source' | 'rumor';
  source_id?: string;
  kind?: 'all' | NewsSourceKind;
  tag?: string;
  q?: string;
  sort?: 'vn_gap' | 'importance' | 'recent';
}): Promise<NewsClustersResponse> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.region) qs.set('region', params.region);
  if (params.interest) qs.set('interest', 'true');
  if (params.include_expired) qs.set('include_expired', 'true');
  if (params.media) qs.set('media', params.media);
  if (params.trust) qs.set('trust', params.trust);
  if (params.source_id && params.source_id !== 'all') qs.set('source_id', params.source_id);
  if (params.kind && params.kind !== 'all') qs.set('kind', params.kind);
  if (params.tag) qs.set('tag', params.tag);
  if (params.q) qs.set('q', params.q);
  if (params.sort) qs.set('sort', params.sort);
  return requestJson<NewsClustersResponse>(`/api/news/clusters?${qs.toString()}`);
}

export function fetchNewsClusterById(id: string): Promise<{ ok: boolean; item: NewsClusterItem }> {
  return requestJson<{ ok: boolean; item: NewsClusterItem }>(
    `/api/news/clusters/${encodeURIComponent(id)}`,
  );
}

export function searchKnowledgeBase(params: {
  q?: string;
  scope?: 'all' | 'news' | 'repos';
  region?: 'all' | 'intl' | 'vn' | 'interests';
  include_archived?: boolean;
  only_archived?: boolean;
  days?: number;
  category?: string;
  limit?: number;
  offset?: number;
}): Promise<KnowledgeSearchResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.scope) qs.set('scope', params.scope);
  if (params.region) qs.set('region', params.region);
  if (params.include_archived !== undefined) {
    qs.set('include_archived', params.include_archived ? 'true' : 'false');
  }
  if (params.only_archived) qs.set('only_archived', 'true');
  if (params.days && params.days > 0) qs.set('days', String(params.days));
  if (params.category) qs.set('category', params.category);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  return requestJson<KnowledgeSearchResponse>(`/api/knowledge/search?${qs.toString()}`);
}

export function reindexKnowledgeBase(): Promise<{
  ok: boolean;
  newsIndexed: number;
  reposIndexed: number;
  latencyMs: number;
}> {
  return requestJson('/api/knowledge/reindex', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function updateNewsClusterStatus(
  id: string,
  status: NewsClusterStatus,
): Promise<{ ok: boolean; id: string; status: NewsClusterStatus; item: NewsClusterItem }> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function deleteNewsCluster(id: string): Promise<{ ok: boolean; id: string }> {
  return requestJson<{ ok: boolean; id: string }>(
    `/api/news/clusters/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export async function publishNewsToVercel(): Promise<{
  ok: boolean;
  count: number;
  edition_date?: string;
  added?: number;
  updated?: number;
  unchanged?: number;
  removed?: number;
  skipped?: boolean;
  error?: string;
}> {
  const res = await fetch('/api/news/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return res.json() as Promise<{
    ok: boolean;
    count: number;
    edition_date?: string;
    added?: number;
    updated?: number;
    unchanged?: number;
    removed?: number;
    skipped?: boolean;
    error?: string;
  }>;
}

export function ingestNewsLink(payload: {
  url: string;
  pastedText?: string;
  titleHint?: string;
}): Promise<{ ok: boolean } & IngestNewsLinkResult> {
  return requestJson<{ ok: boolean } & IngestNewsLinkResult>('/api/news/ingest', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function triggerNewsDeepDive(
  id: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  cluster_id: string;
  deep_analysis: NewsDeepAnalysis;
  deep_engine: 'strata' | 'fallback';
  deep_analyzed_at: string;
}> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/deep-dive`, {
    method: 'POST',
    body: JSON.stringify({}),
    signal,
  });
}

export function backfillNewsMetadata(): Promise<{
  ok: boolean;
  scanned: number;
  updated: number;
}> {
  return requestJson('/api/news/clusters/backfill-metadata', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function resummarizeNewsCluster(
  id: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  usedFallback: boolean;
  error?: string;
  item: NewsClusterItem;
}> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/resummarize`, {
    method: 'POST',
    body: JSON.stringify({}),
    signal,
  });
}

export function fetchNewsBulkTaskStatus(): Promise<NewsBulkTaskStatus> {
  return requestJson<NewsBulkTaskStatus>('/api/news/bulk-task/status');
}

export function fetchNewsBulkTargets(
  region: NewsRegion | 'all' = 'all',
  includeHidden = false,
): Promise<{ youtubeCount: number; redditCount: number; weakCount: number }> {
  const qs = new URLSearchParams();
  if (region && region !== 'all') qs.set('region', region);
  if (includeHidden) qs.set('include_hidden', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ youtubeCount: number; redditCount: number; weakCount: number }>(
    `/api/news/bulk-task/targets${suffix}`,
  );
}

export function startNewsBulkTask(payload: {
  kind: 'resummarize' | 'deep_dive';
  ids?: string[];
  target?: 'youtube' | 'reddit' | 'weak';
  region?: NewsRegion | 'all';
  refreshComments?: boolean;
  forceRefreshMedia?: boolean;
  includeHidden?: boolean;
}): Promise<{ ok: boolean; empty?: boolean; message?: string; status: NewsBulkTaskStatus }> {
  return requestJson<{ ok: boolean; empty?: boolean; message?: string; status: NewsBulkTaskStatus }>(
    '/api/news/bulk-task/start',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function stopNewsBulkTask(): Promise<{ ok: boolean; wasRunning: boolean }> {
  return requestJson<{ ok: boolean; wasRunning: boolean }>('/api/news/bulk-task/stop', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function toggleNewsInterest(
  id: string,
  isInterest: boolean,
): Promise<{ ok: boolean; id: string; is_interest: boolean; item: NewsClusterItem }> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/interest`, {
    method: 'PATCH',
    body: JSON.stringify({ is_interest: isInterest }),
  });
}

export function backfillNewsInterests(): Promise<{ ok: boolean; updated: number }> {
  return requestJson<{ ok: boolean; updated: number }>('/api/news/interest/backfill', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchNewsComments(id: string): Promise<{
  ok: boolean;
  platform: 'reddit' | 'youtube' | null;
  comments: NewsComment[];
  comments_discussion: NewsCommentsDiscussion | null;
  comments_fetched_at?: string | null;
  note?: string;
}> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}/comments/fetch`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

async function postDeepChat(
  url: string,
  messages: DeepChatMessage[],
  question?: string,
): Promise<DeepChatResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, ...(question ? { question } : {}) }),
  });
  const text = await res.text().catch(() => '');
  let parsed: DeepChatResponse | null = null;
  if (text) {
    try {
      const json = JSON.parse(text) as Partial<DeepChatResponse>;
      if (typeof json.ok === 'boolean') {
        parsed = {
          ok: json.ok,
          reply: typeof json.reply === 'string' ? json.reply : '',
          model: typeof json.model === 'string' ? json.model : '',
          error: typeof json.error === 'string' ? json.error : undefined,
          latencyMs: typeof json.latencyMs === 'number' ? json.latencyMs : 0,
        };
      }
    } catch {
      parsed = null;
    }
  }
  if (parsed) return parsed;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  throw new Error('Phản hồi chat AI không hợp lệ.');
}

export function chatWithNewsCluster(
  id: string,
  messages: DeepChatMessage[],
  question?: string,
): Promise<DeepChatResponse> {
  return postDeepChat(`/api/news/clusters/${encodeURIComponent(id)}/chat`, messages, question);
}

export function chatWithRepo(
  id: string,
  messages: DeepChatMessage[],
  question?: string,
): Promise<DeepChatResponse> {
  return postDeepChat(`/api/repos/${encodeURIComponent(id)}/chat`, messages, question);
}

export interface UpdateNewsClusterPayload {
  headline_vi?: string;
  summary_vi?: string;
  detail_vi?: string;
  takeaway_vi?: string;
  category?: string;
  region?: NewsRegion;
  trust_level?: NewsTrustLevel;
  importance_score?: number;
  hero_image_url?: string | null;
  video_embed_url?: string | null;
  key_points?: string[];
  opportunities?: string[];
  tags?: string[];
  is_interest?: boolean;
  status?: NewsClusterStatus;
}

export interface RelatedNewsItem {
  id: string;
  headline_vi: string;
  category: string;
  region: NewsRegion;
  updated_at: string;
  tags: string[];
  score: number;
}

export function fetchRelatedNewsClusters(
  id: string,
): Promise<{ ok: boolean; items: RelatedNewsItem[] }> {
  return requestJson<{ ok: boolean; items: RelatedNewsItem[] }>(
    `/api/news/clusters/${encodeURIComponent(id)}/related`,
  );
}

export function updateNewsCluster(
  id: string,
  payload: UpdateNewsClusterPayload,
): Promise<{ ok: boolean; id: string; item: NewsClusterItem }> {
  return requestJson(`/api/news/clusters/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export interface UpdateRepoPayload {
  description?: string;
  artifact_type?: string;
  layer?: string;
  category?: string;
  country?: string;
  license?: string;
  tldr?: string;
  markdown_vi?: string;
  relevance_score?: number;
}

export function updateRepo(
  id: string,
  payload: UpdateRepoPayload,
): Promise<{
  ok: boolean;
  id: string;
  repo: RepoDetailResponse['repo'];
  latest_analysis: {
    id: string;
    relevance_score: number;
    tldr: string;
    markdown_vi: string;
    created_at: string;
  } | null;
}> {
  return requestJson(`/api/repos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchMarketWidget(refresh = false): Promise<MarketSnapshot> {
  return requestJson<MarketSnapshot>(`/api/widgets/market${refresh ? '?refresh=1' : ''}`);
}

export function fetchWeatherWidget(params?: {
  lat?: number;
  lon?: number;
  city?: string;
  refresh?: boolean;
}): Promise<WeatherSnapshot> {
  const qs = new URLSearchParams();
  if (params?.lat !== undefined && params?.lon !== undefined) {
    qs.set('lat', String(params.lat));
    qs.set('lon', String(params.lon));
  }
  if (params?.city) qs.set('city', params.city);
  if (params?.refresh) qs.set('refresh', '1');
  const qStr = qs.toString();
  return requestJson<WeatherSnapshot>(`/api/widgets/weather${qStr ? `?${qStr}` : ''}`);
}

export function fetchHotNewsWidget(): Promise<{ items: HotNewsItem[] }> {
  return requestJson<{ items: HotNewsItem[] }>('/api/widgets/hot-news');
}

export function fetchShoutouts(): Promise<{ items: ShoutoutItem[]; total: number }> {
  return requestJson<{ items: ShoutoutItem[]; total: number }>('/api/shoutouts');
}

export function submitShoutout(payload: {
  message: string;
  author?: string;
  page?: string;
  website?: string;
}): Promise<{ ok: boolean; id: string; telegram_sent?: boolean; error?: string }> {
  return requestJson('/api/shoutouts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteShoutout(id: string): Promise<{ ok: boolean; id: string }> {
  return requestJson(`/api/shoutouts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchAnalyticsSummary(
  granularity: AnalyticsGranularity,
  period?: string,
): Promise<PeriodAnalyticsSummary> {
  const qs = new URLSearchParams({ granularity });
  if (period) qs.set('period', period);
  return requestJson<PeriodAnalyticsSummary>(`/api/analytics/summary?${qs.toString()}`);
}

export function syncAnalyticsFromVercel(periods?: string[]): Promise<VercelAnalyticsSyncResult> {
  return requestJson<VercelAnalyticsSyncResult>('/api/analytics/sync-vercel', {
    method: 'POST',
    body: JSON.stringify(periods?.length ? { periods } : {}),
  });
}

export function fetchReaderComments(
  status: 'all' | 'approved' | 'hidden' = 'all',
  limit = 100,
): Promise<ReaderCommentsResponse> {
  const qs = new URLSearchParams({ status, limit: String(limit) });
  return requestJson<ReaderCommentsResponse>(`/api/comments?${qs.toString()}`);
}

export function moderateReaderComment(
  id: string,
  status: ReaderCommentStatus,
): Promise<{ ok: boolean; id: string; status: ReaderCommentStatus; synced_vercel: boolean }> {
  return requestJson(`/api/comments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function triggerUnifiedSync(targets: UnifiedSyncTarget[] | 'all'): Promise<UnifiedSyncResponse> {
  return requestJson<UnifiedSyncResponse>('/api/sync/unified', {
    method: 'POST',
    body: JSON.stringify({ targets }),
  });
}

export function triggerUnifiedPublish(payload: {
  targets: UnifiedPublishTarget[] | 'all';
  broadcast?: boolean;
}): Promise<UnifiedPublishResponse> {
  return requestJson<UnifiedPublishResponse>('/api/publish/unified', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
