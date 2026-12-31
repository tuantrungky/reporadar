import { useMemo } from 'react';
import { sanitizeCardContent } from './lib/content-sanitizer';
import type {
  PublicDigestRepoCard,
  PublicDigestSnapshot,
  PublicNewsCluster,
  PublicNewsSourceLink,
  PublicNovelty,
} from './types';

const ARTIFACT_TYPE_VI: Record<string, string> = {
  'MCP server': 'Máy chủ MCP',
  'Product candidate': 'Sản phẩm',
  'Learning Material': 'Tài liệu học',
  'Landscape Collection': 'Bộ sưu tập',
  Skill: 'Kỹ năng',
  Benchmark: 'Đánh giá',
  Model: 'Mô hình',
  Dataset: 'Bộ dữ liệu',
};

const READ_STORAGE_KEY = 'readRepoIds';
const SAVED_REPOS_STORAGE_KEY = 'savedRepoIds';
const SAVED_NEWS_STORAGE_KEY = 'savedNewsIds';
const MAX_READ_HISTORY = 500;
const MAX_SAVED_ITEMS = 500;

export function translateArtifactType(raw: string): string {
  return ARTIFACT_TYPE_VI[raw] ?? raw;
}

export function cleanSecurityCopy(text: string): string {
  return text.replace(/Mặt trận bảo mật/gi, 'Về bảo mật');
}

export function formatCompactDateVi(dateStr?: string): string {
  if (!dateStr) return 'Mới nhất';
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const shortDays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const wd = shortDays[d.getUTCDay()] ?? '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${wd} ${dd}/${mm}`;
}

export function noveltyLabelVi(card: PublicDigestRepoCard): { label: string; isFresh: boolean } {
  const n: PublicNovelty = card.novelty;
  if (n === 'new_release') {
    return {
      label: card.latest_release_tag ? `Bản phát hành ${card.latest_release_tag}` : 'Bản phát hành mới',
      isFresh: true,
    };
  }
  if (n === 'trending_streak') {
    return {
      label: `Trending ${card.streak_days} ngày`,
      isFresh: false,
    };
  }
  if (n === 'carried_over') {
    return {
      label: card.analyzed_date ? `Từ ${card.analyzed_date}` : 'Đọc lại tuần này',
      isFresh: false,
    };
  }
  return {
    label: 'Mới hôm nay',
    isFresh: true,
  };
}

