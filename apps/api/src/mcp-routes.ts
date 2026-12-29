import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { buildWeeklyDigest } from '../../../worker/publish/weekly.js';
import { getOwnerAvatarUrl } from '../../../worker/digest/images.js';
import {
  buildCineticNewsBrief,
  buildMultiNewsCineticBrief,
  type BuildCineticNewsInput,
} from '../../../worker/video/cinetic-brief.js';
import type { AppConfig } from './config.js';
import {
  extractClientIp,
  mcpAuthRateLimiter,
  safeCompareSecret,
} from './middleware/auth.js';
import { getEffectiveConfig } from './settings.js';
import { buildSafeFtsQuery } from './knowledge-search.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'reporadar_search_news',
    description: 'Tìm kiếm tin tức AI/công nghệ trên RepoRadar theo từ khóa, vùng (intl/vn), tag hoặc trạng thái.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Từ khóa tìm trong tiêu đề/tóm tắt/tags' },
        region: { type: 'string', enum: ['intl', 'vn', 'all'] },
        tag: { type: 'string' },
        status: { type: 'string', enum: ['published', 'pending', 'hidden', 'archived', 'all'] },
        include_archived: { type: 'boolean', description: 'Gồm cả bài đã lưu trữ cũ (mặc định false trừ khi status=archived)' },
        limit: { type: 'number', description: 'Số lượng tối đa (1..50, mặc định 10)' },
      },
    },
  },
  {
    name: 'reporadar_get_news',
    description: 'Đọc đầy đủ nội dung 1 bài tin theo id đầy đủ hoặc hậu tố ngắn.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Cluster id đầy đủ hoặc tối thiểu 4 ký tự' },
      },
    },
  },
  {
    name: 'reporadar_list_repos',
    description: 'Liệt kê repo AI đang theo dõi trong RepoRadar theo từ khóa hoặc nhóm tab.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string' },
        tab: { type: 'string', enum: ['all', 'watchlist', 'new_release', 'unread'] },
        limit: { type: 'number', description: 'Số lượng tối đa (1..50, mặc định 15)' },
      },
    },
  },
  {
    name: 'reporadar_get_repo',
    description: 'Lấy chi tiết metadata và bài phân tích mới nhất của 1 repo theo id hoặc owner/name.',
    inputSchema: {
      type: 'object',
      required: ['id_or_full_name'],
      properties: {
        id_or_full_name: { type: 'string' },
      },
    },
  },
  {
    name: 'reporadar_weekly_digest',
    description: 'Sinh báo cáo tổng kết tuần (top tin Quốc tế/VN, top repo tăng sao, chủ đề nổi bật, Markdown).',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Số ngày tổng kết (1..30, mặc định 7)' },
      },
    },
  },
  {
    name: 'reporadar_build_video_brief',
    description: 'Xuất kịch bản video Cinetic (9:16) + file SRT tiếng Việt từ 1 đến 5 cluster_ids.',
    inputSchema: {
      type: 'object',
      required: ['cluster_ids'],
      properties: {
        cluster_ids: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 5,
        },
      },
    },
  },
] as const;

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isMcpAuthorized(authHeader: string | undefined, effective: AppConfig): boolean {
  const validTokens = [effective.mcpApiToken, effective.agentBridgeToken, effective.authPass]
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean);

  if (validTokens.length === 0) {
    // Allow local dev access only when authMode === 'none' and no bridge token is configured.
    return effective.authMode === 'none';
  }
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const candidate = authHeader.slice(7).trim();
  if (!candidate) return false;
  return validTokens.some((tok) => safeCompareSecret(candidate, tok));
}

