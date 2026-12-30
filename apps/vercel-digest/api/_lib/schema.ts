import { z } from 'zod';

export const PublicNoveltySchema = z.enum([
  'new',
  'new_release',
  'trending_streak',
  'carried_over',
]);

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
  preview_image_url: z.string(),
  is_hero_image: z.boolean(),
  owner_avatar_url: z.string(),
  novelty: PublicNoveltySchema,
  streak_days: z.number().int().min(1),
  article: z
    .object({
      markdown_vi: z.string(),
      usefulness_summary: z
        .object({
          what_it_does: z.string(),
          why_useful: z.string(),
          practical_use_cases: z.array(z.string()),
        })
        .optional(),
      ecosystem_relation: z
        .object({
          duplicates_or_overlaps: z.array(z.object({ repo: z.string(), reason: z.string() })),
          combine_with: z.array(z.object({ target: z.string(), how: z.string() })),
          upgrade_opportunity: z.string(),
        })
        .optional(),
      setup_and_structure: z
        .object({
          directory_tree: z.string(),
          windows_antigravity_cmd: z.string().nullable(),
          linux_cli_cmd: z.string().nullable(),
          antigravity_prompt: z.string(),
        })
        .optional(),
      release_delta: z
        .object({
          version: z.string().nullable(),
          summary: z.string(),
          highlights: z.array(z.string()),
        })
        .optional(),
      risks_and_trust: z
        .object({
          flags: z.array(z.string()),
          details: z.array(z.string()),
        })
        .optional(),
      workflow_fit: z
        .object({
          score: z.number().int().min(0).max(100),
          recommendation: z.enum(['install', 'watch', 'skip']),
          targets: z.array(
            z.object({
              target: z.string(),
              fit: z.enum(['high', 'medium', 'low', 'none']),
              note: z.string(),
            }),
          ),
          rationale: z.string(),
        })
        .optional(),
      raw_metadata_snapshot: z
        .object({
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
        })
        .optional(),
      editorial_v2: z
        .object({
          tieu_de: z.string().max(120),
          tom_tat: z.string().max(320),
          nen_thu_neu: z.string(),
          bo_qua_neu: z.string(),
          dung_de_lam_gi: z.array(z.string()).max(6),
          rui_ro: z.array(
            z.object({
              muc: z.enum(['cao', 'vua', 'thap']),
              ten: z.string(),
              tom_tat: z.string(),
              chi_tiet: z.string(),
              bang_chung: z.string().nullable().optional(),
            }),
          ),
          cai_dat: z.array(
            z.object({
              he_dieu_hanh: z.string(),
              lenh: z.string(),
              verified_in_source: z.boolean().optional(),
            }),
          ),
          ky_thuat: z.string(),
          factcheck: z
            .object({
              dat: z.boolean(),
              loi: z.array(z.object({ truong: z.string(), ly_do: z.string() })),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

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