export function loadReadRepoIds(): Set<string> {
  try {
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

export function persistReadRepoId(prev: Set<string>, fullName: string): Set<string> {
  const next = new Set(prev);
  next.delete(fullName);
  next.add(fullName);
  const trimmed = Array.from(next).slice(-MAX_READ_HISTORY);
  try {
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
  return new Set(trimmed);
}

function loadIdSet(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

function toggleIdInSet(prev: Set<string>, id: string, storageKey: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  const trimmed = Array.from(next).slice(-MAX_SAVED_ITEMS);
  try {
    localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
  return new Set(trimmed);
}

export function loadSavedRepoIds(): Set<string> {
  return loadIdSet(SAVED_REPOS_STORAGE_KEY);
}

export function toggleSavedRepoId(prev: Set<string>, fullName: string): Set<string> {
  return toggleIdInSet(prev, fullName, SAVED_REPOS_STORAGE_KEY);
}

export function loadSavedNewsIds(): Set<string> {
  return loadIdSet(SAVED_NEWS_STORAGE_KEY);
}

export function toggleSavedNewsId(prev: Set<string>, id: string): Set<string> {
  return toggleIdInSet(prev, id, SAVED_NEWS_STORAGE_KEY);
}

export function estimateReadingMinutes(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export type DetailBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] };

export function parseDetailBlocks(text: string): DetailBlock[] {
  const normalized = text.trim();
  if (!normalized) return [];

  const blocks: DetailBlock[] = [];
  const flushParagraph = (lines: string[]) => {
    const joined = lines.join(' ').trim();
    if (joined) blocks.push({ type: 'paragraph', text: joined });
    lines.length = 0;
  };
  const flushList = (items: string[]) => {
    if (items.length > 0) {
      blocks.push({ type: 'list', items: [...items] });
      items.length = 0;
    }
  };

  const chunks = normalized.split(/\n{2,}/);
  for (const chunk of chunks) {
    const lines = chunk
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const pendingParagraph: string[] = [];
    const pendingList: string[] = [];

    for (const line of lines) {
      const bulletMatch = line.match(/^[•\-\*]\s+(.+)$/);
      if (bulletMatch) {
        flushParagraph(pendingParagraph);
        const parts = bulletMatch[1]
          .split(/\s+•\s+/)
          .map((p) => p.trim())
          .filter(Boolean);
        pendingList.push(...parts);
        continue;
      }

      const inlineBulletCount = line.match(/\s+•\s+/g)?.length ?? 0;
      if (inlineBulletCount >= 2 || /:\s+•\s+/.test(line)) {
        const parts = line
          .split(/\s+•\s+/)
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length > 1) {
          const [lead, ...rest] = parts;
          if (lead && !lead.startsWith('•')) {
            flushList(pendingList);
            pendingParagraph.push(lead);
          } else if (lead) {
            rest.unshift(lead.replace(/^•\s*/, '').trim());
          }
          flushParagraph(pendingParagraph);
          pendingList.push(...rest.filter(Boolean));
          continue;
        }
      }

      flushList(pendingList);
      pendingParagraph.push(line);
    }

    flushParagraph(pendingParagraph);
    flushList(pendingList);
  }

  return blocks;
}

export type TrustBadgeVariant =
  | 'official'
  | 'multi_source'
  | 'arxiv'
  | 'github_project'
  | 'rumor';

export interface TrustBadgeMeta {
  label: string;
  variant: TrustBadgeVariant;
}

export function resolveTrustBadgeMeta(
  trustLevel: PublicNewsCluster['trust_level'],
  sourceLinks: PublicNewsSourceLink[] = [],
): TrustBadgeMeta {
  if (trustLevel === 'official') {
    return { label: 'Chính thức', variant: 'official' };
  }
  if (trustLevel === 'multi_source') {
    return { label: 'Đa nguồn', variant: 'multi_source' };
  }

  const isArxiv = sourceLinks.some((link) => {
    const url = (link.url || '').toLowerCase();
    const sourceId = (link.source_id || '').toLowerCase();
    return url.includes('arxiv.org') || sourceId.includes('arxiv');
  });
  if (isArxiv) {
    return { label: 'Nghiên cứu chưa bình duyệt', variant: 'arxiv' };
  }

  const isGithub = sourceLinks.some((link) => {
    const url = (link.url || '').toLowerCase();
    const sourceId = (link.source_id || '').toLowerCase();
    return url.includes('github.com') || sourceId.includes('github');
  });
  if (isGithub) {
    return { label: 'Dự án cá nhân', variant: 'github_project' };
  }

  return { label: 'Tin đồn', variant: 'rumor' };
}

export function trustBadgeToneClass(variant: TrustBadgeVariant): string {
  if (variant === 'official') {
    return 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]';
  }
  if (variant === 'multi_source' || variant === 'arxiv') {
    return 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]';
  }
  if (variant === 'github_project') {
    return 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]';
  }
  return 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]';
}

export interface EditorialRiskItem {
  muc: 'cao' | 'vua' | 'thap';
  ten: string;
  tom_tat: string;
  chi_tiet: string;
  bang_chung?: string | null;
}

export interface EditorialInstallItem {
  he_dieu_hanh: string;
  lenh: string;
  verified_in_source?: boolean;
}

