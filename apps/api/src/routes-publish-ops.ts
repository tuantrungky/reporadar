import type Database from 'better-sqlite3';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  buildNewsObsidianNote,
  buildRepoObsidianNote,
  putObsidianVaultNote,
} from '../../../worker/obsidian/export.js';
import {
  buildPublicDigestSnapshot,
  publishSnapshotToVercel,
  publishUiPolicyToVercel,
  renderDigestAsMarkdown,
} from '../../../worker/publish/exporter.js';
import {
  buildPublicNewsSnapshot,
  publishNewsSnapshotToVercel,
} from '../../../worker/publish/news.js';
import { buildWeeklyDigest } from '../../../worker/publish/weekly.js';
import {
  buildDeterministicWeeklyInfographic,
  publishWeeklySnapshotToVercel,
  WeeklyInfographicSnapshotSchema,
} from '../../../worker/publish/weekly-editorial.js';
import type { AppConfig } from './config.js';
import { ensureDirectoryCachePopulated } from './directory.js';
import { getDigestPayload } from './digest.js';
import { refreshDigestImages } from './digest-images.js';
import {
  executeNewsSyncRun,
  executeSyncRun,
  executeWeeklyInfographicRun,
} from './scheduler.js';
import {
  buildScrubSecretsFromConfig,
  buildUiPolicyFromConfig,
  formatCronScheduleTimes,
  getEffectiveConfig,
  maybeSendTelegramBroadcast,
} from './settings.js';
import { safeJsonArray, type ApiRouterDeps, type RepoWithAnalysisRow } from './routes.js';

