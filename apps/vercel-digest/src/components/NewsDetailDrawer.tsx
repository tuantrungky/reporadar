import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  ExternalLink,
  Flag,
  Play,
} from 'lucide-react';
import {
  estimateReadingMinutes,
  resolveTrustBadgeMeta,
  trustBadgeToneClass,
} from '../editorial';
import { useDrawerBackTrap } from '../hooks/useDrawerBackTrap';
import { renderSafeInlineMarkdown, renderSafeMarkdown } from '../sanitize';
import type { NewsDeepAnalysis, PublicNewsCluster } from '../types';
import { BackToTopButton } from './BackToTopButton';
import { EngagementCommentsPanel, postEngagementEvent } from './EngagementCommentsPanel';
import { SafeMediaImage } from './SafeMediaImage';
import { SocialShareBar } from './SocialShareBar';

interface NewsDetailDrawerProps {
  cluster: PublicNewsCluster | null;
  editionDate?: string;
  isArchiveEdition?: boolean;
  isDeepLink?: boolean;
  viewParam?: 'news' | 'vn' | 'interests';
  isSaved?: boolean;
  onToggleSave?: (id: string) => void;
  onSelectCluster?: (id: string) => void;
  onFilterByTag?: (tag: string) => void;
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
              {formatUpdatedTimeVi(da.analyzed_at)}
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
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Bối cảnh &amp; tác động
        </h4>
        <p className="type-body text-[var(--text-secondary)]">
          {da.boi_canh_va_tac_dong}
        </p>
      </div>

