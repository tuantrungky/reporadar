import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  ExternalLink,
  Moon,
  Newspaper,
  Search,
  Star,
  Sun,
  TriangleAlert,
  X,
} from 'lucide-react';
import { ArticleDrawer } from './components/ArticleDrawer';
import { ReaderPreferences } from './components/ReaderPreferences';
import { RepoThumbnail } from './components/RepoThumbnail';
import { renderSafeInlineMarkdown } from './sanitize';
import type {
  EditionResponse,
  EditionsIndexResponse,
  PublicDigestEditionSummary,
  PublicDigestRepoCard,
  PublicDigestSnapshot,
  PublicNovelty,
} from './types';

type SourceFilter = 'all' | 'watchlist' | 'top10' | 'fit80' | 'analyzed';
type SortKey = 'editorial' | 'rank' | 'fit' | 'stars' | 'stars_1d' | 'stars_7d';

const SOURCE_PILLS: Array<{ key: SourceFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'watchlist', label: 'Watchlist' },
  { key: 'top10', label: 'Top 10 GoodAIList' },
  { key: 'fit80', label: 'Điểm > 80' },
  { key: 'analyzed', label: 'Có bài phân tích' },
];

const WEEKDAYS_VI = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

function formatEditorialDate(dateStr?: string): string {
  if (!dateStr) return 'Ấn bản mới nhất';
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const wd = WEEKDAYS_VI[d.getUTCDay()] ?? 'Hôm nay';
  return `${wd}, ${d.getUTCDate()} tháng ${d.getUTCMonth() + 1}, ${d.getUTCFullYear()}`;
}

