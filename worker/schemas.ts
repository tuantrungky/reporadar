import { z } from 'zod';

/**
 * GoodAIList Daily Radar — shared Zod schemas + inferred types.
 */

export const ArtifactTypeSchema = z.enum([
  'Product candidate',
  'Model',
  'Dataset',
  'Benchmark',
  'Skill',
  'MCP server',
  'Learning Material',
  'Landscape Collection',
]);
export type ArtifactType = z.infer<typeof ArtifactTypeSchema>;

export const UserStatusSchema = z.enum(['unread', 'read', 'watchlist', 'ignored']);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const ReleaseStatusSchema = z.enum(['new', 'new_release', 'unchanged', 'no_release']);
export type ReleaseStatus = z.infer<typeof ReleaseStatusSchema>;

export const AnalysisModeSchema = z.enum(['full', 'delta', 'deep']);
export type AnalysisMode = z.infer<typeof AnalysisModeSchema>;

export const AnalysisEngineSchema = z.enum([
  'strata',
  'opencode',
  'agy',
  'hermes',
  'mock',
  'mock-fallback',
]);
export type AnalysisEngine = z.infer<typeof AnalysisEngineSchema>;

export const RiskFlagSchema = z.enum([
  'Curl script',
  'Admin/Patch',
  'Auto-update',
  'Paid/API',
  'Non-MIT',
  'Unverified benchmark',
  'Early/Unstable',
]);
export type RiskFlag = z.infer<typeof RiskFlagSchema>;

export const CompatibilityTagSchema = z.enum([
  'AGY',
  'Hermes',
  'OpenCode',
  'Win',
  'Linux',
  'Local/Strata',
  'Skill',
  'MCP',
]);
export type CompatibilityTag = z.infer<typeof CompatibilityTagSchema>;

export const RepoFullNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'owner/repo must match owner/name');
export type RepoFullName = z.infer<typeof RepoFullNameSchema>;

export const GoodAIListRowSchema = z.object({
  rank: z.number().int().positive(),
  owner: z.string().min(1),
  name: z.string().min(1),
  full_name: RepoFullNameSchema,
  github_url: z.string().url(),
  stars: z.number().int().nonnegative(),
  stars_1d: z.number().int(),
  stars_1d_pct: z.number(),
  stars_7d: z.number().int(),
  stars_7d_pct: z.number(),
  forks: z.number().int().nonnegative(),
  description: z.string(),
  artifact_type: ArtifactTypeSchema,
  layer: z.string().default('General'),
  category: z.string().default('AI Tools'),
  country: z.string().default(''),
  created_date: z.string().default(''),
  updated_date: z.string().default(''),
  is_new_badge: z.boolean().default(false),
});
export type GoodAIListRow = z.infer<typeof GoodAIListRowSchema>;

export const QuickInfoSchema = z.object({
  author_or_org: z.string(),
  stars: z.number(),
  stars_1d: z.number(),
  stars_7d: z.number(),
  forks: z.number(),
  license: z.string(),
  latest_release: z.string().nullable(),
  activity_level: z.string(),
  platforms: z.array(z.string()),
});
export type QuickInfo = z.infer<typeof QuickInfoSchema>;

export const KeyModuleSchema = z.object({
  path: z.string(),
  role: z.string(),
});
export type KeyModule = z.infer<typeof KeyModuleSchema>;

export const ArchitectureAndFeaturesSchema = z.object({
  overview: z.string(),
  key_modules: z.array(KeyModuleSchema),
  core_mechanisms: z.array(z.string()),
});
export type ArchitectureAndFeatures = z.infer<typeof ArchitectureAndFeaturesSchema>;

export const SetupAndStructureSchema = z.object({
  directory_tree: z.string(),
  windows_antigravity_cmd: z.string().nullable(),
  linux_cli_cmd: z.string().nullable(),
  antigravity_prompt: z.string(),
});
export type SetupAndStructure = z.infer<typeof SetupAndStructureSchema>;

export const ReleaseDeltaSchema = z.object({
  version: z.string().nullable(),
  summary: z.string(),
  highlights: z.array(z.string()),
});
export type ReleaseDelta = z.infer<typeof ReleaseDeltaSchema>;

export const RisksAndTrustSchema = z.object({
  flags: z.array(RiskFlagSchema),
  details: z.array(z.string()),
});
export type RisksAndTrust = z.infer<typeof RisksAndTrustSchema>;

export const WorkflowFitTargetSchema = z.object({
  target: z.string(),
  fit: z.enum(['high', 'medium', 'low', 'none']),
  note: z.string(),
});
export type WorkflowFitTarget = z.infer<typeof WorkflowFitTargetSchema>;