function executeMcpTool(
  db: Database.Database,
  effective: AppConfig,
  name: string,
  args: Record<string, unknown>,
): { isError?: boolean; content: Array<{ type: 'text'; text: string }> } {
  const textResult = (data: unknown) => ({
    content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
  });

  if (name === 'reporadar_search_news') {
    const q = typeof args.q === 'string' ? args.q.trim() : '';
    const region = typeof args.region === 'string' ? args.region : 'all';
    const tag = typeof args.tag === 'string' ? args.tag.trim() : '';
    const status = typeof args.status === 'string' ? args.status : 'published';
    const includeArchived = Boolean(args.include_archived);
    const limit = Math.max(1, Math.min(50, Math.round(Number(args.limit ?? 10) || 10)));

    const where: string[] = [];
    const params: unknown[] = [];
    if (status === 'archived') {
      where.push('archived_at IS NOT NULL');
    } else if (status !== 'all') {
      if (includeArchived && status === 'published') {
        where.push("(status = 'published' OR archived_at IS NOT NULL)");
      } else {
        where.push('status = ?');
        params.push(status);
      }
    }
    if (region === 'intl' || region === 'vn') {
      where.push("COALESCE(region, 'intl') = ?");
      params.push(region);
    }
    if (tag) {
      where.push("LOWER(COALESCE(tags_json, '')) LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(tag.toLowerCase())}%`);
    }
    if (q) {
      const ftsQ = buildSafeFtsQuery(q);
      if (ftsQ) {
        where.push('id IN (SELECT cluster_id FROM news_clusters_fts WHERE news_clusters_fts MATCH ?)');
        params.push(ftsQ);
      } else {
        const like = `%${escapeLike(q.toLowerCase())}%`;
        where.push(
          "(LOWER(headline_vi) LIKE ? ESCAPE '\\' OR LOWER(summary_vi) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(tags_json, '')) LIKE ? ESCAPE '\\')",
        );
        params.push(like, like, like);
      }
    }

    const sql = `SELECT id, region, status, category, trust_level, importance_score, headline_vi, summary_vi, tags_json, hero_image_url, updated_at
                   FROM news_clusters${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
                  ORDER BY updated_at DESC, importance_score DESC
                  LIMIT ?`;
    const rows = db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>;
    return textResult(
      rows.map((r) => ({
        id: r.id,
        region: r.region ?? 'intl',
        status: r.status,
        category: r.category,
        trust_level: r.trust_level,
        importance_score: r.importance_score,
        headline_vi: r.headline_vi,
        summary_vi: r.summary_vi,
        hero_image_url: typeof r.hero_image_url === 'string' && r.hero_image_url.startsWith('https://') ? r.hero_image_url : null,
        tags: safeParseJson<string[]>(r.tags_json, []),
        updated_at: r.updated_at,
      })),
    );
  }

  if (name === 'reporadar_get_news') {
    const rawId = typeof args.id === 'string' ? args.id.trim() : '';
    if (!rawId) return { isError: true, ...textResult('Thiếu tham số id') };
    let row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(rawId) as Record<string, unknown> | undefined;
    if (!row && rawId.length >= 4) {
      const escaped = escapeLike(rawId);
      const matches = db
        .prepare("SELECT * FROM news_clusters WHERE id LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 2")
        .all(`${escaped}%`, `%${escaped}`) as Array<Record<string, unknown>>;
      if (matches.length === 1) row = matches[0];
      else if (matches.length > 1) return { isError: true, ...textResult(`Mã "${rawId}" khớp nhiều bài viết.`) };
    }
    if (!row) return { isError: true, ...textResult(`Không tìm thấy bài viết: ${rawId}`) };
    return textResult({
      id: row.id,
      region: row.region ?? 'intl',
      status: row.status,
      headline_vi: row.headline_vi,
      summary_vi: row.summary_vi,
      detail_vi: row.detail_vi,
      takeaway_vi: row.takeaway_vi,
      category: row.category,
      trust_level: row.trust_level,
      importance_score: row.importance_score,
      tags: safeParseJson<string[]>(row.tags_json, []),
      key_points: safeParseJson<string[]>(row.key_points_json, []),
      opportunities: safeParseJson<string[]>(row.opportunities_json, []),
      source_links: safeParseJson<unknown[]>(row.source_links_json, []),
      hero_image_url: typeof row.hero_image_url === 'string' && row.hero_image_url.startsWith('https://') ? row.hero_image_url : null,
      deep_analysis: safeParseJson<unknown>(row.deep_analysis_json, null),
      updated_at: row.updated_at,
    });
  }

  if (name === 'reporadar_list_repos') {
    const q = typeof args.q === 'string' ? args.q.trim() : '';
    const tab = typeof args.tab === 'string' ? args.tab : 'all';
    const limit = Math.max(1, Math.min(50, Math.round(Number(args.limit ?? 15) || 15)));
    const where: string[] = [];
    const params: unknown[] = [];
    if (tab === 'watchlist') where.push("user_status = 'watchlist'");
    else if (tab === 'unread') where.push("user_status = 'unread'");
    else if (tab === 'new_release') where.push("release_status = 'new_release'");
    if (q) {
      const like = `%${escapeLike(q.toLowerCase())}%`;
      where.push(
        "(LOWER(full_name) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\' OR LOWER(category) LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like);
    }
    const rows = db
      .prepare(
        `SELECT r.id, r.full_name, r.github_url, r.description, r.category, r.stars, r.stars_1d, r.stars_7d, r.latest_release_tag, r.user_status, r.last_seen_at,
                c.preview_image_url AS cached_preview_image_url
           FROM repos r
           LEFT JOIN goodailist_cache c ON LOWER(c.full_name) = LOWER(r.full_name)${where.length ? ` WHERE ${where.map((w) => w.replace(/^([a-z_]+)/, 'r.$1')).join(' AND ')}` : ''}
          ORDER BY r.stars_1d DESC, r.stars DESC
          LIMIT ?`,
      )
      .all(...params, limit) as Array<Record<string, unknown>>;
    return textResult(
      rows.map((r) => {
        const fullName = String(r.full_name ?? '');
        const avatar = getOwnerAvatarUrl(fullName);
        const cached = typeof r.cached_preview_image_url === 'string' && r.cached_preview_image_url.startsWith('https://')
          ? r.cached_preview_image_url
          : null;
        return {
          ...r,
          preview_image_url: cached || `https://opengraph.githubassets.com/1/${fullName}`,
          owner_avatar_url: avatar,
        };
      }),
    );
  }

  if (name === 'reporadar_get_repo') {
    const key = typeof args.id_or_full_name === 'string' ? args.id_or_full_name.trim() : '';
    if (!key) return { isError: true, ...textResult('Thiếu tham số id_or_full_name') };
    const repo = db
      .prepare('SELECT * FROM repos WHERE id = ? OR LOWER(full_name) = LOWER(?) LIMIT 1')
      .get(key, key) as Record<string, unknown> | undefined;
    if (!repo) return { isError: true, ...textResult(`Không tìm thấy repo: ${key}`) };
    const analysis = db
      .prepare('SELECT * FROM repo_analyses WHERE repo_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(String(repo.id)) as Record<string, unknown> | undefined;
    const fullName = String(repo.full_name ?? '');
    const cachedRow = db
      .prepare('SELECT preview_image_url FROM goodailist_cache WHERE LOWER(full_name) = LOWER(?) LIMIT 1')
      .get(fullName) as { preview_image_url?: string } | undefined;
    const cachedImg =
      typeof cachedRow?.preview_image_url === 'string' && cachedRow.preview_image_url.startsWith('https://')
        ? cachedRow.preview_image_url
        : null;
    return textResult({
      repo: {
        ...repo,
        preview_image_url: cachedImg || `https://opengraph.githubassets.com/1/${fullName}`,
        owner_avatar_url: getOwnerAvatarUrl(fullName),
      },
      latest_analysis: analysis
        ? {
            mode: analysis.mode,
            engine: analysis.engine,
            relevance_score: analysis.relevance_score,
            tldr: analysis.tldr,
            markdown_vi: analysis.markdown_vi,
            created_at: analysis.created_at,
          }
        : null,
    });
  }

  if (name === 'reporadar_weekly_digest') {
    const days = Math.max(1, Math.min(30, Math.round(Number(args.days ?? 7) || 7)));
    return textResult(buildWeeklyDigest(db, { days, tz: effective.tz }));
  }

  if (name === 'reporadar_build_video_brief') {
    const rawIds = Array.isArray(args.cluster_ids)
      ? args.cluster_ids.map((x) => String(x).trim()).filter(Boolean).slice(0, 5)
      : [];
    if (rawIds.length === 0) {
      return { isError: true, ...textResult('Cần ít nhất 1 cluster_id trong cluster_ids') };
    }
    const inputs: BuildCineticNewsInput[] = [];
    for (const id of rawIds) {
      const row = db.prepare('SELECT * FROM news_clusters WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!row) return { isError: true, ...textResult(`Không tìm thấy cluster: ${id}`) };
      inputs.push({
        id: String(row.id),
        headline_vi: String(row.headline_vi ?? ''),
        summary_vi: String(row.summary_vi ?? ''),
        key_points: safeParseJson<string[]>(row.key_points_json, []),
        opportunities: safeParseJson<string[]>(row.opportunities_json, []),
        takeaway_vi: String(row.takeaway_vi ?? ''),
        hero_image_url: row.hero_image_url ? String(row.hero_image_url) : null,
        source_links: safeParseJson<Array<{ title: string; url: string; source_name?: string }>>(row.source_links_json, []),
        comments_discussion: safeParseJson<BuildCineticNewsInput['comments_discussion']>(row.comments_discussion_json, null),
      });
    }
    const brief =
      inputs.length === 1 ? buildCineticNewsBrief(inputs[0]!) : buildMultiNewsCineticBrief(inputs);
    return textResult(brief);
  }

  return { isError: true, ...textResult(`Tool không tồn tại: ${name}`) };
}

export function createMcpRouter(db: Database.Database, config: AppConfig): Hono {
  const router = new Hono();

  router.get('/', (c) => {
    return c.json({
      name: 'reporadar-mcp',
      version: '1.0.0',
      protocol: '2024-11-05',
      transport: 'streamable-http',
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  router.post('/', async (c) => {
    const effective = getEffectiveConfig(db, config);
    if (effective.mcpEnabled === false) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32002, message: 'MCP Server is disabled in Settings' },
        },
        403,
      );
    }
    const authHeader = c.req.header('authorization');
    const ip = extractClientIp(c, { trustProxy: Boolean(effective.trustProxy) });
    if (authHeader) {
      const rate = mcpAuthRateLimiter.check(ip);
      if (!rate.allowed) {
        c.header('Retry-After', String(rate.retryAfterSec));
        return c.json(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: `Too many failed auth attempts. Retry in ${rate.retryAfterSec}s.` },
          },
          429,
        );
      }
    }
    if (!isMcpAuthorized(authHeader, effective)) {
      if (authHeader) {
        const fail = mcpAuthRateLimiter.recordFailure(ip);
        if (fail.locked) {
          c.header('Retry-After', String(fail.retryAfterSec));
          return c.json(
            {
              jsonrpc: '2.0',
              id: null,
              error: { code: -32001, message: `Too many failed auth attempts. Locked for ${fail.retryAfterSec}s.` },
            },
            429,
          );
        }
      }
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized: Bearer token required' },
        },
        401,
      );
    }
    if (authHeader) {
      mcpAuthRateLimiter.reset(ip);
    }

    let req: JsonRpcRequest;
    try {
      req = (await c.req.json()) as JsonRpcRequest;
    } catch {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
        400,
      );
    }

    const id = req?.id ?? null;
    const method = req?.method ?? '';

    if (method === 'notifications/initialized') {
      return c.body(null, 202);
    }

    if (method === 'initialize') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'reporadar-mcp', version: '1.0.0' },
        },
      });
    }

    if (method === 'ping') {
      return c.json({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (method === 'tools/call') {
      const params = req?.params ?? {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const result = executeMcpTool(db, effective, toolName, toolArgs);
        return c.json({ jsonrpc: '2.0', id, result });
      } catch (err) {
        return c.json({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal tool error',
          },
        });
      }
    }

    return c.json(
      {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      404,
    );
  });

  return router;
}
