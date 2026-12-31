import { useState } from 'react';
import { BookOpenCheck, Bookmark, Check, Clock, ExternalLink, EyeOff, MessageSquare, MoreHorizontal, Play, Trash2, TriangleAlert } from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import { SafeMediaImage } from './SafeMediaImage';
import {
  detectCommentsPlatform,
  resolveTrustBadgeMeta,
} from '../utils/newsMeta';
import type { NewsClusterItem, NewsClusterStatus, NewsRegion } from '../types';

export function formatUpdatedAtVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function isSafeYoutubeNocookieEmbed(url: string | null): url is string {
  return typeof url === 'string' && /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url);
}


function YoutubeLiteFacade({
  embedUrl,
  thumbUrl,
  title,
  priority = false,
}: {
  embedUrl: string;
  thumbUrl: string | null;
  title: string;
  priority?: boolean;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      >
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
      onClick={(e) => {
        e.stopPropagation();
        setPlaying(true);
      }}
      aria-label={`Phát video: ${title}`}
      className="group relative block aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={title}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[12px] text-[var(--text-muted)]">
          Video YouTube
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-[var(--bg-overlay)] opacity-90 group-hover:opacity-100">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]">
          <Play size={18} strokeWidth={1.5} />
        </span>
      </span>
    </button>
  );
}


export interface NewsClusterListProps {
  pagedItems: NewsClusterItem[];
  layoutMode: 'msn' | 'list';
  page: number;
  region: NewsRegion;
  interestOnly: boolean;
  selectedIds: Set<string>;
  busyId: string | null;
  bulkBusy: boolean;
  isBulkTaskRunning: boolean;
  interestBusyId: string | null;
  tagFilter: string;
  needsRefresh: (item: NewsClusterItem) => boolean;
  toggleSelectRow: (id: string) => void;
  setDeepDiveError: (err: string | null) => void;
  setDrawerInitialScroll: (target: 'comments' | 'chat' | null) => void;
  setDrawerClusterId: (id: string | null) => void;
  setTagFilter: (updater: string | ((prev: string) => string)) => void;
  handleModerate: (id: string, nextStatus: NewsClusterStatus) => void | Promise<void>;
  handleToggleInterest: (id: string, nextValue: boolean) => void | Promise<void>;
  handleDeleteCluster: (id: string, headline?: string) => void | Promise<void>;
}

