import {
  ExternalLink,
  HelpCircle,
  Star,
  TriangleAlert,
} from 'lucide-react';
import { trackSafe } from '../analytics';
import {
  noveltyLabelVi,
  resolveEditorialV2,
  translateArtifactType,
} from '../editorial';
import { renderSafeInlineMarkdown } from '../sanitize';
import { RepoThumbnail } from './RepoThumbnail';
import type { PublicDigestRepoCard } from '../types';

export type SortKey =
  | 'editorial'
  | 'newest'
  | 'fit'
  | 'rank'
  | 'stars'
  | 'stars_1d'
  | 'stars_7d';

export function scoreTone(score: number): string {
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

export function noveltyOrderScore(card: PublicDigestRepoCard): number {
  if (card.novelty === 'new_release') return 4;
  if (card.novelty === 'new') return 3;
  if (card.novelty === 'trending_streak') return 2;
  return 1;
}

export function sortCards(sortBy: Exclude<SortKey, 'editorial'>, sortOrder: 'asc' | 'desc') {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return (a: PublicDigestRepoCard, b: PublicDigestRepoCard) => {
    let diff = 0;
    if (sortBy === 'newest') {
      diff = noveltyOrderScore(a) - noveltyOrderScore(b);
      if (diff === 0) {
        const ta = a.created_at ? Date.parse(a.created_at) : 0;
        const tb = b.created_at ? Date.parse(b.created_at) : 0;
        diff = ta - tb;
      }
    } else if (sortBy === 'fit') {
      diff = (a.fit_score ?? -1) - (b.fit_score ?? -1);
    } else if (sortBy === 'rank') {
      diff = a.rank - b.rank;
    } else if (sortBy === 'stars') {
      diff = a.stars - b.stars;
    } else if (sortBy === 'stars_1d') {
      diff = a.stars_1d - b.stars_1d;
    } else if (sortBy === 'stars_7d') {
      diff = a.stars_7d - b.stars_7d;
    }
    if (diff !== 0) return diff * dir;
    return a.rank - b.rank;
  };
}


function ScoreHelpButton({
  card,
  scopeKey,
  openScoreHelpKey,
  setOpenScoreHelpKey,
}: {
  card: PublicDigestRepoCard;
  scopeKey: string;
  openScoreHelpKey: string | null;
  setOpenScoreHelpKey: (updater: (prev: string | null) => string | null) => void;
}) {
  if (!card.has_analysis || card.fit_score === null) return null;
  const popoverKey = `${scopeKey}:${card.full_name}`;
  const isOpen = openScoreHelpKey === popoverKey;

  return (
    <div className="relative inline-flex" data-score-popover>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpenScoreHelpKey((prev) => (prev === popoverKey ? null : popoverKey));
        }}
        aria-expanded={isOpen}
        className={`num-tabular inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[12px] font-medium hover:border-[var(--border-strong)] ${scoreTone(card.fit_score)}`}
      >
        <span>Điểm {card.fit_score}</span>
        <HelpCircle size={11} strokeWidth={1.5} className="opacity-70" />
      </button>

      {isOpen && (
        <div
          role="note"
          onClick={(e) => e.stopPropagation()}
          className="fixed inset-x-4 bottom-4 z-50 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 text-[13px] leading-[1.5] text-[var(--text-secondary)] shadow-lg sm:absolute sm:inset-auto sm:bottom-full sm:left-0 sm:z-30 sm:mb-1.5 sm:w-64 sm:rounded-[8px] sm:p-2.5 sm:text-[12px] sm:leading-[1.45]"
        >
          <div className="font-medium text-[var(--text-primary)]">Cách chấm Độ phù hợp (0 đến 100)</div>
          <p className="mt-1">
            85 đến 100: nên cài thử. 70 đến 84: đáng thử. 45 đến 69: theo dõi thêm. Dưới 45: nên bỏ qua. Chấm theo giá trị thực tế cho quy trình AI agent và rủi ro nguồn.
          </p>
        </div>
      )}
    </div>
  );
}

export interface RepoStoryRowProps {
  card: PublicDigestRepoCard;
  options: {
    scopeKey: string;
    showRankContext: boolean;
    showRightThumb?: boolean;
    priorityThumb?: boolean;
    storyNumber?: number;
  };
  readRepoIds: Set<string>;
  savedRepoIds: Set<string>;
  compactMode: boolean;
  openScoreHelpKey: string | null;
  setOpenScoreHelpKey: (updater: (prev: string | null) => string | null) => void;
  handleOpenCard: (card: PublicDigestRepoCard, section?: 'risks') => void;
  handleToggleSaveRepo: (fullName: string) => void;
}