      <div className="space-y-1.5">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Điểm then chốt
        </h4>
        <ul className="type-small list-disc space-y-1.5 pl-5 text-[var(--text-primary)]">
          {da.diem_then_chot.map((point, idx) => (
            <li key={idx} className="break-words">
              {point}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Phân tích SWOT theo stack của bạn
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {swotCards.map((card) => (
            <div
              key={card.title}
              className={`space-y-2 rounded-[8px] border p-3.5 ${card.cls}`}
            >
              <div className={`type-small font-semibold ${card.titleCls}`}>
                {card.title}
              </div>
              <ul className="type-small list-disc space-y-1.5 pl-4 text-[var(--text-primary)]">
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
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Hành động đề xuất
        </h4>
        <ul className="type-small space-y-2">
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
                <p className="type-meta text-[var(--text-secondary)]">
                  {action.ly_do}
                </p>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-1.5">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Câu hỏi cần kiểm chứng thêm
        </h4>
        <ul className="type-small list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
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

function splitMarkdownChunks(markdown: string): string[] {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const chunks: string[] = [];
  let buf: string[] = [];
  let inFence = false;

  const flush = () => {
    const joined = buf.join('\n').trim();
    if (joined) chunks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence && line.trim() === '') {
      flush();
      continue;
    }
    buf.push(line);
  }
  flush();
  return chunks;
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
  viewParam = 'news',
  isSaved = false,
  onToggleSave,
  onSelectCluster,
  onFilterByTag,
  onClose,
}: NewsDetailDrawerProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const extraParams = useMemo(() => ({ view: viewParam }), [viewParam]);
  const { requestClose, panelStyle, swipeHandlers } = useDrawerBackTrap({
    drawerKey: cluster ? `tin:${cluster.id}` : null,
    isDeepLink,
    urlParam: 'tin',
    urlValue: cluster?.id ?? null,
    extraParams,
    onClose,
  });

  if (!cluster) return null;

  const isVn = cluster.region === 'vn';
  const badge = resolveTrustBadgeMeta(cluster.trust_level, cluster.source_links);
  const badgeCls = trustBadgeToneClass(badge.variant);
  const hasVideo =
    cluster.primary_media_type === 'video' &&
    isSafeYoutubeNocookieEmbed(cluster.video_embed_url);
  const detailText = (cluster.detail_vi ?? '').trim();
  const detailChunks = splitMarkdownChunks(detailText);
  const keyPoints = (cluster.key_points ?? []).map((item) => item.trim()).filter(Boolean);
  const opportunities = (cluster.opportunities ?? []).map((item) => item.trim()).filter(Boolean);
  const readingMinutes = estimateReadingMinutes(
    [
      cluster.headline_vi,
      cluster.summary_vi,
      detailText,
      cluster.takeaway_vi,
      ...keyPoints,
      ...opportunities,
    ].join(' '),
  );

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
      <div
        style={panelStyle}
        {...swipeHandlers}
        className="flex h-[100dvh] w-full min-w-0 max-w-3xl flex-col overflow-x-hidden border-l border-[var(--border-strong)] bg-[var(--bg-surface)] will-change-transform"
      >
        {/* Single Top Fixed Header with ONE close button */}
        <header className="safe-top flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1.5 sm:px-5 sm:py-2.5">
          <button
            type="button"
            onClick={requestClose}
            aria-label="Quay lại danh sách tin"
            className="radar-transition-surface inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:min-h-[36px] sm:px-2.5"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Quay lại</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {onToggleSave && (
              <button
                type="button"
                onClick={() => {
                  const willSave = !isSaved;
                  onToggleSave(cluster.id);
                  if (willSave) {
                    void postEngagementEvent({
                      item_id: cluster.id,
                      item_type: 'news',
                      action: 'save',
                      title: cluster.headline_vi,
                      category: cluster.category,
                    });
                  }
                }}
                aria-pressed={isSaved}
                aria-label={isSaved ? 'Bỏ khỏi mục Quan tâm' : 'Lưu vào mục Quan tâm'}
                title={isSaved ? 'Đã lưu vào Quan tâm' : 'Lưu vào Quan tâm'}
                className={`radar-transition-surface inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-[6px] border text-[12px] font-medium sm:h-9 sm:w-auto sm:px-2.5 ${
                  isSaved
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Bookmark
                  size={15}
                  strokeWidth={1.5}
                  className={isSaved ? 'fill-current text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'}
                />
                <span className="hidden sm:inline">{isSaved ? 'Đã lưu' : 'Quan tâm'}</span>
              </button>
            )}
            <SocialShareBar
              compact
              url={(() => {
                const origin = typeof window !== 'undefined' ? window.location.origin : '';
                const base = `${origin}/tin/${encodeURIComponent(cluster.id)}`;
                return isArchiveEdition && editionDate
                  ? `${base}?date=${encodeURIComponent(editionDate)}`
                  : base;
              })()}
              title={cluster.headline_vi}
              summary={cluster.summary_vi}
              onShared={(channel) => {
                void postEngagementEvent({
                  item_id: cluster.id,
                  item_type: 'news',
                  action: 'share',
                  title: cluster.headline_vi,
                  category: cluster.category,
                  channel,
                });
              }}
            />
            <a
              href={buildNewsReportIssueUrl(cluster, editionDate)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Báo sai thông tin"
              className="radar-transition-surface inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:h-9 sm:w-auto sm:px-2.5"
            >
              <Flag size={15} strokeWidth={1.5} />
              <span className="hidden sm:inline">Báo sai</span>
            </a>
          </div>
        </header>

        {/* Scrollable Editorial Body */}
        <div
          ref={scrollContainerRef}
          className="drawer-scroll safe-bottom min-w-0 max-w-full flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6"
        >
          <section className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
              {!isVn && (
                <>
                  <span
                    className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badgeCls}`}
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
              <span className="num-tabular">
                Cập nhật lúc {formatUpdatedTimeVi(cluster.updated_at)}
              </span>
              <span className="num-tabular">~{readingMinutes} phút đọc</span>
            </div>

            <h2 className="type-lead break-words font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {cluster.headline_vi}
            </h2>

            {!isVn && cluster.summary_vi && (
              <p className="type-body leading-[1.6] text-[var(--text-secondary)]">
                {cluster.summary_vi}
              </p>
            )}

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
              <SafeMediaImage
                src={cluster.hero_image_url}
                alt={cluster.headline_vi}
                sourceLabel={cluster.source_links[0]?.source_name}
                loading="eager"
                fetchPriority="high"
                containerClassName="aspect-[16/9] max-h-72 w-full rounded-[8px] border border-[var(--border-hairline)]"
                className="h-full w-full object-contain bg-[var(--bg-card)]"
              />
            </section>
          )}

          {cluster.tags && cluster.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {cluster.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onFilterByTag?.(tag)}
                  className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}

          {cluster.media_videos && cluster.media_videos.length > (hasVideo ? 1 : 0) && (
            <section aria-label="Video đính kèm" className="space-y-1.5">
              <h3 className="type-small font-semibold text-[var(--text-secondary)]">
                Video đính kèm ({cluster.media_videos.length})
              </h3>
              <ul className="space-y-1 text-[13px]">
                {cluster.media_videos.map((vid) => (
                  <li key={vid.url}>
                    <a
                      href={vid.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[var(--accent-text)] hover:underline"
                    >
                      <ExternalLink size={13} strokeWidth={1.5} className="shrink-0" />
                      <span>
                        {vid.platform ? `[${vid.platform}] ` : ''}
                        {vid.title || vid.url}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {keyPoints.length > 0 && (
            <section
              aria-label="Điểm chính"
              className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5"
            >
              <h3 className="type-small font-semibold text-[var(--text-primary)]">Điểm chính</h3>
              <ul className="radar-inline-prose type-small list-disc space-y-1.5 pl-5 text-[var(--text-secondary)]">
                {keyPoints.map((point, idx) => (
                  <li
                    key={idx}
                    className="break-words"
                    dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(point) }}
                  />
                ))}
              </ul>
            </section>
          )}

          {!isVn && opportunities.length > 0 && (
            <section
              aria-label="Cơ hội ứng dụng"
              className="space-y-2 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3.5"
            >
              <h3 className="type-small font-semibold text-[var(--accent-text)]">Cơ hội ứng dụng</h3>
              <ul className="radar-inline-prose type-small list-disc space-y-1.5 pl-5 text-[var(--text-primary)]">
                {opportunities.map((item, idx) => (
                  <li
                    key={idx}
                    className="break-words"
                    dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(item) }}
                  />
                ))}
              </ul>
            </section>
          )}

          {(() => {
            const gallery = (cluster.media_images ?? [])
              .filter((u) => isSafeHttpsUrl(u) && u !== cluster.hero_image_url)
              .slice(0, 8);
            if (detailChunks.length === 0 && !isVn && gallery.length === 0) return null;
            const inlinePositions = new Map<number, { url: string; index: number }>();
            let usedInline = 0;
            if (detailChunks.length > 0 && gallery.length > 0) {
              const step =
                detailChunks.length >= 4
                  ? Math.max(2, Math.floor(detailChunks.length / gallery.length))
                  : 1;
              for (
                let blockIdx = step - 1;
                blockIdx < detailChunks.length && usedInline < gallery.length;
                blockIdx += step
              ) {
                inlinePositions.set(blockIdx, { url: gallery[usedInline]!, index: usedInline });
                usedInline += 1;
              }
            }
            const leftover = gallery.slice(usedInline);

            return (
              <section
                aria-label={isVn ? 'Nội dung gốc từ RSS/Web' : 'Nội dung tóm tắt chi tiết'}
                className="type-body min-w-0 max-w-[70ch] space-y-4 border-b border-[var(--border-hairline)] pb-5 text-[var(--text-primary)]"
              >
                {isVn && (
                  <h3 className="type-small font-semibold text-[var(--text-secondary)]">
                    Nội dung từ nguồn RSS/Web
                  </h3>
                )}
                {detailChunks.length > 0 ? (
                  detailChunks.map((chunk, idx) => {
                    const inlineImg = inlinePositions.get(idx);
                    return (
                      <div key={idx} className="space-y-4">
                        <div
                          className="radar-prose"
                          dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(chunk) }}
                        />
                        {inlineImg && (
                          <figure className="my-2 space-y-1.5">
                            <a
                              href={inlineImg.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--accent-border)]"
                            >
                              <SafeMediaImage
                                src={inlineImg.url}
                                alt={`${cluster.headline_vi} - Hình ${inlineImg.index + 1}`}
                                loading="lazy"
                                hideOnError
                                containerClassName="max-h-96 w-full"
                                className="max-h-96 w-full object-contain"
                              />
                            </a>
                            <figcaption className="text-center text-[11px] text-[var(--text-muted)]">
                              Hình {inlineImg.index + 1}/{gallery.length}
                            </figcaption>
                          </figure>
                        )}
                      </div>
                    );
                  })
                ) : isVn ? (
                  <p className="type-small text-[var(--text-muted)]">
                    Bản tin RSS gốc không kèm nội dung dài. Mở liên kết nguồn bên dưới để đọc đầy đủ.
                  </p>
                ) : null}

                {leftover.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h4 className="type-small font-semibold text-[var(--text-secondary)]">
                      Hình ảnh bổ sung ({leftover.length})
                    </h4>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {leftover.map((url, idx) => (
                        <a
                          key={url}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                        >
                          <SafeMediaImage
                            src={url}
                            alt={`${cluster.headline_vi} - Hình ${usedInline + idx + 1}`}
                            loading="lazy"
                            hideOnError
                            containerClassName="h-32 w-full"
                            className="h-32 w-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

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

          {!isVn && cluster.deep_analysis && <NewsDeepAnalysisSection da={cluster.deep_analysis} />}

          {cluster.related_articles && cluster.related_articles.length > 0 && (
            <section
              aria-label="Tin liên quan"
              className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5"
            >
              <h3 className="type-small font-semibold text-[var(--text-primary)]">
                Tin liên quan ({cluster.related_articles.length})
              </h3>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {cluster.related_articles.map((rel) => (
                  <li key={rel.id} className="py-2 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => onSelectCluster?.(rel.id)}
                      className="w-full text-left"
                    >
                      <div className="text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)]">
                        {rel.headline_vi}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>{rel.category}</span>
                        <span>{rel.region === 'vn' ? 'Việt Nam' : 'Quốc tế'}</span>
                        <span className="num-tabular">{formatUpdatedTimeVi(rel.updated_at)}</span>
                        {(rel.tags ?? []).slice(0, 3).map((t) => (
                          <span key={t}>#{t}</span>
                        ))}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <EngagementCommentsPanel
            itemId={cluster.id}
            itemType="news"
            itemTitle={cluster.headline_vi}
            category={cluster.category}
            shareUrl={(() => {
              const origin = typeof window !== 'undefined' ? window.location.origin : '';
              const base = `${origin}/tin/${encodeURIComponent(cluster.id)}`;
              return isArchiveEdition && editionDate
                ? `${base}?date=${encodeURIComponent(editionDate)}`
                : base;
            })()}
            shareSummary={cluster.summary_vi}
            isSaved={isSaved}
            onToggleSave={onToggleSave ? () => onToggleSave(cluster.id) : undefined}
          />

          <footer className="flex flex-wrap items-center justify-between gap-2 pb-4 text-[12px] text-[var(--text-muted)]">
            <span>
              {isVn
                ? 'Nội dung gốc từ RSS/Web; khung đầu trang do AI tóm tắt ngắn dưới 100 chữ.'
                : 'Bài do AI tổng hợp từ các nguồn công khai đã trích dẫn.'}
            </span>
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
        <BackToTopButton containerRef={scrollContainerRef} label="Lên đầu bài" />
      </div>
    </div>
  );
}
