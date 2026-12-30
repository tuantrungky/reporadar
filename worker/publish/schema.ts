import { z } from 'zod';
import {
  EcosystemRelationSchema,
  EditorialV2Schema,
  RawMetadataSnapshotSchema,
  ReleaseDeltaSchema,
  RisksAndTrustSchema,
  SetupAndStructureSchema,
  UsefulnessSummarySchema,
  WorkflowFitSchema,
} from '../schemas.js';

export const PublicNoveltySchema = z.enum([
  'new',
  'new_release',
  'trending_streak',
  'carried_over',
]);
export type PublicNovelty = z.infer<typeof PublicNoveltySchema>;

export const PublicArticleSchema = z.object({
  markdown_vi: z.string(),
  usefulness_summary: UsefulnessSummarySchema.optional(),
  ecosystem_relation: EcosystemRelationSchema.optional(),
  setup_and_structure: SetupAndStructureSchema.optional(),
  release_delta: ReleaseDeltaSchema.optional(),
  risks_and_trust: RisksAndTrustSchema.optional(),
  workflow_fit: WorkflowFitSchema.optional(),
  raw_metadata_snapshot: RawMetadataSnapshotSchema.optional(),
  editorial_v2: EditorialV2Schema.optional(),
});
export type PublicArticle = z.infer<typeof PublicArticleSchema>;

export const PublicDigestRepoCardSchema = z.object({
  full_name: z.string().min(3),
  owner: z.string().min(1),
  name: z.string().min(1),
  github_url: z.string().url(),
  description: z.string(),
  artifact_type: z.string(),
  layer: z.string(),
  category: z.string(),
  rank: z.number().int().nonnegative(),
  stars: z.number().int().nonnegative(),
  stars_1d: z.number().int(),
  stars_7d: z.number().int(),
  forks: z.number().int().nonnegative(),
  release_status: z.string().nullable(),
  latest_release_tag: z.string().nullable(),
  user_status: z.string().nullable(),
  has_analysis: z.boolean(),
  fit_score: z.number().int().min(0).max(100).nullable(),
  tldr: z.string().nullable(),
  compatibility_tags: z.array(z.string()),
  risk_flags: z.array(z.string()),
  engine: z.string().nullable(),
  analyzed_date: z.string().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable().optional(),
  preview_image_url: z.string(),
  is_hero_image: z.boolean(),
  owner_avatar_url: z.string(),
  novelty: PublicNoveltySchema,
  streak_days: z.number().int().min(1),
  article: PublicArticleSchema.optional(),
});
export type PublicDigestRepoCard = z.infer<typeof PublicDigestRepoCardSchema>;

export const PublicUiPolicySchema = z.object({
  widget_utility: z.boolean(),
  widget_ticker: z.boolean(),
  footer_donate: z.boolean(),
  footer_shoutout: z.boolean(),
  shoutout_telegram_enabled: z.boolean().optional(),
  shoutout_telegram_max_per_hour: z.number().int().min(1).max(30).optional(),
  updated_at: z.string().optional(),
});
export type PublicUiPolicy = z.infer<typeof PublicUiPolicySchema>;

export const PublicDigestSnapshotSchema = z.object({
  schema_version: z.literal(1),
  edition_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  published_at: z.string(),
  schedule_times: z.array(z.string()),
  source_summary: z.string(),
  stats: z.object({
    watchlist_count: z.number().int().nonnegative(),
    top10_analyzed_count: z.number().int().nonnegative(),
    fit_high_count: z.number().int().nonnegative(),
    new_count: z.number().int().nonnegative(),
    carried_over_count: z.number().int().nonnegative(),
  }),
  facets: z.object({
    artifact_types: z.array(z.string()),
    layers: z.array(z.string()),
  }),
  watchlist_items: z.array(PublicDigestRepoCardSchema),
  top10_goodailist: z.array(PublicDigestRepoCardSchema),
  featured_analyzed: z.array(PublicDigestRepoCardSchema),
  ui_flags: PublicUiPolicySchema.optional(),
});
export type PublicDigestSnapshot = z.infer<typeof PublicDigestSnapshotSchema>;

export const PublicDigestEditionSummarySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  published_at: z.string(),
  archive_url: z.string().url().optional(),
  top10_analyzed_count: z.number().int().nonnegative(),
  fit_high_count: z.number().int().nonnegative(),
  new_count: z.number().int().nonnegative(),
  headline: z.string(),
});
export type PublicDigestEditionSummary = z.infer<typeof PublicDigestEditionSummarySchema>;

export const PublicDigestEditionIndexSchema = z.object({
  updated_at: z.string(),
  editions: z.array(PublicDigestEditionSummarySchema),
});
export type PublicDigestEditionIndex = z.infer<typeof PublicDigestEditionIndexSchema>;
