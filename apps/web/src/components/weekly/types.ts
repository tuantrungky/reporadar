import type { EditorialMotif } from './EditorialMedia';

export type WeeklyTabKey = 'repo' | 'intl' | 'vn' | 'interests';

export interface WeeklyNewsCard {
  id: string;
  headline: string;
  summary: string;
  takeaway: string;
  category: string;
  trust_level: string;
  source_count: number;
  source_name: string;
  url: string | null;
  importance_score: number;
  key_points: string[];
  tags: string[];
  updated_at: string;
  image_url: string | null;
  motif: EditorialMotif;
}

export interface WeeklyRepoCard {
  id: string;
  name: string;
  short_name: string;
  category: string;
  domain_category: string;
  url: string;
  release_tag: string | null;
  user_status: string;
  metrics: {
    stars_7d: number;
    fit_score: number;
    stars_1d: number;
    stars: number;
    forks: number;
  };
  tags: string[];
  summary: string;
  image_url: string | null;
  motif: EditorialMotif;
}

export interface WeeklyStoryArc {
  id: string;
  step: string;
  theme: string;
  title: string;
  narrative: string;
  pull_quote: string;
  stat: string;
  stat_label: string;
  image_url: string | null;
  motif: EditorialMotif;
  stories: Array<{
    id: string;
    headline: string;
    source_name: string;
    trust_level: string;
    importance_score: number;
    url: string | null;
  }>;
}

export interface WeeklyExplainer {
  id: string;
  tag: string;
  title: string;
  what_happened: string;
  why_it_matters: string;
  impact_on_you: string;
  contrast_left: { label: string; value: string };
  contrast_right: { label: string; value: string };
  source_note: string;
  motif: EditorialMotif;
}

export interface WeeklyInfographicSnapshot {
  schema_version: 1;
  generated_at: string;
  generated_by: 'deterministic' | 'strata';
  model: string | null;
  period: {
    days: number;
    from: string;
    to: string;
    label: string;
  };
  health_metrics: {
    total_published_news: number;
    intl_count: number;
    vn_count: number;
    pending_count: number;
    hidden_count: number;
    interest_count: number;
    repos_seen_count: number;
  };
  trending_tags: Array<{ tag: string; count: number }>;
  editions: {
    repo: {
      template: 'repo';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; delta: string; note: string }>;
      story_arcs: WeeklyStoryArc[];
      items: WeeklyRepoCard[];
      editor_note: string;
    };
    intl: {
      template: 'news';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; note: string }>;
      topic_share: Array<{ label: string; pct: number }>;
      story_arcs: WeeklyStoryArc[];
      articles: WeeklyNewsCard[];
      quick_explainers: WeeklyExplainer[];
      editor_note: string;
    };
    vn: {
      template: 'news';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      kpis: Array<{ id: string; label: string; value: string; note: string }>;
      topic_share: Array<{ label: string; pct: number }>;
      story_arcs: WeeklyStoryArc[];
      articles: WeeklyNewsCard[];
      quick_explainers: WeeklyExplainer[];
      editor_note: string;
    };
    interests: {
      template: 'interests';
      tab_label: string;
      eyebrow: string;
      headline: string;
      lead: string;
      cover_image_url: string | null;
      cover_motif: EditorialMotif;
      total_interest_count: number;
      topic_mix: Array<{ label: string; pct: number; note: string }>;
      watchlist_repos: WeeklyRepoCard[];
      saved_news: WeeklyNewsCard[];
      action_shelf: {
        try_this_weekend: Array<{ title: string; badge: string; reason: string; url: string | null; image_url: string | null; motif: EditorialMotif }>;
        keep_watching: Array<{ title: string; badge: string; reason: string; url: string | null; image_url: string | null; motif: EditorialMotif }>;
      };
      editor_note: string;
    };
  };
}
