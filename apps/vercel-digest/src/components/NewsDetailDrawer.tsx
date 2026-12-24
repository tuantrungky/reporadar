import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Flag,
  Play,
  Share2,
} from 'lucide-react';
import { trackSafe } from '../analytics';
import type { PublicNewsCluster } from '../types';

interface NewsDetailDrawerProps {
  cluster: PublicNewsCluster | null;
  editionDate?: string;
  isArchiveEdition?: boolean;
  isDeepLink?: boolean;
  onClose: () => void;
}

function formatUpdatedTimeVi(iso: string): string {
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

function isSafeHttpsUrl(url: string | null): url is string {
  return typeof url === 'string' && url.startsWith('https://');
}

function isSafeYoutubeNocookieEmbed(url: string | null): url is string {
  return (
    typeof url === 'string' &&
    /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url)
  );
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

function ShareNewsLinkButton({
  id,
  editionDate,
  isArchiveEdition,
}: {
  id: string;
  editionDate?: string;
  isArchiveEdition: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const base = `${window.location.origin}/tin/${encodeURIComponent(id)}`;
    const shareUrl =
      isArchiveEdition && editionDate ? `${base}?date=${encodeURIComponent(editionDate)}` : base;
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
      aria-label="Sao chép liên kết chia sẻ"
      title={copied ? 'Đã sao chép liên kết' : 'Chia sẻ bài viết'}
      className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    >
      {copied ? (
        <Check size={14} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Share2 size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
      )}
      <span className="hidden sm:inline">{copied ? 'Đã chép' : 'Chia sẻ'}</span>
    </button>
  );
}

function DrawerYoutubeFacade({
  embedUrl,
  thumbUrl,
  title,
}: {
  embedUrl: string;
  thumbUrl: string | null;
  title: string;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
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
      onClick={() => setPlaying(true)}
      aria-label={`Phát video: ${title}`}
      className="group relative block aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left"
    >
      {isSafeHttpsUrl(thumbUrl) ? (
        <img
          src={thumbUrl}
          alt={title}
          loading="eager"
          fetchPriority="high"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[13px] text-[var(--text-muted)]">
          Video YouTube
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-[var(--bg-overlay)] opacity-90 group-hover:opacity-100">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]">
          <Play size={20} strokeWidth={1.5} />
        </span>
      </span>
    </button>
  );
}

export function NewsDetailDrawer({
  cluster,
  editionDate,
  isArchiveEdition = false,
  isDeepLink = false,
  onClose,
}: NewsDetailDrawerProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Body scroll-lock preserving exact scroll position on iOS/Android
  useEffect(() => {
    if (!cluster) return;
    const savedScrollY = window.scrollY;
    const prevStyle = {
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      overflowY: document.body.style.overflowY,
    };

    document.body.style.position = 'fixed';
    document.body.style.top = `-${savedScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.overflowY = 'hidden';

    return () => {
      document.body.style.position = prevStyle.position;
      document.body.style.top = prevStyle.top;
      document.body.style.left = prevStyle.left;
      document.body.style.right = prevStyle.right;
      document.body.style.overflowY = prevStyle.overflowY;
      window.scrollTo(0, savedScrollY);
    };
  }, [cluster]);

  // PWA-safe Back-button trap: only push & pop if opened interactively
  useEffect(() => {
    if (!cluster) return;
    let pushed = false;
    if (!isDeepLink) {
      window.history.pushState({ radarNewsDrawer: cluster.id }, '');
      pushed = true;
    }

    const onPopState = () => {
      if (pushed) {
        onCloseRef.current();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const state = window.history.state as { radarNewsDrawer?: string } | null;
        if (state?.radarNewsDrawer) {
          window.history.back();
        } else {
          onCloseRef.current();
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cluster, isDeepLink]);

  if (!cluster) return null;

  const requestClose = () => {
    const state = window.history.state as { radarNewsDrawer?: string } | null;
    if (state?.radarNewsDrawer) {
      window.history.back();
    } else {
      onCloseRef.current();
    }
  };

  const badge = trustBadge(cluster.trust_level);
  const hasVideo =
    cluster.primary_media_type === 'video' &&
    isSafeYoutubeNocookieEmbed(cluster.video_embed_url);
  const detailText = (cluster.detail_vi ?? '').trim() || cluster.summary_vi;
  const paragraphs = detailText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end overflow-hidden bg-[var(--bg-overlay)]"
      role="dialog"
      aria-modal="true"
      aria-label={cluster.headline_vi}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="flex h-[100dvh] w-full min-w-0 max-w-3xl flex-col overflow-x-hidden border-l border-[var(--border-strong)] bg-[var(--bg-surface)]">
        {/* Single Top Fixed Header with ONE close button */}
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={requestClose}
            aria-label="Quay lại danh sách tin"
            className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Quay lại</span>
          </button>

          <div className="flex items-center gap-2">
            <ShareNewsLinkButton
              id={cluster.id}
              editionDate={editionDate}
              isArchiveEdition={isArchiveEdition}
            />
            <a
              href={buildNewsReportIssueUrl(cluster, editionDate)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Báo sai thông tin"
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Flag size={14} strokeWidth={1.5} />
              <span className="hidden sm:inline">Báo sai</span>
            </a>
          </div>
        </header>

        {/* Scrollable Editorial Body */}
        <div className="drawer-scroll min-w-0 max-w-full flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6">
          <section className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
              <span
                className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
              >
                {badge.label}
              </span>
              <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                {cluster.category}
              </span>
              {cluster.vn_gap_estimate !== null && (
                <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                  Chưa nóng ở VN (ước lượng {cluster.vn_gap_estimate})
                </span>
              )}
              <span className="num-tabular">
                Cập nhật lúc {formatUpdatedTimeVi(cluster.updated_at)}
              </span>
            </div>

            <h2 className="break-words text-[20px] sm:text-[22px] font-semibold leading-snug tracking-[-0.015em] text-[var(--text-primary)]">
              {cluster.headline_vi}
            </h2>

            {cluster.takeaway_vi && (
              <div className="rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[13px] leading-[1.55] text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent-text)]">Điểm cần biết: </span>
                <span>{cluster.takeaway_vi}</span>
              </div>
            )}
          </section>

          {hasVideo && cluster.video_embed_url && (
            <section aria-label="Video liên quan">
              <DrawerYoutubeFacade
                embedUrl={cluster.video_embed_url}
                thumbUrl={cluster.hero_image_url}
                title={cluster.headline_vi}
              />
            </section>
          )}

          {!hasVideo && isSafeHttpsUrl(cluster.hero_image_url) && (
            <section aria-label="Ảnh minh họa bài viết">
              <img
                src={cluster.hero_image_url}
                alt={cluster.headline_vi}
                loading="eager"
                fetchPriority="high"
                className="max-h-72 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] object-contain"
              />
            </section>
          )}

          <section
            aria-label="Nội dung tóm tắt chi tiết"
            className="min-w-0 max-w-[70ch] space-y-4 border-b border-[var(--border-hairline)] pb-5 leading-[1.65] text-[var(--text-primary)]"
            style={{
              fontSize: 'var(--reader-font-size)',
              fontFamily: 'var(--reader-font-family)',
            }}
          >
            {paragraphs.map((paragraph, idx) => (
              <p key={idx} className="break-words text-[var(--text-primary)]">
                {paragraph}
              </p>
            ))}
          </section>

          {cluster.source_links.length > 0 && (
            <section aria-label="Nguồn tham khảo" className="space-y-2 border-b border-[var(--border-hairline)] pb-5">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Nguồn tham khảo ({cluster.source_links.length})
              </h3>
              <ul className="space-y-1.5 text-[13px]">
                {cluster.source_links.map((link) => (
                  <li key={link.url} className="min-w-0">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1.5 break-words text-[var(--accent-text)] hover:underline"
                    >
                      <ExternalLink size={13} strokeWidth={1.5} className="shrink-0" />
                      <span className="break-words">{link.title || link.url}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <footer className="flex flex-wrap items-center justify-between gap-2 pb-4 text-[12px] text-[var(--text-muted)]">
            <span>Bài do AI tổng hợp từ các nguồn công khai đã trích dẫn.</span>
            <a
              href={buildNewsReportIssueUrl(cluster, editionDate)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
            >
              <Flag size={12} strokeWidth={1.5} />
              <span>Báo sai</span>
            </a>
          </footer>
        </div>
      </div>
    </div>
  );
}
