import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Loader2,
  Newspaper,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  createNewsSource,
  deleteNewsSource,
  fetchNewsSources,
  reorderNewsSources,
  stopNewsSync,
  testNewsSource,
  triggerNewsSync,
  updateNewsSource,
} from '../api';
import type {
  NewsRegion,
  NewsSourceItem,
  NewsSourceKind,
  TestConnectionResult,
  TestNewsSourceResult,
} from '../types';
import { HelpTip } from './HelpTip';

interface NewsSourcesSettingsProps {
  newsEnabled: boolean;
  newsCron: string;
  newsMaxClusters: number;
  videoMaxPerRun: number;
  newsMaxItemAgeHours: number;
  newsPublishScoreIntl?: number;
  newsPublishScoreVn?: number;
  newsPublishScoreReddit?: number;
  newsTtlDays?: number;
  newsRawPruneDays?: number;
  readerProfile: string;
  editorialRulesMd?: string;
  rsshubBaseUrl: string;
  testingRsshub?: boolean;
  disableRsshubTest?: boolean;
  saving?: boolean;
  rsshubTestResult?: TestConnectionResult;
  youtubeApiKeySlot?: ReactNode;
  embedded?: boolean;
  onChangeNewsEnabled: (val: boolean) => void;
  onChangeNewsCron: (val: string) => void;
  onChangeNewsMaxClusters: (val: number) => void;
  onChangeVideoMaxPerRun: (val: number) => void;
  onChangeNewsMaxItemAgeHours: (val: number) => void;
  onChangeNewsPublishScoreIntl?: (val: number) => void;
  onChangeNewsPublishScoreVn?: (val: number) => void;
  onChangeNewsPublishScoreReddit?: (val: number) => void;
  onChangeNewsTtlDays?: (val: number) => void;
  onChangeNewsRawPruneDays?: (val: number) => void;
  onChangeReaderProfile: (val: string) => void;
  onChangeEditorialRulesMd?: (val: string) => void;
  onChangeRsshubBaseUrl: (val: string) => void;
  onTestRsshub: () => void;
}

type SourceFilterKey = 'all' | 'intl' | 'vn' | 'youtube' | 'reddit';

const KIND_LABELS: Record<NewsSourceKind, string> = {
  rss: 'RSS/Atom',
  hn: 'Hacker News',
  reddit: 'Reddit RSS',
  youtube: 'YouTube Atom',
  vn_rss: 'Báo VN RSS',
  manual: 'Nạp tay',
};

const FILTER_TABS: Array<{ key: SourceFilterKey; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'intl', label: 'Quốc tế' },
  { key: 'vn', label: 'Việt Nam' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'reddit', label: 'Reddit' },
];

