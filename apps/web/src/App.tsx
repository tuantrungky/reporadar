import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelJob,
  fetchActiveQueue,
  fetchHealth,
  fetchHotNewsWidget,
  fetchJob,
  fetchRepoDetail,
  fetchRepos,
  fetchSyncRuns,
  stopRepoSync,
  triggerManualSync,
  triggerRepoAnalyze,
  updateRepoStatus,
} from './api';
import { BackToTopButton } from './components/BackToTopButton';
import { DigestFeed } from './components/DigestFeed';
import { DirectoryView } from './components/DirectoryView';
import { FilterBar } from './components/FilterBar';
import { HotNewsTicker } from './components/HotNewsTicker';
import { KnowledgeArchiveModal } from './components/KnowledgeArchiveModal';
import { LoginScreen } from './components/LoginScreen';
import { NewsView } from './components/NewsView';
import { RepoDetail } from './components/RepoDetail';
import { RepoList } from './components/RepoList';
import { SettingsView } from './components/SettingsView';
import { SiteFooter } from './components/SiteFooter';
import { SystemLogs } from './components/SystemLogs';
import { TopBar, type ViewMode } from './components/TopBar';
import { UnifiedOperationsModal, type OpsSectionKey } from './components/UnifiedOperationsModal';
import { UtilityWidgetsBar } from './components/UtilityWidgetsBar';
import { useBackExitGuard } from './hooks/useBackExitGuard';
import type {
  ActiveQueueSnapshot,
  AnalysisJob,
  HealthResponse,
  HotNewsItem,
  RepoDetailResponse,
  RepoSummary,
  SyncRun,
  TabKey,
  UserStatus,
} from './types';

const EMPTY_COUNTS: Record<TabKey, number> = {
  new_today: 0,
  new_release: 0,
  fit_high: 0,
  unread: 0,
  watchlist: 0,
  all: 0,
  ignored: 0,
};

const VALID_VIEWS: readonly ViewMode[] = ['digest', 'news', 'vn_news', 'interests', 'directory', 'split', 'system', 'settings'];
const VALID_TABS: readonly TabKey[] = [
  'new_today',
  'new_release',
  'fit_high',
  'unread',
  'watchlist',
  'all',
  'ignored',
];

