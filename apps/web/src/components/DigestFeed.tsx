import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bookmark,
  Calendar,
  Check,
  Clock,
  Columns2,
  Cpu,
  Download,
  ExternalLink,
  EyeOff,
  Globe,
  ImageDown,
  Loader2,
  Newspaper,
  RefreshCw,
  Search,
  Square,
  Star,
  TriangleAlert,
  Wrench,
  X,
} from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';
import { WeeklySectionSlot } from './weekly/WeeklySectionSlot';
import {
  fetchDigest,
  publishDigestToVercel,
  refreshDigestImages,
  trackDirectoryRepo,
  updateRepoStatus,
} from '../api';
import { useFlipAnimation } from '../hooks/useFlipAnimation';
import { renderSafeInlineMarkdown } from '../sanitize';
import type {
  ActiveQueueSnapshot,
  DigestFeaturedItem,
  DigestResponse,
  DigestTop10Item,
  DigestWatchlistItem,
  UserStatus,
} from '../types';
import { RepoThumbnail } from './RepoThumbnail';
import { formatDateOnly } from '../utils/format';

interface DigestFeedProps {
  onOpenInSplit: (repoId: string) => void;
  onSwitchToSplit?: () => void;
  onUpdateStatus: (repoId: string, status: UserStatus) => Promise<void> | void;
  onDataChanged?: () => void;
  activeQueue?: ActiveQueueSnapshot | null;
  refreshTick?: number;
  onQueueActivity?: () => void;
  syncing?: boolean;
  onTriggerSync?: () => Promise<void> | void;
  onStopSync?: () => Promise<void> | void;
}

type SourceFilter = 'all' | 'watchlist' | 'top10' | 'fit80' | 'analyzed' | 'unanalyzed';
type SortKey = 'editorial' | 'fit' | 'rank' | 'stars' | 'stars_1d' | 'stars_7d' | 'newest';

const SOURCE_PILLS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'watchlist', label: 'Watchlist' },
  { key: 'top10', label: 'Top 10 GoodAIList' },
  { key: 'fit80', label: 'Điểm > 80' },
  { key: 'analyzed', label: 'Đã phân tích' },
  { key: 'unanalyzed', label: 'Chưa phân tích' },
];

const WEEKDAYS_VI = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

function formatEditorialDate(isoString?: string): string {
  const d = isoString ? new Date(isoString) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const wd = WEEKDAYS_VI[d.getDay()] ?? 'Hôm nay';
  return `${wd}, ${d.getDate()} tháng ${d.getMonth() + 1}, ${d.getFullYear()}`;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Chưa có';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function scoreTone(score: number) {
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

function riskFlagTone(flag: string) {
  if (flag === 'Early/Unstable') {
    return 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';
  }
  return 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]';
}

