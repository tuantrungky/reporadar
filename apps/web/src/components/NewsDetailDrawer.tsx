import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Compass,
  ExternalLink,
  EyeOff,
  Loader2,
  Play,
  RefreshCw,
  Square,
} from 'lucide-react';
import type {
  NewsClusterItem,
  NewsClusterStatus,
  NewsDeepAnalysis,
  NewsTrustLevel,
} from '../types';
import { BackToTopButton } from './BackToTopButton';

interface NewsDetailDrawerProps {
  cluster: NewsClusterItem | null;
  busy?: boolean;
  deepDiving?: boolean;
  deepDiveError?: string | null;
  resummarizing?: boolean;
  onClose: () => void;
  onModerate: (id: string, nextStatus: NewsClusterStatus) => void;
  onDeepDive: (id: string) => void;
  onStopDeepDive?: () => void;
  onResummarize?: (id: string) => void;
  onStopResummarize?: () => void;
}

function formatUpdatedAtVi(iso: string): string {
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

function trustBadge(trust: NewsTrustLevel): { label: string; cls: string } {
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

function actionPriorityBadge(priority: NewsDeepAnalysis['hanh_dong_de_xuat'][number]['muc_uu_tien']): {
  label: string;
  cls: string;
} {
  if (priority === 'thu_ngay') {
    return {
      label: 'Thử ngay',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (priority === 'theo_doi') {
    return {
      label: 'Theo dõi',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  return {
    label: 'Bỏ qua',
    cls: 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)]',
  };
}

function NewsDeepAnalysisSection({ da }: { da: NewsDeepAnalysis }) {
  const deepParagraphs = da.tom_tat_sau
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const swotCards: Array<{
    title: string;
    items: string[];
    cls: string;
    titleCls: string;
  }> = [
    {
      title: 'Điểm mạnh (S)',
      items: da.swot.strengths,
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)]',
      titleCls: 'text-[var(--sem-positive)]',
    },
    {
      title: 'Điểm yếu / Rào cản (W)',
      items: da.swot.weaknesses,
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)]',
      titleCls: 'text-[var(--sem-warning)]',
    },
    {
      title: 'Cơ hội (O)',
      items: da.swot.opportunities,
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)]',
      titleCls: 'text-[var(--accent-text)]',
    },
    {
      title: 'Rủi ro / Thách thức (T)',
      items: da.swot.threats,
      cls: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)]',
      titleCls: 'text-[var(--sem-danger)]',
    },
  ];

  return (
    <section
      aria-label="Phân tích chuyên sâu và SWOT"
      className="space-y-5 border-b border-[var(--border-hairline)] pb-5"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="type-title font-semibold text-[var(--text-primary)]">
            Phân tích chuyên sâu &amp; SWOT
          </h3>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span
              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                da.engine === 'strata'
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
              }`}
            >
              {da.engine === 'strata' ? 'Strata' : 'Dự phòng'}
            </span>
            <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
              Liên quan {da.muc_do_lien_quan}/100
            </span>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {formatUpdatedAtVi(da.analyzed_at)}
            </span>
          </div>
        </div>
        <p className="type-small text-[var(--text-secondary)]">
          {da.ly_do_lien_quan}
        </p>
      </div>

      <div className="type-body min-w-0 max-w-[70ch] space-y-3 text-[var(--text-primary)]">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Phân tích chuyên sâu
        </h4>
        {deepParagraphs.map((paragraph, idx) => (
          <p key={idx} className="break-words text-[var(--text-primary)]">
            {paragraph}
          </p>
        ))}
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Bối cảnh &amp; tác động
        </h4>
        <p className="text-[14px] leading-[1.6] text-[var(--text-secondary)]">
          {da.boi_canh_va_tac_dong}
        </p>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Điểm then chốt
        </h4>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-[1.55] text-[var(--text-primary)]">
          {da.diem_then_chot.map((point, idx) => (
            <li key={idx} className="break-words">
              {point}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Phân tích SWOT theo stack của bạn
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {swotCards.map((card) => (
            <div
              key={card.title}
              className={`space-y-2 rounded-[8px] border p-3.5 ${card.cls}`}
            >
              <div className={`text-[13px] font-semibold ${card.titleCls}`}>
                {card.title}
              </div>
              <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-[1.5] text-[var(--text-primary)]">
                {card.items.map((item, idx) => (
                  <li key={idx} className="break-words">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Hành động đề xuất
        </h4>
        <ul className="space-y-2 text-[13px]">
          {da.hanh_dong_de_xuat.map((action, idx) => {
            const pBadge = actionPriorityBadge(action.muc_uu_tien);
            return (
              <li key={idx} className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${pBadge.cls}`}
                  >
                    {pBadge.label}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">{action.buoc}</span>
                </div>
                <p className="text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                  {action.ly_do}
                </p>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Câu hỏi cần kiểm chứng thêm
        </h4>
        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
          {da.cau_hoi_mo.map((question, idx) => (
            <li key={idx} className="break-words">
              {question}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--text-primary)]">
            Độ tin cậy &amp; nguồn đã đọc
          </span>
          <span className="num-tabular text-[var(--text-muted)]">
            Đã đọc {da.fetched_sources.length} trang nguồn
          </span>
        </div>
        <p className="leading-[1.55] text-[var(--text-secondary)]">{da.do_tin_cay_nguon}</p>
        {da.fetched_sources.length > 0 && (
          <ul className="space-y-1 pt-1">
            {da.fetched_sources.map((src) => (
              <li key={src.url} className="flex flex-wrap items-center justify-between gap-2">
                {isSafeHttpsUrl(src.url) ? (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 items-center gap-1 text-[var(--accent-text)] hover:underline"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} className="shrink-0" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ) : (
                  <span className="truncate text-[var(--text-secondary)]">
                    {src.title || src.url}
                  </span>
                )}
                <span className="num-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                  {src.chars} ký tự
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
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
  busy = false,
  deepDiving = false,
  deepDiveError = null,
  resummarizing = false,
  onClose,
  onModerate,
  onDeepDive,
  onStopDeepDive,
  onResummarize,
  onStopResummarize,
}: NewsDetailDrawerProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  // Body scroll-lock preserving exact scroll position on mobile/desktop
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

  // PWA-safe Back-button trap
  useEffect(() => {
    if (!cluster) return;
    window.history.pushState({ radarNewsDrawer: cluster.id }, '');

    const onPopState = () => {
      onCloseRef.current();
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
  }, [cluster]);

  if (!cluster) return null;

  const requestClose = () => {
    const state = window.history.state as { radarNewsDrawer?: string } | null;
    if (state?.radarNewsDrawer) {
      window.history.back();
    } else {
      onCloseRef.current();
    }
  };

  const isVn = cluster.region === 'vn';
  const badge = trustBadge(cluster.trust_level);
  const hasVideo =
    cluster.primary_media_type === 'video' &&
    isSafeYoutubeNocookieEmbed(cluster.video_embed_url);
  const detailText = isVn ? (cluster.detail_vi ?? '').trim() : (cluster.detail_vi ?? '').trim() || cluster.summary_vi;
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

          <div className="flex flex-wrap items-center gap-1.5">
            {onResummarize && (
              resummarizing && onStopResummarize ? (
                <button
                  type="button"
                  onClick={onStopResummarize}
                  className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
                >
                  <Square size={12} strokeWidth={1.75} />
                  <span>Dừng tóm tắt</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy || deepDiving || resummarizing}
                  onClick={() => onResummarize(cluster.id)}
                  className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
                >
                  {resummarizing ? (
                    <Loader2 size={14} strokeWidth={1.5} className="animate-spin text-[var(--accent-text)]" />
                  ) : (
                    <RefreshCw size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                  )}
                  <span>{resummarizing ? 'Đang tóm tắt…' : 'Tóm tắt lại AI'}</span>
                </button>
              )
            )}

            {!isVn && (deepDiving && onStopDeepDive ? (
              <button
                type="button"
                onClick={onStopDeepDive}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng phân tích</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || deepDiving || resummarizing}
                onClick={() => onDeepDive(cluster.id)}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
              >
                {deepDiving ? (
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                ) : cluster.deep_analysis ? (
                  <RefreshCw size={14} strokeWidth={1.5} />
                ) : (
                  <Compass size={14} strokeWidth={1.5} />
                )}
                <span>{cluster.deep_analysis ? 'Phân tích sâu lại' : 'Tìm hiểu sâu'}</span>
              </button>
            ))}

            {cluster.status !== 'published' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onModerate(cluster.id, 'published')}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
              >
                <Check size={14} strokeWidth={1.5} />
                <span>Duyệt &amp; đăng</span>
              </button>
            )}
            {cluster.status !== 'pending' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onModerate(cluster.id, 'pending')}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                <Clock size={14} strokeWidth={1.5} />
                <span>Chờ duyệt</span>
              </button>
            )}
            {cluster.status !== 'hidden' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onModerate(cluster.id, 'hidden')}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--sem-danger-border)] hover:text-[var(--sem-danger)] disabled:opacity-50"
              >
                <EyeOff size={14} strokeWidth={1.5} />
                <span>Ẩn nhanh</span>
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Body */}
        <div
          ref={scrollContainerRef}
          className="drawer-scroll min-w-0 max-w-full flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6"
        >
          <section className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
              {!isVn && (
                <>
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
                  <span className="num-tabular">Điểm {cluster.importance_score}/100</span>
                </>
              )}
              {isVn && cluster.source_links[0]?.source_name && (
                <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  {cluster.source_links[0].source_name}
                </span>
              )}
              {isVn && cluster.source_links[0]?.author && (
                <span className="text-[var(--text-secondary)]">{cluster.source_links[0].author}</span>
              )}
              <span className="num-tabular">Cập nhật lúc {formatUpdatedAtVi(cluster.updated_at)}</span>
            </div>

            <h2 className="type-lead break-words font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {cluster.headline_vi}
            </h2>

            {isVn && cluster.summary_vi && (
              <aside
                aria-label="Tóm tắt nhanh AI"
                className="space-y-1.5 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[var(--accent-text)]">Tóm tắt nhanh</span>
                  <span className="text-[var(--text-muted)]">AI tóm tắt dưới 100 chữ</span>
                </div>
                <p className="type-body break-words text-[var(--text-primary)]">
                  {cluster.summary_vi}
                </p>
              </aside>
            )}

            {!isVn && cluster.takeaway_vi && (
              <div className="type-small rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[var(--text-primary)]">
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
            aria-label={isVn ? 'Nội dung gốc từ RSS/Web' : 'Nội dung tóm tắt chi tiết'}
            className="type-body min-w-0 max-w-[70ch] space-y-4 border-b border-[var(--border-hairline)] pb-5 text-[var(--text-primary)]"
          >
            {isVn && (
              <h3 className="type-small font-semibold text-[var(--text-secondary)]">
                Nội dung từ nguồn RSS/Web
              </h3>
            )}
            {paragraphs.length > 0 ? (
              paragraphs.map((paragraph, idx) => (
                <p key={idx} className="break-words text-[var(--text-primary)]">
                  {paragraph}
                </p>
              ))
            ) : (
              <p className="type-small text-[var(--text-muted)]">
                Bản tin RSS gốc không kèm nội dung dài. Mở liên kết nguồn bên dưới để đọc đầy đủ.
              </p>
            )}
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
                      <span className="break-words">
                        {link.source_name ? `[${link.source_name}] ` : ''}
                        {link.title || link.url}
                        {link.author ? ` · ${link.author}` : ''}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {deepDiving && (
            <section
              aria-live="polite"
              className="flex items-center gap-2.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-3 text-[13px] text-[var(--text-primary)]"
            >
              <Loader2 size={16} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span>Đang đọc nguồn &amp; phân tích SWOT qua Strata…</span>
            </section>
          )}

          {deepDiveError && (
            <section
              role="alert"
              className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--sem-danger)]"
            >
              {deepDiveError}
            </section>
          )}

          {!isVn && cluster.deep_analysis && <NewsDeepAnalysisSection da={cluster.deep_analysis} />}

          <footer className="flex flex-wrap items-center justify-between gap-2 pb-4 text-[12px] text-[var(--text-muted)]">
            <span>
              {isVn
                ? 'Nội dung gốc từ RSS/Web; khung đầu trang do AI tóm tắt ngắn dưới 100 chữ.'
                : 'Bài do AI tổng hợp từ các nguồn công khai đã trích dẫn.'}
            </span>
            <span className="num-tabular">Trạng thái: {cluster.status}</span>
          </footer>
        </div>
        <BackToTopButton containerRef={scrollContainerRef} label="Lên đầu bài" />
      </div>
    </div>
  );
}