function readInitialUrlState(): { view: ViewMode; tab: TabKey; repo: string | null } {
  try {
    const qs = new URLSearchParams(window.location.search);
    const rawView = qs.get('view');
    const rawTab = qs.get('tab');
    const rawRepo = qs.get('repo')?.trim() || null;
    const view = VALID_VIEWS.includes(rawView as ViewMode) ? (rawView as ViewMode) : 'digest';
    const tab = VALID_TABS.includes(rawTab as TabKey) ? (rawTab as TabKey) : 'all';
    return { view, tab, repo: rawRepo };
  } catch {
    return { view: 'digest', tab: 'all', repo: null };
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function App() {
  const [initialUrl] = useState(readInitialUrlState);
  const [viewMode, setViewMode] = useState<ViewMode>(initialUrl.view);

  const [activeTab, setActiveTab] = useState<TabKey>(initialUrl.tab);
  const [artifactType, setArtifactType] = useState('');
  const [layer, setLayer] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncDate, setSyncDate] = useState('');

  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [counts, setCounts] = useState<Record<TabKey, number>>(EMPTY_COUNTS);
  const [filterOptions, setFilterOptions] = useState<{
    artifact_types: string[];
    layers: string[];
    dates: string[];
  }>({ artifact_types: [], layers: [], dates: [] });
  const [listLoading, setListLoading] = useState(true);

  const [selectedId, setSelectedId] = useState<string | null>(initialUrl.repo);
  const [detail, setDetail] = useState<RepoDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [activeJob, setActiveJob] = useState<AnalysisJob | null>(null);
  const [activeQueue, setActiveQueue] = useState<ActiveQueueSnapshot | null>(null);
  const [queueRefreshTick, setQueueRefreshTick] = useState(0);
  const [queueToast, setQueueToast] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [showKnowledgeModal, setShowKnowledgeModal] = useState(false);
  const [opsModal, setOpsModal] = useState<{ open: boolean; section: OpsSectionKey }>({
    open: false,
    section: 'publish',
  });
  const openOps = useCallback((section: OpsSectionKey = 'publish') => {
    setOpsModal({ open: true, section });
  }, []);
  const [pendingNewsClusterId, setPendingNewsClusterId] = useState<string | null>(null);
  const [hotItems, setHotItems] = useState<HotNewsItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authState, setAuthState] = useState<{
    checked: boolean;
    authMode: 'none' | 'basic' | 'passcode';
    authenticated: boolean;
  }>({ checked: false, authMode: 'none', authenticated: true });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { auth_mode?: string; authenticated?: boolean } | null) => {
        if (cancelled) return;
        const mode =
          data?.auth_mode === 'basic' || data?.auth_mode === 'passcode' ? data.auth_mode : 'none';
        setAuthState({
          checked: true,
          authMode: mode,
          authenticated: mode === 'none' ? true : Boolean(data?.authenticated),
        });
      })
      .catch(() => {
        if (!cancelled) setAuthState({ checked: true, authMode: 'none', authenticated: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const exitGuard = useBackExitGuard({
    hasOpenOverlay: false,
    onCloseOverlay: () => {},
  });

  const pollTimerRef = useRef<number | null>(null);
  const prevActiveJobIdsRef = useRef<Set<string>>(new Set());

  const loadRepos = useCallback(async () => {
    if (!authState.checked || !authState.authenticated) return;
    setListLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchRepos({
        tab: activeTab,
        artifactType,
        layer,
        q: searchQuery,
        date: syncDate,
      });
      setRepos(data.items);
      setCounts(data.counts);
      setFilterOptions(data.filter_options);
      setSelectedId((prev) => {
        if (prev && data.items.some((r) => r.id === prev)) return prev;
        return data.items[0]?.id ?? null;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được danh sách repo.');
    } finally {
      setListLoading(false);
    }
  }, [activeTab, artifactType, authState.authenticated, authState.checked, layer, searchQuery, syncDate]);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const data = await fetchRepoDetail(id);
      setDetail(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được chi tiết repo.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const loadSystemData = useCallback(async () => {
    try {
      const [h, s] = await Promise.all([fetchHealth(), fetchSyncRuns()]);
      setHealth(h);
      setSyncRuns(s.items);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không tải được trạng thái hệ thống.');
    }
  }, []);

  useEffect(() => {
    void loadSystemData();
  }, [loadSystemData]);

  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    let alive = true;
    const loadHot = () => {
      fetchHotNewsWidget()
        .then((res) => {
          if (alive && Array.isArray(res.items)) setHotItems(res.items);
        })
        .catch(() => {});
    };
    loadHot();
    const timer = window.setInterval(loadHot, 10 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [authState.authenticated, authState.checked]);

  const refreshActiveQueue = useCallback(async () => {
    try {
      const snap = await fetchActiveQueue();
      setActiveQueue(snap);

      const nextActiveIds = new Set<string>();
      if (snap.running_job) nextActiveIds.add(snap.running_job.id);
      for (const q of snap.queued_jobs) nextActiveIds.add(q.id);

      const finishedNow = Array.from(prevActiveJobIdsRef.current).filter(
        (id) => !nextActiveIds.has(id),
      );
      prevActiveJobIdsRef.current = nextActiveIds;

      if (finishedNow.length > 0) {
        const lastDone = snap.recently_completed.find((j) => finishedNow.includes(j.id));
        if (lastDone) {
          if (lastDone.status === 'done') {
            const scoreSuffix =
              lastDone.relevance_score != null ? ` (${lastDone.relevance_score}/100)` : '';
            setQueueToast({
              kind: 'ok',
              text: `Đã phân tích xong ${lastDone.repo_full_name}${scoreSuffix}`,
            });
          } else {
            setQueueToast({
              kind: 'error',
              text: `Phân tích ${lastDone.repo_full_name} thất bại: ${lastDone.error ?? 'lỗi'}`,
            });
          }
        }
        setQueueRefreshTick((t) => t + 1);
        await loadRepos();
        if (selectedId) {
          await loadDetail(selectedId);
        }
      }
    } catch {
      // ignore transient queue polling error
    }
  }, [loadDetail, loadRepos, selectedId]);

  useEffect(() => {
    void refreshActiveQueue();
  }, [refreshActiveQueue]);

  useEffect(() => {
    if (!activeQueue || activeQueue.active_count === 0) return;
    const id = window.setInterval(() => {
      void refreshActiveQueue();
    }, 5000);
    return () => window.clearInterval(id);
  }, [activeQueue, refreshActiveQueue]);

  useEffect(() => {
    if (!queueToast) return;
    const t = window.setTimeout(() => setQueueToast(null), 6000);
    return () => window.clearTimeout(t);
  }, [queueToast]);

  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (viewMode === 'digest') {
        url.searchParams.delete('view');
      } else {
        url.searchParams.set('view', viewMode);
      }

      if (viewMode === 'split' && activeTab !== 'all') {
        url.searchParams.set('tab', activeTab);
      } else {
        url.searchParams.delete('tab');
      }

      if (viewMode === 'split' && selectedId) {
        url.searchParams.set('repo', selectedId);
      } else {
        url.searchParams.delete('repo');
      }

      const nextSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(window.history.state, '', nextUrl);
      }
    } catch {
      // ignore invalid URL environments
    }
  }, [activeTab, selectedId, viewMode]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const handleUpdateStatus = useCallback(
    async (repoId: string, status: UserStatus) => {
      try {
        const res = await updateRepoStatus(repoId, status);
        if (res.queued_job) {
          void refreshActiveQueue();
        }
        await loadRepos();
        if (selectedId === repoId) {
          await loadDetail(repoId);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không cập nhật được trạng thái.');
      }
    },
    [loadDetail, loadRepos, refreshActiveQueue, selectedId],
  );

  const handleTriggerDeepAnalyze = useCallback(
    async (repoId: string) => {
      try {
        const { job } = await triggerRepoAnalyze(repoId, { mode: 'deep' });
        setActiveJob(job);
        void refreshActiveQueue();

        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
        }

        pollTimerRef.current = window.setInterval(async () => {
          try {
            const res = await fetchJob(job.id);
            setActiveJob(res.job);
            if (res.job.status === 'done' || res.job.status === 'failed') {
              if (pollTimerRef.current !== null) {
                window.clearInterval(pollTimerRef.current);
                pollTimerRef.current = null;
              }
              await Promise.all([loadDetail(repoId), loadRepos(), refreshActiveQueue()]);
            }
          } catch {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
          }
        }, 1000);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không khởi tạo được job phân tích.');
      }
    },
    [loadDetail, loadRepos, refreshActiveQueue],
  );

  const handleTriggerSync = useCallback(async () => {
    setSyncing(true);
    try {
      await triggerManualSync();
      await Promise.all([loadSystemData(), loadRepos()]);
      setQueueRefreshTick((t) => t + 1);
      if (selectedId) {
        await loadDetail(selectedId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi chạy sync.');
    } finally {
      setSyncing(false);
    }
  }, [loadDetail, loadRepos, loadSystemData, selectedId]);

  const handleStopSync = useCallback(async () => {
    try {
      await stopRepoSync();
      setQueueToast({ kind: 'ok', text: 'Đã gửi yêu cầu dừng đồng bộ repo.' });
      await loadSystemData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không dừng được đồng bộ repo.');
    }
  }, [loadSystemData]);

  const handleCancelQueuedJob = useCallback(
    async (jobId: string) => {
      try {
        await cancelJob(jobId);
        setQueueToast({ kind: 'ok', text: 'Đã hủy job đang chờ trong hàng đợi.' });
        await refreshActiveQueue();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không hủy được job trong hàng đợi.');
      }
    },
    [refreshActiveQueue],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'split') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      const idx = repos.findIndex((r) => r.id === selectedId);

      if (e.key === 'j' || e.key === 'ArrowDown') {
        if (repos.length === 0) return;
        e.preventDefault();
        const nextIdx = idx < 0 ? 0 : Math.min(repos.length - 1, idx + 1);
        setSelectedId(repos[nextIdx].id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        if (repos.length === 0) return;
        e.preventDefault();
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        setSelectedId(repos[prevIdx].id);
      } else if (e.key === 'm' && selectedId) {
        e.preventDefault();
        void handleUpdateStatus(selectedId, 'read');
      } else if (e.key === 'w' && selectedId) {
        e.preventDefault();
        const current = repos.find((r) => r.id === selectedId);
        const nextStatus: UserStatus = current?.user_status === 'watchlist' ? 'read' : 'watchlist';
        void handleUpdateStatus(selectedId, nextStatus);
      } else if (e.key === 'i' && selectedId) {
        e.preventDefault();
        void handleUpdateStatus(selectedId, 'ignored');
      } else if (e.key === 'o' && selectedId) {
        const current = repos.find((r) => r.id === selectedId);
        if (current) {
          e.preventDefault();
          window.open(current.github_url, '_blank', 'noopener,noreferrer');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUpdateStatus, repos, selectedId, viewMode]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowKnowledgeModal((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  if (authState.checked && !authState.authenticated && authState.authMode !== 'none') {
    return (
      <LoginScreen
        authMode={authState.authMode}
        onSuccess={() => {
          setAuthState((prev) => ({ ...prev, authenticated: true }));
          void loadSystemData();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopBar
        viewMode={viewMode}
        onChangeView={setViewMode}
        bridgeMode={health?.bridge_mode ?? 'mock'}
        activeQueue={activeQueue}
        onOpenKnowledge={() => setShowKnowledgeModal(true)}
        onOpenOps={() => openOps('publish')}
        opsBusy={syncing}
        showLogout={authState.authMode !== 'none' && authState.authenticated}
        onLogout={() => {
          void fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).finally(
            () => {
              setAuthState((prev) => ({ ...prev, authenticated: false }));
            },
          );
        }}
      />

      {viewMode !== 'split' && (
        <>
          {(health?.ui_flags?.widget_utility ?? true) && (
            <UtilityWidgetsBar mode="nas" maxWidthClass="max-w-[1440px]" />
          )}
          {(health?.ui_flags?.widget_ticker ?? true) && (
            <HotNewsTicker
              items={hotItems}
              maxWidthClass="max-w-[1440px]"
              onSelectItem={(item) => {
                if (item.kind === 'repo') {
                  setActiveTab('all');
                  setSelectedId(item.id);
                  setViewMode('split');
                  void loadRepos();
                } else {
                  setPendingNewsClusterId(item.id);
                  setViewMode(item.region === 'vn' ? 'vn_news' : 'news');
                }
              }}
            />
          )}
        </>
      )}

      {queueToast && (
        <div
          role="status"
          className={`flex items-center justify-between border-b px-4 py-2 text-[13px] ${
            queueToast.kind === 'error'
              ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              : 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
          }`}
        >
          <span>{queueToast.text}</span>
          <button
            type="button"
            onClick={() => setQueueToast(null)}
            className="text-[12px] underline"
          >
            Đóng
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-4 py-2 text-[13px] text-[var(--sem-danger)]"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-[12px] underline"
          >
            Đóng
          </button>
        </div>
      )}

      {viewMode === 'split' && (
        <FilterBar
          activeTab={activeTab}
          counts={counts}
          onSelectTab={setActiveTab}
          artifactType={artifactType}
          onChangeArtifactType={setArtifactType}
          layer={layer}
          onChangeLayer={setLayer}
          searchQuery={searchQuery}
          onChangeSearchQuery={setSearchQuery}
          syncDate={syncDate}
          onChangeSyncDate={setSyncDate}
          filterOptions={filterOptions}
          onSwitchToDigest={() => setViewMode('digest')}
        />
      )}

      {viewMode === 'split' && (
        <main className="grid w-full min-w-0 grid-cols-1 lg:h-[calc(100vh-142px)] lg:grid-cols-[minmax(340px,40%)_minmax(0,1fr)]">
          <aside className="min-w-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <RepoList
              repos={repos}
              selectedId={selectedId}
              onSelect={setSelectedId}
              loading={listLoading}
            />
          </aside>
          <section className="min-w-0 lg:overflow-hidden">
            <RepoDetail
              detail={detail}
              loading={detailLoading}
              activeJob={activeJob?.repo_id === selectedId ? activeJob : null}
              onUpdateStatus={handleUpdateStatus}
              onTriggerDeepAnalyze={handleTriggerDeepAnalyze}
              onRepoUpdated={async (repoId) => {
                await Promise.all([loadDetail(repoId), loadRepos()]);
              }}
            />
          </section>
        </main>
      )}

      {viewMode === 'digest' && (
        <main>
          <DigestFeed
            onOpenInSplit={(id) => {
              setActiveTab('all');
              setSelectedId(id);
              setViewMode('split');
              void loadRepos();
            }}
            onSwitchToSplit={() => setViewMode('split')}
            onUpdateStatus={handleUpdateStatus}
            onDataChanged={() => {
              void loadRepos();
            }}
            activeQueue={activeQueue}
            refreshTick={queueRefreshTick}
            onQueueActivity={() => {
              void refreshActiveQueue();
            }}
            syncing={syncing}
            onStopSync={handleStopSync}
            onOpenOps={openOps}
          />
        </main>
      )}

      {viewMode === 'news' && (
        <main>
          <NewsView
            key="news-intl"
            region="intl"
            openClusterId={pendingNewsClusterId}
            onClearOpenClusterId={() => setPendingNewsClusterId(null)}
            onOpenOps={openOps}
          />
        </main>
      )}

      {viewMode === 'vn_news' && (
        <main>
          <NewsView
            key="news-vn"
            region="vn"
            openClusterId={pendingNewsClusterId}
            onClearOpenClusterId={() => setPendingNewsClusterId(null)}
            onOpenOps={openOps}
          />
        </main>
      )}

      {viewMode === 'interests' && (
        <main>
          <NewsView
            key="news-interests"
            interestOnly
            openClusterId={pendingNewsClusterId}
            onClearOpenClusterId={() => setPendingNewsClusterId(null)}
            onOpenOps={openOps}
          />
        </main>
      )}

      {viewMode === 'directory' && (
        <main>
          <DirectoryView
            onOpenRepoInSplit={(id) => {
              setActiveTab('all');
              setSelectedId(id);
              setViewMode('split');
              void loadRepos();
            }}
            onRadarDataChanged={() => {
              void loadRepos();
            }}
            activeQueue={activeQueue}
            refreshTick={queueRefreshTick}
            onQueueActivity={() => {
              void refreshActiveQueue();
            }}
          />
        </main>
      )}

      {viewMode === 'system' && (
        <main>
          <SystemLogs
            health={health}
            syncRuns={syncRuns}
            syncing={syncing}
            activeQueue={activeQueue}
            onTriggerSync={handleTriggerSync}
            onRefreshHealth={loadSystemData}
            onCancelQueuedJob={handleCancelQueuedJob}
          />
        </main>
      )}

      {viewMode === 'settings' && (
        <main>
          <SettingsView
            onSettingsSaved={() => {
              void loadSystemData();
            }}
            onOpenOps={openOps}
          />
        </main>
      )}
      {viewMode !== 'split' && (
        <SiteFooter
          endpoint="/api/shoutouts"
          page={viewMode}
          showDonate={health?.ui_flags?.footer_donate ?? true}
          showShoutout={health?.ui_flags?.footer_shoutout ?? true}
          maxWidthClass="max-w-[1440px]"
        />
      )}
      <UnifiedOperationsModal
        open={opsModal.open}
        initialSection={opsModal.section}
        syncingRepo={syncing}
        onClose={() => setOpsModal((prev) => ({ ...prev, open: false }))}
        onStopRepoSync={handleStopSync}
        onCompleted={(kind) => {
          if (kind === 'sync') {
            void Promise.all([loadRepos(), loadSystemData()]);
            setQueueRefreshTick((t) => t + 1);
          } else {
            void loadSystemData();
          }
        }}
      />
      <KnowledgeArchiveModal
        open={showKnowledgeModal}
        onClose={() => setShowKnowledgeModal(false)}
        onOpenRepo={(repoId) => {
          setActiveTab('all');
          setSelectedId(repoId);
          setViewMode('split');
          void loadRepos();
        }}
        onOpenNews={(clusterId, newsRegion) => {
          setPendingNewsClusterId(clusterId);
          setViewMode(
            newsRegion === 'interests' ? 'interests' : newsRegion === 'vn' ? 'vn_news' : 'news',
          );
        }}
      />
      <BackToTopButton />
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
                Thoát RepoRadar?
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
    </div>
  );
}
