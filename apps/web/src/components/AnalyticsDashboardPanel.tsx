import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Eye,
  EyeOff,
  Heart,
  Loader2,
  MessageSquare,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import {
  fetchAnalyticsSummary,
  fetchReaderComments,
  moderateReaderComment,
  syncAnalyticsFromVercel,
} from '../api';
import type {
  AnalyticsGranularity,
  PeriodAnalyticsSummary,
  ReaderCommentItem,
  ReaderCommentStatus,
} from '../types';
import { formatDateTime } from '../utils/format';

const GRANULARITY_LABELS: Array<{ key: AnalyticsGranularity; label: string }> = [
  { key: 'month', label: 'Tháng' },
  { key: 'quarter', label: 'Quý' },
  { key: 'year', label: 'Năm' },
];

export function AnalyticsDashboardPanel() {
  const [granularity, setGranularity] = useState<AnalyticsGranularity>('month');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('');
  const [summary, setSummary] = useState<PeriodAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [commentFilter, setCommentFilter] = useState<'all' | 'approved' | 'hidden'>('all');
  const [comments, setComments] = useState<ReaderCommentItem[]>([]);
  const [commentCounts, setCommentCounts] = useState({ all: 0, approved: 0, hidden: 0 });
  const [moderatingId, setModeratingId] = useState<string | null>(null);

  const loadSummary = useCallback(async (g: AnalyticsGranularity, p?: string) => {
    setLoading(true);
    try {
      const data = await fetchAnalyticsSummary(g, p || undefined);
      setSummary(data);
      if (!p) setSelectedPeriod(data.period);
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không tải được thống kê.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadComments = useCallback(async (filter: 'all' | 'approved' | 'hidden') => {
    try {
      const res = await fetchReaderComments(filter, 100);
      setComments(res.items ?? []);
      setCommentCounts(res.counts ?? { all: 0, approved: 0, hidden: 0 });
    } catch {
      // ignore non-critical polling errors
    }
  }, []);

  useEffect(() => {
    void loadSummary(granularity, selectedPeriod);
  }, [granularity, selectedPeriod, loadSummary]);

  useEffect(() => {
    void loadComments(commentFilter);
  }, [commentFilter, loadComments]);

  const handleGranularityChange = (next: AnalyticsGranularity) => {
    if (next === granularity) return;
    setSelectedPeriod('');
    setGranularity(next);
  };

  const handleSyncVercel = async () => {
    setSyncing(true);
    setStatusMsg(null);
    try {
      const res = await syncAnalyticsFromVercel();
      setStatusMsg({
        kind: 'ok',
        text: `Đã đồng bộ ${res.synced_periods.join(', ')}: ${res.upserted_items} mục tương tác, ${res.upserted_comments} bình luận, ${res.upserted_shoutouts} góp ý mới.`,
      });
      await Promise.all([loadSummary(granularity, selectedPeriod), loadComments(commentFilter)]);
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không đồng bộ được từ Vercel.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleModerate = async (item: ReaderCommentItem, nextStatus: ReaderCommentStatus) => {
    if (nextStatus === 'deleted' && !window.confirm('Xóa bình luận này khỏi hệ thống?')) return;
    setModeratingId(item.id);
    setStatusMsg(null);
    try {
      const res = await moderateReaderComment(item.id, nextStatus);
      setStatusMsg({
        kind: 'ok',
        text:
          nextStatus === 'deleted'
            ? `Đã xóa bình luận${res.synced_vercel ? ' (đã đồng bộ Vercel).' : '.'}`
            : nextStatus === 'hidden'
              ? `Đã ẩn bình luận${res.synced_vercel ? ' (đã đồng bộ Vercel).' : '.'}`
              : `Đã duyệt hiển thị bình luận${res.synced_vercel ? ' (đã đồng bộ Vercel).' : '.'}`,
      });
      await Promise.all([loadComments(commentFilter), loadSummary(granularity, selectedPeriod)]);
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Không cập nhật được trạng thái bình luận.',
      });
    } finally {
      setModeratingId(null);
    }
  };

  const periodOptions = summary
    ? granularity === 'year'
      ? summary.available_periods.years
      : granularity === 'quarter'
        ? summary.available_periods.quarters
        : summary.available_periods.months
    : [];

  const maxSeriesVal = summary
    ? Math.max(1, ...summary.series.map((pt) => pt.news_published + pt.repos_analyzed))
    : 1;
  const maxCategoryVal = summary
    ? Math.max(1, ...summary.by_category.map((r) => r.count))
    : 1;
  const maxSourceVal = summary
    ? Math.max(1, ...summary.by_source.map((r) => r.count))
    : 1;

  return (
    <div className="space-y-4">
      {/* Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
            {GRANULARITY_LABELS.map((g) => (
              <button
                key={g.key}
                type="button"
                onClick={() => handleGranularityChange(g.key)}
                className={`min-h-[34px] rounded-[6px] px-3 text-[12px] font-medium transition-colors ${
                  granularity === g.key
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {periodOptions.length > 0 && (
            <select
              aria-label="Chọn kỳ thống kê"
              value={selectedPeriod || summary?.period || ''}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="min-h-[36px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
            >
              {periodOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          disabled={syncing}
          onClick={() => void handleSyncVercel()}
          className="radar-transition-surface inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 text-[12px] font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
        >
          {syncing ? (
            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
          ) : (
            <RefreshCw size={14} strokeWidth={1.5} />
          )}
          <span>{syncing ? 'Đang đồng bộ...' : 'Đồng bộ Vercel'}</span>
        </button>
      </div>

      {statusMsg && (
        <div
          role="status"
          className={`rounded-[8px] border px-3 py-2 text-[12px] ${
            statusMsg.kind === 'ok'
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {loading && !summary ? (
        <div className="py-6 text-center text-[13px] text-[var(--text-muted)]">
          Đang tải thống kê...
        </div>
      ) : summary ? (
        <>
          {/* 6 KPI Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Eye size={13} strokeWidth={1.5} />
                <span>Lượt xem</span>
              </div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.engagement.total_views.toLocaleString('vi-VN')}
              </div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Heart size={13} strokeWidth={1.5} />
                <span>Lượt thích</span>
              </div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.engagement.total_likes.toLocaleString('vi-VN')}
              </div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Share2 size={13} strokeWidth={1.5} />
                <span>Chia sẻ</span>
              </div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.engagement.total_shares.toLocaleString('vi-VN')}
              </div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <MessageSquare size={13} strokeWidth={1.5} />
                <span>Bình luận</span>
              </div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.engagement.total_comments.toLocaleString('vi-VN')}
              </div>
              {summary.engagement.hidden_comments > 0 && (
                <div className="text-[10.5px] text-[var(--text-muted)]">
                  {summary.engagement.hidden_comments} đã ẩn
                </div>
              )}
            </div>
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Tin xuất bản</div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.production.news_published_total.toLocaleString('vi-VN')}
              </div>
              <div className="num-tabular text-[10.5px] text-[var(--text-muted)]">
                QT {summary.production.news_published_intl} · VN {summary.production.news_published_vn}
              </div>
            </div>
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Repo phân tích</div>
              <div className="num-tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                {summary.production.repos_analyzed.toLocaleString('vi-VN')}
              </div>
              <div className="num-tabular text-[10.5px] text-[var(--text-muted)]">
                SWOT: {summary.production.deep_dives_count}
              </div>
            </div>
          </div>

          {/* Period Bar Chart */}
          <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                <BarChart3 size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                <span>Tiến độ xuất bản — {summary.label}</span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--accent-text)]" />
                  Tin xuất bản
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--sem-positive)]" />
                  Repo phân tích
                </span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div
                className="flex h-36 items-end gap-1"
                style={{ minWidth: summary.series.length > 15 ? `${summary.series.length * 18}px` : '100%' }}
              >
                {summary.series.map((pt) => {
                  const newsPct = Math.round((pt.news_published / maxSeriesVal) * 100);
                  const repoPct = Math.round((pt.repos_analyzed / maxSeriesVal) * 100);
                  const total = pt.news_published + pt.repos_analyzed;
                  return (
                    <div
                      key={pt.bucket}
                      title={`${pt.bucket}: ${pt.news_published} tin · ${pt.repos_analyzed} repo · ${pt.comments} bình luận${pt.views ? ` · ${pt.views} lượt xem` : ''}`}
                      className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                    >
                      <div className="flex w-full max-w-[28px] flex-1 flex-col justify-end gap-[1px]">
                        {total > 0 ? (
                          <>
                            {pt.repos_analyzed > 0 && (
                              <div
                                className="w-full rounded-t-[2px] bg-[var(--sem-positive)]"
                                style={{ height: `${Math.max(4, repoPct)}%` }}
                              />
                            )}
                            {pt.news_published > 0 && (
                              <div
                                className={`w-full bg-[var(--accent-text)] ${pt.repos_analyzed === 0 ? 'rounded-t-[2px]' : ''}`}
                                style={{ height: `${Math.max(4, newsPct)}%` }}
                              />
                            )}
                          </>
                        ) : (
                          <div className="h-[2px] w-full rounded bg-[var(--border-hairline)]" />
                        )}
                      </div>
                      <span className="num-tabular text-[10px] text-[var(--text-muted)]">
                        {pt.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Top Items & Breakdowns */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {/* Top Engaged Items */}
            <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
              <h4 className="mb-2.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                Top bài viết &amp; Repo thu hút ({summary.label})
              </h4>
              {summary.top_items.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">
                  Chưa có dữ liệu tương tác trong kỳ này. Bấm &ldquo;Đồng bộ Vercel&rdquo; để kéo số liệu mới nhất.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {summary.top_items.map((item) => (
                    <div
                      key={`${item.item_type}:${item.item_id}`}
                      className="space-y-1 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 flex-1 break-words text-[12.5px] font-medium text-[var(--text-primary)]">
                          {item.title || item.item_id}
                        </span>
                        <span className="shrink-0 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                          {item.item_type === 'repo' ? 'Repo' : 'Tin'}
                        </span>
                      </div>
                      <div className="num-tabular flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
                        <span>{item.views} xem</span>
                        <span>{item.likes} thích</span>
                        <span>{item.shares} chia sẻ</span>
                        <span>{item.saves} lưu</span>
                        <span>{item.comments_count} bình luận</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Category & Source Distribution */}
            <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
              <div>
                <h4 className="mb-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Tỷ trọng chủ đề (tin xuất bản)
                </h4>
                {summary.by_category.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)]">Chưa có tin xuất bản trong kỳ.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.by_category.slice(0, 6).map((row) => (
                      <div key={row.label} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="truncate text-[var(--text-secondary)]">{row.label}</span>
                          <span className="num-tabular font-medium text-[var(--text-primary)]">
                            {row.count}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                          <div
                            className="h-full rounded-full bg-[var(--accent-text)]"
                            style={{ width: `${Math.max(4, Math.round((row.count / maxCategoryVal) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-3">
                <h4 className="mb-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Hiệu quả nguồn tin (top xuất bản)
                </h4>
                {summary.by_source.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)]">Chưa có dữ liệu nguồn trong kỳ.</p>
                ) : (
                  <div className="space-y-1.5">
                    {summary.by_source.slice(0, 6).map((row) => (
                      <div key={row.label} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="truncate text-[var(--text-secondary)]">{row.label}</span>
                          <span className="num-tabular font-medium text-[var(--text-primary)]">
                            {row.count}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]">
                          <div
                            className="h-full rounded-full bg-[var(--sem-positive)]"
                            style={{ width: `${Math.max(4, Math.round((row.count / maxSourceVal) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Reader Comment Moderation */}
      <div className="space-y-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
            Kiểm duyệt bình luận độc giả
          </h4>
          <div className="inline-flex rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[11.5px]">
            {(
              [
                ['all', `Tất cả (${commentCounts.all})`],
                ['approved', `Đang hiện (${commentCounts.approved})`],
                ['hidden', `Đã ẩn (${commentCounts.hidden})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCommentFilter(key)}
                className={`rounded-[6px] px-2.5 py-1 font-medium transition-colors ${
                  commentFilter === key
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {comments.length === 0 ? (
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Chưa có bình luận độc giả nào trong mục lọc này.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {comments.map((cmt) => {
              const busy = moderatingId === cmt.id;
              return (
                <div
                  key={cmt.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <span className="font-semibold text-[var(--text-primary)]">{cmt.author}</span>
                      <span
                        className={`rounded-[4px] border px-1.5 py-0.5 font-medium ${
                          cmt.status === 'approved'
                            ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                            : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                        }`}
                      >
                        {cmt.status === 'approved' ? 'Đang hiện' : 'Đã ẩn'}
                      </span>
                      <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 uppercase">
                        {cmt.item_type === 'repo' ? 'Repo' : 'Tin'}
                      </span>
                      <span className="num-tabular">{formatDateTime(cmt.created_at)}</span>
                    </div>
                    <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                      Bài: {cmt.item_title || cmt.item_id}
                    </div>
                    <p className="whitespace-pre-wrap break-words text-[12.5px] text-[var(--text-secondary)]">
                      {cmt.message}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {cmt.status === 'approved' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleModerate(cmt, 'hidden')}
                        title="Ẩn bình luận"
                        className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--sem-warning-border)] hover:text-[var(--sem-warning)] disabled:opacity-50"
                      >
                        <EyeOff size={13} strokeWidth={1.5} />
                        <span>Ẩn</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleModerate(cmt, 'approved')}
                        title="Hiện lại bình luận"
                        className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--sem-positive-border)] hover:text-[var(--sem-positive)] disabled:opacity-50"
                      >
                        <Eye size={13} strokeWidth={1.5} />
                        <span>Hiện</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleModerate(cmt, 'deleted')}
                      aria-label="Xóa bình luận"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:border-[var(--sem-danger-border)] hover:text-[var(--sem-danger)] disabled:opacity-50"
                    >
                      <Trash2 size={13} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
