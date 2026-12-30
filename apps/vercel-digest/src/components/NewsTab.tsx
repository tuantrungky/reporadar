import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutGrid,
  List,
  Play,
  Rss,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { trackSafe } from '../analytics';
import {
  formatCompactDateVi,
  loadSavedNewsIds,
  resolveTrustBadgeMeta,
  toggleSavedNewsId,
  trustBadgeToneClass,
} from '../editorial';
import type {
  NewsEditionResponse,
  PublicNewsCluster,
  PublicNewsSnapshot,
} from '../types';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import { NewsDetailDrawer } from './NewsDetailDrawer';
import { SafeMediaImage } from './SafeMediaImage';
import { normalizeVi } from '../lib/search';
import {
  WeeklyInfographicBanner,
  WeeklyInfographicDrawer,
  buildVercelWeeklySnapshot,
  fetchRemoteWeeklySnapshot,
} from './weekly';
import {
  PaginationBar,
  persistPageSize,
  readStoredPageSize,
  type PageSizeOption,
} from './PaginationBar';

interface NewsTabProps {
  region?: 'intl' | 'vn';
  interestOnly?: boolean;
  savedNewsIds?: Set<string>;
  onToggleSaveNews?: (id: string) => void;
  selectedDate: string;
  initialFocusId: string | null;
  onSelectFocusId?: (id: string) => void;
  onClearFocusId: () => void;
}

type MediaFilter = 'all' | 'article' | 'video';
type SortKey = 'recent' | 'importance' | 'vn_gap';

function formatUpdatedTimeVi(iso: string): string {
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

function isSafeYoutubeEmbed(url: string | null): url is string {
  return typeof url === 'string' && /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url);
}