export interface EditorialViewModel {
  isV2: boolean;
  headline: string;
  repoSlug: string;
  summary: string;
  recommendation: 'install' | 'watch' | 'skip';
  verdictLabel: string;
  verdictReason: string;
  secondaryReason: string;
  useCases: string[];
  risks: EditorialRiskItem[];
  installs: EditorialInstallItem[];
  techAnalysis: string;
  factcheck?: {
    dat: boolean;
    loi: Array<{ truong: string; ly_do: string }>;
  };
}

const RISK_RANK: Record<'cao' | 'vua' | 'thap', number> = { cao: 0, vua: 1, thap: 2 };

function isUpgradeInstallCommand(item: EditorialInstallItem): boolean {
  const osLower = item.he_dieu_hanh.toLowerCase();
  if (
    osLower.includes('nâng cấp') ||
    osLower.includes('cập nhật') ||
    osLower.includes('upgrade') ||
    osLower.includes('update')
  ) {
    return true;
  }
  const cmd = item.lenh.trim();
  const cmdLower = cmd.toLowerCase();
  if (/^(?:sudo\s+)?(?:apt|apt-get|brew)\s+update\b.*&&.*\binstall\b/i.test(cmd)) {
    return false;
  }
  return (
    /\b(?:upgrade|self-update|selfupdate)\b/.test(cmdLower) ||
    /(?:^|\s)(?:--upgrade|-U)(?=\s|$)/.test(cmd) ||
    /\b(?:brew|npm|pnpm|yarn|bun|pipx|uv\s+tool|composer|gem|conda|mamba|rustup)\s+update\b/.test(cmdLower) ||
    /\bgit\s+pull\b/.test(cmdLower)
  );
}

function normalizeInstallCommands(items: EditorialInstallItem[]): EditorialInstallItem[] {
  if (items.length === 0) return [];

  const decorated = items.map((item, idx) => ({
    item,
    idx,
    isUpgrade: isUpgradeInstallCommand(item),
    baseKey: item.he_dieu_hanh.trim().toLowerCase(),
  }));

  decorated.sort((a, b) => {
    if (a.isUpgrade !== b.isUpgrade) return a.isUpgrade ? 1 : -1;
    return a.idx - b.idx;
  });

  const baseCounts = new Map<string, number>();
  for (const entry of decorated) {
    baseCounts.set(entry.baseKey, (baseCounts.get(entry.baseKey) ?? 0) + 1);
  }

  const labeled = decorated.map((entry) => {
    const baseLabel = entry.item.he_dieu_hanh.trim() || 'CLI';
    const hasDuplicateOs = (baseCounts.get(entry.baseKey) ?? 0) > 1;
    const lowerLabel = baseLabel.toLowerCase();
    const alreadyTagged =
      lowerLabel.includes('cài đặt') ||
      lowerLabel.includes('nâng cấp') ||
      lowerLabel.includes('cập nhật');

    const nextLabel =
      hasDuplicateOs && !alreadyTagged
        ? `${baseLabel} · ${entry.isUpgrade ? 'Nâng cấp' : 'Cài đặt'}`
        : baseLabel;

    return {
      ...entry.item,
      he_dieu_hanh: nextLabel,
    };
  });

  const finalCounts = new Map<string, number>();
  for (const item of labeled) {
    const k = item.he_dieu_hanh.toLowerCase();
    finalCounts.set(k, (finalCounts.get(k) ?? 0) + 1);
  }

  const seenCounts = new Map<string, number>();
  return labeled.map((item) => {
    const k = item.he_dieu_hanh.toLowerCase();
    if ((finalCounts.get(k) ?? 0) <= 1) return item;
    const n = (seenCounts.get(k) ?? 0) + 1;
    seenCounts.set(k, n);
    return {
      ...item,
      he_dieu_hanh: `${item.he_dieu_hanh} (${n})`,
    };
  });
}

