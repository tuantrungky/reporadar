import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Layers,
  Share2,
  Star,
  Terminal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { renderSafeInlineMarkdown, renderSafeMarkdown } from '../sanitize';
import type { PublicDigestRepoCard } from '../types';
import { RepoThumbnail } from './RepoThumbnail';

interface ArticleDrawerProps {
  card: PublicDigestRepoCard | null;
  editionDate?: string;
  isDeepLink?: boolean;
  onClose: () => void;
}

export function truncateAtWordBoundary(
  text: string,
  maxWords = 100,
): { text: string; truncated: boolean } {
  const clean = text.trim();
  if (!clean) return { text: '', truncated: false };
  const words = clean.split(/\s+/);
  if (words.length <= maxWords) {
    return { text: clean, truncated: false };
  }
  return { text: words.slice(0, maxWords).join(' '), truncated: true };
}

function stripMarkdownToPlain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
      className="radar-transition-surface inline-flex h-8 sm:h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    >
      {copied ? (
        <Check size={13} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Copy size={13} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
      )}
      <span>{copied ? 'Đã copy' : label}</span>
    </button>
  );
}

function ShareLinkButton({ fullName, editionDate }: { fullName: string; editionDate?: string }) {
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const qs = new URLSearchParams();
    qs.set('repo', fullName);
    if (editionDate) qs.set('date', editionDate);
    const shareUrl = `${window.location.origin}/?${qs.toString()}`;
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
      className="radar-transition-surface inline-flex h-10 sm:h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
    >
      {copied ? (
        <Check size={14} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Share2 size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
      )}
      <span>{copied ? 'Đã copy link' : 'Chia sẻ'}</span>
    </button>
  );
}

