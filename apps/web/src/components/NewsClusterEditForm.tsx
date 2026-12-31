import type React from 'react';
import { Loader2, Pencil, Save } from 'lucide-react';
import type { NewsRegion, NewsTrustLevel } from '../types';

export interface NewsClusterEditFormProps {
  isEditDirty: boolean;
  editSaving: boolean;
  canSaveEdit: boolean;
  editError: string | null;
  editHeadline: string;
  editSummary: string;
  editTakeaway: string;
  editDetail: string;
  editKeyPoints: string;
  editOpportunities: string;
  editCategory: string;
  editRegion: NewsRegion;
  editTrustLevel: NewsTrustLevel;
  editImportance: number;
  editHeroImageUrl: string;
  editVideoEmbedUrl: string;
  editTags: string;
  setEditHeadline: (v: string) => void;
  setEditSummary: (v: string) => void;
  setEditTakeaway: (v: string) => void;
  setEditDetail: (v: string) => void;
  setEditKeyPoints: (v: string) => void;
  setEditOpportunities: (v: string) => void;
  setEditCategory: (v: string) => void;
  setEditRegion: (v: NewsRegion) => void;
  setEditTrustLevel: (v: NewsTrustLevel) => void;
  setEditImportance: (v: number) => void;
  setEditHeroImageUrl: (v: string) => void;
  setEditVideoEmbedUrl: (v: string) => void;
  setEditTags: (v: string) => void;
  handleCancelEdit: () => void;
  handleSaveEdit: (e?: React.FormEvent) => void | Promise<void>;
}

export function NewsClusterEditForm({
  isEditDirty,
  editSaving,
  canSaveEdit,
  editError,
  editHeadline,
  editSummary,
  editTakeaway,
  editDetail,
  editKeyPoints,
  editOpportunities,
  editCategory,
  editRegion,
  editTrustLevel,
  editImportance,
  editHeroImageUrl,
  editVideoEmbedUrl,
  editTags,
  setEditHeadline,
  setEditSummary,
  setEditTakeaway,
  setEditDetail,
  setEditKeyPoints,
  setEditOpportunities,
  setEditCategory,
  setEditRegion,
  setEditTrustLevel,
  setEditImportance,
  setEditHeroImageUrl,
  setEditVideoEmbedUrl,
  setEditTags,
  handleCancelEdit,
  handleSaveEdit,
}: NewsClusterEditFormProps) {
  return (
            <form
              onSubmit={(e) => void handleSaveEdit(e)}
              aria-label="Chỉnh sửa bài viết"
              className="space-y-4 rounded-[10px] border border-[var(--accent-border)] bg-[var(--bg-card)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2">
                  <Pencil size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Chỉnh sửa bài viết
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
                <label htmlFor="edit-cluster-headline" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tiêu đề (headline_vi)
                </label>
                <input
                  id="edit-cluster-headline"
                  type="text"
                  maxLength={300}
                  value={editHeadline}
                  onChange={(e) => setEditHeadline(e.target.value)}
                  className="h-10 sm:h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-cluster-summary" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tóm tắt (summary_vi)
                </label>
                <textarea
                  id="edit-cluster-summary"
                  rows={3}
                  maxLength={1200}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] leading-[1.55] text-[var(--text-primary)]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-cluster-takeaway" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Điểm cần biết (takeaway_vi)
                </label>
                <input
                  id="edit-cluster-takeaway"
                  type="text"
                  maxLength={600}
                  value={editTakeaway}
                  onChange={(e) => setEditTakeaway(e.target.value)}
                  className="h-10 sm:h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-cluster-detail" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Nội dung chi tiết (detail_vi)
                </label>
                <textarea
                  id="edit-cluster-detail"
                  rows={7}
                  maxLength={15000}
                  value={editDetail}
                  onChange={(e) => setEditDetail(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] leading-[1.6] text-[var(--text-primary)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="edit-cluster-keypoints" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Điểm chính (mỗi dòng 1 ý, tối đa 10)
                  </label>
                  <textarea
                    id="edit-cluster-keypoints"
                    rows={4}
                    value={editKeyPoints}
                    onChange={(e) => setEditKeyPoints(e.target.value)}
                    placeholder="Mỗi dòng một điểm chính…"
                    className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] leading-[1.5] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-cluster-opportunities" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Cơ hội ứng dụng (mỗi dòng 1 ý, tối đa 10)
                  </label>
                  <textarea
                    id="edit-cluster-opportunities"
                    rows={4}
                    value={editOpportunities}
                    onChange={(e) => setEditOpportunities(e.target.value)}
                    placeholder="Mỗi dòng một cơ hội ứng dụng…"
                    className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] sm:text-[13px] leading-[1.5] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <label htmlFor="edit-cluster-category" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Danh mục
                  </label>
                  <input
                    id="edit-cluster-category"
                    type="text"
                    maxLength={80}
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-cluster-region" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Vùng
                  </label>
                  <select
                    id="edit-cluster-region"
                    value={editRegion}
                    onChange={(e) => setEditRegion(e.target.value === 'vn' ? 'vn' : 'intl')}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  >
                    <option value="intl">Quốc tế (intl)</option>
                    <option value="vn">Việt Nam (vn)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-cluster-trust" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Độ tin cậy
                  </label>
                  <select
                    id="edit-cluster-trust"
                    value={editTrustLevel}
                    onChange={(e) => setEditTrustLevel(e.target.value as NewsTrustLevel)}
                    className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  >
                    <option value="official">Chính thức (official)</option>
                    <option value="multi_source">Nhiều nguồn (multi_source)</option>
                    <option value="rumor">Tin đồn (rumor)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-cluster-score" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Điểm (0–100)
                  </label>
                  <input
                    id="edit-cluster-score"
                    type="number"
                    min={0}
                    max={100}
                    value={editImportance}
                    onChange={(e) => setEditImportance(Number(e.target.value))}
                    className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="edit-cluster-hero" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Ảnh minh họa URL (hero_image_url)
                  </label>
                  <input
                    id="edit-cluster-hero"
                    type="url"
                    maxLength={1000}
                    value={editHeroImageUrl}
                    onChange={(e) => setEditHeroImageUrl(e.target.value)}
                    placeholder="https://..."
                    className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-cluster-video" className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Video embed URL (video_embed_url)
                  </label>
                  <input
                    id="edit-cluster-video"
                    type="url"
                    maxLength={1000}
                    value={editVideoEmbedUrl}
                    onChange={(e) => setEditVideoEmbedUrl(e.target.value)}
                    placeholder="https://www.youtube-nocookie.com/embed/..."
                    className="num-tabular h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="edit-cluster-tags" className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Tags chủ đề (cách nhau bởi dấu phẩy)
                </label>
                <input
                  id="edit-cluster-tags"
                  type="text"
                  maxLength={240}
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="llm, agent, mcp, open-source"
                  className="h-10 sm:h-8 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[16px] sm:text-[13px] text-[var(--text-primary)]"
                />
              </div>
            </form>
  );
}
