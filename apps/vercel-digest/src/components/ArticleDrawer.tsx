import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Layers,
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
      className="radar-transition-surface inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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

export function ArticleDrawer({ card, onClose }: ArticleDrawerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const closedByPopStateRef = useRef(false);
  const pushedHistoryRef = useRef(false);

  onCloseRef.current = onClose;

  // Reset internal drawer scroll to top whenever a new card is opened
  useEffect(() => {
    if (card && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [card?.full_name]);

  // Rock-solid background scroll lock (prevents iOS Safari / Android Chrome scroll chaining)
  useEffect(() => {
    if (!card) return;
    const body = document.body;
    const html = document.documentElement;
    const savedScrollY = window.scrollY;

    const prevBodyStyle = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
      paddingRight: body.style.paddingRight,
    };
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const scrollbarWidth = window.innerWidth - html.clientWidth;

    html.style.overscrollBehavior = 'none';
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.position = prevBodyStyle.position;
      body.style.top = prevBodyStyle.top;
      body.style.left = prevBodyStyle.left;
      body.style.right = prevBodyStyle.right;
      body.style.width = prevBodyStyle.width;
      body.style.overflow = prevBodyStyle.overflow;
      body.style.paddingRight = prevBodyStyle.paddingRight;
      window.scrollTo({ top: savedScrollY, behavior: 'instant' as ScrollBehavior });
    };
  }, [Boolean(card)]);

  // Support mobile swipe-back / browser Back button to close the drawer instead of leaving the site
  useEffect(() => {
    if (!card) return;
    closedByPopStateRef.current = false;
    pushedHistoryRef.current = true;
    window.history.pushState({ radarDrawer: card.full_name }, '');

    const onPopState = () => {
      closedByPopStateRef.current = true;
      pushedHistoryRef.current = false;
      onCloseRef.current();
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener('popstate', onPopState);
      if (pushedHistoryRef.current && !closedByPopStateRef.current) {
        pushedHistoryRef.current = false;
        const st = window.history.state as { radarDrawer?: string } | null;
        if (st?.radarDrawer) {
          window.history.back();
        }
      }
    };
  }, [card?.full_name]);

  if (!card) return null;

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

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end overflow-hidden overscroll-none bg-black/60 touch-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Bài phân tích ${card.full_name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex h-[100dvh] max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden border-l border-[var(--border-strong)] bg-[var(--bg-surface)] touch-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5 sm:px-5 sm:py-4">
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

            <h2 className="mt-1.5 break-words text-[17px] font-semibold text-[var(--text-primary)] sm:text-[18px]">
              {card.full_name}
            </h2>

            <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-muted)]">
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
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bài phân tích"
            className="radar-transition-surface inline-flex h-9 w-9 shrink-0 touch-manipulation items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:h-8 sm:w-8"
          >
            <X size={17} strokeWidth={1.5} />
          </button>
        </header>

        {/* Scrollable Content — isolated from background page scroll */}
        <div
          ref={scrollRef}
          className="drawer-scroll min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(20px,env(safe-area-inset-bottom))] touch-pan-y sm:px-5 sm:py-5"
        >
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

          {/* Usefulness summary */}
          {article?.usefulness_summary && (
            <section className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Giá trị &amp; ứng dụng thực tế
              </h3>
              <p className="text-[13px] text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">Công dụng: </strong>
                {article.usefulness_summary.what_it_does}
              </p>
              <p className="text-[13px] text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">Điểm đáng giá: </strong>
                {article.usefulness_summary.why_useful}
              </p>
              {article.usefulness_summary.practical_use_cases.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-[13px] text-[var(--text-secondary)]">
                  {article.usefulness_summary.practical_use_cases.map((u, idx) => (
                    <li key={idx}>{u}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Ecosystem overlap & combine */}
          {article?.ecosystem_relation && (
            <section className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4">
              <h3 className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[var(--text-primary)]">
                <Layers size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                <span>Kết hợp, trùng lặp &amp; nâng cấp</span>
              </h3>

              {article.ecosystem_relation.duplicates_or_overlaps.length > 0 && (
                <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
                  <div className="font-medium text-[var(--text-primary)]">Trùng lặp / giao thoa:</div>
                  {article.ecosystem_relation.duplicates_or_overlaps.map((d, i) => (
                    <div key={i}>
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
                    <div key={i}>
                      <span className="font-medium text-[var(--accent-text)]">{c.target}</span>: {c.how}
                    </div>
                  ))}
                </div>
              )}

              <p className="text-[13px] text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">Nâng cấp: </strong>
                {article.ecosystem_relation.upgrade_opportunity}
              </p>
            </section>
          )}

          {/* Risk Banner */}
          {article?.risks_and_trust && article.risks_and_trust.flags.length > 0 && (
            <section className="space-y-1.5 rounded-[10px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] p-4">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--sem-danger)]">
                <TriangleAlert size={15} strokeWidth={1.5} />
                <span>Lưu ý rủi ro: {article.risks_and_trust.flags.join(', ')}</span>
              </div>
              <ul className="space-y-1 text-[13px] text-[var(--text-primary)]">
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
            <section className={`grid gap-3 ${winCmd && linuxCmd ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
              {winCmd && (
                <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                      <Terminal size={14} strokeWidth={1.5} />
                      <span>Windows / AGY</span>
                    </span>
                    <CopyCmdButton text={winCmd} label="Copy" />
                  </div>
                  <pre className="num-tabular overflow-x-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--text-primary)]">
                    <code>{winCmd}</code>
                  </pre>
                </div>
              )}

              {linuxCmd && (
                <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                      <Terminal size={14} strokeWidth={1.5} />
                      <span>Linux CLI</span>
                    </span>
                    <CopyCmdButton text={linuxCmd} label="Copy" />
                  </div>
                  <pre className="num-tabular overflow-x-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] text-[var(--text-primary)]">
                    <code>{linuxCmd}</code>
                  </pre>
                </div>
              )}
            </section>
          )}

          {/* Full 7-Section Markdown */}
          {article?.markdown_vi && (
            <article className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5">
              <div
                className="radar-prose"
                dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(article.markdown_vi) }}
              />
            </article>
          )}

          {/* Collapsible GitHub Metadata */}
          {meta && (
            <details className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 text-[13px]">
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
                  <div className="sm:col-span-2">
                    <span className="text-[var(--text-muted)]">Topics: </span>
                    <span className="text-[var(--text-primary)]">{meta.topics.join(', ')}</span>
                  </div>
                )}
              </div>
            </details>
          )}
        </div>

        {/* Mobile one-handed footer close bar */}
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))] sm:hidden">
          <a
            href={card.github_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)]"
          >
            <ExternalLink size={14} strokeWidth={1.5} />
            <span>Mở GitHub</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[13px] font-medium text-[var(--btn-primary-text)]"
          >
            <X size={14} strokeWidth={1.5} />
            <span>Đóng bài</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