export function registerPublishOpsRoutes(
  api: Hono,
  db: Database.Database,
  config: AppConfig,
  deps: ApiRouterDeps = {},
): void {
  // --- Digest (Báo sáng Bento) ---
  api.get('/digest', (c) => {
    return c.json(getDigestPayload(db, config));
  });

  api.get('/digest/weekly', (c) => {
    const effective = getEffectiveConfig(db, config);
    const rawDays = Number.parseInt(c.req.query('days') || '7', 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    if (c.req.query('format') === 'md') {
      c.header('Content-Type', 'text/markdown; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="t-radar-weekly-${digest.period.to.slice(0, 10)}.md"`,
      );
      return c.body(digest.markdown_vi);
    }
    return c.json(digest);
  });

  api.get('/digest/weekly/infographic', (c) => {
    const effective = getEffectiveConfig(db, config);
    const rawDays = Number.parseInt(c.req.query('days') || '7', 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const forceRefresh = c.req.query('refresh') === '1';

    if (!forceRefresh && days === 7) {
      try {
        const cachedRow = db
          .prepare("SELECT value, updated_at FROM app_settings WHERE key = 'WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON' LIMIT 1")
          .get() as { value: string; updated_at: string } | undefined;
        if (cachedRow?.value) {
          const parsed = WeeklyInfographicSnapshotSchema.safeParse(JSON.parse(cachedRow.value));
          const ageMs = Date.now() - Date.parse(cachedRow.updated_at || '');
          if (parsed.success && Number.isFinite(ageMs)) {
            const ttlMs =
              parsed.data.generated_by === 'strata' ? 7 * 24 * 3_600_000 : 24 * 3_600_000;
            if (ageMs < ttlMs) {
              return c.json({ snapshot: parsed.data, cached: true });
            }
          }
        }
      } catch {
        // Fall through to deterministic build
      }
    }

    const digest = buildWeeklyDigest(db, { days, tz: effective.tz });
    const snapshot = buildDeterministicWeeklyInfographic(digest);
    return c.json({ snapshot, cached: false });
  });

  api.post('/digest/weekly/generate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      days?: unknown;
      publish?: unknown;
      tabs?: unknown;
    };
    const rawDays = Number.parseInt(String(body?.days ?? 7), 10);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(30, rawDays)) : 7;
    const wantPublish = body?.publish !== false;
    const validTabs = ['repo', 'intl', 'vn', 'interests'] as const;
    const tabs = Array.isArray(body?.tabs)
      ? body.tabs.filter((t): t is (typeof validTabs)[number] =>
          (validTabs as readonly string[]).includes(String(t)),
        )
      : undefined;

    const res = await executeWeeklyInfographicRun(db, config, {
      days,
      publish: wantPublish,
      trigger: 'manual',
      tabs: tabs && tabs.length > 0 ? tabs : undefined,
    });
    if (!res.ok && res.skipped) {
      return c.json(res, 409);
    }
    return c.json(res, res.ok ? 200 : 500);
  });

  // --- Unified Operations Center (Sync & Publish with multi-target selection + all) ---
  const UnifiedSyncSchema = z.object({
    targets: z
      .union([z.literal('all'), z.array(z.enum(['repo', 'intl', 'vn'])).min(1)])
      .optional()
      .default('all'),
  });

  api.post('/sync/unified', async (c) => {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = UnifiedSyncSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Tham số targets không hợp lệ.' }, 400);
    }
    const selectedTargets: Array<'repo' | 'intl' | 'vn'> =
      parsed.data.targets === 'all'
        ? ['repo', 'intl', 'vn']
        : Array.from(new Set(parsed.data.targets));

    const wantRepo = selectedTargets.includes('repo');
    const newsRegions = selectedTargets.filter((t): t is 'intl' | 'vn' => t === 'intl' || t === 'vn');

    const results: {
      repo?: { ok: boolean; error?: string; sync_run_id?: string };
      news?: {
        ok: boolean;
        error?: string;
        regions?: Array<'intl' | 'vn'>;
        clustersCreated?: number;
        itemsIngested?: number;
        publishedCount?: number;
      };
    } = {};

    const tasks: Array<Promise<void>> = [];
    if (wantRepo) {
      tasks.push(
        executeSyncRun(db, config, 'manual')
          .then((syncRun) => {
            const id = (syncRun as { id?: string } | null)?.id;
            results.repo = { ok: true, ...(id ? { sync_run_id: id } : {}) };
          })
          .catch((err) => {
            results.repo = {
              ok: false,
              error: err instanceof Error ? err.message : 'Đồng bộ Repo thất bại.',
            };
          }),
      );
    }
    if (newsRegions.length > 0) {
      tasks.push(
        executeNewsSyncRun(
          db,
          config,
          {
            regions: newsRegions,
            ...(deps.news?.fetchImpl || deps.news?.dnsLookup
              ? {
                  fetchOptions: {
                    ...(deps.news?.fetchImpl ? { fetchImpl: deps.news.fetchImpl } : {}),
                    ...(deps.news?.dnsLookup ? { dnsLookup: deps.news.dnsLookup } : {}),
                  },
                }
              : {}),
          },
        )
          .then((res) => {
            results.news = {
              ok: true,
              regions: newsRegions,
              clustersCreated: res.clustersCreated,
              itemsIngested: res.itemsIngested,
              publishedCount: res.publishedCount,
            };
          })
          .catch((err) => {
            results.news = {
              ok: false,
              regions: newsRegions,
              error: err instanceof Error ? err.message : 'Quét tin tức thất bại.',
            };
          }),
      );
    }

    await Promise.allSettled(tasks);
    const statuses = [results.repo?.ok, results.news?.ok].filter((v): v is boolean => v !== undefined);
    const ok = statuses.length > 0 && statuses.every(Boolean);
    const partial = statuses.some(Boolean) && !ok;
    return c.json({ ok, partial, targets: selectedTargets, results }, ok ? 200 : partial ? 207 : 500);
  });

  const UnifiedPublishSchema = z.object({
    targets: z
      .union([z.literal('all'), z.array(z.enum(['repo', 'news', 'weekly', 'ui_policy'])).min(1)])
      .optional()
      .default('all'),
    broadcast: z.boolean().optional().default(false),
  });

  api.post('/publish/unified', async (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    if (!effective.vercelPublishUrl || !effective.vercelPublishToken) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL và VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const raw = await c.req.json().catch(() => ({}));
    const parsed = UnifiedPublishSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Tham số targets không hợp lệ.' }, 400);
    }

    const selectedTargets: Array<'repo' | 'news' | 'weekly' | 'ui_policy'> =
      parsed.data.targets === 'all'
        ? ['repo', 'news', 'weekly', 'ui_policy']
        : Array.from(new Set(parsed.data.targets));

    const extraSecrets = buildScrubSecretsFromConfig(effective);

    const results: {
      repo?: { ok: boolean; edition_date?: string; error?: string; telegram_sent?: boolean };
      news?: {
        ok: boolean;
        edition_date?: string;
        count?: number;
        added?: number;
        updated?: number;
        skipped?: boolean;
        error?: string;
      };
      weekly?: { ok: boolean; error?: string };
      ui_policy?: { ok: boolean; error?: string };
    } = {};

    if (selectedTargets.includes('repo')) {
      try {
        const snapshot = buildPublicDigestSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.syncCron),
          uiFlags: buildUiPolicyFromConfig(effective),
          extraSecrets,
        });
        const res = await publishSnapshotToVercel(
          snapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        let telegramSent: boolean | undefined;
        if (res.ok && parsed.data.broadcast) {
          const tg = await maybeSendTelegramBroadcast(db, effective, snapshot, { force: true });
          telegramSent = Boolean(tg.attempted && tg.ok);
        }
        results.repo = {
          ok: res.ok,
          edition_date: res.edition_date,
          ...(res.error ? { error: res.error } : {}),
          ...(telegramSent !== undefined ? { telegram_sent: telegramSent } : {}),
        };
      } catch (err) {
        results.repo = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Repo sáng.',
        };
      }
    }

    if (selectedTargets.includes('news')) {
      try {
        const newsSnapshot = buildPublicNewsSnapshot(db, {
          tz: effective.tz,
          scheduleTimes: formatCronScheduleTimes(effective.newsCron ?? '30 5 * * *; 1 15 * * *'),
          extraSecrets,
        });
        const pubRes = await publishNewsSnapshotToVercel(
          newsSnapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.news = {
          ok: pubRes.ok,
          edition_date: pubRes.edition_date,
          count: pubRes.count,
          added: pubRes.added,
          updated: pubRes.updated,
          skipped: pubRes.skipped,
          ...(pubRes.error ? { error: pubRes.error } : {}),
        };
      } catch (err) {
        results.news = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Tin tức.',
        };
      }
    }

    if (selectedTargets.includes('weekly')) {
      try {
        let weeklySnapshot = null;
        try {
          const cached = db
            .prepare(`SELECT value FROM app_settings WHERE key = 'WEEKLY_INFOGRAPHIC_SNAPSHOT_JSON' LIMIT 1`)
            .get() as { value: string } | undefined;
          if (cached?.value) {
            const p = WeeklyInfographicSnapshotSchema.safeParse(JSON.parse(cached.value));
            if (p.success) weeklySnapshot = p.data;
          }
        } catch {
          weeklySnapshot = null;
        }
        if (!weeklySnapshot) {
          const weeklyDigest = buildWeeklyDigest(db, { days: 7, tz: effective.tz });
          weeklySnapshot = buildDeterministicWeeklyInfographic(weeklyDigest);
        }
        const pubWeekly = await publishWeeklySnapshotToVercel(
          weeklySnapshot as never,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.weekly = pubWeekly;
      } catch (err) {
        results.weekly = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi xuất bản Infographic tuần.',
        };
      }
    }

    if (selectedTargets.includes('ui_policy')) {
      try {
        const pubPolicy = await publishUiPolicyToVercel(
          buildUiPolicyFromConfig(effective),
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
          deps.news?.fetchImpl,
        );
        results.ui_policy = { ok: pubPolicy.ok, ...(pubPolicy.error ? { error: pubPolicy.error } : {}) };
      } catch (err) {
        results.ui_policy = {
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi đồng bộ cấu hình UI.',
        };
      }
    }

    const statuses = Object.values(results).map((r) => r.ok);
    const ok = statuses.length > 0 && statuses.every(Boolean);
    const partial = statuses.some(Boolean) && !ok;
    return c.json({ ok, partial, targets: selectedTargets, results }, ok ? 200 : partial ? 207 : 502);
  });

  api.post('/digest/refresh-images', async (c) => {
    const res = await refreshDigestImages(db);
    return c.json({ ok: true, ...res });
  });

  api.get('/digest/export', (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    const format = c.req.query('format') === 'md' ? 'md' : 'json';
    const snapshot = buildPublicDigestSnapshot(db, {
      tz: effective.tz,
      scheduleTimes: formatCronScheduleTimes(effective.syncCron),
      uiFlags: buildUiPolicyFromConfig(effective),
      extraSecrets: buildScrubSecretsFromConfig(effective),
    });

    if (format === 'md') {
      const md = renderDigestAsMarkdown(snapshot);
      c.header('Content-Type', 'text/markdown; charset=utf-8');
      c.header(
        'Content-Disposition',
        `attachment; filename="bao-sang-${snapshot.edition_date}.md"`,
      );
      return c.body(md);
    }

    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header(
      'Content-Disposition',
      `attachment; filename="bao-sang-${snapshot.edition_date}.json"`,
    );
    return c.body(JSON.stringify(snapshot, null, 2));
  });

  api.post('/digest/publish', async (c) => {
    ensureDirectoryCachePopulated(db);
    const effective = getEffectiveConfig(db, config);
    if (!effective.vercelPublishUrl || !effective.vercelPublishToken) {
      return c.json(
        {
          ok: false,
          error: 'Chưa cấu hình VERCEL_PUBLISH_URL và VERCEL_PUBLISH_TOKEN trong Cài đặt.',
        },
        400,
      );
    }

    const body = await c.req.json().catch(() => ({}));
    const wantBroadcast = Boolean(
      body && typeof body === 'object' && (body as { broadcast?: unknown }).broadcast === true,
    );

    const snapshot = buildPublicDigestSnapshot(db, {
      tz: effective.tz,
      scheduleTimes: formatCronScheduleTimes(effective.syncCron),
      uiFlags: buildUiPolicyFromConfig(effective),
      extraSecrets: buildScrubSecretsFromConfig(effective),
    });
    const res = await publishSnapshotToVercel(
      snapshot,
      effective.vercelPublishUrl,
      effective.vercelPublishToken,
    );

    let telegram: Awaited<ReturnType<typeof maybeSendTelegramBroadcast>> | undefined;
    if (res.ok) {
      // Best-effort push weekly infographic snapshot to Vercel alongside daily digest
      try {
        const weeklyDigest = buildWeeklyDigest(db, { days: 7, tz: effective.tz });
        const weeklySnapshot = buildDeterministicWeeklyInfographic(weeklyDigest);
        await publishWeeklySnapshotToVercel(
          weeklySnapshot,
          effective.vercelPublishUrl,
          effective.vercelPublishToken,
        );
      } catch {
        // non-fatal
      }
    }
    if (res.ok && wantBroadcast) {
      telegram = await maybeSendTelegramBroadcast(db, effective, snapshot, { force: true });
    }

    return c.json(telegram ? { ...res, telegram } : res, res.ok ? 200 : 502);
  });


  api.post('/repos/:id/obsidian', async (c) => {
    const id = c.req.param('id');
    const repo = db.prepare('SELECT * FROM repos WHERE id = ?').get(id) as
      | RepoWithAnalysisRow
      | undefined;
    if (!repo) {
      return c.json({ ok: false, error: 'Repository not found' }, 404);
    }
    const latest = db
      .prepare(
        `SELECT relevance_score, tldr, markdown_vi, compatibility_tags_json, created_at
         FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(id) as
      | {
          relevance_score: number | null;
          tldr: string | null;
          markdown_vi: string | null;
          compatibility_tags_json: string | null;
          created_at: string;
        }
      | undefined;

    const effective = getEffectiveConfig(db, config);
    const note = buildRepoObsidianNote(
      {
        full_name: repo.full_name,
        owner: repo.owner,
        name: repo.name,
        github_url: repo.github_url,
        description: repo.description,
        artifact_type: repo.artifact_type,
        layer: repo.layer,
        category: repo.category,
        license: repo.license,
        stars: repo.stars,
        stars_1d: repo.stars_1d,
        latest_release_tag: repo.latest_release_tag,
        fit_score: latest?.relevance_score ?? null,
        tldr: latest?.tldr ?? null,
        markdown_vi: latest?.markdown_vi ?? null,
        compatibility_tags: safeJsonArray(latest?.compatibility_tags_json ?? null),
        updated_at: latest?.created_at ?? repo.last_seen_at,
      },
      effective.obsidianVaultFolder ?? 'RepoRadar',
    );

    const res = await putObsidianVaultNote(
      {
        apiUrl: effective.obsidianApiUrl ?? '',
        apiKey: effective.obsidianApiKey ?? '',
        vaultFolder: effective.obsidianVaultFolder ?? 'RepoRadar',
      },
      note.path,
      note.markdown,
    );
    return c.json({ ...res, entities: note.entities }, res.ok ? 200 : 502);
  });

  api.post('/obsidian/sync', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const apiUrl = effective.obsidianApiUrl ?? '';
    const apiKey = effective.obsidianApiKey ?? '';
    const folder = effective.obsidianVaultFolder ?? 'RepoRadar';
    if (!apiUrl || !apiKey) {
      return c.json(
        { ok: false, error: 'Chưa cấu hình OBSIDIAN_API_URL hoặc OBSIDIAN_API_KEY.' },
        400,
      );
    }

    const body = (await c.req.json().catch(() => null)) as { limit?: number } | null;
    const limit = Math.max(1, Math.min(100, Number(body?.limit ?? 30) || 30));

    const newsRows = db
      .prepare(
        `SELECT * FROM news_clusters
         WHERE (status = 'published' OR COALESCE(is_interest, 0) = 1)
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    const repoRows = db
      .prepare(
        `SELECT r.*, ra.relevance_score, ra.tldr, ra.markdown_vi, ra.compatibility_tags_json, ra.created_at AS analyzed_at
         FROM repos r
         INNER JOIN repo_analyses ra ON ra.id = (
           SELECT id FROM repo_analyses WHERE repo_id = r.id ORDER BY created_at DESC LIMIT 1
         )
         WHERE r.user_status != 'ignored'
         ORDER BY ra.relevance_score DESC, r.stars_1d DESC
         LIMIT ?`,
      )
      .all(Math.min(limit, 30)) as Array<
      RepoWithAnalysisRow & {
        markdown_vi: string | null;
        analyzed_at: string | null;
      }
    >;

    let exportedNews = 0;
    let exportedRepos = 0;
    let failed = 0;
    let lastError = '';

    const parseArr = (raw: unknown): string[] => {
      if (typeof raw !== 'string' || !raw.trim()) return [];
      try {
        const p = JSON.parse(raw);
        return Array.isArray(p) ? p.map(String) : [];
      } catch {
        return [];
      }
    };

    for (const row of newsRows) {
      let sourceLinks: Array<{ title: string; url: string; source_name?: string; kind?: string }> = [];
      let commentsDiscussion = null;
      try {
        if (typeof row.source_links_json === 'string') {
          sourceLinks = JSON.parse(row.source_links_json);
        }
      } catch {
        // ignore
      }
      try {
        if (typeof row.comments_discussion_json === 'string' && row.comments_discussion_json.trim()) {
          commentsDiscussion = JSON.parse(row.comments_discussion_json);
        }
      } catch {
        // ignore
      }
      const note = buildNewsObsidianNote(
        {
          id: String(row.id),
          region: row.region === 'vn' ? 'vn' : 'intl',
          is_interest: Boolean(row.is_interest),
          submitted_via: row.submitted_via ? String(row.submitted_via) : null,
          headline_vi: String(row.headline_vi ?? ''),
          summary_vi: String(row.summary_vi ?? ''),
          detail_vi: String(row.detail_vi ?? ''),
          key_points: parseArr(row.key_points_json),
          opportunities: parseArr(row.opportunities_json),
          takeaway_vi: String(row.takeaway_vi ?? ''),
          category: String(row.category ?? 'AI'),
          trust_level: String(row.trust_level ?? 'multi_source'),
          importance_score: Number(row.importance_score ?? 0),
          source_links: sourceLinks,
          comments_discussion: commentsDiscussion,
          created_at: row.created_at ? String(row.created_at) : undefined,
          updated_at: row.updated_at ? String(row.updated_at) : undefined,
        },
        folder,
      );
      const r = await putObsidianVaultNote({ apiUrl, apiKey, vaultFolder: folder }, note.path, note.markdown);
      if (r.ok) exportedNews += 1;
      else {
        failed += 1;
        lastError = r.error ?? 'failed';
      }
    }

    for (const repo of repoRows) {
      const note = buildRepoObsidianNote(
        {
          full_name: repo.full_name,
          owner: repo.owner,
          name: repo.name,
          github_url: repo.github_url,
          description: repo.description,
          artifact_type: repo.artifact_type,
          layer: repo.layer,
          category: repo.category,
          license: repo.license,
          stars: repo.stars,
          stars_1d: repo.stars_1d,
          latest_release_tag: repo.latest_release_tag,
          fit_score: repo.relevance_score,
          tldr: repo.tldr,
          markdown_vi: repo.markdown_vi,
          compatibility_tags: safeJsonArray(repo.compatibility_tags_json),
          updated_at: repo.analyzed_at ?? repo.last_seen_at,
        },
        folder,
      );
      const r = await putObsidianVaultNote({ apiUrl, apiKey, vaultFolder: folder }, note.path, note.markdown);
      if (r.ok) exportedRepos += 1;
      else {
        failed += 1;
        lastError = r.error ?? 'failed';
      }
    }

    return c.json({
      ok: failed === 0,
      exportedNews,
      exportedRepos,
      failed,
      ...(lastError ? { error: lastError } : {}),
    });
  });

}
