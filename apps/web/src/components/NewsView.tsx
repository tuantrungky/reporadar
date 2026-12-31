import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  EyeOff,
  FileSearch,
  Inbox,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Play,
  RefreshCw,
  Rss,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  Wrench,
  X,
} from 'lucide-react';
import { SafeMediaImage } from './SafeMediaImage';
import { ActionMenu } from './ActionMenu';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import { WeeklySectionSlot } from './weekly/WeeklySectionSlot';
import {
  backfillNewsInterests,
  backfillNewsMetadata,
  bulkUpdateNewsClusterStatus,
  deleteNewsCluster,
  fetchNewsBulkTargets,
  fetchNewsBulkTaskStatus,
  fetchNewsClusterById,
  fetchNewsClusters,
  fetchNewsSources,
  fetchNewsStatus,
  ingestNewsLink,
  promoteRawNewsItems,
  publishNewsToVercel,
  resummarizeNewsCluster,
  startNewsBulkTask,
  stopNewsBulkTask,
  stopNewsSync,
  toggleNewsInterest,
  triggerNewsDeepDive,
  triggerNewsSync,
  updateNewsClusterStatus,
} from '../api';
import type {
  NewsBulkTaskStatus,
  NewsClusterItem,
  NewsClusterStatus,
  NewsComment,
  NewsCommentsDiscussion,
  NewsRegion,
  NewsSourceItem,
  NewsSourceKind,
  NewsSyncStatus,
  NewsTrustLevel,
  RawNewsItem,
} from '../types';
import { detectCommentsPlatform, resolveTrustBadgeMeta } from '../utils/newsMeta';
import { NewsDetailDrawer } from './NewsDetailDrawer';
import {
  PaginationBar,
  persistPageSize,
  readStoredPageSize,
  type PageSizeOption,
} from './PaginationBar';
import { RawItemsModal, type RawPromoteItemState, type RawPromoteProgress } from './RawItemsModal';

type StatusTabKey = 'published' | 'pending' | 'hidden' | 'archived' | 'all';
type MediaFilterKey = 'all' | 'article' | 'video';
type TrustFilterKey = 'all' | NewsTrustLevel;
type SortKey = 'vn_gap' | 'importance' | 'recent';

function formatUpdatedAtVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function isSafeYoutubeNocookieEmbed(url: string | null): url is string {
  return typeof url === 'string' && /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url);
}

function phaseLabelVi(phase: NewsSyncStatus['phase']): string {
  switch (phase) {
    case 'fetching':
      return 'Đang tải nguồn tin';
    case 'clustering':
      return 'Đang gom cụm & lọc trùng';
    case 'summarizing':
      return 'Đang tóm tắt AI';
    case 'publishing':
      return 'Đang xuất bản Vercel';
    case 'done':
      return 'Hoàn tất quét tin';
    case 'error':
      return 'Quét tin gặp lỗi';
    default:
      return 'Đang chờ';
  }
}

function YoutubeLiteFacade({
  embedUrl,
  thumbUrl,
  title,
  priority = false,
}: {
  embedUrl: string;
  thumbUrl: string | null;
  title: string;
  priority?: boolean;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      >
        <iframe
          src={`${embedUrl}?autoplay=1`}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          loading="lazy"
          className="h-full w-full border-0"
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setPlaying(true);
      }}
      aria-label={`Phát video: ${title}`}
      className="group relative block aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={title}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[12px] text-[var(--text-muted)]">
          Video YouTube
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-[var(--bg-overlay)] opacity-90 group-hover:opacity-100">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]">
          <Play size={18} strokeWidth={1.5} />
        </span>
      </span>
    </button>
  );
}