export function resolveEditorialV2(card: PublicDigestRepoCard): EditorialViewModel {
  const article = card.article;
  const v2 = article?.editorial_v2;
  const wf = article?.workflow_fit;
  const recommendation: 'install' | 'watch' | 'skip' = wf?.recommendation ?? 'watch';
  const verdictLabel =
    recommendation === 'install'
      ? 'Nên cài thử'
      : recommendation === 'skip'
        ? 'Khuyên bỏ qua'
        : 'Theo dõi thêm';

  if (v2) {
    const sortedRisks = [...v2.rui_ro]
      .map((r) => ({
        ...r,
        ten: cleanSecurityCopy(r.ten),
        tom_tat: cleanSecurityCopy(r.tom_tat),
        chi_tiet: cleanSecurityCopy(r.chi_tiet),
        bang_chung: r.bang_chung ? cleanSecurityCopy(r.bang_chung) : r.bang_chung,
      }))
      .sort((a, b) => (RISK_RANK[a.muc] ?? 9) - (RISK_RANK[b.muc] ?? 9));

    const verdictReason =
      recommendation === 'skip'
        ? cleanSecurityCopy(v2.bo_qua_neu || wf?.rationale || '')
        : cleanSecurityCopy(v2.nen_thu_neu || wf?.rationale || '');
    const secondaryReason =
      recommendation === 'skip'
        ? cleanSecurityCopy(v2.nen_thu_neu || '')
        : cleanSecurityCopy(v2.bo_qua_neu || '');

    const sanitized = sanitizeCardContent(
      cleanSecurityCopy(v2.tieu_de || card.full_name),
      cleanSecurityCopy(v2.tom_tat || card.tldr || card.description || ''),
    );

    return {
      isV2: true,
      headline: sanitized.title || cleanSecurityCopy(card.full_name),
      repoSlug: card.full_name,
      summary: sanitized.summary,
      recommendation,
      verdictLabel,
      verdictReason,
      secondaryReason,
      useCases: v2.dung_de_lam_gi.map(cleanSecurityCopy).slice(0, 4),
      risks: sortedRisks,
      installs: normalizeInstallCommands(v2.cai_dat),
      techAnalysis: cleanSecurityCopy(v2.ky_thuat || ''),
      factcheck: v2.factcheck,
    };
  }

  // Seamless v1 fallback
  const useCases: string[] = [];
  if (article?.usefulness_summary?.practical_use_cases?.length) {
    for (const item of article.usefulness_summary.practical_use_cases) {
      if (item.trim()) useCases.push(cleanSecurityCopy(item.trim()));
    }
  } else if (article?.usefulness_summary) {
    if (article.usefulness_summary.what_it_does) {
      useCases.push(cleanSecurityCopy(article.usefulness_summary.what_it_does));
    }
    if (article.usefulness_summary.why_useful) {
      useCases.push(cleanSecurityCopy(article.usefulness_summary.why_useful));
    }
  } else if (card.description) {
    useCases.push(cleanSecurityCopy(card.description));
  }

  const risks: EditorialRiskItem[] = [];
  const flags = article?.risks_and_trust?.flags ?? card.risk_flags ?? [];
  const details = article?.risks_and_trust?.details ?? [];
  const maxLen = Math.max(flags.length, details.length);
  for (let i = 0; i < maxLen; i += 1) {
    const flag = flags[i];
    const detail = details[i] ? cleanSecurityCopy(details[i]) : '';
    const muc: 'cao' | 'vua' | 'thap' =
      flag === 'Curl script' || flag === 'Admin/Patch' ? 'cao' : flag ? 'vua' : 'thap';
    if (!flag && !detail) continue;
    risks.push({
      muc,
      ten: flag ? cleanSecurityCopy(flag) : 'Lưu ý kỹ thuật',
      tom_tat: detail || `Cảnh báo ${flag} khi dùng thực tế.`,
      chi_tiet: detail || `Phát hiện lưu ý ${flag} trong quá trình rà soát tài liệu nguồn.`,
      bang_chung: null,
    });
  }
  risks.sort((a, b) => (RISK_RANK[a.muc] ?? 9) - (RISK_RANK[b.muc] ?? 9));

  const installs: EditorialInstallItem[] = [];
  if (article?.setup_and_structure?.windows_antigravity_cmd) {
    installs.push({
      he_dieu_hanh: 'Windows / AGY',
      lenh: article.setup_and_structure.windows_antigravity_cmd,
    });
  }
  if (article?.setup_and_structure?.linux_cli_cmd) {
    installs.push({
      he_dieu_hanh: 'Linux CLI',
      lenh: article.setup_and_structure.linux_cli_cmd,
    });
  }

  const sanitizedFallback = sanitizeCardContent(
    card.full_name,
    cleanSecurityCopy(card.tldr || card.description || 'Chưa có tóm tắt.'),
  );

  return {
    isV2: false,
    headline: sanitizedFallback.title || card.full_name,
    repoSlug: card.full_name,
    summary: sanitizedFallback.summary,
    recommendation,
    verdictLabel,
    verdictReason: cleanSecurityCopy(wf?.rationale || ''),
    secondaryReason: '',
    useCases: useCases.slice(0, 4),
    risks,
    installs,
    techAnalysis: '',
  };
}

