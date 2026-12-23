export interface BestImagesResult {
  heroImageUrl: string | null;
  isHero: boolean;
  avatarUrl: string;
}

interface RawImageCandidate {
  index: number;
  alt: string;
  url: string;
}

interface ScoredCandidate {
  resolvedUrl: string;
  score: number;
  index: number;
}

const MARKDOWN_IMAGE_RE =
  /!\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
const HTML_IMG_RE = /<img\b[^>]*>/gi;
const HTML_SRC_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const HTML_ALT_RE = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

const BLOCKED_PREFIXES = ['http://', 'javascript:', 'data:', 'vbscript:', '//'];

const BADGE_TOKENS = [
  'shields.io',
  'badgen.net',
  'codecov',
  'coveralls',
  'travis-ci',
  'circleci',
  'david-dm',
  '/actions/',
  '/workflows/',
  'star-history',
  'trendshift',
  'komarev.com',
  'contrib.rocks',
  'avatars.githubusercontent.com',
  'badge',
];

const SVG_BADGE_TOKENS = ['badge', 'shield', 'status', 'build', 'license', 'coverage', 'version'];
const RASTER_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
const HERO_TOKENS = [
  'banner',
  'hero',
  'screenshot',
  'demo',
  'preview',
  'overview',
  'diagram',
  'architecture',
  'ui',
  'cover',
  'showcase',
  'workflow',
];
const SMALL_TOKENS = ['icon', 'logo', 'favicon', 'avatar', 'sponsor'];

export function getOwnerAvatarUrl(fullName: string): string {
  const owner = fullName.split('/')[0]?.trim() ?? '';
  const login = owner.length > 0 ? owner : 'github';
  return `https://github.com/${encodeURIComponent(login)}.png?size=240`;
}

function isBadgeOrTracker(url: string, alt: string): boolean {
  const urlLower = url.toLowerCase();
  const altLower = alt.toLowerCase();

  for (const token of BADGE_TOKENS) {
    if (urlLower.includes(token) || altLower.includes(token)) {
      return true;
    }
  }

  if (urlLower.includes('.svg')) {
    const cleanPath = urlLower.split('?')[0]!.split('#')[0]!;
    for (const kw of SVG_BADGE_TOKENS) {
      if (altLower.includes(kw) || cleanPath.includes(kw)) {
        return true;
      }
    }
  }
  return false;
}

function normalizeCandidateUrl(
  rawUrl: string,
  fullName: string,
  defaultBranch: string,
): string | null {
  const trimmed = rawUrl.trim().replace(/^<|>$/g, '').replace(/&amp;/gi, '&');
  if (!trimmed || trimmed.startsWith('#')) return null;

  const lower = trimmed.toLowerCase();
  if (BLOCKED_PREFIXES.some((p) => lower.startsWith(p))) {
    return null;
  }

  if (lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  }

  const cleanPath = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!cleanPath) return null;
  const branch = defaultBranch.trim() || 'main';
  return `https://raw.githubusercontent.com/${fullName}/${encodeURIComponent(branch)}/${cleanPath}`;
}

function scoreCandidate(resolvedUrl: string, alt: string): number {
  const lowerUrl = resolvedUrl.toLowerCase();
  const cleanUrlPath = lowerUrl.split('?')[0]!.split('#')[0]!;
  const lowerAlt = alt.toLowerCase();
  const combined = `${cleanUrlPath} ${lowerAlt}`;

  let score = 0;

  if (RASTER_EXTENSIONS.some((ext) => cleanUrlPath.endsWith(ext))) {
    score += 50;
  } else if (cleanUrlPath.endsWith('.svg')) {
    score += 5;
  } else if (lowerUrl.includes('github.com/user-attachments/assets/')) {
    // GitHub issue/README uploaded screenshots often have UUID paths without extension
    score += 55;
  } else {
    // Other https image hosts without extension
    score += 20;
  }

  if (HERO_TOKENS.some((t) => combined.includes(t))) {
    score += 40;
  }

  if (SMALL_TOKENS.some((t) => combined.includes(t))) {
    score -= 30;
  }

  return score;
}

export function extractBestImages(
  readmeMarkdown: string,
  fullName: string,
  defaultBranch = 'main',
): BestImagesResult {
  const avatarUrl = getOwnerAvatarUrl(fullName);
  if (!readmeMarkdown) {
    return { heroImageUrl: null, isHero: false, avatarUrl };
  }

  const rawCandidates: RawImageCandidate[] = [];

  MARKDOWN_IMAGE_RE.lastIndex = 0;
  let mdMatch: RegExpExecArray | null;
  while ((mdMatch = MARKDOWN_IMAGE_RE.exec(readmeMarkdown)) !== null) {
    const alt = mdMatch[1] ?? '';
    const url = mdMatch[2] || mdMatch[3] || '';
    if (url) {
      rawCandidates.push({ index: mdMatch.index, alt, url });
    }
  }

  HTML_IMG_RE.lastIndex = 0;
  let htmlMatch: RegExpExecArray | null;
  while ((htmlMatch = HTML_IMG_RE.exec(readmeMarkdown)) !== null) {
    const tag = htmlMatch[0];
    const srcM = tag.match(HTML_SRC_RE);
    const altM = tag.match(HTML_ALT_RE);
    const url = srcM?.[1] ?? srcM?.[2] ?? srcM?.[3] ?? '';
    const alt = altM?.[1] ?? altM?.[2] ?? altM?.[3] ?? '';
    if (url) {
      rawCandidates.push({ index: htmlMatch.index, alt, url });
    }
  }

  rawCandidates.sort((a, b) => a.index - b.index);

  const scored: ScoredCandidate[] = [];
  for (const cand of rawCandidates) {
    const resolvedUrl = normalizeCandidateUrl(cand.url, fullName, defaultBranch);
    if (!resolvedUrl) continue;
    if (isBadgeOrTracker(resolvedUrl, cand.alt)) continue;
    scored.push({
      resolvedUrl,
      score: scoreCandidate(resolvedUrl, cand.alt),
      index: cand.index,
    });
  }

  if (scored.length === 0) {
    return { heroImageUrl: null, isHero: false, avatarUrl };
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const best = scored[0]!;
  return {
    heroImageUrl: best.resolvedUrl,
    isHero: best.score > 30,
    avatarUrl,
  };
}

export function extractPreviewImageUrl(
  readmeMarkdown: string,
  fullName: string,
  defaultBranch = 'main',
): string {
  const best = extractBestImages(readmeMarkdown, fullName, defaultBranch);
  return best.heroImageUrl ?? best.avatarUrl;
}