function YoutubeLitePlayer({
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

export function NewsTab({
  region = 'intl',
  interestOnly = false,
  savedNewsIds: controlledSavedNewsIds,
  onToggleSaveNews,
  selectedDate,
  initialFocusId,
  onSelectFocusId,
  onClearFocusId,
}: NewsTabProps) {
  const [snapshot, setSnapshot] = useState<PublicNewsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [localSavedNewsIds, setLocalSavedNewsIds] = useState<Set<string>>(loadSavedNewsIds);
  const activeSavedNewsIds = controlledSavedNewsIds ?? localSavedNewsIds;
  const handleToggleSaveNews = useCallback(
    (id: string) => {
      if (onToggleSaveNews) {
        onToggleSaveNews(id);
      } else {
        setLocalSavedNewsIds((prev) => toggleSavedNewsId(prev, id));
      }
    },
    [onToggleSaveNews],
  );

  const [filterOpen, setFilterOpen] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [layoutMode, setLayoutMode] = useState<'msn' | 'list'>(() => {
    try {
      return window.localStorage.getItem('rr_news_layout') === 'list' ? 'list' : 'msn';
    } catch {
      return 'msn';
    }
  });
  const toggleLayout = (mode: 'msn' | 'list') => {
    setLayoutMode(mode);
    try {
      window.localStorage.setItem('rr_news_layout', mode);
    } catch {
      // ignore
    }
  };
  const [pageSize, setPageSize] = useState<PageSizeOption>(readStoredPageSize);
  const [page, setPage] = useState(1);
  const [drawerCluster, setDrawerCluster] = useState<PublicNewsCluster | null>(null);
  const [openedViaDeepLink, setOpenedViaDeepLink] = useState(false);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [remoteWeekly, setRemoteWeekly] = useState<import('./weekly').WeeklyInfographicSnapshot | null>(null);
  const deepLinkOpenedRef = useRef(false);
  const filterWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchRemoteWeeklySnapshot().then((s) => {
      if (!cancelled && s) setRemoteWeekly(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const weeklyTabKey: 'intl' | 'vn' | 'interests' = interestOnly
    ? 'interests'
    : region === 'vn'
      ? 'vn'
      : 'intl';
  const weeklySnapshot = useMemo(() => {
    if (remoteWeekly) return remoteWeekly;
    if (!snapshot) return null;
    return buildVercelWeeklySnapshot(null, snapshot);
  }, [remoteWeekly, snapshot]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (filterWrapRef.current && target && !filterWrapRef.current.contains(target)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filterOpen]);

  const loadNews = useCallback(async (dateParam: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = dateParam === 'latest' ? '' : `?date=${encodeURIComponent(dateParam)}`;
      const res = await fetch(`/api/news${qs}`);
      if (!res.ok) {
        if (res.status === 404) {
          setSnapshot(null);
          return;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as NewsEditionResponse;
      setSnapshot(data.news);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được bản tin AI.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNews(selectedDate);
  }, [loadNews, selectedDate]);

  useEffect(() => {
    if (!snapshot || !initialFocusId || deepLinkOpenedRef.current) return;
    const match = snapshot.clusters.find((c) => c.id === initialFocusId);
    if (match) {
      deepLinkOpenedRef.current = true;
      setOpenedViaDeepLink(true);
      setDrawerCluster(match);
    }
  }, [initialFocusId, snapshot]);

  const handleOpenCluster = (cluster: PublicNewsCluster) => {
    // Mark deepLinkOpenedRef so updating focusNewsId never triggers the deep-link effect
    // and accidentally flips isDeepLink from false -> true (which broke swipe-back!).
    deepLinkOpenedRef.current = true;
    setOpenedViaDeepLink(false);
    setDrawerCluster(cluster);
    onSelectFocusId?.(cluster.id);
    trackSafe('read_news', { id: cluster.id });
  };

  const handleCloseDrawer = () => {
    setDrawerCluster(null);
    setOpenedViaDeepLink(false);
    onClearFocusId();
  };

  useEffect(() => {
    setPage(1);
  }, [region, mediaFilter, kindFilter, sourceFilter, tagFilter, searchQuery, sortBy, selectedDate, pageSize]);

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

  const regionClusters = useMemo(() => {
    if (!snapshot) return [];
    if (interestOnly) {
      return snapshot.clusters.filter(
        (c) => Boolean(c.is_interest) || c.submitted_via === 'telegram' || activeSavedNewsIds.has(c.id),
      );
    }
    return snapshot.clusters.filter(
      (c) =>
        (c.region ?? 'intl') === region &&
        !c.is_interest &&
        c.submitted_via !== 'telegram',
    );
  }, [activeSavedNewsIds, interestOnly, region, snapshot]);

  const sourceOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string; kind: string }>();
    for (const c of regionClusters) {
      for (const s of c.source_links) {
        if (!s.source_id) continue;
        if (!map.has(s.source_id)) {
          map.set(s.source_id, {
            id: s.source_id,
            label: s.source_name || s.source_id,
            kind: s.kind,
          });
        }
      }
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [regionClusters]);

  const filteredClusters = useMemo(() => {
    const q = normalizeVi(searchQuery.trim());
    const filtered = regionClusters.filter((c) => {
      if (mediaFilter !== 'all' && c.primary_media_type !== mediaFilter) return false;
      if (kindFilter !== 'all' && !c.source_links.some((s) => s.kind === kindFilter)) return false;
      if (sourceFilter !== 'all' && !c.source_links.some((s) => s.source_id === sourceFilter)) return false;
      if (tagFilter && !(c.tags ?? []).some((t) => t.toLowerCase() === tagFilter.toLowerCase())) {
        return false;
      }
      if (q) {
        const hay = normalizeVi(
          `${c.headline_vi} ${c.summary_vi} ${c.takeaway_vi} ${c.category} ${(c.tags ?? []).join(' ')}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === 'importance') {
        if (b.importance_score !== a.importance_score) return b.importance_score - a.importance_score;
        const tb = Date.parse(b.updated_at);
        const ta = Date.parse(a.updated_at);
        return Number.isFinite(tb) && Number.isFinite(ta) ? tb - ta : 0;
      }
      if (sortBy === 'vn_gap') {
        const gb = b.vn_gap_estimate ?? 0;
        const ga = a.vn_gap_estimate ?? 0;
        if (gb !== ga) return gb - ga;
        if (b.importance_score !== a.importance_score) return b.importance_score - a.importance_score;
        const tb = Date.parse(b.updated_at);
        const ta = Date.parse(a.updated_at);
        return Number.isFinite(tb) && Number.isFinite(ta) ? tb - ta : 0;
      }
      const tb = Date.parse(b.updated_at);
      const ta = Date.parse(a.updated_at);
      if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) return tb - ta;
      return b.importance_score - a.importance_score;
    });
  }, [regionClusters, mediaFilter, kindFilter, sourceFilter, tagFilter, searchQuery, sortBy]);

  const focusedCluster = useMemo(() => {
    if (!initialFocusId || !snapshot) return null;
    return snapshot.clusters.find((c) => c.id === initialFocusId) ?? null;
  }, [initialFocusId, snapshot]);

  const orderedClusters = useMemo(() => {
    if (!focusedCluster) return filteredClusters;
    return [focusedCluster, ...filteredClusters.filter((c) => c.id !== focusedCluster.id)];
  }, [filteredClusters, focusedCluster]);

  const pagedClusters = useMemo(() => {
    const totalPages = Math.max(1, Math.ceil(orderedClusters.length / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;
    return orderedClusters.slice(start, start + pageSize);
  }, [orderedClusters, page, pageSize]);

  const hasActiveFilter = Boolean(
    searchQuery.trim() || kindFilter !== 'all' || sourceFilter !== 'all',
  );
  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (kindFilter !== 'all' ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0);

  if (loading) {
    return (
      <div className="space-y-4 py-4">
        <div className="h-5 w-48 animate-pulse rounded bg-[var(--bg-surface)]" />
        <div className="h-24 animate-pulse rounded-[8px] bg-[var(--bg-surface)]" />
        <div className="h-24 animate-pulse rounded-[8px] bg-[var(--bg-surface)]" />
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] p-4 text-[13px] text-[var(--sem-danger)]">
        {errorMsg}
      </div>
    );
  }

  if (!snapshot || snapshot.clusters.length === 0) {
    return (
      <div className="space-y-2 border-b border-[var(--border-hairline)] py-10 text-center">
        <p className="text-[14px] font-medium text-[var(--text-primary)]">
          Chưa có bản tin AI cho số báo này
        </p>
        <p className="text-[13px] text-[var(--text-muted)]">
          Hệ thống sẽ tự cập nhật vào 05:30 và 15:01 hằng ngày.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Compact Controls */}
      <section aria-label="Tin tức AI" className="space-y-3 border-b border-[var(--border-hairline)] pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h1 className="type-h1 font-semibold text-[var(--text-primary)]">
              {interestOnly
                ? 'Tin tức Quan tâm'
                : region === 'vn'
                  ? 'Tin tức Việt Nam'
                  : 'Tin tức Quốc tế'}
            </h1>
            <p className="type-small mt-0.5 text-[var(--text-secondary)]">
              {interestOnly
                ? `Tin nổi bật theo chủ đề quan tâm & đã lưu · ${formatCompactDateVi(snapshot.edition_date)}`
                : region === 'vn'
                  ? `Tin công nghệ Việt Nam · ${formatCompactDateVi(snapshot.edition_date)}`
                  : `Tổng hợp tin công nghệ quốc tế · ${formatCompactDateVi(snapshot.edition_date)}`}
            </p>
          </div>
          <a
            href="/news-feed.xml"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
          >
            <Rss size={13} strokeWidth={1.5} />
            <span>RSS Tin tức</span>
          </a>
        </div>

        <div className="flex items-center justify-between gap-2">
          <HorizontalScrollStrip
            className="min-w-0 flex-1"
            innerClassName="gap-1.5"
            fadeBg="var(--bg-canvas)"
          >
            {(
              [
                { key: 'all', label: 'Tất cả', count: regionClusters.length },
                {
                  key: 'article',
                  label: 'Bài viết',
                  count: regionClusters.filter((c) => c.primary_media_type !== 'video').length,
                },
                {
                  key: 'video',
                  label: 'Video',
                  count: regionClusters.filter((c) => c.primary_media_type === 'video').length,
                },
              ] as const
            ).map((chip) => {
              const active = mediaFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setMediaFilter(chip.key)}
                  className={`radar-transition-surface inline-flex h-9 sm:h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium ${
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className="num-tabular text-[12px] opacity-80">({chip.count})</span>
                </button>
              );
            })}
          </HorizontalScrollStrip>

          <div className="flex shrink-0 items-center gap-1.5">
            <div
              role="group"
              aria-label="Kiểu hiển thị tin tức"
              className="inline-flex h-9 sm:h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5"
            >
              <button
                type="button"
                onClick={() => toggleLayout('msn')}
                title="Kiểu lưới MSN (giảm cuộn trang)"
                aria-label="Kiểu lưới MSN"
                aria-pressed={layoutMode === 'msn'}
                className={`inline-flex h-full items-center gap-1 rounded-[4px] px-2 text-[12px] font-medium ${
                  layoutMode === 'msn'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <LayoutGrid size={13} />
                <span className="hidden md:inline">MSN</span>
              </button>
              <button
                type="button"
                onClick={() => toggleLayout('list')}
                title="Kiểu danh sách dọc"
                aria-label="Kiểu danh sách"
                aria-pressed={layoutMode === 'list'}
                className={`inline-flex h-full items-center gap-1 rounded-[4px] px-2 text-[12px] font-medium ${
                  layoutMode === 'list'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <List size={13} />
              </button>
            </div>

            <select
              aria-label="Sắp xếp tin tức"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="h-9 sm:h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[13px] sm:text-[12px] text-[var(--text-primary)]"
            >
              <option value="recent">Mới nhất</option>
              <option value="importance">Điểm cao nhất</option>
              {region !== 'vn' && !interestOnly && (
                <option value="vn_gap">Độ lệch VN</option>
              )}
            </select>
            <div ref={filterWrapRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setFilterOpen((o) => !o)}
              aria-expanded={filterOpen}
              aria-label="Mở bộ lọc tin tức"
              className={`radar-transition-surface inline-flex h-9 sm:h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium ${
                hasActiveFilter || filterOpen
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <SlidersHorizontal size={14} strokeWidth={1.5} />
              <span>Lọc</span>
              {activeFilterCount > 0 && (
                <span className="num-tabular text-[11px]">({activeFilterCount})</span>
              )}
            </button>

            {filterOpen && (
              <div
                role="region"
                aria-label="Tìm kiếm và lọc tin tức"
                className="absolute right-0 top-full z-40 mt-2 w-[min(320px,calc(100vw-2rem))] sm:w-[340px] space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3.5 shadow-lg"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Tìm kiếm &amp; Lọc
                  </span>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setKindFilter('all');
                        setSourceFilter('all');
                      }}
                      className="text-[12px] font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Đặt lại
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search
                    size={14}
                    strokeWidth={1.5}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tin tức AI..."
                    aria-label="Tìm kiếm tin tức AI"
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-8 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa từ khóa"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    >
                      <X size={14} strokeWidth={1.5} />
                    </button>
                  )}
                </div>

                {(region !== 'vn' || interestOnly) && (
                  <div className="space-y-1">
                    <label htmlFor="news-filter-kind" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Loại nguồn
                    </label>
                    <select
                      id="news-filter-kind"
                      value={kindFilter}
                      onChange={(e) => setKindFilter(e.target.value)}
                      className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                    >
                      <option value="all">Mọi loại nguồn</option>
                      <option value="rss">Web RSS</option>
                      <option value="youtube">YouTube</option>
                      <option value="reddit">Reddit</option>
                      <option value="hn">Hacker News</option>
                    </select>
                  </div>
                )}

                {sourceOptions.length > 0 && (
                  <div className="space-y-1">
                    <label htmlFor="news-filter-source" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Nguồn cụ thể
                    </label>
                    <select
                      id="news-filter-source"
                      value={sourceFilter}
                      onChange={(e) => setSourceFilter(e.target.value)}
                      className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                    >
                      <option value="all">Tất cả nguồn</option>
                      {sourceOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            </div>
          </div>
        </div>
      </section>

      {!hasActiveFilter && page === 1 && !tagFilter && weeklySnapshot && (
        <>
          <WeeklyInfographicBanner
            snapshot={weeklySnapshot}
            tab={weeklyTabKey}
            onOpen={() => setWeeklyOpen(true)}
          />
          <WeeklyInfographicDrawer
            open={weeklyOpen}
            onClose={() => setWeeklyOpen(false)}
            snapshot={weeklySnapshot}
            tab={weeklyTabKey}
          />
        </>
      )}

      {focusedCluster && (
        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2 text-[12px] text-[var(--accent-text)]">
          <span>Đang xem tin chia sẻ: {focusedCluster.headline_vi}</span>
          <button
            type="button"
            onClick={onClearFocusId}
            className="shrink-0 font-medium underline"
          >
            Xem tất cả
          </button>
        </div>
      )}

      {tagFilter && (
        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2 text-[12px] text-[var(--accent-text)]">
          <span>Đang lọc theo tag: <strong>#{tagFilter}</strong></span>
          <button
            type="button"
            onClick={() => setTagFilter('')}
            className="shrink-0 font-medium underline"
          >
            Xóa lọc tag
          </button>
        </div>
      )}

      {/* Clusters List */}
      {filteredClusters.length === 0 ? (
        <div className="py-8 text-[13px] text-[var(--text-muted)]">
          {interestOnly && regionClusters.length === 0
            ? 'Chưa có tin Quan tâm nào trong số báo này. Bạn có thể mở bất kỳ bài viết nào và nhấn biểu tượng đánh dấu để lưu.'
            : 'Không có bản tin nào khớp bộ lọc hiện tại.'}
        </div>
      ) : layoutMode === 'msn' ? (
        <div className="space-y-5">
          {(() => {
            const showHero = page === 1 && !hasActiveFilter && !tagFilter && pagedClusters.length >= 3;
            const heroLead = showHero ? pagedClusters[0] : null;
            const heroSides = showHero ? pagedClusters.slice(1, 5) : [];
            const gridItems = showHero ? pagedClusters.slice(5) : pagedClusters;

            const renderMsnCard = (cluster: PublicNewsCluster, idx: number) => {
              const badge = resolveTrustBadgeMeta(cluster.trust_level, cluster.source_links);
              const badgeCls = trustBadgeToneClass(badge.variant);
              const isClusterVn = cluster.region === 'vn';
              const hasVideo =
                cluster.primary_media_type === 'video' && isSafeYoutubeEmbed(cluster.video_embed_url);

              return (
                <article
                  key={cluster.id}
                  onClick={() => handleOpenCluster(cluster)}
                  className="radar-transition-surface group flex cursor-pointer gap-3 overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 hover:border-[var(--accent-border)] sm:flex-col sm:gap-0 sm:p-0"
                >
                  {/* Mobile compact right thumb via order-2; desktop top 16:9 */}
                  {(hasVideo || cluster.hero_image_url) && (
                    <div className="order-2 w-[96px] shrink-0 sm:order-1 sm:w-full">
                      {hasVideo && cluster.video_embed_url ? (
                        <YoutubeLitePlayer
                          embedUrl={cluster.video_embed_url}
                          thumbUrl={cluster.hero_image_url}
                          title={cluster.headline_vi}
                          priority={idx === 0 && !showHero}
                        />
                      ) : cluster.hero_image_url ? (
                        <SafeMediaImage
                          src={cluster.hero_image_url}
                          alt={cluster.headline_vi}
                          sourceLabel={cluster.source_links[0]?.source_name}
                          loading={idx < 3 && !showHero ? 'eager' : 'lazy'}
                          containerClassName="aspect-[4/3] w-full rounded-[6px] sm:aspect-[16/9] sm:rounded-none"
                          className="h-full w-full object-cover"
                        />
                      ) : null}
                    </div>
                  )}

                  <div className="order-1 flex min-w-0 flex-1 flex-col gap-1.5 sm:order-2 sm:p-3.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      {!isClusterVn && (
                        <span className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${badgeCls}`}>
                          {badge.label}
                        </span>
                      )}
                      {cluster.source_links[0]?.source_name && (
                        <span className="truncate font-medium text-[var(--text-secondary)]">
                          {cluster.source_links[0].source_name}
                        </span>
                      )}
                      <span className="num-tabular">{formatUpdatedTimeVi(cluster.updated_at)}</span>
                    </div>

                    <h2 className="line-clamp-2 text-[14.5px] font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)] sm:text-[15px]">
                      {cluster.headline_vi}
                    </h2>

                    <p className="hidden line-clamp-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)] sm:block">
                      {cluster.summary_vi}
                    </p>

                    {cluster.tags && cluster.tags.length > 0 && (
                      <div className="mt-auto hidden flex-wrap gap-1 pt-1 sm:flex">
                        {cluster.tags.slice(0, 3).map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTagFilter((prev) => (prev === tag ? '' : tag));
                            }}
                            className={`rounded-[4px] border px-1.5 py-0.5 text-[10.5px] font-medium ${
                              tagFilter === tag
                                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            #{tag}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            };

            return (
              <>
                {heroLead && (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
                    {/* Lead Hero Card (7 cols) */}
                    {(() => {
                      const badge = resolveTrustBadgeMeta(heroLead.trust_level, heroLead.source_links);
                      const badgeCls = trustBadgeToneClass(badge.variant);
                      const isClusterVn = heroLead.region === 'vn';
                      const hasVideo =
                        heroLead.primary_media_type === 'video' && isSafeYoutubeEmbed(heroLead.video_embed_url);
                      return (
                        <article
                          onClick={() => handleOpenCluster(heroLead)}
                          className="radar-transition-surface group flex cursor-pointer flex-col overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--accent-border)] lg:col-span-7"
                        >
                          {hasVideo && heroLead.video_embed_url ? (
                            <YoutubeLitePlayer
                              embedUrl={heroLead.video_embed_url}
                              thumbUrl={heroLead.hero_image_url}
                              title={heroLead.headline_vi}
                              priority
                            />
                          ) : heroLead.hero_image_url ? (
                            <SafeMediaImage
                              src={heroLead.hero_image_url}
                              alt={heroLead.headline_vi}
                              sourceLabel={heroLead.source_links[0]?.source_name}
                              loading="eager"
                              fetchPriority="high"
                              containerClassName="aspect-[16/9] max-h-[290px] w-full"
                              className="h-full w-full object-cover"
                            />
                          ) : null}
                          <div className="flex flex-1 flex-col gap-2 p-4">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                              {!isClusterVn && (
                                <span className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[10.5px] font-medium ${badgeCls}`}>
                                  {badge.label}
                                </span>
                              )}
                              {heroLead.source_links[0]?.source_name && (
                                <span className="font-medium text-[var(--text-secondary)]">
                                  {heroLead.source_links[0].source_name}
                                </span>
                              )}
                              <span className="num-tabular">{formatUpdatedTimeVi(heroLead.updated_at)}</span>
                            </div>
                            <h2 className="text-[19px] font-bold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)] sm:text-[21px]">
                              {heroLead.headline_vi}
                            </h2>
                            <p className="line-clamp-3 text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
                              {heroLead.summary_vi}
                            </p>
                          </div>
                        </article>
                      );
                    })()}

                    {/* Secondary 4 Compact Rows (5 cols) */}
                    {heroSides.length > 0 && (
                      <div className="flex flex-col divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] lg:col-span-5">
                        {heroSides.map((c) => {
                          const isClusterVn = c.region === 'vn';
                          const badge = resolveTrustBadgeMeta(c.trust_level, c.source_links);
                          const badgeCls = trustBadgeToneClass(badge.variant);
                          return (
                            <article
                              key={c.id}
                              onClick={() => handleOpenCluster(c)}
                              className="radar-transition-surface group flex flex-1 cursor-pointer items-center gap-3 p-3 hover:bg-[var(--bg-surface)]"
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                                  {!isClusterVn && (
                                    <span className={`rounded-[3px] border px-1 py-0.5 text-[9.5px] font-medium ${badgeCls}`}>
                                      {badge.label}
                                    </span>
                                  )}
                                  {c.source_links[0]?.source_name && (
                                    <span className="truncate font-medium text-[var(--text-secondary)]">
                                      {c.source_links[0].source_name}
                                    </span>
                                  )}
                                  <span className="num-tabular">{formatUpdatedTimeVi(c.updated_at)}</span>
                                </div>
                                <h3 className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                                  {c.headline_vi}
                                </h3>
                              </div>
                              {c.hero_image_url && (
                                <SafeMediaImage
                                  src={c.hero_image_url}
                                  alt={c.headline_vi}
                                  sourceLabel={c.source_links[0]?.source_name}
                                  loading="lazy"
                                  containerClassName="h-[62px] w-[88px] shrink-0 rounded-[6px] border border-[var(--border-hairline)]"
                                  className="h-full w-full object-cover"
                                />
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {gridItems.length > 0 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                    {gridItems.map((c, idx) => renderMsnCard(c, idx))}
                  </div>
                )}
              </>
            );
          })()}

          <PaginationBar
            totalItems={orderedClusters.length}
            page={page}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="divide-y divide-[var(--border-hairline)]">
            {pagedClusters.map((cluster, idx) => {
              const badge = resolveTrustBadgeMeta(cluster.trust_level, cluster.source_links);
              const badgeCls = trustBadgeToneClass(badge.variant);
              const isClusterVn = cluster.region === 'vn';
              const hasVideo =
                cluster.primary_media_type === 'video' && isSafeYoutubeEmbed(cluster.video_embed_url);
              const isFirst = idx === 0;

              return (
                <article
                  key={cluster.id}
                  onClick={() => handleOpenCluster(cluster)}
                  className="radar-transition-surface group cursor-pointer space-y-2 py-4 first:pt-1 hover:bg-[var(--bg-surface)]/50"
                >
                  <div className="type-meta flex flex-wrap items-center gap-1.5 text-[var(--text-muted)]">
                    {!isClusterVn && (
                      <span
                        className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badgeCls}`}
                      >
                        {badge.label}
                      </span>
                    )}
                    {cluster.source_links[0]?.source_name && (
                      <span className="font-medium text-[var(--text-secondary)]">
                        {cluster.source_links[0].source_name}
                      </span>
                    )}
                    <span className="num-tabular">
                      {formatUpdatedTimeVi(cluster.updated_at)}
                    </span>
                  </div>

                  <h2 className="type-title font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                    {cluster.headline_vi}
                  </h2>

                  <p className="type-body line-clamp-2 text-[var(--text-secondary)]">
                    {cluster.summary_vi}
                  </p>

                  {cluster.tags && cluster.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {cluster.tags.slice(0, 4).map((tag) => (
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
                              : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {hasVideo && cluster.video_embed_url && (
                    <div className="max-w-xl pt-1">
                      <YoutubeLitePlayer
                        embedUrl={cluster.video_embed_url}
                        thumbUrl={cluster.hero_image_url}
                        title={cluster.headline_vi}
                        priority={isFirst}
                      />
                    </div>
                  )}

                  {!hasVideo && cluster.hero_image_url && (
                    <div className="pt-1">
                      <SafeMediaImage
                        src={cluster.hero_image_url}
                        alt={cluster.headline_vi}
                        sourceLabel={cluster.source_links[0]?.source_name}
                        loading={isFirst ? 'eager' : 'lazy'}
                        fetchPriority={isFirst ? 'high' : undefined}
                        containerClassName="aspect-[16/9] max-h-60 w-full max-w-md rounded-[8px] border border-[var(--border-hairline)]"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          <PaginationBar
            totalItems={orderedClusters.length}
            page={page}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />
        </div>
      )}

      <NewsDetailDrawer
        cluster={drawerCluster}
        editionDate={snapshot?.edition_date}
        isArchiveEdition={selectedDate !== 'latest'}
        isDeepLink={openedViaDeepLink}
        viewParam={interestOnly ? 'interests' : region === 'vn' ? 'vn' : 'news'}
        isSaved={drawerCluster ? activeSavedNewsIds.has(drawerCluster.id) : false}
        onToggleSave={handleToggleSaveNews}
        onSelectCluster={(nextId) => {
          const found = snapshot?.clusters.find((c) => c.id === nextId) ?? null;
          if (found) {
            handleOpenCluster(found);
          }
        }}
        onFilterByTag={(tag) => {
          setTagFilter(tag);
          handleCloseDrawer();
        }}
        onClose={handleCloseDrawer}
      />
    </div>
  );
}
