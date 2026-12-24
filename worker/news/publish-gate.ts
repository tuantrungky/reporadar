import type { NewsClusterStatus, NewsTrustLevel } from './types.js';

export interface PublishGateInput {
  safety_ok: boolean;
  is_ai_slop_media: boolean;
  importance_score: number;
  trust_level: NewsTrustLevel;
  has_manual_item: boolean;
}

const PUBLISH_IMPORTANCE_THRESHOLD = 60;

export function decideClusterStatus(input: PublishGateInput): NewsClusterStatus {
  if (!input.safety_ok || input.is_ai_slop_media) {
    return 'hidden';
  }

  if (input.has_manual_item) {
    return 'published';
  }

  if (input.trust_level === 'rumor') {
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
