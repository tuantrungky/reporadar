export type SanitizeFlag =
  | 'DUPLICATE_PREFIX'
  | 'TRAILING_PUNCTUATION'
  | 'SUMMARY_REPEATS_TITLE'
  | 'RAW_ENGLISH_TITLE'
  | 'TITLE_TOO_SHORT'
  | 'SUMMARY_EMPTY';

export interface SanitizedContent {
  title: string;
  summary: string;
  flags: SanitizeFlag[];
  metrics: {
    overlapRatio: number;
    englishStopwordCount: number;
  };
}

const VIET_DIACRITICS =
  /[ăâđêôơưáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i;

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'with', 'is',
  'are', 'that', 'this', 'from', 'by', 'your', 'you', 'it', 'its', 'as', 'at',
  'can', 'will', 'how', 'why', 'what', 'when', 'into', 'using', 'turn', 'open',
  'source', 'alternative', 'autonomous', 'testing', 'skills', 'request',
]);

const normalizeSpace = (s: string) => (s ?? '').replace(/\s+/g, ' ').trim();

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function stripDuplicatePrefix(raw: string): { value: string; changed: boolean } {
  let value = normalizeSpace(raw);
  let changed = false;

  for (let i = 0; i < 4; i++) {
    const match = /^([^:]{2,64}):\s*(.+)$/u.exec(value);
    if (!match) break;
    const head = normalizeSpace(match[1]);
    const rest = normalizeSpace(match[2]);
    const dupRe = new RegExp(`^${escapeRegExp(head)}(?:\\s*:\\s*|\\s+)`, 'i');
    if (!dupRe.test(rest)) break;
    value = `${head}: ${rest.replace(dupRe, '')}`;
    changed = true;
  }
  return { value, changed };
}

function stripTrailingPunct(raw: string): { value: string; changed: boolean } {
  const original = normalizeSpace(raw);
  const cleaned = original
    .replace(/(?:\s*(?:[.…]{2,}|[:|–—-]+))+$/u, '')
    .trim();
  return { value: cleaned, changed: cleaned !== original };
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2),
  );
}

function computeOverlap(title: string, summary: string): number {
  const a = tokenize(title);
  const b = tokenize(summary);
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const token of a) if (b.has(token)) common++;
  return common / Math.min(a.size, b.size);
}

function countEnStopwords(text: string): number {
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.filter((w) => EN_STOPWORDS.has(w)).length;
}

export function sanitizeCardContent(rawTitle: string, rawSummary: string): SanitizedContent {
  const flags: SanitizeFlag[] = [];

  const dup = stripDuplicatePrefix(rawTitle);
  if (dup.changed) flags.push('DUPLICATE_PREFIX');

  const trailTitle = stripTrailingPunct(dup.value);
  if (trailTitle.changed) flags.push('TRAILING_PUNCTUATION');

  const trailSummary = stripTrailingPunct(rawSummary);
  if (trailSummary.changed && !flags.includes('TRAILING_PUNCTUATION')) {
    flags.push('TRAILING_PUNCTUATION');
  }

  const title = trailTitle.value;
  let summary = trailSummary.value;

  if (title.length < 8) flags.push('TITLE_TOO_SHORT');
  if (!summary) flags.push('SUMMARY_EMPTY');

  const englishStopwordCount = countEnStopwords(title);
  const hasViDiacritics = VIET_DIACRITICS.test(title);
  if (!hasViDiacritics && englishStopwordCount >= 2) {
    flags.push('RAW_ENGLISH_TITLE');
  }

  const overlapRatio = computeOverlap(title, summary);
  if (summary && overlapRatio > 0.6) {
    flags.push('SUMMARY_REPEATS_TITLE');
    summary = '';
  }

  return {
    title,
    summary,
    flags,
    metrics: { overlapRatio, englishStopwordCount },
  };
}
