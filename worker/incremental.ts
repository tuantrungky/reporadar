import type { AnalysisMode, ReleaseStatus } from './schemas.js';

export interface ExistingRepoState {
  id: string;
  full_name: string;
  latest_release_tag: string | null;
}

export interface IncrementalDecision {
  action: 'analyze' | 'skip_ai';
  mode: AnalysisMode | null;
  releaseStatus: ReleaseStatus;
  shouldCallAi: boolean;
  shouldRecordSnapshot: boolean;
  releaseTag: string | null;
  previousReleaseTag: string | null;
}

export interface IncrementalOptions {
  forceAnalyze?: boolean;
}

/**
 * Core "Golden Rule" incremental update engine:
 * - New repo (not in DB): full AI analysis + snapshot.
 * - Existing repo + new release tag: delta AI analysis + snapshot.
 * - Existing repo + same/no release tag: skip AI, record snapshot only.
 * - Manual force re-analyze: deep AI analysis + snapshot.
 */
export function decideIncrementalAction(
  existingRepo: ExistingRepoState | null | undefined,
  remoteReleaseTag: string | null | undefined,
  options: IncrementalOptions = {},
): IncrementalDecision {
  const normalizedRemote = remoteReleaseTag?.trim() || null;

  if (!existingRepo) {
    return {
      action: 'analyze',
      mode: 'full',
      releaseStatus: 'new',
      shouldCallAi: true,
      shouldRecordSnapshot: true,
      releaseTag: normalizedRemote,
      previousReleaseTag: null,
    };
  }

  const prevTag = existingRepo.latest_release_tag?.trim() || null;
  const hasNewRelease = Boolean(normalizedRemote && normalizedRemote !== prevTag);

  if (options.forceAnalyze) {
    return {
      action: 'analyze',
      mode: 'deep',
      releaseStatus: hasNewRelease ? 'new_release' : prevTag ? 'unchanged' : 'no_release',
      shouldCallAi: true,
      shouldRecordSnapshot: true,
      releaseTag: normalizedRemote ?? prevTag,
      previousReleaseTag: prevTag,
    };
  }

  if (hasNewRelease) {
    return {
      action: 'analyze',
      mode: 'delta',
      releaseStatus: 'new_release',
      shouldCallAi: true,
      shouldRecordSnapshot: true,
      releaseTag: normalizedRemote,
      previousReleaseTag: prevTag,
    };
  }

  const releaseStatus: ReleaseStatus =
    normalizedRemote || prevTag ? 'unchanged' : 'no_release';

  return {
    action: 'skip_ai',
    mode: null,
    releaseStatus,
    shouldCallAi: false,
    shouldRecordSnapshot: true,
    releaseTag: normalizedRemote ?? prevTag,
    previousReleaseTag: prevTag,
  };
}
