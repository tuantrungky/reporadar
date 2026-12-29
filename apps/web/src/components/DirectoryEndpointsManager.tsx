import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Info,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { fetchSettings, saveSettings, testDirectoryEndpoint } from '../api';
import type {
  DirectoryEndpointConfig,
  DirectoryEndpointKind,
  TestDirectoryEndpointResult,
} from '../types';

export interface DirectoryEndpointsManagerProps {
  endpoints?: DirectoryEndpointConfig[];
  onChange?: (next: DirectoryEndpointConfig[]) => void;
  disabled?: boolean;
  standalone?: boolean;
  onSaved?: () => void;
  onClose?: () => void;
}

type TestResults = Record<string, TestDirectoryEndpointResult>;

const MAX_ENDPOINTS = 10;

const KINDS: DirectoryEndpointKind[] = ['goodaistack_html', 'goodailist_json', 'auto'];

const KIND_LABEL: Record<DirectoryEndpointKind, string> = {
  goodaistack_html: 'GoodAIStack HTML',
  goodailist_json: 'GoodAIList JSON',
  auto: 'Tự động',
};

const KIND_OPTIONS: Array<{ value: DirectoryEndpointKind; label: string }> = [
  { value: 'auto', label: 'Tự động nhận diện (khuyến nghị)' },
  { value: 'goodaistack_html', label: 'GoodAIStack HTML (/repos)' },
  { value: 'goodailist_json', label: 'GoodAIList JSON API' },
];

const INPUT_CLASS =
  'radar-transition-surface w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-border)]';

const PRIMARY_BTN_CLASS =
  'radar-transition-surface inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50';

const GHOST_BTN_CLASS =
  'radar-transition-surface inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50';

export const DEFAULT_DIRECTORY_ENDPOINTS: DirectoryEndpointConfig[] = [
  {
    id: 'goodaistack-repos',
    name: 'GoodAIStack HTML (/repos)',
    url: 'https://goodaistack.com/repos',
    kind: 'goodaistack_html',
    enabled: true,
  },
  {
    id: 'goodailist-api',
    name: 'GoodAIList JSON API (Legacy)',
    url: 'https://goodailist.com/api/repos',
    kind: 'goodailist_json',
    enabled: true,
  },
];

function cloneEndpoints(list: DirectoryEndpointConfig[]): DirectoryEndpointConfig[] {
  return list.map((ep) => ({ ...ep }));
}

function withoutKey(source: TestResults, key: string): TestResults {
  const next: TestResults = {};
  for (const entry of Object.entries(source)) {
    if (entry[0] !== key) next[entry[0]] = entry[1];
  }
  return next;
}

function normalizeEndpoints(raw: unknown): DirectoryEndpointConfig[] | null {
  if (!Array.isArray(raw)) return null;
  const list: DirectoryEndpointConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<DirectoryEndpointConfig>;
    if (typeof candidate.url !== 'string' || candidate.url.trim() === '') continue;
    const kind = KINDS.includes(candidate.kind as DirectoryEndpointKind)
      ? (candidate.kind as DirectoryEndpointKind)
      : 'auto';
    list.push({
      id:
        typeof candidate.id === 'string' && candidate.id.trim() !== ''
          ? candidate.id
          : `custom-${Date.now().toString(36)}-${list.length}`,
      name:
        typeof candidate.name === 'string' && candidate.name.trim() !== ''
          ? candidate.name
          : 'Endpoint',
      url: candidate.url.trim(),
      kind,
      enabled: candidate.enabled !== false,
    });
  }
  return list;
}

function validateEndpoint(name: string, url: string): string | null {
  if (name.trim() === '') return 'Tên endpoint không được để trống.';
  const trimmed = url.trim();
  if (trimmed === '') return 'URL không được để trống.';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'URL không hợp lệ.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'URL phải bắt đầu bằng http:// hoặc https://';
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return 'URL không được chứa tên đăng nhập hoặc mật khẩu.';
  }
  return null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface IconButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  children: ReactNode;
}

