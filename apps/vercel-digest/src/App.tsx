import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  HelpCircle,
  Search,
  SlidersHorizontal,
  Star,
  TriangleAlert,
  X,
} from 'lucide-react';
import { BrandLogo } from './components/BrandLogo';
import { Analytics } from '@vercel/analytics/react';
import { trackSafe } from './analytics';
import { useBackExitGuard } from './hooks/useBackExitGuard';
import { ArticleDrawer } from './components/ArticleDrawer';
import { BackToTopButton } from './components/BackToTopButton';
import { HorizontalScrollStrip } from './components/HorizontalScrollStrip';
import { HotNewsTicker, type TickerItem } from './components/HotNewsTicker';
import { NewsTab } from './components/NewsTab';
import {
  PaginationBar,
  persistPageSize,
  readStoredPageSize,
  type PageSizeOption,
} from './components/PaginationBar';
import { ReaderPreferences } from './components/ReaderPreferences';
import { RepoThumbnail } from './components/RepoThumbnail';
import { SiteFooter } from './components/SiteFooter';
import { ThemePicker } from './components/ThemePicker';
import { UtilityWidgetsBar } from './components/UtilityWidgetsBar';
import { buildMorningFilteredList, normalizeVi } from './lib/search';
import {
  WeeklyInfographicBanner,
  WeeklyInfographicDrawer,
  buildVercelWeeklySnapshot,
  fetchRemoteWeeklySnapshot,
  type WeeklyInfographicSnapshot,
} from './components/weekly';
import {
  formatCompactDateVi,
  loadReadRepoIds,
  loadSavedNewsIds,
  loadSavedRepoIds,
  noveltyLabelVi,
  persistReadRepoId,
  pickMorningFiveStories,
  resolveEditorialV2,
  toggleSavedNewsId,
  toggleSavedRepoId,
  translateArtifactType,
} from './editorial';
import { renderSafeInlineMarkdown } from './sanitize';
import type {
  EditionResponse,
  EditionsIndexResponse,
  PublicDigestEditionSummary,
  PublicDigestRepoCard,
  PublicDigestSnapshot,
} from './types';

type RootView = 'repo' | 'news' | 'vn' | 'interests';
type FeedTab = 'morning' | 'watchlist' | 'top10' | 'featured';
type SortKey = 'editorial' | 'newest' | 'fit' | 'rank' | 'stars' | 'stars_1d' | 'stars_7d';

const VALID_FEED_TABS: readonly FeedTab[] = ['morning', 'watchlist', 'top10', 'featured'];

function scoreTone(score: number): string {
  if (score >= 80) return 'text-[var(--sem-positive)]';
  if (score >= 60) return 'text-[var(--accent-text)]';
  return 'text-[var(--text-muted)]';
}

function noveltyOrderScore(card: PublicDigestRepoCard): number {
  if (card.novelty === 'new_release') return 4;
  if (card.novelty === 'new') return 3;
  if (card.novelty === 'trending_streak') return 2;
  return 1;
}

