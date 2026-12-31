import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { EXTRA_TECH_NEWS_SOURCES_V12 } from '../../../worker/news/seed-sources.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  run?: (db: Database.Database) => void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS repos (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL UNIQUE,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        github_url TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        artifact_type TEXT NOT NULL,
        layer TEXT NOT NULL,
        category TEXT NOT NULL,
        country TEXT NOT NULL DEFAULT '',
        license TEXT NOT NULL DEFAULT '',
        latest_release_tag TEXT,
        release_status TEXT NOT NULL DEFAULT 'new',
        etag_repo TEXT,
        etag_release TEXT,
        user_status TEXT NOT NULL DEFAULT 'unread',
        rank INTEGER NOT NULL DEFAULT 0,
        rank_delta INTEGER NOT NULL DEFAULT 0,
        stars INTEGER NOT NULL DEFAULT 0,
        stars_1d INTEGER NOT NULL DEFAULT 0,
        stars_1d_pct REAL NOT NULL DEFAULT 0,
        stars_7d INTEGER NOT NULL DEFAULT 0,
        stars_7d_pct REAL NOT NULL DEFAULT 0,
        forks INTEGER NOT NULL DEFAULT 0,
        is_new_badge INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS repo_snapshots (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        sync_run_id TEXT,
        rank INTEGER NOT NULL,
        stars INTEGER NOT NULL,
        stars_1d INTEGER NOT NULL,
        stars_1d_pct REAL NOT NULL,
        stars_7d INTEGER NOT NULL,
        stars_7d_pct REAL NOT NULL,
        forks INTEGER NOT NULL,
        captured_at TEXT NOT NULL,
        FOREIGN KEY (repo_id) REFERENCES repos(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS repo_analyses (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        engine TEXT NOT NULL,
        release_tag TEXT,
        relevance_score INTEGER NOT NULL,
        tldr TEXT NOT NULL,
        compatibility_tags_json TEXT NOT NULL,
        risk_flags_json TEXT NOT NULL,
        structured_json TEXT NOT NULL,
        markdown_vi TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (repo_id) REFERENCES repos(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sync_runs (
        id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        scanned_count INTEGER NOT NULL DEFAULT 0,
        new_count INTEGER NOT NULL DEFAULT 0,
        new_release_count INTEGER NOT NULL DEFAULT 0,
        unchanged_count INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        github_quota_remaining INTEGER,
        notes TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS analysis_jobs (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL,
        engine TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (repo_id) REFERENCES repos(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_repos_user_status ON repos(user_status);
      CREATE INDEX IF NOT EXISTS idx_repos_release_status ON repos(release_status);
      CREATE INDEX IF NOT EXISTS idx_snapshots_repo_captured ON repo_snapshots(repo_id, captured_at);
      CREATE INDEX IF NOT EXISTS idx_analyses_repo_created ON repo_analyses(repo_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_repo_created ON analysis_jobs(repo_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: '002_directory_and_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS goodailist_cache (
        full_name TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        github_url TEXT NOT NULL,
        rank INTEGER NOT NULL,
        stars INTEGER NOT NULL DEFAULT 0,
        stars_1d INTEGER NOT NULL DEFAULT 0,
        stars_1d_pct REAL NOT NULL DEFAULT 0,
        stars_7d INTEGER NOT NULL DEFAULT 0,
        stars_7d_pct REAL NOT NULL DEFAULT 0,
        forks INTEGER NOT NULL DEFAULT 0,
        description TEXT NOT NULL DEFAULT '',
        artifact_type TEXT NOT NULL,
        layer TEXT NOT NULL DEFAULT 'Application',
        category TEXT NOT NULL DEFAULT 'AI Tools',
        country TEXT NOT NULL DEFAULT '',
        created_date TEXT NOT NULL DEFAULT '',
        updated_date TEXT NOT NULL DEFAULT '',
        is_new_badge INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'fixture',
        fetched_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gcache_rank ON goodailist_cache(rank ASC);
      CREATE INDEX IF NOT EXISTS idx_gcache_stars_1d ON goodailist_cache(stars_1d DESC);
    `,
  },
  {
    version: 3,
    name: '003_directory_preview_images',
    sql: `
      ALTER TABLE goodailist_cache ADD COLUMN preview_image_url TEXT;
      ALTER TABLE goodailist_cache ADD COLUMN is_hero_image INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 4,
    name: '004_news_tables_and_job_priority',
    sql: `
      CREATE TABLE IF NOT EXISTS news_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        url TEXT NOT NULL,
        channel_id TEXT,
        weight REAL NOT NULL DEFAULT 1.0,
        enabled INTEGER NOT NULL DEFAULT 1,
        region TEXT NOT NULL DEFAULT 'intl',
        last_fetched_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS news_items (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES news_sources(id) ON DELETE CASCADE,
        external_id TEXT,
        url TEXT NOT NULL UNIQUE,
        canonical_url TEXT NOT NULL,
        title TEXT NOT NULL,
        summary_raw TEXT NOT NULL DEFAULT '',
        media_type TEXT NOT NULL DEFAULT 'article',
        thumbnail_url TEXT,
        embed_url TEXT,
        engagement_score REAL NOT NULL DEFAULT 0,
        region TEXT NOT NULL DEFAULT 'intl',
        published_at TEXT,
        fetched_at TEXT NOT NULL,
        cluster_id TEXT,
        is_manual INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS news_clusters (
        id TEXT PRIMARY KEY,
        headline_vi TEXT NOT NULL,
        summary_vi TEXT NOT NULL,
        takeaway_vi TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'AI',
        trust_level TEXT NOT NULL,
        importance_score INTEGER NOT NULL DEFAULT 0,
        vn_gap_estimate INTEGER,
        safety_ok INTEGER NOT NULL DEFAULT 1,
        is_ai_slop_media INTEGER NOT NULL DEFAULT 0,
        primary_media_type TEXT NOT NULL DEFAULT 'article',
        hero_image_url TEXT,
        video_embed_url TEXT,
        source_links_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_news_items_cluster_id ON news_items(cluster_id);
      CREATE INDEX IF NOT EXISTS idx_news_items_published_at ON news_items(published_at);
      CREATE INDEX IF NOT EXISTS idx_news_clusters_status_expires ON news_clusters(status, expires_at);
    `,
    run: (db) => {
      const cols = db.prepare('PRAGMA table_info(analysis_jobs)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'priority')) {
        db.exec('ALTER TABLE analysis_jobs ADD COLUMN priority INTEGER NOT NULL DEFAULT 2;');
      }
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_jobs_status_priority_created ON analysis_jobs(status, priority, created_at);',
      );
    },
  },
  {
    version: 5,
    name: '005_news_detail_vi',
    sql: '',
    run: (db) => {
      const cols = db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'detail_vi')) {
        db.exec("ALTER TABLE news_clusters ADD COLUMN detail_vi TEXT NOT NULL DEFAULT '';");
      }
    },
  },
  {
    version: 6,
    name: '006_news_deep_analysis',
    sql: '',
    run: (db) => {
      const cols = db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === 'deep_analysis_json')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN deep_analysis_json TEXT;');
      }
      if (!cols.some((c) => c.name === 'deep_analyzed_at')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN deep_analyzed_at TEXT;');
      }
      if (!cols.some((c) => c.name === 'deep_engine')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN deep_engine TEXT;');
      }
    },
  },
  {
    version: 7,
    name: '007_fix_yannic_kilcher_channel_id',
    sql: '',
    run: (db) => {
      db.prepare(
        `UPDATE news_sources
         SET channel_id = 'UCZHmQk67mSJgfCCTn7xBfew',
             url = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCZHmQk67mSJgfCCTn7xBfew',
             last_error = NULL
         WHERE id = 'src-yt-yannic-kilcher'
           AND (channel_id = 'UCZHmQk67mN31gbHey6BVyNw' OR url LIKE '%UCZHmQk67mN31gbHey6BVyNw%')`,
      ).run();
    },
  },
  {
    version: 8,
    name: '008_news_source_priority_author_and_region',
    sql: '',
    run: (db) => {
      const srcCols = db.prepare('PRAGMA table_info(news_sources)').all() as Array<{ name: string }>;
      if (!srcCols.some((c) => c.name === 'sort_order')) {
        db.exec('ALTER TABLE news_sources ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 100;');
        // Seed initial deterministic priority order from existing weight DESC, name ASC.
        const existingSources = db
          .prepare('SELECT id FROM news_sources ORDER BY region ASC, weight DESC, name ASC')
          .all() as Array<{ id: string }>;
        const setOrder = db.prepare('UPDATE news_sources SET sort_order = ? WHERE id = ?');
        existingSources.forEach((row, idx) => {
          setOrder.run((idx + 1) * 10, row.id);
        });
      }
      if (!srcCols.some((c) => c.name === 'max_items_per_run')) {
        db.exec('ALTER TABLE news_sources ADD COLUMN max_items_per_run INTEGER NOT NULL DEFAULT 10;');
      }

      const itemCols = db.prepare('PRAGMA table_info(news_items)').all() as Array<{ name: string }>;
      if (!itemCols.some((c) => c.name === 'author')) {
        db.exec('ALTER TABLE news_items ADD COLUMN author TEXT;');
      }

      const clusterCols = db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>;
      if (!clusterCols.some((c) => c.name === 'region')) {
        db.exec("ALTER TABLE news_clusters ADD COLUMN region TEXT NOT NULL DEFAULT 'intl';");
        db.exec('CREATE INDEX IF NOT EXISTS idx_news_clusters_region_status ON news_clusters(region, status, expires_at);');
      }
    },
  },
  {
    version: 9,
    name: '009_interest_comments_opportunities_and_telegram_dedup',
    sql: `
      CREATE TABLE IF NOT EXISTS telegram_sent_items (
        item_key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        edition_date TEXT NOT NULL DEFAULT '',
        sent_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_telegram_sent_kind_date ON telegram_sent_items(kind, edition_date);
    `,
    run: (db) => {
      const clusterCols = db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>;
      const hasCol = (name: string) => clusterCols.some((c) => c.name === name);
      if (!hasCol('is_interest')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN is_interest INTEGER NOT NULL DEFAULT 0;');
        db.exec('CREATE INDEX IF NOT EXISTS idx_news_clusters_interest ON news_clusters(is_interest, updated_at DESC);');
      }
      if (!hasCol('submitted_via')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN submitted_via TEXT;');
      }
      if (!hasCol('key_points_json')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN key_points_json TEXT;');
      }
      if (!hasCol('opportunities_json')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN opportunities_json TEXT;');
      }
      if (!hasCol('comments_json')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN comments_json TEXT;');
      }
      if (!hasCol('comments_discussion_json')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN comments_discussion_json TEXT;');
      }
      if (!hasCol('comments_fetched_at')) {
        db.exec('ALTER TABLE news_clusters ADD COLUMN comments_fetched_at TEXT;');
      }

      // Backfill existing Telegram/manual items into "Quan tâm"
      db.exec(`
        UPDATE news_clusters
        SET is_interest = 1,
            submitted_via = COALESCE(submitted_via, 'telegram')
        WHERE id IN (
          SELECT DISTINCT cluster_id FROM news_items
          WHERE is_manual = 1 AND cluster_id IS NOT NULL
        )
        OR source_links_json LIKE '%"src-manual-ingest"%'
        OR source_links_json LIKE '%"kind":"manual"%';
      `);
    },
  },
  {
    version: 10,
    name: '010_reddit_top_hot_feeds',
    sql: '',
    run: (db) => {
      const redditRows = db
        .prepare(`SELECT id, url FROM news_sources WHERE kind = 'reddit'`)
        .all() as Array<{ id: string; url: string }>;
      const updateUrl = db.prepare(`UPDATE news_sources SET url = ? WHERE id = ?`);
      const dailySubs = new Set(['localllama', 'claudeai', 'openai']);
      for (const row of redditRows) {
        const url = String(row.url ?? '').trim();
        // Preserve explicit /hot or /top?t=day|week|month URLs
        if (/\/top(?:\/|\.rss).*[?&]t=(?:day|week|month)\b/i.test(url)) continue;
        if (/\/hot(?:\/|\.rss|$)/i.test(url)) continue;
        const m = /\/r\/([A-Za-z0-9_]{2,40})(?:\/|\.rss|$)/i.exec(url);
        const sub = m?.[1];
        if (!sub) continue;
        const period = dailySubs.has(sub.toLowerCase()) ? 'day' : 'week';
        updateUrl.run(`https://www.reddit.com/r/${sub}/top/.rss?t=${period}&limit=15`, row.id);
      }
    },
  },
  {
    version: 11,
    name: '011_news_sync_runs_history',
    sql: `
      CREATE TABLE IF NOT EXISTS news_sync_runs (
        id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL DEFAULT 'manual',
        status TEXT NOT NULL,
        sources_scanned INTEGER NOT NULL DEFAULT 0,
        sources_failed INTEGER NOT NULL DEFAULT 0,
        items_ingested INTEGER NOT NULL DEFAULT 0,
        items_skipped_old INTEGER NOT NULL DEFAULT 0,
        clusters_created INTEGER NOT NULL DEFAULT 0,
        published_count INTEGER NOT NULL DEFAULT 0,
        pending_count INTEGER NOT NULL DEFAULT 0,
        hidden_count INTEGER NOT NULL DEFAULT 0,
        logs_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_news_sync_runs_started ON news_sync_runs(started_at DESC);
    `,
  },
  {
    version: 12,
    name: '012_tech_news_sources',
    sql: '',
    run: (db) => {
      const existingCount = (
        db.prepare('SELECT COUNT(*) AS cnt FROM news_sources').get() as { cnt: number }
      ).cnt;
      // On fresh empty DBs, seedDefaultNewsSources() inserts all DEFAULT_NEWS_SOURCES (including v12).
      // Only patch existing production DBs that already have sources configured.
      if (existingCount === 0) return;

      const now = new Date().toISOString();
      const insert = db.prepare(`
        INSERT OR IGNORE INTO news_sources (
          id, name, kind, url, channel_id, weight, enabled, region, last_fetched_at, last_error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
      `);
      for (const src of EXTRA_TECH_NEWS_SOURCES_V12) {
        insert.run(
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
      }
    },
  },
  {
    version: 13,
    name: '013_news_tags_media_profiles',
    sql: '',
    run: (db) => {
      const cols = new Set(
        (db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>).map(
          (c) => c.name,
        ),
      );
      if (!cols.has('tags_json')) {
        db.exec(`ALTER TABLE news_clusters ADD COLUMN tags_json TEXT;`);
      }
      if (!cols.has('media_images_json')) {
        db.exec(`ALTER TABLE news_clusters ADD COLUMN media_images_json TEXT;`);
      }
      if (!cols.has('media_videos_json')) {
        db.exec(`ALTER TABLE news_clusters ADD COLUMN media_videos_json TEXT;`);
      }
      if (!cols.has('editorial_profile')) {
        db.exec(`ALTER TABLE news_clusters ADD COLUMN editorial_profile TEXT;`);
      }
    },
  },
  {
    version: 14,
    name: '014_fix_vn_rss_urls',
    sql: `
      UPDATE news_sources
      SET url = 'https://vtv.vn/rss/cong-nghe.rss', last_error = NULL
      WHERE url = 'https://vtv.vn/cong-nghe.rss';
      UPDATE news_sources
      SET url = 'https://dantri.com.vn/rss/cong-nghe.rss', last_error = NULL
      WHERE url = 'https://dantri.com.vn/rss/suc-manh-so.rss';
    `,
  },
  {
    version: 15,
    name: '015_archive_and_fts5',
    sql: '',
    run: (db) => {
      const hasTable = (name: string) =>
        Boolean(
          db
            .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
            .get(name),
        );

      if (hasTable('news_clusters')) {
        const cols = new Set(
          (db.prepare('PRAGMA table_info(news_clusters)').all() as Array<{ name: string }>).map(
            (c) => c.name,
          ),
        );
        if (!cols.has('archived_at')) {
          db.exec(`ALTER TABLE news_clusters ADD COLUMN archived_at TEXT;`);
        }
        db.exec(
          `CREATE INDEX IF NOT EXISTS idx_news_clusters_archived_at ON news_clusters(archived_at);`,
        );
        db.exec(`
          UPDATE news_clusters
          SET archived_at = updated_at
          WHERE archived_at IS NULL
            AND status = 'published'
            AND expires_at < datetime('now')
            AND COALESCE(is_interest, 0) = 0;
        `);

        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS news_clusters_fts USING fts5(
            cluster_id UNINDEXED,
            headline_vi,
            summary_vi,
            detail_vi,
            takeaway_vi,
            tags_text,
            category,
            tokenize='unicode61 remove_diacritics 2'
          );

          DROP TRIGGER IF EXISTS trg_news_clusters_fts_ai;
          DROP TRIGGER IF EXISTS trg_news_clusters_fts_au;
          DROP TRIGGER IF EXISTS trg_news_clusters_fts_ad;

          CREATE TRIGGER trg_news_clusters_fts_ai AFTER INSERT ON news_clusters BEGIN
            DELETE FROM news_clusters_fts WHERE cluster_id = new.id;
            INSERT INTO news_clusters_fts(
              cluster_id, headline_vi, summary_vi, detail_vi, takeaway_vi, tags_text, category
            ) VALUES (
              new.id,
              COALESCE(new.headline_vi, ''),
              COALESCE(new.summary_vi, ''),
              COALESCE(new.detail_vi, ''),
              COALESCE(new.takeaway_vi, ''),
              COALESCE(new.tags_json, ''),
              COALESCE(new.category, '')
            );
          END;

          CREATE TRIGGER trg_news_clusters_fts_au AFTER UPDATE ON news_clusters BEGIN
            DELETE FROM news_clusters_fts WHERE cluster_id = old.id;
            INSERT INTO news_clusters_fts(
              cluster_id, headline_vi, summary_vi, detail_vi, takeaway_vi, tags_text, category
            ) VALUES (
              new.id,
              COALESCE(new.headline_vi, ''),
              COALESCE(new.summary_vi, ''),
              COALESCE(new.detail_vi, ''),
              COALESCE(new.takeaway_vi, ''),
              COALESCE(new.tags_json, ''),
              COALESCE(new.category, '')
            );
          END;

          CREATE TRIGGER trg_news_clusters_fts_ad AFTER DELETE ON news_clusters BEGIN
            DELETE FROM news_clusters_fts WHERE cluster_id = old.id;
          END;

          DELETE FROM news_clusters_fts;
          INSERT INTO news_clusters_fts(
            cluster_id, headline_vi, summary_vi, detail_vi, takeaway_vi, tags_text, category
          )
          SELECT
            id,
            COALESCE(headline_vi, ''),
            COALESCE(summary_vi, ''),
            COALESCE(detail_vi, ''),
            COALESCE(takeaway_vi, ''),
            COALESCE(tags_json, ''),
            COALESCE(category, '')
          FROM news_clusters;
        `);
      }

      if (hasTable('repos') && hasTable('repo_analyses')) {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS repos_fts USING fts5(
            repo_id UNINDEXED,
            full_name,
            description,
            category,
            layer,
            tldr,
            markdown_vi,
            tokenize='unicode61 remove_diacritics 2'
          );

          DROP TRIGGER IF EXISTS trg_repos_fts_ai;
          DROP TRIGGER IF EXISTS trg_repos_fts_au;
          DROP TRIGGER IF EXISTS trg_repos_fts_ad;
          DROP TRIGGER IF EXISTS trg_repo_analyses_fts_ai;

          CREATE TRIGGER trg_repos_fts_ai AFTER INSERT ON repos BEGIN
            DELETE FROM repos_fts WHERE repo_id = new.id;
            INSERT INTO repos_fts(
              repo_id, full_name, description, category, layer, tldr, markdown_vi
            ) VALUES (
              new.id,
              COALESCE(new.full_name, ''),
              COALESCE(new.description, ''),
              COALESCE(new.category, ''),
              COALESCE(new.layer, ''),
              COALESCE((SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = new.id ORDER BY ra.created_at DESC LIMIT 1), ''),
              COALESCE((SELECT ra.markdown_vi FROM repo_analyses ra WHERE ra.repo_id = new.id ORDER BY ra.created_at DESC LIMIT 1), '')
            );
          END;

          CREATE TRIGGER trg_repos_fts_au AFTER UPDATE ON repos BEGIN
            DELETE FROM repos_fts WHERE repo_id = old.id;
            INSERT INTO repos_fts(
              repo_id, full_name, description, category, layer, tldr, markdown_vi
            ) VALUES (
              new.id,
              COALESCE(new.full_name, ''),
              COALESCE(new.description, ''),
              COALESCE(new.category, ''),
              COALESCE(new.layer, ''),
              COALESCE((SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = new.id ORDER BY ra.created_at DESC LIMIT 1), ''),
              COALESCE((SELECT ra.markdown_vi FROM repo_analyses ra WHERE ra.repo_id = new.id ORDER BY ra.created_at DESC LIMIT 1), '')
            );
          END;

          CREATE TRIGGER trg_repos_fts_ad AFTER DELETE ON repos BEGIN
            DELETE FROM repos_fts WHERE repo_id = old.id;
          END;

          CREATE TRIGGER trg_repo_analyses_fts_ai AFTER INSERT ON repo_analyses BEGIN
            DELETE FROM repos_fts WHERE repo_id = new.repo_id;
            INSERT INTO repos_fts(
              repo_id, full_name, description, category, layer, tldr, markdown_vi
            )
            SELECT
              r.id,
              COALESCE(r.full_name, ''),
              COALESCE(r.description, ''),
              COALESCE(r.category, ''),
              COALESCE(r.layer, ''),
              COALESCE(new.tldr, ''),
              COALESCE(new.markdown_vi, '')
            FROM repos r
            WHERE r.id = new.repo_id;
          END;

          DELETE FROM repos_fts;
          INSERT INTO repos_fts(
            repo_id, full_name, description, category, layer, tldr, markdown_vi
          )
          SELECT
            r.id,
            COALESCE(r.full_name, ''),
            COALESCE(r.description, ''),
            COALESCE(r.category, ''),
            COALESCE(r.layer, ''),
            COALESCE((SELECT ra.tldr FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1), ''),
            COALESCE((SELECT ra.markdown_vi FROM repo_analyses ra WHERE ra.repo_id = r.id ORDER BY ra.created_at DESC LIMIT 1), '')
          FROM repos r;
        `);
      }
    },
  },
  {
    version: 16,
    name: '016_shoutouts',
    sql: `
      CREATE TABLE IF NOT EXISTS shoutouts (
        id TEXT PRIMARY KEY,
        author TEXT NOT NULL DEFAULT 'Ẩn danh',
        message TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'nas',
        page TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_shoutouts_created_at ON shoutouts(created_at DESC);
    `,
  },
  {
    version: 17,
    name: '017_engagement_and_comments',
    sql: `
      CREATE TABLE IF NOT EXISTS reader_comments (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        item_type TEXT NOT NULL DEFAULT 'news',
        item_title TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT 'Ẩn danh',
        message TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'vercel',
        status TEXT NOT NULL DEFAULT 'approved',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reader_comments_status_created ON reader_comments(status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_reader_comments_item ON reader_comments(item_type, item_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS engagement_monthly (
        period TEXT NOT NULL,
        item_id TEXT NOT NULL,
        item_type TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        views INTEGER NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0,
        shares INTEGER NOT NULL DEFAULT 0,
        saves INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (period, item_id, item_type)
      );
      CREATE INDEX IF NOT EXISTS idx_engagement_monthly_period ON engagement_monthly(period DESC, views DESC);
    `,
  },
];

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  return db;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version,
    ),
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    const tx = db.transaction(() => {
      if (migration.sql.trim()) {
        db.exec(migration.sql);
      }
      if (migration.run) {
        migration.run(db);
      }
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.name, new Date().toISOString());
    });
    tx();
  }
}
