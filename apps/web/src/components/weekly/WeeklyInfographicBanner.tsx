import { BookOpen, Loader2, Sparkles } from 'lucide-react';
import { EditorialMedia } from './EditorialMedia';
import type { WeeklyInfographicSnapshot, WeeklyTabKey } from './types';

interface WeeklyInfographicBannerProps {
  snapshot: WeeklyInfographicSnapshot;
  tab: WeeklyTabKey;
  onOpen: () => void;
  onGenerateAi?: () => void;
  generating?: boolean;
}

export function WeeklyInfographicBanner({
  snapshot,
  tab,
  onOpen,
  onGenerateAi,
  generating = false,
}: WeeklyInfographicBannerProps) {
  const ed = snapshot.editions[tab];
  const statChips: string[] =
    tab === 'repo'
      ? [
          `${snapshot.health_metrics.repos_seen_count} repo`,
          snapshot.editions.repo.kpis[1]?.value ?? '',
          `${snapshot.editions.repo.items.length} nổi bật`,
        ].filter(Boolean)
      : tab === 'intl'
        ? [
            `${snapshot.health_metrics.intl_count} tin xuất bản`,
            `${snapshot.editions.intl.story_arcs.length} mạch chuyện`,
          ]
        : tab === 'vn'
          ? [
              `${snapshot.health_metrics.vn_count} tin xuất bản`,
              `${snapshot.editions.vn.story_arcs.length} mạch chuyện`,
            ]
          : [
              `${snapshot.editions.interests.watchlist_repos.length} watchlist`,
              `${snapshot.editions.interests.total_interest_count} mục quan tâm`,
            ];

  return (
    <section
      aria-label="Bài tổng kết tuần"
      className="group overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] transition-colors hover:border-[var(--accent-border)]"
    >
      <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center sm:p-5">
        <button
          type="button"
          onClick={onOpen}
          className="block w-full cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-[10px]"
          aria-label={`Mở Infographic tuần: ${ed.headline}`}
        >
          <EditorialMedia
            src={ed.cover_image_url}
            alt={ed.headline}
            motif={ed.cover_motif}
            aspect="16/10"
            badge={`Tuần ${snapshot.period.label}`}
          />
        </button>

        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--accent-text)]">
              <BookOpen size={11} strokeWidth={1.75} aria-hidden="true" />
              Infographic tuần · {ed.tab_label}
            </span>
            {snapshot.generated_by === 'strata' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 py-0.5 font-mono text-[10px] text-[var(--sem-positive)]">
                <Sparkles size={10} strokeWidth={1.75} aria-hidden="true" />
                Biên tập AI
              </span>
            )}
            <span className="text-[11px] text-[var(--text-muted)] num-tabular">
              {snapshot.period.label}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpen}
            className="cursor-pointer text-left focus:outline-none"
          >
            <h2 className="text-[16px] font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)] transition-colors sm:text-[18px]">
              {ed.headline}
            </h2>
            <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {ed.lead}
            </p>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {statChips.map((chip) => (
                <span
                  key={chip}
                  className="num-tabular rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                >
                  {chip}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onGenerateAi && (
                <button
                  type="button"
                  disabled={generating}
                  onClick={onGenerateAi}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  {generating ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles size={13} strokeWidth={1.6} aria-hidden="true" />
                  )}
                  <span>{generating ? 'Đang biên tập…' : 'Biên tập AI'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpen}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 text-[12px] font-semibold text-[var(--accent-text)] hover:opacity-90"
              >
                <BookOpen size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Đọc bài tuần</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