function releaseBadge(status: string | null, tag: string | null, isNew?: boolean) {
  if (status === 'new' || isNew) {
    return {
      label: 'Mới',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (status === 'new_release') {
    return {
      label: tag ? `Release ${tag}` : 'Release mới',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  return null;
}

/**
 * Computes balanced 12-col desktop + 6-col tablet Bento spans with zero orphan slots.
 */
function top10EditorialSpan(index: number, total: number): string {
  if (total === 1) return 'md:col-span-6 lg:col-span-12';
  if (total === 2) {
    return index === 0 ? 'md:col-span-3 lg:col-span-8' : 'md:col-span-3 lg:col-span-4';
  }
  if (index === 0) return 'md:col-span-6 lg:col-span-8 lg:row-span-2';
  if (index === 1 || index === 2) return 'md:col-span-3 lg:col-span-4';

  const rem = total - 3;
  const subIdx = index - 3;
  const mdSpan = rem % 2 === 1 && subIdx === rem - 1 ? 'md:col-span-6' : 'md:col-span-3';

  if (rem === 1) return `${mdSpan} lg:col-span-12`;
  if (rem === 2) return `${mdSpan} lg:col-span-6`;
  if (rem === 5) return `${mdSpan} ${subIdx < 2 ? 'lg:col-span-6' : 'lg:col-span-4'}`;
  if (rem === 7) return `${mdSpan} ${subIdx < 3 ? 'lg:col-span-4' : 'lg:col-span-3'}`;
  if (rem % 4 === 0) return `${mdSpan} lg:col-span-3`;
  if (rem % 3 === 0) return `${mdSpan} lg:col-span-4`;
  return `${mdSpan} lg:col-span-4`;
}

function balancedGridSpan(index: number, total: number, preferLeadHero = false): string {
  if (total === 1) return 'md:col-span-6 lg:col-span-12';
  if (total === 2) return 'md:col-span-3 lg:col-span-6';
  if (total === 3) {
    if (preferLeadHero) {
      return index === 0 ? 'md:col-span-6 lg:col-span-6' : 'md:col-span-3 lg:col-span-3';
    }
    return 'md:col-span-2 lg:col-span-4';
  }
  if (total === 4) return 'md:col-span-3 lg:col-span-3';
  if (total === 5) {
    return index < 2 ? 'md:col-span-3 lg:col-span-6' : 'md:col-span-2 lg:col-span-4';
  }
  const mdSpan = total % 2 === 1 && index === total - 1 ? 'md:col-span-6' : 'md:col-span-3';
  if (total % 3 === 0) return `${mdSpan} lg:col-span-4`;
  return `${mdSpan} lg:col-span-4`;
}

function sortComparator<
  T extends {
    fit_score: number | null;
    rank: number;
    stars: number;
    stars_1d: number;
    stars_7d: number;
    created_at: string | null;
  },
>(sortBy: Exclude<SortKey, 'editorial'>, sortOrder: 'asc' | 'desc') {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return (a: T, b: T) => {
    let diff = 0;
    if (sortBy === 'fit') {
      diff = (a.fit_score ?? -1) - (b.fit_score ?? -1);
    } else if (sortBy === 'rank') {
      diff = a.rank - b.rank;
    } else if (sortBy === 'stars') {
      diff = a.stars - b.stars;
    } else if (sortBy === 'stars_1d') {
      diff = a.stars_1d - b.stars_1d;
    } else if (sortBy === 'stars_7d') {
      diff = a.stars_7d - b.stars_7d;
    } else if (sortBy === 'newest') {
      const ta = a.created_at ? Date.parse(a.created_at) : 0;
      const tb = b.created_at ? Date.parse(b.created_at) : 0;
      diff = ta - tb;
    }
    if (diff !== 0) return diff * dir;
    return a.rank - b.rank;
  };
}

export function DigestFeed({
  onOpenInSplit,
  onSwitchToSplit,
  onUpdateStatus,
  onDataChanged,
  activeQueue,
  refreshTick = 0,
  onQueueActivity,
  syncing = false,
  onTriggerSync,
  onStopSync,
}: DigestFeedProps) {
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingImages, setRefreshingImages] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingRepos, setPendingRepos] = useState<Record<string, boolean>>({});
  const [pendingStatusRepo, setPendingStatusRepo] = useState<string | null>(null);

  // Filter & Sort Controls
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [artifactType, setArtifactType] = useState('');
  const [layer, setLayer] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('editorial');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const loadDigest = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetchDigest();
      setDigest(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được dữ liệu Repo sáng.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDigest();
  }, [loadDigest, refreshTick]);

  const activeRepoSet = useMemo(() => {
    const set = new Set<string>();
    if (activeQueue?.running_job) set.add(activeQueue.running_job.repo_full_name);
    for (const q of activeQueue?.queued_jobs ?? []) set.add(q.repo_full_name);
    return set;
  }, [activeQueue]);

  const handleRefreshImages = async () => {
    setRefreshingImages(true);
    setImageNotice(null);
    try {
      const res = await refreshDigestImages();
      setImageNotice(`Đã quét ${res.processed} README, tìm thấy ${res.heroesFound} ảnh minh họa.`);
      await loadDigest();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được ảnh README.');
    } finally {
      setRefreshingImages(false);
    }
  };

  const handlePublishVercel = async () => {
    setPublishing(true);
    setImageNotice(null);
    setErrorMsg(null);
    try {
      const res = await publishDigestToVercel();
      if (res.ok) {
        setImageNotice(
          `Đã xuất bản ấn bản ${res.edition_date ?? ''} lên Vercel Blob thành công.`,
        );
      } else {
        setErrorMsg(res.error ?? 'Chưa xuất bản được lên Vercel.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi xuất bản lên Vercel.');
    } finally {
      setPublishing(false);
    }
  };

  const matchesCommonFilters = useCallback(
    (item: {
      full_name: string;
      description: string;
      tldr: string | null;
      artifact_type: string;
      layer: string;
      user_status: string | null;
      fit_score: number | null;
    }) => {
      if (artifactType && item.artifact_type !== artifactType) return false;
      if (layer && item.layer !== layer) return false;
      if (unreadOnly && item.user_status !== 'unread') return false;
      if (sourceFilter === 'analyzed' && item.fit_score === null) return false;
      if (sourceFilter === 'unanalyzed' && item.fit_score !== null) return false;

      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = `${item.full_name} ${item.description} ${item.tldr ?? ''} ${item.artifact_type} ${item.layer}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [artifactType, layer, searchQuery, sourceFilter, unreadOnly],
  );

  const filteredWatchlist: DigestWatchlistItem[] = useMemo(() => {
    if (!digest || sourceFilter === 'top10' || sourceFilter === 'fit80') return [];
    const effectiveSort = sortBy === 'editorial' ? 'fit' : sortBy;
    const effectiveOrder = sortBy === 'editorial' ? 'desc' : sortOrder;
    return digest.watchlist_items
      .filter((item) => matchesCommonFilters(item))
      .sort(sortComparator(effectiveSort, effectiveOrder));
  }, [digest, matchesCommonFilters, sortBy, sortOrder, sourceFilter]);

  const filteredTop10: DigestTop10Item[] = useMemo(() => {
    if (!digest || sourceFilter === 'watchlist' || sourceFilter === 'fit80') return [];
    const effectiveSort = sortBy === 'editorial' ? 'rank' : sortBy;
    const effectiveOrder = sortBy === 'editorial' ? 'asc' : sortOrder;
    return digest.top10_goodailist
      .filter((item) => matchesCommonFilters(item))
      .sort(sortComparator(effectiveSort, effectiveOrder));
  }, [digest, matchesCommonFilters, sortBy, sortOrder, sourceFilter]);

  const filteredFeatured: DigestFeaturedItem[] = useMemo(() => {
    if (
      !digest ||
      sourceFilter === 'watchlist' ||
      sourceFilter === 'top10' ||
      sourceFilter === 'unanalyzed'
    ) {
      return [];
    }
    const effectiveSort = sortBy === 'editorial' ? 'fit' : sortBy;
    const effectiveOrder = sortBy === 'editorial' ? 'desc' : sortOrder;
    return digest.featured_analyzed
      .filter((item) => matchesCommonFilters(item))
      .sort(sortComparator(effectiveSort, effectiveOrder));
  }, [digest, matchesCommonFilters, sortBy, sortOrder, sourceFilter]);

  const orderSignature = useMemo(() => {
    const wKeys = filteredWatchlist.map((i) => i.repo_id).join(',');
    const tKeys = filteredTop10.map((i) => i.full_name).join(',');
    const fKeys = filteredFeatured.map((i) => i.repo_id).join(',');
    return `${wKeys}|${tKeys}|${fKeys}`;
  }, [filteredWatchlist, filteredTop10, filteredFeatured]);

  const { registerRef } = useFlipAnimation(orderSignature);

  const handleTrackAndAnalyze = async (fullName: string) => {
    setPendingRepos((prev) => ({ ...prev, [fullName]: true }));
    try {
      const res = await trackDirectoryRepo({ full_name: fullName, analyze: true });
      if (res.job_id) {
        onQueueActivity?.();
      }
      await loadDigest();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không khởi tạo được phân tích.');
    } finally {
      setPendingRepos((prev) => ({ ...prev, [fullName]: false }));
    }
  };

  const handleToggleWatchlist = async (item: {
    full_name: string;
    repo_id: string | null;
    user_status: UserStatus | null;
  }) => {
    setPendingRepos((prev) => ({ ...prev, [item.full_name]: true }));
    try {
      if (!item.repo_id) {
        const res = await trackDirectoryRepo({
          full_name: item.full_name,
          user_status: 'watchlist',
        });
        if (res.job_id) onQueueActivity?.();
      } else {
        const next: UserStatus = item.user_status === 'watchlist' ? 'read' : 'watchlist';
        const res = await updateRepoStatus(item.repo_id, next);
        if (res.queued_job) onQueueActivity?.();
      }
      await loadDigest();
      onDataChanged?.();
    } finally {
      setPendingRepos((prev) => ({ ...prev, [item.full_name]: false }));
    }
  };

  const handleQuickStatus = async (repoId: string, status: UserStatus) => {
    if (pendingStatusRepo === repoId) return;
    setPendingStatusRepo(repoId);
    try {
      await onUpdateStatus(repoId, status);
      await loadDigest();
    } finally {
      setPendingStatusRepo((prev) => (prev === repoId ? null : prev));
    }
  };

  const showWatchlistSection = sourceFilter !== 'top10' && sourceFilter !== 'fit80';
  const showTop10Section = sourceFilter !== 'watchlist' && sourceFilter !== 'fit80';
  const showFeaturedSection =
    sourceFilter !== 'watchlist' && sourceFilter !== 'top10' && sourceFilter !== 'unanalyzed';

  const scheduleText =
    digest && digest.schedule_times.length > 0
      ? digest.schedule_times.join(' · ')
      : '05:30 · 12:01 · 15:01';

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-5">
      {/* Editorial Tech Newspaper Masthead + Filter Bar */}
      <header className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5">
        {/* Top edition strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 text-[12px] text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <Calendar size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              {formatEditorialDate(digest?.generated_at)}
            </span>
            <span className="num-tabular inline-flex items-center gap-1.5 text-[var(--text-muted)]">
              <Clock size={14} strokeWidth={1.5} />
              Lịch quét: {scheduleText}
            </span>
            {digest?.stats.last_sync_at && (
              <span className="num-tabular text-[var(--text-muted)]">
                Sync gần nhất: {formatSyncTimestamp(digest.stats.last_sync_at)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onSwitchToSplit && (
              <div
                role="group"
                aria-label="Chế độ xem Repo"
                className="inline-flex h-8 shrink-0 items-center rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed="true"
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] bg-[var(--accent-subtle)] px-2 text-[12px] font-medium text-[var(--accent-text)]"
                >
                  <Newspaper size={13} strokeWidth={1.5} />
                  <span>Tạp chí</span>
                </button>
                <button
                  type="button"
                  onClick={onSwitchToSplit}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Columns2 size={13} strokeWidth={1.5} />
                  <span>Split-Pane</span>
                </button>
              </div>
            )}

            <ActionMenu
              label="Xuất"
              icon={<Download size={14} strokeWidth={1.5} />}
              items={[
                {
                  key: 'json',
                  label: 'Xuất JSON',
                  description: 'Tải toàn bộ dữ liệu dạng JSON',
                  icon: <Download size={13} strokeWidth={1.5} />,
                  href: '/api/digest/export?format=json',
                  download: true,
                },
                {
                  key: 'md',
                  label: 'Xuất Markdown',
                  description: 'Tải bản tóm tắt dạng .md',
                  icon: <Download size={13} strokeWidth={1.5} />,
                  href: '/api/digest/export?format=md',
                  download: true,
                },
              ]}
            />

            <ActionMenu
              label="Tiện ích"
              icon={<Wrench size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />}
              items={[
                {
                  key: 'reload',
                  label: 'Tải lại từ DB',
                  description: 'Không quét lại GitHub',
                  icon: <RefreshCw size={13} strokeWidth={1.5} />,
                  busy: loading,
                  disabled: loading,
                  onSelect: () => void loadDigest(),
                },
                {
                  key: 'images',
                  label: 'Tải ảnh README',
                  description: 'Làm mới thumbnail repo',
                  icon: <ImageDown size={13} strokeWidth={1.5} />,
                  busy: refreshingImages,
                  disabled: refreshingImages,
                  onSelect: () => void handleRefreshImages(),
                },
                {
                  key: 'vercel',
                  label: publishing ? 'Đang xuất bản Vercel…' : 'Xuất bản lên Vercel',
                  description: 'Đẩy bản tin sáng mới nhất lên public',
                  icon: <Globe size={13} strokeWidth={1.5} />,
                  separatorBefore: true,
                  busy: publishing,
                  disabled: publishing,
                  onSelect: () => void handlePublishVercel(),
                },
              ]}
            />

            {syncing && onStopSync ? (
              <button
                type="button"
                onClick={() => void onStopSync()}
                className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng sync</span>
              </button>
            ) : onTriggerSync ? (
              <button
                type="button"
                onClick={() => void onTriggerSync()}
                disabled={syncing}
                title="Quét mới dữ liệu từ GoodAIList và GitHub"
                className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
              >
                <RefreshCw size={14} strokeWidth={1.5} className={syncing ? 'animate-spin' : ''} />
                <span>{syncing ? 'Đang sync…' : 'Sync ngay'}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Masthead title & 3 headline counters */}
        <div className="flex flex-col gap-4 border-b border-[var(--border-strong)] pb-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
              Repo sáng
            </h1>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Repo AI thịnh hành từ GoodAIList, tóm tắt bởi Strata.
            </p>
          </div>

          <div className="grid grid-cols-3 divide-x divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="px-3 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Watchlist</div>
              <div className="num-tabular mt-0.5 text-[16px] font-semibold text-[var(--text-primary)]">
                {digest?.stats.watchlist_count ?? 0}
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Top 10 đã đọc AI</div>
              <div className="num-tabular mt-0.5 text-[16px] font-semibold text-[var(--accent-text)]">
                {digest?.stats.top10_analyzed_count ?? 0}/10
              </div>
            </div>
            <div className="px-3 py-2">
              <div className="text-[11px] text-[var(--text-muted)]">Fit &gt; 80</div>
              <div className="num-tabular mt-0.5 text-[16px] font-semibold text-[var(--sem-positive)]">
                {digest?.stats.fit_high_count ?? 0}
              </div>
            </div>
          </div>
        </div>

        {imageNotice && (
          <div
            role="status"
            className="rounded-[8px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-3 py-2 text-[12px] text-[var(--sem-positive)]"
          >
            {imageNotice}
          </div>
        )}

        {/* Source filter pills */}
        <HorizontalScrollStrip fadeBg="var(--bg-card)" innerClassName="gap-1.5 pb-0.5">
          {SOURCE_PILLS.map((pill) => {
            const active = sourceFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setSourceFilter(pill.key)}
                className={`radar-transition-surface h-10 sm:h-8 shrink-0 rounded-[6px] border px-2.5 text-[12px] font-medium whitespace-nowrap ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-transparent bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </HorizontalScrollStrip>

        {/* Search, Facets, Sort */}
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative w-full min-w-0 sm:w-[220px]">
            <Search
              size={14}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm repo, tóm tắt"
              aria-label="Tìm trong Repo sáng"
              className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-7 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa từ khóa"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>

          <select
            value={artifactType}
            onChange={(e) => setArtifactType(e.target.value)}
            aria-label="Lọc Artifact Type"
            className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
          >
            <option value="">Artifact Type: Tất cả</option>
            {(digest?.facets.artifact_types ?? []).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={layer}
            onChange={(e) => setLayer(e.target.value)}
            aria-label="Lọc Layer"
            className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
          >
            <option value="">Layer: Tất cả</option>
            {(digest?.facets.layers ?? []).map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          <label className="inline-flex h-10 sm:h-8 cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Chưa đọc</span>
          </label>

          <div className="flex items-center gap-1.5 sm:ml-auto">
            <select
              value={sortBy}
              onChange={(e) => {
                const next = e.target.value as SortKey;
                setSortBy(next);
                setSortOrder(next === 'rank' ? 'asc' : 'desc');
              }}
              aria-label="Sắp xếp theo"
              className="h-10 sm:h-8 flex-1 sm:flex-none rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
            >
              <option value="editorial">Thứ tự biên tập</option>
              <option value="rank">Thứ hạng #</option>
              <option value="fit">Điểm Fit</option>
              <option value="stars">Stars</option>
              <option value="stars_1d">Tăng trưởng +1d</option>
              <option value="stars_7d">Tăng trưởng +7d</option>
              <option value="newest">Mới nhất</option>
            </select>

            {sortBy !== 'editorial' && (
              <button
                type="button"
                onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                aria-label={
                  sortOrder === 'desc'
                    ? 'Đang giảm dần, bấm để tăng dần'
                    : 'Đang tăng dần, bấm để giảm dần'
                }
                className="radar-transition-surface inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {sortOrder === 'desc' ? (
                  <ArrowDown size={15} strokeWidth={1.5} />
                ) : (
                  <ArrowUp size={15} strokeWidth={1.5} />
                )}
              </button>
            )}
          </div>
        </div>
      </header>

      <WeeklySectionSlot tab="repo" />

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[13px] text-[var(--sem-danger)]"
        >
          {errorMsg}
        </div>
      )}

      {/* Section 1: Watchlist của bạn */}
      {showWatchlistSection && (
        <section aria-label="Watchlist của bạn" className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Watchlist của bạn
            </h2>
            <span className="num-tabular text-[12px] text-[var(--text-muted)]">
              {filteredWatchlist.length} repo
            </span>
          </div>

          {filteredWatchlist.length === 0 ? (
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 text-[13px] text-[var(--text-muted)]">
              Chưa có repo nào trong Watchlist khớp bộ lọc. Đánh dấu bookmark ở Kho GoodAIList hoặc Top 10 để theo dõi hằng ngày.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
              {filteredWatchlist.map((item, idx) => {
                const span = balancedGridSpan(idx, filteredWatchlist.length, false);
                const badge = releaseBadge(item.release_status, item.latest_release_tag);
                const isPending =
                  Boolean(pendingRepos[item.full_name]) || activeRepoSet.has(item.full_name);

                return (
                  <article
                    key={item.repo_id}
                    ref={registerRef(`watch-${item.repo_id}`)}
                    className={`radar-transition-surface flex flex-col justify-between rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 hover:border-[var(--border-strong)] ${span}`}
                  >
                    <div className="space-y-3">
                      {item.is_hero_image && (
                        <RepoThumbnail
                          variant="hero"
                          aspectClass="aspect-[16/9]"
                          primaryUrl={item.preview_image_url}
                          fallbackAvatarUrl={item.owner_avatar_url}
                          fullName={item.full_name}
                          priority={idx === 0}
                        />
                      )}

                      <div className="flex items-start gap-3">
                        {!item.is_hero_image && (
                          <RepoThumbnail
                            variant="compact"
                            sizeClass="h-12 w-12"
                            primaryUrl={item.preview_image_url}
                            fallbackAvatarUrl={item.owner_avatar_url}
                            fullName={item.full_name}
                            priority={idx === 0}
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.rank > 0 && (
                              <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                #{item.rank}
                              </span>
                            )}
                            {badge && (
                              <span
                                className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            )}
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {item.artifact_type}
                            </span>
                          </div>

                          <h3 className="mt-1 truncate text-[15px] font-semibold text-[var(--text-primary)]">
                            {item.full_name}
                          </h3>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                            <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <Star size={12} strokeWidth={1.5} />
                              {item.stars.toLocaleString('en-US')}
                            </span>
                            <span className="num-tabular text-[var(--sem-positive)]">
                              +{item.stars_1d.toLocaleString('en-US')} (1d)
                            </span>
                            {item.engine && (
                              <span className="num-tabular text-[11px]">{item.engine}</span>
                            )}
                            {(item.updated_at || item.created_at || item.last_seen_at) && (
                              <span className="num-tabular text-[11px]">
                                Cập nhật {formatDateOnly(item.updated_at || item.created_at || item.last_seen_at)}
                              </span>
                            )}
                          </div>
                        </div>

                        {item.has_analysis && item.fit_score !== null && (
                          <div className="shrink-0 text-right">
                            <div
                              className={`num-tabular text-[20px] font-semibold leading-none ${scoreTone(item.fit_score)}`}
                            >
                              {item.fit_score}
                            </div>
                            <div className="mt-1 text-[11px] text-[var(--text-muted)]">Fit Score</div>
                          </div>
                        )}
                      </div>

                      <div
                        className="radar-inline-prose line-clamp-3 text-[13px] leading-[1.55] text-[var(--text-secondary)]"
                        dangerouslySetInnerHTML={{
                          __html: renderSafeInlineMarkdown(
                            item.has_analysis && item.tldr
                              ? item.tldr
                              : item.description || 'Chưa có mô tả.',
                          ),
                        }}
                      />

                      {(item.compatibility_tags.length > 0 || item.risk_flags.length > 0) && (
                        <div className="flex flex-wrap gap-1">
                          {item.compatibility_tags.slice(0, 4).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                            >
                              {tag}
                            </span>
                          ))}
                          {item.risk_flags.map((flag) => (
                            <span
                              key={flag}
                              className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] ${riskFlagTone(flag)}`}
                            >
                              <TriangleAlert size={11} strokeWidth={1.5} />
                              {flag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
                      {item.has_analysis ? (
                        <button
                          type="button"
                          onClick={() => onOpenInSplit(item.repo_id)}
                          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                        >
                          <BookOpen size={14} strokeWidth={1.5} />
                          <span>Đọc bài phân tích</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleTrackAndAnalyze(item.full_name)}
                          disabled={isPending}
                          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                        >
                          {isPending ? (
                            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                          ) : (
                            <Cpu size={14} strokeWidth={1.5} />
                          )}
                          <span>{isPending ? 'Đang chạy…' : 'Phân tích'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={pendingStatusRepo === item.repo_id}
                        onClick={() => void handleQuickStatus(item.repo_id, 'read')}
                        title="Bỏ khỏi Watchlist"
                        className="radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[12px] text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        <Bookmark size={14} strokeWidth={1.5} />
                        <span>Đang theo dõi</span>
                      </button>

                      <a
                        href={item.github_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="radar-transition-surface ml-auto inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink size={14} strokeWidth={1.5} />
                        <span>GitHub</span>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Section 2: Top 10 GoodAIList (Front-page Magazine Bento) */}
      {showTop10Section && (
        <section aria-label="Top 10 GoodAIList" className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Top 10 GoodAIList
            </h2>
            <span className="num-tabular text-[12px] text-[var(--text-muted)]">
              {filteredTop10.length} repo
            </span>
          </div>

          {filteredTop10.length === 0 ? (
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 text-[13px] text-[var(--text-muted)]">
              Không có repo Top 10 GoodAIList khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
              {filteredTop10.map((item, idx) => {
                const span = top10EditorialSpan(idx, filteredTop10.length);
                const isLead = idx === 0 && filteredTop10.length >= 2;
                const isSecondaryLead = (idx === 1 || idx === 2) && filteredTop10.length >= 3;
                const isPending =
                  Boolean(pendingRepos[item.full_name]) || activeRepoSet.has(item.full_name);
                const isWatchlist = item.user_status === 'watchlist';
                const badge = releaseBadge(
                  item.release_status,
                  item.latest_release_tag,
                  item.is_new_badge,
                );

                return (
                  <article
                    key={item.full_name}
                    ref={registerRef(`top10-${item.full_name}`)}
                    className={`radar-transition-surface flex flex-col justify-between rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 hover:border-[var(--border-strong)] ${span}`}
                  >
                    <div className="space-y-3">
                      {item.is_hero_image && (
                        <RepoThumbnail
                          variant="hero"
                          aspectClass={isLead ? 'aspect-[16/9]' : 'aspect-[16/10]'}
                          primaryUrl={item.preview_image_url}
                          fallbackAvatarUrl={item.owner_avatar_url}
                          fullName={item.full_name}
                          priority={idx === 0}
                        />
                      )}

                      <div className="flex items-start gap-3">
                        {!item.is_hero_image && (
                          <RepoThumbnail
                            variant="compact"
                            sizeClass={isLead ? 'h-16 w-16' : 'h-11 w-11'}
                            primaryUrl={item.preview_image_url}
                            fallbackAvatarUrl={item.owner_avatar_url}
                            fullName={item.full_name}
                            priority={idx === 0}
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                              #{item.rank}
                            </span>
                            {badge && (
                              <span
                                className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            )}
                            <span className="text-[11px] text-[var(--text-muted)]">
                              {item.artifact_type}
                            </span>
                            {item.engine && (
                              <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                                {item.engine}
                              </span>
                            )}
                          </div>

                          <h3
                            className={`mt-1 truncate font-semibold text-[var(--text-primary)] ${
                              isLead ? 'text-[18px]' : 'text-[14px]'
                            }`}
                          >
                            {item.full_name}
                          </h3>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                            <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <Star size={12} strokeWidth={1.5} />
                              {item.stars.toLocaleString('en-US')}
                            </span>
                            <span className="num-tabular text-[var(--sem-positive)]">
                              +{item.stars_1d.toLocaleString('en-US')} (1d)
                            </span>
                            <span className="num-tabular">
                              +{item.stars_7d.toLocaleString('en-US')} (7d)
                            </span>
                            {(item.updated_at || item.created_at || item.last_seen_at) && (
                              <span className="num-tabular text-[11px]">
                                Cập nhật {formatDateOnly(item.updated_at || item.created_at || item.last_seen_at)}
                              </span>
                            )}
                          </div>
                        </div>

                        {item.has_analysis && item.fit_score !== null && (
                          <div className="shrink-0 text-right">
                            <div
                              className={`num-tabular font-semibold leading-none ${
                                isLead ? 'text-[22px]' : 'text-[18px]'
                              } ${scoreTone(item.fit_score)}`}
                            >
                              {item.fit_score}
                            </div>
                            <div className="mt-1 text-[11px] text-[var(--text-muted)]">Fit Score</div>
                          </div>
                        )}
                      </div>

                      <div
                        className={`radar-inline-prose text-[13px] leading-[1.55] text-[var(--text-secondary)] ${
                          isLead ? 'line-clamp-5' : isSecondaryLead ? 'line-clamp-3' : 'line-clamp-3'
                        }`}
                        dangerouslySetInnerHTML={{
                          __html: renderSafeInlineMarkdown(
                            item.has_analysis && item.tldr
                              ? item.tldr
                              : item.description || 'Chưa có mô tả.',
                          ),
                        }}
                      />

                      {item.has_analysis && item.compatibility_tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {item.compatibility_tags.slice(0, isLead ? 6 : 4).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
                      {item.has_analysis && item.repo_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenInSplit(item.repo_id!)}
                          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                        >
                          <BookOpen size={14} strokeWidth={1.5} />
                          <span>Đọc bài phân tích</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleTrackAndAnalyze(item.full_name)}
                          disabled={isPending}
                          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                        >
                          {isPending ? (
                            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                          ) : (
                            <Cpu size={14} strokeWidth={1.5} />
                          )}
                          <span>{isPending ? 'Đang chạy…' : 'Phân tích'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleToggleWatchlist(item)}
                        disabled={isPending}
                        title={isWatchlist ? 'Bỏ khỏi Watchlist' : 'Thêm vào Watchlist'}
                        aria-label={isWatchlist ? 'Bỏ khỏi Watchlist' : 'Thêm vào Watchlist'}
                        className={`radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border px-2 text-[12px] disabled:opacity-50 ${
                          isWatchlist
                            ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Bookmark size={14} strokeWidth={1.5} />
                      </button>

                      <a
                        href={item.github_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="radar-transition-surface ml-auto inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink size={14} strokeWidth={1.5} />
                        <span>GitHub</span>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Section 3: Điểm nổi bật (Fit > 80) */}
      {showFeaturedSection && (
        <section aria-label="Điểm nổi bật Fit trên 80" className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Điểm nổi bật (Fit &gt; 80)
            </h2>
            <span className="num-tabular text-[12px] text-[var(--text-muted)]">
              {filteredFeatured.length} repo
            </span>
          </div>

          {filteredFeatured.length === 0 ? (
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 text-[13px] text-[var(--text-muted)]">
              Chưa có repo Fit &gt; 80 khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
              {filteredFeatured.map((item, idx) => {
                const span = balancedGridSpan(idx, filteredFeatured.length, true);
                const badge = releaseBadge(item.release_status, item.latest_release_tag);
                const isRead = item.user_status === 'read';
                const isWatchlist = item.user_status === 'watchlist';
                const isHeroCard = idx === 0 && filteredFeatured.length !== 2;

                return (
                  <article
                    key={item.repo_id}
                    ref={registerRef(`feat-${item.repo_id}`)}
                    className={`radar-transition-surface flex flex-col justify-between rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 hover:border-[var(--border-strong)] ${span} ${
                      isRead ? 'opacity-80' : ''
                    }`}
                  >
                    <div className="space-y-3">
                      {item.is_hero_image && (
                        <RepoThumbnail
                          variant="hero"
                          aspectClass="aspect-[16/9]"
                          primaryUrl={item.preview_image_url}
                          fallbackAvatarUrl={item.owner_avatar_url}
                          fullName={item.full_name}
                        />
                      )}

                      <div className="flex items-start gap-3">
                        {!item.is_hero_image && (
                          <RepoThumbnail
                            variant="compact"
                            sizeClass={isHeroCard ? 'h-14 w-14' : 'h-12 w-12'}
                            primaryUrl={item.preview_image_url}
                            fallbackAvatarUrl={item.owner_avatar_url}
                            fullName={item.full_name}
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              #{item.rank}
                            </span>
                            {badge && (
                              <span
                                className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            )}
                            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                              {item.engine}
                            </span>
                          </div>

                          <h3 className="mt-1 truncate text-[15px] font-semibold text-[var(--text-primary)]">
                            {item.full_name}
                          </h3>

                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                            <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <Star size={12} strokeWidth={1.5} />
                              {item.stars.toLocaleString('en-US')}
                            </span>
                            <span className="num-tabular text-[var(--sem-positive)]">
                              +{item.stars_1d} (1d)
                            </span>
                            <span>{item.artifact_type}</span>
                            {(item.updated_at || item.created_at || item.last_seen_at) && (
                              <span className="num-tabular text-[11px]">
                                Cập nhật {formatDateOnly(item.updated_at || item.created_at || item.last_seen_at)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div
                            className={`num-tabular text-[20px] font-semibold leading-none ${scoreTone(item.fit_score)}`}
                          >
                            {item.fit_score}
                          </div>
                          <div className="mt-1 text-[11px] text-[var(--text-muted)]">Fit Score</div>
                        </div>
                      </div>

                      <div
                        className={`radar-inline-prose text-[13px] leading-[1.55] text-[var(--text-secondary)] ${
                          isHeroCard ? '' : 'line-clamp-3'
                        }`}
                        dangerouslySetInnerHTML={{
                          __html: renderSafeInlineMarkdown(item.tldr),
                        }}
                      />

                      {(item.compatibility_tags.length > 0 || item.risk_flags.length > 0) && (
                        <div className="flex flex-wrap gap-1">
                          {item.compatibility_tags.slice(0, isHeroCard ? 6 : 4).map((tag) => (
                            <span
                              key={tag}
                              className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                            >
                              {tag}
                            </span>
                          ))}
                          {item.risk_flags.map((flag) => (
                            <span
                              key={flag}
                              className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] ${riskFlagTone(flag)}`}
                            >
                              <TriangleAlert size={11} strokeWidth={1.5} />
                              {flag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
                      <button
                        type="button"
                        onClick={() => onOpenInSplit(item.repo_id)}
                        className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                      >
                        <BookOpen size={14} strokeWidth={1.5} />
                        <span>Đọc bài phân tích</span>
                      </button>

                      <button
                        type="button"
                        disabled={pendingStatusRepo === item.repo_id}
                        onClick={() => void handleQuickStatus(item.repo_id, 'read')}
                        className={`radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border px-2 text-[12px] disabled:opacity-50 ${
                          isRead
                            ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Check size={14} strokeWidth={1.5} />
                        <span>Đã đọc</span>
                      </button>

                      <button
                        type="button"
                        disabled={pendingStatusRepo === item.repo_id}
                        onClick={() =>
                          void handleQuickStatus(item.repo_id, isWatchlist ? 'read' : 'watchlist')
                        }
                        title={isWatchlist ? 'Bỏ khỏi Watchlist' : 'Thêm vào Watchlist'}
                        aria-label={isWatchlist ? 'Bỏ khỏi Watchlist' : 'Thêm vào Watchlist'}
                        className={`radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border px-2 text-[12px] disabled:opacity-50 ${
                          isWatchlist
                            ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Bookmark size={14} strokeWidth={1.5} />
                      </button>

                      <button
                        type="button"
                        disabled={pendingStatusRepo === item.repo_id}
                        onClick={() => void handleQuickStatus(item.repo_id, 'ignored')}
                        title="Bỏ qua"
                        aria-label="Bỏ qua"
                        className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        <EyeOff size={14} strokeWidth={1.5} />
                      </button>

                      <a
                        href={item.github_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Mở GitHub"
                        className="radar-transition-surface ml-auto inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink size={14} strokeWidth={1.5} />
                        <span>GitHub</span>
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
