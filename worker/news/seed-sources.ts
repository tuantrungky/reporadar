import type Database from 'better-sqlite3';
import type { NewsRegion, NewsSourceKind } from './types.js';

export interface SeedNewsSourceInput {
  id: string;
  name: string;
  kind: NewsSourceKind;
  url: string;
  channel_id: string | null;
  weight: number;
  enabled: 0 | 1;
  region: NewsRegion;
}

export const EXTRA_TECH_NEWS_SOURCES_V12: readonly SeedNewsSourceInput[] = [
  // International general tech media
  {
    id: 'src-the-verge',
    name: 'The Verge',
    kind: 'rss',
    url: 'https://www.theverge.com/rss/index.xml',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-arstechnica',
    name: 'Ars Technica',
    kind: 'rss',
    url: 'https://feeds.arstechnica.com/arstechnica/technology-lab',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-techcrunch-ai',
    name: 'TechCrunch AI',
    kind: 'rss',
    url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-mit-tech-review',
    name: 'MIT Technology Review',
    kind: 'rss',
    url: 'https://www.technologyreview.com/feed/',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-wired-ai',
    name: 'WIRED AI',
    kind: 'rss',
    url: 'https://www.wired.com/feed/tag/ai/latest/rss',
    channel_id: null,
    weight: 1.1,
    enabled: 1,
    region: 'intl',
  },
  // Vietnamese general tech media
  {
    id: 'src-vn-vtv-congnghe',
    name: 'VTV Công nghệ',
    kind: 'vn_rss',
    url: 'https://vtv.vn/rss/cong-nghe.rss',
    channel_id: null,
    weight: 1.1,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-dantri-sms',
    name: 'Dân trí Sức mạnh số',
    kind: 'vn_rss',
    url: 'https://dantri.com.vn/rss/cong-nghe.rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-tuoitre-congnghe',
    name: 'Tuổi Trẻ Công nghệ',
    kind: 'vn_rss',
    url: 'https://tuoitre.vn/rss/nhip-song-so.rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-thanhnien-congnghe',
    name: 'Thanh Niên Công nghệ',
    kind: 'vn_rss',
    url: 'https://thanhnien.vn/rss/cong-nghe.rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
];

/**
 * Curated Tier-1 public RSS/Atom/API sources (zero scraping of Facebook/X).
 * YouTube entries fetch Atom metadata only (`youtube.com/feeds/videos.xml`).
 */
export const DEFAULT_NEWS_SOURCES: readonly SeedNewsSourceInput[] = [
  // Official AI & Engineering Blogs
  {
    id: 'src-openai-news',
    name: 'OpenAI News',
    kind: 'rss',
    url: 'https://openai.com/news/rss.xml',
    channel_id: null,
    weight: 1.5,
    enabled: 1,
    region: 'intl',
  },
  {
    // Anthropic has no official native RSS feed; tracks anthropic.com/news via Olshansk/rss-feeds mirror (editable in Settings)
    id: 'src-anthropic-news',
    name: 'Anthropic News',
    kind: 'rss',
    url: 'https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml',
    channel_id: null,
    weight: 1.5,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-google-deepmind',
    name: 'Google DeepMind Blog',
    kind: 'rss',
    url: 'https://deepmind.google/blog/rss.xml',
    channel_id: null,
    weight: 1.4,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-huggingface-blog',
    name: 'Hugging Face Blog',
    kind: 'rss',
    url: 'https://huggingface.co/blog/feed.xml',
    channel_id: null,
    weight: 1.3,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-vercel-blog',
    name: 'Vercel Blog',
    kind: 'rss',
    url: 'https://vercel.com/atom',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-cloudflare-blog',
    name: 'Cloudflare Blog',
    kind: 'rss',
    url: 'https://blog.cloudflare.com/rss/',
    channel_id: null,
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },

  // Community & Builders
  {
    id: 'src-hacker-news',
    name: 'Hacker News (AI)',
    kind: 'hn',
    url: 'https://hacker-news.firebaseio.com/v0/topstories.json',
    channel_id: null,
    weight: 1.3,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-simon-willison',
    name: "Simon Willison's Weblog",
    kind: 'rss',
    url: 'https://simonwillison.net/atom/everything/',
    channel_id: null,
    weight: 1.3,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-arxiv-cs-ai',
    name: 'arXiv cs.AI',
    kind: 'rss',
    url: 'https://rss.arxiv.org/rss/cs.AI',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-arxiv-cs-cl',
    name: 'arXiv cs.CL',
    kind: 'rss',
    url: 'https://rss.arxiv.org/rss/cs.CL',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-arxiv-cs-se',
    name: 'arXiv cs.SE',
    kind: 'rss',
    url: 'https://rss.arxiv.org/rss/cs.SE',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },

  // Reddit Technical Communities (top day/week high-signal feeds — avoid /new spam)
  {
    id: 'src-reddit-localllama',
    name: 'Reddit r/LocalLLaMA',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day&limit=15',
    channel_id: null,
    weight: 1.1,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-reddit-machinelearning',
    name: 'Reddit r/MachineLearning',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/MachineLearning/top/.rss?t=week&limit=15',
    channel_id: null,
    weight: 1.1,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-reddit-ai-agents',
    name: 'Reddit r/AI_Agents',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/AI_Agents/top/.rss?t=week&limit=15',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-reddit-claudeai',
    name: 'Reddit r/ClaudeAI',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/ClaudeAI/top/.rss?t=day&limit=15',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-reddit-openai',
    name: 'Reddit r/OpenAI',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/OpenAI/top/.rss?t=day&limit=15',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-reddit-singularity',
    name: 'Reddit r/singularity',
    kind: 'reddit',
    url: 'https://www.reddit.com/r/singularity/top/.rss?t=week&limit=15',
    channel_id: null,
    weight: 0.9,
    enabled: 1,
    region: 'intl',
  },

  // YouTube AI Tech Channels (Atom XML metadata ONLY — editable in Settings)
  {
    id: 'src-yt-andrej-karpathy',
    name: 'YouTube · Andrej Karpathy',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ',
    channel_id: 'UCXUPKJO5MZQN11PqgIvyuvQ',
    weight: 1.4,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-two-minute-papers',
    name: 'YouTube · Two Minute Papers',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCbfYPyITQ-7l4upoX8nvctg',
    channel_id: 'UCbfYPyITQ-7l4upoX8nvctg',
    weight: 1.1,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-yannic-kilcher',
    name: 'YouTube · Yannic Kilcher',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCZHmQk67mSJgfCCTn7xBfew',
    channel_id: 'UCZHmQk67mSJgfCCTn7xBfew',
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-fireship',
    name: 'YouTube · Fireship',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCsBjURrPoezykLs9EqgamOA',
    channel_id: 'UCsBjURrPoezykLs9EqgamOA',
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-ai-explained',
    name: 'YouTube · AI Explained',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCNJ1Ymd5yFuUPtn21xtRbbw',
    channel_id: 'UCNJ1Ymd5yFuUPtn21xtRbbw',
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-matthew-berman',
    name: 'YouTube · Matthew Berman',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCawZsQWqfGSbCI5yjkdVkTA',
    channel_id: 'UCawZsQWqfGSbCI5yjkdVkTA',
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-matt-wolfe',
    name: 'YouTube · Matt Wolfe',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UChpleBmo18P08aKCIgti38g',
    channel_id: 'UChpleBmo18P08aKCIgti38g',
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-deeplearning-ai',
    name: 'YouTube · DeepLearningAI',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCcIXc5mJsHVYTZR1maL5l9w',
    channel_id: 'UCcIXc5mJsHVYTZR1maL5l9w',
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-assemblyai',
    name: 'YouTube · AssemblyAI',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCtatfZMf-8EkIwASXM4ts0A',
    channel_id: 'UCtatfZMf-8EkIwASXM4ts0A',
    weight: 1.0,
    enabled: 1,
    region: 'intl',
  },
  {
    id: 'src-yt-google-deepmind',
    name: 'YouTube · Google DeepMind',
    kind: 'youtube',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCP7jMXSY2xbc3KCAE0MHQ-A',
    channel_id: 'UCP7jMXSY2xbc3KCAE0MHQ-A',
    weight: 1.2,
    enabled: 1,
    region: 'intl',
  },

  // Vietnamese Tech RSS (used for vn_gap_estimate)
  {
    id: 'src-vn-vnexpress-sohoa',
    name: 'VnExpress Số Hóa',
    kind: 'vn_rss',
    url: 'https://vnexpress.net/rss/so-hoa.rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-tinhte',
    name: 'Tinh tế',
    kind: 'vn_rss',
    url: 'https://tinhte.vn/rss/',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-genk',
    name: 'GenK',
    kind: 'vn_rss',
    url: 'https://genk.vn/rss/home.rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },
  {
    id: 'src-vn-viblo',
    name: 'Viblo',
    kind: 'vn_rss',
    url: 'https://viblo.asia/rss',
    channel_id: null,
    weight: 1.0,
    enabled: 1,
    region: 'vn',
  },

  // Extra curated Tech News sources (v12)
  ...EXTRA_TECH_NEWS_SOURCES_V12,
];

/**
 * Seeds default curated news sources idempotently.
 * Safe to invoke on both fresh and upgraded databases.
 */
export function seedDefaultNewsSources(db: Database.Database): number {
  const existingCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM news_sources').get() as { cnt: number }
  ).cnt;
  if (existingCount > 0) {
    return 0;
  }

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO news_sources (
      id, name, kind, url, channel_id, weight, enabled, region, last_fetched_at, last_error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
  `);

  let inserted = 0;
  const tx = db.transaction(() => {
    for (const src of DEFAULT_NEWS_SOURCES) {
      const res = insert.run(
        src.id,
        src.name,
        src.kind,
        src.url,
        src.channel_id,
        src.weight,
        src.enabled,
        src.region,
        now,
      );
      inserted += res.changes;
    }
  });
  tx();
  return inserted;
}
