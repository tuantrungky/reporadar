export interface TruncateReadmeOptions {
  maxChars?: number;
  introChars?: number;
}

export interface TruncateReadmeResult {
  text: string;
  truncated: boolean;
  keptSections: string[];
}

interface ReadmeSection {
  title: string;
  body: string;
}

interface PriorityRule {
  key: string;
  pattern: RegExp;
}

const DEFAULT_MAX_CHARS = 10000;
const DEFAULT_INTRO_CHARS = 2400;
const TRUNCATION_MARKER = '\n...[truncated]...';
const MIN_PARTIAL_SECTION_CHARS = 200;
const SECTION_HEADING_PATTERN = /^#{1,3}\s+(.+)$/;

const PRIORITY_RULES: readonly PriorityRule[] = [
  { key: 'install', pattern: /install|setup|quick\s*-?\s*start|getting\s+started/i },
  { key: 'architecture', pattern: /architecture|design|how\s+it\s+works/i },
  { key: 'usage', pattern: /usage|cli|examples?/i },
  { key: 'license', pattern: /licen[sc]e/i },
  { key: 'security', pattern: /security|trust|privacy|permissions/i },
  { key: 'changelog', pattern: /changelog|release|what'?s\s+new/i },
];

export function truncateReadme(
  readme: string,
  options: TruncateReadmeOptions = {},
): TruncateReadmeResult {
  const maxChars = normalizeLimit(options.maxChars, DEFAULT_MAX_CHARS);
  const introChars = normalizeLimit(options.introChars, DEFAULT_INTRO_CHARS);

  const normalized = readme.replace(/\r\n?/g, '\n');

  if (normalized.length <= maxChars) {
    return { text: normalized, truncated: false, keptSections: ['full'] };
  }

  const { intro, sections } = splitSections(normalized);
  const introText = cutAtNewlineBoundary(intro, Math.min(introChars, maxChars));

  let text = introText;
  const keptSections: string[] = [];
  if (introText.trim().length > 0) {
    keptSections.push('intro');
  }

  let budgetHit = false;
  const usedTitles = new Set<string>();

  for (const rule of PRIORITY_RULES) {
    for (const section of sections) {
      if (usedTitles.has(section.title) || !rule.pattern.test(section.title)) {
        continue;
      }
      usedTitles.add(section.title);

      const separator = text.length > 0 ? '\n\n' : '';
      const projected = text.length + separator.length + section.body.length;

      if (projected <= maxChars) {
        text += separator + section.body;
        keptSections.push(section.title);
        continue;
      }

      budgetHit = true;
      const remaining = maxChars - text.length - separator.length - TRUNCATION_MARKER.length;
      if (remaining >= MIN_PARTIAL_SECTION_CHARS) {
        const partial = cutAtNewlineBoundary(section.body, remaining);
        if (partial.trim().length > 0) {
          text += separator + partial + TRUNCATION_MARKER;
          keptSections.push(section.title);
        }
      }
      break;
    }
    if (budgetHit) break;
  }

  if (text.length > maxChars) {
    text = cutAtNewlineBoundary(text, maxChars - TRUNCATION_MARKER.length);
  }

  if (!text.endsWith(TRUNCATION_MARKER)) {
    const room = maxChars - text.length - TRUNCATION_MARKER.length;
    if (room >= 0) {
      text += TRUNCATION_MARKER;
    } else {
      text = cutAtNewlineBoundary(text, maxChars - TRUNCATION_MARKER.length) + TRUNCATION_MARKER;
    }
  }

  return { text, truncated: true, keptSections };
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.floor(value);
}

function splitSections(input: string): { intro: string; sections: ReadmeSection[] } {
  const lines = input.split('\n');
  const introLines: string[] = [];
  const sections: ReadmeSection[] = [];

  let currentTitle: string | null = null;
  let currentLines: string[] = [];
  let sawTopH1 = false;

  for (const line of lines) {
    const match = line.match(SECTION_HEADING_PATTERN);
    const isH1 = /^#\s+/.test(line);

    if (match) {
      // Keep the opening `# Repo Title` + intro paragraph inside `intro` until the first H2/H3 or next H1.
      if (currentTitle === null && isH1 && !sawTopH1 && introLines.every((l) => l.trim() === '')) {
        sawTopH1 = true;
        introLines.push(line);
        continue;
      }
      if (currentTitle !== null) {
        sections.push({ title: currentTitle, body: currentLines.join('\n').trimEnd() });
      }
      currentTitle = match[1].trim();
      currentLines = [line];
    } else if (currentTitle === null) {
      introLines.push(line);
    } else {
      currentLines.push(line);
    }
  }

  if (currentTitle !== null) {
    sections.push({ title: currentTitle, body: currentLines.join('\n').trimEnd() });
  }

  return {
    intro: introLines.join('\n').trimEnd(),
    sections,
  };
}

function cutAtNewlineBoundary(input: string, maxLen: number): string {
  if (maxLen <= 0) return '';
  if (input.length <= maxLen) return input;
  const slice = input.slice(0, maxLen);
  const lastNewline = slice.lastIndexOf('\n');
  if (lastNewline > Math.floor(maxLen * 0.4)) {
    return slice.slice(0, lastNewline).trimEnd();
  }
  return slice.trimEnd();
}
