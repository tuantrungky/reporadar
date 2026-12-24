import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Flag,
  Play,
  Rss,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { trackSafe } from '../analytics';
import { formatCompactDateVi } from '../editorial';
import type {
  NewsEditionResponse,
  PublicNewsCluster,
  PublicNewsSnapshot,
} from '../types';
import { NewsDetailDrawer } from './NewsDetailDrawer';
import {
  PaginationBar,
  persistPageSize,
  readStoredPageSize,
  type PageSizeOption,
} from './PaginationBar';

interface NewsTabProps {
  region?: 'intl' | 'vn';
  selectedDate: string;
  initialFocusId: string | null;
  onSelectFocusId?: (id: string) => void;
  onClearFocusId: () => void;
}

type MediaFilter = 'all' | 'article' | 'video';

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

function trustBadge(trust: PublicNewsCluster['trust_level']): { label: string; cls: string } {
  if (trust === 'official') {
    return {
      label: 'Chính thức',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (trust === 'multi_source') {
    return {
      label: 'Nhiều nguồn',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  return {
    label: 'Tin đồn',
    cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
  };
}

function isSafeYoutubeEmbed(url: string | null): url is string {
  return typeof url === 'string' && /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url);
}

function buildNewsReportIssueUrl(cluster: PublicNewsCluster, editionDate?: string): string {
  const title = `[Báo sai Tin tức] ${cluster.headline_vi}${editionDate ? ` (${editionDate})` : ''}`;
  const body = [
    `ID cụm tin: ${cluster.id}`,
    cluster.source_links[0]?.url ? `Nguồn: ${cluster.source_links[0].url}` : '',
    editionDate ? `Số báo: ${editionDate}` : '',
    '',
    'Nội dung sai lệch hoặc cần chỉnh sửa:',
    '- ',
  ]
    .filter(Boolean)
    .join('\n');
  const qs = new URLSearchParams({ title, body });
  return `https://github.com/tuantrungky/reporadar/issues/new?${qs.toString()}`;
}

function ShareNewsButton({
  id,
  editionDate,
  isArchive,
}: {
  id: string;
  editionDate?: string;
  isArchive: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const base = `${window.location.origin}/tin/${encodeURIComponent(id)}`;
    const shareUrl = isArchive && editionDate ? `${base}?date=${encodeURIComponent(editionDate)}` : base;
    trackSafe('share_news', { id });
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleShare()}
      className="radar-transition-surface inline-flex h-9 sm:h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 sm:px-2 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
    >
      {copied ? (
        <Check size={12} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Share2 size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
      )}
      <span>{copied ? 'Đã chép' : 'Chia sẻ'}</span>
    </button>
  );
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
  selectedDate,
  initialFocusId,
  onSelectFocusId,
  onClearFocusId,
}: NewsTabProps) {
  const [snapshot, setSnapshot] = useState<PublicNewsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState<PageSizeOption>(readStoredPageSize);
  const [page, setPage] = useState(1);
  const [drawerCluster, setDrawerCluster] = useState<PublicNewsCluster | null>(null);
  const [openedViaDeepLink, setOpenedViaDeepLink] = useState(false);
  const deepLinkOpenedRef = useRef(false);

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
  }, [region, mediaFilter, kindFilter, sourceFilter, searchQuery, selectedDate, pageSize]);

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
    return snapshot.clusters.filter((c) => (c.region ?? 'intl') === region);
  }, [region, snapshot]);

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
    const q = searchQuery.trim().toLowerCase();
    const filtered = regionClusters.filter((c) => {
      if (mediaFilter !== 'all' && c.primary_media_type !== mediaFilter) return false;
      if (kindFilter !== 'all' && !c.source_links.some((s) => s.kind === kindFilter)) return false;
      if (sourceFilter !== 'all' && !c.source_links.some((s) => s.source_id === sourceFilter)) return false;
      if (q) {
        const hay = `${c.headline_vi} ${c.summary_vi} ${c.takeaway_vi} ${c.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Default newest first by updated_at, breaking ties by importance_score
    return [...filtered].sort((a, b) => {
      const tb = Date.parse(b.updated_at);
      const ta = Date.parse(a.updated_at);
      if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) return tb - ta;
      return b.importance_score - a.importance_score;
    });
  }, [regionClusters, mediaFilter, kindFilter, sourceFilter, searchQuery]);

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
              {region === 'vn' ? 'Tin tức Việt Nam' : 'Tin tức Quốc tế'}
            </h1>
            <p className="type-small mt-0.5 text-[var(--text-secondary)]">
              {region === 'vn'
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

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto">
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
          </div>

          <div className={`grid gap-2 sm:flex sm:w-auto sm:items-center ${region !== 'vn' && sourceOptions.length > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {region !== 'vn' && (
              <select
                aria-label="Lọc loại nguồn"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="h-10 sm:h-8 w-full min-w-0 sm:w-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
              >
                <option value="all">Mọi loại nguồn</option>
                <option value="rss">Web RSS</option>
                <option value="youtube">YouTube</option>
                <option value="reddit">Reddit</option>
                <option value="hn">Hacker News</option>
              </select>
            )}

            {sourceOptions.length > 0 && (
              <select
                aria-label="Lọc nguồn cụ thể"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="h-10 sm:h-8 w-full min-w-0 sm:w-auto sm:max-w-[190px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
              >
                <option value="all">Tất cả nguồn</option>
                {sourceOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="relative h-10 sm:h-8 w-full sm:min-w-[200px] sm:flex-1">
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
              className="h-full w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-8 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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
        </div>
      </section>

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

      {/* Clusters List */}
      {filteredClusters.length === 0 ? (
        <div className="py-8 text-[13px] text-[var(--text-muted)]">
          Không có bản tin nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="divide-y divide-[var(--border-hairline)]">
            {pagedClusters.map((cluster, idx) => {
              const badge = trustBadge(cluster.trust_level);
              const hasVideo =
                cluster.primary_media_type === 'video' && isSafeYoutubeEmbed(cluster.video_embed_url);
              const isFirst = idx === 0;

              return (
                <article
                  key={cluster.id}
                  onClick={() => handleOpenCluster(cluster)}
                  className="radar-transition-surface group cursor-pointer space-y-2.5 py-4 first:pt-1 hover:bg-[var(--bg-surface)]/50"
                >
                  <div className="type-meta flex flex-wrap items-center gap-1.5 text-[var(--text-muted)]">
                    {region !== 'vn' && (
                      <>
                        <span
                          className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          {cluster.category}
                        </span>
                      </>
                    )}
                    {cluster.source_links[0]?.source_name && (
                      <span className="font-medium text-[var(--text-secondary)]">
                        {cluster.source_links[0].source_name}
                      </span>
                    )}
                    {cluster.source_links[0]?.author && (
                      <span>Tác giả: {cluster.source_links[0].author}</span>
                    )}
                    {cluster.vn_gap_estimate !== null && region !== 'vn' && (
                      <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        Chưa nóng ở VN (ước lượng {cluster.vn_gap_estimate})
                      </span>
                    )}
                    <span className="num-tabular">
                      Cập nhật lúc {formatUpdatedTimeVi(cluster.updated_at)}
                    </span>
                  </div>

                  <h2 className="type-title font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                    {cluster.headline_vi}
                  </h2>

                  <p className="type-body text-[var(--text-secondary)]">
                    {cluster.summary_vi}
                  </p>

                  {region !== 'vn' && cluster.takeaway_vi && (
                    <p className="type-small text-[var(--text-primary)]">
                      <span className="font-medium text-[var(--accent-text)]">Điểm cần biết: </span>
                      {cluster.takeaway_vi}
                    </p>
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
                    <img
                      src={cluster.hero_image_url}
                      alt={cluster.headline_vi}
                      loading={isFirst ? 'eager' : 'lazy'}
                      fetchPriority={isFirst ? 'high' : undefined}
                      className="max-h-60 w-full rounded-[8px] border border-[var(--border-hairline)] object-cover sm:w-auto sm:max-w-full"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
                    <span>Bài do AI tổng hợp</span>
                    {cluster.source_links.slice(0, 3).map((link) => (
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

                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <ShareNewsButton
                      id={cluster.id}
                      editionDate={snapshot.edition_date}
                      isArchive={selectedDate !== 'latest'}
                    />
                    <a
                      href={buildNewsReportIssueUrl(cluster, snapshot.edition_date)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="radar-transition-surface inline-flex h-9 sm:h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 sm:px-2 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      <Flag size={11} strokeWidth={1.5} />
                      <span>Báo sai</span>
                    </a>
                  </div>
                </div>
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
        onClose={handleCloseDrawer}
      />
    </div>
  );
}