export function useEditorialV2(card: PublicDigestRepoCard | null): EditorialViewModel | null {
  return useMemo(() => (card ? resolveEditorialV2(card) : null), [card]);
}

export function pickMorningFiveStories(snapshot: PublicDigestSnapshot): PublicDigestRepoCard[] {
  const byName = new Map<string, PublicDigestRepoCard>();
  const pools = [
    snapshot.watchlist_items,
    snapshot.top10_goodailist,
    snapshot.featured_analyzed,
  ];
  for (const pool of pools) {
    for (const card of pool) {
      const key = card.full_name.toLowerCase();
      const prev = byName.get(key);
      if (!prev || (!prev.article && card.article)) {
        byName.set(key, card);
      }
    }
  }

  const scoreCard = (c: PublicDigestRepoCard): number => {
    let score = c.fit_score ?? 40;
    if (c.novelty === 'new_release') score += 45;
    else if (c.novelty === 'new') score += 40;
    else if (c.novelty === 'trending_streak') score += 15;
    if (c.rank >= 1 && c.rank <= 3) score += 25;
    else if (c.rank >= 4 && c.rank <= 10) score += 15;
    if (c.user_status === 'watchlist') score += 20;
    if (c.has_analysis) score += 12;
    if (c.is_hero_image) score += 8;
    const rawTitle = c.article?.editorial_v2?.tieu_de || c.full_name;
    const rawSummary = c.article?.editorial_v2?.tom_tat || c.tldr || c.description || '';
    const check = sanitizeCardContent(rawTitle, rawSummary);
    if (check.flags.includes('RAW_ENGLISH_TITLE')) score -= 35;
    if (check.flags.includes('SUMMARY_REPEATS_TITLE')) score -= 20;
    return score;
  };

  return Array.from(byName.values())
    .sort((a, b) => scoreCard(b) - scoreCard(a) || a.rank - b.rank)
    .slice(0, 5);
}

export function buildReportIssueUrl(card: PublicDigestRepoCard, editionDate?: string): string {
  const title = `[Báo sai] ${card.full_name}${editionDate ? ` (${editionDate})` : ''}`;
  const body = [
    `Repo: ${card.full_name}`,
    `GitHub: ${card.github_url}`,
    editionDate ? `Số báo: ${editionDate}` : '',
    '',
    'Nội dung sai lệch hoặc cần chỉnh sửa:',
    '- ',
  ]
    .filter(Boolean)
    .join('\n');

  const qs = new URLSearchParams({ title, body });
  return `https://github.com/tuantrungky/reporadar/issues/new?${qs.toString()}`;
}
