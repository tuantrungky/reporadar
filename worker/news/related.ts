/**
 * Lightweight zero-LLM related articles matcher for RepoRadar news clusters.
 * Scores candidates using tag overlap, category match, headline token similarity,
 * region affinity, and recency.
 */

import { computeTitleSimilarity } from './clustering.js';
import { cleanSingleTag } from './profiles.js';

export interface RelatedNewsCandidate {
  id: string;
  headline_vi: string;
  category: string;
  region: 'intl' | 'vn';
  status?: string;
  updated_at: string;
  tags: string[];
}

export interface RelatedNewsSummary {
  id: string;
  headline_vi: string;
  category: string;
  region: 'intl' | 'vn';
  updated_at: string;
  tags: string[];
  score: number;
}

const SEVEN_DAYS_MS = 7 * 86_400_000;

function normalizeTagSet(tags: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of tags) {
    const clean = cleanSingleTag(t);
    if (clean) out.add(clean);
  }
  return out;
}

export function findRelatedNewsClusters(
  target: RelatedNewsCandidate,
  candidates: readonly RelatedNewsCandidate[],
  limit = 5,
): RelatedNewsSummary[] {
  const targetTags = normalizeTagSet(target.tags ?? []);
  const targetCat = String(target.category ?? '').trim().toLowerCase();
  const targetTitle = String(target.headline_vi ?? '').trim();
  const nowMs = Date.now();

  const scored: RelatedNewsSummary[] = [];

  for (const cand of candidates) {
    if (!cand || cand.id === target.id) continue;
    if (cand.status === 'hidden') continue;

    const candTags = normalizeTagSet(cand.tags ?? []);
    let sharedTags = 0;
    for (const t of candTags) {
      if (targetTags.has(t)) sharedTags += 1;
    }

    const tagDenom = Math.max(1, Math.min(targetTags.size, candTags.size));
    const tagScore =
      targetTags.size > 0 && candTags.size > 0 ? (sharedTags / tagDenom) * 45 : 0;

    const candCat = String(cand.category ?? '').trim().toLowerCase();
    const catMatch = targetCat && candCat && targetCat === candCat;
    const catScore = catMatch ? 15 : 0;

    const titleSim = computeTitleSimilarity(targetTitle, String(cand.headline_vi ?? ''));
    const titleScore = titleSim * 35;

    const regionScore = target.region === cand.region ? 5 : 0;
    const updatedMs = Date.parse(cand.updated_at);
    const recencyScore =
      Number.isFinite(updatedMs) && nowMs - updatedMs <= SEVEN_DAYS_MS ? 5 : 0;

    const total = Math.round(tagScore + catScore + titleScore + regionScore + recencyScore);
    const hasSignal = sharedTags > 0 || catMatch || titleSim >= 0.2;
    if (!hasSignal) continue;

    scored.push({
      id: cand.id,
      headline_vi: cand.headline_vi,
      category: cand.category,
      region: cand.region,
      updated_at: cand.updated_at,
      tags: cand.tags ?? [],
      score: total,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.updated_at.localeCompare(a.updated_at);
  });

  const strong = scored.filter((item) => item.score >= 18);
  if (strong.length >= 3) {
    return strong.slice(0, limit);
  }
  const fallback = scored.filter((item) => item.score >= 12);
  return fallback.slice(0, limit);
}
