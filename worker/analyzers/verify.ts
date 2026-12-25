import {
  EditorialV2Schema,
  type EditorialV2,
  type EditorialV2Install,
  type EditorialV2Risk,
  type EditorialV2RiskLevel,
  type RepoAnalysisStructured,
} from '../schemas.js';
import { sortAndLabelInstallCommands } from '../news/text-utils.js';

/**
 * verify.ts — deterministic, 0ms post-processing guard for `editorial_v2`.
 *
 * Responsibilities:
 *  - normalize raw LLM JSON before Zod parsing (diacritic/English risk levels, trims, hard caps)
 *  - enforce strict editorial caps at word boundaries
 *  - sort risks cao -> vua -> thap
 *  - verify every install command against the raw source snapshot
 *  - flag Vietnamese marketing hype words
 */

export interface VerifyEditorialSource {
  readmeText?: string | null;
  manifestText?: string | null;
  releaseBody?: string | null;
  description?: string | null;
}

export interface VerifyEditorialDiagnostics {
  warnings: string[];
  hypeWordsFound: string[];
  unverifiedCommands: string[];
  truncatedFields: string[];
}

export interface VerifyEditorialResult {
  structured: RepoAnalysisStructured;
  diagnostics: VerifyEditorialDiagnostics;
}

const HYPE_WORDS: readonly string[] = [
  'đột phá',
  'mạnh mẽ',
  'toàn diện',
  'cách mạng',
  'vượt trội',
  'siêu việt',
  'tuyệt đối',
  'hoàn hảo',
];

const RISK_ORDER: Record<EditorialV2RiskLevel, number> = { cao: 0, vua: 1, thap: 2 };

const RISK_LEVEL_ALIASES: Record<string, EditorialV2RiskLevel> = {
  cao: 'cao',
  high: 'cao',
  critical: 'cao',
  vua: 'vua',
  'vừa': 'vua',
  medium: 'vua',
  trung: 'vua',
  thap: 'thap',
  'thấp': 'thap',
  low: 'thap',
};

const TRAILING_JUNK = /[\s.,;:!?…]+$/u;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function foldDiacritics(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function stripPromptMarker(line: string): string {
  return line.replace(/^\s*(?:\$|>|#)\s+/, '').trim();
}

/**
 * Trims whitespace and truncates at a word boundary so the result never ends mid-word
 * (unless a single word is longer than `maxChars`). Total length is always <= maxChars.
 */
export function truncateWordBoundary(text: string, maxChars: number): string {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  if (trimmed.length <= maxChars) return trimmed;

  const ellipsis = maxChars < 4 ? '...' : '…';
  const budget = Math.max(maxChars - ellipsis.length, 0);
  const window = trimmed.slice(0, budget);

  // If the next character in `trimmed` is whitespace, `window` already ends on a complete word.
  const nextChar = trimmed.charAt(budget);
  let cut = window.length;
  if (nextChar && !/\s/.test(nextChar)) {
    const boundary = window.search(/\s\S*$/);
    if (boundary > 0) {
      cut = boundary;
    }
  }

  const head = window
    .slice(0, cut)
    .replace(TRAILING_JUNK, '')
    .trimEnd();

  const safeHead = head.length > budget ? head.slice(0, budget) : head;
  return `${safeHead}${ellipsis}`.slice(0, maxChars);
}

function normalizeRiskLevel(value: unknown): EditorialV2RiskLevel | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value.trim().toLowerCase();
  if (!key) return undefined;
  const direct = RISK_LEVEL_ALIASES[key];
  if (direct) return direct;
  return RISK_LEVEL_ALIASES[foldDiacritics(key)];
}

function trimDeep(value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((item) => trimDeep(item));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = trimDeep(item);
    return out;
  }
  return value;
}

/**
 * Normalizes raw LLM JSON `editorial_v2` before Zod parse so that slight length
 * overshoots or diacritic/English risk labels do not fail `.max()` / `.enum()` checks.
 */
export function normalizeRawEditorialV2Input(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;

  const input = trimDeep(raw) as Record<string, unknown>;

  if (typeof input.tieu_de === 'string') {
    input.tieu_de = truncateWordBoundary(input.tieu_de, 120);
  }
  if (typeof input.tom_tat === 'string') {
    input.tom_tat = truncateWordBoundary(input.tom_tat, 320);
  }

  if (Array.isArray(input.dung_de_lam_gi)) {
    input.dung_de_lam_gi = input.dung_de_lam_gi
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 6);
  }

  if (Array.isArray(input.rui_ro)) {
    input.rui_ro = input.rui_ro
      .filter((item) => isPlainObject(item))
      .map((item) => {
        const muc = normalizeRiskLevel(item.muc);
        return muc ? { ...item, muc } : item;
      });
  }

  if (Array.isArray(input.cai_dat)) {
    input.cai_dat = input.cai_dat
      .filter((item) => isPlainObject(item))
      .map((item) => {
        if (typeof item.lenh === 'string') return { ...item, lenh: item.lenh.trim() };
        return item;
      });
  }

  return input;
}

