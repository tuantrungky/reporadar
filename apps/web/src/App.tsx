import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchHealth,
  fetchJob,
  fetchRepoDetail,
  fetchRepos,
  fetchSyncRuns,
  triggerManualSync,
  triggerRepoAnalyze,
  updateRepoStatus,
} from './api';
import { DigestFeed } from './components/DigestFeed';
import { DirectoryView } from './components/DirectoryView';
import { FilterBar } from './components/FilterBar';
import { RepoDetail } from './components/RepoDetail';
import { RepoList } from './components/RepoList';
import { SettingsView } from './components/SettingsView';
import { SystemLogs } from './components/SystemLogs';
import { TopBar, type ViewMode } from './components/TopBar';
import type {
  AnalysisJob,
  HealthResponse,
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

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('radar-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [viewMode, setViewMode] = useState<ViewMode>('digest');

  const [activeTab, setActiveTab] = useState<TabKey>('all');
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

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RepoDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [activeJob, setActiveJob] = useState<AnalysisJob | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('radar-theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const loadRepos = useCallback(async () => {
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
  }, [activeTab, artifactType, layer, searchQuery, syncDate]);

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
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const handleUpdateStatus = useCallback(
    async (repoId: string, status: UserStatus) => {
      try {
        await updateRepoStatus(repoId, status);
        await loadRepos();
        if (selectedId === repoId) {
          await loadDetail(repoId);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không cập nhật được trạng thái.');
      }
    },
    [loadDetail, loadRepos, selectedId],
  );

  const handleTriggerDeepAnalyze = useCallback(
    async (repoId: string) => {
      try {
        const { job } = await triggerRepoAnalyze(repoId, { mode: 'deep' });
        setActiveJob(job);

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
              await Promise.all([loadDetail(repoId), loadRepos()]);
            }
          } catch {
            if (pollTimerRef.current !== null) {
              window.clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
          }
        }, 350);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Không khởi tạo được job phân tích.');
      }
    },
    [loadDetail, loadRepos],
  );

  const handleTriggerSync = useCallback(async () => {
    setSyncing(true);
    try {
      await triggerManualSync();
      await Promise.all([loadSystemData(), loadRepos()]);
      if (selectedId) {
        await loadDetail(selectedId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi chạy sync.');
    } finally {
      setSyncing(false);
    }
  }, [loadDetail, loadRepos, loadSystemData, selectedId]);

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

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopBar
        viewMode={viewMode}
        onChangeView={setViewMode}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        bridgeMode={health?.bridge_mode ?? 'mock'}
      />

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
            onUpdateStatus={handleUpdateStatus}
            onDataChanged={() => {
              void loadRepos();
            }}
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
          />
        </main>
      )}

      {viewMode === 'system' && (
        <main>
          <SystemLogs
            health={health}
            syncRuns={syncRuns}
            syncing={syncing}
            onTriggerSync={handleTriggerSync}
            onRefreshHealth={loadSystemData}
          />
        </main>
      )}

      {viewMode === 'settings' && (
        <main>
          <SettingsView
            onSettingsSaved={() => {
              void loadSystemData();
            }}
          />
        </main>
      )}
    </div>
  );
}