export const WorkflowFitSchema = z.object({
  score: z.number().int().min(0).max(100),
  recommendation: z.enum(['install', 'watch', 'skip']),
  targets: z.array(WorkflowFitTargetSchema),
  rationale: z.string(),
});
export type WorkflowFit = z.infer<typeof WorkflowFitSchema>;

export const UsefulnessSummarySchema = z.object({
  what_it_does: z.string(),
  why_useful: z.string(),
  practical_use_cases: z.array(z.string()),
});
export type UsefulnessSummary = z.infer<typeof UsefulnessSummarySchema>;

export const EcosystemOverlapSchema = z.object({
  repo: z.string(),
  reason: z.string(),
});

export const EcosystemCombineSchema = z.object({
  target: z.string(),
  how: z.string(),
});

export const EcosystemRelationSchema = z.object({
  duplicates_or_overlaps: z.array(EcosystemOverlapSchema),
  combine_with: z.array(EcosystemCombineSchema),
  upgrade_opportunity: z.string(),
});
export type EcosystemRelation = z.infer<typeof EcosystemRelationSchema>;

export const RawMetadataSnapshotSchema = z.object({
  homepage: z.string().nullable().optional(),
  default_branch: z.string().optional(),
  open_issues: z.number().optional(),
  language: z.string().nullable().optional(),
  topics: z.array(z.string()).optional(),
  pushed_at: z.string().nullable().optional(),
  manifest_name: z.string().nullable().optional(),
  root_entries: z.array(z.string()).optional(),
  preview_image_url: z.string().nullable().optional(),
  is_hero_image: z.boolean().optional(),
});
export type RawMetadataSnapshot = z.infer<typeof RawMetadataSnapshotSchema>;

export const EditorialV2RiskLevelSchema = z.enum(['cao', 'vua', 'thap']);
export type EditorialV2RiskLevel = z.infer<typeof EditorialV2RiskLevelSchema>;

export const EditorialV2RiskSchema = z.object({
  muc: EditorialV2RiskLevelSchema,
  ten: z.string(),
  tom_tat: z.string(),
  chi_tiet: z.string(),
  bang_chung: z.string().nullable().optional(),
});
export type EditorialV2Risk = z.infer<typeof EditorialV2RiskSchema>;

export const EditorialV2InstallSchema = z.object({
  he_dieu_hanh: z.string(),
  lenh: z.string(),
  verified_in_source: z.boolean().optional(),
});
export type EditorialV2Install = z.infer<typeof EditorialV2InstallSchema>;

export const EditorialV2FactCheckSchema = z.object({
  dat: z.boolean(),
  loi: z.array(z.object({ truong: z.string(), ly_do: z.string() })),
});
export type EditorialV2FactCheck = z.infer<typeof EditorialV2FactCheckSchema>;

export const EditorialV2Schema = z.object({
  tieu_de: z.string().max(120),
  tom_tat: z.string().max(320),
  nen_thu_neu: z.string(),
  bo_qua_neu: z.string(),
  dung_de_lam_gi: z.array(z.string()).max(6),
  rui_ro: z.array(EditorialV2RiskSchema),
  cai_dat: z.array(EditorialV2InstallSchema),
  ky_thuat: z.string(),
  factcheck: EditorialV2FactCheckSchema.optional(),
});
export type EditorialV2 = z.infer<typeof EditorialV2Schema>;

export const RepoAnalysisStructuredSchema = z.object({
  tldr: z.string().min(10),
  quick_info: QuickInfoSchema,
  architecture_and_features: ArchitectureAndFeaturesSchema,
  setup_and_structure: SetupAndStructureSchema,
  release_delta: ReleaseDeltaSchema,
  risks_and_trust: RisksAndTrustSchema,
  workflow_fit: WorkflowFitSchema,
  compatibility_tags: z.array(CompatibilityTagSchema),
  usefulness_summary: UsefulnessSummarySchema.optional(),
  ecosystem_relation: EcosystemRelationSchema.optional(),
  raw_metadata_snapshot: RawMetadataSnapshotSchema.optional(),
  editorial_v2: EditorialV2Schema.optional(),
  markdown_vi: z.string().min(30),
});
export type RepoAnalysisStructured = z.infer<typeof RepoAnalysisStructuredSchema>;

export const UpdateUserStatusSchema = z.object({
  status: UserStatusSchema,
});
export type UpdateUserStatusInput = z.infer<typeof UpdateUserStatusSchema>;

export const TriggerAnalyzeSchema = z.object({
  engine: AnalysisEngineSchema.optional(),
  mode: AnalysisModeSchema.optional(),
});
export type TriggerAnalyzeInput = z.infer<typeof TriggerAnalyzeSchema>;

export const TriggerSyncSchema = z.object({
  include_new_only: z.boolean().optional(),
  max_pages: z.number().int().min(1).max(10).optional(),
});
export type TriggerSyncInput = z.infer<typeof TriggerSyncSchema>;