function noveltyBadge(card: PublicDigestRepoCard) {
  const n: PublicNovelty = card.novelty;
  if (n === 'new_release') {
    return {
      label: card.latest_release_tag ? `Release ${card.latest_release_tag}` : 'Release mới',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  if (n === 'trending_streak') {
    return {
      label: `Trending ${card.streak_days} ngày`,
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (n === 'carried_over') {
    return {
      label: card.analyzed_date ? `Từ ${card.analyzed_date}` : 'Đọc lại tuần này',
      cls: 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-muted)]',
    };
  }
  return {
    label: 'Mới hôm nay',
    cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
  };
}

function scoreTone(score: number) {
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

function top10EditorialSpan(index: number, total: number): string {
  if (total === 1) return 'md:col-span-6 lg:col-span-12';
  if (total === 2) {
    return index === 0 ? 'md:col-span-3 lg:col-span-8' : 'md:col-span-3 lg:col-span-4';
  }
  if (index === 0) return 'md:col-span-6 lg:col-span-8 lg:row-span-2';
  if (index === 1 || index === 2) return 'md:col-span-3 lg:col-span-4';

  const rem = total - 3;
  const subIdx = index - 3;
  const mdSpan = rem % 2 === 1 && subIdx === rem - 1 ? 'md:col-span-6' : 'md:col-span-3';
  if (rem === 1) return `${mdSpan} lg:col-span-12`;
  if (rem === 2) return `${mdSpan} lg:col-span-6`;
  if (rem === 5) return `${mdSpan} ${subIdx < 2 ? 'lg:col-span-6' : 'lg:col-span-4'}`;
  if (rem === 7) return `${mdSpan} ${subIdx < 3 ? 'lg:col-span-4' : 'lg:col-span-3'}`;
  if (rem % 4 === 0) return `${mdSpan} lg:col-span-3`;
  return `${mdSpan} lg:col-span-4`;
}

function balancedGridSpan(index: number, total: number): string {
  if (total === 1) return 'md:col-span-6 lg:col-span-12';
  if (total === 2) return 'md:col-span-3 lg:col-span-6';
  if (total === 3) return 'md:col-span-2 lg:col-span-4';
  if (total === 4) return 'md:col-span-3 lg:col-span-3';
  if (total === 5) return index < 2 ? 'md:col-span-3 lg:col-span-6' : 'md:col-span-2 lg:col-span-4';
  const mdSpan = total % 2 === 1 && index === total - 1 ? 'md:col-span-6' : 'md:col-span-3';
  return `${mdSpan} lg:col-span-4`;
}

function sortCards(sortBy: Exclude<SortKey, 'editorial'>, sortOrder: 'asc' | 'desc') {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return (a: PublicDigestRepoCard, b: PublicDigestRepoCard) => {
    let diff = 0;
    if (sortBy === 'fit') diff = (a.fit_score ?? -1) - (b.fit_score ?? -1);
    else if (sortBy === 'rank') diff = a.rank - b.rank;
    else if (sortBy === 'stars') diff = a.stars - b.stars;
    else if (sortBy === 'stars_1d') diff = a.stars_1d - b.stars_1d;
    else if (sortBy === 'stars_7d') diff = a.stars_7d - b.stars_7d;
    if (diff !== 0) return diff * dir;
    return a.rank - b.rank;
  };
}

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('public-radar-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [editions, setEditions] = useState<PublicDigestEditionSummary[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    try {
      const d = new URLSearchParams(window.location.search).get('date');
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    } catch {
      // ignore
    }
    return 'latest';
  });
  const [snapshot, setSnapshot] = useState<PublicDigestSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerCard, setDrawerCard] = useState<PublicDigestRepoCard | null>(null);
  const [openedViaDeepLink, setOpenedViaDeepLink] = useState(false);
  const initialRepoOpenedRef = useRef(false);

  const handleOpenCard = useCallback((card: PublicDigestRepoCard) => {
    setOpenedViaDeepLink(false);
    setDrawerCard(card);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setDrawerCard(null);
    setOpenedViaDeepLink(false);
  }, []);

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [artifactType, setArtifactType] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('editorial');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.dataset.theme = theme;
    const themeColor = theme === 'dark' ? '#0f0f10' : '#f4f4f5';
    document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
      el.setAttribute('content', themeColor);
    });
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => root.classList.remove('theme-switching'));
    });
    try {
      localStorage.setItem('public-radar-theme', theme);
    } catch {
      // ignore
    }
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  const loadEdition = useCallback(async (dateParam: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = dateParam === 'latest' ? '' : `?date=${encodeURIComponent(dateParam)}`;
      const res = await fetch(`/api/edition${qs}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as EditionResponse;
      setSnapshot(data.edition);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được số báo.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch('/api/editions')
      .then((r) => r.json() as Promise<EditionsIndexResponse>)
      .then((idx) => setEditions(idx.editions ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadEdition(selectedDate);
  }, [loadEdition, selectedDate]);

  useEffect(() => {
    if (!snapshot || initialRepoOpenedRef.current) return;
    try {
      const repoParam = new URLSearchParams(window.location.search).get('repo')?.trim();
      if (!repoParam) return;
      const allCards = [
        ...snapshot.watchlist_items,
        ...snapshot.top10_goodailist,
        ...snapshot.featured_analyzed,
      ];
      const target =
        allCards.find(
          (c) => c.full_name.toLowerCase() === repoParam.toLowerCase() && Boolean(c.article),
        ) ?? allCards.find((c) => c.full_name.toLowerCase() === repoParam.toLowerCase());
      if (target) {
        initialRepoOpenedRef.current = true;
        setOpenedViaDeepLink(true);
        setDrawerCard(target);
      }
    } catch {
      // ignore
    }
  }, [snapshot]);

  const matchesFilters = useCallback(
    (card: PublicDigestRepoCard) => {
      if (artifactType && card.artifact_type !== artifactType) return false;
      if (sourceFilter === 'analyzed' && !card.has_analysis) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = `${card.full_name} ${card.description} ${card.tldr ?? ''} ${card.artifact_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [artifactType, searchQuery, sourceFilter],
  );

  const watchlist = useMemo(() => {
    if (!snapshot || sourceFilter === 'top10' || sourceFilter === 'fit80') return [];
    const sKey = sortBy === 'editorial' ? 'fit' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'desc' : sortOrder;
    return snapshot.watchlist_items.filter(matchesFilters).sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder, sourceFilter]);

  const top10 = useMemo(() => {
    if (!snapshot || sourceFilter === 'watchlist' || sourceFilter === 'fit80') return [];
    const sKey = sortBy === 'editorial' ? 'rank' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'asc' : sortOrder;
    return snapshot.top10_goodailist.filter(matchesFilters).sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder, sourceFilter]);

  const featured = useMemo(() => {
    if (!snapshot || sourceFilter === 'watchlist' || sourceFilter === 'top10') return [];
    const sKey = sortBy === 'editorial' ? 'fit' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'desc' : sortOrder;
    return snapshot.featured_analyzed.filter(matchesFilters).sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder, sourceFilter]);

  const renderCard = (
    card: PublicDigestRepoCard,
    span: string,
    isLead = false,
    priority = false,
  ) => {
    const badge = noveltyBadge(card);
    return (
      <article
        key={`${card.full_name}-${card.rank}`}
        className={`radar-transition-surface flex flex-col justify-between rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 hover:border-[var(--border-strong)] ${span}`}
      >
        <div className="space-y-3">
          {card.is_hero_image &&
            (card.article ? (
              <button
                type="button"
                onClick={() => handleOpenCard(card)}
                aria-label={`Đọc bài phân tích ${card.full_name}`}
                className="block w-full text-left"
              >
                <RepoThumbnail
                  variant="hero"
                  aspectClass={isLead ? 'aspect-[16/9]' : 'aspect-[16/10]'}
                  primaryUrl={card.preview_image_url}
                  fallbackAvatarUrl={card.owner_avatar_url}
                  fullName={card.full_name}
                  priority={priority}
                />
              </button>
            ) : (
              <RepoThumbnail
                variant="hero"
                aspectClass={isLead ? 'aspect-[16/9]' : 'aspect-[16/10]'}
                primaryUrl={card.preview_image_url}
                fallbackAvatarUrl={card.owner_avatar_url}
                fullName={card.full_name}
                priority={priority}
              />
            ))}

          <div className="flex items-start gap-3">
            {!card.is_hero_image &&
              (card.article ? (
                <button
                  type="button"
                  onClick={() => handleOpenCard(card)}
                  aria-label={`Đọc bài phân tích ${card.full_name}`}
                  className="shrink-0"
                >
                  <RepoThumbnail
                    variant="compact"
                    sizeClass={isLead ? 'h-16 w-16' : 'h-11 w-11'}
                    primaryUrl={card.preview_image_url}
                    fallbackAvatarUrl={card.owner_avatar_url}
                    fullName={card.full_name}
                    priority={priority}
                  />
                </button>
              ) : (
                <RepoThumbnail
                  variant="compact"
                  sizeClass={isLead ? 'h-16 w-16' : 'h-11 w-11'}
                  primaryUrl={card.preview_image_url}
                  fallbackAvatarUrl={card.owner_avatar_url}
                  fullName={card.full_name}
                  priority={priority}
                />
              ))}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {card.rank > 0 && (
                  <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                    #{card.rank}
                  </span>
                )}
                <span className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                  {badge.label}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">{card.artifact_type}</span>
              </div>

              {card.article ? (
                <button
                  type="button"
                  onClick={() => handleOpenCard(card)}
                  className="mt-1 block w-full min-w-0 text-left hover:text-[var(--accent-text)]"
                >
                  <h3 className={`truncate font-semibold text-inherit ${isLead ? 'text-[18px]' : 'text-[14px]'}`}>
                    {card.full_name}
                  </h3>
                </button>
              ) : (
                <h3 className={`mt-1 truncate font-semibold text-[var(--text-primary)] ${isLead ? 'text-[18px]' : 'text-[14px]'}`}>
                  {card.full_name}
                </h3>
              )}

              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
                <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-secondary)]">
                  <Star size={12} strokeWidth={1.5} />
                  {card.stars.toLocaleString('en-US')}
                </span>
                <span className="num-tabular text-[var(--sem-positive)]">+{card.stars_1d} (1d)</span>
                <span className="num-tabular">+{card.stars_7d} (7d)</span>
              </div>
            </div>

            {card.has_analysis && card.fit_score !== null && (
              <div className="shrink-0 text-right">
                <div className={`num-tabular font-semibold leading-none ${isLead ? 'text-[22px]' : 'text-[18px]'} ${scoreTone(card.fit_score)}`}>
                  {card.fit_score}
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-muted)]">Fit Score</div>
              </div>
            )}
          </div>

          <div
            className={`radar-inline-prose text-[13px] leading-[1.55] text-[var(--text-secondary)] ${
              isLead ? 'line-clamp-5' : 'line-clamp-3'
            }`}
            dangerouslySetInnerHTML={{
              __html: renderSafeInlineMarkdown(
                card.has_analysis && card.tldr ? card.tldr : card.description || 'Chưa có mô tả.',
              ),
            }}
          />

          {(card.compatibility_tags.length > 0 || card.risk_flags.length > 0) && (
            <div className="flex flex-wrap gap-1">
              {card.compatibility_tags.slice(0, isLead ? 6 : 4).map((tag) => (
                <span
                  key={tag}
                  className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                >
                  {tag}
                </span>
              ))}
              {card.risk_flags.map((flag) => (
                <span
                  key={flag}
                  className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-1.5 py-0.5 text-[11px] text-[var(--sem-danger)]"
                >
                  <TriangleAlert size={11} strokeWidth={1.5} />
                  {flag}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
          {card.article && (
            <button
              type="button"
              onClick={() => handleOpenCard(card)}
              className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
            >
              <BookOpen size={14} strokeWidth={1.5} />
              <span>Đọc bài phân tích</span>
            </button>
          )}

          <a
            href={card.github_url}
            target="_blank"
            rel="noopener noreferrer"
            className="radar-transition-surface ml-auto inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink size={14} strokeWidth={1.5} />
            <span>GitHub</span>
          </a>
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 flex min-h-[52px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
        <div className="flex items-center gap-2.5">
          <Newspaper size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            Báo sáng Công nghệ
          </span>
          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
            Public Edition
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="edition-select" className="hidden text-[12px] text-[var(--text-muted)] sm:inline">
            Số báo:
          </label>
          <select
            id="edition-select"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="num-tabular h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
          >
            <option value="latest">Mới nhất</option>
            {editions.map((ed) => (
              <option key={ed.date} value={ed.date}>
                {ed.date} ({ed.top10_analyzed_count}/10 AI)
              </option>
            ))}
          </select>

          <ReaderPreferences />

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            className="radar-transition-surface inline-flex h-10 sm:h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {theme === 'dark' ? <Sun size={15} strokeWidth={1.5} /> : <Moon size={15} strokeWidth={1.5} />}
            <span className="hidden sm:inline">{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-5">
        {loading && !snapshot ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center text-[13px] text-[var(--text-muted)]">
            Đang tải số báo mới nhất…
          </div>
        ) : errorMsg ? (
          <div className="rounded-[12px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] p-4 text-[13px] text-[var(--sem-danger)]">
            {errorMsg}
          </div>
        ) : !snapshot ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center text-[13px] text-[var(--text-secondary)]">
            Chưa có số báo nào được xuất bản lên Vercel Blob. Hãy chạy xuất bản từ máy chủ Radar nội bộ.
          </div>
        ) : (
          <>
            {/* Compact Editorial Masthead */}
            <header className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h1 className="text-[18px] sm:text-[20px] font-semibold leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
                    Báo sáng Công nghệ
                  </h1>
                  <span
                    title={`Lịch cập nhật: ${snapshot.schedule_times.join(', ')} · Nguồn: ${snapshot.source_summary}`}
                    className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)]"
                  >
                    <Calendar size={13} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                    <span>{formatEditorialDate(snapshot.edition_date)}</span>
                  </span>
                </div>

                <div className="num-tabular inline-flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]">
                  <span>Watchlist {snapshot.stats.watchlist_count}</span>
                  <span className="text-[var(--text-muted)]">|</span>
                  <span className="text-[var(--accent-text)]">Top 10 {snapshot.stats.top10_analyzed_count}/10</span>
                  <span className="text-[var(--text-muted)]">|</span>
                  <span className="text-[var(--sem-positive)]">Fit&gt;80 {snapshot.stats.fit_high_count}</span>
                </div>
              </div>

              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
                {SOURCE_PILLS.map((pill) => {
                  const active = sourceFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setSourceFilter(pill.key)}
                      className={`radar-transition-surface h-10 sm:h-8 shrink-0 whitespace-nowrap rounded-[6px] border px-2.5 text-[12px] font-medium ${
                        active
                          ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                          : 'border-transparent bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <div className="relative w-full sm:w-[220px]">
                  <Search
                    size={14}
                    strokeWidth={1.5}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm repo, tóm tắt"
                    aria-label="Tìm trong Báo sáng"
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-7 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa từ khóa"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    >
                      <X size={14} strokeWidth={1.5} />
                    </button>
                  )}
                </div>

                <select
                  value={artifactType}
                  onChange={(e) => setArtifactType(e.target.value)}
                  aria-label="Lọc Artifact Type"
                  className="h-10 sm:h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
                >
                  <option value="">Artifact Type: Tất cả</option>
                  {snapshot.facets.artifact_types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-1.5 sm:ml-auto">
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      const next = e.target.value as SortKey;
                      setSortBy(next);
                      setSortOrder(next === 'rank' ? 'asc' : 'desc');
                    }}
                    aria-label="Sắp xếp theo"
                    className="h-10 sm:h-8 flex-1 sm:flex-none rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-secondary)]"
                  >
                    <option value="editorial">Thứ tự biên tập</option>
                    <option value="rank">Thứ hạng #</option>
                    <option value="fit">Điểm Fit</option>
                    <option value="stars">Stars</option>
                    <option value="stars_1d">Tăng trưởng +1d</option>
                    <option value="stars_7d">Tăng trưởng +7d</option>
                  </select>

                  {sortBy !== 'editorial' && (
                    <button
                      type="button"
                      onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                      aria-label="Đổi chiều sắp xếp"
                      className="radar-transition-surface inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      {sortOrder === 'desc' ? (
                        <ArrowDown size={15} strokeWidth={1.5} />
                      ) : (
                        <ArrowUp size={15} strokeWidth={1.5} />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </header>

            {/* 1. Watchlist */}
            {sourceFilter !== 'top10' && sourceFilter !== 'fit80' && (
              <section aria-label="Watchlist của bạn" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Watchlist của bạn</h2>
                  <span className="num-tabular text-[12px] text-[var(--text-muted)]">{watchlist.length} repo</span>
                </div>
                {watchlist.length === 0 ? (
                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 text-[13px] text-[var(--text-muted)]">
                    Không có repo Watchlist khớp bộ lọc hiện tại.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
                    {watchlist.map((c, idx) => renderCard(c, balancedGridSpan(idx, watchlist.length), false, idx === 0))}
                  </div>
                )}
              </section>
            )}

            {/* 2. Top 10 GoodAIList */}
            {sourceFilter !== 'watchlist' && sourceFilter !== 'fit80' && (
              <section aria-label="Top 10 GoodAIList" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Top 10 GoodAIList</h2>
                  <span className="num-tabular text-[12px] text-[var(--text-muted)]">{top10.length} repo</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
                  {top10.map((c, idx) =>
                    renderCard(
                      c,
                      top10EditorialSpan(idx, top10.length),
                      idx === 0 && top10.length >= 2,
                      idx === 0,
                    ),
                  )}
                </div>
              </section>
            )}

            {/* 3. Điểm nổi bật (Fit > 80) */}
            {sourceFilter !== 'watchlist' && sourceFilter !== 'top10' && (
              <section aria-label="Điểm nổi bật Fit trên 80" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">Điểm nổi bật (Fit &gt; 80)</h2>
                  <span className="num-tabular text-[12px] text-[var(--text-muted)]">{featured.length} repo</span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-6 lg:grid-cols-12">
                  {featured.map((c, idx) => renderCard(c, balancedGridSpan(idx, featured.length), false, false))}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <ArticleDrawer
        card={drawerCard}
        editionDate={snapshot?.edition_date}
        isDeepLink={openedViaDeepLink}
        onClose={handleCloseDrawer}
      />
    </div>
  );
}