export function RepoStoryRow({
  card,
  options,
  readRepoIds,
  savedRepoIds,
  compactMode,
  openScoreHelpKey,
  setOpenScoreHelpKey,
  handleOpenCard,
  handleToggleSaveRepo,
}: RepoStoryRowProps) {
  const renderScoreButton = (c: PublicDigestRepoCard, sk: string) => (
    <ScoreHelpButton
      card={c}
      scopeKey={sk}
      openScoreHelpKey={openScoreHelpKey}
      setOpenScoreHelpKey={setOpenScoreHelpKey}
    />
  );
    const editorial = resolveEditorialV2(card);
    const novelty = noveltyLabelVi(card);
    const isRead = readRepoIds.has(card.full_name);
    const metricBits: string[] = [`★ ${card.stars.toLocaleString('en-US')}`];
    if (card.stars_1d > 0) metricBits.push(`+${card.stars_1d}`);
    if (card.has_analysis && card.fit_score !== null) metricBits.push(`Điểm ${card.fit_score}`);
    if (card.risk_flags.length > 0) metricBits.push(`${card.risk_flags.length} lưu ý`);

    return (
      <article
        key={`${options.scopeKey}-${card.full_name}-${card.rank}`}
        className="pressable radar-transition-surface group border-b border-[var(--border-hairline)] first:pt-1 md:cursor-pointer md:py-4 md:hover:bg-[var(--bg-surface)]/60"
        onClick={() => handleOpenCard(card)}
      >
        {/* Mobile (< md): Single accessible button wrapping the entire card */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenCard(card);
          }}
          className="flex min-h-[44px] w-full items-start justify-between gap-3 py-3 text-left md:hidden"
        >
          {typeof options.storyNumber === 'number' && (
            <span
              aria-hidden="true"
              className="tnum w-5 shrink-0 pt-0.5 text-[20px] font-bold leading-none text-[var(--text-muted)]"
            >
              {options.storyNumber}
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
              {!isRead && (
                <span
                  aria-hidden="true"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                />
              )}
              <span className="truncate font-medium">
                {card.novelty === 'new'
                  ? 'Mới'
                  : card.novelty === 'new_release'
                    ? 'Bản phát hành'
                    : translateArtifactType(card.artifact_type)}
              </span>
            </div>

            <h3
              className={`line-clamp-2 text-[17px] font-semibold leading-[1.35] tracking-[-0.01em] ${
                isRead ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
              }`}
            >
              {editorial.headline}
            </h3>

            {!compactMode && editorial.summary && (
              <p className="line-clamp-1 text-[14px] leading-snug text-[var(--text-secondary)]">
                {editorial.summary.replace(/[`*_#]/g, '')}
              </p>
            )}

            <div className="tnum flex items-center gap-1 truncate text-[12px] text-[var(--text-muted)]">
              <Star size={12} strokeWidth={1.75} className="shrink-0 opacity-80" aria-hidden="true" />
              <span className="truncate">{metricBits.join(' · ').replace(/^★\s*/, '')}</span>
            </div>
          </div>

          {options.showRightThumb && (
            <div className="shrink-0 pt-0.5">
              <RepoThumbnail
                variant="compact"
                sizeClass="h-14 w-14"
                primaryUrl={card.preview_image_url}
                fallbackAvatarUrl={card.owner_avatar_url}
                fullName={card.full_name}
                priority={options.priorityThumb}
                hideIfUnavailable
              />
            </div>
          )}
        </button>

        {/* Tablet/Desktop (md+): Full editorial row with secondary actions */}
        <div className="hidden items-start justify-between gap-3.5 md:flex">
          {typeof options.storyNumber === 'number' && (
            <span
              aria-hidden="true"
              className="tnum w-6 shrink-0 pt-1 text-[22px] font-bold leading-none text-[var(--text-muted)]"
            >
              {options.storyNumber}
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Meta hierarchy: Loại · Mới hôm nay (+ optional contextual rank) */}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
              <span aria-hidden="true" className="tnum font-bold text-[var(--accent-text)]">
                1
              </span>
              <span>·</span>
              {!isRead && (
                <span
                  aria-label="Chưa đọc"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                />
              )}
              <span>{translateArtifactType(card.artifact_type)}</span>
              <span>·</span>
              <span className={novelty.isFresh ? 'text-[var(--sem-positive)]' : ''}>
                {novelty.label}
              </span>
              {options.showRankContext && card.rank > 0 && (
                <>
                  <span>·</span>
                  <span className="num-tabular">Hạng #{card.rank} Xu hướng</span>
                </>
              )}
              {options.showRankContext && (() => {
                if (card.novelty === 'new') {
                  return (
                    <span className="rounded-[4px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--sem-positive)]">
                      NEW
                    </span>
                  );
                }
                if (card.novelty === 'new_release') {
                  return (
                    <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                      RELEASE
                    </span>
                  );
                }
                if ((card.streak_days ?? 0) >= 2) {
                  return (
                    <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                      {card.streak_days} ngày liền
                    </span>
                  );
                }
                return null;
              })()}
            </div>

            {/* 3-line wrapping title */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenCard(card);
              }}
              className={`block w-full text-left group-hover:text-[var(--accent-text)] ${
                isRead ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
              }`}
            >
              <h3 className="type-title line-clamp-3 font-semibold text-inherit">
                {editorial.headline}
              </h3>
            </button>

            {editorial.isV2 && (
              <div className="type-meta text-[var(--text-muted)]">{card.full_name}</div>
            )}

            {/* 1-2 sentence summary scaled harmoniously with app font size */}
            {!compactMode && (
              <div
                className="radar-inline-prose type-small line-clamp-2 text-[var(--text-secondary)]"
                dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(editorial.summary) }}
              />
            )}

            {/* Metrics, Fit score popover, collapsed risk chip, compact GitHub icon */}
            <div className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--text-muted)]">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <Star size={12} strokeWidth={1.5} />
                  {card.stars.toLocaleString('en-US')}
                </span>
                <span className="num-tabular text-[var(--sem-positive)]">+{card.stars_1d}</span>

                {renderScoreButton(card, options.scopeKey)}

                {(card.analyzed_date || card.updated_at || card.created_at) && (
                  <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                    Cập nhật{' '}
                    {(card.analyzed_date || (card.updated_at ?? card.created_at ?? '').slice(0, 10))
                      .slice(5)
                      .split('-')
                      .reverse()
                      .join('/')}
                  </span>
                )}

                {card.risk_flags.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenCard(card);
                    }}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--sem-warning)] hover:opacity-90"
                  >
                    <TriangleAlert size={11} strokeWidth={1.5} />
                    <span>{card.risk_flags.length} lưu ý</span>
                  </button>
                )}
              </div>

              <a
                href={card.github_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.stopPropagation();
                  trackSafe('open_github', { repo: card.full_name });
                }}
                aria-label={`Mở ${card.full_name} trên GitHub`}
                title="Mở trên GitHub"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] lg:h-7 lg:w-7"
              >
                <ExternalLink size={13} strokeWidth={1.5} />
              </a>
            </div>
          </div>

          {options.showRightThumb && Boolean(card.preview_image_url) && (
            <div className="shrink-0 pt-1">
              <RepoThumbnail
                variant="compact"
                sizeClass="h-[72px] w-[72px]"
                primaryUrl={card.preview_image_url}
                fallbackAvatarUrl={card.owner_avatar_url}
                fullName={card.full_name}
                priority={options.priorityThumb}
                hideIfUnavailable
              />
            </div>
          )}
        </div>
      </article>
    );
}


export interface RepoLeadStoryCardProps {
  card: PublicDigestRepoCard;
  readRepoIds: Set<string>;
  savedRepoIds: Set<string>;
  compactMode: boolean;
  openScoreHelpKey: string | null;
  setOpenScoreHelpKey: (updater: (prev: string | null) => string | null) => void;
  handleOpenCard: (card: PublicDigestRepoCard, section?: 'risks') => void;
  handleToggleSaveRepo: (fullName: string) => void;
}

export function RepoLeadStoryCard({
  card,
  readRepoIds,
  savedRepoIds,
  compactMode,
  openScoreHelpKey,
  setOpenScoreHelpKey,
  handleOpenCard,
  handleToggleSaveRepo,
}: RepoLeadStoryCardProps) {
  const renderScoreButton = (c: PublicDigestRepoCard, sk: string) => (
    <ScoreHelpButton
      card={c}
      scopeKey={sk}
      openScoreHelpKey={openScoreHelpKey}
      setOpenScoreHelpKey={setOpenScoreHelpKey}
    />
  );
    const editorial = resolveEditorialV2(card);
    const novelty = noveltyLabelVi(card);
    const isRead = readRepoIds.has(card.full_name);
    const metricBits: string[] = [`★ ${card.stars.toLocaleString('en-US')}`];
    if (card.stars_1d > 0) metricBits.push(`+${card.stars_1d}`);
    if (card.has_analysis && card.fit_score !== null) metricBits.push(`Điểm ${card.fit_score}`);
    if (card.risk_flags.length > 0) metricBits.push(`${card.risk_flags.length} lưu ý`);

    return (
      <article
        key={`lead-${card.full_name}`}
        onClick={() => handleOpenCard(card)}
        className="pressable radar-transition-surface group border-b border-[var(--border-hairline)] pb-4 md:cursor-pointer md:space-y-3 md:pb-5"
      >
        {/* Mobile (< md): Single accessible button lead card above the fold */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenCard(card);
          }}
          className="block w-full space-y-2.5 text-left md:hidden"
        >
          <RepoThumbnail
            variant="hero"
            aspectClass="aspect-[16/9]"
            primaryUrl={card.preview_image_url}
            fallbackAvatarUrl={card.owner_avatar_url}
            fullName={card.full_name}
            priority
            viewTransitionName={`cover-${card.full_name.replace(/[^a-zA-Z0-9_-]/g, '-')}`}
          />
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
              <span
                aria-hidden="true"
                className="tnum font-bold text-[var(--accent-text)]"
              >
                1
              </span>
              <span>·</span>
              {!isRead && (
                <span
                  aria-hidden="true"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                />
              )}
              <span className="truncate font-medium">
                {card.novelty === 'new'
                  ? 'Mới'
                  : card.novelty === 'new_release'
                    ? 'Bản phát hành'
                    : translateArtifactType(card.artifact_type)}
              </span>
            </div>
            <h3 className="hero-card-title line-clamp-2 text-[var(--text-primary)]">
              {editorial.headline}
            </h3>
            {!compactMode && editorial.summary && (
              <p className="line-clamp-1 text-[14px] leading-snug text-[var(--text-secondary)]">
                {editorial.summary.replace(/[`*_#]/g, '')}
              </p>
            )}
            <div className="tnum flex items-center gap-1 truncate text-[12px] text-[var(--text-muted)]">
              <Star size={12} strokeWidth={1.75} className="shrink-0 opacity-80" aria-hidden="true" />
              <span className="truncate">{metricBits.join(' · ').replace(/^★\s*/, '')}</span>
            </div>
          </div>
        </button>

        {/* Tablet/Desktop (md+): Full Lead Story */}
        <div className="hidden space-y-3 md:block">
          <RepoThumbnail
            variant="hero"
            aspectClass="aspect-[16/9]"
            primaryUrl={card.preview_image_url}
            fallbackAvatarUrl={card.owner_avatar_url}
            fullName={card.full_name}
            priority
            viewTransitionName={`cover-${card.full_name.replace(/[^a-zA-Z0-9_-]/g, '-')}`}
          />

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
              <span aria-hidden="true" className="tnum font-bold text-[var(--accent-text)]">
                1
              </span>
              <span>·</span>
              {!isRead && (
                <span
                  aria-label="Chưa đọc"
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                />
              )}
              <span>{translateArtifactType(card.artifact_type)}</span>
              <span>·</span>
              <span className={novelty.isFresh ? 'text-[var(--sem-positive)]' : ''}>{novelty.label}</span>
              {card.rank > 0 && (
                <>
                  <span>·</span>
                  <span className="num-tabular">Hạng #{card.rank} Xu hướng</span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenCard(card);
              }}
              className="block w-full text-left text-[var(--text-primary)] group-hover:text-[var(--accent-text)]"
            >
              <h3 className="hero-card-title line-clamp-3 text-inherit">
                {editorial.headline}
              </h3>
            </button>

            {editorial.isV2 && (
              <div className="type-meta text-[var(--text-muted)]">{card.full_name}</div>
            )}

            {!compactMode && (
              <div
                className="radar-inline-prose type-body line-clamp-3 text-[var(--text-secondary)]"
                dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(editorial.summary) }}
              />
            )}

            <div className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--text-muted)]">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <Star size={12} strokeWidth={1.5} />
                  {card.stars.toLocaleString('en-US')}
                </span>
                <span className="num-tabular text-[var(--sem-positive)]">+{card.stars_1d}</span>

                {renderScoreButton(card, 'lead')}

                {(card.analyzed_date || card.updated_at || card.created_at) && (
                  <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                    Cập nhật{' '}
                    {(card.analyzed_date || (card.updated_at ?? card.created_at ?? '').slice(0, 10))
                      .slice(5)
                      .split('-')
                      .reverse()
                      .join('/')}
                  </span>
                )}

                {card.risk_flags.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenCard(card);
                    }}
                    className="inline-flex min-h-[28px] items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]"
                  >
                    <TriangleAlert size={11} strokeWidth={1.5} />
                    <span>{card.risk_flags.length} lưu ý</span>
                  </button>
                )}
              </div>

              <a
                href={card.github_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.stopPropagation();
                  trackSafe('open_github', { repo: card.full_name });
                }}
                aria-label={`Mở ${card.full_name} trên GitHub`}
                title="Mở trên GitHub"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] lg:h-7 lg:w-7"
              >
                <ExternalLink size={13} strokeWidth={1.5} />
              </a>
            </div>
          </div>
        </div>
      </article>
    );
}