export function NewsSourcesSettings({
  newsEnabled,
  newsCron,
  newsMaxClusters,
  videoMaxPerRun,
  newsMaxItemAgeHours,
  newsPublishScoreIntl = 60,
  newsPublishScoreVn = 50,
  newsPublishScoreReddit = 70,
  newsTtlDays = 7,
  newsRawPruneDays = 14,
  readerProfile,
  editorialRulesMd = '',
  rsshubBaseUrl,
  testingRsshub = false,
  disableRsshubTest = false,
  saving = false,
  rsshubTestResult,
  youtubeApiKeySlot,
  embedded = false,
  onChangeNewsEnabled,
  onChangeNewsCron,
  onChangeNewsMaxClusters,
  onChangeVideoMaxPerRun,
  onChangeNewsMaxItemAgeHours,
  onChangeNewsPublishScoreIntl,
  onChangeNewsPublishScoreVn,
  onChangeNewsPublishScoreReddit,
  onChangeNewsTtlDays,
  onChangeNewsRawPruneDays,
  onChangeReaderProfile,
  onChangeEditorialRulesMd,
  onChangeRsshubBaseUrl,
  onTestRsshub,
}: NewsSourcesSettingsProps) {
  const [sources, setSources] = useState<NewsSourceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<SourceFilterKey>('all');
  const [syncing, setSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<NewsSourceKind>('rss');
  const [newRegion, setNewRegion] = useState<NewsRegion>('intl');
  const [newUrl, setNewUrl] = useState('');
  const [newWeight, setNewWeight] = useState(1.0);

  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestNewsSourceResult>>({});
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [dragSourceId, setDragSourceId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editKind, setEditKind] = useState<NewsSourceKind>('rss');
  const [editRegion, setEditRegion] = useState<NewsRegion>('intl');
  const [editUrl, setEditUrl] = useState('');
  const [editChannelId, setEditChannelId] = useState('');
  const [editWeight, setEditWeight] = useState<number>(1.0);
  const [editMaxItems, setEditMaxItems] = useState<number>(10);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editSourceError, setEditSourceError] = useState<string | null>(null);

  const editingSource = useMemo(
    () => sources.find((s) => s.id === editingSourceId) ?? null,
    [sources, editingSourceId],
  );

  const normalizedEditWeight = Math.max(
    0.1,
    Math.min(5, Number.isFinite(editWeight) ? editWeight : 1.0),
  );
  const normalizedEditMaxItems = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(editMaxItems) ? editMaxItems : 10)),
  );

  const isSourceEditDirty = useMemo(() => {
    if (!editingSource) return false;
    return (
      editName.trim() !== editingSource.name.trim() ||
      editKind !== editingSource.kind ||
      editRegion !== editingSource.region ||
      editUrl.trim() !== editingSource.url.trim() ||
      (editChannelId.trim() || null) !== (editingSource.channel_id?.trim() || null) ||
      Math.round(normalizedEditWeight * 100) !== Math.round(editingSource.weight * 100) ||
      normalizedEditMaxItems !== (editingSource.max_items_per_run ?? 10)
    );
  }, [
    editingSource,
    editName,
    editKind,
    editRegion,
    editUrl,
    editChannelId,
    normalizedEditWeight,
    normalizedEditMaxItems,
  ]);

  const startEditSource = (src: NewsSourceItem) => {
    if (
      editingSourceId &&
      editingSourceId !== src.id &&
      isSourceEditDirty &&
      !window.confirm('Bạn có thay đổi chưa lưu ở nguồn tin khác. Hủy và chuyển sang nguồn này?')
    ) {
      return;
    }
    setEditingSourceId(src.id);
    setEditName(src.name);
    setEditKind(src.kind);
    setEditRegion(src.region);
    setEditUrl(src.url);
    setEditChannelId(src.channel_id ?? '');
    setEditWeight(src.weight);
    setEditMaxItems(src.max_items_per_run ?? 10);
    setEditSourceError(null);
  };

  const cancelEditSource = () => {
    if (isSourceEditDirty && !window.confirm('Hủy các thay đổi chưa lưu cho nguồn tin này?')) {
      return;
    }
    setEditingSourceId(null);
    setEditSourceError(null);
  };

  const saveEditSource = async (src: NewsSourceItem) => {
    const trimmedName = editName.trim();
    const trimmedUrl = editUrl.trim();
    if (!isSourceEditDirty || savingEdit || !trimmedName || !trimmedUrl) return;
    setSavingEdit(true);
    setEditSourceError(null);
    setSourceError(null);
    try {
      const res = await updateNewsSource(src.id, {
        name: trimmedName,
        kind: editKind,
        region: editRegion,
        url: trimmedUrl,
        channel_id: editChannelId.trim() || null,
        weight: normalizedEditWeight,
        max_items_per_run: normalizedEditMaxItems,
      });
      setSources((prev) => prev.map((item) => (item.id === src.id ? res.item : item)));
      setEditingSourceId(null);
    } catch (err) {
      setEditSourceError(err instanceof Error ? err.message : 'Không cập nhật được nguồn tin.');
    } finally {
      setSavingEdit(false);
    }
  };

  const loadSources = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchNewsSources();
      setSources(res.items);
      setSourceError(null);
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Không tải được danh sách nguồn tin.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const filteredSources = useMemo(() => {
    return sources.filter((src) => {
      if (filter === 'intl') return src.region === 'intl';
      if (filter === 'vn') return src.region === 'vn';
      if (filter === 'youtube') return src.kind === 'youtube';
      if (filter === 'reddit') return src.kind === 'reddit';
      return true;
    });
  }, [sources, filter]);

  const handleNewsSync = async () => {
    setSyncing(true);
    setSyncToast(null);
    try {
      const res = await triggerNewsSync();
      setSyncToast({
        kind: 'ok',
        text: `Đã quét ${res.sourcesScanned} nguồn (${res.sourcesFailed} lỗi), nạp ${res.itemsIngested} tin, tạo ${res.clustersCreated} cụm (${res.publishedCount} công khai, ${res.pendingCount} chờ duyệt).`,
      });
      await loadSources();
    } catch (err) {
      setSyncToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Quét tin thất bại.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleAddSource = async () => {
    const trimmedName = newName.trim();
    const trimmedUrl = newUrl.trim();
    if (!trimmedName || !trimmedUrl) {
      setAddError('Vui lòng nhập đầy đủ tên nguồn và URL.');
      return;
    }

    setAdding(true);
    setAddError(null);
    try {
      const res = await createNewsSource({
        name: trimmedName,
        kind: newKind,
        region: newRegion,
        url: trimmedUrl,
        weight: Number(newWeight) || 1.0,
        enabled: true,
      });
      setSources((prev) => [...prev, res.item]);
      setNewName('');
      setNewUrl('');
      setNewWeight(1.0);
      setShowAddForm(false);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Không thêm được nguồn tin.');
    } finally {
      setAdding(false);
    }
  };

  const handleToggleEnabled = async (src: NewsSourceItem) => {
    setBusySourceId(src.id);
    setSourceError(null);
    try {
      const res = await updateNewsSource(src.id, { enabled: !src.enabled });
      setSources((prev) => prev.map((item) => (item.id === src.id ? res.item : item)));
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Không cập nhật được trạng thái nguồn.');
    } finally {
      setBusySourceId(null);
    }
  };

  const handleTestSource = async (src: NewsSourceItem) => {
    setTestingSourceId(src.id);
    try {
      const res = await testNewsSource(src.id);
      setTestResults((prev) => ({ ...prev, [src.id]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [src.id]: {
          ok: false,
          count: 0,
          sampleTitles: [],
          latencyMs: 0,
          error: err instanceof Error ? err.message : 'Kiểm tra nguồn thất bại.',
        },
      }));
    } finally {
      setTestingSourceId(null);
    }
  };

  const handleDeleteSource = async (src: NewsSourceItem) => {
    if (!window.confirm(`Xóa nguồn tin "${src.name}"?`)) return;
    setBusySourceId(src.id);
    setSourceError(null);
    try {
      await deleteNewsSource(src.id);
      setSources((prev) => prev.filter((item) => item.id !== src.id));
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Không xóa được nguồn tin.');
    } finally {
      setBusySourceId(null);
    }
  };

  const handleUpdateMaxItems = async (src: NewsSourceItem, nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number.isFinite(nextVal) ? nextVal : 10)));
    if ((src.max_items_per_run ?? 10) === clamped) return;
    setBusySourceId(src.id);
    setSourceError(null);
    try {
      const res = await updateNewsSource(src.id, { max_items_per_run: clamped });
      setSources((prev) => prev.map((item) => (item.id === src.id ? res.item : item)));
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Không cập nhật được giới hạn tin.');
    } finally {
      setBusySourceId(null);
    }
  };

  const commitReorder = async (nextOrdered: NewsSourceItem[]) => {
    setSources(nextOrdered);
    setReordering(true);
    setSourceError(null);
    try {
      const res = await reorderNewsSources(nextOrdered.map((s) => s.id));
      setSources(res.items);
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Không lưu được thứ tự ưu tiên.');
      void loadSources();
    } finally {
      setReordering(false);
    }
  };

  const handleMoveSource = (sourceId: string, delta: -1 | 1) => {
    const idx = sources.findIndex((s) => s.id === sourceId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= sources.length) return;
    const copy = [...sources];
    const [moved] = copy.splice(idx, 1);
    if (!moved) return;
    copy.splice(targetIdx, 0, moved);
    void commitReorder(copy);
  };

  const handleDropOnSource = (targetId: string) => {
    const dragId = dragSourceId;
    setDragSourceId(null);
    if (!dragId || dragId === targetId) return;
    const fromIdx = sources.findIndex((s) => s.id === dragId);
    const toIdx = sources.findIndex((s) => s.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const copy = [...sources];
    const [moved] = copy.splice(fromIdx, 1);
    if (!moved) return;
    copy.splice(toIdx, 0, moved);
    void commitReorder(copy);
  };

  const timeEstimate = useMemo(() => {
    const active = sources.filter(
      (s) => s.enabled && s.kind !== 'manual' && (s.max_items_per_run ?? 10) > 0,
    );
    const ytCount = active.filter((s) => s.kind === 'youtube').length;
    const rdCount = active.filter((s) => s.kind === 'reddit').length;
    const webCount = active.length - ytCount - rdCount;

    // Parallel lanes: YouTube (5s spacing), Reddit (5s spacing), Web (~1.5s/src)
    const ytSec = ytCount > 0 ? ytCount * 2 + Math.max(0, ytCount - 1) * 5 : 0;
    const rdSec = rdCount > 0 ? rdCount * 2 + Math.max(0, rdCount - 1) * 5 : 0;
    const webSec = webCount * 1.5;
    const fetchSec = Math.ceil(Math.max(ytSec, rdSec, webSec));

    const totalQuota = active.reduce((acc, s) => acc + (s.max_items_per_run ?? 10), 0);
    const vnCap = Math.max(2, Math.floor(newsMaxClusters / 2));
    const maxSummarize = Math.min(totalQuota, newsMaxClusters + videoMaxPerRun + vnCap);
    const summarizeMinMin = Math.round((maxSummarize * 20) / 60);
    const summarizeMaxMin = Math.max(summarizeMinMin + 1, Math.round((maxSummarize * 35) / 60));
    const fetchMin = Math.max(1, Math.ceil(fetchSec / 60));

    return {
      activeCount: active.length,
      totalQuota,
      maxSummarize,
      fetchSec,
      fetchMin,
      summarizeMinMin,
      summarizeMaxMin,
      overBudget: totalQuota > newsMaxClusters + videoMaxPerRun + vnCap,
    };
  }, [sources, newsMaxClusters, videoMaxPerRun]);

  const Wrapper = embedded ? 'div' : 'section';
  const wrapperClass = embedded
    ? 'space-y-4'
    : 'space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4';

  return (
    <Wrapper className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        {!embedded ? (
          <>
            <div className="flex items-center gap-2">
              <Newspaper size={16} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                Cài đặt Tin tức AI
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {syncing && (
                <button
                  type="button"
                  onClick={() => void stopNewsSync()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
                >
                  <Square size={12} strokeWidth={2} />
                  <span>Dừng quét</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleNewsSync}
                disabled={syncing}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              >
                {syncing ? (
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                )}
                <span>{syncing ? 'Đang quét tin…' : 'Quét tin ngay'}</span>
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-[12px] text-[var(--text-muted)]">
              {timeEstimate.activeCount}/{sources.length} nguồn đang bật · quota {timeEstimate.totalQuota} tin/lượt
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              Chạy hoặc dừng quét tin tại tab Quốc tế / Việt Nam hoặc Hệ thống &amp; Logs.
            </span>
          </div>
        )}
      </div>

      {syncToast && (
        <div
          role="status"
          className={`rounded-[8px] border px-3 py-2 text-[12px] ${
            syncToast.kind === 'ok'
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          {syncToast.text}
        </div>
      )}

      {/* Pipeline config fields (saved via main Save Settings button) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={newsEnabled}
              onChange={(e) => onChangeNewsEnabled(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Bật lịch quét Tin tức AI tự động (NEWS_ENABLED)</span>
          </label>
          <HelpTip
            title="Lịch quét tin tự động"
            hint="Khi tắt, hệ thống ngừng chạy cron nền cho RSS/YouTube/Reddit nhưng bạn vẫn quét thủ công được."
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="news-cron" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>NEWS_CRON</span>
              <HelpTip
                title="Biểu thức lịch quét tin"
                hint="Gồm 5 trường cron chuẩn (phút giờ ngày tháng thứ). Hỗ trợ nhiều khung giờ cách nhau bằng dấu chấm phẩy (;)."
                steps={['Ví dụ: 30 5 * * *; 1 15 * * * = chạy lúc 05:30 và 15:01 mỗi ngày.']}
              />
            </label>
            <input
              id="news-cron"
              type="text"
              value={newsCron}
              onChange={(e) => onChangeNewsCron(e.target.value)}
              placeholder="30 5 * * *; 1 15 * * *"
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="news-max-clusters" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Cụm tin tối đa/lượt (1–60)</span>
              <HelpTip
                title="Trần cụm bài viết tóm tắt AI mỗi lượt"
                hint="Số cụm bài viết tối đa đưa qua Strata mỗi lần quét (tin vượt trần vẫn nằm trong Kho tin thô để chọn thêm)."
              />
            </label>
            <input
              id="news-max-clusters"
              type="number"
              min={1}
              max={60}
              value={newsMaxClusters}
              onChange={(e) => onChangeNewsMaxClusters(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="video-max-run" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Video tối đa/lượt (0–30)</span>
              <HelpTip
                title="Trần video YouTube mỗi lượt"
                hint="Đặt 0 nếu không muốn tự động tải transcript & tóm tắt video trong cron."
              />
            </label>
            <input
              id="video-max-run"
              type="number"
              min={0}
              max={30}
              value={videoMaxPerRun}
              onChange={(e) => onChangeVideoMaxPerRun(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="news-max-age-hours" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Tin mới tối đa (giờ, 12–720)</span>
              <HelpTip
                title="Độ tuổi tối đa của tin được nạp"
                hint="Chỉ lấy bài xuất bản trong vòng số giờ này (72h = 3 ngày, 168h = 7 ngày). Reddit có thể nới rộng hơn theo từng nguồn."
              />
            </label>
            <input
              id="news-max-age-hours"
              type="number"
              min={12}
              max={720}
              value={newsMaxItemAgeHours}
              onChange={(e) => onChangeNewsMaxItemAgeHours(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <label htmlFor="news-score-intl" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Tự đăng QT (0–100)</span>
              <HelpTip
                title="Ngưỡng tự đăng Quốc tế"
                hint="Bài Quốc tế nguồn chính thức hoặc đa nguồn đạt từ ngưỡng này trở lên sẽ tự xuất bản thay vì chờ duyệt."
              />
            </label>
            <input
              id="news-score-intl"
              type="number"
              min={0}
              max={100}
              value={newsPublishScoreIntl}
              onChange={(e) => onChangeNewsPublishScoreIntl?.(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="news-score-vn" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Tự đăng VN (0–100)</span>
              <HelpTip
                title="Ngưỡng tự đăng Việt Nam"
                hint="Bài Việt Nam dưới ngưỡng này (như PR, khuyến mãi, tin vặt) sẽ tự giữ ở mục Chờ duyệt."
              />
            </label>
            <input
              id="news-score-vn"
              type="number"
              min={0}
              max={100}
              value={newsPublishScoreVn}
              onChange={(e) => onChangeNewsPublishScoreVn?.(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="news-score-reddit" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Reddit đơn nguồn</span>
              <HelpTip
                title="Ngưỡng Reddit đơn nguồn"
                hint="Bài Reddit đơn nguồn chỉ tự đăng khi đạt ít nhất điểm này để tránh tin tán gẫu thiếu kiểm chứng."
              />
            </label>
            <input
              id="news-score-reddit"
              type="number"
              min={0}
              max={100}
              value={newsPublishScoreReddit}
              onChange={(e) => onChangeNewsPublishScoreReddit?.(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="news-ttl-days" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Giữ tin (ngày)</span>
              <HelpTip
                title="Hạn hiển thị tin đã đăng"
                hint="Tin cũ hơn số ngày này sẽ tự hết hạn và ẩn khỏi trang chính để bản tin luôn gọn nhẹ."
              />
            </label>
            <input
              id="news-ttl-days"
              type="number"
              min={1}
              max={60}
              value={newsTtlDays}
              onChange={(e) => onChangeNewsTtlDays?.(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="news-raw-prune-days" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Dọn kho thô (ngày)</span>
              <HelpTip
                title="Tự dọn kho tin thô"
                hint="Tin thô chưa gom cụm quá số ngày này sẽ tự động xóa để tránh phình dung lượng SQLite."
              />
            </label>
            <input
              id="news-raw-prune-days"
              type="number"
              min={3}
              max={90}
              value={newsRawPruneDays}
              onChange={(e) => onChangeNewsRawPruneDays?.(Number(e.target.value))}
              className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px]"
            />
          </div>
        </div>

        <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="reader-profile" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Hồ sơ người đọc (SWOT) — READER_PROFILE</span>
              <HelpTip
                title="Hồ sơ cá nhân hóa SWOT"
                hint="Mô tả thiết bị, stack và mục tiêu của bạn để AI chấm độ liên quan sát thực tế khi bấm Tìm hiểu sâu."
              />
            </label>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {readerProfile.length}/1500
            </span>
          </div>
          <textarea
            id="reader-profile"
            rows={3}
            maxLength={1500}
            value={readerProfile}
            onChange={(e) => onChangeReaderProfile(e.target.value)}
            placeholder="Mô tả stack, phần cứng, mục tiêu kỹ thuật để cá nhân hóa SWOT khi Tìm hiểu sâu…"
            className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Dùng để chấm mức độ liên quan và sinh bảng SWOT theo stack khi bấm Tìm hiểu sâu. Xóa trống và lưu để quay về hồ sơ mặc định.
          </p>
        </div>

        <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="editorial-rules-md" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
              <span>Luật biên tập tùy chỉnh (Markdown kiểu Horizon) — EDITORIAL_RULES_MD</span>
              <HelpTip
                title="Luật biên tập kiểu Horizon"
                hint="Tùy biến cách AI đánh giá và nhấn mạnh chi tiết trong bài mà không cần sửa code hay làm vỡ KV prefix cache."
                steps={[
                  'Viết mỗi quy tắc thành 1 dòng gạch đầu dòng ngắn (ví dụ: ưu tiên benchmark, nêu giá API).',
                  'Bấm Lưu cài đặt ở thanh dưới cùng.',
                  'Từ lượt quét hoặc Tóm tắt lại tiếp theo, AI sẽ tự áp dụng quy tắc này.',
                ]}
              />
            </label>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {editorialRulesMd.length}/3000
            </span>
          </div>
          <textarea
            id="editorial-rules-md"
            rows={4}
            maxLength={3000}
            value={editorialRulesMd}
            onChange={(e) => onChangeEditorialRulesMd?.(e.target.value)}
            placeholder="Ví dụ:&#10;- Ưu tiên tin có benchmark thực tế hoặc mã nguồn mở chạy local.&#10;- Giảm điểm các bài PR gọi vốn không có sản phẩm dùng được.&#10;- Luôn nêu rõ chi phí API nếu bài viết đề cập."
            className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[16px] sm:text-[12px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Được nạp vào user prompt khi tóm tắt tin Quốc tế (không làm vỡ KV prefix cache của Strata).
          </p>
        </div>

        <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
          <label htmlFor="rsshub-base-url" className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>RSSHUB_BASE_URL (tùy chọn, dùng sidecar nội bộ cho YouTube &amp; Reddit)</span>
            <HelpTip
              title="RSSHub nội bộ"
              hint="Dịch vụ sidecar chuyển các nguồn hay chặn bot (Reddit, YouTube) sang RSS ổn định hơn. Để trống sẽ tự tải trực tiếp."
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="rsshub-base-url"
              type="text"
              value={rsshubBaseUrl}
              onChange={(e) => onChangeRsshubBaseUrl(e.target.value)}
              placeholder="http://rsshub:1200"
              className="num-tabular h-10 sm:h-8 min-w-0 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              onClick={onTestRsshub}
              disabled={testingRsshub || disableRsshubTest || saving}
              className="radar-transition-surface inline-flex h-10 sm:h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
            >
              {testingRsshub ? (
                <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <PlugZap size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
              )}
              <span>Test RSSHub</span>
            </button>
          </div>
          {rsshubTestResult && (
            <div
              className={`inline-flex flex-wrap items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[12px] ${
                rsshubTestResult.ok
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
              }`}
            >
              {rsshubTestResult.ok ? (
                <Check size={13} strokeWidth={1.5} />
              ) : (
                <XCircle size={13} strokeWidth={1.5} />
              )}
              <span>{rsshubTestResult.message}</span>
              <span className="num-tabular opacity-80">({rsshubTestResult.latencyMs} ms)</span>
              {rsshubTestResult.detail && (
                <span className="text-[var(--text-secondary)]">{rsshubTestResult.detail}</span>
              )}
            </div>
          )}
          <p className="text-[11px] text-[var(--text-muted)]">
            Khi để trống hoặc RSSHub tạm lỗi, hệ thống tự động fallback về nguồn trực tiếp.
          </p>
        </div>

        {youtubeApiKeySlot && (
          <div className="border-t border-[var(--border-hairline)] pt-3">
            {youtubeApiKeySlot}
          </div>
        )}
      </div>

      {/* Dynamic Source Manager */}
      <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`radar-transition-surface h-7 rounded-[6px] border px-2.5 text-[12px] font-medium ${
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
            <span className="num-tabular pl-1 text-[12px] text-[var(--text-muted)]">
              {filteredSources.length} nguồn
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAddForm((prev) => !prev);
              setAddError(null);
            }}
            className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            {showAddForm ? <X size={13} strokeWidth={1.5} /> : <Plus size={13} strokeWidth={1.5} />}
            <span>{showAddForm ? 'Đóng' : 'Thêm nguồn'}</span>
          </button>
        </div>

        {showAddForm && (
          <div
            role="group"
            aria-label="Thêm nguồn tin mới"
            className="space-y-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="new-src-name" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tên nguồn
                </label>
                <input
                  id="new-src-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ví dụ: Anthropic Engineering"
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="new-src-kind" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Loại
                </label>
                <select
                  id="new-src-kind"
                  value={newKind}
                  onChange={(e) => {
                    const next = e.target.value as NewsSourceKind;
                    setNewKind(next);
                    if (next === 'vn_rss') setNewRegion('vn');
                  }}
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[16px] sm:text-[13px]"
                >
                  <option value="rss">RSS / Atom</option>
                  <option value="vn_rss">Báo VN RSS</option>
                  <option value="reddit">Reddit (.rss)</option>
                  <option value="youtube">YouTube Atom</option>
                  <option value="hn">Hacker News</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="new-src-region" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Vùng
                </label>
                <select
                  id="new-src-region"
                  value={newRegion}
                  onChange={(e) => setNewRegion(e.target.value as NewsRegion)}
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[16px] sm:text-[13px]"
                >
                  <option value="intl">Quốc tế</option>
                  <option value="vn">Việt Nam</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1 sm:col-span-3">
                <label htmlFor="new-src-url" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  URL feed công khai (http/https)
                </label>
                <input
                  id="new-src-url"
                  type="url"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://example.com/feed.xml"
                  className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="new-src-weight" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Trọng số
                </label>
                <input
                  id="new-src-weight"
                  type="number"
                  min={0.1}
                  max={5}
                  step={0.1}
                  value={newWeight}
                  onChange={(e) => setNewWeight(Number(e.target.value))}
                  className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-[16px] sm:text-[13px]"
                />
              </div>
            </div>

            {addError && (
              <div className="text-[12px] text-[var(--sem-danger)]">{addError}</div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleAddSource}
                disabled={adding || !newName.trim() || !newUrl.trim()}
                className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {adding ? (
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                ) : (
                  <Plus size={14} strokeWidth={1.5} />
                )}
                <span>{adding ? 'Đang lưu…' : 'Lưu nguồn mới'}</span>
              </button>
            </div>
          </div>
        )}

        {sourceError && (
          <div className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12px] text-[var(--sem-danger)]">
            {sourceError}
          </div>
        )}

        {loading ? (
          <div className="py-4 text-[12px] text-[var(--text-muted)]">Đang tải danh sách nguồn…</div>
        ) : filteredSources.length === 0 ? (
          <div className="py-4 text-[12px] text-[var(--text-muted)]">Chưa có nguồn tin nào phù hợp bộ lọc.</div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {filteredSources.map((src) => {
              const testRes = testResults[src.id];
              const isEditingRow = editingSourceId === src.id;
              const isBusy = busySourceId === src.id || reordering || (isEditingRow && savingEdit);
              const dragDisabled = reordering || saving || isEditingRow;
              const isTesting = testingSourceId === src.id;
              const globalIdx = sources.findIndex((s) => s.id === src.id);
              const canMoveUp = globalIdx > 0;
              const canMoveDown = globalIdx >= 0 && globalIdx < sources.length - 1;
              return (
                <div
                  key={src.id}
                  draggable={!dragDisabled}
                  onDragStart={(e) => {
                    if (dragDisabled) {
                      e.preventDefault();
                      return;
                    }
                    setDragSourceId(src.id);
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (!dragDisabled) handleDropOnSource(src.id);
                  }}
                  onDragEnd={() => setDragSourceId(null)}
                  className={`space-y-2 px-3 py-2.5 ${
                    dragSourceId === src.id ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        title="Kéo thả để sắp xếp ưu tiên"
                        className={`hidden text-[var(--text-muted)] sm:inline-flex ${
                          dragDisabled ? 'cursor-not-allowed opacity-50' : 'cursor-grab'
                        }`}
                      >
                        <GripVertical size={14} strokeWidth={1.5} />
                      </span>
                      <span className="num-tabular w-5 shrink-0 text-center text-[11px] text-[var(--text-muted)]">
                        {globalIdx + 1}
                      </span>
                      <input
                        type="checkbox"
                        checked={src.enabled}
                        disabled={isBusy}
                        onChange={() => void handleToggleEnabled(src)}
                        aria-label={`Bật nguồn ${src.name}`}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-[13px] font-medium ${
                              src.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] line-through'
                            }`}
                          >
                            {src.name}
                          </span>
                          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            {KIND_LABELS[src.kind]}
                          </span>
                          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                            {src.region === 'vn' ? 'VN' : 'Quốc tế'}
                          </span>
                          <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                            w={src.weight.toFixed(1)}
                          </span>
                          {typeof src.item_count === 'number' && src.item_count > 0 && (
                            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
                              · {src.item_count} tin
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-muted)]" title={src.url}>
                          {src.url}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {src.kind !== 'manual' && (
                        <label
                          title="Số tin tối đa lấy về mỗi lượt cron (0 = bỏ qua quét tự động)"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]"
                        >
                          <span>Max</span>
                          <input
                            key={`${src.id}-${src.max_items_per_run ?? 10}`}
                            type="number"
                            min={0}
                            max={100}
                            defaultValue={src.max_items_per_run ?? 10}
                            disabled={isBusy}
                            onBlur={(e) => void handleUpdateMaxItems(src, Number(e.target.value))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            aria-label={`Số tin tối đa mỗi lượt cho ${src.name}`}
                            className="num-tabular h-7 w-12 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 text-center text-[12px] text-[var(--text-primary)]"
                          />
                        </label>
                      )}

                      <button
                        type="button"
                        disabled={!canMoveUp || isBusy}
                        onClick={() => handleMoveSource(src.id, -1)}
                        aria-label={`Tăng ưu tiên ${src.name}`}
                        title="Tăng ưu tiên"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      >
                        <ArrowUp size={12} strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        disabled={!canMoveDown || isBusy}
                        onClick={() => handleMoveSource(src.id, 1)}
                        aria-label={`Giảm ưu tiên ${src.name}`}
                        title="Giảm ưu tiên"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                      >
                        <ArrowDown size={12} strokeWidth={1.75} />
                      </button>

                      <button
                        type="button"
                        onClick={() => (isEditingRow ? cancelEditSource() : startEditSource(src))}
                        disabled={isBusy || isTesting}
                        aria-label={`Sửa nguồn ${src.name}`}
                        aria-pressed={isEditingRow}
                        className={`radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed ${
                          isEditingRow
                            ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <Pencil size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                        <span>Sửa</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleTestSource(src)}
                        disabled={isTesting || isBusy}
                        className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        {isTesting ? (
                          <Loader2 size={12} strokeWidth={1.5} className="animate-spin" />
                        ) : (
                          <PlugZap size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                        )}
                        <span>Test</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteSource(src)}
                        disabled={isBusy || isTesting}
                        aria-label={`Xóa nguồn ${src.name}`}
                        className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--sem-danger-border)] hover:text-[var(--sem-danger)] disabled:opacity-50"
                      >
                        <Trash2 size={12} strokeWidth={1.5} />
                        <span>Xóa</span>
                      </button>
                    </div>
                  </div>

                  {isEditingRow && (
                    <div
                      role="group"
                      aria-label={`Chỉnh sửa nguồn ${src.name}`}
                      className="space-y-3 rounded-[8px] border border-[var(--accent-border)] bg-[var(--bg-card)] p-3"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                        <div className="space-y-1 sm:col-span-2">
                          <label
                            htmlFor={`edit-src-name-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Tên nguồn
                          </label>
                          <input
                            id={`edit-src-name-${src.id}`}
                            type="text"
                            maxLength={120}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-src-kind-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Loại
                          </label>
                          <select
                            id={`edit-src-kind-${src.id}`}
                            value={editKind}
                            onChange={(e) => setEditKind(e.target.value as NewsSourceKind)}
                            className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          >
                            <option value="rss">RSS / Atom</option>
                            <option value="vn_rss">Báo VN RSS</option>
                            <option value="reddit">Reddit (.rss)</option>
                            <option value="youtube">YouTube Atom</option>
                            <option value="hn">Hacker News</option>
                            {src.kind === 'manual' && <option value="manual">Nạp tay</option>}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-src-region-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Vùng
                          </label>
                          <select
                            id={`edit-src-region-${src.id}`}
                            value={editRegion}
                            onChange={(e) => setEditRegion(e.target.value as NewsRegion)}
                            className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          >
                            <option value="intl">Quốc tế</option>
                            <option value="vn">Việt Nam</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                        <div className="space-y-1 sm:col-span-3">
                          <label
                            htmlFor={`edit-src-url-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            URL
                          </label>
                          <input
                            id={`edit-src-url-${src.id}`}
                            type="text"
                            maxLength={1000}
                            value={editUrl}
                            onChange={(e) => setEditUrl(e.target.value)}
                            className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-src-channel-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Channel ID
                          </label>
                          <input
                            id={`edit-src-channel-${src.id}`}
                            type="text"
                            maxLength={120}
                            value={editChannelId}
                            onChange={(e) => setEditChannelId(e.target.value)}
                            placeholder="(tùy chọn)"
                            className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-src-weight-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Trọng số
                          </label>
                          <input
                            id={`edit-src-weight-${src.id}`}
                            type="number"
                            min={0.1}
                            max={5}
                            step={0.1}
                            value={editWeight}
                            onChange={(e) => setEditWeight(Number(e.target.value))}
                            className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`edit-src-max-${src.id}`}
                            className="text-[12px] font-medium text-[var(--text-secondary)]"
                          >
                            Max/lượt
                          </label>
                          <input
                            id={`edit-src-max-${src.id}`}
                            type="number"
                            min={0}
                            max={100}
                            value={editMaxItems}
                            onChange={(e) => setEditMaxItems(Number(e.target.value))}
                            className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                          />
                        </div>
                      </div>

                      {editSourceError && (
                        <div className="text-[12px] text-[var(--sem-danger)]">{editSourceError}</div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={cancelEditSource}
                          className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            !isSourceEditDirty || savingEdit || !editName.trim() || !editUrl.trim()
                          }
                          onClick={() => void saveEditSource(src)}
                          className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {savingEdit ? (
                            <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                          ) : (
                            <Save size={13} strokeWidth={1.5} />
                          )}
                          <span>{savingEdit ? 'Đang lưu…' : 'Lưu'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {src.last_error && !testRes && (
                    <div className="text-[11px] text-[var(--sem-danger)]">
                      Lỗi gần nhất: {src.last_error}
                    </div>
                  )}

                  {testRes && (
                    <div
                      className={`flex flex-wrap items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[11px] ${
                        testRes.ok
                          ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                          : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                      }`}
                    >
                      {testRes.ok ? (
                        <Check size={12} strokeWidth={1.5} />
                      ) : (
                        <XCircle size={12} strokeWidth={1.5} />
                      )}
                      <span className="num-tabular">
                        {testRes.ok
                          ? `${testRes.count} mục · ${testRes.latencyMs} ms`
                          : `Lỗi · ${testRes.latencyMs} ms`}
                      </span>
                      {testRes.sampleTitles[0] && (
                        <span className="truncate text-[var(--text-secondary)]">
                          : {testRes.sampleTitles[0]}
                        </span>
                      )}
                      {testRes.error && (
                        <span className="text-[var(--sem-danger)]">: {testRes.error}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Live Cron Timing Estimate Bar */}
        {!loading && sources.length > 0 && (
          <div className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[var(--text-primary)]">
                Ước lượng thời gian mỗi lượt quét (3 luồng song song)
              </span>
              <span className="num-tabular text-[var(--accent-text)]">
                ~{timeEstimate.fetchMin} phút tải nguồn + {timeEstimate.summarizeMinMin} đến {timeEstimate.summarizeMaxMin} phút tóm tắt AI
              </span>
            </div>
            <div className="num-tabular flex flex-wrap gap-x-4 gap-y-0.5 text-[var(--text-muted)]">
              <span>{timeEstimate.activeCount} nguồn bật</span>
              <span>Tổng quota lưu kho: {timeEstimate.totalQuota} tin/lượt</span>
              <span>Trần tóm tắt Strata: {timeEstimate.maxSummarize} cụm (round-robin theo ưu tiên)</span>
            </div>
            {timeEstimate.overBudget && (
              <div className="text-[var(--sem-warning)]">
                Tổng quota ({timeEstimate.totalQuota}) lớn hơn trần tóm tắt mỗi lượt ({timeEstimate.maxSummarize}). Tin còn lại sẽ lưu trong Kho tin thô để bạn chọn thủ công sau khi quét.
              </div>
            )}
          </div>
        )}
      </div>
    </Wrapper>
  );
}
