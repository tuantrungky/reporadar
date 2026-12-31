import type Database from 'better-sqlite3';
import type { Hono } from 'hono';
import { z } from 'zod';
import { RepoFullNameSchema } from '../../../worker/schemas.js';
import { publishUiPolicyToVercel } from '../../../worker/publish/exporter.js';
import type { AppConfig } from './config.js';
import {
  isValidHttpEndpointUrl,
  queryDirectory,
  refreshDirectoryFromLive,
  testDirectoryEndpoint,
  trackDirectoryRepo,
} from './directory.js';
import {
  rebuildKnowledgeFts,
  searchKnowledgeBase,
  type KnowledgeRegion,
  type KnowledgeScope,
} from './knowledge-search.js';
import {
  startNewsScheduler,
  startSyncScheduler,
  startWeeklyInfographicScheduler,
} from './scheduler.js';
import { startTelegramIngestBot } from './telegram-bot.js';
import {
  buildUiPolicyFromConfig,
  discoverStrataModels,
  getEffectiveConfig,
  getPublicSettings,
  TestConnectionSchema,
  testSettingConnection,
  updateSettings,
  UpdateSettingsSchema,
} from './settings.js';

export function registerDirectorySettingsRoutes(
  api: Hono,
  db: Database.Database,
  config: AppConfig,
): void {
  // --- Knowledge Archive & FTS5 Search ---
  api.get('/knowledge/search', (c) => {
    const scopeRaw = c.req.query('scope') || 'all';
    const scope: KnowledgeScope =
      scopeRaw === 'news' || scopeRaw === 'repos' ? scopeRaw : 'all';
    const regionRaw = c.req.query('region') || 'all';
    const region: KnowledgeRegion =
      regionRaw === 'intl' || regionRaw === 'vn' || regionRaw === 'interests'
        ? regionRaw
        : 'all';
    const daysRaw = Number.parseInt(c.req.query('days') || '0', 10);
    const limitRaw = Number.parseInt(c.req.query('limit') || '25', 10);
    const offsetRaw = Number.parseInt(c.req.query('offset') || '0', 10);
    const result = searchKnowledgeBase(db, {
      q: c.req.query('q') || '',
      scope,
      region,
      includeArchived: c.req.query('include_archived') !== 'false',
      onlyArchived: c.req.query('only_archived') === 'true',
      days: Number.isFinite(daysRaw) && daysRaw > 0 ? daysRaw : undefined,
      category: c.req.query('category') || '',
      limit: Number.isFinite(limitRaw) ? limitRaw : 25,
      offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
    });
    return c.json(result);
  });

  api.post('/knowledge/reindex', (c) => {
    const res = rebuildKnowledgeFts(db);
    return c.json({ ok: true, ...res });
  });

  // --- Directory (Kho GoodAIList) ---
  api.get('/directory', (c) => {
    const page = Number.parseInt(c.req.query('page') || '1', 10) || 1;
    const limit = Number.parseInt(c.req.query('limit') || '50', 10) || 50;
    const sortOrder = c.req.query('sort_order') === 'asc' ? 'asc' : 'desc';
    const radarStateRaw = c.req.query('radar_state') || 'all';
    const radar_state =
      radarStateRaw === 'tracked' || radarStateRaw === 'untracked' || radarStateRaw === 'analyzed'
        ? radarStateRaw
        : 'all';

    return c.json(
      queryDirectory(db, {
        page,
        limit,
        search: c.req.query('search') || '',
        artifact_type: c.req.query('artifact_type') || '',
        layer: c.req.query('layer') || '',
        category: c.req.query('category') || '',
        country: c.req.query('country') || '',
        is_new: c.req.query('is_new') || '',
        sort_by: c.req.query('sort_by') || 'rank',
        sort_order: sortOrder,
        radar_state,
      }),
    );
  });

  api.post('/directory/refresh', async (c) => {
    const effective = getEffectiveConfig(db, config);
    const res = await refreshDirectoryFromLive(db, effective);
    return c.json(res, res.ok ? 200 : 200);
  });

  const TestDirectoryEndpointSchema = z.object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((v) => isValidHttpEndpointUrl(v), {
        message: 'URL endpoint phải dùng http:// hoặc https:// hợp lệ và không chứa user/pass.',
      }),
    kind: z.enum(['goodaistack_html', 'goodailist_json', 'auto']).default('auto'),
  });

  api.post('/directory/endpoints/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TestDirectoryEndpointSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          ok: false,
          latencyMs: 0,
          detectedKind: null,
          repoCount: 0,
          sampleTop3: [],
          message: 'URL không hợp lệ',
          detail: 'Chỉ hỗ trợ URL http:// hoặc https:// hợp lệ và không chứa user/pass.',
        },
        400,
      );
    }
    const res = await testDirectoryEndpoint(parsed.data);
    return c.json(res, 200);
  });

  const TrackDirectorySchema = z.object({
    full_name: RepoFullNameSchema,
    analyze: z.boolean().optional(),
    user_status: z.enum(['unread', 'watchlist']).optional(),
  });

  api.post('/directory/track', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TrackDirectorySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid directory track payload', details: parsed.error.flatten() }, 400);
    }

    try {
      const effective = getEffectiveConfig(db, config);
      const res = await trackDirectoryRepo(db, effective, parsed.data.full_name, {
        analyze: parsed.data.analyze,
        userStatus: parsed.data.user_status,
      });
      return c.json(
        {
          repo_id: res.repo_id,
          job_id: res.job_id,
          queue_position: res.queue_position,
          already_existed: res.already_existed,
          already_queued: res.already_queued,
        },
        201,
      );
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Track failed' }, 404);
    }
  });

  // --- Settings (Cài đặt) ---
  api.get('/settings', (c) => {
    return c.json(getPublicSettings(db, config));
  });

  api.put('/settings', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid settings payload', details: parsed.error.flatten() }, 400);
    }

    const updated = updateSettings(db, config, parsed.data);
    if (parsed.data.SYNC_CRON !== undefined || parsed.data.TZ !== undefined) {
      startSyncScheduler(db, config);
    }
    if (
      parsed.data.NEWS_CRON !== undefined ||
      parsed.data.NEWS_ENABLED !== undefined ||
      parsed.data.TZ !== undefined
    ) {
      startNewsScheduler(db, config);
    }
    if (
      parsed.data.WEEKLY_AI_AUTO_ENABLED !== undefined ||
      parsed.data.WEEKLY_AI_CRON !== undefined ||
      parsed.data.WEEKLY_AI_AUTO_PUBLISH !== undefined ||
      parsed.data.TZ !== undefined
    ) {
      startWeeklyInfographicScheduler(db, config);
    }
    if (
      parsed.data.TELEGRAM_INGEST_ENABLED !== undefined ||
      parsed.data.TELEGRAM_BOT_TOKEN !== undefined ||
      parsed.data.TELEGRAM_ALLOWED_USER_ID !== undefined
    ) {
      startTelegramIngestBot(db, config);
    }

    let vercelPolicySync:
      | { attempted: boolean; ok: boolean; updated_at?: string; error?: string }
      | undefined;
    const uiPolicyChanged =
      parsed.data.WIDGET_UTILITY_ENABLED !== undefined ||
      parsed.data.WIDGET_TICKER_ENABLED !== undefined ||
      parsed.data.FOOTER_DONATE_ENABLED !== undefined ||
      parsed.data.FOOTER_SHOUTOUT_ENABLED !== undefined ||
      parsed.data.SHOUTOUT_TELEGRAM_ENABLED !== undefined ||
      parsed.data.SHOUTOUT_TELEGRAM_MAX_PER_HOUR !== undefined ||
      parsed.data.VERCEL_PUBLISH_URL !== undefined ||
      parsed.data.VERCEL_PUBLISH_TOKEN !== undefined;

    if (uiPolicyChanged) {
      const effective = getEffectiveConfig(db, config);
      if (effective.vercelPublishUrl && effective.vercelPublishToken) {
        try {
          const syncRes = await publishUiPolicyToVercel(
            buildUiPolicyFromConfig(effective),
            effective.vercelPublishUrl,
            effective.vercelPublishToken,
          );
          vercelPolicySync = {
            attempted: true,
            ok: syncRes.ok,
            updated_at: syncRes.updated_at,
            error: syncRes.error,
          };
        } catch (err) {
          vercelPolicySync = {
            attempted: true,
            ok: false,
            error: err instanceof Error ? err.message : 'Policy sync failed',
          };
        }
      }
    }

    return c.json({
      ...updated,
      ...(vercelPolicySync ? { vercel_policy_sync: vercelPolicySync } : {}),
    });
  });


  api.post('/settings/strata-models', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { baseUrl?: string } | null;
    const effective = getEffectiveConfig(db, config);
    const targetUrl = (body?.baseUrl ?? '').trim() || effective.strataBaseUrl;
    const res = await discoverStrataModels(targetUrl, effective.strataConnectTimeoutMs);
    return c.json(res, res.ok ? 200 : 502);
  });


  api.post('/settings/test', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = TestConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid test target', details: parsed.error.flatten() }, 400);
    }
    const result = await testSettingConnection(db, config, parsed.data.target);
    return c.json(result);
  });

}
