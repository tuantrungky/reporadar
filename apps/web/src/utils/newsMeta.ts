import type { NewsClusterItem } from '../types';

export interface TrustBadgeMeta {
  label: string;
  cls: string;
}

export function resolveTrustBadgeMeta(
  cluster: Pick<NewsClusterItem, 'trust_level' | 'source_links'>,
): TrustBadgeMeta {
  if (cluster.trust_level === 'official') {
    return {
      label: 'Chính thức',
      cls: 'border-[var(--sem-positive-border)] bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]',
    };
  }
  if (cluster.trust_level === 'multi_source') {
    return {
      label: 'Nhiều nguồn',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }

  const urls = cluster.source_links.map((link) => (link.url ?? '').toLowerCase());
  if (urls.some((url) => url.includes('arxiv.org'))) {
    return {
      label: 'Nghiên cứu chưa bình duyệt',
      cls: 'border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]',
    };
  }
  if (urls.some((url) => url.includes('github.com'))) {
    return {
      label: 'Dự án cá nhân',
      cls: 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-secondary)]',
    };
  }

  return {
    label: 'Tin đồn',
    cls: 'border-[var(--sem-warning-border)] bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]',
  };
}

export function detectCommentsPlatform(
  sourceLinks: NewsClusterItem['source_links'],
): 'reddit' | 'youtube' | null {
  for (const link of sourceLinks) {
    const kind = (link.kind ?? '').toLowerCase();
    const url = (link.url ?? '').toLowerCase();
    if (kind === 'reddit' || /reddit\.com|redd\.it/.test(url)) {
      return 'reddit';
    }
    if (kind === 'youtube' || /youtube\.com|youtu\.be/.test(url)) {
      return 'youtube';
    }
  }
  return null;
}

export function estimateReadingMinutes(
  cluster: Pick<NewsClusterItem, 'summary_vi' | 'detail_vi' | 'takeaway_vi'>,
): number {
  const combined = `${cluster.summary_vi ?? ''} ${cluster.detail_vi ?? ''} ${cluster.takeaway_vi ?? ''}`.trim();
  if (!combined) return 1;
  const wordCount = combined.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(wordCount / 220));
}

export type DetailContentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] };

export function parseDetailBlocks(text: string): DetailContentBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: DetailContentBlock[] = [];
  let paraLines: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
      paraLines = [];
    }
  };

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: 'list', items: listItems });
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:•\s*|[-*]\s+)(.+)$/);
    if (bulletMatch && bulletMatch[1]) {
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
      continue;
    }

    flushList();
    paraLines.push(trimmed);
  }

  flushParagraph();
  flushList();
  return blocks;
}
