import { useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Flag,
  Layers,
  Share2,
  Star,
  Terminal,
  TriangleAlert,
} from 'lucide-react';
import { trackSafe } from '../analytics';
import {
  buildReportIssueUrl,
  estimateReadingMinutes,
  noveltyLabelVi,
  translateArtifactType,
  useEditorialV2,
} from '../editorial';
import { useDrawerBackTrap } from '../hooks/useDrawerBackTrap';
import { renderSafeInlineMarkdown, renderSafeMarkdown } from '../sanitize';
import type { PublicDigestRepoCard } from '../types';
import { BackToTopButton } from './BackToTopButton';
import { RepoThumbnail } from './RepoThumbnail';

interface ArticleDrawerProps {
  card: PublicDigestRepoCard | null;
  editionDate?: string;
  isArchiveEdition?: boolean;
  isDeepLink?: boolean;
  isSaved?: boolean;
  onToggleSave?: (fullName: string) => void;
  onClose: () => void;
}

function CopyCmdButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="radar-transition-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:min-h-[32px] sm:px-2.5"
    >
      {copied ? (
        <Check size={13} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Copy size={13} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
      )}
      <span>{copied ? 'Đã chép' : label}</span>
    </button>
  );
}

function ShareLinkButton({
  owner,
  name,
  editionDate,
  isArchiveEdition,
}: {
  owner: string;
  name: string;
  editionDate?: string;
  isArchiveEdition?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const basePath = `${window.location.origin}/r/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
    const shareUrl =
      isArchiveEdition && editionDate
        ? `${basePath}?date=${encodeURIComponent(editionDate)}`
        : basePath;
    trackSafe('share_article', { repo: `${owner}/${name}` });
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
      className="radar-transition-surface inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:h-9 sm:w-auto sm:px-2.5"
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

function riskBorderTone(muc: 'cao' | 'vua' | 'thap'): {
  borderCls: string;
  iconCls: string;
  label: string;
} {
  if (muc === 'cao') {
    return {
      borderCls: 'border-[var(--sem-danger-border)]',
      iconCls: 'text-[var(--sem-danger)]',
      label: 'Cao',
    };
  }
  if (muc === 'vua') {
    return {
      borderCls: 'border-[var(--sem-warning-border)]',
      iconCls: 'text-[var(--sem-warning)]',
      label: 'Vừa',
    };
  }
  return {
    borderCls: 'border-[var(--border-strong)]',
    iconCls: 'text-[var(--text-muted)]',
    label: 'Thấp',
  };
}

function renderPrefixedReason(
  text: string,
  fallbackPrefix: 'Nên thử nếu' | 'Bỏ qua nếu',
  ensurePrefix: boolean,
) {
  const match = text.trim().match(/^(Nên thử nếu|Bỏ qua nếu)(?:\s*:\s*|\s+)(.+)$/is);
  if (match) {
    return (
      <>
        <strong className="font-semibold text-[var(--text-primary)]">{match[1]}:</strong>{' '}
        <span>{match[2]}</span>
      </>
    );
  }
  if (ensurePrefix) {
    return (
      <>
        <strong className="font-semibold text-[var(--text-primary)]">{fallbackPrefix}:</strong>{' '}
        <span>{text}</span>
      </>
    );
  }
  return <span>{text}</span>;
}

export function ArticleDrawer({
  card,
  editionDate,
  isArchiveEdition = false,
  isDeepLink = false,
  isSaved = false,
  onToggleSave,
  onClose,
}: ArticleDrawerProps) {
  const [isDesktopDefault] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true,
  );
  const [showScoreInfo, setShowScoreInfo] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const editorial = useEditorialV2(card);
  const { requestClose, panelStyle, swipeHandlers } = useDrawerBackTrap({
    drawerKey: card ? `repo:${card.full_name}` : null,
    isDeepLink,
    urlParam: 'repo',
    urlValue: card?.full_name ?? null,
    onClose,
  });

  if (!card || !editorial) return null;

  const article = card.article;
  const meta = article?.raw_metadata_snapshot;
  const novelty = noveltyLabelVi(card);
  const readingMinutes = estimateReadingMinutes(
    [
      editorial.headline,
      editorial.summary,
      editorial.verdictReason,
      editorial.secondaryReason,
      ...editorial.useCases,
      editorial.techAnalysis,
      article?.markdown_vi ?? '',
    ].join(' '),
  );
  const primaryPrefix: 'Nên thử nếu' | 'Bỏ qua nếu' =
    editorial.recommendation === 'skip' ? 'Bỏ qua nếu' : 'Nên thử nếu';
  const secondaryPrefix: 'Nên thử nếu' | 'Bỏ qua nếu' =
    editorial.recommendation === 'skip' ? 'Nên thử nếu' : 'Bỏ qua nếu';
  const recCls =
    editorial.recommendation === 'install'
      ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
      : editorial.recommendation === 'skip'
        ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
        : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end overflow-hidden bg-[var(--bg-overlay)]"
      role="dialog"
      aria-modal="true"
      aria-label={`Bài phân tích ${card.full_name}`}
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
            aria-label="Quay lại danh sách"
            className="radar-transition-surface inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:min-h-[36px] sm:px-2.5"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Quay lại</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {onToggleSave && (
              <button
                type="button"
                onClick={() => onToggleSave(card.full_name)}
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
            <ShareLinkButton
              owner={card.owner}
              name={card.name}
              editionDate={editionDate}
              isArchiveEdition={isArchiveEdition}
            />
            <a
              href={card.github_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackSafe('open_github', { repo: card.full_name })}
              aria-label="Mở repository trên GitHub"
              title="Mở trên GitHub"
              className="radar-transition-surface inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] sm:h-9 sm:w-auto sm:px-2.5"
            >
              <ExternalLink size={15} strokeWidth={1.5} />
              <span className="hidden sm:inline">GitHub</span>
            </a>
          </div>
        </header>

        {/* Scrollable Editorial Body */}
        <div
          ref={scrollContainerRef}
          className="drawer-scroll safe-bottom min-w-0 max-w-full flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6"
        >
          {/* 1. Title + owner/repo + 2-sentence summary + verdict badge with 1-line reason */}
          <section className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-secondary)]">{card.full_name}</span>
              <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                {translateArtifactType(card.artifact_type)}
              </span>
              <span>{novelty.label}</span>
              {card.rank > 0 && (
                <span className="num-tabular">Hạng #{card.rank} Xu hướng</span>
              )}
              <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                <Star size={12} strokeWidth={1.5} />
                {card.stars.toLocaleString('en-US')} (+{card.stars_1d})
              </span>
              {(card.analyzed_date || card.updated_at || card.created_at) && (
                <span className="num-tabular">
                  Cập nhật{' '}
                  {(card.analyzed_date || (card.updated_at ?? card.created_at ?? '').slice(0, 10))
                    .split('-')
                    .reverse()
                    .join('/')}
                </span>
              )}
              <span className="num-tabular">~{readingMinutes} phút đọc</span>
            </div>

            <h2 className="type-lead break-words font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {editorial.headline}
            </h2>

            {editorial.summary && (
              <p
                className="radar-inline-prose type-body leading-[1.6] text-[var(--text-secondary)]"
                dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(editorial.summary) }}
              />
            )}

            <div className="space-y-1.5 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {card.fit_score !== null && (
                  <button
                    type="button"
                    onClick={() => setShowScoreInfo((v) => !v)}
                    aria-expanded={showScoreInfo}
                    className={`type-meta num-tabular inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border px-3 py-1.5 text-left font-medium sm:min-h-[32px] sm:px-2 sm:py-0.5 ${recCls}`}
                  >
                    <span>
                      Độ phù hợp {card.fit_score}/100 · {editorial.verdictLabel}
                    </span>
                    <span
                      aria-hidden="true"
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current/35 text-[11px] font-semibold"
                    >
                      ?
                    </span>
                  </button>
                )}
                {card.analyzed_date && (
                  <span className="type-meta num-tabular text-[var(--text-muted)]">
                    Cập nhật {card.analyzed_date}
                  </span>
                )}
              </div>
              {showScoreInfo && card.fit_score !== null && (
                <p
                  role="note"
                  className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)]"
                >
                  Thang điểm 0–100: <strong className="text-[var(--text-primary)]">85–100</strong> nên cài thử ·{' '}
                  <strong className="text-[var(--text-primary)]">70–84</strong> đáng thử ·{' '}
                  <strong className="text-[var(--text-primary)]">45–69</strong> theo dõi thêm ·{' '}
                  <strong className="text-[var(--text-primary)]">&lt;45</strong> nên bỏ qua. Chấm theo giá trị thực tế cho quy trình AI agent và rủi ro nguồn.
                </p>
              )}

              {editorial.verdictReason && (
                <p className="type-small text-[var(--text-primary)]">
                  {renderPrefixedReason(editorial.verdictReason, primaryPrefix, editorial.isV2)}
                </p>
              )}
              {editorial.secondaryReason && (
                <p className="type-small text-[var(--text-primary)]">
                  {renderPrefixedReason(editorial.secondaryReason, secondaryPrefix, true)}
                </p>
              )}
            </div>

            {card.compatibility_tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[12px] text-[var(--text-muted)]">Tương thích:</span>
                {card.compatibility_tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* 2. Product image (object-contain, zero edge clipping) */}
          {card.is_hero_image && (
            <section aria-label="Ảnh minh họa sản phẩm">
              <RepoThumbnail
                variant="hero"
                aspectClass="aspect-[16/9]"
                primaryUrl={card.preview_image_url}
                fallbackAvatarUrl={card.owner_avatar_url}
                fullName={card.full_name}
                priority
              />
            </section>
          )}

          {/* 3. Dùng để làm gì (3-4 practical bullet points, no architecture jargon) */}
          {editorial.useCases.length > 0 && (
            <section className="space-y-2.5 border-b border-[var(--border-hairline)] pb-5">
              <h3 className="type-title font-semibold text-[var(--text-primary)]">Dùng để làm gì</h3>
              <ul className="radar-inline-prose type-body list-disc space-y-1.5 pl-5 text-[var(--text-secondary)]">
                {editorial.useCases.map((item, idx) => (
                  <li
                    key={idx}
                    dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(item) }}
                  />
                ))}
              </ul>
            </section>
          )}

          {/* 4. Rủi ro & lưu ý (sorted cao -> vua -> thap, neutral bg + thin border/icon, 1 line per risk) */}
          {editorial.risks.length > 0 && (
            <section className="space-y-2.5 border-b border-[var(--border-hairline)] pb-5">
              <h3 className="type-title font-semibold text-[var(--text-primary)]">Rủi ro &amp; lưu ý</h3>
              <div className="space-y-2">
                {editorial.risks.map((risk, idx) => {
                  const tone = riskBorderTone(risk.muc);
                  return (
                    <details
                      key={`${risk.ten}-${idx}`}
                      className={`group rounded-[8px] border bg-[var(--bg-card)] px-3.5 py-2.5 ${tone.borderCls}`}
                    >
                      <summary className="flex cursor-pointer list-none flex-col gap-1 text-[13px]">
                        <div className="flex items-start justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <TriangleAlert
                              size={14}
                              strokeWidth={1.5}
                              className={`shrink-0 ${tone.iconCls}`}
                            />
                            <span className="font-semibold text-[var(--text-primary)]">{risk.ten}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                            <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-medium">
                              {tone.label}
                            </span>
                            <span className="inline-flex items-center gap-0.5">
                              <span className="group-open:hidden">Mở</span>
                              <span className="hidden group-open:inline">Thu gọn</span>
                              <ChevronRight
                                size={13}
                                strokeWidth={1.5}
                                className="transition-transform group-open:rotate-90"
                              />
                            </span>
                          </span>
                        </div>
                        {risk.tom_tat && (
                          <p className="pl-[22px] text-[13px] leading-[1.5] text-[var(--text-secondary)]">
                            {risk.tom_tat}
                          </p>
                        )}
                      </summary>

                      <div className="mt-2.5 space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5 text-[13px] leading-[1.6] text-[var(--text-secondary)]">
                        <p>{risk.chi_tiet}</p>
                        {risk.bang_chung && (
                          <p className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]">
                            <span className="font-medium text-[var(--text-secondary)]">Bằng chứng: </span>
                            {risk.bang_chung}
                          </p>
                        )}
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>
          )}

          {/* 5. Cài đặt (separate <pre><code> blocks with copy button + source verification note) */}
          {editorial.installs.length > 0 && (
            <section className="space-y-2.5 border-b border-[var(--border-hairline)] pb-5">
              <h3 className="type-title font-semibold text-[var(--text-primary)]">Cài đặt</h3>
              <div className="space-y-3">
                {editorial.installs.map((inst, idx) => (
                  <div
                    key={`${inst.he_dieu_hanh}-${idx}`}
                    className="min-w-0 max-w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                        <Terminal size={14} strokeWidth={1.5} />
                        <span>{inst.he_dieu_hanh}</span>
                      </span>
                      <CopyCmdButton text={inst.lenh} label="Sao chép" />
                    </div>
                    <pre className="min-w-0 max-w-full whitespace-pre-wrap break-all rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--text-primary)] sm:overflow-x-auto sm:whitespace-pre sm:break-normal">
                      <code>{inst.lenh}</code>
                    </pre>
                    {inst.verified_in_source === false && (
                      <p className="mt-1.5 text-[12px] text-[var(--sem-warning)]">
                        Lệnh chưa đối chiếu khớp nguyên văn trong README, nên kiểm tra lại trước khi chạy.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 6. Phân tích kỹ thuật (single <details> pattern everywhere, collapsed on mobile) */}
          {(editorial.techAnalysis || article?.markdown_vi || article?.ecosystem_relation || meta) && (
            <section className="border-b border-[var(--border-hairline)] pb-5">
              <details
                open={isDesktopDefault}
                className="min-w-0 max-w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <ChevronRight size={15} strokeWidth={1.5} className="shrink-0 text-[var(--text-muted)]" />
                    <span>Phân tích kỹ thuật</span>
                  </span>
                  <span className="text-[12px] font-normal text-[var(--text-muted)]">
                    Mở rộng / thu gọn
                  </span>
                </summary>

                <div className="mt-4 space-y-4 border-t border-[var(--border-hairline)] pt-4">
                  {editorial.techAnalysis && (
                    <div className="radar-inline-prose whitespace-pre-line leading-[1.65] text-[var(--text-secondary)]">
                      {editorial.techAnalysis}
                    </div>
                  )}

                  {article?.ecosystem_relation && (
                    <div className="space-y-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px] text-[var(--text-secondary)]">
                      <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                        <Layers size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                        <span>Liên hệ hệ sinh thái</span>
                      </div>
                      {article.ecosystem_relation.duplicates_or_overlaps.map((d, i) => (
                        <div key={i} className="min-w-0 break-words">
                          <span className="font-medium text-[var(--text-primary)]">{d.repo}</span>: {d.reason}
                        </div>
                      ))}
                      {article.ecosystem_relation.combine_with.map((c, i) => (
                        <div key={i} className="min-w-0 break-words">
                          <span className="font-medium text-[var(--accent-text)]">{c.target}</span>: {c.how}
                        </div>
                      ))}
                      {article.ecosystem_relation.upgrade_opportunity && (
                        <p className="min-w-0 break-words">
                          <strong className="text-[var(--text-primary)]">Khả năng thay thế: </strong>
                          {article.ecosystem_relation.upgrade_opportunity}
                        </p>
                      )}
                    </div>
                  )}

                  {article?.markdown_vi && (
                    <div
                      className="radar-prose"
                      dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(article.markdown_vi) }}
                    />
                  )}

                  {meta && (
                    <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-hairline)] pt-3 text-[13px] sm:grid-cols-2">
                      {meta.language && (
                        <div>
                          <span className="text-[var(--text-muted)]">Ngôn ngữ: </span>
                          <span className="text-[var(--text-primary)]">{meta.language}</span>
                        </div>
                      )}
                      {meta.default_branch && (
                        <div>
                          <span className="text-[var(--text-muted)]">Nhánh chính: </span>
                          <span className="text-[var(--text-primary)]">{meta.default_branch}</span>
                        </div>
                      )}
                      {meta.manifest_name && (
                        <div>
                          <span className="text-[var(--text-muted)]">Manifest: </span>
                          <span className="text-[var(--text-primary)]">{meta.manifest_name}</span>
                        </div>
                      )}
                      {typeof meta.open_issues === 'number' && (
                        <div>
                          <span className="text-[var(--text-muted)]">Open issues: </span>
                          <span className="num-tabular text-[var(--text-primary)]">{meta.open_issues}</span>
                        </div>
                      )}
                      {meta.topics && meta.topics.length > 0 && (
                        <div className="min-w-0 break-words sm:col-span-2">
                          <span className="text-[var(--text-muted)]">Chủ đề: </span>
                          <span className="text-[var(--text-primary)]">{meta.topics.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </details>
            </section>
          )}

          {/* Trust Footer */}
          <footer className="flex flex-wrap items-center justify-between gap-3 pb-4 text-[12px] text-[var(--text-muted)]">
            <span>Bài tóm tắt do AI biên tập từ README/release gốc.</span>
            <div className="flex items-center gap-2">
              <a
                href={card.github_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackSafe('open_github', { repo: card.full_name })}
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 px-2 text-[var(--accent-text)] hover:underline sm:min-h-[32px] sm:px-1"
              >
                <ExternalLink size={13} strokeWidth={1.5} />
                <span>Nguồn GitHub</span>
              </a>
              <a
                href={buildReportIssueUrl(card, editionDate)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline sm:min-h-[32px] sm:px-1"
              >
                <Flag size={13} strokeWidth={1.5} />
                <span>Báo sai</span>
              </a>
            </div>
          </footer>
        </div>
        <BackToTopButton containerRef={scrollContainerRef} label="Lên đầu bài" />
      </div>
    </div>
  );
}
