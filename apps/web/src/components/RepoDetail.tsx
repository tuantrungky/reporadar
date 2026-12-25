import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  ExternalLink,
  EyeOff,
  History,
  Loader2,
  Pencil,
  Save,
  Star,
  Terminal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { chatWithRepo, exportRepoToObsidian, updateRepo } from '../api';
import { renderSafeInlineMarkdown, renderSafeMarkdown } from '../sanitize';
import type { AnalysisJob, RepoAnalysis, RepoDetailResponse, UserStatus } from '../types';
import { formatDateTime } from '../utils/format';
import { Keycap } from './Keycap';
import { NasDeepChatPanel } from './NasDeepChatPanel';
import { StarsSparkline } from './StarsSparkline';

interface RepoDetailProps {
  detail: RepoDetailResponse | null;
  loading: boolean;
  activeJob: AnalysisJob | null;
  onUpdateStatus: (repoId: string, status: UserStatus) => Promise<void> | void;
  onTriggerDeepAnalyze: (repoId: string) => Promise<void> | void;
  onRepoUpdated?: (repoId: string) => Promise<void> | void;
}

function CopyButton({
  text,
  label,
  compact = false,
}: {
  text: string;
  label: string;
  compact?: boolean;
}) {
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
      onClick={handleCopy}
      className={`radar-transition-surface inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] ${
        compact ? 'h-7 px-2' : 'h-8 px-2.5'
      }`}
    >
      {copied ? (
        <Check size={14} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
      ) : (
        <Copy size={14} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
      )}
      <span>{copied ? 'Đã copy' : label}</span>
    </button>
  );
}

