import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  Film,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ActionMenu } from './ActionMenu';
import { SafeMediaImage } from './SafeMediaImage';
import {
  chatWithNewsCluster,
  exportNewsToObsidian,
  fetchNewsVideoBrief,
  fetchRelatedNewsClusters,
  updateNewsCluster,
  type RelatedNewsItem,
} from '../api';
import type {
  CineticVideoBrief,
  NewsClusterItem,
  NewsClusterStatus,
  NewsComment,
  NewsCommentsDiscussion,
  NewsDeepAnalysis,
  NewsRegion,
  NewsTrustLevel,
} from '../types';
import {
  detectCommentsPlatform,
  estimateReadingMinutes,
  resolveTrustBadgeMeta,
} from '../utils/newsMeta';
import { renderSafeMarkdown } from '../sanitize';
import { BackToTopButton } from './BackToTopButton';
import { NasDeepChatPanel } from './NasDeepChatPanel';
import { NewsCommentsPanel } from './NewsCommentsPanel';

interface NewsDetailDrawerProps {
  cluster: NewsClusterItem | null;
  busy?: boolean;
  interestBusy?: boolean;
  deepDiving?: boolean;
  deepDiveError?: string | null;
  resummarizing?: boolean;
  initialScrollTarget?: 'comments' | 'chat' | null;
  onClearInitialScroll?: () => void;
  onClose: () => void;
  onModerate: (id: string, nextStatus: NewsClusterStatus) => void;
  onToggleInterest?: (id: string, nextValue: boolean) => void;
  onClusterUpdated?: (item: NewsClusterItem) => void;
  onCommentsFetched?: (payload: {
    clusterId: string;
    comments: NewsComment[];
    comments_discussion: NewsCommentsDiscussion | null;
    comments_fetched_at: string | null;
  }) => void;
  onDeepDive: (id: string) => void;
  onStopDeepDive?: () => void;
  onResummarize?: (id: string) => void;
  onStopResummarize?: () => void;
  onDelete?: (id: string) => void;
  onSelectCluster?: (id: string) => void;
  onFilterByTag?: (tag: string) => void;
}

function formatUpdatedAtVi(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function isSafeHttpsUrl(url: string | null): url is string {
  return typeof url === 'string' && url.startsWith('https://');
}

function splitMarkdownChunks(markdown: string): string[] {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const chunks: string[] = [];
  let buf: string[] = [];
  let inFence = false;

  const flush = () => {
    const joined = buf.join('\n').trim();
    if (joined) chunks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence && line.trim() === '') {
      flush();
      continue;
    }
    buf.push(line);
  }
  flush();
  return chunks;
}

function isSafeYoutubeNocookieEmbed(url: string | null): url is string {
  return (
    typeof url === 'string' &&
    /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}/.test(url)
  );
}