function IconButton({ label, onClick, disabled = false, tone = 'default', children }: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={[
        'radar-transition-surface inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border',
        tone === 'danger'
          ? 'border-[var(--sem-danger-border)] text-[var(--sem-danger)] hover:bg-[var(--sem-danger-bg)]'
          : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]',
        'disabled:cursor-not-allowed disabled:opacity-40',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

function TestResultBadge({ result }: { result: TestDirectoryEndpointResult }) {
  return (
    <div
      className={[
        'mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[8px] border px-2.5 py-1.5 text-[11px]',
        result.ok
          ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
          : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]',
      ].join(' ')}
    >
      {result.ok ? <Check size={13} className="shrink-0" /> : <AlertTriangle size={13} className="shrink-0" />}
      <span className="font-medium">{result.message}</span>
      <span className="num-tabular opacity-80">({result.latencyMs} ms)</span>
      {result.ok ? (
        <span className="min-w-0 break-words text-[var(--text-secondary)]">
          {result.repoCount} repo
          {result.sampleTop3.length > 0 ? ` · ${result.sampleTop3.join(', ')}` : ''}
        </span>
      ) : result.detail !== '' ? (
        <span className="min-w-0 break-words text-[var(--text-secondary)]">{result.detail}</span>
      ) : null}
    </div>
  );
}

export function DirectoryEndpointsManager(props: DirectoryEndpointsManagerProps) {
  const { endpoints, onChange, disabled = false, standalone = false, onSaved, onClose } = props;

  const [localItems, setLocalItems] = useState<DirectoryEndpointConfig[]>(() =>
    cloneEndpoints(DEFAULT_DIRECTORY_ENDPOINTS),
  );
  const [loading, setLoading] = useState<boolean>(standalone);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [testResults, setTestResults] = useState<TestResults>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [addName, setAddName] = useState('');
  const [addUrl, setAddUrl] = useState('');
  const [addKind, setAddKind] = useState<DirectoryEndpointKind>('auto');
  const [addError, setAddError] = useState<string | null>(null);
  const [addBusy, setAddBusy] = useState(false);
  const [addTest, setAddTest] = useState<TestDirectoryEndpointResult | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editKind, setEditKind] = useState<DirectoryEndpointKind>('auto');
  const [editError, setEditError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!standalone) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchSettings()
      .then((res) => {
        if (cancelled) return;
        const normalized = normalizeEndpoints(res.values.DIRECTORY_ENDPOINTS);
        setLocalItems(
          normalized !== null && normalized.length > 0
            ? normalized
            : cloneEndpoints(DEFAULT_DIRECTORY_ENDPOINTS),
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(errorMessage(err));
        setLocalItems(cloneEndpoints(DEFAULT_DIRECTORY_ENDPOINTS));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [standalone]);

  const items = standalone ? localItems : (endpoints ?? DEFAULT_DIRECTORY_ENDPOINTS);
  const enabledCount = items.filter((ep) => ep.enabled).length;
  const canAdd = items.length < MAX_ENDPOINTS;
  const actionsDisabled = disabled || busyId !== null || loading;

  const commit = useCallback(
    (next: DirectoryEndpointConfig[]) => {
      if (standalone) {
        setLocalItems(next);
      } else {
        onChange?.(next);
      }
    },
    [standalone, onChange],
  );

  const handleToggle = (index: number) => {
    commit(items.map((ep, i) => (i === index ? { ...ep, enabled: !ep.enabled } : ep)));
  };

  const handleMove = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = cloneEndpoints(items);
    const moved = next.splice(index, 1)[0];
    next.splice(target, 0, moved);
    commit(next);
  };

  const handleDelete = (index: number) => {
    const ep = items[index];
    commit(items.filter((_, i) => i !== index));
    setTestResults((prev) => withoutKey(prev, ep.id));
    if (editingId === ep.id) setEditingId(null);
  };

  const handleReset = () => {
    commit(cloneEndpoints(DEFAULT_DIRECTORY_ENDPOINTS));
    setTestResults({});
    setAddTest(null);
    setShowAdd(false);
    setAddError(null);
    setEditingId(null);
    setEditError(null);
    setSaveFeedback(null);
  };

  const handleTest = async (ep: DirectoryEndpointConfig) => {
    setBusyId(ep.id);
    try {
      const res = await testDirectoryEndpoint({ url: ep.url, kind: ep.kind });
      setTestResults((prev) => ({ ...prev, [ep.id]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [ep.id]: {
          ok: false,
          latencyMs: 0,
          detectedKind: null,
          repoCount: 0,
          sampleTop3: [],
          message: 'Không kết nối được endpoint',
          detail: errorMessage(err),
        },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (ep: DirectoryEndpointConfig) => {
    setEditingId(ep.id);
    setEditName(ep.name);
    setEditUrl(ep.url);
    setEditKind(ep.kind);
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = () => {
    const error = validateEndpoint(editName, editUrl);
    if (error !== null) {
      setEditError(error);
      return;
    }
    commit(
      items.map((ep) =>
        ep.id === editingId
          ? { ...ep, name: editName.trim(), url: editUrl.trim(), kind: editKind }
          : ep,
      ),
    );
    setEditingId(null);
    setEditError(null);
  };

  const toggleAddForm = () => {
    setShowAdd((prev) => {
      if (prev) {
        setAddError(null);
        setAddTest(null);
      }
      return !prev;
    });
  };

  const handleAddTest = async () => {
    const error = validateEndpoint(addName, addUrl);
    if (error !== null) {
      setAddError(error);
      return;
    }
    setAddError(null);
    setAddTest(null);
    setAddBusy(true);
    try {
      const res = await testDirectoryEndpoint({ url: addUrl.trim(), kind: addKind });
      setAddTest(res);
    } catch (err) {
      setAddTest({
        ok: false,
        latencyMs: 0,
        detectedKind: null,
        repoCount: 0,
        sampleTop3: [],
        message: 'Không kết nối được endpoint',
        detail: errorMessage(err),
      });
    } finally {
      setAddBusy(false);
    }
  };

  const handleAdd = () => {
    const error = validateEndpoint(addName, addUrl);
    if (error !== null) {
      setAddError(error);
      return;
    }
    const next: DirectoryEndpointConfig = {
      id: `custom-${Date.now().toString(36)}`,
      name: addName.trim(),
      url: addUrl.trim(),
      kind: addKind,
      enabled: true,
    };
    commit([...items, next]);
    setAddName('');
    setAddUrl('');
    setAddKind('auto');
    setAddError(null);
    setAddTest(null);
    setShowAdd(false);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveFeedback(null);
    try {
      await saveSettings({ DIRECTORY_ENDPOINTS: items });
      setSaveFeedback({ ok: true, message: 'Đã lưu danh sách endpoint.' });
      onSaved?.();
    } catch (err) {
      setSaveFeedback({ ok: false, message: `Lưu thất bại: ${errorMessage(err)}` });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 sm:p-4"
      aria-label="Quản lý endpoint đồng bộ"
    >
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Danh sách endpoint đồng bộ
            </h3>
            <span className="num-tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {enabledCount}/{items.length} đang bật
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Tối đa {MAX_ENDPOINTS} endpoint. Kéo thứ tự bằng nút lên/xuống.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={PRIMARY_BTN_CLASS}
            onClick={toggleAddForm}
            disabled={disabled || loading || (!showAdd && !canAdd)}
            title={canAdd ? 'Thêm endpoint mới' : `Đã đạt giới hạn ${MAX_ENDPOINTS} endpoint`}
          >
            <Plus size={14} />
            Thêm endpoint
          </button>
          <button
            type="button"
            className={GHOST_BTN_CLASS}
            onClick={handleReset}
            disabled={disabled || loading}
            title="Khôi phục danh sách mặc định"
          >
            <RotateCcw size={14} />
            Khôi phục mặc định
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3 py-2">
        <Info size={14} className="mt-[2px] shrink-0 text-[var(--accent)]" />
        <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
          Hệ thống thử lần lượt từng endpoint đang bật từ trên xuống dưới. Nếu tất cả đều lỗi,
          RepoRadar tự động chuyển sang dự phòng GitHub Trending.
        </p>
      </div>

      {loading ? (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" />
          Đang tải danh sách endpoint...
        </div>
      ) : null}

      {loadError !== null ? (
        <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-3 py-2 text-[11.5px] text-[var(--sem-warning)]">
          <AlertTriangle size={14} className="mt-[2px] shrink-0" />
          <span className="min-w-0 break-words">
            Không tải được cài đặt đã lưu, đang hiển thị giá trị mặc định. {loadError}
          </span>
        </div>
      ) : null}

      {items.length === 0 ? (
        <p className="mt-3 rounded-[8px] border border-dashed border-[var(--border-strong)] px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
          Chưa có endpoint nào. Hãy thêm endpoint mới hoặc khôi phục mặc định.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((ep, index) => {
            const result = testResults[ep.id];
            const isEditing = editingId === ep.id;
            const isBusy = busyId === ep.id;
            return (
              <li
                key={ep.id}
                className="radar-transition-surface rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 sm:p-3"
              >
                <div className="flex flex-wrap items-start gap-2 sm:gap-3">
                  <span className="num-tabular mt-[2px] shrink-0 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                    #{index + 1}
                  </span>

                  <label
                    className="mt-[2px] flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]"
                    title={ep.enabled ? 'Đang bật' : 'Đang tắt'}
                  >
                    <input
                      type="checkbox"
                      checked={ep.enabled}
                      onChange={() => handleToggle(index)}
                      disabled={disabled || loading}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <span>{ep.enabled ? 'Bật' : 'Tắt'}</span>
                  </label>

                  <div className="min-w-0 flex-1 basis-full sm:basis-[260px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--text-primary)]">
                        {ep.name}
                      </span>
                      <span className="shrink-0 rounded-full border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 py-[1px] text-[10px] font-medium text-[var(--accent-text)]">
                        {KIND_LABEL[ep.kind]}
                      </span>
                    </div>
                    <p
                      className="mt-0.5 font-mono text-[11px] truncate text-[var(--text-muted)]"
                      title={ep.url}
                    >
                      {ep.url}
                    </p>
                  </div>

                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <IconButton
                      label="Chuyển lên"
                      onClick={() => handleMove(index, -1)}
                      disabled={actionsDisabled || index === 0}
                    >
                      <ArrowUp size={14} />
                    </IconButton>
                    <IconButton
                      label="Chuyển xuống"
                      onClick={() => handleMove(index, 1)}
                      disabled={actionsDisabled || index === items.length - 1}
                    >
                      <ArrowDown size={14} />
                    </IconButton>
                    <IconButton
                      label="Test thử endpoint"
                      onClick={() => void handleTest(ep)}
                      disabled={actionsDisabled}
                    >
                      {isBusy ? <Loader2 size={14} className="animate-spin" /> : <PlugZap size={14} />}
                    </IconButton>
                    <IconButton
                      label="Chỉnh sửa"
                      onClick={() => startEdit(ep)}
                      disabled={actionsDisabled}
                    >
                      <Pencil size={14} />
                    </IconButton>
                    <IconButton
                      label="Xóa"
                      tone="danger"
                      onClick={() => handleDelete(index)}
                      disabled={actionsDisabled}
                    >
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                </div>

                {result !== undefined ? <TestResultBadge result={result} /> : null}

                {isEditing ? (
                  <div className="mt-3 rounded-[8px] border border-[var(--accent-border)] bg-[var(--bg-raised)] p-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
                        <span>Tên endpoint</span>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className={INPUT_CLASS}
                          placeholder="Tên dễ nhận biết"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
                        <span>URL</span>
                        <input
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                          className={`${INPUT_CLASS} font-mono text-[11px]`}
                          placeholder="https://..."
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)] sm:col-span-2">
                        <span>Loại parser</span>
                        <select
                          value={editKind}
                          onChange={(e) => setEditKind(e.target.value as DirectoryEndpointKind)}
                          className={INPUT_CLASS}
                        >
                          {KIND_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {editError !== null ? (
                      <p className="mt-2 text-[11px] text-[var(--sem-danger)]">{editError}</p>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={PRIMARY_BTN_CLASS}
                        onClick={handleSaveEdit}
                        disabled={disabled}
                      >
                        <Save size={14} />
                        Lưu
                      </button>
                      <button
                        type="button"
                        className={GHOST_BTN_CLASS}
                        onClick={cancelEdit}
                        disabled={disabled}
                      >
                        <X size={14} />
                        Hủy
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {showAdd ? (
        <div className="mt-3 rounded-[8px] border border-[var(--accent-border)] bg-[var(--bg-surface)] p-3">
          <p className="text-[12px] font-semibold text-[var(--text-primary)]">Thêm endpoint mới</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>Tên endpoint</span>
              <input
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                className={INPUT_CLASS}
                placeholder="Ví dụ: Kênh nội bộ"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)]">
              <span>URL</span>
              <input
                value={addUrl}
                onChange={(e) => setAddUrl(e.target.value)}
                className={`${INPUT_CLASS} font-mono text-[11px]`}
                placeholder="https://..."
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[var(--text-secondary)] sm:col-span-2">
              <span>Loại parser</span>
              <select
                value={addKind}
                onChange={(e) => setAddKind(e.target.value as DirectoryEndpointKind)}
                className={INPUT_CLASS}
              >
                {KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {addError !== null ? (
            <p className="mt-2 text-[11px] text-[var(--sem-danger)]">{addError}</p>
          ) : null}

          {addTest !== null ? <TestResultBadge result={addTest} /> : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={GHOST_BTN_CLASS}
              onClick={() => void handleAddTest()}
              disabled={disabled || addBusy}
            >
              {addBusy ? <Loader2 size={14} className="animate-spin" /> : <PlugZap size={14} />}
              Test thử
            </button>
            <button
              type="button"
              className={PRIMARY_BTN_CLASS}
              onClick={handleAdd}
              disabled={disabled || !canAdd}
            >
              <Plus size={14} />
              Thêm
            </button>
            <button
              type="button"
              className={GHOST_BTN_CLASS}
              onClick={toggleAddForm}
              disabled={disabled}
            >
              <X size={14} />
              Hủy
            </button>
            {!canAdd ? (
              <span className="self-center text-[11px] text-[var(--sem-warning)]">
                Đã đạt giới hạn {MAX_ENDPOINTS} endpoint.
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {standalone ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
          <button
            type="button"
            className={PRIMARY_BTN_CLASS}
            onClick={() => void handleSave()}
            disabled={disabled || saving || loading}
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Lưu danh sách
          </button>
          {onClose ? (
            <button
              type="button"
              className={GHOST_BTN_CLASS}
              onClick={onClose}
              disabled={saving}
            >
              Đóng
            </button>
          ) : null}
          {saveFeedback !== null ? (
            <span
              className={[
                'num-tabular rounded-[8px] border px-2.5 py-1 text-[11px]',
                saveFeedback.ok
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]',
              ].join(' ')}
            >
              {saveFeedback.message}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default DirectoryEndpointsManager;