function commandMatchesCommand(command: string, normalizedSource: string): boolean {
  const lines = command
    .split(/\r?\n/)
    .map((line) => stripPromptMarker(line))
    .filter((line) => line.length > 0);

  if (lines.length === 0) return false;
  if (lines.length === 1) return normalizedSource.includes(normalizeForMatch(lines[0]));
  return lines.every((line) => normalizedSource.includes(normalizeForMatch(line)));
}

/**
 * Deterministic verification pass over `structured.editorial_v2`.
 * Never throws, never mutates the input, always returns parseable JSON.
 */
export function verifyEditorialV2AgainstSource(
  structured: RepoAnalysisStructured,
  source: VerifyEditorialSource,
): VerifyEditorialResult {
  const diagnostics: VerifyEditorialDiagnostics = {
    warnings: [],
    hypeWordsFound: [],
    unverifiedCommands: [],
    truncatedFields: [],
  };

  if (!structured.editorial_v2) {
    return { structured, diagnostics };
  }

  const editorial: EditorialV2 = structured.editorial_v2;
  const truncated = new Set<string>();

  const cap = (value: unknown, maxChars: number, field: string): string => {
    const text = typeof value === 'string' ? value.trim() : '';
    const capped = truncateWordBoundary(text, maxChars);
    if (capped !== text) truncated.add(field);
    return capped;
  };

  const verified: EditorialV2 = {
    ...editorial,
    tieu_de: cap(editorial.tieu_de, 70, 'tieu_de'),
    tom_tat: cap(editorial.tom_tat, 220, 'tom_tat'),
    dung_de_lam_gi: [],
    rui_ro: [],
    cai_dat: [],
  };

  const useCases = Array.isArray(editorial.dung_de_lam_gi) ? editorial.dung_de_lam_gi : [];
  verified.dung_de_lam_gi = useCases
    .slice(0, 4)
    .map((item) => cap(item, 100, 'dung_de_lam_gi'))
    .filter((item) => item.length > 0);

  const risks: EditorialV2Risk[] = (Array.isArray(editorial.rui_ro) ? editorial.rui_ro : [])
    .filter((risk) => isPlainObject(risk))
    .map((risk) => ({
      ...risk,
      ten: cap(risk.ten, 30, 'rui_ro.ten'),
      tom_tat: cap(risk.tom_tat, 100, 'rui_ro.tom_tat'),
    }));
  risks.sort((a, b) => (RISK_ORDER[a.muc] ?? 9) - (RISK_ORDER[b.muc] ?? 9));
  verified.rui_ro = risks;

  const normalizedSource = normalizeForMatch(
    [source.readmeText, source.manifestText, source.releaseBody]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join('\n'),
  );

  const installs: EditorialV2Install[] = (Array.isArray(editorial.cai_dat) ? editorial.cai_dat : [])
    .filter((install) => isPlainObject(install))
    .map((install) => {
      const lenh = typeof install.lenh === 'string' ? install.lenh.trim() : '';
      const verifiedInSource = lenh.length > 0 && commandMatchesCommand(lenh, normalizedSource);
      if (!verifiedInSource) {
        diagnostics.unverifiedCommands.push(lenh);
        diagnostics.warnings.push(
          lenh.length > 0
            ? `Unverified install command (not found in source): ${lenh}`
            : 'Unverified install command (empty command).',
        );
      }
      return { ...install, verified_in_source: verifiedInSource };
    });
  verified.cai_dat = sortAndLabelInstallCommands(installs);

  const hypeFields: Array<{ label: string; text: string }> = [
    { label: 'tieu_de', text: verified.tieu_de },
    { label: 'tom_tat', text: verified.tom_tat },
    { label: 'dung_de_lam_gi', text: verified.dung_de_lam_gi.join(' | ') },
    { label: 'ky_thuat', text: typeof editorial.ky_thuat === 'string' ? editorial.ky_thuat : '' },
  ];

  for (const { label, text } of hypeFields) {
    if (!text) continue;
    const folded = foldDiacritics(text);
    for (const word of HYPE_WORDS) {
      if (!folded.includes(foldDiacritics(word))) continue;
      if (!diagnostics.hypeWordsFound.includes(word)) diagnostics.hypeWordsFound.push(word);
      diagnostics.warnings.push(`Marketing hype word "${word}" detected in editorial_v2.${label}.`);
    }
  }

  diagnostics.truncatedFields = [...truncated];

  const parsed = EditorialV2Schema.safeParse(verified);
  const finalEditorial = parsed.success ? parsed.data : verified;
  if (!parsed.success) {
    diagnostics.warnings.push('editorial_v2 failed schema validation after verification; raw payload kept.');
  }

  return {
    structured: { ...structured, editorial_v2: finalEditorial },
    diagnostics,
  };
}