function recommendationBadge(rec: 'install' | 'watch' | 'skip') {
  if (rec === 'install') {
    return {
      label: 'Nên cài thử',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (rec === 'watch') {
    return {
      label: 'Theo dõi thêm',
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
    };
  }
  return {
    label: 'Khuyên bỏ qua',
    cls: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]',
  };
}

export function RepoDetail({
  detail,
  loading,
  activeJob,
  onUpdateStatus,
  onTriggerDeepAnalyze,
  onRepoUpdated,
}: RepoDetailProps) {
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showSkipCommands, setShowSkipCommands] = useState(false);
  const [exportingObsidian, setExportingObsidian] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [submittingAnalyze, setSubmittingAnalyze] = useState(false);
  const [obsidianResult, setObsidianResult] = useState<{
    ok: boolean;
    path?: string;
    error?: string;
  } | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
  const [editDescription, setEditDescription] = useState('');
  const [editArtifactType, setEditArtifactType] = useState('');
  const [editLayer, setEditLayer] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editLicense, setEditLicense] = useState('');
  const [editRelevanceScore, setEditRelevanceScore] = useState(0);
  const [editTldr, setEditTldr] = useState('');
  const [editMarkdownVi, setEditMarkdownVi] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const populateEditForm = (d: RepoDetailResponse) => {
    setEditDescription(d.repo.description ?? '');
    setEditArtifactType(d.repo.artifact_type ?? '');
    setEditLayer(d.repo.layer ?? '');
    setEditCategory(d.repo.category ?? '');
    setEditCountry(d.repo.country ?? '');
    setEditLicense(d.repo.license ?? '');
    const latest = d.analyses[0];
    setEditRelevanceScore(latest?.relevance_score ?? 0);
    setEditTldr(latest?.tldr ?? '');
    setEditMarkdownVi(latest?.markdown_vi ?? '');
    setEditError(null);
  };

  useEffect(() => {
    setSelectedAnalysisId(detail?.analyses[0]?.id ?? null);
    setHistoryOpen(false);
    setShowSkipCommands(false);
    setExportingObsidian(false);
    setStatusBusy(false);
    setSubmittingAnalyze(false);
    setObsidianResult(null);
    setIsEditing(false);
    setEditSaving(false);
    setEditError(null);
    setEditSuccess(null);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [detail?.repo.id]);

  useEffect(() => {
    if (detail?.analyses[0]?.id && !selectedAnalysisId) {
      setSelectedAnalysisId(detail.analyses[0].id);
    }
  }, [detail?.analyses, selectedAnalysisId]);

  const activeAnalysis: RepoAnalysis | undefined = useMemo(() => {
    if (!detail || detail.analyses.length === 0) return undefined;
    return detail.analyses.find((a) => a.id === selectedAnalysisId) ?? detail.analyses[0];
  }, [detail, selectedAnalysisId]);

  const latestAnalysisId = detail?.analyses[0]?.id;
  const isViewingOldAnalysis = Boolean(
    activeAnalysis && latestAnalysisId && activeAnalysis.id !== latestAnalysisId,
  );

  const normalizedRelevance = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(editRelevanceScore) ? editRelevanceScore : 0)),
  );

  const isEditDirty = useMemo(() => {
    if (!detail || !isEditing) return false;
    const latest = detail.analyses[0];
    const repoDirty =
      editDescription !== (detail.repo.description ?? '') ||
      editArtifactType.trim() !== (detail.repo.artifact_type ?? '').trim() ||
      editLayer.trim() !== (detail.repo.layer ?? '').trim() ||
      editCategory.trim() !== (detail.repo.category ?? '').trim() ||
      editCountry.trim() !== (detail.repo.country ?? '').trim() ||
      editLicense.trim() !== (detail.repo.license ?? '').trim();
    if (!latest) return repoDirty;
    return (
      repoDirty ||
      normalizedRelevance !== latest.relevance_score ||
      editTldr !== (latest.tldr ?? '') ||
      editMarkdownVi !== (latest.markdown_vi ?? '')
    );
  }, [
    detail,
    isEditing,
    editDescription,
    editArtifactType,
    editLayer,
    editCategory,
    editCountry,
    editLicense,
    normalizedRelevance,
    editTldr,
    editMarkdownVi,
  ]);

  const safeHtml = useMemo(() => {
    if (!activeAnalysis) return '';
    return renderSafeMarkdown(activeAnalysis.markdown_vi);
  }, [activeAnalysis]);

  if (loading && !detail) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-[13px] text-[var(--text-muted)]">
        Đang tải phân tích chi tiết…
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-[13px] text-[var(--text-muted)]">
        Chọn một repository ở danh sách bên trái để đọc báo cáo 7 mục.
      </div>
    );
  }

  const { repo, analyses, snapshots } = detail;
  const structured = activeAnalysis?.structured;
  const score = activeAnalysis?.relevance_score ?? 0;
  const rec = structured?.workflow_fit.recommendation ?? 'watch';
  const recMeta = recommendationBadge(rec);
  const showDeltaBanner =
    repo.release_status === 'new_release' ||
    (activeAnalysis?.mode === 'delta' && structured?.release_delta.highlights.length);

  const isJobRunning = activeJob && (activeJob.status === 'queued' || activeJob.status === 'running');

  const winCmd = structured?.setup_and_structure.windows_antigravity_cmd ?? null;
  const linuxCmd = structured?.setup_and_structure.linux_cli_cmd ?? null;
  const cmdCount = (winCmd ? 1 : 0) + (linuxCmd ? 1 : 0);

  const handleExportObsidian = async () => {
    if (exportingObsidian) return;
    setExportingObsidian(true);
    setObsidianResult(null);
    try {
      const res = await exportRepoToObsidian(repo.id);
      if (res.ok) {
        setObsidianResult({ ok: true, path: res.path });
      } else {
        setObsidianResult({ ok: false, error: res.error || 'Xuất Obsidian thất bại.' });
      }
    } catch (err) {
      setObsidianResult({
        ok: false,
        error: err instanceof Error ? err.message : 'Xuất Obsidian thất bại.',
      });
    } finally {
      setExportingObsidian(false);
    }
  };

  const handleStatusClick = async (nextStatus: UserStatus) => {
    if (statusBusy) return;
    if (
      nextStatus === 'ignored' &&
      !window.confirm(`Bỏ qua repository "${repo.full_name}"?`)
    ) {
      return;
    }
    setStatusBusy(true);
    try {
      await onUpdateStatus(repo.id, nextStatus);
    } finally {
      setStatusBusy(false);
    }
  };

  const handleAnalyzeClick = async () => {
    if (isJobRunning || submittingAnalyze) return;
    setSubmittingAnalyze(true);
    try {
      await onTriggerDeepAnalyze(repo.id);
    } finally {
      setSubmittingAnalyze(false);
    }
  };

  const handleStartEdit = () => {
    populateEditForm(detail);
    setEditSuccess(null);
    setIsEditing(true);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  };

  const handleCancelEdit = () => {
    if (isEditDirty && !window.confirm('Hủy các thay đổi chưa lưu cho repository này?')) {
      return;
    }
    populateEditForm(detail);
    setIsEditing(false);
  };

  const canSaveEdit =
    isEditDirty &&
    !editSaving &&
    Boolean(editArtifactType.trim()) &&
    Boolean(editLayer.trim()) &&
    Boolean(editCategory.trim());

  const handleSaveEdit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSaveEdit) return;
    setEditSaving(true);
    setEditError(null);
    setEditSuccess(null);
    try {
      await updateRepo(repo.id, {
        description: editDescription,
        artifact_type: editArtifactType.trim(),
        layer: editLayer.trim(),
        category: editCategory.trim(),
        country: editCountry.trim(),
        license: editLicense.trim(),
        ...(analyses.length > 0
          ? {
              relevance_score: normalizedRelevance,
              tldr: editTldr,
              markdown_vi: editMarkdownVi,
            }
          : {}),
      });
      if (analyses[0]?.id) {
        setSelectedAnalysisId(analyses[0].id);
      }
      await onRepoUpdated?.(repo.id);
      setIsEditing(false);
      setEditSuccess('Đã lưu thay đổi repository.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Không lưu được thay đổi repository.');
    } finally {
      setEditSaving(false);
    }
  };

  return (
    <div className="flex h-full w-full min-w-0 max-w-full flex-col overflow-x-hidden bg-[var(--bg-surface)]">
      <div ref={scrollRef} className="min-w-0 max-w-full flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-7">
        <div className="mx-auto w-full min-w-0 max-w-[76ch] space-y-4">
          {editSuccess && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-3.5 py-2.5 text-[12px] text-[var(--sem-positive)]"
            >
              <span>{editSuccess}</span>
              <button
                type="button"
                aria-label="Đóng thông báo lưu"
                onClick={() => setEditSuccess(null)}
                className="shrink-0 opacity-75 hover:opacity-100"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          )}

          {isEditing && (
            <form
              onSubmit={(e) => void handleSaveEdit(e)}
              aria-label="Chỉnh sửa thông tin repository"
              className="space-y-4 rounded-[10px] border border-[var(--accent-border)] bg-[var(--bg-card)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2">
                  <Pencil size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Chỉnh sửa {repo.full_name}
                  </h2>
                  {isEditDirty && (
                    <span className="rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--sem-warning)]">
                      Có thay đổi chưa lưu
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={editSaving}
                    onClick={handleCancelEdit}
                    className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={!canSaveEdit}
                    className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {editSaving ? (
                      <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                    ) : (
                      <Save size={14} strokeWidth={1.5} />
                    )}
                    <span>{editSaving ? 'Đang lưu…' : 'Lưu thay đổi'}</span>
                  </button>
                </div>
              </div>

              {editError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 py-2 text-[12px] text-[var(--sem-danger)]"
                >
                  {editError}
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="edit-repo-desc" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Mô tả (description)
                </label>
                <textarea
                  id="edit-repo-desc"
                  rows={3}
                  maxLength={4000}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="edit-repo-artifact" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Artifact type
                  </label>
                  <input
                    id="edit-repo-artifact"
                    type="text"
                    maxLength={80}
                    value={editArtifactType}
                    onChange={(e) => setEditArtifactType(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-repo-layer" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Layer
                  </label>
                  <input
                    id="edit-repo-layer"
                    type="text"
                    maxLength={80}
                    value={editLayer}
                    onChange={(e) => setEditLayer(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-repo-category" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Category
                  </label>
                  <input
                    id="edit-repo-category"
                    type="text"
                    maxLength={120}
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="edit-repo-country" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Country
                  </label>
                  <input
                    id="edit-repo-country"
                    type="text"
                    maxLength={80}
                    value={editCountry}
                    onChange={(e) => setEditCountry(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-repo-license" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    License
                  </label>
                  <input
                    id="edit-repo-license"
                    type="text"
                    maxLength={80}
                    value={editLicense}
                    onChange={(e) => setEditLicense(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {analyses.length > 0 && (
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <div className="space-y-1">
                      <label htmlFor="edit-repo-score" className="text-[12px] font-medium text-[var(--text-secondary)]">
                        Độ phù hợp (0–100)
                      </label>
                      <input
                        id="edit-repo-score"
                        type="number"
                        min={0}
                        max={100}
                        value={editRelevanceScore}
                        onChange={(e) => setEditRelevanceScore(Number(e.target.value))}
                        className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                      />
                    </div>

                    <div className="space-y-1 sm:col-span-3">
                      <label htmlFor="edit-repo-tldr" className="text-[12px] font-medium text-[var(--text-secondary)]">
                        TL;DR bản phân tích mới nhất
                      </label>
                      <input
                        id="edit-repo-tldr"
                        type="text"
                        maxLength={2000}
                        value={editTldr}
                        onChange={(e) => setEditTldr(e.target.value)}
                        className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="edit-repo-markdown" className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Nội dung báo cáo Markdown (markdown_vi)
                    </label>
                    <textarea
                      id="edit-repo-markdown"
                      rows={10}
                      maxLength={40000}
                      value={editMarkdownVi}
                      onChange={(e) => setEditMarkdownVi(e.target.value)}
                      className="type-code w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                <span className="text-[12px] text-[var(--text-muted)]">
                  {!editArtifactType.trim() || !editLayer.trim() || !editCategory.trim()
                    ? 'Artifact type, Layer và Category không được để trống.'
                    : isEditDirty
                      ? 'Sẵn sàng lưu thay đổi.'
                      : 'Chưa có thay đổi nào.'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={editSaving}
                    onClick={handleCancelEdit}
                    className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={!canSaveEdit}
                    className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {editSaving ? (
                      <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                    ) : (
                      <Save size={14} strokeWidth={1.5} />
                    )}
                    <span>{editSaving ? 'Đang lưu…' : 'Lưu thay đổi'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}
          {/* Historical Analysis Guard */}
          {isViewingOldAnalysis && activeAnalysis && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-3.5 py-2.5 text-[13px]"
            >
              <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                <History size={16} strokeWidth={1.5} className="text-[var(--sem-warning)] shrink-0" />
                <span>
                  Đang xem bản phân tích cũ{' '}
                  <code className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[12px]">
                    {activeAnalysis.release_tag ?? activeAnalysis.mode}
                  </code>{' '}
                  ({formatDateTime(activeAnalysis.created_at)})
                </span>
              </span>
              <button
                type="button"
                onClick={() => latestAnalysisId && setSelectedAnalysisId(latestAnalysisId)}
                className="radar-transition-surface rounded-[6px] border border-[var(--sem-warning-border)] bg-[var(--bg-card)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                Quay lại bản mới nhất
              </button>
            </div>
          )}

          {/* Header */}
          <header className="border-b border-[var(--border-hairline)] pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)]">
                    #{repo.rank}
                  </span>
                  <h1 className="min-w-0 break-words text-[20px] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--text-primary)]">
                    {repo.full_name}
                  </h1>
                  {repo.latest_release_tag && (
                    <span
                      className={`num-tabular rounded-[4px] border px-1.5 py-0.5 text-[12px] ${
                        isViewingOldAnalysis
                          ? 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)]'
                          : 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      }`}
                    >
                      {isViewingOldAnalysis
                        ? `Hiện tại: ${repo.latest_release_tag}`
                        : repo.latest_release_tag}
                    </span>
                  )}
                </div>

                <p className="mt-1.5 text-[13px] leading-[1.5] text-[var(--text-secondary)]">
                  {repo.description}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-muted)]">
                  <span className="num-tabular inline-flex items-center gap-1 text-[var(--text-primary)]">
                    <Star size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                    {repo.stars.toLocaleString('en-US')}
                  </span>
                  <span className="num-tabular text-[var(--sem-positive)]">
                    +{repo.stars_1d} (1d)
                  </span>
                  <span className="num-tabular">+{repo.stars_7d} (7d)</span>
                  <span className="num-tabular">{repo.forks} forks</span>
                  <span>{repo.license || 'Chưa rõ license'}</span>
                  <span>{repo.artifact_type}</span>
                  <span>{repo.layer}</span>
                </div>
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">Độ phù hợp stack</div>
                <div className="num-tabular text-[24px] font-semibold leading-none text-[var(--text-primary)]">
                  {score}
                  <span className="text-[13px] font-normal text-[var(--text-muted)]">/100</span>
                </div>
                <span className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${recMeta.cls}`}>
                  {recMeta.label}
                </span>
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => (isEditing ? handleCancelEdit() : handleStartEdit())}
                  aria-pressed={isEditing}
                  className={`radar-transition-surface mt-1 inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed ${
                    isEditing
                      ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Pencil size={12} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                  <span>{isEditing ? 'Đang sửa' : 'Chỉnh sửa'}</span>
                </button>
              </div>
            </div>

            {activeAnalysis && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span
                  className={`num-tabular inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[12px] font-medium ${
                    activeAnalysis.engine === 'mock' || activeAnalysis.engine === 'mock-fallback'
                      ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                      : 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  }`}
                  title="Engine sinh bản phân tích này"
                >
                  <Cpu size={12} strokeWidth={1.5} />
                  <span>Engine: {activeAnalysis.engine}</span>
                </span>
                {activeAnalysis.compatibility_tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)]"
                  >
                    {tag}
                  </span>
                ))}
                {activeAnalysis.risk_flags.map((flag) => (
                  <span
                    key={flag}
                    className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 text-[12px] ${
                      flag === 'Early/Unstable'
                        ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                        : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                    }`}
                  >
                    <TriangleAlert size={13} strokeWidth={1.5} />
                    {flag}
                  </span>
                ))}
              </div>
            )}
          </header>

          {/* Job Error Callout if latest analysis job failed */}
          {activeJob?.status === 'failed' && activeJob.error && (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-4 py-3 text-[13px] text-[var(--sem-danger)]"
            >
              Phân tích thất bại ({activeJob.engine}): {activeJob.error}
            </div>
          )}

          {/* Delta Release Banner with sanitized inline Markdown */}
          {showDeltaBanner && structured && (
            <section
              aria-label="Thay đổi ở bản release mới"
              className="rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  Có gì mới ở {structured.release_delta.version ?? repo.latest_release_tag ?? 'release mới'}
                </h2>
                <span className="num-tabular text-[12px] text-[var(--accent-text)]">
                  Chế độ {activeAnalysis?.mode === 'delta' ? 'Delta Release' : 'Release mới'}
                </span>
              </div>
              <p
                className="radar-inline-prose mt-1 text-[13px] text-[var(--text-secondary)]"
                dangerouslySetInnerHTML={{
                  __html: renderSafeInlineMarkdown(structured.release_delta.summary),
                }}
              />
              {structured.release_delta.highlights.length > 0 && (
                <ul className="radar-inline-prose mt-2 list-disc space-y-1 pl-5 text-[13px] text-[var(--text-primary)]">
                  {structured.release_delta.highlights.map((item, idx) => (
                    <li
                      key={idx}
                      dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(item) }}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Risk details callout with sanitized inline Markdown */}
          {structured && structured.risks_and_trust.flags.length > 0 && (
            <section
              aria-label="Cảnh báo rủi ro và tin cậy"
              className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-4 py-3"
            >
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--sem-danger)]">
                <TriangleAlert size={16} strokeWidth={1.5} />
                <span>Lưu ý rủi ro: {structured.risks_and_trust.flags.join(', ')}</span>
              </div>
              <ul className="radar-inline-prose mt-1.5 list-disc space-y-1 pl-5 text-[13px] text-[var(--text-primary)]">
                {structured.risks_and_trust.details.map((d, idx) => (
                  <li key={idx} dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(d) }} />
                ))}
              </ul>
            </section>
          )}

          {/* Usefulness Summary Block */}
          {structured?.usefulness_summary && (
            <section
              aria-label="Công dụng và giá trị thực tế"
              className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4"
            >
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Repo này làm gì và hữu ích ra sao
              </h2>
              <div className="mt-2 space-y-2 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
                <p
                  className="radar-inline-prose"
                  dangerouslySetInnerHTML={{
                    __html: renderSafeInlineMarkdown(structured.usefulness_summary.what_it_does),
                  }}
                />
                <p
                  className="radar-inline-prose text-[var(--text-primary)]"
                  dangerouslySetInnerHTML={{
                    __html: renderSafeInlineMarkdown(structured.usefulness_summary.why_useful),
                  }}
                />
                {structured.usefulness_summary.practical_use_cases.length > 0 && (
                  <ul className="radar-inline-prose list-disc space-y-1 pl-5">
                    {structured.usefulness_summary.practical_use_cases.map((uc, idx) => (
                      <li
                        key={idx}
                        dangerouslySetInnerHTML={{ __html: renderSafeInlineMarkdown(uc) }}
                      />
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

          {/* Ecosystem Overlap / Combine / Upgrade Card */}
          {structured?.ecosystem_relation && (
            <section
              aria-label="Kết hợp, trùng lặp và nâng cấp"
              className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4"
            >
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Kết hợp, trùng lặp &amp; nâng cấp
              </h2>
              <div className="mt-2 space-y-2.5 text-[13px]">
                {structured.ecosystem_relation.duplicates_or_overlaps.length > 0 && (
                  <div>
                    <div className="text-[12px] font-medium text-[var(--sem-warning)]">
                      Trùng lặp / giao thoa với repo đang theo dõi:
                    </div>
                    <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
                      {structured.ecosystem_relation.duplicates_or_overlaps.map((item, idx) => (
                        <li key={idx} className="flex flex-wrap items-baseline gap-2">
                          <span className="num-tabular rounded-[4px] border border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] px-1.5 py-0.5 text-[11px] text-[var(--sem-warning)]">
                            {item.repo}
                          </span>
                          <span>{item.reason}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {structured.ecosystem_relation.combine_with.length > 0 && (
                  <div>
                    <div className="text-[12px] font-medium text-[var(--accent-text)]">
                      Gợi ý kết hợp:
                    </div>
                    <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
                      {structured.ecosystem_relation.combine_with.map((item, idx) => (
                        <li key={idx} className="flex flex-wrap items-baseline gap-2">
                          <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--accent-text)]">
                            {item.target}
                          </span>
                          <span>{item.how}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {structured.ecosystem_relation.upgrade_opportunity && (
                  <p className="text-[var(--text-primary)]">
                    <span className="font-medium text-[var(--text-secondary)]">Cơ hội nâng cấp: </span>
                    {structured.ecosystem_relation.upgrade_opportunity}
                  </p>
                )}
              </div>
            </section>
          )}

          {/* Stars Trend Sparkline */}
          <StarsSparkline snapshots={snapshots} />

          {/* 1-click Copy Commands (single col if 1 cmd; collapsible warning if verdict === 'skip') */}
          {cmdCount > 0 && (
            <section aria-label="Lệnh cài đặt nhanh">
              {rec === 'skip' && !showSkipCommands ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5 text-[12px]">
                  <span className="text-[var(--text-muted)]">
                    Repo được đánh giá nên bỏ qua, lệnh tham khảo được thu gọn để tránh cài nhầm.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSkipCommands(true)}
                    className="radar-transition-surface shrink-0 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    Hiện lệnh tham khảo
                  </button>
                </div>
              ) : (
                <div className={`grid min-w-0 max-w-full grid-cols-1 gap-3 ${cmdCount > 1 ? 'sm:grid-cols-2' : ''}`}>
                  {winCmd && (
                    <div className="min-w-0 max-w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                          <Terminal size={14} strokeWidth={1.5} />
                          <span>Windows / AGY</span>
                        </span>
                        <CopyButton text={winCmd} label="Copy" compact />
                      </div>
                      <pre className="num-tabular min-w-0 max-w-full whitespace-pre-wrap break-all rounded-[4px] bg-[var(--bg-canvas)] px-2.5 py-2 text-[12px] text-[var(--text-primary)] sm:overflow-x-auto sm:whitespace-pre sm:break-normal">
                        <code>{winCmd}</code>
                      </pre>
                    </div>
                  )}

                  {linuxCmd && (
                    <div className="min-w-0 max-w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--text-secondary)]">
                          <Terminal size={14} strokeWidth={1.5} />
                          <span>Linux CLI</span>
                        </span>
                        <CopyButton text={linuxCmd} label="Copy" compact />
                      </div>
                      <pre className="num-tabular min-w-0 max-w-full whitespace-pre-wrap break-all rounded-[4px] bg-[var(--bg-canvas)] px-2.5 py-2 text-[12px] text-[var(--text-primary)] sm:overflow-x-auto sm:whitespace-pre sm:break-normal">
                        <code>{linuxCmd}</code>
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Collapsible Full GitHub Metadata (collapsed by default) */}
          {structured?.raw_metadata_snapshot && (
            <details className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
              <summary className="cursor-pointer select-none px-3 py-2 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
                Thông tin cơ bản &amp; đầy đủ từ GitHub
              </summary>
              <div className="space-y-3 border-t border-[var(--border-hairline)] p-3 text-[12px] text-[var(--text-secondary)]">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div>
                    <span className="text-[var(--text-muted)]">Ngôn ngữ: </span>
                    <span className="num-tabular text-[var(--text-primary)]">
                      {structured.raw_metadata_snapshot.language || 'Chưa rõ'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Nhánh mặc định: </span>
                    <span className="num-tabular text-[var(--text-primary)]">
                      {structured.raw_metadata_snapshot.default_branch || 'main'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Open issues: </span>
                    <span className="num-tabular text-[var(--text-primary)]">
                      {structured.raw_metadata_snapshot.open_issues ?? 0}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Push gần nhất: </span>
                    <span className="num-tabular text-[var(--text-primary)]">
                      {structured.raw_metadata_snapshot.pushed_at
                        ? formatDateTime(structured.raw_metadata_snapshot.pushed_at)
                        : 'Chưa rõ'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Manifest: </span>
                    <span className="num-tabular text-[var(--text-primary)]">
                      {structured.raw_metadata_snapshot.manifest_name || 'Không có'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Homepage: </span>
                    {structured.raw_metadata_snapshot.homepage ? (
                      <a
                        href={structured.raw_metadata_snapshot.homepage}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--accent-text)] underline"
                      >
                        Mở trang chủ
                      </a>
                    ) : (
                      <span>Không có</span>
                    )}
                  </div>
                </div>

                {structured.raw_metadata_snapshot.topics &&
                  structured.raw_metadata_snapshot.topics.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[var(--text-muted)]">Topics:</span>
                      {structured.raw_metadata_snapshot.topics.map((topic) => (
                        <span
                          key={topic}
                          className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px]"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  )}

                {structured.raw_metadata_snapshot.root_entries &&
                  structured.raw_metadata_snapshot.root_entries.length > 0 && (
                    <div>
                      <div className="mb-1 text-[var(--text-muted)]">Cây thư mục gốc:</div>
                      <div className="num-tabular flex flex-wrap gap-1">
                        {structured.raw_metadata_snapshot.root_entries.map((entry) => (
                          <span
                            key={entry}
                            className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                          >
                            {entry}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            </details>
          )}

          {/* Full 7-Section Sanitized Report */}
          <article aria-label="Báo cáo phân tích 7 mục" className="min-w-0 max-w-full overflow-x-hidden">
            {activeAnalysis ? (
              <div
                className="radar-prose"
                dangerouslySetInnerHTML={{ __html: safeHtml }}
              />
            ) : (
              <p className="text-[13px] text-[var(--text-muted)]">
                Chưa có bản phân tích nào cho repository này.
              </p>
            )}
          </article>

          {/* NotebookLM-style Strata Q&A */}
          <NasDeepChatPanel
            id="repo-deep-chat-panel"
            documentTitle={repo.full_name}
            documentKindLabel="Repository"
            resetKey={repo.id}
            onSend={(messages, question) => chatWithRepo(repo.id, messages, question)}
          />

          {/* Analysis History Accordion */}
          {analyses.length > 0 && (
            <section className="border-t border-[var(--border-hairline)] pt-4">
              <button
                type="button"
                onClick={() => setHistoryOpen((prev) => !prev)}
                aria-expanded={historyOpen}
                className="radar-transition-surface flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 text-left text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <span className="inline-flex items-center gap-2">
                  {historyOpen ? (
                    <ChevronDown size={16} strokeWidth={1.5} />
                  ) : (
                    <ChevronRight size={16} strokeWidth={1.5} />
                  )}
                  <span>Lịch sử phân tích ({analyses.length})</span>
                </span>
                <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                  {activeAnalysis?.release_tag ?? activeAnalysis?.mode ?? 'mới nhất'}
                </span>
              </button>

              {historyOpen && (
                <div className="mt-2 divide-y divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)]">
                  {analyses.map((ana) => {
                    const isCurrent = ana.id === activeAnalysis?.id;
                    return (
                      <button
                        key={ana.id}
                        type="button"
                        onClick={() => setSelectedAnalysisId(ana.id)}
                        className={`radar-transition-surface flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] ${
                          isCurrent
                            ? 'bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="num-tabular font-medium text-[var(--text-primary)]">
                            {ana.release_tag ?? 'Không có tag'}
                          </span>
                          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px]">
                            {ana.mode}
                          </span>
                          <span className="text-[12px] text-[var(--text-muted)]">
                            engine: {ana.engine}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="num-tabular text-[12px] font-medium">
                            {ana.relevance_score}/100
                          </span>
                          <span className="num-tabular text-[12px] text-[var(--text-muted)]">
                            {formatDateTime(ana.created_at)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Inline Obsidian Export Feedback */}
      {obsidianResult && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 border-t px-4 py-1.5 text-[12px] ${
            obsidianResult.ok
              ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
              : 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
          }`}
        >
          <span className="min-w-0 break-all">
            {obsidianResult.ok
              ? `Đã lưu vào Obsidian: ${obsidianResult.path}`
              : obsidianResult.error}
          </span>
          <button
            type="button"
            aria-label="Đóng thông báo Obsidian"
            onClick={() => setObsidianResult(null)}
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* Compact Sticky Single-Row Action Bar (~48px tall on desktop) */}
      <footer className="sticky bottom-0 z-10 flex min-h-[48px] flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2 xl:flex-nowrap">
        <div className="flex flex-wrap items-center gap-1.5 xl:flex-nowrap">
          <button
            type="button"
            disabled={statusBusy}
            onClick={() => void handleStatusClick('read')}
            className={`radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2 text-[12px] font-medium disabled:opacity-50 ${
              repo.user_status === 'read'
                ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Check size={14} strokeWidth={1.5} />
            <span>Đã đọc</span>
            <Keycap>m</Keycap>
          </button>

          <button
            type="button"
            disabled={statusBusy}
            onClick={() =>
              void handleStatusClick(repo.user_status === 'watchlist' ? 'read' : 'watchlist')
            }
            className={`radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2 text-[12px] font-medium disabled:opacity-50 ${
              repo.user_status === 'watchlist'
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Bookmark size={14} strokeWidth={1.5} />
            <span>Watchlist</span>
            <Keycap>w</Keycap>
          </button>

          <button
            type="button"
            disabled={statusBusy}
            onClick={() => void handleStatusClick('ignored')}
            className={`radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2 text-[12px] font-medium disabled:opacity-50 ${
              repo.user_status === 'ignored'
                ? 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] text-[var(--sem-danger)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <EyeOff size={14} strokeWidth={1.5} />
            <span>Bỏ qua</span>
            <Keycap>i</Keycap>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 xl:flex-nowrap">
          {structured?.setup_and_structure.antigravity_prompt && (
            <CopyButton
              text={structured.setup_and_structure.antigravity_prompt}
              label="Prompt AGY"
            />
          )}

          {linuxCmd && <CopyButton text={linuxCmd} label="Linux CLI" />}

          <button
            type="button"
            onClick={() => (isEditing ? handleCancelEdit() : handleStartEdit())}
            disabled={editSaving}
            aria-pressed={isEditing}
            className={`radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2 text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed ${
              isEditing
                ? 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Pencil size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            <span>{isEditing ? 'Đang sửa' : 'Chỉnh sửa'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportObsidian}
            disabled={exportingObsidian}
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
          >
            {exportingObsidian ? (
              <Loader2 size={14} strokeWidth={1.5} className="animate-spin text-[var(--accent-text)]" />
            ) : (
              <BookOpen size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            )}
            <span>Obsidian</span>
          </button>

          <button
            type="button"
            onClick={() => void handleAnalyzeClick()}
            disabled={Boolean(isJobRunning) || submittingAnalyze}
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
          >
            {isJobRunning || submittingAnalyze ? (
              <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
            ) : (
              <Cpu size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />
            )}
            <span>
              {isJobRunning
                ? `Đang chạy (${activeJob?.status})…`
                : submittingAnalyze
                  ? 'Đang gửi…'
                  : analyses.length === 0
                    ? 'Phân tích ngay'
                    : 'Phân tích lại'}
            </span>
          </button>

          <a
            href={repo.github_url}
            target="_blank"
            rel="noopener noreferrer"
            className="radar-transition-surface inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
          >
            <ExternalLink size={14} strokeWidth={1.5} />
            <span>GitHub</span>
            <Keycap className="border-current/25 bg-transparent text-inherit">o</Keycap>
          </a>
        </div>
      </footer>
    </div>
  );
}