export function NewsClusterList({
  pagedItems,
  layoutMode,
  page,
  region,
  interestOnly,
  selectedIds,
  busyId,
  bulkBusy,
  isBulkTaskRunning,
  interestBusyId,
  tagFilter,
  needsRefresh,
  toggleSelectRow,
  setDeepDiveError,
  setDrawerInitialScroll,
  setDrawerClusterId,
  setTagFilter,
  handleModerate,
  handleToggleInterest,
  handleDeleteCluster,
}: NewsClusterListProps) {
  return (
          <div
            className={
              layoutMode === 'msn'
                ? 'grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'
                : 'divide-y divide-[var(--border-hairline)]'
            }
          >
            {pagedItems.map((item, idx) => {
              const badge = resolveTrustBadgeMeta(item);
              const commentsPlatform = detectCommentsPlatform(item.source_links);
              const hasVideo =
                item.primary_media_type === 'video' && isSafeYoutubeNocookieEmbed(item.video_embed_url);
              const isBusy = busyId === item.id;
              const isFirst = idx === 0;
              const isSelected = selectedIds.has(item.id);

              if (layoutMode === 'msn') {
                const isHeroLead = page === 1 && pagedItems.length >= 3 && idx === 0;
                return (
                  <article
                    key={item.id}
                    onClick={() => {
                      setDeepDiveError(null);
                      setDrawerInitialScroll(null);
                      setDrawerClusterId(item.id);
                    }}
                    className={`radar-transition-surface group flex cursor-pointer flex-col overflow-hidden rounded-[10px] border bg-[var(--bg-card)] hover:border-[var(--accent-border)] ${
                      isSelected ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]' : 'border-[var(--border-hairline)]'
                    } ${isHeroLead ? 'md:col-span-2 xl:col-span-2' : ''}`}
                  >
                    {(hasVideo || item.hero_image_url) && (
                      <div className="relative w-full shrink-0 overflow-hidden bg-[var(--bg-surface)]">
                        {hasVideo && item.video_embed_url ? (
                          <YoutubeLiteFacade
                            embedUrl={item.video_embed_url}
                            thumbUrl={item.hero_image_url}
                            title={item.headline_vi}
                            priority={isFirst}
                          />
                        ) : item.hero_image_url ? (
                          <SafeMediaImage
                            src={item.hero_image_url}
                            alt={item.headline_vi}
                            sourceLabel={item.source_links[0]?.source_name}
                            loading={idx < 3 ? 'eager' : 'lazy'}
                            containerClassName={`w-full ${
                              isHeroLead ? 'aspect-[16/9] max-h-[260px]' : 'aspect-[16/9] max-h-[168px]'
                            }`}
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                      </div>
                    )}

                    <div className="flex flex-1 flex-col gap-2 p-3">
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Chọn ${item.headline_vi}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelectRow(item.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          {item.region !== 'vn' && (
                            <span className={`rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                              {badge.label}
                            </span>
                          )}
                          {item.source_links[0]?.source_name && (
                            <span className="truncate font-medium text-[var(--text-secondary)]">
                              {item.source_links[0].source_name}
                            </span>
                          )}
                          {item.region !== 'vn' && (
                            <span className="num-tabular font-medium text-[var(--accent-text)]">
                              {item.importance_score}đ
                            </span>
                          )}
                          <span className="num-tabular">{formatUpdatedAtVi(item.updated_at)}</span>
                        </div>
                      </div>

                      <h2
                        className={`line-clamp-2 font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)] ${
                          isHeroLead ? 'text-[18px]' : 'text-[14.5px]'
                        }`}
                      >
                        {item.headline_vi}
                      </h2>

                      <p
                        className={`text-[12.5px] leading-relaxed text-[var(--text-secondary)] ${
                          isHeroLead ? 'line-clamp-3' : 'line-clamp-2'
                        }`}
                      >
                        {item.summary_vi}
                      </p>

                      {needsRefresh(item) && (
                        <span className="inline-flex w-fit items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--sem-warning)]">
                          <TriangleAlert size={10} />
                          <span>Cần làm lại</span>
                        </span>
                      )}

                      <div
                        className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] pt-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            disabled={interestBusyId === item.id || isBusy || bulkBusy || isBulkTaskRunning}
                            aria-pressed={Boolean(item.is_interest)}
                            onClick={() => void handleToggleInterest(item.id, !item.is_interest)}
                            aria-label={item.is_interest ? 'Bỏ quan tâm' : 'Đánh dấu quan tâm'}
                            className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium disabled:opacity-50 ${
                              item.is_interest
                                ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Bookmark size={12} className={item.is_interest ? 'fill-current' : ''} />
                          </button>

                          {commentsPlatform && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeepDiveError(null);
                                setDrawerInitialScroll('comments');
                                setDrawerClusterId(item.id);
                              }}
                              aria-label="Mở bình luận"
                              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                            >
                              <MessageSquare size={12} />
                              {item.comments && item.comments.length > 0 && (
                                <span className="num-tabular">{item.comments.length}</span>
                              )}
                            </button>
                          )}

                          {item.status !== 'published' && (
                            <button
                              type="button"
                              disabled={isBusy || bulkBusy || isBulkTaskRunning}
                              onClick={() => void handleModerate(item.id, 'published')}
                              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2 text-[11px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
                            >
                              <Check size={12} />
                              <span>Duyệt</span>
                            </button>
                          )}
                        </div>

                        <ActionMenu
                          size="sm"
                          hideChevron
                          ariaLabel="Thao tác khác"
                          icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                          disabled={isBusy || bulkBusy || isBulkTaskRunning}
                          items={[
                            ...(item.status !== 'pending'
                              ? [
                                  {
                                    key: 'pending',
                                    label: 'Chuyển Chờ duyệt',
                                    icon: <Clock size={13} strokeWidth={1.5} />,
                                    onSelect: () => void handleModerate(item.id, 'pending'),
                                  },
                                ]
                              : []),
                            ...(item.status !== 'hidden'
                              ? [
                                  {
                                    key: 'hide',
                                    label: 'Ẩn nhanh',
                                    icon: <EyeOff size={13} strokeWidth={1.5} />,
                                    danger: true,
                                    onSelect: () => void handleModerate(item.id, 'hidden'),
                                  },
                                ]
                              : []),
                            ...(interestOnly
                              ? [
                                  {
                                    key: 'delete',
                                    label: 'Xóa vĩnh viễn',
                                    icon: <Trash2 size={13} strokeWidth={1.5} />,
                                    danger: true,
                                    separatorBefore: true,
                                    onSelect: () =>
                                      void handleDeleteCluster(item.id, item.headline_vi),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                    </div>
                  </article>
                );
              }

              return (
                <article
                  key={item.id}
                  onClick={() => {
                    setDeepDiveError(null);
                    setDrawerInitialScroll(null);
                    setDrawerClusterId(item.id);
                  }}
                  className="radar-transition-surface group cursor-pointer space-y-2.5 py-4 first:pt-2 hover:bg-[var(--bg-surface)]/50"
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      aria-label={`Chọn ${item.headline_vi}`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleSelectRow(item.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="type-meta flex flex-wrap items-center gap-1.5 text-[var(--text-muted)]">
                        {item.region !== 'vn' && (
                          <>
                            <span
                              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                              {item.category}
                            </span>
                          </>
                        )}
                        {item.source_links[0]?.source_name && (
                          <span className="font-medium text-[var(--text-secondary)]">
                            {item.source_links[0].source_name}
                          </span>
                        )}
                        {item.source_links[0]?.author && (
                          <span>Tác giả: {item.source_links[0].author}</span>
                        )}
                        {item.vn_gap_estimate !== null && item.region !== 'vn' && (
                          <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            Chưa nóng ở VN (ước lượng {item.vn_gap_estimate})
                          </span>
                        )}
                        {needsRefresh(item) && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]">
                            <TriangleAlert size={11} strokeWidth={1.5} />
                            <span>Cần làm lại</span>
                          </span>
                        )}
                        {item.region !== 'vn' && item.deep_analysis && (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-positive)]">
                            <BookOpenCheck size={11} strokeWidth={1.5} />
                            <span>
                              Đã tìm hiểu sâu ({item.deep_analysis.engine === 'strata' ? 'Strata' : 'Dự phòng'})
                            </span>
                          </span>
                        )}
                        {item.region !== 'vn' && (
                          <span className="num-tabular">
                            Điểm {item.importance_score}
                          </span>
                        )}
                        <span className="num-tabular">
                          Cập nhật lúc {formatUpdatedAtVi(item.updated_at)}
                        </span>
                      </div>

                      <h2 className="type-title font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                        {item.headline_vi}
                      </h2>

                      <p className="type-body text-[var(--text-secondary)]">
                        {item.summary_vi}
                      </p>

                      {item.tags && item.tags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {item.tags.slice(0, 4).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTagFilter((prev) => (prev === tag ? '' : tag));
                              }}
                              className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                                tagFilter === tag
                                  ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              #{tag}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.region !== 'vn' && item.takeaway_vi && (
                        <p className="type-small text-[var(--text-primary)]">
                          <span className="font-medium text-[var(--accent-text)]">Điểm cần biết: </span>
                          {item.takeaway_vi}
                        </p>
                      )}

                      {hasVideo && item.video_embed_url && (
                        <div className="max-w-xl pt-1">
                          <YoutubeLiteFacade
                            embedUrl={item.video_embed_url}
                            thumbUrl={item.hero_image_url}
                            title={item.headline_vi}
                            priority={isFirst}
                          />
                        </div>
                      )}

                      {!hasVideo && item.hero_image_url && (
                        <div className="pt-1">
                          <SafeMediaImage
                            src={item.hero_image_url}
                            alt={item.headline_vi}
                            sourceLabel={item.source_links[0]?.source_name}
                            loading={isFirst ? 'eager' : 'lazy'}
                            fetchPriority={isFirst ? 'high' : undefined}
                            containerClassName="aspect-[16/9] max-h-56 w-full max-w-md rounded-[8px] border border-[var(--border-hairline)]"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
                        <div className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
                          <span>Bài do AI tổng hợp</span>
                          {item.source_links.slice(0, 3).map((link) => (
                            <a
                              key={link.url}
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                            >
                              <span className="max-w-[180px] truncate">{link.title}</span>
                              <ExternalLink size={11} strokeWidth={1.5} />
                            </a>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={interestBusyId === item.id || isBusy || bulkBusy || isBulkTaskRunning}
                            aria-pressed={Boolean(item.is_interest)}
                            onClick={() => void handleToggleInterest(item.id, !item.is_interest)}
                            className={`radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50 ${
                              item.is_interest
                                ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <Bookmark
                              size={13}
                              strokeWidth={1.5}
                              className={item.is_interest ? 'fill-current' : ''}
                            />
                            <span>{item.is_interest ? 'Đã quan tâm' : 'Quan tâm'}</span>
                          </button>

                          {commentsPlatform && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeepDiveError(null);
                                setDrawerInitialScroll('comments');
                                setDrawerClusterId(item.id);
                              }}
                              className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                            >
                              <MessageSquare size={13} strokeWidth={1.5} />
                              <span>
                                Comment
                                {item.comments && item.comments.length > 0
                                  ? ` (${item.comments.length})`
                                  : ''}
                              </span>
                            </button>
                          )}

                          {item.status !== 'published' && (
                            <button
                              type="button"
                              disabled={isBusy || bulkBusy || isBulkTaskRunning}
                              onClick={() => void handleModerate(item.id, 'published')}
                              className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-positive)] hover:opacity-90 disabled:opacity-50"
                            >
                              <Check size={13} strokeWidth={1.5} />
                              <span>Duyệt &amp; đăng</span>
                            </button>
                          )}

                          <ActionMenu
                            size="sm"
                            hideChevron
                            ariaLabel="Thao tác khác"
                            icon={<MoreHorizontal size={14} strokeWidth={1.75} />}
                            disabled={isBusy || bulkBusy || isBulkTaskRunning}
                            items={[
                              ...(item.status !== 'pending'
                                ? [
                                    {
                                      key: 'pending',
                                      label: 'Chuyển Chờ duyệt',
                                      icon: <Clock size={13} strokeWidth={1.5} />,
                                      onSelect: () => void handleModerate(item.id, 'pending'),
                                    },
                                  ]
                                : []),
                              ...(item.status !== 'hidden'
                                ? [
                                    {
                                      key: 'hide',
                                      label: 'Ẩn nhanh',
                                      icon: <EyeOff size={13} strokeWidth={1.5} />,
                                      danger: true,
                                      onSelect: () => void handleModerate(item.id, 'hidden'),
                                    },
                                  ]
                                : []),
                              ...(interestOnly
                                ? [
                                    {
                                      key: 'delete',
                                      label: 'Xóa vĩnh viễn',
                                      icon: <Trash2 size={13} strokeWidth={1.5} />,
                                      danger: true,
                                      separatorBefore: true,
                                      onSelect: () =>
                                        void handleDeleteCluster(item.id, item.headline_vi),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
  );
}
