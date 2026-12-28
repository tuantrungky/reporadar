import type { NewsClusterStatus, NewsSourceKind, NewsTrustLevel } from './types.js';

export interface PublishGateInput {
  safety_ok: boolean;
  is_ai_slop_media: boolean;
  importance_score: number;
  trust_level: NewsTrustLevel;
  has_manual_item: boolean;
  region?: 'intl' | 'vn';
  dang?: boolean;
  source_weight?: number;
  source_kind?: NewsSourceKind;
}

const PUBLISH_IMPORTANCE_THRESHOLD = 60;
const VN_PUBLISH_IMPORTANCE_THRESHOLD = 50;
const TRUSTED_MEDIA_PUBLISH_THRESHOLD = 62;
const SINGLE_SOURCE_PUBLISH_THRESHOLD = 65;
const REDDIT_SINGLE_SOURCE_THRESHOLD = 70;

export function decideClusterStatus(input: PublishGateInput): NewsClusterStatus {
  if (!input.safety_ok || input.is_ai_slop_media || input.dang === false) {
    return 'hidden';
  }

  if (input.has_manual_item) {
    return 'published';
  }

  if (input.region === 'vn' && input.importance_score >= VN_PUBLISH_IMPORTANCE_THRESHOLD) {
    return 'published';
  }

  if (input.trust_level === 'rumor') {
    const weight = input.source_weight ?? 0;
    if (input.source_kind === 'reddit') {
      return weight >= 1.0 && input.importance_score >= REDDIT_SINGLE_SOURCE_THRESHOLD
        ? 'published'
        : 'pending';
    }
    if (weight >= 1.2) {
      return input.importance_score >= TRUSTED_MEDIA_PUBLISH_THRESHOLD ? 'published' : 'pending';
    }
    if (weight >= 1.0 && input.importance_score >= SINGLE_SOURCE_PUBLISH_THRESHOLD) {
      return 'published';
    }
    return 'pending';
  }

  if (
    input.importance_score >= PUBLISH_IMPORTANCE_THRESHOLD &&
    (input.trust_level === 'official' || input.trust_level === 'multi_source')
  ) {
    return 'published';
  }

  return 'pending';
}
