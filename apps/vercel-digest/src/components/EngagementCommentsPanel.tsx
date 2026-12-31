import { useEffect, useState } from 'react';
import { Bookmark, Eye, Heart, Loader2, MessageSquare, Send, Share2 } from 'lucide-react';
import { SocialShareBar, type ShareChannel } from './SocialShareBar';

export interface PublicEngagementCounts {
  views: number;
  likes: number;
  shares: number;
  saves: number;
  comments_count: number;
}

export interface PublicReaderComment {
  id: string;
  item_id: string;
  item_type: 'news' | 'repo';
  author: string;
  message: string;
  created_at: string;
}

interface EngagementCommentsPanelProps {
  itemId: string;
  itemType: 'news' | 'repo';
  itemTitle: string;
  category?: string;
  shareUrl: string;
  shareSummary?: string;
  isSaved?: boolean;
  onToggleSave?: () => void;
}

const VIEWED_SESSION_KEY = 'tradar:viewed:v1';
const LIKED_LOCAL_KEY = 'tradar:liked:v1';

function readStringSet(storage: Storage | null, key: string): Set<string> {
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeStringSet(storage: Storage | null, key: string, set: Set<string>): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(Array.from(set).slice(-500)));
  } catch {
    // ignore storage quota errors
  }
}

function formatCommentTimeVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function postEngagementEvent(payload: {
  item_id: string;
  item_type: 'news' | 'repo';
  action: 'view' | 'like' | 'unlike' | 'share' | 'save';
  title?: string;
  category?: string;
  channel?: string;
}): Promise<{ ok: boolean; counts?: PublicEngagementCounts } | null> {
  return fetch('/api/shoutout?kind=engage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}

export function EngagementCommentsPanel({
  itemId,
  itemType,
  itemTitle,
  category,
  shareUrl,
  shareSummary,
  isSaved = false,
  onToggleSave,
}: EngagementCommentsPanelProps) {
  const storageKey = `${itemType}:${itemId}`;
  const [counts, setCounts] = useState<PublicEngagementCounts>({
    views: 0,
    likes: 0,
    shares: 0,
    saves: 0,
    comments_count: 0,
  });
  const [comments, setComments] = useState<PublicReaderComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [liked, setLiked] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? readStringSet(window.localStorage, LIKED_LOCAL_KEY).has(storageKey)
      : false,
  );
  const [author, setAuthor] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setLiked(
      typeof window !== 'undefined'
        ? readStringSet(window.localStorage, LIKED_LOCAL_KEY).has(storageKey)
        : false,
    );
    setFeedback(null);
    let alive = true;
    const controller = new AbortController();

    setLoading(true);
    fetch(
      `/api/shoutout?kind=engage&id=${encodeURIComponent(itemId)}&item_type=${encodeURIComponent(itemType)}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data?.ok) return;
        if (data.counts) setCounts(data.counts as PublicEngagementCounts);
        if (Array.isArray(data.comments)) setComments(data.comments as PublicReaderComment[]);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });

    // Deduplicated session view ping
    if (typeof window !== 'undefined') {
      const viewed = readStringSet(window.sessionStorage, VIEWED_SESSION_KEY);
      if (!viewed.has(storageKey)) {
        viewed.add(storageKey);
        writeStringSet(window.sessionStorage, VIEWED_SESSION_KEY, viewed);
        void postEngagementEvent({
          item_id: itemId,
          item_type: itemType,
          action: 'view',
          title: itemTitle,
          category,
        }).then((res) => {
          if (alive && res?.counts) setCounts((prev) => ({ ...prev, ...res.counts }));
        });
      }
    }

    return () => {
      alive = false;
      controller.abort();
    };
  }, [itemId, itemType, itemTitle, category, storageKey]);

  const handleToggleLike = () => {
    const nextLiked = !liked;
    setLiked(nextLiked);
    setCounts((prev) => ({
      ...prev,
      likes: Math.max(0, prev.likes + (nextLiked ? 1 : -1)),
    }));
    if (typeof window !== 'undefined') {
      const set = readStringSet(window.localStorage, LIKED_LOCAL_KEY);
      if (nextLiked) set.add(storageKey);
      else set.delete(storageKey);
      writeStringSet(window.localStorage, LIKED_LOCAL_KEY, set);
    }
    void postEngagementEvent({
      item_id: itemId,
      item_type: itemType,
      action: nextLiked ? 'like' : 'unlike',
      title: itemTitle,
      category,
    }).then((res) => {
      if (res?.counts) setCounts((prev) => ({ ...prev, likes: res.counts!.likes }));
    });
  };

  const handleShared = (channel: ShareChannel) => {
    setCounts((prev) => ({ ...prev, shares: prev.shares + 1 }));
    void postEngagementEvent({
      item_id: itemId,
      item_type: itemType,
      action: 'share',
      title: itemTitle,
      category,
      channel,
    }).then((res) => {
      if (res?.counts) setCounts((prev) => ({ ...prev, shares: res.counts!.shares }));
    });
  };

  const handleSaveClick = () => {
    if (!onToggleSave) return;
    const willSave = !isSaved;
    onToggleSave();
    if (willSave) {
      setCounts((prev) => ({ ...prev, saves: prev.saves + 1 }));
      void postEngagementEvent({
        item_id: itemId,
        item_type: itemType,
        action: 'save',
        title: itemTitle,
        category,
      });
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 2 || submitting) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/shoutout?kind=comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_id: itemId,
          item_type: itemType,
          item_title: itemTitle,
          author: author.trim() || undefined,
          message: trimmed,
          website,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        duplicate?: boolean;
        comment?: PublicReaderComment;
      } | null;

      if (!res.ok || !data?.ok) {
        setFeedback({
          kind: 'error',
          text: data?.error || 'Không gửi được bình luận. Vui lòng thử lại sau.',
        });
        return;
      }

      if (data.duplicate) {
        setFeedback({ kind: 'ok', text: 'Bình luận này đã được ghi nhận trước đó.' });
        setMessage('');
        return;
      }

      if (data.comment) {
        setComments((prev) => [data.comment!, ...prev]);
        setCounts((prev) => ({ ...prev, comments_count: prev.comments_count + 1 }));
      }
      setMessage('');
      setFeedback({ kind: 'ok', text: 'Đã đăng bình luận của bạn. Cảm ơn bạn đã góp góc nhìn!' });
    } catch {
      setFeedback({ kind: 'error', text: 'Lỗi mạng khi gửi bình luận. Vui lòng thử lại.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Tương tác và bình luận độc giả"
      className="space-y-4 border-t border-[var(--border-hairline)] pt-5"
    >
      {/* Engagement Stats & Primary Actions */}
      <div className="space-y-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
            <span className="num-tabular inline-flex items-center gap-1.5" title="Lượt xem">
              <Eye size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
              <span>{counts.views.toLocaleString('vi-VN')} xem</span>
            </span>
            <span className="num-tabular inline-flex items-center gap-1.5" title="Lượt chia sẻ">
              <Share2 size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
              <span>{counts.shares.toLocaleString('vi-VN')} chia sẻ</span>
            </span>
            <span className="num-tabular inline-flex items-center gap-1.5" title="Bình luận">
              <MessageSquare size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
              <span>{comments.length.toLocaleString('vi-VN')} bình luận</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleLike}
              aria-pressed={liked}
              className={`radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[8px] border px-3 text-[13px] font-medium sm:min-h-[36px] sm:text-[12px] ${
                liked
                  ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Heart
                size={15}
                strokeWidth={1.5}
                className={liked ? 'fill-current' : 'text-[var(--text-secondary)]'}
              />
              <span className="num-tabular">
                {liked ? 'Đã thích' : 'Thích'} ({counts.likes})
              </span>
            </button>

            {onToggleSave && (
              <button
                type="button"
                onClick={handleSaveClick}
                aria-pressed={isSaved}
                className={`radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[8px] border px-3 text-[13px] font-medium sm:min-h-[36px] sm:text-[12px] ${
                  isSaved
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Bookmark
                  size={15}
                  strokeWidth={1.5}
                  className={isSaved ? 'fill-current' : 'text-[var(--text-secondary)]'}
                />
                <span>{isSaved ? 'Đã lưu' : 'Lưu'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-3">
          <div className="mb-2 text-[12px] font-medium text-[var(--text-secondary)]">
            Chia sẻ bài viết
          </div>
          <SocialShareBar
            url={shareUrl}
            title={itemTitle}
            summary={shareSummary}
            onShared={handleShared}
          />
        </div>
      </div>

      {/* Reader Comments Section */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
            Bình luận độc giả ({comments.length})
          </h3>
          <span className="text-[11px] text-[var(--text-muted)]">
            Không cần đăng nhập · Chống spam tự động
          </span>
        </div>

        <form
          onSubmit={(e) => void handleSubmitComment(e)}
          className="space-y-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5"
        >
          <input
            type="text"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            maxLength={40}
            placeholder="Tên hiển thị (để trống = Ẩn danh)"
            aria-label="Tên hiển thị"
            className="min-h-[44px] w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none sm:min-h-[38px] sm:text-[14px]"
          />

          {/* Honeypot anti-spam field */}
          <input
            type="text"
            name="website"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="hidden"
          />

          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Chia sẻ góc nhìn, câu hỏi hoặc trải nghiệm thực tế của bạn (tối đa 500 ký tự)..."
            aria-label="Nội dung bình luận"
            className="w-full resize-y rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-[16px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none sm:text-[14px]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {message.length}/500 ký tự
            </span>

            <button
              type="submit"
              disabled={submitting || message.trim().length < 2}
              className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 text-[13px] font-semibold text-[var(--accent-text)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]"
            >
              {submitting ? (
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <Send size={14} strokeWidth={1.5} />
              )}
              <span>{submitting ? 'Đang gửi...' : 'Gửi bình luận'}</span>
            </button>
          </div>

          {feedback && (
            <p
              role="status"
              className={`rounded-[6px] border px-3 py-2 text-[12px] ${
                feedback.kind === 'ok'
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              }`}
            >
              {feedback.text}
            </p>
          )}
        </form>

        {loading && comments.length === 0 ? (
          <p className="text-[12px] text-[var(--text-muted)]">Đang tải bình luận...</p>
        ) : comments.length === 0 ? (
          <p className="rounded-[8px] border border-dashed border-[var(--border-hairline)] px-3.5 py-4 text-center text-[13px] text-[var(--text-muted)]">
            Chưa có bình luận nào. Hãy chia sẻ góc nhìn đầu tiên của bạn!
          </p>
        ) : (
          <ul className="space-y-2.5">
            {comments.map((cmt) => (
              <li
                key={cmt.id}
                className="space-y-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-[var(--text-primary)]">{cmt.author}</span>
                  <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                    {formatCommentTimeVi(cmt.created_at)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.55] text-[var(--text-secondary)]">
                  {cmt.message}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