function actionPriorityBadge(priority: NewsDeepAnalysis['hanh_dong_de_xuat'][number]['muc_uu_tien']): {
  label: string;
  cls: string;
} {
  if (priority === 'thu_ngay') {
    return {
      label: 'Thử ngay',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (priority === 'theo_doi') {
    return {
      label: 'Theo dõi',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  return {
    label: 'Bỏ qua',
    cls: 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)]',
  };
}

function NewsDeepAnalysisSection({ da }: { da: NewsDeepAnalysis }) {
  const deepParagraphs = da.tom_tat_sau
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const swotCards: Array<{
    title: string;
    items: string[];
    cls: string;
    titleCls: string;
  }> = [
    {
      title: 'Điểm mạnh (S)',
      items: da.swot.strengths,
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)]',
      titleCls: 'text-[var(--sem-positive)]',
    },
    {
      title: 'Điểm yếu / Rào cản (W)',
      items: da.swot.weaknesses,
      cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)]',
      titleCls: 'text-[var(--sem-warning)]',
    },
    {
      title: 'Cơ hội (O)',
      items: da.swot.opportunities,
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)]',
      titleCls: 'text-[var(--accent-text)]',
    },
    {
      title: 'Rủi ro / Thách thức (T)',
      items: da.swot.threats,
      cls: 'border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)]',
      titleCls: 'text-[var(--sem-danger)]',
    },
  ];

  return (
    <section
      aria-label="Phân tích chuyên sâu và SWOT"
      className="space-y-5 border-b border-[var(--border-hairline)] pb-5"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="type-title font-semibold text-[var(--text-primary)]">
            Phân tích chuyên sâu &amp; SWOT
          </h3>
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span
              className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                da.engine === 'strata'
                  ? 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]'
                  : 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
              }`}
            >
              {da.engine === 'strata' ? 'Strata' : 'Dự phòng'}
            </span>
            <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
              Liên quan {da.muc_do_lien_quan}/100
            </span>
            <span className="num-tabular text-[11px] text-[var(--text-muted)]">
              {formatUpdatedAtVi(da.analyzed_at)}
            </span>
          </div>
        </div>
        <p className="type-small text-[var(--text-secondary)]">
          {da.ly_do_lien_quan}
        </p>
      </div>

      <div className="type-body min-w-0 max-w-[70ch] space-y-3 text-[var(--text-primary)]">
        <h4 className="type-small font-semibold text-[var(--text-primary)]">
          Phân tích chuyên sâu
        </h4>
        {deepParagraphs.map((paragraph, idx) => (
          <p key={idx} className="break-words text-[var(--text-primary)]">
            {paragraph}
          </p>
        ))}
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Bối cảnh &amp; tác động
        </h4>
        <p className="text-[14px] leading-[1.6] text-[var(--text-secondary)]">
          {da.boi_canh_va_tac_dong}
        </p>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Điểm then chốt
        </h4>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-[1.55] text-[var(--text-primary)]">
          {da.diem_then_chot.map((point, idx) => (
            <li key={idx} className="break-words">
              {point}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Phân tích SWOT theo stack của bạn
        </h4>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {swotCards.map((card) => (
            <div
              key={card.title}
              className={`space-y-2 rounded-[8px] border p-3.5 ${card.cls}`}
            >
              <div className={`text-[13px] font-semibold ${card.titleCls}`}>
                {card.title}
              </div>
              <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-[1.5] text-[var(--text-primary)]">
                {card.items.map((item, idx) => (
                  <li key={idx} className="break-words">
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Hành động đề xuất
        </h4>
        <ul className="space-y-2 text-[13px]">
          {da.hanh_dong_de_xuat.map((action, idx) => {
            const pBadge = actionPriorityBadge(action.muc_uu_tien);
            return (
              <li key={idx} className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${pBadge.cls}`}
                  >
                    {pBadge.label}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">{action.buoc}</span>
                </div>
                <p className="text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                  {action.ly_do}
                </p>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[14px] font-semibold text-[var(--text-primary)]">
          Câu hỏi cần kiểm chứng thêm
        </h4>
        <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
          {da.cau_hoi_mo.map((question, idx) => (
            <li key={idx} className="break-words">
              {question}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3 text-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-[var(--text-primary)]">
            Độ tin cậy &amp; nguồn đã đọc
          </span>
          <span className="num-tabular text-[var(--text-muted)]">
            Đã đọc {da.fetched_sources.length} trang nguồn
          </span>
        </div>
        <p className="leading-[1.55] text-[var(--text-secondary)]">{da.do_tin_cay_nguon}</p>
        {da.fetched_sources.length > 0 && (
          <ul className="space-y-1 pt-1">
            {da.fetched_sources.map((src) => (
              <li key={src.url} className="flex flex-wrap items-center justify-between gap-2">
                {isSafeHttpsUrl(src.url) ? (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 items-center gap-1 text-[var(--accent-text)] hover:underline"
                  >
                    <ExternalLink size={12} strokeWidth={1.5} className="shrink-0" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ) : (
                  <span className="truncate text-[var(--text-secondary)]">
                    {src.title || src.url}
                  </span>
                )}
                <span className="num-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                  {src.chars} ký tự
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function DrawerYoutubeFacade({
  embedUrl,
  thumbUrl,
  title,
}: {
  embedUrl: string;
  thumbUrl: string | null;
  title: string;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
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
      onClick={() => setPlaying(true)}
      aria-label={`Phát video: ${title}`}
      className="group relative block aspect-video w-full overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left"
    >
      {isSafeHttpsUrl(thumbUrl) ? (
        <img
          src={thumbUrl}
          alt={title}
          loading="eager"
          fetchPriority="high"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[13px] text-[var(--text-muted)]">
          Video YouTube
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-[var(--bg-overlay)] opacity-90 group-hover:opacity-100">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-primary)]">
          <Play size={20} strokeWidth={1.5} />
        </span>
      </span>
    </button>
  );
}

export function NewsDetailDrawer({
  cluster,
  busy = false,
  interestBusy = false,
  deepDiving = false,
  deepDiveError = null,
  resummarizing = false,
  initialScrollTarget = null,
  onClearInitialScroll,
  onClose,
  onModerate,
  onToggleInterest,
  onClusterUpdated,
  onCommentsFetched,
  onDeepDive,
  onStopDeepDive,
  onResummarize,
  onStopResummarize,
  onDelete,
  onSelectCluster,
  onFilterByTag,
}: NewsDetailDrawerProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const commentsSectionRef = useRef<HTMLDivElement | null>(null);
  const chatSectionRef = useRef<HTMLDivElement | null>(null);

  const [exportingObsidian, setExportingObsidian] = useState(false);
  const [obsidianResult, setObsidianResult] = useState<{
    ok: boolean;
    path?: string;
    error?: string;
  } | null>(null);

  const [loadingVideoBrief, setLoadingVideoBrief] = useState(false);
  const [videoBrief, setVideoBrief] = useState<CineticVideoBrief | null>(null);
  const [videoBriefOpen, setVideoBriefOpen] = useState(false);
  const [videoBriefError, setVideoBriefError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
  const [editHeadline, setEditHeadline] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editTakeaway, setEditTakeaway] = useState('');
  const [editDetail, setEditDetail] = useState('');
  const [editKeyPoints, setEditKeyPoints] = useState('');
  const [editOpportunities, setEditOpportunities] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editRegion, setEditRegion] = useState<NewsRegion>('intl');
  const [editTrustLevel, setEditTrustLevel] = useState<NewsTrustLevel>('multi_source');
  const [editImportance, setEditImportance] = useState<number>(50);
  const [editHeroImageUrl, setEditHeroImageUrl] = useState('');
  const [editVideoEmbedUrl, setEditVideoEmbedUrl] = useState('');
  const [editTags, setEditTags] = useState('');
  const [relatedItems, setRelatedItems] = useState<RelatedNewsItem[]>([]);

  const parseTagsInput = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^#+/, ''))
      .filter(Boolean)
      .slice(0, 8);

  const populateEditForm = (c: NewsClusterItem) => {
    setEditHeadline(c.headline_vi ?? '');
    setEditSummary(c.summary_vi ?? '');
    setEditTakeaway(c.takeaway_vi ?? '');
    setEditDetail(c.detail_vi ?? '');
    setEditKeyPoints((c.key_points ?? []).join('\n'));
    setEditOpportunities((c.opportunities ?? []).join('\n'));
    setEditCategory(c.category ?? '');
    setEditRegion(c.region === 'vn' ? 'vn' : 'intl');
    setEditTrustLevel(c.trust_level ?? 'multi_source');
    setEditImportance(c.importance_score ?? 50);
    setEditHeroImageUrl(c.hero_image_url ?? '');
    setEditVideoEmbedUrl(c.video_embed_url ?? '');
    setEditTags((c.tags ?? []).join(', '));
    setEditError(null);
  };

  useEffect(() => {
    setExportingObsidian(false);
    setObsidianResult(null);
    setLoadingVideoBrief(false);
    setVideoBrief(null);
    setVideoBriefOpen(false);
    setVideoBriefError(null);
    setCopiedPrompt(false);
    setIsEditing(false);
    setEditSaving(false);
    setEditError(null);
    setEditSuccess(null);
    setRelatedItems([]);
    if (!cluster?.id) return;
    let alive = true;
    fetchRelatedNewsClusters(cluster.id)
      .then((res) => {
        if (alive) setRelatedItems(res.items ?? []);
      })
      .catch(() => {
        if (alive) setRelatedItems([]);
      });
    return () => {
      alive = false;
    };
  }, [cluster?.id]);

  const parseLines = (raw: string): string[] =>
    raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 10);

  const normalizedImportance = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(editImportance) ? editImportance : 0)),
  );

  const isEditDirty = useMemo(() => {
    if (!cluster || !isEditing) return false;
    const baseRegion: NewsRegion = cluster.region === 'vn' ? 'vn' : 'intl';
    const baseKeyPoints = (cluster.key_points ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 10);
    const baseOpps = (cluster.opportunities ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 10);
    return (
      editHeadline.trim() !== (cluster.headline_vi ?? '').trim() ||
      editSummary.trim() !== (cluster.summary_vi ?? '').trim() ||
      editTakeaway.trim() !== (cluster.takeaway_vi ?? '').trim() ||
      editDetail !== (cluster.detail_vi ?? '') ||
      JSON.stringify(parseLines(editKeyPoints)) !== JSON.stringify(baseKeyPoints) ||
      JSON.stringify(parseLines(editOpportunities)) !== JSON.stringify(baseOpps) ||
      editCategory.trim() !== (cluster.category ?? '').trim() ||
      editRegion !== baseRegion ||
      editTrustLevel !== (cluster.trust_level ?? 'multi_source') ||
      normalizedImportance !== cluster.importance_score ||
      editHeroImageUrl.trim() !== (cluster.hero_image_url ?? '').trim() ||
      editVideoEmbedUrl.trim() !== (cluster.video_embed_url ?? '').trim() ||
      JSON.stringify(parseTagsInput(editTags)) !==
        JSON.stringify((cluster.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 8))
    );
  }, [
    cluster,
    isEditing,
    editHeadline,
    editSummary,
    editTakeaway,
    editDetail,
    editKeyPoints,
    editOpportunities,
    editCategory,
    editRegion,
    editTrustLevel,
    normalizedImportance,
    editHeroImageUrl,
    editVideoEmbedUrl,
    editTags,
  ]);

  const isEditDirtyRef = useRef(false);
  isEditDirtyRef.current = isEditDirty;
  const isEditingRef = useRef(false);
  isEditingRef.current = isEditing;

  // Body scroll-lock preserving exact scroll position on mobile/desktop
  useEffect(() => {
    if (!cluster) return;
    const savedScrollY = window.scrollY;
    const prevStyle = {
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      overflowY: document.body.style.overflowY,
    };

    document.body.style.position = 'fixed';
    document.body.style.top = `-${savedScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.overflowY = 'hidden';

    return () => {
      document.body.style.position = prevStyle.position;
      document.body.style.top = prevStyle.top;
      document.body.style.left = prevStyle.left;
      document.body.style.right = prevStyle.right;
      document.body.style.overflowY = prevStyle.overflowY;
      window.scrollTo(0, savedScrollY);
    };
  }, [cluster]);

  // PWA-safe Back-button trap
  useEffect(() => {
    if (!cluster) return;
    window.history.pushState({ radarNewsDrawer: cluster.id }, '');

    const onPopState = () => {
      onCloseRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          isEditingRef.current &&
          isEditDirtyRef.current &&
          !window.confirm('Bạn có thay đổi chưa lưu. Hủy chỉnh sửa và đóng?')
        ) {
          return;
        }
        const state = window.history.state as { radarNewsDrawer?: string } | null;
        if (state?.radarNewsDrawer) {
          window.history.back();
        } else {
          onCloseRef.current();
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [cluster]);

  useEffect(() => {
    if (!cluster || !initialScrollTarget) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const targetEl =
      initialScrollTarget === 'comments' ? commentsSectionRef.current : chatSectionRef.current;
    if (targetEl) {
      window.requestAnimationFrame(() => {
        targetEl.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        });
      });
    }
    onClearInitialScroll?.();
  }, [cluster, initialScrollTarget, onClearInitialScroll]);

  if (!cluster) return null;

  const scrollToChat = () => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    chatSectionRef.current?.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  const handleExportObsidian = async () => {
    if (exportingObsidian) return;
    setExportingObsidian(true);
    setObsidianResult(null);
    try {
      const res = await exportNewsToObsidian(cluster.id);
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

  const handleVideoBrief = async () => {
    if (loadingVideoBrief) return;
    if (videoBrief) {
      setVideoBriefOpen((prev) => !prev);
      return;
    }
    setLoadingVideoBrief(true);
    setVideoBriefError(null);
    try {
      const res = await fetchNewsVideoBrief(cluster.id);
      if (res.ok && res.brief) {
        setVideoBrief(res.brief);
        setVideoBriefOpen(true);
      } else {
        setVideoBriefError(res.error || 'Không tạo được kịch bản video.');
      }
    } catch (err) {
      setVideoBriefError(
        err instanceof Error ? err.message : 'Không tạo được kịch bản video.',
      );
    } finally {
      setLoadingVideoBrief(false);
    }
  };

  const handleCopyCineticPrompt = async () => {
    if (!videoBrief?.cineticPromptVi) return;
    try {
      await navigator.clipboard.writeText(videoBrief.cineticPromptVi);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1600);
    } catch {
      setCopiedPrompt(false);
    }
  };

  const handleDownloadSrt = () => {
    if (!videoBrief?.srtVi) return;
    const blob = new Blob([videoBrief.srtVi], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeId = cluster.id.replace(/[^a-zA-Z0-9_-]+/g, '-');
    a.href = url;
    a.download = `cinetic-${safeId}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const requestClose = () => {
    if (
      isEditing &&
      isEditDirty &&
      !window.confirm('Bạn có thay đổi chưa lưu. Hủy chỉnh sửa và đóng?')
    ) {
      return;
    }
    const state = window.history.state as { radarNewsDrawer?: string } | null;
    if (state?.radarNewsDrawer) {
      window.history.back();
    } else {
      onCloseRef.current();
    }
  };

  const handleStartEdit = () => {
    populateEditForm(cluster);
    setEditSuccess(null);
    setIsEditing(true);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  };

  const handleCancelEdit = () => {
    if (isEditDirty && !window.confirm('Hủy các thay đổi chưa lưu trong bài viết?')) {
      return;
    }
    populateEditForm(cluster);
    setIsEditing(false);
  };

  const handleSaveEdit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isEditDirty || editSaving) return;
    if (!editHeadline.trim() || !editSummary.trim() || !editCategory.trim()) {
      setEditError('Tiêu đề, tóm tắt và danh mục không được để trống.');
      return;
    }
    setEditSaving(true);
    setEditError(null);
    setEditSuccess(null);
    try {
      const res = await updateNewsCluster(cluster.id, {
        headline_vi: editHeadline.trim(),
        summary_vi: editSummary.trim(),
        takeaway_vi: editTakeaway.trim(),
        detail_vi: editDetail,
        key_points: parseLines(editKeyPoints),
        opportunities: parseLines(editOpportunities),
        category: editCategory.trim(),
        region: editRegion,
        trust_level: editTrustLevel,
        importance_score: normalizedImportance,
        hero_image_url: editHeroImageUrl.trim() || null,
        video_embed_url: editVideoEmbedUrl.trim() || null,
        tags: parseTagsInput(editTags),
      });
      onClusterUpdated?.(res.item);
      setIsEditing(false);
      setEditSuccess('Đã lưu thay đổi bài viết.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Không lưu được chỉnh sửa bài viết.');
    } finally {
      setEditSaving(false);
    }
  };

  const canSaveEdit =
    isEditDirty &&
    !editSaving &&
    Boolean(editHeadline.trim()) &&
    Boolean(editSummary.trim()) &&
    Boolean(editCategory.trim());

  const isVn = cluster.region === 'vn';
  const badge = resolveTrustBadgeMeta(cluster);
  const readingMinutes = estimateReadingMinutes(cluster);
  const commentsPlatform = detectCommentsPlatform(cluster.source_links);
  const keyPoints = cluster.key_points ?? [];
  const opportunities = cluster.opportunities ?? [];
  const hasVideo =
    cluster.primary_media_type === 'video' &&
    isSafeYoutubeNocookieEmbed(cluster.video_embed_url);
  const detailText = (cluster.detail_vi ?? '').trim();
  const detailChunks = splitMarkdownChunks(detailText);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end overflow-hidden bg-[var(--bg-overlay)]"
      role="dialog"
      aria-modal="true"
      aria-label={cluster.headline_vi}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="flex h-[100dvh] w-full min-w-0 max-w-3xl flex-col overflow-x-hidden border-l border-[var(--border-strong)] bg-[var(--bg-surface)]">
        {/* Single Top Fixed Header with ONE close button */}
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={requestClose}
            aria-label="Quay lại danh sách tin"
            className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Quay lại</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            {onToggleInterest && (
              <button
                type="button"
                disabled={interestBusy || busy}
                aria-pressed={Boolean(cluster.is_interest)}
                onClick={() => onToggleInterest(cluster.id, !cluster.is_interest)}
                className={`radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50 ${
                  cluster.is_interest
                    ? 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Bookmark
                  size={14}
                  strokeWidth={1.5}
                  className={cluster.is_interest ? 'fill-current' : ''}
                />
                <span className="hidden sm:inline">{cluster.is_interest ? 'Đã quan tâm' : 'Quan tâm'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={scrollToChat}
              className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2.5 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
            >
              <Sparkles size={14} strokeWidth={1.5} />
              <span>Hỏi đáp AI</span>
            </button>

            {!isVn && (deepDiving && onStopDeepDive ? (
              <button
                type="button"
                onClick={onStopDeepDive}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || deepDiving || resummarizing}
                onClick={() => onDeepDive(cluster.id)}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60"
              >
                {deepDiving ? (
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" />
                ) : cluster.deep_analysis ? (
                  <RefreshCw size={14} strokeWidth={1.5} />
                ) : (
                  <Compass size={14} strokeWidth={1.5} />
                )}
                <span className="hidden sm:inline">{cluster.deep_analysis ? 'Phân tích lại' : 'Tìm hiểu sâu'}</span>
              </button>
            ))}

            {resummarizing && onStopResummarize && (
              <button
                type="button"
                onClick={onStopResummarize}
                className="radar-transition-surface inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-2.5 text-[12px] font-medium text-[var(--sem-danger)] hover:opacity-90"
              >
                <Square size={12} strokeWidth={1.75} />
                <span>Dừng tóm tắt</span>
              </button>
            )}

            <ActionMenu
              label="Công cụ"
              icon={<Wrench size={14} strokeWidth={1.5} className="text-[var(--accent-text)]" />}
              disabled={busy || deepDiving}
              items={[
                {
                  key: 'edit',
                  label: isEditing ? 'Đang chỉnh sửa (Hủy)' : 'Chỉnh sửa bài',
                  icon: <Pencil size={13} strokeWidth={1.5} />,
                  active: isEditing,
                  disabled: editSaving || resummarizing,
                  onSelect: () => (isEditing ? handleCancelEdit() : handleStartEdit()),
                },
                ...(onResummarize
                  ? [
                      {
                        key: 'resummarize',
                        label: resummarizing ? 'Đang tóm tắt lại…' : 'Tóm tắt lại AI',
                        description: 'Cập nhật transcript YT / nội dung Reddit',
                        icon: <RefreshCw size={13} strokeWidth={1.5} />,
                        busy: resummarizing,
                        disabled: resummarizing,
                        onSelect: () => onResummarize(cluster.id),
                      },
                    ]
                  : []),
                {
                  key: 'obsidian',
                  label: 'Xuất sang Obsidian',
                  icon: <BookOpen size={13} strokeWidth={1.5} />,
                  busy: exportingObsidian,
                  disabled: exportingObsidian || resummarizing,
                  separatorBefore: true,
                  onSelect: handleExportObsidian,
                },
                {
                  key: 'video-brief',
                  label: 'Tạo Video Cinetic (VI)',
                  icon: <Film size={13} strokeWidth={1.5} />,
                  busy: loadingVideoBrief,
                  disabled: loadingVideoBrief || resummarizing,
                  onSelect: handleVideoBrief,
                },
                ...(cluster.status !== 'published'
                  ? [
                      {
                        key: 'pub',
                        label: 'Duyệt & đăng',
                        icon: <Check size={13} strokeWidth={1.5} className="text-[var(--sem-positive)]" />,
                        separatorBefore: true,
                        onSelect: () => onModerate(cluster.id, 'published'),
                      },
                    ]
                  : []),
                ...(cluster.status !== 'pending'
                  ? [
                      {
                        key: 'pending',
                        label: 'Chuyển Chờ duyệt',
                        icon: <Clock size={13} strokeWidth={1.5} />,
                        separatorBefore: cluster.status === 'published',
                        onSelect: () => onModerate(cluster.id, 'pending'),
                      },
                    ]
                  : []),
                ...(cluster.status !== 'hidden'
                  ? [
                      {
                        key: 'hide',
                        label: 'Ẩn nhanh',
                        icon: <EyeOff size={13} strokeWidth={1.5} />,
                        danger: true,
                        onSelect: () => onModerate(cluster.id, 'hidden'),
                      },
                    ]
                  : []),
                ...(onDelete && (cluster.is_interest || cluster.status === 'hidden')
                  ? [
                      {
                        key: 'delete',
                        label: 'Xóa vĩnh viễn',
                        icon: <Trash2 size={13} strokeWidth={1.5} />,
                        danger: true,
                        separatorBefore: true,
                        onSelect: () => {
                          if (
                            window.confirm(
                              `Xóa vĩnh viễn "${cluster.headline_vi}"? Hành động này không thể hoàn tác.`,
                            )
                          ) {
                            onDelete(cluster.id);
                          }
                        },
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        </header>

        {/* Scrollable Body */}
        <div
          ref={scrollContainerRef}
          className="drawer-scroll min-w-0 max-w-full flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-6"
        >
          {editSuccess && (
            <div
              role="status"
              className="flex items-start justify-between gap-2 rounded-[8px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-3.5 py-2.5 text-[12px] text-[var(--sem-positive)]"
            >
              <span>{editSuccess}</span>
              <button
                type="button"
                aria-label="Đóng thông báo lưu chỉnh sửa"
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
          )}

          {obsidianResult && (
            <div
              role="status"
              className={`flex items-start justify-between gap-2 rounded-[8px] border px-3.5 py-2.5 text-[12px] ${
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

          {videoBriefError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3.5 py-2.5 text-[12px] text-[var(--sem-danger)]"
            >
              <span>{videoBriefError}</span>
              <button
                type="button"
                aria-label="Đóng lỗi Video Cinetic"
                onClick={() => setVideoBriefError(null)}
                className="shrink-0 opacity-75 hover:opacity-100"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          )}

          {videoBrief && videoBriefOpen && (
            <section
              aria-label="Kịch bản Video Cinetic (VI)"
              className="space-y-3 rounded-[10px] border border-[var(--accent-border)] bg-[var(--bg-card)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Film size={15} strokeWidth={1.5} className="text-[var(--accent-text)]" />
                    <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                      {videoBrief.titleVi}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-medium text-[var(--text-primary)]">
                      {videoBrief.totalDurationSec}s
                    </span>
                    <span className="rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[var(--accent-text)]">
                      {videoBrief.engine}
                    </span>
                    <span>TTS: {videoBrief.recommendedTts}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDownloadSrt}
                    className="radar-transition-surface inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                  >
                    <Download size={13} strokeWidth={1.5} />
                    <span>Tải file .srt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoBriefOpen(false)}
                    aria-label="Thu gọn bảng Video Cinetic"
                    className="radar-transition-surface inline-flex h-8 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronUp size={14} strokeWidth={1.5} />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Timeline phân cảnh ({videoBrief.scenes.length})
                </div>
                <ol className="space-y-2">
                  {videoBrief.scenes.map((scene) => (
                    <li
                      key={scene.id}
                      className="space-y-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 text-[12px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="num-tabular rounded-[4px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                          [{scene.startSec}s–{scene.endSec}s]
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">{scene.label}</span>
                        {scene.onScreenTextVi && (
                          <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                            Text: {scene.onScreenTextVi}
                          </span>
                        )}
                      </div>
                      <p className="leading-[1.5] text-[var(--text-primary)]">{scene.narrationVi}</p>
                      {scene.visualHint && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Visual: {scene.visualHint}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Prompt Cinetic (VI)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCineticPrompt}
                    className="radar-transition-surface inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedPrompt ? (
                      <Check size={12} strokeWidth={1.5} className="text-[var(--sem-positive)]" />
                    ) : (
                      <Copy size={12} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
                    )}
                    <span>{copiedPrompt ? 'Đã copy' : 'Copy prompt'}</span>
                  </button>
                </div>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-[12px] leading-[1.5] text-[var(--text-primary)]">
                  <code>{videoBrief.cineticPromptVi}</code>
                </pre>
              </div>
            </section>
          )}
          <section className="space-y-3 border-b border-[var(--border-hairline)] pb-5">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
              {!isVn && (
                <>
                  <span
                    className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                    {cluster.category}
                  </span>
                  {cluster.vn_gap_estimate !== null && (
                    <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                      Chưa nóng ở VN (ước lượng {cluster.vn_gap_estimate})
                    </span>
                  )}
                  <span className="num-tabular">Điểm {cluster.importance_score}/100</span>
                </>
              )}
              {isVn && cluster.source_links[0]?.source_name && (
                <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  {cluster.source_links[0].source_name}
                </span>
              )}
              {isVn && cluster.source_links[0]?.author && (
                <span className="text-[var(--text-secondary)]">{cluster.source_links[0].author}</span>
              )}
              <span className="num-tabular rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                ~{readingMinutes} phút đọc
              </span>
              <span className="num-tabular">Cập nhật lúc {formatUpdatedAtVi(cluster.updated_at)}</span>
            </div>

            <h2 className="type-lead break-words font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              {cluster.headline_vi}
            </h2>

            {!isVn && cluster.summary_vi && (
              <p className="type-body break-words text-[var(--text-secondary)]">
                {cluster.summary_vi}
              </p>
            )}

            {isVn && cluster.summary_vi && (
              <aside
                aria-label="Tóm tắt nhanh AI"
                className="space-y-1.5 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[var(--accent-text)]">Tóm tắt nhanh</span>
                  <span className="text-[var(--text-muted)]">AI tóm tắt dưới 100 chữ</span>
                </div>
                <p className="type-body break-words text-[var(--text-primary)]">
                  {cluster.summary_vi}
                </p>
              </aside>
            )}

            {!isVn && cluster.takeaway_vi && (
              <div className="type-small rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent-text)]">Điểm cần biết: </span>
                <span>{cluster.takeaway_vi}</span>
              </div>
            )}

            {keyPoints.length > 0 && (
              <div className="space-y-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3">
                <h3 className="type-small font-semibold text-[var(--text-primary)]">
                  Điểm chính
                </h3>
                <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
                  {keyPoints.map((point, idx) => (
                    <li key={idx} className="break-words">
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {opportunities.length > 0 && (
              <div className="space-y-1.5 rounded-[8px] border border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] px-3.5 py-3">
                <h3 className="type-small font-semibold text-[var(--sem-positive)]">
                  Cơ hội ứng dụng
                </h3>
                <ul className="list-disc space-y-1 pl-5 text-[13px] leading-[1.55] text-[var(--text-primary)]">
                  {opportunities.map((opp, idx) => (
                    <li key={idx} className="break-words">
                      {opp}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {hasVideo && cluster.video_embed_url && (
            <section aria-label="Video liên quan">
              <DrawerYoutubeFacade
                embedUrl={cluster.video_embed_url}
                thumbUrl={cluster.hero_image_url}
                title={cluster.headline_vi}
              />
            </section>
          )}

          {!hasVideo && isSafeHttpsUrl(cluster.hero_image_url) && (
            <section aria-label="Ảnh minh họa bài viết">
              <SafeMediaImage
                src={cluster.hero_image_url}
                alt={cluster.headline_vi}
                sourceLabel={cluster.source_links[0]?.source_name}
                loading="eager"
                fetchPriority="high"
                containerClassName="aspect-[16/9] max-h-72 w-full rounded-[8px] border border-[var(--border-hairline)]"
                className="h-full w-full object-contain bg-[var(--bg-card)]"
              />
            </section>
          )}

          {cluster.tags && cluster.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {cluster.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onFilterByTag?.(tag)}
                  className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                >
                  #{tag}
                </button>
              ))}
              {cluster.editorial_profile && (
                <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                  profile: {cluster.editorial_profile}
                </span>
              )}
            </div>
          )}

          {cluster.media_videos && cluster.media_videos.length > (hasVideo ? 1 : 0) && (
            <section aria-label="Danh sách video liên quan trong bài" className="space-y-1.5">
              <h3 className="type-small font-semibold text-[var(--text-secondary)]">
                Video đính kèm ({cluster.media_videos.length})
              </h3>
              <ul className="space-y-1 text-[13px]">
                {cluster.media_videos.map((vid) => (
                  <li key={vid.url}>
                    <a
                      href={vid.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[var(--accent-text)] hover:underline"
                    >
                      <ExternalLink size={13} strokeWidth={1.5} className="shrink-0" />
                      <span>
                        {vid.platform ? `[${vid.platform}] ` : ''}
                        {vid.title || vid.url}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(() => {
            const gallery = (cluster.media_images ?? [])
              .filter((u) => isSafeHttpsUrl(u) && u !== cluster.hero_image_url)
              .slice(0, 8);
            const inlinePositions = new Map<number, { url: string; index: number }>();
            let usedInline = 0;
            if (detailChunks.length > 0 && gallery.length > 0) {
              const step =
                detailChunks.length >= 4
                  ? Math.max(2, Math.floor(detailChunks.length / gallery.length))
                  : 1;
              for (
                let blockIdx = step - 1;
                blockIdx < detailChunks.length && usedInline < gallery.length;
                blockIdx += step
              ) {
                inlinePositions.set(blockIdx, { url: gallery[usedInline]!, index: usedInline });
                usedInline += 1;
              }
            }
            const leftover = gallery.slice(usedInline);

            return (
              <section
                aria-label={isVn ? 'Nội dung gốc từ RSS/Web' : 'Nội dung tóm tắt chi tiết'}
                className="type-body min-w-0 max-w-[70ch] space-y-4 border-b border-[var(--border-hairline)] pb-5 text-[var(--text-primary)]"
              >
                {isVn && (
                  <h3 className="type-small font-semibold text-[var(--text-secondary)]">
                    Nội dung từ nguồn RSS/Web
                  </h3>
                )}
                {detailChunks.length > 0 ? (
                  detailChunks.map((chunk, idx) => {
                    const inlineImg = inlinePositions.get(idx);
                    return (
                      <div key={idx} className="space-y-4">
                        <div
                          className="radar-prose"
                          dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(chunk) }}
                        />
                        {inlineImg && (
                          <figure className="my-2 space-y-1.5">
                            <a
                              href={inlineImg.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--accent-border)]"
                            >
                              <SafeMediaImage
                                src={inlineImg.url}
                                alt={`${cluster.headline_vi} - Hình ${inlineImg.index + 1}`}
                                loading="lazy"
                                hideOnError
                                containerClassName="max-h-96 w-full"
                                className="max-h-96 w-full object-contain"
                              />
                            </a>
                            <figcaption className="text-center text-[11px] text-[var(--text-muted)]">
                              Hình {inlineImg.index + 1}/{gallery.length}
                            </figcaption>
                          </figure>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="type-small text-[var(--text-muted)]">
                    {isVn
                      ? 'Bản tin RSS gốc không kèm nội dung dài. Mở liên kết nguồn bên dưới để đọc đầy đủ.'
                      : 'Chưa có nội dung chi tiết mở rộng; xem tóm tắt ở trên hoặc mở liên kết nguồn bên dưới.'}
                  </p>
                )}

                {leftover.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h4 className="type-small font-semibold text-[var(--text-secondary)]">
                      Hình ảnh bổ sung ({leftover.length})
                    </h4>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {leftover.map((url, idx) => (
                        <a
                          key={url}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--accent-border)]"
                        >
                          <SafeMediaImage
                            src={url}
                            alt={`${cluster.headline_vi} - Hình ${usedInline + idx + 1}`}
                            loading="lazy"
                            hideOnError
                            containerClassName="h-32 w-full"
                            className="h-32 w-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            );
          })()}

          {commentsPlatform && (
            <div ref={commentsSectionRef}>
              <NewsCommentsPanel
                id="news-comments-panel"
                clusterId={cluster.id}
                comments={cluster.comments}
                discussion={cluster.comments_discussion}
                fetchedAt={cluster.comments_fetched_at}
                platformHint={commentsPlatform}
                onFetched={onCommentsFetched}
              />
            </div>
          )}

          {cluster.source_links.length > 0 && (
            <section aria-label="Nguồn tham khảo" className="space-y-2 border-b border-[var(--border-hairline)] pb-5">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Nguồn tham khảo ({cluster.source_links.length})
              </h3>
              <ul className="space-y-1.5 text-[13px]">
                {cluster.source_links.map((link) => (
                  <li key={link.url} className="min-w-0">
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1.5 break-words text-[var(--accent-text)] hover:underline"
                    >
                      <ExternalLink size={13} strokeWidth={1.5} className="shrink-0" />
                      <span className="break-words">
                        {link.source_name ? `[${link.source_name}] ` : ''}
                        {link.title || link.url}
                        {link.author ? ` · ${link.author}` : ''}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {deepDiving && (
            <section
              aria-live="polite"
              className="flex items-center gap-2.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-3 text-[13px] text-[var(--text-primary)]"
            >
              <Loader2 size={16} strokeWidth={1.5} className="shrink-0 animate-spin text-[var(--accent-text)]" />
              <span>Đang đọc nguồn &amp; phân tích SWOT qua Strata…</span>
            </section>
          )}

          {deepDiveError && (
            <section
              role="alert"
              className="rounded-[8px] border border-[var(--sem-danger-border)] bg-[var(--sem-danger-bg)] px-3.5 py-2.5 text-[13px] text-[var(--sem-danger)]"
            >
              {deepDiveError}
            </section>
          )}

          {!isVn && cluster.deep_analysis && <NewsDeepAnalysisSection da={cluster.deep_analysis} />}

          <div ref={chatSectionRef}>
            <NasDeepChatPanel
              id="news-deep-chat-panel"
              documentTitle={cluster.headline_vi}
              documentKindLabel="Bài viết"
              resetKey={cluster.id}
              onSend={(messages, question) => chatWithNewsCluster(cluster.id, messages, question)}
            />
          </div>

          {relatedItems.length > 0 && (
            <section
              aria-label="Tin liên quan"
              className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3.5"
            >
              <h3 className="type-small font-semibold text-[var(--text-primary)]">
                Tin liên quan ({relatedItems.length})
              </h3>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {relatedItems.map((rel) => (
                  <li key={rel.id} className="py-2 first:pt-0 last:pb-0">
                    <button
                      type="button"
                      onClick={() => onSelectCluster?.(rel.id)}
                      className="w-full text-left hover:text-[var(--accent-text)]"
                    >
                      <div className="text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)]">
                        {rel.headline_vi}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>{rel.category}</span>
                        <span>{rel.region === 'vn' ? 'Việt Nam' : 'Quốc tế'}</span>
                        <span className="num-tabular">{formatUpdatedAtVi(rel.updated_at)}</span>
                        {rel.tags.slice(0, 3).map((t) => (
                          <span key={t}>#{t}</span>
                        ))}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <footer className="flex flex-wrap items-center justify-between gap-2 pb-4 text-[12px] text-[var(--text-muted)]">
            <span>
              {isVn
                ? 'Nội dung gốc từ RSS/Web; khung đầu trang do AI tóm tắt ngắn dưới 100 chữ.'
                : 'Bài do AI tổng hợp từ các nguồn công khai đã trích dẫn.'}
            </span>
            <span className="num-tabular">Trạng thái: {cluster.status}</span>
          </footer>
        </div>
        <BackToTopButton containerRef={scrollContainerRef} label="Lên đầu bài" />
      </div>
    </div>
  );
}