export function NewsView({
  region = 'intl',
  interestOnly = false,
  openClusterId = null,
  onClearOpenClusterId,
}: {
  region?: NewsRegion;
  interestOnly?: boolean;
  openClusterId?: string | null;
  onClearOpenClusterId?: () => void;
}) {
  const [statusTab, setStatusTab] = useState<StatusTabKey>(interestOnly ? 'all' : 'published');
  const [includeArchivedSearch, setIncludeArchivedSearch] = useState(true);
  const [externalCluster, setExternalCluster] = useState<NewsClusterItem | null>(null);
  const [mediaFilter, setMediaFilter] = useState<MediaFilterKey>('all');
  const [trustFilter, setTrustFilter] = useState<TrustFilterKey>('all');
  const [kindFilter, setKindFilter] = useState<'all' | NewsSourceKind>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('');
  const [allSources, setAllSources] = useState<NewsSourceItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [layoutMode, setLayoutMode] = useState<'msn' | 'list'>(() => {
    try {
      return window.localStorage.getItem('rr_nas_news_layout') === 'list' ? 'list' : 'msn';
    } catch {
      return 'msn';
    }
  });
  const toggleLayoutMode = (mode: 'msn' | 'list') => {
    setLayoutMode(mode);
    try {
      window.localStorage.setItem('rr_nas_news_layout', mode);
    } catch {
      // ignore
    }
  };
  const [pageSize, setPageSize] = useState<PageSizeOption>(readStoredPageSize);
  const [page, setPage] = useState(1);
  const [showRawModal, setShowRawModal] = useState(false);
  const [onlyNeedsRefresh, setOnlyNeedsRefresh] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillingInterests, setBackfillingInterests] = useState(false);
  const [interestBusyId, setInterestBusyId] = useState<string | null>(null);
  const [resummarizeBusyId, setResummarizeBusyId] = useState<string | null>(null);
  const [bulkTaskStatus, setBulkTaskStatus] = useState<NewsBulkTaskStatus | null>(null);
  const [bulkTargets, setBulkTargets] = useState<{
    youtubeCount: number;
    redditCount: number;
    weakCount: number;
  }>({
    youtubeCount: 0,
    redditCount: 0,
    weakCount: 0,
  });
  const [stoppingBulkTask, setStoppingBulkTask] = useState(false);
  const [bulkLogsExpanded, setBulkLogsExpanded] = useState(false);
  const bulkWasRunningRef = useRef(false);
  const lastBulkDoneCountRef = useRef(0);

  const [items, setItems] = useState<NewsClusterItem[]>([]);
  const [counts, setCounts] = useState<{
    published: number;
    pending: number;
    hidden: number;
    archived?: number;
  }>({
    published: 0,
    pending: 0,
    hidden: 0,
    archived: 0,
  });
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [stoppingSync, setStoppingSync] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Live sync status + logs
  const [syncStatus, setSyncStatus] = useState<NewsSyncStatus | null>(null);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const wasRunningRef = useRef(false);

  // Bulk selection + Detail drawer + Bulk deep-dive
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [drawerClusterId, setDrawerClusterId] = useState<string | null>(null);
  const [drawerInitialScroll, setDrawerInitialScroll] = useState<'comments' | 'chat' | null>(null);
  const [deepDiveBusyId, setDeepDiveBusyId] = useState<string | null>(null);
  const [deepDiveError, setDeepDiveError] = useState<string | null>(null);
  const [deepDiveConfirm, setDeepDiveConfirm] = useState<{
    all: NewsClusterItem[];
    alreadyAnalyzed: NewsClusterItem[];
    fresh: NewsClusterItem[];
  } | null>(null);
  const singleDeepDiveAbortRef = useRef<AbortController | null>(null);
  const singleResummarizeAbortRef = useRef<AbortController | null>(null);
  const [promoteProgress, setPromoteProgress] = useState<RawPromoteProgress | null>(null);
  const promoteAbortRef = useRef<AbortController | null>(null);
  const promoteCancelRef = useRef(false);

  // Quick manual link ingest panel
  const [showIngest, setShowIngest] = useState(false);
  const [ingestUrl, setIngestUrl] = useState('');
  const [ingestPastedText, setIngestPastedText] = useState('');
  const [ingesting, setIngesting] = useState(false);

  useEffect(() => {
    fetchNewsSources()
      .then((res) => setAllSources(res.items))
      .catch(() => {});
  }, []);

  const loadBulkTargets = useCallback(() => {
    fetchNewsBulkTargets(interestOnly ? 'all' : region, false)
      .then((res) => setBulkTargets(res))
      .catch(() => {});
  }, [interestOnly, region]);

  useEffect(() => {
    loadBulkTargets();
  }, [loadBulkTargets]);

  const regionSources = useMemo(
    () => (interestOnly ? allSources : allSources.filter((s) => s.region === region)),
    [allSources, interestOnly, region],
  );

  const loadClusters = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchNewsClusters({
        status: statusTab,
        region: interestOnly ? 'all' : region,
        interest: interestOnly,
        include_expired:
          statusTab === 'archived' || (Boolean(searchQuery.trim()) && includeArchivedSearch),
        media: mediaFilter,
        trust: trustFilter,
        kind: kindFilter,
        source_id: sourceFilter,
        tag: tagFilter || undefined,
        q: searchQuery.trim(),
        sort: sortBy,
      });
      setItems(res.items);
      setCounts(res.counts);
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const visible = new Set(res.items.map((item) => item.id));
        const next = new Set<string>();
        for (const id of prev) {
          if (visible.has(id)) next.add(id);
        }
        return next;
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không tải được danh sách tin tức.',
      });
    } finally {
      setLoading(false);
    }
  }, [statusTab, region, interestOnly, includeArchivedSearch, mediaFilter, trustFilter, kindFilter, sourceFilter, tagFilter, searchQuery, sortBy]);

  useEffect(() => {
    void loadClusters();
  }, [loadClusters]);

  useEffect(() => {
    setPage(1);
  }, [statusTab, region, interestOnly, mediaFilter, trustFilter, kindFilter, sourceFilter, searchQuery, sortBy, pageSize, onlyNeedsRefresh]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [statusTab, region, interestOnly, mediaFilter, trustFilter, kindFilter, sourceFilter, searchQuery, onlyNeedsRefresh]);

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(nextPage);
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  }, []);

  const handlePageSizeChange = useCallback((nextSize: PageSizeOption) => {
    setPageSize(nextSize);
    persistPageSize(nextSize);
    setPage(1);
  }, []);

  const needsRefresh = useCallback((item: NewsClusterItem) => {
    const isFallback = item.summary_vi.includes('Bản tóm tắt dự phòng');
    const missingDetail = item.region !== 'vn' && (item.detail_vi ?? '').trim().length < 180;
    const missingSourceName =
      item.source_links.length > 0 && !item.source_links[0]?.source_name;
    return isFallback || missingDetail || missingSourceName;
  }, []);

  const displayedItems = useMemo(() => {
    if (!onlyNeedsRefresh) return items;
    return items.filter(needsRefresh);
  }, [items, needsRefresh, onlyNeedsRefresh]);

  const selectedVisibleItems = useMemo(
    () => displayedItems.filter((item) => selectedIds.has(item.id)),
    [displayedItems, selectedIds],
  );
  const selectedVisibleCount = selectedVisibleItems.length;
  const selectedVisibleIntlCount = useMemo(
    () => selectedVisibleItems.filter((item) => item.region !== 'vn').length,
    [selectedVisibleItems],
  );

  const pagedItems = useMemo(() => {
    const totalPages = Math.max(1, Math.ceil(displayedItems.length / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;
    return displayedItems.slice(start, start + pageSize);
  }, [displayedItems, page, pageSize]);

  const pollStatusOnce = useCallback(async () => {
    try {
      const status = await fetchNewsStatus();
      setSyncStatus(status);
      if (wasRunningRef.current && !status.running) {
        void loadClusters();
      }
      wasRunningRef.current = status.running;
      return status;
    } catch {
      return null;
    }
  }, [loadClusters]);

  // Initial status fetch on mount
  useEffect(() => {
    void pollStatusOnce();
  }, [pollStatusOnce]);

  // Poll every 2000ms while sync running
  const isStatusRunning = Boolean(syncStatus?.running) || syncing;
  useEffect(() => {
    if (!isStatusRunning) return;
    const timer = window.setInterval(() => {
      void pollStatusOnce();
    }, 2000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isStatusRunning, pollStatusOnce]);

  const pollBulkTaskOnce = useCallback(async () => {
    try {
      const status = await fetchNewsBulkTaskStatus();
      setBulkTaskStatus(status);
      const doneCount = status.succeeded + status.fallbackCount + status.failed;
      if (status.running && doneCount > lastBulkDoneCountRef.current) {
        lastBulkDoneCountRef.current = doneCount;
        void loadClusters();
      }
      if (bulkWasRunningRef.current && !status.running) {
        lastBulkDoneCountRef.current = 0;
        const label = status.kind === 'deep_dive' ? 'Tìm hiểu sâu hàng loạt' : 'Tóm tắt lại AI hàng loạt';
        const parts = [`${status.succeeded}/${status.total} thành công`];
        if (status.fallbackCount > 0) parts.push(`${status.fallbackCount} dự phòng`);
        if (status.failed > 0) parts.push(`${status.failed} lỗi`);
        if (status.cancelled) parts.push('đã dừng');
        setFeedback({
          kind: status.failed > 0 && status.succeeded === 0 ? 'error' : 'ok',
          text: `${label}: ${parts.join(', ')}.`,
        });
        void loadClusters();
      }
      bulkWasRunningRef.current = status.running;
      return status;
    } catch {
      return null;
    }
  }, [loadClusters]);

  useEffect(() => {
    void pollBulkTaskOnce();
  }, [pollBulkTaskOnce]);

  const isBulkTaskRunning = Boolean(bulkTaskStatus?.running);
  useEffect(() => {
    if (!isBulkTaskRunning) return;
    const timer = window.setInterval(() => {
      void pollBulkTaskOnce();
    }, 2000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isBulkTaskRunning, pollBulkTaskOnce]);

  const handleStopBulkTask = async () => {
    setStoppingBulkTask(true);
    try {
      await stopNewsBulkTask();
      await pollBulkTaskOnce();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không gửi được lệnh dừng tác vụ hàng loạt.',
      });
    } finally {
      setStoppingBulkTask(false);
    }
  };

  const handleStopNewsSync = async () => {
    setStoppingSync(true);
    try {
      await stopNewsSync();
      setFeedback({
        kind: 'ok',
        text: 'Đã gửi yêu cầu dừng quét tin. Hệ thống sẽ dừng ngay sau nguồn/bài hiện tại và giữ lại các tin đã tải.',
      });
      await pollStatusOnce();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không gửi được lệnh dừng quét tin.',
      });
    } finally {
      setStoppingSync(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setFeedback(null);
    wasRunningRef.current = true;
    const statusKickoff = window.setTimeout(() => {
      void pollStatusOnce();
    }, 250);
    try {
      const res = await triggerNewsSync();
      setFeedback({
        kind: 'ok',
        text: `Đã quét ${res.sourcesScanned} nguồn (${res.sourcesFailed} lỗi), nạp ${res.itemsIngested} tin (bỏ ${res.itemsSkippedOld ?? 0} cũ), tạo ${res.clustersCreated} cụm (${res.publishedCount} đã đăng, ${res.pendingCount} chờ duyệt). Bấm "Kho tin thô" nếu muốn lấy thêm tin thủ công.`,
      });
      await pollStatusOnce();
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Quét tin tức thất bại.',
      });
      await pollStatusOnce();
    } finally {
      window.clearTimeout(statusKickoff);
      setSyncing(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    setFeedback(null);
    try {
      const res = await publishNewsToVercel();
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error || 'Xuất bản tin lên Vercel thất bại.' });
      } else if (res.skipped) {
        setFeedback({
          kind: 'ok',
          text: `Không có thay đổi — cả ${res.count} bài trên Vercel đều giống hệt, đã bỏ qua xuất bản.`,
        });
      } else if (
        typeof res.added === 'number' ||
        typeof res.updated === 'number' ||
        typeof res.unchanged === 'number'
      ) {
        const parts: string[] = [];
        if (res.added) parts.push(`${res.added} mới`);
        if (res.updated) parts.push(`${res.updated} cập nhật`);
        if (res.unchanged) parts.push(`bỏ qua ${res.unchanged} bài không đổi`);
        if (res.removed) parts.push(`gỡ ${res.removed} bài`);
        setFeedback({
          kind: 'ok',
          text: `Đã xuất bản lên Vercel (${res.edition_date ?? ''}): ${parts.join(', ')} (tổng ${res.count} bài).`,
        });
      } else {
        setFeedback({
          kind: 'ok',
          text: `Đã xuất bản ${res.count} cụm tin (${res.edition_date ?? ''}) lên Vercel.`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không kết nối được Vercel publish.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const handleModerate = async (id: string, nextStatus: NewsClusterStatus) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await updateNewsClusterStatus(id, nextStatus);
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không cập nhật được trạng thái tin.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkModerate = async (nextStatus: NewsClusterStatus) => {
    const ids = displayedItems.filter((item) => selectedIds.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    if (
      nextStatus === 'hidden' &&
      ids.length >= 2 &&
      !window.confirm(`Bạn có chắc muốn ẩn ${ids.length} cụm tin đã chọn?`)
    ) {
      return;
    }
    setBulkBusy(true);
    setFeedback(null);
    try {
      let updated = 0;
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const res = await bulkUpdateNewsClusterStatus(chunk, nextStatus);
        updated += res.updated;
      }
      setSelectedIds(new Set());
      setFeedback({
        kind: 'ok',
        text: `Đã cập nhật ${updated} cụm tin sang trạng thái "${nextStatus}".`,
      });
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không thể cập nhật hàng loạt.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const performDeleteCluster = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await deleteNewsCluster(id);
      if (drawerClusterId === id) {
        setDrawerClusterId(null);
      }
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setFeedback({ kind: 'ok', text: 'Đã xóa vĩnh viễn cụm tin.' });
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không xóa được cụm tin.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCluster = async (id: string, headline?: string) => {
    const label = headline ? `"${headline}"` : 'cụm tin này';
    if (!window.confirm(`Xóa vĩnh viễn ${label}? Hành động này không thể hoàn tác.`)) {
      return;
    }
    await performDeleteCluster(id);
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = useMemo(
    () => displayedItems.length > 0 && displayedItems.every((item) => selectedIds.has(item.id)),
    [displayedItems, selectedIds],
  );

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(displayedItems.map((item) => item.id)));
    }
  };

  useEffect(() => {
    if (!openClusterId) return;
    let cancelled = false;
    setDrawerClusterId(openClusterId);
    const localHit = items.find((i) => i.id === openClusterId);
    if (!localHit) {
      void fetchNewsClusterById(openClusterId)
        .then((res) => {
          if (!cancelled && res.item) setExternalCluster(res.item);
        })
        .catch(() => {});
    }
    onClearOpenClusterId?.();
    return () => {
      cancelled = true;
    };
  }, [openClusterId, onClearOpenClusterId, items]);

  const drawerCluster = useMemo(() => {
    if (!drawerClusterId) return null;
    return (
      items.find((item) => item.id === drawerClusterId) ??
      (externalCluster?.id === drawerClusterId ? externalCluster : null)
    );
  }, [drawerClusterId, items, externalCluster]);

  const handleStopSingleDeepDive = () => {
    singleDeepDiveAbortRef.current?.abort();
  };

  const handleDeepDive = async (id: string) => {
    const ac = new AbortController();
    singleDeepDiveAbortRef.current = ac;
    setDeepDiveBusyId(id);
    setDeepDiveError(null);
    try {
      const res = await triggerNewsDeepDive(id, ac.signal);
      setItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                deep_analysis: res.deep_analysis,
                deep_analyzed_at: res.deep_analyzed_at,
                deep_engine: res.deep_engine,
                updated_at: res.deep_analyzed_at,
              }
            : item,
        ),
      );
    } catch (err) {
      if (ac.signal.aborted) {
        setDeepDiveError('Đã dừng Tìm hiểu sâu theo yêu cầu.');
      } else {
        setDeepDiveError(
          err instanceof Error ? err.message : 'Không thể phân tích sâu cụm tin này.',
        );
      }
    } finally {
      singleDeepDiveAbortRef.current = null;
      setDeepDiveBusyId(null);
    }
  };

  const runBulkDeepDive = async (targets: NewsClusterItem[], skippedCount: number) => {
    setDeepDiveConfirm(null);
    if (targets.length === 0) {
      setFeedback({
        kind: 'ok',
        text: `Đã bỏ qua cả ${skippedCount} bài vì đều đã có kết quả Tìm hiểu sâu trước đó.`,
      });
      return;
    }

    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await startNewsBulkTask({
        kind: 'deep_dive',
        ids: targets.map((t) => t.id),
      });
      bulkWasRunningRef.current = true;
      lastBulkDoneCountRef.current = 0;
      setBulkTaskStatus(res.status);
      setSelectedIds(new Set());
      setFeedback({
        kind: 'ok',
        text: `Đã xếp hàng chạy nền ${targets.length} bài Tìm hiểu sâu trên server${skippedCount > 0 ? ` (bỏ qua ${skippedCount} bài đã có)` : ''}. Bạn có thể đóng tab hoặc làm việc khác.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không khởi chạy được Tìm hiểu sâu hàng loạt.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBackfillMetadata = async () => {
    setBackfilling(true);
    setFeedback(null);
    try {
      const res = await backfillNewsMetadata();
      setFeedback({
        kind: 'ok',
        text: `Đã đồng bộ metadata (tên nguồn, tác giả, vùng) cho ${res.updated}/${res.scanned} cụm tin cũ.`,
      });
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Đồng bộ metadata thất bại.',
      });
    } finally {
      setBackfilling(false);
    }
  };

  const handleBackfillInterests = async () => {
    setBackfillingInterests(true);
    setFeedback(null);
    try {
      const res = await backfillNewsInterests();
      setFeedback({
        kind: 'ok',
        text: `Đã lọc lại tin Telegram cũ: gắn nhãn Quan tâm cho ${res.updated} cụm tin.`,
      });
      await loadClusters();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không lọc lại được tin Telegram cũ.',
      });
    } finally {
      setBackfillingInterests(false);
    }
  };

  const handleToggleInterest = async (id: string, nextValue: boolean) => {
    setInterestBusyId(id);
    setFeedback(null);
    try {
      const res = await toggleNewsInterest(id, nextValue);
      setItems((prev) => {
        if (interestOnly && !res.is_interest) {
          return prev.filter((item) => item.id !== id);
        }
        return prev.map((item) => (item.id === id ? { ...item, ...res.item, is_interest: res.is_interest } : item));
      });
      if (interestOnly && !res.is_interest && drawerClusterId === id) {
        setDrawerClusterId(null);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không cập nhật được trạng thái Quan tâm.',
      });
    } finally {
      setInterestBusyId(null);
    }
  };

  const handleCommentsFetched = useCallback(
    (payload: {
      clusterId: string;
      comments: NewsComment[];
      comments_discussion: NewsCommentsDiscussion | null;
      comments_fetched_at: string | null;
    }) => {
      setItems((prev) =>
        prev.map((item) =>
          item.id === payload.clusterId
            ? {
                ...item,
                comments: payload.comments,
                comments_discussion: payload.comments_discussion,
                comments_fetched_at: payload.comments_fetched_at,
              }
            : item,
        ),
      );
    },
    [],
  );

  const handleStopSingleResummarize = () => {
    singleResummarizeAbortRef.current?.abort();
  };

  const handleResummarizeOne = async (id: string) => {
    const ac = new AbortController();
    singleResummarizeAbortRef.current = ac;
    setResummarizeBusyId(id);
    setDeepDiveError(null);
    try {
      const res = await resummarizeNewsCluster(id, ac.signal);
      if (res.item) {
        setItems((prev) => prev.map((it) => (it.id === id ? res.item : it)));
      }
      setFeedback({
        kind: res.usedFallback ? 'error' : 'ok',
        text: res.usedFallback
          ? `Tóm tắt lại rơi về dự phòng: ${res.error ?? 'lỗi không rõ'}`
          : `Đã tóm tắt lại AI theo định dạng mới: ${res.item.headline_vi}`,
      });
    } catch (err) {
      if (ac.signal.aborted) {
        setDeepDiveError('Đã dừng tóm tắt lại AI theo yêu cầu.');
      } else {
        setDeepDiveError(err instanceof Error ? err.message : 'Không tóm tắt lại được bài này.');
      }
    } finally {
      singleResummarizeAbortRef.current = null;
      setResummarizeBusyId(null);
    }
  };

  const handleBulkResummarize = async () => {
    const targets = displayedItems.filter((item) => selectedIds.has(item.id));
    if (targets.length === 0) return;

    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await startNewsBulkTask({
        kind: 'resummarize',
        ids: targets.map((t) => t.id),
        forceRefreshMedia: true,
        refreshComments: true,
      });
      bulkWasRunningRef.current = true;
      lastBulkDoneCountRef.current = 0;
      setBulkTaskStatus(res.status);
      setSelectedIds(new Set());
      setFeedback({
        kind: 'ok',
        text: `Đã xếp hàng chạy nền ${targets.length} bài Tóm tắt lại AI (tự lấy transcript YouTube & nội dung/comment Reddit nếu có). Đóng trình duyệt hoặc đổi tab vẫn tiếp tục chạy.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không khởi chạy được Tóm tắt lại AI hàng loạt.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRerunPlatformTarget = async (target: 'youtube' | 'reddit' | 'weak') => {
    const count =
      target === 'youtube'
        ? bulkTargets.youtubeCount
        : target === 'reddit'
          ? bulkTargets.redditCount
          : bulkTargets.weakCount;
    const regionLabel = interestOnly ? 'tất cả mục' : region === 'vn' ? 'tab Việt Nam' : 'tab Quốc tế';
    const desc =
      target === 'youtube'
        ? `Chạy lại ${count} tin YouTube cũ (${regionLabel}): tải transcript/phụ đề video, tóm tắt lại bằng AI và cập nhật comment?`
        : target === 'reddit'
          ? `Chạy lại ${count} tin Reddit cũ (${regionLabel}): tải lại nội dung/ảnh, tóm tắt lại bằng AI và lấy lại top 5 comment?`
          : `Làm lại ${count} tin yếu/thiếu cấu trúc (${regionLabel}): trích xuất lại HTML→Markdown (giữ bảng, link, tiêu đề) và tóm tắt lại bằng AI?`;
    if (count > 0 && !window.confirm(desc)) return;

    setBulkBusy(true);
    setFeedback(null);
    try {
      const res = await startNewsBulkTask({
        kind: 'resummarize',
        target,
        region: interestOnly ? 'all' : region,
        forceRefreshMedia: true,
        refreshComments: target !== 'weak',
      });
      if (res.empty) {
        setFeedback({
          kind: 'ok',
          text:
            res.message ||
            `Không tìm thấy tin ${target === 'youtube' ? 'YouTube' : target === 'reddit' ? 'Reddit' : 'yếu'} nào cần chạy lại.`,
        });
        loadBulkTargets();
        return;
      }
      bulkWasRunningRef.current = true;
      lastBulkDoneCountRef.current = 0;
      setBulkTaskStatus(res.status);
      setFeedback({
        kind: 'ok',
        text:
          target === 'youtube'
            ? `Đã xếp hàng chạy lại ${res.status.total} tin YouTube cũ (transcript + tóm tắt AI + comment) trên server.`
            : target === 'reddit'
              ? `Đã xếp hàng chạy lại ${res.status.total} tin Reddit cũ (nội dung + ảnh + tóm tắt AI + top 5 comment) trên server.`
              : `Đã xếp hàng làm lại ${res.status.total} tin yếu/thiếu cấu trúc (HTML→Markdown + tóm tắt AI) trên server.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : `Không khởi chạy được tác vụ chạy lại ${target === 'youtube' ? 'YouTube' : 'Reddit'}.`,
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleStopPromoteRawItems = () => {
    promoteCancelRef.current = true;
    promoteAbortRef.current?.abort();
  };

  const handleStartPromoteRawItems = async (picked: RawNewsItem[]) => {
    if (picked.length === 0) return;
    promoteCancelRef.current = false;

    const itemStates: Record<string, RawPromoteItemState> = {};
    for (const item of picked) {
      itemStates[item.id] = 'queued';
    }

    let promoted = 0;
    let skipped = 0;
    let failed = 0;

    setPromoteProgress({
      running: true,
      currentIndex: 0,
      total: picked.length,
      currentTitle: '',
      promoted: 0,
      skipped: 0,
      failed: 0,
      cancelled: false,
      itemStates: { ...itemStates },
    });

    for (let i = 0; i < picked.length; i += 1) {
      if (promoteCancelRef.current) break;
      const item = picked[i]!;
      itemStates[item.id] = 'running';
      setPromoteProgress({
        running: true,
        currentIndex: i + 1,
        total: picked.length,
        currentTitle: item.title,
        promoted,
        skipped,
        failed,
        cancelled: false,
        itemStates: { ...itemStates },
      });

      const ac = new AbortController();
      promoteAbortRef.current = ac;
      try {
        const res = await promoteRawNewsItems([item.id], ac.signal);
        if (res.promoted > 0) {
          promoted += res.promoted;
          itemStates[item.id] = 'promoted';
          void loadClusters();
        } else if (res.skipped > 0) {
          skipped += res.skipped;
          itemStates[item.id] = 'skipped';
        } else {
          failed += Math.max(1, res.failed);
          itemStates[item.id] = 'failed';
        }
      } catch {
        if (promoteCancelRef.current) {
          itemStates[item.id] = 'queued';
          break;
        }
        failed += 1;
        itemStates[item.id] = 'failed';
      } finally {
        promoteAbortRef.current = null;
      }
    }

    const cancelled = promoteCancelRef.current;
    promoteCancelRef.current = false;
    setPromoteProgress({
      running: false,
      currentIndex: picked.length,
      total: picked.length,
      currentTitle: '',
      promoted,
      skipped,
      failed,
      cancelled,
      itemStates: { ...itemStates },
    });

    if (promoted > 0) {
      setStatusTab('published');
      void loadClusters();
    }

    const parts = [`đã duyệt & đăng ${promoted}/${picked.length} bài`];
    if (skipped > 0) parts.push(`bỏ qua ${skipped}`);
    if (failed > 0) parts.push(`lỗi ${failed}`);
    if (cancelled) parts.push('đã dừng theo yêu cầu');
    setFeedback({
      kind: failed > 0 && promoted === 0 ? 'error' : 'ok',
      text: `Kho tin thô: ${parts.join(', ')} (tự đẩy Vercel nếu đang bật).`,
    });
  };

  const handleBulkDeepDiveClick = () => {
    const selected = displayedItems.filter((item) => selectedIds.has(item.id));
    if (selected.length === 0) return;

    const eligible = selected.filter((item) => item.region !== 'vn');
    if (eligible.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Tính năng Tìm hiểu sâu chỉ áp dụng cho tin Quốc tế (đã bỏ qua các tin Việt Nam).',
      });
      return;
    }

    const alreadyAnalyzed = eligible.filter((item) => Boolean(item.deep_analysis));
    const fresh = eligible.filter((item) => !item.deep_analysis);

    if (alreadyAnalyzed.length > 0) {
      setDeepDiveConfirm({ all: eligible, alreadyAnalyzed, fresh });
      return;
    }

    void runBulkDeepDive(eligible, 0);
  };

  const handleIngestSubmit = async () => {
    const cleanUrl = ingestUrl.trim();
    if (!cleanUrl) {
      setFeedback({ kind: 'error', text: 'Vui lòng nhập đường dẫn URL công khai.' });
      return;
    }
    setIngesting(true);
    setFeedback(null);
    try {
      const res = await ingestNewsLink({
        url: cleanUrl,
        pastedText: ingestPastedText.trim() || undefined,
      });
      setIngestUrl('');
      setIngestPastedText('');
      setShowIngest(false);
      setStatusTab('published');
      setFeedback({
        kind: 'ok',
        text: `Đã duyệt & đăng (${res.platform}): ${res.headlineVi}${res.warning ? ` (${res.warning})` : ''}`,
      });
      if (statusTab === 'pending') {
        await loadClusters();
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không nạp được liên kết.',
      });
    } finally {
      setIngesting(false);
    }
  };

  const totalCount = counts.published + counts.pending + counts.hidden;
  const statusTabs: Array<{ key: StatusTabKey; label: string; count: number }> = [
    { key: 'published', label: 'Đã đăng', count: counts.published },
    { key: 'pending', label: 'Chờ duyệt', count: counts.pending },
    { key: 'hidden', label: 'Đã ẩn', count: counts.hidden },
    ...(!interestOnly
      ? [{ key: 'archived' as const, label: 'Kho lưu trữ', count: counts.archived ?? 0 }]
      : []),
    { key: 'all', label: 'Tất cả', count: totalCount },
  ];

  return (
    <div className="mx-auto max-w-[1160px] space-y-4 px-4 py-5">
      {/* Header */}
      <header className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {interestOnly ? (
              <Bookmark size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            ) : (
              <Rss size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            )}
            <h1 className="type-h1 font-semibold text-[var(--text-primary)]">
              {interestOnly
                ? 'Quan tâm (Telegram & đã lưu)'
                : region === 'vn'
                  ? 'Tin tức Việt Nam'
                  : 'Tin tức Quốc tế'}
            </h1>
          </div>
          <p className="type-small mt-1 text-[var(--text-secondary)]">
            {interestOnly
              ? 'Tổng hợp các bài viết gửi từ Telegram hoặc bạn đã đánh dấu Quan tâm để đọc sâu & hỏi đáp AI.'
              : region === 'vn'
                ? 'Tin công nghệ Việt Nam từ RSS/Web để đọc thư giãn; AI chỉ tóm tắt ngắn dưới 100 chữ.'
                : 'Tổng hợp đa nguồn quốc tế, lọc nhiễu và duyệt trước khi xuất bản.'}
          </p>
        </div>

          <div className="flex flex-wrap items-center gap-2">
          <ActionMenu
            label="Nạp tin"
            icon={<Inbox size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />}
            items={[
              {
                key: 'raw',
                label: 'Kho tin thô',
                description: 'Chọn thủ công tin chưa lên báo',
                icon: <Inbox size={13} strokeWidth={1.5} />,
                onSelect: () => setShowRawModal(true),
              },
              {
                key: 'ingest',
                label: showIngest ? 'Đóng gửi nhanh link' : 'Gửi nhanh link',
                description: 'Dán URL web, YouTube, Reddit, FB/X',
                icon: <Link2 size={13} strokeWidth={1.5} />,
                active: showIngest,
                onSelect: () => setShowIngest((v) => !v),
              },
            ]}
          />

          <ActionMenu
            label="Chạy lại & Tiện ích"
            icon={<Wrench size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />}
            disabled={isBulkTaskRunning && !backfilling && !backfillingInterests}
            items={[
              {
                key: 'rerun-weak',
                label: `Làm lại tin yếu / thiếu form (${bulkTargets.weakCount})`,
                description: 'Trích HTML→Markdown (bảng, link, mục) + AI',
                icon: <RefreshCw size={13} strokeWidth={1.5} />,
                disabled: bulkBusy || isBulkTaskRunning || bulkTargets.weakCount === 0,
                onSelect: () => void handleRerunPlatformTarget('weak'),
              },
              {
                key: 'rerun-yt',
                label: `Chạy lại YouTube (${bulkTargets.youtubeCount})`,
                description: 'Tải transcript + tóm tắt AI + comment',
                icon: <Play size={13} strokeWidth={1.5} />,
                disabled: bulkBusy || isBulkTaskRunning || bulkTargets.youtubeCount === 0,
                onSelect: () => void handleRerunPlatformTarget('youtube'),
              },
              {
                key: 'rerun-rd',
                label: `Chạy lại Reddit (${bulkTargets.redditCount})`,
                description: 'Tải nội dung/ảnh + AI + top 5 comment',
                icon: <MessageSquare size={13} strokeWidth={1.5} />,
                disabled: bulkBusy || isBulkTaskRunning || bulkTargets.redditCount === 0,
                onSelect: () => void handleRerunPlatformTarget('reddit'),
              },
              {
                key: 'backfill-meta',
                label: 'Đồng bộ metadata',
                description: 'Cập nhật tên nguồn, tác giả, vùng',
                icon: <Database size={13} strokeWidth={1.5} />,
                separatorBefore: true,
                busy: backfilling,
                disabled: backfilling,
                onSelect: () => void handleBackfillMetadata(),
              },
              ...(interestOnly
                ? [
                    {
                      key: 'backfill-interest',
                      label: 'Lọc lại tin Telegram cũ',
                      description: 'Gắn nhãn Quan tâm cho link gửi tay',
                      icon: <RefreshCw size={13} strokeWidth={1.5} />,
                      busy: backfillingInterests,
                      disabled: backfillingInterests,
                      onSelect: () => void handleBackfillInterests(),
                    },
                  ]
                : []),
            ]}
          />

          {isStatusRunning ? (
            <button
              type="button"
              disabled={stoppingSync}
              onClick={() => void handleStopNewsSync()}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
            >
              <Square size={11} strokeWidth={2} />
              <span>{stoppingSync ? 'Đang dừng…' : 'Dừng quét'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSync()}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <span>Quét tin ngay</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handlePublish()}
            disabled={publishing}
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
          >
            {publishing ? (
              <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <Send size={14} strokeWidth={1.5} />
            )}
            <span>{publishing ? 'Đang xuất bản…' : 'Xuất bản Vercel'}</span>
          </button>
        </div>
      </header>

      <WeeklySectionSlot tab={interestOnly ? 'interests' : region} />

      {feedback && (
        <div
          role="status"
          className={`rounded-[8px] border px-3 py-2 text-[13px] ${
            feedback.kind === 'ok'
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Live Sync Progress Bar */}
      {syncStatus && (syncStatus.running || syncStatus.phase !== 'idle') && (
        <section
          aria-label="Tiến độ quét tin tức"
          className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {syncStatus.running && (
                <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              )}
              <span className="font-medium text-[var(--text-primary)]">
                {phaseLabelVi(syncStatus.phase)}
              </span>
              {syncStatus.running && syncStatus.phase === 'fetching' && syncStatus.sourceTotal > 0 && (
                <span className="num-tabular truncate text-[var(--text-secondary)]">
                  {syncStatus.sourceIndex}/{syncStatus.sourceTotal}: {syncStatus.currentSourceName}
                </span>
              )}
              {syncStatus.running && syncStatus.phase === 'summarizing' && syncStatus.clusterTotal > 0 && (
                <span className="num-tabular truncate text-[var(--text-secondary)]">
                  {syncStatus.clusterIndex}/{syncStatus.clusterTotal}: {syncStatus.currentClusterTitle}
                </span>
              )}
            </div>

            <div className="num-tabular flex flex-wrap items-center gap-3 text-[var(--text-muted)]">
              <span>Giữ {syncStatus.itemsKept} tin</span>
              <span>Bỏ cũ {syncStatus.itemsSkippedOld}</span>
              <span>Nguồn OK {syncStatus.sourcesOk}</span>
              {syncStatus.sourcesFailed > 0 && (
                <span className="text-[var(--sem-danger)]">Lỗi {syncStatus.sourcesFailed}</span>
              )}
              {syncStatus.running && (
                <button
                  type="button"
                  disabled={stoppingSync}
                  onClick={() => void handleStopNewsSync()}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
                >
                  <Square size={11} strokeWidth={2} />
                  <span>{stoppingSync ? 'Đang dừng…' : 'Dừng quét'}</span>
                </button>
              )}
              {syncStatus.recentLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                >
                  {logsExpanded ? <ChevronDown size={13} strokeWidth={1.5} /> : <ChevronRight size={13} strokeWidth={1.5} />}
                  <span>Nhật ký ({syncStatus.recentLogs.length})</span>
                </button>
              )}
            </div>
          </div>

          {syncStatus.running && (() => {
            const total =
              syncStatus.phase === 'summarizing' ? syncStatus.clusterTotal : syncStatus.sourceTotal;
            const current =
              syncStatus.phase === 'summarizing' ? syncStatus.clusterIndex : syncStatus.sourceIndex;
            const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
            return (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                <div
                  className="h-full bg-[var(--accent)]"
                  style={{ width: `${pct}%` }}
                />
              </div>
            );
          })()}

          {syncStatus.lastError && !syncStatus.running && syncStatus.phase === 'error' && (
            <p className="text-[var(--sem-danger)]">{syncStatus.lastError}</p>
          )}

          {logsExpanded && syncStatus.recentLogs.length > 0 && (
            <ul className="space-y-0.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
              {syncStatus.recentLogs.map((line, i) => (
                <li key={i} className="truncate">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {promoteProgress && promoteProgress.running && (
        <section
          aria-label="Tiến độ đưa tin thô vào Chờ duyệt"
          className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                Đang duyệt &amp; đăng từ kho tin thô {promoteProgress.currentIndex}/{promoteProgress.total}
              </span>
              {promoteProgress.currentTitle && (
                <span className="truncate text-[var(--text-secondary)]">
                  {promoteProgress.currentTitle}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!showRawModal && (
                <button
                  type="button"
                  onClick={() => setShowRawModal(true)}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  Xem tiến độ
                </button>
              )}
              <button
                type="button"
                onClick={handleStopPromoteRawItems}
                className="rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                Dừng lọc tin thô
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
            <div
              className="h-full bg-[var(--accent)]"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    (promoteProgress.currentIndex / Math.max(1, promoteProgress.total)) * 100,
                  ),
                )}%`,
              }}
            />
          </div>
        </section>
      )}

      {bulkTaskStatus && bulkTaskStatus.running && (
        <section
          aria-label="Tiến độ tác vụ hàng loạt chạy nền"
          className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={14} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span className="num-tabular font-medium text-[var(--text-primary)]">
                {bulkTaskStatus.kind === 'deep_dive'
                  ? `Đang tìm hiểu sâu (nền server) ${bulkTaskStatus.currentIndex}/${bulkTaskStatus.total}`
                  : `Đang tóm tắt lại AI (nền server) ${bulkTaskStatus.currentIndex}/${bulkTaskStatus.total}`}
              </span>
              {bulkTaskStatus.currentTitle && (
                <span className="truncate text-[var(--text-secondary)]">
                  {bulkTaskStatus.currentTitle}
                </span>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                Xong: {bulkTaskStatus.succeeded}
                {bulkTaskStatus.fallbackCount > 0 ? ` · Dự phòng: ${bulkTaskStatus.fallbackCount}` : ''}
                {bulkTaskStatus.failed > 0 ? ` · Lỗi: ${bulkTaskStatus.failed}` : ''}
              </span>
              {bulkTaskStatus.recentLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkLogsExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                >
                  {bulkLogsExpanded ? (
                    <ChevronDown size={13} strokeWidth={1.5} />
                  ) : (
                    <ChevronRight size={13} strokeWidth={1.5} />
                  )}
                  <span>Nhật ký ({bulkTaskStatus.recentLogs.length})</span>
                </button>
              )}
              <button
                type="button"
                disabled={stoppingBulkTask}
                onClick={() => void handleStopBulkTask()}
                className="rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90 disabled:opacity-50"
              >
                {stoppingBulkTask ? 'Đang dừng…' : 'Dừng tác vụ AI'}
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
            <div
              className="h-full bg-[var(--accent)]"
              style={{
                width: `${Math.min(
                  100,
                  Math.round(
                    (bulkTaskStatus.currentIndex / Math.max(1, bulkTaskStatus.total)) * 100,
                  ),
                )}%`,
              }}
            />
          </div>
          {bulkLogsExpanded && bulkTaskStatus.recentLogs.length > 0 && (
            <ul className="space-y-0.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
              {bulkTaskStatus.recentLogs.map((line, i) => (
                <li key={i} className="truncate">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {showIngest && (
        <div
          role="group"
          aria-label="Gửi nhanh link"
          className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5"
        >
          <div className="space-y-1">
            <label htmlFor="quick-ingest-url" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Liên kết bài viết, YouTube, Reddit, Facebook hoặc X
            </label>
            <input
              id="quick-ingest-url"
              type="url"
              value={ingestUrl}
              onChange={(e) => setIngestUrl(e.target.value)}
              placeholder="https://..."
              className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="quick-ingest-text" className="text-[12px] font-medium text-[var(--text-secondary)]">
              Đoạn trích hoặc ghi chú (nên dán kèm nếu là link Facebook hoặc X kín)
            </label>
            <textarea
              id="quick-ingest-text"
              rows={3}
              value={ingestPastedText}
              onChange={(e) => setIngestPastedText(e.target.value)}
              placeholder="Dán nội dung bài đăng hoặc ghi chú ngắn tại đây..."
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--text-muted)]">
              Link web (kể cả trang ít chữ HTML) sẽ tự lưu vào mục Quan tâm. Link Facebook/X cần dán kèm đoạn trích.
            </span>
            <button
              type="button"
              onClick={() => void handleIngestSubmit()}
              disabled={ingesting || !ingestUrl.trim()}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {ingesting ? (
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <Link2 size={14} strokeWidth={1.5} />
              )}
              <span>{ingesting ? 'Đang xử lý…' : 'Lưu vào Quan tâm'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Status Tabs + Compact 2-Row Controls */}
      <div className="space-y-3 border-b border-[var(--border-hairline)] pb-3">
        <HorizontalScrollStrip fadeBg="var(--bg-canvas)" innerClassName="gap-1.5">
          {statusTabs.map((tab) => {
            const active = statusTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusTab(tab.key)}
                className={`radar-transition-surface inline-flex h-9 sm:h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="num-tabular text-[12px] opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </HorizontalScrollStrip>

        <div className="space-y-2">
          {/* Row 1: Full-width search input with tightly centered icon */}
          <div className="relative h-10 sm:h-9 w-full">
            <Search
              size={14}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tiêu đề, tóm tắt tin tức…"
              aria-label="Tìm kiếm tin tức"
              className="h-full w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-9 pr-9 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa từ khóa"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {searchQuery.trim().length > 0 && statusTab !== 'archived' && !interestOnly && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={includeArchivedSearch}
                onChange={(e) => setIncludeArchivedSearch(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span>Tìm cả trong Kho lưu trữ cũ (FTS5 không dấu)</span>
            </label>
          )}

          {/* Row 2: Balanced equal-column dropdowns (single aligned row on desktop) */}
          <div
            className={`grid grid-cols-2 gap-2 ${
              region !== 'vn' ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-4'
            }`}
          >
            {region !== 'vn' && (
              <select
                aria-label="Loại nguồn"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as 'all' | NewsSourceKind)}
                className="h-10 sm:h-8 w-full min-w-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
              >
                <option value="all">Mọi loại nguồn</option>
                <option value="rss">Web RSS</option>
                <option value="youtube">YouTube</option>
                <option value="reddit">Reddit</option>
                <option value="hn">Hacker News</option>
                <option value="manual">Nạp tay</option>
              </select>
            )}

            <select
              aria-label="Nguồn cụ thể"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-10 sm:h-8 w-full min-w-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
            >
              <option value="all">Tất cả nguồn</option>
              {regionSources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Loại nội dung"
              value={mediaFilter}
              onChange={(e) => setMediaFilter(e.target.value as MediaFilterKey)}
              className="h-10 sm:h-8 w-full min-w-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
            >
              <option value="all">Bài &amp; Video</option>
              <option value="article">Bài viết</option>
              <option value="video">Video</option>
            </select>

            <select
              aria-label="Mức tin cậy"
              value={trustFilter}
              onChange={(e) => setTrustFilter(e.target.value as TrustFilterKey)}
              className="h-10 sm:h-8 w-full min-w-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
            >
              <option value="all">Mọi độ tin cậy</option>
              <option value="official">Chính thức</option>
              <option value="multi_source">Nhiều nguồn</option>
              <option value="rumor">Tin đồn</option>
            </select>

            <select
              aria-label="Sắp xếp"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className={`h-10 sm:h-8 w-full min-w-0 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)] ${
                region !== 'vn' ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <option value="recent">Mới nhất</option>
              {region !== 'vn' && <option value="vn_gap">Ước lượng VN Gap</option>}
              {region !== 'vn' && <option value="importance">Quan trọng</option>}
            </select>
          </div>
        </div>
      </div>

      {/* Editorial Hairline List */}
      {loading ? (
        <div className="py-10 text-[13px] text-[var(--text-muted)]">Đang tải cụm tin tức…</div>
      ) : displayedItems.length === 0 ? (
        <div className="space-y-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
          {onlyNeedsRefresh && items.length > 0 ? (
            <>
              <p>Không có cụm tin nào cần làm lại trong danh sách hiện tại.</p>
              <button
                type="button"
                onClick={() => setOnlyNeedsRefresh(false)}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                Bỏ lọc cần làm lại
              </button>
            </>
          ) : region === 'vn' && mediaFilter === 'video' ? (
            <>
              <p>
                Chưa có nguồn YouTube Việt Nam nào được bật. Thêm kênh YouTube (vùng: Việt Nam) trong Cài đặt → Nguồn tin.
              </p>
              {onlyNeedsRefresh && (
                <button
                  type="button"
                  onClick={() => setOnlyNeedsRefresh(false)}
                  className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  Bỏ lọc cần làm lại
                </button>
              )}
            </>
          ) : (
            <>
              <p>
                Chưa có cụm tin phù hợp bộ lọc. Bấm Quét tin ngay để thu thập từ các nguồn đã cấu hình.
              </p>
              {onlyNeedsRefresh && (
                <button
                  type="button"
                  onClick={() => setOnlyNeedsRefresh(false)}
                  className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  Bỏ lọc cần làm lại
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Bulk Selection Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <span>Chọn tất cả ({displayedItems.length})</span>
              </label>

              {statusTab === 'pending' && displayedItems.length > 0 && selectedVisibleCount === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const top = displayedItems.slice(0, 50).map((it) => it.id);
                    setSelectedIds(new Set(top));
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 text-[12px] font-medium text-[var(--sem-positive)] hover:opacity-90"
                >
                  <Check size={12} strokeWidth={1.75} />
                  <span>Chọn nhanh {Math.min(displayedItems.length, 50)} bài chờ</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setOnlyNeedsRefresh((v) => !v)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[12px] font-medium ${
                  onlyNeedsRefresh
                    ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <TriangleAlert size={12} strokeWidth={1.5} />
                <span>Lọc: Cần làm lại ({items.filter(needsRefresh).length})</span>
              </button>

              {tagFilter && (
                <button
                  type="button"
                  onClick={() => setTagFilter('')}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[12px] font-medium text-[var(--accent-text)] hover:opacity-90"
                >
                  <span>Tag: #{tagFilter}</span>
                  <X size={12} strokeWidth={1.5} />
                </button>
              )}

              <div
                role="group"
                aria-label="Kiểu hiển thị tin"
                className="inline-flex h-7 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => toggleLayoutMode('msn')}
                  title="Kiểu lưới MSN (giảm cuộn trang)"
                  aria-label="Kiểu lưới MSN"
                  aria-pressed={layoutMode === 'msn'}
                  className={`inline-flex h-full items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium ${
                    layoutMode === 'msn'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <LayoutGrid size={12} />
                  <span className="hidden sm:inline">MSN</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleLayoutMode('list')}
                  title="Kiểu danh sách chi tiết"
                  aria-label="Kiểu danh sách"
                  aria-pressed={layoutMode === 'list'}
                  className={`inline-flex h-full items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium ${
                    layoutMode === 'list'
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <List size={12} />
                </button>
              </div>
            </div>

            {selectedVisibleCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="num-tabular pr-1 font-medium text-[var(--accent-text)]">
                  {selectedVisibleCount} đã chọn
                </span>

                {statusTab === 'pending' && (
                  <button
                    type="button"
                    disabled={bulkBusy || isBulkTaskRunning}
                    onClick={() => void handleBulkModerate('published')}
                    className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
                  >
                    <Check size={12} strokeWidth={2} />
                    <span>Duyệt &amp; đăng ({selectedVisibleCount})</span>
                  </button>
                )}

                <ActionMenu
                  size="sm"
                  tone="accent"
                  label="Xử lý AI"
                  icon={<Sparkles size={12} strokeWidth={1.5} />}
                  disabled={bulkBusy || isBulkTaskRunning}
                  items={[
                    {
                      key: 'resummarize',
                      label: `Tóm tắt lại AI (${selectedVisibleCount})`,
                      description: 'Lấy transcript YT / nội dung + cmt Reddit nếu có',
                      icon: <RefreshCw size={13} strokeWidth={1.5} />,
                      onSelect: () => void handleBulkResummarize(),
                    },
                    ...(region !== 'vn'
                      ? [
                          {
                            key: 'deep-dive',
                            label: `Tìm hiểu sâu (${selectedVisibleIntlCount})`,
                            description: 'Chỉ áp dụng cho tin Quốc tế',
                            icon: <FileSearch size={13} strokeWidth={1.5} />,
                            disabled: selectedVisibleIntlCount === 0,
                            onSelect: handleBulkDeepDiveClick,
                          },
                        ]
                      : []),
                  ]}
                />

                <ActionMenu
                  size="sm"
                  label="Trạng thái"
                  icon={<Check size={12} strokeWidth={1.5} />}
                  disabled={bulkBusy || isBulkTaskRunning}
                  items={[
                    {
                      key: 'pub',
                      label: `Duyệt & đăng (${selectedVisibleCount})`,
                      icon: <Check size={13} strokeWidth={1.5} className="text-[var(--sem-positive)]" />,
                      onSelect: () => void handleBulkModerate('published'),
                    },
                    {
                      key: 'pending',
                      label: `Chờ duyệt (${selectedVisibleCount})`,
                      icon: <Clock size={13} strokeWidth={1.5} />,
                      onSelect: () => void handleBulkModerate('pending'),
                    },
                    {
                      key: 'hidden',
                      label: `Ẩn (${selectedVisibleCount})`,
                      icon: <EyeOff size={13} strokeWidth={1.5} />,
                      danger: true,
                      separatorBefore: true,
                      onSelect: () => void handleBulkModerate('hidden'),
                    },
                  ]}
                />

                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setSelectedIds(new Set())}
                  className="inline-flex h-7 items-center px-2 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Bỏ chọn
                </button>
              </div>
            )}
          </div>

          <div
            className={
              layoutMode === 'msn'
                ? 'grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'
                : 'divide-y divide-[var(--border-hairline)]'
            }
          >
            {pagedItems.map((item, idx) => {
              const badge = resolveTrustBadgeMeta(item);
              const commentsPlatform = detectCommentsPlatform(item.source_links);
              const hasVideo =
                item.primary_media_type === 'video' && isSafeYoutubeNocookieEmbed(item.video_embed_url);
              const isBusy = busyId === item.id;
              const isFirst = idx === 0;
              const isSelected = selectedIds.has(item.id);

              if (layoutMode === 'msn') {
                const isHeroLead = page === 1 && pagedItems.length >= 3 && idx === 0;
                return (
                  <article
                    key={item.id}
                    onClick={() => {
                      setDeepDiveError(null);
                      setDrawerInitialScroll(null);
                      setDrawerClusterId(item.id);
                    }}
                    className={`radar-transition-surface group flex cursor-pointer flex-col overflow-hidden rounded-[10px] border bg-[var(--bg-card)] hover:border-[var(--accent-border)] ${
                      isSelected ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]' : 'border-[var(--border-hairline)]'
                    } ${isHeroLead ? 'md:col-span-2 xl:col-span-2' : ''}`}
                  >
                    {(hasVideo || item.hero_image_url) && (
                      <div className="relative w-full shrink-0 overflow-hidden bg-[var(--bg-surface)]">
                        {hasVideo && item.video_embed_url ? (
                          <YoutubeLiteFacade
                            embedUrl={item.video_embed_url}
                            thumbUrl={item.hero_image_url}
                            title={item.headline_vi}
                            priority={isFirst}
                          />
                        ) : item.hero_image_url ? (
                          <SafeMediaImage
                            src={item.hero_image_url}
                            alt={item.headline_vi}
                            sourceLabel={item.source_links[0]?.source_name}
                            loading={idx < 3 ? 'eager' : 'lazy'}
                            containerClassName={`w-full ${
                              isHeroLead ? 'aspect-[16/9] max-h-[260px]' : 'aspect-[16/9] max-h-[168px]'
                            }`}
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                      </div>
                    )}

                    <div className="flex flex-1 flex-col gap-2 p-3">
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Chọn ${item.headline_vi}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelectRow(item.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          {item.region !== 'vn' && (
                            <span className={`rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                              {badge.label}
                            </span>
                          )}
                          {item.source_links[0]?.source_name && (
                            <span className="truncate font-medium text-[var(--text-secondary)]">
                              {item.source_links[0].source_name}
                            </span>
                          )}
                          {item.region !== 'vn' && (
                            <span className="num-tabular font-medium text-[var(--accent-text)]">
                              {item.importance_score}đ
                            </span>
                          )}
                          <span className="num-tabular">{formatUpdatedAtVi(item.updated_at)}</span>
                        </div>
                      </div>

                      <h2
                        className={`line-clamp-2 font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)] ${
                          isHeroLead ? 'text-[18px]' : 'text-[14.5px]'
                        }`}
                      >
                        {item.headline_vi}
                      </h2>

                      <p
                        className={`text-[12.5px] leading-relaxed text-[var(--text-secondary)] ${
                          isHeroLead ? 'line-clamp-3' : 'line-clamp-2'
                        }`}
                      >
                        {item.summary_vi}
                      </p>

                      {needsRefresh(item) && (
                        <span className="inline-flex w-fit items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--sem-warning)]">
                          <TriangleAlert size={10} />
                          <span>Cần làm lại</span>
                        </span>
                      )}

                      <div
                        className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] pt-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            disabled={interestBusyId === item.id || isBusy || bulkBusy || isBulkTaskRunning}
                            aria-pressed={Boolean(item.is_interest)}
                            onClick={() => void handleToggleInterest(item.id, !item.is_interest)}
                            aria-label={item.is_interest ? 'Bỏ quan tâm' : 'Đánh dấu quan tâm'}
                            className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium disabled:opacity-50 ${
                              item.is_interest
                                ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Bookmark size={12} className={item.is_interest ? 'fill-current' : ''} />
                          </button>

                          {commentsPlatform && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeepDiveError(null);
                                setDrawerInitialScroll('comments');
                                setDrawerClusterId(item.id);
                              }}
                              aria-label="Mở bình luận"
                              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                            >
                              <MessageSquare size={12} />
                              {item.comments && item.comments.length > 0 && (
                                <span className="num-tabular">{item.comments.length}</span>
                              )}
                            </button>
                          )}

                          {item.status !== 'published' && (
                            <button
                              type="button"
                              disabled={isBusy || bulkBusy || isBulkTaskRunning}
                              onClick={() => void handleModerate(item.id, 'published')}
                              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 text-[11px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
                            >
                              <Check size={12} />
                              <span>Duyệt</span>
                            </button>
                          )}
                        </div>

                        <ActionMenu
                          size="sm"
                          hideChevron
                          ariaLabel="Thao tác khác"
                          icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                          disabled={isBusy || bulkBusy || isBulkTaskRunning}
                          items={[
                            ...(item.status !== 'pending'
                              ? [
                                  {
                                    key: 'pending',
                                    label: 'Chuyển Chờ duyệt',
                                    icon: <Clock size={13} strokeWidth={1.5} />,
                                    onSelect: () => void handleModerate(item.id, 'pending'),
                                  },
                                ]
                              : []),
                            ...(item.status !== 'hidden'
                              ? [
                                  {
                                    key: 'hide',
                                    label: 'Ẩn nhanh',
                                    icon: <EyeOff size={13} strokeWidth={1.5} />,
                                    danger: true,
                                    onSelect: () => void handleModerate(item.id, 'hidden'),
                                  },
                                ]
                              : []),
                            ...(interestOnly
                              ? [
                                  {
                                    key: 'delete',
                                    label: 'Xóa vĩnh viễn',
                                    icon: <Trash2 size={13} strokeWidth={1.5} />,
                                    danger: true,
                                    separatorBefore: true,
                                    onSelect: () =>
                                      void handleDeleteCluster(item.id, item.headline_vi),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                    </div>
                  </article>
                );
              }

              return (
                <article
                  key={item.id}
                  onClick={() => {
                    setDeepDiveError(null);
                    setDrawerInitialScroll(null);
                    setDrawerClusterId(item.id);
                  }}
                  className="radar-transition-surface group cursor-pointer space-y-2.5 py-4 first:pt-2 hover:bg-[var(--bg-surface)]/50"
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      aria-label={`Chọn ${item.headline_vi}`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleSelectRow(item.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="type-meta flex flex-wrap items-center gap-1.5 text-[var(--text-muted)]">
                        {item.region !== 'vn' && (
                          <>
                            <span
                              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              {item.category}
                            </span>
                          </>
                        )}
                        {item.source_links[0]?.source_name && (
                          <span className="font-medium text-[var(--text-secondary)]">
                            {item.source_links[0].source_name}
                          </span>
                        )}
                        {item.source_links[0]?.author && (
                          <span>Tác giả: {item.source_links[0].author}</span>
                        )}
                        {item.vn_gap_estimate !== null && item.region !== 'vn' && (
                          <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            Chưa nóng ở VN (ước lượng {item.vn_gap_estimate})
                          </span>
                        )}
                        {needsRefresh(item) && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]">
                            <TriangleAlert size={11} strokeWidth={1.5} />
                            <span>Cần làm lại</span>
                          </span>
                        )}
                        {item.region !== 'vn' && item.deep_analysis && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-positive)]">
                            <BookOpenCheck size={11} strokeWidth={1.5} />
                            <span>
                              Đã tìm hiểu sâu ({item.deep_analysis.engine === 'strata' ? 'Strata' : 'Dự phòng'})
                            </span>
                          </span>
                        )}
                        {item.region !== 'vn' && (
                          <span className="num-tabular">
                            Điểm {item.importance_score}
                          </span>
                        )}
                        <span className="num-tabular">
                          Cập nhật lúc {formatUpdatedAtVi(item.updated_at)}
                        </span>
                      </div>

                      <h2 className="type-title font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                        {item.headline_vi}
                      </h2>

                      <p className="type-body text-[var(--text-secondary)]">
                        {item.summary_vi}
                      </p>

                      {item.tags && item.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {item.tags.slice(0, 4).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTagFilter((prev) => (prev === tag ? '' : tag));
                              }}
                              className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                                tagFilter === tag
                                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              #{tag}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.region !== 'vn' && item.takeaway_vi && (
                        <p className="type-small text-[var(--text-primary)]">
                          <span className="font-medium text-[var(--accent-text)]">Điểm cần biết: </span>
                          {item.takeaway_vi}
                        </p>
                      )}

                      {hasVideo && item.video_embed_url && (
                        <div className="max-w-xl pt-1">
                          <YoutubeLiteFacade
                            embedUrl={item.video_embed_url}
                            thumbUrl={item.hero_image_url}
                            title={item.headline_vi}
                            priority={isFirst}
                          />
                        </div>
                      )}

                      {!hasVideo && item.hero_image_url && (
                        <div className="pt-1">
                          <SafeMediaImage
                            src={item.hero_image_url}
                            alt={item.headline_vi}
                            sourceLabel={item.source_links[0]?.source_name}
                            loading={isFirst ? 'eager' : 'lazy'}
                            fetchPriority={isFirst ? 'high' : undefined}
                            containerClassName="aspect-[16/9] max-h-56 w-full max-w-md rounded-[8px] border border-[var(--border-hairline)]"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
                        <div className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
                          <span>Bài do AI tổng hợp</span>
                          {item.source_links.slice(0, 3).map((link) => (
                            <a
                              key={link.url}
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                            >
                              <span className="max-w-[180px] truncate">{link.title}</span>
                              <ExternalLink size={11} strokeWidth={1.5} />
                            </a>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={interestBusyId === item.id || isBusy || bulkBusy || isBulkTaskRunning}
                            aria-pressed={Boolean(item.is_interest)}
                            onClick={() => void handleToggleInterest(item.id, !item.is_interest)}
                            className={`radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50 ${
                              item.is_interest
                                ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Bookmark
                              size={13}
                              strokeWidth={1.5}
                              className={item.is_interest ? 'fill-current' : ''}
                            />
                            <span>{item.is_interest ? 'Đã quan tâm' : 'Quan tâm'}</span>
                          </button>

                          {commentsPlatform && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeepDiveError(null);
                                setDrawerInitialScroll('comments');
                                setDrawerClusterId(item.id);
                              }}
                              className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                            >
                              <MessageSquare size={13} strokeWidth={1.5} />
                              <span>
                                Comment
                                {item.comments && item.comments.length > 0
                                  ? ` (${item.comments.length})`
                                  : ''}
                              </span>
                            </button>
                          )}

                          {item.status !== 'published' && (
                            <button
                              type="button"
                              disabled={isBusy || bulkBusy || isBulkTaskRunning}
                              onClick={() => void handleModerate(item.id, 'published')}
                              className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
                            >
                              <Check size={13} strokeWidth={1.5} />
                              <span>Duyệt &amp; đăng</span>
                            </button>
                          )}

                          <ActionMenu
                            size="sm"
                            hideChevron
                            ariaLabel="Thao tác khác"
                            icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                            disabled={isBusy || bulkBusy || isBulkTaskRunning}
                            items={[
                              ...(item.status !== 'pending'
                                ? [
                                    {
                                      key: 'pending',
                                      label: 'Chuyển Chờ duyệt',
                                      icon: <Clock size={13} strokeWidth={1.5} />,
                                      onSelect: () => void handleModerate(item.id, 'pending'),
                                    },
                                  ]
                                : []),
                              ...(item.status !== 'hidden'
                                ? [
                                    {
                                      key: 'hide',
                                      label: 'Ẩn nhanh',
                                      icon: <EyeOff size={13} strokeWidth={1.5} />,
                                      danger: true,
                                      onSelect: () => void handleModerate(item.id, 'hidden'),
                                    },
                                  ]
                                : []),
                              ...(interestOnly
                                ? [
                                    {
                                      key: 'delete',
                                      label: 'Xóa vĩnh viễn',
                                      icon: <Trash2 size={13} strokeWidth={1.5} />,
                                      danger: true,
                                      separatorBefore: true,
                                      onSelect: () =>
                                        void handleDeleteCluster(item.id, item.headline_vi),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <PaginationBar
            totalItems={displayedItems.length}
            page={page}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />
        </div>
      )}

      {/* Confirmation modal when selected items already have deep-dive history */}
      {deepDiveConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận chạy lại Tìm hiểu sâu"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeepDiveConfirm(null);
          }}
        >
          <div className="w-full max-w-lg space-y-4 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 shadow-lg">
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Phát hiện {deepDiveConfirm.alreadyAnalyzed.length}/{deepDiveConfirm.all.length} bài đã từng Tìm hiểu sâu
              </h2>
              <p className="text-[13px] leading-[1.5] text-[var(--text-secondary)]">
                Các bài dưới đây đã có lịch sử phân tích sâu hiển thị trong bài chi tiết. Bạn muốn bỏ qua hay chạy lại để ghi đè kết quả mới?
              </p>
            </div>

            <ul className="max-h-44 space-y-1.5 overflow-y-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-[12px]">
              {deepDiveConfirm.alreadyAnalyzed.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                    {item.headline_vi}
                  </span>
                  <span className="num-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                    {item.deep_analysis?.analyzed_at
                      ? formatUpdatedAtVi(item.deep_analysis.analyzed_at)
                      : 'Đã phân tích'}
                    {item.deep_analysis
                      ? ` · ${item.deep_analysis.engine === 'strata' ? 'Strata' : 'Dự phòng'}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeepDiveConfirm(null)}
                className="radar-transition-surface inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Hủy
              </button>
              {deepDiveConfirm.fresh.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    void runBulkDeepDive(
                      deepDiveConfirm.fresh,
                      deepDiveConfirm.alreadyAnalyzed.length,
                    )
                  }
                  className="radar-transition-surface inline-flex h-9 items-center whitespace-nowrap rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 text-[12px] font-medium text-[var(--accent-text)] hover:opacity-90"
                >
                  Chỉ chạy bài mới ({deepDiveConfirm.fresh.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => void runBulkDeepDive(deepDiveConfirm.all, 0)}
                className="radar-transition-surface inline-flex h-9 items-center rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
              >
                Chạy lại tất cả ({deepDiveConfirm.all.length})
              </button>
            </div>
          </div>
        </div>
      )}

      <RawItemsModal
        open={showRawModal}
        defaultRegion={region}
        promoteProgress={promoteProgress}
        onClose={() => setShowRawModal(false)}
        onStartPromote={(picked) => void handleStartPromoteRawItems(picked)}
        onStopPromote={handleStopPromoteRawItems}
      />

      <NewsDetailDrawer
        cluster={drawerCluster}
        busy={Boolean(drawerCluster && (busyId === drawerCluster.id || bulkBusy || isBulkTaskRunning))}
        interestBusy={Boolean(drawerCluster && interestBusyId === drawerCluster.id)}
        deepDiving={Boolean(drawerCluster && deepDiveBusyId === drawerCluster.id)}
        resummarizing={Boolean(drawerCluster && resummarizeBusyId === drawerCluster.id)}
        deepDiveError={deepDiveError}
        initialScrollTarget={drawerInitialScroll}
        onClearInitialScroll={() => setDrawerInitialScroll(null)}
        onSelectCluster={(nextId) => {
          setDeepDiveError(null);
          setDrawerInitialScroll(null);
          setDrawerClusterId(nextId);
        }}
        onFilterByTag={(tag) => {
          setTagFilter(tag);
          setDrawerClusterId(null);
        }}
        onClose={() => {
          setDeepDiveError(null);
          setDrawerInitialScroll(null);
          setDrawerClusterId(null);
        }}
        onModerate={(id, status) => void handleModerate(id, status)}
        onToggleInterest={(id, nextValue) => void handleToggleInterest(id, nextValue)}
        onClusterUpdated={(updated) => {
          setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
        }}
        onCommentsFetched={handleCommentsFetched}
        onDeepDive={(id) => void handleDeepDive(id)}
        onStopDeepDive={handleStopSingleDeepDive}
        onResummarize={(id) => void handleResummarizeOne(id)}
        onStopResummarize={handleStopSingleResummarize}
        onDelete={(id) => void performDeleteCluster(id)}
      />
    </div>
  );
}
