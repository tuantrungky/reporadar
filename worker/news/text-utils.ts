/**
 * Pure zero-dependency text & editorial quality utilities for RepoRadar.
 * Shared across news summarization, repo verification, and UI rendering.
 */

const CJK_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const CJK_GLOBAL_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g;

export function hasCjkChars(text: string): boolean {
  return CJK_RE.test(String(text ?? ''));
}

export function stripCjkChars(text: string): string {
  return String(text ?? '')
    .replace(CJK_GLOBAL_RE, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00A0]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function truncateAtSentenceBoundary(text: string, maxLen: number): string {
  if (typeof text !== 'string') return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  const limit = Math.max(0, Math.floor(maxLen));
  if (!normalized || limit === 0) return '';
  if (normalized.length <= limit) return normalized;

  const window = normalized.slice(0, limit);
  const sentenceEndRe = /[.!?…](?=\s|$)/g;
  let lastSentenceEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = sentenceEndRe.exec(window)) !== null) {
    lastSentenceEnd = match.index + 1;
  }

  if (lastSentenceEnd > 0 && lastSentenceEnd >= Math.floor(limit * 0.45)) {
    return window.slice(0, lastSentenceEnd).trim();
  }

  const hardLimit = Math.max(1, limit - 1);
  const cutWindow = normalized.slice(0, hardLimit);
  const lastSpace = cutWindow.lastIndexOf(' ');
  const base = lastSpace > Math.floor(hardLimit * 0.4) ? cutWindow.slice(0, lastSpace) : cutWindow;
  const cleaned = base.replace(/[\s,;:\-–—]+$/u, '').trim();
  if (!cleaned) return '';
  return /[.!?…]$/.test(cleaned) ? cleaned : `${cleaned}…`;
}

export function extractBulletArray(text: string): string[] {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];

  const out: string[] = [];
  const pushClean = (candidate: string) => {
    const cleaned = candidate.replace(/^[•\-*]\s+/, '').replace(/\s+/g, ' ').trim();
    if (cleaned) out.push(cleaned);
  };

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const inlineParts = trimmed.split(/\s*•\s+/).map((p) => p.trim()).filter(Boolean);
    if (inlineParts.length > 1) {
      for (const part of inlineParts) pushClean(part);
    } else if (/^[•\-*]\s+/.test(trimmed)) {
      pushClean(trimmed);
    } else if (trimmed.startsWith('•')) {
      pushClean(trimmed.slice(1));
    } else {
      pushClean(trimmed);
    }
  }
  return out;
}

export type ContentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] };

export function parseDetailBlocks(text: string): ContentBlock[] {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const blocks: ContentBlock[] = [];
  const paragraphs = normalized.split(/\n{2,}/);

  for (const para of paragraphs) {
    const lines = para
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    let currentList: string[] = [];

    const flushList = () => {
      if (currentList.length > 0) {
        blocks.push({ type: 'list', items: currentList });
        currentList = [];
      }
    };

    for (const line of lines) {
      const bulletCount = (line.match(/•/g) ?? []).length;
      if (bulletCount >= 2 || (line.includes(' • ') && !line.startsWith('•'))) {
        const segments = line.split(/\s*•\s+/).map((s) => s.trim()).filter(Boolean);
        if (!/^[•\-*]\s*/.test(line) && segments.length > 1) {
          flushList();
          blocks.push({ type: 'paragraph', text: segments[0]! });
          for (const seg of segments.slice(1)) {
            currentList.push(seg.replace(/^[•\-*]\s*/, '').trim());
          }
          continue;
        }
        for (const seg of segments) {
          currentList.push(seg.replace(/^[•\-*]\s*/, '').trim());
        }
        continue;
      }

      if (/^(?:•\s*|[-*]\s+)/.test(line)) {
        const item = line.replace(/^(?:•\s*|[-*]\s+)/, '').trim();
        if (item) currentList.push(item);
      } else {
        flushList();
        blocks.push({ type: 'paragraph', text: line });
      }
    }
    flushList();
  }

  return blocks;
}

const PLACEHOLDER_TITLE_RE =
  /^(?:link\s+facebook\s+kh[oô]ng\s+r[oõ]\s+n[oộ]i\s+dung|b[àa]i\s+vi[eế]t\s+facebook\b|b[àa]i\s+[đd][ăa]ng\s+x\b|b[àa]i\s+vi[eế]t\s+t[ừu]\s+\S+)/i;

