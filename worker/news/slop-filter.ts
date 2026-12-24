import type { NormalizedNewsItem } from './types.js';

export interface AiSlopEvaluation {
  isAiSlop: boolean;
  reasons: string[];
}

const SLOP_PATTERNS: readonly string[] = [
  '#aiart',
  '#sora',
  '#kling',
  '#runway',
  '#midjourney',
  '#aigenerated',
  '#shortfilm',
  '#musicvideo',
  'ai short film',
  'ai generated trailer',
  'ai music video',
  'ai art showcase',
  'ai generated video',
  'ai movie trailer',
];

const ENTERTAINMENT_SLOP_PATTERNS: readonly string[] = [
  '#aiart',
  '#shortfilm',
  '#musicvideo',
  'ai short film',
  'ai music video',
  'ai art showcase',
];

const TECH_EXPLAINER_PATTERNS: readonly string[] = [
  'architecture',
  'benchmark',
  'explained',
  'tutorial',
  'paper',
  'open source',
  'open-source',
  'sdk',
  'api',
  'weights',
  'quantization',
  'local llm',
  'mcp',
  'agent',
  'code walkthrough',
  'fine-tuning',
  'inference',
];

function collectMatches(haystack: string, patterns: readonly string[]): string[] {
  const matched: string[] = [];
  for (const pattern of patterns) {
    if (haystack.includes(pattern) && !matched.includes(pattern)) {
      matched.push(pattern);
    }
  }
  return matched;
}

export function evaluateAiSlopMedia(item: NormalizedNewsItem): AiSlopEvaluation {
  const title = typeof item.title === 'string' ? item.title : '';
  const summary = typeof item.summary_raw === 'string' ? item.summary_raw : '';
  const haystack = `${title} ${summary}`.toLowerCase();

  const slopMatches = collectMatches(haystack, SLOP_PATTERNS);
  if (slopMatches.length === 0) {
    return { isAiSlop: false, reasons: [] };
  }

  const techMatches = collectMatches(haystack, TECH_EXPLAINER_PATTERNS);
  if (techMatches.length === 0) {
    return { isAiSlop: true, reasons: slopMatches };
  }

  // Technical explainer context suppresses lone non-entertainment slop mentions
  // (e.g. "Sora Architecture Explained", "Runway API Tutorial").
  const isEntertainmentSlop = slopMatches.some((match) =>
    ENTERTAINMENT_SLOP_PATTERNS.includes(match),
  );
  if (slopMatches.length === 1 && !isEntertainmentSlop) {
    return { isAiSlop: false, reasons: [] };
  }

  return { isAiSlop: true, reasons: slopMatches };
}