export function ArticleDrawer({
  card,
  editionDate,
  isDeepLink = false,
  onClose,
}: ArticleDrawerProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [isDesktopDefault] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true,
  );
  const [usefulnessExpanded, setUsefulnessExpanded] = useState(isDesktopDefault);
  const [articleExpanded, setArticleExpanded] = useState(isDesktopDefault);

  useEffect(() => {
    setUsefulnessExpanded(typeof window !== 'undefined' ? window.innerWidth >= 640 : true);
    setArticleExpanded(typeof window !== 'undefined' ? window.innerWidth >= 640 : true);
  }, [card?.full_name]);

  // Body scroll-lock preserving exact scroll position on iOS/Android
  useEffect(() => {
    if (!card) return;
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
  }, [card]);

  // PWA-safe Back-button trap: only push & pop if opened interactively (never pop past root)
  useEffect(() => {
    if (!card) return;
    let pushed = false;
    if (!isDeepLink) {
      window.history.pushState({ radarDrawer: card.full_name }, '');
      pushed = true;
    }

    const onPopState = () => {
      if (pushed) {
        onCloseRef.current();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const state = window.history.state as { radarDrawer?: string } | null;
        if (state?.radarDrawer) {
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
  }, [card, isDeepLink]);

  if (!card) return null;

  const requestClose = () => {
    const state = window.history.state as { radarDrawer?: string } | null;
    if (state?.radarDrawer) {
      window.history.back();
    } else {
      onCloseRef.current();
    }
  };

  const article = card.article;
  const winCmd = article?.setup_and_structure?.windows_antigravity_cmd ?? null;
  const linuxCmd = article?.setup_and_structure?.linux_cli_cmd ?? null;
  const meta = article?.raw_metadata_snapshot;
  const rec = article?.workflow_fit?.recommendation ?? 'watch';
  const recCls =
    rec === 'install'
      ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
      : rec === 'skip'
        ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
        : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';

  const recLabel =
    rec === 'install' ? 'Nên cài thử' : rec === 'skip' ? 'Khuyên bỏ qua' : 'Theo dõi thêm';

  const usefulnessCombined = article?.usefulness_summary
    ? `${article.usefulness_summary.what_it_does} ${article.usefulness_summary.why_useful}`.trim()
    : '';
  const usefulnessPreview = truncateAtWordBoundary(usefulnessCombined, 100);
  const articlePlainPreview = article?.markdown_vi
    ? truncateAtWordBoundary(stripMarkdownToPlain(article.markdown_vi), 100)
    : { text: '', truncated: false };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end overflow-hidden bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-label={`Bài phân tích ${card.full_name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="flex h-[100dvh] w-full min-w-0 max-w-3xl flex-col overflow-x-hidden border-l border-[var(--border-strong)] bg-[var(--bg-surface)]">
        {/* Drawer Header */}
        <header className="flex min-w-0 shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 sm:px-5 sm:py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {card.rank > 0 && (
                <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                  #{card.rank}
                </span>
              )}
              <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                {card.artifact_type}
              </span>
              {card.fit_score !== null && (
                <span className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${recCls}`}>
                  Fit {card.fit_score}/100 · {recLabel}
                </span>
              )}
              {card.analyzed_date && (
                <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                  Phân tích {card.analyzed_date}
                </span>
              )}
            </div>

            <h2 className="mt-1.5 break-words text-[18px] font-semibold text-[var(--text-primary)]">
              {card.full_name}
            </h2>

            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[12px] text-[var(--text-muted)]">
              <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                <Star size={12} strokeWidth={1.5} />
                {card.stars.toLocaleString('en-US')} (+{card.stars_1d} 1d)
              </span>
              <a
                href={card.github_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
              >
                <ExternalLink size={12} strokeWidth={1.5} />
                <span>Mở GitHub</span>
              </a>
              <span className="hidden sm:inline-flex">
                <ShareLinkButton fullName={card.full_name} editionDate={editionDate} />
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={requestClose}
            aria-label="Đóng bài phân tích"
            className="radar-transition-surface inline-flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>

        {/* Scrollable Content */}
        <div className="min-w-0 max-w-full flex-1 space-y-3 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:space-y-4 sm:px-5 sm:py-5">
          {card.is_hero_image && (
            <RepoThumbnail
              variant="hero"
              aspectClass="aspect-[16/9]"
              primaryUrl={card.preview_image_url}
              fallbackAvatarUrl={card.owner_avatar_url}
              fullName={card.full_name}
              priority
            />
          )}

          {/* Usefulness summary with mobile ~100 word progressive disclosure */}
          {article?.usefulness_summary && (
            <section className="min-w-0 max-w-full space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Giá trị &amp; ứng dụng thực tế
              </h3>
              {!usefulnessExpanded ? (
                <div className="space-y-2">
                  <p className="radar-inline-prose text-[var(--text-secondary)]">
                    {usefulnessPreview.text}
                    {(usefulnessPreview.truncated ||
                      article.usefulness_summary.practical_use_cases.length > 0) &&
                      '…'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setUsefulnessExpanded(true)}
                    className="radar-transition-surface text-[13px] font-medium text-[var(--accent-text)] hover:underline"
                  >
                    … Xem thêm
                  </button>
                </div>
              ) : (
                <>
                  <p
                    className="radar-inline-prose text-[var(--text-secondary)]"
                    dangerouslySetInnerHTML={{
                      __html: renderSafeInlineMarkdown(
                        `**Công dụng:** ${article.usefulness_summary.what_it_does}`,
                      ),
                    }}
                  />
                  <p
                    className="radar-inline-prose text-[var(--text-secondary)]"
                    dangerouslySetInnerHTML={{
                      __html: renderSafeInlineMarkdown(
                        `**Điểm đáng giá:** ${article.usefulness_summary.why_useful}`,
                      ),
                    }}
                  />
                  {article.usefulness_summary.practical_use_cases.length > 0 && (
                    <ul className="radar-inline-prose list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
                      {article.usefulness_summary.practical_use_cases.map((u, idx) => (
                        <li
                          key={idx}
                          dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(u) }}
                        />
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          )}

          {/* Ecosystem overlap & combine */}
          {article?.ecosystem_relation && (
            <details
              open={isDesktopDefault}
              className="min-w-0 max-w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4"
            >
              <summary className="flex cursor-pointer items-center gap-1.5 text-[14px] font-semibold text-[var(--text-primary)]">
                <ChevronRight size={15} strokeWidth={1.5} className="shrink-0 text-[var(--text-muted)]" />
                <Layers size={15} strokeWidth={1.5} className="shrink-0 text-[var(--accent-text)]" />
                <span>Kết hợp, trùng lặp &amp; nâng cấp</span>
              </summary>

              <div className="mt-3 space-y-2 border-t border-[var(--border-hairline)] pt-3">
                {article.ecosystem_relation.duplicates_or_overlaps.length > 0 && (
                  <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                    <div className="font-medium text-[var(--text-primary)]">Trùng lặp / giao thoa:</div>
                    {article.ecosystem_relation.duplicates_or_overlaps.map((d, i) => (
                      <div key={i} className="min-w-0 break-words">
                        <span className="num-tabular font-medium text-[var(--text-primary)]">{d.repo}</span>:{' '}
                        {d.reason}
                      </div>
                    ))}
                  </div>
                )}

                {article.ecosystem_relation.combine_with.length > 0 && (
                  <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                    <div className="font-medium text-[var(--text-primary)]">Kết hợp với stack:</div>
                    {article.ecosystem_relation.combine_with.map((c, i) => (
                      <div key={i} className="min-w-0 break-words">
                        <span className="font-medium text-[var(--accent-text)]">{c.target}</span>: {c.how}
                      </div>
                    ))}
                  </div>
                )}

                <p className="min-w-0 break-words text-[13px] text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">Nâng cấp: </strong>
                  {article.ecosystem_relation.upgrade_opportunity}
                </p>
              </div>
            </details>
          )}

          {/* Risk Banner */}
          {article?.risks_and_trust && article.risks_and_trust.flags.length > 0 && (
            <section className="min-w-0 max-w-full space-y-1.5 rounded-[10px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] p-4">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--sem-danger)]">
                <TriangleAlert size={15} strokeWidth={1.5} />
                <span>Lưu ý rủi ro: {article.risks_and_trust.flags.join(', ')}</span>
              </div>
              <ul className="space-y-1 text-[var(--text-primary)]">
                {article.risks_and_trust.details.map((d, i) => (
                  <li
                    key={i}
                    className="radar-inline-prose"
                    dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(d) }}
                  />
                ))}
              </ul>
            </section>
          )}

          {/* Install Commands */}
          {(winCmd || linuxCmd) && (
            <details
              open={isDesktopDefault}
              className="min-w-0 max-w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4"
            >
              <summary className="flex cursor-pointer items-center gap-1.5 text-[14px] font-semibold text-[var(--text-primary)]">
                <ChevronRight size={15} strokeWidth={1.5} className="shrink-0 text-[var(--text-muted)]" />
                <Terminal size={15} strokeWidth={1.5} className="shrink-0 text-[var(--accent-text)]" />
                <span>Lệnh cài đặt nhanh</span>
              </summary>

              <div className={`mt-3 grid min-w-0 max-w-full gap-3 border-t border-[var(--border-hairline)] pt-3 ${winCmd && linuxCmd ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
                {winCmd && (
                  <div className="min-w-0 max-w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                        <Terminal size={14} strokeWidth={1.5} />
                        <span>Windows / AGY</span>
                      </span>
                      <CopyCmdButton text={winCmd} label="Copy" />
                    </div>
                    <pre className="num-tabular min-w-0 max-w-full whitespace-pre-wrap break-all rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--text-primary)] sm:overflow-x-auto sm:whitespace-pre sm:break-normal">
                      <code>{winCmd}</code>
                    </pre>
                  </div>
                )}

                {linuxCmd && (
                  <div className="min-w-0 max-w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                        <Terminal size={14} strokeWidth={1.5} />
                        <span>Linux CLI</span>
                      </span>
                      <CopyCmdButton text={linuxCmd} label="Copy" />
                    </div>
                    <pre className="num-tabular min-w-0 max-w-full whitespace-pre-wrap break-all rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--text-primary)] sm:overflow-x-auto sm:whitespace-pre sm:break-normal">
                      <code>{linuxCmd}</code>
                    </pre>
                  </div>
                )}
              </div>
            </details>
          )}

          {/* Full 7-Section Markdown with mobile ~100 word progressive disclosure */}
          {article?.markdown_vi && (
            <details
              open={articleExpanded}
              onToggle={(e) => setArticleExpanded((e.currentTarget as HTMLDetailsElement).open)}
              className="min-w-0 max-w-full overflow-x-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 sm:p-5"
            >
              <summary className="cursor-pointer list-none space-y-2">
                <div className="flex items-center justify-between gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <ChevronRight size={15} strokeWidth={1.5} className="shrink-0 text-[var(--text-muted)]" />
                    <span>Bài phân tích chi tiết 7 mục</span>
                  </span>
                  {!articleExpanded && (
                    <span className="text-[12px] font-medium text-[var(--accent-text)]">
                      … Xem thêm
                    </span>
                  )}
                </div>
                {!articleExpanded && articlePlainPreview.text && (
                  <p className="radar-inline-prose pl-5 text-[var(--text-secondary)]">
                    {articlePlainPreview.text}
                    {articlePlainPreview.truncated ? '…' : ''}
                  </p>
                )}
              </summary>
              <div
                className="radar-prose mt-4 border-t border-[var(--border-hairline)] pt-4"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(article.markdown_vi) }}
              />
            </details>
          )}

          {/* Collapsible GitHub Metadata (collapsed by default on both mobile & desktop) */}
          {meta && (
            <details className="min-w-0 max-w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 text-[13px]">
              <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                <ChevronRight size={15} strokeWidth={1.5} />
                <span>Thông tin cơ bản &amp; đầy đủ từ GitHub</span>
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-2">
                {meta.language && (
                  <div>
                    <span className="text-[var(--text-muted)]">Ngôn ngữ: </span>
                    <span className="num-tabular text-[var(--text-primary)]">{meta.language}</span>
                  </div>
                )}
                {meta.default_branch && (
                  <div>
                    <span className="text-[var(--text-muted)]">Nhánh chính: </span>
                    <span className="num-tabular text-[var(--text-primary)]">{meta.default_branch}</span>
                  </div>
                )}
                {meta.manifest_name && (
                  <div>
                    <span className="text-[var(--text-muted)]">Manifest: </span>
                    <span className="num-tabular text-[var(--text-primary)]">{meta.manifest_name}</span>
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
                    <span className="text-[var(--text-muted)]">Topics: </span>
                    <span className="text-[var(--text-primary)]">{meta.topics.join(', ')}</span>
                  </div>
                )}
              </div>
            </details>
          )}
        </div>

        {/* Mobile Sticky Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2.5 sm:hidden">
          <button
            type="button"
            onClick={requestClose}
            className="radar-transition-surface inline-flex h-10 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <X size={14} strokeWidth={1.5} />
            <span>Đóng</span>
          </button>

          <ShareLinkButton fullName={card.full_name} editionDate={editionDate} />

          <a
            href={card.github_url}
            target="_blank"
            rel="noopener noreferrer"
            className="radar-transition-surface inline-flex h-10 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)]"
          >
            <ExternalLink size={14} strokeWidth={1.5} />
            <span>GitHub</span>
          </a>
        </footer>
      </div>
    </div>
  );
}
