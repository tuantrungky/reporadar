import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Info,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  Scale,
  Sparkles,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { fetchNewsComments } from '../api';
import type { NewsComment, NewsCommentsDiscussion } from '../types';

export interface NewsCommentsPanelProps {
  id?: string;
  clusterId: string;
  comments?: NewsComment[];
  discussion?: NewsCommentsDiscussion | null;
  fetchedAt?: string | null;
  platformHint?: 'reddit' | 'youtube' | null;
  onFetched?: (payload: {
    clusterId: string;
    comments: NewsComment[];
    comments_discussion: NewsCommentsDiscussion | null;
    comments_fetched_at: string | null;
  }) => void;
}

type Platform = 'reddit' | 'youtube';

interface DiscussionSection {
  key: string;
  label: string;
  items: string[];
  icon: LucideIcon;
}

const EMPTY_COMMENTS: NewsComment[] = [];

function formatVietnamDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return null;
  }
}

function PlatformBadge({ platform }: { platform: Platform }) {
  const isReddit = platform === 'reddit';
  return (
    <span
      className={`type-small inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-medium ${
        isReddit
          ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
          : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
      }`}
    >
      {isReddit ? 'Reddit' : 'YouTube'}
    </span>
  );
}

export function NewsCommentsPanel(props: NewsCommentsPanelProps) {
  const {
    id,
    clusterId,
    comments,
    discussion,
    fetchedAt,
    platformHint,
    onFetched,
  } = props;

  const incomingComments: NewsComment[] = comments ?? EMPTY_COMMENTS;
  const incomingDiscussion: NewsCommentsDiscussion | null = discussion ?? null;
  const incomingFetchedAt: string | null = fetchedAt ?? null;
  const incomingPlatform: Platform | null = platformHint ?? null;

  const [localComments, setLocalComments] = useState<NewsComment[]>(incomingComments);
  const [localDiscussion, setLocalDiscussion] =
    useState<NewsCommentsDiscussion | null>(incomingDiscussion);
  const [localFetchedAt, setLocalFetchedAt] = useState<string | null>(incomingFetchedAt);
  const [localPlatform, setLocalPlatform] = useState<Platform | null>(incomingPlatform);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commentsSignature = useMemo(
    () => incomingComments.map((c) => c.id).join('|'),
    [incomingComments],
  );

  // Reset transient state when switching clusters.
  useEffect(() => {
    setLocalComments([]);
    setLocalDiscussion(null);
    setLocalFetchedAt(null);
    setLocalPlatform(null);
    setNote(null);
    setError(null);
    setLoading(false);
  }, [clusterId]);

  // Sync local state from props whenever props change.
  useEffect(() => {
    setLocalComments(incomingComments);
    setLocalDiscussion(incomingDiscussion);
    setLocalFetchedAt(incomingFetchedAt);
    setLocalPlatform(incomingPlatform);
  }, [
    clusterId,
    id,
    commentsSignature,
    incomingComments,
    incomingDiscussion,
    incomingFetchedAt,
    incomingPlatform,
  ]);

  const handleFetch = useCallback(async () => {
    if (!clusterId || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchNewsComments(clusterId);
      const nextComments: NewsComment[] = res.comments ?? [];
      const nextDiscussion: NewsCommentsDiscussion | null = res.comments_discussion ?? null;
      const nextFetchedAt: string | null = res.comments_fetched_at ?? null;
      const nextNote: string | null = res.note ?? null;

      setLocalComments(nextComments);
      setLocalDiscussion(nextDiscussion);
      setLocalFetchedAt(nextFetchedAt);
      setLocalPlatform(res.platform ?? incomingPlatform);
      setNote(nextNote);

      if (!res.ok) {
        setError(nextNote ?? 'Không tải được bình luận từ nguồn cộng đồng.');
      }

      onFetched?.({
        clusterId,
        comments: nextComments,
        comments_discussion: nextDiscussion,
        comments_fetched_at: nextFetchedAt,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Đã xảy ra lỗi không xác định khi tải bình luận.',
      );
    } finally {
      setLoading(false);
    }
  }, [clusterId, incomingPlatform, loading, onFetched]);

  const platform = localPlatform ?? incomingPlatform;
  const fetchedLabel = formatVietnamDateTime(localFetchedAt);
  const hasFetched = Boolean(localFetchedAt) || localComments.length > 0;
  const topComments = localComments.slice(0, 5);

  const discussionSections: DiscussionSection[] = localDiscussion
    ? [
        {
          key: 'dong_thuan',
          label: 'Điểm đồng thuận',
          items: localDiscussion.dong_thuan,
          icon: Users,
        },
        {
          key: 'phan_bien',
          label: 'Ý kiến phản biện',
          items: localDiscussion.phan_bien,
          icon: Scale,
        },
        {
          key: 'meo_thuc_te',
          label: 'Mẹo thực tế',
          items: localDiscussion.meo_thuc_te,
          icon: Lightbulb,
        },
      ]
    : [];
  const activeSections = discussionSections.filter((section) => section.items.length > 0);

  return (
    <section
      id={id}
      className="radar-transition-surface rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
            <h3 className="type-title text-[var(--text-primary)]">
              Comment &amp; Thảo luận cộng đồng
            </h3>
            {platform ? <PlatformBadge platform={platform} /> : null}
          </div>
          {fetchedLabel ? (
            <p className="type-small num-tabular mt-1 text-[var(--text-muted)]">
              Cập nhật: {fetchedLabel}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={handleFetch}
          disabled={loading || !clusterId}
          className="radar-transition-surface inline-flex shrink-0 items-center gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--btn-primary-bg)] px-3 py-2 text-sm font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{hasFetched ? 'Làm mới' : 'Tải 5 comment & phân tích AI'}</span>
        </button>
      </div>

      {/* Alerts */}
      {error ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--sem-danger)]"
            aria-hidden="true"
          />
          <p className="type-small text-[var(--sem-danger)]">{error}</p>
        </div>
      ) : null}

      {note && !error ? (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-3 py-2"
        >
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--sem-warning)]"
            aria-hidden="true"
          />
          <p className="type-small text-[var(--sem-warning)]">{note}</p>
        </div>
      ) : null}

      {/* Strata discussion */}
      {localDiscussion ? (
        <div className="radar-transition-surface mt-4 rounded-xl border border-[var(--accent-border)] bg-[var(--bg-raised)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles
                className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <span className="type-title text-[var(--text-primary)]">
                Phân tích thảo luận
              </span>
            </div>
            <span
              className={`type-small inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-medium ${
                localDiscussion.engine === 'strata'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                  : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
              }`}
            >
              {localDiscussion.engine === 'strata' ? 'Strata AI' : 'Dự phòng'}
            </span>
          </div>

          {localDiscussion.tom_tat_y_kien ? (
            <p className="type-body mt-2 whitespace-pre-wrap break-words text-[var(--text-secondary)]">
              {localDiscussion.tom_tat_y_kien}
            </p>
          ) : null}

          {activeSections.length > 0 ? (
            <div className="mt-3 grid gap-3 lg:grid-cols-3">
              {activeSections.map((section) => {
                const Icon = section.icon;
                return (
                  <div
                    key={section.key}
                    className="radar-transition-surface rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
                  >
                    <div className="flex items-center gap-2">
                      <Icon
                        className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                      <h4 className="type-small font-semibold text-[var(--text-primary)]">
                        {section.label}
                      </h4>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {section.items.map((item, index) => (
                        <li
                          key={`${section.key}-${index}`}
                          className="type-small flex gap-2 text-[var(--text-secondary)]"
                        >
                          <span
                            className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--border-strong)]"
                            aria-hidden="true"
                          />
                          <span className="break-words">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="type-small mt-3 text-[var(--text-muted)]">
              Chưa có phân tích chi tiết nào cho chủ đề này.
            </p>
          )}
        </div>
      ) : null}

      {/* Comments */}
      {topComments.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {topComments.map((comment) => {
            const createdLabel = formatVietnamDateTime(comment.created_at);
            const scoreTone =
              comment.score > 0
                ? 'text-[var(--sem-positive)]'
                : comment.score < 0
                  ? 'text-[var(--sem-danger)]'
                  : 'text-[var(--text-muted)]';
            const safeUrl = Boolean(comment.url && comment.url.startsWith('https://'));

            return (
              <li
                key={comment.id}
                className="radar-transition-surface rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="type-small font-semibold text-[var(--text-primary)]">
                    {comment.author}
                  </span>
                  <PlatformBadge platform={comment.platform} />
                  <span className={`type-small num-tabular font-medium ${scoreTone}`}>
                    ▲ {comment.score}
                  </span>
                  {createdLabel ? (
                    <span className="type-small num-tabular text-[var(--text-muted)]">
                      {createdLabel}
                    </span>
                  ) : null}
                </div>

                <p className="type-body mt-2 whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {comment.body}
                </p>

                {safeUrl ? (
                  <a
                    href={comment.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="radar-transition-surface type-small mt-2 inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-hover)] px-2 py-1 text-[var(--accent-text)] hover:border-[var(--accent-border)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Xem gốc
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {topComments.length === 0 && !loading && !note && !error ? (
        <div className="mt-4 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-6 text-center">
          <p className="type-small text-[var(--text-muted)]">
            Chưa có bình luận nào được tải. Nhấn{' '}
            <span className="font-medium text-[var(--accent-text)]">
              &quot;Tải 5 comment &amp; phân tích AI&quot;
            </span>{' '}
            để lấy bình luận mới nhất và tóm tắt ý kiến cộng đồng.
          </p>
        </div>
      ) : null}

      {loading && topComments.length === 0 ? (
        <div className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-6">
          <Loader2
            className="h-4 w-4 animate-spin text-[var(--accent-text)]"
            aria-hidden="true"
          />
          <span className="type-small text-[var(--text-muted)]">
            Đang tải bình luận và phân tích…
          </span>
        </div>
      ) : null}
    </section>
  );
}

export default NewsCommentsPanel;