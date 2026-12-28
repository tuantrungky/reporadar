import type { NewsClusterStatus, NewsTrustLevel } from './types.js';

export interface PublishGateInput {
  safety_ok: boolean;
  is_ai_slop_media: boolean;
  importance_score: number;
  trust_level: NewsTrustLevel;
  has_manual_item: boolean;
  region?: 'intl' | 'vn';
  dang?: boolean;
  source_weight?: number;
}

const PUBLISH_IMPORTANCE_THRESHOLD = 60;
const VN_PUBLISH_IMPORTANCE_THRESHOLD = 50;
const SINGLE_SOURCE_PUBLISH_THRESHOLD = 65;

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
    if ((input.source_weight ?? 0) >= 1.0 && input.importance_score >= SINGLE_SOURCE_PUBLISH_THRESHOLD) {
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