function sortCards(sortBy: Exclude<SortKey, 'editorial'>, sortOrder: 'asc' | 'desc') {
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

export function App() {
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
  const [isNotFound, setIsNotFound] = useState<boolean>(() => {
    try {
      const p = window.location.pathname;
      return p !== '/' && p !== '/index.html';
    } catch {
      return false;
    }
  });
  const [snapshot, setSnapshot] = useState<PublicDigestSnapshot | null>(null);
  const [resolvedDate, setResolvedDate] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const editionSeqRef = useRef(0);
  const editionAbortRef = useRef<AbortController | null>(null);

  const [drawerCard, setDrawerCard] = useState<PublicDigestRepoCard | null>(null);
  const [openedViaDeepLink, setOpenedViaDeepLink] = useState(false);
  const initialRepoOpenedRef = useRef(false);
  const handleCloseDrawerRef = useRef<() => void>(() => {});

  const [readRepoIds, setReadRepoIds] = useState<Set<string>>(loadReadRepoIds);
  const [savedRepoIds, setSavedRepoIds] = useState<Set<string>>(loadSavedRepoIds);
  const [savedNewsIds, setSavedNewsIds] = useState<Set<string>>(loadSavedNewsIds);
  const [rootView, setRootView] = useState<RootView>(() => {
    try {
      const v = new URLSearchParams(window.location.search).get('view');
      if (v === 'vn') return 'vn';
      if (v === 'news') return 'news';
      if (v === 'interests') return 'interests';
      return 'repo';
    } catch {
      return 'repo';
    }
  });
  const [focusNewsId, setFocusNewsId] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('tin')?.trim() || null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState<FeedTab>(() => {
    try {
      const f = new URLSearchParams(window.location.search).get('filter');
      if (VALID_FEED_TABS.includes(f as FeedTab)) return f as FeedTab;
    } catch {
      // ignore
    }
    return 'morning';
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [artifactType, setArtifactType] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('type')?.trim() || '';
    } catch {
      return '';
    }
  });
  const [searchQuery, setSearchQuery] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });
  const [sortBy, setSortBy] = useState<SortKey>(() => {
    try {
      const s = new URLSearchParams(window.location.search).get('sort');
      if (s === 'fit' || s === 'rank' || s === 'stars' || s === 'stars_1d' || s === 'stars_7d' || s === 'newest' || s === 'editorial') {
        return s;
      }
    } catch {
      // ignore
    }
    return 'editorial';
  });
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [pageSize, setPageSize] = useState<PageSizeOption>(readStoredPageSize);
  const [page, setPage] = useState(1);
  const [openScoreHelpKey, setOpenScoreHelpKey] = useState<string | null>(null);
  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const [remoteWeekly, setRemoteWeekly] = useState<WeeklyInfographicSnapshot | null>(null);
  const [hotNewsRaw, setHotNewsRaw] = useState<TickerItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchRemoteWeeklySnapshot().then((s) => {
      if (!cancelled && s) setRemoteWeekly(s);
    });
    void fetch('/api/news?date=latest')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { news?: { clusters?: Array<{ id: string; region?: string; headline_vi: string; importance_score?: number; updated_at: string; source_links?: Array<{ source_name?: string }> }> } } | null) => {
        if (cancelled) return;
        const clusters = data?.news?.clusters ?? [];
        const sorted = [...clusters]
          .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
          .slice(0, 5);
        setHotNewsRaw(
          sorted.map((c) => ({
            id: c.id,
            kind: 'news',
            region: c.region === 'vn' ? 'vn' : 'intl',
            title: c.headline_vi,
            source: c.source_links?.[0]?.source_name || (c.region === 'vn' ? 'Việt Nam' : 'Quốc tế'),
            score: typeof c.importance_score === 'number' ? c.importance_score : null,
            updated_at: c.updated_at,
          })),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const hotTickerItems = useMemo<TickerItem[]>(() => {
    if (hotNewsRaw.length >= 3) return hotNewsRaw;
    const extraRepos: TickerItem[] = (snapshot?.top10_goodailist ?? []).slice(0, Math.max(0, 5 - hotNewsRaw.length)).map((r) => ({
      id: r.full_name,
      kind: 'repo',
      region: 'repo',
      title: `${r.full_name}${r.tldr ? ` — ${r.tldr}` : ''}`.slice(0, 120),
      source: r.stars_1d > 0 ? `+${r.stars_1d} ★` : 'Repo',
      score: r.fit_score ?? null,
      updated_at: r.updated_at || snapshot?.edition_date || '',
    }));
    return [...hotNewsRaw, ...extraRepos].slice(0, 5);
  }, [hotNewsRaw, snapshot]);

  const repoWeeklySnapshot = useMemo(() => {
    if (remoteWeekly) return remoteWeekly;
    if (!snapshot) return null;
    return buildVercelWeeklySnapshot(snapshot, null);
  }, [remoteWeekly, snapshot]);

  const exitGuard = useBackExitGuard({
    hasOpenOverlay: Boolean(drawerCard || focusNewsId || weeklyOpen),
    onCloseOverlay: () => {
      if (weeklyOpen) {
        setWeeklyOpen(false);
      } else if (drawerCard) {
        handleCloseDrawerRef.current();
      } else {
        setFocusNewsId(null);
      }
    },
  });

  const filterWrapRef = useRef<HTMLDivElement | null>(null);

  const markRead = useCallback((fullName: string) => {
    setReadRepoIds((prev) => persistReadRepoId(prev, fullName));
  }, []);

  const handleToggleSaveRepo = useCallback((fullName: string) => {
    setSavedRepoIds((prev) => toggleSavedRepoId(prev, fullName));
  }, []);

  const handleToggleSaveNews = useCallback((id: string) => {
    setSavedNewsIds((prev) => toggleSavedNewsId(prev, id));
  }, []);

  const handleOpenCard = useCallback(
    (card: PublicDigestRepoCard) => {
      setOpenedViaDeepLink(false);
      setOpenScoreHelpKey(null);
      markRead(card.full_name);
      trackSafe('read_article', { repo: card.full_name, source: card.novelty });
      setDrawerCard(card);
    },
    [markRead],
  );

  const handleCloseDrawer = useCallback(() => {
    setDrawerCard(null);
    setOpenedViaDeepLink(false);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('repo')) {
        url.searchParams.delete('repo');
        const nextSearch = url.searchParams.toString();
        const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // ignore
    }
  }, []);
  handleCloseDrawerRef.current = handleCloseDrawer;

  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (rootView === 'news' || rootView === 'vn' || rootView === 'interests') {
        url.searchParams.set('view', rootView);
        url.searchParams.delete('filter');
        if (rootView !== 'interests') {
          url.searchParams.delete('repo');
        }
        // Note: `tin` query param is owned exclusively by useDrawerBackTrap.
      } else {
        url.searchParams.delete('view');
        url.searchParams.delete('tin');
        if (activeTab === 'morning') {
          url.searchParams.delete('filter');
        } else {
          url.searchParams.set('filter', activeTab);
        }
      }
      if (selectedDate === 'latest') {
        url.searchParams.delete('date');
      } else {
        url.searchParams.set('date', selectedDate);
      }
      const nextSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // ignore
    }
  }, [activeTab, rootView, selectedDate]);

  useEffect(() => {
    if (!filterOpen && !openScoreHelpKey) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (filterOpen && filterWrapRef.current && target && !filterWrapRef.current.contains(target)) {
        setFilterOpen(false);
      }
      if (openScoreHelpKey && target && !target.closest('[data-score-popover]')) {
        setOpenScoreHelpKey(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilterOpen(false);
        setOpenScoreHelpKey(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filterOpen, openScoreHelpKey]);

  useEffect(() => {
    if (!isNotFound) return;
    let meta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const prev = meta?.getAttribute('content') ?? null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'noindex, nofollow');
    return () => {
      if (meta && prev !== null) meta.setAttribute('content', prev);
    };
  }, [isNotFound]);

  useEffect(() => {
    if (isNotFound) return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (rootView !== 'repo') params.set('view', rootView);
      else params.delete('view');

      if (selectedDate !== 'latest') params.set('date', selectedDate);
      else params.delete('date');

      if (rootView === 'repo' && activeTab !== 'morning') params.set('filter', activeTab);
      else params.delete('filter');

      const q = searchQuery.trim();
      if (rootView === 'repo' && q) params.set('q', q);
      else params.delete('q');

      if (rootView === 'repo' && artifactType) params.set('type', artifactType);
      else params.delete('type');

      if (rootView === 'repo' && sortBy !== 'editorial') params.set('sort', sortBy);
      else params.delete('sort');

      const qs = params.toString();
      const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      const curUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== curUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // ignore
    }
  }, [activeTab, artifactType, isNotFound, rootView, searchQuery, selectedDate, sortBy]);

  const loadEdition = useCallback(async (dateParam: string) => {
    const seq = ++editionSeqRef.current;
    editionAbortRef.current?.abort();
    const ac = new AbortController();
    editionAbortRef.current = ac;

    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = dateParam === 'latest' ? '' : `?date=${encodeURIComponent(dateParam)}`;
      const res = await fetch(`/api/edition${qs}`, { signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EditionResponse;
      if (seq !== editionSeqRef.current) return;
      setSnapshot(data.edition);
      setResolvedDate(dateParam);
    } catch (err) {
      if (ac.signal.aborted || seq !== editionSeqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được số báo.');
    } finally {
      if (seq === editionSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      editionAbortRef.current?.abort();
    };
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
        markRead(target.full_name);
        trackSafe('read_article', { repo: target.full_name, source: target.novelty });
        setDrawerCard(target);
      }
    } catch {
      // ignore
    }
  }, [markRead, snapshot]);

  const matchesFilters = useCallback(
    (card: PublicDigestRepoCard) => {
      if (artifactType && card.artifact_type !== artifactType) return false;
      const q = normalizeVi(searchQuery.trim());
      if (q) {
        const editorial = resolveEditorialV2(card);
        const hay = normalizeVi(
          `${card.full_name} ${editorial.headline} ${editorial.summary} ${card.description} ${translateArtifactType(card.artifact_type)}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [artifactType, searchQuery],
  );

  const morningFive = useMemo(() => {
    if (!snapshot) return [];
    return pickMorningFiveStories(snapshot);
  }, [snapshot]);

  const morningUnreadCount = useMemo(
    () => morningFive.filter((c) => !readRepoIds.has(c.full_name)).length,
    [morningFive, readRepoIds],
  );

  const watchlist = useMemo(() => {
    if (!snapshot) return [];
    const list = snapshot.watchlist_items.filter(matchesFilters);
    const sKey = sortBy === 'editorial' ? 'fit' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'desc' : sortOrder;
    return [...list].sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder]);

  const top10 = useMemo(() => {
    if (!snapshot) return [];
    const list = snapshot.top10_goodailist.filter(matchesFilters);
    const sKey = sortBy === 'editorial' ? 'rank' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'asc' : sortOrder;
    return [...list].sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder]);

  const featured = useMemo(() => {
    if (!snapshot) return [];
    const list = snapshot.featured_analyzed.filter(matchesFilters);
    const sKey = sortBy === 'editorial' ? 'fit' : sortBy;
    const sOrd = sortBy === 'editorial' ? 'desc' : sortOrder;
    return [...list].sort(sortCards(sKey, sOrd));
  }, [matchesFilters, snapshot, sortBy, sortOrder]);

  const savedRepos = useMemo(() => {
    if (!snapshot || savedRepoIds.size === 0) return [];
    const map = new Map<string, PublicDigestRepoCard>();
    for (const c of [
      ...snapshot.watchlist_items,
      ...snapshot.top10_goodailist,
      ...snapshot.featured_analyzed,
    ]) {
      if (!savedRepoIds.has(c.full_name)) continue;
      const k = c.full_name.toLowerCase();
      if (!map.has(k) || (!map.get(k)?.article && c.article)) {
        map.set(k, c);
      }
    }
    return Array.from(map.values());
  }, [savedRepoIds, snapshot]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, artifactType, rootView, searchQuery, selectedDate, sortBy, sortOrder, pageSize]);

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(nextPage);
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  }, []);

  const handlePageSizeChange = useCallback((nextSize: PageSizeOption) => {
    setPageSize(nextSize);
    persistPageSize(nextSize);
    setPage(1);
  }, []);

  const hasActiveFilter = Boolean(searchQuery.trim() || artifactType || sortBy !== 'editorial');
  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) + (artifactType ? 1 : 0) + (sortBy !== 'editorial' ? 1 : 0);

  const morningFilteredAll = useMemo(() => {
    if (!snapshot) return [];
    const effectiveSort = sortBy === 'editorial' ? 'newest' : sortBy;
    const effectiveOrder = sortBy === 'editorial' ? 'desc' : sortOrder;
    return buildMorningFilteredList({
      watchlist: snapshot.watchlist_items,
      top10: snapshot.top10_goodailist,
      featured: snapshot.featured_analyzed,
      morningFive,
      matches: matchesFilters,
      hasActiveFilter,
      sortBy,
      sortFn: sortCards(effectiveSort, effectiveOrder),
    });
  }, [hasActiveFilter, matchesFilters, morningFive, snapshot, sortBy, sortOrder]);

  const slicePage = useCallback(
    (list: PublicDigestRepoCard[]) => {
      const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
      const safePage = Math.min(Math.max(1, page), totalPages);
      const start = (safePage - 1) * pageSize;
      return list.slice(start, start + pageSize);
    },
    [page, pageSize],
  );

  const renderScoreButton = (card: PublicDigestRepoCard, scopeKey: string) => {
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
  };

  const renderStoryRow = (
    card: PublicDigestRepoCard,
    options: {
      scopeKey: string;
      showRankContext: boolean;
      showRightThumb?: boolean;
      priorityThumb?: boolean;
    },
  ) => {
    const editorial = resolveEditorialV2(card);
    const novelty = noveltyLabelVi(card);
    const isRead = readRepoIds.has(card.full_name);

    return (
      <article
        key={`${options.scopeKey}-${card.full_name}-${card.rank}`}
        onClick={() => handleOpenCard(card)}
        className="radar-transition-surface group cursor-pointer border-b border-[var(--border-hairline)] py-4 first:pt-2 hover:bg-[var(--bg-surface)]/60"
      >
        <div className="flex items-start justify-between gap-3.5">
          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Meta hierarchy: Loại · Mới hôm nay (+ optional contextual rank) */}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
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
            <div
              className="radar-inline-prose type-small line-clamp-2 text-[var(--text-secondary)]"
              dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(editorial.summary) }}
            />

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
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-warning)] hover:opacity-90"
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
                className="inline-flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink size={13} strokeWidth={1.5} />
              </a>
            </div>
          </div>

          {options.showRightThumb && Boolean(card.preview_image_url) && (
            <div className="shrink-0 pt-1">
              <RepoThumbnail
                variant="compact"
                sizeClass="h-16 w-16 sm:h-[72px] sm:w-[72px]"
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
  };

  const renderLeadStory = (card: PublicDigestRepoCard) => {
    const editorial = resolveEditorialV2(card);
    const novelty = noveltyLabelVi(card);
    const isRead = readRepoIds.has(card.full_name);

    return (
      <article
        key={`lead-${card.full_name}`}
        onClick={() => handleOpenCard(card)}
        className="radar-transition-surface group cursor-pointer space-y-3 border-b border-[var(--border-hairline)] pb-5"
      >
        <RepoThumbnail
          variant="hero"
          aspectClass="aspect-[16/9]"
          primaryUrl={card.preview_image_url}
          fallbackAvatarUrl={card.owner_avatar_url}
          fullName={card.full_name}
          priority
        />

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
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
            className={`block w-full text-left group-hover:text-[var(--accent-text)] ${
              isRead ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]'
            }`}
          >
            <h3 className="type-lead line-clamp-3 font-semibold text-inherit">
              {editorial.headline}
            </h3>
          </button>

          {editorial.isV2 && (
            <div className="type-meta text-[var(--text-muted)]">{card.full_name}</div>
          )}

          <div
            className="radar-inline-prose type-body line-clamp-3 text-[var(--text-secondary)]"
            dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(editorial.summary) }}
          />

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
                  className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]"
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
              className="inline-flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <ExternalLink size={13} strokeWidth={1.5} />
            </a>
          </div>
        </div>
      </article>
    );
  };

  const chips: Array<{ key: FeedTab; label: string; count?: number }> = [
    { key: 'morning', label: 'Sáng nay' },
    { key: 'watchlist', label: 'Watchlist', count: watchlist.length },
    { key: 'top10', label: 'Top 10', count: top10.length },
    { key: 'featured', label: 'Nổi bật', count: featured.length },
  ];

  if (isNotFound) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 text-center text-[var(--text-primary)]">
        <div className="max-w-md space-y-4 rounded-[14px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 shadow-sm">
          <div className="flex justify-center">
            <BrandLogo size={44} />
          </div>
          <div className="num-tabular text-[40px] font-bold leading-none text-[var(--accent-text)]">
            404
          </div>
          <h1 className="text-[18px] font-semibold">Không tìm thấy trang này</h1>
          <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
            Đường dẫn bạn truy cập không tồn tại hoặc đã được thay đổi trên Radar Công Nghệ (T-Radar).
          </p>
          <button
            type="button"
            onClick={() => {
              try {
                window.history.pushState(null, '', '/');
              } catch {
                // ignore
              }
              setIsNotFound(false);
            }}
            className="radar-transition-surface inline-flex h-10 items-center justify-center rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
          >
            Về trang chủ Radar Công Nghệ
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Single Compact Non-Sticky Header Bar (maximizes reading viewport) */}
      <header className="safe-top border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex min-h-[52px] max-w-[1280px] items-center justify-between gap-2 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            <BrandLogo size={24} />
            <span className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] sm:hidden">
              T-Radar
            </span>
            <span className="hidden whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)] sm:inline">
              Radar Công Nghệ
            </span>
            {snapshot?.edition_date && (
              <span className="num-tabular hidden text-[12px] text-[var(--text-muted)] md:inline">
                · {formatCompactDateVi(snapshot.edition_date)}
              </span>
            )}
            <div
              role="tablist"
              aria-label="Chuyển đổi mục Radar Công Nghệ"
              className="ml-1 hidden shrink-0 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 sm:inline-flex"
            >
              <button
                type="button"
                role="tab"
                aria-selected={rootView === 'repo'}
                onClick={() => setRootView('repo')}
                className={`radar-transition-surface whitespace-nowrap rounded-[4px] px-2.5 py-1 text-[12px] font-medium ${
                  rootView === 'repo'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Repo
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rootView === 'news'}
                onClick={() => setRootView('news')}
                className={`radar-transition-surface whitespace-nowrap rounded-[4px] px-2.5 py-1 text-[12px] font-medium ${
                  rootView === 'news'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Quốc tế
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rootView === 'vn'}
                onClick={() => setRootView('vn')}
                className={`radar-transition-surface whitespace-nowrap rounded-[4px] px-2.5 py-1 text-[12px] font-medium ${
                  rootView === 'vn'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Việt Nam
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rootView === 'interests'}
                onClick={() => setRootView('interests')}
                className={`radar-transition-surface whitespace-nowrap rounded-[4px] px-2.5 py-1 text-[12px] font-medium ${
                  rootView === 'interests'
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Quan tâm
              </button>
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-1.5">
            <label htmlFor="edition-select" className="sr-only">
              Số báo
            </label>
            <select
              id="edition-select"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              aria-label="Chọn số báo"
              className="num-tabular h-10 sm:h-8 w-full min-w-0 max-w-[138px] sm:w-auto sm:max-w-none truncate rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[16px] sm:text-[12px] text-[var(--text-primary)]"
            >
              <option value="latest">Số mới nhất</option>
              {editions.map((ed) => (
                <option key={ed.date} value={ed.date}>
                  {formatCompactDateVi(ed.date)}
                </option>
              ))}
            </select>

            <ReaderPreferences />

            <ThemePicker />
          </div>
        </div>

        {/* Mobile-only full-width Repo / Quốc tế / Việt Nam / Quan tâm switcher */}
        <div
          role="tablist"
          aria-label="Chuyển đổi mục Radar Công Nghệ"
          className="mx-auto grid max-w-[1280px] grid-cols-4 gap-1.5 border-t border-[var(--border-hairline)] px-3 py-2 sm:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={rootView === 'repo'}
            onClick={() => setRootView('repo')}
            className={`radar-transition-surface inline-flex h-10 items-center justify-center whitespace-nowrap rounded-[6px] border px-1 text-[12px] font-medium ${
              rootView === 'repo'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
            }`}
          >
            Repo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rootView === 'news'}
            onClick={() => setRootView('news')}
            className={`radar-transition-surface inline-flex h-10 items-center justify-center whitespace-nowrap rounded-[6px] border px-1 text-[12px] font-medium ${
              rootView === 'news'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
            }`}
          >
            Quốc tế
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rootView === 'vn'}
            onClick={() => setRootView('vn')}
            className={`radar-transition-surface inline-flex h-10 items-center justify-center whitespace-nowrap rounded-[6px] border px-1 text-[12px] font-medium ${
              rootView === 'vn'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
            }`}
          >
            Việt Nam
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rootView === 'interests'}
            onClick={() => setRootView('interests')}
            className={`radar-transition-surface inline-flex h-10 items-center justify-center whitespace-nowrap rounded-[6px] border px-1 text-[12px] font-medium ${
              rootView === 'interests'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
            }`}
          >
            Quan tâm
          </button>
        </div>

        {/* 1 Row of Counted Filter Chips + Compact Filter Popover Button */}
        {rootView === 'repo' && snapshot && (
          <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-3 py-2 sm:px-4">
            <HorizontalScrollStrip
              as="nav"
              ariaLabel="Chuyên mục Radar Công Nghệ"
              className="min-w-0 flex-1"
              innerClassName="gap-1.5"
              fadeBg="var(--bg-surface)"
            >
              {chips.map((chip) => {
                const active = activeTab === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setActiveTab(chip.key)}
                    className={`radar-transition-surface inline-flex h-9 sm:h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border px-2.5 text-[13px] font-medium ${
                      active
                        ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                        : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{chip.label}</span>
                    {typeof chip.count === 'number' && (
                      <span className="num-tabular text-[12px] opacity-80">({chip.count})</span>
                    )}
                  </button>
                );
              })}
            </HorizontalScrollStrip>

            <div ref={filterWrapRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setFilterOpen((o) => !o)}
                aria-expanded={filterOpen}
                aria-label="Mở bộ lọc và sắp xếp"
                className={`radar-transition-surface inline-flex h-9 sm:h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium ${
                  hasActiveFilter || filterOpen
                    ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal size={14} strokeWidth={1.5} />
                <span>Lọc</span>
                {activeFilterCount > 0 && (
                  <span className="num-tabular text-[11px]">({activeFilterCount})</span>
                )}
              </button>

              {filterOpen && (
                <div
                  role="region"
                  aria-label="Tìm kiếm, lọc và sắp xếp"
                  className="absolute right-0 top-full z-40 mt-2 w-[min(320px,calc(100vw-2rem))] sm:w-[340px] space-y-3 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3.5 shadow-lg"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Tìm kiếm &amp; Lọc
                    </span>
                    {hasActiveFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setArtifactType('');
                          setSortBy('editorial');
                          setSortOrder('desc');
                        }}
                        className="text-[12px] font-medium text-[var(--accent-text)] hover:underline"
                      >
                        Đặt lại
                      </button>
                    )}
                  </div>

                  {/* Search input (16px on mobile to prevent iOS Safari auto-zoom) */}
                  <div className="relative">
                    <Search
                      size={14}
                      strokeWidth={1.5}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm tên repo, tóm tắt..."
                      aria-label="Tìm kiếm bài viết"
                      className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pl-8 pr-8 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Xóa từ khóa"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                      >
                        <X size={14} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>

                  {/* Artifact Type translated to Vietnamese */}
                  <div className="space-y-1">
                    <label htmlFor="filter-type" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Loại
                    </label>
                    <select
                      id="filter-type"
                      value={artifactType}
                      onChange={(e) => setArtifactType(e.target.value)}
                      className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                    >
                      <option value="">Tất cả loại</option>
                      {snapshot.facets.artifact_types.map((t) => (
                        <option key={t} value={t}>
                          {translateArtifactType(t)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* ONE merged Sort selector */}
                  <div className="space-y-1">
                    <label htmlFor="filter-sort" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Sắp xếp
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        id="filter-sort"
                        value={sortBy}
                        onChange={(e) => {
                          const next = e.target.value as SortKey;
                          setSortBy(next);
                          setSortOrder(next === 'rank' ? 'asc' : 'desc');
                        }}
                        className="h-10 sm:h-8 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                      >
                        <option value="editorial">Thứ tự biên tập</option>
                        <option value="newest">Mới nhất</option>
                        <option value="fit">Độ phù hợp</option>
                        <option value="rank">Thứ hạng</option>
                        <option value="stars">Sao</option>
                        <option value="stars_1d">+1 ngày</option>
                        <option value="stars_7d">+7 ngày</option>
                      </select>

                      {sortBy !== 'editorial' && (
                        <button
                          type="button"
                          onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                          aria-label="Đổi chiều sắp xếp"
                          className="inline-flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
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
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {(snapshot?.ui_flags?.widget_utility ?? true) && (
        <UtilityWidgetsBar mode="vercel" maxWidthClass="max-w-[1280px]" />
      )}
      {(snapshot?.ui_flags?.widget_ticker ?? true) && (
        <HotNewsTicker
          items={hotTickerItems}
          maxWidthClass="max-w-[1280px]"
          onSelectItem={(item) => {
            if (item.kind === 'repo') {
              const match = [
                ...(snapshot?.watchlist_items ?? []),
                ...(snapshot?.top10_goodailist ?? []),
                ...(snapshot?.featured_analyzed ?? []),
              ].find((c) => c.full_name === item.id);
              setRootView('repo');
              if (match) handleOpenCard(match);
            } else {
              setFocusNewsId(item.id);
              setRootView(item.region === 'vn' ? 'vn' : 'news');
            }
          }}
        />
      )}

      <main className="safe-bottom mx-auto max-w-[1280px] space-y-6 px-3 py-4 sm:px-4">
        {rootView === 'interests' ? (
          <div className="space-y-8">
            <section aria-label="Repo đã lưu" className="space-y-3">
              <div className="flex items-center justify-between border-b border-[var(--border-strong)] pb-2">
                <h1 className="type-h1 font-semibold text-[var(--text-primary)]">Repo đã lưu</h1>
                <span className="type-meta num-tabular text-[var(--text-muted)]">
                  {savedRepos.length} mục
                </span>
              </div>
              {savedRepos.length === 0 ? (
                <p className="type-small py-3 text-[var(--text-muted)]">
                  Chưa có repo nào được lưu trong số báo này. Mở bài phân tích và nhấn biểu tượng đánh dấu để lưu.
                </p>
              ) : (
                <div>
                  {savedRepos.map((c, idx) =>
                    renderStoryRow(c, {
                      scopeKey: 'interests-repo',
                      showRankContext: true,
                      showRightThumb: true,
                      priorityThumb: idx === 0,
                    }),
                  )}
                </div>
              )}
            </section>

            <NewsTab
              key="news-tab-interests"
              interestOnly
              savedNewsIds={savedNewsIds}
              onToggleSaveNews={handleToggleSaveNews}
              selectedDate={selectedDate}
              initialFocusId={focusNewsId}
              onSelectFocusId={(id) => setFocusNewsId(id)}
              onClearFocusId={() => setFocusNewsId(null)}
            />
          </div>
        ) : rootView === 'news' || rootView === 'vn' ? (
          <NewsTab
            key={`news-tab-${rootView}`}
            region={rootView === 'vn' ? 'vn' : 'intl'}
            savedNewsIds={savedNewsIds}
            onToggleSaveNews={handleToggleSaveNews}
            selectedDate={selectedDate}
            initialFocusId={focusNewsId}
            onSelectFocusId={(id) => setFocusNewsId(id)}
            onClearFocusId={() => setFocusNewsId(null)}
          />
        ) : (loading && (!snapshot || resolvedDate !== selectedDate)) ? (
          <div className="border-b border-[var(--border-hairline)] py-10 text-center text-[13px] text-[var(--text-muted)]">
            Đang tải số báo…
          </div>
        ) : errorMsg ? (
          <div className="rounded-[10px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] p-4 text-[13px] text-[var(--sem-danger)]">
            {errorMsg}
          </div>
        ) : !snapshot ? (
          <div className="border-b border-[var(--border-hairline)] py-10 text-center text-[13px] text-[var(--text-secondary)]">
            Chưa có số báo nào được xuất bản. Hãy chạy xuất bản từ máy chủ Radar nội bộ.
          </div>
        ) : (
          <>
            {/* Morning 5-minute Lead Section (shown on page 1 when unfiltered) */}
            {activeTab === 'morning' && !hasActiveFilter && page === 1 && repoWeeklySnapshot && (
              <>
                <WeeklyInfographicBanner
                  snapshot={repoWeeklySnapshot}
                  tab="repo"
                  onOpen={() => setWeeklyOpen(true)}
                />
                <WeeklyInfographicDrawer
                  open={weeklyOpen}
                  onClose={() => setWeeklyOpen(false)}
                  snapshot={repoWeeklySnapshot}
                  tab="repo"
                />
              </>
            )}
            {activeTab === 'morning' && !hasActiveFilter && page === 1 && morningFive.length > 0 && (
              <section aria-label="Sáng nay 5 phút" className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-strong)] pb-2">
                  <div className="flex items-baseline gap-2.5">
                    <h1 className="type-h1 font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                      Sáng nay 5 phút
                    </h1>
                    <span className="type-meta num-tabular text-[var(--text-muted)]">
                      {morningFive.length} tin chọn lọc
                    </span>
                  </div>
                  <span className="type-meta num-tabular text-[var(--accent-text)]">
                    {morningUnreadCount > 0
                      ? `Mới từ lần bạn đọc trước: ${morningUnreadCount} tin`
                      : 'Bạn đã đọc hết tin nổi bật sáng nay'}
                  </span>
                </div>

                {/* MSN-style Hero Bento: Lead #1 (7 cols) + Stories #2-#5 (5 cols) */}
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
                  <div className="lg:col-span-7">{renderLeadStory(morningFive[0])}</div>
                  {morningFive.length > 1 && (
                    <div className="divide-y divide-[var(--border-hairline)] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1 lg:col-span-5">
                      {morningFive.slice(1).map((c) =>
                        renderStoryRow(c, {
                          scopeKey: 'morning5',
                          showRankContext: true,
                          showRightThumb: true,
                        }),
                      )}
                    </div>
                  )}
                </div>

                {/* Clear 5-minute finish marker */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-strong)] py-3 text-[13px] text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-secondary)]">Hôm nay vậy là đủ rồi</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveTab('top10')}
                      className="text-[var(--accent-text)] hover:underline"
                    >
                      Xem Top 10 ({top10.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('featured')}
                      className="text-[var(--accent-text)] hover:underline"
                    >
                      Xem Nổi bật ({featured.length})
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Remaining / Filtered Feed for Sáng nay */}
            {activeTab === 'morning' && morningFilteredAll.length > 0 && (
              <section aria-label="Tin khác trong số báo" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
                  <h2 className="type-title font-semibold text-[var(--text-primary)]">
                    {hasActiveFilter ? 'Kết quả lọc' : 'Các mục khác trong số báo'}
                  </h2>
                  <span className="type-meta num-tabular text-[var(--text-muted)]">
                    {morningFilteredAll.length} mục
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-x-6 lg:grid-cols-2">
                  {slicePage(morningFilteredAll).map((c) =>
                    renderStoryRow(c, {
                      scopeKey: 'morning-rest',
                      showRankContext: true,
                      showRightThumb: true,
                    }),
                  )}
                </div>
                <PaginationBar
                  totalItems={morningFilteredAll.length}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={handlePageChange}
                  onPageSizeChange={handlePageSizeChange}
                />
              </section>
            )}

            {activeTab === 'morning' && hasActiveFilter && morningFilteredAll.length === 0 && (
              <div className="type-small py-10 text-center text-[var(--text-muted)]">
                Không có bài viết nào khớp bộ lọc hiện tại.
              </div>
            )}

            {/* Watchlist Tab */}
            {activeTab === 'watchlist' && (
              <section aria-label="Watchlist của bạn" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-strong)] pb-2">
                  <h1 className="type-h1 font-semibold text-[var(--text-primary)]">Watchlist</h1>
                  <span className="type-meta num-tabular text-[var(--text-muted)]">{watchlist.length} mục</span>
                </div>
                {watchlist.length === 0 ? (
                  <div className="type-small py-8 text-[var(--text-muted)]">
                    Không có mục Watchlist khớp bộ lọc hiện tại.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-x-6 lg:grid-cols-2">
                      {slicePage(watchlist).map((c, idx) =>
                        renderStoryRow(c, {
                          scopeKey: 'watchlist',
                          showRankContext: true,
                          showRightThumb: true,
                          priorityThumb: idx === 0,
                        }),
                      )}
                    </div>
                    <PaginationBar
                      totalItems={watchlist.length}
                      page={page}
                      pageSize={pageSize}
                      onPageChange={handlePageChange}
                      onPageSizeChange={handlePageSizeChange}
                    />
                  </>
                )}
              </section>
            )}

            {/* Top 10 Tab */}
            {activeTab === 'top10' && (
              <section aria-label="Top 10 Xu hướng" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-strong)] pb-2">
                  <h1 className="type-h1 font-semibold text-[var(--text-primary)]">Top 10 Xu hướng</h1>
                  <span className="type-meta num-tabular text-[var(--text-muted)]">{top10.length} mục</span>
                </div>
                {top10.length === 0 ? (
                  <div className="type-small py-8 text-[var(--text-muted)]">
                    Không có mục Top 10 khớp bộ lọc hiện tại.
                  </div>
                ) : (() => {
                  const breakoutTop10 = top10.filter(
                    (c) =>
                      c.novelty === 'new' ||
                      c.novelty === 'new_release' ||
                      (c.streak_days ?? 1) < 5,
                  );
                  const steadyTop10 = top10.filter(
                    (c) =>
                      c.novelty !== 'new' &&
                      c.novelty !== 'new_release' &&
                      (c.streak_days ?? 1) >= 5,
                  );

                  if (breakoutTop10.length === 0) {
                    return (
                      <>
                        <div>
                          {slicePage(steadyTop10).map((c, idx) =>
                            renderStoryRow(c, {
                              scopeKey: 'top10',
                              showRankContext: true,
                              showRightThumb: true,
                              priorityThumb: idx === 0,
                            }),
                          )}
                        </div>
                        <PaginationBar
                          totalItems={steadyTop10.length}
                          page={page}
                          pageSize={pageSize}
                          onPageChange={handlePageChange}
                          onPageSizeChange={handlePageSizeChange}
                        />
                      </>
                    );
                  }

                  return (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)]">
                          <span>Đột phá &amp; Mới vào BXH ({breakoutTop10.length})</span>
                        </div>
                        <div>
                          {breakoutTop10.map((c, idx) =>
                            renderStoryRow(c, {
                              scopeKey: 'top10-breakout',
                              showRankContext: true,
                              showRightThumb: true,
                              priorityThumb: idx === 0,
                            }),
                          )}
                        </div>
                      </div>

                      {steadyTop10.length > 0 && (
                        <details className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                          <summary className="cursor-pointer select-none text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                            Đứng vững trên BXH ≥ 5 ngày ({steadyTop10.length} repo — bấm để mở)
                          </summary>
                          <div className="mt-2">
                            {steadyTop10.map((c) =>
                              renderStoryRow(c, {
                                scopeKey: 'top10-steady',
                                showRankContext: true,
                                showRightThumb: true,
                              }),
                            )}
                          </div>
                        </details>
                      )}
                    </div>
                  );
                })()}
              </section>
            )}

            {/* Nổi bật Tab (hide #N rank) */}
            {activeTab === 'featured' && (
              <section aria-label="Nổi bật" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-strong)] pb-2">
                  <h1 className="type-h1 font-semibold text-[var(--text-primary)]">Nổi bật</h1>
                  <span className="type-meta num-tabular text-[var(--text-muted)]">{featured.length} mục</span>
                </div>
                {featured.length === 0 ? (
                  <div className="type-small py-8 text-[var(--text-muted)]">
                    Không có mục nổi bật khớp bộ lọc hiện tại.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-x-6 lg:grid-cols-2">
                      {slicePage(featured).map((c, idx) =>
                        renderStoryRow(c, {
                          scopeKey: 'featured',
                          showRankContext: false,
                          showRightThumb: true,
                          priorityThumb: idx === 0,
                        }),
                      )}
                    </div>
                    <PaginationBar
                      totalItems={featured.length}
                      page={page}
                      pageSize={pageSize}
                      onPageChange={handlePageChange}
                      onPageSizeChange={handlePageSizeChange}
                    />
                  </>
                )}
              </section>
            )}
          </>
        )}

      </main>

      <SiteFooter
        endpoint="/api/shoutout"
        page={rootView}
        showRssLinks
        showDonate={snapshot?.ui_flags?.footer_donate ?? true}
        showShoutout={snapshot?.ui_flags?.footer_shoutout ?? true}
        maxWidthClass="max-w-[1280px]"
      />

      <BackToTopButton />

      <ArticleDrawer
        card={drawerCard}
        editionDate={snapshot?.edition_date}
        isArchiveEdition={selectedDate !== 'latest'}
        isDeepLink={openedViaDeepLink}
        isSaved={drawerCard ? savedRepoIds.has(drawerCard.full_name) : false}
        onToggleSave={handleToggleSaveRepo}
        onClose={handleCloseDrawer}
      />
      {exitGuard.showExitConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận thoát ứng dụng"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
          onClick={exitGuard.cancelExit}
        >
          <div
            className="w-full max-w-xs space-y-4 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-5 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Thoát Radar Công Nghệ?
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)]">
                Bạn có chắc muốn rời khỏi ứng dụng không?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={exitGuard.cancelExit}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                Ở lại
              </button>
              <button
                type="button"
                onClick={exitGuard.confirmExit}
                className="h-9 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3.5 text-[13px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                Thoát
              </button>
            </div>
          </div>
        </div>
      )}
      <Analytics />
    </div>
  );
}
