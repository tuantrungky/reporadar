import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import {
  fetchDirectory,
  refreshDirectory,
  trackDirectoryRepo,
  updateRepoStatus,
} from '../api';
import type { ActiveQueueSnapshot, DirectoryItem, DirectoryResponse } from '../types';
import { formatDateTime } from '../utils/format';
import { DirectoryEndpointsManager } from './DirectoryEndpointsManager';

interface DirectoryViewProps {
  onOpenRepoInSplit: (repoId: string) => void;
  onRadarDataChanged: () => void;
  activeQueue?: ActiveQueueSnapshot | null;
  refreshTick?: number;
  onQueueActivity?: () => void;
}

type SortKey =
  | 'rank'
  | 'stars'
  | 'stars_1d'
  | 'stars_7d'
  | 'forks'
  | 'updated_date';

function sourceBadge(source: string) {
  if (source === 'goodaistack') {
    return {
      label: 'GoodAIStack Live',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (source === 'live' || source === 'goodailist') {
    return {
      label: 'GoodAIList Live',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (source === 'github_trending') {
    return {
      label: 'GitHub Trending (Dự phòng)',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  if (source === 'github_search') {
    return {
      label: 'GitHub Search (Dự phòng)',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  if (source === 'backup') {
    return {
      label: 'Backup JSON',
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
    };
  }
  if (source === 'fixture') {
    return {
      label: 'Fixture mẫu',
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
    };
  }
  return {
    label: 'Cache DB',
    cls: 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)]',
  };
}

function fitTone(score: number | null) {
  if (score === null) return 'text-[var(--text-muted)]';
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

export function DirectoryView({
  onOpenRepoInSplit,
  onRadarDataChanged,
  activeQueue,
  refreshTick = 0,
  onQueueActivity,
}: DirectoryViewProps) {
  const [data, setData] = useState<DirectoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showEndpointsModal, setShowEndpointsModal] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [pendingRepos, setPendingRepos] = useState<Record<string, boolean>>({});

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState('');
  const [artifactType, setArtifactType] = useState('');
  const [layer, setLayer] = useState('');
  const [category, setCategory] = useState('');
  const [country, setCountry] = useState('');
  const [isNewOnly, setIsNewOnly] = useState(false);
  const [radarState, setRadarState] = useState<'all' | 'tracked' | 'untracked' | 'analyzed'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('rank');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchDirectory({
        page,
        limit,
        search,
        artifact_type: artifactType,
        layer,
        category,
        country,
        is_new: isNewOnly,
        sort_by: sortBy,
        sort_order: sortOrder,
        radar_state: radarState,
      });
      setData(res);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không tải được Kho GoodAIList.',
      });
    } finally {
      setLoading(false);
    }
  }, [
    page,
    limit,
    search,
    artifactType,
    layer,
    category,
    country,
    isNewOnly,
    sortBy,
    sortOrder,
    radarState,
  ]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory, refreshTick]);

  const handleSort = (col: SortKey) => {
    if (sortBy === col) {
      setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortOrder(col === 'rank' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const renderSortIcon = (col: SortKey) => {
    if (sortBy !== col) return <ArrowUpDown size={13} strokeWidth={1.5} className="text-[var(--text-muted)]" />;
    return sortOrder === 'asc' ? (
      <ArrowUp size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
    ) : (
      <ArrowDown size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
    );
  };

  const handleRefreshLive = async () => {
    setRefreshing(true);
    setBanner(null);
    try {
      const res = await refreshDirectory();
      if (res.ok) {
        if (res.source === 'github_trending' || res.source === 'github_search') {
          setBanner({
            kind: 'error',
            text:
              res.error ??
              `Nguồn chính lỗi, đã chuyển sang dự phòng ${res.source} (${res.count} repo).`,
          });
        } else {
          const sourceName =
            res.endpointName ?? (res.source === 'goodaistack' ? 'GoodAIStack' : 'GoodAIList');
          const partialNote = res.partial && res.warning ? ` (${res.warning})` : '';
          setBanner({
            kind: 'info',
            text: `Đã cập nhật ${res.count} repository từ ${sourceName}.${partialNote}`,
          });
        }
      } else {
        setBanner({
          kind: 'error',
          text: `Không kết nối được nguồn đồng bộ (${res.error ?? 'offline'}), đang giữ dữ liệu cache cục bộ.`,
        });
      }
      await loadDirectory();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Lỗi làm mới từ GoodAIList.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleTrackAndAnalyze = async (item: DirectoryItem) => {
    setPendingRepos((prev) => ({ ...prev, [item.full_name]: true }));
    setBanner(null);
    try {
      const res = await trackDirectoryRepo({ full_name: item.full_name, analyze: true });
      if (res.job_id) {
        onQueueActivity?.();
      }
      onRadarDataChanged();
      await loadDirectory();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không đưa được repo vào phân tích.',
      });
    } finally {
      setPendingRepos((prev) => ({ ...prev, [item.full_name]: false }));
    }
  };

  const handleToggleWatchlist = async (item: DirectoryItem) => {
    setPendingRepos((prev) => ({ ...prev, [item.full_name]: true }));
    try {
      if (!item.in_radar || !item.repo_id) {
        const res = await trackDirectoryRepo({
          full_name: item.full_name,
          user_status: 'watchlist',
        });
        if (res.job_id) onQueueActivity?.();
      } else {
        const nextStatus = item.user_status === 'watchlist' ? 'read' : 'watchlist';
        const res = await updateRepoStatus(item.repo_id, nextStatus);
        if (res.queued_job) onQueueActivity?.();
      }
      await loadDirectory();
      onRadarDataChanged();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không cập nhật được Watchlist.',
      });
    } finally {
      setPendingRepos((prev) => ({ ...prev, [item.full_name]: false }));
    }
  };

  const srcMeta = sourceBadge(data?.source ?? 'fixture');

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-5">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Kho GoodAIList
            </h1>
            <span className={`rounded-[4px] border px-2 py-0.5 text-[11px] font-medium ${srcMeta.cls}`}>
              {srcMeta.label}
            </span>
            {data?.fetchedAt && (
              <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                Cập nhật: {formatDateTime(data.fetchedAt)}
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Duyệt bảng xếp hạng GoodAIList và đưa vào RepoRadar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEndpointsModal(true)}
            className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            <SlidersHorizontal size={14} strokeWidth={1.5} />
            <span>Nguồn sync</span>
          </button>
          <button
            type="button"
            onClick={handleRefreshLive}
            disabled={refreshing}
            className="radar-transition-surface inline-flex h-8 shrink-0 items-center gap-2 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
          >
            {refreshing ? (
              <Loader2 size={15} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <RefreshCw size={15} strokeWidth={1.5} />
            )}
            <span>{refreshing ? 'Đang làm mới…' : 'Làm mới dữ liệu'}</span>
          </button>
        </div>
      </header>

      {banner && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[13px] ${
            banner.kind === 'error'
              ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              : 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[12px] underline"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <section
        aria-label="Bộ lọc Kho GoodAIList"
        className="grid grid-cols-1 gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 sm:flex sm:flex-wrap sm:items-center"
      >
        <div className="relative w-full min-w-0 sm:w-[240px]">
          <Search
            size={15}
            strokeWidth={1.5}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm repo, mô tả, nhóm"
            aria-label="Tìm kiếm trong Kho GoodAIList"
            className="radar-transition-surface h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-7 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] hover:border-[var(--border-strong)]"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
              aria-label="Xóa từ khóa"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>

        <select
          value={artifactType}
          onChange={(e) => {
            setArtifactType(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc Artifact Type"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
        >
          <option value="">Artifact Type: Tất cả</option>
          {(data?.facets.artifactTypes ?? []).map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          value={layer}
          onChange={(e) => {
            setLayer(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc Layer"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
        >
          <option value="">Layer: Tất cả</option>
          {(data?.facets.layers ?? []).map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>

        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc Category"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
        >
          <option value="">Category: Tất cả</option>
          {(data?.facets.categories ?? []).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={country}
          onChange={(e) => {
            setCountry(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc Quốc gia"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
        >
          <option value="">Quốc gia: Tất cả</option>
          {(data?.facets.countries ?? []).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={radarState}
          onChange={(e) => {
            setRadarState(e.target.value as typeof radarState);
            setPage(1);
          }}
          aria-label="Lọc theo trạng thái Radar"
          className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
        >
          <option value="all">Radar: Tất cả</option>
          <option value="tracked">Đã có trong Radar</option>
          <option value="analyzed">Đã phân tích</option>
          <option value="untracked">Chưa theo dõi</option>
        </select>

        <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={isNewOnly}
            onChange={(e) => {
              setIsNewOnly(e.target.checked);
              setPage(1);
            }}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          <span>NEW only</span>
        </label>
      </section>

      {/* Table */}
      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
        {loading && !data ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">Đang tải Kho GoodAIList…</div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">
            Không có repository nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          <table className="w-full min-w-[1040px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)]">
                <th className="whitespace-nowrap px-3 py-2 font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('rank')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>#</span>
                    {renderSortIcon('rank')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Repository</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Loại &amp; Lớp</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('stars')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Stars</span>
                    {renderSortIcon('stars')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('stars_1d')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>+1d</span>
                    {renderSortIcon('stars_1d')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('stars_7d')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>+7d</span>
                    {renderSortIcon('stars_7d')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('forks')}
                    className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Forks</span>
                    {renderSortIcon('forks')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('updated_date')}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Cập nhật</span>
                    {renderSortIcon('updated_date')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">Trạng thái Radar</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => {
                const isQueuedOrRunning =
                  activeQueue?.running_job?.repo_full_name === item.full_name ||
                  Boolean(activeQueue?.queued_jobs.some((q) => q.repo_full_name === item.full_name));
                const isPending = Boolean(pendingRepos[item.full_name]) || isQueuedOrRunning;
                const isWatchlist = item.user_status === 'watchlist';

                return (
                  <tr
                    key={item.full_name}
                    className="radar-transition-surface border-t border-[var(--border-hairline)] align-top hover:bg-[var(--bg-hover)]"
                  >
                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-[var(--text-muted)]">
                      #{item.rank}
                    </td>

                    <td className="max-w-[340px] px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[var(--text-primary)]">
                          {item.full_name}
                        </span>
                        {item.is_new_badge && (
                          <span className="rounded-[4px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-positive)]">
                            Mới
                          </span>
                        )}
                        {item.country && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {item.country}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-[var(--text-secondary)]">
                        {item.description || 'Chưa có mô tả.'}
                      </p>
                    </td>

                    <td className="px-3 py-3 text-[12px]">
                      <div className="font-medium text-[var(--text-primary)]">
                        {item.artifact_type}
                      </div>
                      <div className="mt-0.5 text-[var(--text-muted)]">{item.layer}</div>
                    </td>

                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-right text-[var(--text-primary)]">
                      <span className="inline-flex items-center justify-end gap-1">
                        <Star size={12} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                        {item.stars.toLocaleString('en-US')}
                      </span>
                    </td>

                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-right text-[var(--sem-positive)]">
                      {item.stars_1d > 0
                        ? `+${item.stars_1d.toLocaleString('en-US')}`
                        : item.stars_1d.toLocaleString('en-US')}
                    </td>

                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-right text-[var(--text-secondary)]">
                      {item.stars_7d > 0 ? `+${item.stars_7d.toLocaleString('en-US')}` : '0'}
                    </td>

                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-right text-[var(--text-secondary)]">
                      {item.forks.toLocaleString('en-US')}
                    </td>

                    <td className="num-tabular whitespace-nowrap px-3 py-3 text-[12px] text-[var(--text-muted)]">
                      {item.updated_date || 'Chưa rõ'}
                    </td>

                    <td className="px-3 py-3">
                      {item.in_radar ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.fit_score !== null ? (
                            <span className={`num-tabular text-[12px] font-semibold ${fitTone(item.fit_score)}`}>
                              Fit {item.fit_score}
                            </span>
                          ) : (
                            <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              Đã lưu
                            </span>
                          )}
                          {item.has_new_release && item.latest_release_tag && (
                            <span className="num-tabular rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--accent-text)]">
                              {item.latest_release_tag}
                            </span>
                          )}
                          {isWatchlist && (
                            <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--accent-text)]">
                              Watchlist
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[12px] text-[var(--text-muted)]">Chưa theo dõi</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {item.in_radar && item.analysis_count > 0 && item.repo_id ? (
                          <button
                            type="button"
                            onClick={() => onOpenRepoInSplit(item.repo_id!)}
                            className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] bg-[var(--btn-primary-bg)] px-2 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                          >
                            <BookOpen size={13} strokeWidth={1.5} />
                            <span>Xem phân tích</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleTrackAndAnalyze(item)}
                            disabled={isPending}
                            className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                          >
                            {isPending ? (
                              <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                            ) : (
                              <Cpu size={13} strokeWidth={1.5} />
                            )}
                            <span>{isPending ? 'Đang chạy…' : 'Phân tích'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleToggleWatchlist(item)}
                          disabled={isPending}
                          title={isWatchlist ? 'Bỏ khỏi Watchlist' : 'Thêm vào Watchlist'}
                          className={`radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[12px] ${
                            isWatchlist
                              ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Bookmark size={13} strokeWidth={1.5} />
                        </button>

                        <a
                          href={item.github_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Mở trên GitHub"
                          className="radar-transition-surface inline-flex h-7 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <ExternalLink size={13} strokeWidth={1.5} />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] text-[var(--text-secondary)]">
          <div className="num-tabular">
            Hiển thị {data.items.length} / {data.total.toLocaleString('en-US')} repository (Trang{' '}
            {data.page} / {data.totalPages})
          </div>

          <div className="flex items-center gap-2">
            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Số dòng mỗi trang"
              className="num-tabular h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[12px] text-[var(--text-secondary)]"
            >
              <option value={25}>25 / trang</option>
              <option value={50}>50 / trang</option>
              <option value={100}>100 / trang</option>
            </select>

            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <ChevronLeft size={14} strokeWidth={1.5} />
              <span>Trước</span>
            </button>

            <button
              type="button"
              disabled={data.page >= data.totalPages}
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              className="radar-transition-surface inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[12px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <span>Sau</span>
              <ChevronRight size={14} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      {showEndpointsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cấu hình nguồn sync Kho GoodAIList"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setShowEndpointsModal(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Cấu hình nguồn sync Kho GoodAIList
              </h2>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setShowEndpointsModal(false)}
                className="radar-transition-surface inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
            <DirectoryEndpointsManager
              standalone
              onSaved={() => {
                setShowEndpointsModal(false);
                void handleRefreshLive();
              }}
              onClose={() => setShowEndpointsModal(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
