export type PublicNovelty = 'new' | 'new_release' | 'trending_streak' | 'carried_over';

export interface PublicArticle {
  markdown_vi: string;
  usefulness_summary?: {
    what_it_does: string;
    why_useful: string;
    practical_use_cases: string[];
  };
  ecosystem_relation?: {
    duplicates_or_overlaps: Array<{ repo: string; reason: string }>;
    combine_with: Array<{ target: string; how: string }>;
    upgrade_opportunity: string;
  };
  setup_and_structure?: {
    directory_tree: string;
    windows_antigravity_cmd: string | null;
    linux_cli_cmd: string | null;
    antigravity_prompt: string;
  };
  release_delta?: {
    version: string | null;
    summary: string;
    highlights: string[];
  };
  risks_and_trust?: {
    flags: string[];
    details: string[];
  };
  workflow_fit?: {
    score: number;
    recommendation: 'install' | 'watch' | 'skip';
    targets: Array<{ target: string; fit: 'high' | 'medium' | 'low' | 'none'; note: string }>;
    rationale: string;
  };
  raw_metadata_snapshot?: {
    homepage?: string | null;
    default_branch?: string;
    open_issues?: number;
    language?: string | null;
    topics?: string[];
    pushed_at?: string | null;
    manifest_name?: string | null;
    root_entries?: string[];
    preview_image_url?: string | null;
    is_hero_image?: boolean;
  };
  editorial_v2?: {
    tieu_de: string;
    tom_tat: string;
    nen_thu_neu: string;
    bo_qua_neu: string;
    dung_de_lam_gi: string[];
    rui_ro: Array<{
      muc: 'cao' | 'vua' | 'thap';
      ten: string;
      tom_tat: string;
      chi_tiet: string;
      bang_chung?: string | null;
    }>;
    cai_dat: Array<{
      he_dieu_hanh: string;
      lenh: string;
      verified_in_source?: boolean;
    }>;
    ky_thuat: string;
    factcheck?: {
      dat: boolean;
      loi: Array<{ truong: string; ly_do: string }>;
    };
  };
}

export interface PublicDigestRepoCard {
  full_name: string;
  owner: string;
  name: string;
  github_url: string;
  description: string;
  artifact_type: string;
  layer: string;
  category: string;
  rank: number;
  stars: number;
  stars_1d: number;
  stars_7d: number;
  forks: number;
  release_status: string | null;
  latest_release_tag: string | null;
  user_status: string | null;
  has_analysis: boolean;
  fit_score: number | null;
  tldr: string | null;
  compatibility_tags: string[];
  risk_flags: string[];
  engine: string | null;
  analyzed_date: string | null;
  created_at: string | null;
  updated_at?: string | null;
  preview_image_url: string;
  is_hero_image: boolean;
  owner_avatar_url: string;
  novelty: PublicNovelty;
  streak_days: number;
  article?: PublicArticle;
}

export interface PublicDigestSnapshot {
  schema_version: 1;
  edition_date: string;
  published_at: string;
  schedule_times: string[];
  source_summary: string;
  stats: {
    watchlist_count: number;
    top10_analyzed_count: number;
    fit_high_count: number;
    new_count: number;
    carried_over_count: number;
  };
  facets: {
    artifact_types: string[];
    layers: string[];
  };
  watchlist_items: PublicDigestRepoCard[];
  top10_goodailist: PublicDigestRepoCard[];
  featured_analyzed: PublicDigestRepoCard[];
  ui_flags?: {
    widget_utility: boolean;
    widget_ticker: boolean;
    footer_donate: boolean;
    footer_shoutout: boolean;
    shoutout_telegram_enabled?: boolean;
    shoutout_telegram_max_per_hour?: number;
    updated_at?: string;
  };
}

export interface PublicDigestEditionSummary {
  date: string;
  published_at: string;
  archive_url?: string;
  top10_analyzed_count: number;
  fit_high_count: number;
  new_count: number;
  headline: string;
}

export interface EditionsIndexResponse {
  updated_at: string | null;
  editions: PublicDigestEditionSummary[];
  empty: boolean;
}

export interface EditionResponse {
  empty: boolean;
  edition: PublicDigestSnapshot | null;
  error?: string;
}

export interface PublicNewsSourceLink {
  title: string;
  url: string;
  source_id: string;
  kind: string;
  source_name?: string;
  region?: 'intl' | 'vn';
  author?: string | null;
}

export interface NewsDeepAnalysisAction {
  buoc: string;
  muc_uu_tien: 'thu_ngay' | 'theo_doi' | 'bo_qua';
  ly_do: string;
}

export interface NewsDeepAnalysisFetchedSource {
  url: string;
  title: string;
  chars: number;
}

export interface NewsDeepAnalysis {
  tom_tat_sau: string;
  boi_canh_va_tac_dong: string;
  diem_then_chot: string[];
  muc_do_lien_quan: number;
  ly_do_lien_quan: string;
  swot: {
    strengths: string[];
    weaknesses: string[];
    opportunities: string[];
    threats: string[];
  };
  hanh_dong_de_xuat: NewsDeepAnalysisAction[];
  cau_hoi_mo: string[];
  do_tin_cay_nguon: string;
  fetched_sources: NewsDeepAnalysisFetchedSource[];
  engine: 'strata' | 'fallback';
  analyzed_at: string;
}

export interface PublicNewsCluster {
  id: string;
  region?: 'intl' | 'vn';
  is_interest?: boolean;
  submitted_via?: string | null;
  headline_vi: string;
  summary_vi: string;
  detail_vi?: string;
  takeaway_vi: string;
  key_points?: string[];
  opportunities?: string[];
  tags?: string[];
  media_images?: string[];
  media_videos?: Array<{ url: string; title?: string; platform?: string }>;
  editorial_profile?: string | null;
  related_articles?: Array<{
    id: string;
    headline_vi: string;
    category: string;
    region: 'intl' | 'vn';
    updated_at: string;
    tags?: string[];
  }>;
  category: string;
  trust_level: 'official' | 'multi_source' | 'rumor';
  importance_score: number;
  vn_gap_estimate: number | null;
  primary_media_type: 'article' | 'video' | 'social_link';
  hero_image_url: string | null;
  video_embed_url: string | null;
  source_links: PublicNewsSourceLink[];
  deep_analysis?: NewsDeepAnalysis | null;
  updated_at: string;
  expires_at: string;
}

export interface PublicNewsSnapshot {
  schema_version: 1;
  edition_date: string;
  published_at: string;
  schedule_times: string[];
  stats: {
    total: number;
    articles: number;
    videos: number;
    official_count: number;
  };
  clusters: PublicNewsCluster[];
}

export interface PublicNewsEditionSummary {
  date: string;
  published_at: string;
  archive_url?: string;
  total: number;
  headline: string;
}

export interface NewsEditionsIndexResponse {
  updated_at: string | null;
  editions: PublicNewsEditionSummary[];
}

export interface NewsEditionResponse {
  empty: boolean;
  news: PublicNewsSnapshot | null;
  error?: string;
}