export function isUnreadablePlaceholderContent(
  title: string,
  summaryRaw: string,
): { unreadable: boolean; reason: string } {
  const cleanTitle = String(title ?? '').replace(/\s+/g, ' ').trim();
  const cleanSummary = String(summaryRaw ?? '').replace(/\s+/g, ' ').trim();

  if (PLACEHOLDER_TITLE_RE.test(cleanTitle) && cleanSummary.length < 40) {
    return { unreadable: true, reason: 'Nguồn mạng xã hội hoặc trang đích không đọc được nội dung.' };
  }
  if (/facebook\s+kh[oô]ng\s+r[oõ]\s+n[oộ]i\s+dung/i.test(cleanTitle)) {
    return { unreadable: true, reason: 'Link Facebook không có nội dung trích dẫn.' };
  }
  if (/^https?:\/\/\S+$/i.test(cleanTitle) && cleanSummary.length < 40) {
    return { unreadable: true, reason: 'Chỉ có URL trần, thiếu nội dung để tóm tắt.' };
  }
  return { unreadable: false, reason: '' };
}

export interface TrustBadgeMeta {
  label: string;
  variant: 'official' | 'multi_source' | 'arxiv' | 'github_project' | 'rumor';
}

export function resolveTrustBadgeMeta(
  trustLevel: 'official' | 'multi_source' | 'rumor',
  sourceLinks?: Array<{ url?: string; source_id?: string; kind?: string }>,
): TrustBadgeMeta {
  if (trustLevel === 'official') {
    return { label: 'Chính thức', variant: 'official' };
  }
  if (trustLevel === 'multi_source') {
    return { label: 'Đa nguồn', variant: 'multi_source' };
  }

  const links = Array.isArray(sourceLinks) ? sourceLinks : [];
  const isArxiv = links.some((l) => {
    const url = String(l.url ?? '').toLowerCase();
    const sid = String(l.source_id ?? '').toLowerCase();
    return url.includes('arxiv.org') || sid.includes('arxiv');
  });
  if (isArxiv) {
    return { label: 'Nghiên cứu chưa bình duyệt', variant: 'arxiv' };
  }

  const isGitHub = links.some((l) => {
    const url = String(l.url ?? '').toLowerCase();
    const sid = String(l.source_id ?? '').toLowerCase();
    return url.includes('github.com') || sid.includes('github');
  });
  if (isGitHub) {
    return { label: 'Dự án cá nhân', variant: 'github_project' };
  }

  return { label: 'Tin đồn', variant: 'rumor' };
}

const UPGRADE_CMD_RE = /\b(upgrade|update|self-update|reinstall)\b|--upgrade|\bbrew\s+upgrade\b/i;
const INSTALL_CMD_RE =
  /\b(install|clone|add|init|setup)\b|\bnpm\s+i\b|\bnpx\s+|\bpip3?\s+install\b|\bcargo\s+install\b|\bgo\s+install\b|\bbrew\s+install\b/i;

function classifyInstallCommand(cmd: string): 'install' | 'upgrade' | 'other' {
  if (UPGRADE_CMD_RE.test(cmd) && !/\bclone\b/i.test(cmd)) return 'upgrade';
  if (INSTALL_CMD_RE.test(cmd)) return 'install';
  return 'other';
}

export function sortAndLabelInstallCommands<T extends { he_dieu_hanh: string; lenh: string }>(
  items: T[],
): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const rankOf = (cmd: string) => {
    const cls = classifyInstallCommand(cmd);
    if (cls === 'install') return 0;
    if (cls === 'other') return 1;
    return 2;
  };

  const sorted = items
    .map((item, idx) => ({ item, idx, rank: rankOf(item.lenh) }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((x) => ({ ...x.item }));

  const counts = new Map<string, number>();
  for (const item of sorted) {
    const key = String(item.he_dieu_hanh ?? '').trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const usedLabels = new Map<string, number>();
  return sorted.map((item) => {
    const baseLabel = String(item.he_dieu_hanh ?? '').trim() || 'Chung';
    const key = baseLabel.toLowerCase();
    if ((counts.get(key) ?? 0) <= 1) return item;

    const cls = classifyInstallCommand(item.lenh);
    const suffix =
      cls === 'install' ? 'Cài đặt' : cls === 'upgrade' ? 'Nâng cấp' : 'Khác';
    const candidate = `${baseLabel} · ${suffix}`;
    const cKey = candidate.toLowerCase();
    const seen = (usedLabels.get(cKey) ?? 0) + 1;
    usedLabels.set(cKey, seen);
    return {
      ...item,
      he_dieu_hanh: seen === 1 ? candidate : `${candidate} (${seen})`,
    };
  });
}
